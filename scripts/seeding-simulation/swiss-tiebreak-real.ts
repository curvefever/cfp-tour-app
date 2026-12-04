import { orderedQualificationTable } from '../../src/domain/tournament/advancement';
import { compareStandings } from '../../src/domain/tournament/standing-compare';
import type { TournamentStanding, TournamentState, TournamentTeam } from '../../src/domain/tournament/types';
import { unmarshalFromFirebase } from '../../src/features/sync/firebase-marshal';
import { normalizeLiveTournamentState } from '../../src/lib/persistence/live-state';
import { CANDIDATES, tiebreaksOf, type TiebreakResult, type UnitValues } from './swiss-tiebreaks';

/**
 * The real check: tournament 1795369383748 (3v3 Save your Buddy, a Swiss of 6 rounds), its stored state raw from
 * Firebase, read from a local path (never committed). Each candidate's order beside the organiser's tiers, as stored and
 * with the community's agreed point (🚜's round 1 bye a Win, 3 instead of 2).
 */

const TOURNAMENT_ID = '1795369383748';
const TRACTOR = '🚜';

/** Short name and the organiser's tier (2026-11-23), by team name. */
const TEAMS: Record<string, [string, string]> = {
  barca: ['barca', '1–3'],
  'Anti Champ Curse': ['ACC', '1–3'],
  SSMCTS: ['SSMCTS', '1–3'],
  "Waky's Angels": ["Waky's", '4'],
  'Keep Off The Creep': ['KOTC', '5–7'],
  [TRACTOR]: [TRACTOR, '5–7'],
  'Big Rusty Zombies': ['BRZ', '5–7'],
  'line game': ['line game', '8–9'],
  'The Tortoise And The Hares': ['Tortoise', '8–9'],
  'save your pudding': ['pudding', '10'],
  'Boozing the Blood of Beheaded Buddies': ['Boozing', '11–12'],
  'The holy trinity': ['holy trinity', '11–12'],
};

const teamNames = (state: TournamentState) =>
  new Map((state.players as TournamentTeam[]).map((team) => [team.teamId, team.teamName]));

/** 🚜's round 1 bye counted as a Win: one point more on its total and on that round, the standings sorted again. */
function withTractorPoint(ordered: TournamentStanding[], tractor: string): TournamentStanding[] {
  const adjusted = ordered.map((standing) =>
    standing.name !== tractor
      ? standing
      : {
          ...standing,
          totalFP: (standing.totalFP ?? 0) + 1,
          rounds: standing.rounds?.map((round) =>
            round.roundIndex === 0 && round.bye ? { ...round, points: round.points + 1 } : round,
          ),
        },
  );
  return [...adjusted].sort(compareStandings);
}

const shown = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(3));

function valuesTable(result: TiebreakResult, label: (unit: string) => string): string[] {
  const rows = result.units.map((unit: UnitValues) => {
    const real = unit.rounds.filter((round) => round.opponent !== null).length;
    const values = CANDIDATES.map((candidate) => shown(unit.values[candidate]));
    return `| ${label(unit.name)} | ${unit.points} | ${real}/${unit.rounds.length - real} | ${values.join(' | ')} |`;
  });
  return [
    `| team (tier) | points | real/unplayed | ${CANDIDATES.join(' | ')} |`,
    `|---|---|---|${'---|'.repeat(CANDIDATES.length)}`,
    ...rows,
  ];
}

function ordersTable(result: TiebreakResult, label: (unit: string) => string): string[] {
  const points = new Map(result.units.map((unit) => [unit.name, unit.points]));
  const rows = result.orders.RS.map((_, place) => {
    const cells = CANDIDATES.map((candidate) => label(result.orders[candidate][place]));
    return `| ${place + 1} | ${points.get(result.orders.RS[place])} | ${cells.join(' | ')} |`;
  });
  return [
    `| place | points (RS) | ${CANDIDATES.join(' | ')} |`,
    `|---|---|${'---|'.repeat(CANDIDATES.length)}`,
    ...rows,
  ];
}

export function printRealTournament(raw: unknown): void {
  const state = normalizeLiveTournamentState(unmarshalFromFirebase(raw), {
    tournamentId: () => TOURNAMENT_ID,
  });
  const names = teamNames(state);
  const label = (unit: string) => {
    const [short, tier] = TEAMS[names.get(unit) ?? ''] ?? [names.get(unit) ?? unit, '?'];
    return `${short} (${tier})`;
  };
  const tractor = [...names].find(([, name]) => name === TRACTOR)?.[0] ?? '';
  const stored = orderedQualificationTable(state).ordered;
  const variants: Array<[string, TournamentStanding[]]> = [
    ['as stored', stored],
    [`with the agreed point (${TRACTOR}'s round 1 bye a Win)`, withTractorPoint(stored, tractor)],
  ];
  for (const [title, ordered] of variants) {
    const result = tiebreaksOf(state, ordered);
    console.log(`\n### Tournament ${TOURNAMENT_ID}, ${title}\n`);
    console.log(ordersTable(result, label).join('\n'));
    console.log('');
    console.log(valuesTable(result, label).join('\n'));
  }
}
