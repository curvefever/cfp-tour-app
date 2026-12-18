import { describe, expect, it } from 'vitest';
import { answerAbsence, markStillAbsent } from '../../domain/tournament/absence-answers';
import { decisionsInPlay, takeBackDecision } from '../../domain/tournament/decisions-in-play';
import { scoreRound } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import { absentInRoom, seatScoreKeys } from '../../domain/tournament/absences';
import { afterRoundOne, pickAbsent } from '../../domain/tournament/__tests__/absentee-fixtures';
import { getAllColumnTies } from '../../domain/tournament/advancement';
import { resolveTournamentTie, shareTiedPoints } from '../../domain/tournament/score-edits';
import { unitDisplay } from '../../domain/tournament/roster';
import type { TournamentState } from '../../domain/tournament/types';
import {
  buildState,
  pressNextRound,
  scoreCurrentRound,
} from '../../domain/tournament/__tests__/play-through';
import { decidedChips } from './decided-chips';

/** The chip texts of the Decided strip, as the organiser reads them. */

const SETUP = {
  poolingPhase: 'qual-table',
  qualRoundsOverride: '1',
  nonCountingRounds: '0',
  qualAdv: '24',
} as const;

function ffa37(setup: Record<string, string> = {}): TournamentState {
  return buildState({
    label: 'FFA 37',
    count: 37,
    teams: false,
    setup: { ...SETUP, ...setup },
  }) as TournamentState;
}

/** Room 1 of 8 with its seats 1 to 3 level: a tie of three. */
function threeLevel(): { state: TournamentState; key: string; names: string[] } {
  const scored = scoreCurrentRound(ffa37(), 0);
  const level = scored.scores['r0-rm1-p1'];
  const state = { ...scored, scores: { ...scored.scores, 'r0-rm1-p2': level, 'r0-rm1-p3': level } };
  const [key, tie] = Object.entries(getAllColumnTies(state)).find(([name]) => name.startsWith('r0-rm1-')) as [
    string,
    { players: Array<{ name: string }> },
  ];
  return { state, key, names: tie.players.map((player) => player.name) };
}

const label = (state: TournamentState, name: string) => unitDisplay(state, name).label;

describe('the chip texts', () => {
  it('a partly decided room tie of three ends with " …"', () => {
    const { state, key, names } = threeLevel();
    const partly = resolveTournamentTie(state, key, names[0]);
    expect(decidedChips(partly).map((chip) => chip.text)).toEqual([`Room A: ${label(state, names[0])} …`]);
  });

  it('a resolved room tie of three names the unit left last', () => {
    const { state, key, names } = threeLevel();
    const picked = resolveTournamentTie(resolveTournamentTie(state, key, names[1]), key, names[0]);
    const [first, second] = [names[1], names[0]];
    const left = names.find((name) => name !== first && name !== second) as string;
    expect(decidedChips(picked).map((chip) => chip.text)).toEqual([
      `Room A: ${[first, second, left].map((name) => label(state, name)).join(' > ')}`,
    ]);
  });

  it('a shared tie reads "X = Y shared"', () => {
    const scored = scoreCurrentRound(ffa37(), 0);
    const state = { ...scored, scores: { ...scored.scores, 'r0-rm2-p2': scored.scores['r0-rm2-p1'] } };
    const [key, tie] = Object.entries(getAllColumnTies(state)).find(([name]) =>
      name.startsWith('r0-rm2-'),
    ) as [string, { players: Array<{ name: string }> }];
    const names = tie.players.map((player) => player.name);
    const shared = shareTiedPoints(state, key, names);
    expect(decidedChips(shared).map((chip) => chip.text)).toEqual([
      `Room B: ${names.map((name) => label(state, name)).join(' = ')} shared`,
    ]);
  });

  describe('an absence in a round of two games', () => {
    const scored = scoreCurrentRound(ffa37({ poolingGames: '2' }), 0);
    const keys = ['r0-rm3-p5-g1', 'r0-rm3-p5-g2'];
    const zeroed = {
      ...scored,
      scores: { ...scored.scores, ...Object.fromEntries(keys.map((key) => [key, 0])) },
    };
    const unit = scored.assignments[0].filter((entry) => entry.room === 3)[5].name;

    it('carries its game when the unit was absent from one game only', () => {
      const state = answerAbsence(zeroed, [keys[0]], 'absent');
      expect(decidedChips(state).map((chip) => chip.text)).toEqual([
        `Room C: ${label(state, unit)} · game 1 absent`,
      ]);
    });

    it('is one chip when the unit was absent from both, which takes both answers back', () => {
      const state = answerAbsence(zeroed, keys, 'absent');
      const chips = decidedChips(state);
      expect(chips.map((chip) => chip.text)).toEqual([`Room C: ${label(state, unit)} absent`]);
      expect(chips[0].decisions).toHaveLength(2);
    });
  });
});

