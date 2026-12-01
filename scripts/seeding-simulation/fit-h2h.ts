import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  bisect,
  consecutivePairs,
  correlation,
  correlationInterval,
  median,
  placeProfiles,
  withinRoomSpread,
  type Correlation,
  type UnitPair,
} from './calibrate';
import { SOURCE_FIELDS, simulateHeadToHead, type HeadDraw, type HeadField } from './h2h-qualification';
import {
  loadMoments,
  momentsKey,
  recordingModel,
  scoreModelFor,
  spreadOf,
  type Moments,
} from './matched-model';
import { scenarioSeed, seededRandom } from './random';
import { loadSources, observations, poolObservations, POOLS, type RoomObservation } from './real-rooms';
import { LEGACY_MODEL, NOISE, type HeadLevel, type ScoreModel } from './score-model';
import type { HeadKind } from './kinds';

/**
 * Calibration of the head-to-head score model (rooms of 2) against the 1v1 and 3v3 events (`docs/real-scores.md`).
 *   pnpm exec tsx scripts/seeding-simulation/fit-h2h.ts --real             the statistics on the real data
 *   pnpm exec tsx scripts/seeding-simulation/fit-h2h.ts --noise [--runs n]  the noise of each head-to-head level
 *   pnpm exec tsx scripts/seeding-simulation/fit-h2h.ts --moments [--runs n] the size-2 entries of performance-moments.json
 *   pnpm exec tsx scripts/seeding-simulation/fit-h2h.ts --accept [--runs n]  the acceptance figures of the fitted models
 * The order of a fresh fit is --noise (then `NOISE` in score-model.ts), --moments, --accept.
 */

const LEVELS = Object.keys(SOURCE_FIELDS) as HeadLevel[];
/** The levels that have a noise; the moments and the acceptance need one. */
const FITTED_LEVELS = LEVELS.filter((level) => Number.isFinite(NOISE[level]));
const KINDS: HeadKind[] = ['1v1', '3v3'];
const MOMENT_COUNTS = [12, 23, 26, 31, 37];
const OTHER_COUNTS = [12, 23, 37];

const two = (value: number) => value.toFixed(2);
const three = (value: number) => value.toFixed(3);

function option(args: string[], name: string, fallback: number): number {
  const index = args.indexOf(name);
  return index === -1 ? fallback : Number(args[index + 1]);
}

function sourceRooms(key: string): RoomObservation[] {
  const source = loadSources().find((candidate) => candidate.key === key);
  if (!source) throw new Error(`no source ${key}`);
  return observations(source);
}

/** The pairs of an event's qualification rounds, which the fit targets. */
function realPairs(level: HeadLevel): UnitPair[] {
  return consecutivePairs(sourceRooms(SOURCE_FIELDS[level].source).filter((room) => room.qualification));
}

interface Simulated {
  rooms: RoomObservation[];
  correlation: Correlation;
}

/** `runs` qualifications; the seed leaves the noise out, so a fit compares the same draws at every noise. */
function simulated(field: HeadField, noise: number, model: ScoreModel, runs: number): Simulated {
  const rooms: RoomObservation[] = [];
  const pairs: UnitPair[] = [];
  const scenario = `fit-h2h-${field.kind}-${field.count}-${field.draw}`;
  for (let run = 0; run < runs; run += 1) {
    const found = simulateHeadToHead(field, noise, scenarioSeed(scenario, 'any', 'little', run), model);
    rooms.push(...found);
    pairs.push(...consecutivePairs(found));
  }
  return { rooms, correlation: correlation(pairs) };
}

function describeRooms(label: string, rooms: RoomObservation[]): void {
  const medians = (placeProfiles(rooms).get(2)?.medians ?? []).map(three).join(' ');
  const winner = median(rooms.map((room) => room.scores[0]));
  const total = median(rooms.map((room) => room.scores[0] + room.scores[1]));
  console.log(
    `  ${label}: ${rooms.length} rooms, winner median ${winner}, room total median ${total}, relative by place ${medians}, spread ${three(withinRoomSpread(rooms))}`,
  );
}

function printReal(samples: number): void {
  for (const level of LEVELS) {
    const { source } = SOURCE_FIELDS[level];
    console.log(`== ${source}`);
    describeRooms('every room', sourceRooms(source));
    const pairs = realPairs(level);
    const found = correlation(pairs);
    const interval = correlationInterval(pairs, seededRandom(1), samples);
    console.log(
      `  consecutive qualification rounds (${found.pairs} pairs): relative ${two(found.relative)} [${interval.relative.map(two).join(', ')}], result ${two(found.share)} [${interval.share.map(two).join(', ')}] (90%, bootstrap over units, ${samples} samples)`,
    );
  }
  console.log('== the head-to-head pool (both events), which the matched rooms draw from');
  describeRooms('pool', poolObservations(loadSources(), POOLS['1v1']));
}

