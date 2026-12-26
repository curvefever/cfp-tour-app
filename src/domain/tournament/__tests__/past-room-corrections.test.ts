import { describe, expect, it } from 'vitest';
import { answerAbsence } from '../absence-answers';
import { describeStandings } from '../standings-display';
import { computeRankings } from '../rankings';
import { bracketRoundLabels } from '../bracket';
import { replayBracketPools } from '../bracket-replay';
import { goBack } from '../go-back';
import {
  canCorrectRoom,
  correctPastRoom,
  redrawAfterCorrection,
  redrawTargets,
  standingRedrawOffer,
  wentOnBeforeCorrection,
  type PastRoomCorrection,
} from '../past-room-corrections';
import { discardRoundDraws, drawnAheadStatus } from '../redraw';
import { renameIndividual } from '../roster-edits';
import { asSent } from '../round-as-sent';
import { isRoundDone, roundsInPlay } from '../round-columns';
import { detectTieBreaks } from '../room-ties';
import { SHARED_TIE_MARK as SHARED_MARK } from '../scoring';
import { resolveTournamentTie, setRoundScore } from '../score-edits';
import { renameChecked } from './consistency';
import { resetTournamentState } from '../tournament-resets';
import { advanceTournamentRound } from '../transitions';
import { removeRosterUnit } from '../unit-removal';
import { applyWaterfallGraphEdit } from '../waterfall-live-edit';
import type { TournamentState } from '../types';
import { atEntry, indexOf, pressed, scoreRound } from './dependency-play-fixtures';
import { buildState, pressNextRound, scoreCurrentRound } from './play-through';
import { built } from './layered-test-support';
import { playToBracketEntry } from './dependency-play-fixtures';
import { buildQualWaterfall, playToQualificationExit, withDependencyPlay } from './qual-waterfall';
import { UPPER_LOWER_GRAPH } from './upper-lower-graph';
import {
  corrected,
  keyOf,
  NOW,
  placesOf,
  seatOf,
  swapPlaces,
  tableCorrectedAfterExit,
} from './past-room-fixtures';

/**
 * Correcting a past room: the corrected values count everywhere, a round routed by its scores keeps the values it was
 * sent on with, and every replay routes it from those.
 */

const H2H = { gameFormat: 'individual-1v1' as const, oddCountStrategy: 'bye' as const };

const SWISS_31 = {
  gameFormat: 'individual-1v1',
  oddCountStrategy: 'bye',
  poolingPhase: 'swiss',
  qualAdv: '16',
} as const;

const QUAL_FOUR = {
  poolingPhase: 'qual-table',
  qualRoundsOverride: '4',
  nonCountingRounds: '0',
  qualAdv: '24',
} as const;

const totalOf = (state: TournamentState, name: string) =>
  describeStandings(state)?.tables[0].entries.find((entry) => entry.name === name)?.totalFP;

/** The pools a replay of the rounds done gives. */
function replayedPools(state: TournamentState) {
  const done = new Set(state.rounds.flatMap((_, index) => (isRoundDone(state, index) ? [index] : [])));
  return replayBracketPools(state, done).pools;
}

/** FFA of `count`, four table rounds: rounds 1 and 2 played and sent on, round 3 scored (in play). */
function tableOf(count: number): TournamentState {
  const built = buildState({
    label: `FFA ${count}`,
    count,
    teams: false,
    setup: QUAL_FOUR,
  }) as TournamentState;
  return scoreCurrentRound(
    pressNextRound(scoreCurrentRound(pressNextRound(scoreCurrentRound(built, 0)), 0)),
    0,
  );
}

const table37 = () => tableOf(37);

describe('a table round corrected while the next one is scored (FFA 37)', () => {
  const state = table37();
  const order = placesOf(state, 1, 2);
  const climber = order[4];
  const correction: PastRoomCorrection = {
    roundIndex: 1,
    room: 2,
    scores: { [seatOf(state, 1, climber)]: 5000 },
  };

  it('is allowed in a past room and not in the round in play', () => {
    expect(canCorrectRoom(state, 1, 2)).toBe(true);
    expect(canCorrectRoom(state, 2, 1)).toBe(false);
  });

  it('changes the Standings of the units of that room only, and keeps no snapshot of a pooling round', () => {
    const result = corrected(state, correction);
    expect(totalOf(result, climber)).not.toBe(totalOf(state, climber));
    const roomOne = placesOf(state, 1, 1);
    for (const name of roomOne) expect(totalOf(result, name)).toBe(totalOf(state, name));
    expect(result.roundsAsSent ?? {}).toEqual({});
    expect(result.rounds).toEqual(state.rounds);
    expect(result.assignments).toEqual(state.assignments);
    expect(result.scores[seatOf(state, 1, climber)]).toBe(5000);
  });

  it('writes one record with each changed score before and after', () => {
    const result = corrected(state, correction);
    const key = seatOf(state, 1, climber);
    expect(result.scoreCorrections).toEqual([
      { round: 1, room: 2, at: NOW, changes: [{ key, before: state.scores[key] as number, after: 5000 }] },
    ]);
  });

  it('returns the same state for an unchanged draft', () => {
    const key = seatOf(state, 1, climber);
    const result = correctPastRoom(
      state,
      { roundIndex: 1, room: 2, scores: { [key]: state.scores[key] } },
      NOW,
    );
    expect(result.status === 'done' && result.state === state).toBe(true);
  });
});

