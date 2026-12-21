import { describe, expect, it } from 'vitest';
import { buildQualWaterfall } from '../../domain/tournament/__tests__/qual-waterfall';
import { built } from '../../domain/tournament/__tests__/layered-test-support';
import { generated } from '../../domain/tournament/__tests__/test-fixtures';
import {
  COLUMN_GAP,
  MIN_COLUMN_WIDTH,
  schedulePictureLayout,
  wrapLine,
  type Box,
  type LayoutCard,
  type Measure,
  type PictureLayout,
  type TextItem,
} from './schedule-picture-layout';
import { MOCKUP_GRAPH, modelOf } from './schedule-picture-test-support';
import type { SchedulePictureModel } from './schedule-picture-types';

/** Seven pixels a character, whatever the font. */
const measure: Measure = (text) => text.length * 7;

/** A window wide enough for one line of anything below. */
const WIDE = 100_000;
const WIDTHS = [324, 600, 1154, 1814];

const right = (box: Box) => box.x + box.width;
const bottom = (box: Box) => box.y + box.height;

function overlap(first: Box, second: Box): boolean {
  return (
    first.x < right(second) && second.x < right(first) && first.y < bottom(second) && second.y < bottom(first)
  );
}

const layoutOf = (model: SchedulePictureModel, available = WIDE): PictureLayout =>
  schedulePictureLayout(model, measure, available);

const mockup = () => modelOf(buildQualWaterfall(55, MOCKUP_GRAPH, { qualAdv: '37' }, { columns: true }));
const kings = () =>
  modelOf(generated(31, { gameFormat: 'team-2v2v2v2', poolingPhase: 'none', scheduleLogic: 'kings-valley' }));
const ladder = () =>
  modelOf(
    generated(31, { gameFormat: 'individual-1v1', poolingPhase: 'qual-table', scheduleLogic: 'ladder' }),
  );

const textRight = (text: TextItem) => text.x + measure(text.text, text.font);
const textLeft = (text: TextItem) => text.x - measure(text.text, text.font);

describe('wrapLine', () => {
  it('breaks between words and keeps a word wider than the line whole', () => {
    expect(wrapLine(measure, 'poolingLine', 'aaa bbb ccc ddd', 28)).toEqual(['aaa', 'bbb', 'ccc', 'ddd']);
    expect(wrapLine(measure, 'poolingLine', 'aaa bbb ccc ddd', 56)).toEqual(['aaa bbb', 'ccc ddd']);
    expect(wrapLine(measure, 'poolingLine', 'extraordinarily long', 40)).toEqual(['extraordinarily', 'long']);
  });
});

