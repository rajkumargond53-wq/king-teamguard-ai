import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertCase, checkConflictOracle, contradictionCases, testMutations } from './contradictions.mjs';

const here = import.meta.dirname;
const read = (path) => readFileSync(join(here, path), 'utf8');
const hash = (source) => createHash('sha256').update(source).digest('hex');
const hashFiles = (paths) => hash(JSON.stringify(paths.map((path) => [path, hash(read(path))])));
const release = read('lean-toolchain').trim();
const model = ['Assurance/Policy.lean', 'Assurance/Governance.lean', 'Assurance/Temporal.lean', 'Assurance/Report.lean', 'Assurance.lean', 'lakefile.toml', 'lake-manifest.json', 'lean-toolchain'];
// The resolver imports related engine adapters transitively. Bind the full
// first-party server source and the consumer paths used by the comparisons.
const implementation = [
  ...readdirSync(join(here, '../src'), { recursive: true }).filter((file) => /\.[jt]s$/.test(file)).sort().map((file) => '../src/' + file),
  '../manifest.yml', '../package.json', '../package-lock.json', '../static/main-custom-ui/package.json', '../static/main-custom-ui/package-lock.json',
  '../static/main-custom-ui/src/lib/playground.ts', '../static/main-custom-ui/src/lib/policyView.ts',
];
const theorems = {
  eligibilitySoundness: 'Eligibility requires a valid policy and no withholding row.',
  missingFlagIsUnknown: 'A typed missing Boolean fact gives UNKNOWN in an atomic test.',
  missingNumberIsUnknown: 'A typed missing numeric fact gives UNKNOWN in an atomic comparison.',
  unknownGuardProducesUnknown: 'An unknown guard produces an unresolved, UNKNOWN rule trace before conflict marking.',
  missingRequiredProducesUnknown: 'An applicable rule with missing required evidence and no conflicting required fact yields UNKNOWN before conflict marking.',
  unknownEligibilityFailsClosed: 'An unknown eligibility rule withholds the candidate.',
  conflictFailsClosed: 'A conflicting rule withholds the candidate at either stage.',
  mandatoryMonotonicity: 'Appending rule results cannot turn failed mandatory eligibility into a pass. Narrowing individual thresholds and changing facts are outside this claim.',
  deterministicEvaluation: 'Functional uniqueness only: two outputs of the same Lean evaluation on identical inputs are equal.',
  mandatoryNonBypass: 'Any failing withholding rule in the built-in list still withholds after adding rules or marking conflicts.',
  symbolicAuthorizationSafety: 'The symbolic approvals-recorded result implies eligibility and no outstanding approval rule.',
  authorizationSafety: 'Model-plan approval requires passing the trusted server gates, current visible evidence and no local approval problem.',
  distinctDualApproval: 'With one prior approval, a candidate for the next approval cannot be that same account.',
  dualApprovalHasTwoDistinctReviewers: 'Accepted dual approval with a valid pending approval count yields two distinct reviewers other than the proposer.',
  legalApprovalTransition: 'Modeled approval leaves pending only for approved, expired or stale, or remains pending.',
  legalRejectionTransition: 'Modeled rejection can move only from pending to rejected.',
  terminalAbsorbing: 'Temporal model: rejected, expired, rolled-back, failed and conflict decisions accept no further event.',
  approvalNeedsOpenPending: 'Temporal model: an approval is recorded only while the decision is pending, before its expiry, from an account not already recorded.',
  executionNeedsApproval: 'Temporal model: execution starts only from approved, before expiry, with the required number of approvals recorded.',
  rollbackNeedsSettled: 'Temporal model: a rollback starts only from executed or partial with no earlier rollback.',
  statusNeverGoesDown: 'Temporal model: every event keeps the status or moves it up the lifecycle order, so no status repeats.',
  termsNeverChange: 'Temporal model: required approvals, independence and expiry are never changed by an event.',
  approvalsBeforeProgress: 'Temporal model: every reachable approved, executing, executed, partial, rolled-back, conflict or failed decision has at least the saved number of approvals.',
  reviewersAreDistinct: 'Temporal model: no account is recorded twice as an approver on any reachable decision.',
  proposerNeverApproves: 'Temporal model: when independent approval is saved, the proposer is never among the approvers of a reachable decision.',
  rolledBackWasVerified: 'Temporal model: a reachable rolled-back decision has a verified rollback result.',
};
const ids = Object.keys(theorems);
const correspondence = JSON.parse(read('correspondence.json'));
assert.deepEqual(Object.keys(correspondence), ids);
const roots = () => ({
  model: hashFiles(model), implementation: hashFiles(implementation), protocol: hashFiles(['fixtures.json', 'correspondence.json', 'check.mjs', 'contradictions.mjs', 'verify.sh', 'SPECIFICATION.md', ...readdirSync(join(here, 'temporal')).sort().map((file) => 'temporal/' + file)]),
});
const artifact = '../static/main-custom-ui/src/lib/formalAssurance.generated.json';
const compareArtifact = (actual, generated) => {
  if (actual !== generated) throw new Error('The proof manifest differs from the fresh kernel-checked result. Review and regenerate it.');
};

