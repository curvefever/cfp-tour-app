import { exitBandAtRank, type FairCutRest, type RoomExitBand, type RoundExitRule } from './room-exits';
import type { RaceOutlook } from './race-outlook';
import type { TournamentRound } from './types';

export type RowResult =
  | 'advance'
  | 'advance-second'
  | 'advance-third'
  | 'advance-placement'
  | 'place'
  | 'drop'
  | 'eliminate'
  | 'lucky'
  | 'candidate'
  | 'pending'
  | 'undecided'
  | 'promote'
  | 'stay'
  | 'demote'
  | '';

/** The result of a row going on to a destination of the given group: the first group green, the second yellow, the third and later purple. */
export function destinationGroupResult(group = 0): RowResult {
  if (group <= 0) return 'advance';
  return group === 1 ? 'advance-second' : 'advance-third';
}

export interface RoomRowInput {
  /** The round's exit rule: only a per-room rule gives a row a result of its own. */
  rule: RoundExitRule;
  /** The bands of this row's room (empty unless the rule is per-room). */
  bands: RoomExitBand[];
  /** The row's place in its room, 1-based. */
  rank: number;
  /** Named among the lucky losers of the round after this one (known once this round is advanced). */
  lucky: boolean;
  /** In a room tie that is not resolved yet. */
  pendingTie: boolean;
  /** Every unit of the room has a score. */
  roomComplete: boolean;
  /** The round has been advanced past (it is not the current round any more). */
  roundDecided: boolean;
  /** The row's unit was absent: what becomes of it (see `absenteeFate`). Its `rank` is then its place after every present unit. */
  absentee?: AbsenteeFate;
  /** What the race of a round in play says of the row's unit (`raceOutlook`): through or beaten once it is certain. Absent: undecided. */
  outlook?: RaceOutlook;
}

/** What becomes of an absentee: a custom bracket and Kings Valley route it by its rank (last of its room; a v2 custom bracket cuts one whose seat does not lead where the room's last place goes), a winners round drops it to the losers bracket, every other round cuts it. */
export type AbsenteeFate = 'rank' | 'drop' | 'eliminate';

export function absenteeFate(
  round: Pick<TournamentRound, 'bracket' | 'isWaterfall' | 'isKingsValley'>,
  leavesCustomBracket = false,
): AbsenteeFate {
  if (round.bracket === 'winners') return 'drop';
  if (round.isWaterfall && leavesCustomBracket) return 'eliminate';
  return round.isWaterfall || round.isKingsValley ? 'rank' : 'eliminate';
}

export interface RoomRowResult {
  result: RowResult;
  /** The star after the name: a decided lucky loser, or a candidate while the round is still being played. */
  star: 'lucky' | 'candidate' | null;
}

/**
 * An advance band reads green, yellow or purple by its destination's group in the column (`exit-groups.ts`): the
 * same colour in every room of the column, and the same as the standings column's destination groups. A band to a
 * ranking round is neutral: the units play for places.
 */
export function advanceResult(band: { group?: number; placement?: true }): RowResult {
  return band.placement ? 'advance-placement' : destinationGroupResult(band.group);
}

/** What a race's outlook says of a unit: taken (through), not taken (beaten) or null while it is open (undecided, or no outlook). */
export function takenByOutlook(outlook: RaceOutlook | undefined): boolean | null {
  if (outlook === 'through') return true;
  return outlook === 'beaten' ? false : null;
}

/** Whether a unit of a best or lucky place is taken: the round's record once it is sent on, the race's outlook while it is played; null while it is open. */
function takenByRace({
  lucky,
  roundDecided,
  outlook,
}: Pick<RoomRowInput, 'lucky' | 'roundDecided' | 'outlook'>): boolean | null {
  return roundDecided ? lucky : takenByOutlook(outlook);
}

function bandResult(band: RoomExitBand | null, input: RoomRowInput): RoomRowResult {
  if (!band) return { result: 'eliminate', star: null };
  if (band.kind === 'eliminate' && band.placement) return { result: 'place', star: null };
  switch (band.kind) {
    case 'advance':
      return { result: advanceResult(band), star: null };
    case 'best-place': {
      const taken = takenByRace(input);
      if (taken === null) return { result: 'candidate', star: 'candidate' };
      if (taken) return { result: advanceResult(band), star: 'lucky' };
      return restResult(band.otherwise);
    }
    case 'lucky-chance': {
      const taken = takenByRace(input);
      if (taken === null) return { result: 'candidate', star: 'candidate' };
      if (taken) return { result: band.to ? advanceResult(band.to) : 'lucky', star: 'lucky' };
      return restResult(band.otherwise);
    }
    default:
      // drop, eliminate, promote, stay and demote read as their own kinds.
      return { result: band.kind, star: null };
  }
}

/**
 * A unit of a best place or a lucky place that was not taken: out, dropped to the losers bracket, or in the colour of
 * the round its room's line (a Custom bracket's rest) sends it to.
 */
function restResult(otherwise: FairCutRest): RoomRowResult {
  if (otherwise === 'eliminate') return { result: 'eliminate', star: null };
  if ('drop' in otherwise) return { result: 'drop', star: null };
  return { result: advanceResult(otherwise), star: null };
}

/**
 * What a row of a room card shows beside its name. Pooling rooms have no result of their own (the standings
 * carry it), so no stripe; a room still being scored is undecided for everyone; a room tie nobody has resolved
 * is pending; otherwise the row's band decides. A lucky-loser candidate stays undecided (dashed, with a dashed star)
 * until its race is certain (`outlook`) or the round is advanced.
 */
export function roomRowResult(input: RoomRowInput): RoomRowResult {
  const { bands, pendingTie, rank, roomComplete, rule } = input;
  if (rule.kind !== 'per-room') return { result: '', star: null };
  if (!roomComplete) return { result: 'undecided', star: null };
  if (input.absentee === 'drop') return { result: 'drop', star: null };
  if (input.absentee === 'eliminate') {
    // An absentee of a ranking room is out like the others there: it plays for places.
    const ranking = bands.some((band) => band.kind === 'eliminate' && band.placement);
    return { result: ranking ? 'place' : 'eliminate', star: null };
  }
  if (pendingTie) return { result: 'pending', star: null };
  const band = exitBandAtRank(bands, rank);
  // An absentee that falls on a best or lucky place follows its room's own line (a Custom bracket's rest), as it does everywhere.
  if (input.absentee && (band?.kind === 'best-place' || band?.kind === 'lucky-chance')) {
    return restResult(band.otherwise);
  }
  return bandResult(band, input);
}
