import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  bisect,
  consecutivePairs,
  correlation,
  correlationInterval,
  median,
  placeProfiles,
  relativeScores,
  withinRoomSpread,
  type Correlation,
  type UnitPair,
} from './calibrate';
import { SOURCE_FIELDS, simulateHeadToHead, type HeadField } from './h2h-qualification';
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
import { HEAD_TIE_MARGIN } from './simulate';

/**
 * Calibration of the head-to-head score model (rooms of 2) against the 1v1 and 3v3 events (`docs/real-scores.md`).
 *   pnpm exec tsx scripts/seeding-simulation/fit-h2h.ts --real             the statistics on the real data
 *   pnpm exec tsx scripts/seeding-simulation/fit-h2h.ts --noise [--runs n]  the noise of each head-to-head level
 *   pnpm exec tsx scripts/seeding-simulation/fit-h2h.ts --moments [--runs n] the size-2 entries of performance-moments.json
 *   pnpm exec tsx scripts/seeding-simulation/fit-h2h.ts --accept [--runs n]  the acceptance figures of the fitted models
 * The order of a fresh fit is --noise (then `NOISE` in score-model.ts), --moments, --accept.
 */

const LEVELS = Object.keys(SOURCE_FIELDS) as HeadLevel[];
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

/** The share of rooms the winner takes by `gap` or less. */
function closeShare(rooms: RoomObservation[], gap: number): number {
  return rooms.filter((room) => room.scores[0] - room.scores[1] <= gap).length / rooms.length;
}

/** The sheet's close-game rule, and the same rule on the model's scale, where a room totals 2000. */
function describeCloseRule(level: HeadLevel): void {
  const { source, closeGap, kind } = SOURCE_FIELDS[level];
  const rooms = sourceRooms(source);
  const total = median(rooms.map((room) => room.scores[0] + room.scores[1]));
  console.log(
    `  close games (the sheet's rule, a win by ${closeGap} or less): ${three(closeShare(rooms, closeGap))} of the rooms; on the model's scale ${Math.round((2000 * closeGap) / total)} (tie margin used: ${HEAD_TIE_MARGIN[kind]})`,
  );
}

function printReal(samples: number): void {
  for (const level of LEVELS) {
    const { source } = SOURCE_FIELDS[level];
    console.log(`== ${source}`);
    describeRooms('every room', sourceRooms(source));
    describeCloseRule(level);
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

function printNoise(runs: number): void {
  for (const level of LEVELS) {
    const field = SOURCE_FIELDS[level];
    const target = correlation(realPairs(level)).share;
    const noise = fitNoise(field, target, runs);
    console.log(
      `${level}: ${field.count} units, ${field.rounds} rounds, ${field.draw}: target ${three(target)} -> noise ${three(noise)}`,
    );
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
    for (const level of LEVELS) moments[momentsKey(kind, level, 2)] = momentsOf(kind, level, runs);
  }
  const path = fileURLToPath(new URL('./performance-moments.json', import.meta.url));
  writeFileSync(path, JSON.stringify(moments, null, 1));
  console.log(`wrote ${KINDS.length * LEVELS.length} head-to-head entries to ${path}`);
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
  const { source, closeGap } = SOURCE_FIELDS[level];
  const margin = HEAD_TIE_MARGIN[field.kind];
  const modelPool = pool.map((room) => ({
    ...room,
    scores: relativeScores(room.scores).map((x) => 1000 * x),
  }));
  console.log(
    `    close games (margin ${margin}): ${three(closeShare(found.rooms, margin))}; the pool ${three(closeShare(modelPool, margin))}; the sheet ${three(closeShare(sourceRooms(source), closeGap))}`,
  );
  const own = sourceRooms(source);
  const ownGaps = medians(found.rooms).map((value, place) => value - medians(own)[place]);
  console.log(
    `    against its own event alone: place medians off ${ownGaps.map(three).join(' ')}, spread off ${three(withinRoomSpread(found.rooms) - withinRoomSpread(own))}`,
  );
}

function printAcceptance(runs: number, otherRuns: number): void {
  for (const level of LEVELS) {
    const field = SOURCE_FIELDS[level];
    console.log(`== ${level} (noise ${three(NOISE[level])})`);
    console.log(' its own field and draw');
    acceptance(level, field, runs);
    // Under the table too: a Swiss can't show whether the noise carries across counts.
    console.log(' other counts, the same draw');
    for (const count of OTHER_COUNTS) acceptance(level, { ...field, count }, otherRuns);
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
