import { markAppWrittenStages } from '../../app-written-bracket';
import { deriveRoomSize, getGameFormat } from '../../formats';
import { generateTournament } from '../../generation';
import { roundsBeforeBracket } from '../../pooling-rounds';
import { applyMatchFormats } from '../../round-match-formats';
import type { TournamentRuntime } from '../../runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../../state-defaults';
import type { PersistedSetup, TournamentRoster, TournamentState } from '../../types';
import { generatedState, rosterFor, testRuntime, type Setup } from '../test-fixtures';
import { UPPER_LOWER_TEXTS } from './upper-lower-texts';

/**
 * A tournament stored as the retired upper and lower bracket: a Custom bracket generated from the text that bracket
 * derived, marked as the app marked it (version 2), so the tests keep playing the real engine on it. Only the head
 * counts with a frozen text can be built. No test-runner import, so the screenshot fixtures can use it too.
 */

/** The Setup form such a tournament was generated from. Its settings snapshot keeps this logic. */
export const retiredUpperLowerForm = (setup: Setup = {}): PersistedSetup =>
  createDefaultSetup({ poolingPhase: 'qual-table', qualAdv: '16', ...setup, scheduleLogic: 'upper-lower' });

/** The graph text upper and lower derived for `count` units under this form. */
export function retiredUpperLowerText(count: number, form: PersistedSetup): string {
  const format = getGameFormat(form.gameFormat);
  if (!format) throw new Error(`No game format ${form.gameFormat}.`);
  const inBracket = Math.min(count, Number(form.qualAdv) || count);
  const source = form.poolingPhase === 'group-stage' ? 'groups' : 'qual';
  const key = `${deriveRoomSize(format).ideal}/${inBracket}/${roundsBeforeBracket(form, count) + 1}/${source}`;
  const text = UPPER_LOWER_TEXTS[key];
  if (!text) throw new Error(`No frozen upper and lower text for ${key}.`);
  return text.trimStart();
}

/** The mark, the stages of the bracket rounds and their match formats, and the settings the app stored. */
function marked(state: TournamentState, form: PersistedSetup, units: number): TournamentState {
  const first = state.rounds.findIndex((round) => round.isWaterfall);
  const gamemodeConfig = { ...state.gamemodeConfig, upperLowerVersion: 2 as const, upperLowerPlay: units };
  const staged = [...state.rounds.slice(0, first), ...markAppWrittenStages(state.rounds.slice(first))];
  return {
    ...state,
    gamemodeConfig,
    rounds: applyMatchFormats(staged, gamemodeConfig, first),
    settings: state.settings && {
      ...state.settings,
      scheduleLogic: form.scheduleLogic,
      waterfallGraph: form.waterfallGraph,
    },
  };
}

/** Generated but not started, as `generated` in the test fixtures. `players` defaults to a roster of `count`. */
export function retiredUpperLower(
  count: number,
  setup: Setup = {},
  runtime: TournamentRuntime = testRuntime(),
  players?: TournamentRoster,
): TournamentState {
  const form = retiredUpperLowerForm(setup);
  const state = createDefaultTournamentState({
    confirmedCount: count,
    players: players ?? rosterFor(form.gameFormat, count),
  });
  const custom = {
    ...form,
    scheduleLogic: 'waterfall-bracket' as const,
    waterfallGraph: retiredUpperLowerText(count, form),
  };
  return marked(generatedState(generateTournament(state, custom, runtime)), form, count);
}
