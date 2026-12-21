/** The least a picture may be shown at, in percent of its own width, before its columns continue on another line. */
const SHRINK_LIMIT_PERCENT = 85;

/** A line this wide still fits `available` when it is shown at 85% or more of its size. */
const fitsShrunk = (width: number, available: number) => width * SHRINK_LIMIT_PERCENT <= available * 100;

/** A run of columns on one line: from `start` up to, not including, `end`. */
export interface ColumnRun {
  start: number;
  end: number;
}

const widthOf = (widths: readonly number[], gap: number, padding: number, start: number, end: number) =>
  2 * padding + widths.slice(start, end).reduce((sum, width) => sum + width, 0) + (end - start - 1) * gap;

/** The width of a line of columns, with the padding on both sides. */
export function lineWidth(widths: readonly number[], gap: number, padding: number, run: ColumnRun): number {
  return widthOf(widths, gap, padding, run.start, run.end);
}

/**
 * Cuts the columns into runs, trying one run, two runs, and so on until the cut works: each run fits `available` at
 * 85% (a column wider than that stands alone), the widest run as narrow as possible. `worst[count][end]` is the
 * widest run of the best cut of the first `end` columns into `count` runs (Infinity when there is none), and
 * `starts[count][end]` the first column of its last run.
 */
function bestCuts(
  widths: readonly number[],
  gap: number,
  padding: number,
  available: number,
): { worst: number[][]; starts: number[][] } {
  const size = widths.length;
  const worst = [Array.from({ length: size + 1 }, (_, end) => (end === 0 ? 0 : Infinity))];
  const starts = [Array<number>(size + 1).fill(-1)];
  for (let count = 1; count <= size; count += 1) {
    worst.push(Array<number>(size + 1).fill(Infinity));
    starts.push(Array<number>(size + 1).fill(-1));
    for (let end = count; end <= size; end += 1) {
      // The latest start first, so that on a tie the earlier lines hold more columns.
      for (let start = end - 1; start >= count - 1; start -= 1) {
        const width = widthOf(widths, gap, padding, start, end);
        if (!fitsShrunk(width, available) && end - start > 1) continue;
        const total = Math.max(worst[count - 1][start], width);
        if (total < worst[count][end]) {
          worst[count][end] = total;
          starts[count][end] = start;
        }
      }
    }
    if (worst[count][size] < Infinity) break;
  }
  return { worst, starts };
}

/**
 * Which columns go on which line: the fewest lines (one when everything fits) whose width is at most `available` / 0.85,
 * in the order of the columns, so a picture may be shown a little smaller when that saves a line; among those lines, the
 * cut whose widest line is narrowest. A column wider than that limit stands alone on its line. `widths` are the
 * columns' own widths; a line adds `gap` between columns and `padding` on both sides.
 */
export function columnLines(
  widths: readonly number[],
  gap: number,
  padding: number,
  available: number,
): ColumnRun[] {
  const size = widths.length;
  if (size === 0) return [];
  const { starts } = bestCuts(widths, gap, padding, available);
  const lines: ColumnRun[] = [];
  let count = starts.length - 1;
  let end = size;
  while (end > 0) {
    const start = starts[count][end];
    lines.unshift({ start, end });
    end = start;
    count -= 1;
  }
  return lines;
}
