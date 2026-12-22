/**
 * KING Decision Passport, version 1: the format.
 *
 * A passport is one JSON file that carries the evidence behind a decision so that
 * somebody else can check it without Jira, Forge or a network. It is canonical:
 * the same content always gives the same bytes under `king-canonical-json-1`.
 *
 * What a passport is NOT
 *   - It is not signed. A matching digest shows that the file was not changed after
 *     it was made. It does not show who made it. Authenticity is never claimed.
 *   - It does not authorize anything. It records history. Whether a decision may be
 *     executed is decided live, by the server, with the administrator's settings.
 *
 * Every component is labeled with how it is known: recomputed here, integrity only,
 * referenced from another tool, missing, or not established.
 */
import type { MathReceiptV1 } from '../quant/phase3b';
import type { AuditEvent } from '../governance/contracts';
import type { BoundRecord, DecisionEvidence } from '../governance/evidence';
import type { TemporalReport } from '../governance/temporal';
import type { SolverEvidence, SolverInput } from '../solver/spec';
import type { IntelligenceInput } from '../quant/intel-kernel';
import type { IntelligenceResult } from '../quant/intelligence';
import type { Evaluation, Facts, Policy, PolicyProblem, ConflictReport } from '../quant/symbolic';

export const PASSPORT_SCHEMA = 'king-passport-1' as const;
export const VERIFICATION_SCHEMA = 'king-passport-verification-1' as const;
export const PASSPORT_VERSION = '1.0.0';

/** Bounds that keep a hostile file from using the machine. The browser page also stops at the byte limit. */
export const PASSPORT_LIMITS = { bytes: 4 * 1024 * 1024, events: 1000, records: 200, plans: 200, policies: 8, theorems: 64, kdplCharacters: 16_000, text: 4_000, list: 64 } as const;

export interface Forecast { p50Days: number; p80Days: number; p95Days: number; meanDays: number | null; deadline: string | null; deadlineProbability: number | null }
export interface PlanClaim { id: string; facts: Facts; outcome: Evaluation['outcome']; eligibility: Evaluation['eligibility']; withheldBy: string[]; authorization: Evaluation['authorization']; trace: Evaluation['trace']; digest: string }
export interface Candidate { id: string; label: string; outcome: { p50Days: number; p80Days: number; p95Days: number; deadlineProbability: number | null } }
export interface TheoremRef { id: string; family: 'policy-authorization' | 'temporal-model'; statement: string; summary: string; axioms: string[]; statusClaimed: string }

export interface FormalSection {
  toolchain: string; leanCommit: string;
  /** What the manifest says. This is a claim carried by the passport, not a result of this verifier. */
  kernelReplayClaimed: string;
  digests: Record<string, string>;
  assumptions: string[];
  evidence: Record<string, unknown>;
  policyTheorems: TheoremRef[];
  temporalTheorems: TheoremRef[];
  provenance: string;
}
export interface ExplorationSection { schemaVersion: string; bounds: Record<string, unknown>; explorations: unknown[]; simulation: unknown; mutations: unknown; randomReference: unknown; differential: unknown; propertyList: unknown[] }

export interface AuthorizationClaim {
  decisionId: string; status: 'BOUND' | 'NOT_VERIFIED';
  requiredApprovals: 1 | 2 | null; approvalsRecorded: number; approvers: string[]; proposer: string | null; expiresAt: string | null;
}

/** The exact input of the decision intelligence run and its result. A verifier runs the input again and compares. */
export interface IntelligenceSection { input: IntelligenceInput; result: IntelligenceResult; statement: string }
export const INTELLIGENCE_SECTION_STATEMENT = 'Decision intelligence chose, stressed and explained plans from the input in this section. It is a computation over estimates. It is not a measurement of real delivery, not a proof, and not authorization: a person must approve any change, and nothing here was executed.';

export interface SolverSection { evidence: SolverEvidence; input: SolverInput; statement: string }

export const SOLVER_SECTION_STATEMENT = 'A constraint solver (Z3) answered the questions in this section outside the app. Its answers are not Lean proofs, not measurements and not authorization. Witnesses and optima are re-checked with exact arithmetic; contradictions are cross-checked where the production engine finds them too.';

