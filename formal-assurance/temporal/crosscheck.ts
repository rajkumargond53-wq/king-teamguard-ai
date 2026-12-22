// Independent check of the state-merging search: enumerate every action word with no merging
// and compare the set of distinct states with the merged breadth-first search.
import { decisionMachine, explore, planMachine } from './explore.ts';

const src = new URL('../../src', import.meta.url).pathname;
const depth = Number(process.argv[2] ?? 4);
const cases: Array<[string, () => Promise<any>]> = [
  ['decision-single', () => decisionMachine(src, false)], ['decision-dual', () => decisionMachine(src, true)],
  ['decision-multi', () => decisionMachine(src, false, true)], ['plan-single', () => planMachine(src, false)], ['plan-dual', () => planMachine(src, true)],
];
const out: Array<Record<string, unknown>> = [];
for (const [id, make] of cases) {
  const machine = await make();
  const names: string[] = machine.steps.map((s: any) => s.name);
  const states = new Set<string>(); let words = 0; let failure: string | null = null;
  const walk = async (prefix: string[]) => {
    const world = await machine.make();
    for (const name of prefix) await machine.steps.find((s: any) => s.name === name).run(world);
    states.add(machine.fingerprint(world)); words++;
    const bad = prefix.length ? machine.check(world, prefix[prefix.length - 1]) : null;
    if (bad && !failure) failure = `${bad.invariant} after ${prefix.join(' > ')}`;
    if (prefix.length < depth) for (const name of names) await walk([...prefix, name]);
  };
  await walk([]);
  const merged = await explore(await make(), { depth, maxStates: 100000 });
  out.push({ id, depth, words, bruteForceStates: states.size, mergedStates: merged.states, same: states.size === merged.states, bruteForceFailure: failure, mergedFailure: merged.counterexample?.invariant ?? null });
}
console.log(JSON.stringify(out, null, 1));
