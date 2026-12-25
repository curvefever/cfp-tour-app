import {
  bandsText,
  finalLine,
  graphTextOf,
  qualLine,
  roundLine,
  type Band,
  type Goers,
} from './app-graph-text';
import type { AppFinalWins } from './finals-wins';
import type { LayeredPlan } from './layered-plan';
import type { BracketRound, EntryLevel, LevelName, LevelRound } from './layered-search';
import { BY_POOLING_PLACE } from './waterfall-best';
import { roomLetter } from './room-letter';
import type { StandingsSourceKind } from './waterfall-graph-text';

/**
 * The layered bracket as Custom bracket graph text (`ROUNDS:` / `ROUTES:`), the form the Custom bracket engine plays
 * (`docs/rules.md`, "Layered bracket"). Pure: the plan says every room and who goes where; this file only names the
 * rounds and writes the lines, a BEST line for a level that sends the best of a place. The text the app derives has no
 * match format token, the text "Adjust rounds by hand" writes carries the formats the Setup selects said. Names: "Round n - Upper", "Round n - Middle", "Round n - Lower" (n counted on from the
 * rounds played before the bracket), "Semi-Final A" for the top level's full room, "Semi-Final B" and "Final". A round
 * in which the top level rests has no line of its own: its routes skip it, and its next round says its column.
 */

const SEMI_FINAL_A = 'Semi-Final A';
const SEMI_FINAL_B = 'Semi-Final B';
const FINAL = 'Final';

/** The seats of a round's rooms as a ROUNDS line writes them: `8`, `2x8`, or `8+8+7` when the rooms differ. */
function seatsText(rooms: number[]): string {
  if (rooms.length === 1) return `${rooms[0]}`;
  return new Set(rooms).size === 1 ? `${rooms.length}x${rooms[0]}` : rooms.join('+');
}

/** What a plan's rounds are called, and where each level's next round is. */
class RoundNames {
  constructor(
    private readonly rounds: BracketRound[],
    private readonly firstRoundNumber: number,
  ) {}

  /** The round of `level` in bracket round `index`: the top level's full room is Semi-Final A. */
  of(index: number, level: LevelName): string {
    if (level === 'Upper' && this.rounds[index].firstSemiFinal) return SEMI_FINAL_A;
    return `Round ${this.firstRoundNumber + index} - ${level}`;
  }

  /** Where the first semi-final's others go: down a level and on, or to the last semi-final. */
  afterSemiFinalA(index: number): { upperHalf: string; others: string } {
    const { firstSemiFinal } = this.rounds[index];
    const level = this.rounds[index].levels[0]?.level;
    const playOn = firstSemiFinal?.others === 'play-on' && level !== undefined;
    return { upperHalf: FINAL, others: playOn ? this.of(index + 1, level) : SEMI_FINAL_B };
  }
}

/** How many rounds on a level's players move: two when it rests next round and holds its losers, else one. */
const roundsOn = (level: LevelRound): number => (level.downLater ? 2 : 1);

/** Where the top `k` of each room go: the same level's next round, or the last semi-final. */
const topDestination = (level: LevelRound, index: number, names: RoundNames): string =>
  level.topGoes === 'stay' ? names.of(index + roundsOn(level), level.level) : SEMI_FINAL_B;

/**
 * Where the top `k` of each room and the rest go: the top half to the same level (or the last semi-final), the rest a
 * level down, or out. Place `k + 1` goes with the rest, also when the level sends the best of that place.
 */
function levelBands(
  level: LevelRound,
  index: number,
  roomIndex: number,
  names: RoundNames,
  below: LevelName | undefined,
): Band[] {
  const seats = level.rooms[roomIndex];
  const bands = [{ first: 1, last: level.top, to: topDestination(level, index, names) }];
  if (below !== undefined) {
    bands.push({ first: level.top + 1, last: seats, to: names.of(index + roundsOn(level), below) });
  }
  return bands;
}