describe('a table round corrected after the bracket was entered (43)', () => {
  const { entry, result, last } = tableCorrectedAfterExit();
  const lastRank = describeStandings(entry)?.tables[0].entries.find(
    (candidate) => candidate.name === last,
  )?.rank;
  const table = describeStandings(result)?.tables[0];

  it('leaves every line-up, pool and press as they were', () => {
    expect(result.assignments).toEqual(entry.assignments);
    expect(result.pendingBracketSeeds).toEqual(entry.pendingBracketSeeds);
    expect(result.waterfallSteps).toEqual(entry.waterfallSteps);
    expect(result.rounds.map((round) => round.standingsExitOrder)).toEqual(
      entry.rounds.map((round) => round.standingsExitOrder),
    );
  });

  it('moves the unit up the Standings, and its Through or Out mark stays with the row it entered from', () => {
    const entryOf = table?.entries.find((candidate) => candidate.name === last);
    expect(entryOf?.rank).toBeLessThan(lastRank as number);
    expect(entryOf?.exitIndex).toBe(
      entry.rounds
        .find((round) => round.standingsRoutes)
        ?.standingsExitOrder?.findIndex((standing) => standing.name === last),
    );
    expect(table?.entries.some((candidate) => candidate.exitIndex !== undefined)).toBe(true);
  });

  it('a unit a correction moves across the cut keeps the mark of the bracket it entered, both ways', () => {
    const cut = table?.cut as number;
    const moved = (table?.entries ?? []).flatMap((candidate, row) =>
      candidate.exitIndex === undefined ? [] : [{ name: candidate.name, row, exitRow: candidate.exitIndex }],
    );
    const passedUp = moved.filter(({ row, exitRow }) => exitRow >= cut && row < cut);
    const passedDown = moved.filter(({ row, exitRow }) => exitRow < cut && row >= cut);
    expect(passedUp.length).toBeGreaterThan(0);
    expect(passedDown.length).toBeGreaterThan(0);
    // The units the bracket drew are the first 32 of the table as it stood.
    const entered = new Set(
      entry.assignments
        .filter((_, index) => entry.rounds[index].isWaterfall)
        .flat()
        .map((seat) => seat.name)
        .concat(
          Object.values(entry.pendingBracketSeeds)
            .flat()
            .map((seed) => seed.name),
        ),
    );
    for (const { name, exitRow } of moved) expect(entered.has(name)).toBe(exitRow < cut);
  });

  it('keeps every Through or Out mark when a moved unit is renamed', () => {
    const marksOf = (state: TournamentState) =>
      describeStandings(state)?.tables[0].entries.map((candidate) => candidate.exitIndex);
    expect(marksOf(renameChecked(result, last, 'Newname'))).toEqual(marksOf(result));
  });

  it('says the bracket kept the table as it stood, and the record says it was after the exit', () => {
    expect(describeStandings(result)?.correctedAfterExit).toBe(true);
    expect(result.scoreCorrections?.[0].afterExit).toBe(true);
    expect(describeStandings(entry)?.correctedAfterExit).toBeUndefined();
    expect(
      describeStandings(entry)?.tables[0].entries.every((candidate) => candidate.exitIndex === undefined),
    ).toBe(true);
  });

  it('Rankings, with the cut round back in play, counts out the units that did not enter, not those the correction passed', () => {
    const back = goBack(result);
    expect(back.curRound).toBe(back.rounds.findIndex((round) => round.standingsRoutes));
    const cut = table?.cut as number;
    const eliminated = new Set((computeRankings(back)?.eliminatedList ?? []).map((unit) => unit.name));
    for (const [row, candidate] of (describeStandings(back)?.tables[0].entries ?? []).entries()) {
      expect(eliminated.has(candidate.name)).toBe((candidate.exitIndex ?? row) >= cut);
    }
  });
});

describe('a group stage (31) corrected after the exit', () => {
  const built31 = buildState({
    label: 'groups 31',
    count: 31,
    teams: false,
    setup: { ...H2H, poolingPhase: 'group-stage', groupSize: '4', qualifiersPerGroup: '2', qualAdv: '8' },
  }) as TournamentState;
  let state = built31;
  for (let guard = 0; guard < 20 && state.rounds[state.curRound].isGroupStage; guard += 1) {
    state = pressNextRound(scoreCurrentRound(state, 0));
  }
  const groupRounds = state.rounds.flatMap((round, index) => (round.isGroupStage ? [index] : []));
  const groupA = describeStandings(state)?.tables[0];
  const weakest = groupA?.entries.at(-1)?.name as string;
  // The weakest unit of group A wins every match it plays, by far.
  let result = state;
  for (const roundIndex of groupRounds) {
    const seat = result.assignments[roundIndex].find(
      (entry) => entry.name === weakest && entry.room !== null,
    );
    if (seat) {
      result = corrected(result, {
        roundIndex,
        room: seat.room as number,
        scores: { [seatOf(result, roundIndex, weakest)]: 99_999 },
      });
    }
  }
  const table = describeStandings(result)?.tables[0];
  const entered = new Set(
    result.assignments.slice(groupRounds.at(-1)! + 1).flatMap((round) => round.map((entry) => entry.name)),
  );

  it('left the bracket as drawn', () => {
    expect(result.assignments).toEqual(state.assignments);
    expect(result.scoreCorrections?.every((record) => record.afterExit)).toBe(true);
  });

  it('the units follow whether they entered: the weakest is out however it now stands, a unit it passed stays through', () => {
    expect(entered.has(weakest)).toBe(false);
    const cut = table?.cut as number;
    expect(table?.entries.some((entry) => entry.exitIndex !== undefined)).toBe(true);
    for (const [row, entry] of (table?.entries ?? []).entries()) {
      if (entry.rank === null) continue;
      expect((entry.exitIndex ?? row) >= cut).toBe(!entered.has(entry.name));
    }
    expect(describeStandings(result)?.correctedAfterExit).toBe(true);
  });
});

