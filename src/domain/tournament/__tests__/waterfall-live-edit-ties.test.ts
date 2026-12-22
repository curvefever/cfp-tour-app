import { describe, expect, it } from 'vitest';
import {
  computeGroupStandings,
  computeQualificationStandings,
  getAllColumnTies,
  isTieResolved,
  selectGroupExit,
} from '../advancement';
import { generateTournament } from '../generation';
import { correctPastRoom, redrawAfterCorrection } from '../past-room-corrections';
import { setPointsByHand } from '../points-by-hand';
import { createTournamentRuntime } from '../runtime';
import { resolveTournamentTie } from '../score-edits';
import { scoreKeysForPosition } from '../scoring';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import type { TournamentState, TournamentTeam } from '../types';
import { removeRosterUnit } from '../unit-removal';
import { swapIndividual } from '../unit-swaps';
import { applyWaterfallGraphEdit } from '../waterfall-live-edit';
import { splitTies } from '../waterfall-live-edit-exit';
import { renameChecked } from './consistency';
import { pressNextRound } from './play-through';
import { ALL_ROUTED_GRAPHS, buildQualWaterfall } from './qual-waterfall';
import { startedState } from './test-fixtures';

const GRAPH = `
ROUNDS:
X = 8
Y = 8
Final = 8 FINAL

ROUTES:
Qual: 1-8->X, 9-16->Y
X: 1-4->Final, 5-8->eliminated
Y: 1-4->Final, 5-8->eliminated
`;

const OLD_LINE = 'Qual: 1-8->X, 9-16->Y';
/** Keeps places 1 and 2 in X and moves 3 and 4 to Y. */
const SPLITTING_LINE = 'Qual: 1-2,5-10->X, 3-4,11-16->Y';
/** Keeps place 1 in X and moves 2 and 3 to Y. */
const SPLIT_AFTER_FIRST = 'Qual: 1,4-10->X, 2-3,11-16->Y';

/** Each room's scores by seat. */
type ScoresOf = (room: number, seats: number) => number[];

/** Scores the round in play. */
function scoreRooms(state: TournamentState, scoresOf: ScoresOf): TournamentState {
  const round = state.rounds[state.curRound];
  const scores = { ...state.scores };
  round.rooms.forEach((seats, index) => {
    scoresOf(index + 1, seats).forEach((value, position) => {
      const [key] = scoreKeysForPosition({
        roundIndex: state.curRound,
        room: index + 1,
        position,
        numGames: round.numGames ?? 1,
        teamSize: undefined,
      });
      scores[key] = value;
    });
  });
  return { ...state, scores };
}

/** The three rooms of 8 have level winners (the same score out of the same total); every other place differs. */
function levelWinners(room: number): number[] {
  if (room === 4) return [90, 65, 55, 45, 35, 25, 15];
  return [100, 70 + room, 60 - room, 50 + 3 * room, 40 - 3 * room, 22 + 2 * room, 20 - 2 * room, 10];
}

/** Every room scored the same way by seat: each place is level across rooms of one size. */
function alike(_room: number, seats: number): number[] {
  return Array.from({ length: seats }, (_, position) => 1000 - 100 * position);
}

function settleTies(state: TournamentState): TournamentState {
  let next = state;
  for (const [key, tie] of Object.entries(getAllColumnTies(state))) {
    for (const player of tie.players) {
      if (isTieResolved(key, tie, next)) break;
      next = resolveTournamentTie(next, key, player.name);
    }
  }
  return next;
}

function scoredQual(count: number, scoresOf: ScoresOf = levelWinners, graph = GRAPH): TournamentState {
  const start = buildQualWaterfall(count, graph, { qualRoundsOverride: '1', nonCountingRounds: '0' });
  return scoreRooms(start, scoresOf);
}

function entered(count: number, scoresOf: ScoresOf = levelWinners, graph = GRAPH): TournamentState {
  return pressNextRound(settleTies(scoredQual(count, scoresOf, graph)));
}

