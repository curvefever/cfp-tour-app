import { describe, expect, it } from 'vitest';
import {
  getAllTies,
  hasPendingTies,
  isTieResolved,
  orderedQualificationTable,
  selectGroupExit,
} from '../advancement';
import { GROUP_EXIT_TIE_KEY } from '../group-exit';
import { resolveTournamentTie, setRoundScore, shareTiedPoints } from '../score-edits';
import {
  heldTieDecision,
  scoredTeamSize,
  scoreKeysForPosition,
  SHARED_TIE_MARK,
  TIED_UNITS_MARK,
} from '../scoring';
import { cutTieMarks, describeStandings } from '../standings-display';
import { createDefaultTournamentState } from '../state-defaults';
import { advanceTournamentRound } from '../transitions';
import type { TournamentStanding, TournamentState } from '../types';
import { buildState, pressNextRound, type SweepConfig } from './play-through';

/**
 * A tie decision holds while the tie keeps the units it had when the decision was made (stored with it); if they
 * change, it is no decision and the tie is asked again. A decision stored without them holds while every unit it
 * names is still tied (a shared place: while it covers the whole tie).
 *
 * The field of each case plays one counted qualification round. Every full room but one scores `plain`; that one
 * scores `tied`, with the same room total, so its two level units have the same share as the plain rooms' unit of one
 * place. Whichever of the two takes the lower place is level with those units at the bracket's entry line, so the
 * room tie decides who is tied there.
 */

interface Field {
  config: SweepConfig;
  fullRoom: number;
  plain: number[];
  tied: number[];
  /** The scores of a smaller room: its places earn other points, so none is level at the entry line. */
  short: number[];
}

const QUAL_SETUP = { poolingPhase: 'qual-table', qualRoundsOverride: '1', nonCountingRounds: '0' } as const;

const FIELDS: Field[] = [
  {
    config: { label: 'FFA, 31 players', count: 31, teams: false, setup: { ...QUAL_SETUP, qualAdv: '18' } },
    fullRoom: 8,
    plain: [80, 70, 60, 50, 40, 30, 20, 10],
    tied: [90, 70, 60, 40, 40, 30, 20, 10],
    short: [75, 65, 55, 45, 35, 25, 15],
  },
  {
    config: {
      label: '2v2v2v2, 29 teams, 2 games a round',
      count: 29,
      teams: true,
      setup: { ...QUAL_SETUP, gameFormat: 'team-2v2v2v2', poolingGames: '2', qualAdv: '20' },
    },
    fullRoom: 4,
    plain: [40, 30, 20, 10],
    tied: [50, 20, 20, 10],
    short: [33, 22, 11],
  },
];

const ENTRY = 'qual-cutoff';

/** The score keys of one seat: one per game and scored member. */
function seatKeys(state: TournamentState, room: number, position: number): string[] {
  return scoreKeysForPosition({
    roundIndex: 0,
    room,
    position,
    numGames: state.rounds[0].numGames ?? 1,
    teamSize: scoredTeamSize(state),
  });
}

/** What the seat's first key holds for the seat to total `total`, every other key holding 1. */
const firstKeyScore = (state: TournamentState, total: number) => total - (seatKeys(state, 1, 0).length - 1);

function start(field: Field) {
  const built = buildState(field.config) as TournamentState;
  const rooms = built.rounds[0].rooms;
  const tiedRoom = rooms.indexOf(field.fullRoom) + 1;
  const scores: Record<string, number> = {};
  rooms.forEach((size, index) => {
    const room = index + 1;
    const full = room === tiedRoom ? field.tied : field.plain;
    (size === field.fullRoom ? full : field.short).forEach((total, position) => {
      seatKeys(built, room, position).forEach((key, nth) => {
        scores[key] = nth === 0 ? firstKeyScore(built, total) : 1;
      });
    });
  });
  const state: TournamentState = { ...built, scores };
  const roomKey = Object.keys(getAllTies(state, 0)).find((key) =>
    key.startsWith(`r0-rm${tiedRoom}-`),
  ) as string;
  // Until the room tie is decided the first of the pair takes the higher place, the second the lower one.
  const [upper, lower] = namesOf(state, roomKey);
  const others = namesOf(state, ENTRY).filter((name) => name !== lower);
  return { state, tiedRoom, roomKey, upper, lower, others };
}

