import { isPlayed, loadCells, type CellResult, type PlayedCell } from './whole-cells';
import { equalTournaments, type Fitted } from './whole-equal';
import { BRACKETS, familyOf } from './whole-families';
import { jobKey, mainJobOf, mainLength, OPTION_FIELDS, type WholeJob } from './whole-jobs';
import { MEASURES } from './whole-measures';

/** The checks on the saved cells of the equal-length tournaments: `run-whole.ts --check-equal <dir> <earlier dir>`. */

type Cells = Map<string, CellResult>;
type Hashes = 'fieldHashes' | 'poolingHashes';

/** A tournament that has a played cell. */
interface Saved extends Fitted {
  cell: PlayedCell;
}

/** What the points after the first read. */
interface Read {
  saved: Saved[];
  earlier: Cells;
}

/** Hashes that groups of cells must share, among themselves and with cells of the earlier run. */
interface Sharing {
  text: string;
  hashes: Hashes;
  groupOf: (job: WholeJob) => string;
  earlierOf: (job: WholeJob) => WholeJob[];
}

/** One point's outcome: what it looked at, and what failed. */
interface Point {
  text: string;
  looked: string;
  failures: string[];
}

/** Point 1: every job has a cell with the wanted number of runs, and none was refused. */
function checkCells(wanted: Map<string, Fitted>, cells: Cells, runs: number): Point {
  const failures = [...wanted.keys()].flatMap((key) => {
    const cell = cells.get(key);
    if (!cell) return [`${key}: no cell`];
    if (!isPlayed(cell)) return [`${key}: refused, ${cell.refused}`];
    return cell.runs === runs ? [] : [`${key}: ${cell.runs} runs, not ${runs}`];
  });
  const text = 'every tournament has its cell, with the wanted runs, none refused';
  return { text, looked: `${wanted.size} tournaments of ${runs} runs`, failures };
}

const otherThan = (values: number[], wanted: number) => [
  ...new Set(values.filter((value) => value !== wanted)),
];

/** Point 2: every run is as long as planned, with the planned number in the bracket. */
function checkShapes(saved: Saved[]): Point {
  const failures = saved.flatMap(({ job, bracketRounds, inBracket, cell }) => {
    const total = job.length.rounds + bracketRounds;
    const lengths = otherThan(cell.columns.rounds, total);
    // A typed number is the one to hold: the planner reads the same form as the run, so its answer cannot.
    const size = job.length.inBracket ?? inBracket;
    const sizes = otherThan(cell.columns.inBracket, size);
    return [
      ...(lengths.length ? [`${jobKey(job)}: ${lengths.join('/')} rounds, not ${total}`] : []),
      ...(sizes.length ? [`${jobKey(job)}: ${sizes.join('/')} in the bracket, not ${size}`] : []),
    ];
  });
  const text = 'every run takes the planned rounds, with the planned number in the bracket';
  return { text, looked: `${saved.length} cells`, failures };
}

const fieldOf = ({ family, count, level }: WholeJob) => `${family}-${count}-${level}`;

/**
 * The earlier run's cells of a field after as many pooling rounds, one per bracket: its main cells, or its cells of the
 * other qualification options, which it played at a few fields only. None where it played no such pooling.
 */
function earlierAfter(job: WholeJob): WholeJob[] {
  const family = familyOf(job.family);
  const field = BRACKETS.map((bracket) => ({ ...job, bracket }));
  const { rounds, uncounted } = job.length;
  if (rounds === mainLength(family).rounds) return field.map(mainJobOf);
  if (!OPTION_FIELDS.some(([key, count]) => key === job.family && count === job.count)) return [];
  return field.map((each): WholeJob => ({ ...each, set: 'options', length: { rounds, uncounted } }));
}

/** The earlier run's main cells of a field, one per bracket. */
const earlierMain = (job: WholeJob) => BRACKETS.map((bracket) => mainJobOf({ ...job, bracket }));

