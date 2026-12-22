/**
 * Synthetic workloads for the bounded analysis job (src/quant/scale-job.ts).
 *
 * Everything here is INVENTED. It is used only by local tests, the chaos harness and the scale benchmark.
 * It is never shown as Jira data, never sent to Jira, and never used by a deployed resolver.
 *
 * The graph has the same shape as the existing synthetic benchmark (src/intelligence-host.js): each issue may be
 * blocked by the issue 1 and 5 places before it, and every eighth issue starts a new chain. A few issues also block
 * an issue in another project, which the job must record as a boundary edge and never fetch.
 */

export const SCALE_PROJECT = 'SCALE';
export const EXTERNAL_PROJECT = 'EXTERN';
export const SCALE_CAPTURED_AT = '2026-03-02T09:00:00.000Z';
export const SCALE_SEED = 20261219;

/** Mulberry32, the generator used across this project's synthetic data. */
function generator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * `size` issues in project SCALE, in key order, already mapped to the job's issue shape.
 * `blocks` lists the issues each one blocks. With `boundary`, every 50th issue also blocks an EXTERN issue.
 */
export function scaleWorkload(size, { boundary = true } = {}) {
  const random = generator(size);
  const key = (index) => `${SCALE_PROJECT}-${index + 1}`;
  const issues = Array.from({ length: size }, (_, index) => {
    const days = 1 + Math.floor(random() * 12) / 4;
    /** @type {string[]} */
    const blocks = [];
    return { key: key(index), projectKey: SCALE_PROJECT, durationDays: { optimisticDays: days, mostLikelyDays: days * 1.5, pessimisticDays: days * 3 }, blocks };
  });
  for (let index = 1; index < size; index += 1) for (const step of [1, 5]) {
    if (index % 8 && index >= step && random() < 0.6) issues[index - step].blocks.push(key(index));
  }
  if (boundary) for (let index = 49; index < size; index += 50) issues[index].blocks.push(`${EXTERNAL_PROJECT}-${index + 1}`);
  return issues;
}

/** Split issues into pages the way Jira's enhanced search would, with a fresh token for every page but the last. */
export function pagesOf(issues, pageSize) {
  const pages = [];
  for (let start = 0, index = 0; start < issues.length; start += pageSize, index += 1) {
    const isLast = start + pageSize >= issues.length;
    pages.push({ index, issues: issues.slice(start, start + pageSize), nextToken: isLast ? null : `token-${index + 1}`, isLast });
  }
  return pages;
}

/**
 * The `analyze` port of a job, built on the EXISTING graph engine (CPM and 1,000-draw Monte Carlo), unchanged.
 * `analyzeGraph` is passed in, so tests can use the TypeScript source and scripts the compiled runtime.
 */
export function engineAnalyzer(analyzeGraph) {
  return async (snapshot) => {
    const issues = snapshot.issues.map((issue) => ({
      issueKey: issue.key, projectKey: issue.projectKey, summary: `Synthetic ${issue.key}`, status: 'To Do', statusCategory: 'new', priority: null, dueDate: null, updatedAt: null,
      provenance: { state: 'live', source: 'jira', permissionMode: 'asUser', fetchedAt: SCALE_CAPTURED_AT, snapshotId: snapshot.snapshotDigest },
    }));
    const durationsByIssue = Object.fromEntries(snapshot.issues.filter((issue) => issue.durationDays).map((issue) => [issue.key, { kind: 'triangular', ...issue.durationDays, source: 'jira-original-estimate', assumptionId: `scale-benchmark:${issue.key}` }]));
    const input = {
      schemaVersion: '1.0.0', tenantSnapshotId: snapshot.snapshotDigest, capturedAt: SCALE_CAPTURED_AT, projectKeys: snapshot.projectKeys, issues,
      dependencies: snapshot.dependencies.map((edge) => ({ ...edge, relation: 'blocks', source: 'jira-issue-link', assumptionId: null })), durationsByIssue, deadline: null,
    };
    const evidence = snapshot.issues.map((issue) => ({ id: issue.key, key: issue.key, projectKey: issue.projectKey, summary: `Synthetic ${issue.key}`, estimateSeconds: null, durationSource: 'jira-original-estimate',
      durationDays: issue.durationDays, durationAssumptionId: `scale-benchmark:${issue.key}` }));
    return analyzeGraph(input, { seed: SCALE_SEED, retrieval: { state: 'complete', issueCount: issues.length, pageCount: 1, warning: null }, evidence });
  };
}
