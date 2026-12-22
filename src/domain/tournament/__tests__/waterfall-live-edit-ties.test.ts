import { describe, expect, it } from 'vitest';
import {
  computeGroupStandings,
  computeQualificationStandings,
  getAllColumnTies,
  isTieResolved,
  selectGroupExit,
} from '../advancement';
import { generateTournament } from '../generation';
import { correctPastRoom } from '../past-room-corrections';
import { setPointsByHand } from '../points-by-hand';
import { createTournamentRuntime } from '../runtime';
import { resolveTournamentTie } from '../score-edits';
import { scoreKeysForPosition } from '../scoring';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import type { TournamentState, TournamentTeam } from '../types';
import { removeRosterUnit } from '../unit-removal';
import { swapIndividual } from '../unit-swaps';
import { applyWaterfallGraphEdit } from '../waterfall-live-edit';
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

describe('a graph save that splits level units after the bracket is entered', () => {
  it('reports the run with places and destinations, and routes by the stored order (31 units)', () => {
    const state = entered(31);
    const [first, second, third] = tableOf(state);
    const table = computeQualificationStandings(state);
    expect(new Set(table.slice(0, 3).map((entry) => `${entry.totalFP}/${entry.roomShare}`)).size).toBe(1);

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

  it('reads what was level at the exit, not a pooling score or point corrected since', () => {
    const state = entered(31);
    const [first, second, third] = tableOf(state);
    const seat = (state.assignments[0] ?? []).find((entry) => entry.name === first)!;
    const [key] = scoreKeysForPosition({
      roundIndex: 0,
      room: seat.room!,
      position: 0,
      numGames: 1,
      teamSize: undefined,
    });
    const correction = correctPastRoom(state, { roundIndex: 0, room: seat.room!, scores: { [key]: 101 } }, 1);
    if (correction.status !== 'done') throw new Error(correction.message);
    const corrected = setPointsByHand(correction.state, 0, second, { points: 1, reason: 'late' });
    expect(tableOf(corrected).slice(0, 3)).not.toEqual([first, second, third]);

    const result = edited(corrected, textWith(corrected, SPLITTING_LINE));

    expect(result.splitTies.map((run) => run.map((unit) => unit.name))).toEqual([[first, second, third]]);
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

describe('a Groups line split after the bracket is entered (43 teams, fair cut)', () => {
  it('reports level units of one group place, not a 1st level with the 2nds', () => {
    let state = groupStage(43);
    while (state.rounds[state.curRound + 1]?.isGroupStage) state = pressNextRound(scoreGroupRound(state));
    state = pressNextRound(settleTies(scoreGroupRound(state)));
    const exit = state.rounds.find((round) => round.standingsRoutes)!.standingsExitOrder!;
    const standings = Object.values(computeGroupStandings(state)).flat();
    const record = (name: string) => {
      const entry = standings.find((candidate) => candidate.name === name)!;
      return `${entry.averagePoints}/${entry.roomShare}`;
    };
    const through = selectGroupExit(state, computeGroupStandings(state)).throughByGroup;
    const placeInGroup = (name: string) => 1 + through.find((group) => group.includes(name))!.indexOf(name);
    const at = (place: number) => exit[place - 1].name;
    // The 11th is the circle group's 1st, level with every 2nd that went through.
    expect([11, 12, 16].map((place) => placeInGroup(at(place)))).toEqual([1, 2, 2]);
    expect(new Set([11, 12, 16].map((place) => record(at(place)))).size).toBe(1);

    const result = edited(
      state,
      textWith(state, 'Groups: 1-6,11-12->R1, 7-10,13-16->R1C', 'Groups: 1-8->R1, 9-16->R1C'),
    );

    expect(result.splitTies).toEqual([
      [12, 13, 14, 15, 16].map((place) => ({
        name: at(place),
        place,
        destination: place === 12 ? 'R1' : 'R1C',
      })),
    ]);
  });
});
