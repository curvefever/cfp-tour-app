import { describe, expect, it } from 'vitest';
import { bracketLogicOf } from '../app-written-bracket';
import { acceptLadderPlan, checkLadderPlan, keepLadderPlan, ladderPlayNow } from '../ladder-replan';
import { checkLayeredPlan } from '../layered-replan';
import { rosterKeys } from '../roster';
import { ladderKeptPlayOf, ladderPlayOf } from '../rule-versions';
import type { TournamentState } from '../types';
import { removeRosterUnit } from '../unit-removal';
import { finalsMatchOf, serializeWaterfallDraft, waterfallDraftFromRounds } from '../waterfall-draft';
import { applyHandGraphEdit } from '../waterfall-live-edit';
import { expectPlaysToTheFinal, indexOf, playToBracketEntry } from './dependency-play-fixtures';
import { builtLadder, ladderAt } from './ladder-test-support';
import { built, playRound, players } from './layered-test-support';
import { throughTheDatabase } from './through-the-database';

/** A ladder planned again while the table runs (`plans/2026-11-29-ladder.md`, stage 5): 31 registered, planned for 28. */

function newPlan(state: TournamentState, overrides: Parameters<typeof checkLadderPlan>[1] = {}) {
  const check = checkLadderPlan(state, overrides);
  if (check.kind !== 'new') throw new Error(JSON.stringify(check));
  return check;
}

function accepted(state: TournamentState, overrides: Parameters<typeof acceptLadderPlan>[1] = {}) {
  const result = acceptLadderPlan(state, overrides);
  if (!result.ok) throw new Error(result.message);
  return result.state;
}

const firstRoundRooms = (state: TournamentState) =>
  [1, 2, 3].map((room) => state.rounds[indexOf(state, `Round 5 - Room ${room}`)].rooms[0]);

const sizes = (rooms: Array<{ size: number }>) => rooms.map((room) => room.size);

const routedFromTheTable = (state: TournamentState) =>
  state.rounds.find((round) => round.standingsRoutes)?.standingsRoutes?.length;

describe('the number who play now', () => {
  it('is the number expected before the first table round is sent on', () => {
    const start = ladderAt();
    expect(ladderPlayNow(start)).toBe(28);
    expect(checkLadderPlan(start)).toEqual({ kind: 'current', playNow: 28 });
  });

  it('is the roster less those absent from their last round, a removed player gone with the roster', () => {
    const state = ladderAt(3);
    expect(ladderPlayNow(state)).toBe(28);
    const stayedHome = players(state).slice(0, 3);
    const playing = players(state).find((name) => !stayedHome.includes(name)) as string;
    expect(ladderPlayNow(removeRosterUnit(state, playing))).toBe(27);
  });
});

describe('whether a new plan is offered', () => {
  it('28 play, as planned: the plan is current', () => {
    expect(checkLadderPlan(ladderAt(3))).toEqual({ kind: 'current', playNow: 28 });
  });

  it('27 play: 22 in the ladder, and Round 5 seats 8, 7, 7', () => {
    const check = newPlan(ladderAt(4));
    expect([check.playNow, check.registered, check.firstRound]).toEqual([27, 31, 5]);
    expect([check.inUse?.inLadder.value, check.next.inLadder.value]).toEqual([23, 22]);
    expect(sizes(check.next.rounds[0].rooms)).toEqual([8, 7, 7]);
  });

  it('29 play: 24 in the ladder, and Round 5 seats 8, 8, 8', () => {
    const check = newPlan(ladderAt(2));
    expect([check.playNow, check.next.inLadder.value]).toEqual([29, 24]);
    expect(sizes(check.next.rounds[0].rooms)).toEqual([8, 8, 8]);
  });

  it('is none where the number who play moves and the bracket stays: 30 play after the plan for 29', () => {
    const at29 = accepted(ladderAt(2));
    const at30 = playRound(at29, players(at29).slice(0, 1));
    expect(ladderPlayNow(at30)).toBe(30);
    expect(checkLadderPlan(at30)).toEqual({ kind: 'current', playNow: 30 });
  });

  it('is none for the same bracket read back from the database, whose rounds list their keys in another order', () => {
    const at29 = accepted(ladderAt(2));
    const at30 = throughTheDatabase(playRound(at29, players(at29).slice(0, 1)));
    expect(ladderPlayNow(at30)).toBe(30);
    expect(checkLadderPlan(at30)).toEqual({ kind: 'current', playNow: 30 });
  });

  it('answers for its own kind only', () => {
    expect(checkLayeredPlan(ladderAt(4))).toEqual({ kind: 'none' });
    expect(checkLadderPlan(built(31))).toEqual({ kind: 'none' });
  });
});