/** The cells of a group that do not share the first one's hashes, run by run, and the earlier run's that do not. */
function unlikeFirst(group: Saved[], { hashes, earlierOf }: Sharing, { earlier }: Read) {
  const before = earlierOf(group[0].job).map(jobKey);
  const { runs } = group[0].cell;
  const wanted = group[0].cell[hashes].join();
  // The earlier run played more runs: its first ones are compared.
  const differs = (cell: CellResult | undefined) =>
    !isPlayed(cell) || cell[hashes].slice(0, runs).join() !== wanted;
  const unlike = [
    ...group.filter(({ cell }) => differs(cell)).map(({ job }) => jobKey(job)),
    ...before.filter((key) => differs(earlier.get(key))).map((key) => `earlier ${key}`),
  ];
  return { unlike, compared: before.length > 0 };
}

function checkShared(sharing: Sharing, read: Read): Point {
  const groups = new Map<string, Saved[]>();
  for (const one of read.saved) {
    const name = sharing.groupOf(one.job);
    groups.set(name, [...(groups.get(name) ?? []), one]);
  }
  const failures: string[] = [];
  let against = 0;
  for (const [name, group] of groups) {
    const { unlike, compared } = unlikeFirst(group, sharing, read);
    if (compared) against += 1;
    if (unlike.length === 0) continue;
    failures.push(`${name}: unlike ${jobKey(group[0].job)}: ${unlike.slice(0, 3).join(', ')}`);
  }
  const looked = `${groups.size} groups, ${against} of them with the earlier run's cells`;
  return { text: sharing.text, looked, failures };
}

const FIELDS: Sharing = {
  text: 'the same strengths and absentees in every cell of a field, and as in the earlier run',
  hashes: 'fieldHashes',
  groupOf: fieldOf,
  earlierOf: earlierMain,
};

const STANDINGS: Sharing = {
  text: 'the same standings after as many pooling rounds, and as in the earlier run',
  hashes: 'poolingHashes',
  groupOf: (job) => `${fieldOf(job)}-r${job.length.rounds}`,
  earlierOf: earlierAfter,
};

/** Point 5: a tournament with nothing typed is the earlier run's, measure by measure. */
function checkOwnPlans({ saved, earlier }: Read): Point {
  const own = saved.filter(({ job }) => !job.length.bracketRounds && !job.length.inBracket);
  const failures: string[] = [];
  let compared = 0;
  for (const { job, cell } of own) {
    const before = earlierAfter(job).find(({ bracket }) => bracket === job.bracket);
    if (!before) continue;
    compared += 1;
    const first = earlier.get(jobKey(before));
    if (!isPlayed(first)) {
      failures.push(`${jobKey(job)}: no earlier cell ${jobKey(before)}`);
      continue;
    }
    const differing = MEASURES.filter(
      (name) => cell.columns[name].join() !== first.columns[name].slice(0, cell.runs).join(),
    );
    if (differing.length) failures.push(`${jobKey(job)}: ${differing.join(', ')} differ`);
  }
  const text = "a tournament with nothing typed has the earlier run's measures";
  const looked = `${compared} cells of the app's own plan compared, ${own.length - compared} with no earlier cell`;
  return { text, looked, failures };
}

function print(points: Point[]): boolean {
  points.forEach(({ text, looked, failures }, index) => {
    console.log(`${index + 1}. ${failures.length ? 'FAIL' : 'pass'}: ${text} (${looked})`);
    for (const line of failures.slice(0, 5)) console.log(`     ${line}`);
    if (failures.length > 5) console.log(`     and ${failures.length - 5} more`);
  });
  const passed = points.every(({ failures }) => failures.length === 0);
  console.log(passed ? 'All checks passed' : 'CHECKS FAILED');
  return passed;
}

/** Runs the checks and prints them; false when a point fails. */
export function checkEqual(dir: string, earlierDir: string, runs: number): boolean {
  const wanted = equalTournaments();
  const cells = loadCells(dir);
  const earlier = loadCells(earlierDir);
  const saved = [...wanted].flatMap(([key, fitted]) => {
    const cell = cells.get(key);
    return isPlayed(cell) ? [{ ...fitted, cell }] : [];
  });
  const read: Read = { saved, earlier };
  return print([
    checkCells(wanted, cells, runs),
    checkShapes(saved),
    checkShared(FIELDS, read),
    checkShared(STANDINGS, read),
    checkOwnPlans(read),
  ]);
}
