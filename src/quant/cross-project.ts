/**
 * Dependencies that cross project borders.
 *
 * This is a separate view. The release forecast still covers the selected projects
 * only, and nothing here changes its result. An issue that Jira does not return is
 * "not visible": it may be open, finished or deleted, so it is never counted as
 * finished and never as harmless.
 */
export const CROSS_PROJECT_VERSION = 'king-cross-project.1.0.0';
export interface CrossIssue { key: string; summary: string; category: 'new' | 'indeterminate' | 'done' | 'unknown'; estimateDays: number | null; dueDate: string | null }
export interface CrossInput { projectKeys: string[]; issues: CrossIssue[]; edges: Array<[before: string, after: string]>; complete: boolean; /** Linked issues that were never looked up, because of a limit or a refusal. */ unread: string[] }
export type BlockerState = 'open' | 'done' | 'not-visible' | 'unknown';
export interface ExternalBlocker {
  key: string; summary: string | null; project: string; state: BlockerState; dueDate: string | null;
  /** Selected open issues that wait for it directly, and all open work behind them. */
  blocks: string[]; downstream: number;
  /** Shortest modeled wait if its open work starts today. Null when it cannot be known. */
  waitDays: number | null; waitReason: string | null;
}
export interface CrossResult {
  algorithmVersion: string; state: 'complete' | 'partial'; blockers: ExternalBlocker[]; finishedBlockers: number;
  cycles: Array<{ keys: string[]; projects: string[] }>; /** Other projects that wait for selected work. */ waiting: Array<{ project: string; issues: string[] }>;
  projects: string[]; counts: { issues: number; links: number; notVisible: number };
}
const projectOf = (key: string) => key.slice(0, key.lastIndexOf('-'));
const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** Groups of issues that wait for each other (Tarjan, written without recursion). */
export function findCycles(keys: string[], next: Map<string, string[]>): string[][] {
  const index = new Map<string, number>(); const low = new Map<string, number>(); const held = new Set<string>(); const stack: string[] = []; const found: string[][] = []; let counter = 0;
  for (const root of keys) {
    if (index.has(root)) continue;
    const work: Array<{ key: string; at: number }> = [{ key: root, at: 0 }];
    while (work.length) {
      const frame = work.at(-1)!; const { key } = frame;
      if (frame.at === 0) { index.set(key, counter); low.set(key, counter); counter += 1; stack.push(key); held.add(key); }
      const targets = next.get(key) ?? [];
      if (frame.at < targets.length) {
        const target = targets[frame.at]; frame.at += 1;
        if (!index.has(target)) work.push({ key: target, at: 0 }); else if (held.has(target)) low.set(key, Math.min(low.get(key)!, index.get(target)!));
        // A frame at position 0 is "new", so an advanced frame never re-enters above.
        continue;
      }
      work.pop(); const parent = work.at(-1); if (parent) low.set(parent.key, Math.min(low.get(parent.key)!, low.get(key)!));
      if (low.get(key) === index.get(key)) { const group: string[] = []; let item: string; do { item = stack.pop()!; held.delete(item); group.push(item); } while (item !== key); if (group.length > 1 || targets.includes(key)) found.push(group.sort(order)); }
    }
  }
  return found.sort((a, b) => order(a[0], b[0]));
}

export function analyzeCrossProject(input: CrossInput): CrossResult {
  const selected = new Set(input.projectKeys); const issues = new Map(input.issues.map((issue) => [issue.key, issue])); const unread = new Set(input.unread);
  const edges = [...new Map(input.edges.map((edge) => [edge.join(' '), edge])).values()].sort((a, b) => order(a.join(' '), b.join(' ')));
  const keys = [...new Set([...issues.keys(), ...edges.flat()])].sort(order); const next = new Map<string, string[]>(); const previous = new Map<string, string[]>();
  for (const [before, after] of edges) { next.set(before, [...next.get(before) ?? [], after]); previous.set(after, [...previous.get(after) ?? [], before]); }
  const stateOf = (key: string): BlockerState => { const issue = issues.get(key); return !issue ? unread.has(key) ? 'unknown' : 'not-visible' : issue.category === 'done' ? 'done' : issue.category === 'unknown' ? 'unknown' : 'open'; };
  const cycles = findCycles(keys, next); const cyclic = new Set(cycles.flat());
  const inside = (key: string) => selected.has(projectOf(key));

  // Longest chain of unfinished work up to and including one issue.
  const memo = new Map<string, { days: number | null; reason: string | null }>();
  const wait = (key: string): { days: number | null; reason: string | null } => {
    const saved = memo.get(key); if (saved) return saved;
    let result: { days: number | null; reason: string | null }; const state = stateOf(key);
    if (state === 'done') result = { days: 0, reason: null };
    else if (cyclic.has(key)) result = { days: null, reason: `${key} is part of a circular dependency.` };
    else if (state !== 'open') result = { days: null, reason: state === 'not-visible' ? `${key} is not visible to your account.` : unread.has(key) ? `${key} was not read.` : `${key} has an unreadable status.` };
    else if (issues.get(key)!.estimateDays === null) result = { days: null, reason: `${key} has no estimate.` };
    else {
      const before = (previous.get(key) ?? []).map(wait); const unknown = before.find((item) => item.days === null);
      result = unknown ? unknown : { days: issues.get(key)!.estimateDays! + before.reduce((most, item) => Math.max(most, item.days!), 0), reason: null };
    }
    memo.set(key, result); return result;
  };
  const openBehind = (key: string) => { const seen = new Set<string>(); const queue = [key]; while (queue.length) for (const after of next.get(queue.pop()!) ?? []) if (!seen.has(after)) { seen.add(after); queue.push(after); } return [...seen].filter((item) => item !== key && inside(item) && stateOf(item) !== 'done').length; };

  const external = keys.filter((key) => !inside(key)); const blockers: ExternalBlocker[] = []; let finishedBlockers = 0;
  for (const key of external) {
    const blocks = (next.get(key) ?? []).filter((after) => inside(after) && stateOf(after) !== 'done'); if (!blocks.length) continue;
    const state = stateOf(key); if (state === 'done') { finishedBlockers += 1; continue; }
    const { days, reason } = wait(key); const issue = issues.get(key);
    blockers.push({ key, summary: issue?.summary ?? null, project: projectOf(key), state, dueDate: issue?.dueDate ?? null, blocks, downstream: openBehind(key), waitDays: days, waitReason: reason });
  }
  blockers.sort((a, b) => b.downstream - a.downstream || order(a.key, b.key));
  const waiting = new Map<string, Set<string>>();
  for (const [before, after] of edges) if (inside(before) && !inside(after) && stateOf(before) !== 'done' && stateOf(after) !== 'done') waiting.set(projectOf(after), (waiting.get(projectOf(after)) ?? new Set()).add(after));
  const open = cycles.filter((group) => !group.every((key) => stateOf(key) === 'done'));
  return {
    algorithmVersion: CROSS_PROJECT_VERSION, state: input.complete ? 'complete' : 'partial', blockers, finishedBlockers,
    cycles: open.map((group) => ({ keys: group, projects: [...new Set(group.map(projectOf))].sort(order) })),
    waiting: [...waiting].map(([project, list]) => ({ project, issues: [...list].sort(order) })).sort((a, b) => order(a.project, b.project)),
    projects: [...new Set(external.map(projectOf))].sort(order), counts: { issues: issues.size, links: edges.length, notVisible: keys.filter((key) => stateOf(key) === 'not-visible').length },
  };
}
