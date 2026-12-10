import { orderedQualificationTable } from '../../src/domain/tournament/advancement';
import { compareStandings } from '../../src/domain/tournament/standing-compare';
import type { TournamentStanding, TournamentState, TournamentTeam } from '../../src/domain/tournament/types';
import { cutsOf, groupTables } from './swiss-tiebreak-groups';
import { unmarshalFromFirebase } from '../../src/features/sync/firebase-marshal';
import { normalizeLiveTournamentState } from '../../src/lib/persistence/live-state';
import {
  CANDIDATES,
  SCALARS,
  tiebreaksOf,
  type Candidate,
  type TiebreakResult,
  type UnitValues,
} from './swiss-tiebreaks';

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
    const values = SCALARS.map((candidate) => shown(unit.values[candidate]));
    return `| ${label(unit.name)} | ${unit.points} | ${real}/${unit.rounds.length - real} | ${values.join(' | ')} |`;
  });
  return [
    `| team (tier) | points | real/unplayed | ${SCALARS.join(' | ')} |`,
    `|---|---|---|${'---|'.repeat(SCALARS.length)}`,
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

/**
 * The audit's findings with the agreed point (`HANDOFF_LOG.md`, "Audit of the first Swiss on production"), as pairs
 * level on points: each candidate listed puts the first team above the second. On 9 points the three did not all meet,
 * so head to head keeps room share's order though pudding beat line game.
 */
const AUDIT_CLAIMS: Array<[Candidate[], string, string]> = [
  [['RS'], TRACTOR, "Waky's Angels"],
  [['BH', 'BH-C1', 'BH-M', 'SB', 'OMW'], "Waky's Angels", TRACTOR],
  [['RS', 'TODAY'], 'Big Rusty Zombies', 'line game'],
  [['RS', 'TODAY'], 'line game', 'save your pudding'],
  [['BH', 'SB'], 'line game', 'Big Rusty Zombies'],
  [['RS'], 'Anti Champ Curse', 'barca'],
  [['SB', 'OMW', 'TODAY'], 'barca', 'Anti Champ Curse'],
];

/** The claims that do not hold, by team names. */
function auditFailures(result: TiebreakResult, idOf: (name: string) => string): string[] {
  const points = new Map(result.units.map((unit) => [unit.name, unit.points]));
  return AUDIT_CLAIMS.flatMap(([candidates, higher, lower]) => {
    const [first, second] = [idOf(higher), idOf(lower)];
    if (points.get(first) === undefined || points.get(first) !== points.get(second)) {
      return [`${higher} and ${lower} are not level on points`];
    }
    return candidates
      .filter((candidate) => {
        const order = result.orders[candidate];
        return order.indexOf(first) > order.indexOf(second);
      })
      .map((candidate) => `${candidate} puts ${lower} above ${higher}`);
  });
}

/**
 * Both tables as markdown lines, and the claims of the audit that fail with the agreed point. `raw` is the stored
 * state raw from Firebase.
 */
export function realTournamentTables(raw: unknown): { lines: string[]; failures: string[] } {
  const state = normalizeLiveTournamentState(unmarshalFromFirebase(raw), {
    tournamentId: () => TOURNAMENT_ID,
  });
  const names = teamNames(state);
  const idOf = (name: string) => [...names].find(([, teamName]) => teamName === name)?.[0] ?? name;
  const label = (unit: string) => {
    const [short, tier] = TEAMS[names.get(unit) ?? ''] ?? [names.get(unit) ?? unit, '?'];
    return `${short} (${tier})`;
  };
  const stored = orderedQualificationTable(state).ordered;
  const variants: Array<[string, TournamentStanding[]]> = [
    ['as stored', stored],
    [`with the agreed point (${TRACTOR}'s round 1 bye a Win)`, withTractorPoint(stored, idOf(TRACTOR))],
  ];
  const lines: string[] = [];
  const results = variants.map(([title, ordered]) => {
    const result = tiebreaksOf(state, ordered);
    lines.push(`### Tournament ${TOURNAMENT_ID}, ${title}`, '', ...ordersTable(result, label), '');
    lines.push(...valuesTable(result, label), '');
    lines.push('#### Tied groups', '', ...groupTables(result, cutsOf(state), label));
    return result;
  });
  return { lines, failures: auditFailures(results[1], idOf) };
}

/** Prints both tables and fails unless the audit's findings hold with the agreed point. */
export function checkRealTournament(raw: unknown): void {
  const { lines, failures } = realTournamentTables(raw);
  console.log(`\n${lines.join('\n')}`);
  if (failures.length) throw new Error(`real check failed (with the point):\n  ${failures.join('\n  ')}`);
  console.log(`Real check: the audit's ${AUDIT_CLAIMS.length} findings with the agreed point hold.`);
}

const PROD_ID = '1796907604309';

/**
 * The prod test run ${PROD_ID} (2v2 One score per team, a Swiss of 4, match results, pointsVersion 6): its tied groups. A
 * team withdrawn (t17, removed in round 3 before it played a match) is left out, as E2 left out its removed units.
 */
export function prodRunTables(raw: unknown): string[] {
  const state = normalizeLiveTournamentState(unmarshalFromFirebase(raw), { tournamentId: () => PROD_ID });
  const names = teamNames(state);
  const label = (unit: string) => names.get(unit) ?? unit;
  const withdrawn = new Set((state.withdrawnUnits ?? []).map((entry) => entry.name));
  const ordered = orderedQualificationTable(state).ordered.filter(
    (standing) => !withdrawn.has(standing.name),
  );
  const result = tiebreaksOf(state, ordered);
  return [
    `### Tournament ${PROD_ID}, as stored (Swiss rounds only, withdrawn teams left out)`,
    '',
    ...ordersTable(result, label),
    '',
    ...valuesTable(result, label),
    '',
    '#### Tied groups',
    '',
    ...groupTables(result, cutsOf(state), label),
  ];
}
