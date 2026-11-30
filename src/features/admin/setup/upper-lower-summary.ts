import { expectedToPlay } from '../../../domain/tournament/bracket-entry-default';
import { deriveRoomSize, getGameFormat } from '../../../domain/tournament/formats';
import { groupSettingsOf, groupSizesOf } from '../../../domain/tournament/group-settings';
import type { PersistedSetup, RoomSize } from '../../../domain/tournament/types';
import { planUpperLowerFor } from '../../../domain/tournament/upper-lower-form';
import type { UpperLowerFinalWins } from '../../../domain/tournament/upper-lower-wins';
import {
  automaticRequest,
  upperLowerShape,
  type UpperLowerBand,
  type UpperLowerRound,
} from '../../../domain/tournament/upper-lower';
import { NOTHING_TO_PLAN } from './plan-summary-text';

/**
 * The placeholder of the upper and lower "Advance to bracket" field: the number the pooling setting asks for when the
 * field is left empty (`automaticRequest`), so nothing comes from a hidden value. "automatic" while the number waits
 * for a roster (a group stage, or an empty "Advance to bracket"), or when the setting is no number.
 */
export function upperLowerAutomaticPlaceholder(
  setup: Pick<
    PersistedSetup,
    'gameFormat' | 'poolingPhase' | 'qualAdv' | 'qualifiersPerGroup' | 'groupExit' | 'groupSize'
  >,
  registered: number | null,
): string {
  const format = getGameFormat(setup.gameFormat);
  const waitsForRoster = setup.poolingPhase === 'group-stage' || !setup.qualAdv.trim();
  if (!format || (registered === null && waitsForRoster)) return 'automatic';
  const groupCount = groupSizesOf(registered ?? 0, groupSettingsOf(setup).groupSize).length;
  const { request } = automaticRequest(setup, groupCount, registered ?? 0, deriveRoomSize(format));
  return request === null ? 'automatic' : `automatic: ${request}`;
}

/** One round of the bracket as the Setup panel lists it: its name, its rooms and where its units go. */
interface UpperLowerSummaryRound {
  name: string;
  rooms: string;
  goes: string;
}

/** A bracket as it is listed: the rooms of its two sides on one line, then a line per round. */
export interface UpperLowerRoomLines {
  rooms: string;
  rounds: UpperLowerSummaryRound[];
}

export type UpperLowerSummary =
  | { kind: 'waiting'; message: string }
  | { kind: 'refused'; message: string }
  | ({ kind: 'ready'; heading: string } & UpperLowerRoomLines);

/** Those of the units expected to play who are out at the table; nobody when the bracket takes more than are expected. */
export const upperLowerOut = (registered: number, inBracket: number): number =>
  Math.max(0, expectedToPlay(registered) - inBracket);

/** The one line over a plan, worded as the other brackets the app writes word theirs. Setup puts the registered before it. */
export const upperLowerHeading = (registered: number, inBracket: number): string =>
  `${expectedToPlay(registered)} expected to play · ${inBracket} in the bracket · ${upperLowerOut(registered, inBracket)} out at the table`;

const ranksText = (band: Pick<UpperLowerBand, 'first' | 'last'>): string =>
  band.first === band.last ? `${band.first}` : `${band.first}–${band.last}`;

function roomsText(real: number[]): string {
  return real.length === 1 ? `1 room of ${real[0]}` : `${real.length} rooms: ${real.join(', ')}`;
}

/** Where the units of a round go: its first room's bands, the ranks no band covers (eliminated) named last. */
function goesText(round: UpperLowerRound, finalWins: UpperLowerFinalWins | null): string {
  if (round.isFinal) {
    return finalWins
      ? `the title is decided here: the upper finalist needs ${finalWins.upper}, the lower finalist ${finalWins.lower} ${finalWins.lower === 1 ? 'win' : 'wins'}`
      : 'the title is decided here';
  }
  if (round.isRanking) return 'placement match: everyone is out after it';
  const bands = round.rooms[0];
  const parts = bands.map((band) => `${ranksText(band)} → ${band.to}`);
  const covered = bands.at(-1)?.last ?? 0;
  if (covered < round.declared[0])
    parts.push(`${ranksText({ first: covered + 1, last: round.declared[0] })} out`);
  return parts.join(' · ');
}

/** The rooms and rounds of a bracket with `entry` units in it, as they are listed. */
export function upperLowerRoomLines(
  plan: { entry: number; upper: number | null; firstRound: number; finalWins: UpperLowerFinalWins | null },
  roomSize: RoomSize,
): UpperLowerRoomLines {
  const shape = upperLowerShape(plan.entry, roomSize, plan.firstRound, plan.upper);
  return {
    rooms: `upper ${shape.upper.join(', ')} · lower ${shape.lower.join(', ')}`,
    rounds: shape.rounds.map((round) => ({
      name: round.name,
      rooms: roomsText(round.real),
      goes: goesText(round, plan.finalWins),
    })),
  };
}

/**
 * What the Setup panel of an upper and lower bracket says for this form and head count: who is in the bracket, its
 * rooms and the rounds that follow, or why there is no bracket (the same words generation refuses with), or that it
 * waits for a head count.
 */
export function upperLowerSummary(setup: PersistedSetup, registered: number | null): UpperLowerSummary {
  const format = getGameFormat(setup.gameFormat);
  if (!format || registered === null) return { kind: 'waiting', message: NOTHING_TO_PLAN };
  const planned = planUpperLowerFor(setup, registered);
  if (!planned.ok) return { kind: 'refused', message: planned.message };
  const { plan, roomSize } = planned;
  return {
    kind: 'ready',
    heading: `${registered} registered · ${upperLowerHeading(registered, plan.entry)}`,
    ...upperLowerRoomLines(plan, roomSize),
  };
}
