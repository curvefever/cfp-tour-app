import { missingSeats, seatInFullRooms, seatLevel, type Seating } from './layered-seating';
import type { RoomSize } from './types';

/**
 * The search of the layered bracket (`docs/rules.md`, "Layered bracket"): for one entry shape (the players of every
 * level), the rounds of the bracket that the rules allow, and the best of them. Not a search with weights: the shape
 * of a bracket is fixed by rules, a small number of things are tried (the top `k` of each room, with full rooms also
 * the best `(k+1)`-th places across the rooms, whether the first semi-final's others play on or wait, whether the
 * highest level sends its top `k` through), and what seats is compared in a fixed order, each line looked at only when
 * the lines above are equal. Pure.
 *
 * In head to head (`headToHeadRooms`: rooms of two, one match each) every match's winner stays and its loser drops a
 * level, so the levels are a double elimination entered by pooling place: the top `k` is 1 in every level, a level may
 * keep some of its best losers, the highest level left after the first semi-final sends its winners through (in effect its
 * last match's winner: winners who wait need the last semi-final to be just them, so a level of several matches can
 * send them through only in the round before it, where staying is the same), somebody may wait in up to two rounds,
 * and a bracket is as long as its shape makes it. With two levels, before the first semi-final, the top level may also
 * play and then rest a round (never two rests in a row): its losers are held that round and join the level below after
 * it.
 */

/** Whether the rooms are head to head: rooms of two, one match each. Every head-to-head rule of the search reads it. */
export const headToHeadRooms = (roomSize: RoomSize): boolean => roomSize.ideal === 2;

export type LevelName = 'Upper' | 'Middle' | 'Lower';

export interface EntryLevel {
  name: LevelName;
  players: number;
}

export interface SearchSettings {
  roomSize: RoomSize;
  /**
   * The bracket rounds wanted: the rounds after the table, Semi-Final B and the Final included. A bracket has this
   * many or one fewer, and the nearest to it is preferred.
   */
  wantRounds: number;
  /** The top `k` of each room the organiser typed, by `topKey` (bracket round and level): the search takes exactly that number there. */
  fixedTop?: ReadonlyMap<string, number>;
  /** What the organiser typed for the first semi-final's others: the search takes only that. */
  semiOthers?: 'play-on' | 'wait';
  /**
   * Everyone who plays is in the bracket (no pooling phase). With full rooms, the Lower level's first bracket round may
   * then seat rooms one short (not in head to head, where the bracket is even).
   */
  everyoneIn?: boolean;
  /**
   * In head to head, where `wantRounds` is not read: a typed number of bracket rounds (Semi-Final B and the Final
   * included). The search then takes only brackets of exactly that length; without it, a bracket is as long as its
   * shape makes it.
   */
  exactRounds?: number;
}

/** The key of a level in a bracket round (0 is the first bracket round) in `SearchSettings.fixedTop`. */
export const topKey = (round: number, level: LevelName): string => `${round}|${level}`;

/** The rounds every bracket has beyond those before the last semi-final: the last semi-final and the Final. */
export const ROUNDS_AFTER_THE_BRACKET_ROUNDS = 2;

/** Where the top `k` of each room of a level go. */
export type TopGoes = 'stay' | 'through' | 'last-semi';

export interface LevelRound {
  level: LevelName;
  players: number;
  rooms: number[];
  /** The top `k` of each room. */
  top: number;
  /** The best `(k+1)`-th places across the rooms that go with the top `k` (0 when unused; full rooms only). */
  best: number;
  topGoes: TopGoes;
  /** The players who go down a level (none from the Lower level). */
  down: number;
  /** Head to head: the level rests next round, so its losers are held and it and they move two rounds on. */
  downLater?: true;
  /** The players out of the bracket (only from the Lower level). */
  out: number;
  /** Rooms of a last-resort size. */
  lastResortRooms: number;
  /** Rooms where more than half of the players do not stay. */
  longShotRooms: number;
  /** Seats missing from full rooms. */
  missingSeats: number;
}

