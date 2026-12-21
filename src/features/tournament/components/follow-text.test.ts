import { describe, expect, it } from 'vitest';
import { buildState, scoreCurrentRound } from '../../../domain/tournament/__tests__/play-through';
import {
  buildQualWaterfall,
  playToQualificationExit,
} from '../../../domain/tournament/__tests__/qual-waterfall';
import { bracketFollowStatus, bracketRoundLabels } from '../../../domain/tournament/bracket';
import { expectedRounds } from '../../../domain/tournament/expected-draw';
import { currentColumn } from '../../../domain/tournament/round-columns';
import { describeStandings } from '../../../domain/tournament/standings-display';
import { scoreByHash } from '../../../domain/tournament/__tests__/spread-play';
import { UPPER_LOWER_GRAPH } from '../../../domain/tournament/__tests__/upper-lower-graph';
import { advanceTournamentRound } from '../../../domain/tournament/transitions';
import type { PersistedSetup, TournamentState } from '../../../domain/tournament/types';
import {
  followBannerText,
  rememberedFollow,
  standingsFollowDetail,
  standingsFollowText,
} from './follow-text';
import { roomTitle } from './room-title';

function start(count: number, setup: Partial<PersistedSetup> = {}, teams = false): TournamentState {
  const state = buildState({
    label: `${count}`,
    count,
    teams,
    setup: {
      gameFormat: teams ? 'team-2v2v2v2' : 'ffa-individual',
      scheduleLogic: 'single-elimination',
      poolingPhase: 'qual-table',
      qualAdv: '24',
      ...setup,
    },
  });
  if (!state) throw new Error('generation failed');
  return state;
}

function advanced(state: TournamentState, teamSize = 0): TournamentState {
  const result = advanceTournamentRound(scoreCurrentRound(state, teamSize));
  if (result.status !== 'advanced') throw new Error(`could not advance: ${JSON.stringify(result)}`);
  return result.state;
}

/** The first round with lucky-loser slots, reached but not scored. */
function atFirstBracketRound(count: number): TournamentState {
  let state = start(count);
  while (state.rounds[state.curRound].luckyCount === 0) state = advanced(state);
  return state;
}

const textFor = (state: TournamentState, key: string) =>
  followBannerText(state, bracketFollowStatus(state, key), describeStandings(state), key);

const seated = (state: TournamentState, roundIndex: number, room: number) =>
  (state.assignments[roundIndex] ?? []).filter((entry) => entry.room === room).map((entry) => entry.name);