export interface Passport {
  schema: typeof PASSPORT_SCHEMA;
  createdAt: string;
  generator: { product: string; passportVersion: string; engineVersion: string; receiptVersion: string; symbolicVersion: string; kdplVersion: string; governanceVersion: string };
  authenticity: { signed: false; statement: string };
  sections: {
    mathematics?: { receipt: MathReceiptV1; assumptions: string[]; forecast: Forecast };
    recovery?: { candidates: Candidate[]; statement: string };
    policy?: { kdplSource: string | null; kdplCanonical: string | null; kdplDigest: string | null; algorithmVersion: string; policies: Policy[]; problems: PolicyProblem[]; report: ConflictReport; reviewDigest: string; plans: PlanClaim[] };
    formal?: FormalSection;
    temporal?: { report: TemporalReport; evidence: DecisionEvidence[]; exploration: ExplorationSection; assumptions: string[] };
    audit?: { tenantId: string; head: { sequence: number; headHash: string } | null; events: AuditEvent[]; records: BoundRecord[] };
    authorization?: { decisions: AuthorizationClaim[]; executionAuthorization: 'NOT_ESTABLISHED'; statement: string };
    /** Optional. Z3 evidence and the exact input it was made from. Older passports do not have it. */
    solver?: SolverSection;
    /** Optional. The input and result of a decision intelligence run. Older passports do not have it. */
    intelligence?: IntelligenceSection;
  };
  limitations: string[];
  digests: { algorithm: 'sha256'; canonicalization: string; sections: Record<string, string>; root: string };
}

/** The proof manifest, as formal-assurance/check.mjs writes it. Only what the passport reads is typed. */
export interface FormalManifest {
  toolchain: string; leanCommit: string; kernelReplay: string; digests: Record<string, string>; assumptions: string[]; evidence: Record<string, unknown>;
  theorems: Array<{ id: string; status: string; statement: string; summary: string; axioms: string[] }>;
  temporal: { schemaVersion: string; bounds: Record<string, unknown>; explorations: unknown[]; simulation: unknown; mutations: unknown; randomReference: unknown; differential: unknown; propertyList: unknown[] };
}

/** The 10 temporal theorems say so in their summary. The 16 others are the policy and authorization theorems. */
export const isTemporalTheorem = (theorem: { summary: string }) => theorem.summary.startsWith('Temporal model:');

export function pickFormal(manifest: FormalManifest): FormalSection {
  const ref = (family: TheoremRef['family']) => (theorem: FormalManifest['theorems'][number]): TheoremRef => ({ id: theorem.id, family, statement: theorem.statement, summary: theorem.summary, axioms: [...theorem.axioms], statusClaimed: theorem.status });
  return {
    toolchain: manifest.toolchain, leanCommit: manifest.leanCommit, kernelReplayClaimed: manifest.kernelReplay, digests: { ...manifest.digests }, assumptions: [...manifest.assumptions], evidence: manifest.evidence,
    policyTheorems: manifest.theorems.filter((theorem) => !isTemporalTheorem(theorem)).map(ref('policy-authorization')),
    temporalTheorems: manifest.theorems.filter(isTemporalTheorem).map(ref('temporal-model')),
    provenance: 'The Lean 4 kernel checked these statements about a model when the app was built (formal-assurance/verify.sh). The kernel was not run again to make this passport, and this passport does not contain the proofs.',
  };
}

export function pickExploration(manifest: FormalManifest): ExplorationSection {
  const { schemaVersion, bounds, explorations, simulation, mutations, randomReference, differential, propertyList } = manifest.temporal;
  return { schemaVersion, bounds, explorations, simulation, mutations, randomReference, differential, propertyList };
}

/** The assumptions under which the temporal results hold. They are written once here so that nobody can edit them quietly. */
export const TEMPORAL_ASSUMPTIONS = [
  'The exploration covers a fixed set of actions up to a fixed depth. Three of the five workflows were not covered completely.',
  'Liveness results hold only under weak fairness: time passes, a closed window is eventually recorded by an approval or execution attempt, Jira answers, and a started rollback finishes.',
  'A trace check decides a rule only when the ledger and the bound decision record supply what the rule needs. Otherwise the answer is NOT_VERIFIED, never a pass.',
  'A cut-off audit tail cannot be detected without a trusted copy of the head hash.',
];

export const STANDARD_LIMITATIONS = [
  'The passport is not signed. A matching digest shows the file is unchanged since it was made; it does not show who made it.',
  'The passport records history. It does not authorize execution. Execution is decided live by the server and the administrator settings.',
  'The Lean theorems are about a model. They are referenced here, not re-proved by the verifier.',
  'The Monte Carlo and critical-path results are recomputed by the same engine that made them. That detects changed inputs and results; it does not detect a flaw in the engine itself.',
  'Forecasts describe a model of Jira data. They are not evidence of real-world accuracy.',
  'Recovery candidate outcomes come from the optimizer in the app and are checked only for agreement with the policy facts.',
];
