import { bracketRoundLabels, roundGameCount } from '../../domain/tournament/bracket';
import { declaredSchedule } from '../../domain/tournament/declared-schedule';
import { roundExitGroups } from '../../domain/tournament/exit-groups';
import { POOLING_PHASE_WORDS } from '../../domain/tournament/formats';
import { groupExitIsTotal, groupExitShapeOf } from '../../domain/tournament/group-exit';
import { hasEntryRound } from '../../domain/tournament/rule-versions';
import { roundExitRule, type RoundExitRule } from '../../domain/tournament/room-exits';
import { destinationGroupResult } from '../../domain/tournament/room-row-result';
import type { TournamentState } from '../../domain/tournament/types';
import { groupExitLines } from '../tournament/components/exit-lines';
import { destinationLabel } from '../tournament/components/exit-text';
import { roundGamesText } from '../tournament/components/round-games-text';
import { toneOfResult } from './schedule-picture-bands';
import type { Route } from './schedule-picture-routes';
import { placesText } from './schedule-picture-text';
import type { PictureBlock, PicturePooling, PictureTone } from './schedule-picture-types';

type Labels = ReturnType<typeof bracketRoundLabels>;
type CutoffRule = Extract<RoundExitRule, { kind: 'standings-cutoff' }>;

/** The pooling block and the players it sends to the bracket, in the order of its destinations. */
export interface PoolingPicture {
  block: PicturePooling;
  routes: Route[];
}

/** What the places after the last pooling round read: the blocks and where they send players. */
interface Cut {
  blocks: PictureBlock[];
  routes: Route[];
}

/** Which rules make a round part of the pooling block. */
export function isPoolingRule(rule: RoundExitRule): boolean {
  return rule.kind === 'standings' || rule.kind === 'standings-cutoff' || rule.kind === 'all-advance';
}

const plain = (tone: PictureTone, text: string): PictureBlock => ({ tones: [tone], lines: [text] });

/** "Round 1", "Rounds 1–3", "Rounds 1, 3". */
function roundsText(numbers: readonly number[]): string {
  if (numbers.length === 1) return `Round ${numbers[0]}`;
  const contiguous = numbers.every((number, index) => index === 0 || number === numbers[index - 1] + 1);
  return `Rounds ${contiguous ? `${numbers[0]}–${numbers.at(-1)}` : numbers.join(', ')}`;
}

function gamesOf(state: TournamentState, index: number): string {
  const games = roundGameCount(state, index);
  return games ? roundGamesText(games) : '1 game';
}

function isCounted(state: TournamentState, index: number, rule: RoundExitRule): boolean {
  if (rule.kind === 'standings') return rule.counted;
  return rule.kind === 'standings-cutoff' && !state.rounds[index].excludeFromStandings;
}

/** "Every round counts", "Round 1 not counted", "Not counted" (a warm-up). */
function countedLine(
  state: TournamentState,
  indices: number[],
  rules: RoundExitRule[],
  labels: Labels,
): string {
  if (rules.every((rule) => rule.kind === 'all-advance')) return 'Not counted';
  const skipped = indices.filter((index, at) => !isCounted(state, index, rules[at]));
  if (skipped.length === 0) return 'Every round counts';
  return `${roundsText(skipped.map((index) => labels[index].roundNumber))} not counted`;
}

/** "Rounds 1–4 · 2 games each", "Round 3 · best of 3": a run of pooling rounds that are played the same way. */
function gamesLine(numbers: readonly number[], games: string): string {
  return `${roundsText(numbers)} · ${games}${numbers.length > 1 ? ' each' : ''}`;
}

/** One line per run of pooling rounds with the same games, in order. */
function gamesLines(declared: TournamentState, indices: number[], labels: Labels): string[] {
  const runs: { games: string; numbers: number[] }[] = [];
  for (const index of indices) {
    const games = gamesOf(declared, index);
    const number = labels[index].roundNumber;
    const last = runs.at(-1);
    if (last?.games === games) last.numbers.push(number);
    else runs.push({ games, numbers: [number] });
  }
  return runs.map((run) => gamesLine(run.numbers, run.games));
}

/** "3 groups" for a group stage whose groups exist; nothing before they are drawn. */
function groupsLines(state: TournamentState, first: number): string[] {
  const count = state.groups.length;
  if (!state.rounds[first].isGroupStage || count === 0) return [];
  return [`${count} ${count === 1 ? 'group' : 'groups'}`];
}

/** The lines of the block under its title: the rounds and their games, the groups, which rounds count. */
function plainLines(
  state: TournamentState,
  declared: TournamentState,
  indices: number[],
  rules: RoundExitRule[],
): string[] {
  const labels = bracketRoundLabels(state);
  return [
    ...gamesLines(declared, indices, labels),
    ...groupsLines(state, indices[0]),
    countedLine(state, indices, rules, labels),
  ];
}

/** The tone of a standings destination: the Bracket's exit colour of its group in the table's routes. */
function destinationTone(declared: TournamentState, lastIndex: number, destination: number): PictureTone {
  if (declared.rounds[destination]?.waterfallRanking) return 'neutral';
  const group = roundExitGroups(declared, lastIndex).get(destination) ?? 0;
  return toneOfResult(destinationGroupResult(group));
}

