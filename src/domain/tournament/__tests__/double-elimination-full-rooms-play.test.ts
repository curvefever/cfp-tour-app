import { describe, expect, it } from 'vitest';
import { bracketBoxes, shownRoundNumbers } from '../bracket';
import { goBack } from '../go-back';
import { applyAdvancementEdit } from '../live-advancement-edit';
import { drawnAheadStatus } from '../redraw';
import { advanceTournamentRound } from '../transitions';
import type { TournamentState } from '../types';
import { expectConsistent } from './consistency';
import { FULL_ROOMS_PLANS } from './full-rooms-shared-fixtures';
import {
  buildState,
  onRulesVersion2,
  playWithRemovals,
  pressNextRound,
  scoreCurrentRound,
  settleFairCutTies,
  type SweepConfig,
} from './play-through';

/**
 * A shared-Final double elimination planned in full rooms, played on the real engine: this format's second losers
 * round in a row takes no new drops.
 */

/** The four formats of three or more teams a room, with the size of their full room. */
const FORMATS = [
  ['team-2v2v2', 3],
  ['team-3v3v3', 3],
  ['team-2v2v2v2', 4],
  ['team-2v2v2v2v2', 5],
] as const;

type Format = (typeof FORMATS)[number][0];

function teamsAt(
  count: number,
  gameFormat: Format,
  poolingPhase: 'none' | 'qual-table' = 'none',
): SweepConfig {
  return {
    label: `${gameFormat} ${count}`,
    count,
    teams: true,
    setup: {
      gameFormat,
      scheduleLogic: 'double-elimination-shared-final',
      poolingPhase,
      qualAdv: String(count),
    },
  };
}

/** Where the bracket starts: after the two warm-up rounds of a tournament with no pooling phase. */
const bracketStart = (state: TournamentState) => state.rounds.findIndex((round) => round.bracket);

/** The bracket rounds as the reference writes them. */
const bracketText = (state: TournamentState) =>
  state.rounds
    .filter((round) => round.bracket)
    .map((round) => `${round.bracket === 'winners' ? 'W' : 'L'}${round.players}>${round.advTotal}`)
    .join(' ');

/** The bracket rounds and the Final. */
const shape = (state: TournamentState) =>
  state.rounds
    .slice(bracketStart(state))
    .map((round) => `${round.bracket?.[0] ?? 'F'}${round.players}>${round.advTotal}`)
    .join(' ');

/** The units of each room of a round, in no order. */
const roomsOf = (state: TournamentState, roundIndex: number) =>
  (state.rounds[roundIndex].rooms ?? []).map((_, room) =>
    (state.assignments[roundIndex] ?? [])
      .filter((entry) => entry.room === room + 1)
      .map((entry) => entry.name)
      .sort(),
  );

/** Every state on the way from `start` to the Final, one for each round in play. */
function statesToFinal(start: TournamentState, teamSize: number): TournamentState[] {
  const states = [start];
  let state = start;
  while (!state.rounds[state.curRound].isFinal) {
    state = pressNextRound(settleFairCutTies(scoreCurrentRound(state, teamSize)));
    expectConsistent(state);
    states.push(state);
  }
  return states;
}

