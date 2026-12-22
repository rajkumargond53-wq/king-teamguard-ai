import { businessDaysRemaining, meetsDeadline } from './engine.js';
import { samplePhase4ADraws } from './phase4a.js';
export const CRITICALITY_VERSION = 'king-criticality.1.0.0';
/** `cache` may hold draws already made for this seed. It saves time and changes no value. */
export function analyzeCriticality(input, seed, cache) {
    // Sampling also validates the graph: cycles, gaps and oversized input stop here.
    const sampled = samplePhase4ADraws(input, seed, cache);
    if (sampled.state !== 'computed')
        return { state: 'unavailable', reason: sampled.reason };
    const { completionDays, issueDurations } = sampled.draws;
    const runs = completionDays.length;
    const keys = Object.keys(issueDurations).sort();
    const index = new Map(keys.map((key, position) => [key, position]));
    const draws = keys.map((key) => issueDurations[key]);
    // Integer adjacency keeps the per-run passes linear in issues plus links.
    const successors = keys.map(() => []);
    const seen = new Set();
    for (const { relation, predecessor, successor } of input.dependencies) {
        const id = `${predecessor}\0${successor}`;
        if (relation !== 'blocks' || seen.has(id))
            continue;
        seen.add(id);
        successors[index.get(predecessor)].push(index.get(successor));
    }
    const waiting = keys.map(() => 0);
    successors.forEach((list) => list.forEach((next) => { waiting[next] += 1; }));
    const order = waiting.flatMap((count, position) => count === 0 ? [position] : []);
    for (let head = 0; head < order.length; head += 1)
        for (const next of successors[order[head]])
            if (--waiting[next] === 0)
                order.push(next);
    const capacity = businessDaysRemaining(input.capturedAt, input.deadline);
    const critical = new Uint32Array(keys.length);
    const criticalLate = new Uint32Array(keys.length);
    const start = new Float64Array(keys.length);
    const tail = new Float64Array(keys.length);
    let lateRuns = 0;
    for (let run = 0; run < runs; run += 1) {
        const finish = completionDays[run];
        const late = capacity !== null && !meetsDeadline(finish, capacity);
        if (late)
            lateRuns += 1;
        // Forward pass: earliest start. Backward pass: longest work from this start to the end.
        start.fill(0);
        for (const node of order) {
            const end = start[node] + draws[node][run];
            for (const next of successors[node])
                if (end > start[next])
                    start[next] = end;
        }
        for (let position = order.length - 1; position >= 0; position -= 1) {
            const node = order[position];
            let longest = 0;
            for (const next of successors[node])
                if (tail[next] > longest)
                    longest = tail[next];
            tail[node] = draws[node][run] + longest;
            // Slack is finish - start - tail. The tolerance only absorbs floating-point rounding.
            if (finish - start[node] - tail[node] <= 1e-9 * Math.max(1, finish)) {
                critical[node] += 1;
                if (late)
                    criticalLate[node] += 1;
            }
        }
    }
    const items = keys.map((issueKey, node) => ({
        issueKey,
        criticalityIndex: critical[node] / runs,
        lateRunCriticality: lateRuns ? criticalLate[node] / lateRuns : null,
    })).sort((a, b) => b.criticalityIndex - a.criticalityIndex || (a.issueKey < b.issueKey ? -1 : 1));
    return {
        state: 'computed', algorithmVersion: CRITICALITY_VERSION, seed: seed >>> 0, runCount: runs,
        lateRunCount: capacity === null ? null : lateRuns,
        // Largest possible binomial standard error, reached when the true share is 50%.
        maxStandardError: Math.sqrt(0.25 / runs),
        items,
        method: 'Share of the seeded simulation runs in which an issue has zero slack. Tied paths are all counted. This is a property of the model, not a causal claim.',
    };
}
