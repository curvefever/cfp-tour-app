import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Kind } from './cuts';
import { loadMoments, momentsKey, recordingModel, spreadOf, type Moments } from './matched-model';
import { scenarioSeed, seededRandom, shuffled } from './random';
import { NOISE, type Level } from './score-model';
import { simulate } from './simulate';

/**
 * The performance-spread moments of the room sizes only absentees make (FFA 2-5 units present, 2v2v2v2 2), added to
 * `performance-moments.json`:
 *   pnpm exec tsx scripts/seeding-simulation/pooling-moments.ts [--runs n]
 * Absentees do not depend on strength, so the units present in a room are a random subset of the units drawn into it:
 * the spreads are those of random subsets of the largest drawn rooms of simulated qualifications under the app's
 * draw. Entries already in the file stay as they are.
 */

const FIELDS: Record<Kind, { counts: number[]; sizes: number[] }> = {
  ffa: { counts: [32, 37, 40, 43], sizes: [2, 3, 4, 5] },
  '2v2v2v2': { counts: [24, 25, 31, 32, 37, 53], sizes: [2] },
};
const LEVELS: Level[] = ['ffa-like', 'team-like'];

/** The performances of every room of the largest size drawn. */
function drawnRooms(kind: Kind, level: Level, runs: number): number[][] {
  const sink = new Map<number, number[][]>();
  for (const count of FIELDS[kind].counts) {
    for (let run = 0; run < runs; run += 1) {
      const seed = scenarioSeed(`moments-present-${kind}-${count}`, level, 'little', run);
      simulate({ kind, count, mode: 'A' }, 'current', NOISE[level], seed, recordingModel(sink));
    }
  }
  return sink.get(Math.max(...sink.keys())) as number[][];
}

function subsetMoments(rooms: number[][], size: number, random: () => number): Moments {
  const spreads = rooms.map((room) => spreadOf(shuffled(room, random).slice(0, size)));
  const mean = spreads.reduce((sum, value) => sum + value, 0) / spreads.length;
  return { mean, sd: spreadOf(spreads) };
}

function main(args: string[]): void {
  const index = args.indexOf('--runs');
  const runs = index === -1 ? 400 : Number(args[index + 1]);
  const moments = loadMoments();
  let added = 0;
  for (const kind of Object.keys(FIELDS) as Kind[]) {
    for (const level of LEVELS) {
      const missing = FIELDS[kind].sizes.filter((size) => !moments[momentsKey(kind, level, size)]);
      if (missing.length === 0) continue;
      const rooms = drawnRooms(kind, level, runs);
      for (const size of missing) {
        const random = seededRandom(scenarioSeed(`moments-subset-${kind}-${size}`, level, 'little', 0));
        moments[momentsKey(kind, level, size)] = subsetMoments(rooms, size, random);
        added += 1;
      }
    }
  }
  const path = fileURLToPath(new URL('./performance-moments.json', import.meta.url));
  writeFileSync(path, JSON.stringify(moments, null, 1));
  console.log(`added ${added} entries to ${path}`);
}

main(process.argv.slice(2));