describe('a qualification table into single elimination (37) corrected after the exit', () => {
  const state = table37();
  const entered = pressNextRound(scoreCurrentRound(pressNextRound(state), 0));
  const last = describeStandings(entered)?.tables[0].entries.at(-1)?.name as string;
  let result = entered;
  for (const roundIndex of [0, 1, 2, 3]) {
    const seat = result.assignments[roundIndex].find((entry) => entry.name === last && entry.room !== null);
    result = corrected(result, {
      roundIndex,
      room: seat?.room as number,
      scores: { [seatOf(result, roundIndex, last)]: 99_999 },
    });
  }
  const table = describeStandings(result)?.tables[0];

  it('entered the bracket as drawn, and the last unit, now first in the table, is still out', () => {
    expect(entered.curRound).toBe(4);
    expect(result.assignments).toEqual(entered.assignments);
    const row = table?.entries.findIndex((entry) => entry.name === last) as number;
    const cut = table?.cut as number;
    expect(row).toBeLessThan(cut);
    expect(table?.entries[row].exitIndex).toBe(cut);
    const [passed] = (table?.entries ?? []).filter((entry, index) => entry.exitIndex === 0 && index >= cut);
    expect(passed).toBeDefined();
    expect(result.scoreCorrections?.every((record) => record.afterExit)).toBe(true);
  });
});

describe('refused rooms', () => {
  const state = table37();

  it('before the start', () => {
    expect(canCorrectRoom({ ...state, started: false }, 1, 1)).toBe(false);
  });

  it('Kings Valley, the upper and lower bracket and a Final', () => {
    expect(canCorrectRoom({ ...state, scheduleLogic: 'kings-valley' }, 1, 1)).toBe(false);
    expect(
      canCorrectRoom({ ...state, gamemodeConfig: { ...state.gamemodeConfig, upperLowerVersion: 1 } }, 1, 1),
    ).toBe(false);
    const asFinal = {
      ...state,
      rounds: state.rounds.map((round, index) => (index === 1 ? { ...round, isFinal: true } : round)),
    };
    expect(canCorrectRoom(asFinal, 1, 1)).toBe(false);
  });

  it('a room that does not exist, and a key outside the room', () => {
    expect(canCorrectRoom(state, 1, 99)).toBe(false);
    const result = correctPastRoom(state, { roundIndex: 1, room: 1, scores: { [keyOf(1, 2, 0)]: 5 } }, NOW);
    expect(result.status).toBe('refused');
  });
});

describe('a pooling room left tied', () => {
  const state = table37();
  const [first, second, third] = placesOf(state, 1, 1);
  const tieScores = {
    [seatOf(state, 1, first)]: 99_999,
    [seatOf(state, 1, second)]: 99_999,
    [seatOf(state, 1, third)]: 5,
  };

  it('is refused until the tie is decided', () => {
    const result = correctPastRoom(state, { roundIndex: 1, room: 1, scores: tieScores }, NOW);
    expect(result).toMatchObject({ status: 'refused', reason: 'open-tie', message: 'Decide the tie first.' });
    expect(result.state).toBe(state);
  });

  it('is applied with a pick', () => {
    const tieKey = Object.keys(
      detectTieBreaks(1, state.rounds[1], { ...state, scores: { ...state.scores, ...tieScores } }),
    ).find((key) => key.startsWith('r1-rm1-'));
    expect(tieKey).toBeDefined();
    const result = corrected(state, {
      roundIndex: 1,
      room: 1,
      scores: tieScores,
      tieDecisions: [{ key: tieKey as string, picks: [second] }],
    });
    expect(placesOf(result, 1, 1).slice(0, 2)).toEqual([second, first]);
  });

  it('is applied with a share', () => {
    const tieKey = Object.keys(
      detectTieBreaks(1, state.rounds[1], { ...state, scores: { ...state.scores, ...tieScores } }),
    ).find((key) => key.startsWith('r1-rm1-')) as string;
    const result = corrected(state, {
      roundIndex: 1,
      room: 1,
      scores: tieScores,
      tieDecisions: [{ key: tieKey, picks: [], share: [first, second] }],
    });
    expect(result.tieResolutions[tieKey]).toContain('#shared');
  });
});

/** A Custom bracket of 43 (the upper and lower graph played as a plain graph), R4U and R4L sent on and SemiA scored. */
function bracket43(): { state: TournamentState; at: (label: string) => number } {
  const entry = withDependencyPlay(atEntry(43, UPPER_LOWER_GRAPH));
  const at = (label: string) => indexOf(entry, label);
  const sent = pressed(scoreRound(scoreRound(entry, at('R4U')), at('R4L')));
  return { state: scoreRound(sent, at('SemiA')), at };
}

