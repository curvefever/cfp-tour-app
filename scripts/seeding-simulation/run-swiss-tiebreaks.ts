import { runChecks } from './swiss-tiebreak-checks';

/**
 * The Swiss tie-break study (E2, "The Swiss tie-break compared"). Report only: nothing in `src/` changes.
 *   the checks (a hand-built Swiss, then the real tournament's tables from its stored state, never committed):
 *     pnpm exec tsx scripts/seeding-simulation/run-swiss-tiebreaks.ts --check <state.json>
 * Not part of `pnpm test`.
 */

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

function main(args: string[]): void {
  const check = option(args, '--check');
  if (check) return runChecks(check);
  throw new Error('usage: run-swiss-tiebreaks.ts --check <state.json>');
}

main(process.argv.slice(2));
