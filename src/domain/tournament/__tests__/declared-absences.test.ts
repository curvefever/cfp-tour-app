import { storedBeforeRulesVersion } from '../rule-versions';
import { describe, expect, it } from 'vitest';
import { afterRound } from './absentee-fixtures';
import { clickConfirmation, clickTeamConfirmation, confirmationSource } from '../confirmations';
import { canDeclare, declarationRound, declareAbsent, declareTeamAbsent } from '../declared-absences';
import { ONE_SCORE_PER_TEAM } from '../formats';
import {
  absenceMarks,
  isLikelyAbsent,
  likelyAbsentInRound,
  likelyAbsentees,
  markBack,
} from '../likely-absentees';
import { renameIndividual } from '../roster-edits';
import { clickConfirmationAndSeat, clickTeamConfirmationAndSeat } from '../returning-unit';
import { resetRoster, withoutDrawnSchedule } from '../tournament-resets';
import type { RoundAssignment, TournamentState } from '../types';
import { buildState, pressNextRound, scoreCurrentRound } from './play-through';
import { roomsOf } from './absentee-fixtures';

type Setup = NonNullable<Parameters<typeof buildState>[0]['setup']>;

const SWISS_1V1: Setup = { gameFormat: 'individual-1v1', poolingPhase: 'swiss', oddCountStrategy: 'bye' };

function started(count: number, teams: boolean, setup: Setup): TournamentState {
  const state = buildState({ label: 'declared-absences', count, teams, setup });
  if (!state) throw new Error('generation failed');
  return state;
}

/** The names seated in a room of a round, one per room's first seat, so the declared players share no room. */
function roomFirsts(state: TournamentState, roundIndex: number, count: number): string[] {
  return roomsOf(state.assignments[roundIndex] ?? [])
    .slice(0, count)
    .map((names) => names[0]);
}

const declareAll = (state: TournamentState, names: string[]) =>
  names.reduce((current, name) => declareAbsent(current, name), state);

const roomOf = (assignments: RoundAssignment[], name: string) =>
  assignments.find((entry) => entry.name === name)?.room;

describe('a Swiss of 37 (a bye every round): declared after round 1 is scored, before Next Round', () => {
  const scored = scoreCurrentRound(started(37, false, SWISS_1V1), 0);
  const names = roomFirsts(scored, 0, 3);
  const declared = declareAll(scored, names);

  it('starts from the next round, and writes no score and no answer', () => {
    expect(names.map((name) => declarationRound(scored, name))).toEqual([1, 1, 1]);
    expect(declared.declaredAbsent).toEqual({ [names[0]]: 1, [names[1]]: 1, [names[2]]: 1 });
    expect(declared.scores).toEqual(scored.scores);
    expect(declared.absences).toEqual(scored.absences);
    expect(likelyAbsentees(declared, 1)).toEqual(new Set(names));
  });

  it('pairs two of them together, the third takes the bye (an absent bye), and the present units keep real matches', () => {
    const next = pressNextRound(declared);
    const assignments = next.assignments[1];
    const rooms = roomsOf(assignments);
    expect(rooms.filter((room) => room.every((name) => names.includes(name)))).toHaveLength(1);
    expect(rooms.filter((room) => room.some((name) => names.includes(name)))).toHaveLength(1);
    const bye = assignments.find((entry) => entry.room === null);
    expect(bye && names.includes(bye.name) && bye.absentBye === true).toBe(true);
  });

  it('draws the same without the declarations as the present units alone would be (no declaration, no absentee room)', () => {
    const plain = pressNextRound(scored).assignments[1];
    const absentRooms = roomsOf(plain).filter((room) => room.every((name) => names.includes(name)));
    expect(absentRooms).toHaveLength(0);
  });
});

