import { absentInRoom } from './absences';
import {
  applyGroupCutoffOrder,
  selectGroupExit,
  applyQualCutoffOrder,
  computeGroupStandings,
  computeQualificationStandings,
  getAllTies,
  groupCutoffKey,
  heldCutoffPicks,
  isGroupBandKey,
  isQualCutoffKey,
  isTieResolved,
  qualStandingsRoutes,
  rankStandings,
} from './advancement';
import { isUncontestedRoom } from './room-results';
import { type GroupRoundMisses, type GroupSeats, groupRoundMisses, groupSeats } from './group-standings';
import { exitGroups } from './exit-groups';
import { correctedAfterExit } from './hand-points';
import { samePoints, sameTableStanding } from './standing-compare';
import { groupExitShapeOf, type GroupExitShape, isGroupExitCutoffKey } from './group-exit';
import { plainRoundName } from './round-name';
import { formatStandingValue, heldTieDecision, isRoomScored } from './scoring';
import { currentUnit } from './bracket-replay';
import { rosterKeys } from './roster';
import { hasEntryRound } from './rule-versions';
import type { TournamentRound, TournamentStanding, TournamentState } from './types';

/**
 * The single source for every standings display (Standings tab, Bracket
 * column, follow banner, Rankings badge). Unlike the advancement
 * calculation, it counts a current-round room only once it is fully scored.
 */

export interface StandingsDisplayTable {
  /** The tie-resolution key of this table's cut-off tie. */
  key: 'qual-cutoff' | `group-cutoff-${string}`;
  label: string;
  groupLabel?: string;
  /**
   * Cut-off order applied, ranked. `absentRounds` (indexes into state.rounds) lists the counted rounds the unit was
   * absent from its room: its cell reads "ABS". In a group stage with per-match standings, `voidRounds` lists the
   * rounds whose match was void for it ("Void") and `byeRounds` its byes ("Bye"), neither counted (a void match
   * counted as a win, for a unit with no other counted match, is a round result marked `walkover` instead).
   */
  entries: Array<
    TournamentStanding & {
      rank: number | null;
      absentRounds?: number[];
      voidRounds?: number[];
      byeRounds?: number[];
      /**
       * Where the unit stood in the table the bracket was entered from, when a correction made after that has moved it
       * (0-based, the row of the stored exit order): the Through and Out marks of the row follow it, not the row.
       */
      exitIndex?: number;
      /**
       * A group stage with per-match standings: another unit of the stage, in any group, has a different average that
       * reads the same to one decimal, so this one is shown to two (`markHundredthsAverages`). Display only.
       */
      averageNeedsHundredths?: true;
    }
  >;
  /** Units that go through; null when everyone does. */
  cut: number | null;
  /** With a waterfall Qual source: where each run of standings goes. `start` is the 0-based row the run begins at. */
  bands?: StandingsBand[];
}

export interface StandingsBand {
  start: number;
  /** The destination round's label, or "out" when the run is eliminated. */
  destination: string;
  /** The destination's group (`exit-groups.ts`), stamped when it isn't the first: destinations in the same conditions share one. */
  group?: number;
}

export interface StandingsDisplay {
  phase: 'upcoming' | 'live' | 'final';
  /** Counted rounds complete. */
  roundsDone: number;
  /** Counted rounds in the schedule. */
  roundsTotal: number;
  firstCountedRoundNum: number;
  /** The Bracket column goes right after this round. */
  lastStandingsRoundIndex: number;
  kind: StandingsKind;
  perGroup: boolean;
  /** A group stage only: how its groups send units on (so many per group, or a total shared between the groups). */
  groupExit?: GroupExitShape;
  /** A pooling round was corrected after the bracket was entered: the bracket keeps the table as it stood (past-room-corrections.ts). */
  correctedAfterExit?: boolean;
  tables: StandingsDisplayTable[];
}

/** The pooling phase that keeps standings: a qualification table, Swiss, a group stage, or the entry round of a tournament with no pooling phase. */
export type StandingsKind = 'qualification' | 'swiss' | 'groups' | 'entry-round';

function isStandingsRound(round: TournamentRound): boolean {
  return Boolean(round.isQual || round.isSwiss || round.isGroupStage);
}

/** A round whose results add to the standings: a qualification, Swiss or group round that is not marked as seeding only. */
export function isCountedRound(round: TournamentRound): boolean {
  return isStandingsRound(round) && !round.excludeFromStandings;
}

