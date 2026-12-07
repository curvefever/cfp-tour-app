import { SOURCE_LINE, type StandingsSourceKind } from './waterfall-graph-text';

/**
 * The lines of the Custom bracket graph text (`ROUNDS:` / `ROUTES:`) a bracket the app writes from a plan is made of.
 * Pure: the caller says every round and who goes where.
 */

/** A rank band of a room, and the round it goes to. */
export interface Band {
  first: number;
  last: number;
  to: string;
}

/** A number of players of a room, in rank order from the best, and the round they go to. */
export interface Goers {
  players: number;
  to: string;
}

/** The rank bands of players taken from the top of a ranking in the order given; a group of none has no band, and the ranks left over have no line: they are out. */
export function bandsOf(groups: Goers[]): Band[] {
  let next = 1;
  return groups.flatMap(({ players, to }) => {
    if (players === 0) return [];
    const band = { first: next, last: next + players - 1, to };
    next += players;
    return [band];
  });
}

export const bandsText = (bands: Band[]): string =>
  bands
    .map((band) => `${band.first === band.last ? band.first : `${band.first}-${band.last}`}->${band.to}`)
    .join(', ');

/** A ROUNDS line: the name, the seats and the round's match format token when there is one (the Final carries none). */
export function roundLine(name: string, seats: string, formatOf: (roundName: string) => string): string {
  const token = formatOf(name);
  return `${name} = ${seats}${token ? ` ${token}` : ''}`;
}

/**
 * The `Qual` line (the `Groups` line after a group stage): the pooling ranks go to the first rounds in the order given;
 * ranks below the last are out at the pooling phase.
 */
export const qualLine = (entry: Goers[], source: StandingsSourceKind = 'qual'): string =>
  `${SOURCE_LINE[source]}: ${bandsText(bandsOf(entry))}`;

export const graphTextOf = (roundLines: string[], routeLines: string[]): string =>
  ['ROUNDS:', ...roundLines, '', 'ROUTES:', ...routeLines, ''].join('\n');
