import { currentUnit } from './bracket-replay';
import { isCurrentRound, isRoundDone } from './round-columns';
import { rosterKeys } from './roster';
import type { TournamentState } from './types';
import { customFairCut } from './waterfall-fair-cut';
import { roundDestinations } from './waterfall-best';

/**
 * The record of a round's lucky-loser or best-of-a-place race once the round is sent on (`docs/views.md`, the race boxes):
 * who of the candidates went on and where, read from what Next Round stored (`luckyLosers`, the pools and line-ups of the
 * rounds that received them), never worked out again, so a later removal or score correction cannot change the record.
 */

/** What became of a candidate: it went on by the race, went on by its room's line, or is out. */
export type RaceFate =
  { kind: 'on'; destination: number } | { kind: 'elsewhere'; destination: number } | { kind: 'out' };

/** Whether the round's race is a record: the round is drawn and no longer in play. */
export function raceIsRecord(state: TournamentState, roundIndex: number): boolean {
  return (
    (state.assignments[roundIndex] ?? []).length > 0 &&
    !isCurrentRound(state, roundIndex) &&
    isRoundDone(state, roundIndex)
  );
}

/** The round the race sends its units to: a BEST line's, the fair cut's, or an elimination round's winners round. */
function raceDestination(state: TournamentState, roundIndex: number): number {
  const round = state.rounds[roundIndex];
  return (
    round.waterfallBest?.destination ??
    customFairCut(state, roundIndex)?.on ??
    round.winnersTo ??
    roundIndex + 1
  );
}

/** Whether `name` (the unit that holds its recorded seat now) sits in round `destination`: in its line-up, or waiting in its pool. */
function sitsIn(state: TournamentState, destination: number, name: string): boolean {
  return (
    (state.assignments[destination] ?? []).some((entry) => entry.name === name) ||
    (state.pendingBracketSeeds[destination] ?? []).some((entry) => entry.name === name)
  );
}

/**
 * Where each unit of a Custom bracket round's race went: the race's own destination (`on`), another round its room's line
 * sends it to (`elsewhere`), or nowhere (`out`). A unit swapped out since is followed to its replacement; one removed has no
 * place and reads as out.
 */
function waterfallFate(state: TournamentState, roundIndex: number): (name: string) => RaceFate {
  const round = state.rounds[roundIndex];
  const destination = raceDestination(state, roundIndex);
  const others = roundDestinations(round).filter((candidate) => candidate !== destination);
  const roster = new Set(rosterKeys(state.players));
  return (recorded) => {
    const name = currentUnit(state, roster, recorded);
    if (name === null) return { kind: 'out' };
    if (sitsIn(state, destination, name)) return { kind: 'on', destination };
    const other = others.find((candidate) => sitsIn(state, candidate, name));
    return other === undefined ? { kind: 'out' } : { kind: 'elsewhere', destination: other };
  };
}

/** Where each unit of an elimination round's lucky-loser race went: the stored lucky losers of the winners round, else the losers round or out. */
function eliminationFate(state: TournamentState, roundIndex: number): (name: string) => RaceFate {
  const round = state.rounds[roundIndex];
  const destination = raceDestination(state, roundIndex);
  const lucky = new Set(state.luckyLosers[destination] ?? []);
  return (name) => {
    if (lucky.has(name)) return { kind: 'on', destination };
    return round.losersTo == null ? { kind: 'out' } : { kind: 'elsewhere', destination: round.losersTo };
  };
}

/** The fate of a candidate of a round's race, as stored when the round was sent on. */
export function raceFates(state: TournamentState, roundIndex: number): (name: string) => RaceFate {
  return state.rounds[roundIndex].isWaterfall
    ? waterfallFate(state, roundIndex)
    : eliminationFate(state, roundIndex);
}

/**
 * The units that went on by the race but are not among `candidates` (a removal or a correction since changed the list):
 * their names, read from what was stored, so the record still shows them. Only a unit that played the round counts; a
 * Custom bracket pick is told by the `pick` it carries (`bestPickSeedVersion` 1), so an earlier tournament lists none.
 */
export function pickedBeyond(
  state: TournamentState,
  roundIndex: number,
  candidates: ReadonlySet<string>,
): string[] {
  const destination = raceDestination(state, roundIndex);
  const played = new Set((state.assignments[roundIndex] ?? []).map((entry) => entry.name));
  const stored = state.rounds[roundIndex].isWaterfall
    ? [...(state.assignments[destination] ?? []), ...(state.pendingBracketSeeds[destination] ?? [])]
        .filter((entry) => 'pick' in entry && entry.pick !== undefined)
        .map((entry) => entry.name)
    : (state.luckyLosers[destination] ?? []);
  return stored.filter((name) => played.has(name) && !candidates.has(name));
}
