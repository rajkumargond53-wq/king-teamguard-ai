/**
 * Büchi automata and a model checker for infinite traces.
 *
 * A system is a finite Kripke structure: states, initial states, a successor
 * function and a set of atomic propositions per state. A property is given by a
 * Büchi automaton for its NEGATION. The property holds when no fair infinite run of
 * the system is accepted by that automaton. Emptiness is decided on the product
 * graph by strongly connected components, and a failure is returned as a lasso: a
 * finite prefix followed by a cycle that repeats forever.
 *
 * Fairness is explicit. A run is fair only if it visits every fairness set
 * infinitely often (generalized Büchi acceptance). Nothing is assumed silently.
 * Result "holds" means: no fair run of THIS finite model violates the property.
 * It is a statement about the model, not about Forge, Jira or real time.
 */
export type Props = ReadonlySet<string>;
export interface Kripke<S> { init: S[]; succ: (state: S) => S[]; key: (state: S) => string; label: (state: S) => Props }
export interface Edge { from: string; to: string; when: (labels: Props) => boolean; text: string }
export interface Buchi { name: string; states: string[]; init: string[]; accepting: string[]; edges: Edge[] }
export interface Fairness<S> { name: string; /** What the assumption says in plain words. */ assumption: string; holds: (state: S) => boolean }
export interface Lasso<S> { prefix: S[]; cycle: S[] }
export interface CheckResult<S> { holds: boolean; productStates: number; productEdges: number; lasso: Lasso<S> | null }

interface Graph<S> { nodes: Array<{ s: S; q: string }>; index: Map<string, number>; out: number[][]; init: number[] }

/** The product of the system and the property automaton. */
function product<S>(system: Kripke<S>, automaton: Buchi): Graph<S> {
  const nodes: Graph<S>['nodes'] = []; const index = new Map<string, number>(); const out: number[][] = []; const init: number[] = [];
  const id = (s: S, q: string) => {
    const key = system.key(s) + '||' + q;
    let at = index.get(key);
    if (at === undefined) { at = nodes.length; index.set(key, at); nodes.push({ s, q }); out.push([]); }
    return at;
  };
  const queue: number[] = [];
  for (const s of system.init) for (const q of automaton.init) { const n = id(s, q); if (!init.includes(n)) { init.push(n); queue.push(n); } }
  const done = new Set<number>();
  while (queue.length) {
    const n = queue.shift()!;
    if (done.has(n)) continue; done.add(n);
    const { s, q } = nodes[n];
    const labels = system.label(s);
    const nextQ = automaton.edges.filter((e) => e.from === q && e.when(labels)).map((e) => e.to);
    for (const s2 of system.succ(s)) for (const q2 of new Set(nextQ)) {
      const m = id(s2, q2);
      if (!out[n].includes(m)) out[n].push(m);
      if (!done.has(m)) queue.push(m);
    }
  }
  return { nodes, index, out, init };
}

/** Iterative Tarjan. Returns the component number of each node. */
function components(out: number[][]): { comp: number[]; count: number } {
  const n = out.length; const index = new Array(n).fill(-1); const low = new Array(n).fill(0); const onStack = new Array(n).fill(false); const comp = new Array(n).fill(-1);
  const stack: number[] = []; let counter = 0; let count = 0;
  for (let root = 0; root < n; root++) {
    if (index[root] !== -1) continue;
    const work: Array<[number, number]> = [[root, 0]];
    index[root] = low[root] = counter++; stack.push(root); onStack[root] = true;
    while (work.length) {
      const frame = work[work.length - 1]; const [v, i] = frame;
      if (i < out[v].length) {
        frame[1]++;
        const w = out[v][i];
        if (index[w] === -1) { index[w] = low[w] = counter++; stack.push(w); onStack[w] = true; work.push([w, 0]); }
        else if (onStack[w]) low[v] = Math.min(low[v], index[w]);
      } else {
        if (low[v] === index[v]) { let w: number; do { w = stack.pop()!; onStack[w] = false; comp[w] = count; } while (w !== v); count++; }
        work.pop();
        if (work.length) { const parent = work[work.length - 1][0]; low[parent] = Math.min(low[parent], low[v]); }
      }
    }
  }
  return { comp, count };
}

const bfs = (out: number[][], from: number[], allowed: (n: number) => boolean, goal: (n: number) => boolean): number[] | null => {
  const parent = new Map<number, number>(); const queue = [...from]; for (const f of from) parent.set(f, -1);
  while (queue.length) {
    const v = queue.shift()!;
    if (goal(v)) { const path = [v]; let at = v; while (parent.get(at)! !== -1) { at = parent.get(at)!; path.unshift(at); } return path; }
    for (const w of out[v]) if (!parent.has(w) && allowed(w)) { parent.set(w, v); queue.push(w); }
  }
  return null;
};