describe.each([
  ['the layered bracket at 31', () => modelOf(built(31))],
  ['the layered bracket at 37', () => modelOf(built(37))],
  ['the layered bracket at 43', () => modelOf(built(43))],
  ['the layered bracket at 53', () => modelOf(built(53))],
  ['the 20 November mockup', mockup],
  ['Kings Valley at 31', kings],
  ['the 1v1 ladder at 31', ladder],
])('the layout of %s', (_name, model) => {
  const picture = model();

  describe.each(WIDTHS)('at %i px', (available) => {
    const layout = layoutOf(picture, available);

    it('lays out every card once, the columns in order, each line under the one before', () => {
      expect(layout.cards).toHaveLength(picture.cards.length);
      const firsts = new Map<number, LayoutCard>();
      picture.cards.forEach((card, index) => {
        const first = firsts.get(card.column);
        if (!first || layout.cards[index].box.x < first.box.x || layout.cards[index].box.y < first.box.y) {
          firsts.set(card.column, layout.cards[index]);
        }
      });
      const order = [...firsts.entries()].sort(([a], [b]) => a - b).map(([, card]) => card.box);
      if (layout.pooling) order.unshift(layout.pooling.box);
      let lines = 1;
      order.forEach((box, index) => {
        if (index === 0) return;
        const previous = order[index - 1];
        if (box.x > previous.x) return;
        lines += 1;
        expect(box.y).toBeGreaterThan(bottom(previous));
      });
      expect(lines).toBe(layout.lineCount);
    });

    it('draws no two boxes over each other', () => {
      const boxes = layout.cards.map((card) => card.box);
      if (layout.pooling) boxes.push(layout.pooling.box);
      boxes.forEach((first, index) => {
        boxes.slice(index + 1).forEach((second) => expect(overlap(first, second)).toBe(false));
      });
      for (const card of layout.cards) {
        const blocks = card.groups.flatMap((group) => group.blocks.map((block) => block.box));
        blocks.forEach((block, index) => {
          expect(block.y).toBeGreaterThanOrEqual(bottom(card.subBox));
          expect(bottom(block)).toBeLessThanOrEqual(bottom(card.box));
          blocks.slice(index + 1).forEach((other) => expect(overlap(block, other)).toBe(false));
        });
      }
    });

    it('never cuts a text: every line stays inside its card, the block or the canvas', () => {
      for (const card of layout.cards) {
        for (const text of card.texts) {
          if (text.align === 'left') expect(textRight(text)).toBeLessThanOrEqual(right(card.box));
          else expect(textLeft(text)).toBeGreaterThanOrEqual(card.box.x);
        }
        for (const block of card.groups.flatMap((group) => group.blocks)) {
          for (const text of block.texts) expect(textRight(text)).toBeLessThanOrEqual(right(card.box));
        }
      }
      for (const text of layout.pooling?.texts ?? []) {
        expect(textRight(text)).toBeLessThanOrEqual(right(layout.pooling!.box));
      }
      for (const text of layout.header) expect(textRight(text)).toBeLessThanOrEqual(layout.width);
    });

    it('keeps the whole picture inside the canvas', () => {
      const boxes = layout.cards.map((card) => card.box);
      if (layout.pooling) boxes.push(layout.pooling.box);
      for (const box of boxes) {
        expect(box.x).toBeGreaterThanOrEqual(20);
        expect(right(box)).toBeLessThanOrEqual(layout.width - 20);
        expect(bottom(box)).toBeLessThanOrEqual(layout.height - 20);
      }
    });
  });
});

describe('the lines of columns', () => {
  it('draws one line of columns where the bracket fits, each at its own width and 20 px apart', () => {
    const layout = layoutOf(modelOf(built(31)));
    expect(layout.lineCount).toBe(1);
    expect(COLUMN_GAP).toBe(20);
    const lefts = [layout.pooling!.box, ...[0, 1, 2, 3].map((c) => firstCardOf(built(31), c, layout))];
    lefts.slice(1).forEach((box, index) => expect(box.x).toBe(right(lefts[index]) + COLUMN_GAP));
  });

  it('gives each column the width of its own widest line, at least 120', () => {
    const model = modelOf(built(31));
    const wide = {
      ...model,
      cards: model.cards.map((card) => (card.column === 1 ? { ...card, sub: 'x'.repeat(60) } : card)),
    };
    const layout = layoutOf(wide);
    const widthOfColumn = (column: number) =>
      new Set(wide.cards.flatMap((card, i) => (card.column === column ? [layout.cards[i].box.width] : [])));
    expect(widthOfColumn(1)).toEqual(new Set([60 * 7 + 20]));
    expect(Math.max(...widthOfColumn(0))).toBeLessThan(60 * 7);
    expect(Math.min(...layout.cards.map((card) => card.box.width))).toBeGreaterThanOrEqual(MIN_COLUMN_WIDTH);
  });

  it('puts every card at the top of its row, each row as tall as its tallest card, in one line', () => {
    const picture = modelOf(built(43));
    const layout = layoutOf(picture);
    const rows = new Map<number, LayoutCard[]>();
    picture.cards.forEach((card, index) => {
      rows.set(card.row, [...(rows.get(card.row) ?? []), layout.cards[index]]);
    });
    const ordered = [...rows.entries()].sort(([first], [second]) => first - second);
    ordered.forEach(([, cards], index) => {
      expect(new Set(cards.map((card) => card.box.y)).size).toBe(1);
      if (index === 0) return;
      const [, above] = ordered[index - 1];
      const tallest = Math.max(...above.map((card) => card.box.height));
      expect(cards[0].box.y).toBe(above[0].box.y + tallest + 20);
    });
  });

  it('gives a second line rows of its own cards only, 34 px under the lowest box above', () => {
    const picture = kings();
    const layout = layoutOf(picture, 600);
    expect(layout.lineCount).toBeGreaterThan(1);
    const lineTops = [...new Set(layout.cards.map((card) => card.box.y))].sort((a, b) => a - b);
    const second = layout.cards.filter((card) => card.box.x <= layout.cards[0].box.x).at(-1)!;
    const firstLine = layout.cards.filter((card) => card.box.y < second.box.y);
    const lowest = Math.max(...firstLine.map((card) => bottom(card.box)), bottom(layout.pooling!.box));
    expect(second.box.y).toBe(lowest + 34);
    expect(lineTops[0]).toBe(layout.pooling!.box.y);
  });
});

