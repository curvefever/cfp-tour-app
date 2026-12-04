import { GROUP_BAND_KEY_PREFIX } from '../../domain/tournament/advancement';
import { isGroupExitCutoffKey } from '../../domain/tournament/group-exit';

/**
 * The heading of a standings cut-off tie banner: the last group spot, a group's own cut-off, a Groups line's band
 * boundary ("Groups tie between R1 and R1C"), or a qualification table's (against its bands, or the single cut-off).
 * After a Swiss whose graph has a Qual line it reads "Swiss tie" in place of "Qualification tie".
 * `boundaryText` names the destinations a band-boundary tie decides between. `severalExitTies`: the group exit has
 * more than one tie between groups (one per level), so each reads "a spot", not "the last spot".
 */
export function cutoffTieHeading(
  key: string,
  tie: { groupLabel?: string },
  boundaryText: string | null,
  cutoffValue: string,
  afterSwiss = false,
  severalExitTies = false,
): string {
  if (isGroupExitCutoffKey(key)) {
    return `⚖ Groups: tie for ${severalExitTies ? 'a' : 'the last'} spot (${cutoffValue})`;
  }
  if (tie.groupLabel) return `⚖ Group ${tie.groupLabel} qualification tie at the cut-off (${cutoffValue})`;
  if (key.startsWith(GROUP_BAND_KEY_PREFIX) && boundaryText) {
    return `⚖ Groups tie between ${boundaryText} (${cutoffValue})`;
  }
  const name = afterSwiss ? 'Swiss' : 'Qualification';
  return boundaryText
    ? `⚖ ${name} tie between ${boundaryText} (${cutoffValue})`
    : `⚖ ${name} tie at the cut-off (${cutoffValue})`;
}
