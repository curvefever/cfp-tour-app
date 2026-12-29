import { expectedToPlay } from '../../src/domain/tournament/bracket-entry-default';
import {
  poolingsIn,
  unitsOf,
  verdictOf,
  verdictWords,
  type Field,
  type Row,
  type Side,
} from './report-equal-data';
import { aheadRows, lengthGrid } from './report-equal-summaries';
import { FEW_IN_BRACKET, outText, takesFew } from './report-exits';

/** Who goes out at the pooling: the warning above "What to use", and both brackets' numbers at every length. */

/** The length the warning shows as its example. */
const EXAMPLE = { family: 'rooms3', count: 43, pooling: 5, total: 12 };

const sideOut = ({ job, size }: Side) => outText(job.count, size);

/** The lengths at which the ladder is ahead, those marked "may be chance" left out. */
const ladderLeads = (fields: Field[]): Row[] =>
  fields.flatMap((field) => poolingsIn(field.rows).flatMap((pooling) => aheadRows(field, 'ladder', pooling)));

function exampleLines(fields: Field[]): string[] {
  const { family, count, pooling, total } = EXAMPLE;
  const field = fields.find((each) => each.family.key === family && each.count === count);
  const row = field?.rows.find((each) => each.pooling === pooling && each.total === total);
  if (!field || !row) throw new Error(`no example row: ${family} ${count}`);
  const { ladder, layered } = row;
  const units = unitsOf(field.family);
  return [
    `For example 2v2v2 with ${count} ${units} registered, ${expectedToPlay(count)} expected to play, ${total} rounds in total after ${pooling} pooling`,
    `rounds. Ahead there: ${verdictWords(verdictOf(row, field.family))}. It takes ${ladder.size} ${units} into the bracket, so`,
    `${sideOut(ladder)} go out at the pooling. The layered bracket takes ${layered.size}, so ${sideOut(layered)} go out.`,
  ];
}

export function exitsWarning(fields: Field[]): string[] {
  const leads = ladderLeads(fields);
  const few = leads.filter(({ ladder }) => takesFew(ladder.job.count, ladder.size));
  return [
    '**Many of the ladder’s leads come with far more going out at the pooling.** The shorter the ladder, the fewer it',
    'takes into the bracket.',
    ...exampleLines(fields),
    `Of the ${leads.length} lengths where the ladder is ahead, **${few.length} are with a ladder that takes under ${FEW_IN_BRACKET}% of those`,
    'expected to play** into the bracket (marked ‡ under “Who is ahead at each length”; leads marked “may be chance” are',
    'not counted). Whether having few in the bracket is why the ladder ranks well was not tested.',
  ];
}

export const exitsTable = (fields: Field[]): string[] =>
  lengthGrid(fields, (_, { ladder, layered }) => `ladder ${sideOut(ladder)} / layered ${sideOut(layered)}`);
