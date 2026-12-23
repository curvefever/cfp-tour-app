// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeRosterUnit } from '../../domain/tournament/unit-removal';
import { addReserveIndividual } from '../../domain/tournament/member-swaps';
import { renameIndividual } from '../../domain/tournament/roster-edits';
import { returnUnit } from '../../domain/tournament/unit-return';
import { swapIndividual, swapTeam } from '../../domain/tournament/unit-swaps';
import { sameStoredValue } from '../../domain/tournament/app-written-bracket';
import {
  pressNextRound,
  scoreCurrentRound,
  scoreThenPress,
} from '../../domain/tournament/__tests__/play-through';
import { generated, testRuntime } from '../../domain/tournament/__tests__/test-fixtures';
import type { TournamentState, TournamentTeam } from '../../domain/tournament/types';
import { AbsentPanel } from './AbsentPanel';
import { ManageRoster, ReservePanel } from './RankingsRoster';

/**
 * The units that left in the ABSENT panel (↺ Undo, ＋ Bring back, the rows of those back), what the removal asks
 * first, and the question a typed name of a unit that left asks in the Reserves field.
 */
const saved: TournamentState[] = [];
let current: TournamentState;

vi.mock('../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({
    state: current,
    runtime: testRuntime(),
    updateState: (update: TournamentState | ((state: TournamentState) => TournamentState)) =>
      saved.push(typeof update === 'function' ? update(current) : update),
    // A pre-start roster edit also rewrites Setup's roster boxes (`useRosterApp`); these tests don't read them.
    updateSetup: () => {},
  }),
}));

let alerts: string[];
let confirms: boolean[];
let confirmTexts: string[];

