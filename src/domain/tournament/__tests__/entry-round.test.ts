import { describe, expect, it } from 'vitest';
import { formHasEntryRound } from '../entry-round';
import { generateTournament } from '../generation';
import { addWalkUpIndividual } from '../reserves';
import { hasEntryRound } from '../rule-versions';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { removeRosterUnit } from '../unit-removal';
import { advanceTournamentRound } from '../transitions';
import type { TournamentState } from '../types';
import { indexOf } from './dependency-play-fixtures';
import { pressNextRound, scoreCurrentRound } from './play-through';
import { playerNames } from './qual-waterfall';
import { EVERYONE_GRAPH, NO_QUAL_LINE_GRAPH, NONE, generate, started } from './entry-round-fixtures';
import { generatedState, startedState, testRuntime } from './test-fixtures';

const pooledRounds = (state: TournamentState) => state.rounds.filter((round) => round.isQual);

describe('an entry round: no pooling phase before a Custom bracket', () => {
  it.each([31, 37, 43, 53])(
    'plays a warm-up, an entry round and then the graph at %i registered',
    (count) => {
      const state = started(count, NO_QUAL_LINE_GRAPH);
      const pooled = pooledRounds(state);
      expect(pooled).toHaveLength(2);
      expect(pooled.map((round) => round.excludeFromStandings === true)).toEqual([true, false]);
      expect(state.rounds[2].roundNum).toBe(3);
      expect(state.cfg.poolingPhase).toBe('qual-table');
      expect(state.gamemodeConfig.entryRoundVersion).toBe(1);
      expect(hasEntryRound(state)).toBe(true);
    },
  );

  it('keeps "None" in the settings snapshot, so Copy settings and the pre-start redraw read the form as typed', () => {
    const state = started(37, NO_QUAL_LINE_GRAPH);
    expect(state.settings?.poolingPhase).toBe('none');
  });

  it('reads a graph with no Qual line as everyone into its first round, the top of the entry round', () => {
    const state = started(37, NO_QUAL_LINE_GRAPH);
    expect(state.rounds[1].standingsRoutes).toHaveLength(24);
    expect(new Set(state.rounds[1].standingsRoutes)).toEqual(new Set([indexOf(state, 'R1')]));
  });

  it('routes the entry round by rank through a Qual line', () => {
    let state = started(37, EVERYONE_GRAPH);
    const route = state.rounds[1].standingsRoutes ?? [];
    expect(route).toHaveLength(37);
    state = pressNextRound(scoreCurrentRound(state, 0));
    state = pressNextRound(scoreCurrentRound(state, 0));
    const second = state.assignments[indexOf(state, 'R1C')] ?? [];
    expect(second.filter((entry) => entry.room !== null)).toHaveLength(21);
    expect(state.rounds[indexOf(state, 'R1C')].rooms).toEqual([7, 7, 7]);
    expect(route.slice(0, 16).every((destination) => destination === indexOf(state, 'R1'))).toBe(true);
  });

  it('draws the entry round from the warm-up results: every warm-up room winner in a different room', () => {
    let state = started(37, NO_QUAL_LINE_GRAPH);
    // scoreCurrentRound scores in seat order, so the first unit seated in a room wins it.
    const winners = new Set<string>();
    for (const room of new Set((state.assignments[0] ?? []).map((entry) => entry.room))) {
      const first = (state.assignments[0] ?? []).find((entry) => entry.room === room);
      if (room !== null && first) winners.add(first.name);
    }
    state = pressNextRound(scoreCurrentRound(state, 0));
    const entryRoomOfWinner = (state.assignments[1] ?? [])
      .filter((entry) => winners.has(entry.name))
      .map((entry) => entry.room);
    expect(entryRoomOfWinner).toHaveLength(winners.size);
    expect(new Set(entryRoomOfWinner).size).toBe(winners.size);
  });

  it('draws the entry round from the warm-up even when a fixed draw was left in the form', () => {
    const state = started(37, NO_QUAL_LINE_GRAPH, { ...NONE, drawPublication: 'fixed' });
    expect(state.gamemodeConfig.drawPublication).toBe('adaptive');
    expect(pooledRounds(state).some((round) => round.fixedRoomAssignments !== undefined)).toBe(false);
    expect(state.assignments[1] ?? []).toEqual([]);
    const next = pressNextRound(scoreCurrentRound(state, 0));
    expect((next.assignments[1] ?? []).filter((entry) => entry.room !== null)).toHaveLength(37);
  });

  it('seats a joiner during the warm-up in the entry round', () => {
    const state = started(37, NO_QUAL_LINE_GRAPH);
    const added = addWalkUpIndividual(state, 'Late');
    expect(added.status).toBe('added');
    if (added.status !== 'added') return;
    const next = pressNextRound(scoreCurrentRound(added.state, 0));
    expect((next.assignments[1] ?? []).some((entry) => entry.name === 'Late' && entry.room !== null)).toBe(
      true,
    );
  });

  it('keeps the entry round when a joiner before the start redraws the schedule from the settings', () => {
    const drawn = generatedState(generate(37, NO_QUAL_LINE_GRAPH));
    const added = addWalkUpIndividual(drawn, 'Early');
    expect(added.status).toBe('added');
    if (added.status !== 'added') return;
    expect(pooledRounds(added.state)).toHaveLength(2);
    expect(hasEntryRound(added.state)).toBe(true);
    expect(added.state.rounds[0].players).toBe(38);
  });

  it('lets a withdrawal during the entry round through: the bottom round arrives one short', () => {
    let state = started(37, EVERYONE_GRAPH);
    state = pressNextRound(scoreCurrentRound(state, 0));
    const victim = (state.assignments[1] ?? []).find((entry) => entry.room !== null)?.name as string;
    state = removeRosterUnit(state, victim);
    const result = advanceTournamentRound(scoreCurrentRound(state, 0));
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    const lower = result.state.rounds[indexOf(result.state, 'R1C')];
    expect(lower.rooms.reduce((sum, size) => sum + size, 0)).toBe(20);
  });

  it('still refuses that withdrawal in a plain qualification table', () => {
    const plain = createDefaultSetup({ ...NONE, poolingPhase: 'qual-table', waterfallGraph: EVERYONE_GRAPH });
    let state = startedState(
      generateTournament(
        createDefaultTournamentState({ confirmedCount: 37, players: playerNames(37) }),
        { ...plain, qualRoundsOverride: '2', nonCountingRounds: '1' },
        testRuntime(),
      ),
    );
    expect(hasEntryRound(state)).toBe(false);
    state = pressNextRound(scoreCurrentRound(state, 0));
    const victim = (state.assignments[1] ?? []).find((entry) => entry.room !== null)?.name as string;
    state = removeRosterUnit(state, victim);
    const result = advanceTournamentRound(scoreCurrentRound(state, 0));
    expect(result).toMatchObject({ status: 'blocked', reason: 'too-few-units' });
  });

  it.each(['upper-lower', 'single-elimination', 'kings-valley'] as const)(
    'is no entry round before %s',
    (scheduleLogic) => {
      expect(formHasEntryRound({ poolingPhase: 'none', scheduleLogic })).toBe(false);
    },
  );

  it('keeps single elimination under "None" at 2 warm-ups', () => {
    const state = started(37, '', { ...NONE, scheduleLogic: 'single-elimination' });
    expect(state.cfg.poolingPhase).toBe('none');
    expect(state.gamemodeConfig.entryRoundVersion).toBeUndefined();
    expect(state.rounds.slice(0, 2).every((round) => round.isNoElim && !round.isQual)).toBe(true);
  });

  it('still refuses an upper and lower bracket under "None"', () => {
    const result = generate(37, '', { ...NONE, scheduleLogic: 'upper-lower' });
    expect(result.status).toBe('invalid');
  });

  it('leaves a stored "None" Custom bracket as it was: no mark, and a reserve is still refused', () => {
    let stored = started(37, NO_QUAL_LINE_GRAPH);
    stored = {
      ...stored,
      cfg: { ...stored.cfg, poolingPhase: 'none' },
      gamemodeConfig: { ...stored.gamemodeConfig, entryRoundVersion: undefined },
      rounds: stored.rounds.map((round) => ({ ...round, isQual: false, isNoElim: true })),
      curRound: 2,
    };
    expect(hasEntryRound(stored)).toBe(false);
    expect(addWalkUpIndividual(stored, 'Late').status).not.toBe('added');
  });
});
