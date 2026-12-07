import { describe, expect, it } from 'vitest';
import { appGateRefusal, type AppGate } from '../app-plan-form';

const gateOf = (phases: AppGate['phases']): AppGate => ({
  name: 'A test bracket',
  formats: ['ffa-individual'],
  phases,
  alternatives: () => 'pick another bracket instead',
});

describe('the pooling-phase refusal of a bracket the app writes', () => {
  it('names each phase the gate holds as the one to choose', () => {
    expect(
      appGateRefusal(gateOf(['qual-table', 'swiss', 'group-stage']), {
        gameFormat: 'ffa-individual',
        poolingPhase: 'none',
      }),
    ).toBe(
      'A test bracket cannot be written without a pooling phase yet: it follows the qualification table or a Swiss or a group stage. Choose a qualification table or a Swiss or a group stage, or pick another bracket instead.',
    );
  });

  it('names no pooling phase as a choice', () => {
    expect(
      appGateRefusal(gateOf(['swiss', 'none']), { gameFormat: 'ffa-individual', poolingPhase: 'qual-table' }),
    ).toMatch(/Choose a Swiss or no pooling phase, or pick another bracket instead\.$/);
  });
});