describe('declared after Next Round (round 2 drawn)', () => {
  const second = pressNextRound(scoreCurrentRound(started(37, false, SWISS_1V1), 0));
  const [name] = roomFirsts(second, 1, 1);
  const declared = declareAbsent(second, name);

  it('the unit reads ABS? in its drawn room, starting from the round in play', () => {
    expect(declarationRound(second, name)).toBe(1);
    expect(likelyAbsentInRound(declared, 1).has(name)).toBe(true);
    expect(likelyAbsentInRound(second, 1).has(name)).toBe(false);
  });

  it('re-draws nothing and writes no score or answer', () => {
    expect(declared.assignments).toEqual(second.assignments);
    expect(declared.scores).toEqual(second.scores);
    expect(declared.absences).toEqual(second.absences);
  });

  it('a declared unit that scores in round 2 is present for round 3, with no write', () => {
    const played = scoreCurrentRound(declared, 0);
    expect(isLikelyAbsent(played, name, 2)).toBe(false);
    expect(likelyAbsentees(played, 2).has(name)).toBe(false);
    expect(played.declaredAbsent).toEqual(declared.declaredAbsent);
  });

  it('a declaration does not reach a round before its own', () => {
    expect(isLikelyAbsent(declared, name, 0)).toBe(false);
  });
});

describe('a 2v2 tournament, One score per team, 31 teams', () => {
  const setup: Setup = {
    gameFormat: 'team-2v2',
    teamScoringRule: ONE_SCORE_PER_TEAM,
    poolingPhase: 'swiss',
    oddCountStrategy: 'bye',
  };
  const scored = scoreCurrentRound(started(31, true, setup), 0);
  const [teamA, teamB, teamC] = roomFirsts(scored, 0, 3);
  const members = (state: TournamentState, team: string) =>
    (state.players as Array<{ teamId: string; members: Array<{ name: string } | null> }>)
      .find((entry) => entry.teamId === team)
      ?.members.map((member) => member?.name ?? '') ?? [];

  it('one member declared: the team is not likely absent, and only that member reads "?"', () => {
    const [first, second] = members(scored, teamA);
    const state = declareAbsent(scored, first);
    expect(isLikelyAbsent(state, teamA, 1)).toBe(false);
    expect(likelyAbsentees(state, 1).has(teamA)).toBe(false);
    expect(confirmationSource(state, first)).toBeNull();
    expect(absenceMarks(state).declared.get(first)).toBe(1);
    expect(absenceMarks(state).absent.has(first)).toBe(false);
    expect(confirmationSource(state, second)).toBe('score');
    expect(
      pressNextRound(state).assignments[1].some((entry) => entry.name === teamA && entry.absentBye),
    ).toBe(false);
  });

  it('a member declared in a present team reads ✓ again once the team plays a round from the declaration on', () => {
    const [first] = members(scored, teamA);
    const declared = declareAbsent(scored, first);
    expect(absenceMarks(declared).declared.has(first)).toBe(true);
    const played = scoreCurrentRound(pressNextRound(declared), 0);
    expect(confirmationSource(played, first)).toBe('score');
    expect(absenceMarks(played).declared.has(first)).toBe(false);
  });

  it('an outdated declaration of one member never makes the team absent when another member is declared later', () => {
    const [first, second] = members(scored, teamA);
    const played = scoreCurrentRound(pressNextRound(declareAbsent(scored, first)), 0);
    const later = declareAbsent(played, second);
    expect(later.declaredAbsent).toEqual({ [second]: 2 });
    expect(isLikelyAbsent(later, teamA, 2)).toBe(false);
    expect(likelyAbsentees(later, 2).has(teamA)).toBe(false);
    const drawn = pressNextRound(later);
    expect(drawn.assignments[2].some((entry) => entry.name === teamA && entry.absentBye)).toBe(false);
  });

  it('every member declared: the team is likely absent, paired with other absentees', () => {
    const state = declareAll(declareTeamAbsent(scored, teamB), members(scored, teamC));
    expect(likelyAbsentees(state, 1)).toEqual(new Set([teamB, teamC]));
    const rooms = roomsOf(pressNextRound(state).assignments[1]);
    expect(rooms.some((room) => room.includes(teamB) && room.includes(teamC))).toBe(true);
  });

  it('the team click declares every member; on a team that is likely absent it marks it back', () => {
    const declared = clickTeamConfirmation(scored, teamA);
    expect(Object.keys(declared.declaredAbsent).sort()).toEqual(members(scored, teamA).sort());
    expect(isLikelyAbsent(declared, teamA, 1)).toBe(true);
    const back = clickTeamConfirmation(declared, teamA);
    expect(back.declaredAbsent).toEqual({});
    expect(back.backFromAbsence).toEqual({});
    expect(isLikelyAbsent(back, teamA, 1)).toBe(false);
  });

  it('a click on a member of a team that is likely absent marks the team back: the other members read "?" alone', () => {
    const declared = declareTeamAbsent(scored, teamA);
    const [first, second] = members(scored, teamA);
    const back = clickConfirmation(declared, first);
    expect(isLikelyAbsent(back, teamA, 1)).toBe(false);
    expect(back.declaredAbsent).toEqual({ [second]: 1 });
    expect(confirmationSource(back, first)).toBe('score');
    expect(confirmationSource(back, second)).toBeNull();
  });
});