/** Which kind of standings the schedule has; null without a standings phase (no pooling: warm-ups only). */
export function standingsKind(
  state: Pick<TournamentState, 'rounds'> & Partial<Pick<TournamentState, 'gamemodeConfig'>>,
): StandingsKind | null {
  if (state.rounds.some((round) => round.isGroupStage)) return 'groups';
  if (state.rounds.some((round) => round.isSwiss)) return 'swiss';
  if (state.rounds.some((round) => round.isQual))
    return hasEntryRound(state) ? 'entry-round' : 'qualification';
  return null;
}

export function hasStandingsPhase(state: TournamentState): boolean {
  return standingsKind(state) !== null;
}

/** A round is complete once it has contested rooms and every one is fully scored. */
function isRoundFullyScored(state: TournamentState, roundIndex: number): boolean {
  const rooms = (state.rounds[roundIndex]?.rooms ?? []).map((_, index) => index + 1);
  const contested = rooms.filter((room) => !isUncontestedRoom(state, roundIndex, room));
  const occupied = contested.filter((room) =>
    (state.assignments[roundIndex] ?? []).some((entry) => entry.room === room),
  );
  return occupied.length > 0 && occupied.every((room) => isRoomScored(state, roundIndex, room));
}

function countRoundsDone(state: TournamentState, countedIndexes: number[]): number {
  return countedIndexes.filter(
    (index) => index < state.curRound || (index === state.curRound && isRoundFullyScored(state, index)),
  ).length;
}

/** The runs of consecutive standings that share a destination, in table order. */
function standingsBands(
  state: TournamentState,
  routes: NonNullable<ReturnType<typeof qualStandingsRoutes>>,
  rowCount: number,
): StandingsBand[] {
  const groups = exitGroups(state, routes);
  const bands: StandingsBand[] = [];
  for (let index = 0; index < rowCount; index += 1) {
    const route = routes[index] ?? 'eliminated';
    const destination = route === 'eliminated' ? 'out' : plainRoundName(state.rounds[route]);
    const group = route === 'eliminated' ? 0 : (groups.get(route) ?? 0);
    if (bands.at(-1)?.destination !== destination) {
      bands.push({ start: index, destination, ...(group ? { group } : {}) });
    }
  }
  return bands;
}

/** The counted rounds each unit was absent from its room in. A group stage with seats (per-match standings) credits a swapped-out unit's absences to the unit now in its seat. */
function absentRoundsByUnit(state: TournamentState, seats: GroupSeats | null): Map<string, number[]> {
  const absent = new Map<string, number[]>();
  state.rounds.forEach((round, roundIndex) => {
    if (!isCountedRound(round)) return;
    for (let room = 1; room <= round.rooms.length; room += 1) {
      for (const name of absentInRoom(state, roundIndex, room)) {
        const unit = seats?.holderOf(name) ?? name;
        absent.set(unit, [...(absent.get(unit) ?? []), roundIndex]);
      }
    }
  });
  return absent;
}

/**
 * The ranked entries with the rounds each unit was absent from marked, so a display can read "ABS". With `seats` (a
 * group stage with per-match standings) the rounds it had a void match or a bye are marked too.
 */
function withRoundMarks(
  state: TournamentState,
  entries: StandingsDisplayTable['entries'],
  seats: GroupSeats | null = null,
): StandingsDisplayTable['entries'] {
  const absent = absentRoundsByUnit(state, seats);
  const misses = seats ? groupRoundMisses(state, seats) : new Map<string, GroupRoundMisses>();
  if (absent.size === 0 && misses.size === 0) return entries;
  return entries.map((entry) => {
    const absentRounds = absent.get(entry.name);
    const missed = misses.get(entry.name);
    const counted = new Set(
      entry.rounds?.filter((result) => result.walkover).map((result) => result.roundIndex),
    );
    const voided = missed?.voided.filter((roundIndex) => !counted.has(roundIndex)) ?? [];
    return {
      ...entry,
      ...(absentRounds ? { absentRounds } : {}),
      ...(voided.length ? { voidRounds: voided } : {}),
      ...(missed?.byes.length ? { byeRounds: missed.byes } : {}),
    };
  });
}

