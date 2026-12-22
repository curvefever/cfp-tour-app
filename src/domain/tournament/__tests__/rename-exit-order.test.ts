import { describe, expect, it } from 'vitest';
import { goBack } from '../go-back';
import { generateTournament } from '../generation';
import { poolingPlaces } from '../pooling-place';
import { renameIndividual } from '../roster-edits';
import { createTournamentRuntime } from '../runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import type { TournamentState } from '../types';
import { applyWaterfallGraphEdit } from '../waterfall-live-edit';
import { renameChecked } from './consistency';
import { resolveEveryTie } from './dependency-play-fixtures';
import { pressNextRound, scoreCurrentRound } from './play-through';
import { buildQualWaterfall, playerNames, playToQualificationExit } from './qual-waterfall';
import { startedState } from './test-fixtures';

/**
 * A rename after the bracket is entered: the pooling exit order stored on the last pooling round, which every replay of
 * the entry routes, has to follow it, or the unit falls out of the bracket at the next graph save.
 */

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

const enteredFromTable = (count: number): TournamentState =>
  pressNextRound(playToQualificationExit(buildQualWaterfall(count)));

function enteredFromGroups(count: number): TournamentState {
  let state = startedState(
    generateTournament(
      createDefaultTournamentState({ confirmedCount: count, players: playerNames(count) }),
      createDefaultSetup({
        gameFormat: 'individual-1v1',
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
  while (state.rounds[state.curRound].isGroupStage) {
    const scored = scoreCurrentRound(state, 0);
    state = pressNextRound(resolveEveryTie(scored, scored.curRound));
  }
  return state;
}

const ENTRIES = [31, 37, 43].flatMap((count) => [
  { label: `${count} players, Qual line`, enter: () => enteredFromTable(count) },
  { label: `${count} players, Groups line`, enter: () => enteredFromGroups(count) },
]);

const exitNames = (state: TournamentState): string[] =>
  state.rounds.find((round) => round.standingsRoutes)!.standingsExitOrder!.map((entry) => entry.name);

/** Every unit the bracket holds: the line-up of each bracket round, and the units waiting for one. */
function bracketSeats(state: TournamentState) {
  return {
    lineUps: state.rounds.map((_, index) =>
      (state.assignments[index] ?? []).map((entry) => `${entry.room}:${entry.name}`).sort(),
    ),
    waiting: Object.entries(state.pendingBracketSeeds)
      .filter(([, seeds]) => seeds.length > 0)
      .map(([index, seeds]) => [index, seeds.map((seed) => seed.name).sort()]),
  };
}

const saveUnchanged = (state: TournamentState) =>
  applyWaterfallGraphEdit(state, state.settings!.waterfallGraph);

describe.each(ENTRIES)('a rename after the bracket is entered ($label)', ({ enter }) => {
  // Place 2 plays the first bracket round, place 10 the last of its line, the last place is out.
  it.each([2, 10])('place %i keeps its seat when the unchanged graph is saved', (place) => {
    const state = enter();
    const renamed = renameChecked(state, exitNames(state)[place - 1], 'Newname');

    const result = saveUnchanged(renamed);

    if (!result.ok) throw new Error(result.error);
    expect(result.redrawnRound).toBeNull();
    expect(bracketSeats(result.state)).toEqual(bracketSeats(renamed));
    expect(JSON.stringify(bracketSeats(result.state))).toContain('Newname');
  });

  it('the save is accepted once the drawn round has scores', () => {
    const state = enter();
    const renamed = renameChecked(state, exitNames(state)[1], 'Newname');

    const result = saveUnchanged(scoreCurrentRound(renamed, 0));

    if (!result.ok) throw new Error(result.error);
    expect(bracketSeats(result.state)).toEqual(bracketSeats(renamed));
  });

  it('keeps its pooling place, which a best of a place BY POOLING PLACE ranks by', () => {
    const state = enter();
    const renamed = renameChecked(state, exitNames(state)[1], 'Newname');

    expect(poolingPlaces(renamed)('Newname')).toBe(2);
  });
});

describe.each([31, 37, 43])('a rename in the second bracket round (%i players, Qual line)', (count) => {
  it('keeps the seat it was sent to at the entry when the round is drawn again', () => {
    // R1C plays after R1 and holds the units that waited since the entry: its re-draw replays the stored order.
    const atR1c = pressNextRound(scoreCurrentRound(enteredFromTable(count), 0));
    expect(atR1c.rounds[atR1c.curRound].customLabel).toBe('R1C');
    const renamed = renameChecked(atR1c, atR1c.assignments[atR1c.curRound][0].name, 'Newname');

    const again = pressNextRound(goBack(renamed));

    expect(bracketSeats(again)).toEqual(bracketSeats(renamed));
  });
});

describe.each([31, 37, 43])('a rename made before the exit order followed it (%i players)', (count) => {
  /** The state such a rename left: every other place renamed, the stored exit order still under the old name. */
  function renamedLeavingTheOrder(state: TournamentState, oldName: string): TournamentState {
    const renamed = renameIndividual(state, oldName, 'Newname');
    return {
      ...renamed,
      rounds: renamed.rounds.map((round, index) =>
        round.standingsExitOrder
          ? { ...round, standingsExitOrder: state.rounds[index].standingsExitOrder }
          : round,
      ),
    };
  }

  it('is put right by renaming the unit back to its old name and to the new one again', () => {
    const state = enteredFromTable(count);
    const oldName = exitNames(state)[1];
    const stale = renamedLeavingTheOrder(state, oldName);

    const repaired = renameIndividual(renameIndividual(stale, 'Newname', oldName), oldName, 'Newname');

    expect(repaired).toEqual(renameIndividual(state, oldName, 'Newname'));
    const result = saveUnchanged(repaired);
    if (!result.ok) throw new Error(result.error);
    expect(bracketSeats(result.state)).toEqual(bracketSeats(repaired));
  });
});