/** The range of `fit.ts`: far above it the legacy model's 1000 + 100 × performance can reach a score of 0. */
function fitNoise(field: HeadField, target: number, runs: number): number {
  return bisect(
    (noise) => simulated(field, noise, LEGACY_MODEL, runs).correlation.share - target,
    0.3,
    3,
    11,
  );
}

/** The fit under the source's own draw, and for scale under the app's other draw. */
function printNoise(runs: number): void {
  for (const level of LEVELS) {
    const field = SOURCE_FIELDS[level];
    const target = correlation(realPairs(level)).share;
    const other: HeadDraw = field.draw === 'swiss' ? 'qual-table' : 'swiss';
    for (const draw of [field.draw, other]) {
      const noise = fitNoise({ ...field, draw }, target, runs);
      const note = draw === field.draw ? "the source's own draw" : 'for scale only';
      console.log(
        `${level}: ${field.count} units, ${field.rounds} rounds, ${draw} (${note}): target ${three(target)} -> noise ${three(noise)}`,
      );
    }
  }
}

/** The mean and SD of a room of 2's performance spread, per kind and level, from qualifications under the level's draw. */
function momentsOf(kind: HeadKind, level: HeadLevel, runs: number): Moments {
  const sink = new Map<number, number[][]>();
  for (const count of MOMENT_COUNTS) {
    const field = { ...SOURCE_FIELDS[level], kind, count };
    for (let run = 0; run < runs; run += 1) {
      const seed = scenarioSeed(`moments-h2h-${kind}-${count}`, level, 'little', run);
      simulateHeadToHead(field, NOISE[level], seed, recordingModel(sink));
    }
  }
  const spreads = (sink.get(2) ?? []).map(spreadOf);
  const mean = spreads.reduce((sum, value) => sum + value, 0) / spreads.length;
  return { mean, sd: spreadOf(spreads) };
}

/** Adds the size-2 entries to the file; the entries already there are written back unchanged. */
function printMoments(runs: number): void {
  const moments = loadMoments();
  for (const kind of KINDS) {
    for (const level of FITTED_LEVELS) moments[momentsKey(kind, level, 2)] = momentsOf(kind, level, runs);
  }
  const path = fileURLToPath(new URL('./performance-moments.json', import.meta.url));
  writeFileSync(path, JSON.stringify(moments, null, 1));
  console.log(`wrote ${KINDS.length * FITTED_LEVELS.length} head-to-head entries to ${path}`);
}

/** One level's fitted model on a field: its correlation against the real one, and its rooms against the pool's. */
function acceptance(level: HeadLevel, field: HeadField, runs: number): void {
  const real = correlation(realPairs(level));
  const pool = poolObservations(loadSources(), POOLS[field.kind]);
  const found = simulated(field, NOISE[level], scoreModelFor(field.kind, level, 'little'), runs);
  const medians = (rooms: RoomObservation[]) => placeProfiles(rooms).get(2)?.medians ?? [];
  const gaps = medians(found.rooms).map((value, place) => value - medians(pool)[place]);
  console.log(
    `  ${field.count} units, ${field.draw}, ${field.rounds} rounds, ${runs} runs: result correlation ${three(found.correlation.share)} (real ${three(real.share)}, off ${three(found.correlation.share - real.share)}), relative ${three(found.correlation.relative)} (real ${three(real.relative)}); place medians off ${gaps.map(three).join(' ')}, spread off ${three(withinRoomSpread(found.rooms) - withinRoomSpread(pool))}`,
  );
  const own = sourceRooms(SOURCE_FIELDS[level].source);
  const ownGaps = medians(found.rooms).map((value, place) => value - medians(own)[place]);
  console.log(
    `    against its own event alone: place medians off ${ownGaps.map(three).join(' ')}, spread off ${three(withinRoomSpread(found.rooms) - withinRoomSpread(own))}`,
  );
}

function printAcceptance(runs: number, otherRuns: number): void {
  for (const level of FITTED_LEVELS) {
    const field = SOURCE_FIELDS[level];
    console.log(`== ${level} (noise ${three(NOISE[level])})`);
    console.log(' its own field and draw');
    acceptance(level, field, runs);
    console.log(" other counts, the app's Swiss");
    for (const count of OTHER_COUNTS) acceptance(level, { ...field, count, draw: 'swiss' }, otherRuns);
  }
}

function main(args: string[]): void {
  if (args.includes('--real')) printReal(option(args, '--samples', 10000));
  if (args.includes('--noise')) printNoise(option(args, '--runs', 4000));
  if (args.includes('--moments')) printMoments(option(args, '--runs', 400));
  if (args.includes('--accept'))
    printAcceptance(option(args, '--runs', 1000), option(args, '--other-runs', 300));
}

main(process.argv.slice(2));