/**
 * After a pooling round was corrected once the bracket was entered, the row each moved unit's Through or Out mark
 * follows (`exitIndex`): through a Qual source, its row of the table as it stood (the stored exit order); otherwise
 * whether the unit entered the bracket (`withEnteredMarks`). Nothing when no row moved, and in a tournament with no such
 * correction, so an ordinary table carries none.
 */
function withExitIndexes(
  state: TournamentState,
  entries: StandingsDisplayTable['entries'],
  cut: number | null,
): StandingsDisplayTable['entries'] {
  if (!correctedAfterExit(state)) return entries;
  const exit = state.rounds.find((round) => round.standingsRoutes)?.standingsExitOrder;
  if (!exit) return withEnteredMarks(state, entries, cut);
  const roster = new Set(rosterKeys(state.players));
  const rowOf = new Map(
    exit.flatMap((standing, row) => {
      const unit = currentUnit(state, roster, standing.name);
      return unit === null ? [] : [[unit, row] as const];
    }),
  );
  if (entries.every((entry, row) => rowOf.get(entry.name) === row || !rowOf.has(entry.name))) return entries;
  return entries.map((entry) => {
    const row = rowOf.get(entry.name);
    return row === undefined ? entry : { ...entry, exitIndex: row };
  });
}

/**
 * With no stored exit order (a group table, or a table into single or double elimination), the units the bracket holds:
 * in a line-up of a round after the last standings round, or in a pool waiting for one. Null before it is entered.
 */
function enteredBracketUnits(state: TournamentState): Set<string> | null {
  const last = state.rounds.map(isStandingsRound).lastIndexOf(true);
  if (last === -1) return null;
  const names = [
    ...state.assignments.slice(last + 1).flatMap((round) => round.map((entry) => entry.name)),
    ...Object.values(state.pendingBracketSeeds).flatMap((seeds) => seeds.map((seed) => seed.name)),
  ];
  if (names.length === 0) return null;
  const roster = new Set(rosterKeys(state.players));
  return new Set(names.flatMap((name) => currentUnit(state, roster, name) ?? []));
}

/**
 * After a correction moved a unit across the cut, its mark follows whether it entered the bracket: a unit that did takes
 * the mark of the first row (through), one that did not the mark of the cut row (out). Nothing when every row agrees.
 */
function withEnteredMarks(
  state: TournamentState,
  entries: StandingsDisplayTable['entries'],
  cut: number | null,
): StandingsDisplayTable['entries'] {
  const entered = enteredBracketUnits(state);
  if (!entered || cut === null) return entries;
  const agrees = (entry: StandingsDisplayTable['entries'][number], row: number) =>
    entry.rank === null || row >= cut === !entered.has(entry.name);
  if (entries.every(agrees)) return entries;
  return entries.map((entry, row) =>
    agrees(entry, row) ? entry : { ...entry, exitIndex: entered.has(entry.name) ? 0 : cut },
  );
}

function qualificationTable(state: TournamentState): StandingsDisplayTable {
  const computed = computeQualificationStandings(state, { liveRound: state.curRound });
  const ordered = applyQualCutoffOrder(computed, { ...state, qualTable: computed });
  const routes = qualStandingsRoutes(state);
  const cut = routes ? routes.length : state.cfg.qualAdv;
  // Every cut-off tie of the table counts as placing the units it picked (one key, or one per band boundary).
  const placedNames = [...heldCutoffPicks({ ...state, qualTable: computed }).values()].flat();
  return {
    key: 'qual-cutoff',
    label: state.rounds.some((round) => round.isSwiss) ? 'Swiss Standings' : 'Qualification Table',
    entries: withExitIndexes(
      state,
      withRoundMarks(state, rankStandings(ordered, new Set(placedNames))),
      cut && cut < ordered.length ? cut : null,
    ),
    cut: cut && cut < ordered.length ? cut : null,
    ...(routes ? { bands: standingsBands(state, routes, ordered.length) } : {}),
  };
}

function groupTables(state: TournamentState): StandingsDisplayTable[] {
  const computed = computeGroupStandings(state, { liveRound: state.curRound });
  const { cutByGroup } = selectGroupExit(state, computed);
  return state.groups.map((group, groupIndex) => {
    const cut = cutByGroup[groupIndex];
    const ordered = applyGroupCutoffOrder(group.label, computed[group.label] ?? [], {
      ...state,
      groupStandings: computed,
    });
    const key = groupCutoffKey(group.label);
    const picked = heldCutoffPicks({ ...state, groupStandings: computed }, group.label).get(key) ?? [];
    return {
      key,
      label: `Group ${group.label}`,
      groupLabel: group.label,
      entries: withExitIndexes(
        state,
        withRoundMarks(state, rankStandings(ordered, new Set(picked)), groupSeats(state)),
        cut && cut < ordered.length ? cut : null,
      ),
      cut: cut && cut < ordered.length ? cut : null,
    };
  });
}