describe('a sent bracket round corrected with the next round scored (43)', () => {
  const { state, at } = bracket43();
  const r4u = at('R4U');
  const swap = swapPlaces(state, r4u, 1, 4, 5);
  const result = corrected(state, swap);

  it('is allowed: R4U is sent on, SemiA is in play', () => {
    expect(roundsInPlay(state)).toContain(at('SemiA'));
    expect(canCorrectRoom(state, r4u, 1)).toBe(true);
    expect(canCorrectRoom(state, at('SemiA'), 1)).toBe(false);
  });

  it('keeps every line-up and pool, and the corrected scores', () => {
    expect(result.assignments).toEqual(state.assignments);
    expect(result.pendingBracketSeeds).toEqual(state.pendingBracketSeeds);
    expect(result.scores).toMatchObject(swap.scores);
    expect(result.roundsAsSent?.[`r${r4u}`]).toBeDefined();
  });

  it('names the units whose destination changed', () => {
    const order = placesOf(state, r4u, 1);
    const label = (name: string) => bracketRoundLabels(result)[at(name)].label;
    // As sent, the 4th went to SemiA and the 5th to R5L.
    expect(wentOnBeforeCorrection(result, r4u, 1)).toEqual(
      expect.arrayContaining([
        { unit: order[3], sentTo: label('SemiA') },
        { unit: order[4], sentTo: label('R5L') },
      ]),
    );
    expect(wentOnBeforeCorrection(result, r4u, 1)).toHaveLength(2);
    expect(wentOnBeforeCorrection(result, r4u, 2)).toEqual([]);
  });

  it('the replays still explain the pools, which the corrected scores alone would not', () => {
    expect(replayedPools(result)).toEqual(replayedPools(state));
    // The same correction without the snapshot changes the replayed pools.
    const bare = swap.scores;
    const unsnapshotted = Object.entries(bare).reduce(
      (next, [key, value]) => setRoundScore(next, key, value, r4u, 1),
      state,
    );
    expect(replayedPools(unsnapshotted)).not.toEqual(replayedPools(state));
  });

  it('accepts a graph edit of a round not reached yet, and keeps the corrected scores', () => {
    const text = (result.settings?.waterfallGraph ?? '').replaceAll('SemiB', 'Semi2');
    const edited = applyWaterfallGraphEdit(result, text);
    expect(edited.ok).toBe(true);
    if (edited.ok) expect(edited.state.scores).toMatchObject(swap.scores);
  });

  it('refuses the same edit when the correction was typed with no snapshot', () => {
    const unsnapshotted = Object.entries(swap.scores).reduce(
      (next, [key, value]) => setRoundScore(next, key, value, r4u, 1),
      state,
    );
    const text = (unsnapshotted.settings?.waterfallGraph ?? '').replaceAll('SemiB', 'Semi2');
    expect(applyWaterfallGraphEdit(unsnapshotted, text).ok).toBe(false);
  });

  it('keeps the snapshot as it was across a second Save', () => {
    const again = corrected(result, swapPlaces(result, r4u, 2, 1, 2));
    expect(again.roundsAsSent?.[`r${r4u}`]).toEqual(result.roundsAsSent?.[`r${r4u}`]);
    expect(again.scoreCorrections).toHaveLength(2);
  });

  it('asSent gives the scores the round was sent with and leaves every other round', () => {
    const sent = asSent(result);
    for (const key of Object.keys(swap.scores)) expect(sent.scores[key]).toBe(state.scores[key]);
    expect(sent.scores).toEqual(state.scores);
    expect(asSent(state)).toBe(state);
  });
});

describe('a decided tie and an answered 0 in a sent round', () => {
  const entry = withDependencyPlay(atEntry(43, UPPER_LOWER_GRAPH));
  const r4u = indexOf(entry, 'R4U');
  const r4l = indexOf(entry, 'R4L');

  it('are kept for the replay when the correction changes the units they name', () => {
    // Places 4 and 5 of room 1 tie, decided; a 0 in room 2 answered "absent".
    const scored = scoreRound(scoreRound(entry, r4u), r4l);
    const order = placesOf(scored, r4u, 1);
    const [fourth, fifth] = [seatOf(scored, r4u, order[3]), seatOf(scored, r4u, order[4])];
    const level = { ...scored, scores: { ...scored.scores, [fifth]: scored.scores[fourth] } };
    const tieKey = Object.keys(detectTieBreaks(r4u, level.rounds[r4u], level)).find((key) =>
      key.startsWith(`r${r4u}-rm1-`),
    );
    expect(tieKey).toBeDefined();
    const decided = resolveTournamentTie(level, tieKey as string, order[4]);
    const zeroKey = seatOf(decided, r4u, placesOf(decided, r4u, 2)[7]);
    const answered = answerAbsence(
      { ...decided, scores: { ...decided.scores, [zeroKey]: 0 } },
      [zeroKey],
      'absent',
    );
    const sent = scoreRound(pressed(answered), indexOf(entry, 'SemiA'));

    const result = corrected(sent, {
      roundIndex: r4u,
      room: 1,
      scores: { [fourth]: 12, [fifth]: 4000 },
    });
    const again = corrected(result, { roundIndex: r4u, room: 2, scores: { [zeroKey]: 5 } });
    // The current values lost the decision and the answer; the snapshot has both.
    expect(again.tieResolutions[tieKey as string]).toBeUndefined();
    expect(again.absences[zeroKey]).toBeUndefined();
    expect(again.roundsAsSent?.[`r${r4u}`].tieResolutions[tieKey as string]).toBeDefined();
    expect(again.roundsAsSent?.[`r${r4u}`].absences[zeroKey]).toBe('absent');
    expect(replayedPools(again)).toEqual(replayedPools(sent));
  });
});