beforeEach(() => {
  saved.length = 0;
  alerts = [];
  confirms = [];
  confirmTexts = [];
  vi.spyOn(window, 'alert').mockImplementation((message) => void alerts.push(String(message)));
  vi.spyOn(window, 'confirm').mockImplementation((message) => {
    confirmTexts.push(String(message));
    return confirms.shift() ?? false;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const FFA = {
  poolingPhase: 'qual-table',
  qualRoundsOverride: '5',
  nonCountingRounds: '0',
  qualAdv: '16',
} as const;

const TEAMS = { gameFormat: 'team-2v2', scheduleLogic: 'single-elimination' } as const;

function show(state: TournamentState) {
  cleanup();
  current = state;
  render(
    <>
      <ManageRoster state={state} />
      <ReservePanel state={state} />
      <AbsentPanel state={state} />
    </>,
  );
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const button = (name: string) => screen.queryByRole('button', { name });
const text = () => document.body.textContent ?? '';
const started = (count = 37) => ({ ...generated(count, FFA), started: true });
const played = (state: TournamentState, rounds: number) =>
  Array.from({ length: rounds }).reduce<TournamentState>((next) => scoreThenPress(next), state);
/** P5 scored in round 1 and removed, then `rounds` rounds played: the undo is gone and the unit can come back. */
const leftAndMissed = (rounds: number, base: TournamentState = started()) =>
  played(pressNextRound(removeRosterUnit(scoreCurrentRound(base, 0), 'P5')), rounds - 1);

describe('the removal confirmation', () => {
  it('says that a removal before the start can be undone until the start', () => {
    show(generated(37, FFA));
    confirms = [true];
    click('Remove P5');
    expect(confirmTexts).toEqual(['Remove "P5" from the tournament? You can undo it until the start.']);
  });

  it('says that a removal after the start can be undone, and the unit brought back later', () => {
    show(started());
    confirms = [false];
    click('Remove P5');
    expect(confirmTexts).toEqual([
      'Remove "P5" from the tournament? You can undo it while this round is in play, and bring them back later from the Absent panel until eliminations start.',
    ]);
    expect(saved).toHaveLength(0);
  });

  it('says it of a team as "bring it back"', () => {
    show({ ...generated(8, TEAMS), started: true });
    confirms = [false];
    click('Remove team Team 1');
    expect(confirmTexts[0]).toContain('and bring it back later from the Absent panel');
  });

  it('leaves the return out where it is refused', () => {
    show({ ...started(), reserveOpen: false });
    confirms = [false];
    click('Remove P5');
    expect(confirmTexts).toEqual([
      'Remove "P5" from the tournament? You can undo it while this round is in play.',
    ]);
  });
});

describe('the rows of the units that left', () => {
  it('lists a removal in the round in play with ↺ Undo, and the undo puts the player back with their score', () => {
    const state = started();
    show(state);
    expect(button('Undo the removal of P5')).toBeNull();
    confirms = [true];
    click('Remove P5');
    show(saved[0]);
    expect(text()).toContain('P5 · removed in Round 1 · never played');
    expect(button('Bring back P5')).toBeNull();
    click('Undo the removal of P5');
    expect(saved[1].withdrawnUnits).toEqual([]);
    expect(sameStoredValue(saved[1], state)).toBe(true);
    show(saved[1]);
    expect(text()).not.toContain('removed in Round');
  });

  it('lists the newest first, and nothing at the foot of Manage players', () => {
    const removed = removeRosterUnit(removeRosterUnit(started(), 'P5'), 'P30');
    show(removed);
    expect(text().indexOf('P30 ·')).toBeGreaterThan(-1);
    expect(text().indexOf('P30 ·')).toBeLessThan(text().indexOf('P5 ·'));
    expect(screen.queryByRole('group', { name: 'Removed' })).toBeNull();
    expect(text()).not.toContain('Removed:');
  });

  it('says "swapped out" with the replacement, and "removed before the start" before the start', () => {
    const swapped = swapIndividual(started(), 'P7', 'Sub');
    show(swapped);
    expect(text()).toContain('P7 · swapped out in Round 1 for Sub · never played');
    show(removeRosterUnit(generated(37, FFA), 'P5'));
    expect(text()).toContain('P5 · removed before the start');
    expect(text()).not.toContain('never played');
  });

  it('keeps the row of a unit that played, with ＋ Bring back once the round has moved on', () => {
    show(leftAndMissed(1));
    expect(text()).toContain('P5 · removed in Round 1');
    expect(text()).not.toContain('never played');
    expect(button('Undo the removal of P5')).toBeNull();
    expect(button('Bring back P5')).not.toBeNull();
  });
});

describe('＋ Bring back', () => {
  it('brings the unit back under its own name, and lists it as back', () => {
    const state = leftAndMissed(1);
    show(state);
    click('Bring back P5');
    expect(confirmTexts).toEqual([]);
    const back = saved[0];
    expect(back.returnedUnits).toMatchObject([{ name: 'P5', returnedRound: 2 }]);
    expect(back.withdrawnUnits).toEqual([]);
    show(back);
    expect(text()).toContain('P5 · left in Round 1, back from Round 3');
    expect(button('Bring back P5')).toBeNull();
  });

  it('asks first when the unit misses two qualifying rounds or more, and changes nothing on a no', () => {
    show(leftAndMissed(3));
    confirms = [false];
    click('Bring back P5');
    expect(confirmTexts).toEqual([
      '"P5" comes back from Round 5 and misses 3 qualifying rounds, which count as 0 points. Earlier results are kept. Bring back?',
    ]);
    expect(saved).toHaveLength(0);
    confirms = [true];
    click('Bring back P5');
    expect(saved).toHaveLength(1);
    expect(saved[0].returnedUnits).toHaveLength(1);
  });

  it('is one row for a unit that left twice', () => {
    const back = returnUnit(leftAndMissed(1), 'P5', { allowLateJoin: true }, testRuntime());
    if (back.status !== 'added') throw new Error('expected a return');
    show(played(removeRosterUnit(back.state, 'P5'), 1));
    expect(text().match(/P5 ·/g)).toHaveLength(1);
    expect(button('Bring back P5')).not.toBeNull();
  });

  it('says it in the row when a name is registered again, and offers no button', () => {
    const removed = removeRosterUnit({ ...generated(8, TEAMS), started: true }, 't1');
    show(addReserveIndividual(removed, { name: 'a0' }));
    expect(text()).toContain('can\'t come back: "a0" is registered again');
    expect(button('Bring back Team 1')).toBeNull();
  });

  it('keeps the button when the name registered since differs in capitals', () => {
    const swapped = swapIndividual(renameIndividual(started(), 'P1', 'Ann'), 'Ann', 'ann');
    show(swapped);
    expect(text()).toContain('Ann · swapped out in Round 1 for ann');
    expect(button('Bring back Ann')).not.toBeNull();
  });
});

describe('when nobody can come back', () => {
  it('says it once and shows no button once eliminations have started', () => {
    show({ ...leftAndMissed(1), reserveOpen: false });
    expect(text()).toContain('No one can come back once eliminations have started.');
    expect(button('Bring back P5')).toBeNull();
    expect(text().match(/No one can come back/g)).toHaveLength(1);
  });

  it('says it, in the row of a unit swapped out of a group stage', () => {
    const start = {
      ...generated(37, {
        gameFormat: 'individual-1v1',
        poolingPhase: 'group-stage',
        oddCountStrategy: 'bye',
      }),
      started: true,
    };
    show(swapIndividual(start, 'P7', 'Sub'));
    expect(text()).toContain('P7 · swapped out in Round 1 for Sub · never played');
    expect(text()).toContain("can't come back during the group stage: its replacement holds its group seat");
    expect(button('Bring back P7')).toBeNull();
  });

  it('says nothing general for a fixed draw: its units come back', () => {
    const start = { ...generated(37, { ...FFA, drawPublication: 'fixed' }), started: true };
    show(leftAndMissed(2, start));
    expect(text()).not.toContain('No one can come back');
  });
});

describe('a team that left', () => {
  it('is listed by its team name and comes back whole', () => {
    const start = { ...generated(8, TEAMS), started: true };
    show(swapTeamOut(start));
    expect(text()).toContain('Team 1 · swapped out in Round 1 for New Team');
    click('Bring back Team 1');
    const team = (saved[0].players as TournamentTeam[]).find((entry) => entry.teamName === 'Team 1');
    expect(team?.members).toHaveLength(2);
    expect(saved[0].returnedUnits).toMatchObject([{ label: 'Team 1' }]);
  });
});

function swapTeamOut(state: TournamentState): TournamentState {
  const replacement: TournamentTeam = {
    teamId: 'new',
    teamName: 'New Team',
    members: [{ name: 'x1' }, { name: 'x2' }],
  };
  return swapTeam(state, 't1', replacement);
}

describe('a typed name of a unit that left', () => {
  const typeIn = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const PLAYER_BOX = 'Name of a new/walk-up player';

  it('asks, and brings the player back on a yes', () => {
    show(leftAndMissed(1));
    confirms = [true];
    fireEvent.change(screen.getByPlaceholderText(PLAYER_BOX), { target: { value: 'P5' } });
    click('＋ Add new player');
    expect(confirmTexts).toEqual([
      '"P5" left this tournament in Round 1. Bring them back with their earlier results?',
    ]);
    expect(saved[0].returnedUnits).toMatchObject([{ name: 'P5' }]);
  });

  const typePlayer = (name: string) => {
    fireEvent.change(screen.getByPlaceholderText(PLAYER_BOX), { target: { value: name } });
    click('＋ Add new player');
  };

  it('undoes the removal while it can be undone: the unit keeps its seat and scores, with no return recorded', () => {
    const start = scoreCurrentRound(started(), 0);
    show(removeRosterUnit(start, 'P5'));
    confirms = [true];
    typePlayer('P5');
    expect(saved).toHaveLength(1);
    expect(sameStoredValue(saved[0], start)).toBe(true);
    expect(saved[0].returnedUnits).toEqual([]);
    expect(saved[0].withdrawnUnits).toEqual([]);
  });

  it('undoes a removal before the start: the unit is back at its old roster place', () => {
    const start = generated(37, FFA);
    show(start);
    confirms = [true];
    click('Remove P5');
    show(saved[0]);
    confirms = [true];
    typePlayer('P5');
    expect(saved[1].players).toEqual(start.players);
    expect(saved[1].assignments[0].some((entry) => entry.name === 'P5')).toBe(true);
  });

  it("asks nothing in a group stage where the unit can't come back: today's message", () => {
    const group = {
      ...generated(37, {
        gameFormat: 'individual-1v1',
        poolingPhase: 'group-stage',
        oddCountStrategy: 'bye',
      }),
      started: true,
    };
    show(swapIndividual(group, 'P7', 'Sub'));
    typePlayer('P7');
    expect(confirmTexts).toEqual([]);
    expect(saved).toHaveLength(0);
    expect(alerts).toEqual([
      '"P7" left this tournament earlier — a new player needs a different name (for example "P7 2").',
    ]);
  });

  it('adds nobody on a no, and says nothing more', () => {
    show(leftAndMissed(1));
    confirms = [false];
    fireEvent.change(screen.getByPlaceholderText(PLAYER_BOX), { target: { value: 'P5' } });
    click('＋ Add new player');
    expect(saved).toHaveLength(0);
    expect(alerts).toEqual([]);
  });

  it("does not ask when the unit can't come back: today's message", () => {
    show({ ...leftAndMissed(1), reserveOpen: false });
    expect(screen.getByPlaceholderText<HTMLInputElement>(PLAYER_BOX).disabled).toBe(true);
    expect(confirmTexts).toEqual([]);
  });

  it('asks for a team line named like a team that left; no adds the typed line as a new team', () => {
    const start = { ...generated(8, TEAMS), started: true };
    show(swapTeamOut(start));
    const box = 'A new team: name and players';
    confirms = [false];
    typeIn(box, 'Team 1, a, b');
    click('＋ Add new team');
    expect(confirmTexts).toEqual([
      '"Team 1" left this tournament in Round 1. Bring it back with its earlier results?',
    ]);
    expect(saved).toHaveLength(1);
    expect((saved[0].players as TournamentTeam[]).map((team) => team.teamName)).toContain('Team 1');
    expect(saved[0].returnedUnits).toEqual([]);
  });

  it('brings the team back on a yes', () => {
    const start = { ...generated(8, TEAMS), started: true };
    show(swapTeamOut(start));
    confirms = [true];
    typeIn('A new team: name and players', 'Team 1, a, b');
    click('＋ Add new team');
    expect(saved[0].returnedUnits).toMatchObject([{ label: 'Team 1' }]);
  });
});

describe('a rename to the name of a unit that left', () => {
  const renameP1To = (state: TournamentState) => {
    show(state);
    vi.spyOn(window, 'prompt').mockImplementation(() => 'P5');
    click('Rename P1');
    return alerts[0];
  };

  it('says where the unit can be brought back from when it can come back', () => {
    expect(renameP1To(leftAndMissed(1))).toContain('To bring them back instead, use the Absent panel.');
  });

  it("leaves that out when it can't", () => {
    expect(renameP1To({ ...leftAndMissed(1), reserveOpen: false })).toBe(
      '"P5" left this tournament earlier — a new player needs a different name (for example "P5 2").',
    );
  });
});

describe('the confirm of a late joiner in a group stage names matches, not rounds', () => {
  const GROUPS = {
    gameFormat: 'individual-1v1',
    poolingPhase: 'group-stage',
    oddCountStrategy: 'bye',
    groupSize: '4',
  } as const;
  const groupStart = (count: number, extra: Record<string, string> = {}) => ({
    ...generated(count, { ...GROUPS, ...extra }),
    started: true,
  });
  const PLAYER_BOX = 'Name of a new/walk-up player';

  it('a walk-up: one missed match, whatever the rounds', () => {
    show(played(groupStart(17), 1));
    confirms = [false];
    fireEvent.change(screen.getByPlaceholderText(PLAYER_BOX), { target: { value: 'Late' } });
    click('＋ Add new player');
    expect(confirmTexts).toEqual([
      '"Late" joins from Round 3 and misses 1 group match, which counts as 0 points. Add anyway?',
    ]);
  });

  it('a walk-up whose rest seats make up every match: it misses none', () => {
    show(played(groupStart(15, { groupSize: '5', roundRobinMode: 'double' }), 1));
    confirms = [false];
    fireEvent.change(screen.getByPlaceholderText(PLAYER_BOX), { target: { value: 'Late' } });
    click('＋ Add new player');
    expect(confirmTexts).toEqual(['"Late" joins from Round 3 and misses no group match. Add anyway?']);
  });

  it('a unit coming back: the matches it would miss in its own group, and the earlier results kept', () => {
    const start = groupStart(15, { groupSize: '5' });
    const leaver = start.groups[1].members[0];
    show(played(removeRosterUnit(start, leaver), 3));
    confirms = [false];
    click(`Bring back ${leaver}`);
    expect(confirmTexts).toEqual([
      `"${leaver}" comes back from Round 5 and misses 3 group matches, which count as 0 points. Earlier results are kept. Bring back?`,
    ]);
  });

  it('a table keeps the rounds text', () => {
    show(leftAndMissed(3));
    confirms = [false];
    click('Bring back P5');
    expect(confirmTexts[0]).toContain('misses 3 qualifying rounds, which count as 0 points');
  });
});
