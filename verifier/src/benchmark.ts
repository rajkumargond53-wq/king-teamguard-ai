/** Measures passport size, build time, verification time and memory. Synthetic data only. */
import { writeFileSync } from 'node:fs';
import { verifyPassportText } from '../../src/passport/verify';
import { analyzeGraph } from '../../src/quant/engine';
import { createMathReceipt } from '../../src/quant/phase3b';
import { buildPassport } from '../../src/passport/build';
import { makePassport, manifest } from '../../static/main-custom-ui/src/test-support/passport-fixture';

const gc = (globalThis as { gc?: () => void }).gc;
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const out = process.argv[2];
const rows: Array<Record<string, unknown>> = [];
for (const [name, extra] of [['small (9 events, 2 decisions)', 0], ['medium (~300 events, 52 decisions)', 50], ['largest accepted (~990 events, 166 decisions)', 164]] as const) {
  const built = performance.now(); const { passport } = await makePassport({}, extra); const buildMs = performance.now() - built;
  const text = JSON.stringify(passport); const bytes = new TextEncoder().encode(text).length;
  gc?.(); const before = process.memoryUsage().heapUsed; const times: number[] = []; let verdict = '';
  for (let i = 0; i < 9; i++) { const start = performance.now(); const result = await verifyPassportText(text, { manifest }); times.push(performance.now() - start); verdict = result.summary.verdict; }
  gc?.(); rows.push({ name, events: passport.sections.audit!.events.length, decisions: passport.sections.audit!.records.length, bytes, buildMs: Math.round(buildMs), verifyMedianMs: Math.round(median(times)), verifyMaxMs: Math.round(Math.max(...times)), heapDeltaMB: Math.round((process.memoryUsage().heapUsed - before) / 1e5) / 10, verdict });
  if (extra === 164) writeFileSync(`${out}/passport-large.json`, text);
}
// A receipt close to the engine's 512 KB cap: 450 issues in a dependency web.
{
  const count = 450; const stamp = '2026-12-12T09:00:00.000Z';
  const issues = Array.from({ length: count }, (_, i) => ({ issueKey: `BIG-${i + 1}`, projectKey: 'BIG', summary: '', status: 'Open', statusCategory: 'new' as const, priority: null, dueDate: null, updatedAt: null, provenance: { state: 'live' as const, source: 'jira' as const, permissionMode: 'asUser' as const, fetchedAt: stamp, snapshotId: 'bench' } }));
  const dependencies = issues.flatMap((_, i) => [1, 2, 3].filter((step) => i + step < count).map((step) => ({ predecessor: `BIG-${i + 1}`, successor: `BIG-${i + 1 + step}`, relation: 'blocks' as const, source: 'jira-issue-link' as const, assumptionId: null })));
  const input = { schemaVersion: '1.0.0' as const, tenantSnapshotId: 'bench', capturedAt: stamp, projectKeys: ['BIG'], issues, dependencies, durationsByIssue: Object.fromEntries(issues.map((item) => [item.issueKey, { kind: 'triangular' as const, optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4, source: 'human-estimate' as const, assumptionId: 'bench' }])), deadline: null };
  const receipt = await createMathReceipt(input, await analyzeGraph(input, { seed: 5, retrieval: { state: 'complete', issueCount: count, pageCount: 1, warning: null }, evidence: [] }), 5);
  const text = JSON.stringify(buildPassport({ createdAt: stamp, receipt, manifest })); const times: number[] = [];
  for (let i = 0; i < 3; i++) { const start = performance.now(); const result = await verifyPassportText(text, { manifest }); times.push(performance.now() - start); if (i === 0) rows.push({ name: 'large receipt (450 issues, ~1,350 links; the engine caps a receipt at 512 KB)', bytes: new TextEncoder().encode(text).length, verdictComponents: result.components.filter((c) => c.id === 'mathematics').map((c) => c.status) }); }
  Object.assign(rows[rows.length - 1], { verifyMedianMs: Math.round(median(times)), verifyMaxMs: Math.round(Math.max(...times)) });
  writeFileSync(`${out}/passport-bigreceipt.json`, text);
}
console.log(JSON.stringify(rows, null, 2));
