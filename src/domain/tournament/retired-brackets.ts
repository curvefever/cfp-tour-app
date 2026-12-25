import { isAppWrittenLogic } from './app-written-bracket';
import type { PersistedSetup, ScheduleLogicKey } from './types';

/**
 * The bracket styles the app no longer makes. A tournament stored as one can still be viewed: the settings it was
 * generated with keep the old name, so it shows what it was. A Setup form, or settings copied into one, read as the
 * style that took its place; nothing is written until the organiser changes the field.
 *
 * Upper and lower: a stored one is a Custom bracket marked `upperLowerVersion`, and plays on as one.
 */
const RETIRED_LOGICS: Partial<Record<ScheduleLogicKey, { replacedBy: ScheduleLogicKey; refusal: string }>> = {
  'upper-lower': {
    replacedBy: 'layered',
    refusal:
      'The upper and lower bracket is no longer in the app. Choose the layered bracket in Setup and generate again.',
  },
};

/** Why nothing can be generated with this schedule logic, or null for a logic the app still has. */
export const retiredLogicRefusal = (logic: ScheduleLogicKey): string | null =>
  RETIRED_LOGICS[logic]?.refusal ?? null;

/** A Setup form as it is read: a retired schedule logic is the one that took its place. */
export function withoutRetiredLogic<T extends Pick<PersistedSetup, 'scheduleLogic'>>(setup: T): T {
  const retired = RETIRED_LOGICS[setup.scheduleLogic];
  return retired ? { ...setup, scheduleLogic: retired.replacedBy } : setup;
}

/**
 * Whether a tournament of this logic is a bracket the app wrote, whose rounds carry their match stages: the ones it
 * writes now (`isAppWrittenLogic`) and a stored upper and lower bracket.
 */
export const isOrWasAppWritten = (logic: ScheduleLogicKey): boolean =>
  logic === 'upper-lower' || isAppWrittenLogic(logic);
