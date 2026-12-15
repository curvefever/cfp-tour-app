import { afterEach } from 'vitest';

/**
 * Gives the worker's event loop a turn after every test. A file of many synchronous tests otherwise keeps it busy from
 * its first test to its last, and Vitest's report to the main process (`onTaskUpdate`) times out after 60 seconds: every
 * test passes, but the run ends with an unhandled error and exit code 1.
 */
afterEach(() => new Promise<void>((resolve) => setImmediate(resolve)));
