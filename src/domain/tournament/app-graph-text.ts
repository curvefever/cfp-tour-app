import type { AppFinalWins } from './finals-wins';
import { SOURCE_LINE, type StandingsSourceKind } from './waterfall-graph-text';

/**
 * The lines of the Custom bracket graph text (`ROUNDS:` / `ROUTES:`) a bracket the app writes from a plan is made of.
 * Pure: the caller says every round and who goes where.
 */

/** A rank band of a room, and the round it goes to; into a Final with uneven wins, the game wins it needs there. */
export interface Band {
  first: number;
  last: number;
  to: string;
  wins?: number;
}

/** A number of players of a room, in rank order from the best, and the round they go to (with `Band.wins`). */
export interface Goers {
  players: number;
  to: string;
  wins?: number;
}

/** The rank bands of players taken from the top of a ranking in the order given; a group of none has no band, and the ranks left over have no line: they are out. */
export function bandsOf(groups: Goers[]): Band[] {
  let next = 1;
  return groups.flatMap(({ players, to, wins }) => {
    if (players === 0) return [];
    const band = { first: next, last: next + players - 1, to, wins };
    next += players;
    return [band];
  });
}

export const bandsText = (bands: Band[]): string =>
  bands
    .map((band) => {
      const ranks = band.first === band.last ? `${band.first}` : `${band.first}-${band.last}`;
      return `${ranks}->${band.to}${band.wins === undefined ? '' : ` WINS ${band.wins}`}`;
    })
    .join(', ');

/** A ROUNDS line: the name, the seats and the round's match format token when there is one (the Final carries none). */
export function roundLine(name: string, seats: string, formatOf: (roundName: string) => string): string {
  const token = formatOf(name);
  return `${name} = ${seats}${token ? ` ${token}` : ''}`;
}

/** The Final's ROUNDS line: `WINS` when its two finalists race to their own numbers of game wins (`finals-wins.ts`). */
export const finalLine = (name: string, seats: number, wins: AppFinalWins | null): string =>
  `${name} = ${seats} FINAL${wins ? ' WINS' : ''}`;

/**
 * The `Qual` line (the `Groups` line after a group stage): the pooling ranks go to the first rounds in the order given;
 * ranks below the last are out at the pooling phase.
 */
export const qualLine = (entry: Goers[], source: StandingsSourceKind = 'qual'): string =>
  `${SOURCE_LINE[source]}: ${bandsText(bandsOf(entry))}`;

export const graphTextOf = (roundLines: string[], routeLines: string[]): string =>
  ['ROUNDS:', ...roundLines, '', 'ROUTES:', ...routeLines, ''].join('\n');