/**
 * Marks the averages that one decimal would show the same as a different average of the stage (7 points in 3 matches and
 * 9 in 4 both read "2.3"). The whole stage is compared, as the group exit compares groups. Units exactly level get the
 * same mark, so they always read the same. A table without averages is left as it is.
 */
export function markHundredthsAverages(tables: StandingsDisplayTable[]): StandingsDisplayTable[] {
  const averages = tables.flatMap((table) => table.entries.flatMap((entry) => entry.averagePoints ?? []));
  const readsLikeAnother = (average: number) =>
    averages.some(
      (other) => !samePoints(other, average) && formatStandingValue(other) === formatStandingValue(average),
    );
  return tables.map((table) => ({
    ...table,
    entries: table.entries.map((entry) =>
      entry.averagePoints !== undefined && readsLikeAnother(entry.averagePoints)
        ? { ...entry, averageNeedsHundredths: true as const }
        : entry,
    ),
  }));
}

export function describeStandings(state: TournamentState): StandingsDisplay | null {
  const kind = standingsKind(state);
  if (kind === null) return null;
  const standingsIndexes = state.rounds.flatMap((round, index) => (isStandingsRound(round) ? [index] : []));
  const countedIndexes = state.rounds.flatMap((round, index) => (isCountedRound(round) ? [index] : []));
  const lastStandingsRoundIndex = standingsIndexes[standingsIndexes.length - 1];
  const perGroup = kind === 'groups';
  const tables = perGroup ? markHundredthsAverages(groupTables(state)) : [qualificationTable(state)];
  const nothingPlayed = tables.every((table) => table.entries.every((entry) => entry.totalFP === null));
  const phase = state.curRound > lastStandingsRoundIndex ? 'final' : nothingPlayed ? 'upcoming' : 'live';
  return {
    phase,
    roundsDone: countRoundsDone(state, countedIndexes),
    roundsTotal: countedIndexes.length,
    firstCountedRoundNum: state.rounds[countedIndexes[0] ?? standingsIndexes[0]].roundNum,
    lastStandingsRoundIndex,
    kind,
    perGroup,
    ...(perGroup ? { groupExit: groupExitShapeOf(state) } : {}),
    ...(correctedAfterExit(state) ? { correctedAfterExit: true } : {}),
    tables,
  };
}

/** The run of a Qual source's table that row `index` (0-based) falls in. */
export function standingsBandAt(bands: StandingsBand[], index: number): StandingsBand {
  return [...bands].reverse().find((candidate) => candidate.start <= index) ?? bands[0];
}

/**
 * Whether row `index` (0-based) of a table is out: in an "out" run of a Qual source, else past the cut. The one test
 * behind the table's red rows (`standingsRowResult`) and Rankings' eliminations at a complete cut.
 */
export function isStandingsRowOut(
  table: Pick<StandingsDisplayTable, 'bands' | 'cut'>,
  index: number,
): boolean {
  if (table.bands && table.bands.length > 0) return standingsBandAt(table.bands, index).destination === 'out';
  return table.cut !== null && index >= table.cut;
}

/** The counted rounds a table shows (indexes into state.rounds): every counted pooling round, or for a group the counted group-stage rounds in which that group plays a match. */
export function tableRoundIndexes(state: TournamentState, table: StandingsDisplayTable): number[] {
  return state.rounds.flatMap((round, index) => {
    if (!isCountedRound(round)) return [];
    const groupPlays = (round.matches ?? []).some((match) => match.group === table.groupLabel);
    return table.groupLabel === undefined || groupPlays ? [index] : [];
  });
}

/** Where a unit stands: null when it isn't in any table or has no rank yet. `insideCut` is null when everyone goes through. */
export function standingFor(
  display: StandingsDisplay,
  name: string,
): { rank: number; groupLabel?: string; insideCut: boolean | null } | null {
  for (const table of display.tables) {
    const index = table.entries.findIndex((entry) => entry.name === name);
    if (index === -1) continue;
    const { rank } = table.entries[index];
    if (rank === null) return null;
    return {
      rank,
      groupLabel: table.groupLabel,
      insideCut: table.cut === null ? null : index < table.cut,
    };
  }
  return null;
}