/** Where the first semi-final's players who do not go to the Final are. */
export type SemiOthers = 'play-on' | 'wait' | 'last-semi';

export interface BracketRound {
  /** Players sitting out this round, waiting for the last semi-final (a resting level is in `resting`). */
  waiting: number;
  /** Head to head: the level that rests this round with its players, and the losers it holds. */
  resting?: { level: LevelName; players: number; held: number };
  /** The first semi-final, which takes the place of the top level this round. */
  firstSemiFinal: { others: SemiOthers } | null;
  levels: LevelRound[];
  /** Players out of the bracket this round. */
  out: number;
}

export interface Bracket {
  entry: EntryLevel[];
  /** The rounds before the last semi-final. */
  rounds: BracketRound[];
  /** The comparison of this bracket: see `compareKeys`. */
  key: number[];
}

/**
 * What a bracket is compared by, a sum over its rounds so the comparison is exact:
 * 0 rooms of a last-resort size (with full rooms, the rooms one short); 1 rooms where more than half of the players do
 * not stay; 2 seats missing from full rooms; 3 levels in a round that use the best of a place; 4 bracket rounds off the
 * number wanted; 5 the square of the players out, summed over the rounds (the evenness of the cut); 6 rounds in which
 * somebody waits; 7 seats missing counted again by the level's height above the Lower level.
 *
 * In head to head entries 0 to 2 are 0 (no room of two is a last resort, a long shot or short), and 3 to 7 are:
 * 3 the best losers' lateness (each counts the bracket round it comes from, the first counting 0); 4 the number of
 * best losers; 5 rounds in which the top level rests; 6 the bracket rounds; 7 rounds in which somebody waits (a round
 * of a rest is one).
 */
const KEY_LENGTH = 8;
/** The key's entry of the bracket rounds off the number wanted. */
export const ROUNDS_OFF_INDEX = 4;
/** In head to head, the key's entries of the best losers' lateness and number, the rests, the bracket rounds and the waits. */
export const HEAD_TO_HEAD_KEY = { lateness: 3, bestLosers: 4, rests: 5, rounds: 6, waits: 7 } as const;
const MAX_ROUNDS = 6;
/** In head to head: the rounds before the last semi-final a bracket may have, and the rounds somebody may wait in. */
const HEAD_TO_HEAD_MAX_ROUNDS = 12;
const HEAD_TO_HEAD_MAX_WAITED = 2;

export function compareKeys(first: number[], second: number[]): number {
  for (let index = 0; index < first.length; index += 1) {
    if (first[index] !== second[index]) return first[index] - second[index];
  }
  return 0;
}

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);
const addKeys = (first: number[], second: number[]): number[] =>
  first.map((value, index) => value + second[index]);
const zeroKey = (): number[] => Array.from({ length: KEY_LENGTH }, () => 0);

interface Position {
  levels: EntryLevel[];
  firstSemiPlayed: boolean;
  waiting: number;
  /** Losers the resting top level holds: they join the level below after this round. */
  held: number;
  /** Rounds so far in which somebody waited. */
  waitedRounds: number;
  depth: number;
}

interface Tail {
  key: number[];
  rounds: BracketRound[];
}

/** What is built while the levels of one round are walked. */
interface RoundDraft {
  next: number[];
  heldNext: number;
  waitingNext: number;
  key: number[];
  levels: LevelRound[];
  out: number;
}

/** What the top level does in a round: `hold` plays and holds its losers, `rest` is the round after it. */
type Mode = 'stay' | 'hold' | 'rest' | 'through' | 'play-on' | 'wait';

const positionId = (position: Position): string =>
  [
    position.levels.map((level) => `${level.name}${level.players}`).join(','),
    position.firstSemiPlayed,
    position.waiting,
    position.held,
    position.waitedRounds,
    position.depth,
  ].join('|');

/**
 * A search with these settings: it gives the best bracket for an entry shape, or null when none of the allowed ones
 * exists. Every shape asked of one search shares what has been worked out (a position later in a bracket is the same
 * whichever shape led to it), so asking for many shapes costs little more than asking for one.
 */