/** The units in the order of the table, place 1 first. */
const tableOf = (state: TournamentState) => computeQualificationStandings(state).map((entry) => entry.name);

const textWith = (state: TournamentState, line: string, from = OLD_LINE) =>
  state.settings!.waterfallGraph.replace(from, line);

function edited(state: TournamentState, text: string) {
  const result = applyWaterfallGraphEdit(state, text);
  if (!result.ok) throw new Error(result.error);
  return result;
}

/** The places of each run a save of this line reports. */
const reportedPlaces = (state: TournamentState, line: string, from = OLD_LINE) =>
  edited(state, textWith(state, line, from)).splitTies.map((run) => run.map((unit) => unit.place));

/** The state with the unit's score in the qualification round typed again, as a correction of that past room. */
function correctScore(state: TournamentState, name: string, value: number): TournamentState {
  const entries = state.assignments[0] ?? [];
  const room = entries.find((entry) => entry.name === name)!.room!;
  const position = entries.filter((entry) => entry.room === room).findIndex((entry) => entry.name === name);
  const [key] = scoreKeysForPosition({ roundIndex: 0, room, position, numGames: 1, teamSize: undefined });
  const correction = correctPastRoom(state, { roundIndex: 0, room, scores: { [key]: value } }, 1);
  if (correction.status !== 'done') throw new Error(correction.message);
  return correction.state;
}

/** The bracket entered again from the corrected qualification round. */
function redrawn(state: TournamentState): TournamentState {
  const result = redrawAfterCorrection(state);
  if (result.status !== 'redrawn') throw new Error(result.status);
  return result.state;
}

/** The first unit seated in the room of the qualification round. */
const firstSeatOf = (state: TournamentState, room: number) =>
  (state.assignments[0] ?? []).find((entry) => entry.room === room)!.name;

/** The tournament as one that entered its bracket before the level runs were stored holds it. */
function storedBeforeLevelRuns(state: TournamentState): TournamentState {
  return {
    ...state,
    rounds: state.rounds.map((round) =>
      round.standingsExitOrder
        ? {
            ...round,
            standingsExitOrder: round.standingsExitOrder.map(({ name, roomShare }) => ({ name, roomShare })),
          }
        : round,
    ),
  };
}