const namesOf = (state: TournamentState, key: string) =>
  (getAllTies(state, 0)[key]?.players ?? []).map((player) => player.name);

const decide = (state: TournamentState, key: string, names: string[]) =>
  names.reduce((next, name) => resolveTournamentTie(next, key, name), state);

/** One pick fewer than the units tied at the entry line, `first` first: here exactly the spots the tie fills. */
const entryPicks = (first: string, others: string[]) => [first, ...others].slice(0, others.length);

function entryResolved(state: TournamentState): boolean {
  return isTieResolved(ENTRY, getAllTies(state, 0)[ENTRY], state);
}

const bracketEntrants = (state: TournamentState) =>
  pressNextRound(state).assignments[1].map((entry) => entry.name);

/** The units above the entry tie in the standings, then the picks. */
function expectedEntrants(state: TournamentState, picks: string[]): string[] {
  const rows = describeStandings(state)?.tables[0].entries ?? [];
  const tied = namesOf(state, ENTRY);
  const above = rows.slice(
    0,
    rows.findIndex((row) => tied.includes(row.name)),
  );
  return [...above.map((row) => row.name), ...picks];
}

function expectEntrants(state: TournamentState, picks: string[]): void {
  const entrants = bracketEntrants(state);
  const qualAdv = state.cfg.qualAdv as number;
  expect(entrants).toHaveLength(qualAdv);
  expect(new Set(entrants).size).toBe(qualAdv);
  expect([...entrants].sort()).toEqual(expectedEntrants(state, picks).sort());
}