describe('shared Final in full rooms: 24 teams in 2v2v2v2', () => {
  const start = buildState(teamsAt(24, 'team-2v2v2v2')) as TournamentState;

  it('plans nine rounds with the Final, two losers rounds after the fourth winners round', () => {
    expect(shape(start)).toBe('w24>12 w12>8 l16>8 w8>4 l12>6 w4>2 l8>4 l4>2 F4>1');
    expect(shownRoundNumbers(start).slice(2)).toEqual(['3', '4', '4', '5', '5', '6', '6.1', '6.2', '7']);
    expect(bracketBoxes(start)).toContainEqual({
      kind: 'wave',
      winnersRoundIndex: 7,
      losersRoundIndices: [8, 9],
    });
  });

  it('sends the first of the two losers rounds to the second, and no drop to the second', () => {
    expect(bracketStart(start)).toBe(2);
    expect(start.rounds[7].losersTo).toBe(8);
    expect(start.rounds[8]).toMatchObject({ winnersTo: 9, losersTo: null });
    expect(start.rounds[9]).toMatchObject({ winnersTo: 10, losersTo: null });
    expect(start.rounds.filter((round) => round.losersTo === 9)).toEqual([]);
  });

  it('plays to the Final with every planned seat filled', () => {
    const states = statesToFinal(start, 2);
    expect(states).toHaveLength(start.rounds.length);
    states.forEach((state, index) => {
      expect(roomsOf(state, index).map((room) => room.length)).toEqual(start.rounds[index].rooms);
    });
  });

  it('goes back from every round and draws it again', () => {
    const states = statesToFinal(start, 2);
    states.slice(1).forEach((state, index) => {
      const back = goBack(state);
      expect(back.curRound).toBe(index);
      expect(drawnAheadStatus(back, index)).toBe('redraw');
      const again = advanceTournamentRound(back);
      expect(again.status).toBe('advanced');
      if (again.status !== 'advanced') return;
      expectConsistent(again.state);
      expect(roomsOf(again.state, index + 1)).toEqual(roomsOf(state, index + 1));
    });
  });
});

describe('shared Final in full rooms: awkward entries in every format', () => {
  it.each(FORMATS)(
    '%s: generates 31, 37, 43 and 53 teams, after a table and with no pooling',
    (format, full) => {
      for (const count of [31, 37, 43, 53]) {
        for (const pooling of ['none', 'qual-table'] as const) {
          const state = buildState(teamsAt(count, format, pooling)) as TournamentState;
          expect(bracketText(state), `${count} ${pooling}`).toBe(FULL_ROOMS_PLANS[`${full},2`][count]);
          const sizes = state.rounds.filter((round) => round.bracket).flatMap((round) => round.rooms);
          expect(sizes.every((size) => size === full || size === full - 1)).toBe(true);
        }
      }
    },
  );

  it.each([
    ['team-2v2v2', 2],
    ['team-2v2v2v2', 2],
  ] as const)('%s: 37 teams reach the Final with a withdrawal in each bracket', (format, teamSize) => {
    const start = buildState(teamsAt(37, format)) as TournamentState;
    const winners = start.rounds.findIndex((round) => round.bracket === 'winners');
    const losers = start.rounds.findIndex((round) => round.bracket === 'losers');
    const played = playWithRemovals(start, teamSize, [winners, losers]);
    expect(played.outcome).toEqual({ kind: 'ok' });
    expect(played.state.curRound).toBe(start.rounds.length - 1);
    const final = played.state.rounds[played.state.curRound];
    expect(played.state.assignments[played.state.curRound]).toHaveLength(final.players);
    expect(final.players).toBe(start.rounds[start.rounds.length - 1].players);
  });
});

describe('shared Final: a tournament on rules version 2', () => {
  const table = () => buildState(teamsAt(24, 'team-2v2v2v2', 'qual-table')) as TournamentState;
  const editedTo20 = (state: TournamentState) => {
    const edited = applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '20', targetsText: '' });
    if (!edited.ok) throw new Error(edited.error);
    return edited.state;
  };

  it('keeps its plan in rooms of mixed sizes, a live edit included', () => {
    const stored = onRulesVersion2(table());
    expect(bracketText(stored)).toBe(
      'W24>18 W18>13 L11>9 W13>9 L13>10 W9>7 L12>8 W7>6 L9>6 W6>4 L8>6 W4>3 L7>5 W3>2 L6>2',
    );
    expect(bracketText(editedTo20(stored))).toBe(
      'W20>14 W14>10 L10>8 W10>7 L11>8 W7>6 L9>6 W6>4 L8>6 W4>3 L7>5 W3>2 L6>2',
    );
  });

  it('is what rules version 3 plans in full rooms, a live edit included', () => {
    const state = table();
    expect(bracketText(state)).toBe(FULL_ROOMS_PLANS['4,2'][24]);
    expect(bracketText(editedTo20(state))).toBe(FULL_ROOMS_PLANS['4,2'][20]);
  });
});
