import { describe, expect, it } from 'vitest';
import { columnLines, lineWidth, type ColumnRun } from './schedule-picture-lines';

const GAP = 20;
const PADDING = 20;
const same = (count: number, width = 100) => Array<number>(count).fill(width);
const sizes = (runs: ColumnRun[]) => runs.map((run) => run.end - run.start);
const widthOf = (widths: number[], run: ColumnRun) => lineWidth(widths, GAP, PADDING, run);

describe('columnLines: one line while a shrink to 85% is enough', () => {
  const widths = same(2); // 2 × 100 + 20 + 2 × 20 = 260

  it('keeps one line exactly at the 85% limit', () => {
    // 260 × 0.85 = 221
    expect(columnLines(widths, GAP, PADDING, 221)).toEqual([{ start: 0, end: 2 }]);
  });

  it('goes to two lines just past it', () => {
    expect(columnLines(widths, GAP, PADDING, 220)).toEqual([
      { start: 0, end: 1 },
      { start: 1, end: 2 },
    ]);
  });

  it('keeps two lines whose width is just past available while 85% of it is enough', () => {
    const four = same(4); // a line of two is 260 wide; all four on one line are 500
    expect(sizes(columnLines(four, GAP, PADDING, 300))).toEqual([2, 2]);
    expect(sizes(columnLines(four, GAP, PADDING, 240))).toEqual([2, 2]); // 260 > 240, but 260 × 0.85 = 221
    expect(sizes(columnLines(four, GAP, PADDING, 220))).toEqual([1, 1, 1, 1]); // 260 needs 221
  });

  it('has no line for no column', () => {
    expect(columnLines([], GAP, PADDING, 500)).toEqual([]);
  });
});

describe('columnLines: the fewest lines, as even as they can be', () => {
  it('cuts sixteen columns into 8 and 8, where filling the first line would leave 9 and 7', () => {
    const widths = same(16);
    const runs = columnLines(widths, GAP, PADDING, 1100);
    expect(sizes(runs)).toEqual([8, 8]);
    expect(Math.max(...runs.map((run) => widthOf(widths, run)))).toBe(980);
  });

  it('cuts Kings Valley into two lines at 1154 and a phone into as few lines as 85% allows', () => {
    const widths = [157, 126, 120, 126, 120, 124, 120, 124, 120, 126, 120, 125, 120, 122, 120, 120];
    const runs = columnLines(widths, GAP, PADDING, 1154);
    expect(sizes(runs)).toEqual([8, 8]);
    expect(Math.max(...runs.map((run) => widthOf(widths, run)))).toBe(1197);
    expect(columnLines(widths, GAP, PADDING, 308).length).toBeGreaterThan(5);
    for (const run of columnLines(widths, GAP, PADDING, 308)) {
      expect(run.end - run.start === 1 || widthOf(widths, run) * 0.85 <= 308).toBe(true);
    }
  });

  it('puts a column wider than the width alone on its line', () => {
    expect(columnLines([100, 500, 100], GAP, PADDING, 300)).toEqual([
      { start: 0, end: 1 },
      { start: 1, end: 2 },
      { start: 2, end: 3 },
    ]);
  });

  it('matches a brute-force search over every cut of 8 columns', () => {
    const widths = [120, 180, 150, 130, 220, 120, 160, 140];
    for (const available of [200, 260, 340, 420, 520, 640, 800, 1000]) {
      const runs = columnLines(widths, GAP, PADDING, available);
      expect(runs[0].start).toBe(0);
      runs.forEach((run, index) => {
        if (index > 0) expect(run.start).toBe(runs[index - 1].end);
      });
      expect(runs.at(-1)?.end).toBe(widths.length);
      expect(best(widths, available)).toEqual({
        lines: runs.length,
        widest: Math.max(...runs.map((run) => widthOf(widths, run))),
      });
    }
  });
});

/** Every way to cut `widths` into runs: the fewest runs that all fit `available` at 85% (or stand alone), and the narrowest widest run among them. */
function best(widths: number[], available: number): { lines: number; widest: number } {
  let result = { lines: Infinity, widest: Infinity };
  for (let mask = 0; mask < 1 << (widths.length - 1); mask += 1) {
    const runs: ColumnRun[] = [];
    let start = 0;
    widths.forEach((_, index) => {
      if (index === widths.length - 1 || mask & (1 << index)) {
        runs.push({ start, end: index + 1 });
        start = index + 1;
      }
    });
    const fits = runs.every((run) => run.end - run.start === 1 || widthOf(widths, run) * 0.85 <= available);
    if (!fits) continue;
    const widest = Math.max(...runs.map((run) => widthOf(widths, run)));
    if (runs.length < result.lines || (runs.length === result.lines && widest < result.widest)) {
      result = { lines: runs.length, widest };
    }
  }
  return result;
}