export function checkProperty<S>(system: Kripke<S>, negation: Buchi, fairness: Fairness<S>[] = []): CheckResult<S> {
  const g = product(system, negation);
  const accepting = new Set(negation.accepting);
  const sets: Array<(n: number) => boolean> = [(n) => accepting.has(g.nodes[n].q), ...fairness.map((f) => (n: number) => f.holds(g.nodes[n].s))];
  const edges = g.out.reduce((sum, list) => sum + list.length, 0);
  const reach = bfsAll(g.out, g.init);
  const { comp, count } = components(g.out);
  const members: number[][] = Array.from({ length: count }, () => []);
  g.out.forEach((_, n) => { if (reach.has(n)) members[comp[n]].push(n); });
  for (let c = 0; c < count; c++) {
    const nodes = members[c];
    if (!nodes.length) continue;
    const nontrivial = nodes.length > 1 || g.out[nodes[0]].includes(nodes[0]);
    if (!nontrivial || !sets.every((has) => nodes.some(has))) continue;
    const inside = (n: number) => comp[n] === c;
    const entry = bfs(g.out, g.init, () => true, (n) => n === nodes[0])!;
    // Walk the cycle through one member of every acceptance set, then back to the start.
    let cycle: number[] = [nodes[0]]; let at = nodes[0];
    for (const has of sets) {
      if (has(at)) continue;
      const leg = bfs(g.out, [at], inside, has)!; cycle = cycle.concat(leg.slice(1)); at = leg[leg.length - 1];
    }
    const back = bfs(g.out.map((list) => list.filter(inside)), g.out[at].filter(inside), inside, (n) => n === nodes[0]);
    cycle = cycle.concat((back ?? []).slice(0, -1));
    return { holds: false, productStates: g.nodes.length, productEdges: edges, lasso: { prefix: entry.slice(0, -1).map((n) => g.nodes[n].s), cycle: cycle.map((n) => g.nodes[n].s) } };
  }
  return { holds: true, productStates: g.nodes.length, productEdges: edges, lasso: null };
}

function bfsAll(out: number[][], from: number[]): Set<number> {
  const seen = new Set(from); const queue = [...from];
  while (queue.length) { const v = queue.shift()!; for (const w of out[v]) if (!seen.has(w)) { seen.add(w); queue.push(w); } }
  return seen;
}

/**
 * Reference decision procedure. It shares no code with checkProperty: it builds the
 * transitive closure of the product graph and asks whether some reachable node lies
 * on a cycle that meets every acceptance set.
 */
export function emptinessByClosure<S>(system: Kripke<S>, negation: Buchi, fairness: Fairness<S>[] = []): boolean {
  const g = product(system, negation); const n = g.nodes.length;
  const reach = Array.from({ length: n }, (_, i) => { const row = new Uint8Array(n); for (const j of g.out[i]) row[j] = 1; return row; });
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) if (reach[i][k]) for (let j = 0; j < n; j++) if (reach[k][j]) reach[i][j] = 1;
  const accepting = new Set(negation.accepting);
  const sets: Array<(i: number) => boolean> = [(i) => accepting.has(g.nodes[i].q), ...fairness.map((f) => (i: number) => f.holds(g.nodes[i].s))];
  const fromInit = (i: number) => g.init.includes(i) || g.init.some((s) => reach[s][i]);
  for (let v = 0; v < n; v++) {
    if (!fromInit(v) || !reach[v][v]) continue;
    const same = (u: number) => u === v || (reach[v][u] && reach[u][v]);
    if (sets.every((has) => Array.from({ length: n }, (_, u) => u).some((u) => same(u) && has(u)))) return false;
  }
  return true;
}

/** Check a returned lasso independently: every step is an edge and the cycle meets each set. */
export function validateLasso<S>(system: Kripke<S>, negation: Buchi, fairness: Fairness<S>[], lasso: Lasso<S>): string | null {
  const states = [...lasso.prefix, ...lasso.cycle];
  if (!lasso.cycle.length) return 'The cycle is empty.';
  if (!system.init.some((s) => system.key(s) === system.key(states[0]))) return 'The prefix does not start in an initial state.';
  for (let i = 0; i < states.length; i++) {
    const next = i + 1 < states.length ? states[i + 1] : lasso.cycle[0];
    if (!system.succ(states[i]).some((s) => system.key(s) === system.key(next))) return `Step ${i} is not a transition of the system.`;
  }
  // The automaton must be able to follow the word and be in an accepting state inside the cycle.
  const word = states.map((s) => system.label(s));
  let current = new Set(negation.init);
  const history: Array<Set<string>> = [];
  const loopStart = lasso.prefix.length;
  const accepted = new Set<string>();
  // Run the cycle twice so that every automaton state that can recur is visible.
  const total = lasso.prefix.length + lasso.cycle.length * 3;
  for (let i = 0; i < total; i++) {
    history.push(current);
    const labels = word[i < word.length ? i : loopStart + ((i - loopStart) % lasso.cycle.length)];
    const next = new Set<string>();
    for (const e of negation.edges) if (current.has(e.from) && e.when(labels)) next.add(e.to);
    if (!next.size) return 'The automaton cannot read the word.';
    if (i >= loopStart + lasso.cycle.length) for (const q of next) if (negation.accepting.includes(q)) accepted.add(q);
    current = next;
  }
  if (!accepted.size) return 'No accepting automaton state recurs in the cycle.';
  for (const f of fairness) if (!lasso.cycle.some((s) => f.holds(s))) return `Fairness set "${f.name}" is not visited in the cycle.`;
  return null;
}

// ------------------------------------------------------ property constructors
const TRUE = () => true;
/** Negation of G(¬bad): some state satisfies bad. */
export function violatesAlwaysNot(name: string, bad: (labels: Props) => boolean): Buchi {
  return { name, states: ['watch', 'seen'], init: ['watch'], accepting: ['seen'], edges: [
    { from: 'watch', to: 'watch', when: TRUE, text: 'any' }, { from: 'watch', to: 'seen', when: bad, text: 'bad state' }, { from: 'seen', to: 'seen', when: TRUE, text: 'any' }] };
}
/** Negation of G(trigger → F response): a trigger after which the response never comes. */
export function violatesResponse(name: string, trigger: (l: Props) => boolean, response: (l: Props) => boolean): Buchi {
  return { name, states: ['watch', 'starved'], init: ['watch'], accepting: ['starved'], edges: [
    { from: 'watch', to: 'watch', when: TRUE, text: 'any' },
    { from: 'watch', to: 'starved', when: (l) => trigger(l) && !response(l), text: 'trigger without response' },
    { from: 'starved', to: 'starved', when: (l) => !response(l), text: 'still no response' }] };
}
