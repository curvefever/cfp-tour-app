import {
  roomChoiceCost,
  roomsOpenAt,
  type RoomChoiceWeights,
  type RoomPlacement,
  type WaveMember,
} from './wave-fill';

/**
 * The whole draw at once (`searchesWholeDraw`): the wave-by-wave fill seats one wave at a time and never goes back, so
 * this looks for a cheaper combination of all its waves. Every unit stays in its wave and every wave still gives one unit
 * to each room open at that depth; only which room changes. A draw is never taken when its rooms are less balanced.
 */

/**
 * The most steps one search takes (a step is one unit tried in one room). Steps and never time, so the same state gives
 * the same draw on every machine. Measured on whole tournaments: 50,000 steps keep 92 to 100% of what 200,000 would
 * gain, with 95% of the draws under 8 ms and the slowest 19 ms.
 */
export const SEARCH_STEP_LIMIT = 50_000;

/** Costs closer than this are equal, so a tie keeps the wave-by-wave draw. */
const TOLERANCE = 1e-9;

/** What `fillRoomsByWaves` was given, and what is already in the rooms. */
export interface WaveSearchOptions extends RoomChoiceWeights {
  members: WaveMember[];
  roomNumbers: number[];
  roomSizes: number[];
  /** The tier total already seated in each room of `roomNumbers` (the likely absentees): the balance rule counts it. */
  seatedTiers?: number[];
}

/** One wave: its units (indices into `members`), the rooms open at its depth (indices into `roomNumbers`), its mean. */
interface Wave {
  units: number[];
  rooms: number[];
  mean: number;
}

interface SearchProblem {
  waves: Wave[];
  tiers: number[];
  /** What a repeat of each pair of units costs in this draw. */
  repeats: number[][];
  balanceWeight: number;
  seatedTiers: number[];
  /** Whether the rooms can trade places, so the first wave need not move. */
  interchangeableRooms: boolean;
}

/** The room (an index into `roomNumbers`) of each unit, by the unit's index in `members`. */
type Draw = number[];

interface ScoredDraw {
  draw: Draw;
  cost: number;
}

/** The rooms as the waves seated so far leave them. */
interface Rooms {
  units: number[][];
  totals: number[];
}

/** The waves of the fill, cut as `fillRoomsByWaves` cuts them, each with the mean its balance term is measured from. */
function wavesOf({ members, roomNumbers, roomSizes }: WaveSearchOptions): Wave[] {
  const waves: Wave[] = [];
  const depth = Math.max(0, ...roomNumbers.map((room) => roomSizes[room - 1]));
  let seated = 0;
  let tierTotal = 0;
  for (let wave = 0; wave < depth && seated < members.length; wave += 1) {
    const rooms = roomsOpenAt(roomNumbers, roomSizes, wave).map((room) => roomNumbers.indexOf(room));
    const units = rooms.map((_, index) => seated + index);
    seated += units.length;
    for (const unit of units) tierTotal += members[unit].tierRank;
    waves.push({ units, rooms, mean: tierTotal / roomNumbers.length });
  }
  return waves;
}

/** The repeat cost of every pair, worked out once: the search reads this table instead of the histories. */
function pairRepeatCosts(options: WaveSearchOptions): number[][] {
  const { members } = options;
  return members.map((member) =>
    // A room holding only `other`, with the mean at the member's own tier: the balance term is 0.
    members.map((other) =>
      roomChoiceCost(member, 0, new Map([[0, [other.name]]]), new Map(), member.tierRank, options),
    ),
  );
}

function searchProblem(options: WaveSearchOptions, waves: Wave[]): SearchProblem {
  const { members, roomNumbers, roomSizes, balanceWeight } = options;
  const seatedTiers = options.seatedTiers ?? roomNumbers.map(() => 0);
  const oneSize = new Set(roomNumbers.map((room) => roomSizes[room - 1])).size === 1;
  return {
    waves,
    tiers: members.map((member) => member.tierRank),
    repeats: pairRepeatCosts(options),
    balanceWeight,
    seatedTiers,
    interchangeableRooms: oneSize && new Set(seatedTiers).size === 1,
  };
}

function emptyRooms(count: number): Rooms {
  return { units: Array.from({ length: count }, () => []), totals: new Array<number>(count).fill(0) };
}

/** What `roomChoiceCost` charges `unit` for the room as it stood before the unit's wave. */
function placementCost(problem: SearchProblem, unit: number, room: number, rooms: Rooms, wave: Wave): number {
  let repeats = 0;
  for (const other of rooms.units[room]) repeats += problem.repeats[unit][other];
  return repeats + problem.balanceWeight * Math.abs(rooms.totals[room] + problem.tiers[unit] - wave.mean);
}

function seatWave(problem: SearchProblem, wave: Wave, draw: Draw, rooms: Rooms): void {
  for (const unit of wave.units) {
    rooms.units[draw[unit]].push(unit);
    rooms.totals[draw[unit]] += problem.tiers[unit];
  }
}

/** Takes the last seated wave out again: it gave each of its rooms one unit, the last in the room. */
function unseatWave(problem: SearchProblem, wave: Wave, draw: Draw, rooms: Rooms): void {
  for (const unit of wave.units) {
    rooms.units[draw[unit]].pop();
    rooms.totals[draw[unit]] -= problem.tiers[unit];
  }
}