describe('"Use the new plan"', () => {
  const before = ladderAt(4);
  const after = accepted(before);

  it('saves the new graph with the number it was made for, and keeps the mark', () => {
    expect(firstRoundRooms(after)).toEqual([8, 7, 7]);
    expect(after.cfg.qualAdv).toBe(22);
    expect(routedFromTheTable(after)).toBe(22);
    expect([ladderPlayOf(after), ladderKeptPlayOf(after)]).toEqual([27, undefined]);
    expect(bracketLogicOf(after)).toBe('ladder');
    expect(checkLadderPlan(after)).toEqual({ kind: 'current', playNow: 27 });
  });

  it('keeps the table, its scores and the settings, and formats the new rounds again', () => {
    expect(after.scores).toEqual(before.scores);
    expect(after.assignments.slice(0, before.curRound + 1)).toEqual(
      before.assignments.slice(0, before.curRound + 1),
    );
    expect(after.settings).toEqual(before.settings);
    const semi = after.rounds[indexOf(after, 'Semi-Final A')];
    expect([semi.graphMatchStage, semi.numGames]).toEqual(['semis', 2]);
    expect(after.rounds[indexOf(after, 'Round 5 - Room 1')].graphMatchStage).toBe('bracket');
  });

  it('plays to the Final', () => {
    expectPlaysToTheFinal(after);
  });
});

describe('"Keep the current plan"', () => {
  const kept = keepLadderPlan(ladderAt(4));

  it('records the number it is kept at, and the card stays away', () => {
    expect([ladderPlayOf(kept), ladderKeptPlayOf(kept)]).toEqual([28, 27]);
    expect(firstRoundRooms(kept)).toEqual([8, 8, 7]);
    expect(checkLadderPlan(kept)).toEqual({ kind: 'kept', playNow: 27 });
  });

  it('offers a plan again once the number who play moves', () => {
    const moved = playRound(kept, players(kept).slice(0, 5));
    expect(newPlan(moved).playNow).toBe(26);
  });
});

describe('the numbers typed in the card', () => {
  it('replace the stored ones in the new plan, and are saved with it', () => {
    const state = ladderAt(3);
    const check = newPlan(state, { ladderInLadder: '22' });
    expect([check.playNow, check.next.inLadder.value]).toEqual([28, 22]);
    const saved = accepted(state, { ladderInLadder: '22' });
    expect([saved.settings?.ladderInLadder, saved.cfg.qualAdv]).toEqual(['22', 22]);
  });

  it('take a number out of a round by its name', () => {
    const check = newPlan(ladderAt(3), { ladderOutCounts: 'Round 6: 4' });
    expect(check.next.rounds.map((round) => round.out)).toEqual([1, 4, 2]);
  });

  it('are refused in the plan’s words, and nothing is saved', () => {
    const state = ladderAt(3);
    const message = '7 out cannot be used in Round 6; 4 can.';
    expect(checkLadderPlan(state, { ladderOutCounts: 'Round 6: 7' })).toEqual({ kind: 'refused', message });
    expect(acceptLadderPlan(state, { ladderOutCounts: 'Round 6: 7' })).toEqual({ ok: false, message });
  });
});

