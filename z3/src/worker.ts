/**
 * Runs solver questions one at a time inside a worker thread, so that the main thread can stop
 * a question that ignores its own timeout.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { createAsker } from './asker';
import type { SmtQuery } from '../../src/solver/spec';

const { queries, options } = workerData as { queries: Array<SmtQuery & { index: number }>; options: { timeoutMs: number; rlimit: number; memoryMB: number } };
const ask = await createAsker(options);
for (const query of queries) {
  parentPort!.postMessage({ started: query.index });
  parentPort!.postMessage({ index: query.index, result: await ask(query) });
}
parentPort!.postMessage({ done: true });
