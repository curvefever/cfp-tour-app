import { getGameFormat } from '../../../domain/tournament/formats';
import type { PersistedSetup } from '../../../domain/tournament/types';
import { isHeadToHead } from './format-change-rules';

/**
 * What Setup says under "Pooling phase" where a Swiss ranked the strongest better in the simulations than the system
 * chosen: "Which pooling system ranks best" in `HANDOFF_LOG.md`. Only head-to-head formats play a Swiss. Pure.
 */

const HINTS: Partial<Record<PersistedSetup['poolingPhase'], string>> = {
  'group-stage': 'In simulations a Swiss ranked the strongest better than a group stage.',
  'qual-table': 'In simulations a Swiss ranked the strongest slightly better than a qualification table.',
};

export function poolingHint(form: Pick<PersistedSetup, 'gameFormat' | 'poolingPhase'>): string | null {
  if (!isHeadToHead(getGameFormat(form.gameFormat))) return null;
  return HINTS[form.poolingPhase] ?? null;
}