describe('a 3v3 team with two of three declared is present; all three make it absent', () => {
  const scored = scoreCurrentRound(
    started(13, true, { gameFormat: 'team-3v3', poolingPhase: 'swiss', oddCountStrategy: 'bye' }),
    3,
  );
  const [team] = roomFirsts(scored, 0, 1);
  const names = (scored.players as Array<{ teamId: string; members: Array<{ name: string } | null> }>)
    .find((entry) => entry.teamId === team)
    ?.members.map((member) => member?.name ?? '') as string[];

  it('two of three: present in the draw, which is the draw without the declarations', () => {
    const state = declareAll(scored, names.slice(0, 2));
    expect(isLikelyAbsent(state, team, 1)).toBe(false);
    expect(likelyAbsentees(state, 1).has(team)).toBe(false);
    expect(pressNextRound(state).assignments[1]).toEqual(pressNextRound(scored).assignments[1]);
  });

  it('all three: absent', () => {
    const state = declareAll(scored, names);
    expect(isLikelyAbsent(state, team, 1)).toBe(true);
    expect(likelyAbsentees(state, 1).has(team)).toBe(true);
  });
});

describe('marking a declared unit back', () => {
  const scored = scoreCurrentRound(started(37, false, SWISS_1V1), 0);
  const [name] = roomFirsts(scored, 0, 1);

  it('deletes the declaration and writes no back mark', () => {
    const declared = declareAbsent(scored, name);
    const back = markBack(declared, name);
    expect(back.declaredAbsent).toEqual({});
    expect(back.backFromAbsence).toEqual({});
    expect(isLikelyAbsent(back, name, 1)).toBe(false);
  });

  it('a real absence after the declaration is answered by markBack as usual', () => {
    const [other] = roomFirsts(scored, 0, 2).slice(1);
    const drawn = pressNextRound(declareAll(scored, [name, other]));
    const absentToo = afterRound(drawn, 1, [name]);
    expect(isLikelyAbsent(absentToo, name, 2)).toBe(true);
    const back = markBack(absentToo, name);
    expect(back.declaredAbsent).toEqual({ [other]: 1 });
    expect(back.backFromAbsence).toEqual({ [name]: 1 });
    expect(isLikelyAbsent(back, name, 2)).toBe(false);
  });

  it('a bye taken while declared turns into a normal bye when the unit is marked back', () => {
    const three = roomFirsts(scored, 0, 3);
    const drawn = pressNextRound(declareAll(scored, three));
    const bye = drawn.assignments[1].find((entry) => entry.room === null);
    expect(bye?.absentBye).toBe(true);
    const back = markBack(drawn, bye?.name as string);
    expect(back.assignments[1].find((entry) => entry.name === bye?.name)?.absentBye).toBeUndefined();
  });
});