describe('where nothing is planned again', () => {
  const GONE = 'The bracket has been entered or edited by hand: its plan is no longer worked out again.';

  it('once a bracket round is drawn', () => {
    const entered = playToBracketEntry(ladderAt(4));
    expect(checkLadderPlan(entered)).toEqual({ kind: 'none' });
    expect(acceptLadderPlan(entered)).toEqual({ ok: false, message: GONE });
    expect(keepLadderPlan(entered)).toBe(entered);
  });

  it('after a hand edit', () => {
    const state = ladderAt(4);
    const { finalsGames, finalsBestOf } = state.gamemodeConfig;
    const text = serializeWaterfallDraft(
      waterfallDraftFromRounds(state.rounds, {
        rankCount: rosterKeys(state.players).length,
        finalsMatch: finalsMatchOf(finalsGames, finalsBestOf),
      }),
    );
    const edited = applyHandGraphEdit(state, text);
    expect(edited.ok ? '' : edited.error).toBe('');
    if (!edited.ok) return;
    expect(checkLadderPlan(edited.state)).toEqual({ kind: 'none' });
    expect(acceptLadderPlan(edited.state)).toEqual({ ok: false, message: GONE });
  });
});

describe('"Games in all" during the table', () => {
  /** 43 registered and expected, round 1 played by all, then three removed: 40 play. */
  function fortyPlay(gamesTarget: string): TournamentState {
    const state = playRound(builtLadder(43, { ladderExpected: '43', gamesTarget }), []);
    return players(state)
      .slice(-3)
      .reduce((current, unit) => removeRosterUnit(current, unit), state);
  }

  it('settings stored before there was a "Games in all" plan again as with none', () => {
    const state = fortyPlay('');
    const { gamesTarget: _absent, ...stored } = state.settings as NonNullable<TournamentState['settings']>;
    const older = { ...state, settings: stored as TournamentState['settings'] };
    expect(newPlan(older).next).toEqual(newPlan(state).next);
    expect(accepted(older).rounds).toEqual(accepted(state).rounds);
  });

  it('the new plan keeps the games, where the app’s own would take fewer', () => {
    expect(newPlan(fortyPlay('')).next.games).toBe(14);
    const check = newPlan(fortyPlay('15'));
    expect([check.playNow, check.inUse?.games, check.next.games]).toEqual([40, 15, 15]);
    expect(check.next.bracketRounds.reason).toBe('8 bracket rounds make 15 games, your games in all');
    expect(accepted(fortyPlay('15')).settings?.gamesTarget).toBe('15');
  });
});

describe('a new plan while the groups run, for 4v4 after groups of 4 (head to head)', () => {
  const GROUPS = {
    gameFormat: 'team-4v4',
    poolingPhase: 'group-stage',
    groupSize: '4',
    groupExit: 'per-group',
  } as const;

  it('24 registered (planned for 22: 18), 12 typed in the card: the Groups line feeds the new ladder', () => {
    const played = playRound(builtLadder(24, GROUPS), []);
    const text = serializeWaterfallDraft(
      waterfallDraftFromRounds(accepted(played, { ladderInLadder: '12' }).rounds),
    );
    expect(text).toMatch(/^Groups: 1-2->Round 4 - Room 1, .*11-12->Round 4 - Room 6$/m);
    expect(text).not.toMatch(/^Qual:/m);
  });
});

describe('a new plan while the table runs, for 1v1 (head to head)', () => {
  const ONE_V_ONE = { gameFormat: 'individual-1v1', poolingPhase: 'qual-table' } as const;
  /** With `absent` of those seated in round 1 away (one of the 31 has the bye), round 2 is in play. */
  const oneVOneAt = (absent: number) => {
    const start = builtLadder(31, ONE_V_ONE);
    const seated = (start.assignments[0] ?? []).filter((entry) => entry.room !== null);
    return absent === 0
      ? start
      : playRound(
          start,
          seated.slice(0, absent).map((entry) => entry.name),
        );
  };

  it('31 registered, planned for 28 (22 in): 27 play gives 22 again, and no card', () => {
    expect(checkLadderPlan(oneVOneAt(0))).toEqual({ kind: 'current', playNow: 28 });
    expect(checkLadderPlan(oneVOneAt(4))).toEqual({ kind: 'current', playNow: 27 });
  });

  it('26 play: a card for 20 in the ladder, its first round 10 matches', () => {
    const check = newPlan(oneVOneAt(5));
    expect([check.playNow, check.inUse?.inLadder.value, check.next.inLadder.value]).toEqual([26, 22, 20]);
    expect(sizes(check.next.rounds[0].rooms)).toEqual(Array(10).fill(2));
  });
});
