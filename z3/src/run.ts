/**
 * Runs a list of solver questions and returns one answer for each, whatever happens.
 *
 * worker mode: a worker thread asks the questions. If one ignores its own timeout, the watchdog
 * ends the thread and reports TIMEOUT for that question alone, then carries on with the next.
 * inline mode: used by tests. No watchdog, so only for questions known to finish.
 */
import { Worker } from 'node:worker_threads';
import { createAsker, DEFAULT_ASKER, type AskerOptions } from './asker';
import type { QueryResult, SmtQuery } from '../../src/solver/spec';

export interface RunOptions extends Partial<AskerOptions> { mode?: 'worker' | 'inline'; workerUrl?: URL; graceMs?: number; watchdogMs?: number; onProgress?: (done: number, total: number) => void }

export async function runQueries(queries: SmtQuery[], options: RunOptions = {}): Promise<QueryResult[]> {
  const asker: AskerOptions = { ...DEFAULT_ASKER, ...options }; const results: QueryResult[] = new Array(queries.length);
  if ((options.mode ?? 'worker') === 'inline') {
    const ask = await createAsker(asker);
    for (const [index, query] of queries.entries()) { results[index] = await ask(query); options.onProgress?.(index + 1, queries.length); }
    return results;
  }
  if (!options.workerUrl) throw new Error('Worker mode needs the worker file.');
  const grace = options.graceMs ?? 3000; let next = 0; let finished = 0;
  while (next < queries.length) {
    const batch = queries.slice(next).map((query, offset) => ({ ...query, index: next + offset }));
    const worker = new Worker(options.workerUrl, { workerData: { queries: batch, options: { timeoutMs: asker.timeoutMs, rlimit: asker.rlimit, memoryMB: asker.memoryMB } } });
    await new Promise<void>((resolve) => {
      let current = -1; let timer: NodeJS.Timeout | undefined; let started = 0; let settled = false;
      const settle = () => { if (settled) return; settled = true; clearTimeout(timer); resolve(); };
      const fail = (status: 'TIMEOUT' | 'ERROR', reason: string) => {
        if (current >= 0 && !results[current]) { results[current] = { status, reason, ms: Math.round(performance.now() - started) }; finished += 1; options.onProgress?.(finished, queries.length); next = current + 1; }
        else next = Math.max(next, current + 1);
        void worker.terminate().then(settle);
      };
      worker.on('message', (message: { started?: number; done?: boolean; index?: number; result?: QueryResult }) => {
        if (message.started !== undefined) {
          current = message.started; started = performance.now(); clearTimeout(timer);
          // The solver has its own timeout. This one is the last resort.
          const limit = options.watchdogMs ?? asker.timeoutMs + grace;
          timer = setTimeout(() => fail('TIMEOUT', `The solver did not stop within ${limit / 1000} seconds and was ended.`), limit);
        } else if (message.index !== undefined && message.result) {
          clearTimeout(timer); results[message.index] = message.result; finished += 1; options.onProgress?.(finished, queries.length); next = message.index + 1;
        } else if (message.done) { next = queries.length; void worker.terminate().then(settle); }
      });
      worker.on('error', (error: unknown) => fail('ERROR', String((error as Error)?.message ?? error).slice(0, 300)));
      worker.on('exit', () => { if (!settled) fail('ERROR', 'The solver thread ended unexpectedly.'); });
    });
  }
  return results;
}