export interface CutTieMarks {
  /** Units placed by a resolved cut-off tie: everything level with a picked unit, in any phase. */
  placed: string[];
  /** Members of a cut-off tie cluster still waiting for the organiser's pick. */
  pending: string[];
}

/** The picks that place units at a displayed table's cut-off ties as its rows stand, per tie key. */
export function tableCutoffPicks(
  state: TournamentState,
  tables: StandingsDisplayTable[],
  table: StandingsDisplayTable,
): Map<string, string[]> {
  const groupStandings = Object.fromEntries(tables.map((entry) => [entry.groupLabel ?? '', entry.entries]));
  return heldCutoffPicks({ ...state, qualTable: table.entries, groupStandings }, table.groupLabel);
}

/** The keys of a table's cut-off ties among the round's ties: the qualification table has one per band boundary. */
function tieKeysOf(ties: Record<string, unknown>, table: StandingsDisplayTable): string[] {
  return table.key === 'qual-cutoff' ? Object.keys(ties).filter(isQualCutoffKey) : [table.key];
}

/** The units of the group exit's ties between groups (one per level, or one merged), as decided or still pending. */
function exitTieNames(
  ties: ReturnType<typeof getAllTies>,
  state: TournamentState,
): { decided: string[]; pending: string[] } {
  const decided: string[] = [];
  const pending: string[] = [];
  for (const [key, cluster] of Object.entries(ties)) {
    if (!isGroupExitCutoffKey(key)) continue;
    const names = cluster.players.map((player) => player.name);
    (isTieResolved(key, cluster, state) ? decided : pending).push(...names);
  }
  return { decided, pending };
}

/** Tie marks per table key, for the Standings tab. */
export function cutTieMarks(state: TournamentState, display: StandingsDisplay): Record<string, CutTieMarks> {
  const ties = getAllTies(state, state.curRound);
  return Object.fromEntries(
    display.tables.map((table) => {
      const keys = tieKeysOf(ties, table);
      const picked = [...tableCutoffPicks(state, display.tables, table).values()].flat();
      const pickedEntries = table.entries.filter((entry) => picked.includes(entry.name));
      const unresolved = keys.flatMap((key) => {
        const cluster = ties[key];
        return cluster && !isTieResolved(key, cluster, state) ? [cluster] : [];
      });
      const exit = exitTieNames(ties, state);
      // A Groups line's band-boundary ties sit across the groups' tables, like the tie at the last spot.
      const bandKeys = Object.keys(ties).filter(isGroupBandKey);
      const bandPending = bandKeys.flatMap((key) => {
        const cluster = ties[key];
        return cluster && !isTieResolved(key, cluster, state)
          ? cluster.players.map((player) => player.name)
          : [];
      });
      const pending = [
        ...unresolved.flatMap((cluster) => cluster.players.map((player) => player.name)),
        ...exit.pending,
        ...bandPending,
      ];
      // A cluster still waiting for a pick shows only "pending", never a partial placement.
      const placed = table.entries
        .filter(
          (entry) =>
            !pending.includes(entry.name) &&
            pickedEntries.some((pickedEntry) => sameTableStanding(pickedEntry, entry)),
        )
        .map((entry) => entry.name);
      // A decided tie at a chance spot places the units level for it, whichever group's table they are in.
      const exitPlaced = table.entries.filter((entry) => exit.decided.includes(entry.name));
      // A band tie decided places every unit it holds; one still being decided places only the picks so far.
      const bandPlacedNames = bandKeys.flatMap((key) => {
        const cluster = ties[key];
        if (!cluster) return [];
        return isTieResolved(key, cluster, state)
          ? cluster.players.map((player) => player.name)
          : heldTieDecision(state, key, cluster).ranked;
      });
      const bandPlaced = table.entries.filter(
        (entry) => bandPlacedNames.includes(entry.name) && !bandPending.includes(entry.name),
      );
      return [
        table.key,
        {
          placed: [
            ...new Set([
              ...placed,
              ...exitPlaced.map((entry) => entry.name),
              ...bandPlaced.map((entry) => entry.name),
            ]),
          ],
          pending,
        },
      ];
    }),
  );
}
