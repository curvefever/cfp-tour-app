import { swapChain } from './swap-chain';
import type { TournamentState } from './types';

/**
 * A unit's pooling place: its place, from 1, in the exit order the Qual or Groups line routes (the qualification
 * round's stored `standingsExitOrder`, the same order the pooling exit tags `PendingBracketSeed.seed` from; under no
 * pooling phase the entry round's table). Derived, never stored. A unit that arrived by a swap or a reserve fill
 * takes the place of the seat it took: every name the swap record leads to from an exit name shares its place.
 * A best of a place "BY POOLING PLACE" ranks its candidates by it (`best-place.ts`).
 */
export function poolingPlaces(state: TournamentState): (name: string) => number | undefined {
  const exitOrder = state.rounds.find((round) => round.standingsRoutes)?.standingsExitOrder ?? [];
  const successorOf = (unit: string) => state.withdrawnUnits.find((entry) => entry.name === unit)?.replacedBy;
  const placeByName = new Map<string, number>();
  exitOrder.forEach(({ name }, index) => {
    for (const holder of swapChain(successorOf, name, state.withdrawnUnits.length)) {
      if (!placeByName.has(holder)) placeByName.set(holder, index + 1);
    }
  });
  return (name) => placeByName.get(name);
}
