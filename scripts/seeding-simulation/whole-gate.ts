import { scoreModelFor } from './matched-model';
import type { ScoreModel } from './score-model';
import { fieldHash, isPlayed, playCell, poolingHash, type CellResult } from './whole-cells';
import { BRACKETS, FAMILIES, familyOf, PAIRS_CHECK, type Family } from './whole-families';
import { mainLength, type WholeJob } from './whole-jobs';
import { MEASURES, placeMeasures, type Standing } from './whole-measures';
import { playTournament, type Placed, type Tournament } from './whole-run';

/** The checks that must pass before a long run is started: `run-whole.ts --gate`. */

const GATE_RUNS = 20;

/** The points of the gate and what failed in each. */
interface Gate {
  failures: Map<number, string[]>;
  runs: number;
  absentSeated: number;
  absentSeatedRuns: number;
  finalSizes: Map<string, Set<number>>;
}

function fail(gate: Gate, point: number, what: string): void {
  gate.failures.set(point, [...(gate.failures.get(point) ?? []), what]);
}

const jobOf = (family: Family, count: number, level: WholeJob['level']) =>
  BRACKETS.map((bracket): WholeJob => ({
    set: 'main',
    family: family.key,
    count,
    level,
    bracket,
    length: mainLength(family),
  }));

/** Points 3 to 5, from what the run itself found. */
function checkRun(gate: Gate, label: string, run: Tournament): void {
  for (const fault of run.faults) {
    const point = fault.includes('never came') ? 5 : /room|played twice/.test(fault) ? 4 : 3;
    fail(gate, point, `${label}: ${fault}`);
  }
  const seated = [...run.absences.noShows].filter((unit) => run.inBracket.has(unit)).length;
  gate.absentSeated += seated;
  if (seated > 0) gate.absentSeatedRuns += 1;
}

/** Points 1 and 2 over the four brackets of one field. */
function checkField(gate: Gate, family: Family, count: number, level: WholeJob['level'], model: ScoreModel) {
  const fields: string[] = [];
  const absentees: string[] = [];
  for (let index = 0; index < GATE_RUNS; index += 1) {
    const label = `${family.name} ${count} ${level} run ${index}`;
    const runs = jobOf(family, count, level).map((job) => {
      const run = playTournament(job, family, model, index);
      checkRun(gate, `${label} ${job.bracket}`, run);
      const sizes = gate.finalSizes.get(family.key) ?? new Set();
      gate.finalSizes.set(family.key, sizes.add(run.finalists.length));
      gate.runs += 1;
      return run;
    });
    if (new Set(runs.map(fieldHash)).size !== 1) fail(gate, 1, `${label}: the brackets differ`);
    if (!runs[0].poolingStandings) fail(gate, 2, `${label}: no pooling standings`);
    if (new Set(runs.map(poolingHash)).size !== 1) fail(gate, 2, `${label}: pooling standings differ`);
    fields.push(fieldHash(runs[0]));
    absentees.push([...runs[0].absences.roundOne].join());
  }
  const label = `${family.name} ${count} ${level}`;
  if (new Set(fields).size !== GATE_RUNS) fail(gate, 1, `${label}: two runs have the same field`);
  if (new Set(absentees).size === 1) fail(gate, 1, `${label}: every run has the same absentees`);
}

/** Units in the order of their names, ranked as listed; `ranks` overrides a unit's rank. */
function handStanding(ranks: (place: number) => number, finalists?: string[]): Standing {
  const truth = Array.from({ length: 24 }, (_, index) => `u${index + 1}`);
  const placed: Placed[] = truth.map((name, index) => ({ name, rank: ranks(index + 1) }));
  return { placed, truth, finalists: finalists ?? truth.slice(0, 8), late: new Set(['u2', 'u20']) };
}