export function createBracketSearch(settings: SearchSettings): (entry: EntryLevel[]) => Bracket | null {
  const { roomSize, wantRounds, fixedTop, semiOthers, everyoneIn, exactRounds } = settings;
  const full = roomSize.ideal;
  /** The first semi-final sends the larger half of its room to the Final; the last semi-final completes it. */
  const firstSemiToFinal = Math.ceil(full / 2);
  const firstSemiOthers = full - firstSemiToFinal;
  const headToHead = headToHeadRooms(roomSize);
  const maxRounds = headToHead ? HEAD_TO_HEAD_MAX_ROUNDS : MAX_ROUNDS;
  const maxWaited = headToHead ? HEAD_TO_HEAD_MAX_WAITED : 1;
  const memo = new Map<string, Tail | null>();

  /** Once the first semi-final is played and exactly a full room is left (the waiting ones included), they are the last semi-final. */
  function lastSemiFinal(depth: number): Tail | null {
    const rounds = depth + ROUNDS_AFTER_THE_BRACKET_ROUNDS;
    if (headToHead) return headToHeadLastSemiFinal(rounds);
    if (rounds > wantRounds || rounds < wantRounds - 1) return null;
    return { key: [0, 0, 0, 0, wantRounds - rounds, 0, 0, 0], rounds: [] };
  }

  /** The last semi-final in head to head: any length, or exactly the typed one; the key counts the bracket rounds. */
  function headToHeadLastSemiFinal(rounds: number): Tail | null {
    if (exactRounds !== undefined && rounds !== exactRounds) return null;
    const key = zeroKey();
    key[HEAD_TO_HEAD_KEY.rounds] = rounds;
    return { key, rounds: [] };
  }

  /** How a level of a bracket round (0 is the first) is seated: full rooms only when the room size asks for them. */
  function seat(level: EntryLevel, depth: number): Seating | null {
    if (!roomSize.fullRooms) return seatLevel(level.players, roomSize);
    const oneShortAllowed = everyoneIn === true && !headToHead && depth === 0 && level.name === 'Lower';
    return seatInFullRooms(level.players, roomSize, oneShortAllowed);
  }

  /**
   * The tops `k` of each room tried in a level, read from the smallest room `s` and the full room `F`: 1 in head to
   * head; else from `ceil(s / 2) − 1` (at least 1), or `min(2, F − 2)` in the bottom level, up to the largest of that,
   * `s − 2` and `ceil(s / 2)`. Rooms of three keep 1 or 2; rooms of four, five and eight the ranges of `s − 2`.
   */
  function topRange(rooms: number[], bottom: boolean): { lowest: number; highest: number } {
    if (headToHead) return { lowest: 1, highest: 1 };
    const smallest = Math.min(...rooms);
    const lowest = bottom ? Math.min(2, full - 2) : Math.max(1, Math.ceil(smallest / 2) - 1);
    return { lowest, highest: Math.max(lowest, smallest - 2, Math.ceil(smallest / 2)) };
  }

  /** What a level adds to the key: see `compareKeys` above, and `HEAD_TO_HEAD_KEY`. */
  function levelKey(level: LevelRound, depth: number, height: number): number[] {
    if (headToHead) {
      const key = zeroKey();
      key[HEAD_TO_HEAD_KEY.lateness] = level.best * depth;
      key[HEAD_TO_HEAD_KEY.bestLosers] = level.best;
      return key;
    }
    const { lastResortRooms, longShotRooms, missingSeats: missing, best } = level;
    return [lastResortRooms, longShotRooms, missing, best > 0 ? 1 : 0, 0, 0, 0, missing * height];
  }

  /**
   * What a round adds to the key beyond its levels: the evenness of its cut (not in head to head), a rest of the top
   * level (in head to head), and whether somebody waits.
   */
  function roundKey(out: number, waiting: number, held: number): number[] {
    const key = zeroKey();
    if (!headToHead) key[5] = out * out;
    if (headToHead) key[HEAD_TO_HEAD_KEY.rests] = held > 0 ? 1 : 0;
    key[headToHead ? HEAD_TO_HEAD_KEY.waits : 6] = waiting + held > 0 ? 1 : 0;
    return key;
  }

  /**
   * The numbers of best `(k+1)`-th places across the rooms tried with the top `k` (full rooms only): 0, and 1 to rooms − 1
   * in a level of two or more rooms where `k + 1` is under the full room (so in a room one short, its last place can
   * be one of them; in head to head the best losers, place 2 of a room of two). The top level before the first
   * semi-final may use them too (two rooms of 5 send their top 2 and the best 3rd to make a full room), except in head
   * to head, where it keeps only its winners.
   */
  function bestCounts(k: number, rooms: number[], topBeforeSemi: boolean): number[] {
    const placeLeft = headToHead || k + 1 < full;
    const allowed = roomSize.fullRooms && !(topBeforeSemi && headToHead) && rooms.length > 1 && placeLeft;
    return Array.from({ length: allowed ? rooms.length : 1 }, (_, count) => count);
  }

  function best(position: Position): Tail | null {
    const id = positionId(position);
    if (memo.has(id)) return memo.get(id) ?? null;
    const found = bestFrom(position);
    memo.set(id, found);
    return found;
  }

  /** What the top level may do this round. A level that holds losers can only rest, so it never rests twice running. */
  function topModes(position: Position, firstSemi: boolean): Mode[] {
    if (position.held > 0) return ['rest'];
    if (firstSemi) return semiOthers ? [semiOthers] : ['play-on', 'wait'];
    if (position.firstSemiPlayed) return ['through', 'stay'];
    return headToHead && position.levels.length === 2 ? ['stay', 'hold'] : ['stay'];
  }

  function bestFrom(position: Position): Tail | null {
    const { levels, firstSemiPlayed, waiting, held, depth } = position;
    const left = waiting + sum(levels.map((level) => level.players));
    if (firstSemiPlayed && left === full) return lastSemiFinal(depth);
    if (levels.length === 0 || depth >= maxRounds || (firstSemiPlayed && left < full)) return null;
    if (!firstSemiPlayed && levels.length === 1) return null;
    const seatings = levels.map((level) => seat(level, depth));
    const waitedRounds = position.waitedRounds + (waiting + held > 0 ? 1 : 0);
    if (waitedRounds > maxWaited || seatings.some((seating) => seating === null)) return null;
    // Only the Lower level may have rooms of different sizes: every room of the others is as big as its neighbours.
    const unequalAbove = levels.some(
      (level, index) => level.name !== 'Lower' && new Set(seatings[index]?.rooms).size > 1,
    );
    if (unequalAbove) return null;

    // A top level of exactly one full room is the first semi-final, in the first bracket round too, unless it rests.
    const firstSemi = held === 0 && !firstSemiPlayed && levels[0].players === full && levels.length > 1;
    const lowest = levels.length - 1;
    let top: Tail | null = null;

    const finish = (mode: Mode, draft: RoundDraft) => {
      const nextLevels = levels
        .map((level, index) => ({ name: level.name, players: draft.next[index] }))
        .filter((level) => level.players > 0);
      const tail = best({
        levels: nextLevels,
        firstSemiPlayed: firstSemiPlayed || firstSemi,
        waiting: draft.waitingNext,
        held: draft.heldNext,
        waitedRounds,
        depth: depth + 1,
      });
      if (!tail) return;
      const key = addKeys(addKeys(draft.key, roundKey(draft.out, waiting, held)), tail.key);
      if (top && compareKeys(key, top.key) >= 0) return;
      const firstSemiFinal = firstSemi
        ? { others: mode === 'wait' ? ('wait' as const) : ('play-on' as const) }
        : null;
      const resting = { level: levels[0].name, players: levels[0].players, held };
      const round: BracketRound = {
        waiting,
        ...(held > 0 ? { resting } : {}),
        firstSemiFinal,
        levels: draft.levels,
        out: draft.out,
      };
      top = { key, rounds: [round, ...tail.rounds] };
    };

    const walk = (mode: Mode, index: number, draft: RoundDraft) => {
      if (index === levels.length) return finish(mode, draft);
      if (index === 0 && firstSemi) {
        // The first semi-final: its larger half go to the Final, its others go down and play on, or wait.
        const next = [...draft.next];
        if (mode === 'play-on') next[1] += firstSemiOthers;
        const waitingNext = draft.waitingNext + (mode === 'wait' ? firstSemiOthers : 0);
        return walk(mode, 1, { ...draft, next, waitingNext });
      }
      if (index === 0 && mode === 'rest') {
        // The top level sits the round out with all it has, and the losers it held join the level below after it.
        const next = [...draft.next];
        next[0] += levels[0].players;
        next[1] += held;
        return walk(mode, 1, { ...draft, next });
      }
      const { rooms, lastResortRooms } = seatings[index] as NonNullable<(typeof seatings)[number]>;
      const bottom = index === lowest && (levels.length > 1 || firstSemiPlayed);
      const { lowest: lowestTop, highest: highestTop } = topRange(rooms, bottom);
      const through = index === 0 && mode === 'through';
      const holds = index === 0 && mode === 'hold';
      const missing = missingSeats(rooms, roomSize);
      const typedTop = fixedTop?.get(topKey(depth, levels[index].name));
      const topBeforeSemi = index === 0 && !firstSemiPlayed;
      for (let k = lowestTop; k <= highestTop; k += 1) {
        if (typedTop !== undefined && k !== typedTop) continue;
        for (const best of bestCounts(k, rooms, topBeforeSemi)) {
          const stay = k * rooms.length + best;
          const rest = levels[index].players - stay;
          const next = [...draft.next];
          if (!through) next[index] += stay;
          if (!bottom && !holds) next[index + 1] += rest;
          const longShotRooms = rooms.filter((size) => size - k > size / 2).length;
          const level: LevelRound = {
            level: levels[index].name,
            players: levels[index].players,
            rooms,
            top: k,
            best,
            topGoes: through ? 'through' : 'stay',
            down: bottom ? 0 : rest,
            ...(holds ? { downLater: true } : {}),
            out: bottom ? rest : 0,
            lastResortRooms,
            longShotRooms,
            missingSeats: missing,
          };
          walk(mode, index + 1, {
            next,
            heldNext: draft.heldNext + (holds ? rest : 0),
            waitingNext: draft.waitingNext + (through ? stay : 0),
            key: addKeys(draft.key, levelKey(level, depth, lowest - index)),
            levels: [...draft.levels, level],
            out: draft.out + (bottom ? rest : 0),
          });
        }
      }
    };

    for (const mode of topModes(position, firstSemi)) {
      walk(mode, 0, {
        next: Array.from({ length: levels.length + 1 }, () => 0),
        heldNext: 0,
        waitingNext: waiting,
        key: zeroKey(),
        levels: [],
        out: 0,
      });
    }
    return top;
  }

  return (entry) => {
    const start = { levels: entry, firstSemiPlayed: false, waiting: 0, held: 0, waitedRounds: 0, depth: 0 };
    const found = best(start);
    return found ? { entry, rounds: withLastRoundToLastSemi(found.rounds), key: found.key } : null;
  };
}

/**
 * Everybody who goes on from the last round before the last semi-final goes to it: staying, going through and playing
 * on or waiting come to the same there, and the bracket says so.
 */
function withLastRoundToLastSemi(rounds: BracketRound[]): BracketRound[] {
  return rounds.map((round, index) =>
    index < rounds.length - 1
      ? round
      : {
          ...round,
          firstSemiFinal: round.firstSemiFinal && { others: 'last-semi' },
          levels: round.levels.map((level) => ({ ...level, topGoes: 'last-semi' })),
        },
  );
}
