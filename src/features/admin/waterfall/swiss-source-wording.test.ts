import { describe, expect, it } from 'vitest';
import { standingsKindOfSetup } from '../../../domain/tournament/waterfall-numbering';
import { createDefaultSetup } from '../../../domain/tournament/state-defaults';
import { cutoffTieHeading } from '../../bracket/cutoff-tie-heading';
import { sourceName, standingsSourceName } from './waterfall-format';

const WITH_LINE = 'ROUNDS:\nR1 = 8\nFinal = 8 FINAL\n\nROUTES:\nQual: 1-8->R1\nR1: 1-8->Final\n';
const WITHOUT_LINE = 'ROUNDS:\nR1 = 8\nFinal = 8 FINAL\n\nROUTES:\nR1: 1-8->Final\n';

describe('the Swiss as a source of a Custom bracket', () => {
  const swiss = (waterfallGraph: string) =>
    createDefaultSetup({ scheduleLogic: 'waterfall-bracket', poolingPhase: 'swiss', waterfallGraph });

  it('a Swiss is a "qual" source whatever its graph text holds: a Qual line, none, or no graph yet', () => {
    expect(standingsKindOfSetup(swiss(WITH_LINE))).toBe('qual');
    expect(standingsKindOfSetup(swiss(WITHOUT_LINE))).toBe('qual');
    expect(standingsKindOfSetup(swiss(''))).toBe('qual');
  });

  it('a Groups line under a Swiss does not change its source: the editor offers to turn it into a Qual line', () => {
    expect(standingsKindOfSetup(swiss(WITH_LINE.replace('Qual:', 'Groups:')))).toBe('qual');
  });

  it('the other pooling phases are unchanged', () => {
    const base = { scheduleLogic: 'waterfall-bracket' as const, waterfallGraph: WITHOUT_LINE };
    expect(standingsKindOfSetup(createDefaultSetup({ ...base, poolingPhase: 'qual-table' }))).toBe('qual');
    expect(standingsKindOfSetup(createDefaultSetup({ ...base, poolingPhase: 'group-stage' }))).toBe('groups');
    // No pooling phase before a Custom bracket is an entry round, which its Qual line routes (`entry-round.test.ts`).
    expect(standingsKindOfSetup(createDefaultSetup({ ...base, poolingPhase: 'none' }))).toBe('qual');
    expect(
      standingsKindOfSetup(
        createDefaultSetup({ ...base, poolingPhase: 'none', scheduleLogic: 'single-elimination' }),
      ),
    ).toBeNull();
  });

  it('the source reads "Swiss standings" in the editor, the table and the groups keep their names', () => {
    expect(standingsSourceName('qual', 'swiss')).toBe('Swiss standings');
    expect(standingsSourceName('qual')).toBe('Qualification table');
    expect(standingsSourceName('groups', 'swiss')).toBe('Groups');
    expect(sourceName('Qual', 'qual', 'swiss')).toBe('Swiss standings');
    expect(sourceName('R1', 'qual', 'swiss')).toBe('R1');
  });

  it('a cut-off tie after a Swiss reads "Swiss tie"', () => {
    expect(cutoffTieHeading('qual-band-1', {}, 'U and L', '7 pts', 'swiss')).toBe(
      '⚖ Swiss tie between U and L (7 pts)',
    );
    expect(cutoffTieHeading('qual-cutoff', {}, null, '7 pts', 'swiss')).toBe(
      '⚖ Swiss tie at the cut-off (7 pts)',
    );
    expect(cutoffTieHeading('qual-cutoff', {}, null, '7 pts')).toBe(
      '⚖ Qualification tie at the cut-off (7 pts)',
    );
  });
});

describe('the entry round as a source of a Custom bracket', () => {
  it('reads "Entry round" in the editor, and a cut-off tie reads "Entry round tie"', () => {
    expect(standingsSourceName('qual', 'entry-round')).toBe('Entry round');
    expect(standingsSourceName('groups', 'entry-round')).toBe('Groups');
    expect(sourceName('Qual', 'qual', 'entry-round')).toBe('Entry round');
    expect(cutoffTieHeading('qual-band-1', {}, 'U and L', '7 pts', 'entry-round')).toBe(
      '⚖ Entry round tie between U and L (7 pts)',
    );
    expect(cutoffTieHeading('qual-cutoff', {}, null, '7 pts', 'entry-round')).toBe(
      '⚖ Entry round tie at the cut-off (7 pts)',
    );
  });

  it('is the Qual source of a Custom bracket with no pooling phase, whatever its graph text holds', () => {
    const none = (waterfallGraph: string) =>
      createDefaultSetup({ scheduleLogic: 'waterfall-bracket', poolingPhase: 'none', waterfallGraph });
    expect(standingsKindOfSetup(none(WITH_LINE))).toBe('qual');
    expect(standingsKindOfSetup(none(WITHOUT_LINE))).toBe('qual');
    expect(standingsKindOfSetup(none(''))).toBe('qual');
  });
});
