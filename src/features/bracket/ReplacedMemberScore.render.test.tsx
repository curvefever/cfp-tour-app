// @vitest-environment jsdom
import { fireEvent, type RenderResult } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { afterSyncDelay, renderProviderApp } from '../../test-support/provider-app';
import { settle } from '../../test-support/test-app';
import { fixtureTournaments, loadedState, type FixtureTournament } from '../../../e2e/screens/fixtures';
import {
  buildState,
  pressNextRound,
  scoreCurrentRound,
} from '../../domain/tournament/__tests__/play-through';
import { goBack } from '../../domain/tournament/go-back';
import { teamMembersInRound } from '../../domain/tournament/member-history';
import { swapTeamMember } from '../../domain/tournament/member-swaps';
import { flagFinalGameAnonymous } from '../../domain/tournament/score-edits';
import { parseScoreKey, roundKeyPrefix } from '../../domain/tournament/scoring';
import { newTournamentSetup } from '../../domain/tournament/state-defaults';
import type { TournamentState, TournamentTeam } from '../../domain/tournament/types';

const fixture = (id: string) => fixtureTournaments().find((entry) => entry.id === id)!;

/** The round in play as just drawn: nothing scored in it. */
function justDrawn(id: string): FixtureTournament {
  const played = fixture(id);
  const prefix = roundKeyPrefix(played.state.curRound);
  const scores = Object.fromEntries(
    Object.entries(played.state.scores).filter(([key]) => !key.startsWith(prefix)),
  );
  return { ...played, state: { ...played.state, scores } };
}

/** A team tournament with its Final in play and no score of it typed. */
function inFinal(): FixtureTournament {
  const played = fixture('teams2v2-13-finished');
  return { ...played, status: 'published', state: { ...played.state, finalScores: {} } };
}

/** An individual tournament with its Final in play and game 1 scored anonymously. */
function inAnonymousFinal(): FixtureTournament {
  const setup = { ...newTournamentSetup(), qualAdv: '16' };
  let state = buildState({ label: 'FFA 31', count: 31, teams: false, setup })!;
  while (!state.rounds[state.curRound].isFinal) state = pressNextRound(scoreCurrentRound(state, 0));
  const flagged = flagFinalGameAnonymous({ ...state, started: true }, 1);
  return { id: 'anonymous-final', state: flagged, status: 'published', tabs: ['Bracket'] };
}

async function open(tournament: FixtureTournament) {
  const view = renderProviderApp({ fixtures: [tournament], role: 'admin', address: `?t=${tournament.id}` });
  await settle();
  return view;
}

/** Another admin's write of the draw arriving. */
function theyStore(view: Awaited<ReturnType<typeof open>>, state: TournamentState) {
  const revision = { draw: 'another1', scores: 'another1' };
  view.sync.pushRemote({ ...(JSON.parse(JSON.stringify(state)) as TournamentState), revision });
}

const notice = (view: RenderResult) =>
  view.queryAllByRole('alert').find((alert) => alert.textContent?.includes('ot saved'))?.textContent;

const scoreBoxes = (view: RenderResult) =>
  [...view.container.querySelectorAll<HTMLInputElement>('input[type="number"]')].filter(
    (box) => !box.disabled,
  );

function typeAndStay(box: HTMLInputElement, value: string) {
  box.focus();
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value } });
}

/** The first member's box of the round in play, and whose it is. */
function memberBox(view: RenderResult, state: TournamentState) {
  const box = scoreBoxes(view).find((input) => parseScoreKey(input.dataset.key ?? '')?.memberIndex != null)!;
  const { roundIndex, room, position, memberIndex } = parseScoreKey(box.dataset.key!)!;
  const unit = state.assignments[roundIndex].filter((entry) => entry.room === room)[position].name;
  const member = teamMembersInRound(state, unit, roundIndex)[memberIndex!]!.name;
  return { box, unit, slot: memberIndex!, member };
}

const replaced = (state: TournamentState, unit: string, slot: number) =>
  swapTeamMember(state, unit, slot, { name: 'Zed New' });

describe('a score typed for a team member who is then replaced', () => {
  it.each(['teams2v2-13', 'teams-2x5-23', 'teams-4v4-13'])(
    'is not saved for the newcomer, and the notice names who it was typed for (%s)',
    async (id) => {
      const tournament = justDrawn(id);
      const view = await open(tournament);
      const state = loadedState(tournament);
      const { box, unit, slot, member } = memberBox(view, state);
      const key = box.dataset.key!;
      typeAndStay(box, '7');

      theyStore(view, replaced(state, unit, slot));

      expect(notice(view)).toContain('changed who plays where');
      expect(notice(view)).toContain(`${member}: 7`);
      expect(view.container.querySelector<HTMLInputElement>(`input[data-key="${key}"]`)!.value).toBe('');
      await afterSyncDelay();
      expect(view.sync.update).not.toHaveBeenCalled();
    },
  );

  it('is saved for a member who keeps the round, having a score in it', async () => {
    const tournament = justDrawn('teams2v2-13');
    const state = loadedState(tournament);
    const view = await open(tournament);
    const { box, unit, slot } = memberBox(view, state);
    const key = box.dataset.key!;
    const scored = { ...state, scores: { ...state.scores, [key]: 3 } };
    theyStore(view, scored);
    typeAndStay(box, '7');

    theyStore(view, replaced(scored, unit, slot));
    fireEvent.blur(box);
    await afterSyncDelay();

    expect(notice(view)).toBeUndefined();
    expect(view.sync.update.mock.calls[0][1]).toMatchObject({ [`scores/${key}`]: 7 });
  });

  it('is not saved for the newcomer in the Final either', async () => {
    const tournament = inFinal();
    const view = await open(tournament);
    const state = loadedState(tournament);
    const box = scoreBoxes(view)[0];
    const member = box.closest('label')!.textContent;
    const finalist = (state.players as TournamentTeam[]).find((team) => team.members[0]?.name === member)!;
    typeAndStay(box, '7');

    theyStore(view, replaced(state, finalist.teamId, 0));

    expect(notice(view)).toContain('changed who plays where in Final');
    expect(notice(view)).toContain(`${member} G1: 7`);
    await afterSyncDelay();
    expect(view.sync.update).not.toHaveBeenCalled();
  });
});

describe('a score still in its box of the Final when another admin closes the Final', () => {
  it('is named', async () => {
    const tournament = inFinal();
    const view = await open(tournament);
    typeAndStay(scoreBoxes(view)[0], '7');

    theyStore(view, goBack(loadedState(tournament)));

    expect(notice(view)).toContain('Final is no longer in play');
    expect(notice(view)).toContain(' G1: 7');
  });

  it('is named for an anonymous finalist too', async () => {
    const tournament = inAnonymousFinal();
    const view = await open(tournament);
    const state = loadedState(tournament);
    const { alias } = state.anonymousFinalists[0];
    typeAndStay(scoreBoxes(view)[0], '7');

    theyStore(view, goBack(state));

    expect(notice(view)).toContain(`${alias} G1: 7`);
  });
});