describe('the re-draw offer', () => {
  it('column play (Swiss 31): a correction in the round before the one in play offers it, and Re-draw is Previous then Next Round', () => {
    const built = buildState({
      label: 'Swiss 31',
      count: 31,
      teams: false,
      setup: SWISS_31,
    }) as TournamentState;
    const afterTwo = pressNextRound(scoreCurrentRound(pressNextRound(scoreCurrentRound(built, 0)), 0));
    expect(afterTwo.curRound).toBe(2);
    const result = corrected(afterTwo, swapPlaces(afterTwo, 1, 1, 1, 2));
    expect(result.redrawOffer).toBe(1);
    expect(standingRedrawOffer(result)).toBe(1);
    expect(goBack(result).redrawOffer).toBeUndefined();

    const redrawn = redrawAfterCorrection(result);
    const manual = advanceTournamentRound(goBack(result));
    expect(redrawn.status).toBe('redrawn');
    expect(manual.status).toBe('advanced');
    if (redrawn.status === 'redrawn' && manual.status === 'advanced') {
      expect(redrawn.state).toEqual({ ...manual.state, redrawOffer: undefined });
      expect(redrawn.state.redrawOffer).toBeUndefined();
      expect(redrawn.state.curRound).toBe(2);
    }
  });

  it('column play: a score typed in the round in play hides the offer', () => {
    const built = buildState({
      label: 'Swiss 31',
      count: 31,
      teams: false,
      setup: SWISS_31,
    }) as TournamentState;
    const afterTwo = pressNextRound(scoreCurrentRound(pressNextRound(scoreCurrentRound(built, 0)), 0));
    const result = corrected(afterTwo, swapPlaces(afterTwo, 1, 1, 1, 2));
    const typedAhead = setRoundScore(result, keyOf(2, 1, 0), 1234, 2, 1);
    expect(standingRedrawOffer(typedAhead)).toBeNull();
    expect(drawnAheadStatus(goBack(typedAhead), 1)).toBe('locked');
  });

  it('dependency play (a Custom bracket): a correction of the round just sent, with nothing scored ahead', () => {
    const entry = withDependencyPlay(atEntry(43, UPPER_LOWER_GRAPH));
    const [r4u, r4l] = [indexOf(entry, 'R4U'), indexOf(entry, 'R4L')];
    const sent = pressed(scoreRound(scoreRound(entry, r4u), r4l));
    const result = corrected(sent, swapPlaces(sent, r4u, 1, 4, 5));
    expect(result.redrawOffer).toBe(r4u);

    const redrawn = redrawAfterCorrection(result);
    const manual = advanceTournamentRound(goBack(result));
    expect(redrawn.status).toBe('redrawn');
    if (redrawn.status === 'redrawn' && manual.status === 'advanced') {
      expect(redrawn.state.assignments).toEqual(manual.state.assignments);
      expect(redrawn.state.roundsAsSent?.[`r${r4u}`]).toBeUndefined();
      expect(redrawn.state.redrawOffer).toBeUndefined();
      expect(redrawn.state.scoreCorrections).toHaveLength(1);
      // SemiA now holds the corrected top four of room 1.
      const semiA = redrawn.state.assignments[indexOf(entry, 'SemiA')].map((seat) => seat.name);
      const fifth = placesOf(sent, r4u, 1)[4];
      expect(semiA).toContain(fifth);
    }
  });

  it('dependency play: with the next round scored there is no offer', () => {
    const { state, at } = bracket43();
    const result = corrected(state, swapPlaces(state, at('R4U'), 1, 4, 5));
    expect(result.redrawOffer).toBeUndefined();
  });
});

describe('column play (a Custom bracket without dependency play): a sent round with a snapshot', () => {
  it('is sent on again from the corrected scores by Re-draw, and its snapshot ends', () => {
    const entry = atEntry(43, UPPER_LOWER_GRAPH);
    expect(entry.gamemodeConfig.dependencyPlayVersion).toBeUndefined();
    const [r4u, r4l] = [indexOf(entry, 'R4U'), indexOf(entry, 'R4L')];
    const sent = pressNextRound(scoreRound(scoreRound(entry, r4u), r4l));
    const [semiA, r5l] = [indexOf(entry, 'SemiA'), indexOf(entry, 'R5L')];
    const lineUp = (state: TournamentState, round: number) =>
      state.assignments[round].map((seat) => seat.name);
    const order = placesOf(sent, r4u, 1);
    expect(lineUp(sent, semiA)).toContain(order[3]);

    const result = corrected(sent, swapPlaces(sent, r4u, 1, 4, 5));
    expect(result.roundsAsSent?.[`r${r4u}`]).toBeDefined();
    expect(lineUp(result, semiA)).toContain(order[3]);
    expect(standingRedrawOffer(result)).toBe(r4u);
    expect(redrawTargets(result).sort()).toEqual(roundsInPlay(result).sort());
    expect(redrawTargets(result)).toEqual(expect.arrayContaining([semiA, r5l]));

    const redrawn = redrawAfterCorrection(result);
    expect(redrawn.status).toBe('redrawn');
    if (redrawn.status !== 'redrawn') return;
    expect(redrawn.state.roundsAsSent?.[`r${r4u}`]).toBeUndefined();
    // The round ahead is drawn from the corrected results: the 5th now goes to SemiA, the 4th to R5L.
    expect(lineUp(redrawn.state, semiA)).toContain(order[4]);
    expect(lineUp(redrawn.state, semiA)).not.toContain(order[3]);
    expect(lineUp(redrawn.state, r5l)).toContain(order[3]);
  });
});