describe('marking back after the round was drawn', () => {
  const scored = scoreCurrentRound(started(37, false, SWISS_1V1), 0);
  const [one, two] = roomFirsts(scored, 0, 2);
  const drawn = pressNextRound(declareAll(scored, [one, two]));

  it('a "?" click on a declared unit follows the seat move: it is told where the unit stays or what to ask', () => {
    const result = clickConfirmationAndSeat(drawn, one);
    expect(result.state.declaredAbsent).toEqual({ [two]: 1 });
    expect(result.notice !== null || result.question !== undefined).toBe(true);
  });

  it('the team click does the same for a team', () => {
    const teams = scoreCurrentRound(
      started(31, true, { gameFormat: 'team-2v2', poolingPhase: 'swiss', oddCountStrategy: 'bye' }),
      2,
    );
    const [teamA, teamB] = roomFirsts(teams, 0, 2);
    const declaredTeams = declareTeamAbsent(declareTeamAbsent(teams, teamA), teamB);
    const next = pressNextRound(declaredTeams);
    const result = clickTeamConfirmationAndSeat(next, teamA);
    expect(Object.keys(result.state.declaredAbsent).length).toBe(
      Object.keys(declaredTeams.declaredAbsent).length - 2,
    );
    expect(isLikelyAbsent(result.state, teamA, 1)).toBe(false);
    expect(result.notice !== null || result.question !== undefined).toBe(true);
  });
});

describe('an FFA qualification table of 43', () => {
  it('places the declared players first: one to a room in the next draw', () => {
    const scored = scoreCurrentRound(started(43, false, { gameFormat: 'ffa-individual' }), 0);
    const declared = roomFirsts(scored, 0, 3);
    const next = pressNextRound(declareAll(scored, declared));
    const rooms = declared.map((name) => roomOf(next.assignments[1], name));
    expect(new Set(rooms).size).toBe(3);
  });
});

describe('where a declaration is not made', () => {
  const scored = scoreCurrentRound(started(37, false, SWISS_1V1), 0);
  const [name] = roomFirsts(scored, 0, 1);

  it('before Confirm & Start the click confirms, as before', () => {
    const before = { ...scored, started: false };
    expect(canDeclare(before)).toBe(false);
    const click = clickConfirmation(before, name);
    expect(click.confirmations).toEqual({ [name]: true });
    expect(click.declaredAbsent).toEqual({});
  });

  it('absenceVersion 2: the click confirms or unconfirms by hand', () => {
    const { absenceVersion: _version, ...rest } = storedBeforeRulesVersion(scored.gamemodeConfig);
    const earlier = { ...scored, gamemodeConfig: { ...rest, absenceVersion: 2 as const } };
    expect(canDeclare(earlier)).toBe(false);
    const confirmed = clickConfirmation(earlier, name);
    expect(confirmed.declaredAbsent).toEqual({});
    expect(clickConfirmation(confirmed, name).confirmations).toEqual({});
  });

  it('a click on a ✓ after the start declares the player', () => {
    const click = clickConfirmation(scored, name);
    expect(click.declaredAbsent).toEqual({ [name]: 1 });
  });
});

describe('a declaration follows the person and goes with the schedule', () => {
  const scored = scoreCurrentRound(started(37, false, SWISS_1V1), 0);
  const [name] = roomFirsts(scored, 0, 1);
  const declared = declareAbsent(scored, name);

  it('a rename moves it', () => {
    const renamed = renameIndividual(declared, name, 'Renamed');
    expect(renamed.declaredAbsent).toEqual({ Renamed: 1 });
    expect(isLikelyAbsent(renamed, 'Renamed', 1)).toBe(true);
  });

  it('Back to draft and Clear roster delete it', () => {
    expect(withoutDrawnSchedule(declared).declaredAbsent).toEqual({});
    expect(resetRoster(declared).declaredAbsent).toEqual({});
  });
});