describe.each(FIELDS)('a tie decision at the bracket entry: $config.label', (field) => {
  it('is asked again once a room tie changes who is tied there, with nothing ranked', () => {
    const { state, roomKey, upper, lower, others } = start(field);
    const stale = entryPicks(lower, others);
    const entryFirst = decide(state, ENTRY, stale);
    expect(entryResolved(entryFirst)).toBe(true);

    const changed = decide(entryFirst, roomKey, [lower]);
    const nowTied = [...others, upper].sort();
    expect(namesOf(changed, ENTRY).sort()).toEqual(nowTied);
    expect(entryResolved(changed)).toBe(false);
    expect(hasPendingTies(changed, 0)).toBe(true);
    expect(heldTieDecision(changed, ENTRY, getAllTies(changed, 0)[ENTRY])).toEqual({
      ranked: [],
      shared: [],
    });
    expect(advanceTournamentRound(changed)).toMatchObject({ status: 'blocked', reason: 'pending-ties' });
    // The stored decision stays as it was: it is ignored, not removed.
    expect(changed.tieResolutions[ENTRY]).toEqual(entryFirst.tieResolutions[ENTRY]);

    const display = describeStandings(changed);
    if (!display) throw new Error('no standings');
    const marks = cutTieMarks(changed, display)[ENTRY];
    expect([...marks.pending].sort()).toEqual(nowTied);
    expect(marks.placed.filter((name) => nowTied.includes(name))).toEqual([]);
    const tiedRows = display.tables[0].entries.filter((entry) => nowTied.includes(entry.name));
    expect(new Set(tiedRows.map((entry) => entry.rank)).size).toBe(1);
  });

  it('is asked again when the unit that left was never picked: every stored pick is still tied', () => {
    const { state, roomKey, upper, lower, others } = start(field);
    const entryFirst = decide(state, ENTRY, others);
    expect(entryResolved(entryFirst)).toBe(true);

    const changed = decide(entryFirst, roomKey, [lower]);
    expect(namesOf(changed, ENTRY).sort()).toEqual([...others, upper].sort());
    expect(entryResolved(changed)).toBe(false);
    expect(heldTieDecision(changed, ENTRY, getAllTies(changed, 0)[ENTRY]).ranked).toEqual([]);
  });

  it('holds, when stored without the tied units, while every unit it names is still tied', () => {
    const { state, roomKey, lower, others } = start(field);
    const roomFirstStored = (picks: string[]) =>
      decide({ ...state, tieResolutions: { [ENTRY]: picks } }, roomKey, [lower]);

    const kept = roomFirstStored(others);
    expect(entryResolved(kept)).toBe(true);
    expect(heldTieDecision(kept, ENTRY, getAllTies(kept, 0)[ENTRY]).ranked).toEqual(others);
    expect(entryResolved(roomFirstStored(entryPicks(lower, others)))).toBe(false);
  });

  it('never makes the standings list a unit twice while the entry tie waits with a stale pick', () => {
    const { state, roomKey, lower, others } = start(field);
    const changed = decide(decide(state, ENTRY, entryPicks(lower, others)), roomKey, [lower]);
    const everyone = state.assignments[0].map((entry) => entry.name).sort();
    const ordered = orderedQualificationTable(changed).ordered.map((entry) => entry.name);
    expect([...ordered].sort()).toEqual(everyone);
    const shown = describeStandings(changed)?.tables[0].entries.map((entry) => entry.name) ?? [];
    expect([...shown].sort()).toEqual(everyone);
  });

  it('is replaced by a fresh pick, which sends exactly the entrants asked for into the bracket', () => {
    const { state, roomKey, upper, lower, others } = start(field);
    const changed = decide(decide(state, ENTRY, entryPicks(lower, others)), roomKey, [lower]);
    const fresh = entryPicks(upper, others);
    const decided = decide(changed, ENTRY, fresh);
    expect(decided.tieResolutions[ENTRY]).toEqual([...fresh, TIED_UNITS_MARK, ...namesOf(changed, ENTRY)]);
    expect(hasPendingTies(decided, 0)).toBe(false);
    expectEntrants(decided, fresh);
  });

  it('is not asked again when the room tie was decided first', () => {
    const { state, roomKey, upper, lower, others } = start(field);
    const picks = entryPicks(upper, others);
    const decided = decide(decide(state, roomKey, [lower]), ENTRY, picks);
    expect(hasPendingTies(decided, 0)).toBe(false);
    expectEntrants(decided, picks);
  });

  it('is asked again after a score edit changes the tie, and holds again when the edit is undone', () => {
    const { state, tiedRoom, upper, lower, others } = start(field);
    const picks = entryPicks(lower, others);
    const decided = decide(state, ENTRY, picks);
    const position = state.assignments[0]
      .filter((entry) => entry.room === tiedRoom)
      .findIndex((entry) => entry.name === lower);
    // One point moves from the room's winner to the lower unit of the pair: the pair is broken, the room total kept.
    const edit = (next: TournamentState, moved: number) =>
      (
        [
          [0, field.tied[0] - moved],
          [position, field.tied[position] + moved],
        ] as const
      ).reduce(
        (edited, [seat, total]) =>
          setRoundScore(
            edited,
            seatKeys(edited, tiedRoom, seat)[0],
            firstKeyScore(edited, total),
            0,
            tiedRoom,
          ),
        next,
      );

    const edited = edit(decided, 1);
    expect(namesOf(edited, ENTRY).sort()).toEqual([...others, upper].sort());
    expect(entryResolved(edited)).toBe(false);
    expect(hasPendingTies(edited, 0)).toBe(true);

    const undone = edit(edited, 0);
    expect(namesOf(undone, ENTRY).sort()).toEqual([...others, lower].sort());
    expect(entryResolved(undone)).toBe(true);
    expect(heldTieDecision(undone, ENTRY, getAllTies(undone, 0)[ENTRY]).ranked).toEqual(picks);
  });

  it('does not stop the points of a room tie being shared when its stored pick names a unit outside it', () => {
    const { state, roomKey, upper, lower } = start(field);
    const stale = { ...state, tieResolutions: { [roomKey]: ['Gone'] } };
    expect(shareTiedPoints(stale, roomKey, [upper, lower]).tieResolutions[roomKey]).toEqual([
      SHARED_TIE_MARK,
      upper,
      lower,
      TIED_UNITS_MARK,
      upper,
      lower,
    ]);
  });
});

