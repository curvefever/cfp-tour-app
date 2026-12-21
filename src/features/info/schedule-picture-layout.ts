import { columnLines, lineWidth, type ColumnRun } from './schedule-picture-lines';
import type { PictureColor, PictureFont } from './schedule-picture-style';
import type {
  PictureBlock,
  PictureCard,
  PicturePooling,
  PictureRoomGroup,
  PictureTone,
  SchedulePictureModel,
} from './schedule-picture-types';

/** The width of a text in a font (the canvas's `measureText`, a fake in tests). */
export type Measure = (text: string, font: PictureFont) => number;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A line of text; `y` is the middle of the line, `x` its left edge or, right-aligned, its right edge. */
export interface TextItem {
  text: string;
  x: number;
  y: number;
  font: PictureFont;
  color: PictureColor;
  align: 'left' | 'right';
}

export interface LayoutBlock {
  box: Box;
  /** Index into the alternating grounds. */
  ground: number;
  tones: PictureTone[];
  texts: TextItem[];
}

export interface LayoutGroup {
  label: TextItem | null;
  blocks: LayoutBlock[];
}

export interface LayoutCard {
  box: Box;
  tone: PictureTone;
  headerBox: Box;
  subBox: Box;
  /** The name, the ×n tag and the sub line. */
  texts: TextItem[];
  groups: LayoutGroup[];
}

export interface LayoutPooling {
  box: Box;
  headerBox: Box;
  /** The title and the wrapped lines under it. */
  texts: TextItem[];
  /** "After the last round" and its blocks; null when no place goes anywhere. */
  afterTitle: TextItem | null;
  blocks: LayoutBlock[];
}

export interface PictureLayout {
  width: number;
  height: number;
  /** How many lines of columns the picture has: one, or more when the bracket is too long for the width. */
  lineCount: number;
  /** The title, then the format line with the count under it; each wrapped when it is wider than the picture. */
  header: TextItem[];
  pooling: LayoutPooling | null;
  cards: LayoutCard[];
}

export const PADDING = 20;
export const MIN_COLUMN_WIDTH = 120;
export const COLUMN_GAP = 20;
const TITLE_LINE_HEIGHT = 30;
const FORMAT_LINE_HEIGHT = 22;
const HEADER_GAP = 16;
const LINE_GAP = 34;
const ROW_GAP = 20;
const CARD_PAD_X = 10;
export const STRIPE_WIDTH = 4;
const TEXT_X = STRIPE_WIDTH + 8;
const CARD_HEADER_HEIGHT = 26;
const SUB_HEIGHT = 20;
const GROUP_LABEL_HEIGHT = 20;
const BLOCK_LINE_HEIGHT = 15;
const BLOCK_PAD_Y = 6;
const POOLING_LINE_HEIGHT = 17;
const POOLING_GAP = 10;
const AFTER_LAST = 'After the last round';

const blockHeight = (block: PictureBlock) => block.lines.length * BLOCK_LINE_HEIGHT + 2 * BLOCK_PAD_Y;

function groupHeight(group: PictureRoomGroup): number {
  return (
    (group.label ? GROUP_LABEL_HEIGHT : 0) + group.blocks.reduce((sum, block) => sum + blockHeight(block), 0)
  );
}

function cardHeight(card: PictureCard): number {
  return CARD_HEADER_HEIGHT + SUB_HEIGHT + card.groups.reduce((sum, group) => sum + groupHeight(group), 0);
}

/** The width the widest line of a card needs, with its padding. */
function cardNeeds(card: PictureCard, measure: Measure): number {
  const nameWidth = measure(card.name, 'cardName') + (card.tag ? 12 + measure(card.tag, 'tag') : 0);
  const widths = [nameWidth + 2 * CARD_PAD_X, measure(card.sub, 'sub') + 2 * CARD_PAD_X];
  for (const group of card.groups) {
    if (group.label) widths.push(measure(group.label, 'groupLabel') + 2 * CARD_PAD_X);
    widths.push(...blockNeeds(group.blocks, measure));
  }
  return Math.max(...widths);
}

function blockNeeds(blocks: readonly PictureBlock[], measure: Measure): number[] {
  return blocks.flatMap((block) => block.lines.map((line) => TEXT_X + measure(line, 'block') + CARD_PAD_X));
}

/** The width the pooling block needs: its title, its lines, "After the last round" and its blocks. */
function poolingNeeds(pooling: PicturePooling, measure: Measure): number {
  return Math.max(
    measure(pooling.title, 'cardName') + 2 * CARD_PAD_X,
    measure(AFTER_LAST, 'poolingBold') + 2 * CARD_PAD_X,
    ...blockNeeds(pooling.afterLast, measure),
    ...pooling.lines.map((line) => measure(line, 'poolingLine') + 2 * CARD_PAD_X),
  );
}

/** Greedy word wrap: a word wider than the width stays whole on a line of its own. */
export function wrapLine(measure: Measure, font: PictureFont, text: string, width: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(' ')) {
    const next = current ? `${current} ${word}` : word;
    if (current && measure(next, font) > width) {
      lines.push(current);
      current = word;
    } else current = next;
  }
  return current ? [...lines, current] : lines;
}