function routeLines(name: string, bandsOfRooms: Band[][]): string[] {
  return bandsOfRooms.flatMap((bands, room) => {
    const address = bandsOfRooms.length > 1 ? `${name}.${roomLetter(room + 1)}` : name;
    return [`${address}: ${bandsText(bands)}`];
  });
}

/**
 * The COLUMN of the top level's round after a rest, which only places it in the layout: its feeders alone would draw it
 * a column early.
 */
const columnAfterRest = (rounds: BracketRound[], index: number): string =>
  rounds[index - 1]?.resting ? ` COLUMN ${index + 1}` : '';

/** The table's ranks go to the levels, the Upper level first; ranks below the last level are out at the table. */
const levelEntry = (entry: EntryLevel[], names: RoundNames): Goers[] =>
  entry.map(({ name, players }) => ({ players, to: names.of(0, name) }));

/**
 * The BEST line of a level that sends the best of place k + 1 where the top k go ("Best of a place", docs/rules.md). In
 * rooms of two the losers are told apart by their pooling place, not by their score.
 */
function bestLine(level: LevelRound, name: string, destination: string): string {
  const roomsOfTwo = level.rooms.every((seats) => seats === 2);
  const by = roomsOfTwo ? ` ${BY_POOLING_PLACE}` : '';
  return `${name}.BEST: ${level.best} OF ${level.top + 1}${by}->${destination}`;
}

/** How the graph text is written beyond the plan: the match format token of a round, and the pooling line's source. */
export interface LayeredGraphOptions {
  /** The match format token of a round ("BO3", "GAMES 2", or none): the text the app derives has none. */
  formatOf?: (roundName: string) => string;
  /** The `Qual` line after a table or a Swiss (the default), the `Groups` line after a group stage. */
  source?: StandingsSourceKind;
  /** The Final's uneven wins (head to head), or none. */
  finalWins?: AppFinalWins | null;
}

/**
 * The graph text of a plan. `firstRoundNumber` is the number of the first bracket round ("Round 5" after four table
 * rounds). Nothing is declared or routed twice: the first semi-final is a round of its own in place of the top level's
 * rounds, and a level with players waiting for the last semi-final sends them there directly.
 */
export function layeredGraphText(
  plan: LayeredPlan,
  firstRoundNumber: number,
  { formatOf = () => '', source = 'qual', finalWins = null }: LayeredGraphOptions = {},
): string {
  const names = new RoundNames(plan.rounds, firstRoundNumber);
  const full = plan.finalPlayers;
  const roundLines: string[] = [];
  const routes: string[] = [qualLine(levelEntry(plan.levels, names), source)];
  plan.rounds.forEach((round, index) => {
    if (round.firstSemiFinal) {
      const { upperHalf, others } = names.afterSemiFinalA(index);
      const toFinal = plan.firstSemiFinal.toFinal;
      roundLines.push(roundLine(SEMI_FINAL_A, `${full}`, formatOf) + columnAfterRest(plan.rounds, index));
      routes.push(
        `${SEMI_FINAL_A}: ${bandsText([
          { first: 1, last: toFinal, to: upperHalf, wins: finalWins?.upper },
          { first: toFinal + 1, last: full, to: others },
        ])}`,
      );
    }
    round.levels.forEach((level, position) => {
      const name = names.of(index, level.level);
      const below = round.levels[position + 1]?.level;
      const column = level.level === 'Upper' ? columnAfterRest(plan.rounds, index) : '';
      roundLines.push(roundLine(name, seatsText(level.rooms), formatOf) + column);
      routes.push(
        ...routeLines(
          name,
          level.rooms.map((_, room) => levelBands(level, index, room, names, below)),
        ),
      );
      if (level.best > 0) routes.push(bestLine(level, name, topDestination(level, index, names)));
    });
  });
  roundLines.push(roundLine(SEMI_FINAL_B, `${full}`, formatOf), finalLine(FINAL, full, finalWins));
  const lastSemiFinal = { first: 1, last: plan.lastSemiFinal.toFinal, to: FINAL, wins: finalWins?.lower };
  routes.push(`${SEMI_FINAL_B}: ${bandsText([lastSemiFinal])}`);
  return graphTextOf(roundLines, routes);
}