/** The runs of final standings of a Qual line, each with its destination. */
function bandedCut(
  state: TournamentState,
  declared: TournamentState,
  lastIndex: number,
  rule: CutoffRule,
  labels: Labels,
): Cut {
  const cut: Cut = { blocks: [], routes: [] };
  for (const band of rule.bands ?? []) {
    const places = placesText(band.from, band.to ?? 'last');
    if (band.destination === 'eliminated') {
      // A band that starts past the last player says nothing ("38th–last out" with 37 players).
      if (band.from <= state.players.length) cut.blocks.push(plain('red', `${places} out`));
      continue;
    }
    const tone = destinationTone(declared, lastIndex, band.destination);
    cut.blocks.push(plain(tone, `${places} → ${destinationLabel(band.destination, labels)}`));
    cut.routes.push({ to: band.destination, tone, count: (band.to ?? band.from) - band.from + 1 });
  }
  return cut;
}

/** The cut of the last standings round with no Qual line: the first so many go to the next round. */
function simpleCut(state: TournamentState, rule: CutoffRule, labels: Labels): Cut {
  const destination = destinationLabel(rule.destination, labels);
  const total = state.players.length;
  const goes = (count: number): Route[] => [{ to: rule.destination, tone: 'green', count }];
  if (rule.perGroup && groupExitIsTotal(state.cfg)) {
    const lines = groupExitLines(groupExitShapeOf(state), destination, 'green');
    // A place only some of whose units go on (dashed) is two-tone, green over red, like a lucky place.
    const tones = (tone: string | null): PictureTone[] =>
      tone === 'dashed' ? ['green', 'red'] : [tone === 'green' || tone === 'red' ? tone : 'neutral'];
    return {
      blocks: lines.map((line) => ({
        tones: tones(line.tone),
        lines: [`${line.places} ${line.where}`.trim()],
      })),
      routes: goes(rule.advancing),
    };
  }
  if (rule.perGroup) {
    const places = `${placesText(1, rule.advancing)} of each group`;
    return {
      blocks: [plain('green', `${places} → ${destination}`), plain('red', 'the others out')],
      routes: goes(rule.advancing * state.groups.length),
    };
  }
  if (rule.advancing <= 0 || rule.advancing >= total) {
    return { blocks: [plain('green', `Everyone → ${destination}`)], routes: goes(total) };
  }
  return {
    blocks: [
      plain('green', `${placesText(1, rule.advancing)} → ${destination}`),
      plain('red', `${placesText(rule.advancing + 1, 'last')} out`),
    ],
    routes: goes(rule.advancing),
  };
}

function cutAfter(
  state: TournamentState,
  declared: TournamentState,
  lastIndex: number,
  rule: RoundExitRule,
  labels: Labels,
): Cut {
  if (rule.kind === 'all-advance') {
    const to = lastIndex + 1;
    return {
      blocks: [plain('green', `Everyone → ${destinationLabel(to, labels)}`)],
      routes: [{ to, tone: 'green', count: state.players.length }],
    };
  }
  if (rule.kind !== 'standings-cutoff') return { blocks: [], routes: [] };
  return rule.bands ? bandedCut(state, declared, lastIndex, rule, labels) : simpleCut(state, rule, labels);
}

/**
 * The block of the rounds before the bracket, drawn before the first column: how they are played, which count, and
 * where the places of the last one go. `indices` are the pooling rounds of `state.rounds`, in order; null when there are none.
 */
export function poolingPicture(
  state: TournamentState,
  declared: TournamentState,
  indices: number[],
  rules: RoundExitRule[],
): PoolingPicture | null {
  if (indices.length === 0) return null;
  const last = indices.length - 1;
  const cut = cutAfter(state, declared, indices[last], rules[last], bracketRoundLabels(state));
  return {
    block: {
      title: hasEntryRound(state)
        ? 'Warm-up and entry round'
        : (POOLING_PHASE_WORDS[state.cfg.poolingPhase ?? 'none']?.list ?? 'Warm-up'),
      lines: plainLines(state, declared, indices, rules),
      afterLast: cut.blocks,
    },
    routes: cut.routes,
  };
}

/** The schedule as declared, split into the pooling rounds and the bracket's, each with its exit rule. */
export interface DeclaredSplit {
  declared: TournamentState;
  /** The rule of every round of `state.rounds`, by index. */
  rules: RoundExitRule[];
  pooling: number[];
  bracket: number[];
}

/** Reads the schedule as declared (never a drawn line-up) and tells the pooling rounds from the bracket's. */
export function splitDeclared(state: TournamentState): DeclaredSplit {
  const declared = declaredSchedule(state);
  const rules = state.rounds.map((_, index) => roundExitRule(declared, index));
  const indices = rules.map((_, index) => index);
  return {
    declared,
    rules,
    pooling: indices.filter((index) => isPoolingRule(rules[index])),
    bracket: indices.filter((index) => !isPoolingRule(rules[index])),
  };
}

/** The picture's pooling block of a split schedule; null without pooling rounds. */
export function poolingOfSplit(state: TournamentState, split: DeclaredSplit): PoolingPicture | null {
  return poolingPicture(
    state,
    split.declared,
    split.pooling,
    split.pooling.map((index) => split.rules[index]),
  );
}

/**
 * The block of the rounds before the bracket as the Bracket shows it before the first scores, with the index of the
 * last pooling round; null without pooling rounds. Read from the declared schedule, as the picture is.
 */
export function poolingBlockOf(
  state: TournamentState,
): { block: PicturePooling; lastRoundIndex: number } | null {
  const split = splitDeclared(state);
  const picture = poolingOfSplit(state, split);
  return picture ? { block: picture.block, lastRoundIndex: split.pooling[split.pooling.length - 1] } : null;
}
