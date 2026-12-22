import { describe, expect, it } from 'vitest';
import { getAllColumnTies, getAllTies } from '../../domain/tournament/advancement';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { fairCutTieKey } from '../../domain/tournament/fair-cut';
import { roundsInPlay } from '../../domain/tournament/round-columns';
import { describeStandings } from '../../domain/tournament/standings-display';
import {
  atEntry,
  scoreTied,
  THREE_CHAIN_GRAPH,
} from '../../domain/tournament/__tests__/dependency-play-fixtures';
import {
  firstEliminationIndex,
  generate,
  scoreRooms,
  SE_FFA,
} from '../../domain/tournament/__tests__/fair-cut-fixtures';
import {
  buildState,
  pressNextRound,
  scoreCurrentRound,
} from '../../domain/tournament/__tests__/play-through';
import { withDependencyPlay } from '../../domain/tournament/__tests__/qual-waterfall';
import type { TournamentState } from '../../domain/tournament/types';
import { pointsCell } from '../tournament/components/standings-text';
import { fairCutTieHeading } from './fair-cut-tie-heading';
import { roomLabelInPlay, tieHeading, tiedRoomName } from './tie-heading';

/** The heading a tie's card and its chip on the Decided strip share. */

const QUAL_ONE_ROUND = {
  poolingPhase: 'qual-table',
  qualRoundsOverride: '1',
  nonCountingRounds: '0',
} as const;

function ffa(count: number): TournamentState {
  return buildState({
    label: `FFA ${count}`,
    count,
    teams: false,
    setup: { ...QUAL_ONE_ROUND, qualAdv: '24' },
  }) as TournamentState;
}

describe('tieHeading', () => {
  it('names the room and the score of a room tie (FFA of 37)', () => {
    const scored = scoreCurrentRound(ffa(37), 0);
    const state = { ...scored, scores: { ...scored.scores, 'r0-rm2-p2': scored.scores['r0-rm2-p1'] } };
    const [key, tie] = Object.entries(getAllColumnTies(state)).find(([name]) =>
      name.startsWith('r0-rm2-'),
    ) as [string, Parameters<typeof tieHeading>[2]];
    expect(tieHeading(state, key, tie)).toBe(
      `⚠ Tie-break required — Room B (score ${(tie as { score: number }).score})`,
    );
  });

  it('words the cut-off tie of the qualification table (FFA of 43)', () => {
    const built = ffa(43);
    const scores: Record<string, number> = {};
    const seen = new Map<number, number>();
    for (const entry of built.assignments[0]) {
      const room = entry.room as number;
      const position = seen.get(room) ?? 0;
      seen.set(room, position + 1);
      scores[`r0-rm${room}-p${position}`] = 1000 - 100 * position;
    }
    const state = { ...built, scores };
    const tie = getAllColumnTies(state)['qual-cutoff'];
    expect(tieHeading(state, 'qual-cutoff', tie)).toMatch(/^⚖ Qualification tie/);
  });

  it('is the fair cut’s own heading for a tie across rooms', () => {
    let state = generate('FFA 23', 23, SE_FFA);
    const index = firstEliminationIndex(state);
    while (state.curRound < index) state = pressNextRound(scoreCurrentRound(state, 0));
    const mirrored = [100, 90, 80, 70, 60, 50, 2, 1];
    const scored = scoreRooms(state, index, [mirrored, mirrored, [100, 90, 80, 70, 60, 50, 40]]);
    const key = fairCutTieKey(index, 8);
    const tie = getAllTies(scored, index)[key];
    expect(tieHeading(scored, key, tie)).toBe(
      fairCutTieHeading(tie as Parameters<typeof fairCutTieHeading>[0], bracketRoundLabels(scored)),
    );
  });
});

/** The last group round of 37 players in groups of 4, every first seat winning: units level at cuts on 4 points in 3. */
function levelGroupStage(): TournamentState {
  let state = buildState({
    label: '1v1 groups 37',
    count: 37,
    teams: false,
    setup: {
      gameFormat: 'individual-1v1',
      poolingPhase: 'group-stage',
      groupSize: '4',
      qualifiersPerGroup: '2',
      oddCountStrategy: 'bye',
    },
  }) as TournamentState;
  for (;;) {
    const scored = scoreCurrentRound(state, 0);
    const scores = { ...scored.scores };
    for (const key of Object.keys(scores)) {
      if (key.startsWith(`r${state.curRound}-`)) scores[key] = /-p0(-|$)/.test(key) ? 100 : 50;
    }
    const level = { ...scored, scores };
    if (getAllColumnTies(level)['group-cutoff-B']) return level;
    state = pressNextRound(level);
  }
}

describe('the points of a tied average', () => {
  it('read as the standings table reads them, to two decimals where the table needs them (1v1 groups of 37)', () => {
    const state = levelGroupStage();
    const tie = getAllColumnTies(state)['group-cutoff-B'] as Extract<
      ReturnType<typeof getAllColumnTies>[string],
      { fp: number }
    >;
    const entry = describeStandings(state)
      ?.tables.flatMap((table) => table.entries)
      .find((candidate) => candidate.name === tie.players[0].name);
    expect(pointsCell(entry!).main).toBe('1.33');
    expect(tieHeading(state, 'group-cutoff-B', tie)).toContain('(1.33 pts per match)');
    const moved = { ...tie, players: tie.players.map((player) => ({ ...player, averagePoints: 7 / 3 })) };
    expect(tieHeading(state, 'group-cutoff-B', moved)).toContain('(2.3 pts per match)');
  });
});

describe('room names in play', () => {
  it('names the room alone while one round is in play', () => {
    const state = ffa(37);
    expect(roundsInPlay(state)).toHaveLength(1);
    expect(roomLabelInPlay(state, 0, 3)).toBe('Room C');
    expect(tiedRoomName(state, 'r0-rm3-s5', 3)).toBe('Room C');
  });

  it('names a Custom bracket round with several in play by the round alone, as its one room has no name', () => {
    const state = withDependencyPlay(atEntry(31, THREE_CHAIN_GRAPH, { qualAdv: '24' }));
    const [first, second] = roundsInPlay(state);
    const labels = bracketRoundLabels(state);
    expect(roomLabelInPlay(state, first, 1)).toBe(labels[first].label);
    expect(roomLabelInPlay(state, second, 1)).toBe(labels[second].label);
    const tied = scoreTied(state, first);
    const [key, tie] = Object.entries(getAllTies(tied, first))[0];
    expect(tieHeading(tied, key, tie)).toMatch(
      new RegExp(`^⚠ Tie-break required — ${labels[first].label} \\(score `),
    );
  });
});
