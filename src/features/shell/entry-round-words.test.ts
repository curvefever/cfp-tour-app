import { describe, expect, it } from 'vitest';
import { buildQualWaterfall, QUAL_GRAPH } from '../../domain/tournament/__tests__/qual-waterfall';
import { pressNextRound, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { computeRankings } from '../../domain/tournament/rankings';
import { standingsKind } from '../../domain/tournament/standings-display';
import { createDefaultSetup } from '../../domain/tournament/state-defaults';
import type { TournamentState } from '../../domain/tournament/types';
import { settingsRecapGroups } from '../admin/settings-recap';
import { visibleFormatFields } from '../admin/setup/format-fields';
import { eliminatedWhere } from '../rankings/ranking-where';
import { standingsNames } from '../tournament/components/standings-names';
import { tabContextFor } from './tabs';

/** What an entry round (no pooling phase before a Custom bracket) is called, in every helper that names the table. */

const NONE = { poolingPhase: 'none' } as const;

/** The entry round played and sent on: the warm-up, then the entry round, then the table's exit. */
function afterEntryRound(count: number): TournamentState {
  let state = buildQualWaterfall(count, QUAL_GRAPH, NONE);
  state = pressNextRound(scoreCurrentRound(state, 0));
  return pressNextRound(scoreCurrentRound(state, 0));
}

const recapItems = (state: TournamentState): Record<string, string> =>
  Object.fromEntries(
    settingsRecapGroups(state).flatMap((group) => group.items.map((item) => [item.label, item.value])),
  );

describe.each([31, 37, 43, 53])('an entry round with %i registered is named as such', (count) => {
  const state = afterEntryRound(count);

  it('is a standings phase called "Entry round", on the tab and in a sentence', () => {
    expect(standingsKind(state)).toBe('entry-round');
    expect(standingsNames('entry-round')).toEqual({
      title: 'Entry round',
      inline: 'entry round',
      explainer: 'How the entry round works',
    });
    const context = tabContextFor({
      state,
      summary: undefined,
      canAdmin: false,
      stateReceived: true,
      nowMs: 0,
    });
    expect(context.standingsTitle).toBe('Entry round');
  });

  it('puts every unit the entry round sent out at "Entry round · #N" in Rankings', () => {
    const rankings = computeRankings(state);
    if (!rankings) throw new Error('no rankings');
    const labels = bracketRoundLabels(state);
    expect(rankings.eliminatedList).toHaveLength(count - 24);
    for (const entry of rankings.eliminatedList) {
      expect(eliminatedWhere(state, entry, labels)).toBe(`Entry round · #${entry.poolRank?.rank}`);
    }
  });
});

describe('an entry round is still a qualification table where no entry round was made', () => {
  it('a plain table keeps its names', () => {
    const state = buildQualWaterfall(37, QUAL_GRAPH, { poolingPhase: 'qual-table' });
    expect(standingsKind(state)).toBe('qualification');
  });

  it('a no-pooling bracket with no pooling rounds has no standings', () => {
    expect(standingsKind({ rounds: [] })).toBeNull();
  });
});

describe('the settings of an entry round', () => {
  it('the running recap says a warm-up and an entry round, and lists the scoring system', () => {
    const items = recapItems(buildQualWaterfall(37, QUAL_GRAPH, NONE));
    expect(items['Pooling phase']).toBe('No pooling phase: a warm-up, then the entry round');
    expect(items['Scoring system']).toBeDefined();
  });

  it('shows the scoring fields under "None" for a Custom bracket, and hides them before single elimination', () => {
    const fieldsOf = (scheduleLogic: 'waterfall-bracket' | 'single-elimination') =>
      visibleFormatFields(createDefaultSetup({ ...NONE, scheduleLogic, scoring: 'positional-points' }));
    expect(fieldsOf('waterfall-bracket').has('positionalPointsTable')).toBe(true);
    expect(fieldsOf('single-elimination').has('positionalPointsTable')).toBe(false);
  });
});
