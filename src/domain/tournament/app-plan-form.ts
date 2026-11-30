import { appWrittenStageOf, type AppWrittenLogic } from './app-written-bracket';
import { getGameFormat, POOLING_PHASE_WORDS } from './formats';
import { matchFormatToken, parseMatchFormatToken } from './match-format';
import {
  matchFormatConfig,
  parseMatchOverrides,
  stageFormat,
  type MatchSettings,
} from './round-match-formats';
import type { GameFormatKey, PoolingPhaseKey } from './types';

/**
 * What the Setup forms of the brackets the app writes from a plan (the layered bracket and the ladder) have in common:
 * the words of the gate, how typed numbers are read, the plans kept, and the match format a round is written with by
 * hand. Nothing here depends on the shape of a particular bracket.
 */

/** Which game formats and pooling phases a bracket is written for, and what a refusal calls it and offers instead. */
export interface AppGate {
  /** "A layered bracket". */
  name: string;
  formats: readonly GameFormatKey[];
  phases: readonly PoolingPhaseKey[];
  /** "pick the upper and lower bracket or single elimination instead", for the format chosen. */
  alternatives: (gameFormat: GameFormatKey) => string;
}

/** Each pooling phase as a refusal names it. */
const POOLING_PHASE_WHERE: Record<PoolingPhaseKey, string> = {
  none: 'without a pooling phase',
  'qual-table': 'after a qualification table',
  swiss: 'after a Swiss',
  'group-stage': 'after a group stage',
};

/** Why the bracket is not offered for this game format and pooling phase, or null when it is. */
export function appGateRefusal(
  gate: AppGate,
  form: { gameFormat: GameFormatKey; poolingPhase: PoolingPhaseKey },
): string | null {
  const alternatives = gate.alternatives(form.gameFormat);
  if (!gate.formats.includes(form.gameFormat)) {
    const label = getGameFormat(form.gameFormat)?.label ?? form.gameFormat;
    const written = gate.formats.map((key) => getGameFormat(key)?.label ?? key).join(' or ');
    return `${gate.name} is not available for ${label} yet: it is written for ${written}. Please ${alternatives}.`;
  }
  if (!gate.phases.includes(form.poolingPhase)) {
    const follows = gate.phases.map((phase) => POOLING_PHASE_WORDS[phase].recap.toLowerCase());
    return `${gate.name} cannot be written ${POOLING_PHASE_WHERE[form.poolingPhase]} yet: it follows the ${follows.join(' or the ')}. Choose a qualification table, or ${alternatives}.`;
  }
  return null;
}

/** A typed whole number, undefined when the field is empty, null when it is not a positive whole number. */
export function typedWholeNumber(raw: string): number | null | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  return /^[1-9][0-9]*$/.test(text) ? Number(text) : null;
}

/** The numbers typed into some fields, each by its key and with its name in Setup; or the first that is no number. */
export function readTypedNumbers<Key extends string>(
  fields: Record<Key, readonly [raw: string, label: string]>,
): { ok: true; typed: Partial<Record<Key, number>> } | { ok: false; message: string } {
  const typed: Partial<Record<Key, number>> = {};
  for (const [key, [raw, label]] of Object.entries(fields) as Array<[Key, readonly [string, string]]>) {
    const value = typedWholeNumber(raw);
    if (value === null) return { ok: false, message: `${label} must be a whole number — got "${raw}".` };
    if (value !== undefined) typed[key] = value;
  }
  return { ok: true, typed };
}

/** One line of a field that holds a number per round: a round's name and the number as typed. */
export interface TypedLine {
  name: string;
  value: string;
}

/** The lines of such a field, in the order typed. */
export function parseTypedLines(text: string): TypedLine[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const at = line.lastIndexOf(':');
      return at < 0
        ? { name: line, value: '' }
        : { name: line.slice(0, at).trim(), value: line.slice(at + 1).trim() };
    });
}

export const typedLinesText = (lines: TypedLine[]): string =>
  lines.map((line) => `${line.name}: ${line.value}`).join('\n');

/** The field's text with the number of one name set, or taken out when `value` is empty. */
export function withTypedLine(text: string, name: string, value: string): string {
  const lines = parseTypedLines(text);
  const known = lines.some((line) => line.name === name);
  const next = known
    ? lines.map((line) => (line.name === name ? { name, value } : line))
    : [...lines, { name, value }];
  return typedLinesText(next.filter((line) => line.value.trim() !== ''));
}

/** The most plans kept: the running Admin plans the same few inputs again after every score. */
const PLAN_CACHE_SIZE = 8;

/**
 * `plan` with the answer for the same form, head count and first round kept (a few of them, the oldest dropped first), so
 * a score that leaves the number who play as it is does not plan again. A plan is pure in its inputs: the answer is the
 * one planning would give, and the plans it returns are read, never changed.
 */
export function keepingPlans<Form, Result>(
  plan: (form: Form, registered: number, firstRoundNumber?: number) => Result,
): (form: Form, registered: number, firstRoundNumber?: number) => Result {
  const cache = new Map<string, Result>();
  return (form, registered, firstRoundNumber) => {
    const key = JSON.stringify([form, registered, firstRoundNumber]);
    const kept = cache.get(key);
    if (kept !== undefined) return kept;
    const made = plan(form, registered, firstRoundNumber);
    if (cache.size >= PLAN_CACHE_SIZE) cache.delete(cache.keys().next().value as string);
    cache.set(key, made);
    return made;
  };
}

/** The match format of a round as a ROUNDS-line token, or '' for the default single game (the Final carries none). */
export function roundFormatToken(roundName: string, form: MatchSettings, logic: AppWrittenLogic): string {
  if (roundName === 'Final') return '';
  const override = parseMatchFormatToken(parseMatchOverrides(form.matchOverrides)[roundName] ?? '');
  const match = override ?? stageFormat(appWrittenStageOf(roundName, false), matchFormatConfig(form, logic));
  return match.bestOf !== undefined || match.games !== 1 ? matchFormatToken(match) : '';
}
