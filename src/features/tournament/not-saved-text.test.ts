import { describe, expect, it } from 'vitest';
import { buildState, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { scoreKey } from '../../domain/tournament/scoring';
import { newTournamentSetup } from '../../domain/tournament/state-defaults';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import type { TournamentState } from '../../domain/tournament/types';
import type { LostScore } from '../sync/pending-edits';
import { addSections, notSavedSections } from './not-saved-text';

const CLOSED = 'Not saved: Round 1 is no longer in play, another admin moved the tournament on.';
const CORRECT_IT = 'Use ✎ on the room to correct it.';
const DROPPED =
  'Your last change was not saved: another admin changed the tournament at the same moment. Check the page and do it again.';

function started(count: number, teams = false): TournamentState {
  const setup = teams
    ? { gameFormat: 'team-2v2' as const, qualAdv: '8' }
    : { ...newTournamentSetup(), qualAdv: '16' };
  const state = buildState({ label: `${count}`, count, setup, teams })!;
  return { ...state, started: true };
}

/** `state` moved on to its second round. */
function movedOn(state: TournamentState, teamSize = 0): TournamentState {
  const result = advanceTournamentRound(scoreCurrentRound(state, teamSize));
  if (result.status !== 'advanced') throw new Error('could not move on');
  return result.state;
}

const lost = (score: Partial<LostScore>): LostScore => ({
  key: scoreKey(0, 2, 0),
  value: 120,
  reason: 'round-closed',
  unit: 'P22',
  ...score,
});

const told = (state: TournamentState, lateScores: LostScore[], changeDropped = false) =>
  notSavedSections({ state, lateScores, changeDropped });

describe('the lines of the notice', () => {
  const ffa = started(31);
  const next = movedOn(ffa);

  it('names the round, then the room, the player and the value of each score, and points to ✎', () => {
    const second = lost({ key: scoreKey(0, 3, 1), unit: 'P07', value: 0 });
    expect(told(next, [lost({}), second])).toEqual([
      { heading: CLOSED, lines: ['Room B, P22: 120', 'Room C, P07: 0'], footer: CORRECT_IT },
    ]);
  });

  it('says emptied for an emptied box', () => {
    expect(told(next, [lost({ value: null })])[0].lines).toEqual(['Room B, P22: emptied']);
  });

  it('does not point to ✎ where the room cannot be corrected', () => {
    // Previous by another admin: Round 2 is not reached again yet.
    const [section] = told(ffa, [lost({ key: scoreKey(1, 2, 0) })]);
    expect(section.heading).toBe(CLOSED.replace('Round 1', 'Round 2'));
    expect(section.footer).toBeUndefined();
  });

  it('says who plays where changed, naming the player the score was typed for', () => {
    expect(told(ffa, [lost({ reason: 'seat-changed' })])).toEqual([
      {
        heading: 'Not saved: another admin changed who plays where in Round 1.',
        lines: ['Room B, P22: 120'],
      },
    ]);
  });

  it("names a member after their team for a member's box", () => {
    const teams = started(13, true);
    const score = lost({ unit: 'Team 5', member: 'a4', value: 40 });
    expect(told(movedOn(teams, 2), [score])[0].lines).toEqual(['Room B, Team 5, a4: 40']);
  });

  it('adds the game where a room plays several', () => {
    const rounds = ffa.rounds.map((round, index) => (index ? round : { ...round, bestOf: 3, numGames: 3 }));
    const score = lost({ key: scoreKey(0, 2, 0, 2) });
    expect(told({ ...next, rounds: [rounds[0], ...next.rounds.slice(1)] }, [score])[0].lines).toEqual([
      'Room B, P22 G2: 120',
    ]);
  });

  it('leaves the room out of a one-room round that goes by its own name', () => {
    const [first, ...others] = next.rounds;
    const rounds = [{ ...first, isWaterfall: true, rooms: [first.rooms[0]] }, ...others];
    expect(told({ ...next, rounds }, [lost({ key: scoreKey(0, 1, 0) })])[0].lines).toEqual(['P22: 120']);
  });

  it("names the Final and the game for a Final's score", () => {
    const final = ffa.rounds.findIndex((round) => round.isFinal);
    const rounds = ffa.rounds.map((round) => (round.isFinal ? { ...round, numGames: 3 } : round));
    const [section] = told({ ...ffa, rounds }, [lost({ key: 'game2-P22', reason: 'seat-changed' })]);
    expect(final).toBeGreaterThan(0);
    expect(section.heading).toBe('Not saved: another admin changed who plays where in Final.');
    expect(section.lines).toEqual(['Final, P22 G2: 120']);
  });
});

describe('a dropped change', () => {
  const ffa = started(37);

  it('is told on its own', () => {
    expect(told(ffa, [], true)).toEqual([{ heading: DROPPED, lines: [] }]);
  });

  it('sends the admin to the roster box too before the start', () => {
    expect(told({ ...ffa, started: false }, [], true)[0].heading).toBe(
      `${DROPPED} Check the roster box in Setup too.`,
    );
  });

  it('lists the scores typed in a round that only that change had opened', () => {
    const score = lost({ key: scoreKey(1, 2, 0), reason: 'round-not-opened' });
    expect(told(ffa, [score], true)).toEqual([{ heading: DROPPED, lines: ['Room B, P22: 120'] }]);
    expect(told(ffa, [score])).toEqual([{ heading: DROPPED, lines: ['Room B, P22: 120'] }]);
  });
});

describe('a score lost to a finish, a failed connection or a closed box', () => {
  const ffa = started(31);

  it('says the tournament was finished, and to reopen it', () => {
    expect(told(ffa, [lost({ reason: 'finished' })])).toEqual([
      {
        heading: 'Not saved: the tournament was finished before this was saved.',
        lines: ['Room B, P22: 120'],
        footer: 'Reopen the tournament to enter it.',
      },
    ]);
  });

  it('says the connection failed and another admin changed the score, and to check it', () => {
    expect(told(ffa, [lost({ reason: 'replaced', value: null })])).toEqual([
      {
        heading: 'Not saved: the connection failed, and another admin changed the score meanwhile.',
        lines: ['Room B, P22: emptied'],
        footer: 'Check the score, and enter it again if it is wrong.',
      },
    ]);
  });

  it('says the connection failed while a score was changed back, and to check it', () => {
    expect(told(ffa, [lost({ reason: 'set-back', value: null })])).toEqual([
      {
        heading: 'Not saved: the connection failed while a score was being changed back.',
        lines: ['Room B, P22: emptied'],
        footer: 'Check the score, and enter it again if it is wrong.',
      },
    ]);
  });

  it('says the box closed, with nothing more to do', () => {
    expect(told(ffa, [lost({ reason: 'box-closed' })])).toEqual([
      { heading: 'Not saved: the box closed before the score was saved.', lines: ['Room B, P22: 120'] },
    ]);
  });
});

describe('a second report', () => {
  it('brings the pointer to ✎ to a heading already shown without it', () => {
    const next = movedOn(started(53));
    const [shown] = told(next, [lost({})]);
    const first = [{ heading: shown.heading, lines: shown.lines }];
    expect(addSections(first, told(next, [lost({})]))).toEqual([shown]);
    expect(shown.footer).toBe(CORRECT_IT);
  });

  it('adds its lines under the headings already shown, and repeats none', () => {
    const next = movedOn(started(43));
    const first = told(next, [lost({})], true);
    const second = told(next, [lost({}), lost({ key: scoreKey(0, 3, 0), unit: 'P03' })], true);
    expect(addSections(first, second)).toEqual([
      { heading: CLOSED, lines: ['Room B, P22: 120', 'Room C, P03: 120'], footer: CORRECT_IT },
      { heading: DROPPED, lines: [] },
    ]);
  });
});