function layoutBlocks(blocks: readonly PictureBlock[], x: number, top: number, width: number): LayoutBlock[] {
  let y = top;
  return blocks.map((block, ground) => {
    const height = blockHeight(block);
    const laid: LayoutBlock = {
      box: { x, y, width, height },
      ground: ground % 2,
      tones: block.tones,
      texts: block.lines.map((text, line) => ({
        text,
        x: x + TEXT_X,
        y: y + BLOCK_PAD_Y + line * BLOCK_LINE_HEIGHT + BLOCK_LINE_HEIGHT / 2,
        font: 'block',
        color: line === 0 ? 'text' : 'muted',
        align: 'left',
      })),
    };
    y += height;
    return laid;
  });
}

function layoutCard(card: PictureCard, x: number, y: number, width: number): LayoutCard {
  const texts: TextItem[] = [
    {
      text: card.name,
      x: x + CARD_PAD_X,
      y: y + CARD_HEADER_HEIGHT / 2,
      font: 'cardName',
      color: 'ink',
      align: 'left',
    },
    {
      text: card.sub,
      x: x + CARD_PAD_X,
      y: y + CARD_HEADER_HEIGHT + SUB_HEIGHT / 2,
      font: 'sub',
      color: 'muted',
      align: 'left',
    },
  ];
  if (card.tag) {
    texts.push({
      text: card.tag,
      x: x + width - CARD_PAD_X,
      y: y + CARD_HEADER_HEIGHT / 2,
      font: 'tag',
      color: 'ink',
      align: 'right',
    });
  }
  let top = y + CARD_HEADER_HEIGHT + SUB_HEIGHT;
  const groups = card.groups.map((group): LayoutGroup => {
    const label: TextItem | null = group.label
      ? {
          text: group.label,
          x: x + CARD_PAD_X,
          y: top + GROUP_LABEL_HEIGHT / 2,
          font: 'groupLabel',
          color: 'text',
          align: 'left',
        }
      : null;
    const blocks = layoutBlocks(group.blocks, x, top + (label ? GROUP_LABEL_HEIGHT : 0), width);
    top += groupHeight(group);
    return { label, blocks };
  });
  return {
    box: { x, y, width, height: cardHeight(card) },
    tone: card.tone,
    headerBox: { x, y, width, height: CARD_HEADER_HEIGHT },
    subBox: { x, y: y + CARD_HEADER_HEIGHT, width, height: SUB_HEIGHT },
    texts,
    groups,
  };
}

function layoutPooling(pooling: PicturePooling, x: number, y: number, width: number): LayoutPooling {
  const texts: TextItem[] = [
    {
      text: pooling.title,
      x: x + CARD_PAD_X,
      y: y + CARD_HEADER_HEIGHT / 2,
      font: 'cardName',
      color: 'ink',
      align: 'left',
    },
  ];
  let top = y + CARD_HEADER_HEIGHT + POOLING_GAP;
  for (const line of pooling.lines) {
    texts.push({
      text: line,
      x: x + CARD_PAD_X,
      y: top + POOLING_LINE_HEIGHT / 2,
      font: 'poolingLine',
      color: 'muted',
      align: 'left',
    });
    top += POOLING_LINE_HEIGHT;
  }
  let afterTitle: TextItem | null = null;
  if (pooling.afterLast.length > 0) {
    top += POOLING_GAP;
    afterTitle = {
      text: AFTER_LAST,
      x: x + CARD_PAD_X,
      y: top + POOLING_LINE_HEIGHT / 2,
      font: 'poolingBold',
      color: 'text',
      align: 'left',
    };
    top += POOLING_LINE_HEIGHT + 4;
  }
  const blocks = layoutBlocks(pooling.afterLast, x, top, width);
  const bottom = blocks.length ? blocks[blocks.length - 1].box.y + blocks[blocks.length - 1].box.height : top;
  return {
    box: { x, y, width, height: bottom - y },
    headerBox: { x, y, width, height: CARD_HEADER_HEIGHT },
    texts,
    afterTitle,
    blocks,
  };
}

/** Each row as tall as its tallest card, from the top: the y of every row. */
function rowTops(cards: readonly PictureCard[], top: number): Map<number, number> {
  const heights = new Map<number, number>();
  for (const card of cards) heights.set(card.row, Math.max(heights.get(card.row) ?? 0, cardHeight(card)));
  const tops = new Map<number, number>();
  let y = top;
  for (const row of [...heights.keys()].sort((first, second) => first - second)) {
    tops.set(row, y);
    y += (heights.get(row) ?? 0) + ROW_GAP;
  }
  return tops;
}