describe('the answers of one team', () => {
  // 13 teams of 2v2v2v2: round 1 played with two teams absent, then "Still absent" in round 2.
  const start = buildState({
    label: '2v2v2v2 13',
    count: 13,
    teams: true,
    setup: { gameFormat: 'team-2v2v2v2', ...SETUP, qualRoundsOverride: '4', qualAdv: '8' },
  }) as TournamentState;
  const absent = pickAbsent(start, 2);
  const inRoundTwo = pressNextRound(afterRoundOne(start, absent));
  const marked = markStillAbsent(inRoundTwo, absent);

  it('one chip for a team absent from its room, whatever the number of members it answered for', () => {
    const chips = decidedChips(marked).filter((chip) =>
      chip.decisions.every((decision) => decision.kind === 'absence' && decision.roundIndex === 1),
    );
    expect(chips).toHaveLength(2);
    for (const chip of chips) {
      expect(chip.decisions).toHaveLength(2);
      expect(chip.text).toMatch(/^Room [A-Z]: .+ absent$/);
    }
  });

  it('its ↺ takes every answer of the team back, and the other team keeps its chip', () => {
    const [chip] = decidedChips(marked).filter((candidate) =>
      candidate.decisions.every((d) => d.kind === 'absence' && d.roundIndex === 1),
    );
    const back = chip.decisions.reduce(takeBackDecision, marked);
    const left = decidedChips(back).filter((candidate) =>
      candidate.decisions.every((d) => d.kind === 'absence' && d.roundIndex === 1),
    );
    expect(left).toHaveLength(1);
    for (const decision of chip.decisions) expect(back.absences[decision.key]).toBeUndefined();
  });

  it('a team absent in part keeps a chip for each answer', () => {
    const [chip] = decidedChips(marked).filter((candidate) =>
      candidate.decisions.every((d) => d.kind === 'absence' && d.roundIndex === 1),
    );
    const [kept] = chip.decisions;
    const partial = chip.decisions.slice(1).reduce(takeBackDecision, marked);
    const chips = decidedChips(partial).filter((candidate) =>
      candidate.decisions.some((d) => d.key === kept.key),
    );
    expect(chips).toHaveLength(1);
    expect(chips[0].decisions).toEqual([kept]);
  });
});

describe('absent answers that do not make the unit absent from its room', () => {
  // 2v2 Best of 3: one member absent in every game, the other member played. The team is not absent from the room.
  const start = buildState({
    label: '2v2 Best of 3',
    count: 13,
    teams: true,
    setup: { gameFormat: 'team-2v2', poolingPhase: 'swiss', poolingBestOf: '3', oddCountStrategy: 'bye' },
  }) as TournamentState;
  const scored = scoreRound(start, 0);
  const unit = scored.assignments[0].filter((entry) => entry.room === 1)[1].name;
  const keys = seatScoreKeys(scored, 0, 1, 1);
  const memberZero = keys.filter((key) => key.endsWith('-m0'));
  const state = answerAbsence(
    { ...scored, scores: { ...scored.scores, ...Object.fromEntries(memberZero.map((key) => [key, 0])) } },
    memberZero,
    'absent',
  );

  it('keeps one chip for each answer', () => {
    expect(absentInRoom(state, 0, 1)).not.toContain(unit);
    const chips = decidedChips(state);
    // Only the games the match needed are asked (it was decided in game 2), each with its own chip.
    expect(chips.length).toBeGreaterThan(1);
    expect(chips).toHaveLength(decisionsInPlay(state).length);
    for (const chip of chips) expect(chip.decisions).toHaveLength(1);
  });
});

describe('a walkover in a Best of 3 room', () => {
  // 1v1 Best of 3: the opponent's two wins decide the match, so the room asks only about game 1, but the seat is
  // absent from every game.
  const start = buildState({
    label: '1v1 Best of 3',
    count: 24,
    teams: false,
    setup: { gameFormat: 'individual-1v1', ...SETUP, qualRoundsOverride: '2', poolingBestOf: '3' },
  }) as TournamentState;
  const scored = scoreRound(start, 0);
  const unit = scored.assignments[0].filter((entry) => entry.room === 1)[1].name;
  const keys = seatScoreKeys(scored, 0, 1, 1);
  // The seat typed 0 in every game and the opponent's seat left empty: the room reads as a walkover.
  const opponent = new Set(seatScoreKeys(scored, 0, 1, 0));
  const zeroed = {
    ...scored,
    scores: {
      ...Object.fromEntries(Object.entries(scored.scores).filter(([key]) => !opponent.has(key))),
      ...Object.fromEntries(keys.map((key) => [key, 0])),
    },
  };
  const state = {
    ...zeroed,
    absences: { ...zeroed.absences, ...Object.fromEntries(keys.map((key) => [key, 'absent' as const])) },
  };

  it('is one chip for the seat, whatever the games the room asks about', () => {
    expect(absentInRoom(state, 0, 1)).toContain(unit);
    expect(decisionsInPlay(state).filter((decision) => decision.kind === 'absence')).toHaveLength(1);
    expect(keys.length).toBeGreaterThan(1);
    const chips = decidedChips(state).filter((chip) => chip.text.includes(label(state, unit)));
    expect(chips.map((chip) => chip.text)).toEqual([`Room A: ${label(state, unit)} absent`]);
  });

  it('its ↺ leaves no answer on any game of the seat', () => {
    const [chip] = decidedChips(state).filter((candidate) => candidate.text.includes(label(state, unit)));
    const back = chip.decisions.reduce(takeBackDecision, state);
    for (const key of keys) expect(back.absences[key]).toBeUndefined();
  });
});