/** The cost of a full draw, wave by wave. */
function drawCost(problem: SearchProblem, draw: Draw): number {
  const rooms = emptyRooms(problem.seatedTiers.length);
  let cost = 0;
  for (const wave of problem.waves) {
    for (const unit of wave.units) cost += placementCost(problem, unit, draw[unit], rooms, wave);
    seatWave(problem, wave, draw, rooms);
  }
  return cost;
}

/** The sum over the rooms of how far each tier total ends up from their mean. */
function imbalance(problem: SearchProblem, draw: Draw): number {
  const totals = [...problem.seatedTiers];
  draw.forEach((room, unit) => (totals[room] += problem.tiers[unit]));
  const mean = totals.reduce((sum, total) => sum + total, 0) / totals.length;
  return totals.reduce((sum, total) => sum + Math.abs(total - mean), 0);
}

/**
 * Branch and bound from `start`: depth first over the units in wave order, each tried in every room of its wave still
 * free, a branch dropped once it costs as much as the best draw found. Stops after `SEARCH_STEP_LIMIT` steps.
 */
function searchDraws(
  problem: SearchProblem,
  start: Draw,
  maxImbalance: number,
): { best: ScoredDraw; steps: number; stopped: boolean } {
  const order = problem.waves.flatMap((wave, waveIndex) =>
    wave.units.map((unit, index) => ({ unit, wave, waveIndex, closesWave: index === wave.units.length - 1 })),
  );
  const rooms = emptyRooms(problem.seatedTiers.length);
  const taken = problem.waves.map(() => new Set<number>());
  const draw = [...start];
  let best: ScoredDraw = { draw: start, cost: drawCost(problem, start) };
  let steps = 0;
  let stopped = false;

  const visit = (position: number, cost: number): void => {
    if (position === order.length) {
      if (imbalance(problem, draw) <= maxImbalance) best = { draw: [...draw], cost };
      return;
    }
    const { unit, wave, waveIndex, closesWave } = order[position];
    const fixed = waveIndex === 0 && problem.interchangeableRooms;
    for (const room of fixed ? [start[unit]] : wave.rooms) {
      if (taken[waveIndex].has(room)) continue;
      if (steps === SEARCH_STEP_LIMIT) {
        stopped = true;
        return;
      }
      steps += 1;
      const next = cost + placementCost(problem, unit, room, rooms, wave);
      if (next >= best.cost - TOLERANCE) continue;
      draw[unit] = room;
      taken[waveIndex].add(room);
      if (closesWave) seatWave(problem, wave, draw, rooms);
      visit(position + 1, next);
      if (closesWave) unseatWave(problem, wave, draw, rooms);
      taken[waveIndex].delete(room);
      if (stopped) return;
    }
  };

  visit(0, 0);
  return { best, steps, stopped };
}

/** Every pair of units of one wave. */
function wavePairs(waves: Wave[]): Array<[number, number]> {
  return waves.flatMap(({ units }) =>
    units.flatMap((first, index) =>
      units.slice(index + 1).map((second): [number, number] => [first, second]),
    ),
  );
}

/** The swap of one pair that lowers the cost most while keeping the balance, or null when none lowers it. */
function cheapestSwap(
  problem: SearchProblem,
  current: ScoredDraw,
  pairs: Array<[number, number]>,
  maxImbalance: number,
): ScoredDraw | null {
  let found: ScoredDraw | null = null;
  for (const [first, second] of pairs) {
    const draw = [...current.draw];
    [draw[first], draw[second]] = [draw[second], draw[first]];
    const cost = drawCost(problem, draw);
    if (cost < (found ?? current).cost - TOLERANCE && imbalance(problem, draw) <= maxImbalance) {
      found = { draw, cost };
    }
  }
  return found;
}

/** Past the step limit: the cheapest swap, again and again until none lowers the cost. */
function improveBySwaps(problem: SearchProblem, from: ScoredDraw, maxImbalance: number): ScoredDraw {
  const pairs = wavePairs(problem.waves);
  let current = from;
  for (;;) {
    const next = cheapestSwap(problem, current, pairs, maxImbalance);
    if (!next) return current;
    current = next;
  }
}

/**
 * The cheapest draw of `fill`'s waves that is no less balanced than `fill`, by the cost the wave-by-wave draw uses
 * (`roomChoiceCost`, each unit against its room before its wave). `fill` is the result of `fillRoomsByWaves` with
 * `options`, and comes back as it is when nothing is cheaper. `steps` is how many the search took.
 */
export function improveWaveFill(
  fill: RoomPlacement[],
  options: WaveSearchOptions,
): { fill: RoomPlacement[]; steps: number } {
  const waves = wavesOf(options);
  // A single room holds everyone, and a single wave is already assigned at its cheapest.
  if (options.roomNumbers.length < 2 || waves.length < 2) return { fill, steps: 0 };

  const problem = searchProblem(options, waves);
  const roomOf = new Map(fill.map(({ name, room }) => [name, options.roomNumbers.indexOf(room)]));
  const start = waves.flatMap(({ units }) =>
    units.map((unit) => roomOf.get(options.members[unit].name) ?? 0),
  );
  const maxImbalance = imbalance(problem, start) + TOLERANCE;

  const searched = searchDraws(problem, start, maxImbalance);
  const best = searched.stopped ? improveBySwaps(problem, searched.best, maxImbalance) : searched.best;
  if (best.draw === start) return { fill, steps: searched.steps };

  const unitOf = new Map(options.members.map((member, unit) => [member.name, unit]));
  return {
    fill: fill.map(({ name }) => ({
      name,
      room: options.roomNumbers[best.draw[unitOf.get(name) as number]],
    })),
    steps: searched.steps,
  };
}