/** The title and the format line under it, each wrapped to `limit`, and the height they take. */
function layoutHeader(
  model: SchedulePictureModel,
  measure: Measure,
  limit: number,
): { texts: TextItem[]; height: number } {
  const titles = wrapLine(measure, 'title', model.header.title, limit);
  const formats = wrapLine(
    measure,
    'formatLine',
    `${model.header.formatLine} · ${model.header.count}`,
    limit,
  );
  const texts: TextItem[] = [
    ...titles.map((text, line): TextItem => ({
      text,
      x: PADDING,
      y: PADDING + line * TITLE_LINE_HEIGHT + TITLE_LINE_HEIGHT / 2,
      font: 'title',
      color: 'title',
      align: 'left',
    })),
    ...formats.map((text, line): TextItem => ({
      text,
      x: PADDING,
      y: PADDING + titles.length * TITLE_LINE_HEIGHT + line * FORMAT_LINE_HEIGHT + FORMAT_LINE_HEIGHT / 2,
      font: 'formatLine',
      color: 'muted',
      align: 'left',
    })),
  ];
  return { texts, height: titles.length * TITLE_LINE_HEIGHT + formats.length * FORMAT_LINE_HEIGHT };
}

/** One column of the picture: the pooling block (first, when there is one) or a column of the bracket. */
interface PictureColumn {
  /** The bracket column, from 0; null for the pooling block. */
  bracket: number | null;
  width: number;
}

/** Each column as wide as its own widest text, at least `MIN_COLUMN_WIDTH`: the pooling block first. */
function columnsOf(model: SchedulePictureModel, measure: Measure): PictureColumn[] {
  const count = Math.max(...model.cards.map((card) => card.column), -1) + 1;
  const widthOfColumn = (needs: number[]) => Math.ceil(Math.max(MIN_COLUMN_WIDTH, ...needs));
  const columns: PictureColumn[] = model.pooling
    ? [{ bracket: null, width: widthOfColumn([poolingNeeds(model.pooling, measure)]) }]
    : [];
  for (let bracket = 0; bracket < count; bracket += 1) {
    const needs = model.cards
      .filter((card) => card.column === bracket)
      .map((card) => cardNeeds(card, measure));
    columns.push({ bracket, width: widthOfColumn(needs) });
  }
  return columns;
}

interface LaidLine {
  cards: LayoutCard[];
  pooling: LayoutPooling | null;
  /** The lowest edge of anything on the line. */
  bottom: number;
}

/** A line of columns from `top`: its columns side by side, with rows of its own cards only. */
function layoutLine(model: SchedulePictureModel, columns: readonly PictureColumn[], top: number): LaidLine {
  const inLine = model.cards.filter((card) => columns.some((column) => column.bracket === card.column));
  const tops = rowTops(inLine, top);
  const laid: LaidLine = { cards: [], pooling: null, bottom: top };
  let x = PADDING;
  for (const column of columns) {
    if (column.bracket === null && model.pooling) {
      laid.pooling = layoutPooling(model.pooling, x, top, column.width);
      laid.bottom = Math.max(laid.bottom, laid.pooling.box.y + laid.pooling.box.height);
    }
    for (const card of inLine.filter((candidate) => candidate.column === column.bracket)) {
      const placed = layoutCard(card, x, tops.get(card.row) ?? top, column.width);
      laid.cards.push(placed);
      laid.bottom = Math.max(laid.bottom, placed.box.y + placed.box.height);
    }
    x += column.width + COLUMN_GAP;
  }
  return laid;
}

/**
 * Where everything goes, for a picture that may be `available` wide. The title and the format line stand at the left,
 * one under the other. Each column is as wide as its own widest text (never cut), at least `MIN_COLUMN_WIDTH`. The
 * columns stay on one line unless that needs more than 15% of shrinking to fit `available`; then they continue on
 * further lines (`columnLines`), each with the rows of its own cards, 34 px under the line above. A card starts at the
 * top of its row, a row is as tall as its tallest card, and the pooling block, in the first column, does not push rows
 * down. The picture is as wide as its widest line.
 */
export function schedulePictureLayout(
  model: SchedulePictureModel,
  measure: Measure,
  available: number,
): PictureLayout {
  const columns = columnsOf(model, measure);
  const widths = columns.map((column) => column.width);
  const runs: ColumnRun[] = columnLines(widths, COLUMN_GAP, PADDING, available);
  const bodyWidth = Math.max(0, ...runs.map((run) => lineWidth(widths, COLUMN_GAP, PADDING, run)));
  const header = layoutHeader(model, measure, Math.max(available, bodyWidth) - 2 * PADDING);
  const headerWidth = Math.max(...header.texts.map((text) => measure(text.text, text.font)));

  let top = PADDING + header.height + HEADER_GAP;
  let pooling: LayoutPooling | null = null;
  const cards: LayoutCard[] = [];
  for (const run of runs) {
    const line = layoutLine(model, columns.slice(run.start, run.end), top);
    pooling = line.pooling ?? pooling;
    cards.push(...line.cards);
    top = line.bottom + LINE_GAP;
  }
  return {
    width: Math.ceil(Math.max(bodyWidth, 2 * PADDING + headerWidth)),
    height: top - LINE_GAP + PADDING,
    lineCount: runs.length,
    header: header.texts,
    pooling,
    cards,
  };
}
