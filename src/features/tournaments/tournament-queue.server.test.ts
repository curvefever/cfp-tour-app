import { describe, expect, it } from 'vitest';
import { inTournamentOrder } from './tournament-queue.server';

/** A run that writes down when it starts and ends, and ends when the test says so. */
function heldRun(log: string[], name: string) {
  let end!: (error?: Error) => void;
  const ended = new Promise<string>((resolve, reject) => {
    end = (error) => (error ? reject(error) : resolve(name));
  });
  const run = () => {
    log.push(`${name} starts`);
    return ended.finally(() => log.push(`${name} ends`));
  };
  return { run, end };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('inTournamentOrder', () => {
  it('runs the calls of one tournament one after the other, also after a failed one', async () => {
    const log: string[] = [];
    const [first, second] = [heldRun(log, 'first'), heldRun(log, 'second')];
    const failed = inTournamentOrder('cup', first.run);
    const next = inTournamentOrder('cup', second.run);
    await settled();
    expect(log).toEqual(['first starts']);

    first.end(new Error('offline'));
    await expect(failed).rejects.toThrow('offline');
    second.end();
    await expect(next).resolves.toBe('second');
    expect(log).toEqual(['first starts', 'first ends', 'second starts', 'second ends']);
  });

  it('does not make one tournament wait for another', async () => {
    const log: string[] = [];
    const [first, second] = [heldRun(log, 'first'), heldRun(log, 'second')];
    const runs = [inTournamentOrder('cup', first.run), inTournamentOrder('other-cup', second.run)];
    await settled();
    expect(log).toEqual(['first starts', 'second starts']);
    first.end();
    second.end();
    await Promise.all(runs);
  });
});
