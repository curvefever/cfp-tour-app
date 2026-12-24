import { describe, expect, it } from 'vitest';
import { planSharedFinalInFullRooms } from '../double-elimination-full-rooms';
import {
  sharedFinalDoubleEliminationBracketPhase,
  type SharedFinalDoubleEliminationConfig,
} from '../double-elimination-shared-final';
import { deriveRoomSize } from '../formats';
import type { RoomSize, TournamentRound } from '../types';
import { FFA_PLANS, FULL_ROOMS_PLANS } from './full-rooms-shared-fixtures';
import { requireGameFormat } from './test-fixtures';

const roomsOfUpTo = (full: number): RoomSize => ({
  min: full - 1,
  max: full,
  ideal: full,
  fullRooms: true,
});

const counts = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

function phaseOf(
  entering: number,
  full: number,
  overrides: Partial<SharedFinalDoubleEliminationConfig> = {},
): TournamentRound[] {
  return sharedFinalDoubleEliminationBracketPhase(entering, 1, {
    roomSize: roomsOfUpTo(full),
    finalSize: full,
    lbQualifiers: 2,
    fullRoomsPlan: true,
    ...overrides,
  });
}

/** A plan round by round, as the reference writes it; the Final is not listed. */
const planText = (rounds: TournamentRound[]) =>
  rounds
    .slice(0, -1)
    .map((round) => `${round.bracket === 'winners' ? 'W' : 'L'}${round.players}>${round.advTotal}`)
    .join(' ');

describe('shared Final in full rooms: the plans', () => {
  it.each(Object.keys(FULL_ROOMS_PLANS))(
    'rooms and LB qualifiers %s: the reference plan at every listed entry',
    (key) => {
      const [full, lbQualifiers] = key.split(',').map(Number);
      const expected = FULL_ROOMS_PLANS[key];
      const planned = Object.keys(expected).map((entering) => [
        entering,
        planText(phaseOf(Number(entering), full, { lbQualifiers })),
      ]);
      expect(Object.fromEntries(planned)).toEqual(expected);
    },
  );

  it.each([
    [1, 12, 'W12>8 W8>4 L8>4 L4>2 W4>2 L4>3 L3>1'],
    [1, 24, 'W24>12 W12>8 L16>8 L8>4 W8>4 L8>4 L4>2 W4>2 L4>3 L3>1'],
    [1, 37, 'W37>24 L13>8 W24>16 L16>8 W16>8 L16>8 L8>4 W8>4 L8>4 L4>2 W4>2 L4>3 L3>1'],
    [2, 12, 'W12>8 W8>4 L8>5 W4>1 L8>4 L4>2'],
    [2, 24, 'W24>12 W12>8 L16>8 L8>4 W8>4 L8>5 W4>1 L8>4 L4>2'],
    [2, 37, 'W37>24 L13>8 W24>12 W12>8 L24>12 W8>4 L16>8 L8>5 W4>1 L8>4 L4>2'],
  ])('a Final of 3 in rooms of four, %i from the losers bracket, %i entering', (lbQualifiers, n, plan) => {
    const rounds = phaseOf(n, 4, { finalSize: 3, lbQualifiers });
    expect(planText(rounds)).toBe(plan);
    expect(rounds.at(-1)).toMatchObject({ isFinal: true, rooms: [3] });
  });

  // The rule is for an entry that is no multiple of a room, with two exceptions (17 and 16). A multiple of a room has no
  // short room, but for 6 in rooms of three.
  it('has short rooms in the first winners and first losers rounds only, but for the listed entries', () => {
    const elsewhere: string[] = [];
    for (const full of [3, 4, 5]) {
      for (const entering of counts(2 * full, 60)) {
        // No plan in full rooms: the fallback below.
        if (full === 5 && entering === 11) continue;
        const rounds = phaseOf(entering, full).slice(0, -1);
        const firstLosers = rounds.findIndex((round) => round.bracket === 'losers');
        rounds.forEach((round, index) => {
          const short = round.rooms.filter((size) => size < full).length;
          const atStart = entering % full !== 0 && (index === 0 || index === firstLosers);
          if (short > 0 && !atStart) {
            elsewhere.push(
              `rooms of ${full}, ${entering}: ${short} short in the ${round.bracket} round of ${round.players}`,
            );
          }
        });
      }
    }
    expect(elsewhere).toEqual([
      'rooms of 3, 6: 1 short in the losers round of 5',
      'rooms of 4, 17: 1 short in the losers round of 11',
      'rooms of 5, 16: 2 short in the losers round of 8',
    ]);
  });

  it.each([
    ['11 entering, 2 LB qualifiers', 11, 2],
    ['11 entering, 4 LB qualifiers', 11, 4],
    ['12 entering, 4 LB qualifiers', 12, 4],
  ])('rooms of five, %s: with no full-rooms plan, plans as before', (_label, entering, lbQualifiers) => {
    const input = { roomSize: roomsOfUpTo(5), finalSize: 5, lbQualifiers };
    expect(planSharedFinalInFullRooms(entering, input)).toBeNull();
    expect(phaseOf(entering, 5, { lbQualifiers })).toEqual(
      phaseOf(entering, 5, { lbQualifiers, fullRoomsPlan: false }),
    );
  });

  it.each([
    [24, [12, 8, 4, 2]],
    [31, [20, 12, 8, 4, 2]],
    [37, [24, 16, 8, 4, 2]],
  ])('plans %i entering with typed round targets as before', (entering, explicitTargets) => {
    expect(phaseOf(entering, 4, { explicitTargets })).toEqual(
      phaseOf(entering, 4, { explicitTargets, fullRoomsPlan: false }),
    );
  });

  it('plans FFA as before, from 9 to 60 entering', () => {
    const roomSize = deriveRoomSize(requireGameFormat('ffa-individual'));
    const planned = counts(9, 60).map((entering) => [entering, planText(phaseOf(entering, 8, { roomSize }))]);
    expect(Object.fromEntries(planned)).toEqual(FFA_PLANS);
  });
});