describe('a group exit tie whose units changed', () => {
  const GROUPS = ['A', 'B', 'C', 'D'];
  /** Four groups of three sending 6: the winners, and the best 2 runners-up. */
  const exit = (tieResolutions: TournamentState['tieResolutions']) => ({
    groups: GROUPS.map((label) => ({ label, members: [1, 2, 3].map((place) => `${label}${place}`) })),
    cfg: { groupExit: 'even-split' as const, qualAdv: 6 },
    tieResolutions,
    rounds: [],
    gamemodeConfig: createDefaultTournamentState().gamemodeConfig,
  });
  const row = (name: string, totalFP: number): TournamentStanding => ({
    name,
    totalFP,
    totalScore: 0,
    played: 2,
    roomShare: 1,
  });
  /** The groups' tables with `level` the runners-up on 3 points, the other runner-up on 1. */
  const tables = (level: string[]) =>
    Object.fromEntries(
      GROUPS.map((label) => [
        label,
        [row(`${label}1`, 6), row(`${label}2`, level.includes(label) ? 3 : 1), row(`${label}3`, 0)],
      ]),
    );
  const runnersUp = (level: string[], tieResolutions: TournamentState['tieResolutions']) => {
    const state = exit(tieResolutions);
    const selection = selectGroupExit(state, tables(level));
    const tied = { players: (selection.ties[0]?.players ?? []).map((player) => player.entry) };
    return {
      through: selection.chance,
      tied: tied.players.map((player) => player.name).sort(),
      resolved: isTieResolved(GROUP_EXIT_TIE_KEY, tied, state),
    };
  };
  /** D2 then B2, picked while B2, C2 and D2 were tied: as stored now, and as stored without the tied units. */
  const stored = { [GROUP_EXIT_TIE_KEY]: ['D2', 'B2', TIED_UNITS_MARK, 'B2', 'C2', 'D2'] };
  const storedWithoutUnits = { [GROUP_EXIT_TIE_KEY]: ['D2', 'B2'] };
  const decided = { through: ['D2', 'B2'], tied: ['B2', 'C2', 'D2'], resolved: true };

  it('takes the picks while the same units are tied', () => {
    expect(runnersUp(['B', 'C', 'D'], stored)).toEqual(decided);
    expect(runnersUp(['B', 'C', 'D'], storedWithoutUnits)).toEqual(decided);
  });

  it('drops the whole decision once the tied units change, and takes it again when they return', () => {
    // B2 has left the tie and A2 joined it: D2's pick, made among other units, does not count either.
    const swapped = { through: ['A2', 'C2'], tied: ['A2', 'C2', 'D2'], resolved: false };
    expect(runnersUp(['A', 'C', 'D'], stored)).toEqual(swapped);
    expect(runnersUp(['A', 'C', 'D'], storedWithoutUnits)).toEqual(swapped);
    expect(runnersUp(['B', 'C', 'D'], stored)).toEqual(decided);
  });

  it('is asked again when a unit joins, unless it was stored without the tied units', () => {
    const joined = { tied: ['A2', 'B2', 'C2', 'D2'], resolved: false };
    expect(runnersUp(GROUPS, stored)).toEqual({ ...joined, through: ['A2', 'B2'] });
    // Both picks stand, and the tie of four asks for a third.
    expect(runnersUp(GROUPS, storedWithoutUnits)).toEqual({ ...joined, through: ['D2', 'B2'] });
  });
});