/** Point 6: the measures on cases worked out by hand. */
function checkMeasures(gate: Gate): void {
  const expect = (what: string, got: number, wanted: number) => {
    if (Math.abs(got - wanted) > 1e-9) fail(gate, 6, `${what}: ${got}, not ${wanted}`);
  };
  const perfect = placeMeasures(handStanding((place) => place));
  expect('perfect order, right top 8', perfect.top8, 8);
  expect('perfect order, best in the Final', perfect.inFinal, 1);
  expect('perfect order, places off', perfect.placesOff, 0);
  expect('perfect order, right top 16', perfect.top16, 16);
  expect('perfect order, top 3 below 8th', perfect.best3Below8, 0);
  // Places 8, 9 and 10 level: one of the three places is inside the top 8.
  const across8 = placeMeasures(handStanding((place) => (place >= 8 && place <= 10 ? 8 : place)));
  expect('three level across place 8', across8.top8, 7 + 1 / 3);
  const across16 = placeMeasures(handStanding((place) => (place >= 16 && place <= 18 ? 16 : place)));
  expect('three level across place 16', across16.top16, 15 + 1 / 3);
  // An 8-place Final with the true 9th and 10th in it in place of the 7th and 8th.
  const finalists = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u9', 'u10'];
  const swapped = (place: number) =>
    place === 7 ? 9 : place === 8 ? 10 : place === 9 ? 7 : place === 10 ? 8 : place;
  const ffa = placeMeasures(handStanding(swapped, finalists));
  expect("FFA's Final share is its top 8 / 8", ffa.inFinal, ffa.top8 / 8);
  expect("FFA's Final share", ffa.inFinal, 0.75);
}

/** The two cells of point 7 must hold the same runs. */
function compareCells(gate: Gate, label: string, played: CellResult, other: CellResult): void {
  if (!isPlayed(played) || !isPlayed(other)) {
    fail(gate, 7, `${label}: refused`);
    return;
  }
  const differing = MEASURES.filter((name) => played.columns[name].join() !== other.columns[name].join());
  if (differing.length > 0) fail(gate, 7, `${label}: ${differing.join(', ')} differ`);
  if (played.fieldHashes.join() !== other.fieldHashes.join()) fail(gate, 7, `${label}: fields differ`);
}

/**
 * Point 7: a mode the family stands for gives the same runs as the mode the family is played as. A cell that throws
 * fails the point, so the seven points are still printed.
 */
function checkSameMode(gate: Gate, family: Family, standsIn: Family, count: number): void {
  for (const job of jobOf(family, count, family.levels[0])) {
    const label = `${standsIn.gameFormat} against ${family.gameFormat}, ${count}, ${job.bracket}`;
    try {
      const played = playCell(job, GATE_RUNS, family);
      compareCells(gate, label, played, playCell(job, GATE_RUNS, standsIn));
    } catch (error) {
      // The first fault only: a broken run has thousands, and points 3 to 5 list them.
      const [first] = (error as Error).message.split('; ');
      fail(gate, 7, `${label}: ${first}`);
    }
  }
}

const POINTS = [
  'same strengths and absentees in the four brackets, new ones each run',
  'same pooling standings in the four brackets',
  'every tournament ends with its Final, every unit ranked once',
  'every room played is scored, no unit in two rooms at once',
  'no unit that never came is in the Final',
  'the measures are right on hand-made cases',
  '2v2v2 runs as 3v3v3, and 4v4 as 3v3',
];

/** Runs the gate and prints it; false when a point fails. */
export function runGate(): boolean {
  const gate: Gate = {
    failures: new Map(),
    runs: 0,
    absentSeated: 0,
    absentSeatedRuns: 0,
    finalSizes: new Map(),
  };
  const started = Date.now();
  for (const family of [...FAMILIES, PAIRS_CHECK]) {
    for (const level of family.levels) {
      const model = scoreModelFor(family.kind, level, 'little');
      for (const count of new Set([Math.min(...family.counts), Math.max(...family.counts)])) {
        checkField(gate, family, count, level, model);
      }
    }
  }
  checkMeasures(gate);
  const threes: Family = {
    ...familyOf('rooms3'),
    gameFormat: 'team-2v2v2',
    teamScoringRule: 'survival-teams',
  };
  checkSameMode(gate, familyOf('rooms3'), threes, 17);
  checkSameMode(gate, familyOf('teams'), { ...familyOf('teams'), gameFormat: 'team-4v4' }, 23);
  POINTS.forEach((text, index) => {
    const failed = gate.failures.get(index + 1) ?? [];
    console.log(`${index + 1}. ${failed.length ? 'FAIL' : 'pass'}: ${text}`);
    for (const line of failed.slice(0, 5)) console.log(`     ${line}`);
    if (failed.length > 5) console.log(`     and ${failed.length - 5} more`);
  });
  console.log(
    `Units that never came seated in the bracket: ${gate.absentSeated}, in ${gate.absentSeatedRuns} of ${gate.runs} tournaments.`,
  );
  console.log(
    `Finalists per family: ${[...gate.finalSizes].map(([key, sizes]) => `${key} ${[...sizes].join('/')}`).join(', ')}.`,
  );
  console.log(
    `${gate.runs} tournaments checked in ${((Date.now() - started) / 1000).toFixed(0)} s: ${gate.failures.size ? 'GATE FAILED' : 'gate passed'}`,
  );
  return gate.failures.size === 0;
}