describe('Previous and Next Round after a correction', () => {
  it('stepping forward unchanged keeps the snapshot', () => {
    const state = buildQualWaterfall(32, undefined, { qualRoundsOverride: '1' }, { columns: false });
    const exited = pressNextRound(playToQualificationExit(state));
    const r1Sent = pressNextRound(scoreCurrentRound(exited, 0));
    const r1cSent = pressNextRound(scoreCurrentRound(r1Sent, 0));
    const scoredR2 = scoreCurrentRound(r1cSent, 0);
    const r1c = r1cSent.rounds.findIndex((round) => round.customLabel === 'R1C');
    const result = corrected(scoredR2, swapPlaces(scoredR2, r1c, 1, 1, 2));
    expect(result.roundsAsSent?.[`r${r1c}`]).toBeDefined();
    const back = goBack(result);
    expect(back.curRound).toBe(r1c);
    const forward = advanceTournamentRound(back);
    expect(forward.status).toBe('advanced');
    if (forward.status === 'advanced') {
      expect(forward.state.curRound).toBe(result.curRound);
      expect(forward.state.roundsAsSent?.[`r${r1c}`]).toBeDefined();
    }
  });
});

describe('the discard of a round, a reset, a rename and a removal', () => {
  const { state, at } = bracket43();
  const r4u = at('R4U');
  const order = placesOf(state, r4u, 1);
  const level = {
    ...state,
    scores: { ...state.scores, [seatOf(state, r4u, order[4])]: state.scores[seatOf(state, r4u, order[3])] },
  };
  const tieKey = Object.keys(detectTieBreaks(r4u, level.rounds[r4u], level)).find((key) =>
    key.startsWith(`r${r4u}-rm1-`),
  ) as string;
  const withDecision = {
    ...state,
    tieResolutions: { ...state.tieResolutions, [tieKey]: [order[3], '#tied', order[3], order[4]] },
  };
  const result = corrected(withDecision, swapPlaces(withDecision, r4u, 1, 4, 5));

  it('discarding the round clears its snapshot and records', () => {
    const discarded = discardRoundDraws(result, [r4u]);
    expect(discarded.roundsAsSent?.[`r${r4u}`]).toBeUndefined();
    expect(discarded.scoreCorrections).toEqual([]);
  });

  it('back to draft clears the new fields', () => {
    const reset = resetTournamentState({ ...result, redrawOffer: r4u });
    expect(reset.roundsAsSent).toEqual({});
    expect(reset.scoreCorrections).toEqual([]);
    expect(reset.redrawOffer).toBeUndefined();
  });

  it('a rename rewrites the names in the snapshot', () => {
    const renamed = renameIndividual(result, order[3], 'Renamed');
    const kept = renamed.roundsAsSent?.[`r${r4u}`].tieResolutions[tieKey] as string[];
    expect(kept).toContain('Renamed');
    expect(kept).not.toContain(order[3]);
  });

  it('a removal strips the name from the snapshot', () => {
    const removed = removeRosterUnit(result, order[3]);
    const kept = removed.roundsAsSent?.[`r${r4u}`].tieResolutions[tieKey] as string[];
    expect(kept).not.toContain(order[3]);
  });
});

describe('what the database keeps', () => {
  it('a snapshot with no scores, no answers and no decisions still survives', () => {
    const { state, at } = bracket43();
    const result = corrected(state, swapPlaces(state, at('R4U'), 1, 4, 5));
    const stored = JSON.parse(JSON.stringify(result)) as TournamentState;
    expect(asSent(stored).scores).toEqual(state.scores);
  });
});

describe('a layered bracket (53): a table round corrected after the entry, then a removal of a unit in play', () => {
  const entry = playToBracketEntry(withDependencyPlay(built(53)));
  const roundIndex = entry.rounds.findIndex((round) => round.isQual);
  const result = corrected(entry, swapPlaces(entry, roundIndex, 1, 3, 4));

  it('keeps the bracket as drawn and the corrected scores', () => {
    expect(result.assignments).toEqual(entry.assignments);
    expect(result.scoreCorrections).toHaveLength(1);
  });

  it('accepts a removal of a unit of the round in play, which keeps the corrected scores', () => {
    const victim = result.assignments[result.curRound][0].name;
    const removed = removeRosterUnit(result, victim);
    expect(removed.withdrawnUnits.map((unit) => unit.name)).toContain(victim);
    for (const change of result.scoreCorrections?.[0].changes ?? []) {
      expect(removed.scores[change.key] ?? null).toBe(change.after ?? null);
    }
  });
});

