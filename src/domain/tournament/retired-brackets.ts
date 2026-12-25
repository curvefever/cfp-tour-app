import { isAppWrittenLogic } from './app-written-bracket';
import type { PersistedSetup, ScheduleLogicKey } from './types';

/**
 * The bracket styles the app no longer makes. A tournament stored as one can still be viewed: the settings it was
 * generated with keep the old name, so it shows what it was. A Setup form, or settings copied into one, read as the
 * style that took its place; nothing is written until the organiser changes the field.
 *
 * Upper and lower: a stored one is a Custom bracket marked `upperLowerVersion`, and plays on as one.
 * Kings Valley: a stored one is a bracket phase of its own with no generator left. It is viewed, not played on: Next
 * Round refuses, and a roster change leaves the rounds ahead as drawn.
 */
interface RetiredLogic {
  replacedBy: ScheduleLogicKey;
  refusal: string;
  /** Why Next Round refuses a stored one; absent where a stored one plays on. */
  playRefusal?: string;
}

const RETIRED_LOGICS: Partial<Record<ScheduleLogicKey, RetiredLogic>> = {
  'kings-valley': {
    replacedBy: 'ladder',
    refusal: 'Kings Valley is no longer in the app. Choose the ladder in Setup and generate again.',
    playRefusal: 'Kings Valley is no longer in the app: this tournament can be viewed, but not played on.',
  },
  'upper-lower': {
    replacedBy: 'layered',
    refusal:
      'The upper and lower bracket is no longer in the app. Choose the layered bracket in Setup and generate again.',
  },
};

/** Why nothing can be generated with this schedule logic, or null for a logic the app still has. */
export const retiredLogicRefusal = (logic: ScheduleLogicKey): string | null =>
  RETIRED_LOGICS[logic]?.refusal ?? null;

/** Why a stored tournament of this logic can't be sent on to its next round, or null where it can. */
export const retiredPlayRefusal = (logic: ScheduleLogicKey): string | null =>
  RETIRED_LOGICS[logic]?.playRefusal ?? null;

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
