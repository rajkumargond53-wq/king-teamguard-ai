/**
 * Builds a Decision Passport from evidence the app already holds.
 *
 * Nothing here calls Jira, Forge or storage. The caller passes the receipt, the policy
 * review, the proof manifest and the audit evidence. The builder reuses the existing
 * engines: the temporal check is verifyWithEvidence, the policy review is the one the
 * recovery search produced, and the receipt is the one the engine created. It does not
 * copy any mathematical or governance logic.
 *
 * Only what a verifier needs is included. The receipt holds issue keys and estimates,
 * not summaries or descriptions. Audit events are included in full because each event
 * hash covers its whole content.
 */
import { ALGORITHM_VERSION } from '../quant/engine.js';
import { PHASE3B_VERSION, type MathReceiptV1 } from '../quant/phase3b';
import { KDPL_VERSION, compileKdpl } from '../quant/kdpl.js';
import { SYMBOLIC_VERSION } from '../quant/symbolic.js';
import type { PolicyReview } from '../quant/policy-review';
import { GOVERNANCE_ALGORITHM_VERSION } from '../governance/core';
import type { AuditEvent } from '../governance/contracts';
import { verifyWithEvidence, type BoundRecord } from '../governance/evidence';
import { sha256Hex } from './sha256';
import { INTELLIGENCE_SECTION_STATEMENT, SOLVER_SECTION_STATEMENT, PASSPORT_SCHEMA, PASSPORT_VERSION, STANDARD_LIMITATIONS, TEMPORAL_ASSUMPTIONS, pickExploration, pickFormal, type Candidate, type Forecast, type FormalManifest, type Passport } from './spec';
import type { SolverEvidence, SolverInput } from '../solver/spec';
import { solverInputFor } from '../solver/adapt';
import type { IntelligenceInput } from '../quant/intel-kernel';
import type { IntelligenceResult } from '../quant/intelligence';
import { deriveAuthorization, independentTools, seal } from './tools';

export interface PassportInputs {
  createdAt: string;
  receipt?: MathReceiptV1 | null;
  /** Assumptions the user or the model made explicit. */
  assumptions?: string[];
  kdplSource?: string | null;
  review?: PolicyReview | null;
  candidates?: Candidate[];
  manifest?: FormalManifest | null;
  solver?: { evidence: SolverEvidence; input: SolverInput } | null;
  intelligence?: { input: IntelligenceInput; result: IntelligenceResult } | null;
  audit?: { tenantId: string; head: { sequence: number; headHash: string } | null; events: AuditEvent[]; records: BoundRecord[] } | null;
}

/** The forecast a receipt reports. The verifier derives the same values and compares. */
export function forecastOf(receipt: MathReceiptV1): Forecast {
  const completion = receipt.result.monteCarlo?.completionDays as { p50Days: number; p80Days: number; p95Days: number; meanDays?: number } | undefined;
  return {
    p50Days: completion?.p50Days ?? NaN, p80Days: completion?.p80Days ?? NaN, p95Days: completion?.p95Days ?? NaN, meanDays: completion?.meanDays ?? null,
    deadline: receipt.normalizedInput.deadline, deadlineProbability: receipt.result.monteCarlo?.deadlineSuccessProbability ?? null,
  };
}

export function buildPassport(inputs: PassportInputs): Passport {
  const sections: Passport['sections'] = {};
  if (inputs.receipt) sections.mathematics = { receipt: inputs.receipt, assumptions: inputs.assumptions ?? [], forecast: forecastOf(inputs.receipt) };
  if (inputs.candidates?.length) sections.recovery = { candidates: inputs.candidates, statement: 'Candidate outcomes were produced by the optimizer in the app. A verifier checks that they agree with the policy facts; it does not re-run the optimizer.' };
  if (inputs.review) {
    const compiled = inputs.kdplSource ? compileKdpl(inputs.kdplSource) : null;
    const { policies, problems, report, plans, digest, algorithmVersion } = inputs.review;
    sections.policy = {
      kdplSource: inputs.kdplSource ?? null, kdplCanonical: compiled?.ok ? compiled.canonical : null, kdplDigest: compiled?.ok ? sha256Hex(compiled.canonical) : null,
      algorithmVersion, policies, problems, report, reviewDigest: digest,
      plans: plans.map(({ id, facts, outcome, eligibility, withheldBy, authorization, trace, digest: planDigest }) => ({ id, facts, outcome, eligibility, withheldBy, authorization, trace, digest: planDigest })),
    };
  }
  if (inputs.manifest) sections.formal = pickFormal(inputs.manifest);
  if (inputs.audit) {
    const { tenantId, head, events, records } = inputs.audit;
    sections.audit = { tenantId, head, events, records };
    const found = new Map<string, BoundRecord | null>(records.map((record) => [record.envelope.decisionId, record]));
    const { report, evidence } = verifyWithEvidence(events, found, tenantId, independentTools);
    if (inputs.manifest) sections.temporal = { report, evidence, exploration: pickExploration(inputs.manifest), assumptions: TEMPORAL_ASSUMPTIONS };
    sections.authorization = {
      decisions: deriveAuthorization(events, records, evidence), executionAuthorization: 'NOT_ESTABLISHED',
      statement: 'These are recorded approvals. They are history, not permission. Whether a decision may run is decided live by the server.',
    };
  }
  if (inputs.solver) sections.solver = { evidence: inputs.solver.evidence, input: inputs.solver.input, statement: SOLVER_SECTION_STATEMENT };
  if (inputs.intelligence) sections.intelligence = { input: inputs.intelligence.input, result: inputs.intelligence.result, statement: INTELLIGENCE_SECTION_STATEMENT };
  return seal({
    schema: PASSPORT_SCHEMA, createdAt: inputs.createdAt,
    generator: { product: 'KING TeamGuard AI', passportVersion: PASSPORT_VERSION, engineVersion: ALGORITHM_VERSION, receiptVersion: PHASE3B_VERSION, symbolicVersion: SYMBOLIC_VERSION, kdplVersion: KDPL_VERSION, governanceVersion: GOVERNANCE_ALGORITHM_VERSION },
    authenticity: { signed: false, statement: 'This passport is not signed. A matching digest does not show who produced it.' },
    sections, limitations: STANDARD_LIMITATIONS,
  });
}

/** The solver input that matches a passport's own sections, for evidence to be made from and attached to. */
export function solverInputOfPassport(passport: Passport): SolverInput {
  const { policy, mathematics, audit } = passport.sections;
  return solverInputFor({
    review: policy ? { policies: policy.policies, problems: policy.problems, plans: policy.plans as never } : null, receipt: mathematics?.receipt ?? null,
    audit: audit ? { tenantId: audit.tenantId, events: audit.events, records: audit.records } : null, asOf: Date.parse(passport.createdAt),
  });
}

/** A new passport that also carries solver evidence. The old one is not changed. Run the verifier on the result. */
export function attachSolver(passport: Passport, evidence: SolverEvidence): Passport {
  const { digests: _old, ...rest } = structuredClone(passport);
  rest.sections.solver = { evidence, input: solverInputOfPassport(passport), statement: SOLVER_SECTION_STATEMENT };
  return seal(rest);
}

/** A new passport that also carries a decision intelligence run. The old one is not changed. Run the verifier on the result. */
export function attachIntelligence(passport: Passport, input: IntelligenceInput, result: IntelligenceResult): Passport {
  const { digests: _old, ...rest } = structuredClone(passport);
  rest.sections.intelligence = { input, result, statement: INTELLIGENCE_SECTION_STATEMENT };
  return seal(rest);
}
