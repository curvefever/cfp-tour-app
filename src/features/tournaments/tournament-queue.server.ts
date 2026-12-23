/**
 * Runs the server's writes of one tournament one after the other, so that what one of them read is still what is
 * stored when it writes. In memory: it covers one server process, which is what each site runs.
 */

/** Per tournament path, the end of its last queued run. */
const tails = new Map<string, Promise<void>>();

/** `run`, once every run queued before it for this tournament has ended, however it ended. */
export function inTournamentOrder<T>(tournamentPath: string, run: () => Promise<T>): Promise<T> {
  const result = (tails.get(tournamentPath) ?? Promise.resolve()).then(run);
  const forget = () => {
    if (tails.get(tournamentPath) === tail) tails.delete(tournamentPath);
  };
  const tail: Promise<void> = result.then(forget, forget);
  tails.set(tournamentPath, tail);
  return result;
}