describe('a tie of three or more units in a past pooling room', () => {
  const LEVEL = 99_999;
  /** Room 1 of round 2 with its first `count` units level on a top score, and the tie's key. */
  function levelRoom(source: TournamentState, count: number) {
    const names = placesOf(source, 1, 1).slice(0, count);
    const scores = Object.fromEntries(names.map((name) => [seatOf(source, 1, name), LEVEL]));
    const typed = { ...source, scores: { ...source.scores, ...scores } };
    const key = Object.keys(detectTieBreaks(1, typed.rounds[1], typed)).find((entry) =>
      entry.startsWith('r1-rm1-'),
    ) as string;
    return { names, scores, key };
  }
  const correct = (source: TournamentState, count: number, picks: string[], share?: string[]) => {
    const { names, scores, key } = levelRoom(source, count);
    return correctPastRoom(
      source,
      {
        roundIndex: 1,
        room: 1,
        scores,
        tieDecisions: [
          {
            key,
            picks: picks.map((index) => names[Number(index)]),
            ...(share ? { share: share.map((index) => names[Number(index)]) } : {}),
          },
        ],
      },
      NOW,
    );
  };

  it('three level: two picks decide it, and the unit left goes last', () => {
    const state = table37();
    const { names } = levelRoom(state, 3);
    const result = correct(state, 3, ['2', '0']);
    expect(result.status).toBe('done');
    expect(placesOf(result.state, 1, 1).slice(0, 3)).toEqual([names[2], names[0], names[1]]);
  });

  it('three level: one pick leaves the other two tied, and Save waits for the decision', () => {
    const result = correct(table37(), 3, ['2']);
    expect(result).toMatchObject({ status: 'refused', reason: 'open-tie' });
  });

  it('four level: three picks, in the order picked', () => {
    const state = table37();
    const { names } = levelRoom(state, 4);
    const result = correct(state, 4, ['3', '1', '0']);
    expect(result.status).toBe('done');
    expect(placesOf(result.state, 1, 1).slice(0, 4)).toEqual([names[3], names[1], names[0], names[2]]);
  });

  it('the Standings follow the order picked: the unit picked first gets the better place than when left last', () => {
    const state = table37();
    const { names } = levelRoom(state, 3);
    const first = correct(state, 3, ['2', '0']);
    const last = correct(state, 3, ['0', '1']);
    expect(first.status).toBe('done');
    expect(last.status).toBe('done');
    const [champion] = [names[2]];
    expect(totalOf((first as { state: TournamentState }).state, champion)).toBeGreaterThan(
      totalOf((last as { state: TournamentState }).state, champion) ?? 0,
    );
  });

  it('FFA 43: one pick and the other two share their places', () => {
    const state = tableOf(43);
    const { names } = levelRoom(state, 3);
    const result = correct(state, 3, ['1'], ['0', '2']);
    expect(result.status).toBe('done');
    const done = (result as { state: TournamentState }).state;
    expect(placesOf(done, 1, 1)[0]).toBe(names[1]);
    expect(Object.values(done.tieResolutions).some((list) => list.includes(SHARED_MARK))).toBe(true);
  });

  it('a tie of two works as it did', () => {
    const state = table37();
    const { names } = levelRoom(state, 2);
    const result = correct(state, 2, ['1']);
    expect(result.status).toBe('done');
    expect(placesOf((result as { state: TournamentState }).state, 1, 1).slice(0, 2)).toEqual([
      names[1],
      names[0],
    ]);
  });

  it("resolveTournamentTie keeps today's pick for a key that is no tie at all", () => {
    const state = table37();
    const picked = resolveTournamentTie(state, 'r1-rm1-s123456', placesOf(state, 1, 1)[0]);
    expect(picked.tieResolutions['r1-rm1-s123456']).toEqual([placesOf(state, 1, 1)[0]]);
  });
});

/** The key of the first tie of a room. */
const tieKeyOf = (state: TournamentState, roundIndex: number, room: number): string =>
  Object.keys(detectTieBreaks(roundIndex, state.rounds[roundIndex], state)).find((key) =>
    key.startsWith(`r${roundIndex}-rm${room}-`),
  ) as string;

/** The first two units of a room, the second typed level with the first, as if played so: an open tie. */
function levelFirstTwo(source: TournamentState, roundIndex: number, room: number) {
  const [a, b] = placesOf(source, roundIndex, room);
  const [keyA, keyB] = [seatOf(source, roundIndex, a), seatOf(source, roundIndex, b)];
  const state = { ...source, scores: { ...source.scores, [keyB]: source.scores[keyA] } };
  return { a, b, state, key: tieKeyOf(state, roundIndex, room) };
}

/** The tie above, stored as decided for `a`. */
function storedTie(source: TournamentState, roundIndex: number, room: number) {
  const tie = levelFirstTwo(source, roundIndex, room);
  const tieResolutions = { ...tie.state.tieResolutions, [tie.key]: [tie.a] };
  return { ...tie, state: { ...tie.state, tieResolutions } };
}

