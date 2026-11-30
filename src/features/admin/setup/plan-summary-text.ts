import { gamesTargetOf } from '../../../domain/tournament/app-plan-form';
import type { PlanNumber } from '../../../domain/tournament/app-written-bracket';
import type { RoomSize } from '../../../domain/tournament/types';

/** The words the Setup panels of the brackets the app writes from a plan (the layered bracket and the ladder) share. */

/** Said where there is no head count to plan for: by THE APP'S PLAN and by the panel of a bracket the app writes. */
export const NOTHING_TO_PLAN = 'Type a head count, or load the roster, to see the plan.';

/** Who set a number of a plan, and why: "the app's: <reason>", "yours", or "yours: <what the app made of it>". */
export const sourceOf = (number: PlanNumber): string => {
  if (number.setBy === 'app') return `the app's: ${number.reason}`;
  return number.reason ? `yours: ${number.reason}` : 'yours';
};

/** The games of a plan against "Games in all": "14, your games in all", "13 · 1 under your 14" or "16 · 2 over your 14"; null when none is typed. */
export const gamesAgainst = (games: number, typed: string | undefined): string | null => {
  const wanted = gamesTargetOf(typed);
  if (!wanted.ok || wanted.target === undefined) return null;
  const { target } = wanted;
  if (games === target) return `${games}, your games in all`;
  const gap = games < target ? `${target - games} under` : `${games - target} over`;
  return `${games} · ${gap} your ${target}`;
};

export const roomsWord = (count: number): string => (count === 1 ? '1 room' : `${count} rooms`);

/** The flag of a plan with rooms of a size outside the normal ones. */
export const lastResortFlag = (rooms: number, roomSize: RoomSize): string =>
  `${roomsWord(rooms)} of a size outside ${roomSize.min} to ${roomSize.max}, the last resort to seat everyone`;