const tampering = {
  statement: (x) => { x.theorems[0].statement = 'Invented theorem'; },
  approvedAxiomList: (x) => { x.theorems[0].axioms = x.theorems[0].axioms.length ? [] : ['propext']; },
  unexpectedAxiom: (x) => { x.theorems[0].axioms.push('unverifiedAxiom'); },
  theoremStatus: (x) => { x.theorems[0].status = 'skipped'; },
  kernelReplay: (x) => { x.kernelReplay = 'unchecked'; },
  policyCases: (x) => { x.evidence.policyCases += 1000; },
  approvalCases: (x) => { x.evidence.approvalCases += 1000; },
  negativeCases: (x) => { x.evidence.negativeProofs += 1; },
  caseDigest: (x) => { x.evidence.caseDigest = '0'.repeat(64); },
  temporalCounterexample: (x) => { x.temporal.explorations[0].counterexample = { invented: true }; },
  temporalFixpoint: (x) => { x.temporal.explorations[0].fixpoint = !x.temporal.explorations[0].fixpoint; },
  temporalSurvivor: (x) => { x.temporal.mutations[0].killed = false; },
  temporalLiveness: (x) => { x.temporal.properties.find((row) => row.kind === 'liveness').holds = false; },
  temporalDifferential: (x) => { x.temporal.differential.agree -= 1; },
};
function testArtifactTampering(data, generated) {
  const altered = Object.values(tampering).map((mutate) => { const copy = structuredClone(data); mutate(copy); return copy; });
  for (const copy of altered) {
    assert.deepEqual(copy.digests, data.digests, 'Tampering must preserve the input digests');
    assert.throws(() => compareArtifact(JSON.stringify(copy, null, 2) + '\n', generated), /differs from the fresh kernel-checked result/);
  }
  compareArtifact(generated, generated);
}
let proofRoot = here;
const run = (command, args) => {
  const out = spawnSync(command, args, { cwd: proofRoot, encoding: 'utf8', timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
  if (out.error) throw out.error;
  return out;
};
const success = (command, args) => {
  const out = run(command, args);
  assert.equal(out.status, 0, command + ' ' + args.join(' ') + '\n' + out.stdout + out.stderr);
  return out.stdout.trim();
};

assert.ok(!process.argv[2] || ['--write', '--verify-artifact'].includes(process.argv[2]),
  'Use --write to generate evidence, or run without arguments to verify it.');
const initialDigests = roots();
const lean = success('lean', ['--version']).match(/version ([\d.]+), .*commit ([a-f\d]+)/);
assert.equal('leanprover/lean4:v' + lean?.[1], release);
assert.equal(lean?.[2], '8ace68f13a4e75a6379035dc8cb6366221ca8c1d');
for (const path of model.filter((name) => name.endsWith('.lean'))) {
  assert.doesNotMatch(read(path), /\b(sorry|admit|axiom|unsafe|native_decide)\b/, path);
}
const temp = mkdtempSync(join(tmpdir(), 'teamguard-proof-'));
try {
  proofRoot = temp;
  for (const file of ['Assurance', 'Assurance.lean', 'lakefile.toml', 'lake-manifest.json', 'lean-toolchain']) {
    cpSync(join(here, file), join(temp, file), { recursive: true });
  }
  console.log(success('lake', ['build']));
  for (const name of ['Assurance.Policy', 'Assurance.Governance', 'Assurance.Temporal']) success('lake', ['env', 'leanchecker', name]);
  const fromLean = (source) => {
    const path = join(temp, 'Probe.lean');
    writeFileSync(path, 'import Assurance\nopen Assurance\n' + source + '\n');
    return run('lake', ['env', 'lean', path]);
  };
  const checked = (source) => {
    const result = fromLean(source);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout.trim();
  };
  const proof = checked(ids.map((id) => `#eval "THEOREM ${id}"\n#check Assurance.${id}\n#print axioms Assurance.${id}`).join('\n'));
  const allowed = new Set(['propext', 'Quot.sound', 'Classical.choice']);
  const declarations = proof.split(/"THEOREM (\w+)"\n/).slice(1);
  assert.equal(declarations.length, ids.length * 2);
  const exact = ids.map((expected, i) => {
    const [id, result] = declarations.slice(i * 2, i * 2 + 2);
    assert.equal(id, expected);
    const audit = result.match(/^'Assurance\.\w+' (does not depend on any axioms|depends on axioms: \[([^\]]+)\])\s*$/m);
    assert.ok(audit, result);
    const axioms = audit[2]?.split(', ').sort() ?? [];
    assert.ok(axioms.every((axiom) => allowed.has(axiom)), result);
    return { id: 'Assurance.' + id, status: 'kernel-checked', statement: result.slice(0, audit.index).trim(), summary: theorems[id], axioms, correspondence: correspondence[id] };
  });

  const negatives = [
    'example : eligible false [⟨"king.overlap-confirmed", .eligibility, some true, some .no⟩] = true := by decide',
    'example : eligible false [⟨"required", .eligibility, some true, some .unknown⟩] = true := by decide',
    'example : eligible false [⟨"approval", .authorization, some true, some .conflict⟩] = true := by decide',
    'example : approvalProblem ⟨.pending, "p", ["first"], 2⟩ "first" 1 = none := by decide',
    'example : nextApproval ⟨.approved, "p", [], 2⟩ "other" 1 true ⟨true,true,true,true,true,true⟩ .current = some .approved := by decide',
    'example : nextApproval ⟨.pending, "p", [], 2⟩ "other" 1 false ⟨false,true,true,true,true,true⟩ .current = some .approved := by decide',
  ];
  for (const source of negatives) {
    const failed = fromLean(source);
    assert.equal(failed.status, 1, source);
    assert.match(failed.stdout, /proved that the proposition.*is false|proved that the proposition[\s\S]*is false/);
  }

  const { compileKdpl } = await import('../src/quant/runtime/kdpl.js');
  const { enforceRules, orderedRules, evaluateFacts, FACTS } = await import('../src/quant/runtime/symbolic.js');
  const { packReview, unpackReview } = await import('../src/quant/runtime/policy-pack.js');
  const { planApprovalProblem } = await import('../src/governance/plan-rules.ts');
  const fixture = JSON.parse(read('fixtures.json'));
  checkConflictOracle();
  const killed = await testMutations(fixture.facts);
  const flags = new Set(['scopeAuthorized','mandatoryScopeKept','withinEngineLimits','evidenceComplete','evidenceIsLive','receiptVerified','proposerApproved']);
  const shares = new Set(['chanceOnPlanDate','chanceOnOriginalDate']);
  const counts = new Set(['deadlineMoveDays','unconfirmedOverlaps','changeCount','approvalsRecorded']);
  const numeric = [...shares, ...counts, 'overtimeDays', 'cost', 'evidenceAgeHours'];
  assert.deepEqual([...flags, ...numeric].sort(), Object.keys(FACTS).sort());
  const list = (values) => '[' + values.join(', ') + ']';
  const quoted = (value) => JSON.stringify(value);
  const bits = (number) => {
    const buf = Buffer.alloc(8);
    buf.writeDoubleBE(Math.abs(number));
    return (number < 0 ? '-' : '') + buf.readBigUInt64BE().toString();
  };
  const asCondition = (node) => {
    if (node.op === 'all' || node.op === 'any') return `(.${node.op} ${list(node.of.map(asCondition))})`;
    if (node.op === 'not') return `(.negate ${asCondition(node.of)})`;
    return flags.has(node.fact) ? `(.flag ${quoted(node.fact)} ${node.value})`
      : `(.number ${quoted(node.fact)} .${node.op} (${bits(node.value)}))`;
  };
  const asRule = (rule) => `⟨${quoted(rule.id)}, .${rule.stage}, ${rule.when ? '(some ' + asCondition(rule.when) + ')' : 'none'}, ${asCondition(rule.require)},
    ${list(rule.evidence.map((name) => `.${flags.has(name) ? 'flag' : 'number'} ${quoted(name)}`))}⟩`;
  const usable = (key, x) => flags.has(key) ? typeof x === 'boolean'
    : typeof x === 'number' && Number.isFinite(x) && x >= 0 && (!shares.has(key) || x <= 1) && (!counts.has(key) || Number.isInteger(x));
  const encodeFact = (name, value) => usable(name, value) ? '.known ' + (flags.has(name) ? value : bits(value))
    : Array.isArray(value?.conflicting) && value.conflicting.length > 1 && value.conflicting.every((part) => usable(name, part)) ? '.conflicting' : '.missing';
  const projectFacts = (facts) => `(show Facts from {
    flags := fun k => match k with ${[...flags].map((k) => '| ' + quoted(k) + ' => ' + encodeFact(k,facts[k])).join(' ')} | _ => .missing
    numbers := fun k => match k with ${numeric.map((k) => '| ' + quoted(k) + ' => ' + encodeFact(k,facts[k])).join(' ')} | _ => .missing })`;
  const inputs = [];
  const want = [];
  let parserRejections = 0;
  const policyCase = (witness) => {
    const { id, policy, override, compileRefused, raw } = witness;
    let policies = raw;
    if (!raw) {
      const compiled = compileKdpl(`kdpl 1.0\npolicy team.probe version 1.0.0 "Probe" { ${fixture.policies[policy]} }`);
      if (compileRefused) {
        assert.equal(compiled.ok, false, id);
        assert.equal(compiled.policy, null, id);
        assert.ok(compiled.diagnostics.some((item) => item.code === compileRefused), id);
        parserRejections++;
        return;
      }
      assert.equal(compiled.ok, true, JSON.stringify(compiled.diagnostics));
      policies = [compiled.policy];
    }
    const facts = { ...fixture.facts, ...override };
    const force = enforceRules(null, policies);
    const actual = evaluateFacts(force, facts);
    assertCase(force, actual, witness);
    const digest = hash(id);
    const review = { ...force, algorithmVersion: 'assurance-fixture', digest, plans: [{ ...actual, id, digest, facts }] };
    assert.deepEqual(unpackReview(packReview(review)), review, id + ' policy-pack round trip');
    want.push([id, actual.outcome, actual.eligibility, actual.authorization.state,
      ...actual.trace.map((row) => [row.ruleId, row.applies ?? '-', row.outcome ?? '-'].join(':'))].join('|'));
    const supplement = orderedRules(force.policies).filter(({ policy }) => policy.provenance.source !== 'built-in');
    inputs.push(`observation ${quoted(id)} ${!!force.problems.length} ${projectFacts(facts)} ${list(supplement.map(({ rule }) => asRule(rule)))} ${list(force.report.conflicts.map((group) => list(group.ruleIds.map(quoted))))}`);
  };
  fixture.cases.forEach(policyCase);
  contradictionCases.forEach(policyCase);
  policyCase({ id: 'forged-built-in', raw: [{ id: 'other', schemaVersion: 'king-policy.1.0.0', version: '1.0.0', provenance: { source: 'built-in', description: 'forged' }, rules: [] }], expected: 'UNKNOWN' });
  policyCase({ id: 'trusted-built-in-id-bypass', raw: [{ id: 'king.mandatory', schemaVersion: 'king-policy.1.0.0', version: '1.0.0', provenance: { source: 'organization', description: 'forged' }, rules: [] }], expected: 'UNKNOWN' });
  for (const policy of ['threshold', 'nested', 'cost', 'conflict', 'dual']) {
    for (const chance of [0, 0.7999999999999999, 0.8, 0.867, 1, null, { conflicting: [0.8, 0.9] }]) {
      for (const evidence of [
        { cost: 4, evidenceAgeHours: 24 },
        { cost: 6, evidenceAgeHours: 24.000000000000004 },
        { cost: null, evidenceIsLive: false, approvalsRecorded: 1 },
        { scopeAuthorized: { conflicting: [true,false] }, unconfirmedOverlaps: 1, approvalsRecorded: 0 },
        { evidenceComplete: null, deadlineMoveDays: 2, chanceOnOriginalDate: null },
      ]) {
        policyCase({ id: 'generated-' + inputs.length, policy, override: { chanceOnPlanDate: chance, ...evidence } });
      }
    }
  }
  const policyCount = inputs.length;
  const states = { PENDING_APPROVAL: 'pending', APPROVED: 'approved', REJECTED: 'rejected', EXPIRED: 'expired', STALE: 'stale' };
  for (const [status, encoded] of Object.entries(states)) {
    for (const approvers of [[], ['reviewer']]) {
      for (const actor of ['proposer', 'reviewer', 'another']) {
        for (const now of [99, 100, 101]) {
          const name = 'approval-' + inputs.length;
          const plan = { status, proposedBy: 'proposer', approvedBy: approvers, expiresAt: new Date(100).toISOString() };
          want.push(name + '|' + (planApprovalProblem(plan, actor, now)?.code ?? '-'));
          inputs.push(`"${name}|" ++ approvalName (approvalProblem ⟨.${encoded}, "proposer", ${list(approvers.map(quoted))}, 100⟩ ${quoted(actor)} ${now})`);
        }
      }
    }
  }
  const observed = [];
  for (let i = 0; i < inputs.length; i += 32) {
    const result = checked(`#eval (do\n  let rows : List String := ${list(inputs.slice(i, i + 32))}\n  for row in rows do IO.println row : IO Unit)`);
    observed.push(...result.split('\n'));
  }
  assert.equal(observed.length, want.length);
  want.forEach((line, index) => assert.equal(observed[index], line, line.split('|')[0]));

  // Lean model against the TypeScript trace verifier on generated decision traces.
  const { verifyTrace } = await import('../src/governance/temporal.ts');
  const base = Date.UTC(2030, 0, 1);
  const expiry = 50;
  let seed = 20261217;
  const random = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (items) => items[Math.floor(random() * items.length)];
  const leanLife = { EXECUTED: 'executed', PARTIAL: 'part', CONFLICT: 'conflict', FAILED: 'failed' };
  const toLean = (step) => {
    const at = step.t;
    switch (step.type) {
      case 'PROPOSED': return `.propose ${quoted(step.actor)} ${at}`;
      case 'APPROVAL_RECORDED': return `.approve ${quoted(step.actor)} ${step.outcome === 'APPROVED'} ${at}`;
      case 'REJECTED': return `.reject ${at}`;
      case 'EXPIRED': return `.expire ${at}`;
      case 'EXECUTION_INTENT': return `.intent ${at}`;
      case 'EXECUTION_RECONCILIATION_REQUIRED': return `.reconRequired ${at}`;
      case 'EXECUTION_RESULT': return `.result .${leanLife[step.outcome]} ${at}`;
      case 'EXECUTION_RECONCILED': return `.reconciled .${leanLife[step.outcome]} ${at}`;
      case 'ROLLBACK_CONFLICT': return `.undoConflict ${at}`;
      case 'ROLLBACK_INTENT': return `.undoIntent ${at}`;
      default: return `.undoResult ${step.outcome === 'ROLLED_BACK'} ${at}`;
    }
  };
  const candidates = () => {
    const actor = pick(['p', 'a', 'b']);
    const type = pick(['APPROVAL_RECORDED', 'APPROVAL_RECORDED', 'APPROVAL_RECORDED', 'REJECTED', 'EXPIRED', 'EXECUTION_INTENT', 'EXECUTION_INTENT', 'EXECUTION_RECONCILIATION_REQUIRED', 'EXECUTION_RESULT', 'EXECUTION_RESULT', 'EXECUTION_RECONCILED', 'ROLLBACK_CONFLICT', 'ROLLBACK_INTENT', 'ROLLBACK_INTENT', 'ROLLBACK_RESULT', 'ROLLBACK_RESULT', 'PROPOSED']);
    const outcomes = { APPROVAL_RECORDED: ['APPROVED', 'PENDING_APPROVAL'], EXECUTION_RESULT: ['EXECUTED', 'PARTIAL', 'CONFLICT'], EXECUTION_RECONCILED: ['EXECUTED', 'FAILED', 'PARTIAL'], ROLLBACK_RESULT: ['ROLLED_BACK', 'PARTIAL'], PROPOSED: ['pending approval'] };
    return { type, actor, outcome: pick(outcomes[type] ?? ['-']) };
  };
  const toTrace = (steps) => steps.map((step, i) => ({
    sequence: i + 1, decisionId: 'd', operationId: null, actorAccountId: step.actor, eventType: step.type,
    occurredAt: new Date(base + step.t * 1000).toISOString(), inputHash: 'h', planHash: 'h', outcome: step.outcome,
  }));
  const differentialRows = [];
  for (let n = 0; n < 900; n++) {
    const need = n % 2 ? 2 : 1;
    const steps = [{ type: 'PROPOSED', actor: 'p', outcome: 'pending approval', t: 0 }];
    for (let size = 1 + Math.floor(random() * 9); steps.length < size;) {
      let added = false;
      for (let attempt = 0; attempt < 25 && !added; attempt++) {
        const next = candidates();
        const last = steps[steps.length - 1].t;
        next.t = Math.max(0, last + pick([0, 0, 1, 5, 20, 40, -3]));
        const context = { requiredApprovals: need, independentApproval: true, expiresAt: new Date(base + expiry * 1000).toISOString() };
        const legal = verifyTrace(toTrace([...steps, next]), context).violation === null;
        if (legal || random() < 0.02) { steps.push(next); added = true; if (!legal) size = steps.length; }
      }
      if (!added) break;
    }
    const context = { requiredApprovals: need, independentApproval: true, expiresAt: new Date(base + expiry * 1000).toISOString() };
    differentialRows.push({ need, legal: verifyTrace(toTrace(steps), context).violation === null, lean: `(Assurance.run (Assurance.newRun ${need} true ${expiry}) [${steps.map(toLean).join(', ')}]).isSome` });
  }
  const leanAnswers = [];
  for (let i = 0; i < differentialRows.length; i += 25) {
    const chunk = differentialRows.slice(i, i + 25);
    const result = checked(`#eval (do\n  let rows : List Bool := [${chunk.map((row) => row.lean).join(', ')}]\n  for row in rows do IO.println row : IO Unit)`);
    leanAnswers.push(...result.split('\n').map((line) => line === 'true'));
  }
  assert.equal(leanAnswers.length, differentialRows.length);
  const disagreements = differentialRows.filter((row, i) => row.legal !== leanAnswers[i]);
  assert.equal(disagreements.length, 0, 'Lean and TypeScript trace verdicts differ on: ' + disagreements.slice(0, 3).map((row) => row.lean).join('\n'));
  const legalCount = differentialRows.filter((row) => row.legal).length;
  assert.ok(legalCount > 200 && legalCount < differentialRows.length - 100, 'The differential sample must contain both legal and illegal traces.');

  // Bounded exploration, Büchi checks and mutation results from the real services. Timings stay out of the manifest.
  const explored = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--experimental-transform-types', '--import', './formal-assurance/temporal/loader.mjs', 'formal-assurance/temporal/run.ts', '--depth', '7', '--mutation-depth', '6'],
    { cwd: join(here, '..'), encoding: 'utf8', timeout: 280_000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  assert.equal(explored.status, 0, explored.stdout + explored.stderr);
  const { timing: _timing, ...temporal } = JSON.parse(explored.stdout);
  assert.ok(temporal.explorations.every((row) => row.counterexample === null), 'The real services must produce no temporal counterexample.');
  assert.deepEqual(temporal.simulation.unmatched, [], 'Every real step must be an abstract step.');
  assert.deepEqual(temporal.mutations.filter((row) => !row.killed).map((row) => row.id), temporal.mutations.filter((row) => row.equivalent).map((row) => row.id));
  assert.ok(temporal.mutations.filter((row) => row.killed).length >= 13);
  assert.ok(temporal.tableMutants.every((row) => row.killed));
  assert.ok(temporal.properties.every((row) => row.referenceAgrees && row.holds === row.withFairness || (row.kind === 'liveness' && !row.withFairness && !row.holds && row.referenceAgrees)));
  assert.equal(temporal.randomReference.cases, temporal.randomReference.agree);
  temporal.differential = { traces: differentialRows.length, agree: differentialRows.length, legal: legalCount, illegal: differentialRows.length - legalCount, seed: 20261217 };
  const data = {
    schemaVersion: 1, toolchain: release, leanCommit: lean[2], kernelReplay: 'passed',
    digests: initialDigests,
    assumptions: [
      'Facts and rules are normalized typed inputs. Numeric ordering covers finite binary64 values. Mandatory rules are supplied by the Lean model.',
      'TypeScript supplies normalized supplemental rules, policy problems and detected conflict groups. Conflict search completeness, parser correctness and source authenticity are outside the proofs.',
      'Approval gate results are trusted inputs from the modeled-plan workflow. Jira identity, permissions, receipt recomputation, time, transaction isolation and replay enforcement are runtime responsibilities.',
      'Proofs exclude sandbox label execution and rollback, numerical forecasting, receipt cryptography and hosted behavior.',
    ],
    evidence: {
      policyCases: policyCount, approvalCases: inputs.length - policyCount, parserRejections,
      negativeProofs: negatives.length, mutationTests: killed, packRoundTrips: policyCount, caseDigest: hash(observed.join('\n')),
      policyComparison: 'Outcome, eligibility, approval status and ordered rule result/applicability. Conflict groups are an explicit input.',
      approvalComparison: 'Pure planApprovalProblem guard only. Transition and trusted gate correspondence is by source inspection and runtime tests.',
    },
    theorems: exact,
    temporal,
  };
  assert.deepEqual(roots(), initialDigests, 'Assurance sources changed during checking.');
  const serialize = () => JSON.stringify(data, null, 2) + '\n';
  data.evidence.manifestTamperingTests = Object.keys(tampering);
  const json = serialize();
  testArtifactTampering(data, json);
  if (process.argv[2] === '--write') writeFileSync(join(here, artifact), json);
  else compareArtifact(read(artifact), json);
  console.log(`${exact.length} kernel-checked theorems, ${negatives.length} negative proofs rejected, ${policyCount} policy and ${inputs.length - policyCount} approval comparisons, ${parserRejections} parser rejections, ${killed.length} semantic mutations and ${data.evidence.manifestTamperingTests.length} artifact tampering cases rejected.`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
