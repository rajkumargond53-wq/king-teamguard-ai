// @vitest-environment node
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { enforceRules } from '../../../../src/quant/symbolic';
import { buildQueries, decimal, inputDigest } from '../../../../src/solver/smt';
import { cmp, exactOf, parseQ, q } from '../../../../src/solver/exact';
import { SOLVER_LIMITS, type SolverInput } from '../../../../src/solver/spec';
import { checkEvidence, parseEvidence } from '../../../../src/solver/check';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const input = (rules: unknown[] = []): SolverInput => { const force = enforceRules(null, rules); return { policies: force.policies, policyProblems: force.problems.length, plans: [], schedule: null, lifecycle: [] }; };
const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? files(path) : [path]; });

describe('the solver stays outside the Forge runtime and the browser', () => {
  it('imports no solver anywhere under src/, and the root package does not depend on one', () => {
    for (const file of files(join(root, 'src')).filter((name) => /\.(ts|tsx|js|mjs)$/.test(name))) expect(readFileSync(file, 'utf8'), file).not.toMatch(/z3-solver|from ['"].*\/z3\//);
    const rootPackage = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); expect(JSON.stringify(rootPackage)).not.toMatch(/z3/);
    const ui = JSON.parse(readFileSync(join(root, 'static/main-custom-ui/package.json'), 'utf8')); expect(JSON.stringify(ui)).not.toMatch(/z3/);
    const z3 = JSON.parse(readFileSync(join(root, 'z3/package.json'), 'utf8')); expect(z3.private).toBe(true); expect(Object.keys(z3.dependencies)).toEqual(['z3-solver']);
  });
  it('pins the Z3 package to one version and one registry hash', () => {
    const lock = JSON.parse(readFileSync(join(root, 'z3/package-lock.json'), 'utf8')); const entry = lock.packages['node_modules/z3-solver'];
    expect(entry.version).toBe('5.5.0'); expect(entry.resolved).toBe('https://registry.npmjs.org/z3-solver/-/z3-solver-5.5.0.tgz');
    expect(entry.integrity).toBe('sha512-veHTRw8nhnR/oTEUofs1w5/VlKSsyMTI0BVC4afAJPQXPJPTerZrru8uAtOmNRW8snSEdKiTKrAm3qWFhgbEFg==');
    expect(JSON.parse(readFileSync(join(root, 'z3/package.json'), 'utf8')).dependencies['z3-solver']).toBe('5.5.0');
  });
  it('keeps 256 MB and the exact scope allowlist for Jira, governance and the Graph pilot', () => {
    const manifest = parse(readFileSync(join(root, 'manifest.yml'), 'utf8'));
    expect(manifest.app.runtime.memoryMB).toBe(256);
    expect(manifest.permissions).toEqual({ scopes: [
      // read:page:confluence: approved read-only Confluence evidence scope (a67d24d); still an exact list.
      'read:jira-work', 'write:jira-work', 'storage:app', 'read:graph:issue:jira', 'read:graph:project:jira', 'read:page:confluence',
    ] });
  });
});

describe('the committed Z3 build and samples are current', () => {
  it('bundles the current proof manifest, so a stale build fails here', () => {
    const manifest = JSON.parse(readFileSync(join(root, 'static/main-custom-ui/src/lib/formalAssurance.generated.json'), 'utf8'));
    for (const file of ['z3/dist/king-z3-sample.mjs', 'verifier/dist/king-verify.mjs']) expect(readFileSync(join(root, file), 'utf8'), file).toContain(manifest.digests.implementation);
    for (const name of ['passport-solver.json', 'passport-solver-tampered.json']) expect(JSON.parse(readFileSync(join(root, 'verifier/samples', name), 'utf8')).sections.formal.digests.implementation, name).toBe(manifest.digests.implementation);
    expect(readFileSync(join(root, 'z3/dist/king-z3.mjs'), 'utf8')).toContain('pair.limit');
  });
});

describe('the SMT-LIB encoder', () => {
  it('writes exact decimals, never exponents', () => {
    expect(decimal(0.1)).toBe('0.1'); expect(decimal(2)).toBe('2.0'); expect(decimal(1e-7)).toBe('0.0000001'); expect(decimal(1e21)).toBe('1000000000000000000000.0'); expect(decimal(-0.5)).toBe('(- 0.5)'); expect(decimal(1.5e-10)).toBe('0.00000000015');
    expect(() => decimal(NaN)).toThrow(); expect(() => decimal(Infinity)).toThrow();
  });
  it('round-trips through exact arithmetic, so a double and its decimal are the same number', () => {
    for (const value of [0.1, 0.2, 0.3, 1 / 3, 1e-9, 123456.789, 0.7, 2 ** -30]) { const exact = exactOf(value); expect(Number(exact.n) / Number(exact.d)).toBeCloseTo(value, 12); }
    expect(cmp(exactOf(0.1), q(1n, 10n))).toBe(0); expect(parseQ('(- 0.25)')).toEqual(q(-1n, 4n)); expect(parseQ('6/4')).toEqual(q(3n, 2n)); expect(parseQ('1/0')).toBeNull(); expect(parseQ('abc')).toBeNull(); expect(parseQ('1e5')).toBeNull();
  });
  it('is deterministic and independent of the order of equal inputs', () => {
    const a = buildQueries(input()); const b = buildQueries(input()); expect(a.digest).toBe(b.digest); expect(a.queries.map((query) => query.script)).toEqual(b.queries.map((query) => query.script));
    expect(inputDigest(input())).toBe(inputDigest(input()));
  });
  it('always starts every policy question from the mandatory rules', () => {
    const together = buildQueries(input()).queries.find((query) => query.id === 'policy.together')!;
    for (const id of ['king.scope-authorized', 'king.evidence-complete', 'king.approval-human']) expect(together.script).toContain(id); // each rule is named in the script header
  });
  it('bounds the number of rule pair questions and says so, instead of dropping them silently', () => {
    const rules = Array.from({ length: 50 }, (_, n) => ({ id: `r${n}`, title: `Rule ${n}`, stage: 'eligibility', priority: 10, require: { op: 'gte', fact: 'changeCount', value: n % 7 }, evidence: ['changeCount'], failure: 'Not met.' }));
    const plan = buildQueries(input([{ schemaVersion: 'king-policy.1.0.0', id: 'org.big', version: '1.0.0', provenance: { source: 'organization', description: 'Many rules.' }, rules }]));
    expect(plan.queries.length).toBeLessThanOrEqual(SOLVER_LIMITS.queries); expect(plan.queries.filter((query) => query.id.startsWith('pair.') && !query.unsupported).length).toBeLessThanOrEqual(SOLVER_LIMITS.pairQueries);
    expect(plan.queries.find((query) => query.id === 'pair.limit')?.unsupported).toMatch(/were not asked/);
  });
  it('asks no policy question when a policy could not be read', () => { expect(buildQueries({ ...input(), policyProblems: 2 }).queries).toEqual([]); });
});

describe('reading evidence is safe', () => {
  it('refuses text that is too long, not JSON, or the wrong shape, and never throws', () => {
    for (const text of ['', '{', 'null', '[]', '{"schema":"other"}', JSON.stringify({ schema: 'king-solver-evidence-1' }), 'x'.repeat(SOLVER_LIMITS.bytes + 1)]) { const result = parseEvidence(text); expect(result.evidence).toBeUndefined(); expect(result.error).toBeTruthy(); }
  });
  it('does not check evidence against an input it was not made from', () => {
    const base = input(); const queries = buildQueries(base);
    const evidence: any = { schema: 'king-solver-evidence-1', createdAt: 'x', solver: { name: 'Z3', version: '5', build: 'b', runsOutsideForge: true }, encoding: { version: 'king-smt-1', semantics: [], queryCount: queries.queries.length, queriesDigest: queries.digest }, inputDigest: 'a'.repeat(64), limits: { timeoutMs: 1 }, statuses: 'S'.repeat(queries.queries.length), details: {}, findings: { policy: null, plans: [], schedule: null, lifecycle: [] }, resources: {}, statements: {} };
    const report = checkEvidence(evidence, base); expect(report.ok).toBe(false); expect(report.items.find((item) => item.id === 'input')?.state).toBe('FAIL');
  });
});
