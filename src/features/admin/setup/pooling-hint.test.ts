import { describe, expect, it } from 'vitest';
import type { GameFormatKey, PersistedSetup } from '../../../domain/tournament/types';
import { poolingHint } from './pooling-hint';

const THAN_GROUPS = 'In simulations a Swiss ranked the strongest better than a group stage.';
const THAN_TABLE = 'In simulations a Swiss ranked the strongest slightly better than a qualification table.';

describe('the sentence under "Pooling phase"', () => {
  it.each<[GameFormatKey, PersistedSetup['poolingPhase'], string]>([
    ['individual-1v1', 'group-stage', THAN_GROUPS],
    ['team-3v3', 'group-stage', THAN_GROUPS],
    ['individual-1v1', 'qual-table', THAN_TABLE],
    ['team-3v3', 'qual-table', THAN_TABLE],
  ])('says a Swiss ranked better: %s with %s', (gameFormat, poolingPhase, sentence) => {
    expect(poolingHint({ gameFormat, poolingPhase })).toBe(sentence);
  });

  it.each<[GameFormatKey, PersistedSetup['poolingPhase']]>([
    ['individual-1v1', 'swiss'],
    ['individual-1v1', 'none'],
    ['team-3v3', 'swiss'],
    ['ffa-individual', 'qual-table'],
    ['team-2v2v2v2', 'qual-table'],
  ])('says nothing for %s with %s', (gameFormat, poolingPhase) => {
    expect(poolingHint({ gameFormat, poolingPhase })).toBeNull();
  });
});