describe('followBannerText: pooling rounds', () => {
  it('names the room and the standing while the standings can change (37 players, Round 3)', () => {
    let state = start(37);
    state = advanced(advanced(state));
    const name = seated(state, 2, 2)[0];
    const standings = describeStandings(state);
    const text = textFor(state, name);
    expect(text.detail).toMatch(/^Round 3 · Room B · #\d+ in qualification$/);
    expect(text.detail).toContain(
      `#${standings?.tables[0].entries.find((entry) => entry.name === name)?.rank}`,
    );
  });

  it('names the group in a group stage ("#2 in Group B")', () => {
    const state = start(13, {
      gameFormat: 'individual-1v1',
      poolingPhase: 'group-stage',
      groupSize: '4',
      qualifiersPerGroup: '2',
      oddCountStrategy: 'bye',
    });
    const scored = scoreCurrentRound(state, 0);
    const name = seated(scored, 0, 1)[0];
    expect(textFor(scored, name).detail).toMatch(/^Round 1 · Group \w · Room \w · #\d+ in group$/);
  });

  it('says a unit sitting a round out has a bye', () => {
    const state = start(33, {
      gameFormat: 'individual-1v1',
      poolingPhase: 'qual-table',
      oddCountStrategy: 'bye',
    });
    const byeName = state.byes[0]?.[0] ?? '';
    expect(byeName).not.toBe('');
    expect(textFor(state, byeName).detail).toBe('Round 1 · Bye');
  });
});

describe.each([31, 37, 43, 53])('followBannerText in the first bracket round with %i players', (count) => {
  const state = atFirstBracketRound(count);
  const label = bracketRoundLabels(state)[state.curRound].label;
  const name = seated(state, state.curRound, 1)[0];

  it('names only the room while it is being scored', () => {
    expect(textFor(state, name).detail).toBe(`${label} · Room A`);
  });

  it('adds the place and where it leads once the room is complete', () => {
    const scored = scoreCurrentRound(state, 0);
    const detail = textFor(scored, name).detail;
    expect(detail).toMatch(
      new RegExp(`^${label} · Room A · (1st|2nd|3rd|\\dth) (→ .+|out|· lucky loser\\?)$`),
    );
    expect(detail).toContain('1st →');
  });

  it('keeps the round and place and names the own next room of the unit once the next round is drawn', () => {
    const next = advanced(state);
    // "← Previous": the next round is drawn but the current round is the one just played.
    const back: TournamentState = { ...next, curRound: state.curRound };
    const nextRound = state.curRound + 1;
    const winners = (state.assignments[state.curRound] ?? [])
      .filter((entry) => entry.room === 1)
      .map((entry) => entry.name)
      .filter((candidate) => (next.assignments[nextRound] ?? []).some((entry) => entry.name === candidate));
    expect(winners.length).toBeGreaterThan(0);
    // Every unit that went on says exactly the room the next round drew it into.
    for (const unit of winners) {
      const room = (next.assignments[nextRound] ?? []).find((entry) => entry.name === unit)?.room ?? 0;
      const expected = roomTitle(next.rounds[nextRound], room - 1);
      expect(textFor(back, unit).detail).toMatch(
        new RegExp(`^${label} · Room A · \\d+(st|nd|rd|th) → ${expected}$`),
      );
    }
    // And the rooms really differ, so the check cannot pass by accident.
    const titles = new Set(winners.map((unit) => textFor(back, unit).detail.split('→ ')[1]));
    expect(titles.size).toBeGreaterThan(1);
  });

  it('says "Out in ..." with the place for a unit that did not go on', () => {
    const next = advanced(state);
    const room = (state.assignments[state.curRound] ?? []).filter((entry) => entry.room === 1);
    const out = room
      .map((entry) => entry.name)
      .find((candidate) => bracketFollowStatus(next, candidate)?.eliminated);
    expect(out).toBeDefined();
    expect(textFor(next, out ?? '').detail).toMatch(
      new RegExp(`^Out in ${label} · Room A · \\d+(st|nd|rd|th)$`),
    );
  });
});

describe('followBannerText: other cases', () => {
  it('says a unit that is not in the bracket is not in it', () => {
    const state = start(37);
    expect(followBannerText(state, null, describeStandings(state), 'Nobody').detail).toBe(
      'Not in this bracket',
    );
  });

  it('shows a team by its name (13 teams in 2v2v2v2)', () => {
    const state = atFirstBracketRoundTeams();
    const name = seated(state, state.curRound, 1)[0];
    const text = textFor(state, name);
    expect(text.name).toBe(text.name.trim());
    expect(text.detail).toMatch(/Room A$/);
  });
});

describe('rememberedFollow', () => {
  it('drops a team id this tournament does not have, keeps one it has (13 teams)', () => {
    const state = start(13, { qualAdv: '12' }, true);
    expect(rememberedFollow(state, 'team_1792345651683_2')).toBeNull();
    expect(rememberedFollow(state, 't3')).toBe('t3');
  });

  it('drops a team id in an individual tournament, keeps a player on its roster (37 players)', () => {
    const state = start(37);
    const player = state.players[0] as string;
    expect(rememberedFollow(state, 'team_1792345651683_2')).toBeNull();
    expect(rememberedFollow(state, 'Nobody')).toBeNull();
    expect(rememberedFollow(state, player)).toBe(player);
    expect(rememberedFollow(state, null)).toBeNull();
  });

  it('drops everything while the tournament is still loading, with no roster yet', () => {
    const loading = { ...start(37), players: [], reserves: [] };
    expect(rememberedFollow(loading, 't3')).toBeNull();
  });
});

function atFirstBracketRoundTeams(): TournamentState {
  let state = start(13, { qualAdv: '12' }, true);
  for (let guard = 0; guard < 10 && state.rounds[state.curRound].isQual; guard += 1)
    state = advanced(state, 3);
  return state;
}

describe.each([31, 37, 43, 53])('standingsFollowText with %i players and a cut of 24', (count) => {
  const state = start(count);
  const labels = bracketRoundLabels(state);
  const lastQual = state.rounds.map((round) => round.isQual).lastIndexOf(true);
  let played = state;
  while (played.curRound < lastQual) played = advanced(played);
  const display = describeStandings(scoreCurrentRound(played, 0));

  it('says where each rank goes', () => {
    if (!display) throw new Error('no standings');
    const names = display.tables[0].entries.map((entry) => entry.name);
    const destination = labels[display.lastStandingsRoundIndex + 1].label;
    expect(standingsFollowText(display, names[13], labels)).toBe(`#14 · → ${destination}`);
    expect(standingsFollowText(display, names[29], labels)).toMatch(/^#\d+ · (→ .+|out)$/);
    expect(standingsFollowText(display, names[count - 1], labels)).toBe(`#${count} · out`);
  });

  it('is null for a name that is not in the table', () => {
    if (!display) throw new Error('no standings');
    expect(standingsFollowText(display, 'Nobody', labels)).toBeNull();
  });

  it('detail: the same text for a ranked unit, a note for a unit that is in no table', () => {
    if (!display) throw new Error('no standings');
    const names = display.tables[0].entries.map((entry) => entry.name);
    expect(standingsFollowDetail(display, names[count - 1], labels)).toBe(`#${count} · out`);
    expect(standingsFollowDetail(display, 'Nobody', labels)).toBe('Not in these standings');
  });
});

describe('standingsFollowText: a Qual source', () => {
  it('names the destination round of each run', () => {
    const exit = playToQualificationExit(buildQualWaterfall(37));
    const display = describeStandings(exit);
    if (!display) throw new Error('no standings');
    const names = display.tables[0].entries.map((entry) => entry.name);
    const labels = bracketRoundLabels(exit);
    expect(standingsFollowText(display, names[0], labels)).toBe('#1 · → R1');
    expect(standingsFollowText(display, names[16], labels)).toBe('#17 · → R1C');
    expect(standingsFollowText(display, names[30], labels)).toBe('#31 · out');
  });
});

describe('standingsFollowDetail: before any round is scored', () => {
  it('is empty for a listed unit without a rank, not the "not in" note', () => {
    const state = start(37);
    const display = describeStandings(state);
    if (!display) throw new Error('no standings');
    const name = display.tables[0].entries[0].name;
    expect(standingsFollowDetail(display, name, bracketRoundLabels(state))).toBe('');
  });
});

describe('followBannerText: a unit in an expected draw', () => {
  /** The upper and lower graph in the column [R5R, SemiA, R5L] with only R5L scored: R6L and R6R show their expected draw. */
  function withRoundsAhead(): TournamentState {
    let state = buildQualWaterfall(37, UPPER_LOWER_GRAPH, {}, { columns: true });
    const target = state.rounds.findIndex((round) => round.customLabel === 'R5L');
    for (;;) {
      const { start: first, end } = currentColumn(state);
      if (target >= first && target <= end) break;
      let scores = state.scores;
      for (let index = first; index <= end; index += 1) {
        scores = scoreByHash({ ...state, curRound: index, scores }).state.scores;
      }
      state = advanced({ ...state, scores });
    }
    return { ...state, scores: scoreByHash({ ...state, curRound: target }).state.scores };
  }

  it('does not name the room the expected draw gives it: the unit is not drawn into a room yet', () => {
    const state = withRoundsAhead();
    const r6l = state.rounds.findIndex((round) => round.customLabel === 'R6L');
    const expected = expectedRounds(state)?.get(r6l);
    const unit = expected?.assignments.find((entry) => entry.room !== null)?.name;
    if (!unit) throw new Error('R6L has no expected draw');
    const text = textFor(state, unit);
    // The text says where the unit played and that R6L is next; it gives no R6L room, which is not drawn yet.
    expect(text.detail).toMatch(/^R5L · Room [A-Z] · \d+(st|nd|rd|th) → R6L$/);
  });
});

describe('followBannerText: a Custom bracket column and the units waiting after it', () => {
  /** The upper and lower graph at 37, advanced until the column of `label` is drawn; with `scoredColumn`, that column advanced too. */
  function playedTo(label: string, advanceColumn: boolean): TournamentState {
    let state = buildQualWaterfall(37, UPPER_LOWER_GRAPH, {}, { columns: true });
    const target = state.rounds.findIndex((round) => round.customLabel === label);
    for (let guard = 0; guard < 30; guard += 1) {
      const { start: first, end } = currentColumn(state);
      const inTarget = target >= first && target <= end;
      if (inTarget && !advanceColumn) return state;
      let scores = state.scores;
      for (let index = first; index <= end; index += 1) {
        scores = scoreByHash({ ...state, curRound: index, scores }).state.scores;
      }
      state = advanced({ ...state, scores });
      if (inTarget) return state;
    }
    throw new Error(`never reached ${label}`);
  }

  const names = (state: TournamentState) => [
    ...new Set(state.assignments.flatMap((round) => round.map((entry) => entry.name))),
  ];

  it('never says "Out" for a unit in a round of the column being played', () => {
    const state = playedTo('SemiA', false);
    const { start, end } = currentColumn(state);
    const inColumn = names(state).filter((name) =>
      Object.keys(bracketFollowStatus(state, name)?.rounds ?? {}).some(
        (index) => Number(index) >= start && Number(index) <= end,
      ),
    );
    expect(inColumn.length).toBeGreaterThan(0);
    for (const name of inColumn) {
      const status = bracketFollowStatus(state, name);
      if (status && status.lastRi >= start) expect(textFor(state, name).detail).not.toMatch(/^Out in/);
    }
  });

  it('never says "Out" for a unit waiting in a pool, and still says it for a unit sent home', () => {
    const state = playedTo('SemiA', true);
    const waiting = Object.values(state.pendingBracketSeeds).flatMap((seeds) =>
      seeds.map(({ name }) => name),
    );
    expect(waiting.length).toBeGreaterThan(0);
    for (const name of waiting) expect(textFor(state, name).detail).not.toMatch(/^Out in/);
    const r5r = state.rounds.findIndex((round) => round.customLabel === 'R5R');
    const home = state.assignments[r5r][0].name;
    expect(textFor(state, home).detail).toMatch(/^Out in R5R · [0-9]+(st|nd|rd|th)$/);
  });
});

describe('the follow banner on a lucky-loser chance of a round the fair cut decides', () => {
  // FFA 37: the first elimination round plays 3 rooms of 8, and the 7th of each room is a chance for 2 spots.
  const entered = atFirstBracketRound(37);
  const roundIndex = entered.curRound;
  const unitAt = (room: number) => seated(entered, roundIndex, room)[6];
  const scoreRoom = (state: TournamentState, room: number, scores: number[]): TournamentState => {
    const next = { ...state.scores };
    scores.forEach((score, position) => {
      next[`r${roundIndex}-rm${room}-p${position}`] = score;
    });
    return { ...state, scores: next };
  };
  // The 7ths' shares: room 1 the best (.55), room 3 next (.45), room 2 the worst (.38).
  const ROOMS = [
    [90, 80, 70, 60, 50, 40, 30, 20],
    [90, 80, 70, 60, 50, 40, 20, 10],
    [90, 80, 70, 60, 50, 40, 25, 15],
  ];
  const played = (...rooms: number[]) =>
    rooms.reduce((state, room) => scoreRoom(state, room, ROOMS[room - 1]), entered);
  const detail = (state: TournamentState, room: number) => textFor(state, unitAt(room)).detail;

  it('has the shape this test needs', () => {
    expect(entered.rounds[roundIndex].rooms).toEqual([8, 8, 8]);
  });

  it('says "lucky loser?" while the race is open', () => {
    expect(detail(played(1), 1)).toMatch(/ · lucky loser\?$/);
  });

  it('says where the unit goes as soon as it is through, the others still open', () => {
    // Room 2 is still to come: room 1's 7th keeps a spot whatever it brings, room 3's 7th may still be passed by it.
    const state = played(1, 3);
    expect(detail(state, 1)).toMatch(/ → Round \d+$/);
    expect(detail(state, 3)).toMatch(/ · lucky loser\?$/);
  });

  it('says "out" as soon as the unit is beaten, and no 7th says "lucky loser?" with every room in', () => {
    const state = played(1, 2, 3);
    expect(detail(state, 2)).toMatch(/ out$/);
    expect(detail(state, 1)).toMatch(/ → Round \d+$/);
    expect(detail(state, 3)).toMatch(/ → Round \d+$/);
  });
});

describe('the follow banner on a lucky loser of a double-elimination winners round', () => {
  // FFA 37, shared final: WB Round 5 plays rooms of 7, 7 and 6 and sends 1 lucky loser on to WB Round 6, not to the
  // round drawn next (LB Round 5).
  let entered = start(37, { scheduleLogic: 'double-elimination-shared-final' });
  while (bracketRoundLabels(entered)[entered.curRound]?.label !== 'WB Round 5') entered = advanced(entered);
  const roundIndex = entered.curRound;
  const scoreRoom = (state: TournamentState, room: number, scores: number[]): TournamentState => {
    const next = { ...state.scores };
    scores.forEach((score, position) => {
      next[`r${roundIndex}-rm${room}-p${position}`] = score;
    });
    return { ...state, scores: next };
  };

  it('has the shape this test needs', () => {
    expect(entered.rounds[roundIndex].rooms).toEqual([7, 7, 6]);
    expect(bracketRoundLabels(entered)[roundIndex + 1]?.label).toBe('LB Round 5');
  });

  it('sends a 6th that is through to WB Round 6, whatever the room of 6 brings', () => {
    const state = scoreRoom(
      scoreRoom(entered, 1, [70, 60, 50, 40, 30, 20, 10]),
      2,
      [70, 60, 50, 40, 30, 25, 15],
    );
    const sixth = (room: number) => seated(state, roundIndex, room)[5];
    expect(textFor(state, sixth(2)).detail).toMatch(/ · 6th → WB Round 6$/);
    expect(textFor(state, sixth(1)).detail).toMatch(/ · 6th · lucky loser\?$/);
  });
});