describe('a graph save that splits level units after the bracket is entered', () => {
  it('reports the run with places and destinations, and routes by the stored order (31 units)', () => {
    const state = entered(31);
    const [first, second, third] = tableOf(state);
    const stored = state.rounds[0].standingsExitOrder!;
    expect(stored.slice(0, 4).map((entry) => entry.levelRun)).toEqual([0, 0, 0, undefined]);

    const result = edited(state, textWith(state, SPLITTING_LINE));

    expect(result.splitTies).toEqual([
      [
        { name: first, place: 1, destination: 'X' },
        { name: second, place: 2, destination: 'X' },
        { name: third, place: 3, destination: 'Y' },
      ],
    ]);
    const x = result.state.rounds.findIndex((round) => round.customLabel === 'X');
    const inX = (result.state.assignments[x] ?? []).map((entry) => entry.name);
    const exit = state.rounds[0].standingsExitOrder!.map((entry) => entry.name);
    expect(inX.sort()).toEqual([...exit.slice(0, 2), ...exit.slice(4, 10)].sort());
  });

  it('reports nothing when the new line keeps the level units together, whoever else it splits', () => {
    const state = entered(31);
    const result = edited(state, textWith(state, 'Qual: 1-3,6-10->X, 4-5,11-16->Y'));
    expect(result.splitTies).toEqual([]);
  });

  it('reports nothing when the line is left as it was', () => {
    const state = entered(31);
    expect(edited(state, state.settings!.waterfallGraph).splitTies).toEqual([]);
  });

  it('reports nothing before the bracket is entered: the Bracket asks with a tie card', () => {
    const state = scoredQual(31);
    const result = edited(state, textWith(state, SPLITTING_LINE));
    expect(result.splitTies).toEqual([]);
    const ties = getAllColumnTies(result.state);
    expect(Object.keys(ties)).toContain('qual-band-1');
    expect(isTieResolved('qual-band-1', ties['qual-band-1'], result.state)).toBe(false);
  });

  it('keeps the places at the exit when a unit of the run has withdrawn', () => {
    const state = entered(31);
    const [first, second, third] = tableOf(state);
    const withdrawn = removeRosterUnit(state, first);
    const result = edited(withdrawn, textWith(withdrawn, SPLITTING_LINE));
    expect(result.splitTies).toEqual([
      [
        { name: second, place: 2, destination: 'X' },
        { name: third, place: 3, destination: 'Y' },
      ],
    ]);
  });

  it.each([31, 37, 43])('lists a unit of the run renamed since under its new name (%i units)', (count) => {
    const state = entered(count, alike, GRAPH);
    const before = edited(state, textWith(state, SPLITTING_LINE)).splitTies;
    const level = before[0][0].name;
    const renamed = renameChecked(state, level, 'Newname');

    expect(edited(renamed, textWith(renamed, SPLITTING_LINE)).splitTies).toEqual(
      before.map((run) => run.map((unit) => (unit.name === level ? { ...unit, name: 'Newname' } : unit))),
    );
  });

  it('reads what was level at the exit, not a pooling score or point corrected since', () => {
    const state = entered(31);
    const [first, second, third] = tableOf(state);
    const corrected = setPointsByHand(correctScore(state, first, 101), 0, second, {
      points: 1,
      reason: 'late',
    });
    expect(tableOf(corrected).slice(0, 3)).not.toEqual([first, second, third]);

    const result = edited(corrected, textWith(corrected, SPLITTING_LINE));

    expect(result.splitTies.map((run) => run.map((unit) => unit.name))).toEqual([[first, second, third]]);
  });

  it('knows a point set before the entry and cleared since', () => {
    const before = scoredQual(31);
    const third = tableOf(before)[2];
    const penalised = setPointsByHand(before, 0, third, { points: 9, reason: 'late' });
    const cleared = setPointsByHand(pressNextRound(settleTies(penalised)), 0, third, null);

    expect(reportedPlaces(cleared, SPLIT_AFTER_FIRST)).toEqual([[1, 2]]);
  });

  it('keeps a room tie decided at the exit, though a later correction breaks it', () => {
    const before = scoredQual(31, (room) => {
      if (room === 1) return [100, 100, 59, 53, 37, 24, 18, 10];
      return room === 4 ? levelWinners(4) : [100, 100 - room, 59 + room, 53, 37, 24, 18, 10];
    });
    const [winner, other] = (before.assignments[0] ?? [])
      .filter((entry) => entry.room === 1)
      .map((entry) => entry.name);
    const roomTie = Object.keys(getAllColumnTies(before)).find((key) => key.startsWith('r0-rm1'))!;
    const state = pressNextRound(settleTies(resolveTournamentTie(before, roomTie, other)));

    expect(reportedPlaces(correctScore(state, winner, 90), SPLIT_AFTER_FIRST)).toEqual([[1, 2, 3]]);
  });

  it('reads the corrected table once the bracket is entered again: a tie the correction ended', () => {
    const state = entered(31);
    const again = redrawn(correctScore(state, tableOf(state)[0], 101));

    // The corrected winner is alone in 1st; 2nd and 3rd are still level and stay together in Y.
    expect(reportedPlaces(again, SPLIT_AFTER_FIRST)).toEqual([]);
  });

  it('reads the corrected table once the bracket is entered again: a tie the correction made', () => {
    const state = entered(31, (room) =>
      room === 1 ? [101, 71, 59, 53, 37, 24, 18, 10] : levelWinners(room),
    );
    const again = redrawn(correctScore(state, firstSeatOf(state, 1), 100));

    expect(reportedPlaces(again, SPLIT_AFTER_FIRST)).toEqual([[1, 2, 3]]);
  });

  it('lists none for a tournament that entered its bracket before the level units were stored', () => {
    const state = entered(31);
    const text = textWith(state, SPLITTING_LINE);
    const old = edited(storedBeforeLevelRuns(state), text);

    expect(old.splitTies).toEqual([]);
    const seated = (saved: TournamentState) =>
      saved.assignments.map((entries) => (entries ?? []).map((entry) => entry.name).sort());
    expect(seated(old.state)).toEqual(seated(edited(state, text).state));
  });

  it('leaves out a run the old line already cut and the organiser decided (37 units)', () => {
    const before = scoredQual(37, alike);
    const table = computeQualificationStandings(before);
    expect(`${table[15].totalFP}/${table[15].roomShare}`).toBe(`${table[16].totalFP}/${table[16].roomShare}`);
    const state = pressNextRound(settleTies(before));

    const result = edited(state, textWith(state, 'Qual: 1-8->X, 9-15,17->Y'));

    expect(result.splitTies).toEqual([]);
  });

  it('leaves a swapped-in unit out: it did not finish level with anyone (37 units)', () => {
    const state = entered(37, alike, ALL_ROUTED_GRAPHS[37]);
    // Places 3, 4 and 5 are level.
    const [, , third, fourth, fifth] = tableOf(state);
    const swapped = swapIndividual(state, third, 'Z');
    expect(swapped).not.toBe(state);

    const result = edited(
      swapped,
      textWith(swapped, 'Qual: 1-4,6-17->R1, 5,18-37->R1C', 'Qual: 1-16->R1, 17-37->R1C'),
    );

    expect(result.splitTies).toEqual([
      [
        { name: fourth, place: 4, destination: 'R1' },
        { name: fifth, place: 5, destination: 'R1C' },
      ],
    ]);
  });
});

