import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { usesFairCut } from '../fair-cut';
import { SCHEDULE_LOGIC_WORDS } from '../formats';
import { retiredLogicRefusal } from '../retired-brackets';
import { advanceTournamentRound } from '../transitions';
import type { TournamentState } from '../types';
import { loadStored } from './old-tournaments-pins';
import { buildState, scoreCurrentRound, settleFairCutTies, type SweepConfig } from './play-through';
import { QUAL_GRAPH } from './qual-waterfall';

/**
 * Every lucky spot is the fair cut's: no round outside `usesFairCut` carries `luckyCount > 0`, in any format the
 * generator writes, at awkward counts, from generation to the Final, nor in the stored tournaments. This is what lets
 * the advance drop the equal split (`docs/rules.md`, "Lucky losers").
 */

const COUNTS = [31, 37, 43, 53];
/** Every schedule logic that can still be generated. */
const SCHEDULES = (Object.keys(SCHEDULE_LOGIC_WORDS) as Array<keyof typeof SCHEDULE_LOGIC_WORDS>).filter(
  (logic) => retiredLogicRefusal(logic) === null,
);
const POOLINGS = ['none', 'qual-table', 'swiss', 'group-stage'] as const;
const FORMATS = [
  { gameFormat: 'ffa-individual', teams: false },
  { gameFormat: 'individual-1v1', teams: false },
  { gameFormat: 'team-2v2v2v2', teams: true },
] as const;

function configs(): SweepConfig[] {
  const list: SweepConfig[] = [];
  for (const { gameFormat, teams } of FORMATS) {
    for (const scheduleLogic of SCHEDULES) {
      for (const poolingPhase of POOLINGS) {
        for (const count of COUNTS) {
          list.push({
            label: `${gameFormat} ${count} ${scheduleLogic} ${poolingPhase}`,
            count,
            teams,
            setup: {
              gameFormat,
              scheduleLogic,
              poolingPhase,
              qualAdv: '',
              ...(scheduleLogic === 'waterfall-bracket' ? { waterfallGraph: QUAL_GRAPH } : {}),
            },
          });
        }
      }
    }
  }
  return list;
}

/** The rounds of the state that carry lucky spots outside the fair cut. */
function luckyOutsideFairCut(state: TournamentState, label: string): string[] {
  return state.rounds.flatMap((round, index) =>
    round.luckyCount > 0 && !usesFairCut(state, index)
      ? [`${label}: round ${index} (round ${round.roundNum}) luckyCount ${round.luckyCount}`]
      : [],
  );
}

/** How many rounds of the state carry lucky spots inside the fair cut: the sweep must meet some. */
function luckyInsideFairCut(state: TournamentState): number {
  return state.rounds.filter((round, index) => round.luckyCount > 0 && usesFairCut(state, index)).length;
}

/** Checks the state at generation and after every Next Round, every room scored with distinct values. */
function luckyOutsideFairCutInPlay(
  start: TournamentState,
  config: SweepConfig,
): { found: string[]; inside: number } {
  const found: string[] = [];
  let inside = 0;
  let state = start;
  for (let guard = 0; guard < 40; guard += 1) {
    found.push(...luckyOutsideFairCut(state, `${config.label} at round ${state.curRound}`));
    inside += luckyInsideFairCut(state);
    if (state.rounds[state.curRound]?.isFinal) break;
    const result = advanceTournamentRound(settleFairCutTies(scoreCurrentRound(state, config.teams ? 2 : 0)));
    if (result.status !== 'advanced') break;
    state = result.state;
  }
  return { found, inside };
}

describe('no round outside the fair cut has lucky spots', () => {
  it('in every format the generator writes, at 31, 37, 43 and 53, through to the Final', () => {
    const found: string[] = [];
    let inside = 0;
    const generatedSchedules = new Set<string>();
    for (const config of configs()) {
      const state = buildState(config);
      if (!state) continue;
      generatedSchedules.add(config.setup?.scheduleLogic ?? '');
      const played = luckyOutsideFairCutInPlay(state, config);
      found.push(...played.found);
      inside += played.inside;
    }
    expect(found).toEqual([]);
    expect(inside).toBeGreaterThan(0);
    // Every bracket the generator offers was generated in some format, so the sweep is not vacuous.
    expect([...generatedSchedules].sort()).toEqual([...SCHEDULES].sort());
  }, 60_000);

  it.each(['1792339397443', '1792489989400', '1793555835749'])('in the stored tournament %s', (id) => {
    const stored: unknown = JSON.parse(
      readFileSync(new URL(`./old-tournaments/${id}.json`, import.meta.url), 'utf8'),
    );
    expect(luckyOutsideFairCut(loadStored(stored), id)).toEqual([]);
  });
});