describe('the pooling block and the canvas', () => {
  it('draws the pooling block in the first column, then the bracket columns', () => {
    const layout = layoutOf(modelOf(built(31)));
    expect(layout.pooling?.box.x).toBe(20);
    expect(Math.min(...layout.cards.map((card) => card.box.x))).toBe(20 + layout.pooling!.box.width + 20);
  });

  it('does not push the rows down, and the canvas is as tall as the taller of the two', () => {
    const model = modelOf(built(31));
    const long = {
      ...model.pooling!,
      afterLast: Array(12).fill(model.pooling!.afterLast[0]),
    };
    const plain = layoutOf(model);
    const tall = layoutOf({ ...model, pooling: long });
    expect(tall.cards.map((card) => card.box.y)).toEqual(plain.cards.map((card) => card.box.y));
    expect(tall.height).toBe(bottom(tall.pooling!.box) + 20);
    expect(tall.height).toBeGreaterThan(plain.height);
    const lowest = Math.max(...plain.cards.map((card) => bottom(card.box)));
    expect(plain.height).toBe(Math.max(lowest, bottom(plain.pooling!.box)) + 20);
  });

  it('widens its column for a line instead of wrapping or cutting it', () => {
    const model = modelOf(built(31));
    const fixed = 'Rounds 1–3 · 1 game each, and a good deal more';
    const pooling = { ...model.pooling!, lines: [fixed, ...model.pooling!.lines.slice(1)] };
    const layout = layoutOf({ ...model, pooling });
    expect(layout.pooling?.box.width).toBe(fixed.length * 7 + 20);
    expect(layout.pooling?.texts.map((text) => text.text)).toContain(fixed);
  });
});

describe('the header', () => {
  it('stands at the left: the title, and the format line with the count under it', () => {
    const model = modelOf(built(31));
    const layout = layoutOf(model);
    expect(layout.header.map((text) => [text.text, text.x, text.align])).toEqual([
      [model.header.title, 20, 'left'],
      [`${model.header.formatLine} · ${model.header.count}`, 20, 'left'],
    ]);
    expect(layout.header[1].y).toBeGreaterThan(layout.header[0].y);
    expect(Math.min(...layout.cards.map((card) => card.box.y))).toBeGreaterThan(layout.header[1].y);
  });

  it('wraps a format line wider than the picture may be, and starts the body below however many lines it takes', () => {
    const model = modelOf(built(31));
    const long = { ...model, header: { ...model.header, formatLine: 'word '.repeat(40).trim() } };
    const layout = layoutOf(long, 324);
    const lines = layout.header.filter((text) => text.font === 'formatLine');
    expect(lines.length).toBeGreaterThan(1);
    lines.forEach((text) => expect(measure(text.text, text.font)).toBeLessThanOrEqual(324 - 40));
    expect(Math.min(...layout.cards.map((card) => card.box.y))).toBeGreaterThan(lines.at(-1)!.y);
  });

  it('keeps a word wider than the picture whole and makes the picture wide enough for it', () => {
    const model = modelOf(built(31));
    const layout = layoutOf({ ...model, header: { ...model.header, title: 'T'.repeat(300) } }, 600);
    expect(layout.width).toBeGreaterThanOrEqual(2 * 20 + 300 * 7);
  });
});

function firstCardOf(model: ReturnType<typeof built>, column: number, layout: PictureLayout): Box {
  const picture = modelOf(model);
  const index = picture.cards.findIndex((card) => card.column === column);
  return layout.cards[index].box;
}