const GROUPS_GRAPH = `
ROUNDS:
R1 = 4x2
R1C = 4x2
R2 = 4x2
R3 = 2x2
Final = 2 FINAL

ROUTES:
Groups: 1-8->R1, 9-16->R1C
R1.A: 1->R2
R1.B: 1->R2
R1.C: 1->R2
R1.D: 1->R2
R1C.A: 1->R2
R1C.B: 1->R2
R1C.C: 1->R2
R1C.D: 1->R2
R2.A: 1->R3
R2.B: 1->R3
R2.C: 1->R3
R2.D: 1->R3
R3.A: 1->Final
R3.B: 1->Final
`;

function groupStage(count: number): TournamentState {
  const teams: TournamentTeam[] = Array.from({ length: count }, (_, index) => ({
    teamId: `t${index + 1}`,
    teamName: `Team ${index + 1}`,
    members: Array.from({ length: 4 }, (_, slot) => ({ name: `p${index}-${slot}` })),
  }));
  return startedState(
    generateTournament(
      createDefaultTournamentState({ confirmedCount: count, players: teams }),
      createDefaultSetup({
        gameFormat: 'team-4v4',
        poolingPhase: 'group-stage',
        groupSize: '4',
        oddCountStrategy: 'bye',
        scheduleLogic: 'waterfall-bracket',
        waterfallGraph: GROUPS_GRAPH,
        groupExit: 'fair-cut',
      }),
      createTournamentRuntime(),
    ),
  );
}

/** Each match 30 to 20 for the team listed earlier in its group, but the first group's top three beat each other in a circle. */
function scoreGroupRound(state: TournamentState): TournamentState {
  const round = state.rounds[state.curRound];
  const scores = { ...state.scores };
  const entries = state.assignments[state.curRound] ?? [];
  round.rooms.forEach((_, index) => {
    const pair = entries.filter((entry) => entry.room === index + 1).map((entry) => entry.name);
    const group = state.groups.findIndex((candidate) => candidate.members.includes(pair[0]));
    const [a, b] = pair.map((name) => state.groups[group].members.indexOf(name));
    const circle = group === 0 && Math.max(a, b) < 3;
    const firstWins = circle ? (a + 1) % 3 === b : a < b;
    pair.forEach((_name, position) => {
      for (const key of scoreKeysForPosition({
        roundIndex: state.curRound,
        room: index + 1,
        position,
        numGames: round.numGames ?? 1,
        teamSize: 4,
      })) {
        scores[key] = (position === 0) === firstWins ? 30 : 20;
      }
    });
  });
  return { ...state, scores };
}