describe.each([31, 37, 43, 53])('a tie stored in a past room, decided again (FFA %i)', (count) => {
  const built = buildState({
    label: `FFA ${count}`,
    count,
    teams: false,
    setup: QUAL_FOUR,
  }) as TournamentState;
  const played = pressNextRound(scoreCurrentRound(built, 0));
  const { a, b, key, state } = storedTie(played, 0, 1);
  const score = state.scores[seatOf(state, 0, a)];
  const other = seatOf(state, 0, placesOf(state, 0, 1)[4]);
  const decide = (picks: string[], share?: string[], scores: PastRoomCorrection['scores'] = {}) =>
    correctPastRoom(
      state,
      { roundIndex: 0, room: 1, scores, tieDecisions: [{ key, picks, ...(share ? { share } : {}) }] },
      NOW,
    );
  const totals = (of: TournamentState) => [totalOf(of, a), totalOf(of, b)];

  it('decided the other way, alone: the two trade their points, and one record holds the tie', () => {
    const result = decide([b]).state;
    expect(placesOf(result, 0, 1).slice(0, 2)).toEqual([b, a]);
    expect(totals(result)).toEqual(totals(state).reverse());
    expect(totalOf(result, a)).toBeLessThan(totalOf(state, a) as number);
    expect(result.scores).toEqual(state.scores);
    expect(result.scoreCorrections).toEqual([{ round: 0, room: 1, at: NOW, ties: [score] }]);
    expect(result.redrawOffer).toBe(0);
  });

  it('decided the other way with another score changed: both are stored', () => {
    const result = decide([b], undefined, { [other]: 3 }).state;
    expect(placesOf(result, 0, 1).slice(0, 2)).toEqual([b, a]);
    expect(result.scores[other]).toBe(3);
    expect(result.scoreCorrections).toMatchObject([{ changes: [{ key: other, after: 3 }], ties: [score] }]);
  });

  it('shared in place of the order: the two get the same points', () => {
    const result = decide([], [a, b]).state;
    expect(result.tieResolutions[key]).toContain(SHARED_MARK);
    expect(totalOf(result, a)).toBe(totalOf(result, b));
    expect(result.scoreCorrections).toMatchObject([{ ties: [score] }]);
  });

  it('the same decision again, by one pick or by both, changes nothing', () => {
    expect(decide([a]).state).toBe(state);
    expect(decide([a, b]).state).toBe(state);
  });

  it('a decision stored without the record of who was tied is kept as stored', () => {
    expect(state.tieResolutions[key]).toEqual([a]);
    expect(decide([a])).toEqual({ status: 'done', state });
    expect(decide([a]).state).toBe(state);
  });

  it('a tie stored open and left open changes nothing', () => {
    const open = levelFirstTwo(played, 0, 1);
    const tieDecisions = [{ key: open.key, picks: [] }];
    const result = correctPastRoom(open.state, { roundIndex: 0, room: 1, scores: {}, tieDecisions }, NOW);
    expect(result.status).toBe('done');
    expect(result.state).toBe(open.state);
  });

  it('asked again and left open: refused, alone and with another score', () => {
    for (const result of [decide([]), decide([], undefined, { [other]: 3 })]) {
      expect(result).toMatchObject({ status: 'refused', reason: 'open-tie' });
      expect(result.state).toBe(state);
    }
  });

  it('a tie with a third unit typed into it, or one typed out of it, is not recorded', () => {
    const third = placesOf(state, 0, 1)[2];
    const joined = corrected(state, {
      roundIndex: 0,
      room: 1,
      scores: { [seatOf(state, 0, third)]: score },
      tieDecisions: [{ key, picks: [third, a] }],
    });
    const parted = corrected(state, { roundIndex: 0, room: 1, scores: { [seatOf(state, 0, b)]: 1 } });

    expect(placesOf(joined, 0, 1).slice(0, 3)).toEqual([third, a, b]);
    for (const result of [joined, parted]) {
      expect(result.scoreCorrections).toHaveLength(1);
      expect(result.scoreCorrections?.[0]).not.toHaveProperty('ties');
    }
  });

  it('a tie the typed scores make is not recorded: the scores say it', () => {
    const open = levelFirstTwo(played, 0, 1);
    const scores = { [seatOf(played, 0, open.b)]: open.state.scores[seatOf(open.state, 0, open.b)] };
    const tieDecisions = [{ key: open.key, picks: [open.b] }];
    const result = corrected(played, { roundIndex: 0, room: 1, scores, tieDecisions });
    expect(placesOf(result, 0, 1).slice(0, 2)).toEqual([open.b, open.a]);
    expect(result.scoreCorrections?.[0].changes).toHaveLength(1);
    expect(result.scoreCorrections?.[0]).not.toHaveProperty('ties');
  });
});

describe('a stored tie decided again after the bracket was entered (43)', () => {
  const { entry, roundIndex } = tableCorrectedAfterExit();
  const { b, key, state } = storedTie(entry, roundIndex, 1);
  const tieDecisions = [{ key, picks: [b] }];
  const result = corrected(state, { roundIndex, room: 1, scores: {}, tieDecisions });

  it('marks the record and the Standings, and moves no line-up or round', () => {
    expect(result.scoreCorrections).toEqual([
      { round: roundIndex, room: 1, at: NOW, afterExit: true, ties: [expect.any(Number)] },
    ]);
    expect(describeStandings(state)?.correctedAfterExit).toBeUndefined();
    expect(describeStandings(result)?.correctedAfterExit).toBe(true);
    expect(result.assignments).toEqual(state.assignments);
    expect(result.rounds).toEqual(state.rounds);
    expect(result.curRound).toBe(state.curRound);
  });
});
