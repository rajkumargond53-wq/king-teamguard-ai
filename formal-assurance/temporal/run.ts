/**
 * Runs every temporal check and prints one JSON report.
 *
 *   node --experimental-transform-types --import ./loader.mjs run.ts [--depth N] [--mutation-depth M]
 *
 * Everything here runs under Node during verification. Nothing in this directory
 * is bundled into the Forge app, and nothing touches Jira or Forge storage.
 */
import { LIFECYCLE } from '../../src/governance/temporal.ts';
import { decisionMachine, explore, planMachine, type ExplorationResult } from './explore.ts';
import { runMutations } from './mutate.ts';
import { PROPERTIES, runAllProperties, runRandomReference, runTableMutants } from './properties.ts';
import { buildSystem } from './system.ts';

const arg = (name: string, fallback: number) => { const at = process.argv.indexOf(name); return at > 0 ? Number(process.argv[at + 1]) : fallback; };
const depth = arg('--depth', 7);
const mutationDepth = arg('--mutation-depth', 6);
const src = new URL('../../src', import.meta.url).pathname;
const timing: Record<string, number> = {};
const time = async <T>(name: string, work: () => Promise<T> | T): Promise<T> => { const t = performance.now(); const r = await work(); timing[name] = Math.round(performance.now() - t); return r; };

const machines = [['decision-single', () => decisionMachine(src, false)], ['decision-dual', () => decisionMachine(src, true)], ['decision-multi', () => decisionMachine(src, false, true)], ['plan-single', () => planMachine(src, false)], ['plan-dual', () => planMachine(src, true)]] as const;
const explorations: Array<Omit<ExplorationResult, 'milliseconds' | 'observed'> & { id: string }> = [];
const observed: Array<{ family: 'decision' | 'plan'; required: 1 | 2; rows: ExplorationResult['observed'] }> = [];
for (const [id, make] of machines) {
  const result = await time(`explore:${id}`, async () => explore(await make(), { depth, maxStates: 40000 }));
  const { milliseconds, observed: rows, ...rest } = result;
  explorations.push({ id, ...rest });
  observed.push({ family: id.startsWith('plan') ? 'plan' : 'decision', required: id.endsWith('dual') ? 2 : 1, rows });
}

// The abstraction must over-approximate the real services: every real step is an abstract step.
const unmatched: string[] = []; const seenEvents = new Set<string>(); let realSteps = 0;
for (const { family, required, rows } of observed) {
  const system = buildSystem({ family, required });
  for (const [from, event, to] of rows) {
    realSteps++;
    const [status, rollback, approvals, window] = from.split('|'); const [status2, rollback2, approvals2, window2] = to.split('|');
    const parent = { status, rollback: rollback as any, approvals: Number(approvals), late: window === 'late', last: 'x', prev: 'x' };
    // One service call can append several events (execute writes an intent and a result), so follow the whole sequence.
    let frontier = [parent];
    if (event === '-') frontier = [parent, ...system.succ(parent).filter((t) => ['IDLE', 'TICK'].includes(t.last))];
    else for (const name of event.split('+')) frontier = frontier.slice(event === '-' ? 0 : 0).flatMap((state) => system.succ(state).filter((t) => t.last === name)).slice(0);
    const ok = frontier.some((t) => t.status === status2 && t.rollback === rollback2 && t.approvals === Number(approvals2) && t.late === (window2 === 'late'));
    if (event !== '-') for (const e of event.split('+')) seenEvents.add(`${family}:${e}`);
    if (!ok) unmatched.push(`${family}/${required}: ${from} -[${event}]-> ${to}`);
  }
}
const tableEvents = LIFECYCLE.map((row) => `${row.family}:${row.event}`);
const mutations = await time('mutations', () => runMutations(src, mutationDepth));
const properties = await time('buchi', () => runAllProperties());
const tableMutants = runTableMutants();
const random = await time('random-reference', () => runRandomReference(3000));

const report = {
  schemaVersion: 'king-temporal-run-1',
  bounds: { explorationDepth: depth, mutationDepth, maxStatesPerWorkflow: 40000, actors: ['proposer', 'a', 'b'], clockReadings: 3 },
  explorations,
  simulation: { realSteps, distinctObserved: observed.reduce((n, o) => n + o.rows.length, 0), unmatched, tableEventsObserved: tableEvents.filter((e) => seenEvents.has(e)).length, tableEvents: tableEvents.length, tableEventsNotObserved: tableEvents.filter((e) => !seenEvents.has(e)) },
  propertyList: PROPERTIES.map(({ id, name, kind, statement, families, guards }) => ({ id, name, kind, statement, families, guards })),
  properties,
  tableMutants,
  mutations: mutations.map(({ counterexample, ...rest }) => ({ ...rest, counterexample })),
  randomReference: random,
  timing,
};
console.log(JSON.stringify(report));