/** The group stage played out and the bracket entered. */
function enteredGroups(count: number): TournamentState {
  let state = groupStage(count);
  while (state.rounds[state.curRound + 1]?.isGroupStage) state = pressNextRound(scoreGroupRound(state));
  return pressNextRound(settleTies(scoreGroupRound(state)));
}

const exitNameAt = (state: TournamentState, place: number) =>
  state.rounds.find((round) => round.standingsRoutes)!.standingsExitOrder![place - 1].name;

const OLD_GROUPS_LINE = 'Groups: 1-8->R1, 9-16->R1C';
/** Splits the 2nds (places 12 to 16), and sends the 11th, a 1st, with the 12th. */
const SPLITTING_GROUPS_LINE = 'Groups: 1-6,11-12->R1, 7-10,13-16->R1C';

describe('a Groups line split after the bracket is entered (43 teams, fair cut)', () => {
  it('reports level units of one group place, not a 1st level with the 2nds', () => {
    const state = enteredGroups(43);
    const standings = Object.values(computeGroupStandings(state)).flat();
    const record = (name: string) => {
      const entry = standings.find((candidate) => candidate.name === name)!;
      return `${entry.averagePoints}/${entry.roomShare}`;
    };
    const through = selectGroupExit(state, computeGroupStandings(state)).throughByGroup;
    const placeInGroup = (name: string) => 1 + through.find((group) => group.includes(name))!.indexOf(name);
    const at = (place: number) => exitNameAt(state, place);
    // The 11th is the circle group's 1st, level with every 2nd that went through.
    expect([11, 12, 16].map((place) => placeInGroup(at(place)))).toEqual([1, 2, 2]);
    expect(new Set([11, 12, 16].map((place) => record(at(place)))).size).toBe(1);

    const result = edited(state, textWith(state, SPLITTING_GROUPS_LINE, OLD_GROUPS_LINE));

    expect(result.splitTies).toEqual([
      [12, 13, 14, 15, 16].map((place) => ({
        name: at(place),
        place,
        destination: place === 12 ? 'R1' : 'R1C',
      })),
    ]);
  });

  // Either withdrawal moves a 2nd up to 1st of its group today; the run stored at the entry does not follow.
  it.each([1, 11])('still reports the 2nds after the 1st at place %i withdraws', (place) => {
    const state = enteredGroups(43);
    const left = removeRosterUnit(state, exitNameAt(state, place));

    expect(reportedPlaces(left, SPLITTING_GROUPS_LINE, OLD_GROUPS_LINE)).toEqual([[12, 13, 14, 15, 16]]);
  });
});

describe('who was decided, after a withdrawal or an earlier save', () => {
  it('lists nothing for a run a tie card ranked in full, though one of it has withdrawn', () => {
    const state = entered(31, levelWinners, GRAPH.replace(OLD_LINE, SPLIT_AFTER_FIRST));
    const left = removeRosterUnit(state, exitNameAt(state, 1));

    expect(reportedPlaces(left, 'Qual: 2,4-10->X, 1,3,11-16->Y', SPLIT_AFTER_FIRST)).toEqual([]);
  });

  it('lists the units an earlier save kept together when the next save splits them', () => {
    const state = entered(31);
    const first = edited(state, textWith(state, SPLITTING_LINE)).state;

    expect(reportedPlaces(first, 'Qual: 1,5-11->X, 2-4,12-16->Y', SPLITTING_LINE)).toEqual([[1, 2]]);
  });

  it('never lists units that were level with nobody, though the old line sent everyone to one round', () => {
    const state = storedBeforeLevelRuns(entered(31));
    const everyone = Array.from({ length: 31 }, () => 1);
    const halved = [...everyone.slice(0, 16), ...everyone.slice(16).map(() => 2)];

    expect(splitTies(state, everyone, halved, state.rounds)).toEqual([]);
  });
});
