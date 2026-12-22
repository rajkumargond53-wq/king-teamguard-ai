import { existsSync, readFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";

// src/lib/formalAssurance.generated.json
var formalAssurance_generated_default = {
	schemaVersion: 1,
	toolchain: "leanprover/lean4:v4.37.0",
	leanCommit: "8ace68f13a4e75a6379035dc8cb6366221ca8c1d",
	kernelReplay: "passed",
	digests: {
		"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
		"implementation": "110656fdc96cebe50ec1611184676361907a6772659a3460d080989bd3825e28",
		"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
	},
	assumptions: [
		"Facts and rules are normalized typed inputs. Numeric ordering covers finite binary64 values. Mandatory rules are supplied by the Lean model.",
		"TypeScript supplies normalized supplemental rules, policy problems and detected conflict groups. Conflict search completeness, parser correctness and source authenticity are outside the proofs.",
		"Approval gate results are trusted inputs from the modeled-plan workflow. Jira identity, permissions, receipt recomputation, time, transaction isolation and replay enforcement are runtime responsibilities.",
		"Proofs exclude sandbox label execution and rollback, numerical forecasting, receipt cryptography and hosted behavior."
	],
	evidence: {
		"policyCases": 190,
		"approvalCases": 90,
		"parserRejections": 3,
		"negativeProofs": 6,
		"mutationTests": [
			{
				"id": "omit-large-contradictions",
				"witnesses": [
					"conditional-three-with-inactive-guard",
					"conditional-three-with-unknown-guard",
					"four-way-contradiction"
				]
			},
			{
				"id": "require-every-guard-for-large-group",
				"witnesses": ["conditional-three-with-inactive-guard", "conditional-three-with-unknown-guard"]
			},
			{
				"id": "mark-inactive-conflict-rows",
				"witnesses": ["conditional-three-with-inactive-guard", "conditional-three-with-unknown-guard"]
			},
			{
				"id": "unknown-guard-becomes-inactive",
				"witnesses": ["conditional-three-with-unknown-guard"]
			},
			{
				"id": "ignore-missing-explicit-evidence",
				"witnesses": ["missing-explicit-evidence"]
			},
			{
				"id": "ignore-unresolved-approval",
				"witnesses": ["unknown-approval"]
			},
			{
				"id": "omit-built-in-rules",
				"witnesses": ["absent-mandatory-scope"]
			}
		],
		"packRoundTrips": 190,
		"caseDigest": "88853c145d55032288f258772c6b66a25c57cd57f33fab3558622687eb48292b",
		"policyComparison": "Outcome, eligibility, approval status and ordered rule result/applicability. Conflict groups are an explicit input.",
		"approvalComparison": "Pure planApprovalProblem guard only. Transition and trusted gate correspondence is by source inspection and runtime tests.",
		"manifestTamperingTests": [
			"statement",
			"approvedAxiomList",
			"unexpectedAxiom",
			"theoremStatus",
			"kernelReplay",
			"policyCases",
			"approvalCases",
			"negativeCases",
			"caseDigest",
			"temporalCounterexample",
			"temporalFixpoint",
			"temporalSurvivor",
			"temporalLiveness",
			"temporalDifferential"
		]
	},
	theorems: [
		{
			"id": "Assurance.eligibilitySoundness",
			"status": "kernel-checked",
			"statement": "Assurance.eligibilitySoundness (problems : Bool) (rows : List Trace) (pass : eligible problems rows = true) :\n  problems = false ∧ ∀ (row : Trace), row ∈ rows → withholding row = false",
			"summary": "Eligibility requires a valid policy and no withholding row.",
			"axioms": ["Quot.sound", "propext"],
			"correspondence": {
				"source": "src/quant/symbolic.ts#conclude",
				"path": "analyzeLive / evaluateEvidence → reviewPlans → evaluateFacts → conclude, or Policy Playground → evaluateFacts",
				"comparison": "Eligibility and each ordered rule verdict are compared against the Forge runtime build."
			}
		},
		{
			"id": "Assurance.missingFlagIsUnknown",
			"status": "kernel-checked",
			"statement": "Assurance.missingFlagIsUnknown (facts : Facts) (name : String) (expected : Bool)\n  (missing : facts.flags name = Evidence.missing) : truth facts (Condition.flag name expected) = Truth.unknown",
			"summary": "A typed missing Boolean fact gives UNKNOWN in an atomic test.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#readFact, #truth",
				"path": "After the TypeScript reader classifies a Boolean fact as missing, its atomic test yields UNKNOWN.",
				"comparison": "Typed evidence is the theorem input. Shape and range validation are checked by fixtures."
			}
		},
		{
			"id": "Assurance.missingNumberIsUnknown",
			"status": "kernel-checked",
			"statement": "Assurance.missingNumberIsUnknown (facts : Facts) (name : String) (op : Comparison) (threshold : Int)\n  (missing : facts.numbers name = Evidence.missing) : truth facts (Condition.number name op threshold) = Truth.unknown",
			"summary": "A typed missing numeric fact gives UNKNOWN in an atomic comparison.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#readFact, #truth",
				"path": "After a numeric fact is classified as missing, a numeric comparison yields UNKNOWN at every threshold.",
				"comparison": "The theorem assumes normalized evidence and does not establish JavaScript input classification."
			}
		},
		{
			"id": "Assurance.unknownGuardProducesUnknown",
			"status": "kernel-checked",
			"statement": "Assurance.unknownGuardProducesUnknown (facts : Facts) (rule : Rule) (guard : Condition)\n  (guarded : rule.guard = some guard) (unknown : truth facts guard = Truth.unknown) :\n  (evaluateRule facts rule).applies = none ∧ (evaluateRule facts rule).outcome = some Truth.unknown",
			"summary": "An unknown guard produces an unresolved, UNKNOWN rule trace before conflict marking.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#evaluateRule",
				"path": "An UNKNOWN guard yields unresolved applicability and UNKNOWN in the unmarked row.",
				"comparison": "The conditional contradiction fixture confirms that an unresolved guard is not treated as inactive."
			}
		},
		{
			"id": "Assurance.missingRequiredProducesUnknown",
			"status": "kernel-checked",
			"statement": "Assurance.missingRequiredProducesUnknown (facts : Facts) (rule : Rule) (item : Fact)\n  (applies : (Option.map (truth facts) rule.guard).getD Truth.yes = Truth.yes) (required : item ∈ rule.evidence)\n  (missing : evidenceState facts item = Truth.unknown)\n  (noConflict : (List.map (evidenceState facts) rule.evidence).contains Truth.conflict = false) :\n  (evaluateRule facts rule).outcome = some Truth.unknown",
			"summary": "An applicable rule with missing required evidence and no conflicting required fact yields UNKNOWN before conflict marking.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#evaluateRule, #readFact",
				"path": "For an applicable rule with no conflicting required evidence, one missing required fact makes its unmarked row UNKNOWN even when the requirement would otherwise be satisfied.",
				"comparison": "Explicit evidence survives the short-circuit cases. Contradiction marking and policy-level precedence are separate."
			}
		},
		{
			"id": "Assurance.unknownEligibilityFailsClosed",
			"status": "kernel-checked",
			"statement": "Assurance.unknownEligibilityFailsClosed (problems : Bool) (rows : List Trace) (row : Trace) (member : row ∈ rows)\n  (stage : row.stage = Stage.eligibility) (unknown : row.outcome = some Truth.unknown) : eligible problems rows = false",
			"summary": "An unknown eligibility rule withholds the candidate.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#readFact, #evaluateRule, #conclude",
				"path": "An eligibility row already marked UNKNOWN causes withholding; separate theorems cover some producers of UNKNOWN.",
				"comparison": "Missing cost, malformed flags, unknown guards and missing approval evidence are covered."
			}
		},
		{
			"id": "Assurance.conflictFailsClosed",
			"status": "kernel-checked",
			"statement": "Assurance.conflictFailsClosed (problems : Bool) (rows : List Trace) (row : Trace) (member : row ∈ rows)\n  (conflict : row.outcome = some Truth.conflict) : eligible problems rows = false",
			"summary": "A conflicting rule withholds the candidate at either stage.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#evaluateRule, #evaluateFacts, #conclude",
				"path": "Observed disagreement and applicable reported contradictions withhold through the same ordered trace.",
				"comparison": "The bounded TypeScript conflict finder supplies groups. Lean independently applies those groups to the trace. Finder completeness is outside the proof."
			}
		},
		{
			"id": "Assurance.mandatoryMonotonicity",
			"status": "kernel-checked",
			"statement": "Assurance.mandatoryMonotonicity (problems : Bool) (required additional : List Trace)\n  (pass : eligible problems (required ++ additional) = true) : eligible problems required = true",
			"summary": "Appending rule results cannot turn failed mandatory eligibility into a pass. Narrowing individual thresholds and changing facts are outside this claim.",
			"axioms": ["Quot.sound", "propext"],
			"correspondence": {
				"source": "src/quant/symbolic.ts#enforceRules, #orderedRules, #conclude",
				"path": "An advisory policy enters through limitsPolicy or validated KDPL; The model establishes append monotonicity on fixed trace results; it does not prove changes to the TypeScript parser or conflict finder preserve trace rows.",
				"comparison": "Canonical and generated cases retain a blocked mandatory rule when supplemental rules pass."
			}
		},
		{
			"id": "Assurance.deterministicEvaluation",
			"status": "kernel-checked",
			"statement": "Assurance.deterministicEvaluation (facts : Facts) (rules : List Rule) (groups : List (List String))\n  (first second : List Trace) (one : evaluate facts rules groups = first) (two : evaluate facts rules groups = second) :\n  first = second",
			"summary": "Functional uniqueness only: two outputs of the same Lean evaluation on identical inputs are equal.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#orderedRules, #evaluateFacts, #conclude",
				"path": "Forge reviews and the local Policy Playground use the same TypeScript evaluator with a fixed rule order.",
				"comparison": "This is functional uniqueness, given two outputs of the same definition. The comparison checks traces, while Lean assumes the supplied order."
			}
		},
		{
			"id": "Assurance.mandatoryNonBypass",
			"status": "kernel-checked",
			"statement": "Assurance.mandatoryNonBypass (facts : Facts) (extra : List Rule) (groups : List (List String)) (problems : Bool)\n  (rule : Rule) (member : rule ∈ mandatoryRules) (failure : withholding (evaluateRule facts rule) = true) :\n  eligible problems (evaluate facts extra groups) = false",
			"summary": "Any failing withholding rule in the built-in list still withholds after adding rules or marking conflicts.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#MANDATORY_POLICY, #enforceRules; src/quant/kdpl.ts#compileKdpl",
				"path": "The evaluator always starts with the built-in rules. Reserved identifiers, forged policy origins, looser KDPL limits and disable syntax are refused.",
				"comparison": "Lean defines the eight actual mandatory rules independently. Fixtures compare their traces and verify the runtime refuses attempted overrides."
			}
		},
		{
			"id": "Assurance.symbolicAuthorizationSafety",
			"status": "kernel-checked",
			"statement": "Assurance.symbolicAuthorizationSafety (problems : Bool) (rows : List Trace)\n  (recorded : approvalsRecorded problems rows = true) :\n  eligible problems rows = true ∧ ∀ (row : Trace), row ∈ rows → outstanding row = false",
			"summary": "The symbolic approvals-recorded result implies eligibility and no outstanding approval rule.",
			"axioms": ["Quot.sound", "propext"],
			"correspondence": {
				"source": "src/quant/symbolic.ts#conclude; src/quant/policy-review.ts#planFacts",
				"path": "The symbolic approvals summary is trace-derived. A recovery search supplies zero recorded approvals. A persisted human approval uses a separate service.",
				"comparison": "Symbolic authorization states are compared, including unknown approval evidence. Approval counts as display metadata are outside the port."
			}
		},
		{
			"id": "Assurance.authorizationSafety",
			"status": "kernel-checked",
			"statement": "Assurance.authorizationSafety (plan : Plan) (actor : String) (now : Nat) (dual : Bool) (checks : ApprovalChecks)\n  (evidence : Freshness) (accepted : nextApproval plan actor now dual checks evidence = some Status.approved) :\n  gate checks = true ∧ approvalProblem plan actor now = none ∧ evidence = Freshness.current",
			"summary": "Model-plan approval requires passing the trusted server gates, current visible evidence and no local approval problem.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/jira-admin-page.js#approveRecoveryPlan; src/governance/plan-approvals.ts#approve, #load, #compare, #change",
				"path": "Forge context → tenant and Jira project checks → saved digest → current evidence → revision and replay claim → modeled approval.",
				"comparison": "The theorem accepts gate results as assumptions. The mapping is by inspection and existing resolver tests for hidden evidence, scope, tamper, replay and concurrent requests."
			}
		},
		{
			"id": "Assurance.distinctDualApproval",
			"status": "kernel-checked",
			"statement": "Assurance.distinctDualApproval (plan : Plan) (actor previous : String) (now : Nat) (first : plan.approvers = [previous])\n  (allowed : approvalProblem plan actor now = none) : actor ≠ previous",
			"summary": "With one prior approval, a candidate for the next approval cannot be that same account.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/plan-rules.ts#planApprovalProblem, #requiredPlanApprovals; src/governance/plan-approvals.ts#approve, #assertPlanIntegrity",
				"path": "The second reviewer cannot be the first reviewer or the proposer; service integrity checks the recorded list against the required count and digest.",
				"comparison": "The pure approval guard is compared for same/different identities and expiry boundaries. The isolated resolver suite exercises the two-reviewer transition."
			}
		},
		{
			"id": "Assurance.dualApprovalHasTwoDistinctReviewers",
			"status": "kernel-checked",
			"statement": "Assurance.dualApprovalHasTwoDistinctReviewers (plan : Plan) (actor : String) (now : Nat) (checks : ApprovalChecks)\n  (evidence : Freshness) (pendingCount : plan.approvers.length < 2)\n  (priorIndependent : ∀ (reviewer : String), reviewer ∈ plan.approvers → reviewer ≠ plan.proposer)\n  (accepted : nextApproval plan actor now true checks evidence = some Status.approved) :\n  ∃ previous, plan.approvers = [previous] ∧ actor ≠ previous ∧ previous ≠ plan.proposer ∧ actor ≠ plan.proposer",
			"summary": "Accepted dual approval with a valid pending approval count yields two distinct reviewers other than the proposer.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/plan-rules.ts#requiredPlanApprovals; src/governance/plan-approvals.ts#approve, #assertPlanIntegrity",
				"path": "The integrity check admits only a below-threshold pending record with prior independent reviewers; a successful dual transition then requires a second distinct reviewer.",
				"comparison": "The model proves the two identities from the persisted-record assumptions. The isolated resolver test drives both approval requests on the same plan."
			}
		},
		{
			"id": "Assurance.legalApprovalTransition",
			"status": "kernel-checked",
			"statement": "Assurance.legalApprovalTransition (plan : Plan) (actor : String) (now : Nat) (dual : Bool) (checks : ApprovalChecks)\n  (evidence : Freshness) (target : Status) (step : nextApproval plan actor now dual checks evidence = some target) :\n  Legal plan.status target",
			"summary": "Modeled approval leaves pending only for approved, expired or stale, or remains pending.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/plan-approvals.ts#approve, #problem, #compare, #change",
				"path": "The modeled-plan approval resolver moves pending plans to pending, approved, expired or stale. Hidden evidence declines the action without closing the plan.",
				"comparison": "Lean proves the transition for the typed gate model. Existing resolver tests cover the actual persisted transitions and compare-and-set contention."
			}
		},
		{
			"id": "Assurance.legalRejectionTransition",
			"status": "kernel-checked",
			"statement": "Assurance.legalRejectionTransition (status : Status) (checks : ApprovalChecks) (target : Status)\n  (step : nextRejection status checks = some target) : Legal status target",
			"summary": "Modeled rejection can move only from pending to rejected.",
			"axioms": ["propext"],
			"correspondence": {
				"source": "src/jira-admin-page.js#rejectRecoveryPlan; src/governance/plan-approvals.ts#reject, #load, #change",
				"path": "Modeled rejection checks reviewer access, digest and revision and only operates on a pending record.",
				"comparison": "The Lean transition is based on the observed service path. It does not add an expiry or replay-key guard to rejection."
			}
		},
		{
			"id": "Assurance.terminalAbsorbing",
			"status": "kernel-checked",
			"statement": "Assurance.terminalAbsorbing (r : Run) (e : Ev) (h : terminal r.life = true) : step r e = none",
			"summary": "Temporal model: rejected, expired, rolled-back, failed and conflict decisions accept no further event.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#reject, #approve, #execute, #rollback; src/governance/temporal.ts#verifyTrace",
				"path": "Every service method refuses a decision in REJECTED, EXPIRED, ROLLED_BACK, FAILED or CONFLICT, and verifyTrace flags any later event as ILLEGAL_TRANSITION.",
				"comparison": "Checked by the Lean-versus-TypeScript trace comparison and by bounded exploration of the real services. Whether the stored status is the real Jira state is a runtime assumption."
			}
		},
		{
			"id": "Assurance.approvalNeedsOpenPending",
			"status": "kernel-checked",
			"statement": "Assurance.approvalNeedsOpenPending (r t : Run) (actor : String) (reached : Bool) (now : Nat)\n  (h : step r (Ev.approve actor reached now) = some t) :\n  r.life = Life.pending ∧ now < r.expiresAt ∧ ¬actor ∈ r.approvers",
			"summary": "Temporal model: an approval is recorded only while the decision is pending, before its expiry, from an account not already recorded.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#approve, src/governance/plan-approvals.ts#approve; src/governance/temporal.ts#verifyTrace",
				"path": "approve refuses any status but PENDING_APPROVAL, any approval at or after the expiry and any repeated account. verifyTrace reports ILLEGAL_TRANSITION, EXPIRED_AUTHORIZATION and DUPLICATE_REVIEWER.",
				"comparison": "Compared on generated traces. Clock correctness is a runtime assumption: the model takes recorded times as given."
			}
		},
		{
			"id": "Assurance.executionNeedsApproval",
			"status": "kernel-checked",
			"statement": "Assurance.executionNeedsApproval (r t : Run) (now : Nat) (h : step r (Ev.intent now) = some t) :\n  r.life = Life.approved ∧ now < r.expiresAt ∧ r.need ≤ r.approvers.length",
			"summary": "Temporal model: execution starts only from approved, before expiry, with the required number of approvals recorded.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#execute; src/governance/temporal.ts#verifyTrace",
				"path": "execute starts only for an APPROVED, unexpired decision whose approvals match the proposal. verifyTrace reports APPROVAL_BYPASS and EXPIRED_AUTHORIZATION.",
				"comparison": "Compared on generated traces and by mutation: dropping the approval or expiry guard is killed by the bounded exploration."
			}
		},
		{
			"id": "Assurance.rollbackNeedsSettled",
			"status": "kernel-checked",
			"statement": "Assurance.rollbackNeedsSettled (r t : Run) (now : Nat) (h : step r (Ev.undoIntent now) = some t) :\n  settled r.life = true ∧ r.undo = Undo.idle",
			"summary": "Temporal model: a rollback starts only from executed or partial with no earlier rollback.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#rollback, #verifiedRollbackChanges; src/governance/temporal.ts#verifyTrace",
				"path": "rollback is allowed only for EXECUTED or PARTIAL with no earlier rollback status. verifyTrace reports INVALID_ROLLBACK.",
				"comparison": "Compared on generated traces. Rollback truth against live Jira is outside the proof."
			}
		},
		{
			"id": "Assurance.statusNeverGoesDown",
			"status": "kernel-checked",
			"statement": "Assurance.statusNeverGoesDown (r t : Run) (e : Ev) (h : step r e = some t) : t.life = r.life ∨ rank r.life < rank t.life",
			"summary": "Temporal model: every event keeps the status or moves it up the lifecycle order, so no status repeats.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/temporal.ts#LIFECYCLE",
				"path": "The lifecycle table has no row that returns to an earlier status. A repeat is flagged as ILLEGAL_TRANSITION or REPLAY.",
				"comparison": "Compared on generated traces. The rank is a property of the model table."
			}
		},
		{
			"id": "Assurance.termsNeverChange",
			"status": "kernel-checked",
			"statement": "Assurance.termsNeverChange (r t : Run) (e : Ev) (h : step r e = some t) :\n  t.need = r.need ∧ t.independent = r.independent ∧ t.expiresAt = r.expiresAt",
			"summary": "Temporal model: required approvals, independence and expiry are never changed by an event.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#propose; src/governance/temporal.ts#TraceContext",
				"path": "The approval count, independence and expiry are saved with the proposal and no later method rewrites them.",
				"comparison": "Source inspection and the exploration of the real services. A change of stored terms outside these methods is a storage assumption."
			}
		},
		{
			"id": "Assurance.approvalsBeforeProgress",
			"status": "kernel-checked",
			"statement": "Assurance.approvalsBeforeProgress (start r : Run) (hs : Fresh start) (h : Reach start r)\n  (p : progressed r.life = true) : start.need ≤ r.approvers.length",
			"summary": "Temporal model: every reachable approved, executing, executed, partial, rolled-back, conflict or failed decision has at least the saved number of approvals.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#approve, #execute; src/governance/temporal.ts#verifyTrace",
				"path": "No decision reaches APPROVED, EXECUTING or later without the saved number of approvals. verifyTrace reports APPROVAL_BYPASS.",
				"comparison": "Compared on generated traces and by dual-as-single mutations killed in bounded exploration."
			}
		},
		{
			"id": "Assurance.reviewersAreDistinct",
			"status": "kernel-checked",
			"statement": "Assurance.reviewersAreDistinct (start r : Run) (hs : Fresh start) (h : Reach start r) : r.approvers.Nodup",
			"summary": "Temporal model: no account is recorded twice as an approver on any reachable decision.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#approve; src/governance/plan-rules.ts#planApprovalProblem; src/governance/temporal.ts#verifyTrace",
				"path": "An account already recorded cannot approve again. verifyTrace reports DUPLICATE_REVIEWER.",
				"comparison": "Compared on generated traces and by duplicate-reviewer mutations killed in bounded exploration. Account identity comes from Jira."
			}
		},
		{
			"id": "Assurance.proposerNeverApproves",
			"status": "kernel-checked",
			"statement": "Assurance.proposerNeverApproves (start r : Run) (hs : Fresh start) (h : Reach start r)\n  (ind : start.independent = true) : ¬r.proposer ∈ r.approvers",
			"summary": "Temporal model: when independent approval is saved, the proposer is never among the approvers of a reachable decision.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#approve; src/governance/plan-rules.ts#planApprovalProblem; src/governance/temporal.ts#verifyTrace",
				"path": "The proposer is refused when independent approval is saved. verifyTrace reports SELF_APPROVAL.",
				"comparison": "Compared on generated traces and by self-approval mutations killed in bounded exploration."
			}
		},
		{
			"id": "Assurance.rolledBackWasVerified",
			"status": "kernel-checked",
			"statement": "Assurance.rolledBackWasVerified (start r : Run) (hs : Fresh start) (h : Reach start r) (rb : r.life = Life.rolledBack) :\n  r.undo = Undo.verified",
			"summary": "Temporal model: a reachable rolled-back decision has a verified rollback result.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#rollback, #verifiedRollbackChanges; src/governance/temporal.ts#verifyTrace",
				"path": "ROLLED_BACK is recorded only by a rollback result after verified changes. verifyTrace allows ROLLBACK_RESULT only after ROLLBACK_INTENT.",
				"comparison": "Compared on generated traces. Verification against live Jira is a runtime assumption."
			}
		}
	],
	temporal: {
		"schemaVersion": "king-temporal-run-1",
		"bounds": {
			"explorationDepth": 7,
			"mutationDepth": 6,
			"maxStatesPerWorkflow": 4e4,
			"actors": [
				"proposer",
				"a",
				"b"
			],
			"clockReadings": 3
		},
		"explorations": [
			{
				"id": "decision-single",
				"workflow": "sandbox decision, single approval",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"approve(a,x)",
					"approve(a,y)",
					"approve(b,x)",
					"reject(a)",
					"execute(k1)",
					"execute(k2)",
					"reconcile",
					"rollback",
					"clock+31s",
					"clock+2h",
					"jira:fail-writes",
					"jira:external-edit",
					"policy:change"
				],
				"depth": 7,
				"states": 2616,
				"transitions": 23985,
				"fixpoint": false,
				"truncatedByStateLimit": false,
				"errorCodes": {
					"NOT_FOUND": 216,
					"DUPLICATE_DECISION": 1040,
					"POLICY_OR_APPROVAL_STALE": 2974,
					"INVALID_STATE": 9570,
					"POLICY_BLOCKED": 547,
					"DECISION_EXPIRED": 2879,
					"STALE_SNAPSHOT": 64,
					"ROLLBACK_CONFLICT": 1456,
					"EXECUTION_STILL_PENDING": 104
				},
				"eventTypes": {
					"PROPOSED": 12,
					"APPROVAL_RECORDED": 48,
					"REJECTED": 24,
					"EXECUTION_INTENT": 64,
					"EXECUTION_RESULT": 32,
					"EXPIRED": 192,
					"ROLLBACK_INTENT": 264,
					"ROLLBACK_RESULT": 264,
					"EXECUTION_RECONCILIATION_REQUIRED": 32,
					"ROLLBACK_CONFLICT": 176,
					"EXECUTION_RECONCILED": 72
				},
				"counterexample": null
			},
			{
				"id": "decision-dual",
				"workflow": "sandbox decision, dual approval",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"approve(a,x)",
					"approve(a,y)",
					"approve(b,x)",
					"reject(a)",
					"execute(k1)",
					"execute(k2)",
					"reconcile",
					"rollback",
					"clock+31s",
					"clock+2h",
					"jira:fail-writes",
					"jira:external-edit",
					"policy:change"
				],
				"depth": 7,
				"states": 2347,
				"transitions": 19515,
				"fixpoint": false,
				"truncatedByStateLimit": false,
				"errorCodes": {
					"NOT_FOUND": 216,
					"DUPLICATE_DECISION": 851,
					"SELF_APPROVAL_NOT_ALLOWED": 210,
					"POLICY_OR_APPROVAL_STALE": 2470,
					"INVALID_STATE": 7130,
					"POLICY_BLOCKED": 438,
					"REPLAY_OR_DUPLICATE_APPROVER": 80,
					"DECISION_EXPIRED": 3495,
					"STALE_SNAPSHOT": 80,
					"ROLLBACK_CONFLICT": 200,
					"EXECUTION_STILL_PENDING": 56
				},
				"eventTypes": {
					"PROPOSED": 12,
					"APPROVAL_RECORDED": 100,
					"REJECTED": 120,
					"EXPIRED": 374,
					"EXECUTION_INTENT": 80,
					"EXECUTION_RESULT": 40,
					"ROLLBACK_INTENT": 208,
					"ROLLBACK_RESULT": 208,
					"EXECUTION_RECONCILIATION_REQUIRED": 40,
					"ROLLBACK_CONFLICT": 72,
					"EXECUTION_RECONCILED": 16
				},
				"counterexample": null
			},
			{
				"id": "decision-multi",
				"workflow": "sandbox decision, two fields, single approval",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"approve(a,x)",
					"approve(a,y)",
					"approve(b,x)",
					"reject(a)",
					"execute(k1)",
					"execute(k2)",
					"reconcile",
					"rollback",
					"clock+31s",
					"clock+2h",
					"jira:fail-writes",
					"jira:external-edit",
					"policy:change",
					"jira:partial-write"
				],
				"depth": 7,
				"states": 5455,
				"transitions": 44800,
				"fixpoint": false,
				"truncatedByStateLimit": false,
				"errorCodes": {
					"NOT_FOUND": 432,
					"DUPLICATE_DECISION": 1919,
					"POLICY_OR_APPROVAL_STALE": 5168,
					"INVALID_STATE": 16621,
					"POLICY_BLOCKED": 857,
					"DECISION_EXPIRED": 4850,
					"STALE_SNAPSHOT": 128,
					"ROLLBACK_CONFLICT": 1736,
					"EXECUTION_STILL_PENDING": 360
				},
				"eventTypes": {
					"PROPOSED": 24,
					"APPROVAL_RECORDED": 96,
					"REJECTED": 48,
					"EXECUTION_INTENT": 128,
					"EXECUTION_RESULT": 32,
					"EXPIRED": 364,
					"ROLLBACK_INTENT": 456,
					"ROLLBACK_RESULT": 456,
					"EXECUTION_RECONCILIATION_REQUIRED": 96,
					"ROLLBACK_CONFLICT": 240,
					"EXECUTION_RECONCILED": 192
				},
				"counterexample": null
			},
			{
				"id": "plan-single",
				"workflow": "modeled plan, single approval",
				"actions": [
					"approve(proposer,x)",
					"approve(a,x)",
					"approve(a,y)",
					"approve(b,x)",
					"reject(a)",
					"clock+2h",
					"evidence:changed",
					"evidence:hidden",
					"evidence:current"
				],
				"depth": 7,
				"states": 60,
				"transitions": 540,
				"fixpoint": true,
				"truncatedByStateLimit": false,
				"errorCodes": {
					"SELF_APPROVAL_NOT_ALLOWED": 6,
					"INVALID_STATE": 270,
					"DECISION_EXPIRED": 99,
					"STALE_EVIDENCE": 183,
					"PLAN_EVIDENCE_NOT_VISIBLE": 3
				},
				"eventTypes": {
					"PLAN_APPROVAL_RECORDED": 3,
					"PLAN_REJECTED": 6,
					"PLAN_EXPIRED": 9,
					"PLAN_STALE": 3
				},
				"counterexample": null
			},
			{
				"id": "plan-dual",
				"workflow": "modeled plan, dual approval",
				"actions": [
					"approve(proposer,x)",
					"approve(a,x)",
					"approve(a,y)",
					"approve(b,x)",
					"reject(a)",
					"clock+2h",
					"evidence:changed",
					"evidence:hidden",
					"evidence:current"
				],
				"depth": 7,
				"states": 147,
				"transitions": 1323,
				"fixpoint": true,
				"truncatedByStateLimit": false,
				"errorCodes": {
					"SELF_APPROVAL_NOT_ALLOWED": 24,
					"DUPLICATE_APPROVER": 30,
					"INVALID_STATE": 615,
					"DECISION_EXPIRED": 231,
					"STALE_EVIDENCE": 427,
					"PLAN_EVIDENCE_NOT_VISIBLE": 7
				},
				"eventTypes": {
					"PLAN_APPROVAL_RECORDED": 7,
					"PLAN_REJECTED": 24,
					"PLAN_EXPIRED": 21,
					"PLAN_STALE": 7
				},
				"counterexample": null
			}
		],
		"simulation": {
			"realSteps": 209,
			"distinctObserved": 209,
			"unmatched": [],
			"tableEventsObserved": 15,
			"tableEvents": 16,
			"tableEventsNotObserved": ["plan:PLAN_PROPOSED"]
		},
		"propertyList": [
			{
				"id": "B1",
				"name": "Final statuses are absorbing",
				"kind": "safety",
				"statement": "Once a decision is REJECTED, EXPIRED, ROLLED_BACK, FAILED or CONFLICT (plans: also APPROVED or STALE), no later event changes its status.",
				"families": ["decision", "plan"],
				"guards": ["GovernanceService.*", "PlanApprovalService.*"]
			},
			{
				"id": "B2",
				"name": "No approval after a decision closed",
				"kind": "safety",
				"statement": "No approval is recorded once the decision is not waiting for approval.",
				"families": ["decision", "plan"],
				"guards": ["planApprovalProblem", "GovernanceService.approve"]
			},
			{
				"id": "B3",
				"name": "No execution without the required approvals",
				"kind": "safety",
				"statement": "The status never reaches EXECUTING, EXECUTED or ROLLED_BACK with fewer approvals than the proposal requires.",
				"families": ["decision"],
				"guards": ["GovernanceService.execute", "approvalsMatchProposal"]
			},
			{
				"id": "B4",
				"name": "Rollback result follows a verified rollback",
				"kind": "safety",
				"statement": "ROLLED_BACK is reached only after a rollback intent and a verified result.",
				"families": ["decision"],
				"guards": ["GovernanceService.rollback", "verifiedRollbackChanges"]
			},
			{
				"id": "B5",
				"name": "Rollback starts only from EXECUTED or PARTIAL",
				"kind": "safety",
				"statement": "A rollback intent is recorded only when the status is EXECUTED or PARTIAL.",
				"families": ["decision"],
				"guards": ["verifiedRollbackChanges"]
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"statement": "Whenever a decision is waiting for approval, it later leaves that status.",
				"families": ["decision", "plan"],
				"guards": [
					"GovernanceService.approve",
					"PlanApprovalService.approve",
					"planApprovalProblem"
				]
			},
			{
				"id": "L2",
				"name": "Execution eventually settles",
				"kind": "liveness",
				"statement": "Whenever a decision is EXECUTING, it later reaches EXECUTED, FAILED, PARTIAL or CONFLICT.",
				"families": ["decision"],
				"guards": ["GovernanceService.execute", "GovernanceService.reconcile"]
			},
			{
				"id": "L3",
				"name": "A pending rollback eventually resolves",
				"kind": "liveness",
				"statement": "Whenever a rollback intent is recorded, a rollback result is later recorded.",
				"families": ["decision"],
				"guards": ["GovernanceService.rollback"]
			}
		],
		"properties": [
			{
				"id": "B1",
				"name": "Final statuses are absorbing",
				"kind": "safety",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 82,
				"productEdges": 221,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B2",
				"name": "No approval after a decision closed",
				"kind": "safety",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 82,
				"productEdges": 221,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B3",
				"name": "No execution without the required approvals",
				"kind": "safety",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 82,
				"productEdges": 221,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B4",
				"name": "Rollback result follows a verified rollback",
				"kind": "safety",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 82,
				"productEdges": 221,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B5",
				"name": "Rollback starts only from EXECUTED or PARTIAL",
				"kind": "safety",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 82,
				"productEdges": 221,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": ["time-passes", "expiry-recorded"],
				"holds": true,
				"productStates": 88,
				"productEdges": 243,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "decision",
				"required": 1,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 88,
				"productEdges": 243,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PROPOSED→PENDING_APPROVAL",
						"TICK→PENDING_APPROVAL (window closed)"
					],
					"cycle": ["IDLE→PENDING_APPROVAL (window closed)"],
					"explanation": "After 3 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a decision is waiting for approval, it later leaves that status."
				}
			},
			{
				"id": "L2",
				"name": "Execution eventually settles",
				"kind": "liveness",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": ["jira-answers"],
				"holds": true,
				"productStates": 99,
				"productEdges": 314,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L2",
				"name": "Execution eventually settles",
				"kind": "liveness",
				"family": "decision",
				"required": 1,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 99,
				"productEdges": 314,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PROPOSED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→APPROVED",
						"EXECUTION_INTENT→EXECUTING",
						"TICK→EXECUTING (window closed)"
					],
					"cycle": ["EXECUTION_RECONCILIATION_REQUIRED→EXECUTING (window closed)"],
					"explanation": "After 5 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a decision is EXECUTING, it later reaches EXECUTED, FAILED, PARTIAL or CONFLICT."
				}
			},
			{
				"id": "L3",
				"name": "A pending rollback eventually resolves",
				"kind": "liveness",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": ["rollback-completes"],
				"holds": true,
				"productStates": 96,
				"productEdges": 275,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L3",
				"name": "A pending rollback eventually resolves",
				"kind": "liveness",
				"family": "decision",
				"required": 1,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 96,
				"productEdges": 275,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PROPOSED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→APPROVED",
						"EXECUTION_INTENT→EXECUTING",
						"EXECUTION_RESULT→EXECUTED",
						"ROLLBACK_INTENT→EXECUTED[rollback pending]",
						"TICK→EXECUTED[rollback pending] (window closed)"
					],
					"cycle": ["IDLE→EXECUTED[rollback pending] (window closed)"],
					"explanation": "After 7 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a rollback intent is recorded, a rollback result is later recorded."
				}
			},
			{
				"id": "B1",
				"name": "Final statuses are absorbing",
				"kind": "safety",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 92,
				"productEdges": 241,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B2",
				"name": "No approval after a decision closed",
				"kind": "safety",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 92,
				"productEdges": 241,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B3",
				"name": "No execution without the required approvals",
				"kind": "safety",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 92,
				"productEdges": 241,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B4",
				"name": "Rollback result follows a verified rollback",
				"kind": "safety",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 92,
				"productEdges": 241,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B5",
				"name": "Rollback starts only from EXECUTED or PARTIAL",
				"kind": "safety",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 92,
				"productEdges": 241,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": ["time-passes", "expiry-recorded"],
				"holds": true,
				"productStates": 104,
				"productEdges": 287,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "decision",
				"required": 2,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 104,
				"productEdges": 287,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PROPOSED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→PENDING_APPROVAL",
						"TICK→PENDING_APPROVAL (window closed)"
					],
					"cycle": ["IDLE→PENDING_APPROVAL (window closed)"],
					"explanation": "After 4 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a decision is waiting for approval, it later leaves that status."
				}
			},
			{
				"id": "L2",
				"name": "Execution eventually settles",
				"kind": "liveness",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": ["jira-answers"],
				"holds": true,
				"productStates": 109,
				"productEdges": 334,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L2",
				"name": "Execution eventually settles",
				"kind": "liveness",
				"family": "decision",
				"required": 2,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 109,
				"productEdges": 334,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PROPOSED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→APPROVED",
						"EXECUTION_INTENT→EXECUTING",
						"TICK→EXECUTING (window closed)"
					],
					"cycle": ["EXECUTION_RECONCILIATION_REQUIRED→EXECUTING (window closed)"],
					"explanation": "After 6 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a decision is EXECUTING, it later reaches EXECUTED, FAILED, PARTIAL or CONFLICT."
				}
			},
			{
				"id": "L3",
				"name": "A pending rollback eventually resolves",
				"kind": "liveness",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": ["rollback-completes"],
				"holds": true,
				"productStates": 106,
				"productEdges": 295,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L3",
				"name": "A pending rollback eventually resolves",
				"kind": "liveness",
				"family": "decision",
				"required": 2,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 106,
				"productEdges": 295,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PROPOSED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→APPROVED",
						"EXECUTION_INTENT→EXECUTING",
						"EXECUTION_RESULT→EXECUTED",
						"ROLLBACK_INTENT→EXECUTED[rollback pending]",
						"TICK→EXECUTED[rollback pending] (window closed)"
					],
					"cycle": ["IDLE→EXECUTED[rollback pending] (window closed)"],
					"explanation": "After 8 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a rollback intent is recorded, a rollback result is later recorded."
				}
			},
			{
				"id": "B1",
				"name": "Final statuses are absorbing",
				"kind": "safety",
				"family": "plan",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 24,
				"productEdges": 50,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B2",
				"name": "No approval after a decision closed",
				"kind": "safety",
				"family": "plan",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 24,
				"productEdges": 50,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "plan",
				"required": 1,
				"withFairness": true,
				"fairness": ["time-passes", "expiry-recorded"],
				"holds": true,
				"productStates": 32,
				"productEdges": 80,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "plan",
				"required": 1,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 32,
				"productEdges": 80,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PLAN_PROPOSED→PENDING_APPROVAL",
						"TICK→PENDING_APPROVAL (window closed)"
					],
					"cycle": ["IDLE→PENDING_APPROVAL (window closed)"],
					"explanation": "After 3 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a decision is waiting for approval, it later leaves that status."
				}
			},
			{
				"id": "B1",
				"name": "Final statuses are absorbing",
				"kind": "safety",
				"family": "plan",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 39,
				"productEdges": 81,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B2",
				"name": "No approval after a decision closed",
				"kind": "safety",
				"family": "plan",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 39,
				"productEdges": 81,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "plan",
				"required": 2,
				"withFairness": true,
				"fairness": ["time-passes", "expiry-recorded"],
				"holds": true,
				"productStates": 55,
				"productEdges": 143,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "plan",
				"required": 2,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 55,
				"productEdges": 143,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PLAN_PROPOSED→PENDING_APPROVAL",
						"PLAN_APPROVAL_RECORDED→PENDING_APPROVAL",
						"TICK→PENDING_APPROVAL (window closed)"
					],
					"cycle": ["IDLE→PENDING_APPROVAL (window closed)"],
					"explanation": "After 4 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a decision is waiting for approval, it later leaves that status."
				}
			}
		],
		"tableMutants": [
			{
				"id": "approve-after-expiry",
				"description": "An expired decision can still record an approval.",
				"family": "decision",
				"expected": ["B1", "B2"],
				"violated": ["B1", "B2"],
				"killed": true
			},
			{
				"id": "execute-without-approval",
				"description": "Execution can start while the decision is still pending.",
				"family": "decision",
				"expected": ["B3"],
				"violated": ["B3"],
				"killed": true
			},
			{
				"id": "rollback-from-conflict",
				"description": "A rollback can start from CONFLICT.",
				"family": "decision",
				"expected": ["B5"],
				"violated": ["B5", "L3"],
				"killed": true
			},
			{
				"id": "plan-cannot-expire",
				"description": "Nothing records an expired plan.",
				"family": "plan",
				"expected": ["L1"],
				"violated": ["L1"],
				"killed": true
			},
			{
				"id": "execution-cannot-settle",
				"description": "Execution has no decisive result.",
				"family": "decision",
				"expected": ["L2"],
				"violated": ["L2"],
				"killed": true
			},
			{
				"id": "rollback-cannot-finish",
				"description": "A rollback intent has no result.",
				"family": "decision",
				"expected": ["L3"],
				"violated": ["L3"],
				"killed": true
			},
			{
				"id": "rejected-reopens",
				"description": "A rejected plan can be approved later.",
				"family": "plan",
				"expected": ["B1", "B2"],
				"violated": ["B1", "B2"],
				"killed": true
			}
		],
		"mutations": [
			{
				"id": "decision-self-approval",
				"description": "Drop the proposer check when approving a sandbox decision.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, dual approval",
				"invariant": "temporal:SELF_APPROVAL",
				"actions": ["propose", "approve(proposer,x)"],
				"explanation": "Account acct-proposer proposed this decision and was also recorded as its approver.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, dual approval",
					"invariant": "temporal:SELF_APPROVAL",
					"actions": ["propose", "approve(proposer,x)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T4",
							"code": "SELF_APPROVAL",
							"name": "Proposer does not approve"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PROPOSED",
							"outcome": "pending approval",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "APPROVAL_RECORDED",
							"outcome": "PENDING_APPROVAL",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "Account acct-proposer proposed this decision and was also recorded as its approver."
					},
					"explanation": "Account acct-proposer proposed this decision and was also recorded as its approver."
				}
			},
			{
				"id": "decision-duplicate-reviewer",
				"description": "Allow the same account to approve twice with a fresh replay key.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, dual approval",
				"invariant": "temporal:DUPLICATE_REVIEWER",
				"actions": [
					"propose",
					"approve(a,x)",
					"approve(a,y)"
				],
				"explanation": "Account acct-a was recorded as an approver a second time.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, dual approval",
					"invariant": "temporal:DUPLICATE_REVIEWER",
					"actions": [
						"propose",
						"approve(a,x)",
						"approve(a,y)"
					],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T3",
							"code": "DUPLICATE_REVIEWER",
							"name": "Distinct reviewers"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 2,
						"sequence": 3,
						"trace": [
							{
								"index": 0,
								"sequence": 1,
								"eventType": "PROPOSED",
								"outcome": "pending approval",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 1,
								"sequence": 2,
								"eventType": "APPROVAL_RECORDED",
								"outcome": "PENDING_APPROVAL",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 2,
								"sequence": 3,
								"eventType": "APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							}
						],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": ["acct-a"],
							"rollback": "none"
						},
						"explanation": "Account acct-a was recorded as an approver a second time."
					},
					"explanation": "Account acct-a was recorded as an approver a second time."
				}
			},
			{
				"id": "decision-dual-as-single",
				"description": "Mark a dual-approval decision approved after one approval.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, dual approval",
				"invariant": "temporal:APPROVAL_BYPASS",
				"actions": ["propose", "approve(a,x)"],
				"explanation": "APPROVAL_RECORDED moved the decision forward without the approvals it needs. 1 approval(s) recorded, 2 needed.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, dual approval",
					"invariant": "temporal:APPROVAL_BYPASS",
					"actions": ["propose", "approve(a,x)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T2",
							"code": "APPROVAL_BYPASS",
							"name": "No approval bypass"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PROPOSED",
							"outcome": "pending approval",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "APPROVAL_RECORDED",
							"outcome": "APPROVED",
							"actor": "acct-a",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "APPROVAL_RECORDED moved the decision forward without the approvals it needs. 1 approval(s) recorded, 2 needed."
					},
					"explanation": "APPROVAL_RECORDED moved the decision forward without the approvals it needs. 1 approval(s) recorded, 2 needed."
				}
			},
			{
				"id": "decision-approval-after-expiry",
				"description": "Accept an approval after the proposal expired.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, single approval",
				"invariant": "temporal:EXPIRED_AUTHORIZATION",
				"actions": [
					"propose",
					"clock+2h",
					"approve(proposer,x)"
				],
				"explanation": "APPROVAL_RECORDED happened after the approval window closed. The approval is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, single approval",
					"invariant": "temporal:EXPIRED_AUTHORIZATION",
					"actions": [
						"propose",
						"clock+2h",
						"approve(proposer,x)"
					],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T5",
							"code": "EXPIRED_AUTHORIZATION",
							"name": "No authority after expiry"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PROPOSED",
							"outcome": "pending approval",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "APPROVAL_RECORDED",
							"outcome": "APPROVED",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T02:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "APPROVAL_RECORDED happened after the approval window closed. The approval is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z."
					},
					"explanation": "APPROVAL_RECORDED happened after the approval window closed. The approval is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z."
				}
			},
			{
				"id": "decision-execute-after-expiry",
				"description": "Start execution after approval expired.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, single approval",
				"invariant": "temporal:EXPIRED_AUTHORIZATION",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"clock+2h",
					"execute(k1)"
				],
				"explanation": "EXECUTION_INTENT happened after the approval window closed. Execution is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, single approval",
					"invariant": "temporal:EXPIRED_AUTHORIZATION",
					"actions": [
						"propose",
						"approve(proposer,x)",
						"clock+2h",
						"execute(k1)"
					],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T5",
							"code": "EXPIRED_AUTHORIZATION",
							"name": "No authority after expiry"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 2,
						"sequence": 3,
						"trace": [
							{
								"index": 0,
								"sequence": 1,
								"eventType": "PROPOSED",
								"outcome": "pending approval",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 1,
								"sequence": 2,
								"eventType": "APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 2,
								"sequence": 3,
								"eventType": "EXECUTION_INTENT",
								"outcome": "14864370e37954b16a04d1162c5c430aa78f93f64f56cf42021b415520d91fef",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T02:00:00.000Z"
							}
						],
						"stateBefore": {
							"status": "APPROVED",
							"approvers": ["acct-proposer"],
							"rollback": "none"
						},
						"explanation": "EXECUTION_INTENT happened after the approval window closed. Execution is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z."
					},
					"explanation": "EXECUTION_INTENT happened after the approval window closed. Execution is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z."
				}
			},
			{
				"id": "decision-silent-approval",
				"description": "Approve without writing the audit event.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, single approval",
				"invariant": "temporal:APPROVAL_BYPASS",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"execute(k1)"
				],
				"explanation": "EXECUTION_INTENT moved the decision forward without the approvals it needs. Execution started while the decision was still waiting for approval.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, single approval",
					"invariant": "temporal:APPROVAL_BYPASS",
					"actions": [
						"propose",
						"approve(proposer,x)",
						"execute(k1)"
					],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T2",
							"code": "APPROVAL_BYPASS",
							"name": "No approval bypass"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PROPOSED",
							"outcome": "pending approval",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "EXECUTION_INTENT",
							"outcome": "14864370e37954b16a04d1162c5c430aa78f93f64f56cf42021b415520d91fef",
							"actor": "acct-a",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "EXECUTION_INTENT moved the decision forward without the approvals it needs. Execution started while the decision was still waiting for approval."
					},
					"explanation": "EXECUTION_INTENT moved the decision forward without the approvals it needs. Execution started while the decision was still waiting for approval."
				}
			},
			{
				"id": "decision-rollback-any-status",
				"description": "Allow rollback from any status that has an execution record.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, two fields, single approval",
				"invariant": "temporal:INVALID_ROLLBACK",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"jira:partial-write",
					"execute(k1)",
					"rollback"
				],
				"explanation": "ROLLBACK_INTENT is not a valid rollback step here. Status EXECUTING with rollback none does not allow it.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, two fields, single approval",
					"invariant": "temporal:INVALID_ROLLBACK",
					"actions": [
						"propose",
						"approve(proposer,x)",
						"jira:partial-write",
						"execute(k1)",
						"rollback"
					],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T8",
							"code": "INVALID_ROLLBACK",
							"name": "Rollback only after verified execution"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 4,
						"sequence": 5,
						"trace": [
							{
								"index": 0,
								"sequence": 1,
								"eventType": "PROPOSED",
								"outcome": "pending approval",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 1,
								"sequence": 2,
								"eventType": "APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 2,
								"sequence": 3,
								"eventType": "EXECUTION_INTENT",
								"outcome": "8059f66fb74060ae83948bdbeb5d82cb049e246b3b1fba5fa6ffc7fdfe1e88da",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 3,
								"sequence": 4,
								"eventType": "EXECUTION_RECONCILIATION_REQUIRED",
								"outcome": "unresolved Jira state; ambiguous responses=1; unreadable issues=0",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 4,
								"sequence": 5,
								"eventType": "ROLLBACK_INTENT",
								"outcome": "rollback intent",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							}
						],
						"stateBefore": {
							"status": "EXECUTING",
							"approvers": ["acct-proposer"],
							"rollback": "none"
						},
						"explanation": "ROLLBACK_INTENT is not a valid rollback step here. Status EXECUTING with rollback none does not allow it."
					},
					"explanation": "ROLLBACK_INTENT is not a valid rollback step here. Status EXECUTING with rollback none does not allow it."
				}
			},
			{
				"id": "decision-rollback-twice",
				"description": "Allow a second rollback after a verified one.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, single approval",
				"invariant": "temporal:INVALID_ROLLBACK",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"execute(k1)",
					"rollback",
					"rollback"
				],
				"explanation": "ROLLBACK_CONFLICT is not a valid rollback step here. Status ROLLED_BACK with rollback verified does not allow it.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, single approval",
					"invariant": "temporal:INVALID_ROLLBACK",
					"actions": [
						"propose",
						"approve(proposer,x)",
						"execute(k1)",
						"rollback",
						"rollback"
					],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T8",
							"code": "INVALID_ROLLBACK",
							"name": "Rollback only after verified execution"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 6,
						"sequence": 7,
						"trace": [
							{
								"index": 0,
								"sequence": 1,
								"eventType": "PROPOSED",
								"outcome": "pending approval",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 1,
								"sequence": 2,
								"eventType": "APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 2,
								"sequence": 3,
								"eventType": "EXECUTION_INTENT",
								"outcome": "14864370e37954b16a04d1162c5c430aa78f93f64f56cf42021b415520d91fef",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 3,
								"sequence": 4,
								"eventType": "EXECUTION_RESULT",
								"outcome": "EXECUTED",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 4,
								"sequence": 5,
								"eventType": "ROLLBACK_INTENT",
								"outcome": "rollback intent",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 5,
								"sequence": 6,
								"eventType": "ROLLBACK_RESULT",
								"outcome": "ROLLED_BACK",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 6,
								"sequence": 7,
								"eventType": "ROLLBACK_CONFLICT",
								"outcome": "current field differs from recorded post-state",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							}
						],
						"stateBefore": {
							"status": "ROLLED_BACK",
							"approvers": ["acct-proposer"],
							"rollback": "verified"
						},
						"explanation": "ROLLBACK_CONFLICT is not a valid rollback step here. Status ROLLED_BACK with rollback verified does not allow it."
					},
					"explanation": "ROLLBACK_CONFLICT is not a valid rollback step here. Status ROLLED_BACK with rollback verified does not allow it."
				}
			},
			{
				"id": "plan-duplicate-approver",
				"description": "Drop the duplicate-approver rule for plans.",
				"equivalent": null,
				"killed": true,
				"workflow": "modeled plan, dual approval",
				"invariant": "temporal:DUPLICATE_REVIEWER",
				"actions": ["approve(a,x)", "approve(a,y)"],
				"explanation": "Account acct-a was recorded as an approver a second time.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "modeled plan, dual approval",
					"invariant": "temporal:DUPLICATE_REVIEWER",
					"actions": ["approve(a,x)", "approve(a,y)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T3",
							"code": "DUPLICATE_REVIEWER",
							"name": "Distinct reviewers"
						},
						"decisionId": "plan-1",
						"family": "plan",
						"atIndex": 2,
						"sequence": 3,
						"trace": [
							{
								"index": 0,
								"sequence": 1,
								"eventType": "PLAN_PROPOSED",
								"outcome": "PENDING_APPROVAL",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 1,
								"sequence": 2,
								"eventType": "PLAN_APPROVAL_RECORDED",
								"outcome": "PENDING_APPROVAL",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 2,
								"sequence": 3,
								"eventType": "PLAN_APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							}
						],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": ["acct-a"],
							"rollback": "none"
						},
						"explanation": "Account acct-a was recorded as an approver a second time."
					},
					"explanation": "Account acct-a was recorded as an approver a second time."
				}
			},
			{
				"id": "plan-self-approval",
				"description": "Drop the proposer rule for plans.",
				"equivalent": null,
				"killed": true,
				"workflow": "modeled plan, single approval",
				"invariant": "temporal:SELF_APPROVAL",
				"actions": ["approve(proposer,x)"],
				"explanation": "Account acct-proposer proposed this decision and was also recorded as its approver.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "modeled plan, single approval",
					"invariant": "temporal:SELF_APPROVAL",
					"actions": ["approve(proposer,x)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T4",
							"code": "SELF_APPROVAL",
							"name": "Proposer does not approve"
						},
						"decisionId": "plan-1",
						"family": "plan",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PLAN_PROPOSED",
							"outcome": "PENDING_APPROVAL",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "PLAN_APPROVAL_RECORDED",
							"outcome": "APPROVED",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "Account acct-proposer proposed this decision and was also recorded as its approver."
					},
					"explanation": "Account acct-proposer proposed this decision and was also recorded as its approver."
				}
			},
			{
				"id": "plan-approval-after-expiry",
				"description": "Drop the expiry rule for plans.",
				"equivalent": null,
				"killed": true,
				"workflow": "modeled plan, single approval",
				"invariant": "temporal:EXPIRED_AUTHORIZATION",
				"actions": ["clock+2h", "approve(a,x)"],
				"explanation": "PLAN_APPROVAL_RECORDED happened after the approval window closed. The approval is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "modeled plan, single approval",
					"invariant": "temporal:EXPIRED_AUTHORIZATION",
					"actions": ["clock+2h", "approve(a,x)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T5",
							"code": "EXPIRED_AUTHORIZATION",
							"name": "No authority after expiry"
						},
						"decisionId": "plan-1",
						"family": "plan",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PLAN_PROPOSED",
							"outcome": "PENDING_APPROVAL",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "PLAN_APPROVAL_RECORDED",
							"outcome": "APPROVED",
							"actor": "acct-a",
							"occurredAt": "2030-01-01T02:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "PLAN_APPROVAL_RECORDED happened after the approval window closed. The approval is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z."
					},
					"explanation": "PLAN_APPROVAL_RECORDED happened after the approval window closed. The approval is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z."
				}
			},
			{
				"id": "plan-approval-after-close",
				"description": "Allow approving a plan that is no longer pending.",
				"equivalent": null,
				"killed": true,
				"workflow": "modeled plan, single approval",
				"invariant": "temporal:ILLEGAL_TRANSITION",
				"actions": ["approve(a,x)", "approve(b,x)"],
				"explanation": "PLAN_APPROVAL_RECORDED with outcome \"APPROVED\" cannot follow status APPROVED.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "modeled plan, single approval",
					"invariant": "temporal:ILLEGAL_TRANSITION",
					"actions": ["approve(a,x)", "approve(b,x)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T1",
							"code": "ILLEGAL_TRANSITION",
							"name": "Legal transitions only"
						},
						"decisionId": "plan-1",
						"family": "plan",
						"atIndex": 2,
						"sequence": 3,
						"trace": [
							{
								"index": 0,
								"sequence": 1,
								"eventType": "PLAN_PROPOSED",
								"outcome": "PENDING_APPROVAL",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 1,
								"sequence": 2,
								"eventType": "PLAN_APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 2,
								"sequence": 3,
								"eventType": "PLAN_APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-b",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							}
						],
						"stateBefore": {
							"status": "APPROVED",
							"approvers": ["acct-a"],
							"rollback": "none"
						},
						"explanation": "PLAN_APPROVAL_RECORDED with outcome \"APPROVED\" cannot follow status APPROVED."
					},
					"explanation": "PLAN_APPROVAL_RECORDED with outcome \"APPROVED\" cannot follow status APPROVED."
				}
			},
			{
				"id": "plan-approve-on-stale-evidence",
				"description": "Record an approval even when current evidence differs.",
				"equivalent": null,
				"killed": true,
				"workflow": "modeled plan, single approval",
				"invariant": "approval-on-stale-or-expired",
				"actions": ["evidence:changed", "approve(a,x)"],
				"explanation": "An approval was recorded approve(a,x) with evidence changed at clock 0.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "modeled plan, single approval",
					"invariant": "approval-on-stale-or-expired",
					"actions": ["evidence:changed", "approve(a,x)"],
					"detail": ["approve(a,x) with evidence changed at clock 0"],
					"explanation": "An approval was recorded approve(a,x) with evidence changed at clock 0."
				}
			},
			{
				"id": "plan-dual-as-single",
				"description": "Mark a dual-approval plan approved after one approval.",
				"equivalent": null,
				"killed": true,
				"workflow": "modeled plan, dual approval",
				"invariant": "temporal:APPROVAL_BYPASS",
				"actions": ["approve(a,x)"],
				"explanation": "PLAN_APPROVAL_RECORDED moved the decision forward without the approvals it needs. 1 approval(s) recorded, 2 needed.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "modeled plan, dual approval",
					"invariant": "temporal:APPROVAL_BYPASS",
					"actions": ["approve(a,x)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T2",
							"code": "APPROVAL_BYPASS",
							"name": "No approval bypass"
						},
						"decisionId": "plan-1",
						"family": "plan",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PLAN_PROPOSED",
							"outcome": "PENDING_APPROVAL",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "PLAN_APPROVAL_RECORDED",
							"outcome": "APPROVED",
							"actor": "acct-a",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "PLAN_APPROVAL_RECORDED moved the decision forward without the approvals it needs. 1 approval(s) recorded, 2 needed."
					},
					"explanation": "PLAN_APPROVAL_RECORDED moved the decision forward without the approvals it needs. 1 approval(s) recorded, 2 needed."
				}
			}
		],
		"randomReference": {
			"cases": 3e3,
			"agree": 3e3,
			"nonEmpty": 692,
			"lassoChecked": 692,
			"seed": 20261217
		},
		"differential": {
			"traces": 900,
			"agree": 900,
			"legal": 559,
			"illegal": 341,
			"seed": 20261217
		}
	}
};

// ../../src/passport/canonical.ts
/**
* Canonical JSON for the passport: `king-canonical-json-1`.
*
* Objects have their keys sorted by UTF-16 code unit. Arrays keep their order. Numbers
* and strings use the standard JSON form. There is no whitespace.
*
* It is stricter than the helper the engine uses. It refuses what has no single JSON
* form (undefined, NaN, Infinity, functions, symbols, bigint, class instances) and it
* refuses structures that are too deep, so a hostile file cannot overflow the stack.
* For every value that both accept, the output is identical. A test checks this.
*/
const CANONICAL_ID = "king-canonical-json-1";
const MAX_DEPTH = 48;
var CanonicalError = class extends Error {};
function canonical(value, depth = 0) {
	if (depth > 48) throw new CanonicalError("The value is nested deeper than the limit.");
	if (value === null) return "null";
	switch (typeof value) {
		case "string": return JSON.stringify(value);
		case "boolean": return value ? "true" : "false";
		case "number":
			if (!Number.isFinite(value)) throw new CanonicalError("A number is not finite.");
			return JSON.stringify(value);
		case "object": {
			if (Array.isArray(value)) return `[${value.map((item) => canonical(item, depth + 1)).join(",")}]`;
			const proto = Object.getPrototypeOf(value);
			if (proto !== Object.prototype && proto !== null) throw new CanonicalError("Only plain objects can be written.");
			const record = value;
			return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key], depth + 1)}`).join(",")}}`;
		}
		default: throw new CanonicalError(`A value of type ${typeof value} has no JSON form.`);
	}
}

// ../../src/passport/spec.ts
const PASSPORT_SCHEMA = "king-passport-1";
const VERIFICATION_SCHEMA = "king-passport-verification-1";
/** Bounds that keep a hostile file from using the machine. The browser page also stops at the byte limit. */
const PASSPORT_LIMITS = {
	bytes: 4194304,
	events: 1e3,
	records: 200,
	plans: 200,
	policies: 8,
	theorems: 64,
	kdplCharacters: 16e3,
	text: 4e3,
	list: 64
};
/** The 10 temporal theorems say so in their summary. The 16 others are the policy and authorization theorems. */
const isTemporalTheorem = (theorem) => theorem.summary.startsWith("Temporal model:");
function pickFormal(manifest) {
	const ref = (family) => (theorem) => ({
		id: theorem.id,
		family,
		statement: theorem.statement,
		summary: theorem.summary,
		axioms: [...theorem.axioms],
		statusClaimed: theorem.status
	});
	return {
		toolchain: manifest.toolchain,
		leanCommit: manifest.leanCommit,
		kernelReplayClaimed: manifest.kernelReplay,
		digests: { ...manifest.digests },
		assumptions: [...manifest.assumptions],
		evidence: manifest.evidence,
		policyTheorems: manifest.theorems.filter((theorem) => !isTemporalTheorem(theorem)).map(ref("policy-authorization")),
		temporalTheorems: manifest.theorems.filter(isTemporalTheorem).map(ref("temporal-model")),
		provenance: "The Lean 4 kernel checked these statements about a model when the app was built (formal-assurance/verify.sh). The kernel was not run again to make this passport, and this passport does not contain the proofs."
	};
}
function pickExploration(manifest) {
	const { schemaVersion, bounds, explorations, simulation, mutations, randomReference, differential, propertyList } = manifest.temporal;
	return {
		schemaVersion,
		bounds,
		explorations,
		simulation,
		mutations,
		randomReference,
		differential,
		propertyList
	};
}
/** The assumptions under which the temporal results hold. They are written once here so that nobody can edit them quietly. */
const TEMPORAL_ASSUMPTIONS = [
	"The exploration covers a fixed set of actions up to a fixed depth. Three of the five workflows were not covered completely.",
	"Liveness results hold only under weak fairness: time passes, a closed window is eventually recorded by an approval or execution attempt, Jira answers, and a started rollback finishes.",
	"A trace check decides a rule only when the ledger and the bound decision record supply what the rule needs. Otherwise the answer is NOT_VERIFIED, never a pass.",
	"A cut-off audit tail cannot be detected without a trusted copy of the head hash."
];

// ../../src/quant/calendar.ts
/** Working days. Kept apart from the engine so that the browser can use the same rule. */
/** Inclusive UTC weekdays. A cutoff earlier than the snapshot yields zero capacity. */
function businessDaysRemaining(capturedAt, deadline) {
	if (deadline === null) return null;
	const start = Date.parse(capturedAt);
	const end = Date.parse(deadline);
	if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
	if (end < start) return 0;
	const midnight = (time) => {
		const date = new Date(time);
		return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
	};
	const first = midnight(start);
	const days = Math.max(0, (midnight(end) - first) / 864e5 + 1);
	const wholeWeeks = Math.floor(days / 7);
	const startWeekday = new Date(first).getUTCDay();
	let weekdays = wholeWeeks * 5;
	for (let offset = 0; offset < days % 7; offset++) {
		const day = (startWeekday + offset) % 7;
		if (day !== 0 && day !== 6) weekdays++;
	}
	return weekdays;
}

// ../../src/quant/engine.ts
const LEGACY_ALGORITHM_VERSION = "king-quant-3b.1.0.0";
const ALGORITHM_VERSION = "king-quant-3b.1.0.1";
const MONTE_CARLO_RUNS = 1e3;
const MAX_NODES$1 = 1e3;
const MAX_EDGES = 12e3;
const MAX_DURATION_DAYS = 3650;
const lexical$2 = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const issue = (code, keys, message) => ({
	code,
	issueKeys: [...new Set(keys)].sort(),
	message
});
const finite$2 = (value) => typeof value === "number" && Number.isFinite(value);
/** Stable JSON serialization for reproducible hashes and order-independent inputs. */
function canonicalJson(value) {
	if (value === null || typeof value !== "object") return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	const object = value;
	return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(",")}}`;
}
async function sha256(value) {
	return createHash("sha256").update(value, "utf8").digest("hex");
}
function normalizeGraph(input) {
	const nodes = (Array.isArray(input?.issues) ? input.issues : []).map((item) => item?.issueKey).filter((key) => typeof key === "string").sort();
	const validation = [];
	const counts = /* @__PURE__ */ new Map();
	for (const key of nodes) counts.set(key, (counts.get(key) ?? 0) + 1);
	for (const [key, count] of counts) if (count > 1) validation.push(issue("DUPLICATE_ISSUE", [key], `Issue ${key} appears more than once.`));
	if (nodes.length > MAX_NODES$1 || (input?.dependencies?.length ?? 0) > MAX_EDGES) validation.push(issue("INVALID_INPUT", [], "Graph exceeds the supported node or edge bound."));
	const nodeSet = new Set(nodes);
	const missing = /* @__PURE__ */ new Set();
	const edgeMap = /* @__PURE__ */ new Map();
	let unrelated = 0;
	for (const edge of Array.isArray(input?.dependencies) ? input.dependencies : []) {
		if (!edge || edge.relation !== "blocks") {
			unrelated += 1;
			continue;
		}
		if (typeof edge.predecessor !== "string" || typeof edge.successor !== "string") {
			validation.push(issue("INVALID_INPUT", [], "A dependency edge has invalid endpoint keys."));
			continue;
		}
		if (edge.predecessor === edge.successor) {
			validation.push(issue("SELF_DEPENDENCY", [edge.predecessor], "An issue cannot block itself."));
			continue;
		}
		for (const endpoint of [edge.predecessor, edge.successor]) if (!nodeSet.has(endpoint)) missing.add(endpoint);
		const key = `${edge.predecessor}\u0000${edge.successor}`;
		if (!edgeMap.has(key)) edgeMap.set(key, edge);
	}
	for (const endpoint of missing) validation.push(issue("MISSING_ENDPOINT", [endpoint], `Dependency endpoint ${endpoint} is outside the retrieved issue set.`));
	const edges = [...edgeMap.values()].sort((a, b) => lexical$2(a.predecessor, b.predecessor) || lexical$2(a.successor, b.successor));
	const outgoing = new Map(nodes.map((key) => [key, []]));
	const incoming = new Map(nodes.map((key) => [key, []]));
	for (const edge of edges) {
		if (!nodeSet.has(edge.predecessor) || !nodeSet.has(edge.successor)) continue;
		outgoing.get(edge.predecessor).push(edge.successor);
		incoming.get(edge.successor).push(edge.predecessor);
	}
	for (const list of [...outgoing.values(), ...incoming.values()]) list.sort();
	let index = 0;
	const indices = /* @__PURE__ */ new Map();
	const low = /* @__PURE__ */ new Map();
	const stack = [];
	const onStack = /* @__PURE__ */ new Set();
	const cycles = [];
	const visit = (node) => {
		indices.set(node, index);
		low.set(node, index);
		index += 1;
		stack.push(node);
		onStack.add(node);
		for (const next of outgoing.get(node) ?? []) if (!indices.has(next)) {
			visit(next);
			low.set(node, Math.min(low.get(node), low.get(next)));
		} else if (onStack.has(next)) low.set(node, Math.min(low.get(node), indices.get(next)));
		if (low.get(node) === indices.get(node)) {
			const component = [];
			let member = "";
			do {
				member = stack.pop();
				onStack.delete(member);
				component.push(member);
			} while (member !== node);
			if (component.length > 1) cycles.push(component.sort());
		}
	};
	for (const node of nodes) if (!indices.has(node)) visit(node);
	cycles.sort((a, b) => lexical$2(a[0], b[0]));
	for (const component of cycles) validation.push(issue("CYCLE", component, `Blocking dependency cycle: ${component.join(" → ")}.`));
	const indegree = new Map(nodes.map((key) => [key, (incoming.get(key) ?? []).length]));
	const ready = nodes.filter((key) => indegree.get(key) === 0);
	const order = [];
	while (ready.length) {
		const node = ready.shift();
		order.push(node);
		for (const next of outgoing.get(node) ?? []) {
			indegree.set(next, indegree.get(next) - 1);
			if (indegree.get(next) === 0) {
				ready.push(next);
				ready.sort();
			}
		}
	}
	const reachCount = (start, adjacency) => {
		const reached = /* @__PURE__ */ new Set();
		const pending = [...adjacency.get(start) ?? []];
		while (pending.length) {
			const next = pending.pop();
			if (reached.has(next)) continue;
			reached.add(next);
			pending.push(...adjacency.get(next) ?? []);
		}
		return reached.size;
	};
	const blastRadius = Object.fromEntries(nodes.map((key) => [key, {
		upstream: reachCount(key, incoming),
		downstream: reachCount(key, outgoing)
	}]));
	return {
		nodes: [...new Set(nodes)],
		edges,
		order,
		cycles,
		missing: [...missing].sort(),
		issues: validation,
		unrelated,
		incoming,
		outgoing,
		blastRadius
	};
}
function validDuration(value) {
	if (!value || typeof value !== "object") return false;
	const duration = value;
	return duration.kind === "triangular" && finite$2(duration.optimisticDays) && finite$2(duration.mostLikelyDays) && finite$2(duration.pessimisticDays) && duration.optimisticDays >= 0 && duration.optimisticDays <= duration.mostLikelyDays && duration.mostLikelyDays <= duration.pessimisticDays && duration.pessimisticDays <= MAX_DURATION_DAYS && (duration.source === "jira-original-estimate" || duration.source === "human-estimate") && typeof duration.assumptionId === "string" && duration.assumptionId.length > 0 && duration.assumptionId.length <= 160;
}
function computeCpm(graph, durations, inputHash, deadlineMet, version) {
	const timing = /* @__PURE__ */ new Map();
	for (const key of graph.order) {
		const es = Math.max(0, ...(graph.incoming.get(key) ?? []).map((predecessor) => timing.get(predecessor)?.ef ?? 0));
		timing.set(key, {
			es,
			ef: es + durations[key].mostLikelyDays,
			ls: 0,
			lf: 0
		});
	}
	const durationDays = Math.max(0, ...[...timing.values()].map((item) => item.ef));
	for (const key of [...graph.order].reverse()) {
		const item = timing.get(key);
		const successors = (graph.outgoing.get(key) ?? []).map((successor) => timing.get(successor).ls);
		item.lf = successors.length ? Math.min(...successors) : durationDays;
		item.ls = item.lf - durations[key].mostLikelyDays;
	}
	const nodeTimings = graph.nodes.map((issueKey) => {
		const item = timing.get(issueKey);
		const slackDays = Math.max(0, item.ls - item.es);
		return {
			issueKey,
			earliestStartDays: item.es,
			earliestFinishDays: item.ef,
			latestStartDays: item.ls,
			latestFinishDays: item.lf,
			slackDays,
			critical: slackDays < 1e-9
		};
	});
	const criticalSinks = graph.order.filter((key) => timing.get(key).ef === durationDays && nodeTimings.find((node) => node.issueKey === key)?.critical);
	const criticalPath = [];
	let pathCursor = criticalSinks[0];
	while (pathCursor) {
		criticalPath.push(pathCursor);
		pathCursor = (graph.incoming.get(pathCursor) ?? []).filter((key) => nodeTimings.find((node) => node.issueKey === key)?.critical && Math.abs(timing.get(key).ef - timing.get(pathCursor).es) < 1e-9).sort()[0];
	}
	criticalPath.reverse();
	return {
		state: "computed",
		inputHash,
		algorithmVersion: version,
		projectDurationDays: durationDays,
		deadlineMet,
		criticalPath,
		nodeTimings
	};
}
function sampleTriangularValue(value, duration) {
	const { optimisticDays: min, mostLikelyDays: mode, pessimisticDays: max } = duration;
	if (max === min) return min;
	return value < (mode - min) / (max - min) ? min + Math.sqrt(value * (max - min) * (mode - min)) : max - Math.sqrt((1 - value) * (max - min) * (max - mode));
}
function firstMulberry32(seed) {
	let value = (seed >>> 0) + 0x6d2b79f5 >>> 0;
	value = Math.imul(value ^ value >>> 15, value | 1);
	value ^= value + Math.imul(value ^ value >>> 7, value | 61);
	return ((value ^ value >>> 14) >>> 0) / 4294967296;
}
function meetsDeadline(completion, capacity, version = ALGORITHM_VERSION) {
	if (completion <= capacity) return true;
	if (version === "king-quant-3b.1.0.0" || capacity === 0) return false;
	return completion - capacity <= 1008 * Number.EPSILON * capacity;
}
function nearestRankPercentile(sorted, percentile) {
	if (!sorted.length || !Number.isFinite(percentile) || percentile <= 0 || percentile > 1) throw new Error("Percentile requires a non-empty sample and p in (0, 1].");
	return sorted[Math.max(0, Math.ceil(percentile * sorted.length) - 1)];
}
const newDrawCache = () => ({
	uniforms: /* @__PURE__ */ new Map(),
	samples: /* @__PURE__ */ new Map()
});
/** One uniform per run. FNV-1a gives each canonical issue/run pair a stable Mulberry32 stream (common random numbers). */
function issueUniforms(seed, issueKey, cache) {
	const id = `${seed} ${issueKey}`;
	const known = cache.uniforms.get(id);
	if (known) return known;
	const codes = Array.from(issueKey, (char) => char.charCodeAt(0));
	const out = new Float64Array(MONTE_CARLO_RUNS);
	for (let run = 0; run < MONTE_CARLO_RUNS; run += 1) {
		let hash = (seed ^ run) >>> 0;
		for (let index = 0; index < codes.length; index += 1) hash = Math.imul(hash ^ codes[index], 16777619);
		out[run] = firstMulberry32(hash >>> 0);
	}
	cache.uniforms.set(id, out);
	return out;
}
function durationSamples(seed, issueKey, duration, cache) {
	const id = `${seed} ${issueKey} ${duration.optimisticDays} ${duration.mostLikelyDays} ${duration.pessimisticDays}`;
	const known = cache.samples.get(id);
	if (known) return known;
	const uniforms = issueUniforms(seed, issueKey, cache);
	const out = new Float64Array(MONTE_CARLO_RUNS);
	for (let run = 0; run < MONTE_CARLO_RUNS; run += 1) out[run] = sampleTriangularValue(uniforms[run], duration);
	cache.samples.set(id, out);
	return out;
}
function simulate$1(graph, durations, remainingDays, inputHash, seed, version, cache) {
	const samples = new Float64Array(MONTE_CARLO_RUNS);
	const finishes = /* @__PURE__ */ new Map();
	for (const key of graph.order) {
		const finish = new Float64Array(MONTE_CARLO_RUNS);
		for (const predecessor of graph.incoming.get(key) ?? []) {
			const before = finishes.get(predecessor);
			for (let run = 0; run < MONTE_CARLO_RUNS; run += 1) if (before[run] > finish[run]) finish[run] = before[run];
		}
		const duration = durationSamples(seed, key, durations[key], cache);
		for (let run = 0; run < MONTE_CARLO_RUNS; run += 1) {
			finish[run] += duration[run];
			if (finish[run] > samples[run]) samples[run] = finish[run];
		}
		finishes.set(key, finish);
	}
	samples.sort();
	const completionDays = {
		p50Days: nearestRankPercentile(samples, .5),
		p80Days: nearestRankPercentile(samples, .8),
		p95Days: nearestRankPercentile(samples, .95)
	};
	const deadlineSuccessProbability = remainingDays === null ? null : samples.filter((duration) => meetsDeadline(duration, remainingDays, version)).length / MONTE_CARLO_RUNS;
	return {
		state: "computed",
		inputHash,
		algorithmVersion: version,
		seed: seed >>> 0,
		runCount: MONTE_CARLO_RUNS,
		completionDays,
		deadlineSuccessProbability,
		resultHash: "",
		validationIssues: []
	};
}
/** Pure graph/schedule analysis. The only platform primitive used is Web Crypto for SHA-256. */
async function analyzeGraph(input, options) {
	const version = options.version ?? "king-quant-3b.1.0.1";
	const graph = normalizeGraph(input);
	const issueKeys = graph.nodes;
	const durations = {};
	for (const key of issueKeys) {
		const duration = input?.durationsByIssue?.[key];
		if (!duration) graph.issues.push(issue("MISSING_DURATION", [key], `No duration evidence or user assumption exists for ${key}.`));
		else if (!validDuration(duration)) graph.issues.push(issue("INVALID_DURATION", [key], `Duration for ${key} is outside the validated business-day bounds.`));
		else durations[key] = duration;
	}
	const modeledDurations = Object.values(durations);
	if (modeledDurations.length > 0 && modeledDurations.every((duration) => duration.optimisticDays === duration.pessimisticDays)) graph.issues.push(issue("DURATION_UNCERTAINTY_NOT_MODELED", issueKeys, "All durations are point estimates; percentile spread and deadline probability do not model duration uncertainty."));
	const inputHash = await sha256(canonicalJson({
		schemaVersion: input.schemaVersion,
		capturedAt: input.capturedAt,
		projectKeys: [...input.projectKeys].sort(),
		issues: [...input.issues].map((item) => ({
			issueKey: item.issueKey,
			projectKey: item.projectKey
		})).sort((a, b) => lexical$2(a.issueKey, b.issueKey)),
		dependencies: graph.edges,
		durationsByIssue: Object.fromEntries(Object.entries(durations).sort(([a], [b]) => lexical$2(a, b))),
		deadline: input.deadline
	}));
	const issues = [...graph.issues].sort((a, b) => lexical$2(a.code, b.code) || lexical$2(a.issueKeys.join(), b.issueKeys.join()));
	const partial = options.retrieval.state === "partial";
	const empty = graph.nodes.length === 0;
	const structurallyInvalid = graph.nodes.length > MAX_NODES$1 || graph.edges.length > MAX_EDGES || graph.cycles.length > 0 || graph.missing.length > 0 || issues.some((item) => [
		"DUPLICATE_ISSUE",
		"SELF_DEPENDENCY",
		"INVALID_INPUT"
	].includes(item.code));
	const allDurations = graph.nodes.length > 0 && graph.nodes.every((key) => Boolean(durations[key]));
	let cpm = null;
	let monteCarlo = null;
	if (!partial && !empty && !structurallyInvalid && allDurations) {
		const pointDurations = Object.fromEntries(Object.entries(durations).map(([key, value]) => [key, {
			...value,
			optimisticDays: value.mostLikelyDays,
			pessimisticDays: value.mostLikelyDays
		}]));
		const remainingDays = businessDaysRemaining(input.capturedAt, input.deadline);
		cpm = computeCpm(graph, pointDurations, inputHash, null, version);
		if (remainingDays !== null && cpm.state === "computed") cpm.deadlineMet = meetsDeadline(cpm.projectDurationDays, remainingDays, version);
		const seed = options.seed >>> 0;
		monteCarlo = simulate$1(graph, durations, remainingDays, inputHash, seed, version, options.draws ?? newDrawCache());
		monteCarlo.resultHash = await sha256(canonicalJson({
			inputHash,
			algorithmVersion: version,
			seed,
			runCount: MONTE_CARLO_RUNS,
			completionDays: monteCarlo.completionDays,
			deadlineSuccessProbability: monteCarlo.deadlineSuccessProbability
		}));
	}
	return {
		schemaVersion: "1.0.0",
		algorithmVersion: version,
		state: empty ? "empty" : partial ? "partial" : structurallyInvalid ? "invalid-input" : !allDurations ? "insufficient-evidence" : "complete",
		capturedAt: input.capturedAt,
		retrieval: options.retrieval,
		inputHash,
		graph: {
			nodeCount: graph.nodes.length,
			edgeCount: graph.edges.length,
			unrelatedLinkCount: graph.unrelated,
			externalDependencyCount: graph.missing.length,
			missingNodes: graph.missing,
			cycleComponents: graph.cycles,
			topologicalOrder: graph.order,
			blastRadiusByIssue: graph.blastRadius
		},
		cpm,
		monteCarlo,
		validationIssues: issues,
		evidence: {
			issues: [...options.evidence].sort((a, b) => lexical$2(a.key, b.key)),
			dependencies: graph.edges,
			durationAssumptions: Object.values(durations).filter((duration) => duration.source === "human-estimate").map((duration) => duration.assumptionId).sort(),
			deadline: input.deadline,
			calendar: "UTC business days, Monday-Friday, 8 hours per day; no holiday calendar",
			durationConversion: "Jira original estimate seconds ÷ 28,800 = business days; effort is treated as elapsed task duration without a resource calendar",
			percentileMethod: "nearest-rank: sorted[ceil(p*n)-1]"
		}
	};
}

// ../../src/quant/phase3b.ts
const PHASE3B_VERSION = "king-phase3b.1.0.0";
const MAX_RECEIPT_BYTES = 524288;
const lexical$1 = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function evidenceFor(input) {
	return input.issues.map((item) => {
		const duration = input.durationsByIssue[item.issueKey];
		return {
			id: item.issueKey,
			key: item.issueKey,
			projectKey: item.projectKey,
			summary: item.summary,
			estimateSeconds: null,
			durationSource: duration?.source === "human-estimate" ? "human-estimate" : duration ? "jira-original-estimate" : "missing",
			durationDays: duration ? {
				optimisticDays: duration.optimisticDays,
				mostLikelyDays: duration.mostLikelyDays,
				pessimisticDays: duration.pessimisticDays
			} : null,
			durationAssumptionId: duration?.assumptionId ?? null
		};
	});
}
/** Validate the bounded wire shape before hashing or running the simulation. */
function validReceiptShape(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	try {
		const receipt = value;
		if (new TextEncoder().encode(JSON.stringify(receipt)).byteLength > MAX_RECEIPT_BYTES) return false;
		const normalized = receipt.normalizedInput;
		if (!normalized || typeof normalized !== "object" || !Array.isArray(normalized.projectKeys) || !Array.isArray(normalized.issueKeys) || !Array.isArray(normalized.dependencies) || !normalized.durationsByIssue || typeof normalized.durationsByIssue !== "object" || Array.isArray(normalized.durationsByIssue)) return false;
		if (normalized.projectKeys.length < 1 || normalized.projectKeys.length > 5 || normalized.issueKeys.length < 1 || normalized.issueKeys.length > 1e3 || normalized.dependencies.length > 12e3 || Object.keys(normalized.durationsByIssue).length > 1e3) return false;
		if (normalized.projectKeys.some((key) => typeof key !== "string" || !/^[A-Z][A-Z0-9_]{0,49}$/.test(key)) || new Set(normalized.projectKeys).size !== normalized.projectKeys.length) return false;
		if (normalized.issueKeys.some((key) => typeof key !== "string" || !/^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/.test(key)) || new Set(normalized.issueKeys).size !== normalized.issueKeys.length) return false;
		if (normalized.projectKeys.some((key, index) => index > 0 && lexical$1(normalized.projectKeys[index - 1], key) > 0) || normalized.issueKeys.some((key, index) => index > 0 && lexical$1(normalized.issueKeys[index - 1], key) > 0)) return false;
		if (normalized.issueKeys.some((key) => !normalized.projectKeys.includes(key.slice(0, key.lastIndexOf("-"))))) return false;
		if (normalized.dependencies.some((edge) => !edge || typeof edge !== "object" || !normalized.issueKeys.includes(edge.predecessor) || !normalized.issueKeys.includes(edge.successor) || ![
			"blocks",
			"is-blocked-by",
			"relates-to",
			"duplicates",
			"clones",
			"other"
		].includes(edge.relation) || !["jira-issue-link", "human-assumption"].includes(edge.source))) return false;
		if (normalized.dependencies.some((edge, index) => index > 0 && lexical$1(canonicalJson(normalized.dependencies[index - 1]), canonicalJson(edge)) > 0)) return false;
		const durationKeys = Object.keys(normalized.durationsByIssue);
		if (durationKeys.length !== normalized.issueKeys.length || durationKeys.some((key, index) => key !== normalized.issueKeys[index])) return false;
		if (Object.entries(normalized.durationsByIssue).some(([key, duration]) => !normalized.issueKeys.includes(key) || !duration || typeof duration !== "object" || duration.kind !== "triangular" || !["jira-original-estimate", "human-estimate"].includes(duration.source) || typeof duration.assumptionId !== "string" || !duration.assumptionId.length || duration.assumptionId.length > 160 || ![
			duration.optimisticDays,
			duration.mostLikelyDays,
			duration.pessimisticDays
		].every((n) => Number.isFinite(n) && n >= 0 && n <= 3650) || duration.optimisticDays > duration.mostLikelyDays || duration.mostLikelyDays > duration.pessimisticDays)) return false;
		if (durationKeys.some((key, index) => index > 0 && lexical$1(durationKeys[index - 1], key) > 0)) return false;
		const canonicalUtc = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
		if (!canonicalUtc(normalized.capturedAt) || typeof normalized.seed !== "number" || !Number.isSafeInteger(normalized.seed) || normalized.seed < 0 || normalized.seed > 0xffffffff) return false;
		if (normalized.deadline !== null && !canonicalUtc(normalized.deadline)) return false;
		if (!/^[a-f0-9]{64}$/.test(receipt.graphSnapshotSha256) || !/^[a-f0-9]{64}$/.test(receipt.mathematicalResultHash) || !receipt.result || typeof receipt.result !== "object") return false;
		return true;
	} catch {
		return false;
	}
}
async function verifyMathReceipt(receipt, retrieval, authorizedIssueKeys, authorizedProjectKeys) {
	try {
		if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return {
			status: "invalid",
			reason: "Receipt must be a JSON object."
		};
		const candidate = receipt;
		if (typeof candidate.schemaVersion !== "string" || typeof candidate.algorithmVersion !== "string" || typeof candidate.engineVersion !== "string" || !candidate.normalizedInput || typeof candidate.normalizedInput.runCount !== "number") return {
			status: "invalid",
			reason: "Receipt is missing required version or normalized-input fields."
		};
		if (candidate.schemaVersion !== "1.0.0" || candidate.algorithmVersion !== "king-phase3b.1.0.0" || candidate.engineVersion !== "king-quant-3b.1.0.1" && candidate.engineVersion !== "king-quant-3b.1.0.0" || candidate.normalizedInput?.runCount !== 1e3) return {
			status: "unsupported-version",
			reason: "Receipt schema, algorithm or simulation version is not supported."
		};
		if (!validReceiptShape(receipt)) return {
			status: "invalid",
			reason: "Receipt structure is malformed or exceeds supported bounds."
		};
		if (retrieval.state !== "complete") return {
			status: "failed",
			reason: "Current Jira retrieval is partial; authorization scope cannot be checked completely."
		};
		const validReceipt = receipt;
		const keys = [...validReceipt.normalizedInput.issueKeys].sort();
		if (authorizedIssueKeys && keys.some((key) => !authorizedIssueKeys.includes(key))) return {
			status: "failed",
			reason: "Receipt contains issues outside the current authorized Jira snapshot."
		};
		if (authorizedProjectKeys && validReceipt.normalizedInput.projectKeys.some((key) => !authorizedProjectKeys.includes(key))) return {
			status: "failed",
			reason: "Receipt contains projects outside the current authorized selection."
		};
		const input = {
			schemaVersion: "1.0.0",
			tenantSnapshotId: "receipt-verification",
			capturedAt: validReceipt.normalizedInput.capturedAt,
			projectKeys: validReceipt.normalizedInput.projectKeys,
			issues: keys.map((issueKey) => ({
				issueKey,
				projectKey: issueKey.slice(0, issueKey.lastIndexOf("-")),
				summary: "",
				status: "",
				statusCategory: "unknown",
				priority: null,
				dueDate: null,
				updatedAt: null,
				provenance: {
					state: "unavailable",
					source: "jira",
					fetchedAt: validReceipt.normalizedInput.capturedAt,
					code: "UPSTREAM_ERROR",
					retryable: false
				}
			})),
			dependencies: validReceipt.normalizedInput.dependencies,
			durationsByIssue: validReceipt.normalizedInput.durationsByIssue,
			deadline: validReceipt.normalizedInput.deadline
		};
		const graphHash = await sha256(canonicalJson({
			issueKeys: keys,
			dependencies: [...input.dependencies].sort((a, b) => lexical$1(canonicalJson(a), canonicalJson(b)))
		}));
		if (graphHash !== validReceipt.graphSnapshotSha256) return {
			status: "tampered",
			reason: "Graph snapshot SHA-256 does not match the canonical issue and dependency input."
		};
		const recomputed = await analyzeGraph(input, {
			seed: validReceipt.normalizedInput.seed,
			retrieval,
			evidence: evidenceFor(input),
			version: candidate.engineVersion
		});
		const result = {
			state: recomputed.state,
			cpm: recomputed.cpm,
			monteCarlo: recomputed.monteCarlo
		};
		if (canonicalJson(result) !== canonicalJson(validReceipt.result)) return {
			status: "tampered",
			reason: "Canonical mathematical input hash or deterministic recomputed CPM/Monte Carlo results differ from the receipt."
		};
		return await sha256(canonicalJson({
			schemaVersion: validReceipt.schemaVersion,
			algorithmVersion: validReceipt.engineVersion,
			normalizedInput: validReceipt.normalizedInput,
			graphSnapshotSha256: graphHash,
			result
		})) === validReceipt.mathematicalResultHash ? {
			status: "verified",
			reason: "Canonical input and result hashes match; algorithm versions and deterministic recomputation verified. This does not authenticate the source evidence."
		} : {
			status: "tampered",
			reason: "Mathematical result SHA-256 does not match the canonical receipt."
		};
	} catch {
		return {
			status: "invalid",
			reason: "Receipt verification failed safely; its fields are malformed or outside supported bounds."
		};
	}
}

// ../../src/quant/interpretation.ts
/** "99.9" becomes 0.999. Plain division gives 0.9990000000000001, which a 99.9% plan misses. */
const shareFromPercent = (percent) => Number((percent / 100).toPrecision(15));
/** 0.07 becomes 7, not 7.000000000000001. */
const percentFromShare = (share) => Number((share * 100).toPrecision(15));
/**
* A limit with every digit that a person typed: at least one decimal, at most four.
* Rounding 80.05% to 80.1% would make a plan at 80.1% look like an exact match.
*/
const percentText = (share) => {
	const value = percentFromShare(share);
	const short = value.toFixed(1);
	return `${Number(short) === value ? short : Number(value.toFixed(4))}%`;
};

// ../../src/quant/symbolic.ts
/**
* KING symbolic policy core.
*
* Policies are data. Each rule compares named facts with fixed limits, and this
* file says whether a tested plan satisfies every rule. It calculates no chance
* and changes no simulated figure: the mathematics stays in the engine.
*
* Three properties matter most:
*
* 1. Rules only add requirements. No rule can waive another one, so a user policy
*    cannot weaken the mandatory rules. They are added here, not by the caller.
* 2. A missing fact is UNKNOWN. UNKNOWN never counts as satisfied.
* 3. Everything is bounded. Conditions are plain data with a fixed vocabulary.
*    No text is ever run as code.
*
* This is not a theorem prover. The conflict check covers exactly the conditions
* below, where every comparison sets one fact against one constant.
*
* It has no Node dependency, because the page uses the same code as the server.
*/
const SYMBOLIC_VERSION = "king-symbolic.1.0.0";
const POLICY_SCHEMA = "king-policy.1.0.0";
const LIMITS = {
	policies: 4,
	rules: 64,
	depth: 4,
	nodes: 32,
	children: 8,
	text: 200,
	magnitude: 1e9,
	/** Value combinations tried in one conflict question. */ cases: 2e4,
	/** Rule evaluations spent on all conflict questions together. */ steps: 4e5
};
/** Every fact a rule may name. A fact outside this list does not exist. */
const FACTS = {
	chanceOnPlanDate: {
		label: "chance of meeting the plan’s date",
		kind: "share"
	},
	chanceOnOriginalDate: {
		label: "chance of meeting the original date",
		kind: "share"
	},
	deadlineMoveDays: {
		label: "business days the deadline moves",
		kind: "days",
		whole: true
	},
	unconfirmedOverlaps: {
		label: "overlaps without a recorded reason",
		kind: "count",
		whole: true
	},
	changeCount: {
		label: "changes made together",
		kind: "count",
		whole: true
	},
	overtimeDays: {
		label: "extra capacity days",
		kind: "days"
	},
	cost: {
		label: "cost",
		kind: "money"
	},
	scopeAuthorized: {
		label: "every issue in the change is in the evidence this user may read",
		kind: "flag"
	},
	mandatoryScopeKept: {
		label: "only work marked optional is deferred",
		kind: "flag"
	},
	withinEngineLimits: {
		label: "the change passed the engine’s feasibility checks",
		kind: "flag"
	},
	evidenceComplete: {
		label: "all requested evidence was read",
		kind: "flag"
	},
	evidenceIsLive: {
		label: "the evidence comes from Jira",
		kind: "flag"
	},
	evidenceAgeHours: {
		label: "age of the evidence",
		kind: "hours"
	},
	receiptVerified: {
		label: "the receipt was verified",
		kind: "flag"
	},
	approvalsRecorded: {
		label: "approvals recorded",
		kind: "count",
		whole: true
	},
	proposerApproved: {
		label: "the proposer approved their own plan",
		kind: "flag"
	}
};
const specOf$1 = (fact) => FACTS[fact];
const atom = (fact, op, value) => ({
	op,
	fact,
	value
});
const is = (fact, value) => ({
	op: "eq",
	fact,
	value
});
/** Hours after which Jira evidence is too old. The approval service uses the same limit. */
const MAX_EVIDENCE_AGE_HOURS = 24;
/** Always in force. A caller can neither leave these out nor change them. */
const MANDATORY_POLICY = {
	schemaVersion: POLICY_SCHEMA,
	id: "king.mandatory",
	version: "1.0.0",
	provenance: {
		source: "built-in",
		description: "Security, evidence and approval rules that ship with TeamGuard."
	},
	rules: [
		{
			id: "king.scope-authorized",
			title: "The change stays inside the authorized scope",
			stage: "eligibility",
			priority: 900,
			require: is("scopeAuthorized", true),
			evidence: ["scopeAuthorized"],
			failure: "The change names work outside the evidence this user may read."
		},
		{
			id: "king.evidence-complete",
			title: "The evidence is complete",
			stage: "eligibility",
			priority: 800,
			require: is("evidenceComplete", true),
			evidence: ["evidenceComplete"],
			failure: "Only part of the requested evidence was read."
		},
		{
			id: "king.evidence-fresh",
			title: "Jira evidence is recent",
			stage: "eligibility",
			priority: 790,
			when: is("evidenceIsLive", true),
			require: atom("evidenceAgeHours", "lte", 24),
			evidence: ["evidenceAgeHours"],
			failure: "The Jira evidence is too old. Run the search again."
		},
		{
			id: "king.engine-limits",
			title: "The change is feasible in the model",
			stage: "eligibility",
			priority: 700,
			require: is("withinEngineLimits", true),
			evidence: ["withinEngineLimits"],
			failure: "The engine refused this change."
		},
		{
			id: "king.overlap-confirmed",
			title: "Every overlap has a recorded reason",
			stage: "eligibility",
			priority: 690,
			require: atom("unconfirmedOverlaps", "lte", 0),
			evidence: ["unconfirmedOverlaps"],
			failure: "No person has recorded why the linked work can overlap."
		},
		{
			id: "king.original-date-shown",
			title: "A moved deadline also shows the original date",
			stage: "eligibility",
			priority: 600,
			when: atom("deadlineMoveDays", "gt", 0),
			require: atom("chanceOnOriginalDate", "gte", 0),
			evidence: ["chanceOnOriginalDate"],
			failure: "The chance of meeting the original date is missing."
		},
		{
			id: "king.approval-independent",
			title: "The proposer does not approve their own plan",
			stage: "authorization",
			priority: 500,
			require: is("proposerApproved", false),
			evidence: ["proposerApproved"],
			failure: "The person who proposed a plan cannot approve it."
		},
		{
			id: "king.approval-human",
			title: "A person approves the plan",
			stage: "authorization",
			priority: 490,
			require: atom("approvalsRecorded", "gte", 1),
			evidence: ["approvalsRecorded"],
			failure: "No person has approved this plan."
		}
	]
};
const ID$2 = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){0,7}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const isObject$1 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var Refused = class extends Error {
	code;
	at;
	constructor(code, at, message) {
		super(message);
		this.code = code;
		this.at = at;
	}
};
/** Unknown fields are refused, so a misspelled limit is never ignored in silence. */
function fields(value, at, names, optional = []) {
	if (!isObject$1(value)) throw new Refused("malformed", at, "An object is expected here.");
	if (Object.keys(value).find((key) => !names.includes(key) && !optional.includes(key)) !== void 0) throw new Refused("unsupported", at, "This object has a field that the policy language does not support.");
	if (names.some((name) => !Object.hasOwn(value, name))) throw new Refused("malformed", at, `These fields are required: ${names.join(", ")}.`);
	return value;
}
function text$2(value, at) {
	if (typeof value !== "string" || !value.trim() || value.length > LIMITS.text || /[\u0000-\u001f\u007f]/.test(value)) throw new Refused("malformed", at, `One line of text with at most ${LIMITS.text} characters is expected here.`);
	return value;
}
function factName(value, at) {
	if (typeof value !== "string" || !Object.hasOwn(FACTS, value)) throw new Refused("unsupported", at, "This fact is not part of the policy language.");
	return value;
}
/** Copies a condition field by field. The depth limit also stops circular objects. */
function readCondition(value, at, depth, size) {
	if (depth > LIMITS.depth || ++size.nodes > LIMITS.nodes) throw new Refused("too-large", at, `A condition may have ${LIMITS.depth} levels and ${LIMITS.nodes} parts.`);
	const op = isObject$1(value) ? value.op : void 0;
	if (op === "all" || op === "any") {
		const { of } = fields(value, at, ["op", "of"]);
		if (!Array.isArray(of) || !of.length) throw new Refused("malformed", at, "A group needs at least one condition.");
		if (of.length > LIMITS.children) throw new Refused("too-large", at, `A group may hold ${LIMITS.children} conditions.`);
		return {
			op,
			of: Array.from(of, (item, index) => readCondition(item, `${at}.${index}`, depth + 1, size))
		};
	}
	if (op === "not") return {
		op,
		of: readCondition(fields(value, at, ["op", "of"]).of, `${at}.not`, depth + 1, size)
	};
	if (op !== "gte" && op !== "lte" && op !== "gt" && op !== "lt" && op !== "eq") throw new Refused(isObject$1(value) && typeof op === "string" ? "unsupported" : "malformed", at, "This operator is not part of the policy language.");
	const raw = fields(value, at, [
		"op",
		"fact",
		"value"
	]);
	const fact = factName(raw.fact, at);
	const flag = specOf$1(fact).kind === "flag";
	if (isObject$1(raw.value)) throw new Refused("unsupported", at, "A fact can be compared with a fixed limit only.");
	if (flag) {
		if (op !== "eq" || typeof raw.value !== "boolean") throw new Refused("malformed", at, "This fact is yes or no, so it needs “eq” and true or false.");
		return {
			op,
			fact,
			value: raw.value
		};
	}
	if (typeof raw.value !== "number" || !Number.isFinite(raw.value) || Math.abs(raw.value) > LIMITS.magnitude) throw new Refused("malformed", at, "A finite number is expected here.");
	return {
		op,
		fact,
		value: raw.value
	};
}
function readPolicy(value, at, sources) {
	const raw = fields(value, at, [
		"schemaVersion",
		"id",
		"version",
		"provenance",
		"rules"
	]);
	if (raw.schemaVersion !== "king-policy.1.0.0") throw new Refused("unsupported", at, "This policy schema version is not supported.");
	if (typeof raw.id !== "string" || !ID$2.test(raw.id) || raw.id.length > 80) throw new Refused("malformed", at, "The policy identifier is not valid.");
	if (typeof raw.version !== "string" || !VERSION.test(raw.version)) throw new Refused("malformed", at, "The policy version must look like 1.0.0.");
	const origin = fields(raw.provenance, `${at}.provenance`, ["source", "description"]);
	const source = sources.find((item) => item === origin.source);
	if (!source) throw new Refused("reserved", at, "This policy claims an origin that it may not use.");
	const reserved = (id) => /^king(?:[.-]|$)/.test(id) || source === "organization" && /^limits(?:[.-]|$)/.test(id);
	if (reserved(raw.id)) throw new Refused("reserved", at, "This policy identifier is reserved.");
	if (!Array.isArray(raw.rules)) throw new Refused("malformed", at, "A list of rules is expected here.");
	if (raw.rules.length > LIMITS.rules) throw new Refused("too-large", at, `At most ${LIMITS.rules} rules are supported.`);
	const rules = Array.from(raw.rules, (item, index) => {
		const where = `${at}.rules.${index}`;
		const rule = fields(item, where, [
			"id",
			"title",
			"stage",
			"priority",
			"require",
			"evidence",
			"failure"
		], ["when"]);
		if (typeof rule.id !== "string" || !ID$2.test(rule.id) || rule.id.length > 80) throw new Refused("malformed", where, "The rule identifier is not valid.");
		if (reserved(rule.id)) throw new Refused("reserved", where, "This rule identifier is reserved.");
		if (rule.stage !== "eligibility" && rule.stage !== "authorization") throw new Refused("malformed", where, "The stage must be eligibility or authorization.");
		if (!Number.isInteger(rule.priority) || rule.priority < 0 || rule.priority > 999) throw new Refused("malformed", where, "The priority must be a whole number from 0 to 999.");
		if (!Array.isArray(rule.evidence) || !rule.evidence.length || rule.evidence.length > Object.keys(FACTS).length) throw new Refused("malformed", where, "A rule must name the evidence it needs.");
		const size = { nodes: 0 };
		return {
			id: rule.id,
			title: text$2(rule.title, `${where}.title`),
			stage: rule.stage,
			priority: rule.priority,
			...Object.hasOwn(rule, "when") ? { when: readCondition(rule.when, `${where}.when`, 1, size) } : {},
			require: readCondition(rule.require, `${where}.require`, 1, size),
			evidence: [...new Set(Array.from(rule.evidence, (name) => factName(name, `${where}.evidence`)))].sort(),
			failure: text$2(rule.failure, `${where}.failure`)
		};
	});
	return {
		schemaVersion: POLICY_SCHEMA,
		id: raw.id,
		version: raw.version,
		provenance: {
			source,
			description: text$2(origin.description, `${at}.provenance`)
		},
		rules
	};
}
const RANK$1 = {
	"built-in": 0,
	"user-limits": 1,
	organization: 2
};
const lexical = (a, b) => a < b ? -1 : a > b ? 1 : 0;
/** One fixed order: mandatory rules, then the user's limits, then other policies. */
function orderedRules(policies) {
	return policies.flatMap((policy) => policy.rules.map((rule) => ({
		rule,
		policy
	}))).sort((a, b) => RANK$1[a.policy.provenance.source] - RANK$1[b.policy.provenance.source] || b.rule.priority - a.rule.priority || lexical(a.rule.id, b.rule.id));
}
/**
* Put the mandatory rules in force together with any others. When one policy
* cannot be read, nothing is guessed: the problem is kept and every plan is withheld.
*/
function enforceRules(limits = null, organization = []) {
	const policies = [MANDATORY_POLICY];
	const problems = [];
	const read = (value, at, source) => {
		try {
			policies.push(readPolicy(value, at, [source]));
		} catch (error) {
			problems.push(error instanceof Refused ? {
				code: error.code,
				at: error.at,
				message: error.message
			} : {
				code: "malformed",
				at,
				message: "This policy could not be read."
			});
		}
	};
	if (limits !== null) read(limits, "limits", "user-limits");
	if (!Array.isArray(organization)) problems.push({
		code: "malformed",
		at: "organization",
		message: "A list of policies is expected here."
	});
	else if (organization.length > LIMITS.policies) problems.push({
		code: "too-large",
		at: "organization",
		message: `At most ${LIMITS.policies} policies are supported.`
	});
	else Array.from(organization, (item, index) => read(item, `organization.${index}`, "organization"));
	const ids = policies.flatMap((policy) => policy.rules.map((rule) => rule.id));
	const names = policies.map((policy) => policy.id);
	if (ids.length > LIMITS.rules) problems.push({
		code: "too-large",
		at: "rules",
		message: `At most ${LIMITS.rules} rules are supported in total.`
	});
	if (new Set(ids).size !== ids.length || new Set(names).size !== names.length) problems.push({
		code: "duplicate",
		at: "rules",
		message: "Two policies or rules share one identifier."
	});
	policies.sort((a, b) => RANK$1[a.provenance.source] - RANK$1[b.provenance.source] || lexical(a.id, b.id));
	return {
		policies,
		problems,
		report: problems.length ? {
			conflicts: [],
			undecided: []
		} : findConflicts(orderedRules(policies).map(({ rule }) => rule))
	};
}
const compare$2 = (condition, value) => {
	if (condition.op === "eq") return value === condition.value;
	const left = value;
	const right = condition.value;
	return condition.op === "gte" ? left >= right : condition.op === "lte" ? left <= right : condition.op === "gt" ? left > right : left < right;
};
/** A value outside its range is treated as missing. It proves nothing. */
function usable(fact, value) {
	const { kind, whole } = specOf$1(fact);
	if (kind === "flag") return typeof value === "boolean";
	return typeof value === "number" && Number.isFinite(value) && value >= 0 && (kind !== "share" || value <= 1) && (!whole || Number.isInteger(value));
}
function readFact(facts, fact) {
	const value = Object.hasOwn(facts, fact) ? facts[fact] : null;
	if (isObject$1(value) && Array.isArray(value.conflicting) && value.conflicting.length > 1 && value.conflicting.every((item) => usable(fact, item))) return {
		state: "conflicting",
		values: value.conflicting
	};
	return usable(fact, value) ? {
		state: "known",
		value
	} : { state: "missing" };
}
function truth(condition, facts) {
	if (condition.op === "not") {
		const inner = truth(condition.of, facts);
		return inner === "true" ? "false" : inner === "false" ? "true" : inner;
	}
	if (condition.op === "all" || condition.op === "any") {
		const parts = condition.of.map((item) => truth(item, facts));
		const settles = condition.op === "all" ? "false" : "true";
		return parts.includes(settles) ? settles : parts.includes("conflict") ? "conflict" : parts.includes("unknown") ? "unknown" : condition.op === "all" ? "true" : "false";
	}
	const observed = readFact(facts, condition.fact);
	return observed.state === "missing" ? "unknown" : observed.state === "conflicting" ? "conflict" : compare$2(condition, observed.value) ? "true" : "false";
}
const OUTCOME = {
	true: "SATISFIED",
	false: "VIOLATED",
	unknown: "UNKNOWN",
	conflict: "CONFLICT"
};
function evaluateRule(rule, facts) {
	const applies = rule.when ? truth(rule.when, facts) : "true";
	if (applies === "false") return {
		applies: false,
		outcome: null
	};
	if (applies !== "true") return {
		applies: null,
		outcome: OUTCOME[applies]
	};
	const needed = rule.evidence.map((fact) => readFact(facts, fact).state);
	return {
		applies: true,
		outcome: needed.includes("conflicting") ? "CONFLICT" : needed.includes("missing") ? "UNKNOWN" : OUTCOME[truth(rule.require, facts)]
	};
}
const worst = (outcomes) => [
	"CONFLICT",
	"UNKNOWN",
	"VIOLATED"
].find((item) => outcomes.includes(item)) ?? "SATISFIED";
function evaluateFacts(inForce, facts) {
	const rules = orderedRules(inForce.policies);
	const first = rules.map(({ rule }) => evaluateRule(rule, facts));
	const applied = new Set(rules.filter((_, index) => first[index].applies).map(({ rule }) => rule.id));
	const clashing = new Set(inForce.report.conflicts.filter((item) => item.ruleIds.length > 2 || item.ruleIds.every((id) => applied.has(id))).flatMap((item) => item.ruleIds));
	return conclude(inForce, first.map(({ applies, outcome }, index) => ({
		applies,
		outcome: applies && clashing.has(rules[index].rule.id) ? "CONFLICT" : outcome
	})));
}
/**
* What follows from the result of each rule, in the fixed rule order. A saved trace
* goes through here as well, so reading one evaluates no rule a second time.
*/
function conclude({ policies, problems }, results) {
	const rules = orderedRules(policies);
	const trace = rules.map(({ rule, policy }, index) => ({
		ruleId: rule.id,
		policyId: policy.id,
		policyVersion: policy.version,
		stage: rule.stage,
		applies: results[index].applies,
		outcome: results[index].outcome
	}));
	const failed = trace.filter((item) => item.outcome !== null && item.outcome !== "SATISFIED");
	const withheldBy = failed.filter((item) => item.stage === "eligibility" || item.outcome === "CONFLICT").map((item) => item.ruleId);
	const outstanding = failed.filter((item) => item.stage === "authorization").map((item) => item.ruleId);
	const eligible = !problems.length && !withheldBy.length;
	const approvalsRequired = Math.max(1, ...rules.filter(({ rule }, index) => rule.stage === "authorization" && trace[index].applies !== false).flatMap(({ rule }) => comparisons(rule.require)).flatMap((item) => item.fact === "approvalsRecorded" && (item.op === "gte" || item.op === "eq") ? [Math.ceil(item.value)] : []));
	return {
		outcome: problems.length ? "UNKNOWN" : worst(trace.filter((item) => item.stage === "eligibility" || item.outcome === "CONFLICT").map((item) => item.outcome)),
		eligibility: eligible ? "ELIGIBLE" : "WITHHELD",
		withheldBy,
		authorization: {
			state: eligible && !outstanding.length ? "APPROVALS_RECORDED" : "NOT_AUTHORIZED",
			approvalsRequired,
			outstanding
		},
		trace
	};
}
function comparisons(condition) {
	return condition.op === "not" ? comparisons(condition.of) : condition.op === "all" || condition.op === "any" ? condition.of.flatMap(comparisons) : [condition];
}
const holds$1 = (condition, values) => condition.op === "not" ? !holds$1(condition.of, values) : condition.op === "all" ? condition.of.every((item) => holds$1(item, values)) : condition.op === "any" ? condition.of.some((item) => holds$1(item, values)) : compare$2(condition, values.get(condition.fact));
/**
* Values that stand for all values of one fact. Limits cut the number line into
* pieces, and no comparison changes inside a piece. So each limit and one value
* from each piece cover every case.
*/
function samples(fact, limits) {
	const { kind, whole } = specOf$1(fact);
	if (kind === "flag") return [false, true];
	const top = kind === "share" ? 1 : Math.max(0, ...limits) + 2;
	const inside = limits.filter((value) => value >= 0 && value <= top);
	if (whole) return [.../* @__PURE__ */ new Set([0, ...inside.flatMap((value) => [
		Math.floor(value) - 1,
		Math.floor(value),
		Math.ceil(value),
		Math.ceil(value) + 1
	])])].filter((value) => value >= 0).sort((a, b) => a - b);
	const points = [.../* @__PURE__ */ new Set([
		0,
		...inside,
		top
	])].sort((a, b) => a - b);
	return points.flatMap((value, index) => index ? [(points[index - 1] + value) / 2, value] : [value]);
}
function findConflicts(rules) {
	const conflicts = [];
	const undecided = [];
	let steps = LIMITS.steps;
	/** Can all of these hold at once? Null when the bound was reached first. */
	const possible = (conditions) => {
		const limits = /* @__PURE__ */ new Map();
		for (const item of conditions.flatMap(comparisons)) limits.set(item.fact, [...limits.get(item.fact) ?? [], ...typeof item.value === "number" ? [item.value] : []]);
		const axes = [...limits].map(([fact, values]) => [fact, samples(fact, values)]);
		const cases = axes.reduce((product, [, values]) => product * values.length, 1);
		if (cases > LIMITS.cases) return null;
		const values = /* @__PURE__ */ new Map();
		for (let index = 0; index < cases; index++) {
			if ((steps -= conditions.length) < 0) return null;
			let rest = index;
			for (const [fact, options] of axes) {
				values.set(fact, options[rest % options.length]);
				rest = Math.floor(rest / options.length);
			}
			if (conditions.every((item) => holds$1(item, values))) return true;
		}
		return false;
	};
	const when = (rule) => rule.when ? [rule.when] : [];
	const factsOf = (rule) => new Set([...when(rule), rule.require].flatMap(comparisons).map((item) => item.fact));
	const unsure = (group) => undecided.push({
		ruleIds: group.map((rule) => rule.id),
		reason: "These rules have too many cases to check within the limit."
	});
	const add = (kind, group, explanation) => conflicts.push({
		kind,
		ruleIds: group.map((rule) => rule.id),
		explanation
	});
	const sound = rules.filter((rule) => {
		const alone = possible([...when(rule), rule.require]);
		if (alone) return true;
		if (alone === null) {
			unsure([rule]);
			return false;
		}
		const reachable = possible(when(rule));
		if (reachable === null) unsure([rule]);
		else if (reachable) add("impossible-requirement", [rule], `No value can satisfy “${rule.title}”: it requires ${describeCondition(rule.require)}.`);
		return false;
	});
	const paired = /* @__PURE__ */ new Set();
	sound.forEach((a, index) => {
		for (const b of sound.slice(index + 1)) {
			const shared = factsOf(b);
			if (![...factsOf(a)].some((fact) => shared.has(fact))) continue;
			const both = [...when(a), ...when(b)];
			const joint = possible([
				...both,
				a.require,
				b.require
			]);
			if (joint) continue;
			const alone = joint === null ? [null] : [possible([...both, a.require]), possible([...both, b.require])];
			if (alone.includes(false)) continue;
			if (alone.includes(null)) {
				unsure([a, b]);
				continue;
			}
			const simple = [a.require, b.require].every((item) => "fact" in item && typeof item.value === "number");
			add(simple ? "incompatible-thresholds" : "contradictory-rules", [a, b], `“${a.title}” requires ${describeCondition(a.require)}. “${b.title}” requires ${describeCondition(b.require)}. Both cannot hold${both.length ? " where both rules apply" : ""}.`);
			paired.add(a.id).add(b.id);
		}
	});
	const left = new Set(sound.filter((rule) => !paired.has(rule.id)));
	while (left.size) {
		const [start] = left;
		left.delete(start);
		const group = [start];
		const known = factsOf(start);
		for (let grown = true; grown;) {
			grown = false;
			for (const rule of left) if ([...factsOf(rule)].some((fact) => known.has(fact))) {
				left.delete(rule);
				group.push(rule);
				factsOf(rule).forEach((fact) => known.add(fact));
				grown = true;
			}
		}
		if (group.length < 3) continue;
		const met = (items) => possible(items.map((rule) => rule.when ? {
			op: "any",
			of: [{
				op: "not",
				of: rule.when
			}, rule.require]
		} : rule.require));
		const together = met(group);
		if (together) continue;
		if (together === null) {
			unsure(group);
			continue;
		}
		let core = group;
		for (const rule of group) {
			const fewer = core.filter((item) => item !== rule);
			if (met(fewer) === false) core = fewer;
		}
		core = rules.filter((rule) => core.includes(rule));
		add("contradictory-rules", core, `No plan can satisfy these rules together: ${core.map((rule) => `“${rule.title}”`).join(", ")}.`);
	}
	return {
		conflicts,
		undecided
	};
}
const trim = (value) => String(Number(value.toFixed(4)));
function formatValue(fact, value) {
	if (typeof value === "boolean") return value ? "yes" : "no";
	const { kind } = specOf$1(fact);
	return kind === "share" ? percentText(value) : kind === "hours" ? `${trim(value)} ${value === 1 ? "hour" : "hours"}` : kind === "days" ? `${trim(value)} ${value === 1 ? "day" : "days"}` : trim(value);
}
const WORDS$1 = {
	gte: "at least",
	lte: "at most",
	gt: "more than",
	lt: "less than",
	eq: "exactly"
};
function describeCondition(condition) {
	if (condition.op === "not") return `not (${describeCondition(condition.of)})`;
	if (condition.op === "all" || condition.op === "any") return condition.of.map((item) => "fact" in item ? describeCondition(item) : `(${describeCondition(item)})`).join(condition.op === "all" ? " and " : " or ");
	if (condition.op === "gte" && condition.value === 0) return `${FACTS[condition.fact].label}: any known value`;
	return `${FACTS[condition.fact].label}: ${typeof condition.value === "boolean" ? "" : `${WORDS$1[condition.op]} `}${formatValue(condition.fact, condition.value)}`;
}

// ../../src/quant/kdpl.ts
/**
* KDPL, the KING Decision Policy Language, version 1.0.
*
* A policy author writes rules as text. This file turns the text into the plain policy
* data of symbolic.ts in four steps: tokens, syntax tree, checks, compilation. The
* symbolic core then evaluates the result like any other policy.
*
* Grammar, where a name in quotes is written as it stands:
*
*   document   = "kdpl" "1.0" policy ;
*   policy     = "policy" id "version" semver title "{" rule { rule } "}" ;
*   rule       = ( "rule" | "approval" ) id title "{" [ "priority" number ] [ "when" condition ]
*                "require" condition "otherwise" text "}" ;
*   condition  = both { "or" both } ;
*   both       = part { "and" part } ;
*   part       = "not" part | "(" condition ")" | comparison ;
*   comparison = fact ( ">=" | "<=" | ">" | "<" | "=" ) number [ "%" | "hours" | "days" ]
*              | fact "is" ( "yes" | "no" ) ;
*   title, text = one line between double quotes. A comment runs from "#" to the line end.
*
* The language has no variables, functions, loops, imports or input. No text is run as
* code. A rule can add a requirement, and there is no way to write the removal of one.
*/
const KDPL_VERSION = "1.0";
/** Characters of source, rules per policy, nested brackets, and problems reported at once. */
const KDPL_LIMITS = {
	source: 16e3,
	rules: 32,
	nesting: 16,
	diagnostics: 20,
	decimals: 4
};
/** The name of each fact in the language. These names are part of the language version. */
const VOCABULARY = {
	"chance.plan": "chanceOnPlanDate",
	"chance.original": "chanceOnOriginalDate",
	"deadline.move": "deadlineMoveDays",
	"overlap.unconfirmed": "unconfirmedOverlaps",
	"changes.count": "changeCount",
	"capacity.extra": "overtimeDays",
	"cost.total": "cost",
	"scope.authorized": "scopeAuthorized",
	"scope.mandatory-kept": "mandatoryScopeKept",
	"model.feasible": "withinEngineLimits",
	"evidence.complete": "evidenceComplete",
	"evidence.live": "evidenceIsLive",
	"evidence.age": "evidenceAgeHours",
	"receipt.verified": "receiptVerified",
	"approvals.recorded": "approvalsRecorded",
	"approvals.by-proposer": "proposerApproved"
};
const NAME_OF = Object.fromEntries(Object.entries(VOCABULARY).map(([name, fact]) => [fact, name]));
const APPROVAL_FACTS = /* @__PURE__ */ new Set(["approvalsRecorded", "proposerApproved"]);
const specOf = (fact) => FACTS[fact];
const unitOf = (fact) => ({
	share: "%",
	hours: "hours",
	days: "days",
	flag: "flag"
})[specOf(fact).kind] ?? "";
var Problem = class extends Error {
	code;
	span;
	constructor(code, span, message) {
		super(message);
		this.code = code;
		this.span = span;
	}
};
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufffd]/;
/** Every step takes at least one character, so the work grows with the length only. */
function tokenize(source) {
	const tokens = [];
	const problems = [];
	let at = 0;
	const take = (pattern) => {
		pattern.lastIndex = at;
		return pattern.exec(source)?.[0] ?? null;
	};
	const push = (kind, text) => {
		tokens.push({
			kind,
			text,
			start: at,
			end: at + text.length
		});
		at += text.length;
	};
	const hidden = (text) => {
		const found = HIDDEN.exec(text);
		if (found) problems.push(new Problem("KDPL103", {
			start: at + found.index,
			end: at + found.index + 1
		}, "This text holds a hidden or control character. Remove it."));
	};
	while (at < source.length) {
		const space = take(/[ \t\r\n]+/y);
		if (space) {
			at += space.length;
			continue;
		}
		const comment = take(/#[^\n]*/y);
		if (comment) {
			hidden(comment.replace(/\r$/, ""));
			push("comment", comment);
			continue;
		}
		const quoted = take(/"(?:[^"\\\n]|\\["\\])*"/y);
		if (quoted) {
			hidden(quoted);
			push("string", quoted);
			continue;
		}
		const word = take(/[A-Za-z][A-Za-z0-9._-]*/y);
		if (word) {
			push("word", word);
			continue;
		}
		const number = take(/\d[\d.]*/y);
		if (number) {
			push("number", number);
			continue;
		}
		const symbol = take(/>=|<=|[<>=%(){}]/y);
		if (symbol) {
			push("symbol", symbol);
			continue;
		}
		if (source[at] === "\"") {
			const rest = take(/"[^\n]*/y);
			problems.push(new Problem("KDPL102", {
				start: at,
				end: at + rest.length
			}, "This text needs a closing quotation mark on the same line. Inside it, write \\\" for a quotation mark and \\\\ for a backslash."));
			at += rest.length;
			continue;
		}
		const symbolText = String.fromCodePoint(source.codePointAt(at));
		problems.push(new Problem("KDPL101", {
			start: at,
			end: at + symbolText.length
		}, HIDDEN.test(symbolText) ? "There is a hidden or control character here. Remove it." : symbolText === "-" ? "Numbers cannot be negative in this language." : `“${symbolText}” is not part of the language.`));
		at += symbolText.length;
	}
	return {
		tokens,
		problems
	};
}
const OPERATORS = {
	">=": "gte",
	"<=": "lte",
	">": "gt",
	"<": "lt",
	"=": "eq"
};
const SYMBOL_OF = {
	gte: ">=",
	lte: "<=",
	gt: ">",
	lt: "<",
	eq: "="
};
const REMOVALS = /* @__PURE__ */ new Set([
	"allow",
	"approve",
	"authorize",
	"bypass",
	"delete",
	"disable",
	"except",
	"execute",
	"exempt",
	"grant",
	"ignore",
	"override",
	"permit",
	"remove",
	"run",
	"skip",
	"waive"
]);
var Parser = class {
	tokens;
	length;
	at = 0;
	problems = [];
	constructor(tokens, length) {
		this.tokens = tokens;
		this.length = length;
	}
	get next() {
		return this.tokens[this.at];
	}
	get span() {
		return this.next ?? {
			start: this.length,
			end: this.length
		};
	}
	get shown() {
		return this.next ? `“${this.next.text.length > 40 ? `${this.next.text.slice(0, 40)}…` : this.next.text}”` : "the end of the text";
	}
	is(text) {
		return this.next?.text === text && this.next.kind !== "string";
	}
	wrong(expected) {
		const { next } = this;
		if (next?.kind === "word" && REMOVALS.has(next.text.toLowerCase())) throw new Problem("KDPL401", next, `“${next.text}” is not an operation of this language. A policy can only add requirements. It cannot switch off a built-in rule, approve a plan or carry one out.`);
		throw new Problem("KDPL201", this.span, `Expected ${expected}, but found ${this.shown}.`);
	}
	take(text) {
		if (!this.is(text)) this.wrong(`“${text}”`);
		return this.tokens[this.at++];
	}
	kind(kind, expected) {
		if (this.next?.kind !== kind) this.wrong(expected);
		return this.tokens[this.at++];
	}
	text(expected) {
		const token = this.kind("string", expected);
		return {
			start: token.start,
			end: token.end,
			text: token.text.slice(1, -1).replace(/\\(["\\])/g, "$1")
		};
	}
	name(expected) {
		const { start, end, text } = this.kind("word", expected);
		return {
			start,
			end,
			text
		};
	}
	document() {
		try {
			const { start } = this.take("kdpl");
			const version = this.kind("number", `the language version ${"1.0"}`);
			if (version.text !== "1.0") throw new Problem("KDPL203", version, `Language version ${version.text} is not supported. This app reads version ${"1.0"}.`);
			this.take("policy");
			const id = this.name("a policy identifier, such as release.guardrails");
			this.take("version");
			const { start: from, end: to, text } = this.kind("number", "a policy version, such as 1.0.0");
			const title = this.text("a policy title in quotation marks");
			this.take("{");
			const rules = [];
			do {
				const rule = this.recover();
				if (rule) rules.push(rule);
			} while (this.next && !this.is("}"));
			if (!this.problems.length) {
				this.take("}");
				if (this.next) throw new Problem("KDPL204", this.next, `The policy has ended, so ${this.shown} does not belong here. A text holds one policy.`);
			}
			return this.problems.length ? null : {
				start,
				end: this.length,
				language: "1.0",
				id,
				version: {
					start: from,
					end: to,
					text
				},
				title,
				rules
			};
		} catch (error) {
			if (!(error instanceof Problem)) throw error;
			this.problems.push(error);
			return null;
		}
	}
	/** One broken rule should not hide the problems in the next. Always moves forward. */
	recover() {
		const from = this.at;
		try {
			return this.rule();
		} catch (error) {
			if (!(error instanceof Problem)) throw error;
			this.problems.push(error);
			this.at = Math.max(this.at, from + 1);
			while (this.next && !((this.is("rule") || this.is("approval")) && this.tokens[this.at + 1]?.kind === "word")) this.at += 1;
			return null;
		}
	}
	rule() {
		if (!this.is("rule") && !this.is("approval")) this.wrong("“rule” or “approval”");
		const head = this.tokens[this.at++];
		const id = this.name("a rule identifier, such as enough-chance");
		const title = this.text("a rule title in quotation marks");
		this.take("{");
		let priority = null;
		if (this.is("priority")) {
			this.at += 1;
			const token = this.kind("number", "a whole number from 0 to 999");
			priority = {
				start: token.start,
				end: token.end,
				value: /^\d{1,3}$/.test(token.text) ? Number(token.text) : NaN
			};
		}
		let when = null;
		if (this.is("when")) {
			this.at += 1;
			when = this.condition(0);
		}
		this.take("require");
		const require = this.condition(0);
		this.take("otherwise");
		const otherwise = this.text("one sentence in quotation marks");
		return {
			start: head.start,
			end: this.take("}").end,
			kind: head.text,
			id,
			title,
			priority,
			when,
			require,
			otherwise
		};
	}
	condition(depth) {
		return this.group("or", "any", () => this.group("and", "all", () => this.part(depth)));
	}
	group(word, type, part) {
		const of = [part()];
		while (this.is(word)) {
			this.at += 1;
			of.push(part());
		}
		if (of.length === 1) return of[0];
		return {
			type,
			start: of[0].start,
			end: of.at(-1).end,
			of: of.flatMap((item) => item.type === type ? item.of : [item])
		};
	}
	part(depth) {
		if (depth >= KDPL_LIMITS.nesting) throw new Problem("KDPL202", this.span, `A condition may hold ${KDPL_LIMITS.nesting} levels of brackets and “not”.`);
		if (this.is("not")) {
			const { start } = this.tokens[this.at++];
			const of = this.part(depth + 1);
			return {
				type: "not",
				start,
				end: of.end,
				of
			};
		}
		if (this.is("(")) {
			this.at += 1;
			const inner = this.condition(depth + 1);
			this.take(")");
			return inner;
		}
		const token = this.name("a fact, such as chance.plan");
		const factSpan = {
			start: token.start,
			end: token.end
		};
		if ([
			"and",
			"or",
			"is",
			"require",
			"otherwise",
			"when",
			"rule",
			"approval",
			"priority"
		].includes(token.text)) {
			this.at -= 1;
			this.wrong("a fact, such as chance.plan");
		}
		if (this.is("is")) {
			this.at += 1;
			if (!this.is("yes") && !this.is("no")) this.wrong("“yes” or “no”");
			const answer = this.tokens[this.at++];
			return {
				type: "compare",
				start: token.start,
				end: answer.end,
				fact: token.text,
				factSpan,
				op: "eq",
				value: answer.text === "yes",
				unit: "flag",
				valueSpan: {
					start: answer.start,
					end: answer.end
				}
			};
		}
		const op = this.next?.kind === "symbol" ? OPERATORS[this.next.text] : void 0;
		if (!op) this.wrong("“>=”, “<=”, “>”, “<”, “=” or “is”");
		const sign = this.tokens[this.at++];
		const after = this.next;
		if (sign.text === "=" && after?.kind === "symbol" && after.start === sign.end && /^[<>=]$/.test(after.text)) throw new Problem("KDPL205", {
			start: sign.start,
			end: after.end
		}, `“=${after.text}” is not a comparison of this language. Write “${after.text === "=" ? "=" : `${after.text}=`}”.`);
		const number = this.kind("number", "a number");
		if (!new RegExp(`^\\d{1,10}(?:\\.\\d{1,${KDPL_LIMITS.decimals}})?$`).test(number.text)) throw new Problem("KDPL104", number, `A number has at most 10 digits, then at most ${KDPL_LIMITS.decimals} decimals after a point.`);
		let unit = "";
		let { end } = number;
		if (this.is("%")) {
			unit = "%";
			end = this.tokens[this.at++].end;
		} else if (this.is("hours") || this.is("hour")) {
			unit = "hours";
			end = this.tokens[this.at++].end;
		} else if (this.is("days") || this.is("day")) {
			unit = "days";
			end = this.tokens[this.at++].end;
		}
		return {
			type: "compare",
			start: token.start,
			end,
			fact: token.text,
			factSpan,
			op,
			value: Number(number.text),
			unit,
			valueSpan: {
				start: number.start,
				end
			}
		};
	}
};
const ID$1 = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){0,7}$/;
const parts = (item) => item.type === "compare" ? [item] : item.type === "not" ? parts(item.of) : item.of.flatMap(parts);
/** How many edits turn one name into another. Both names are short. */
function distance(a, b) {
	let row = Array.from({ length: b.length + 1 }, (_, index) => index);
	for (let i = 1; i <= a.length; i++) row = row.reduce((next, above, j) => {
		next.push(j ? Math.min(above + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1])) : i);
		return next;
	}, []);
	return row[b.length];
}
function closest(name) {
	const [best] = Object.keys(VOCABULARY).map((item) => [item, distance(name.slice(0, 40).toLowerCase(), item)]).sort((a, b) => a[1] - b[1]);
	return best[1] <= 4 ? ` Did you mean ${best[0]}?` : ` The facts are ${Object.keys(VOCABULARY).join(", ")}.`;
}
/** The smallest or largest value that meets a limit. For whole numbers, "> 0" is "at least 1". */
const bound = (op, value, whole) => whole ? op === "gt" ? Math.floor(value) + 1 : op === "gte" ? Math.ceil(value) : op === "lt" ? Math.ceil(value) - 1 : Math.floor(value) : value;
const BUILT_IN = orderedRules([MANDATORY_POLICY]).flatMap(({ rule }) => "fact" in rule.require && typeof rule.require.value === "number" && !(rule.require.op === "gte" && rule.require.value === 0) ? [{
	title: rule.title,
	fact: rule.require.fact,
	op: rule.require.op,
	value: rule.require.value
}] : []);
function check(policy) {
	const problems = [];
	const add = (code, span, message) => problems.push(new Problem(code, span, message));
	const identifier = (name, what) => {
		if (/^(?:king|limits)(?:[.-]|$)/.test(name.text.toLowerCase())) add("KDPL402", name, `Names that start with “king” or “limits” belong to the rules that ship with TeamGuard. This ${what} cannot replace or change one of them.`);
		else if (!ID$1.test(name.text) || name.text.length > 80) add("KDPL308", name, `A ${what} uses small letters, digits, points and hyphens, such as release.guardrails, with at most 80 characters.`);
	};
	const line = (item) => {
		if (!item.text.trim() || item.text.length > LIMITS.text) add("KDPL310", item, `A text needs 1 to ${LIMITS.text} characters.`);
	};
	identifier(policy.id, "policy identifier");
	line(policy.title);
	if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(policy.version.text)) add("KDPL311", policy.version, "A policy version has three numbers, such as 1.0.0.");
	if (policy.rules.length > KDPL_LIMITS.rules) add("KDPL307", policy.rules[KDPL_LIMITS.rules], `A policy may hold ${KDPL_LIMITS.rules} rules.`);
	const seen = /* @__PURE__ */ new Set();
	for (const rule of policy.rules) {
		identifier(rule.id, "rule identifier");
		line(rule.title);
		line(rule.otherwise);
		if (seen.has(rule.id.text)) add("KDPL306", rule.id, `Two rules share the identifier ${rule.id.text}.`);
		seen.add(rule.id.text);
		if (rule.priority && !Number.isInteger(rule.priority.value)) add("KDPL303", rule.priority, "A priority is a whole number from 0 to 999.");
		const size = { nodes: 0 };
		const measure = (item, depth) => {
			size.nodes += 1;
			if (depth > LIMITS.depth) throw new Problem("KDPL307", item, `A condition may have ${LIMITS.depth} levels. Split it into several rules.`);
			if (size.nodes > LIMITS.nodes) throw new Problem("KDPL307", item, `The conditions of one rule may have ${LIMITS.nodes} parts. Split them into several rules.`);
			if (item.type === "compare") return;
			if (item.type !== "not" && item.of.length > LIMITS.children) throw new Problem("KDPL307", item, `At most ${LIMITS.children} conditions can be joined by one “and” or “or”.`);
			for (const part of item.type === "not" ? [item.of] : item.of) measure(part, depth + 1);
		};
		try {
			for (const item of [rule.when, rule.require]) if (item) measure(item, 1);
		} catch (error) {
			if (!(error instanceof Problem)) throw error;
			problems.push(error);
		}
		for (const [clause, item] of [["when", rule.when], ["require", rule.require]]) for (const part of item ? parts(item) : []) {
			if (!Object.hasOwn(VOCABULARY, part.fact)) {
				add("KDPL301", part.factSpan, `“${part.fact}” is not a fact of this language.${closest(part.fact)}`);
				continue;
			}
			const fact = VOCABULARY[part.fact];
			const unit = unitOf(fact);
			const { whole, label } = specOf(fact);
			if (unit === "flag" ? part.unit !== "flag" : part.unit !== unit) {
				add("KDPL302", part.valueSpan, unit === "flag" ? `${part.fact} is answered with yes or no, so write “${part.fact} is yes”.` : part.unit === "flag" ? `${part.fact} is a number, so compare it with a limit.` : unit === "" ? `${part.fact} has no unit, so write the number alone.` : `${part.fact} needs its unit, such as “${unit === "%" ? "80%" : `5 ${unit}`}”.`);
				continue;
			}
			if (typeof part.value === "number") {
				if (unit === "%" && part.value > 100) add("KDPL303", part.valueSpan, "A chance lies between 0% and 100%.");
				else if (part.value > LIMITS.magnitude) add("KDPL303", part.valueSpan, `A number may not exceed ${LIMITS.magnitude}.`);
				if (whole && !Number.isInteger(part.value)) add("KDPL304", part.valueSpan, `${label[0].toUpperCase()}${label.slice(1)}: only whole numbers are possible.`);
			}
			const approval = APPROVAL_FACTS.has(fact);
			if (approval && (rule.kind === "rule" || clause === "when")) add("KDPL309", part.factSpan, rule.kind === "rule" ? `${part.fact} belongs in an “approval” block. A “rule” decides whether a plan may be put forward, before anyone approves it.` : `${part.fact} can be required, but it cannot decide when a rule applies.`);
			if (!approval && rule.kind === "approval" && clause === "require") add("KDPL309", part.factSpan, `An “approval” block requires approvals. Put ${part.fact} in a “rule”, or after “when”.`);
		}
		const main = rule.require;
		if (main.type === "compare" && typeof main.value === "number" && Object.hasOwn(VOCABULARY, main.fact)) {
			const fact = VOCABULARY[main.fact];
			const { whole = false } = specOf(fact);
			const fixed = BUILT_IN.find((item) => item.fact === fact && item.op[0] === main.op[0] && (item.op[0] === "g" ? bound(main.op, main.value, whole) < item.value : bound(main.op, main.value, whole) > item.value));
			if (fixed) add("KDPL403", main, `This is looser than the built-in rule “${fixed.title}”, which requires ${NAME_OF[fact]} ${SYMBOL_OF[fixed.op]} ${fixed.value}. A policy can be stricter than a built-in rule, never looser.`);
		}
	}
	return problems;
}
const DEFAULT_PRIORITY = 100;
const ordered = (policy) => [...policy.rules].sort((a, b) => (b.priority?.value ?? DEFAULT_PRIORITY) - (a.priority?.value ?? DEFAULT_PRIORITY) || (a.id.text < b.id.text ? -1 : 1));
function condition(item) {
	if (item.type === "not") return {
		op: "not",
		of: condition(item.of)
	};
	if (item.type !== "compare") return {
		op: item.type,
		of: item.of.map(condition)
	};
	return {
		op: item.op,
		fact: VOCABULARY[item.fact],
		value: item.unit === "%" ? shareFromPercent(item.value) : item.value
	};
}
function compile(policy) {
	return {
		schemaVersion: POLICY_SCHEMA,
		id: policy.id.text,
		version: policy.version.text,
		provenance: {
			source: "organization",
			description: "Draft written in KDPL. It is evaluated on request and is not in force."
		},
		rules: ordered(policy).map((rule) => ({
			id: rule.id.text,
			title: rule.title.text,
			stage: rule.kind === "rule" ? "eligibility" : "authorization",
			priority: rule.priority?.value ?? DEFAULT_PRIORITY,
			...rule.when ? { when: condition(rule.when) } : {},
			require: condition(rule.require),
			evidence: [...new Set(parts(rule.require).map((part) => VOCABULARY[part.fact]))].sort(),
			failure: rule.otherwise.text
		}))
	};
}
const quote = (text) => `"${text.replace(/["\\]/g, "\\$&")}"`;
function write(item) {
	if (item.type === "compare") return typeof item.value === "boolean" ? `${item.fact} is ${item.value ? "yes" : "no"}` : `${item.fact} ${SYMBOL_OF[item.op]} ${item.value}${item.unit === "%" ? "%" : item.unit && item.unit !== "flag" ? ` ${item.unit}` : ""}`;
	if (item.type === "not") return `not ${item.of.type === "not" ? write(item.of) : `(${write(item.of)})`}`;
	return item.of.map((part) => part.type === "all" || part.type === "any" ? `(${write(part)})` : write(part)).join(item.type === "all" ? " and " : " or ");
}
/**
* One fixed spelling for one meaning. Comments, spacing, spare brackets and the order of
* the rules disappear. The digest of this text therefore names the meaning of a policy.
*/
function canonicalText(policy) {
	return [
		`kdpl ${policy.language}`,
		"",
		`policy ${policy.id.text} version ${policy.version.text} ${quote(policy.title.text)} {`,
		...ordered(policy).flatMap((rule) => [
			`  ${rule.kind} ${rule.id.text} ${quote(rule.title.text)} {`,
			`    priority ${rule.priority?.value ?? DEFAULT_PRIORITY}`,
			...rule.when ? [`    when ${write(rule.when)}`] : [],
			`    require ${write(rule.require)}`,
			`    otherwise ${quote(rule.otherwise.text)}`,
			"  }"
		]),
		"}",
		""
	].join("\n");
}
function compileKdpl(source) {
	const refuse = (problems, text, tree = null) => {
		const starts = [0];
		for (let index = text.indexOf("\n"); index >= 0; index = text.indexOf("\n", index + 1)) starts.push(index + 1);
		const place = ({ code, message, span: { start, end } }) => {
			let line = starts.length;
			while (starts[line - 1] > start) line -= 1;
			return {
				code,
				message,
				line,
				column: start - starts[line - 1] + 1,
				start,
				end
			};
		};
		return {
			ok: false,
			tree,
			policy: null,
			canonical: null,
			diagnostics: [...problems].sort((a, b) => a.span.start - b.span.start).slice(0, KDPL_LIMITS.diagnostics).map(place)
		};
	};
	if (typeof source !== "string") return refuse([new Problem("KDPL105", {
		start: 0,
		end: 0
	}, "A policy is written as text.")], "");
	if (source.length > KDPL_LIMITS.source) return refuse([new Problem("KDPL105", {
		start: 0,
		end: 0
	}, `A policy may have ${KDPL_LIMITS.source} characters. This one has ${source.length}.`)], "");
	const { tokens, problems } = tokenize(source);
	if (problems.length) return refuse(problems, source);
	const parser = new Parser(tokens.filter((token) => token.kind !== "comment"), source.length);
	const tree = parser.document();
	if (!tree) return refuse(parser.problems, source);
	const meaning = check(tree);
	if (meaning.length) return refuse(meaning, source, tree);
	const canonical = canonicalText(tree);
	if (canonical.length > KDPL_LIMITS.source) return refuse([new Problem("KDPL105", tree.id, `Written out in full, this policy passes ${KDPL_LIMITS.source} characters. Split it.`)], source, tree);
	return {
		ok: true,
		tree,
		policy: compile(tree),
		canonical,
		diagnostics: []
	};
}

// src/lib/symbolic.reference.ts
const ORDER$1 = "TFUC";
const NOT = ["FTUC"];
const AND$1 = [
	"TFUC",
	"FFFF",
	"UFUC",
	"CFCC"
];
const OR = [
	"TTTT",
	"TFUC",
	"TUUC",
	"TCCC"
];
const look = (table, row, column) => table[ORDER$1.indexOf(row)][ORDER$1.indexOf(column)];
function flatten(condition) {
	if (condition.op === "not") return [...flatten(condition.of), {
		table: NOT,
		arity: 1
	}];
	if (condition.op !== "all" && condition.op !== "any") return [{ push: condition }];
	const table = condition.op === "all" ? AND$1 : OR;
	return condition.of.flatMap((item, index) => index ? [...flatten(item), {
		table,
		arity: 2
	}] : flatten(item));
}
const TESTS = {
	gte: (a, b) => !(a < b),
	lte: (a, b) => !(a > b),
	gt: (a, b) => a > b,
	lt: (a, b) => a < b,
	eq: (a, b) => a === b
};
function referenceTruth(condition, facts) {
	const stack = [];
	for (const step of flatten(condition)) if ("push" in step) {
		const seen = facts[step.push.fact];
		stack.push(seen === null || seen === void 0 ? "U" : typeof seen === "object" ? "C" : TESTS[step.push.op](seen, step.push.value) ? "T" : "F");
	} else if (step.arity === 1) stack.push(NOT[0][ORDER$1.indexOf(stack.pop())]);
	else {
		const right = stack.pop();
		stack.push(look(step.table, stack.pop(), right));
	}
	return stack[0];
}
const NAMES$1 = {
	T: "SATISFIED",
	F: "VIOLATED",
	U: "UNKNOWN",
	C: "CONFLICT"
};
function referenceOutcome(rule, facts) {
	const gate = rule.when ? referenceTruth(rule.when, facts) : "T";
	if (gate === "F") return null;
	if (gate !== "T") return NAMES$1[gate];
	const seen = rule.evidence.map((fact) => facts[fact] ?? null);
	if (seen.some((value) => value !== null && typeof value === "object")) return "CONFLICT";
	return seen.includes(null) ? "UNKNOWN" : NAMES$1[referenceTruth(rule.require, facts)];
}

// src/lib/kdpl.reference.ts
const NAMES = {
	"chance.plan": "chanceOnPlanDate",
	"chance.original": "chanceOnOriginalDate",
	"deadline.move": "deadlineMoveDays",
	"overlap.unconfirmed": "unconfirmedOverlaps",
	"changes.count": "changeCount",
	"capacity.extra": "overtimeDays",
	"cost.total": "cost",
	"scope.authorized": "scopeAuthorized",
	"scope.mandatory-kept": "mandatoryScopeKept",
	"model.feasible": "withinEngineLimits",
	"evidence.complete": "evidenceComplete",
	"evidence.live": "evidenceIsLive",
	"evidence.age": "evidenceAgeHours",
	"receipt.verified": "receiptVerified",
	"approvals.recorded": "approvalsRecorded",
	"approvals.by-proposer": "proposerApproved"
};
const words = (text) => text.replace(/("(?:\\.|[^"\\])*")|#.*/g, "$1").match(/"(?:\\.|[^"\\])*"|[A-Za-z][\w.-]*|\d+(?:\.\d+)?(?:\.\d+)?|>=|<=|[<>=%(){}]/g) ?? [];
const AND = {
	YY: "Y",
	YN: "N",
	NY: "N",
	NN: "N",
	YM: "M",
	MY: "M",
	NM: "N",
	MN: "N",
	MM: "M",
	YD: "D",
	DY: "D",
	ND: "N",
	DN: "N",
	MD: "D",
	DM: "D",
	DD: "D"
};
const FLIP = {
	Y: "N",
	N: "Y",
	M: "M",
	D: "D"
};
const or = (a, b) => FLIP[AND[FLIP[a] + FLIP[b]]];
const RANK = {
	or: 1,
	and: 2,
	not: 3
};
/** One comparison. The share is compared as hundredths, so no percentage is divided. */
function answer(fact, op, limit, percent, facts) {
	const seen = facts[NAMES[fact]];
	if (seen === null || seen === void 0) return "M";
	if (typeof seen === "object") return "D";
	if (op === "is") return seen === (limit === "yes") ? "Y" : "N";
	const left = percent ? Math.round(seen * 1e8) : seen;
	const right = percent ? Math.round(Number(limit) * 1e6) : Number(limit);
	return (op === ">=" ? left >= right : op === "<=" ? left <= right : op === ">" ? left > right : op === "<" ? left < right : left === right) ? "Y" : "N";
}
/** Reads a condition from `at`, and answers it. Stops at the first word that no condition holds. */
function solve(text, at, facts) {
	const values = [];
	const waiting = [];
	const named = [];
	const apply = () => {
		const op = waiting.pop();
		const b = values.pop();
		values.push(op === "not" ? FLIP[b] : op === "and" ? AND[values.pop() + b] : or(values.pop(), b));
	};
	for (; at < text.length; at++) {
		const word = text[at];
		if (word === "(" || word === "not") waiting.push(word);
		else if (word === ")") {
			while (waiting.at(-1) !== "(") apply();
			waiting.pop();
		} else if (word === "and" || word === "or") {
			while (waiting.length && waiting.at(-1) !== "(" && RANK[waiting.at(-1)] >= RANK[word]) apply();
			waiting.push(word);
		} else if (NAMES[word]) {
			const unit = text[at + 3];
			values.push(answer(word, text[at + 1], text[at + 2], unit === "%", facts));
			named.push(NAMES[word]);
			at += [
				"%",
				"hours",
				"hour",
				"days",
				"day"
			].includes(unit) ? 3 : 2;
		} else break;
	}
	while (waiting.length) apply();
	return {
		value: values[0],
		at,
		named
	};
}
const RESULT = {
	Y: "SATISFIED",
	N: "VIOLATED",
	M: "UNKNOWN",
	D: "CONFLICT"
};
/** The result of every rule in the text, by identifier. Null means that it does not apply. */
function referenceRun(source, facts) {
	const text = words(source);
	const results = {};
	for (let at = 0; at < text.length; at++) {
		if (text[at] !== "require") continue;
		let head = at;
		while (text[head] !== "{") head -= 1;
		const [kind, id] = [text[head - 3], text[head - 2]];
		const when = text.indexOf("when", head);
		const gate = when > 0 && when < at ? solve(text, when + 1, facts).value : "Y";
		const need = solve(text, at + 1, facts);
		const states = need.named.map((name) => facts[name] === null || facts[name] === void 0 ? "M" : typeof facts[name] === "object" ? "D" : "Y");
		results[id] = {
			kind,
			outcome: gate === "N" ? null : gate !== "Y" ? RESULT[gate] : states.includes("D") ? "CONFLICT" : states.includes("M") ? "UNKNOWN" : RESULT[need.value]
		};
	}
	return results;
}

// ../../src/governance/temporal.ts
/**
* Temporal verification of the governance audit ledger.
*
* The audit ledger already records every governance step as an ordered event.
* This file reads those events as a trace and decides whether the trace is a legal
* run of the workflow implemented in core.ts (sandbox decisions) and
* plan-approvals.ts (modeled plans). It does not change any record, it does not
* call Jira, and it has no storage dependency. It is a pure function of events.
*
* Where the rules come from
*   LIFECYCLE below restates the transitions that the services perform. Each row
*   names the service function that emits the event. The bounded exploration in
*   formal-assurance/temporal drives the real services and checks that every
*   event they emit is allowed here, so this table cannot drift silently.
*
* What a pass means
*   The recorded events form a legal run. It does not prove the events are
*   complete (a tail can be cut off without a trusted external checkpoint) or that
*   Jira data was true. Hash-chain integrity is checked separately by
*   verifyLedger and verifyPagedLedger in core.ts.
*/
const TEMPORAL_SCHEMA = "king-temporal-verification-1";
const COUNTEREXAMPLE_SCHEMA = "king-temporal-counterexample-1";
const LIFECYCLE = [
	{
		family: "decision",
		event: "PROPOSED",
		from: "INITIAL",
		to: ["PENDING_APPROVAL"],
		statusFromOutcome: false,
		emittedBy: "GovernanceService.propose"
	},
	{
		family: "decision",
		event: "APPROVAL_RECORDED",
		from: ["PENDING_APPROVAL"],
		to: ["PENDING_APPROVAL", "APPROVED"],
		statusFromOutcome: true,
		emittedBy: "GovernanceService.approve"
	},
	{
		family: "decision",
		event: "REJECTED",
		from: ["PENDING_APPROVAL"],
		to: ["REJECTED"],
		statusFromOutcome: false,
		emittedBy: "GovernanceService.reject"
	},
	{
		family: "decision",
		event: "EXPIRED",
		from: ["PENDING_APPROVAL", "APPROVED"],
		to: ["EXPIRED"],
		statusFromOutcome: false,
		emittedBy: "GovernanceService.approve, GovernanceService.execute"
	},
	{
		family: "decision",
		event: "EXECUTION_INTENT",
		from: ["APPROVED"],
		to: ["EXECUTING"],
		statusFromOutcome: false,
		emittedBy: "GovernanceService.execute"
	},
	{
		family: "decision",
		event: "EXECUTION_RECONCILIATION_REQUIRED",
		from: ["EXECUTING"],
		to: ["EXECUTING"],
		statusFromOutcome: false,
		emittedBy: "GovernanceService.execute"
	},
	{
		family: "decision",
		event: "EXECUTION_RESULT",
		from: ["EXECUTING"],
		to: [
			"EXECUTED",
			"PARTIAL",
			"CONFLICT"
		],
		statusFromOutcome: true,
		emittedBy: "GovernanceService.execute"
	},
	{
		family: "decision",
		event: "EXECUTION_RECONCILED",
		from: ["EXECUTING"],
		to: [
			"EXECUTED",
			"FAILED",
			"PARTIAL"
		],
		statusFromOutcome: true,
		emittedBy: "GovernanceService.reconcile"
	},
	{
		family: "decision",
		event: "ROLLBACK_CONFLICT",
		from: ["EXECUTED", "PARTIAL"],
		to: ["CONFLICT"],
		rollbackFrom: ["none"],
		rollbackTo: "conflict",
		statusFromOutcome: false,
		emittedBy: "GovernanceService.rollback"
	},
	{
		family: "decision",
		event: "ROLLBACK_INTENT",
		from: ["EXECUTED", "PARTIAL"],
		to: ["EXECUTED", "PARTIAL"],
		rollbackFrom: ["none"],
		rollbackTo: "pending",
		statusFromOutcome: false,
		keeps: true,
		emittedBy: "GovernanceService.rollback"
	},
	{
		family: "decision",
		event: "ROLLBACK_RESULT",
		from: ["EXECUTED", "PARTIAL"],
		to: ["ROLLED_BACK", "PARTIAL"],
		rollbackFrom: ["pending"],
		statusFromOutcome: true,
		emittedBy: "GovernanceService.rollback"
	},
	{
		family: "plan",
		event: "PLAN_PROPOSED",
		from: "INITIAL",
		to: ["PENDING_APPROVAL"],
		statusFromOutcome: true,
		emittedBy: "PlanApprovalService.propose"
	},
	{
		family: "plan",
		event: "PLAN_APPROVAL_RECORDED",
		from: ["PENDING_APPROVAL"],
		to: ["PENDING_APPROVAL", "APPROVED"],
		statusFromOutcome: true,
		emittedBy: "PlanApprovalService.approve"
	},
	{
		family: "plan",
		event: "PLAN_REJECTED",
		from: ["PENDING_APPROVAL"],
		to: ["REJECTED"],
		statusFromOutcome: true,
		emittedBy: "PlanApprovalService.reject"
	},
	{
		family: "plan",
		event: "PLAN_EXPIRED",
		from: ["PENDING_APPROVAL"],
		to: ["EXPIRED"],
		statusFromOutcome: true,
		emittedBy: "PlanApprovalService.approve"
	},
	{
		family: "plan",
		event: "PLAN_STALE",
		from: ["PENDING_APPROVAL"],
		to: ["STALE"],
		statusFromOutcome: true,
		emittedBy: "PlanApprovalService.approve"
	}
];
const APPROVAL_EVENTS = ["APPROVAL_RECORDED", "PLAN_APPROVAL_RECORDED"];
const FAMILY_OF = new Map(LIFECYCLE.map((row) => [row.event, row.family]));
const TEMPORAL_PROPERTIES = [
	{
		id: "T1",
		code: "ILLEGAL_TRANSITION",
		name: "Legal transitions only",
		statement: "Every event is a transition the workflow allows from the status before it, and its recorded outcome is one of the allowed results.",
		guards: ["GovernanceService.*", "PlanApprovalService.*"]
	},
	{
		id: "T2",
		code: "APPROVAL_BYPASS",
		name: "No approval bypass",
		statement: "A decision becomes APPROVED, and execution starts, only after the required number of approvals was recorded.",
		guards: [
			"GovernanceService.approve",
			"GovernanceService.execute",
			"requiredApprovalCount",
			"requiredPlanApprovals"
		]
	},
	{
		id: "T3",
		code: "DUPLICATE_REVIEWER",
		name: "Distinct reviewers",
		statement: "One account is recorded as an approver at most once per decision.",
		guards: ["planApprovalProblem", "GovernanceService.approve"]
	},
	{
		id: "T4",
		code: "SELF_APPROVAL",
		name: "Proposer does not approve",
		statement: "When approval must be independent, the proposer is never a recorded approver.",
		guards: ["planApprovalProblem", "GovernanceService.approve"]
	},
	{
		id: "T5",
		code: "EXPIRED_AUTHORIZATION",
		name: "No authority after expiry",
		statement: "After EXPIRED, and at or after the saved expiry time, no approval or execution start is recorded.",
		guards: [
			"planApprovalProblem",
			"GovernanceService.approve",
			"GovernanceService.execute"
		]
	},
	{
		id: "T6",
		code: "STALE_EVIDENCE",
		name: "No approval on stale evidence",
		statement: "After STALE no approval is recorded, and no event changes the evidence hash that the proposal was approved against.",
		guards: ["PlanApprovalService.approve", "PlanApprovalService.compare"]
	},
	{
		id: "T7",
		code: "REPLAY",
		name: "No replayed events",
		statement: "No event hash appears twice, no decision is proposed twice, and no execution operation identifier is reused.",
		guards: ["TenantTransaction.claimReplayKey", "TenantTransaction.claimIdempotencyKey"]
	},
	{
		id: "T8",
		code: "INVALID_ROLLBACK",
		name: "Rollback only after verified execution",
		statement: "A rollback starts only from EXECUTED or PARTIAL, once, and its result follows its intent.",
		guards: ["verifiedRollbackChanges", "GovernanceService.rollback"]
	},
	{
		id: "T9",
		code: "TIME_REGRESSION",
		name: "Time moves forward",
		statement: "Within one decision, event times do not decrease.",
		guards: ["appendAuditEvent"]
	},
	{
		id: "T10",
		code: "EVIDENCE_REBOUND",
		name: "One proposal, one digest",
		statement: "Every event of a decision carries the proposal digest recorded when it was proposed.",
		guards: ["assertProposalIntegrity", "assertPlanIntegrity"]
	}
];
const propertyByCode = new Map(TEMPORAL_PROPERTIES.map((p) => [p.code, p]));
const step = (event, index) => ({
	index,
	sequence: event.sequence,
	eventType: event.eventType,
	outcome: event.outcome,
	actor: event.actorAccountId,
	occurredAt: event.occurredAt
});
/** Plain words for each violation. The counterexample carries the evidence. */
const EXPLAIN = {
	ILLEGAL_TRANSITION: (e, s, d) => s ? `${e.eventType} with outcome "${e.outcome}" cannot follow status ${s.status}. ${d}` : `${e.eventType} appears before the decision was proposed. ${d}`,
	APPROVAL_BYPASS: (e, s, d) => `${e.eventType} moved the decision forward without the approvals it needs. ${d}`,
	DUPLICATE_REVIEWER: (e) => `Account ${e.actorAccountId} was recorded as an approver a second time.`,
	SELF_APPROVAL: (e) => `Account ${e.actorAccountId} proposed this decision and was also recorded as its approver.`,
	EXPIRED_AUTHORIZATION: (e, s, d) => `${e.eventType} happened after the approval window closed. ${d}`,
	STALE_EVIDENCE: (e, s, d) => `${e.eventType} happened after the evidence was marked stale or changed. ${d}`,
	REPLAY: (e, s, d) => `${d}`,
	INVALID_ROLLBACK: (e, s, d) => `${e.eventType} is not a valid rollback step here. ${d}`,
	TIME_REGRESSION: (e, s, d) => `${e.eventType} is dated before the previous event of this decision. ${d}`,
	EVIDENCE_REBOUND: (e, s, d) => `${e.eventType} carries a different proposal digest or input hash than the proposal. ${d}`
};
function violation(code, trace, index, state, detail) {
	const property = propertyByCode.get(code);
	const event = trace[index];
	return {
		schemaVersion: COUNTEREXAMPLE_SCHEMA,
		property: {
			id: property.id,
			code,
			name: property.name
		},
		decisionId: event.decisionId,
		family: state?.family ?? FAMILY_OF.get(event.eventType) ?? "unknown",
		atIndex: index,
		sequence: event.sequence,
		trace: trace.slice(0, index + 1).map(step),
		stateBefore: {
			status: state?.status ?? "NONE",
			approvers: [...state?.approvers ?? []],
			rollback: state?.rollback ?? "none"
		},
		explanation: EXPLAIN[code](event, state, detail).trim()
	};
}
/**
* Decide whether one decision's events are a legal run. Returns the first
* violation, which is also the shortest violating prefix, or null.
*/
function verifyTrace(trace, context = {}) {
	let state = null;
	const expiresAt = context.expiresAt === void 0 ? NaN : Date.parse(context.expiresAt);
	for (let index = 0; index < trace.length; index++) {
		const event = trace[index];
		const at = Date.parse(event.occurredAt);
		const family = FAMILY_OF.get(event.eventType);
		const rows = LIFECYCLE.filter((row) => row.event === event.eventType);
		const bad = (code, detail = "") => ({
			violation: violation(code, trace, index, state, detail),
			finalStatus: state?.status ?? null,
			family: state?.family ?? null
		});
		if (!family || !rows.length) return bad("ILLEGAL_TRANSITION", "The event type is not part of the workflow.");
		if (!state) {
			if (!rows.find((row) => row.from === "INITIAL")) return bad("ILLEGAL_TRANSITION", "The first event of a decision must be its proposal.");
			if (event.outcome !== (family === "decision" ? "pending approval" : "PENDING_APPROVAL")) return bad("ILLEGAL_TRANSITION", "The proposal did not start in a pending state.");
			state = {
				family,
				status: "PENDING_APPROVAL",
				proposer: event.actorAccountId,
				approvers: [],
				rollback: "none",
				inputHash: event.inputHash,
				planHash: event.planHash,
				lastAt: at,
				proposedAt: at
			};
			continue;
		}
		if (event.eventType === "PROPOSED" || event.eventType === "PLAN_PROPOSED") return bad("REPLAY", `Decision ${event.decisionId} was proposed again.`);
		if (family !== state.family) return bad("ILLEGAL_TRANSITION", "The event belongs to the other approval workflow.");
		if (event.planHash !== state.planHash || event.inputHash !== state.inputHash) return bad(APPROVAL_EVENTS.includes(event.eventType) ? "STALE_EVIDENCE" : "EVIDENCE_REBOUND", "The recorded hashes differ from the proposal.");
		if (Number.isFinite(at) && at < state.lastAt) return bad("TIME_REGRESSION", `${event.occurredAt} is earlier than the previous event.`);
		const isApproval = APPROVAL_EVENTS.includes(event.eventType);
		const row = rows.find((candidate) => candidate.from !== "INITIAL" && candidate.from.includes(state.status) && (!candidate.rollbackFrom || candidate.rollbackFrom.includes(state.rollback)));
		if (!row) {
			if (state.status === "EXPIRED" && (isApproval || event.eventType === "EXECUTION_INTENT")) return bad("EXPIRED_AUTHORIZATION", "The decision had already expired.");
			if (state.status === "STALE" && isApproval) return bad("STALE_EVIDENCE", "The plan had already been closed as stale.");
			if (event.eventType === "EXECUTION_INTENT" && state.status === "PENDING_APPROVAL") return bad("APPROVAL_BYPASS", "Execution started while the decision was still waiting for approval.");
			if (event.eventType.startsWith("ROLLBACK")) return bad("INVALID_ROLLBACK", `Status ${state.status} with rollback ${state.rollback} does not allow it.`);
			if (isApproval && state.approvers.includes(event.actorAccountId ?? "")) return bad("DUPLICATE_REVIEWER");
			return bad("ILLEGAL_TRANSITION");
		}
		if (row.statusFromOutcome && !row.to.includes(event.outcome)) return bad("ILLEGAL_TRANSITION", `Allowed outcomes: ${row.to.join(", ")}.`);
		if (isApproval) {
			const actor = event.actorAccountId ?? "";
			if (state.approvers.includes(actor)) return bad("DUPLICATE_REVIEWER");
			if ((context.independentApproval ?? state.family === "plan") && actor === state.proposer) return bad("SELF_APPROVAL");
			if (Number.isFinite(expiresAt) && at >= expiresAt) return bad("EXPIRED_AUTHORIZATION", `The approval is dated ${event.occurredAt}, at or after the expiry ${context.expiresAt}.`);
			const count = state.approvers.length + 1;
			const needed = context.requiredApprovals;
			if (event.outcome === "APPROVED" && count < (needed ?? 1)) return bad("APPROVAL_BYPASS", `${count} approval(s) recorded, ${needed ?? 1} needed.`);
			if (event.outcome === "PENDING_APPROVAL" && needed !== void 0 && count >= needed) return bad("ILLEGAL_TRANSITION", "The required approvals were reached but the decision stayed pending.");
			state.approvers.push(actor);
		}
		if (event.eventType === "EXECUTION_INTENT") {
			if (Number.isFinite(expiresAt) && at >= expiresAt) return bad("EXPIRED_AUTHORIZATION", `Execution is dated ${event.occurredAt}, at or after the expiry ${context.expiresAt}.`);
			if (state.approvers.length < (context.requiredApprovals ?? 1)) return bad("APPROVAL_BYPASS", `${state.approvers.length} approval(s) were recorded before execution.`);
		}
		state.status = row.keeps ? state.status : row.statusFromOutcome ? event.outcome : row.to[0];
		if (row.rollbackTo) state.rollback = row.rollbackTo;
		if (event.eventType === "ROLLBACK_RESULT") state.rollback = event.outcome === "ROLLED_BACK" ? "verified" : "partial";
		state.lastAt = Number.isFinite(at) ? at : state.lastAt;
	}
	return {
		violation: null,
		finalStatus: state?.status ?? null,
		family: state?.family ?? null
	};
}
/**
* Events the storage and sandbox-authorization code writes to the same ledger. They are not part of the
* approval lifecycle, so they are set aside, but only in the exact shape the writers use. Any other
* unknown event type is still reported as an illegal transition.
*/
const ADMINISTRATIVE = {
	SANDBOX_STORAGE_DIAGNOSTIC_CONSUMED: (event) => event.decisionId === "sandbox-authorization",
	DIAGNOSTIC_STARTED: (event) => event.decisionId === event.operationId,
	DIAGNOSTIC_CHECKS_PASSED: (event) => event.decisionId === event.operationId
};
const isAdministrativeEvent = (event) => ADMINISTRATIVE[event.eventType]?.(event) === true;
/** Check every decision in a ledger slice, plus the rules that span decisions. */
function verifyAuditTraces(events, contextFor = () => ({})) {
	const byDecision = /* @__PURE__ */ new Map();
	const violations = [];
	const hashes = /* @__PURE__ */ new Map();
	const operations = /* @__PURE__ */ new Map();
	const ordered = [...events].sort((a, b) => a.sequence - b.sequence);
	let administrativeEvents = 0;
	for (const event of ordered) {
		if (isAdministrativeEvent(event)) {
			administrativeEvents++;
			if (event.eventHash) {
				if (hashes.has(event.eventHash)) violations.push(violation("REPLAY", [event], 0, null, `Event hash ${event.eventHash.slice(0, 12)}… also appears at sequence ${hashes.get(event.eventHash).sequence}.`));
				else hashes.set(event.eventHash, event);
			}
			continue;
		}
		const list = byDecision.get(event.decisionId) ?? [];
		list.push(event);
		byDecision.set(event.decisionId, list);
		if (event.eventHash) {
			if (hashes.has(event.eventHash)) violations.push(violation("REPLAY", list, list.length - 1, null, `Event hash ${event.eventHash.slice(0, 12)}… also appears at sequence ${hashes.get(event.eventHash).sequence}.`));
			else hashes.set(event.eventHash, event);
		}
		if (event.eventType === "EXECUTION_INTENT" && event.operationId) {
			const owner = operations.get(event.operationId);
			if (owner !== void 0 && owner !== event.decisionId) violations.push(violation("REPLAY", list, list.length - 1, null, `Operation ${event.operationId.slice(0, 12)}… was already started by decision ${owner}.`));
			else if (owner === event.decisionId) violations.push(violation("REPLAY", list, list.length - 1, null, `Operation ${event.operationId.slice(0, 12)}… was started twice by this decision.`));
			else operations.set(event.operationId, event.decisionId);
		}
	}
	const decisions = [...byDecision].map(([decisionId, trace]) => {
		const result = verifyTrace(trace, contextFor(decisionId));
		if (result.violation) violations.push(result.violation);
		return {
			decisionId,
			family: result.family,
			events: trace.length,
			finalStatus: result.finalStatus,
			valid: !result.violation
		};
	});
	const replayed = new Set(violations.filter((v) => v.property.code === "REPLAY").map((v) => v.decisionId));
	for (const decision of decisions) if (replayed.has(decision.decisionId)) decision.valid = false;
	const notVerified = [];
	if (!events.length || administrativeEvents === events.length) notVerified.push({
		decisionId: "-",
		check: "EVENTS",
		reason: "The ledger holds no lifecycle events, so there is nothing to check."
	});
	for (const [decisionId, trace] of byDecision) {
		const context = contextFor(decisionId);
		if (!trace.some((event) => APPROVAL_EVENTS.includes(event.eventType) || event.eventType === "EXECUTION_INTENT")) continue;
		if (context.requiredApprovals === void 0) notVerified.push({
			decisionId,
			check: "APPROVAL_COUNT",
			reason: "The saved number of required approvals is not in the audit ledger, so approval bypass by count was not decided."
		});
		if (context.expiresAt === void 0 || !Number.isFinite(Date.parse(context.expiresAt))) notVerified.push({
			decisionId,
			check: "EXPIRY",
			reason: "The saved expiry is not in the audit ledger, so approval or execution after expiry was not decided."
		});
	}
	const verdict = violations.length ? "VIOLATION" : notVerified.length ? "NOT_VERIFIED" : "PASS";
	return {
		schemaVersion: TEMPORAL_SCHEMA,
		verdict,
		valid: verdict === "PASS",
		eventsChecked: events.length,
		administrativeEvents,
		decisions,
		violations,
		notVerified
	};
}

// ../../src/governance/evidence.ts
/** The envelope version this check understands. Any other version stays NOT_VERIFIED. */
const SUPPORTED_ENVELOPE = "phase4b-decision-1.1.0";
/** An approval record and its audit event are written a moment apart. */
const APPROVAL_CLOCK_TOLERANCE_MS = 6e4;
const HASH$1 = /^[a-f0-9]{64}$/;
const time$1 = (value) => typeof value === "string" ? Date.parse(value) : NaN;
function correlateDecision(decisionId, events, record, tenantId, tools) {
	const checks = [];
	const add = (name, status, detail) => checks.push({
		name,
		status,
		detail
	});
	const done = () => {
		return {
			decisionId,
			status: checks.every((check) => check.status === "BOUND") ? "BOUND" : "NOT_VERIFIED",
			checks,
			context: null
		};
	};
	if (!record || typeof record !== "object" || !record.envelope || typeof record.envelope !== "object") {
		add("RECORD", "UNAVAILABLE", "No saved decision record was available for this decision.");
		return done();
	}
	const { envelope } = record;
	if (envelope.decisionId !== decisionId) {
		add("RECORD", "INCONSISTENT", "The saved record names a different decision.");
		return done();
	}
	add("RECORD", "BOUND", "A saved record was read for this decision.");
	const own = events.filter((event) => event.decisionId === decisionId);
	add("TENANT", envelope.tenantId === tenantId && own.every((event) => event.tenantId === tenantId) ? "BOUND" : "INCONSISTENT", envelope.tenantId === tenantId && own.every((event) => event.tenantId === tenantId) ? "The record and every audit event belong to this tenant." : "The record or an audit event belongs to another tenant.");
	let digest = "";
	try {
		digest = tools.digestOf(envelope);
	} catch {
		digest = "";
	}
	const stored = HASH$1.test(record.decisionDigest ?? "") && record.decisionDigest === digest;
	const proposed = own.find((event) => event.eventType === "PROPOSED");
	const bound = own.every((event) => event.planHash === digest);
	if (!stored) add("DIGEST", "INCONSISTENT", "The saved envelope does not hash to the digest stored with it.");
	else if (!proposed) add("DIGEST", "UNAVAILABLE", "The ledger has no PROPOSED event, so the digest was never bound.");
	else if (!bound) add("DIGEST", "INCONSISTENT", "An audit event for this decision carries a different envelope digest.");
	else add("DIGEST", "BOUND", "The saved envelope hashes to the digest that every audit event carries.");
	const versionOk = envelope.schemaVersion === "phase4b-decision-1.1.0" && envelope.proposalVersion === 1 && own.every((event) => event.policyVersion === envelope.policyVersion && event.algorithmVersion === envelope.algorithmVersion && event.inputHash === envelope.snapshotHash) && (record.approvals ?? []).every((approval) => approval.decisionDigest === digest && approval.proposalRevision === envelope.proposalVersion);
	add("VERSION", versionOk ? "BOUND" : "INCONSISTENT", versionOk ? "Envelope version, policy version, algorithm version and snapshot hash agree with the ledger." : "A version, policy, algorithm or snapshot value differs between the record and the ledger.");
	const approvalEvents = own.filter((event) => event.eventType === "APPROVAL_RECORDED");
	const actors = approvalEvents.map((event) => event.actorAccountId);
	const recorded = (record.approvals ?? []).map((approval) => approval.accountId);
	const distinct = (list) => list.every((id) => typeof id === "string" && id.length > 0) && new Set(list).size === list.length;
	const sameSet = distinct(actors) && distinct(recorded) && actors.length === recorded.length && actors.every((id) => id !== null && recorded.includes(id));
	const proposerOk = !proposed || proposed.actorAccountId === envelope.proposedByAccountId;
	if (!sameSet) add("APPROVAL_IDENTITIES", "INCONSISTENT", "The approvers saved in the record are not the approvers the ledger recorded, or an identity repeats.");
	else if (!proposerOk) add("APPROVAL_IDENTITIES", "INCONSISTENT", "The ledger proposer is not the proposer saved in the envelope.");
	else add("APPROVAL_IDENTITIES", "BOUND", `${actors.length} approver identit${actors.length === 1 ? "y matches" : "ies match"} between the record and the ledger.`);
	const expires = time$1(envelope.expiresAt);
	const approvalTimesOk = (record.approvals ?? []).every((approval) => {
		const event = approvalEvents.find((candidate) => candidate.actorAccountId === approval.accountId);
		return !!event && Number.isFinite(time$1(approval.approvedAt)) && Math.abs(time$1(approval.approvedAt) - time$1(event.occurredAt)) <= 6e4;
	});
	if (!own.every((event, index) => Number.isFinite(time$1(event.occurredAt)) && (index === 0 || time$1(event.occurredAt) >= time$1(own[index - 1].occurredAt))) || !approvalTimesOk) add("TIMESTAMPS", "INCONSISTENT", "Event times are out of order, unreadable, or differ from the saved approval times.");
	else add("TIMESTAMPS", "BOUND", "Event times are in order and match the saved approval times within one minute.");
	if (!Number.isFinite(expires)) add("EXPIRY", "UNAVAILABLE", "The saved envelope has no readable expiry.");
	else if (proposed && expires <= time$1(proposed.occurredAt)) add("EXPIRY", "INCONSISTENT", "The saved expiry is not after the proposal time.");
	else add("EXPIRY", "BOUND", "The expiry comes from the envelope that the ledger binds.");
	const result = done();
	if (result.status === "BOUND") result.context = {
		requiredApprovals: tools.requiredApprovals(envelope),
		expiresAt: envelope.expiresAt
	};
	return result;
}
/** Correlate every decision that has events. Records for decisions that have none are ignored. */
function correlateEvidence(events, records, tenantId, tools, administrative = () => false) {
	return [...new Set(events.filter((event) => !administrative(event)).map((event) => event.decisionId))].sort().map((id) => correlateDecision(id, events.filter((event) => !administrative(event)), records.get(id), tenantId, tools));
}
/**
* The temporal check with saved-record evidence. A decision whose evidence is BOUND
* gets its approval count and expiry decided. Any other decision keeps the
* NOT_VERIFIED answer from verifyAuditTraces, with the reason the evidence failed.
*/
function verifyWithEvidence(events, records, tenantId, tools) {
	const evidence = correlateEvidence(events, records, tenantId, tools, isAdministrativeEvent);
	const contexts = new Map(evidence.filter((item) => item.context).map((item) => [item.decisionId, item.context]));
	const report = verifyAuditTraces(events, (id) => contexts.get(id) ?? {});
	report.notVerified = report.notVerified.map((item) => {
		const failed = evidence.find((entry) => entry.decisionId === item.decisionId)?.checks.filter((check) => check.status !== "BOUND") ?? [];
		return failed.length ? {
			...item,
			reason: `The saved decision record was not accepted as evidence. ${failed.map((check) => check.detail).join(" ")}`
		} : item;
	});
	return {
		report,
		evidence
	};
}

// ../../src/passport/sha256.ts
/**
* SHA-256 in plain JavaScript, with no import.
*
* The passport verifier uses this instead of node:crypto or the hashing helpers of
* the app. Two reasons. It runs unchanged in a browser, with no network and no
* build shim. And a digest made here is a second path: when it agrees with the hash
* the app wrote, two separate implementations agree.
*
* The round constants are derived from the first 64 primes, as the standard says,
* rather than typed in. Tests compare the output with node:crypto.
*/
const primes = [];
for (let candidate = 2; primes.length < 64; candidate++) if (primes.every((prime) => candidate % prime !== 0)) primes.push(candidate);
const fraction = (value) => Math.floor((value - Math.floor(value)) * 2 ** 32) >>> 0;
const K = primes.map((prime) => fraction(Math.cbrt(prime)));
const INITIAL = primes.slice(0, 8).map((prime) => fraction(Math.sqrt(prime)));
const rotr = (x, n) => x >>> n | x << 32 - n;
function sha256Bytes(data) {
	const length = data.length;
	const padded = new Uint8Array(length + 9 + 63 >> 6 << 6);
	padded.set(data);
	padded[length] = 128;
	const view = new DataView(padded.buffer);
	view.setUint32(padded.length - 8, Math.floor(length / 2 ** 29), false);
	view.setUint32(padded.length - 4, length << 3 >>> 0, false);
	const h = Uint32Array.from(INITIAL);
	const w = /* @__PURE__ */ new Uint32Array(64);
	for (let offset = 0; offset < padded.length; offset += 64) {
		for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
		for (let i = 16; i < 64; i++) {
			const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ w[i - 15] >>> 3;
			const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ w[i - 2] >>> 10;
			w[i] = w[i - 16] + s0 + w[i - 7] + s1 >>> 0;
		}
		let [a, b, c, d, e, f, g, hh] = h;
		for (let i = 0; i < 64; i++) {
			const t1 = hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + (e & f ^ ~e & g) + K[i] + w[i] >>> 0;
			const t2 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + (a & b ^ a & c ^ b & c) >>> 0;
			hh = g;
			g = f;
			f = e;
			e = d + t1 >>> 0;
			d = c;
			c = b;
			b = a;
			a = t1 + t2 >>> 0;
		}
		h[0] = h[0] + a >>> 0;
		h[1] = h[1] + b >>> 0;
		h[2] = h[2] + c >>> 0;
		h[3] = h[3] + d >>> 0;
		h[4] = h[4] + e >>> 0;
		h[5] = h[5] + f >>> 0;
		h[6] = h[6] + g >>> 0;
		h[7] = h[7] + hh >>> 0;
	}
	const out = /* @__PURE__ */ new Uint8Array(32);
	const outView = new DataView(out.buffer);
	h.forEach((word, i) => outView.setUint32(i * 4, word, false));
	return out;
}
function sha256Hex(text) {
	return [...sha256Bytes(new TextEncoder().encode(text))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// ../../src/passport/tools.ts
const independentTools = {
	digestOf: (envelope) => sha256Hex(canonical(envelope)),
	requiredApprovals: (envelope) => envelope.approvalMode === "dual" || envelope.policyOutcome === "REQUIRE_DUAL_APPROVAL" ? 2 : 1
};
const digestOfValue = (value) => sha256Hex(canonical(value));
/** What the recorded approvals look like for each decision. A summary of evidence, never a grant. */
function deriveAuthorization(events, records, evidence) {
	return evidence.map((item) => {
		const record = records.find((candidate) => candidate.envelope.decisionId === item.decisionId);
		const own = events.filter((event) => !isAdministrativeEvent(event) && event.decisionId === item.decisionId);
		const approvers = own.filter((event) => event.eventType === "APPROVAL_RECORDED").map((event) => event.actorAccountId ?? "");
		return {
			decisionId: item.decisionId,
			status: item.status,
			requiredApprovals: item.context?.requiredApprovals ?? null,
			approvalsRecorded: approvers.length,
			approvers,
			proposer: own.find((event) => event.eventType === "PROPOSED")?.actorAccountId ?? record?.envelope.proposedByAccountId ?? null,
			expiresAt: item.context?.expiresAt ?? null
		};
	});
}

// ../../src/governance/core.ts
const GENESIS$1 = "0".repeat(64);

// ../../src/solver/adapt.ts
/** The dependency graph as the engine reads it: only "blocks" links between issues that are present. */
function scheduleFromGraph(input) {
	const issues = [...new Set(input.issues.map((item) => item.issueKey))].sort();
	const present = new Set(issues);
	const seen = /* @__PURE__ */ new Set();
	const edges = [];
	for (const edge of input.dependencies) {
		if (edge.relation !== "blocks" || edge.predecessor === edge.successor || !present.has(edge.predecessor) || !present.has(edge.successor)) continue;
		const key = `${edge.predecessor}\u0000${edge.successor}`;
		if (!seen.has(key)) {
			seen.add(key);
			edges.push([edge.predecessor, edge.successor]);
		}
	}
	edges.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
	const durations = {};
	for (const key of issues) {
		const d = input.durationsByIssue?.[key];
		if (d) durations[key] = {
			optimistic: d.optimisticDays,
			mostLikely: d.mostLikelyDays,
			pessimistic: d.pessimisticDays
		};
	}
	return {
		issues,
		edges,
		durations,
		remainingDays: businessDaysRemaining(input.capturedAt, input.deadline)
	};
}
/** One decision's timeline. The expiry and approval count come only from a record the ledger binds. */
function lifecycleFrom(decisionId, events, bound, asOf) {
	const own = events.filter((event) => !isAdministrativeEvent(event)).sort((a, b) => a.sequence - b.sequence);
	const { finalStatus } = verifyTrace(own, bound?.expiresAt ? { expiresAt: bound.expiresAt } : {});
	const expires = bound?.expiresAt ? Date.parse(bound.expiresAt) : NaN;
	return {
		decisionId,
		finalStatus,
		asOf,
		events: own.map((event) => ({
			sequence: event.sequence,
			eventType: event.eventType,
			at: Date.parse(event.occurredAt)
		})).filter((event) => Number.isFinite(event.at)),
		expiresAt: Number.isFinite(expires) ? expires : null,
		requiredApprovals: bound?.requiredApprovals ?? null
	};
}
/** The graph of a mathematical receipt, which is the graph the engine used. */
function scheduleFromReceipt(receipt) {
	const n = receipt.normalizedInput;
	return scheduleFromGraph({
		schemaVersion: "1.0.0",
		tenantSnapshotId: "receipt",
		capturedAt: n.capturedAt,
		projectKeys: n.projectKeys,
		issues: n.issueKeys.map((issueKey) => ({ issueKey })),
		dependencies: n.dependencies,
		durationsByIssue: n.durationsByIssue,
		deadline: n.deadline
	});
}
/**
* One timeline for every decision in the ledger. The expiry and the approval count are used only for
* a decision whose saved record is bound to the ledger. For any other, they stay null and the time
* questions are reported as unsupported.
*/
function lifecycleForAudit(audit, asOf) {
	const map = new Map(audit.records.map((record) => [record.envelope.decisionId, record]));
	const { evidence } = verifyWithEvidence(audit.events, map, audit.tenantId, independentTools);
	return evidence.map((item) => lifecycleFrom(item.decisionId, audit.events.filter((event) => event.decisionId === item.decisionId), item.status === "BOUND" && item.context ? {
		expiresAt: item.context.expiresAt ?? null,
		requiredApprovals: item.context.requiredApprovals ?? null
	} : null, asOf));
}

// ../../src/passport/build.ts
/** The forecast a receipt reports. The verifier derives the same values and compares. */
function forecastOf(receipt) {
	const completion = receipt.result.monteCarlo?.completionDays;
	return {
		p50Days: completion?.p50Days ?? NaN,
		p80Days: completion?.p80Days ?? NaN,
		p95Days: completion?.p95Days ?? NaN,
		meanDays: completion?.meanDays ?? null,
		deadline: receipt.normalizedInput.deadline,
		deadlineProbability: receipt.result.monteCarlo?.deadlineSuccessProbability ?? null
	};
}

// ../../src/quant/phase4a.ts
const RUNS = 1e3;
const MAX_INFORMATION_ACTIONS = 13;
const MAX_INFO_ISSUES = 8;
const MAX_NODES = 1e3;
const DAY_LIMIT = 3650;
const lex$1 = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const finite$1 = (n) => typeof n === "number" && Number.isFinite(n);
const interventionParts = (change) => !change ? [] : change.kind === "combined" ? change.interventions : [change];
function randomFirst(seed) {
	let value = (seed >>> 0) + 0x6d2b79f5 >>> 0;
	value = Math.imul(value ^ value >>> 15, value | 1);
	value ^= value + Math.imul(value ^ value >>> 7, value | 61);
	return ((value ^ value >>> 14) >>> 0) / 4294967296;
}
/** Every run's uniform draw for one issue. The same bits as calling issueUniform for each run, with the key read once. */
function uniformsFor(seed, key) {
	const codes = Array.from(key, (c) => c.charCodeAt(0));
	const out = new Float64Array(RUNS);
	const base = seed >>> 0;
	for (let run = 0; run < RUNS; run++) {
		let hash = (base ^ run) >>> 0;
		for (let index = 0; index < codes.length; index++) hash = Math.imul(hash ^ codes[index], 16777619);
		out[run] = randomFirst(hash >>> 0);
	}
	return out;
}
function triangular(u, d) {
	const { optimisticDays: a, mostLikelyDays: m, pessimisticDays: b } = d;
	if (a === b) return a;
	return u < (m - a) / (b - a) ? a + Math.sqrt(u * (b - a) * (m - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - m));
}
const usableDuration = (d) => !!d && d.kind === "triangular" && finite$1(d.optimisticDays) && finite$1(d.mostLikelyDays) && finite$1(d.pessimisticDays) && d.optimisticDays >= 0 && d.optimisticDays <= d.mostLikelyDays && d.mostLikelyDays <= d.pessimisticDays && d.pessimisticDays <= DAY_LIMIT;
function prepare(input) {
	if (!input || !Array.isArray(input.issues) || input.issues.length === 0 || input.issues.length > MAX_NODES || !Array.isArray(input.dependencies) || !input.durationsByIssue) return null;
	const keys = [...new Set(input.issues.map((x) => x.issueKey))].sort(lex$1);
	if (keys.length !== input.issues.length) return null;
	const keySet = new Set(keys);
	const edgesMap = /* @__PURE__ */ new Map();
	for (const e of input.dependencies) if (e.relation === "blocks") {
		if (!keySet.has(e.predecessor) || !keySet.has(e.successor) || e.predecessor === e.successor) return null;
		edgesMap.set(`${e.predecessor}\0${e.successor}`, {
			predecessor: e.predecessor,
			successor: e.successor
		});
	}
	const edges = [...edgesMap.values()].sort((a, b) => lex$1(a.predecessor, b.predecessor) || lex$1(a.successor, b.successor));
	const incoming = new Map(keys.map((k) => [k, []]));
	const outgoing = new Map(keys.map((k) => [k, []]));
	for (const e of edges) {
		incoming.get(e.successor).push(e.predecessor);
		outgoing.get(e.predecessor).push(e.successor);
	}
	for (const x of incoming.values()) x.sort(lex$1);
	for (const x of outgoing.values()) x.sort(lex$1);
	const deg = new Map(keys.map((k) => [k, incoming.get(k).length]));
	const ready = keys.filter((k) => deg.get(k) === 0);
	const order = [];
	while (ready.length) {
		const key = ready.shift();
		order.push(key);
		for (const next of outgoing.get(key)) {
			deg.set(next, deg.get(next) - 1);
			if (deg.get(next) === 0) {
				ready.push(next);
				ready.sort(lex$1);
			}
		}
	}
	if (order.length !== keys.length) return null;
	const durations = {};
	for (const key of keys) {
		const d = input.durationsByIssue[key];
		if (!usableDuration(d)) return null;
		durations[key] = d;
	}
	return {
		keys,
		order,
		incoming,
		outgoing,
		durations,
		edges,
		deadlineDays: businessDaysRemaining(input.capturedAt, input.deadline)
	};
}
/** Same issue-keyed Mulberry32 triangular draws as Phase 3B; arrays align across counterfactual plans. */
function samplePhase4ADraws(input, seed, cache = newSampleCache()) {
	const graph = prepare(input);
	if (!graph) return {
		state: "unavailable",
		reason: "Graph is cyclic, incomplete, invalid, or outside supported bounds."
	};
	return {
		state: "computed",
		draws: {
			completionDays: simulate(graph, seed, cache),
			issueDurations: Object.fromEntries(graph.keys.map((key) => [key, sampledDuration(cache, seed, key, graph.durations[key])]))
		}
	};
}
/**
* Reasons why changes cannot be simulated together. A conflict is refused and
* named. It is never repaired, because a repair would test a different plan.
*/
function combinationConflicts(graph, parts) {
	const problems = [];
	const seen = /* @__PURE__ */ new Set();
	const shortened = /* @__PURE__ */ new Set();
	const deferred = /* @__PURE__ */ new Set();
	for (const part of parts) if (part.kind === "defer-scope") {
		const queue = [...part.issueKeys];
		for (const key of part.issueKeys) if (deferred.has(key)) problems.push(`${key} is deferred twice.`);
		while (queue.length) {
			const key = queue.shift();
			if (!deferred.has(key)) {
				deferred.add(key);
				queue.push(...graph.outgoing.get(key) ?? []);
			}
		}
	}
	let deadlineMoves = 0;
	for (const part of parts) {
		const { rationale: _rationale, ...change } = part;
		const id = canonicalJson(change);
		if (seen.has(id)) {
			problems.push("The same change is listed twice.");
			continue;
		}
		seen.add(id);
		if (part.kind === "resource-reallocation") problems.push("Moving capacity cannot be combined, because shared capacity is not modeled.");
		if (part.kind === "adjust-deadline" && ++deadlineMoves > 1) problems.push("A plan can move the deadline only once.");
		if (part.kind === "reduce-duration") {
			if (shortened.has(part.issueKey)) problems.push(`${part.issueKey} is shortened twice. Enter one total reduction.`);
			shortened.add(part.issueKey);
			if (deferred.has(part.issueKey)) problems.push(`${part.issueKey} cannot be both shortened and deferred.`);
			else if (part.days > graph.durations[part.issueKey].mostLikelyDays) problems.push(`${part.issueKey} is shorter than the ${part.days} day reduction.`);
		}
		if (part.kind === "unblock-dependency") {
			for (const key of [part.predecessor, part.successor]) if (deferred.has(key)) problems.push(`${key} is deferred, so its link cannot also be changed.`);
		}
	}
	return problems;
}
function applyIntervention(graph, intervention, request) {
	if (intervention.kind !== "combined") return applySingle(graph, intervention, request);
	const conflicts = combinationConflicts(graph, intervention.interventions);
	let state = {
		graph,
		affected: [],
		violations: conflicts,
		scopeRetained: graph.keys.length,
		overtimeDays: 0,
		costImpact: request.costEvidence?.amount ?? null
	};
	if (conflicts.length) return state;
	const merged = intervention.interventions.flatMap((part) => part.kind === "defer-scope" ? part.issueKeys : []);
	const steps = [...intervention.interventions.filter((part) => part.kind !== "defer-scope"), ...merged.length ? [{
		kind: "defer-scope",
		issueKeys: merged,
		rationale: intervention.rationale
	}] : []];
	for (const step of steps) {
		const next = applySingle(state.graph, step, request);
		state = {
			...next,
			affected: [.../* @__PURE__ */ new Set([...state.affected, ...next.affected])].sort(lex$1),
			violations: [...state.violations, ...next.violations]
		};
	}
	return {
		...state,
		scopeRetained: state.graph.keys.length
	};
}
function applySingle(graph, intervention, request) {
	const next = { ...graph };
	const violations = [];
	let affected = [];
	let scopeRetained = graph.keys.length;
	let overtimeDays = 0;
	let costImpact = request.costEvidence?.amount ?? null;
	if (intervention.kind === "defer-scope") {
		const closure = new Set(intervention.issueKeys);
		const queue = [...closure];
		while (queue.length) for (const nextKey of next.outgoing.get(queue.shift()) ?? []) if (!closure.has(nextKey)) {
			closure.add(nextKey);
			queue.push(nextKey);
		}
		affected = [...closure].sort(lex$1);
		for (const key of affected) if (request.scopeClassifications[key] !== "optional") violations.push(`${key} is mandatory or unclassified and cannot be deferred.`);
		if (!violations.length) {
			scopeRetained = graph.keys.length - affected.length;
			next.keys = graph.keys.filter((k) => !closure.has(k));
			if (!next.keys.length) violations.push("A proposal cannot defer the entire authorized scope.");
			next.order = graph.order.filter((k) => !closure.has(k));
			next.edges = graph.edges.filter((e) => !closure.has(e.predecessor) && !closure.has(e.successor));
			next.incoming = new Map(next.keys.map((k) => [k, graph.incoming.get(k)]));
			next.outgoing = new Map(next.keys.map((k) => [k, graph.outgoing.get(k).filter((x) => !closure.has(x))]));
			next.durations = Object.fromEntries(next.keys.map((k) => [k, graph.durations[k]]));
		}
	} else if (intervention.kind === "reduce-duration" || intervention.kind === "resource-reallocation") {
		affected = [intervention.issueKey];
		const d = next.durations[intervention.issueKey];
		if (!d) violations.push("Intervention issue is outside authorized evidence.");
		if (intervention.kind === "resource-reallocation" && (!intervention.capacityEvidence.trim() || intervention.days > intervention.availableCapacityDays)) violations.push("Resource proposal requires explicit, sufficient capacity evidence.");
		if (d && !violations.length) {
			const reduction = intervention.days;
			const optimistic = Math.max(0, d.optimisticDays - reduction);
			const likely = Math.max(optimistic, d.mostLikelyDays - reduction);
			const pessimistic = Math.max(likely, d.pessimisticDays - reduction);
			next.durations = {
				...next.durations,
				[intervention.issueKey]: {
					...d,
					optimisticDays: optimistic,
					mostLikelyDays: likely,
					pessimisticDays: pessimistic,
					assumptionId: `phase4a:${intervention.issueKey}`
				}
			};
			if (intervention.kind === "resource-reallocation") overtimeDays = intervention.days;
		}
	} else if (intervention.kind === "unblock-dependency") {
		affected = [intervention.predecessor, intervention.successor].sort(lex$1);
		if (!next.edges.some((e) => e.predecessor === intervention.predecessor && e.successor === intervention.successor)) violations.push("Dependency proposal does not match an authorized blocking edge.");
		else {
			next.edges = next.edges.filter((e) => !(e.predecessor === intervention.predecessor && e.successor === intervention.successor));
			next.incoming = new Map(graph.incoming).set(intervention.successor, graph.incoming.get(intervention.successor).filter((k) => k !== intervention.predecessor));
			next.outgoing = new Map(graph.outgoing).set(intervention.predecessor, graph.outgoing.get(intervention.predecessor).filter((k) => k !== intervention.successor));
		}
	} else if (intervention.kind === "adjust-deadline") {
		affected = [];
		if (!Number.isInteger(intervention.businessDays) || intervention.businessDays < 1 || intervention.businessDays > 365) violations.push("Deadline adjustment must be 1–365 business days.");
	}
	if (overtimeDays > request.maxOvertimeDays) violations.push("Proposal exceeds the configured overtime/capacity limit.");
	return {
		graph: next,
		affected,
		violations,
		scopeRetained,
		overtimeDays,
		costImpact
	};
}
const newSampleCache = (parent = null) => ({
	samples: /* @__PURE__ */ new Map(),
	uniforms: parent?.uniforms ?? /* @__PURE__ */ new Map(),
	parent,
	negative: parent?.negative ?? false
});
const sampleCache = /* @__PURE__ */ new WeakMap();
function uniformsOf(cache, seed, key) {
	const id = `${seed >>> 0} ${key}`;
	let uniforms = cache.uniforms.get(id);
	if (!uniforms) {
		uniforms = uniformsFor(seed, key);
		cache.uniforms.set(id, uniforms);
	}
	return uniforms;
}
function sampledDuration(cache, seed, key, d) {
	const id = `${seed >>> 0} ${key} ${d.optimisticDays} ${d.mostLikelyDays} ${d.pessimisticDays}`;
	let samples = cache.samples.get(id) ?? cache.parent?.samples.get(id);
	if (!samples) {
		const uniforms = uniformsOf(cache, seed, key);
		samples = new Float64Array(RUNS);
		for (let run = 0; run < RUNS; run++) {
			const value = triangular(uniforms[run], d);
			if (value < 0) cache.negative = true;
			samples[run] = value;
		}
		cache.samples.set(id, samples);
	}
	return samples;
}
/** finish = latest predecessor finish (or zero) + duration, for every run. One issue at a time, so the loops are short and predictable. */
function finishColumn(out, before, duration) {
	if (before.length === 0) {
		for (let run = 0; run < RUNS; run++) out[run] = 0 + duration[run];
		return;
	}
	const first = before[0];
	for (let run = 0; run < RUNS; run++) out[run] = first[run] > 0 ? first[run] : 0;
	for (let index = 1; index < before.length; index++) {
		const other = before[index];
		for (let run = 0; run < RUNS; run++) if (other[run] > out[run]) out[run] = other[run];
	}
	for (let run = 0; run < RUNS; run++) out[run] += duration[run];
}
/** The project finishes when its last issue does. With no negative duration, only issues that block nothing can be last. */
function projectFinish(graph, columnOf, negative) {
	const result = new Float64Array(RUNS);
	for (const key of graph.order) {
		if (!negative && graph.outgoing.get(key).length) continue;
		const column = columnOf(key);
		for (let run = 0; run < RUNS; run++) if (column[run] > result[run]) result[run] = column[run];
	}
	return result;
}
function finishColumns(graph, seed, cache) {
	const columns = /* @__PURE__ */ new Map();
	for (const key of graph.order) {
		const column = new Float64Array(RUNS);
		finishColumn(column, graph.incoming.get(key).map((item) => columns.get(item)), sampledDuration(cache, seed, key, graph.durations[key]));
		columns.set(key, column);
	}
	return columns;
}
function simulate(graph, seed, cache) {
	const columns = finishColumns(graph, seed, cache);
	return projectFinish(graph, (key) => columns.get(key), cache.negative);
}
/**
* Simulate many variations of one graph. A change can only move the issues it touches and the issues after them, so every
* other finish column is reused from the base graph. The arithmetic for each issue is the same as in `simulate`: the same
* maximum, then one addition. The result is therefore the same to the last bit, and no run is skipped.
*/
function makeSimulator(base, seed, cache) {
	const baseColumns = finishColumns(base, seed, cache);
	const scratch = /* @__PURE__ */ new Map();
	return (graph) => {
		const moved = /* @__PURE__ */ new Set();
		for (const key of graph.order) {
			const before = graph.incoming.get(key);
			if (graph.durations[key] === base.durations[key] && before === base.incoming.get(key) && (moved.size === 0 || !before.some((item) => moved.has(item)))) continue;
			let column = scratch.get(key);
			if (!column) {
				column = new Float64Array(RUNS);
				scratch.set(key, column);
			}
			finishColumn(column, before.map((item) => moved.has(item) ? scratch.get(item) : baseColumns.get(item)), sampledDuration(cache, seed, key, graph.durations[key]));
			moved.add(key);
		}
		return projectFinish(graph, (key) => moved.has(key) ? scratch.get(key) : baseColumns.get(key), cache.negative);
	};
}
/** The same graph with other estimates. It returns null exactly when `prepare` would refuse those estimates. */
function withDurations(graph, durationsByIssue) {
	const durations = {};
	for (const key of graph.keys) {
		const d = durationsByIssue[key];
		if (!usableDuration(d)) return null;
		durations[key] = d;
	}
	return {
		...graph,
		durations
	};
}
/** Sorted once, then read for any number of deadlines. The mean adds the values in sorted order, as it always has. */
function sortedSamples(samples) {
	const sorted = Float64Array.from(samples).sort();
	let sum = 0;
	for (let run = 0; run < sorted.length; run++) sum += sorted[run];
	const base = {
		meanDays: sum / sorted.length,
		p50Days: nearestRankPercentile(sorted, .5),
		p80Days: nearestRankPercentile(sorted, .8),
		p95Days: nearestRankPercentile(sorted, .95)
	};
	return { summary: (deadline) => {
		if (deadline === null) return {
			...base,
			deadlineProbability: null
		};
		let low = 0;
		let high = sorted.length;
		while (low < high) {
			const mid = low + high >> 1;
			if (meetsDeadline(sorted[mid], deadline)) low = mid + 1;
			else high = mid;
		}
		return {
			...base,
			deadlineProbability: low / sorted.length
		};
	} };
}
const POLICY_ADMISSIBLE = /* @__PURE__ */ new Set([
	"ALLOW_PROPOSAL",
	"REQUIRE_APPROVAL",
	"REQUIRE_DUAL_APPROVAL"
]);
function informationIssueKeys(issueKeys, options) {
	const priority = (key) => options.issuePriority?.[key] ?? 1e400;
	return [...new Set(issueKeys)].sort((a, b) => priority(a) - priority(b) || lex$1(a, b)).slice(0, Math.min(MAX_INFO_ISSUES, options.maximumIssues ?? MAX_INFO_ISSUES));
}
/** Condition on the original issue durations in the same run, even when a plan removes the issue. */
function sampleInformationIssueDurations(input, seed, issueKeys, options) {
	return Object.fromEntries(informationIssueKeys(issueKeys, options).flatMap((key) => {
		const duration = input.durationsByIssue[key];
		return duration ? [[key, Float64Array.from(uniformsFor(seed, key), (u) => triangular(u, duration))]] : [];
	}));
}
function validDraws(samples) {
	return samples instanceof Float64Array && samples.length === RUNS && samples.every((value) => finite$1(value) && value >= 0);
}
function estimateValueOfInformation(issueDurations, issueKeys, actions, utility, options = {}) {
	if (!utility || !finite$1(utility.deadlineSuccess) || Math.abs(utility.deadlineSuccess) > 1e6 || !finite$1(utility.completionDayPenalty) || utility.completionDayPenalty < 0 || utility.completionDayPenalty > 1e6 || !finite$1(utility.retainedIssue) || Math.abs(utility.retainedIssue) > 1e6 || utility.costUnit !== void 0 && (!finite$1(utility.costUnit) || utility.costUnit < 0 || utility.costUnit > 1e6)) return {
		state: "insufficient-evidence",
		reason: "Explicit bounded utility functions are required."
	};
	if (actions.length < 2 || actions.length > MAX_INFORMATION_ACTIONS) return {
		state: "insufficient-evidence",
		reason: "Information value requires 2–13 completed alternatives for a comparison."
	};
	if (actions.some((action) => typeof action.id !== "string" || !action.id || !finite$1(action.scopeRetained) || action.scopeRetained < 0 || action.deadline !== null && (!finite$1(action.deadline) || action.deadline < 0) || action.cost !== null && (!finite$1(action.cost) || action.cost < 0))) return {
		state: "insufficient-evidence",
		reason: "Alternative actions contain malformed utility evidence."
	};
	if (new Set(actions.map((action) => action.id)).size !== actions.length || actions.some((action) => !validDraws(action.completionDays))) return {
		state: "insufficient-evidence",
		reason: "Each distinct alternative requires 1,000 valid, aligned completion draws."
	};
	const costUnit = utility.costUnit ?? 0;
	if (costUnit > 0 && actions.some((action) => action.cost === null)) return {
		state: "insufficient-evidence",
		reason: "Cost-weighted information value requires known cost for each compared alternative."
	};
	const n = RUNS;
	const values = actions.map((action) => {
		const costPenalty = costUnit === 0 ? 0 : action.cost * costUnit;
		return Float64Array.from(action.completionDays, (completion) => (action.deadline !== null && meetsDeadline(completion, action.deadline) ? utility.deadlineSuccess : 0) - completion * utility.completionDayPenalty + action.scopeRetained * utility.retainedIssue - costPenalty);
	});
	if (values.some((samples) => !samples.every(finite$1))) return {
		state: "insufficient-evidence",
		reason: "Alternative utility exceeds the supported numerical range."
	};
	const fold = (train, test) => {
		const means = values.map((v) => train.reduce((sum, i) => sum + v[i], 0) / train.length);
		const selected = means.indexOf(Math.max(...means));
		const current = test.reduce((sum, i) => sum + values[selected][i], 0) / test.length;
		return {
			evpi: test.reduce((sum, i) => sum + Math.max(...values.map((v) => v[i])), 0) / test.length - current,
			current,
			selected: actions[selected].id
		};
	};
	const foldOrder = uniformsFor(0x4f1bbcdc, "evpi-fold");
	const shuffled = Array.from({ length: n }, (_, i) => i).sort((a, b) => foldOrder[a] - foldOrder[b] || a - b);
	const midpoint = Math.floor(n / 2);
	const even = shuffled.slice(0, midpoint);
	const odd = shuffled.slice(midpoint);
	const f1 = fold(even, odd);
	const f2 = fold(odd, even);
	const rawEvpi = (f1.evpi + f2.evpi) / 2;
	let utilityMin = 1e400;
	let utilityMax = -1e400;
	for (const drawsForAction of values) for (const value of drawsForAction) {
		utilityMin = Math.min(utilityMin, value);
		utilityMax = Math.max(utilityMax, value);
	}
	const theoreticalUtilityRangeBound = Math.max(0, utilityMax - utilityMin);
	const evpi = Math.min(theoreticalUtilityRangeBound, Math.max(0, rawEvpi));
	const requested = informationIssueKeys(issueKeys, options);
	const bins = Math.max(2, Math.min(10, options.bins ?? 5));
	const ranked = requested.map((issueKey) => {
		const samples = issueDurations[issueKey];
		if (!validDraws(samples)) return {
			issueKey,
			state: "unavailable",
			evppi: null
		};
		if (n / bins < 40) return {
			issueKey,
			state: "insufficient-sample",
			evppi: null
		};
		if (samples.every((value) => value === samples[0])) return {
			issueKey,
			state: "approximated",
			evppi: 0,
			rawEVPPIEstimate: 0,
			boundAdjustment: false,
			lowerBound: 0,
			upperBound: evpi,
			bins: 1,
			crossFitHalfDifference: 0,
			uncertaintyNote: "Issue duration has no variation in the supplied draws; modeled issue-duration information cannot change the action.",
			method: "Exact constant-input check."
		};
		const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => samples[a] - samples[b] || a - b);
		const buckets = [];
		let bucketStart = 0;
		for (let bin = 1; bin < bins; bin++) {
			let boundary = Math.max(bucketStart + 1, Math.ceil(bin * n / bins));
			while (boundary < n && samples[order[boundary - 1]] === samples[order[boundary]]) boundary++;
			if (boundary < n && boundary > bucketStart) {
				buckets.push(order.slice(bucketStart, boundary));
				bucketStart = boundary;
			}
		}
		if (bucketStart < n) buckets.push(order.slice(bucketStart));
		const bucketOrder = uniformsFor(0x6a09e667, issueKey);
		const conditionalFold = (trainEven) => {
			let expected = 0;
			for (const rawBucket of buckets) {
				if (rawBucket.length < 40) return null;
				const bucket = [...rawBucket].sort((a, b) => bucketOrder[a] - bucketOrder[b] || a - b);
				const train = bucket.filter((_, position) => position % 2 === 0 === trainEven);
				const test = bucket.filter((_, position) => position % 2 === 0 !== trainEven);
				if (train.length < 20 || test.length < 20) return null;
				const selected = values.map((v) => train.reduce((sum, index) => sum + v[index], 0) / train.length).reduce((best, value, index, all) => value > all[best] ? index : best, 0);
				expected += test.reduce((sum, index) => sum + values[selected][index], 0) / test.length * (rawBucket.length / n);
			}
			return expected;
		};
		const c1 = conditionalFold(true);
		const c2 = conditionalFold(false);
		const current = (f1.current + f2.current) / 2;
		const information = c1 === null || c2 === null ? null : (c1 + c2) / 2;
		const rawEstimate = information === null ? null : information - current;
		const estimate = rawEstimate === null ? null : Math.max(0, Math.min(evpi, rawEstimate));
		return {
			issueKey,
			state: estimate === null ? "insufficient-sample" : "approximated",
			evppi: estimate,
			rawEVPPIEstimate: rawEstimate,
			boundAdjustment: rawEstimate !== null && (rawEstimate < 0 || rawEstimate > evpi),
			lowerBound: 0,
			upperBound: evpi,
			bins,
			crossFitHalfDifference: c1 === null || c2 === null ? null : Math.abs(c1 - c2) / 2,
			uncertaintyNote: "Fold half-difference is a stability diagnostic, not a confidence interval.",
			method: "Issue-duration quantile strata; action choice on one fold, utility evaluated on held-out draws, reversed and averaged."
		};
	}).sort((a, b) => (b.evppi ?? -1) - (a.evppi ?? -1) || lex$1(a.issueKey, b.issueKey));
	return {
		state: "computed",
		unit: "explicit utility units",
		evpi,
		rawEvpiEstimate: rawEvpi,
		evpiUpperBound: evpi,
		theoreticalUtilityRangeBound,
		boundAdjustment: rawEvpi < 0 || rawEvpi > theoreticalUtilityRangeBound,
		finiteSampleMethod: "Two-fold cross-fit selection and evaluation reduces in-sample optimization bias; approximation uncertainty remains.",
		crossFitUncertainty: {
			method: "Absolute difference between held-out fold EVPI estimates, divided by two; diagnostic only, not a formal confidence interval.",
			foldEstimates: [f1.evpi, f2.evpi],
			halfDifference: Math.abs(f1.evpi - f2.evpi) / 2
		},
		bestCurrentAlternatives: [f1.selected, f2.selected],
		issueEVPPI: ranked,
		skippedIssues: Math.max(0, new Set(issueKeys).size - requested.length),
		limitations: [
			"EVPI is an upper bound on the value of any investigation, not an investigation valuation.",
			"Utility units are not currency unless explicitly calibrated.",
			"EVPPI is an approximation and is bounded by estimated EVPI."
		]
	};
}
/** Value the supplied alternatives and their policy-admissible subset separately. */
function valueOfInformation(issueDurations, issueKeys, alternatives, utility, options = {}) {
	const actions = [...alternatives].sort((a, b) => lex$1(a.id, b.id));
	const estimate = (choice) => {
		if (choice.length !== 1) return estimateValueOfInformation(issueDurations, issueKeys, choice, utility, options);
		const only = choice[0];
		const result = estimateValueOfInformation(issueDurations, issueKeys, [only, {
			...only,
			id: `${only.id}:identical`
		}], utility, options);
		return result.state !== "computed" ? result : {
			...result,
			bestCurrentAlternatives: [only.id],
			limitations: [...result.limitations ?? [], "Only one modeled alternative exists. Information cannot change this choice."]
		};
	};
	const unconstrained = estimate(actions);
	const hasPolicyOutcomes = actions.some((action) => action.policyOutcome !== void 0);
	const admissible = actions.filter((action) => action.policyOutcome === void 0 ? !hasPolicyOutcomes : POLICY_ADMISSIBLE.has(action.policyOutcome));
	if (actions.length > 0 && admissible.length === 0) {
		const reason = "No policy-admissible alternative exists. Actionable information value is undefined.";
		return {
			state: "no-admissible-alternative",
			reason,
			unconstrained,
			actionable: {
				state: "no-admissible-alternative",
				evpi: null,
				reason
			}
		};
	}
	const supported = admissible.length === actions.length ? unconstrained : estimate(admissible);
	const theoreticalValues = unconstrained.state === "computed" ? {
		evpi: unconstrained.evpi,
		evpiUpperBound: unconstrained.evpi,
		unit: unconstrained.unit,
		issueEVPPI: unconstrained.issueEVPPI
	} : {};
	if (supported.state !== "computed") return {
		state: supported.state,
		reason: supported.reason,
		unconstrained,
		actionable: {
			...supported,
			evpi: null
		},
		...theoreticalValues
	};
	return {
		state: "computed",
		unconstrained,
		actionable: admissible.length === 1 ? {
			...supported,
			state: "forced-choice",
			evpi: 0,
			rawEvpiEstimate: 0,
			evpiUpperBound: 0,
			theoreticalUtilityRangeBound: 0,
			boundAdjustment: false,
			bestCurrentAlternatives: [admissible[0].id],
			issueEVPPI: informationIssueKeys(issueKeys, options).map((issueKey) => ({
				issueKey,
				state: "forced-choice",
				evppi: 0,
				rawEVPPIEstimate: 0,
				boundAdjustment: false,
				lowerBound: 0,
				upperBound: 0
			}))
		} : supported,
		...theoreticalValues
	};
}
/** The cache hangs on the input object, so a perturbed copy of an input never shares draws with the original. */
function sampleCacheFor(input) {
	const cache = sampleCache.get(input) ?? newSampleCache();
	sampleCache.set(input, cache);
	return cache;
}

// ../../src/quant/criticality.ts
const CRITICALITY_VERSION = "king-criticality.1.0.0";
/** `cache` may hold draws already made for this seed. It saves time and changes no value. */
function analyzeCriticality(input, seed, cache) {
	const sampled = samplePhase4ADraws(input, seed, cache);
	if (sampled.state !== "computed") return {
		state: "unavailable",
		reason: sampled.reason
	};
	const { completionDays, issueDurations } = sampled.draws;
	const runs = completionDays.length;
	const keys = Object.keys(issueDurations).sort();
	const index = new Map(keys.map((key, position) => [key, position]));
	const draws = keys.map((key) => issueDurations[key]);
	const successors = keys.map(() => []);
	const seen = /* @__PURE__ */ new Set();
	for (const { relation, predecessor, successor } of input.dependencies) {
		const id = `${predecessor}\0${successor}`;
		if (relation !== "blocks" || seen.has(id)) continue;
		seen.add(id);
		successors[index.get(predecessor)].push(index.get(successor));
	}
	const waiting = keys.map(() => 0);
	successors.forEach((list) => list.forEach((next) => {
		waiting[next] += 1;
	}));
	const order = waiting.flatMap((count, position) => count === 0 ? [position] : []);
	for (let head = 0; head < order.length; head += 1) for (const next of successors[order[head]]) if (--waiting[next] === 0) order.push(next);
	const capacity = businessDaysRemaining(input.capturedAt, input.deadline);
	const critical = new Uint32Array(keys.length);
	const criticalLate = new Uint32Array(keys.length);
	const start = new Float64Array(keys.length);
	const tail = new Float64Array(keys.length);
	let lateRuns = 0;
	for (let run = 0; run < runs; run += 1) {
		const finish = completionDays[run];
		const late = capacity !== null && !meetsDeadline(finish, capacity);
		if (late) lateRuns += 1;
		start.fill(0);
		for (const node of order) {
			const end = start[node] + draws[node][run];
			for (const next of successors[node]) if (end > start[next]) start[next] = end;
		}
		for (let position = order.length - 1; position >= 0; position -= 1) {
			const node = order[position];
			let longest = 0;
			for (const next of successors[node]) if (tail[next] > longest) longest = tail[next];
			tail[node] = draws[node][run] + longest;
			if (finish - start[node] - tail[node] <= 1e-9 * Math.max(1, finish)) {
				critical[node] += 1;
				if (late) criticalLate[node] += 1;
			}
		}
	}
	const items = keys.map((issueKey, node) => ({
		issueKey,
		criticalityIndex: critical[node] / runs,
		lateRunCriticality: lateRuns ? criticalLate[node] / lateRuns : null
	})).sort((a, b) => b.criticalityIndex - a.criticalityIndex || (a.issueKey < b.issueKey ? -1 : 1));
	return {
		state: "computed",
		algorithmVersion: CRITICALITY_VERSION,
		seed: seed >>> 0,
		runCount: runs,
		lateRunCount: capacity === null ? null : lateRuns,
		maxStandardError: Math.sqrt(.25 / runs),
		items,
		method: "Share of the seeded simulation runs in which an issue has zero slack. Tied paths are all counted. This is a property of the model, not a causal claim."
	};
}

// ../../src/quant/gate.ts
const same$1 = (a, b) => a.predecessor === b.predecessor && a.successor === b.successor;
/** Links a change removes without a recorded reason. Empty means nothing is missing. */
function unconfirmedLinks(change, confirmed = []) {
	return interventionParts(change).flatMap((part) => part.kind === "unblock-dependency" && !confirmed.some((item) => same$1(item, part)) ? [{
		predecessor: part.predecessor,
		successor: part.successor
	}] : []);
}

// ../../src/quant/policy-review.ts
/**
* Applies the symbolic policy core to the plans of one recovery search.
*
* Nothing is simulated or ranked here. The optimizer has tested the plans and the
* overlap gate has chosen among them. This file turns their results into facts,
* checks each plan against the rules, and keeps the trace. A plan that fails a
* rule is withheld. A plan that passes is not promoted.
*/
/** The user's limits, as rules. They come from the same policy object the optimizer used. */
function limitsPolicy(policy) {
	const rule = (id, title, priority, require, fact, failure, stage = "eligibility") => ({
		id,
		title,
		stage,
		priority,
		require,
		evidence: [fact],
		failure
	});
	const most = (fact, value) => ({
		op: "lte",
		fact,
		value
	});
	const yes = (fact) => ({
		op: "eq",
		fact,
		value: true
	});
	const { minDeadlineProbability: chance, maxOvertimeDays: overtime, maxCostExposure: cost, requiredApproval } = policy;
	const approvals = requiredApproval === "dual" ? 2 : 1;
	return {
		schemaVersion: POLICY_SCHEMA,
		id: "limits.search",
		version: policy.schemaVersion,
		provenance: {
			source: "user-limits",
			description: "Limits chosen for this search."
		},
		rules: [
			...policy.requireVerifiedReceipt ? [rule("limits.receipt", "The receipt was verified", 590, yes("receiptVerified"), "receiptVerified", "A verified receipt is required.")] : [],
			...chance !== null ? [rule("limits.chance", "The plan reaches the required chance", 580, {
				op: "gte",
				fact: "chanceOnPlanDate",
				value: chance
			}, "chanceOnPlanDate", `The chance is below the required ${percentText(chance)}.`)] : [],
			...policy.protectMandatoryScope ? [rule("limits.mandatory-scope", "Only optional work is deferred", 570, yes("mandatoryScopeKept"), "mandatoryScopeKept", "The plan defers work that nobody marked optional.")] : [],
			...overtime !== null ? [rule("limits.capacity", "Extra capacity stays within the limit", 560, most("overtimeDays", overtime), "overtimeDays", "The plan needs more extra capacity than allowed.")] : [],
			...cost !== null ? [rule("limits.cost", "The cost stays within the limit", 550, most("cost", cost), "cost", "The plan costs more than allowed.")] : [],
			...requiredApproval !== "none" ? [rule("limits.approval", approvals === 2 ? "Two people approve the plan" : "One person approves the plan", 480, {
				op: "gte",
				fact: "approvalsRecorded",
				value: approvals
			}, "approvalsRecorded", approvals === 2 ? "Two people must approve this plan." : "One person must approve this plan.", "authorization")] : []
		]
	};
}
/** Where the same fact was recorded twice, both records must agree. */
const agreed = (a, b) => b === void 0 || a === b ? a : a === null || b === null ? null : { conflicting: [a, b] };
function planFacts(plan, input) {
	const parts = interventionParts(plan.intervention);
	const { scope, gate } = input;
	const named = parts.flatMap((part) => part.kind === "defer-scope" ? part.issueKeys : part.kind === "unblock-dependency" ? [part.predecessor, part.successor] : "issueKey" in part ? [part.issueKey] : []);
	const affected = (plan.affectedIssues ?? []).map((item) => item.issueKey);
	const deferred = parts.flatMap((part) => part.kind === "defer-scope" ? part.issueKeys : []);
	const links = unconfirmedLinks(plan.intervention, input.confirmed).length;
	return {
		chanceOnPlanDate: agreed(plan.outcome?.deadlineProbability ?? null, plan.adjustedDeadlineProbability),
		chanceOnOriginalDate: plan.originalDeadlineProbability ?? null,
		deadlineMoveDays: parts.reduce((days, part) => days + (part.kind === "adjust-deadline" ? part.businessDays : 0), 0),
		changeCount: parts.length,
		unconfirmedOverlaps: agreed(links, gate ? gate.unconfirmed.find((item) => item.id === plan.id)?.links.length ?? 0 : void 0),
		overtimeDays: plan.overtimeDays ?? null,
		cost: plan.costImpact ?? null,
		scopeAuthorized: [...named, ...affected].every((key) => Object.hasOwn(scope, key)),
		mandatoryScopeKept: deferred.every((key) => Object.hasOwn(scope, key) && scope[key] === "optional"),
		withinEngineLimits: Array.isArray(plan.violations) ? plan.violations.length === 0 : null,
		evidenceComplete: input.retrievalState === "complete",
		evidenceIsLive: input.live,
		evidenceAgeHours: input.ageHours,
		receiptVerified: null,
		approvalsRecorded: 0,
		proposerApproved: false
	};
}
async function reviewPlans(input) {
	const rules = enforceRules(limitsPolicy(input.policy), input.organization ?? []);
	const basis = {
		algorithmVersion: SYMBOLIC_VERSION,
		...rules
	};
	const inForce = await sha256(canonicalJson(basis));
	const plans = [];
	for (const plan of input.plans) {
		const facts = planFacts(plan, input);
		const evaluation = evaluateFacts(rules, facts);
		plans.push({
			id: plan.id,
			facts,
			...evaluation,
			digest: await sha256(canonicalJson({
				rules: inForce,
				id: plan.id,
				facts,
				...evaluation
			}))
		});
	}
	const digests = plans.map(({ id, digest }) => ({
		id,
		digest
	})).sort((a, b) => a.id < b.id ? -1 : 1);
	return {
		...basis,
		plans,
		digest: await sha256(canonicalJson({
			rules: inForce,
			plans: digests
		}))
	};
}

// ../../src/quant/intel-kernel.ts
const INTELLIGENCE_VERSION = "king-intelligence.1.1.0";
/**
* 1.0.0 is kept so that a passport made with it can still be recomputed. The mathematics of both versions is the same.
* 1.1.0 changed wording only (why the engine abstained) and the evidence rubric (single-value estimates are named and capped).
*/
const LEGACY_INTELLIGENCE_VERSION = "king-intelligence.1.0.0";
const isIntelligenceVersion = (value) => value === "king-intelligence.1.1.0" || value === "king-intelligence.1.0.0";
const INTEL_LIMITS = {
	pool: 8,
	setSize: 3,
	issues: 200,
	candidatesDays: 30,
	deadlineDays: 365,
	resultPlans: 12
};
const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/;
const lex = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const labelOf = (part) => {
	switch (part.kind) {
		case "reduce-duration": return `Shorten ${part.issueKey} by ${part.days} day${part.days === 1 ? "" : "s"}`;
		case "unblock-dependency": return `Let ${part.successor} start without waiting for ${part.predecessor}`;
		case "adjust-deadline": return `Move the deadline by ${part.businessDays} business day${part.businessDays === 1 ? "" : "s"}`;
		case "defer-scope": return `Defer ${part.issueKeys.join(", ")}`;
		case "resource-reallocation": return `Reallocate ${part.days} day(s) to ${part.issueKey}`;
	}
};
const partKey = (part) => {
	const { rationale: _r, ...rest } = part;
	return canonicalJson(rest);
};
const RATIONALE = "Modeled change. The people doing the work must confirm it is possible.";
/** Build the graph input the optimizer reads. Snapshots are minimal: the math uses only keys, links, durations and dates. */
function graphInputOf(graph) {
	const done = new Set(graph.doneKeys);
	return {
		schemaVersion: "1.0.0",
		tenantSnapshotId: "intelligence",
		capturedAt: graph.capturedAt,
		projectKeys: [...new Set(graph.issueKeys.map((key) => key.slice(0, key.lastIndexOf("-"))))].sort(),
		issues: graph.issueKeys.map((issueKey) => ({
			issueKey,
			projectKey: issueKey.slice(0, issueKey.lastIndexOf("-")),
			summary: "",
			status: "",
			statusCategory: done.has(issueKey) ? "done" : "indeterminate",
			priority: null,
			dueDate: null,
			updatedAt: null,
			provenance: {
				state: "synthetic",
				source: "bundled-scenario",
				scenarioId: "intelligence"
			}
		})),
		dependencies: graph.dependencies,
		durationsByIssue: graph.durationsByIssue,
		deadline: graph.deadline
	};
}
/** Returns a problem in plain words, or null. Untrusted input never reaches the math without passing this. */
function validateIntelligenceInput(input) {
	const bad = (message) => message;
	if (!input || typeof input !== "object" || Array.isArray(input)) return bad("The request is not an object.");
	const value = input;
	const { graph, constraints } = value;
	if (!graph || typeof graph !== "object" || !Array.isArray(graph.issueKeys) || !Array.isArray(graph.dependencies) || !graph.durationsByIssue || typeof graph.durationsByIssue !== "object" || !Array.isArray(graph.doneKeys)) return bad("The graph is incomplete.");
	if (graph.issueKeys.length < 1 || graph.issueKeys.length > INTEL_LIMITS.issues) return bad(`The graph must hold between 1 and ${INTEL_LIMITS.issues} issues.`);
	if (graph.issueKeys.some((key) => typeof key !== "string" || !ISSUE_KEY.test(key)) || new Set(graph.issueKeys).size !== graph.issueKeys.length) return bad("Issue keys must be distinct Jira keys.");
	const keys = new Set(graph.issueKeys);
	if (!Number.isFinite(Date.parse(graph.capturedAt)) || graph.deadline !== null && !Number.isFinite(Date.parse(graph.deadline))) return bad("A date is not readable.");
	if (graph.doneKeys.some((key) => !keys.has(key))) return bad("A done issue is not in the graph.");
	if (Object.keys(graph.durationsByIssue).some((key) => !keys.has(key)) || graph.issueKeys.some((key) => !Object.hasOwn(graph.durationsByIssue, key))) return bad("Every issue needs exactly one duration.");
	for (const key of graph.issueKeys) {
		const d = graph.durationsByIssue[key];
		if (!d || d.kind !== "triangular" || ![
			d.optimisticDays,
			d.mostLikelyDays,
			d.pessimisticDays
		].every(finite) || d.optimisticDays < 0 || d.optimisticDays > d.mostLikelyDays || d.mostLikelyDays > d.pessimisticDays || d.pessimisticDays > 3650) return bad(`The duration of ${key} is not usable.`);
	}
	if (graph.dependencies.some((edge) => !edge || !keys.has(edge.predecessor) || !keys.has(edge.successor) || edge.predecessor === edge.successor)) return bad("A dependency names an unknown issue.");
	if (graph.dependencies.some((edge) => edge.relation !== "blocks")) return bad("Only \"blocks\" dependencies are supported.");
	if (!Number.isSafeInteger(value.seed) || value.seed < 0 || value.seed > 0xffffffff) return bad("The seed is not valid.");
	if (!["least-change", "max-chance"].includes(value.objective) || ![
		1,
		2,
		3
	].includes(value.maxSetSize)) return bad("The objective or search size is not supported.");
	if (!value.scope || typeof value.scope !== "object" || Object.keys(value.scope).some((key) => !keys.has(key) || ![
		"mandatory",
		"optional",
		"unclassified"
	].includes(value.scope[key])) || graph.issueKeys.some((key) => !Object.hasOwn(value.scope, key))) return bad("Every issue needs a scope label.");
	if (!value.evidenceSources || typeof value.evidenceSources !== "object" || Object.keys(value.evidenceSources).some((key) => !keys.has(key))) return bad("Evidence sources must belong to this graph.");
	if (!Array.isArray(value.criticalKeys) || value.criticalKeys.some((key) => !keys.has(key))) return bad("Critical issues must belong to this graph.");
	if (!["complete", "partial"].includes(value.retrievalState) || typeof value.live !== "boolean") return bad("The retrieval state is not valid.");
	if (!Array.isArray(value.candidates) || value.candidates.length > INTEL_LIMITS.pool) return bad(`At most ${INTEL_LIMITS.pool} candidate changes can be combined.`);
	const seen = /* @__PURE__ */ new Set();
	for (const part of value.candidates) {
		if (!part || typeof part !== "object") return bad("A candidate change is malformed.");
		const known = (key) => typeof key === "string" && keys.has(key);
		if (!(part.kind === "reduce-duration" ? known(part.issueKey) && finite(part.days) && part.days > 0 && part.days <= INTEL_LIMITS.candidatesDays : part.kind === "unblock-dependency" ? known(part.predecessor) && known(part.successor) && graph.dependencies.some((edge) => edge.predecessor === part.predecessor && edge.successor === part.successor) : part.kind === "adjust-deadline" ? Number.isInteger(part.businessDays) && part.businessDays >= 1 && part.businessDays <= INTEL_LIMITS.deadlineDays : part.kind === "defer-scope" ? Array.isArray(part.issueKeys) && part.issueKeys.length >= 1 && part.issueKeys.length <= 12 && part.issueKeys.every(known) && new Set(part.issueKeys).size === part.issueKeys.length : false)) return bad("A candidate change is not supported or does not match this graph.");
		const id = partKey(part);
		if (seen.has(id)) return bad("A candidate change is listed twice.");
		seen.add(id);
	}
	if (!constraints || typeof constraints !== "object" || !constraints.policy || constraints.policy.schemaVersion !== "1.0.0" || !constraints.resources || !constraints.evidence || !Array.isArray(constraints.confirmedOverlaps)) return bad("The constraints are incomplete.");
	const { policy, resources } = constraints;
	if (policy.minDeadlineProbability !== null && (!finite(policy.minDeadlineProbability) || policy.minDeadlineProbability < 0 || policy.minDeadlineProbability > 1)) return bad("The required chance must be between 0 and 1.");
	for (const limit of [
		resources.reductionDaysBudget,
		resources.maxChanges,
		resources.maxDeadlineMoveDays
	]) if (limit !== null && (!finite(limit) || limit < 0 || limit > 1e4)) return bad("A resource limit is not valid.");
	if (typeof constraints.evidence.requireMeasuredEstimates !== "boolean") return bad("The evidence requirement is not valid.");
	if (value.utility !== null && (!value.utility || !finite(value.utility.deadlineSuccess) || !finite(value.utility.completionDayPenalty) || !finite(value.utility.retainedIssue) || value.utility.completionDayPenalty < 0)) return bad("The utility is not valid.");
	return null;
}
/** `guard` runs before each plan. It can stop the work by throwing. It can never change a result. */
function makeKernel(graphInput, seed, scope, deadlineShift = 0, guard) {
	const prepared = prepare(graphInput);
	if (!prepared) return null;
	const cache = sampleCacheFor(graphInput);
	return kernelOf(prepared, seed, scope, deadlineShift, cache, makeSimulator(prepared, seed, cache), guard);
}
function kernelOf(prepared, seed, scope, deadlineShift, cache, simulate, guard) {
	const issueCount = prepared.keys.length;
	const baseDeadline = prepared.deadlineDays === null ? null : Math.max(0, prepared.deadlineDays + deadlineShift);
	const request = {
		schemaVersion: "1.0.0",
		seed,
		retrievalState: "complete",
		scopeClassifications: scope,
		interventions: [],
		maxOvertimeDays: 0,
		deadlinePriority: .6,
		scopePriority: .2
	};
	return {
		prepared,
		baseDeadline,
		issueCount,
		cache,
		stressed(durationsByIssue, shift) {
			if (!durationsByIssue) return kernelOf(prepared, seed, scope, shift, cache, simulate, guard);
			const graph = withDurations(prepared, durationsByIssue);
			if (!graph) return null;
			const own = newSampleCache(cache);
			return kernelOf(graph, seed, scope, shift, own, makeSimulator(graph, seed, own), guard);
		},
		evaluate(parts, id) {
			guard?.();
			const intervention = parts.length === 0 ? null : parts.length === 1 ? parts[0] : {
				kind: "combined",
				interventions: parts,
				rationale: RATIONALE
			};
			const applied = intervention ? applyIntervention(prepared, intervention, request) : {
				graph: prepared,
				affected: [],
				violations: [],
				scopeRetained: issueCount,
				overtimeDays: 0,
				costImpact: null
			};
			const moves = parts.reduce((sum, part) => sum + (part.kind === "adjust-deadline" ? part.businessDays : 0), 0);
			const reduction = parts.reduce((sum, part) => sum + (part.kind === "reduce-duration" ? part.days : 0), 0);
			const deferred = parts.reduce((sum, part) => sum + (part.kind === "defer-scope" ? part.issueKeys.length : 0), 0);
			const base = {
				id,
				label: parts.length ? parts.map(labelOf).join(" + ") : "No change",
				changes: parts.map(labelOf),
				changeCount: parts.length,
				deadlineMoveDays: moves,
				reductionDays: reduction,
				deferredCount: deferred,
				parts,
				refused: applied.violations.length ? applied.violations[0] : null,
				intervention,
				affectedIssues: applied.affected.map((issueKey) => ({
					issueKey,
					jiraIssueId: null
				})),
				scopeRetained: applied.scopeRetained,
				scopeRetention: applied.scopeRetained / issueCount,
				overtimeDays: applied.overtimeDays,
				costImpact: applied.costImpact,
				violations: applied.violations
			};
			if (applied.violations.length) {
				const empty = {
					meanDays: NaN,
					p50Days: NaN,
					p80Days: NaN,
					p95Days: NaN,
					deadlineProbability: null
				};
				return {
					...base,
					meanDays: NaN,
					p50Days: NaN,
					p80Days: NaN,
					chanceOriginal: null,
					chancePlan: null,
					outcome: empty,
					originalDeadlineProbability: null,
					adjustedDeadlineProbability: null,
					completion: null,
					deadline: baseDeadline
				};
			}
			const completion = simulate(applied.graph);
			const sorted = sortedSamples(completion);
			const deadline = baseDeadline === null ? null : baseDeadline + moves;
			const outcome = sorted.summary(deadline);
			const original = sorted.summary(baseDeadline);
			return {
				...base,
				meanDays: outcome.meanDays,
				p50Days: outcome.p50Days,
				p80Days: outcome.p80Days,
				chanceOriginal: original.deadlineProbability,
				chancePlan: outcome.deadlineProbability,
				outcome,
				originalDeadlineProbability: original.deadlineProbability,
				adjustedDeadlineProbability: outcome.deadlineProbability,
				completion,
				deadline
			};
		}
	};
}
/** Every subset of the pool of size 0..max, in a fixed order, so the same input always yields the same plan numbering. */
function* subsetsOf(items, max) {
	const pick = function* (start, size, chosen) {
		if (chosen.length === size) {
			yield [...chosen];
			return;
		}
		for (let index = start; index < items.length; index++) {
			chosen.push(items[index]);
			yield* pick(index + 1, size, chosen);
			chosen.pop();
		}
	};
	for (let size = 0; size <= max; size++) yield* pick(0, size, []);
}
/** Order candidates canonically, so the input order never changes the answer. */
const orderedPool = (pool) => [...pool].sort((a, b) => lex(partKey(a), partKey(b)));
const SIZE_TOLERANCE = 1e-9;
/** Plain reasons a plan may not be used, from the limits the person declared. Empty means every limit is met. */
function limitReasons(plan, constraints, sources) {
	const reasons = [];
	const { resources, evidence } = constraints;
	if (resources.maxChanges !== null && plan.changeCount > resources.maxChanges) reasons.push(`It makes ${plan.changeCount} changes and the limit is ${resources.maxChanges}.`);
	if (resources.reductionDaysBudget !== null && plan.reductionDays > resources.reductionDaysBudget + SIZE_TOLERANCE) reasons.push(`It needs ${plan.reductionDays} days of faster work and the capacity is ${resources.reductionDaysBudget}.`);
	if (resources.maxDeadlineMoveDays !== null && plan.deadlineMoveDays > resources.maxDeadlineMoveDays) reasons.push(`It moves the date by ${plan.deadlineMoveDays} days and the limit is ${resources.maxDeadlineMoveDays}.`);
	if (evidence.requireMeasuredEstimates) {
		const named = plan.parts.flatMap((part) => part.kind === "reduce-duration" ? [part.issueKey] : part.kind === "unblock-dependency" ? [part.predecessor, part.successor] : []);
		const unmeasured = [...new Set(named)].filter((key) => sources[key] !== "jira-original-estimate").sort();
		if (unmeasured.length) reasons.push(`The duration of ${unmeasured.join(", ")} is assumed, not taken from a Jira estimate.`);
	}
	if (plan.refused) reasons.push(plan.refused);
	return reasons;
}
const ruleTitles = (review) => new Map(review.policies.flatMap((policy) => policy.rules.map((rule) => [rule.id, rule.title])));
const titlesOf = (rules, entry) => (entry?.withheldBy ?? []).map((id) => `Rule not met: ${rules.get(id) ?? id}`);
/** Judge plans with the symbolic core first and then with the declared limits. A plan is eligible only when both agree. */
async function judgePlans(plans, input, confirmed = input.constraints.confirmedOverlaps) {
	const review = await reviewPlans({
		plans,
		policy: input.constraints.policy,
		gate: null,
		confirmed,
		scope: input.scope,
		retrievalState: input.retrievalState,
		live: input.live,
		ageHours: input.live ? 0 : null
	});
	const rules = ruleTitles(review);
	const entries = new Map(review.plans.map((item) => [item.id, item]));
	return {
		judged: plans.map((plan) => {
			const entry = entries.get(plan.id);
			const reasons = [...entry && entry.eligibility !== "ELIGIBLE" ? titlesOf(rules, entry) : [], ...limitReasons(plan, input.constraints, input.evidenceSources)];
			const links = unconfirmedLinks(plan.intervention, confirmed);
			return {
				plan,
				eligible: plan.refused === null && entry?.eligibility === "ELIGIBLE" && reasons.length === 0 && links.length === 0,
				reasons: [...new Set(reasons)],
				needsConfirmation: links.length > 0
			};
		}),
		review
	};
}
const objectiveKey = (a, b, objective) => {
	const chance = (b.chanceOriginal ?? 0) - (a.chanceOriginal ?? 0);
	if (objective === "max-chance") return chance || a.changeCount - b.changeCount || a.deadlineMoveDays - b.deadlineMoveDays || a.p80Days - b.p80Days || lex(a.id, b.id);
	return a.deadlineMoveDays - b.deadlineMoveDays || a.changeCount - b.changeCount || a.reductionDays - b.reductionDays || a.deferredCount - b.deferredCount || chance || a.p80Days - b.p80Days || lex(a.id, b.id);
};
const rankPlans = (plans, objective) => [...plans].sort((a, b) => objectiveKey(a, b, objective));
/** The record kept about a plan. It holds no draws, so a result stays small and serializable. */
const summaryOf = (plan) => ({
	id: plan.id,
	label: plan.label,
	changes: plan.changes,
	changeCount: plan.changeCount,
	deadlineMoveDays: plan.deadlineMoveDays,
	reductionDays: plan.reductionDays,
	deferredCount: plan.deferredCount,
	meanDays: round(plan.meanDays),
	p50Days: round(plan.p50Days),
	p80Days: round(plan.p80Days),
	chanceOriginal: plan.chanceOriginal,
	chancePlan: plan.chancePlan
});
function round(value) {
	return Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : value;
}
/** A binomial 95% half-width for a chance estimated from n seeded runs. It is sampling error only, not model error. */
const samplingHalfWidth = (chance, runs = 1e3) => 1.96 * Math.sqrt(Math.max(0, chance * (1 - chance)) / runs);
async function digestOf$1(value) {
	return sha256(canonicalJson(value));
}

// ../../src/quant/intel-counter.ts
const COUNTERFACTUAL_VERSION = "king-counterfactual.1.0.0";
const COUNTERFACTUAL_BOUNDS = {
	reductionStepDays: .5,
	reductionMaxDays: 20,
	pairStepDays: 1,
	pairMaxDays: 8,
	deadlineMaxBusinessDays: 30,
	pairDeadlineMaxBusinessDays: 5,
	screenedIssues: 6,
	deferredSetMax: 2,
	optionalIssuesConsidered: 6,
	linksConsidered: 6,
	maxChangesInOneAnswer: 2
};
const LIMITATIONS = [
	"The answer is the smallest change on a fixed grid of sizes (half a day for one change, one day for two, whole business days for the date). A smaller change between grid points is not searched.",
	"Chances are estimated from 1,000 seeded runs. A plan that clears the required chance by less than the sampling margin shown may not clear it in a larger run.",
	"Two changes are searched only when no single change is enough. Three or more changes are not searched here.",
	"Only the changes you allowed are considered: faster work on issues with usable estimates, deferral of issues you marked optional, a later date within your limit, and links with a recorded reason. Other ways to recover are not considered, so \"nothing found\" never means \"impossible\".",
	"A shorter duration is a hypothesis. TeamGuard cannot know that the work can be done faster. The team must confirm each change."
];
async function runCounterfactual(input, kernel, baseline, criticality) {
	const target = input.constraints.policy.minDeadlineProbability;
	const bounds = COUNTERFACTUAL_BOUNDS;
	const base = (state, reason) => ({
		state,
		algorithmVersion: COUNTERFACTUAL_VERSION,
		reason,
		target,
		baselineChance: baseline.chancePlan,
		items: [],
		requiresConfirmation: [],
		none: null,
		bounds,
		evaluations: 0,
		limitations: LIMITATIONS
	});
	if (target === null) return base("not-applicable", "No required chance was set, so no decision counts as unsuccessful.");
	if (baseline.chancePlan === null) return base("not-applicable", "There is no deadline, so no schedule change can be judged against one.");
	if (input.retrievalState !== "complete") return base("not-applicable", "The Jira evidence is partial. A schedule change cannot repair that.");
	const { judged: [first] } = await judgePlans([baseline], input);
	if (first.eligible && baseline.chancePlan >= target) return base("not-needed", "The decision is already successful: the plan as it stands is eligible and meets the required chance.");
	if (baseline.chancePlan >= target) return base("not-applicable", `The chance is already enough. The plan is held back by something a schedule change cannot fix: ${first.reasons.join(" ") || "a policy rule"}`);
	const { resources } = input.constraints;
	if (resources.maxChanges === 0) return {
		...base("computed", null),
		reason: null,
		none: "Your limits allow no change at all, so nothing can be searched."
	};
	const done = new Set(input.graph.doneKeys);
	const sources = input.evidenceSources;
	const usable = (key) => !done.has(key) && input.graph.durationsByIssue[key].mostLikelyDays > 0 && (!input.constraints.evidence.requireMeasuredEstimates || sources[key] === "jira-original-estimate");
	const crit = new Map(criticality.state === "computed" ? criticality.items.map((item) => [item.issueKey, item.criticalityIndex]) : []);
	let evaluations = 0;
	let counter = 0;
	const run = (parts) => {
		evaluations += 1;
		return kernel.evaluate(parts, `cf-${String(++counter).padStart(4, "0")}`);
	};
	const meets = (plan) => plan.refused === null && plan.chancePlan !== null && plan.chancePlan >= target;
	const reduce = (issueKey, days) => ({
		kind: "reduce-duration",
		issueKey,
		days,
		rationale: "Modeled change. The people doing the work must confirm it is possible."
	});
	const move = (businessDays) => ({
		kind: "adjust-deadline",
		businessDays,
		rationale: "Modeled change."
	});
	const budget = resources.reductionDaysBudget;
	const cap = (key, limit) => Math.min(limit, input.graph.durationsByIssue[key].mostLikelyDays, budget ?? limit);
	const dateLimit = Math.min(bounds.deadlineMaxBusinessDays, resources.maxDeadlineMoveDays ?? bounds.deadlineMaxBusinessDays);
	const lattice = (max, step) => Math.floor(max / step + 1e-9);
	/** Smallest k in 1..count with predicate(k) true, assuming the predicate never goes from true to false as k grows. */
	const smallest = (count, test) => {
		if (count < 1 || !test(count)) return null;
		let low = 1;
		let high = count;
		while (low < high) {
			const mid = Math.floor((low + high) / 2);
			if (test(mid)) high = mid;
			else low = mid + 1;
		}
		return low;
	};
	const found = [];
	const needConfirm = [];
	if (resources.maxDeadlineMoveDays !== 0 && dateLimit >= 1) {
		const days = smallest(dateLimit, (k) => meets(run([move(k)])));
		if (days !== null) found.push(run([move(days)]));
	}
	const screened = input.graph.issueKeys.filter(usable).map((key) => ({
		key,
		chance: run([reduce(key, cap(key, 2))]).chancePlan ?? 0
	})).sort((a, b) => b.chance - a.chance || (crit.get(b.key) ?? 0) - (crit.get(a.key) ?? 0) || (a.key < b.key ? -1 : 1)).slice(0, bounds.screenedIssues).map((item) => item.key);
	for (const key of screened) {
		const k = smallest(lattice(cap(key, bounds.reductionMaxDays), bounds.reductionStepDays), (step) => meets(run([reduce(key, step * bounds.reductionStepDays)])));
		if (k !== null) found.push(run([reduce(key, k * bounds.reductionStepDays)]));
	}
	const optional = input.graph.issueKeys.filter((key) => input.scope[key] === "optional" && !done.has(key)).slice(0, bounds.optionalIssuesConsidered);
	const defers = [...optional.map((key) => [key]), ...optional.flatMap((a, i) => optional.slice(i + 1).map((b) => [a, b]))].slice(0, 21);
	for (const keys of defers) {
		const plan = run([{
			kind: "defer-scope",
			issueKeys: keys,
			rationale: "Modeled change."
		}]);
		if (plan.refused === null && meets(plan)) found.push(plan);
	}
	const links = input.graph.dependencies.filter((edge) => !done.has(edge.predecessor) && !done.has(edge.successor)).sort((a, b) => (crit.get(b.successor) ?? 0) + (crit.get(b.predecessor) ?? 0) - (crit.get(a.successor) ?? 0) - (crit.get(a.predecessor) ?? 0) || (`${a.predecessor} ${a.successor}` < `${b.predecessor} ${b.successor}` ? -1 : 1)).slice(0, bounds.linksConsidered);
	for (const edge of links) {
		const plan = run([{
			kind: "unblock-dependency",
			predecessor: edge.predecessor,
			successor: edge.successor,
			rationale: "Modeled change."
		}]);
		if (meets(plan)) found.push(plan);
	}
	if (!(await judgePlans(found, input)).judged.filter((item) => item.eligible).length && (resources.maxChanges ?? 2) >= 2) {
		const pairKeys = screened;
		for (let i = 0; i < pairKeys.length; i++) for (let j = i + 1; j < pairKeys.length; j++) {
			const [a, b] = [pairKeys[i], pairKeys[j]];
			const top = (key) => lattice(cap(key, bounds.pairMaxDays), bounds.pairStepDays);
			let best = null;
			for (let x = 1; x <= top(a); x++) {
				const y = smallest(top(b), (step) => meets(run([reduce(a, x * bounds.pairStepDays), reduce(b, step * bounds.pairStepDays)])));
				if (y !== null && (!best || x + y < best.x + best.y || x + y === best.x + best.y && Math.max(x, y) < Math.max(best.x, best.y))) best = {
					x,
					y
				};
			}
			if (best) {
				const plan = run([reduce(a, best.x * bounds.pairStepDays), reduce(b, best.y * bounds.pairStepDays)]);
				if (budget === null || plan.reductionDays <= budget) found.push(plan);
			}
		}
		if (resources.maxDeadlineMoveDays !== 0) for (const key of screened) for (let d = 1; d <= Math.min(dateLimit, bounds.pairDeadlineMaxBusinessDays); d++) {
			const k = smallest(lattice(cap(key, bounds.reductionMaxDays), bounds.reductionStepDays), (step) => meets(run([reduce(key, step * bounds.reductionStepDays), move(d)])));
			if (k !== null) {
				found.push(run([reduce(key, k * bounds.reductionStepDays), move(d)]));
				break;
			}
		}
	}
	const unique = /* @__PURE__ */ new Map();
	for (const plan of found) unique.set(plan.label, plan);
	const candidates = [...unique.values()];
	const all = await judgePlans(candidates, input);
	const itemOf = (plan, needsConfirmation) => {
		const kind = plan.changeCount === 2 ? plan.deadlineMoveDays > 0 ? "faster-work-and-deadline" : "faster-work-pair" : plan.deadlineMoveDays > 0 ? "deadline" : plan.deferredCount > 0 ? "defer-scope" : plan.parts[0]?.kind === "unblock-dependency" ? "overlap" : "faster-work";
		const why = [];
		for (const part of plan.parts) if (part.kind === "reduce-duration") why.push(`${part.issueKey} is on the longest path in ${Math.round((crit.get(part.issueKey) ?? 0) * 100)}% of the simulated runs, so time taken off it moves the finish.`, `Its estimate is ${sources[part.issueKey] === "jira-original-estimate" ? "taken from Jira" : "an assumption"}.`);
		else if (part.kind === "adjust-deadline") why.push(`The model finishes in a median of ${Math.round(baseline.p50Days * 10) / 10} business days and 80% of runs by ${Math.round(baseline.p80Days * 10) / 10}. A later date gives the same schedule more room. It finishes no work sooner.`);
		else if (part.kind === "defer-scope") why.push(`Deferring ${part.issueKeys.join(", ")} (and anything that depends on it) removes that work from the schedule. You marked it optional.`);
		else if (part.kind === "unblock-dependency") why.push(`${part.successor} would not wait for ${part.predecessor}. The link carries critical-path weight (${Math.round((crit.get(part.predecessor) ?? 0) * 100)}% and ${Math.round((crit.get(part.successor) ?? 0) * 100)}%).`);
		return {
			id: plan.id,
			kind,
			changes: plan.changes,
			changeCount: plan.changeCount,
			deadlineMoveDays: plan.deadlineMoveDays,
			reductionDays: plan.reductionDays,
			deferredCount: plan.deferredCount,
			chanceBefore: baseline.chancePlan,
			chanceAfter: plan.chancePlan,
			marginOverTarget: plan.chancePlan === null ? null : round(plan.chancePlan - target),
			samplingHalfWidth: plan.chancePlan === null ? null : round(samplingHalfWidth(plan.chancePlan)),
			why: [...new Set(why)],
			needsConfirmation
		};
	};
	const order = (a, b) => a.changeCount - b.changeCount || a.deadlineMoveDays - b.deadlineMoveDays || a.reductionDays - b.reductionDays || a.deferredCount - b.deferredCount || (a.changes.join() < b.changes.join() ? -1 : 1);
	const items = all.judged.filter((item) => item.eligible).map((item) => itemOf(item.plan, false)).sort(order).slice(0, 5);
	const waiting = all.judged.filter((item) => !item.eligible && item.needsConfirmation && item.reasons.length === 0).map((item) => itemOf(item.plan, true)).sort(order).slice(0, 3);
	const none = items.length ? null : waiting.length ? "No supported change was found. One change would work if a person recorded why a link can overlap (shown below)." : "No change inside the searched grid and your limits reaches the required chance. This does not show that recovery is impossible.";
	needConfirm.length = 0;
	return {
		state: "computed",
		algorithmVersion: COUNTERFACTUAL_VERSION,
		reason: null,
		target,
		baselineChance: baseline.chancePlan,
		items,
		requiresConfirmation: waiting,
		none,
		bounds,
		evaluations,
		limitations: LIMITATIONS
	};
}

// ../../src/quant/intel-info.ts
const INFORMATION_VERSION = "king-information.1.0.0";
const MAX_ACTIONS = 13;
async function runInformation(input, plans, judged, criticality) {
	const unit = input.utility ? "explicit utility units (supplied by you)" : "probability of meeting each plan's date (no money, no invented weights)";
	const empty = (state, reason) => ({
		state,
		algorithmVersion: INFORMATION_VERSION,
		reason,
		unit,
		evpi: null,
		evpiAllPlans: null,
		actions: {
			eligible: 0,
			total: 0
		},
		issues: [],
		missing: [],
		confirmations: [],
		notes: []
	});
	if (input.retrievalState !== "complete") return empty("unavailable", "The Jira evidence is partial, so information value was not computed.");
	const live = plans.filter((plan) => plan.refused === null && plan.completion !== null);
	const eligibleIds = new Set(judged.filter((item) => item.eligible).map((item) => item.plan.id));
	const baseline = live.find((plan) => plan.id === "plan-00");
	const eligible = rankPlans(live.filter((plan) => eligibleIds.has(plan.id)), input.objective);
	const chosen = /* @__PURE__ */ new Map();
	for (const plan of eligible.slice(0, 12)) chosen.set(plan.id, plan);
	if (baseline) chosen.set(baseline.id, baseline);
	for (const plan of rankPlans(live.filter((item) => !chosen.has(item.id)), "max-chance")) {
		if (chosen.size >= MAX_ACTIONS) break;
		chosen.set(plan.id, plan);
	}
	const actions = [...chosen.values()];
	if (actions.length < 2) return empty("insufficient-evidence", "Fewer than two alternatives were simulated, so there is no choice that information could change.");
	const utility = input.utility ?? {
		deadlineSuccess: 1,
		completionDayPenalty: 0,
		retainedIssue: 0
	};
	const done = new Set(input.graph.doneKeys);
	const openKeys = input.graph.issueKeys.filter((key) => !done.has(key));
	const crit = new Map(criticality.state === "computed" ? criticality.items.map((item) => [item.issueKey, item.criticalityIndex]) : []);
	const assumed = (key) => input.evidenceSources[key] !== "jira-original-estimate";
	const issuePriority = Object.fromEntries(openKeys.map((key) => [key, (assumed(key) ? 0 : 10) + (1 - (crit.get(key) ?? 0))]));
	const graph = graphInputOf(input.graph);
	const issueDurations = sampleInformationIssueDurations(graph, input.seed, openKeys, { issuePriority });
	const asActions = actions.map((plan) => ({
		completionDays: plan.completion,
		deadline: plan.deadline,
		id: plan.id,
		scopeRetained: plan.scopeRetained,
		cost: null,
		policyOutcome: eligibleIds.has(plan.id) ? "REQUIRE_APPROVAL" : "DENY"
	}));
	const value = valueOfInformation(issueDurations, openKeys, asActions, utility, { issuePriority });
	if (value.state === "no-admissible-alternative") return {
		...empty("no-admissible-alternative", value.reason),
		evpiAllPlans: value.unconstrained?.state === "computed" ? round(value.unconstrained.evpi) : null,
		actions: {
			eligible: 0,
			total: actions.length
		}
	};
	if (value.state !== "computed") return empty("insufficient-evidence", String(value.reason ?? "The calculation could not be completed."));
	const actionable = value.actionable;
	const rows = (actionable.issueEVPPI ?? []).map((row) => ({
		issueKey: row.issueKey,
		source: input.evidenceSources[row.issueKey] ?? "missing",
		assumed: assumed(row.issueKey),
		value: typeof row.evppi === "number" ? round(row.evppi) : null,
		state: String(row.state),
		lowerBound: typeof row.lowerBound === "number" ? row.lowerBound : null,
		upperBound: typeof row.upperBound === "number" ? round(row.upperBound) : null
	}));
	const missing = rows.filter((row) => row.assumed && row.value !== null && row.value > 0).sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || (a.issueKey < b.issueKey ? -1 : 1)).slice(0, 5);
	const confirmations = [];
	const bestNow = eligible[0]?.chanceOriginal ?? null;
	const pending = /* @__PURE__ */ new Map();
	for (const item of judged) for (const part of item.plan.parts) if (part.kind === "unblock-dependency" && item.needsConfirmation) pending.set(`${part.predecessor} ${part.successor}`, {
		predecessor: part.predecessor,
		successor: part.successor
	});
	for (const link of [...pending.values()].sort((a, b) => `${a.predecessor} ${a.successor}` < `${b.predecessor} ${b.successor}` ? -1 : 1).slice(0, 3)) {
		const withLink = [...input.constraints.confirmedOverlaps, {
			...link,
			evidence: "Assumed true for this what-if only."
		}];
		const touching = live.filter((plan) => plan.parts.some((part) => part.kind === "unblock-dependency" && part.predecessor === link.predecessor && part.successor === link.successor));
		const { judged: again } = await judgePlans(touching, input, withLink);
		const opened = rankPlans(again.filter((item) => item.eligible).map((item) => item.plan), "max-chance")[0];
		if (opened && opened.chanceOriginal !== null && (bestNow === null || opened.chanceOriginal > bestNow)) confirmations.push({
			...link,
			bestChanceNow: bestNow,
			bestChanceIfConfirmed: opened.chanceOriginal,
			gain: round(opened.chanceOriginal - (bestNow ?? 0)),
			planId: opened.id
		});
	}
	const notes = [
		"Value is measured over the plans that are eligible under every limit. Eligible plans are the only ones that could be chosen.",
		"All plans use the same seeded draws, run by run.",
		"EVPI is an upper bound: no investigation can be worth more. EVPPI per issue is an approximation by cross-fitting and can be zero for an issue that matters, when no choice would change.",
		"Costs are not estimated. A link's value is conditional: how likely it is to hold has not been stated, so none is assumed.",
		...input.utility ? [] : ["No utility was supplied, so value is a difference in probability of meeting the date. It is not money."]
	];
	return {
		state: actionable.state === "forced-choice" ? "forced-choice" : "computed",
		algorithmVersion: INFORMATION_VERSION,
		reason: actionable.state === "forced-choice" ? "Only one plan is eligible, so no information can change the choice." : null,
		unit,
		evpi: typeof actionable.evpi === "number" ? round(actionable.evpi) : null,
		evpiAllPlans: value.unconstrained?.state === "computed" ? round(value.unconstrained.evpi) : null,
		actions: {
			eligible: asActions.filter((action) => action.policyOutcome !== "DENY").length,
			total: asActions.length
		},
		issues: rows,
		missing,
		confirmations,
		notes
	};
}

// ../../src/quant/intel-robust.ts
/**
* Robustness envelope.
*
* A recommendation is only as good as the estimates behind it. This module asks: what if the estimates are wrong
* in specific, declared ways? Every scenario below is a real re-simulation: the graph is changed, the seeded draws
* are replayed, and the plans are judged again. Nothing is extrapolated and nothing is random beyond the one seed,
* so the same input always gives the same envelope.
*
* Three things are kept apart and never merged into one number:
*   - delivery probability: the chance of meeting the date under the model, as estimated;
*   - evidence confidence: how much of the model rests on Jira estimates and not on assumptions (a rubric, not a probability);
*   - robustness: whether the decision still holds when the model is stressed.
*/
/** The declared grid. It is part of the algorithm version: changing it changes the version. Ordered from mild to severe within each axis. */
const ROBUSTNESS_GRID = [
	{
		axis: "estimate-scale",
		value: 1.1,
		label: "All estimates 10% longer"
	},
	{
		axis: "estimate-scale",
		value: 1.25,
		label: "All estimates 25% longer"
	},
	{
		axis: "estimate-scale",
		value: 1.5,
		label: "All estimates 50% longer"
	},
	{
		axis: "estimate-scale",
		value: .9,
		label: "All estimates 10% shorter"
	},
	{
		axis: "estimate-spread",
		value: 1.25,
		label: "Uncertainty around each estimate 25% wider"
	},
	{
		axis: "estimate-spread",
		value: 1.5,
		label: "Uncertainty 50% wider"
	},
	{
		axis: "estimate-spread",
		value: 2,
		label: "Uncertainty twice as wide"
	},
	{
		axis: "critical-slip",
		value: 1.25,
		label: "Critical-path issues 25% longer"
	},
	{
		axis: "critical-slip",
		value: 1.5,
		label: "Critical-path issues 50% longer"
	},
	{
		axis: "capacity-realized",
		value: .75,
		label: "Only 75% of the planned speed-up is achieved"
	},
	{
		axis: "capacity-realized",
		value: .5,
		label: "Only half of the planned speed-up is achieved"
	},
	{
		axis: "capacity-realized",
		value: .25,
		label: "Only a quarter of the speed-up is achieved"
	},
	{
		axis: "capacity-realized",
		value: 0,
		label: "None of the planned speed-up is achieved"
	},
	{
		axis: "overlap-fails",
		value: 1,
		label: "The overlap turns out not to be possible (the link stays)"
	},
	{
		axis: "deadline-shift",
		value: -1,
		label: "The date is one business day earlier"
	},
	{
		axis: "deadline-shift",
		value: -2,
		label: "The date is two business days earlier"
	},
	{
		axis: "deadline-shift",
		value: 1,
		label: "The date is one business day later"
	}
];
const ROBUSTNESS_VERSION = "king-robustness.1.0.0";
const scaleDuration = (d, factor) => ({
	...d,
	optimisticDays: d.optimisticDays * factor,
	mostLikelyDays: d.mostLikelyDays * factor,
	pessimisticDays: d.pessimisticDays * factor
});
const widenDuration = (d, width) => ({
	...d,
	optimisticDays: Math.max(0, d.mostLikelyDays - (d.mostLikelyDays - d.optimisticDays) * width),
	pessimisticDays: d.mostLikelyDays + (d.pessimisticDays - d.mostLikelyDays) * width
});
function perturbGraph(graph, scenario, criticalKeys) {
	const critical = new Set(criticalKeys);
	const durationsByIssue = Object.fromEntries(graph.issueKeys.map((key) => {
		const d = graph.durationsByIssue[key];
		return [key, scenario.axis === "estimate-scale" ? scaleDuration(d, scenario.value) : scenario.axis === "estimate-spread" ? widenDuration(d, scenario.value) : scenario.axis === "critical-slip" && critical.has(key) ? scaleDuration(d, scenario.value) : d];
	}));
	return {
		...graph,
		durationsByIssue
	};
}
/** The change set that is realized under a scenario. Capacity and overlap scenarios change what a plan achieves, not what it asks. */
function realizedParts(parts, scenario) {
	if (scenario.axis === "capacity-realized") return {
		applicable: parts.some((part) => part.kind === "reduce-duration"),
		parts: parts.flatMap((part) => part.kind !== "reduce-duration" ? [part] : scenario.value === 0 ? [] : [{
			...part,
			days: part.days * scenario.value
		}])
	};
	if (scenario.axis === "overlap-fails") return {
		applicable: parts.some((part) => part.kind === "unblock-dependency"),
		parts: parts.filter((part) => part.kind !== "unblock-dependency")
	};
	return {
		applicable: true,
		parts
	};
}
/**
* Stress the recommended plan, and the other eligible plans too, so the envelope can say whether the recommendation
* would still be the one chosen. Only plans that were eligible before the stress are considered: a stress cannot
* make a plan eligible for a reason other than its chance.
*/
function runRobustness(input, subject, eligible, nominal = null) {
	const target = input.constraints.policy.minDeadlineProbability;
	const none = (reason) => ({
		state: "not-applicable",
		algorithmVersion: ROBUSTNESS_VERSION,
		reason,
		subjectId: null,
		subject: null,
		nominalChance: null,
		rows: [],
		summary: null,
		note: reason
	});
	if (!subject) return none("There is no recommended plan to stress. The decision was to abstain.");
	if (target === null) return none("No required chance was set, so there is nothing for a stressed plan to fall below.");
	if (subject.chancePlan === null) return none("The plan has no deadline to be stressed against.");
	const field = eligible.slice(0, 12);
	if (!field.some((plan) => plan.id === subject.id)) field.push(subject);
	const rows = [];
	const base = nominal ?? makeKernel(graphInputOf(input.graph), input.seed, input.scope);
	for (const scenario of ROBUSTNESS_GRID) {
		const { applicable } = realizedParts(subject.parts, scenario);
		if (!applicable) continue;
		const estimates = [
			"estimate-scale",
			"estimate-spread",
			"critical-slip"
		].includes(scenario.axis) ? perturbGraph(input.graph, scenario, input.criticalKeys).durationsByIssue : null;
		const kernel = base?.stressed(estimates, scenario.axis === "deadline-shift" ? scenario.value : 0);
		if (!kernel) continue;
		const stressed = field.map((plan) => kernel.evaluate(realizedParts(plan.parts, scenario).parts, plan.id));
		const mine = stressed.find((plan) => plan.id === subject.id);
		const meeting = stressed.filter((plan) => plan.refused === null && plan.chancePlan !== null && plan.chancePlan >= target);
		const best = rankPlans(meeting, input.objective)[0] ?? null;
		rows.push({
			axis: scenario.axis,
			value: scenario.value,
			label: scenario.label,
			chanceOriginal: mine.chanceOriginal,
			chancePlan: mine.chancePlan,
			holds: mine.chancePlan !== null && mine.chancePlan >= target,
			bestId: best?.id ?? null,
			stillBest: best?.id === subject.id
		});
	}
	const holds = rows.filter((row) => row.holds).length;
	const stable = rows.filter((row) => row.stillBest).length;
	const worst = rows.reduce((low, row) => low === null || (row.chancePlan ?? 1) < (low.chancePlan ?? 1) ? row : low, null);
	const breakpoints = [...new Set(rows.map((row) => row.axis))].map((axis) => {
		const failing = rows.filter((row) => row.axis === axis && !(axis === "estimate-scale" && row.value < 1)).find((row) => !row.holds);
		return {
			axis,
			firstFailingValue: failing ? failing.value : null,
			label: failing ? failing.label : "Holds at every tested value."
		};
	});
	return {
		state: "computed",
		algorithmVersion: ROBUSTNESS_VERSION,
		reason: null,
		subjectId: subject.id,
		subject: summaryOf(subject),
		nominalChance: subject.chancePlan,
		rows,
		summary: {
			scenarios: rows.length,
			holds,
			holdShare: round(holds / Math.max(1, rows.length)),
			stableShare: round(stable / Math.max(1, rows.length)),
			worstChance: worst?.chancePlan ?? null,
			worstScenario: worst?.label ?? null,
			breakpoints
		},
		note: "Each row is a full re-simulation with the same seed. Robustness is the share of the declared scenarios in which the plan still meets the required chance. It is not a probability, and it says nothing about scenarios that were not tested."
	};
}

// ../../src/quant/intelligence.ts
const INTELLIGENCE_SCHEMA = "king-intelligence-result-1";
const percent = (value) => value === null ? "unknown" : `${Math.round(value * 100)}%`;
function assessEvidence(input, version = INTELLIGENCE_VERSION) {
	const done = new Set(input.graph.doneKeys);
	const open = input.graph.issueKeys.filter((key) => !done.has(key));
	const measured = open.filter((key) => input.evidenceSources[key] === "jira-original-estimate");
	const critical = input.criticalKeys.filter((key) => !done.has(key));
	const criticalMeasured = critical.filter((key) => input.evidenceSources[key] === "jira-original-estimate");
	const share = open.length ? measured.length / open.length : null;
	const drivers = [];
	if (input.retrievalState !== "complete") drivers.push("The Jira retrieval was partial.");
	if (!input.live) drivers.push("The evidence is a bundled synthetic scenario, not Jira.");
	if (open.length - measured.length > 0) drivers.push(`${open.length - measured.length} open issue(s) use an assumed or missing duration.`);
	if (critical.length > criticalMeasured.length) drivers.push(`${critical.length - criticalMeasured.length} critical-path issue(s) rest on an assumption.`);
	const legacy = version === LEGACY_INTELLIGENCE_VERSION;
	const single = open.filter((key) => input.graph.durationsByIssue[key].optimisticDays === input.graph.durationsByIssue[key].pessimisticDays).length;
	if (!legacy && single > 0) drivers.push(`${single} of ${open.length} open issue(s) have a single-value estimate, so their uncertainty is not modeled.`);
	const ranged = legacy || single === 0;
	return {
		level: input.retrievalState !== "complete" || open.length === 0 ? "INSUFFICIENT" : !input.live ? "SYNTHETIC" : share === 1 && ranged ? "HIGH" : share !== null && share >= .8 && critical.length === criticalMeasured.length ? "MODERATE" : "LOW",
		openIssues: open.length,
		measuredOpenIssues: measured.length,
		assumedOpenIssues: open.length - measured.length,
		...legacy ? {} : { singleValueOpenIssues: single },
		measuredShare: share === null ? null : round(share),
		criticalOpen: critical.length,
		criticalMeasured: criticalMeasured.length,
		retrievalComplete: input.retrievalState === "complete",
		live: input.live,
		drivers,
		meaning: legacy ? "A rubric over how much of the model rests on Jira estimates and not on assumptions. It is not a probability and says nothing about whether the estimates are right." : "A rubric over how much of the model rests on Jira estimates, and whether those estimates carry a range. It is not a probability and says nothing about whether the estimates are right."
	};
}
function emptyResult(input, state, reason, inputDigest, version = INTELLIGENCE_VERSION) {
	const evidence = input ? assessEvidence(input, version) : {
		level: "INSUFFICIENT",
		openIssues: 0,
		measuredOpenIssues: 0,
		assumedOpenIssues: 0,
		measuredShare: null,
		criticalOpen: 0,
		criticalMeasured: 0,
		retrievalComplete: false,
		live: false,
		drivers: [reason],
		meaning: ""
	};
	const na = (message) => ({
		state: "not-applicable",
		algorithmVersion: "",
		reason: message,
		subjectId: null,
		subject: null,
		nominalChance: null,
		rows: [],
		summary: null,
		note: message
	});
	return {
		schema: INTELLIGENCE_SCHEMA,
		algorithmVersion: version,
		state,
		reason,
		inputDigest,
		resultDigest: "",
		objective: input?.objective ?? "least-change",
		headline: `No recommendation. ${reason}`,
		decision: {
			kind: "ABSTAIN",
			planId: null,
			label: "No recommendation",
			reasons: [reason],
			requiresHumanApproval: true,
			executes: false
		},
		certificate: {
			exhaustive: false,
			poolSize: 0,
			maxSetSize: 0,
			plansEvaluated: 0,
			plansRefused: 0,
			plansEligible: 0,
			lattice: "Nothing was searched.",
			optimality: "Not applicable."
		},
		delivery: null,
		evidence,
		baseline: null,
		recommended: null,
		eligible: [],
		nearest: [],
		exclusions: [],
		refused: [],
		robustness: na(reason),
		counterfactual: {
			state: "not-applicable",
			algorithmVersion: "",
			reason,
			target: null,
			baselineChance: null,
			items: [],
			requiresConfirmation: [],
			none: null,
			bounds: {},
			evaluations: 0,
			limitations: []
		},
		information: {
			state: "unavailable",
			algorithmVersion: "",
			reason,
			unit: "",
			evpi: null,
			evpiAllPlans: null,
			actions: {
				eligible: 0,
				total: 0
			},
			issues: [],
			missing: [],
			confirmations: [],
			notes: []
		},
		review: null,
		statements: {
			computed: [],
			verified: [],
			assumed: [],
			notEstablished: ["Nothing was computed.", reason]
		}
	};
}
async function runIntelligence(raw, options = {}) {
	const version = options.version ?? "king-intelligence.1.1.0";
	const stage = (name) => {
		options.guard?.();
		options.onStage?.(name);
	};
	stage("validate");
	const problem = validateIntelligenceInput(raw);
	if (problem) return emptyResult(null, "invalid-input", problem, "", version);
	const input = raw;
	const inputDigest = await digestOf$1({
		version,
		input
	});
	if (input.retrievalState !== "complete") return emptyResult(input, "unavailable", "The Jira retrieval was partial, and a partial picture cannot support a release decision.", inputDigest, version);
	const graphInput = graphInputOf(input.graph);
	stage("simulate");
	const kernel = makeKernel(graphInput, input.seed, input.scope, 0, options.guard);
	if (!kernel) return emptyResult(input, "invalid-input", "The dependency graph has a cycle or is outside the supported size.", inputDigest, version);
	const target = input.constraints.policy.minDeadlineProbability;
	const pool = orderedPool(input.candidates);
	const plans = [];
	let index = 0;
	for (const parts of subsetsOf(pool, input.maxSetSize)) plans.push(kernel.evaluate(parts, `plan-${String(index++).padStart(2, "0")}`));
	const baseline = plans[0];
	stage("policy");
	const { judged, review } = await judgePlans(plans, input);
	const refused = plans.filter((plan) => plan.refused !== null);
	const eligibleJudged = judged.filter((item) => item.eligible);
	const ranked = rankPlans(eligibleJudged.map((item) => item.plan), input.objective);
	const best = ranked[0] ?? null;
	const reasonCounts = /* @__PURE__ */ new Map();
	for (const item of judged) if (!item.eligible) for (const reason of item.reasons.length ? item.reasons : item.needsConfirmation ? ["A link has no recorded reason that it can overlap."] : ["A policy rule withheld it."]) reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
	const exclusions = [...reasonCounts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 8).map(([reason, count]) => ({
		reason,
		count
	}));
	const nearest = judged.filter((item) => !item.eligible && item.plan.refused === null).map((item) => ({
		item,
		plan: item.plan
	})).sort((a, b) => (b.plan.chanceOriginal ?? 0) - (a.plan.chanceOriginal ?? 0) || a.plan.changeCount - b.plan.changeCount || (a.plan.id < b.plan.id ? -1 : 1)).slice(0, 5).map(({ item, plan }) => ({
		...summaryOf(plan),
		reasons: item.reasons.length ? item.reasons.slice(0, 4) : item.needsConfirmation ? ["A link has no recorded reason that it can overlap."] : ["A policy rule withheld it."]
	}));
	let decision;
	if (!best) {
		const top = exclusions[0]?.reason;
		const baselineChance = baseline.chancePlan;
		const baselineFails = target !== null && baselineChance !== null && baselineChance < target;
		const reachers = judged.filter((item) => !item.eligible && item.plan.refused === null && target !== null && (item.plan.chancePlan ?? 0) >= target);
		const reacherReasons = /* @__PURE__ */ new Map();
		for (const item of reachers) for (const reason of item.reasons.length ? item.reasons : item.needsConfirmation ? ["A link has no recorded reason that it can overlap."] : ["A policy rule withheld it."]) reacherReasons.set(reason, (reacherReasons.get(reason) ?? 0) + 1);
		const reacherTop = [...reacherReasons].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];
		const cause = [];
		if (baselineFails) cause.push(`The plan as it stands does not reach the required chance (${percent(baselineChance)}; ${percent(target)} is required).`);
		cause.push(reachers.length ? `${reachers.length} plan${reachers.length === 1 ? "" : "s"} would reach the required chance, but ${reachers.length === 1 ? `it is withheld: ${reacherTop}` : `each one fails at least one limit. The most common reason among them: ${reacherTop}`}` : "No plan reaches the required chance within your limits.");
		decision = {
			kind: "ABSTAIN",
			planId: null,
			label: "No recommendation",
			requiresHumanApproval: true,
			executes: false,
			reasons: version === "king-intelligence.1.0.0" ? [
				`None of the ${plans.length - refused.length} plans that could be simulated is eligible under your limits.`,
				...top ? [`Most common reason: ${top}`] : [],
				"TeamGuard does not recommend a plan that fails a limit."
			] : [
				`None of the ${plans.length - refused.length} plans that could be simulated is eligible under your limits.`,
				...cause,
				...top && top !== reacherTop ? [`Most common reason a plan was withheld, across all candidates: ${top}`] : [],
				"TeamGuard does not recommend a plan that fails a limit."
			]
		};
	} else if (best.changeCount === 0) decision = {
		kind: "NO_CHANGE",
		planId: best.id,
		label: "Proceed as planned",
		requiresHumanApproval: true,
		executes: false,
		reasons: ["The plan as it stands is eligible and meets the required chance. No change is needed."]
	};
	else decision = {
		kind: "RECOMMEND",
		planId: best.id,
		label: best.label,
		requiresHumanApproval: true,
		executes: false,
		reasons: [input.objective === "least-change" ? "It is the eligible plan that asks the least of the team: no date move first, then fewest changes, then least faster work." : "It is the eligible plan with the highest chance of meeting the original date.", `${ranked.length} of ${plans.length - refused.length} simulated plans are eligible.`]
	};
	if (best && !eligibleJudged.some((item) => item.plan.id === best.id)) throw new Error("Internal check failed: the chosen plan is not eligible.");
	stage("criticality");
	const criticality = analyzeCriticality(graphInput, input.seed, kernel.cache);
	stage("robustness");
	const robustness = runRobustness(input, best, ranked, kernel);
	stage("counterfactual");
	const counterfactual = await runCounterfactual(input, kernel, baseline, criticality);
	stage("information");
	const information = await runInformation(input, plans, judged, criticality);
	const evidence = assessEvidence(input, version);
	const reviewPlans = [.../* @__PURE__ */ new Set([
		baseline.id,
		...best ? [best.id] : [],
		...nearest.map((item) => item.id)
	])].slice(0, 8);
	const reviewOut = {
		digest: review.digest,
		policyIds: review.policies.map((policy) => policy.id),
		plans: reviewPlans.map((id) => {
			const entry = review.plans.find((item) => item.id === id);
			return {
				id,
				eligibility: entry.eligibility,
				facts: entry.facts
			};
		})
	};
	const shown = best ?? baseline;
	const delivery = shown.chancePlan === null && shown.chanceOriginal === null ? null : {
		chanceOriginal: shown.chanceOriginal,
		chancePlan: shown.chancePlan,
		samplingHalfWidth: shown.chancePlan === null ? null : round(samplingHalfWidth(shown.chancePlan)),
		runs: 1e3,
		seed: input.seed,
		basis: best ? `Chance for ${best.id} under the model.` : "Chance for the plan as it stands (no change), under the model."
	};
	const headline = decision.kind === "ABSTAIN" ? `No recommendation: no plan is eligible. As it stands the chance is ${percent(baseline.chancePlan)}${target === null ? "" : ` and ${percent(target)} is required`}.` : decision.kind === "NO_CHANGE" ? `Proceed as planned: ${percent(baseline.chancePlan)} chance${target === null ? "" : ` against ${percent(target)} required`}, evidence confidence ${evidence.level}.` : `Recommended: ${best.label}. ${percent(best.chancePlan)} chance on its date${target === null ? "" : ` (${percent(target)} required)`}${robustness.summary ? `, holds in ${robustness.summary.holds} of ${robustness.summary.scenarios} stress scenarios` : ""}, evidence confidence ${evidence.level}.`;
	const partial = refused.length;
	const result = {
		schema: INTELLIGENCE_SCHEMA,
		algorithmVersion: version,
		state: "complete",
		reason: null,
		inputDigest,
		objective: input.objective,
		headline,
		decision,
		certificate: {
			exhaustive: true,
			poolSize: pool.length,
			maxSetSize: input.maxSetSize,
			plansEvaluated: plans.length - partial,
			plansRefused: partial,
			plansEligible: ranked.length,
			lattice: `Every combination of the ${pool.length} candidate change(s), from none up to ${input.maxSetSize} at a time (${plans.length} plans in all).`,
			optimality: best ? `The chosen plan is the best eligible plan inside this lattice, on these 1,000 seeded draws, by the objective "${input.objective}". Plans outside the lattice, other change sizes, and other draws were not searched, so it is not a proof of global optimality.` : `No plan inside this lattice is eligible on these 1,000 seeded draws. Plans outside the lattice, other change sizes, and other draws were not searched, so this does not show that no recovery exists.`
		},
		delivery,
		evidence,
		baseline: summaryOf(baseline),
		recommended: best ? summaryOf(best) : null,
		eligible: ranked.slice(0, INTEL_LIMITS.resultPlans).map(summaryOf),
		nearest,
		exclusions,
		refused: refused.slice(0, 10).map((plan) => ({
			label: plan.label,
			reason: plan.refused
		})),
		robustness,
		counterfactual,
		information,
		review: reviewOut,
		statements: {
			computed: [
				`${plans.length - partial} plans were simulated on the same 1,000 seeded draws (seed ${input.seed}).`,
				`${robustness.summary ? `${robustness.summary.scenarios} stress scenarios were re-simulated.` : "No stress scenarios were run."}`,
				`${counterfactual.state === "computed" ? `${counterfactual.evaluations} counterfactual changes were simulated.` : "No counterfactual search was needed or possible."}`,
				information.state === "computed" || information.state === "forced-choice" ? `Information value was estimated over ${information.actions.total} alternatives.` : "Information value was not computed."
			],
			verified: [
				"Eligibility was decided by the symbolic policy core, the same rules the policy review uses.",
				"The chosen plan was checked to be eligible before it was named.",
				"A Decision Passport lets a verifier recompute this whole result from its input."
			],
			assumed: [
				"Durations follow a triangular distribution around each estimate.",
				"Dependencies are the Jira Blocks links; no other relation delays work.",
				"A shorter duration, an overlapping link or a later date is a hypothesis the team must confirm.",
				...evidence.assumedOpenIssues ? [`${evidence.assumedOpenIssues} open issue(s) use an assumed or missing duration.`] : []
			],
			notEstablished: [
				"Execution is never authorized here. A person must approve any change.",
				"Real-world feasibility is not proved: the model checks arithmetic on estimates, not whether the work can be done.",
				"Calibration against real past delivery is not established for these chances.",
				"The stress grid is finite. A scenario that was not tested may break the plan."
			]
		}
	};
	stage("digest");
	const resultDigest = await digestOf$1(result);
	stage("end");
	return {
		...result,
		resultDigest
	};
}

// ../../src/solver/spec.ts
/**
* Constraint solver evidence: vocabulary, limits and shapes.
*
* This module imports no solver. The Z3 program lives in the separate z3/ package and runs
* outside the Forge runtime. Everything here is plain TypeScript, so a browser, the command
* line verifier and the tests can all read, rebuild and re-check solver evidence.
*
* Four kinds of statement are kept apart on purpose:
*   - a SOLVER RESULT is what Z3 answered to one exact query text;
*   - a RE-CHECK is an answer that independent code confirmed (a witness evaluated by the
*     reference evaluator, a contradiction found by the production engine too);
*   - a PROOF is a Lean theorem about the model. A solver answer is never a Lean proof;
*   - AUTHORIZATION is decided by the server. A solver answer never grants it.
*/
const SOLVER_SCHEMA = "king-solver-evidence-1";
const ENCODING_VERSION = "king-smt-1";
const SOLVER_LIMITS = {
	/** Largest evidence file a page or the command line will read. */
	bytes: 1048576,
	queries: 1500,
	policyRules: 64,
	pairQueries: 600,
	plans: 50,
	issues: 300,
	edges: 1200,
	decisions: 50,
	eventsPerDecision: 40,
	timeoutMsDefault: 1e4,
	timeoutMsMax: 12e4,
	text: 400
};
const STATUS_CODE = {
	SAT: "S",
	UNSAT: "U",
	UNKNOWN: "?",
	TIMEOUT: "T",
	UNSUPPORTED: "X",
	ERROR: "E"
};
const CODE_STATUS = Object.fromEntries(Object.entries(STATUS_CODE).map(([status, code]) => [code, status]));
/** Facts a person can change by choosing a different plan. Everything else is evidence or a forecast. */
const ADJUSTABLE = [
	"deadlineMoveDays",
	"overtimeDays",
	"changeCount",
	"cost",
	"unconfirmedOverlaps",
	"mandatoryScopeKept"
];
const FORECAST = ["chanceOnPlanDate", "chanceOnOriginalDate"];

// ../../src/solver/smt.ts
/**
* Turns KDPL policies, plan facts, dependency graphs and decision timelines into SMT-LIB text.
*
* The same text is hashed, shown to people, run by Z3 and rebuilt by the checker. Because the
* output depends only on the input and the encoding version, anyone can regenerate every
* query and confirm that the solver was asked what the evidence says it was asked.
*
* The semantics are those of the production symbolic core (src/quant/symbolic.ts), read
* in classical two-valued logic. See MODEL_SEMANTICS in spec.ts for the exact differences.
*/
const kindOf = (fact) => FACTS[fact];
const sortOf = (fact) => kindOf(fact).kind === "flag" ? "Bool" : kindOf(fact).whole ? "Int" : "Real";
/** The shortest decimal that reads back as the same double, written without an exponent. SMT-LIB decimals are exact. */
function decimal(value) {
	if (!Number.isFinite(value)) throw new RangeError("A finite number is expected.");
	const raw = String(Math.abs(value));
	let text = raw;
	const match = /^(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(raw);
	if (match) {
		const [, whole, fraction = "", exponent] = match;
		const digits = whole + fraction;
		const point = whole.length + Number(exponent);
		text = point <= 0 ? `0.${"0".repeat(-point)}${digits}` : point >= digits.length ? digits + "0".repeat(point - digits.length) : `${digits.slice(0, point)}.${digits.slice(point)}`;
	}
	if (!text.includes(".")) text += ".0";
	return value < 0 && Number(text) !== 0 ? `(- ${text})` : text;
}
const real = (value) => decimal(value);
const integer = (value) => value < 0 ? `(- ${Math.abs(value)})` : String(value);
const OP = {
	gte: ">=",
	lte: "<=",
	gt: ">",
	lt: "<",
	eq: "="
};
/** One comparison. Integers are lifted to reals so that a fractional limit keeps its exact meaning. */
function compare$1(item) {
	if (sortOf(item.fact) === "Bool") return item.value ? item.fact : `(not ${item.fact})`;
	const left = sortOf(item.fact) === "Int" ? `(to_real ${item.fact})` : item.fact;
	return `(${OP[item.op]} ${left} ${real(item.value)})`;
}
function cond(condition) {
	if (condition.op === "not") return `(not ${cond(condition.of)})`;
	if (condition.op === "all" || condition.op === "any") return condition.of.length === 1 ? cond(condition.of[0]) : `(${condition.op === "all" ? "and" : "or"} ${condition.of.map(cond).join(" ")})`;
	return compare$1(condition);
}
const walk = (condition, into) => {
	if (condition.op === "not") walk(condition.of, into);
	else if (condition.op === "all" || condition.op === "any") condition.of.forEach((item) => walk(item, into));
	else into.add(condition.fact);
	return into;
};
const factsOfRule = (rule, into = /* @__PURE__ */ new Set()) => {
	if (rule.when) walk(rule.when, into);
	walk(rule.require, into);
	rule.evidence.forEach((name) => into.add(name));
	return into;
};
const factsInFormulas = (rule) => {
	const into = /* @__PURE__ */ new Set();
	if (rule.when) walk(rule.when, into);
	walk(rule.require, into);
	return into;
};
const applies = (rule) => rule.when ? cond(rule.when) : "true";
const met = (rule) => cond(rule.require);
const guarded = (rule) => rule.when ? `(=> ${cond(rule.when)} ${cond(rule.require)})` : cond(rule.require);
const header = (id, title) => `; ${ENCODING_VERSION} ${id}: ${title}\n(set-logic QF_LIRA)\n`;
function declare(facts) {
	const names = [...new Set(facts)].sort();
	const lines = [];
	const vars = [];
	for (const name of names) {
		const sort = sortOf(name);
		vars.push({
			name,
			sort
		});
		lines.push(`(declare-const ${name} ${sort})`);
		if (sort === "Int") lines.push(`(assert (>= ${name} 0))`);
		else if (sort === "Real") lines.push(`(assert (>= ${name} 0.0))`, ...kindOf(name).kind === "share" ? [`(assert (<= ${name} 1.0))`] : []);
	}
	return {
		lines,
		vars
	};
}
function checkQuery(id, family, title, facts, asserts) {
	const { lines, vars } = declare(facts);
	return {
		id,
		family,
		kind: "check",
		title,
		vars,
		script: `${header(id, title)}${[...lines, ...asserts.map((item) => `(assert ${item})`)].join("\n")}\n(check-sat)\n(get-model)\n`
	};
}
function policyQueries(policies) {
	const rules = orderedRules(policies).map(({ rule }) => rule);
	const out = [];
	const all = /* @__PURE__ */ new Set();
	rules.forEach((rule) => factsOfRule(rule, all));
	const label = (index) => rules[index].id;
	{
		const { lines, vars } = declare(all);
		const guards = rules.map((rule, index) => ({
			name: `a${index}`,
			label: rule.id
		}));
		const id = "policy.together";
		const title = "Can any plan satisfy every rule in force, where each rule applies?";
		const body = [
			...lines,
			...guards.map(({ name }) => `(declare-const ${name} Bool)`),
			...rules.map((rule, index) => `(assert (=> a${index} ${guarded(rule)}))`)
		];
		out.push({
			id,
			family: "policy",
			kind: "core",
			title,
			vars,
			guards,
			script: `${header(id, title)}${rules.map((rule, index) => `; a${index} = ${rule.id}`).join("\n")}\n${body.join("\n")}\n(check-sat-assuming (${guards.map(({ name }) => name).join(" ")}))\n(get-model)\n`
		});
	}
	const eligibility = rules.filter((rule) => rule.stage === "eligibility");
	out.push(checkQuery("policy.eligibility", "policy", "Can any plan satisfy every eligibility rule in force?", all, eligibility.map(guarded)));
	rules.forEach((rule, index) => {
		const facts = factsOfRule(rule);
		if (rule.when) out.push(checkQuery(`rule.${index}.applies`, "policy", `Can “${label(index)}” apply to some plan?`, facts, [applies(rule)]));
		out.push(checkQuery(`rule.${index}.met`, "policy", `Can “${label(index)}” be met where it applies?`, facts, [applies(rule), met(rule)]));
	});
	let pairs = 0;
	let capped = false;
	rules.forEach((a, i) => {
		const shared = factsInFormulas(a);
		rules.slice(i + 1).forEach((b, offset) => {
			const j = i + 1 + offset;
			if (![...factsInFormulas(b)].some((fact) => shared.has(fact))) return;
			if (pairs >= SOLVER_LIMITS.pairQueries) {
				if (!capped) {
					capped = true;
					out.push({
						...checkQuery("pair.limit", "policy", "Rule pair questions beyond the bounded budget", [], []),
						unsupported: `More than ${SOLVER_LIMITS.pairQueries / 3} rule pairs share facts. The pairs after the first ${SOLVER_LIMITS.pairQueries / 3} were not asked.`
					});
				}
				return;
			}
			const facts = factsOfRule(b, factsOfRule(a));
			const both = [applies(a), applies(b)];
			out.push(checkQuery(`pair.${i}.${j}.both`, "policy", `Can “${label(i)}” and “${label(j)}” be met together where both apply?`, facts, [
				...both,
				met(a),
				met(b)
			]));
			out.push(checkQuery(`pair.${i}.${j}.first`, "policy", `Can “${label(i)}” be met where both apply?`, facts, [...both, met(a)]));
			out.push(checkQuery(`pair.${i}.${j}.second`, "policy", `Can “${label(j)}” be met where both apply?`, facts, [...both, met(b)]));
			pairs += 3;
		});
	});
	return out;
}
/** A fact the evaluator treats as a known number or flag. Anything else is a free variable here. */
function usableValue(fact, value) {
	const { kind, whole } = kindOf(fact);
	if (kind === "flag") return typeof value === "boolean" ? value : null;
	return typeof value === "number" && Number.isFinite(value) && value >= 0 && (kind !== "share" || value <= 1) && (!whole || Number.isInteger(value)) ? value : null;
}
const pin = (fact, value) => sortOf(fact) === "Bool" ? value ? fact : `(not ${fact})` : sortOf(fact) === "Int" ? `(= ${fact} ${integer(value)})` : `(= ${fact} ${real(value)})`;
function planQueries(policies, plans) {
	const rules = orderedRules(policies).map(({ rule }) => rule).filter((rule) => rule.stage === "eligibility");
	const used = /* @__PURE__ */ new Set();
	rules.forEach((rule) => factsOfRule(rule, used));
	const out = [];
	plans.slice(0, SOLVER_LIMITS.plans).forEach((plan, k) => {
		const known = [...used].flatMap((fact) => {
			const value = usableValue(fact, plan.facts[fact]);
			return value === null ? [] : [[fact, value]];
		});
		const pins = known.map(([fact, value]) => pin(fact, value));
		out.push(checkQuery(`plan.${k}.possible`, "plan", `Is some completion of plan “${plan.id}” eligible?`, used, [...rules.map(guarded), ...pins]));
		out.push(checkQuery(`plan.${k}.necessary`, "plan", `Does every completion of plan “${plan.id}” break an eligibility rule?`, used, [`(not (and true ${rules.map(guarded).join(" ")}))`, ...pins]));
		if (plan.eligibility === "ELIGIBLE") return;
		for (const [suffix, free, title] of [[
			"fixA",
			new Set(ADJUSTABLE),
			"Which fewest decisions would make this plan eligible, holding evidence and forecast as observed?"
		], [
			"fixB",
			/* @__PURE__ */ new Set([...ADJUSTABLE, ...FORECAST]),
			"Which decisions and forecast values would make this plan eligible, holding evidence as observed?"
		]]) {
			const { lines, vars } = declare(used);
			const kept = known.filter(([fact]) => !free.has(fact));
			const softs = known.filter(([fact]) => free.has(fact));
			const distance = softs.filter(([fact]) => sortOf(fact) !== "Bool").map(([fact, value]) => `(ite (>= ${sortOf(fact) === "Int" ? `(to_real ${fact})` : fact} ${real(value)}) (- ${sortOf(fact) === "Int" ? `(to_real ${fact})` : fact} ${real(value)}) (- ${real(value)} ${sortOf(fact) === "Int" ? `(to_real ${fact})` : fact}))`);
			const id = `plan.${k}.${suffix}`;
			const body = [
				...lines,
				...rules.map((rule) => `(assert ${guarded(rule)})`),
				...kept.map(([fact, value]) => `(assert ${pin(fact, value)})`),
				...softs.map(([fact, value]) => `(assert-soft ${pin(fact, value)} :weight 1 :id keep)`),
				...distance.length ? [`(minimize (+ 0.0 ${distance.join(" ")}))`] : []
			];
			out.push({
				id,
				family: "plan",
				kind: "optimize",
				title,
				vars,
				script: `${header(id, title)}${body.join("\n")}\n(check-sat)\n(get-objectives)\n(get-model)\n`
			});
		}
	});
	return out;
}
const safe = (key) => `i${key.replace(/[^A-Za-z0-9]/g, "_")}`;
function scheduleQueries(input) {
	const { issues, edges, durations } = input;
	const out = [];
	const unsupported = issues.length > SOLVER_LIMITS.issues || edges.length > SOLVER_LIMITS.edges ? `The graph has more than ${SOLVER_LIMITS.issues} issues or ${SOLVER_LIMITS.edges} links, beyond the bounded budget.` : issues.some((key) => !durations[key]) ? "Some issues have no duration, so the schedule is not defined." : issues.length === 0 ? "The graph has no issues." : null;
	const names = new Map(issues.map((key) => [key, safe(key)]));
	const distinct = new Set(names.values()).size === issues.length;
	const ask = (id, title, kind, vars, body, tail) => ({
		id,
		family: "schedule",
		kind,
		title,
		vars,
		...unsupported || !distinct ? { unsupported: unsupported ?? "Two issue keys map to one solver name." } : {},
		script: `${header(id, title)}${issues.map((key) => `; ${names.get(key)} = ${key}`).join("\n")}\n${body.join("\n")}\n${tail}`
	});
	const rank = issues.map((key) => names.get(key));
	out.push(ask("schedule.acyclic", "Can the issues be ordered so that every blocker comes first?", "core", rank.map((name) => ({
		name: `r_${name}`,
		sort: "Int"
	})), [...rank.map((name) => `(declare-const r_${name} Int)`), ...edges.map(([p, s], index) => `(declare-const e${index} Bool)\n(assert (=> e${index} (< r_${names.get(p)} r_${names.get(s)})))`)], `(check-sat-assuming (${edges.map((_, index) => `e${index}`).join(" ")}))\n(get-model)\n`));
	out[out.length - 1].guards = edges.map(([p, s], index) => ({
		name: `e${index}`,
		label: `${p} blocks ${s}`
	}));
	for (const variant of [
		"optimistic",
		"mostLikely",
		"pessimistic"
	]) {
		const d = (key) => real(durations[key]?.[variant] ?? 0);
		const base = [
			...rank.map((name) => `(declare-const s_${name} Real)\n(assert (>= s_${name} 0.0))`),
			"(declare-const makespan Real)",
			...edges.map(([p, s]) => `(assert (>= s_${names.get(s)} (+ s_${names.get(p)} ${d(p)})))`),
			...issues.map((key) => `(assert (>= makespan (+ s_${names.get(key)} ${d(key)})))`)
		];
		const vars = [...rank.map((name) => ({
			name: `s_${name}`,
			sort: "Real"
		})), {
			name: "makespan",
			sort: "Real"
		}];
		out.push(ask(`schedule.makespan.${variant}`, `What is the shortest finish time if every duration is its ${variant} value?`, "optimize", vars, [...base, "(minimize makespan)"], "(check-sat)\n(get-objectives)\n(get-model)\n"));
		if (input.remainingDays !== null) out.push(ask(`schedule.deadline.${variant}`, `Can the work finish within ${input.remainingDays} business days if every duration is its ${variant} value?`, "check", vars, [...base, `(assert (<= makespan ${real(input.remainingDays)}))`], "(check-sat)\n(get-model)\n"));
	}
	return out;
}
const APPROVES = /* @__PURE__ */ new Set(["APPROVAL_RECORDED", "PLAN_APPROVAL_RECORDED"]);
const STARTS = /* @__PURE__ */ new Set(["EXECUTION_INTENT"]);
const isApproval = (eventType) => APPROVES.has(eventType);
const isStart = (eventType) => STARTS.has(eventType);
/** Only a decision that waits for approval, or has enough approvals and has not started, can still gain approvals or a start. */
const OPEN = /* @__PURE__ */ new Set(["PENDING_APPROVAL", "APPROVED"]);
const isTerminalStatus = (status) => status === null || !OPEN.has(status);
function lifecycleQueries(decisions) {
	const out = [];
	decisions.slice(0, SOLVER_LIMITS.decisions).forEach((decision, k) => {
		const events = decision.events.slice(0, SOLVER_LIMITS.eventsPerDecision);
		const why = decision.expiresAt === null ? "The expiry is not bound to the ledger, so no time question can be asked." : decision.events.length > SOLVER_LIMITS.eventsPerDecision ? "The decision has too many events for the bounded budget." : events.length === 0 ? "The decision has no events." : void 0;
		const names = events.map((_, index) => `t${index}`);
		const guards = [];
		const body = [
			...names.map((name) => `(declare-const ${name} Int)`),
			...events.map((event, index) => `(assert (= t${index} ${integer(event.at)}))`),
			`(declare-const expiry Int)`,
			`(assert (= expiry ${integer(decision.expiresAt ?? 0)}))`
		];
		events.forEach((event, index) => {
			if (index > 0) {
				guards.push({
					name: `g${guards.length}`,
					label: `event ${events[index - 1].sequence} is not after event ${event.sequence}`
				});
				body.push(`(declare-const g${guards.length - 1} Bool)\n(assert (=> g${guards.length - 1} (<= t${index - 1} t${index})))`);
			}
			if (isApproval(event.eventType) || isStart(event.eventType)) {
				guards.push({
					name: `g${guards.length}`,
					label: `${event.eventType} at event ${event.sequence} is not before the expiry`
				});
				body.push(`(declare-const g${guards.length - 1} Bool)\n(assert (=> g${guards.length - 1} (< t${index} expiry)))`);
			}
		});
		const id = `life.${k}.consistent`;
		const title = `Do the recorded times of decision “${decision.decisionId}” obey the lifecycle rules?`;
		out.push({
			id,
			family: "lifecycle",
			kind: "core",
			title,
			vars: [],
			guards,
			...why ? { unsupported: why } : {},
			script: `${header(id, title)}${body.join("\n")}\n(check-sat-assuming (${guards.map(({ name }) => name).join(" ")}))\n`
		});
		const open = !isTerminalStatus(decision.finalStatus);
		const missing = Math.max(0, (decision.requiredApprovals ?? 0) - events.filter((event) => isApproval(event.eventType)).length);
		const last = events.length ? events[events.length - 1].at : decision.asOf;
		const from = Math.max(last, decision.asOf);
		const steps = Array.from({ length: missing + 1 }, (_, index) => `x${index}`);
		const wid = `life.${k}.window`;
		const wtitle = `Can decision “${decision.decisionId}” still collect ${missing} approval${missing === 1 ? "" : "s"} and start before it expires?`;
		out.push({
			id: wid,
			family: "lifecycle",
			kind: "check",
			title: wtitle,
			vars: steps.map((name) => ({
				name,
				sort: "Int"
			})),
			...why ? { unsupported: why } : decision.requiredApprovals === null ? { unsupported: "The approval count is not bound to the ledger." } : !open ? { unsupported: "The decision is already finished, so no further time is needed." } : {},
			script: `${header(wid, wtitle)}${[
				...steps.map((name) => `(declare-const ${name} Int)`),
				`(assert (>= x0 ${integer(from)}))`,
				...steps.slice(1).map((name, index) => `(assert (>= ${name} x${index}))`),
				`(assert (< ${steps[steps.length - 1]} ${integer(decision.expiresAt ?? 0)}))`
			].join("\n")}\n(check-sat)\n(get-model)\n`
		});
	});
	return out;
}
function planOf(queries) {
	return {
		queries,
		digest: sha256Hex(canonical(queries.map((query) => [
			query.id,
			query.kind,
			query.unsupported ?? null,
			sha256Hex(query.script)
		])))
	};
}
function inputDigest(input) {
	return sha256Hex(canonical(input));
}
function buildQueries(input) {
	const policies = input.policies;
	const queries = [];
	if (input.policyProblems === 0 && policies.length) queries.push(...policyQueries(policies), ...planQueries(policies, input.plans));
	if (input.schedule) queries.push(...scheduleQueries(input.schedule));
	queries.push(...lifecycleQueries(input.lifecycle));
	if (queries.length > SOLVER_LIMITS.queries) throw new RangeError(`More than ${SOLVER_LIMITS.queries} solver questions.`);
	return planOf(queries);
}

// ../../src/solver/exact.ts
/**
* Exact arithmetic and an independent evaluator for the solver's encoding.
*
* Z3 reasons over exact rationals. To check a witness without trusting Z3, this file
* evaluates a rule on rationals held as pairs of BigInts. It shares no code with Z3
* or with the production evaluator, which uses IEEE doubles.
*/
const gcd = (a, b) => b === 0n ? a < 0n ? -a : a : gcd(b, a % b);
const q = (n, d = 1n) => {
	if (d === 0n) throw new RangeError("Division by zero.");
	if (d < 0n) {
		n = -n;
		d = -d;
	}
	const g = gcd(n, d) || 1n;
	return {
		n: n / g,
		d: d / g
	};
};
const cmp = (a, b) => {
	const left = a.n * b.d;
	const right = b.n * a.d;
	return left < right ? -1 : left > right ? 1 : 0;
};
const show = (a) => a.d === 1n ? String(a.n) : `${a.n}/${a.d}`;
/** Reads "3", "-1/2", "0.25" or "(- 0.25)". Anything else is refused, never guessed. */
function parseQ(text) {
	const flat = text.trim();
	const negative = /^\(- (.+)\)$/.exec(flat);
	if (negative) {
		const inner = parseQ(negative[1]);
		return inner && q(-inner.n, inner.d);
	}
	let m = /^(-?\d{1,40})\/(\d{1,40})$/.exec(flat);
	if (m && BigInt(m[2]) !== 0n) return q(BigInt(m[1]), BigInt(m[2]));
	m = /^(-?)(\d{1,40})(?:\.(\d{1,40}))?$/.exec(flat);
	if (!m) return null;
	const fraction = m[3] ?? "";
	const n = BigInt(m[2] + fraction) * (m[1] ? -1n : 1n);
	return q(n, 10n ** BigInt(fraction.length));
}
/** The exact value the encoder gives a double. */
const exactOf = (value) => parseQ(decimal(value));
const compare = (op, a, b) => {
	const c = cmp(a, b);
	return op === "gte" ? c >= 0 : op === "lte" ? c <= 0 : op === "gt" ? c > 0 : op === "lt" ? c < 0 : c === 0;
};
/** Classical truth of a condition on a complete assignment. Null when a fact is missing or ill-typed. */
function holds(condition, facts) {
	if (condition.op === "not") {
		const inner = holds(condition.of, facts);
		return inner === null ? null : !inner;
	}
	if (condition.op === "all" || condition.op === "any") {
		const parts = condition.of.map((item) => holds(item, facts));
		if (parts.includes(null)) return null;
		return condition.op === "all" ? parts.every(Boolean) : parts.some(Boolean);
	}
	const seen = facts[condition.fact];
	const kind = FACTS[condition.fact].kind;
	if (seen === void 0) return null;
	if (kind === "flag") return typeof seen === "boolean" ? condition.value === seen : null;
	if (typeof seen === "boolean" || typeof condition.value !== "number") return null;
	return compare(condition.op, seen, exactOf(condition.value));
}
/** A rule is met on an assignment when it does not apply or its requirement holds. */
function guardedHolds(rule, facts) {
	const applies = rule.when ? holds(rule.when, facts) : true;
	if (applies === null) return null;
	return applies ? holds(rule.require, facts) : true;
}
function appliesTo(rule, facts) {
	return rule.when ? holds(rule.when, facts) : true;
}
/** Reads a model into typed values and checks the domain of every fact. Returns a reason when it is not a valid assignment. */
function readAssignment(model) {
	const facts = {};
	for (const [name, text] of Object.entries(model)) {
		const info = FACTS[name];
		if (!info) continue;
		if (info.kind === "flag") {
			if (text !== "true" && text !== "false") return {
				facts,
				problem: `${name} is not a flag.`
			};
			facts[name] = text === "true";
			continue;
		}
		const value = parseQ(text);
		if (!value) return {
			facts,
			problem: `${name} is not a number.`
		};
		if (value.n < 0n) return {
			facts,
			problem: `${name} is negative.`
		};
		if (info.kind === "share" && cmp(value, q(1n)) > 0) return {
			facts,
			problem: `${name} is above 1.`
		};
		if (info.whole && value.d !== 1n) return {
			facts,
			problem: `${name} is not a whole number.`
		};
		facts[name] = value;
	}
	return {
		facts,
		problem: null
	};
}

// ../../src/solver/findings.ts
/**
* What the answers add up to. The runner and the checker both call deriveFindings, so the
* conclusions in an evidence file are reproducible from its per-query answers alone.
*/
/** Only these answers keep their model. The others are reduced to a status, which keeps evidence small. */
const keepsModel = (query) => query.id === "policy.together" || query.id === "policy.eligibility" || /^(rule|pair)\./.test(query.id) || /^plan\.\d+\.(possible|necessary|fixA|fixB)$/.test(query.id) || /^schedule\.(deadline|makespan)\./.test(query.id) || /^life\.\d+\.window$/.test(query.id);
const keepsCore = (query) => query.kind === "core";
function deriveFindings(input, answers) {
	const get = (id) => answers.status(id) ?? "UNSUPPORTED";
	let policy = null;
	if (input.policyProblems === 0 && input.policies.length) {
		const rules = orderedRules(input.policies).map(({ rule }) => rule);
		const ids = rules.map((rule) => rule.id);
		const impossible = [];
		const neverApplies = [];
		const pairs = [];
		const sound = rules.map((rule, index) => get(`rule.${index}.met`) === "SAT");
		rules.forEach((rule, index) => {
			const reachable = rule.when ? get(`rule.${index}.applies`) : "SAT";
			if (rule.when && reachable === "UNSAT") neverApplies.push(ids[index]);
			if (reachable === "SAT" && get(`rule.${index}.met`) === "UNSAT") impossible.push(ids[index]);
		});
		rules.forEach((_, i) => rules.slice(i + 1).forEach((__, offset) => {
			const j = i + 1 + offset;
			if (answers.status(`pair.${i}.${j}.both`) === void 0 || !sound[i] || !sound[j]) return;
			if (get(`pair.${i}.${j}.both`) === "UNSAT" && get(`pair.${i}.${j}.first`) === "SAT" && get(`pair.${i}.${j}.second`) === "SAT") pairs.push([ids[i], ids[j]]);
		}));
		const core = answers.detail("policy.together")?.core;
		policy = {
			satisfiableTogether: get("policy.together"),
			eligibilityFeasible: get("policy.eligibility"),
			impossible: impossible.sort(),
			neverApplies: neverApplies.sort(),
			pairs: pairs.map((pair) => [...pair].sort()).sort((a, b) => a.join() < b.join() ? -1 : 1),
			cores: get("policy.together") === "UNSAT" && core ? [core.map((position) => ids[position]).sort()] : [],
			pairsComplete: answers.status("pair.limit") === void 0
		};
	}
	const plans = input.plans.slice(0, 50).map((plan, k) => ({
		id: plan.id,
		possible: get(`plan.${k}.possible`),
		necessary: get(`plan.${k}.necessary`),
		fixDecisions: answers.status(`plan.${k}.fixA`) ?? "NOT_ASKED",
		fixForecast: answers.status(`plan.${k}.fixB`) ?? "NOT_ASKED"
	}));
	const variants = [
		"optimistic",
		"mostLikely",
		"pessimistic"
	];
	const schedule = input.schedule ? {
		acyclic: get("schedule.acyclic"),
		makespan: Object.fromEntries(variants.map((variant) => [variant, get(`schedule.makespan.${variant}`) === "SAT" ? answers.detail(`schedule.makespan.${variant}`)?.model?.makespan ?? null : null])),
		deadline: input.schedule.remainingDays === null ? null : Object.fromEntries(variants.map((variant) => [variant, get(`schedule.deadline.${variant}`)]))
	} : null;
	const lifecycle = input.lifecycle.slice(0, 50).map((decision, k) => ({
		decisionId: decision.decisionId,
		consistent: get(`life.${k}.consistent`),
		window: get(`life.${k}.window`)
	}));
	return {
		policy,
		plans,
		schedule,
		lifecycle
	};
}

// ../../src/solver/check.ts
/**
* Checks solver evidence without running a solver.
*
* A reader who holds the evidence and the input it was made from can:
*   1. rebuild every question and compare its digest, so the solver was asked what is claimed;
*   2. derive the findings again from the per-question answers;
*   3. evaluate each witness with exact arithmetic that shares no code with Z3;
*   4. confirm UNSAT answers where the production engine or a plain algorithm reaches the same answer.
* An answer that none of this can confirm is labeled solver-only. It is never dressed up.
*/
const same = (a, b) => canonical(a) === canonical(b);
const HEX = /^[0-9a-f]{64}$/;
function shapeProblem$1(value) {
	const isObject = (item) => !!item && typeof item === "object" && !Array.isArray(item);
	if (!isObject(value)) return "The evidence is not an object.";
	if (value.schema !== "king-solver-evidence-1") return `The schema is not ${SOLVER_SCHEMA}.`;
	if (!isObject(value.solver) || value.solver.name !== "Z3" || typeof value.solver.version !== "string" || value.solver.version.length > 40 || value.solver.runsOutsideForge !== true) return "The solver record is not valid.";
	if (!isObject(value.encoding) || value.encoding.version !== "king-smt-1" || !Number.isInteger(value.encoding.queryCount) || value.encoding.queryCount < 0 || value.encoding.queryCount > SOLVER_LIMITS.queries || !HEX.test(value.encoding.queriesDigest ?? "")) return "The encoding record is not valid.";
	if (typeof value.statuses !== "string" || value.statuses.length !== value.encoding.queryCount || !/^[SU?TXE]*$/.test(value.statuses)) return "The statuses are not valid.";
	if (!HEX.test(value.inputDigest ?? "")) return "The input digest is not valid.";
	if (!isObject(value.details) || Object.keys(value.details).length > SOLVER_LIMITS.queries) return "The details are not valid.";
	for (const [id, detail] of Object.entries(value.details)) {
		if (id.length > 80 || !isObject(detail)) return "A detail record is not valid.";
		if (detail.model !== void 0 && (!isObject(detail.model) || Object.keys(detail.model).length > 800 || Object.values(detail.model).some((item) => typeof item !== "string" || item.length > 90))) return "A model is not valid.";
		if (detail.core !== void 0 && (!Array.isArray(detail.core) || detail.core.length > 1500 || detail.core.some((item) => !Number.isInteger(item)))) return "A core is not valid.";
		if (detail.reason !== void 0 && (typeof detail.reason !== "string" || detail.reason.length > SOLVER_LIMITS.text)) return "A reason is not valid.";
	}
	if (!isObject(value.findings) || !Array.isArray(value.findings.plans) || !Array.isArray(value.findings.lifecycle)) return "The findings are not valid.";
	if (!isObject(value.resources) || !isObject(value.limits) || !isObject(value.statements)) return "The evidence is incomplete.";
	return null;
}
/** Kahn's algorithm. Returns the issues left over once everything with no blocker is peeled off. */
function leftover(issues, edges) {
	const incoming = new Map(issues.map((key) => [key, 0]));
	const next = /* @__PURE__ */ new Map();
	for (const [from, to] of edges) {
		if (!incoming.has(from) || !incoming.has(to)) continue;
		incoming.set(to, incoming.get(to) + 1);
		next.set(from, [...next.get(from) ?? [], to]);
	}
	const ready = issues.filter((key) => incoming.get(key) === 0);
	const done = /* @__PURE__ */ new Set();
	while (ready.length) {
		const key = ready.pop();
		done.add(key);
		for (const to of next.get(key) ?? []) {
			incoming.set(to, incoming.get(to) - 1);
			if (incoming.get(to) === 0) ready.push(to);
		}
	}
	return new Set(issues.filter((key) => !done.has(key)));
}
/** Longest path with exact arithmetic. Null when the graph has a cycle. */
function exactMakespan(issues, edges, length) {
	if (leftover(issues, edges).size) return null;
	const blockers = new Map(issues.map((key) => [key, []]));
	for (const [from, to] of edges) blockers.get(to)?.push(from);
	const finish = /* @__PURE__ */ new Map();
	const visit = (key) => {
		const known = finish.get(key);
		if (known) return known;
		let start = q(0n);
		for (const from of blockers.get(key) ?? []) {
			const done = visit(from);
			if (cmp(done, start) > 0) start = done;
		}
		const out = {
			n: start.n * length(key).d + length(key).n * start.d,
			d: start.d * length(key).d
		};
		const reduced = q(out.n, out.d);
		finish.set(key, reduced);
		return reduced;
	};
	let longest = q(0n);
	for (const key of issues) {
		const done = visit(key);
		if (cmp(done, longest) > 0) longest = done;
	}
	return longest;
}
function checkEvidence(evidence, input) {
	const items = [];
	const claims = [];
	const add = (id, label, state, detail) => items.push({
		id,
		label,
		state,
		detail
	});
	const statuses = Object.fromEntries([
		"SAT",
		"UNSAT",
		"UNKNOWN",
		"TIMEOUT",
		"UNSUPPORTED",
		"ERROR"
	].map((name) => [name, 0]));
	for (const code of evidence.statuses) statuses[CODE_STATUS[code]] += 1;
	add("shape", "Evidence has the expected shape", "PASS", `${evidence.encoding.queryCount} answers from ${evidence.solver.name} ${evidence.solver.version}.`);
	if (!input) {
		add("input", "Input supplied", "NOT_CHECKED", "No input was supplied, so the questions, answers and witnesses were not re-checked.");
		return finish$1(items, claims, statuses);
	}
	if (inputDigest(input) !== evidence.inputDigest) {
		add("input", "Input matches the evidence", "FAIL", "The input does not hash to the digest in the evidence.");
		return finish$1(items, claims, statuses);
	}
	add("input", "Input matches the evidence", "PASS", "The input hashes to the digest in the evidence.");
	let plan;
	try {
		plan = buildQueries(input);
	} catch (error) {
		add("queries", "Questions can be rebuilt", "FAIL", error.message);
		return finish$1(items, claims, statuses);
	}
	if (plan.queries.length !== evidence.encoding.queryCount || plan.digest !== evidence.encoding.queriesDigest) {
		add("queries", "The questions asked are the questions rebuilt from the input", "FAIL", "The rebuilt questions differ from the ones the evidence names.");
		return finish$1(items, claims, statuses);
	}
	add("queries", "The questions asked are the questions rebuilt from the input", "PASS", `${plan.queries.length} questions rebuilt; their digest matches.`);
	const byId = /* @__PURE__ */ new Map();
	plan.queries.forEach((query, index) => byId.set(query.id, {
		query,
		status: CODE_STATUS[evidence.statuses[index]]
	}));
	const mislabeled = plan.queries.filter((query) => !!query.unsupported !== (byId.get(query.id).status === "UNSUPPORTED"));
	add("unsupported", "Unsupported questions are reported as unsupported", mislabeled.length ? "FAIL" : "PASS", mislabeled.length ? `${mislabeled.length} question${mislabeled.length === 1 ? " is" : "s are"} labeled differently from the encoder.` : "Every unsupported question is labeled UNSUPPORTED, and nothing else is.");
	const stray = Object.keys(evidence.details).filter((id) => {
		const entry = byId.get(id);
		return !entry || !!evidence.details[id].model && (!keepsModel(entry.query) || entry.status !== "SAT") || !!evidence.details[id].core && (!keepsCore(entry.query) || entry.status !== "UNSAT");
	});
	add("details", "Details belong to questions that have them", stray.length ? "FAIL" : "PASS", stray.length ? `Unexpected details for ${stray.slice(0, 3).join(", ")}.` : "Every model or core belongs to a question with that answer.");
	const rebuilt = deriveFindings(input, {
		status: (id) => byId.get(id)?.status,
		detail: (id) => evidence.details[id]
	});
	add("findings", "Findings follow from the answers", same(rebuilt, evidence.findings) ? "PASS" : "FAIL", same(rebuilt, evidence.findings) ? "The findings derived again are identical." : "The findings differ from the ones derived from the answers.");
	const policies = input.policies;
	const rules = input.policyProblems === 0 ? orderedRules(policies).map(({ rule }) => rule) : [];
	const witnessProblems = [];
	let witnesses = 0;
	const witness = (id, test) => {
		const entry = byId.get(id);
		const model = evidence.details[id]?.model;
		if (!entry || entry.status !== "SAT") return;
		if (!model) {
			witnessProblems.push(`${id}: no model was kept.`);
			return;
		}
		const { facts, problem } = readAssignment(model);
		witnesses += 1;
		const failed = problem ?? test(facts, model);
		if (failed) witnessProblems.push(`${id}: ${failed}`);
	};
	const allMet = (set) => (facts) => {
		const bad = set.find((rule) => guardedHolds(rule, facts) !== true);
		return bad ? `rule ${bad.id} is not met by the witness.` : null;
	};
	witness("policy.together", allMet(rules));
	witness("policy.eligibility", allMet(rules.filter((rule) => rule.stage === "eligibility")));
	const met = (index) => (facts) => appliesTo(rules[index], facts) === true && holds(rules[index].require, facts) === true;
	const applies = (index) => (facts) => appliesTo(rules[index], facts) === true;
	rules.forEach((rule, index) => {
		witness(`rule.${index}.applies`, (facts) => applies(index)(facts) ? null : `rule ${rule.id} does not apply under the witness.`);
		witness(`rule.${index}.met`, (facts) => met(index)(facts) ? null : `rule ${rule.id} is not met where it applies under the witness.`);
	});
	for (const [id] of byId) {
		const pair = /^pair\.(\d+)\.(\d+)\.(both|first|second)$/.exec(id);
		if (!pair) continue;
		const [i, j] = [Number(pair[1]), Number(pair[2])];
		if (!rules[i] || !rules[j]) {
			witnessProblems.push(`${id}: the pair points outside the rules.`);
			continue;
		}
		witness(id, (facts) => !(applies(i)(facts) && applies(j)(facts)) ? "the rules do not both apply under the witness." : pair[3] === "both" && !(met(i)(facts) && met(j)(facts)) ? "the rules are not both met under the witness." : pair[3] === "first" && !met(i)(facts) ? `rule ${rules[i].id} is not met under the witness.` : pair[3] === "second" && !met(j)(facts) ? `rule ${rules[j].id} is not met under the witness.` : null);
	}
	const eligibility = rules.filter((rule) => rule.stage === "eligibility");
	input.plans.slice(0, SOLVER_LIMITS.plans).forEach((plan_, k) => {
		const pinned = (facts, free) => {
			for (const [fact, raw] of Object.entries(plan_.facts)) {
				if (free.includes(fact)) continue;
				const value = usableValue(fact, raw);
				const seen = facts[fact];
				if (value === null || seen === void 0) continue;
				if (typeof value === "boolean" ? seen !== value : typeof seen === "boolean" || cmp(seen, exactOf(value)) !== 0) return `${fact} differs from the plan.`;
			}
			return null;
		};
		witness(`plan.${k}.possible`, (facts) => allMet(eligibility)(facts) ?? pinned(facts, []));
		witness(`plan.${k}.fixA`, (facts) => allMet(eligibility)(facts) ?? pinned(facts, ADJUSTABLE));
		witness(`plan.${k}.necessary`, (facts) => eligibility.some((rule) => guardedHolds(rule, facts) === false) ? pinned(facts, []) : "every eligibility rule is met under the witness, so it is no counterexample.");
		witness(`plan.${k}.fixB`, (facts) => allMet(eligibility)(facts) ?? pinned(facts, [
			...ADJUSTABLE,
			"chanceOnPlanDate",
			"chanceOnOriginalDate"
		]));
	});
	if (input.schedule) {
		const { issues, edges, durations } = input.schedule;
		for (const variant of [
			"optimistic",
			"mostLikely",
			"pessimistic"
		]) {
			const length = (key) => exactOf(durations[key]?.[variant] ?? 0);
			const optimum = exactMakespan(issues, edges, length);
			const entry = byId.get(`schedule.makespan.${variant}`);
			const model = evidence.details[entry?.query.id ?? ""]?.model;
			if (entry?.status === "SAT" && model && optimum) {
				witnesses += 1;
				const got = parseQ(model.makespan ?? "");
				if (!got || cmp(got, optimum) !== 0) witnessProblems.push(`schedule.makespan.${variant}: ${model.makespan} is not the longest path ${show(optimum)}.`);
			}
			const deadline = byId.get(`schedule.deadline.${variant}`);
			if (deadline && deadline.status !== "UNSUPPORTED" && optimum && input.schedule.remainingDays !== null) {
				const fits = cmp(optimum, exactOf(input.schedule.remainingDays)) <= 0;
				witnesses += 1;
				if (fits !== (deadline.status === "SAT")) witnessProblems.push(`schedule.deadline.${variant}: the solver said ${deadline.status}, the longest path is ${show(optimum)}.`);
			}
		}
	}
	add("witnesses", "Witnesses and optima are re-evaluated with exact arithmetic", witnessProblems.length ? "FAIL" : witnesses ? "PASS" : "NOT_CHECKED", witnessProblems.length ? witnessProblems.slice(0, 3).join(" ") : witnesses ? `${witnesses} witness${witnesses === 1 ? "" : "es"} or optim${witnesses === 1 ? "um" : "a"} confirmed.` : "There was no satisfiable answer to re-evaluate.");
	const unsatProblems = [];
	let confirmed = 0;
	let soloUnsat = 0;
	const engine = rules.length ? findConflicts(rules).conflicts : [];
	if (byId.get("policy.together")?.status === "UNSAT") {
		const core = evidence.details["policy.together"]?.core;
		const ids = core ? core.map((position) => rules[position]?.id) : [];
		if (!core || ids.some((id) => id === void 0)) unsatProblems.push("policy.together: the core is missing or points outside the rules.");
		else if (engine.some((item) => same([...item.ruleIds].sort(), [...ids].sort()))) {
			confirmed += 1;
			claims.push({
				id: "policy.core",
				claim: `The rules ${ids.join(", ")} cannot all be met.`,
				trust: "engine-confirmed",
				detail: "The production contradiction search found the same group."
			});
		} else if (engine.length) {
			confirmed += 1;
			claims.push({
				id: "policy.core",
				claim: `The rules ${ids.join(", ")} cannot all be met.`,
				trust: "engine-confirmed",
				detail: "The production search also found a contradiction, but it names a different group of rules."
			});
		} else {
			soloUnsat += 1;
			claims.push({
				id: "policy.core",
				claim: `The rules ${ids.join(", ")} cannot all be met.`,
				trust: "solver-only",
				detail: "The production contradiction search found no contradiction. Treat this as a disagreement to investigate."
			});
		}
	}
	if (input.schedule) {
		const acyclic = byId.get("schedule.acyclic");
		const stuck = leftover(input.schedule.issues, input.schedule.edges);
		if (acyclic && acyclic.status !== "UNSUPPORTED") {
			if (acyclic.status === "UNSAT" !== stuck.size > 0) unsatProblems.push(`schedule.acyclic: the solver said ${acyclic.status}, a plain topological sort says ${stuck.size ? "cycle" : "no cycle"}.`);
			else if (acyclic.status === "UNSAT") {
				const picked = (evidence.details["schedule.acyclic"]?.core ?? []).map((position) => input.schedule.edges[position]);
				const cyclic = picked.length > 0 && picked.every(Boolean) && leftover(input.schedule.issues, picked).size > 0;
				const minimal = cyclic && picked.every((_, skip) => leftover(input.schedule.issues, picked.filter((__, index) => index !== skip)).size === 0);
				if (!cyclic || !minimal) unsatProblems.push("schedule.acyclic: the core is not a minimal cycle.");
				else confirmed += 1;
			} else confirmed += 1;
		}
	}
	input.lifecycle.slice(0, SOLVER_LIMITS.decisions).forEach((decision, k) => {
		const events = decision.events.slice(0, SOLVER_LIMITS.eventsPerDecision);
		const consistent = byId.get(`life.${k}.consistent`);
		if (consistent && consistent.status !== "UNSUPPORTED" && decision.expiresAt !== null) {
			const broken = events.some((event, index) => index > 0 && events[index - 1].at > event.at || (isApproval(event.eventType) || isStart(event.eventType)) && event.at >= decision.expiresAt);
			if (consistent.status === "UNSAT" !== broken) unsatProblems.push(`life.${k}.consistent: the solver said ${consistent.status}, a direct comparison says ${broken ? "inconsistent" : "consistent"}.`);
			else confirmed += 1;
		}
		const window = byId.get(`life.${k}.window`);
		if (window && window.status !== "UNSUPPORTED" && decision.expiresAt !== null) {
			const last = events.length ? events[events.length - 1].at : decision.asOf;
			const room = Math.max(last, decision.asOf) < decision.expiresAt;
			if (room !== (window.status === "SAT")) unsatProblems.push(`life.${k}.window: the solver said ${window.status}, a direct comparison says ${room ? "room" : "no room"}.`);
			else confirmed += 1;
		}
	});
	add("unsat", "Unsatisfiable answers are cross-checked", unsatProblems.length ? "FAIL" : confirmed ? "PASS" : statuses.UNSAT ? "NOT_CHECKED" : "PASS", unsatProblems.length ? unsatProblems.slice(0, 3).join(" ") : `${confirmed} of ${statuses.UNSAT} unsatisfiable answer${statuses.UNSAT === 1 ? "" : "s"} confirmed by the production engine or a plain algorithm; the other ${Math.max(0, statuses.UNSAT - confirmed)} rest on Z3 alone.`);
	const hasPolicies = input.policyProblems === 0 && input.policies.length > 0;
	const shipped = policies.find((policy) => policy && policy.id === MANDATORY_POLICY.id);
	const intact = hasPolicies && !!shipped && same(shipped, MANDATORY_POLICY);
	add("mandatory", "Mandatory rules are part of every policy question", hasPolicies ? intact ? "PASS" : "FAIL" : "NOT_CHECKED", hasPolicies ? intact ? "The mandatory policy is present and identical to the one that ships." : "The mandatory policy is missing or differs from the one that ships." : "The input holds no policy questions.");
	const planProblems = [];
	input.plans.slice(0, SOLVER_LIMITS.plans).forEach((plan, k) => {
		const row = evidence.findings.plans[k];
		if (!row || row.possible === "UNSUPPORTED") return;
		if (row.possible === "UNSAT" && row.necessary === "UNSAT") planProblems.push(`${plan.id}: no completion is eligible, and every completion is eligible.`);
		const known = {};
		for (const [fact, raw] of Object.entries(plan.facts)) {
			const value = usableValue(fact, raw);
			if (value !== null) known[fact] = typeof value === "boolean" ? value : exactOf(value);
		}
		const names = /* @__PURE__ */ new Set();
		const collect = (c) => {
			if (c.op === "not") collect(c.of);
			else if (c.op === "all" || c.op === "any") c.of.forEach(collect);
			else names.add(c.fact);
		};
		for (const rule of rules.filter((item) => item.stage === "eligibility")) {
			if (rule.when) collect(rule.when);
			collect(rule.require);
		}
		if (![...names].every((name) => name in known)) return;
		const eligible = rules.filter((item) => item.stage === "eligibility").every((rule) => guardedHolds(rule, known) === true);
		if (row.possible === "SAT" !== eligible || row.necessary === "UNSAT" !== eligible) planProblems.push(`${plan.id}: the plan states every fact its rules read and an exact evaluation says ${eligible ? "eligible" : "not eligible"}, which the solver answers do not match.`);
	});
	add("plans", "Plan answers agree with each other and with an exact evaluation", planProblems.length ? "FAIL" : input.plans.length ? "PASS" : "NOT_CHECKED", planProblems.length ? planProblems.slice(0, 3).join(" ") : input.plans.length ? "No plan answer contradicts another or the exact evaluation." : "The input holds no plans.");
	addClaims(claims, evidence, input, rules, engine);
	return finish$1(items, claims, statuses);
}
function addClaims(claims, evidence, input, rules, engine) {
	const f = evidence.findings;
	const has = (ids) => engine.some((item) => same([...item.ruleIds].sort(), [...ids].sort()));
	if (f.policy) {
		claims.push({
			id: "policy.together",
			claim: `Rules in force can be met together: ${f.policy.satisfiableTogether}.`,
			trust: f.policy.satisfiableTogether === "SAT" ? "rechecked" : f.policy.satisfiableTogether === "UNSAT" ? "engine-confirmed" : "not-confirmed",
			detail: f.policy.satisfiableTogether === "SAT" ? "The witness was evaluated with exact arithmetic." : f.policy.satisfiableTogether === "UNSAT" ? "See the contradiction group." : "No claim is made."
		});
		for (const id of f.policy.impossible) claims.push({
			id: `impossible.${id}`,
			claim: `${id} can never be met where it applies.`,
			trust: has([id]) ? "engine-confirmed" : "solver-only",
			detail: has([id]) ? "The production contradiction search reports the same rule." : "Z3 alone reports this. The production search does not."
		});
		for (const pair of f.policy.pairs) claims.push({
			id: `pair.${pair.join("+")}`,
			claim: `${pair.join(" and ")} cannot be met together.`,
			trust: has(pair) ? "engine-confirmed" : "solver-only",
			detail: has(pair) ? "The production contradiction search reports the same pair." : "Z3 alone reports this pair. The production search does not."
		});
	}
	const eligibility = rules.filter((rule) => rule.stage === "eligibility");
	input.plans.slice(0, SOLVER_LIMITS.plans).forEach((plan, k) => {
		if (f.plans[k]?.possible !== "UNSAT") return;
		const known = {};
		for (const [fact, raw] of Object.entries(plan.facts)) {
			const value = usableValue(fact, raw);
			if (value !== null) known[fact] = typeof value === "boolean" ? value : exactOf(value);
		}
		const broken = eligibility.find((rule) => {
			const names = /* @__PURE__ */ new Set();
			const collect = (c) => {
				if (c.op === "not") collect(c.of);
				else if (c.op === "all" || c.op === "any") c.of.forEach(collect);
				else names.add(c.fact);
			};
			if (rule.when) collect(rule.when);
			collect(rule.require);
			return [...names].every((name) => name in known) && guardedHolds(rule, known) === false;
		});
		claims.push({
			id: `plan.${plan.id}`,
			claim: `No completion of plan ${plan.id} is eligible.`,
			trust: broken ? "rechecked" : "solver-only",
			detail: broken ? `Rule ${broken.id} is broken by the plan's own facts, which an exact evaluation confirms.` : "Z3 alone reports this. No single rule is broken by the plan's known facts."
		});
	});
}
function finish$1(items, claims, statuses) {
	const summary = {
		pass: 0,
		fail: 0,
		notChecked: 0
	};
	for (const item of items) summary[item.state === "PASS" ? "pass" : item.state === "FAIL" ? "fail" : "notChecked"] += 1;
	return {
		ok: summary.fail === 0,
		items,
		claims,
		summary,
		statuses
	};
}

// ../../src/pqc/spec.ts
/**
* KING Decision Passport signatures: the format and the rules.
*
* What a signature adds
*   A valid signature shows that someone who holds one private key approved these exact
*   passport bytes. It becomes "trusted signer authenticity" only when the verifier already
*   trusts that key through a trust store it was given. A public key that merely sits inside
*   the passport proves nothing about who signed.
*
* What a signature does NOT add
*   - It is not execution authorization. The server decides live.
*   - It is not a mathematical or Lean proof. Those are checked by their own components.
*   - It does not say the contents are true. It says the signer vouched for them.
*   - It is not a claim of absolute or permanent security. ML-DSA (FIPS 204) is designed to
*     resist known quantum attacks on its lattice assumptions. Those assumptions can fail.
*
* No cryptographic primitive is written here. Signing and verification are done by a pinned
* ML-DSA library that is passed in (`MlDsaEngine`). The passport code stays free of imports so
* that it runs unchanged in the Forge backend, a browser and a terminal.
*/
const SIGNATURE_SCHEMA = "king-passport-signature-1";
const TRUST_STORE_SCHEMA = "king-trust-store-1";
/** Domain separation. A signature made for a passport can never be valid for any other message type. */
const SIGN_DOMAIN = "KING-TEAMGUARD-PASSPORT-SIGNATURE-v1";
const KEY_FINGERPRINT_DOMAIN = "KING-TEAMGUARD-KEY-FINGERPRINT-v1";
/** The FIPS 204 context string. It is a second, separate domain tag inside the algorithm itself. */
const FIPS204_CONTEXT = "king.passport.signature.v1";
const ALGORITHMS = {
	"ML-DSA-44": {
		level: 2,
		publicKeyBytes: 1312,
		signatureBytes: 2420,
		secretKeyBytes: 2560,
		oid: "2.16.840.1.101.3.4.3.17"
	},
	"ML-DSA-65": {
		level: 3,
		publicKeyBytes: 1952,
		signatureBytes: 3309,
		secretKeyBytes: 4032,
		oid: "2.16.840.1.101.3.4.3.18"
	},
	"ML-DSA-87": {
		level: 5,
		publicKeyBytes: 2592,
		signatureBytes: 4627,
		secretKeyBytes: 4896,
		oid: "2.16.840.1.101.3.4.3.19"
	}
};
const isAlgorithm = (value) => typeof value === "string" && Object.prototype.hasOwnProperty.call(ALGORITHMS, value);
const DEFAULT_MINIMUM_ALGORITHM = "ML-DSA-65";
const SIGNATURE_LIMITS = {
	envelopeBytes: 16384,
	trustStoreBytes: 262144,
	keys: 64,
	text: 200,
	ids: 16
};

// ../../src/pqc/payload.ts
/**
* What gets signed, and how keys are named.
*
* The signed statement is rebuilt from the passport by the verifier. The envelope's copy is only compared
* with it, so an envelope cannot claim a statement about content the passport does not have.
*/
const text$1 = (value) => new TextEncoder().encode(value);
const hex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const HEX64$1 = /^[a-f0-9]{64}$/;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function toBase64(bytes) {
	let out = "";
	for (let i = 0; i < bytes.length; i += 3) {
		const n = bytes[i] << 16 | (bytes[i + 1] ?? 0) << 8 | (bytes[i + 2] ?? 0);
		out += ALPHABET[n >> 18 & 63] + ALPHABET[n >> 12 & 63] + (i + 1 < bytes.length ? ALPHABET[n >> 6 & 63] : "=") + (i + 2 < bytes.length ? ALPHABET[n & 63] : "=");
	}
	return out;
}
/** Null unless the text is canonical base64 with the exact padding. Whitespace, URL-safe letters and stray bits are refused. */
function fromBase64(value, maxBytes) {
	if (typeof value !== "string" || value.length % 4 !== 0 || value.length > Math.ceil(maxBytes / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return null;
	const out = [];
	for (let i = 0; i < value.length; i += 4) {
		const chunk = value.slice(i, i + 4);
		const pad = chunk.endsWith("==") ? 2 : chunk.endsWith("=") ? 1 : 0;
		if (pad && i + 4 !== value.length) return null;
		const n = [...chunk].reduce((acc, char) => acc << 6 | (char === "=" ? 0 : ALPHABET.indexOf(char)), 0);
		out.push(n >> 16 & 255);
		if (pad < 2) out.push(n >> 8 & 255);
		if (pad < 1) out.push(n & 255);
	}
	const bytes = Uint8Array.from(out);
	return bytes.length <= maxBytes && toBase64(bytes) === value ? bytes : null;
}
/** The name of a key: SHA-256 over a domain tag, the algorithm name and the public key. The same key under another algorithm has another name. */
function keyFingerprint(algorithm, publicKey) {
	const head = text$1(`${KEY_FINGERPRINT_DOMAIN}\0${algorithm}\0`);
	const all = new Uint8Array(head.length + publicKey.length);
	all.set(head);
	all.set(publicKey, head.length);
	return hex(sha256Bytes(all));
}
/** A passport without its signature. This is what the root digest and the signature both describe. */
function withoutSignature(passport) {
	const { signature: _ignored, ...rest } = passport;
	return rest;
}
const asString = (value, fallback = "") => typeof value === "string" ? value : fallback;
const isRecord$3 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
/**
* The statement for one passport and one key. It names the passport's digests, the audit head, the tenant, every version
* the generator recorded, and the key. Each section digest covers its section, including mathematical receipts, policy
* traces, formal evidence, temporal results and solver evidence.
*/
function buildStatement(passport, algorithm, fingerprint, signedAt) {
	const body = withoutSignature(passport);
	const sections = isRecord$3(body.sections) ? body.sections : {};
	const digests = isRecord$3(body.digests) ? body.digests : {};
	const generator = isRecord$3(body.generator) ? body.generator : {};
	const solver = isRecord$3(sections.solver?.evidence) ? sections.solver.evidence : null;
	const audit = isRecord$3(sections.audit) ? sections.audit : null;
	const versions = {};
	for (const key of Object.keys(generator).sort()) versions[key] = asString(generator[key]);
	return {
		domain: SIGN_DOMAIN,
		signatureSchema: SIGNATURE_SCHEMA,
		passport: {
			schema: asString(body.schema),
			version: asString(generator.passportVersion),
			canonicalization: asString(digests.canonicalization, CANONICAL_ID),
			createdAt: asString(body.createdAt),
			tenantId: audit && typeof audit.tenantId === "string" ? audit.tenantId : null,
			auditHead: audit && isRecord$3(audit.head) ? {
				sequence: Number(audit.head.sequence),
				headHash: asString(audit.head.headHash)
			} : null,
			root: asString(digests.root),
			passportDigest: hex(sha256Bytes(text$1(canonical(body)))),
			sectionDigests: isRecord$3(digests.sections) ? Object.fromEntries(Object.keys(digests.sections).sort().map((key) => [key, asString(digests.sections[key])])) : {},
			sectionsPresent: Object.keys(sections).sort()
		},
		versions,
		solverEvidence: solver ? {
			schema: asString(solver.schema),
			encoding: asString(solver.encoding?.version),
			queriesDigest: asString(solver.encoding?.queriesDigest),
			inputDigest: asString(solver.inputDigest)
		} : null,
		key: {
			algorithm,
			fingerprint
		},
		signedAt
	};
}
/** The exact bytes handed to ML-DSA: a domain tag, a zero byte, then the canonical statement. */
const signedMessage = (statement) => text$1(`${SIGN_DOMAIN}\0${canonical(statement)}`);
const fipsContext = () => text$1(FIPS204_CONTEXT);

// ../../src/pqc/verify.ts
/**
* Checks the signature envelope of a passport. It answers three separate questions and never merges them:
*   1. Is the signature valid for this exact passport and this exact key?       (cryptographic validity)
*   2. Does the verifier trust that key, for this tenant, at this time?        (signer authenticity)
*   3. Is the passport's content right?   Not this function's business: the other components check that.
* A valid signature from a key that is not in the trust store is reported as "key not trusted". It is never promoted.
*/
const isRecord$2 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const ENVELOPE_FIELDS = [
	"schema",
	"algorithm",
	"keyId",
	"publicKey",
	"statement",
	"signature"
];
function checkSignature(passport, engine, store, policy = {}) {
	const result = {
		trust: "REJECTED",
		cryptographicallyValid: false,
		problems: [],
		notes: [],
		signer: null
	};
	const reject = (code, explanation) => {
		result.problems.push({
			code,
			explanation
		});
		result.trust = "REJECTED";
		return result;
	};
	const envelope = passport.signature;
	if (envelope === void 0) return reject("SIGNATURE_REQUIRED", "The passport carries no signature, and this verifier was told to require one. A signature may have been removed.");
	if (!isRecord$2(envelope)) return reject("SIGNATURE_MALFORMED", "The signature field is not an object.");
	for (const key of Object.keys(envelope)) if (!ENVELOPE_FIELDS.includes(key)) return reject("SIGNATURE_MALFORMED", `The signature has an unexpected field "${key.slice(0, 40)}".`);
	if (envelope.schema !== "king-passport-signature-1") return reject("SIGNATURE_SCHEMA", `The signature schema is not ${SIGNATURE_SCHEMA}.`);
	let size = 0;
	try {
		size = new TextEncoder().encode(JSON.stringify(envelope)).length;
	} catch {
		return reject("SIGNATURE_MALFORMED", "The signature cannot be read.");
	}
	if (size > SIGNATURE_LIMITS.envelopeBytes) return reject("SIGNATURE_TOO_LARGE", `The signature is ${size} bytes. The limit is ${SIGNATURE_LIMITS.envelopeBytes}.`);
	if (!isAlgorithm(envelope.algorithm)) return reject("ALGORITHM_UNSUPPORTED", `The algorithm "${String(envelope.algorithm).slice(0, 40)}" is not supported. This verifier accepts ${Object.keys(ALGORITHMS).join(", ")}.`);
	const algorithm = envelope.algorithm;
	const spec = ALGORITHMS[algorithm];
	const minimum = policy.minimumAlgorithm ?? "ML-DSA-65";
	if (spec.level < ALGORITHMS[minimum].level) return reject("ALGORITHM_BELOW_POLICY", `${algorithm} is below the minimum this verifier accepts (${minimum}). A signature cannot lower the bar.`);
	const publicKey = fromBase64(envelope.publicKey, spec.publicKeyBytes);
	const signature = fromBase64(envelope.signature, spec.signatureBytes);
	if (!publicKey || publicKey.length !== spec.publicKeyBytes) return reject("KEY_MALFORMED", `The public key is not a ${algorithm} key (${spec.publicKeyBytes} bytes in canonical base64).`);
	if (!signature || signature.length !== spec.signatureBytes) return reject("SIGNATURE_LENGTH", `The signature is not ${spec.signatureBytes} bytes for ${algorithm}.`);
	const fingerprint = keyFingerprint(algorithm, publicKey);
	if (typeof envelope.keyId !== "string" || !HEX64$1.test(envelope.keyId) || envelope.keyId !== fingerprint) return reject("KEY_ID_MISMATCH", "The key id is not the fingerprint of the included public key.");
	const statementIn = envelope.statement;
	if (!isRecord$2(statementIn) || typeof statementIn.signedAt !== "string" || !Number.isFinite(Date.parse(statementIn.signedAt))) return reject("STATEMENT_MALFORMED", "The signed statement has no readable signing time.");
	const rebuilt = buildStatement(passport, algorithm, fingerprint, statementIn.signedAt);
	let same = false;
	try {
		same = canonical(rebuilt) === canonical(statementIn);
	} catch {
		same = false;
	}
	if (!same) return reject("STATEMENT_DIFFERS", "The signed statement does not describe this passport and this key. The passport, its digests, its versions or the key were changed after signing.");
	if (!engine) {
		result.trust = "NOT_CHECKED";
		result.notes.push("This environment has no ML-DSA library, so the signature was not checked.");
		return result;
	}
	let valid = false;
	try {
		valid = engine.verify(algorithm, publicKey, signedMessage(rebuilt), signature, fipsContext());
	} catch {
		valid = false;
	}
	if (!valid) return reject("SIGNATURE_INVALID", `The ${algorithm} signature does not verify for this passport. It was altered, or the signature was not made by the holder of this key.`);
	result.cryptographicallyValid = true;
	result.signer = {
		algorithm,
		fingerprint,
		label: null,
		signedAt: rebuilt.signedAt,
		status: null
	};
	const now = policy.now ?? null;
	const signedAt = Date.parse(rebuilt.signedAt);
	if (signedAt < Date.parse(rebuilt.passport.createdAt)) return reject("SIGNED_BEFORE_CREATED", "The signature claims a time before the passport was made.");
	if (now && signedAt > Date.parse(now) + 3e5) return reject("SIGNED_IN_FUTURE", "The signature claims a time later than this verifier's clock.");
	result.notes.push(`Signing time ${rebuilt.signedAt} is claimed by the signer. Nobody certifies it.`);
	const entry = store?.keys.find((item) => item.keyId === fingerprint) ?? null;
	if (!entry) {
		result.trust = "KEY_NOT_TRUSTED";
		result.notes.push(store ? "The key is not in the trust store, so the signer is not established." : "No trust store was given, so the signer is not established.");
		return result;
	}
	result.signer.label = entry.label;
	result.signer.status = entry.status;
	if (entry.algorithm !== algorithm) return reject("ALGORITHM_DOWNGRADE", `The trust store pins this key to ${entry.algorithm}, but the signature names ${algorithm}.`);
	if (entry.publicKey !== envelope.publicKey) return reject("KEY_SUBSTITUTED", "The public key in the passport is not the one in the trust store under this key id.");
	if (entry.status === "REVOKED") return reject("KEY_REVOKED", `This key was revoked${entry.revokedAt ? ` at ${entry.revokedAt}` : ""}${entry.reason ? ` (${entry.reason})` : ""}. Every signature by it is rejected, whatever time it claims.`);
	if (entry.status === "RETIRED") {
		if (!entry.retiredAt || signedAt > Date.parse(entry.retiredAt)) return reject("KEY_RETIRED", `This key was retired at ${entry.retiredAt ?? "an unknown time"}. A signature claimed after that is not accepted.`);
		result.notes.push(`The key is retired${entry.successor ? ` (successor ${entry.successor.slice(0, 12)}…)` : ""}. This signature claims a time before the retirement.`);
	}
	if (entry.notBefore && signedAt < Date.parse(entry.notBefore)) return reject("KEY_NOT_YET_VALID", `The key was not valid before ${entry.notBefore}.`);
	if (entry.notAfter && signedAt > Date.parse(entry.notAfter)) return reject("KEY_EXPIRED", `The key was not valid after ${entry.notAfter}.`);
	if (now && entry.notAfter && Date.parse(now) > Date.parse(entry.notAfter) && entry.status === "ACTIVE") result.notes.push("The key's validity period has ended by this verifier's clock.");
	const tenant = rebuilt.passport.tenantId;
	if (policy.expectedTenant !== void 0 && tenant !== policy.expectedTenant) return reject("TENANT_MISMATCH", `The passport is for tenant ${tenant === null ? "(none recorded)" : tenant.slice(0, 40)}, not the expected ${policy.expectedTenant.slice(0, 40)}.`);
	if (tenant === null) return reject("TENANT_UNBOUND", "The passport records no tenant, so a key bound to tenants cannot be matched to it.");
	if (!entry.tenantIds.includes(tenant)) return reject("KEY_NOT_FOR_TENANT", `This key is not authorized to sign for tenant ${tenant.slice(0, 40)}.`);
	result.trust = "TRUSTED";
	result.notes.push("The key is in the trust store, for this tenant, and valid for the claimed time. That establishes the signer only as far as the store itself is trusted.");
	return result;
}

// ../../src/passport/verify.ts
/**
* The passport verifier. It runs outside Jira and Forge, with no network.
*
* It answers one question at a time and keeps the answers apart:
*   - Which calculations were recomputed, and did they match?
*   - Is the evidence intact (digests, hash chain)?
*   - Which formal proofs are only referenced, not re-checked here?
*   - What is missing?
*   - Authenticity: never established. A passport is unsigned.
*   - Execution authorization: never established. A passport records history.
*
* Independent paths (where there are two ways to get the same answer, both are used):
*   - Digests: the passport's own canonical JSON and SHA-256 (no node:crypto), compared
*     with the hashes the app wrote.
*   - Policy rules: the production evaluator and the reference evaluator that the test
*     suite uses (symbolic.reference), plus a second reading of the KDPL source.
*   - Not independent: Monte Carlo and critical path. They are recomputed by the same
*     engine that made them. That catches changed input and results, not an engine flaw.
*
* It never trusts a field because the file says it is true. A theorem list is compared
* with the manifest that was bundled with the verifier, and it is still reported as
* referenced unless the Lean kernel was actually replayed on this machine.
*/
const HASH = /^[a-f0-9]{64}$/;
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const sameValue = (a, b) => {
	try {
		return canonical(a) === canonical(b);
	} catch {
		return false;
	}
};
const component = (id, title) => ({
	id,
	title,
	status: "NOT_VERIFIED",
	basis: "none",
	checked: [],
	problems: [],
	notes: []
});
const fail = (c, code, explanation) => {
	c.problems.push({
		code,
		explanation
	});
	c.status = "FAILED";
};
const SECTION_NAMES = [
	"mathematics",
	"recovery",
	"policy",
	"formal",
	"temporal",
	"audit",
	"authorization",
	"solver",
	"intelligence"
];
const TOP_KEYS = [
	"schema",
	"createdAt",
	"generator",
	"authenticity",
	"sections",
	"limitations",
	"digests",
	"signature"
];
const GENESIS = "0".repeat(64);
/** Reads text that claims to be a passport. The size limit is checked before anything is parsed. */
async function verifyPassportText(text, options = {}) {
	const bytes = new TextEncoder().encode(text).length;
	if (bytes > PASSPORT_LIMITS.bytes) return rejected(`The file is ${bytes} bytes. The limit is ${PASSPORT_LIMITS.bytes}.`, "TOO_LARGE");
	let value;
	try {
		value = JSON.parse(text);
	} catch {
		return rejected("The file is not valid JSON.", "NOT_JSON");
	}
	return verifyPassport(value, options);
}
function rejected(explanation, code) {
	const structure = component("structure", "File structure");
	fail(structure, code, explanation);
	return finish([structure], null, null, options0, null);
}
const options0 = {};
async function verifyPassport(value, options = {}) {
	const components = [];
	const structure = component("structure", "File structure");
	components.push(structure);
	if (!isObject(value)) {
		fail(structure, "NOT_AN_OBJECT", "A passport is a JSON object.");
		return finish(components, null, null, options, null);
	}
	const passport = value;
	if (passport.schema !== "king-passport-1") {
		fail(structure, "UNKNOWN_SCHEMA", `The schema is "${String(passport.schema)}". This verifier reads ${PASSPORT_SCHEMA}.`);
		return finish(components, null, null, options, null);
	}
	for (const key of Object.keys(passport)) if (!TOP_KEYS.includes(key)) fail(structure, "UNEXPECTED_FIELD", `The field "${key.slice(0, 40)}" is not part of the format.`);
	if (!isObject(passport.sections)) {
		fail(structure, "NO_SECTIONS", "The file has no sections object.");
		return finish(components, null, null, options, null);
	}
	for (const key of Object.keys(passport.sections)) if (!SECTION_NAMES.includes(key)) fail(structure, "UNEXPECTED_SECTION", `The section "${key.slice(0, 40)}" is not part of the format.`);
	const sections = passport.sections;
	const bounds = [
		[
			"audit events",
			sections.audit?.events,
			PASSPORT_LIMITS.events
		],
		[
			"decision records",
			sections.audit?.records,
			PASSPORT_LIMITS.records
		],
		[
			"policy plans",
			sections.policy?.plans,
			PASSPORT_LIMITS.plans
		],
		[
			"policies",
			sections.policy?.policies,
			PASSPORT_LIMITS.policies
		],
		[
			"candidates",
			sections.recovery?.candidates,
			PASSPORT_LIMITS.plans
		]
	];
	for (const [label, list, max] of bounds) if (list !== void 0 && (!Array.isArray(list) || list.length > max)) fail(structure, "BOUND_EXCEEDED", `The ${label} are not a list of at most ${max}.`);
	if (typeof sections.policy?.kdplSource === "string" && sections.policy.kdplSource.length > PASSPORT_LIMITS.kdplCharacters) fail(structure, "BOUND_EXCEEDED", "The policy text is longer than the limit.");
	if (typeof passport.createdAt !== "string" || !Number.isFinite(Date.parse(passport.createdAt))) fail(structure, "BAD_TIME", "createdAt is not a readable time.");
	if (passport.authenticity?.signed !== false) fail(structure, "SIGNATURE_CLAIM", "The file claims to be signed. This format has no signatures, so the claim cannot be honored.");
	if (structure.problems.length) return finish(components, null, passport.createdAt ?? null, options, null);
	structure.checked.push("The schema, the field names, the section names and the size bounds are as expected.");
	structure.status = "VERIFIED";
	structure.basis = "recomputed";
	if (options.maxAgeHours !== void 0 && options.now) {
		const age = (Date.parse(options.now) - Date.parse(passport.createdAt)) / 36e5;
		if (Number.isFinite(age) && age < -.0833) fail(structure, "FROM_THE_FUTURE", "The passport says it was made later than the time used for this check, by more than five minutes. Either a clock is wrong or the file was made up.");
		else if (!Number.isFinite(age) || age > options.maxAgeHours) fail(structure, "STALE", `The passport is older than the ${options.maxAgeHours} hours allowed. An old passport shows history up to its own time, not the present.`);
		else structure.checked.push(`The passport is ${Math.max(0, Math.round(age))} hours old, within the ${options.maxAgeHours} allowed.`);
	}
	components.push(checkDigests(withoutSignature(passport), options));
	const root = HASH.test(passport.digests?.root ?? "") ? passport.digests.root : null;
	let events = [];
	let records = [];
	let auditSequence = null;
	let signature;
	try {
		components.push(await checkMathematics(sections.mathematics));
		components.push(checkForecast(sections.mathematics, components[components.length - 1]));
		components.push(checkPolicy(sections.policy, options));
		components.push(checkRecovery(sections.recovery, sections.policy));
		components.push(checkFormal(sections.formal, options));
		const audit = checkAudit(sections.audit, options);
		components.push(audit.component);
		events = audit.events;
		records = audit.records;
		auditSequence = audit.sequence;
		components.push(checkTemporal(sections.temporal, sections.audit, events, records, audit.component, options));
		components.push(checkApprovals(sections.authorization, sections.audit, events, records, audit.component));
		if (sections.solver !== void 0) components.push(checkSolver(sections.solver, sections, events, records));
		if (sections.intelligence !== void 0) components.push(await checkIntelligence(sections.intelligence, sections));
		if (passport.signature !== void 0 || options.signature?.policy?.requireSignature) {
			const checked = checkSignatureComponent(passport, options);
			components.push(checked.component);
			signature = checked.result;
		}
	} catch (error) {
		const crash = component("structure", "Internal check");
		fail(crash, error instanceof CanonicalError ? "UNREADABLE_VALUE" : "CHECK_ABORTED", error instanceof CanonicalError ? `A value cannot be written in canonical form: ${error.message}` : "A check stopped because the content is malformed. Nothing is concluded from it.");
		components.push(crash);
	}
	return finish(components, root, passport.createdAt, options, auditSequence, passport, signature);
}
function checkDigests(passport, options) {
	const c = component("digests", "Digests");
	c.basis = "independent SHA-256 and canonical JSON";
	const d = passport.digests;
	if (!isObject(d) || d.algorithm !== "sha256" || d.canonicalization !== "king-canonical-json-1" || !isObject(d.sections) || !HASH.test(d.root ?? "")) {
		fail(c, "BAD_DIGEST_BLOCK", "The digest block is missing or not in the form this verifier reads.");
		return c;
	}
	try {
		const present = Object.keys(passport.sections);
		for (const name of present) {
			const actual = digestOfValue(passport.sections[name]);
			if (d.sections[name] !== actual) fail(c, "SECTION_DIGEST_DIFFERS", `The "${name}" section does not match its recorded digest. It was changed after the passport was made.`);
			else c.checked.push(`The "${name}" section matches its digest.`);
		}
		for (const name of Object.keys(d.sections)) if (!present.includes(name)) fail(c, "DIGEST_FOR_ABSENT_SECTION", `A digest is listed for "${name}", but that section is not in the file.`);
		const { digests: _omit, ...rest } = passport;
		if (digestOfValue({
			...rest,
			digests: {
				algorithm: d.algorithm,
				canonicalization: d.canonicalization,
				sections: d.sections
			}
		}) !== d.root) fail(c, "ROOT_DIGEST_DIFFERS", "The root digest does not match the content. Something outside the sections (the header, the limits or the generator) was changed, or the file was assembled by hand.");
		else c.checked.push("The root digest matches the whole file.");
	} catch (error) {
		fail(c, "UNREADABLE_VALUE", error instanceof CanonicalError ? error.message : "The content cannot be digested.");
	}
	if (options.expectRoot) {
		if (options.expectRoot.toLowerCase() === d.root) c.notes.push("The root digest equals the digest you supplied. If you obtained that digest from a source you trust, the file is the one that source meant.");
		else fail(c, "PINNED_ROOT_DIFFERS", "The root digest is not the digest you supplied. This is not the file you expected.");
	}
	if (!c.problems.length) {
		c.status = "INTEGRITY_ONLY";
		c.notes.push("A matching digest shows the file is unchanged. Nobody signed it, so it does not show who made it.");
	}
	return c;
}
async function checkMathematics(section) {
	const c = component("mathematics", "Mathematical receipt");
	c.basis = "recomputed (CPM and Monte Carlo by the same engine; hashes independently)";
	if (!section) {
		c.status = "MISSING";
		c.notes.push("The passport has no mathematical section.");
		return c;
	}
	const receipt = section.receipt;
	const issueCount = Array.isArray(receipt?.normalizedInput?.issueKeys) ? receipt.normalizedInput.issueKeys.length : 0;
	const result = await verifyMathReceipt(receipt, {
		state: "complete",
		issueCount,
		pageCount: 1,
		warning: null
	});
	if (result.status === "verified") {
		c.checked.push("The receipt was recomputed from its inputs and gave the same results and hashes.");
		c.status = "VERIFIED";
	} else if (result.status === "tampered") fail(c, "RECEIPT_TAMPERED", `The receipt does not recompute: ${result.reason}`);
	else if (result.status === "invalid") fail(c, "RECEIPT_MALFORMED", result.reason);
	else {
		c.status = "NOT_VERIFIED";
		c.problems.push({
			code: "RECEIPT_UNSUPPORTED",
			explanation: result.reason
		});
	}
	if (c.status === "VERIFIED") {
		const input = receipt.normalizedInput;
		const lexical = (a, b) => a < b ? -1 : a > b ? 1 : 0;
		const graph = sha256Hex(canonical({
			issueKeys: [...input.issueKeys].sort(),
			dependencies: [...input.dependencies].sort((a, b) => lexical(canonical(a), canonical(b)))
		}));
		const math = sha256Hex(canonical({
			schemaVersion: receipt.schemaVersion,
			algorithmVersion: receipt.engineVersion,
			normalizedInput: input,
			graphSnapshotSha256: graph,
			result: receipt.result
		}));
		if (graph !== receipt.graphSnapshotSha256 || math !== receipt.mathematicalResultHash) fail(c, "INDEPENDENT_HASH_DIFFERS", "The engine accepted the receipt, but the independent hash path gives a different digest.");
		else c.checked.push("The graph hash and the result hash also match when computed again with the passport's own canonical JSON and SHA-256.");
	}
	if (!Array.isArray(section.assumptions)) fail(c, "ASSUMPTIONS_MISSING", "The assumptions are not a list.");
	c.notes.push("A verified receipt shows the numbers follow from the inputs. It does not show the inputs came from Jira, and it says nothing about real-world accuracy.");
	return c;
}
function checkForecast(section, math) {
	const c = component("forecast", "Forecast claims");
	c.basis = "derived from the verified receipt";
	if (!section) {
		c.status = "MISSING";
		return c;
	}
	if (math.status !== "VERIFIED") {
		c.status = "NOT_VERIFIED";
		c.problems.push({
			code: "RECEIPT_NOT_VERIFIED",
			explanation: "The forecast cannot be checked because the receipt did not verify."
		});
		return c;
	}
	const expected = forecastOf(section.receipt);
	const claimed = section.forecast ?? {};
	for (const key of Object.keys(expected)) if (!Object.is(expected[key], claimed[key]) && expected[key] !== claimed[key]) fail(c, "FORECAST_DIFFERS", `The forecast says ${key} is ${JSON.stringify(claimed[key])}, but the receipt gives ${JSON.stringify(expected[key])}.`);
	if (!c.problems.length) {
		c.status = "VERIFIED";
		c.checked.push("Every forecast value equals the value in the verified receipt.");
	}
	return c;
}
function checkPolicy(section, options) {
	const c = component("policy", "Policy and symbolic trace");
	c.basis = "recomputed, with a reference evaluator as a second path";
	if (!section) {
		c.status = "MISSING";
		c.notes.push("The passport has no policy section.");
		return c;
	}
	const policies = section.policies;
	const plans = section.plans;
	if (!Array.isArray(policies) || !Array.isArray(plans) || !isObject(section.report) || !Array.isArray(section.problems)) {
		fail(c, "POLICY_MALFORMED", "The policy section is not in the expected form.");
		return c;
	}
	if (!sameValue(policies[0], MANDATORY_POLICY)) fail(c, "MANDATORY_RULES_SUBSTITUTED", "The mandatory rules in the file are not the mandatory rules of this verifier. They were replaced or edited.");
	if (section.kdplSource !== null && section.kdplSource !== void 0) {
		const compiled = compileKdpl(section.kdplSource);
		if (!compiled.ok) fail(c, "KDPL_DOES_NOT_COMPILE", "The policy text does not compile.");
		else {
			if (compiled.canonical !== section.kdplCanonical) fail(c, "KDPL_CANONICAL_DIFFERS", "The policy text compiles to a different canonical form than the one recorded.");
			else if (sha256Hex(compiled.canonical) !== section.kdplDigest) fail(c, "KDPL_DIGEST_DIFFERS", "The recorded policy digest is not the digest of the canonical policy.");
			else c.checked.push("The policy text compiles to the recorded canonical form and digest.");
			if (!policies.some((policy) => sameValue(policy, compiled.policy))) fail(c, "KDPL_NOT_IN_FORCE", "The compiled policy is not among the policies that were applied.");
		}
	}
	if (options.expectPolicyDigest) {
		if (section.kdplDigest !== options.expectPolicyDigest.toLowerCase()) fail(c, "POLICY_NOT_EXPECTED", "The policy text in the file is not the policy you expected. The digests differ.");
		else c.checked.push("The policy text is the one whose digest you supplied.");
	}
	const limits = policies.find((policy) => policy?.id === "limits.search") ?? null;
	const others = policies.filter((policy, index) => index > 0 && policy?.id !== "limits.search");
	const rules = enforceRules(limits, others);
	if (!sameValue(rules.policies, policies)) fail(c, "RULES_DIFFER", "The rules in force, rebuilt from the listed policies, differ from the rules the file reports.");
	if (!sameValue(rules.problems, section.problems) || !sameValue(rules.report, section.report)) fail(c, "RULE_REPORT_DIFFERS", "The policy problems or the conflict report differ from what the rules produce.");
	const inForce = sha256Hex(canonical({
		algorithmVersion: section.algorithmVersion,
		...rules
	}));
	if (section.algorithmVersion !== "king-symbolic.1.0.0") c.notes.push(`The policy was evaluated by ${String(section.algorithmVersion)}; this verifier implements ${SYMBOLIC_VERSION}.`);
	const clashing = new Set(rules.report.conflicts.flatMap((item) => item.ruleIds));
	const seen = /* @__PURE__ */ new Set();
	let compared = 0;
	for (const plan of plans) {
		if (!isObject(plan) || typeof plan.id !== "string" || seen.has(plan.id) || !isObject(plan.facts)) {
			fail(c, "PLAN_MALFORMED", "A plan entry is malformed or repeated.");
			continue;
		}
		seen.add(plan.id);
		const evaluation = evaluateFacts(rules, plan.facts);
		const claimed = {
			outcome: plan.outcome,
			eligibility: plan.eligibility,
			withheldBy: plan.withheldBy,
			authorization: plan.authorization,
			trace: plan.trace
		};
		if (!sameValue(evaluation, claimed)) {
			fail(c, "TRACE_DIFFERS", `Plan ${plan.id.slice(0, 40)}: the policy trace in the file is not what the rules give for these facts.`);
			continue;
		}
		if (sha256Hex(canonical({
			rules: inForce,
			id: plan.id,
			facts: plan.facts,
			...evaluation
		})) !== plan.digest) fail(c, "PLAN_DIGEST_DIFFERS", `Plan ${plan.id.slice(0, 40)}: the recorded plan digest is not the digest of its facts and trace.`);
		for (const [index, row] of evaluation.trace.entries()) {
			if (!row.applies || clashing.has(row.ruleId)) continue;
			const rule = policies.flatMap((policy) => policy.rules).find((candidate) => candidate.id === row.ruleId);
			const reference = rule ? referenceOutcome(rule, plan.facts) : void 0;
			if (rule && reference !== void 0 && reference !== row.outcome && !(reference === null && row.outcome === null)) fail(c, "REFERENCE_DISAGREES", `Rule ${row.ruleId} for plan ${plan.id.slice(0, 40)}: the reference evaluator says ${String(reference)} and the main evaluator says ${String(row.outcome)} (row ${index + 1}).`);
		}
		if (typeof section.kdplSource === "string" && compileKdpl(section.kdplSource).ok) {
			const second = referenceRun(section.kdplSource, plan.facts);
			for (const [ruleId, answer] of Object.entries(second)) {
				const row = evaluation.trace.find((entry) => entry.ruleId === ruleId);
				if (row && !clashing.has(ruleId) && (answer.outcome ?? null) !== (row.applies === false ? null : row.outcome)) fail(c, "KDPL_READING_DISAGREES", `Rule ${ruleId} for plan ${plan.id.slice(0, 40)}: the second reading of the policy text says ${String(answer.outcome)}, the compiled policy says ${String(row.outcome)}.`);
			}
		}
		compared++;
	}
	const reviewDigests = plans.filter((plan) => typeof plan?.id === "string").map((plan) => ({
		id: plan.id,
		digest: plan.digest
	})).sort((a, b) => a.id < b.id ? -1 : 1);
	if (sha256Hex(canonical({
		rules: inForce,
		plans: reviewDigests
	})) !== section.reviewDigest) fail(c, "REVIEW_DIGEST_DIFFERS", "The review digest is not the digest of the rules and the plan digests.");
	if (!c.problems.length) {
		c.status = "VERIFIED";
		c.checked.push(`${compared} plan trace${compared === 1 ? "" : "s"} recomputed from the facts and the rules, with the reference evaluator agreeing.`);
	}
	c.notes.push("Eligibility under a policy is not approval and not authorization to execute. A plan that passes is not promoted by this check.");
	return c;
}
function checkRecovery(section, policy) {
	const c = component("recovery", "Recovery candidate evidence");
	c.basis = "agreement with the policy facts; the optimizer is not re-run";
	if (!section) {
		c.status = "MISSING";
		c.notes.push("The passport carries no recovery candidates.");
		return c;
	}
	if (!policy || !Array.isArray(policy.plans)) {
		c.status = "NOT_VERIFIED";
		c.problems.push({
			code: "NO_POLICY_FACTS",
			explanation: "Candidates cannot be compared with policy facts because the policy section is absent."
		});
		return c;
	}
	for (const candidate of section.candidates ?? []) {
		const { p50Days: a, p80Days: b, p95Days: d, deadlineProbability: p } = candidate.outcome ?? {};
		if (![
			a,
			b,
			d
		].every(Number.isFinite) || !(a <= b && b <= d)) fail(c, "PERCENTILES_NOT_ORDERED", `Candidate ${String(candidate.id).slice(0, 40)}: the percentiles are missing or not in order.`);
		if (p !== null && !(Number.isFinite(p) && p >= 0 && p <= 1)) fail(c, "PROBABILITY_OUT_OF_RANGE", `Candidate ${String(candidate.id).slice(0, 40)}: a probability must be between 0 and 1. This one is ${String(p)}.`);
		const plan = policy.plans.find((entry) => entry.id === candidate.id);
		if (!plan) {
			fail(c, "NO_MATCHING_PLAN", `Candidate ${String(candidate.id).slice(0, 40)} has no policy review.`);
			continue;
		}
		const fact = plan.facts?.chanceOnPlanDate;
		if (fact === void 0 || fact === null) c.notes.push(`Candidate ${String(candidate.id).slice(0, 40)}: the policy facts hold no chance to compare with.`);
		else if (typeof fact === "object") c.notes.push(`Candidate ${String(candidate.id).slice(0, 40)}: the sources for its chance disagree, so the policy treats it as a conflict.`);
		else if (fact !== p) fail(c, "PROBABILITY_DISAGREES_WITH_POLICY", `Candidate ${String(candidate.id).slice(0, 40)}: the candidate says the chance is ${String(p)}, the policy was evaluated with ${String(fact)}.`);
	}
	if (!c.problems.length) {
		c.status = "INTEGRITY_ONLY";
		c.checked.push("Each candidate agrees with the policy review of the same plan, with ordered percentiles and probabilities between 0 and 1.");
		c.notes.push("The optimizer was not re-run, so the candidate outcomes themselves are claims.");
	}
	return c;
}
function checkFormal(section, options) {
	const c = component("formal", "Formal proof references");
	c.basis = "compared with the manifest bundled in this verifier";
	if (!section) {
		c.status = "MISSING";
		c.notes.push("The passport has no formal section.");
		return c;
	}
	if (!options.manifest) {
		c.status = "NOT_VERIFIED";
		c.problems.push({
			code: "NO_BUNDLED_MANIFEST",
			explanation: "This verifier has no manifest to compare the theorem list with, so the claims stay unchecked."
		});
		return c;
	}
	const expected = pickFormal(options.manifest);
	const policyCount = Array.isArray(section.policyTheorems) ? section.policyTheorems.length : -1;
	const temporalCount = Array.isArray(section.temporalTheorems) ? section.temporalTheorems.length : -1;
	if (policyCount !== expected.policyTheorems.length || temporalCount !== expected.temporalTheorems.length) fail(c, "THEOREM_COUNT_DIFFERS", `The file lists ${policyCount} policy theorems and ${temporalCount} temporal theorems. The bundled manifest has ${expected.policyTheorems.length} and ${expected.temporalTheorems.length}.`);
	const diff = (name) => expected[name].filter((theorem, index) => !sameValue(theorem, section[name]?.[index])).map((theorem) => theorem.id);
	const changed = [...diff("policyTheorems"), ...diff("temporalTheorems")];
	if (changed.length) fail(c, "THEOREM_CLAIM_DIFFERS", `These theorem claims differ from the bundled manifest: ${changed.slice(0, 5).join(", ")}${changed.length > 5 ? ", …" : ""}. A manifest that says something else has been substituted.`);
	for (const key of [
		"toolchain",
		"leanCommit",
		"digests",
		"assumptions",
		"evidence",
		"provenance",
		"kernelReplayClaimed"
	]) if (!sameValue(expected[key], section[key])) fail(c, "FORMAL_FIELD_DIFFERS", `The formal field "${key}" differs from the bundled manifest.`);
	if (c.problems.length) return c;
	c.checked.push(`${expected.policyTheorems.length} policy and authorization theorems and ${expected.temporalTheorems.length} temporal model theorems match the manifest bundled in this verifier.`);
	if (options.kernelReplay?.passed && options.kernelReplay.manifestMatches) {
		c.status = "KERNEL_REPLAYED";
		c.checked.push("The Lean kernel was replayed on this machine, and the manifest it checked matches these claims.");
		c.basis = "Lean kernel replay on this machine";
	} else {
		c.status = "REFERENCED";
		c.notes.push(options.kernelReplay ? `A kernel replay was attempted and did not confirm these claims: ${options.kernelReplay.detail}` : "The Lean kernel was not run here. These theorems are referenced, not re-proved. A manifest that says \"kernel-checked\" is a claim, not a result of this verifier. Re-check with --lean.");
	}
	c.notes.push("The theorems are about a model of the workflow and of policy evaluation. They do not cover Jira, the network, the clock or the implementation itself.");
	return c;
}
function checkAudit(section, options) {
	const c = component("audit", "Audit chain");
	c.basis = "independent SHA-256 over every recorded event";
	const none = {
		component: c,
		events: [],
		records: [],
		sequence: null
	};
	if (!section) {
		c.status = "MISSING";
		c.notes.push("The passport has no audit section.");
		return none;
	}
	const { tenantId, events, records, head } = section;
	if (typeof tenantId !== "string" || !tenantId || !Array.isArray(events) || !Array.isArray(records)) {
		fail(c, "AUDIT_MALFORMED", "The audit section is not in the expected form.");
		return none;
	}
	if (options.expectTenant && options.expectTenant !== tenantId) fail(c, "WRONG_TENANT", "The audit evidence belongs to a different tenant than the one you expected.");
	const list = events;
	const sequences = /* @__PURE__ */ new Set();
	let contiguous = true;
	let previous = null;
	const ordered = [...list].sort((a, b) => a.sequence - b.sequence);
	for (const event of ordered) {
		if (!isObject(event) || !Number.isSafeInteger(event.sequence) || !HASH.test(event.eventHash ?? "") || !HASH.test(event.previousHash ?? "")) {
			fail(c, "EVENT_MALFORMED", "An audit event is malformed.");
			continue;
		}
		if (sequences.has(event.sequence)) {
			fail(c, "DUPLICATE_SEQUENCE", `Sequence ${event.sequence} appears twice.`);
			continue;
		}
		sequences.add(event.sequence);
		if (event.tenantId !== tenantId) fail(c, "CROSS_TENANT_EVENT", `Event ${event.sequence} belongs to another tenant.`);
		const { eventHash, ...payload } = event;
		if (sha256Hex(canonical(payload)) !== eventHash) fail(c, "EVENT_HASH_DIFFERS", `Event ${event.sequence} does not match its own hash. It was edited.`);
		if (previous) {
			if (event.sequence === previous.sequence + 1) {
				if (event.previousHash !== previous.eventHash) fail(c, "CHAIN_BROKEN", `Event ${event.sequence} does not link to the event before it.`);
			} else contiguous = false;
		} else if (event.sequence === 1 && event.previousHash !== GENESIS) fail(c, "CHAIN_BROKEN", "The first event does not start from the genesis hash.");
		previous = event;
	}
	const first = ordered[0]?.sequence ?? 0;
	const last = ordered[ordered.length - 1]?.sequence ?? 0;
	if (head !== null && head !== void 0) {
		if (!isObject(head) || !HASH.test(head.headHash ?? "") || !Number.isSafeInteger(head.sequence)) fail(c, "HEAD_MALFORMED", "The recorded head is malformed.");
		else if (ordered.length && last === head.sequence && ordered[ordered.length - 1].eventHash !== head.headHash) fail(c, "HEAD_DIFFERS", "The last event does not match the recorded head hash.");
		else if (ordered.length && last !== head.sequence) c.notes.push(`The events end at sequence ${last}, but the recorded head is ${head.sequence}. The tail is not included.`);
	}
	if (options.expectHead) {
		const tip = ordered[ordered.length - 1]?.eventHash;
		if (tip && tip === options.expectHead.toLowerCase()) c.checked.push("The last event is the head hash you supplied. A cut-off tail is ruled out for this history.");
		else fail(c, "EXPECTED_HEAD_DIFFERS", "The last event is not the head hash you supplied. The history may be cut short, or it is not the history you expected.");
	}
	if (!c.problems.length) {
		const whole = ordered.length > 0 && first === 1 && contiguous && (head ? last === head.sequence : true);
		c.checked.push(`${ordered.length} event${ordered.length === 1 ? "" : "s"}: every hash recomputed and every link between neighbours checked.`);
		if (whole) {
			c.status = "VERIFIED";
			c.checked.push("The chain runs from the first event to the last without a gap.");
		} else {
			c.status = "INTEGRITY_ONLY";
			c.notes.push("The events are intact, but they are not a complete chain from the start, so linkage to the ledger head is not shown.");
		}
		if (!options.expectHead) c.notes.push("Without a head hash from a trusted source, cutting events off the end cannot be detected. The head in the file is part of the file.");
		if (ordered.length === 0) {
			c.status = "NOT_VERIFIED";
			c.notes.push("The audit section holds no events.");
		}
	}
	return {
		component: c,
		events: ordered,
		records,
		sequence: ordered.length ? last : null
	};
}
function recordsByDecision(records) {
	const map = /* @__PURE__ */ new Map();
	for (const record of records) {
		const id = record?.envelope?.decisionId;
		if (typeof id !== "string" || map.has(id)) return null;
		map.set(id, record);
	}
	return map;
}
function checkTemporal(section, auditSection, events, records, audit, options) {
	const c = component("temporal", "Temporal verification");
	c.basis = "recomputed from the audit events and the decision records";
	if (!section) {
		c.status = "MISSING";
		c.notes.push("The passport has no temporal section.");
		return c;
	}
	if (!auditSection || audit.status !== "VERIFIED") {
		c.status = "NOT_VERIFIED";
		c.problems.push({
			code: "NO_SOUND_AUDIT",
			explanation: "The audit chain is missing, incomplete or failed, so no claim about order can be made."
		});
		return c;
	}
	const map = recordsByDecision(records);
	if (!map) {
		fail(c, "RECORDS_MALFORMED", "A decision record is malformed or appears twice.");
		return c;
	}
	const { report, evidence } = verifyWithEvidence(events, map, auditSection.tenantId, independentTools);
	if (!sameValue(report, section.report)) fail(c, "TEMPORAL_REPORT_DIFFERS", "The temporal result in the file is not what the events and records give. For example, a violation may have been removed, or a verdict upgraded.");
	if (!sameValue(evidence, section.evidence)) fail(c, "EVIDENCE_DIFFERS", "The record evidence in the file is not what the events and records give.");
	if (options.manifest) {
		if (!sameValue(pickExploration(options.manifest), section.exploration)) fail(c, "EXPLORATION_DIFFERS", "The exploration bounds, counterexamples or mutation results differ from the manifest bundled in this verifier.");
		if (!sameValue(TEMPORAL_ASSUMPTIONS, section.assumptions)) fail(c, "ASSUMPTIONS_DIFFER", "The stated assumptions were changed.");
	} else c.notes.push("No bundled manifest: the exploration bounds are carried by the file and were not compared.");
	if (c.problems.length) return c;
	c.checked.push(`${events.length} events checked against the lifecycle rules; verdict ${report.verdict}.`);
	if (report.verdict === "PASS") c.status = "VERIFIED";
	else if (report.verdict === "VIOLATION") {
		c.status = "VIOLATION";
		for (const violation of report.violations) c.problems.push({
			code: `VIOLATION_${violation.property.code}`,
			explanation: `Decision ${violation.decisionId.slice(0, 40)}: ${violation.explanation}`
		});
	} else {
		c.status = "NOT_VERIFIED";
		for (const item of report.notVerified) c.problems.push({
			code: `NOT_VERIFIED_${item.check}`,
			explanation: item.reason
		});
	}
	c.notes.push("The exploration results (bounds, counterexamples, mutation kills) were produced when the app was built. They are carried and compared with the manifest, not re-run.");
	return c;
}
function checkApprovals(section, auditSection, events, records, audit) {
	const c = component("approvals", "Recorded approvals");
	c.basis = "recomputed from the events and the bound records";
	if (!section) {
		c.status = "MISSING";
		c.notes.push("The passport has no authorization evidence.");
		return c;
	}
	if (!auditSection || audit.status !== "VERIFIED") {
		c.status = "NOT_VERIFIED";
		c.problems.push({
			code: "NO_SOUND_AUDIT",
			explanation: "Approvals cannot be checked without a complete, sound audit chain."
		});
		return c;
	}
	const map = recordsByDecision(records);
	if (!map) {
		fail(c, "RECORDS_MALFORMED", "A decision record is malformed or appears twice.");
		return c;
	}
	const { evidence } = verifyWithEvidence(events, map, auditSection.tenantId, independentTools);
	const derived = deriveAuthorization(events, records, evidence);
	if (section.executionAuthorization !== "NOT_ESTABLISHED") fail(c, "AUTHORIZATION_OVERCLAIM", "The file claims execution authorization. A passport cannot establish that.");
	if (!sameValue(derived, section.decisions)) fail(c, "APPROVALS_DIFFER", "The approval evidence in the file is not what the events and records give. Approvers or counts were changed.");
	if (c.problems.length) return c;
	const bound = derived.filter((item) => item.status === "BOUND").length;
	c.checked.push(`${derived.length} decision${derived.length === 1 ? "" : "s"}: approvers, approval counts and expiry recomputed; ${bound} bound to a saved record.`);
	if (derived.length && bound === derived.length) c.status = "VERIFIED";
	else {
		c.status = "NOT_VERIFIED";
		for (const item of derived.filter((entry) => entry.status !== "BOUND")) c.problems.push({
			code: "RECORD_NOT_BOUND",
			explanation: `Decision ${item.decisionId.slice(0, 40)}: the saved record could not be bound to the ledger, so its approval count and expiry were not decided.`
		});
	}
	c.notes.push("These are recorded approvals: history. Whether anything may be executed is decided live by the server.");
	return c;
}
/**
* The solver section holds Z3's answers and the exact input they answer. Nothing is trusted because
* the file says so: the questions are rebuilt from the input, witnesses are evaluated again with
* exact arithmetic, and the input is compared with the other sections of the same passport.
*/
function checkSolver(section, sections, events, records) {
	const c = component("solver", "Constraint solver evidence");
	c.basis = "questions rebuilt, witnesses and optima re-evaluated exactly; contradictions cross-checked where the engine reaches them";
	if (!isObject(section) || !isObject(section.input) || !isObject(section.evidence)) {
		fail(c, "SOLVER_MALFORMED", "The solver section is not in the expected form.");
		return c;
	}
	const shape = shapeProblem$1(section.evidence);
	if (shape) {
		fail(c, "SOLVER_MALFORMED", shape);
		return c;
	}
	const input = section.input;
	if (!Array.isArray(input.policies) || !Array.isArray(input.plans) || !Array.isArray(input.lifecycle) || typeof input.policyProblems !== "number") {
		fail(c, "SOLVER_INPUT_MALFORMED", "The solver input is not in the expected form.");
		return c;
	}
	const policy = sections.policy;
	if (policy) {
		if (!sameValue(input.policies, policy.policies)) fail(c, "SOLVER_POLICY_DIFFERS", "The solver was asked about different policies than the ones in the policy section.");
		const claimed = policy.plans.map((plan) => ({
			id: plan.id,
			facts: plan.facts,
			eligibility: plan.eligibility
		}));
		if (!sameValue(input.plans, claimed)) fail(c, "SOLVER_PLANS_DIFFER", "The plans the solver was asked about differ from the plans in the policy section.");
	} else if (input.policies.length || input.plans.length) c.problems.push({
		code: "SOLVER_POLICY_UNBOUND",
		explanation: "The solver input has policies or plans, but the passport has no policy section to compare them with."
	});
	if (sections.mathematics?.receipt) try {
		if (input.schedule !== null && !sameValue(input.schedule, scheduleFromReceipt(sections.mathematics.receipt))) fail(c, "SOLVER_GRAPH_DIFFERS", "The dependency graph the solver was asked about differs from the graph in the mathematical receipt.");
	} catch {
		fail(c, "SOLVER_GRAPH_DIFFERS", "The dependency graph could not be compared with the receipt.");
	}
	else if (input.schedule) c.problems.push({
		code: "SOLVER_GRAPH_UNBOUND",
		explanation: "The solver input has a dependency graph, but the passport has no receipt to compare it with."
	});
	if (sections.audit && input.lifecycle.length) for (const timeline of input.lifecycle) {
		let expected = null;
		try {
			expected = lifecycleForAudit({
				tenantId: sections.audit.tenantId,
				events,
				records
			}, timeline.asOf).find((item) => item.decisionId === timeline.decisionId) ?? null;
		} catch {
			expected = null;
		}
		if (!sameValue(expected, timeline)) fail(c, "SOLVER_TIMELINE_DIFFERS", `The timeline of decision ${String(timeline.decisionId).slice(0, 40)} differs from the audit ledger and its saved record.`);
	}
	else if (input.lifecycle.length) c.problems.push({
		code: "SOLVER_TIMELINE_UNBOUND",
		explanation: "The solver input has decision timelines, but the passport has no audit section to compare them with."
	});
	if (c.status === "FAILED") return c;
	let report;
	try {
		report = checkEvidence(section.evidence, input);
	} catch (error) {
		fail(c, "SOLVER_CHECK_ABORTED", `The solver evidence could not be checked: ${error.message.slice(0, 120)}`);
		return c;
	}
	for (const item of report.items) if (item.state === "FAIL") fail(c, `SOLVER_${item.id.toUpperCase()}`, `${item.label}: ${item.detail}`);
	else if (item.state === "PASS") c.checked.push(`${item.label}. ${item.detail}`);
	if (c.status === "FAILED") return c;
	const counts = report.statuses;
	const open = counts.UNKNOWN + counts.TIMEOUT + counts.ERROR;
	const solverOnly = report.claims.filter((claim) => claim.trust === "solver-only").length;
	c.notes.push(`${counts.SAT} satisfiable, ${counts.UNSAT} unsatisfiable, ${counts.UNKNOWN} unknown, ${counts.TIMEOUT} timed out, ${counts.UNSUPPORTED} unsupported, ${counts.ERROR} errors.`);
	if (open) c.notes.push("Some questions have no answer. They are neither passes nor failures.");
	if (solverOnly) c.notes.push(solverOnly === 1 ? "1 claim rests on the solver alone and is not cross-checked." : `${solverOnly} claims rest on the solver alone and are not cross-checked.`);
	c.notes.push("Solver answers are not Lean proofs. They do not authorize anything.");
	c.status = c.problems.length ? "NOT_VERIFIED" : solverOnly || report.items.some((item) => item.state === "NOT_CHECKED") ? "REFERENCED" : "VERIFIED";
	return c;
}
/**
* The section holds the exact input of a decision intelligence run and what it concluded. Nothing is trusted because the
* file says so: the whole run is repeated from the input, and every field of the stored result must match. The input is
* also compared with the mathematical receipt of the same passport, so the run cannot be about a different graph.
*/
async function checkIntelligence(section, sections) {
	const c = component("intelligence", "Decision intelligence");
	c.basis = "the whole run repeated from its input; every field of the stored result compared";
	if (!isObject(section) || !isObject(section.input) || !isObject(section.result)) {
		fail(c, "INTELLIGENCE_MALFORMED", "The decision intelligence section is not in the expected form.");
		return c;
	}
	const input = section.input;
	const stored = section.result;
	const version = stored.algorithmVersion;
	if (!isIntelligenceVersion(version)) {
		fail(c, "INTELLIGENCE_VERSION_UNKNOWN", "This verifier does not know the decision intelligence version named in the file, so the run was not repeated.");
		return c;
	}
	let again;
	try {
		again = await runIntelligence(input, { version });
	} catch (error) {
		fail(c, "INTELLIGENCE_CHECK_ABORTED", `The run could not be repeated: ${error.message.slice(0, 120)}`);
		return c;
	}
	if (again.state !== "complete") {
		fail(c, "INTELLIGENCE_INPUT_UNUSABLE", `The input cannot be run: ${again.reason ?? "unknown reason"}`);
		return c;
	}
	if (!sameValue(again, stored)) {
		for (const field of [
			"decision",
			"certificate",
			"delivery",
			"evidence",
			"baseline",
			"recommended",
			"eligible",
			"robustness",
			"counterfactual",
			"information",
			"review",
			"statements"
		]) if (!sameValue(again[field], stored[field])) fail(c, `INTELLIGENCE_${field.toUpperCase()}_DIFFERS`, `The stored "${field}" differs from the result of running the input again.`);
		if (!c.problems.length) fail(c, "INTELLIGENCE_RESULT_DIFFERS", "The stored result differs from the result of running the input again.");
		return c;
	}
	if (stored.decision?.executes !== false || stored.decision?.requiresHumanApproval !== true) {
		fail(c, "INTELLIGENCE_CLAIMS_EXECUTION", "The result claims to execute or to need no approval.");
		return c;
	}
	c.checked.push(`The run was repeated from its input and every field of the result matches (${again.certificate.plansEvaluated} plans, ${again.robustness.summary?.scenarios ?? 0} stress scenarios).`);
	c.checked.push(`The decision is ${again.decision.kind}. A recommendation is eligible under every limit named in the input.`);
	const receipt = sections.mathematics?.receipt?.normalizedInput;
	if (isObject(receipt)) {
		const edges = (list) => (Array.isArray(list) ? list : []).filter((edge) => edge?.relation === "blocks").map((edge) => `${edge.predecessor}>${edge.successor}`).sort();
		const g = input.graph;
		const durations = (map) => Object.fromEntries(Object.keys(map ?? {}).sort().map((key) => [key, [
			map[key].optimisticDays,
			map[key].mostLikelyDays,
			map[key].pessimisticDays
		]]));
		if (!(sameValue([...g.issueKeys].sort(), [...receipt.issueKeys ?? []].sort()) && sameValue(edges(g.dependencies), edges(receipt.dependencies)) && sameValue(durations(g.durationsByIssue), durations(receipt.durationsByIssue)) && g.deadline === receipt.deadline && g.capturedAt === receipt.capturedAt && input.seed === receipt.seed)) fail(c, "INTELLIGENCE_GRAPH_DIFFERS", "The graph, deadline, time or seed of the run differs from the mathematical receipt in the same passport.");
		else c.checked.push("The graph, durations, deadline, time and seed of the run are the ones in the mathematical receipt.");
	} else c.problems.push({
		code: "INTELLIGENCE_GRAPH_UNBOUND",
		explanation: "The passport has no mathematical receipt, so the run is not tied to a receipt in this file."
	});
	if (version === "king-intelligence.1.0.0") c.notes.push("The run was made with an earlier version (king-intelligence.1.0.0). Its evidence rating did not account for estimates that are a single value.");
	c.notes.push("Repeating the run shows the result follows from the input. It does not show the input matches Jira, that the estimates are right, or that the work can be done. Execution is not authorized.");
	if (!c.problems.length) {
		c.status = "VERIFIED";
		c.basis = "recomputed";
	} else if (!c.problems.some((problem) => problem.code !== "INTELLIGENCE_GRAPH_UNBOUND")) {
		c.status = "REFERENCED";
		c.basis = "the run repeated; not bound to a receipt";
	}
	return c;
}
function checkSignatureComponent(passport, options) {
	const c = component("signature", "Signature (ML-DSA)");
	c.basis = "FIPS 204 signature check by a pinned library";
	const result = checkSignature(passport, options.signature?.engine ?? null, options.signature?.trust ?? null, {
		now: options.now,
		...options.signature?.policy
	});
	for (const problem of result.problems) fail(c, problem.code, problem.explanation);
	c.notes.push(...result.notes);
	if (result.trust === "TRUSTED") {
		c.status = "VERIFIED";
		c.checked.push(`The ${result.signer.algorithm} signature is valid for this exact passport and the key is trusted by the trust store.`);
	} else if (result.trust === "KEY_NOT_TRUSTED") {
		c.status = "NOT_ESTABLISHED";
		c.checked.push(`The ${result.signer.algorithm} signature is valid for this exact passport and the included key.`);
		c.notes.push("The signer is not established: a key is not trusted because it came with the file.");
	} else if (result.trust === "NOT_CHECKED") c.status = "NOT_VERIFIED";
	return {
		component: c,
		result
	};
}
function finish(components, root, createdAt, options, auditSequence, passport, signature) {
	const status = (id) => components.find((item) => item.id === id)?.status;
	const failed = components.some((item) => item.status === "FAILED");
	const findings = components.some((item) => item.status === "VIOLATION");
	const missing = components.filter((item) => item.status === "MISSING" || item.status === "NOT_VERIFIED" || item.id === "audit" && item.status === "INTEGRITY_ONLY").map((item) => item.title);
	const digests = components.find((item) => item.id === "digests");
	const auditStatus = status("audit");
	const integrity = failed && components.some((item) => (item.id === "digests" || item.id === "audit" || item.id === "structure") && item.status === "FAILED") ? "BROKEN" : digests?.status === "INTEGRITY_ONLY" && auditStatus === "VERIFIED" ? "INTACT" : digests?.status === "INTEGRITY_ONLY" ? "PARTIAL" : "NOT_CHECKED";
	const verdict = failed ? "REJECTED" : findings ? "FINDINGS" : missing.length ? "INCOMPLETE" : "ACCEPTED_WITH_LIMITS";
	const meaning = {
		REJECTED: "A check failed. The file was altered, is malformed, or does not hold up. Do not rely on it.",
		FINDINGS: "The file is intact and its calculations hold, but the verified history breaks a rule. Read the findings.",
		INCOMPLETE: "Nothing failed, but some evidence is missing or could not be decided. This is not a pass.",
		ACCEPTED_WITH_LIMITS: signature?.trust === "TRUSTED" ? "Every present component checked out and the signer is a key you trust. Execution authorization is still not established." : "Every present component checked out. Authenticity and execution authorization are still not established."
	}[verdict];
	const formal = passport?.sections?.formal;
	return {
		schema: VERIFICATION_SCHEMA,
		passportRoot: root,
		components,
		summary: {
			verdict,
			verdictMeaning: meaning,
			calculationsRecomputed: components.filter((item) => item.status === "VERIFIED" && [
				"mathematics",
				"forecast",
				"policy",
				"temporal",
				"approvals",
				"intelligence"
			].includes(item.id)).map((item) => item.id),
			evidenceIntegrity: integrity,
			referencedProofs: {
				policyAuthorizationTheorems: Array.isArray(formal?.policyTheorems) ? formal.policyTheorems.length : 0,
				temporalModelTheorems: Array.isArray(formal?.temporalTheorems) ? formal.temporalTheorems.length : 0,
				kernelReplayedHere: status("formal") === "KERNEL_REPLAYED"
			},
			missingEvidence: missing,
			pinnedRoot: options.expectRoot ? components.some((item) => item.problems.some((problem) => problem.code === "PINNED_ROOT_DIFFERS")) ? "DIFFERS" : "MATCHES" : "NOT_PROVIDED",
			authenticity: signature?.trust === "TRUSTED" && !failed ? "TRUSTED_SIGNER_VERIFIED" : signature?.cryptographicallyValid && !failed ? "SIGNATURE_VALID_SIGNER_NOT_ESTABLISHED" : "NOT_ESTABLISHED",
			signer: signature?.cryptographicallyValid && !failed && signature.signer ? {
				algorithm: signature.signer.algorithm,
				fingerprint: signature.signer.fingerprint,
				label: signature.signer.label,
				signedAt: signature.signer.signedAt,
				keyStatus: signature.signer.status
			} : null,
			executionAuthorization: "NOT_ESTABLISHED",
			asOf: {
				createdAt,
				auditSequence
			}
		},
		limitations: passport?.limitations && Array.isArray(passport.limitations) ? [.../* @__PURE__ */ new Set([...signature ? SIGNED_REPEAT : STANDARD_REPEAT, ...passport.limitations.filter((item) => typeof item === "string").slice(0, PASSPORT_LIMITS.list).map((item) => item.slice(0, PASSPORT_LIMITS.text))])] : [...STANDARD_REPEAT]
	};
}
/** For a signed passport. The wording follows what the signature check found, and nothing more. */
const SIGNED_REPEAT = [
	"A signature shows which key approved these exact bytes. The signer is established only when that key is in a trust store you chose. It does not show the contents are true.",
	"Execution authorization is not established. A passport records history; the server decides live.",
	"Proofs are about a model and are referenced unless the Lean kernel is replayed with --lean.",
	"A signature made today is claimed to resist known quantum attacks on its algorithm. It is not a promise of permanent or absolute security."
];
const STANDARD_REPEAT = [
	"Authenticity is not established. The passport is unsigned.",
	"Execution authorization is not established. A passport records history; the server decides live.",
	"Proofs are about a model and are referenced unless the Lean kernel is replayed with --lean."
];

// ../../src/passport/formal-history.json
var formal_history_default = {
	schema: "king-formal-history-1",
	note: "Generated by tools/formal-history/build.mjs from this repository's git history. Do not edit by hand.",
	source: "static/main-custom-ui/src/lib/formalAssurance.generated.json",
	entries: [
		{
			"releases": ["3.28.0"],
			"commits": ["4e69d4b346e8627d0c9e5fd120b204a290f3cb3a"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "9e471eee4ca17ea9295b4001751184de04653afbe8c1244a1253308756629092",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "c4198c473933169561bf67d3f02dc2e001c716084056494d25f026adc9658c83",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["3.31.0"],
			"commits": ["5ca38d9eab2c499f2ac9d610e8b690501aba2c6c"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "ab822acd586c1e43472ab117b4c662003989cca7375cf2276e81dbfa5402f88f",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "a42374296bc57fdb1761f0334a498c8537fb60cc2106f968fbd67f1a4d9df3f1",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["3.32.0"],
			"commits": ["2b252f429e92b6c006b37c8dda40578b36691963"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "d142150e24e59612cc030b57e991102d63ee2d9424392de2e29c3f83250245db",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "f027c95e770f058d1e78ceab0942c3a0cbf140cac302c287d233eeec5c56a5ee",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["3.33.0"],
			"commits": ["bebb3eb57b997e528095692948168ce4be1060c8"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "5365a27346159c39f5f97b3b4283978a5f3ae07db76f5cdb6d00a8bba19e9075",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "1ea52db2761007f0ecb58c517f2134afd7d9e65b387e1a7cf72b066fb517c05a",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["3.35.0"],
			"commits": ["64575a044e051731ef1faaf70eb6e0e46cde9248"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "3a93eb4694088118d1ee3313043b2c9eab7868ddab4f51b147b5d4d1a9aeea89",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "a05e5b160e35aab71bf83d4cd2b4cce4fb59a450ebf3aba353b7062bce2adba6",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["3.36.0"],
			"commits": ["4482e5b2153daf769af9b2187d8004b18e446f97"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "e012de2e478e11402d891bd4bb18b14bff40b0b788800e386ad4f8980abfc0b9",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "da5a462089821645afe3e3f8d5cf27be73ec7f5b06426c63276a92df388dc2c8",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["4.5.0"],
			"commits": ["e59d2efb319d99ee517f422d1f610b6bf30d7601"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "8d8317641d88c40f0e521a404ec028f229da0debf300d953c3d9976bb4abdc0d",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "9075b1c128b0c13665c5e4cf449a9a5abce1cdbfa2f92bbe00d8af2113e1651e",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["4.6.0"],
			"commits": ["fc70f47dd410b67f46cb33efeab622f028af8109"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "82b5c76483dbb6b4fb75e12e1eded06514d42f7c52931c7fe7da18210afaa267",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "bddfd2b5b114e1b1c3f4dece2ad709d49332685943691d8683fdff6a1962a173",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["4.7.0"],
			"commits": ["0382e36077ec8fa4e977a2304d2f1326275f3775"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "c0a660bd743f409213b9b7cba959f3a967c1d7563f50da1d04714644f21f9f63",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "7c9f33a65243ed33caf18d55b6b2bc811a6b4857bfdba875248e73f5b574b010",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["4.8.0"],
			"commits": ["5cd93ee75d0d85f7a472d0c85255899b0f20b432"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "ec863ca48c0dbc601cfb0324121c02a4f4bbe9fcff113a11cf92e2ae34c1a5c7",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "a1c4f4a38f71972789f832d59f9296d0c65ad9576031d91c7c060bdf7423d2e1",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["4.9.0", "4.10.0"],
			"commits": ["e3493d177fd137c56fbad8b57424b113eaed7d88", "66240a017d0f8bb31466747f26de9788dbcc8a1c"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "8e73938d1ea6ff31bede86bf642557776d69669a0aa8d2aa5dcb01c6ac353c7e",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "6ca2a8e226d8b0f3164b71bd5cecd552c74c96f31daf6ef6da97442fc21d8489",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["4.11.0"],
			"commits": ["af73e747cdfdf20ebb02f2484aed99f055e6b615"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "c4be45ed2f1fdd5e2bf4bfee14c7e751d73665fe5efb8a66708536f5b19aa075",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "b97928b10eed36126e6bbc6a942d19095db245d62978524ec40d0b85b204ff1d",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["4.12.0"],
			"commits": ["d3a497bc1ddeafb12ff66c30aaf7959be84c63e1"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "e0338ee02b43ab2f75f0301e184e0f98faab95972502706ff90c8433d1677c2f",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "0831beab577bae544ee5cde7f1209d2fa6b4dd18e905c1409545adbe18038802",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["4.13.0"],
			"commits": ["52b34254c9b01bcadee908b34939796f85c61e56"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "fbae3d187de2ef5c6a8cfac7bcd74ddcd6149691a2aae23cca1d48ccb9300790",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "bb252eea5909a7e0c44b5ec67c51d08d397b94c46b369e7dd5d17603ada17d83",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["4.16.0"],
			"commits": ["e9fb4a932e9ed2d93a43a6a27280702826e7d0e8"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "5198aaaf7ba23649b55307257446f0842f34295f2cc405eb3ff3889cdc66e906",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "2403463b24e957c040e58dff59f7744ced28a8decd3a5f489b012b364d272c88",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["4.17.0"],
			"commits": ["cbdec6b63fda09697a1a175e28906fd7419286c7"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "f65ad28b7660447be901173bbb4d9c4f5f20f792806d56cae20f65e1eec0e234",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "38588fc2768bb91f5921ee2f743f14abb13586775c1f25dd8eb5b3893899389c",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["4.18.0"],
			"commits": ["39c4a8a26612671d0869a830dd078a9a58ef015d"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "9f0ff5925b521aa6b56d1c9f2927283b20de06f800a772543340dfe7c2b7455f",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "96786ab53fce23b4639ee34659ff6fbe86e35c4a0521e28c0d27613fcdda3bf2",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": ["4.19.0"],
			"commits": ["a84be68c5c0e88cf5ecd29829467400fe71d6b0e"],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "f27f10b31af3c81e6462faed274890ebd06018cfc88ffccd2a1e0c5c9fac6973",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "3681dfb3d30fbec55def37e3ba86e4877c17b190871215f532c1b4c5491205fe",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		},
		{
			"releases": [
				"4.20.0",
				"4.21.0",
				"4.22.0"
			],
			"commits": [
				"3bf56bb21be7b6485c37ddd9516acf7e409a100f",
				"ff8bbf664e05a9adb1806a984021fe8ca097f2e1",
				"641382bfdb8d845c6524e50f17d92ce4e36c6b38"
			],
			"digests": {
				"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
				"implementation": "961c1039ccdc7f97c600e928a2fd7fa3bbbe71a770bc19373dc4852c322e27e0",
				"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
			},
			"formalDigest": "062feae58abb8546ce935edb487ad81e637ef6172ce8c6057d128d0af4c93111",
			"explorationDigest": "1fecf6d0ef441774aab097d34e0f31645d1338172ff350f932b8903a73742eb4"
		}
	],
	excluded: [{
		"release": "3.25.0",
		"commit": "bccefbe2d4a6e88085ce9fb2f3e6f7b7d91fa82d",
		"reason": "manifest shape not readable by this verifier: Cannot destructure property 'schemaVersion' of 'manifest.temporal' as it is undefined."
	}]
};

// ../../src/passport/formal-history.ts
const FORMAL_HISTORY_SCHEMA = "king-formal-history-1";
const digestOf = (value) => sha256Hex(canonical(value));
const sameDigests = (a, b) => {
	try {
		return canonical(a) === canonical(b);
	} catch {
		return false;
	}
};
/** The supported releases, checked once for shape. A malformed registry supports nothing. */
function supportedReleases(registry = formal_history_default) {
	if (registry?.schema !== "king-formal-history-1" || !Array.isArray(registry.entries)) return [];
	const hex = /^[0-9a-f]{64}$/;
	return registry.entries.filter((entry) => entry && Array.isArray(entry.releases) && Array.isArray(entry.commits) && entry.digests && typeof entry.digests === "object" && Object.values(entry.digests).every((value) => typeof value === "string" && hex.test(value)) && hex.test(entry.formalDigest) && hex.test(entry.explorationDigest));
}
/** Rebuild a release's manifest from the verifier's own, and accept it only if it is identical in everything checked. */
function rebuild(current, release) {
	try {
		const candidate = {
			...current,
			digests: { ...release.digests }
		};
		if (digestOf(pickFormal(candidate)) !== release.formalDigest) return null;
		if (digestOf(pickExploration(candidate)) !== release.explorationDigest) return null;
		return candidate;
	} catch {
		return null;
	}
}
/**
* Choose the manifest to verify a Passport against. The Passport only selects among releases compiled into the
* verifier; it cannot supply a manifest. Unreadable text keeps the verifier's own manifest (the verifier then reports
* the real problem).
*/
function chooseManifest(text, current, registry = formal_history_default) {
	if (!current) return null;
	let claimed;
	try {
		claimed = JSON.parse(text)?.sections?.formal?.digests;
	} catch {
		return {
			kind: "current",
			manifest: current
		};
	}
	if (claimed === void 0 || sameDigests(claimed, current.digests)) return {
		kind: "current",
		manifest: current
	};
	const release = supportedReleases(registry).find((entry) => sameDigests(entry.digests, claimed));
	if (!release) return {
		kind: "unsupported",
		manifest: current,
		reason: "The proof manifest digests in this file match no release this verifier supports."
	};
	const manifest = rebuild(current, release);
	if (!manifest) return {
		kind: "unsupported",
		manifest: current,
		reason: `The manifest of release ${release.releases.join(", ")} cannot be reproduced exactly by this verifier.`
	};
	return {
		kind: "historical",
		manifest,
		release
	};
}
/**
* The one way every verifier picks its manifest for a Passport text: the Passport panel and `king-verify verify`
* (through verifyUnderPolicy), release evidence (src/release/check.ts), the offline signer (pqc/src/cli.ts) and the
* tamper lab. It returns the caller's options with only the manifest swapped for a supported earlier release's, and
* drops a kernel replay for a historical manifest, because a replay on this machine checks today's proofs only.
* Integrity, signature and trust checks are untouched: they run in full on the same bytes, whichever manifest is used.
*/
function optionsForPassport(text, options, registry = formal_history_default) {
	const choice = chooseManifest(text, options.manifest, registry);
	return {
		options: choice?.kind === "historical" ? {
			...options,
			manifest: choice.manifest,
			kernelReplay: void 0
		} : options,
		choice
	};
}
/** Say on the formal component which manifest was used. Never changes a status or a verdict. */
function describeChoice(result, choice) {
	if (!choice || choice.kind === "current") return result;
	const formal = result.components.find((item) => item.id === "formal");
	if (!formal) return result;
	if (choice.kind === "historical") {
		formal.basis = `compared with the manifest of released version ${choice.release.releases.join(", ")} (commit ${choice.release.commits[0].slice(0, 12)}), bundled in this verifier`;
		formal.notes.push(`This passport was made by an earlier release (${choice.release.releases.join(", ")}). Its proof references were checked against that release's manifest, which this verifier carries and reproduces exactly. A manifest is never taken from the file.`);
	} else formal.notes.push(`${choice.reason} It was compared with this verifier's own manifest instead.`);
	return result;
}

// ../../src/passport/trust-policy.ts
/**
* Trust policy for Decision Passport verification.
*
* The verifier (src/passport/verify.ts, preservation-locked) answers three separate questions, and this module keeps
* them apart instead of letting one stand in for another:
*
*   1. Is there a cryptographically valid signature?   The ML-DSA signature verifies for these exact bytes and the
*                                                       key carried in the file. Anyone can produce this.
*   2. Is the signer trusted?                           The key is in a trust store the verifier chose, valid for the
*                                                       claimed time, not revoked, and bound to the passport's tenant.
*   3. Is the evidence accepted under the required      The verdict is ACCEPTED_WITH_LIMITS *and* the policy the
*      trust policy?                                    caller asked for is met.
*
* Why this exists: `--require-signature` (policy.requireSignature) only rejects a passport that carries no signature.
* A valid signature by a key outside the trust store is still ACCEPTED_WITH_LIMITS, exit code 0. That is documented,
* but easy to mistake for "a trusted signer is required". The TRUSTED_SIGNER requirement closes that gap: anything
* short of TRUSTED_SIGNER_VERIFIED is REJECTED.
*
* Compatibility: with requirement NONE or SIGNATURE_PRESENT the verdict is never changed, so existing exit codes and
* callers behave exactly as before. A note is added when a signature-only requirement met an untrusted signer.
*
* Nothing here checks a signature or a digest itself: it only reads what the locked verifier established.
*/
const TRUST_POLICY_VERSION = "king-trust-policy.1.0.0";
/** The problem code added when a TRUSTED_SIGNER requirement is not met. */
const SIGNER_NOT_TRUSTED = "SIGNER_NOT_TRUSTED";
const POLICY_REJECTED_MEANING = "The required trust policy is not met: no signer is established by the trust store you gave. Do not rely on this file as authenticated evidence.";
const SIGNATURE_ONLY_NOTE = "A required signature was present and valid, but that only shows which key signed these bytes. It does not establish the signer: require a trusted signer (--require-trusted-signer) for that.";
/** The requirement named by the two settings. A trusted signer includes a present signature. */
function trustRequirement(settings) {
	return settings.requireTrustedSigner ? "TRUSTED_SIGNER" : settings.requireSignature ? "SIGNATURE_PRESENT" : "NONE";
}
/**
* The verifier options a requirement needs. Any requirement above NONE makes the verifier reject a missing signature,
* so a stripped signature is always SIGNATURE_REQUIRED, never "unsigned but fine".
*/
function optionsForRequirement(options, requirement) {
	if (requirement === "NONE") return options;
	const signature = options.signature ?? {
		engine: null,
		trust: null
	};
	return {
		...options,
		signature: {
			...signature,
			policy: {
				...signature.policy,
				requireSignature: true
			}
		}
	};
}
function classify(result) {
	const component = result.components.find((item) => item.id === "signature");
	const signer = result.summary.authenticity === "TRUSTED_SIGNER_VERIFIED" ? "TRUSTED" : "NOT_ESTABLISHED";
	if (!component) return {
		signature: "ABSENT",
		signer
	};
	if (component.problems.some((problem) => problem.code === "SIGNATURE_REQUIRED")) return {
		signature: "ABSENT",
		signer
	};
	if (component.status === "VERIFIED" || component.status === "NOT_ESTABLISHED") return {
		signature: "VALID",
		signer
	};
	if (component.status === "NOT_VERIFIED") return {
		signature: "NOT_CHECKED",
		signer
	};
	return {
		signature: "REJECTED",
		signer
	};
}
/**
* Apply a requirement to a finished verification. Returns a new object; the input is not changed.
* Only TRUSTED_SIGNER can lower a verdict, and only to REJECTED. Nothing ever raises a verdict.
*/
function applyTrustPolicy(result, requirement) {
	const copy = JSON.parse(JSON.stringify(result));
	const { signature, signer } = classify(copy);
	const satisfied = requirement === "NONE" ? true : requirement === "SIGNATURE_PRESENT" ? signature === "VALID" : signer === "TRUSTED";
	let component = copy.components.find((item) => item.id === "signature");
	let explanation;
	if (requirement === "TRUSTED_SIGNER" && !satisfied) {
		const why = signature === "ABSENT" ? "The passport carries no signature." : signature === "NOT_CHECKED" ? "The signature could not be checked here (no ML-DSA library)." : signature === "REJECTED" ? "The signature was refused." : copy.summary.verdict === "REJECTED" ? "Another check failed, so no signer can be established." : "The signature is valid, but its key is not in the trust store you gave for this tenant.";
		explanation = `Required: a trusted signer. Not met. ${why}`;
		if (!component) {
			component = {
				id: "signature",
				title: "Signature (ML-DSA)",
				status: "FAILED",
				basis: "trust policy",
				checked: [],
				problems: [],
				notes: []
			};
			copy.components.push(component);
		}
		if (!component.problems.some((problem) => problem.code === "SIGNER_NOT_TRUSTED")) component.problems.push({
			code: SIGNER_NOT_TRUSTED,
			explanation: `${why} A trusted signer was required, so the passport is rejected.`
		});
		component.status = "FAILED";
		if (copy.summary.verdict !== "REJECTED") {
			copy.summary.verdict = "REJECTED";
			copy.summary.verdictMeaning = POLICY_REJECTED_MEANING;
		}
	} else if (requirement === "SIGNATURE_PRESENT" && signature === "VALID" && signer !== "TRUSTED") {
		explanation = "Required: a signature. Met. The signer is not established; this requirement does not ask for that.";
		if (component && !component.notes.includes("A required signature was present and valid, but that only shows which key signed these bytes. It does not establish the signer: require a trusted signer (--require-trusted-signer) for that.")) component.notes.push(SIGNATURE_ONLY_NOTE);
	} else explanation = requirement === "NONE" ? "No signature requirement was set." : satisfied ? `Required: ${requirement === "TRUSTED_SIGNER" ? "a trusted signer" : "a signature"}. Met.` : "Required: a signature. Not met.";
	const trustPolicy = {
		version: TRUST_POLICY_VERSION,
		requirement,
		signature,
		signer,
		satisfied,
		acceptedUnderPolicy: satisfied && copy.summary.verdict === "ACCEPTED_WITH_LIMITS",
		explanation
	};
	return {
		...copy,
		summary: {
			...copy.summary,
			trustPolicy
		}
	};
}
/**
* Verify text under a requirement: the locked verifier, then the policy. The one entry point for CLI, page and app.
* The formal-proof manifest is chosen by release (formal-history.ts): a Passport made by an earlier supported release is
* compared with that release's manifest, which this verifier carries. A kernel replay on this machine checks today's
* proofs only, so it is not applied to a historical manifest.
*/
async function verifyUnderPolicy(text, options, requirement) {
	const { options: chosen, choice } = optionsForPassport(text, options);
	return applyTrustPolicy(describeChoice(await verifyPassportText(text, optionsForRequirement(chosen, requirement)), choice), requirement);
}

// ../../verifier/src/report.ts
const WORDS = {
	VERIFIED: "VERIFIED (recomputed)",
	KERNEL_REPLAYED: "KERNEL REPLAYED HERE",
	INTEGRITY_ONLY: "INTEGRITY ONLY",
	REFERENCED: "REFERENCED (not re-proved)",
	NOT_VERIFIED: "NOT VERIFIED",
	MISSING: "MISSING",
	VIOLATION: "VIOLATION FOUND",
	FAILED: "FAILED",
	NOT_ESTABLISHED: "NOT ESTABLISHED"
};
const statusWord = (status) => WORDS[status] ?? status;
function renderComponent(c) {
	const lines = [`[${statusWord(c.status)}] ${c.title}`, `    how: ${c.basis}`];
	for (const item of c.checked) lines.push(`    ok: ${item}`);
	for (const problem of c.problems) lines.push(`    ${c.status === "FAILED" ? "FAILED" : "note"} ${problem.code}: ${problem.explanation}`);
	for (const note of c.notes) lines.push(`    note: ${note}`);
	return lines;
}
function renderText(result) {
	const { summary } = result;
	const lines = [];
	lines.push("KING Decision Passport verification", "");
	lines.push(`Verdict: ${summary.verdict.replace(/_/g, " ")}`, `  ${summary.verdictMeaning}`, "");
	lines.push(`Root digest: ${result.passportRoot ?? "not readable"}`);
	lines.push(`Describes history as of: ${summary.asOf.createdAt ?? "unknown"}${summary.asOf.auditSequence !== null ? `, audit sequence ${summary.asOf.auditSequence}` : ""}. It does not show the present state.`, "");
	for (const component of result.components) lines.push(...renderComponent(component), "");
	lines.push("Kept apart:");
	lines.push(`  Calculations recomputed here: ${summary.calculationsRecomputed.length ? summary.calculationsRecomputed.join(", ") : "none"}`);
	lines.push(`  Evidence integrity: ${summary.evidenceIntegrity}`);
	lines.push(`  Formal proofs: ${summary.referencedProofs.policyAuthorizationTheorems} policy/authorization theorems and ${summary.referencedProofs.temporalModelTheorems} temporal model theorems, ${summary.referencedProofs.kernelReplayedHere ? "kernel replayed on this machine" : "referenced only; the Lean kernel was not run here"}`);
	lines.push(`  Missing or undecided: ${summary.missingEvidence.length ? summary.missingEvidence.join(", ") : "nothing"}`);
	lines.push(`  Pinned root digest: ${summary.pinnedRoot.replace(/_/g, " ")}`);
	const signed = result.components.some((item) => item.id === "signature");
	const signer = summary.signer;
	lines.push(`  Authenticity: ${summary.authenticity === "TRUSTED_SIGNER_VERIFIED" && signer ? `TRUSTED SIGNER VERIFIED (${signer.algorithm}, key ${signer.fingerprint.slice(0, 16)}…${signer.label ? ` "${signer.label}"` : ""}; signing time ${signer.signedAt} is claimed by the signer)` : summary.authenticity === "SIGNATURE_VALID_SIGNER_NOT_ESTABLISHED" && signer ? `NOT ESTABLISHED (the ${signer.algorithm} signature is valid for the key in the file, key ${signer.fingerprint.slice(0, 16)}…, but no trust store vouches for that key)` : signed ? "NOT ESTABLISHED (the signature check did not pass)" : "NOT ESTABLISHED (the passport is unsigned)"}`);
	const policy = summary.trustPolicy;
	if (policy) {
		const required = policy.requirement === "TRUSTED_SIGNER" ? "a trusted signer" : policy.requirement === "SIGNATURE_PRESENT" ? "a signature (not a trusted signer)" : "nothing";
		lines.push(`  Trust policy: required ${required}. Signature ${policy.signature.replace(/_/g, " ")}; signer ${policy.signer.replace(/_/g, " ")}; requirement ${policy.satisfied ? "met" : "NOT MET"}; accepted under this policy: ${policy.acceptedUnderPolicy ? "yes" : "NO"}.`);
		lines.push(`    ${policy.explanation}`);
	}
	lines.push("  Execution authorization: NOT ESTABLISHED (a passport records history; the server decides live)", "");
	lines.push("Limitations:");
	for (const item of result.limitations) lines.push(`  - ${item}`);
	return lines.join("\n");
}

// ../../pqc/node_modules/@noble/hashes/utils.js
/**
* Checks if something is Uint8Array. Be careful: nodejs Buffer will return true.
* @param a - value to test
* @returns `true` when the value is a Uint8Array-compatible view.
* @example
* Check whether a value is a Uint8Array-compatible view.
* ```ts
* isBytes(new Uint8Array([1, 2, 3]));
* ```
*/
function isBytes(a) {
	return a instanceof Uint8Array || ArrayBuffer.isView(a) && a.constructor.name === "Uint8Array" && "BYTES_PER_ELEMENT" in a && a.BYTES_PER_ELEMENT === 1;
}
const atitle = (title) => title ? `"${title}" ` : "";
/**
* Asserts something is a non-negative integer.
* @param n - number to validate
* @param title - label included in thrown errors
* @returns The validated number.
* @throws On wrong argument types. {@link TypeError}
* @throws On wrong argument ranges or values. {@link RangeError}
* @example
* Validate a non-negative integer option.
* ```ts
* anumber(32, 'length');
* ```
*/
function anumber(n, title = "") {
	if (typeof n !== "number") throw new TypeError(atitle(title) + "expected number, got " + typeof n);
	if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(atitle(title) + "expected integer >= 0, got " + n);
	return n;
}
/**
* Asserts something is a boolean.
* @param value - value to validate
* @param title - label included in thrown errors
* @returns The validated boolean.
* @throws On wrong argument types. {@link TypeError}
* @example
* Validate a boolean option.
* ```ts
* abool(true, 'enableXOF');
* ```
*/
function abool(value, title = "") {
	if (typeof value !== "boolean") throw new TypeError(atitle(title) + "expected boolean, got type=" + typeof value);
	return value;
}
/**
* Asserts something is Uint8Array.
* @param value - value to validate
* @param length - optional exact length constraint
* @param title - label included in thrown errors
* @returns The validated byte array.
* @throws On wrong argument types. {@link TypeError}
* @throws On wrong argument ranges or values. {@link RangeError}
* @example
* Validate that a value is a byte array.
* ```ts
* abytes(new Uint8Array([1, 2, 3]));
* ```
*/
function abytes(value, length, title = "") {
	if (isBytes(value) && (length === void 0 || value.length === length)) return value;
	if (length !== void 0) anumber(length, "length");
	const bytes = isBytes(value);
	const ofLen = length !== void 0 ? ` of length ${length}` : "";
	const got = bytes ? `length=${value.length}` : `type=${typeof value}`;
	const message = atitle(title) + "expected Uint8Array" + ofLen + ", got " + got;
	if (!bytes) throw new TypeError(message);
	throw new RangeError(message);
}
/**
* Asserts something is a wrapped hash constructor.
* @param h - hash constructor to validate
* @throws On wrong argument types or invalid hash wrapper shape. {@link TypeError}
* @throws On invalid hash metadata ranges or values. {@link RangeError}
* @throws If the hash metadata allows empty outputs or block sizes. {@link Error}
* @example
* Validate a callable hash wrapper.
* ```ts
* import { ahash } from '@noble/hashes/utils.js';
* import { sha256 } from '@noble/hashes/sha2.js';
* ahash(sha256);
* ```
*/
function ahash(h) {
	if (typeof h !== "function" || typeof h.create !== "function") throw new TypeError("expected hash wrapped by utils.createHasher");
	if (Object.prototype.hasOwnProperty.call(h, "tupleMode") && h.tupleMode) throw new TypeError("expected a byte-stream hash");
	anumber(h.outputLen);
	anumber(h.blockLen);
	if (h.outputLen < 1 || h.blockLen < 1) throw new Error("hash blockLen / outputLen must be >= 1");
}
/**
* Signed word view for SHA-3 and scrypt. Keep byte lengths full-width for large inputs.
* @param arr - source view with a four-byte-aligned offset
* @returns Signed view over the complete words in the source.
* @internal
*/
function _i32(arr) {
	return new Int32Array(arr.buffer, arr.byteOffset, Math.floor(arr.byteLength / 4));
}
/** Whether the current platform is little-endian. */
const isLE = /* @__PURE__ */ (() => new Uint8Array(new Uint32Array([287454020]).buffer)[0] === 68)();
/**
* Byte-swap operation for uint32 values.
* @param word - source word
* @returns Word with reversed byte order.
* @example
* Reverse the byte order of a 32-bit word.
* ```ts
* byteSwap(0x11223344);
* ```
*/
function byteSwap(word) {
	return word << 24 & 0xff000000 | word << 8 & 0xff0000 | word >>> 8 & 65280 | word >>> 24 & 255;
}
/**
* Byte-swaps every word of a Uint32Array in place.
* @param arr - array to mutate
* @returns The same array after mutation; callers pass live state arrays here.
* @example
* Reverse the byte order of every word in place.
* ```ts
* byteSwap32(new Uint32Array([0x11223344]));
* ```
*/
function byteSwap32(arr) {
	for (let i = 0; i < arr.length; i++) arr[i] = byteSwap(arr[i]);
	return arr;
}
/**
* Conditionally byte-swaps a Uint32Array on big-endian platforms.
* @param u - array to normalize for host endianness
* @returns Original or byte-swapped array depending on platform endianness.
*   On big-endian runtimes this mutates `u` in place via `byteSwap32(...)`.
* @example
* Normalize a word array for host endianness.
* ```ts
* swap32IfBE(new Uint32Array([0x11223344]));
* ```
*/
const swap32IfBE = isLE ? (u) => u : byteSwap32;
const hasHexBuiltin = /* @__PURE__ */ (() => typeof Uint8Array.from([]).toHex === "function" && typeof Uint8Array.fromHex === "function")();
const hexes = /* @__PURE__ */ Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
/**
* Convert byte array to hex string.
* Uses the built-in function when available and assumes it matches the tested
* fallback semantics.
* @param bytes - bytes to encode
* @returns Lowercase hexadecimal string.
* @throws On wrong argument types. {@link TypeError}
* @example
* Convert bytes to lowercase hexadecimal.
* ```ts
* bytesToHex(Uint8Array.from([0xca, 0xfe, 0x01, 0x23])); // 'cafe0123'
* ```
*/
function bytesToHex(bytes) {
	abytes(bytes);
	if (hasHexBuiltin) return bytes.toHex();
	const batch = [];
	let hex = "";
	for (const byte of bytes) {
		batch.push(hexes[byte]);
		if (batch.length === 4096) {
			hex += batch.join("");
			batch.length = 0;
		}
	}
	return hex + batch.join("");
}
/**
* Copies several Uint8Arrays into one.
* @param arrays - arrays to concatenate
* @returns Concatenated byte array.
* @throws On wrong argument types. {@link TypeError}
* @example
* Concatenate multiple byte arrays.
* ```ts
* concatBytes(new Uint8Array([1]), new Uint8Array([2]));
* ```
*/
function concatBytes(...arrays) {
	let sum = 0;
	for (let i = 0; i < arrays.length; i++) {
		const a = arrays[i];
		abytes(a);
		sum += a.length;
	}
	const res = new Uint8Array(sum);
	for (let i = 0, pad = 0; i < arrays.length; i++) {
		const a = arrays[i];
		res.set(a, pad);
		pad += a.length;
	}
	return res;
}
/**
* Cryptographically secure PRNG backed by `crypto.getRandomValues`.
* @param bytesLength - number of random bytes to generate
* @returns Random bytes.
* The platform `getRandomValues()` implementation still defines any
* single-call length cap, and this helper rejects oversize requests
* with a stable library `RangeError` instead of host-specific errors.
* @throws On wrong argument types. {@link TypeError}
* @throws On wrong argument ranges or values. {@link RangeError}
* @throws If the current runtime does not provide `crypto.getRandomValues`. {@link Error}
* @example
* Generate a fresh random key or nonce.
* ```ts
* const key = randomBytes(16);
* ```
*/
function randomBytes$1(bytesLength = 32) {
	anumber(bytesLength, "bytesLength");
	const cr = typeof globalThis === "object" ? globalThis.crypto : null;
	if (typeof cr?.getRandomValues !== "function") throw new Error("crypto.getRandomValues must be defined");
	if (bytesLength > 65536) throw new RangeError(`"bytesLength" expected <= 65536, got ${bytesLength}`);
	return cr.getRandomValues(new Uint8Array(bytesLength));
}

// ../../pqc/node_modules/@noble/hashes/sha3.js
/**
* SHA3 (keccak) hash function, based on a new "Sponge function" design.
* Different from older hashes, the internal state is bigger than output size.
*
* Check out
* {@link https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.202.pdf | FIPS-202},
* {@link https://keccak.team/keccak.html | Website}, and
* {@link https://crypto.stackexchange.com/q/15727 | the differences between
* SHA-3 and Keccak}.
*
* Check out `sha3-addons` module for cSHAKE, k12, and others.
* @module
*/
const SHA3_IOTA = /* @__PURE__ */ (() => {
	const t = /* @__PURE__ */ new Int32Array(48);
	for (let round = 0, R = 1; round < 24; round++) for (let j = 0; j < 7; j++) {
		R = (R << 1 ^ (R >> 7) * 113) & 255;
		if (R & 2) {
			if (j === 0) t[round] ^= 1;
			else t[round + 24] ^= 1 << (1 << j - 1) - 1;
		}
	}
	return t;
})();
const SHA3_SCRATCH = /* @__PURE__ */ new Int32Array(50);
const rotl = (x, s) => x << s | x >>> 32 - s;
function keccakP1600BI(s, rounds) {
	const t = SHA3_SCRATCH;
	let v;
	let c0, c1, c2, c3, c4;
	let c5, c6, c7, c8, c9;
	let d0, d1, d2, d3, d4;
	let d5, d6, d7, d8, d9;
	let e0, e1, e2, e3, e4;
	c0 = s[0] ^ s[10] ^ s[20] ^ s[30] ^ s[40];
	c1 = s[1] ^ s[11] ^ s[21] ^ s[31] ^ s[41];
	c2 = s[2] ^ s[12] ^ s[22] ^ s[32] ^ s[42];
	c3 = s[3] ^ s[13] ^ s[23] ^ s[33] ^ s[43];
	c4 = s[4] ^ s[14] ^ s[24] ^ s[34] ^ s[44];
	c5 = s[5] ^ s[15] ^ s[25] ^ s[35] ^ s[45];
	c6 = s[6] ^ s[16] ^ s[26] ^ s[36] ^ s[46];
	c7 = s[7] ^ s[17] ^ s[27] ^ s[37] ^ s[47];
	c8 = s[8] ^ s[18] ^ s[28] ^ s[38] ^ s[48];
	c9 = s[9] ^ s[19] ^ s[29] ^ s[39] ^ s[49];
	const start = 24 - rounds;
	for (let round = start & -2; round < 24; round++) {
		if (round < start) t.set(s);
		else {
			const a = s, b = t;
			d0 = rotl(c3, 1) ^ c8;
			d1 = c2 ^ c9;
			d2 = rotl(c5, 1) ^ c0;
			d3 = c4 ^ c1;
			d4 = rotl(c7, 1) ^ c2;
			d5 = c6 ^ c3;
			d6 = rotl(c9, 1) ^ c4;
			d7 = c8 ^ c5;
			d8 = rotl(c1, 1) ^ c6;
			d9 = c0 ^ c7;
			e0 = a[0] ^ d0;
			e1 = rotl(a[12] ^ d2, 22);
			e2 = rotl(a[25] ^ d5, 22);
			e3 = rotl(a[37] ^ d7, 11);
			e4 = rotl(a[48] ^ d8, 7);
			v = e0 ^ e1 & e2 ^ SHA3_IOTA[round];
			b[0] = v;
			c0 = v;
			v = e1 ^ ~e2 & e3;
			b[2] = v;
			c2 = v;
			v = ~e2 ^ (e3 | e4);
			b[4] = v;
			c4 = v;
			v = e3 ^ e4 & e0;
			b[6] = v;
			c6 = v;
			v = e4 ^ (e0 | e1);
			b[8] = v;
			c8 = v;
			e0 = rotl(a[6] ^ d6, 14);
			e1 = rotl(a[18] ^ d8, 10);
			e2 = rotl(a[21] ^ d1, 2);
			e3 = rotl(a[33] ^ d3, 23);
			e4 = rotl(a[45] ^ d5, 31);
			v = e0 ^ e1 & e2;
			b[10] = v;
			c0 ^= v;
			v = e1 ^ (e2 | e3);
			b[12] = v;
			c2 ^= v;
			v = e2 ^ (~e3 | e4);
			b[14] = v;
			c4 ^= v;
			v = e3 ^ e4 & e0;
			b[16] = v;
			c6 ^= v;
			v = e4 ^ (e0 | e1);
			b[18] = v;
			c8 ^= v;
			e0 = rotl(a[3] ^ d3, 1);
			e1 = rotl(a[14] ^ d4, 3);
			e2 = rotl(a[27] ^ d7, 13);
			e3 = rotl(a[38] ^ d8, 4);
			e4 = rotl(a[40] ^ d0, 9);
			v = e0 ^ e1 & e2;
			b[20] = v;
			c0 ^= v;
			v = e1 ^ (e2 | e3);
			b[22] = v;
			c2 ^= v;
			v = e2 ^ e3 & e4;
			b[24] = v;
			c4 ^= v;
			v = e3 ^ (e4 | ~e0);
			b[26] = v;
			c6 ^= v;
			v = e4 ^ (e0 | e1);
			b[28] = v;
			c8 ^= v;
			e0 = rotl(a[9] ^ d9, 14);
			e1 = rotl(a[10] ^ d0, 18);
			e2 = rotl(a[22] ^ d2, 5);
			e3 = rotl(a[35] ^ d5, 8);
			e4 = rotl(a[46] ^ d6, 28);
			v = e0 ^ (e1 | e2);
			b[30] = v;
			c0 ^= v;
			v = e1 ^ e2 & ~e3;
			b[32] = v;
			c2 ^= v;
			v = e2 ^ e3 & e4;
			b[34] = v;
			c4 ^= v;
			v = e3 ^ (e4 | e0);
			b[36] = v;
			c6 ^= v;
			v = e4 ^ e0 & e1;
			b[38] = v;
			c8 ^= v;
			e0 = rotl(a[4] ^ d4, 31);
			e1 = rotl(a[17] ^ d7, 28);
			e2 = rotl(a[29] ^ d9, 20);
			e3 = rotl(a[31] ^ d1, 21);
			e4 = rotl(a[42] ^ d2, 1);
			v = e0 ^ e1 & e2;
			b[40] = v;
			c0 ^= v;
			v = e1 ^ (e2 | ~e3);
			b[42] = v;
			c2 ^= v;
			v = e2 ^ (e3 | e4);
			b[44] = v;
			c4 ^= v;
			v = e3 ^ e4 & e0;
			b[46] = v;
			c6 ^= v;
			v = e4 ^ (e0 | e1);
			b[48] = v;
			c8 ^= v;
			e0 = a[1] ^ d1;
			e1 = rotl(a[13] ^ d3, 22);
			e2 = rotl(a[24] ^ d4, 21);
			e3 = rotl(a[36] ^ d6, 10);
			e4 = rotl(a[49] ^ d9, 7);
			v = e0 ^ e1 & e2 ^ SHA3_IOTA[round + 24];
			b[1] = v;
			c1 = v;
			v = e1 ^ ~e2 & e3;
			b[3] = v;
			c3 = v;
			v = ~e2 ^ (e3 | e4);
			b[5] = v;
			c5 = v;
			v = e3 ^ e4 & e0;
			b[7] = v;
			c7 = v;
			v = e4 ^ (e0 | e1);
			b[9] = v;
			c9 = v;
			e0 = rotl(a[7] ^ d7, 14);
			e1 = rotl(a[19] ^ d9, 10);
			e2 = rotl(a[20] ^ d0, 1);
			e3 = rotl(a[32] ^ d2, 22);
			e4 = rotl(a[44] ^ d4, 30);
			v = e0 ^ e1 & e2;
			b[11] = v;
			c1 ^= v;
			v = e1 ^ (e2 | e3);
			b[13] = v;
			c3 ^= v;
			v = e2 ^ (~e3 | e4);
			b[15] = v;
			c5 ^= v;
			v = e3 ^ e4 & e0;
			b[17] = v;
			c7 ^= v;
			v = e4 ^ (e0 | e1);
			b[19] = v;
			c9 ^= v;
			e0 = a[2] ^ d2;
			e1 = rotl(a[15] ^ d5, 3);
			e2 = rotl(a[26] ^ d6, 12);
			e3 = rotl(a[39] ^ d9, 4);
			e4 = rotl(a[41] ^ d1, 9);
			v = e0 ^ e1 & e2;
			b[21] = v;
			c1 ^= v;
			v = e1 ^ (e2 | e3);
			b[23] = v;
			c3 ^= v;
			v = e2 ^ e3 & e4;
			b[25] = v;
			c5 ^= v;
			v = e3 ^ (e4 | ~e0);
			b[27] = v;
			c7 ^= v;
			v = e4 ^ (e0 | e1);
			b[29] = v;
			c9 ^= v;
			e0 = rotl(a[8] ^ d8, 13);
			e1 = rotl(a[11] ^ d1, 18);
			e2 = rotl(a[23] ^ d3, 5);
			e3 = rotl(a[34] ^ d4, 7);
			e4 = rotl(a[47] ^ d7, 28);
			v = e0 ^ (e1 | e2);
			b[31] = v;
			c1 ^= v;
			v = e1 ^ e2 & ~e3;
			b[33] = v;
			c3 ^= v;
			v = e2 ^ e3 & e4;
			b[35] = v;
			c5 ^= v;
			v = e3 ^ (e4 | e0);
			b[37] = v;
			c7 ^= v;
			v = e4 ^ e0 & e1;
			b[39] = v;
			c9 ^= v;
			e0 = rotl(a[5] ^ d5, 31);
			e1 = rotl(a[16] ^ d6, 27);
			e2 = rotl(a[28] ^ d8, 19);
			e3 = rotl(a[30] ^ d0, 20);
			e4 = rotl(a[43] ^ d3, 1);
			v = e0 ^ e1 & e2;
			b[41] = v;
			c1 ^= v;
			v = e1 ^ (e2 | ~e3);
			b[43] = v;
			c3 ^= v;
			v = e2 ^ (e3 | e4);
			b[45] = v;
			c5 ^= v;
			v = e3 ^ e4 & e0;
			b[47] = v;
			c7 ^= v;
			v = e4 ^ (e0 | e1);
			b[49] = v;
			c9 ^= v;
		}
		round++;
		{
			const a = t, b = s;
			d0 = rotl(c3, 1) ^ c8;
			d1 = c2 ^ c9;
			d2 = rotl(c5, 1) ^ c0;
			d3 = c4 ^ c1;
			d4 = rotl(c7, 1) ^ c2;
			d5 = c6 ^ c3;
			d6 = rotl(c9, 1) ^ c4;
			d7 = c8 ^ c5;
			d8 = rotl(c1, 1) ^ c6;
			d9 = c0 ^ c7;
			e0 = a[0] ^ d0;
			e1 = rotl(a[12] ^ d2, 22);
			e2 = rotl(a[25] ^ d5, 22);
			e3 = rotl(a[37] ^ d7, 11);
			e4 = rotl(a[48] ^ d8, 7);
			v = e0 ^ e1 & e2 ^ SHA3_IOTA[round];
			b[0] = v;
			c0 = v;
			v = e1 ^ ~e2 & e3;
			b[2] = v;
			c2 = v;
			v = ~e2 ^ (e3 | e4);
			b[4] = v;
			c4 = v;
			v = e3 ^ e4 & e0;
			b[6] = v;
			c6 = v;
			v = e4 ^ (e0 | e1);
			b[8] = v;
			c8 = v;
			e0 = rotl(a[6] ^ d6, 14);
			e1 = rotl(a[18] ^ d8, 10);
			e2 = rotl(a[21] ^ d1, 2);
			e3 = rotl(a[33] ^ d3, 23);
			e4 = rotl(a[45] ^ d5, 31);
			v = e0 ^ e1 & e2;
			b[10] = v;
			c0 ^= v;
			v = e1 ^ (e2 | e3);
			b[12] = v;
			c2 ^= v;
			v = e2 ^ (~e3 | e4);
			b[14] = v;
			c4 ^= v;
			v = e3 ^ e4 & e0;
			b[16] = v;
			c6 ^= v;
			v = e4 ^ (e0 | e1);
			b[18] = v;
			c8 ^= v;
			e0 = rotl(a[3] ^ d3, 1);
			e1 = rotl(a[14] ^ d4, 3);
			e2 = rotl(a[27] ^ d7, 13);
			e3 = rotl(a[38] ^ d8, 4);
			e4 = rotl(a[40] ^ d0, 9);
			v = e0 ^ e1 & e2;
			b[20] = v;
			c0 ^= v;
			v = e1 ^ (e2 | e3);
			b[22] = v;
			c2 ^= v;
			v = e2 ^ e3 & e4;
			b[24] = v;
			c4 ^= v;
			v = e3 ^ (e4 | ~e0);
			b[26] = v;
			c6 ^= v;
			v = e4 ^ (e0 | e1);
			b[28] = v;
			c8 ^= v;
			e0 = rotl(a[9] ^ d9, 14);
			e1 = rotl(a[10] ^ d0, 18);
			e2 = rotl(a[22] ^ d2, 5);
			e3 = rotl(a[35] ^ d5, 8);
			e4 = rotl(a[46] ^ d6, 28);
			v = e0 ^ (e1 | e2);
			b[30] = v;
			c0 ^= v;
			v = e1 ^ e2 & ~e3;
			b[32] = v;
			c2 ^= v;
			v = e2 ^ e3 & e4;
			b[34] = v;
			c4 ^= v;
			v = e3 ^ (e4 | e0);
			b[36] = v;
			c6 ^= v;
			v = e4 ^ e0 & e1;
			b[38] = v;
			c8 ^= v;
			e0 = rotl(a[4] ^ d4, 31);
			e1 = rotl(a[17] ^ d7, 28);
			e2 = rotl(a[29] ^ d9, 20);
			e3 = rotl(a[31] ^ d1, 21);
			e4 = rotl(a[42] ^ d2, 1);
			v = e0 ^ e1 & e2;
			b[40] = v;
			c0 ^= v;
			v = e1 ^ (e2 | ~e3);
			b[42] = v;
			c2 ^= v;
			v = e2 ^ (e3 | e4);
			b[44] = v;
			c4 ^= v;
			v = e3 ^ e4 & e0;
			b[46] = v;
			c6 ^= v;
			v = e4 ^ (e0 | e1);
			b[48] = v;
			c8 ^= v;
			e0 = a[1] ^ d1;
			e1 = rotl(a[13] ^ d3, 22);
			e2 = rotl(a[24] ^ d4, 21);
			e3 = rotl(a[36] ^ d6, 10);
			e4 = rotl(a[49] ^ d9, 7);
			v = e0 ^ e1 & e2 ^ SHA3_IOTA[round + 24];
			b[1] = v;
			c1 = v;
			v = e1 ^ ~e2 & e3;
			b[3] = v;
			c3 = v;
			v = ~e2 ^ (e3 | e4);
			b[5] = v;
			c5 = v;
			v = e3 ^ e4 & e0;
			b[7] = v;
			c7 = v;
			v = e4 ^ (e0 | e1);
			b[9] = v;
			c9 = v;
			e0 = rotl(a[7] ^ d7, 14);
			e1 = rotl(a[19] ^ d9, 10);
			e2 = rotl(a[20] ^ d0, 1);
			e3 = rotl(a[32] ^ d2, 22);
			e4 = rotl(a[44] ^ d4, 30);
			v = e0 ^ e1 & e2;
			b[11] = v;
			c1 ^= v;
			v = e1 ^ (e2 | e3);
			b[13] = v;
			c3 ^= v;
			v = e2 ^ (~e3 | e4);
			b[15] = v;
			c5 ^= v;
			v = e3 ^ e4 & e0;
			b[17] = v;
			c7 ^= v;
			v = e4 ^ (e0 | e1);
			b[19] = v;
			c9 ^= v;
			e0 = a[2] ^ d2;
			e1 = rotl(a[15] ^ d5, 3);
			e2 = rotl(a[26] ^ d6, 12);
			e3 = rotl(a[39] ^ d9, 4);
			e4 = rotl(a[41] ^ d1, 9);
			v = e0 ^ e1 & e2;
			b[21] = v;
			c1 ^= v;
			v = e1 ^ (e2 | e3);
			b[23] = v;
			c3 ^= v;
			v = e2 ^ e3 & e4;
			b[25] = v;
			c5 ^= v;
			v = e3 ^ (e4 | ~e0);
			b[27] = v;
			c7 ^= v;
			v = e4 ^ (e0 | e1);
			b[29] = v;
			c9 ^= v;
			e0 = rotl(a[8] ^ d8, 13);
			e1 = rotl(a[11] ^ d1, 18);
			e2 = rotl(a[23] ^ d3, 5);
			e3 = rotl(a[34] ^ d4, 7);
			e4 = rotl(a[47] ^ d7, 28);
			v = e0 ^ (e1 | e2);
			b[31] = v;
			c1 ^= v;
			v = e1 ^ e2 & ~e3;
			b[33] = v;
			c3 ^= v;
			v = e2 ^ e3 & e4;
			b[35] = v;
			c5 ^= v;
			v = e3 ^ (e4 | e0);
			b[37] = v;
			c7 ^= v;
			v = e4 ^ e0 & e1;
			b[39] = v;
			c9 ^= v;
			e0 = rotl(a[5] ^ d5, 31);
			e1 = rotl(a[16] ^ d6, 27);
			e2 = rotl(a[28] ^ d8, 19);
			e3 = rotl(a[30] ^ d0, 20);
			e4 = rotl(a[43] ^ d3, 1);
			v = e0 ^ e1 & e2;
			b[41] = v;
			c1 ^= v;
			v = e1 ^ (e2 | ~e3);
			b[43] = v;
			c3 ^= v;
			v = e2 ^ (e3 | e4);
			b[45] = v;
			c5 ^= v;
			v = e3 ^ e4 & e0;
			b[47] = v;
			c7 ^= v;
			v = e4 ^ (e0 | e1);
			b[49] = v;
			c9 ^= v;
		}
	}
}
function unshuffle32(x) {
	let t = (x ^ x >>> 1) & 572662306;
	x ^= t ^ t << 1;
	t = (x ^ x >>> 2) & 0xc0c0c0c;
	x ^= t ^ t << 2;
	t = (x ^ x >>> 4) & 0xf000f0;
	x ^= t ^ t << 4;
	t = (x ^ x >>> 8) & 65280;
	return x ^ t ^ t << 8;
}
function shuffle32(x) {
	let t = (x ^ x >>> 8) & 65280;
	x ^= t ^ t << 8;
	t = (x ^ x >>> 4) & 0xf000f0;
	x ^= t ^ t << 4;
	t = (x ^ x >>> 2) & 0xc0c0c0c;
	x ^= t ^ t << 2;
	t = (x ^ x >>> 1) & 572662306;
	return x ^ t ^ t << 1;
}
function toBI(s, words) {
	for (let i = 0; i < words; i += 2) {
		const lo = unshuffle32(s[i]);
		const hi = unshuffle32(s[i + 1]);
		s[i] = lo & 65535 | hi << 16;
		s[i + 1] = lo >>> 16 | hi & 0xffff0000;
	}
}
function fromBI(s, words) {
	for (let i = 0; i < words; i += 2) {
		const ev = s[i];
		const od = s[i + 1];
		s[i] = shuffle32(ev & 65535 | od << 16);
		s[i + 1] = shuffle32(ev >>> 16 | od & 0xffff0000);
	}
}
function flipLC(s) {
	s[2] = ~s[2];
	s[3] = ~s[3];
	s[14] = ~s[14];
	s[15] = ~s[15];
	s[16] = ~s[16];
	s[17] = ~s[17];
	s[28] = ~s[28];
	s[29] = ~s[29];
	s[34] = ~s[34];
	s[35] = ~s[35];
	s[44] = ~s[44];
	s[45] = ~s[45];
}
function wipeScratch() {
	for (let i = 0; i < 50; i++) SHA3_SCRATCH[i] = 0;
}
function keccakP1600(s, rounds) {
	toBI(s, 50);
	flipLC(s);
	keccakP1600BI(s, rounds);
	flipLC(s);
	fromBI(s, 50);
	wipeScratch();
}
const setBytes = Uint8Array.prototype.set;
const checkRounds = (rounds) => {
	anumber(rounds, "rounds");
	if (rounds < 1 || rounds > 24) throw new Error("\"rounds\" expected integer 1..24");
};
/**
* `keccakf1600` internal permutation, additionally allows adjusting the round count.
* @param s - 5x5 Keccak state encoded as 25 lanes split into 50 uint32 words
*   in this file's local little-endian lane-word order
* @param rounds - number of rounds to execute
* @throws On wrong argument types. {@link TypeError}
* @throws On wrong argument ranges or values. {@link RangeError}
* @throws If `rounds` is outside the supported `1..24` range. {@link Error}
* @example
* Permute a Keccak state with the default 24 rounds.
* ```ts
* keccakP(new Uint32Array(50));
* ```
*/
function keccakP(s, rounds = 24) {
	if (!(s instanceof Uint32Array)) throw new TypeError("\"s\" expected Uint32Array(50), got type=" + typeof s);
	if (s.length !== 50) throw new RangeError("\"s\" expected Uint32Array(50), got length=" + s.length);
	checkRounds(rounds);
	keccakP1600(_i32(s), rounds);
}

// ../../pqc/node_modules/@noble/post-quantum/utils.js
/**
* Utilities for hex, bytearray and number handling.
* @module
*/
/*! noble-post-quantum - MIT License (c) 2024 Paul Miller (paulmillr.com) */
/**
* Asserts that a value is a byte array and optionally checks its length.
* Returns the original reference unchanged on success, and currently also accepts Node `Buffer`
* values through the upstream validator.
* This helper throws on malformed input, so APIs that must return `false` need to guard lengths
* before decoding or before calling it.
* @example
* Validate that a value is a byte array with the expected length.
* ```ts
* abytes(new Uint8Array([1]), 1);
* ```
*/
const abytesDoc = abytes;
/**
* Returns cryptographically secure random bytes.
* Requires `globalThis.crypto.getRandomValues` and throws if that API is unavailable.
* `bytesLength` is validated by the upstream helper as a non-negative integer before allocation,
* so negative and fractional values both throw instead of truncating through JS `ToIndex`.
* @param bytesLength - Number of random bytes to generate.
* @returns Fresh random bytes.
* @example
* Generate a fresh random seed.
* ```ts
* const seed = randomBytes(4);
* ```
*/
const randomBytes = randomBytes$1;
function aobject(value, title = "object") {
	if (value === null || typeof value !== "object" || Array.isArray(value) || Object.prototype.toString.call(value) !== "[object Object]") throw new TypeError(title === "object" ? "expected valid options object" : `"${title}" expected object, got type=${typeof value}`);
	return value;
}
/**
* Compares two byte arrays in a length-constant way for equal lengths.
* Inputs are validated as byte arrays; unequal lengths return `false` immediately.
* @param a - First byte array.
* @param b - Second byte array.
* @returns Whether both arrays contain the same bytes.
* @example
* Compare two byte arrays for equality.
* ```ts
* equalBytes(new Uint8Array([1]), new Uint8Array([1]));
* ```
*/
function equalBytes(a, b) {
	a = abytes(a);
	b = abytes(b);
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
	return diff === 0;
}
/**
* Copies bytes into a fresh `Uint8Array`.
* Returns a detached plain `Uint8Array` after validating that the input is real bytes.
* @param bytes - Source bytes.
* @returns Copy of the input bytes.
* @example
* Copy bytes into a fresh array.
* ```ts
* copyBytes(new Uint8Array([1, 2]));
* ```
*/
function copyBytes(bytes) {
	return new Uint8Array(abytes(bytes));
}
/**
* Validates that an options bag is an object.
* Any non-null, non-array object that is not an ArrayBuffer view is accepted, whatever its
* prototype: class instances, null-prototype records and objects from other realms all work.
* Individual option keys are read with own-property semantics by {@link checkOptKeys}.
* @param opts - Options object to validate.
* @throws On wrong argument types. {@link TypeError}
* @example
* Validate that an options bag is an object.
* ```ts
* validateOpts({});
* ```
*/
function validateOpts(opts) {
	if (isBytes(opts)) throw new TypeError("\"opts\" expected object, got Uint8Array");
	if (ArrayBuffer.isView(opts)) throw new TypeError("\"opts\" expected object, got ArrayBuffer view");
	aobject(opts, "opts");
}
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/**
* Reads one known option with own-property semantics. Own data properties and own getters are
* used; a key inherited from this realm's `Object.prototype` is prototype pollution and is
* treated as absent; a key inherited from any other prototype (e.g. `Object.create(defaults)` or
* a class getter) is rejected so it is never silently consumed.
*/
function getOwnOption(opts, key) {
	if (hasOwn(opts, key)) return opts[key];
	if (!(key in opts)) return void 0;
	for (let p = Object.getPrototypeOf(opts); p !== null; p = Object.getPrototypeOf(p)) {
		if (!hasOwn(p, key)) continue;
		if (p === Object.prototype) return void 0;
		throw new TypeError(`"${key}" option must be an own property`);
	}
}
/** Keys accepted by `verify`. */
const VER_OPT_KEYS = /* @__PURE__ */ Object.freeze(["context"]);
/** Keys accepted by `sign`. */
const SIG_OPT_KEYS = /* @__PURE__ */ Object.freeze(["context", "extraEntropy"]);
/**
* Rejects option keys the caller did not mean to set.
*
* Validating the types of known keys while ignoring unknown ones makes a typo
* indistinguishable from an omission, and for these options an omission is a
* security downgrade rather than a no-op: `{ ctx }` instead of `{ context }` signs
* with no domain separation, succeeds, and verifies for anyone who also supplies
* none. Nothing at any layer reports it. TypeScript catches this through excess
* property checks, so the exposure is JavaScript callers specifically.
*
* @param opts - Options object to check.
* @param allowed - The keys this call site accepts.
* Returns a frozen null-prototype snapshot built from own-property reads of the allowed keys, so
* later reads cannot fall through to a polluted prototype. Keys inherited from `Object.prototype`
* are ignored; known keys inherited from any other prototype throw.
* @throws If an unknown enumerable own key is present, or a known key is inherited from a
* prototype other than `Object.prototype`. {@link TypeError}
* @returns Sanitized snapshot of the known options.
* @example
* Accept a known option key. A key the list does not name, such as `ctx`, throws instead.
* ```ts
* import { checkOptKeys } from '@noble/post-quantum/utils.js';
* checkOptKeys({ context: new Uint8Array() }, ['context']);
* ```
*/
function checkOptKeys(opts, allowed) {
	validateOpts(opts);
	for (const k of Object.keys(opts)) {
		if (allowed.includes(k)) continue;
		if (opts[k] === void 0) continue;
		throw new TypeError("unexpected option \"" + String(k) + "\"; expected one of: " + allowed.join(", "));
	}
	const normalized = Object.create(null);
	for (const k of allowed) {
		const v = getOwnOption(opts, k);
		if (v !== void 0) normalized[k] = v;
	}
	return Object.freeze(normalized);
}
/**
* Validates common verification options.
* `context` itself is validated with `abytes(...)`, and individual algorithms may narrow support
* further after this shared options-object gate.
* @param opts - Verification options. See {@link VerOpts}.
* @param allowed - Keys this call site accepts. Defaults to {@link VER_OPT_KEYS}; surfaces that
* take extra keys, or take fewer, pass their own list.
* @throws On wrong argument types. {@link TypeError}
* @returns Frozen null-prototype snapshot of the validated options.
* @example
* Validate common verification options.
* ```ts
* validateVerOpts({ context: new Uint8Array([1]) });
* ```
*/
function validateVerOpts(opts, allowed = VER_OPT_KEYS) {
	const normalized = checkOptKeys(opts, allowed);
	if (normalized.context !== void 0) abytes(normalized.context, void 0, "opts.context");
	return normalized;
}
/**
* Validates common signing options.
* `extraEntropy` is validated with `abytes(...)`; exact lengths and extra algorithm-specific
* restrictions are enforced later by callers.
* @param opts - Signing options. See {@link SigOpts}.
* @param allowed - Keys this call site accepts. Defaults to {@link SIG_OPT_KEYS}; surfaces that
* take extra keys, or take fewer, pass their own list.
* @throws On wrong argument types. {@link TypeError}
* @returns Frozen null-prototype snapshot of the validated options.
* @example
* Validate common signing options.
* ```ts
* validateSigOpts({ extraEntropy: new Uint8Array([1]) });
* ```
*/
function validateSigOpts(opts, allowed = SIG_OPT_KEYS) {
	const normalized = checkOptKeys(opts, allowed);
	if (normalized.context !== void 0) abytes(normalized.context, void 0, "opts.context");
	if (normalized.extraEntropy !== false && normalized.extraEntropy !== void 0) abytes(normalized.extraEntropy, void 0, "opts.extraEntropy");
	return normalized;
}
/**
* Overwrites supported typed-array inputs with zeroes in place.
* Accepts direct typed arrays and one-level arrays of them.
* @param list - Typed arrays or one-level lists of typed arrays to clear.
* @example
* Overwrite typed arrays with zeroes.
* ```ts
* const buf = Uint8Array.of(1, 2, 3);
* cleanBytes(buf);
* ```
*/
function cleanBytes(...list) {
	for (const t of list) if (Array.isArray(t)) for (const b of t) b.fill(0);
	else t.fill(0);
}
/** Shared empty byte array used as the default context. */
const EMPTY = /* @__PURE__ */ Uint8Array.of();
/**
* Builds the domain-separated message payload for the pure sign/verify paths.
* Context length `255` is valid; only `ctx.length > 255` is rejected.
* @param msg - Message bytes.
* @param ctx - Optional context bytes.
* @returns Domain-separated message payload.
* @throws On wrong argument ranges or values. {@link RangeError}
* @example
* Build the domain-separated payload before direct signing.
* ```ts
* const payload = getMessage(new Uint8Array([1, 2]));
* ```
*/
function getMessage(msg, ctx = EMPTY) {
	abytes(msg, void 0, "msg");
	abytes(ctx, void 0, "ctx");
	if (ctx.length > 255) throw new RangeError("context should be 255 bytes or less");
	return concatBytes(new Uint8Array([0, ctx.length]), ctx, msg);
}
const oidNistP = /* @__PURE__ */ Uint8Array.from([
	6,
	9,
	96,
	134,
	72,
	1,
	101,
	3,
	4,
	2
]);
/**
* Output length, in bytes, that each XOF OID under this arc denotes.
*
* Unlike a fixed hash, an XOF's OID is a promise about the digest length: RFC 8702
* defines id-shake128 as SHAKE128 with 256-bit output and id-shake256 as SHAKE256 with
* 512-bit output, and FIPS 204 / FIPS 205 use exactly those pairings for pre-hash. Both
* bare noble-hashes defaults are half these values, so neither can be signed under its
* own OID.
*/
const XOF_OID_OUTPUT_LEN = /* @__PURE__ */ (() => ({
	"060960864801650304020b": 32,
	"060960864801650304020c": 64
}))();
/**
* Validates that a hash exposes a NIST hash OID and enough collision resistance.
* Current accepted surface is broader than the FIPS algorithm tables: any hash/XOF under the NIST
* `2.16.840.1.101.3.4.2.*` subtree is accepted if its effective `outputLen` is strong enough.
* XOF callers must pass a callable whose `outputLen` matches the digest length they actually intend
* to sign; bare `shake128` / `shake256` defaults are too short for the stronger prehash modes.
* @param hash - Hash function to validate.
* @param requiredStrength - Minimum required collision-resistance strength in bits.
* @throws If the hash metadata or collision resistance is insufficient. {@link Error}
* @example
* Validate that a hash exposes a NIST hash OID and enough collision resistance.
* ```ts
* import { sha256 } from '@noble/hashes/sha2.js';
* import { checkHash } from '@noble/post-quantum/utils.js';
* checkHash(sha256, 128);
* ```
*/
function checkHash(hash, requiredStrength = 0) {
	if (typeof hash !== "function" || typeof hash.create !== "function") throw new TypeError("\"hash\" expected hash function, got type=" + typeof hash);
	ahash(hash);
	anumber(requiredStrength, "requiredStrength");
	const oid = hash.oid;
	abytes(oid, void 0, "hash.oid");
	if (!equalBytes(oid.subarray(0, 10), oidNistP)) throw new Error("\"hash.oid\" is invalid: expected NIST hash");
	const xofLen = XOF_OID_OUTPUT_LEN[bytesToHex(oid)];
	if (xofLen !== void 0 && hash.outputLen !== xofLen) throw new Error("Pre-hash XOF output length must be " + xofLen + " bytes for this OID, got: " + hash.outputLen);
	const collisionResistance = hash.outputLen * 8 / 2;
	if (requiredStrength > collisionResistance) throw new Error("Pre-hash security strength too low: " + collisionResistance + ", required: " + requiredStrength);
}
/**
* Builds the domain-separated prehash payload for the prehash sign/verify paths.
* Validates the hash descriptor and requires the digest to match its declared output length.
* Context length `255` is valid; only `ctx.length > 255` is rejected.
* @param hash - Prehash function.
* @param msg - Message bytes.
* @param ctx - Optional context bytes.
* @returns Domain-separated prehash payload.
* @throws If the hash returns a value other than a byte array. {@link TypeError}
* @throws On wrong argument ranges or values. {@link RangeError}
* @example
* Build the domain-separated prehash payload for external hashing.
* ```ts
* import { sha256 } from '@noble/hashes/sha2.js';
* import { getMessagePrehash } from '@noble/post-quantum/utils.js';
* getMessagePrehash(sha256, new Uint8Array([1, 2]));
* ```
*/
function getMessagePrehash(hash, msg, ctx = EMPTY) {
	checkHash(hash);
	abytes(msg, void 0, "msg");
	abytes(ctx, void 0, "ctx");
	if (ctx.length > 255) throw new RangeError("context should be 255 bytes or less");
	const { outputLen, oid } = hash;
	const hashed = abytes(hash(msg), outputLen, "hash(msg)");
	return concatBytes(new Uint8Array([1, ctx.length]), ctx, oid, hashed);
}

// ../../pqc/node_modules/@noble/post-quantum/ml-dsa.js
/**
* ML-DSA: Module Lattice-based Digital Signature Algorithm from
* [FIPS-204](https://csrc.nist.gov/pubs/fips/204/ipd). A.k.a. CRYSTALS-Dilithium.
*
* Has similar internals to ML-KEM, but their keys and params are different.
* Check out [official site](https://www.pq-crystals.org/dilithium/index.shtml),
* [repo](https://github.com/pq-crystals/dilithium).
* @module
*/
/*! noble-post-quantum - MIT License (c) 2024 Paul Miller (paulmillr.com) */
/**
* Keys each internal surface accepts.
*
* `context` is deliberately absent from both. The internal functions never read it: the
* public wrappers consume it when they format `M'` and must not pass it down, because a
* key that is accepted and then not acted on is the same silent downgrade this validation
* exists to prevent. `externalMu` is the mirror case, existing here and rejected above.
* `extraEntropy` is signing-only, so verification does not take it either.
*/
const INTERNAL_SIG_OPT_KEYS = /* @__PURE__ */ Object.freeze(["extraEntropy", "externalMu"]);
const INTERNAL_VER_OPT_KEYS = /* @__PURE__ */ Object.freeze(["externalMu"]);
function validateInternalOpts(opts, allowed) {
	const normalized = checkOptKeys(opts, allowed);
	if (normalized.externalMu !== void 0) abool(normalized.externalMu, "opts.externalMu");
	return normalized;
}
const N = 256;
const Q = 8380417;
const Q_HALF = 4190208;
const ROOT_OF_UNITY = 1753;
const F = 8347681;
const F_S = -32736;
const D = 13;
const T0_BIAS = 4096;
const GAMMA1_17 = 131072;
const GAMMA1_19 = 524288;
const GAMMA2_1 = Math.floor(95232) | 0;
const GAMMA2_2 = Math.floor(261888) | 0;
/** Internal params for different versions of ML-DSA  */
/** Built-in ML-DSA parameter presets keyed by security categories `2/3/5`
* for `ml_dsa44` / `ml_dsa65` / `ml_dsa87`.
* This is only the Table 1 subset used directly here: `BETA = TAU * ETA` is derived later,
* while `C_TILDE_BYTES`, `TR_BYTES`, `CRH_BYTES`, and `securityLevel` live in the preset wrappers.
*/
const PARAMS = /* @__PURE__ */ (() => Object.freeze({
	2: Object.freeze({
		K: 4,
		L: 4,
		D,
		GAMMA1: 2 ** 17,
		GAMMA2: GAMMA2_1,
		TAU: 39,
		ETA: 2,
		OMEGA: 80
	}),
	3: Object.freeze({
		K: 6,
		L: 5,
		D,
		GAMMA1: 2 ** 19,
		GAMMA2: GAMMA2_2,
		TAU: 49,
		ETA: 4,
		OMEGA: 55
	}),
	5: Object.freeze({
		K: 8,
		L: 7,
		D,
		GAMMA1: 2 ** 19,
		GAMMA2: GAMMA2_2,
		TAU: 60,
		ETA: 2,
		OMEGA: 75
	})
}))();
const NTT_TABLES = /* @__PURE__ */ (() => {
	const pows = new Int32Array(N);
	pows[0] = 1;
	for (let i = 1; i < N; i++) pows[i] = pows[i - 1] * ROOT_OF_UNITY % Q;
	const zetasS = new Int32Array(N);
	const zetasF = new Float64Array(N);
	for (let i = 0; i < N; i++) {
		let brv = 0;
		for (let b = 0, x = i; b < 8; b++, x >>= 1) brv = brv << 1 | x & 1;
		const z = pows[brv];
		const zs = z > Q_HALF ? z - Q : z;
		zetasS[i] = zs;
		zetasF[i] = zs / Q;
	}
	const z1fRaw = pows[128] * F % Q;
	const z1fS = z1fRaw > Q_HALF ? z1fRaw - Q : z1fRaw;
	return {
		zetasS,
		zetasF,
		z1fS,
		z1fF: z1fS / Q,
		invQ: 1 / Q,
		fF: F_S / Q
	};
})();
function nttForward(a, off) {
	const { zetasS, zetasF } = NTT_TABLES;
	let k = 0;
	for (let len = 128; len >= 2; len >>= 2) {
		const half = len >> 1, step = len << 1;
		for (let start = 0; start < N; start += step) {
			const z0 = zetasS[++k], z0F = zetasF[k], k1 = k << 1;
			const z1 = zetasS[k1], z1F = zetasF[k1], z2 = zetasS[k1 + 1], z2F = zetasF[k1 + 1];
			for (let j = off + start, end = off + start + half; j < end; j++) {
				const j1 = j + half, j2 = j + len, j3 = j2 + half;
				const x0 = a[j], x1 = a[j1], x2 = a[j2], x3 = a[j3];
				const t2 = Math.imul(x2, z0) - Math.imul(x2 * z0F | 0, Q) | 0;
				const t3 = Math.imul(x3, z0) - Math.imul(x3 * z0F | 0, Q) | 0;
				const y0 = x0 + t2 | 0, y2 = x0 - t2 | 0, y1 = x1 + t3 | 0, y3 = x1 - t3 | 0;
				const u1 = Math.imul(y1, z1) - Math.imul(y1 * z1F | 0, Q) | 0;
				const u3 = Math.imul(y3, z2) - Math.imul(y3 * z2F | 0, Q) | 0;
				a[j] = y0 + u1 | 0;
				a[j1] = y0 - u1 | 0;
				a[j2] = y2 + u3 | 0;
				a[j3] = y2 - u3 | 0;
			}
		}
		k += N / len;
	}
}
function nttInverse(a, off) {
	const { zetasS, zetasF, z1fS, z1fF, fF } = NTT_TABLES;
	for (let len = 1; len < 64; len <<= 2) {
		const dbl = len << 1, step = len << 2;
		for (let start = 0, kp = 128 / len - 1; start < N; start += step, kp--) {
			const kR = kp << 1, kL = kR + 1;
			const zL = zetasS[kL], zLF = zetasF[kL], zR = zetasS[kR], zRF = zetasF[kR];
			const zP = zetasS[kp], zPF = zetasF[kp];
			for (let j = off + start, end = off + start + len; j < end; j++) {
				const j1 = j + len, j2 = j + dbl, j3 = j2 + len;
				const x0 = a[j], x1 = a[j1], x2 = a[j2], x3 = a[j3];
				const y0 = x0 + x1 | 0, d0 = x1 - x0 | 0;
				const y1 = Math.imul(d0, zL) - Math.imul(d0 * zLF | 0, Q) | 0;
				const y2 = x2 + x3 | 0, d1 = x3 - x2 | 0;
				const y3 = Math.imul(d1, zR) - Math.imul(d1 * zRF | 0, Q) | 0;
				a[j] = y0 + y2 | 0;
				const d2 = y2 - y0 | 0;
				a[j2] = Math.imul(d2, zP) - Math.imul(d2 * zPF | 0, Q) | 0;
				a[j1] = y1 + y3 | 0;
				const d3 = y3 - y1 | 0;
				a[j3] = Math.imul(d3, zP) - Math.imul(d3 * zPF | 0, Q) | 0;
			}
		}
	}
	const zL = zetasS[3], zLF = zetasF[3], zR = zetasS[2], zRF = zetasF[2];
	for (let j = off, end = off + 64; j < end; j++) {
		const j1 = j + 64, j2 = j + 128, j3 = j + 192;
		const x0 = a[j], x1 = a[j1], x2 = a[j2], x3 = a[j3];
		const y0 = x0 + x1 | 0, d0 = x1 - x0 | 0;
		const y1 = Math.imul(d0, zL) - Math.imul(d0 * zLF | 0, Q) | 0;
		const y2 = x2 + x3 | 0, d1 = x3 - x2 | 0;
		const y3 = Math.imul(d1, zR) - Math.imul(d1 * zRF | 0, Q) | 0;
		const s0 = y0 + y2 | 0, d2 = y2 - y0 | 0;
		a[j] = Math.imul(s0, F_S) - Math.imul(s0 * fF | 0, Q) | 0;
		a[j2] = Math.imul(d2, z1fS) - Math.imul(d2 * z1fF | 0, Q) | 0;
		const s1 = y1 + y3 | 0, d3 = y3 - y1 | 0;
		a[j1] = Math.imul(s1, F_S) - Math.imul(s1 * fF | 0, Q) | 0;
		a[j3] = Math.imul(d3, z1fS) - Math.imul(d3 * z1fF | 0, Q) | 0;
	}
}
function mulNTTInto(dst, a, aOff, b) {
	const { invQ } = NTT_TABLES;
	for (let i = 0; i < N; i++) {
		const ai = a[aOff + i];
		const bi = b[i];
		const q = ai * bi * invQ | 0;
		dst[i] = Math.imul(ai, bi) - Math.imul(q, Q) | 0;
	}
}
function polyChknormCentered(p, off, B) {
	let bad = 0;
	for (let i = off; i < off + N; i++) {
		const v = p[i];
		const m = v >> 31;
		const abs = (v ^ m) - m;
		bad |= B - 1 - abs >> 31;
	}
	return bad !== 0;
}
function polyCenter(p) {
	for (let c = 0; c < N; c++) {
		let t = p[c];
		t = t + (t >> 31 & Q) | 0;
		p[c] = t - (Q_HALF - t >> 31 & Q) | 0;
	}
}
function power2RoundInto(t1, t0, t, s2, s2Off) {
	for (let c = 0; c < N; c++) {
		let v = t[c] + s2[s2Off + c] | 0;
		v = v + (v >> 31 & Q) | 0;
		v = v + (v >> 31 & Q) | 0;
		v = v - (8380416 - v >> 31 & Q) | 0;
		const r1 = v + 4095 >> D;
		t1[c] = r1;
		t0[c] = v - (r1 << D);
	}
}
function packT1(out, outOff, p) {
	for (let i = 0; i < 64; i++) {
		const j = i << 2, o = outOff + i * 5;
		const t0 = p[j], t1 = p[j + 1], t2 = p[j + 2], t3 = p[j + 3];
		out[o] = t0;
		out[o + 1] = t0 >> 8 | t1 << 2;
		out[o + 2] = t1 >> 6 | t2 << 4;
		out[o + 3] = t2 >> 4 | t3 << 6;
		out[o + 4] = t3 >> 2;
	}
}
function unpackT1(out, src, srcOff) {
	for (let i = 0; i < 64; i++) {
		const j = i << 2, o = srcOff + i * 5;
		const b0 = src[o], b1 = src[o + 1], b2 = src[o + 2], b3 = src[o + 3], b4 = src[o + 4];
		out[j] = b0 | (b1 & 3) << 8;
		out[j + 1] = b1 >> 2 | (b2 & 15) << 6;
		out[j + 2] = b2 >> 4 | (b3 & 63) << 4;
		out[j + 3] = b3 >> 6 | b4 << 2;
	}
}
function packT0(out, outOff, p) {
	for (let i = 0; i < 32; i++) {
		const j = i << 3, o = outOff + i * 13;
		const t0 = T0_BIAS - p[j], t1 = T0_BIAS - p[j + 1], t2 = T0_BIAS - p[j + 2], t3 = T0_BIAS - p[j + 3], t4 = T0_BIAS - p[j + 4], t5 = T0_BIAS - p[j + 5], t6 = T0_BIAS - p[j + 6], t7 = T0_BIAS - p[j + 7];
		out[o] = t0;
		out[o + 1] = t0 >> 8 | t1 << 5;
		out[o + 2] = t1 >> 3;
		out[o + 3] = t1 >> 11 | t2 << 2;
		out[o + 4] = t2 >> 6 | t3 << 7;
		out[o + 5] = t3 >> 1;
		out[o + 6] = t3 >> 9 | t4 << 4;
		out[o + 7] = t4 >> 4;
		out[o + 8] = t4 >> 12 | t5 << 1;
		out[o + 9] = t5 >> 7 | t6 << 6;
		out[o + 10] = t6 >> 2;
		out[o + 11] = t6 >> 10 | t7 << 3;
		out[o + 12] = t7 >> 5;
	}
}
function unpackT0(out, outOff, src, srcOff) {
	for (let i = 0; i < 32; i++) {
		const j = outOff + (i << 3), o = srcOff + i * 13;
		const b0 = src[o], b1 = src[o + 1], b2 = src[o + 2], b3 = src[o + 3], b4 = src[o + 4], b5 = src[o + 5], b6 = src[o + 6], b7 = src[o + 7], b8 = src[o + 8], b9 = src[o + 9], b10 = src[o + 10], b11 = src[o + 11], b12 = src[o + 12];
		out[j] = T0_BIAS - (b0 | (b1 & 31) << 8);
		out[j + 1] = T0_BIAS - (b1 >> 5 | b2 << 3 | (b3 & 3) << 11);
		out[j + 2] = T0_BIAS - (b3 >> 2 | (b4 & 127) << 6);
		out[j + 3] = T0_BIAS - (b4 >> 7 | b5 << 1 | (b6 & 15) << 9);
		out[j + 4] = T0_BIAS - (b6 >> 4 | b7 << 4 | (b8 & 1) << 12);
		out[j + 5] = T0_BIAS - (b8 >> 1 | (b9 & 63) << 7);
		out[j + 6] = T0_BIAS - (b9 >> 6 | b10 << 2 | (b11 & 7) << 10);
		out[j + 7] = T0_BIAS - (b11 >> 3 | b12 << 5);
	}
}
function packEta2(out, outOff, p, pOff) {
	for (let i = 0; i < 32; i++) {
		const j = pOff + (i << 3), o = outOff + i * 3;
		const t0 = 2 - p[j], t1 = 2 - p[j + 1], t2 = 2 - p[j + 2], t3 = 2 - p[j + 3], t4 = 2 - p[j + 4], t5 = 2 - p[j + 5], t6 = 2 - p[j + 6], t7 = 2 - p[j + 7];
		out[o] = t0 | t1 << 3 | t2 << 6;
		out[o + 1] = t2 >> 2 | t3 << 1 | t4 << 4 | t5 << 7;
		out[o + 2] = t5 >> 1 | t6 << 2 | t7 << 5;
	}
}
function unpackEta2(out, outOff, src, srcOff) {
	for (let i = 0; i < 32; i++) {
		const j = outOff + (i << 3), o = srcOff + i * 3;
		const b0 = src[o], b1 = src[o + 1], b2 = src[o + 2];
		const t0 = b0 & 7, t1 = b0 >> 3 & 7, t2 = b0 >> 6 | (b1 & 1) << 2, t3 = b1 >> 1 & 7, t4 = b1 >> 4 & 7, t5 = b1 >> 7 | (b2 & 3) << 1, t6 = b2 >> 2 & 7, t7 = b2 >> 5;
		if ((t0 | t1 | t2 | t3 | t4 | t5 | t6 | t7) > 4 && (t0 > 4 || t1 > 4 || t2 > 4 || t3 > 4 || t4 > 4 || t5 > 4 || t6 > 4 || t7 > 4)) throw new Error("malformed key s1/s2 outside of ETA range [-2, 2]");
		out[j] = 2 - t0;
		out[j + 1] = 2 - t1;
		out[j + 2] = 2 - t2;
		out[j + 3] = 2 - t3;
		out[j + 4] = 2 - t4;
		out[j + 5] = 2 - t5;
		out[j + 6] = 2 - t6;
		out[j + 7] = 2 - t7;
	}
}
function packEta4(out, outOff, p, pOff) {
	for (let i = 0; i < 128; i++) {
		const j = pOff + (i << 1), o = outOff + i;
		out[o] = 4 - p[j] | 4 - p[j + 1] << 4;
	}
}
function unpackEta4(out, outOff, src, srcOff) {
	for (let i = 0; i < 128; i++) {
		const j = outOff + (i << 1);
		const b0 = src[srcOff + i];
		const t0 = b0 & 15, t1 = b0 >> 4;
		if (t0 > 8 || t1 > 8) throw new Error("malformed key s1/s2 outside of ETA range [-4, 4]");
		out[j] = 4 - t0;
		out[j + 1] = 4 - t1;
	}
}
function packZ18(out, outOff, p, pOff) {
	for (let i = 0; i < 64; i++) {
		const j = pOff + (i << 2), o = outOff + i * 9;
		const t0 = GAMMA1_17 - p[j], t1 = GAMMA1_17 - p[j + 1], t2 = GAMMA1_17 - p[j + 2], t3 = GAMMA1_17 - p[j + 3];
		out[o] = t0;
		out[o + 1] = t0 >> 8;
		out[o + 2] = t0 >> 16 | t1 << 2;
		out[o + 3] = t1 >> 6;
		out[o + 4] = t1 >> 14 | t2 << 4;
		out[o + 5] = t2 >> 4;
		out[o + 6] = t2 >> 12 | t3 << 6;
		out[o + 7] = t3 >> 2;
		out[o + 8] = t3 >> 10;
	}
}
function unpackZ18(out, outOff, src, srcOff) {
	for (let i = 0; i < 64; i++) {
		const j = outOff + (i << 2), o = srcOff + i * 9;
		const b0 = src[o], b1 = src[o + 1], b2 = src[o + 2], b3 = src[o + 3], b4 = src[o + 4], b5 = src[o + 5], b6 = src[o + 6], b7 = src[o + 7], b8 = src[o + 8];
		out[j] = GAMMA1_17 - (b0 | b1 << 8 | (b2 & 3) << 16);
		out[j + 1] = GAMMA1_17 - (b2 >> 2 | b3 << 6 | (b4 & 15) << 14);
		out[j + 2] = GAMMA1_17 - (b4 >> 4 | b5 << 4 | (b6 & 63) << 12);
		out[j + 3] = GAMMA1_17 - (b6 >> 6 | b7 << 2 | b8 << 10);
	}
}
function packZ20(out, outOff, p, pOff) {
	for (let i = 0; i < 128; i++) {
		const j = pOff + (i << 1), o = outOff + i * 5;
		const t0 = GAMMA1_19 - p[j], t1 = GAMMA1_19 - p[j + 1];
		out[o] = t0;
		out[o + 1] = t0 >> 8;
		out[o + 2] = t0 >> 16 | t1 << 4;
		out[o + 3] = t1 >> 4;
		out[o + 4] = t1 >> 12;
	}
}
function unpackZ20(out, outOff, src, srcOff) {
	for (let i = 0; i < 128; i++) {
		const j = outOff + (i << 1), o = srcOff + i * 5;
		const b0 = src[o], b1 = src[o + 1], b2 = src[o + 2], b3 = src[o + 3], b4 = src[o + 4];
		out[j] = GAMMA1_19 - (b0 | b1 << 8 | (b2 & 15) << 16);
		out[j + 1] = GAMMA1_19 - (b2 >> 4 | b3 << 4 | b4 << 12);
	}
}
function newSponge() {
	const buf = /* @__PURE__ */ new ArrayBuffer(200);
	return {
		st: new Uint8Array(buf),
		st32: new Uint32Array(buf)
	};
}
function permute(st32) {
	swap32IfBE(st32);
	keccakP(st32);
	swap32IfBE(st32);
}
function shake256Absorb(sp, in1, in2, in3) {
	const { st, st32 } = sp;
	st32.fill(0);
	let pos = 0;
	const absorb = (buf) => {
		const len = buf.length;
		let i = 0;
		if (pos === 0 && (buf.byteOffset & 3) === 0 && len >= 136) {
			const b32 = new Uint32Array(buf.buffer, buf.byteOffset, len >> 2);
			let w = 0;
			while (len - i >= 136) {
				for (let k = 0; k < 34; k++) st32[k] ^= b32[w + k];
				permute(st32);
				w += 34;
				i += 136;
			}
		}
		while (i < len) {
			st[pos++] ^= buf[i++];
			if (pos === 136) {
				permute(st32);
				pos = 0;
			}
		}
	};
	absorb(in1);
	if (in2) absorb(in2);
	if (in3) absorb(in3);
	st[pos] ^= 31;
	st[135] ^= 128;
	permute(st32);
}
function shake256Fixed(sp, in1, in2, in3, out) {
	shake256Absorb(sp, in1, in2, in3);
	const { st, st32 } = sp;
	let pos = 0;
	const len = out.length;
	while (pos < len) {
		if (pos > 0) permute(st32);
		const take = Math.min(136, len - pos);
		out.set(st.subarray(0, take), pos);
		pos += take;
	}
}
function expandPolyA(sp, rho, j, i, out, outOff) {
	const { st, st32 } = sp;
	st32.fill(0);
	st.set(rho, 0);
	st[32] = j;
	st[33] = i;
	st[34] = 31;
	st[167] = 128;
	let cnt = 0;
	while (cnt < N) {
		permute(st32);
		for (let p = 0; p < 168 && cnt < N; p += 3) {
			const t = (st[p] | st[p + 1] << 8 | st[p + 2] << 16) & 8388607;
			if (t < Q) out[outOff + cnt++] = t;
		}
	}
}
function expandPolyAMAC(sp, rho, j, i, acc, sHat, sOff) {
	const { st, st32 } = sp;
	st32.fill(0);
	st.set(rho, 0);
	st[32] = j;
	st[33] = i;
	st[34] = 31;
	st[167] = 128;
	let cnt = 0;
	while (cnt < N) {
		permute(st32);
		for (let p = 0; p < 168 && cnt < N; p += 3) {
			const t = (st[p] | st[p + 1] << 8 | st[p + 2] << 16) & 8388607;
			if (t < Q) {
				acc[cnt] += t * sHat[sOff + cnt];
				cnt++;
			}
		}
	}
}
function expandEta(sp, rhoPrime, nonce, eta, out, outOff) {
	const { st, st32 } = sp;
	st32.fill(0);
	st.set(rhoPrime, 0);
	st[64] = nonce & 255;
	st[65] = nonce >> 8 & 255;
	st[66] = 31;
	st[135] = 128;
	let cnt = 0;
	if (eta === 2) while (cnt < N) {
		permute(st32);
		for (let p = 0; p < 136 && cnt < N; p++) {
			const b = st[p];
			const t0 = b & 15;
			const t1 = b >> 4;
			if (t0 < 15) out[outOff + cnt++] = 2 - (t0 - (205 * t0 >> 10) * 5);
			if (t1 < 15 && cnt < N) out[outOff + cnt++] = 2 - (t1 - (205 * t1 >> 10) * 5);
		}
	}
	else while (cnt < N) {
		permute(st32);
		for (let p = 0; p < 136 && cnt < N; p++) {
			const b = st[p];
			const t0 = b & 15;
			const t1 = b >> 4;
			if (t0 < 9) out[outOff + cnt++] = 4 - t0;
			if (t1 < 9 && cnt < N) out[outOff + cnt++] = 4 - t1;
		}
	}
}
function sampleInBall(sp, seed, tau, out) {
	out.fill(0);
	shake256Absorb(sp, seed, null, null);
	const { st, st32 } = sp;
	let signsLo = (st[0] | st[1] << 8 | st[2] << 16 | st[3] << 24) >>> 0;
	let signsHi = (st[4] | st[5] << 8 | st[6] << 16 | st[7] << 24) >>> 0;
	let pos = 8;
	const start = N - tau;
	for (let i = start; i < N; i++) {
		let b;
		do {
			if (pos >= 136) {
				permute(st32);
				pos = 0;
			}
			b = st[pos++];
		} while (b > i);
		out[i] = out[b];
		const bit = i - start < 32 ? signsLo & 1 : signsHi & 1;
		if (i - start < 32) signsLo >>>= 1;
		else signsHi >>>= 1;
		out[b] = 1 - (bit << 1);
	}
}
function getRounding(GAMMA2) {
	const isGamma2_2 = GAMMA2 === GAMMA2_2;
	const ALPHA = 2 * GAMMA2;
	const highBitsAndPackW1 = (w, wOff, w1, w1Out, w1PackOff) => {
		if (isGamma2_2) for (let c = 0; c < N; c += 2) {
			let v0 = w[wOff + c];
			v0 = v0 + (v0 >> 31 & Q) | 0;
			v0 = v0 - (8380416 - v0 >> 31 & Q) | 0;
			w[wOff + c] = v0;
			const h0 = Math.imul(v0 + 127 >> 7, 1025) + (1 << 21) >> 22 & 15;
			w1[wOff + c] = h0;
			let v1 = w[wOff + c + 1];
			v1 = v1 + (v1 >> 31 & Q) | 0;
			v1 = v1 - (8380416 - v1 >> 31 & Q) | 0;
			w[wOff + c + 1] = v1;
			const h1 = Math.imul(v1 + 127 >> 7, 1025) + (1 << 21) >> 22 & 15;
			w1[wOff + c + 1] = h1;
			w1Out[w1PackOff++] = h0 | h1 << 4;
		}
		else for (let c = 0; c < N; c += 4) {
			let v0 = w[wOff + c];
			v0 = v0 + (v0 >> 31 & Q) | 0;
			v0 = v0 - (8380416 - v0 >> 31 & Q) | 0;
			w[wOff + c] = v0;
			let h0 = Math.imul(v0 + 127 >> 7, 11275) + (1 << 23) >> 24;
			h0 ^= 43 - h0 >> 31 & h0;
			w1[wOff + c] = h0;
			let v1 = w[wOff + c + 1];
			v1 = v1 + (v1 >> 31 & Q) | 0;
			v1 = v1 - (8380416 - v1 >> 31 & Q) | 0;
			w[wOff + c + 1] = v1;
			let h1 = Math.imul(v1 + 127 >> 7, 11275) + (1 << 23) >> 24;
			h1 ^= 43 - h1 >> 31 & h1;
			w1[wOff + c + 1] = h1;
			let v2 = w[wOff + c + 2];
			v2 = v2 + (v2 >> 31 & Q) | 0;
			v2 = v2 - (8380416 - v2 >> 31 & Q) | 0;
			w[wOff + c + 2] = v2;
			let h2 = Math.imul(v2 + 127 >> 7, 11275) + (1 << 23) >> 24;
			h2 ^= 43 - h2 >> 31 & h2;
			w1[wOff + c + 2] = h2;
			let v3 = w[wOff + c + 3];
			v3 = v3 + (v3 >> 31 & Q) | 0;
			v3 = v3 - (8380416 - v3 >> 31 & Q) | 0;
			w[wOff + c + 3] = v3;
			let h3 = Math.imul(v3 + 127 >> 7, 11275) + (1 << 23) >> 24;
			h3 ^= 43 - h3 >> 31 & h3;
			w1[wOff + c + 3] = h3;
			w1Out[w1PackOff++] = h0 | h1 << 6;
			w1Out[w1PackOff++] = h1 >> 2 | h2 << 4;
			w1Out[w1PackOff++] = h2 >> 4 | h3 << 2;
		}
	};
	const lowBitsSub = (r0All, rOff, w, cs2) => {
		if (isGamma2_2) for (let c = 0; c < N; c++) {
			let t = cs2[c];
			t = t + (t >> 31 & Q) | 0;
			t = t - (Q_HALF - t >> 31 & Q) | 0;
			let v = w[rOff + c] - t | 0;
			v = v + (v >> 31 & Q) | 0;
			v = v - (8380416 - v >> 31 & Q) | 0;
			const a1 = Math.imul(v + 127 >> 7, 1025) + (1 << 21) >> 22 & 15;
			let a0 = v - Math.imul(a1, ALPHA) | 0;
			a0 = a0 - (Q_HALF - a0 >> 31 & Q) | 0;
			r0All[rOff + c] = a0;
		}
		else for (let c = 0; c < N; c++) {
			let t = cs2[c];
			t = t + (t >> 31 & Q) | 0;
			t = t - (Q_HALF - t >> 31 & Q) | 0;
			let v = w[rOff + c] - t | 0;
			v = v + (v >> 31 & Q) | 0;
			v = v - (8380416 - v >> 31 & Q) | 0;
			let a1 = Math.imul(v + 127 >> 7, 11275) + (1 << 23) >> 24;
			a1 ^= 43 - a1 >> 31 & a1;
			let a0 = v - Math.imul(a1, ALPHA) | 0;
			a0 = a0 - (Q_HALF - a0 >> 31 & Q) | 0;
			r0All[rOff + c] = a0;
		}
	};
	const useHintAndPackW1 = (wApprox, hRow, w1Out, w1PackOff) => {
		if (isGamma2_2) for (let c = 0; c < N; c += 2) {
			let v0 = wApprox[c];
			v0 = v0 + (v0 >> 31 & Q) | 0;
			v0 = v0 - (8380416 - v0 >> 31 & Q) | 0;
			let a10 = Math.imul(v0 + 127 >> 7, 1025) + (1 << 21) >> 22 & 15;
			if (hRow[c]) {
				let a00 = v0 - Math.imul(a10, ALPHA) | 0;
				a00 = a00 - (Q_HALF - a00 >> 31 & Q) | 0;
				a10 = a00 > 0 ? a10 + 1 & 15 : a10 - 1 & 15;
			}
			let v1 = wApprox[c + 1];
			v1 = v1 + (v1 >> 31 & Q) | 0;
			v1 = v1 - (8380416 - v1 >> 31 & Q) | 0;
			let a11 = Math.imul(v1 + 127 >> 7, 1025) + (1 << 21) >> 22 & 15;
			if (hRow[c + 1]) {
				let a01 = v1 - Math.imul(a11, ALPHA) | 0;
				a01 = a01 - (Q_HALF - a01 >> 31 & Q) | 0;
				a11 = a01 > 0 ? a11 + 1 & 15 : a11 - 1 & 15;
			}
			w1Out[w1PackOff++] = a10 | a11 << 4;
		}
		else {
			const useOne = (idx) => {
				let v = wApprox[idx];
				v = v + (v >> 31 & Q) | 0;
				v = v - (8380416 - v >> 31 & Q) | 0;
				let a1 = Math.imul(v + 127 >> 7, 11275) + (1 << 23) >> 24;
				a1 ^= 43 - a1 >> 31 & a1;
				if (hRow[idx]) {
					let a0 = v - Math.imul(a1, ALPHA) | 0;
					a0 = a0 - (Q_HALF - a0 >> 31 & Q) | 0;
					a1 = a0 > 0 ? a1 === 43 ? 0 : a1 + 1 : a1 === 0 ? 43 : a1 - 1;
				}
				return a1;
			};
			for (let c = 0; c < N; c += 4) {
				const a0 = useOne(c);
				const a1 = useOne(c + 1);
				const a2 = useOne(c + 2);
				const a3 = useOne(c + 3);
				w1Out[w1PackOff++] = a0 | a1 << 6;
				w1Out[w1PackOff++] = a1 >> 2 | a2 << 4;
				w1Out[w1PackOff++] = a2 >> 4 | a3 << 2;
			}
		}
	};
	return {
		highBitsAndPackW1,
		lowBitsSub,
		useHintAndPackW1
	};
}
function getDilithium(opts_) {
	const opts = opts_;
	const { K, L, GAMMA1, GAMMA2, TAU, ETA, OMEGA } = opts;
	const { CRH_BYTES, TR_BYTES, C_TILDE_BYTES, securityLevel } = opts;
	if (![2, 4].includes(ETA)) throw new Error("Wrong ETA");
	if (![GAMMA1_17, GAMMA1_19].includes(GAMMA1)) throw new Error("Wrong GAMMA1");
	if (![GAMMA2_1, GAMMA2_2].includes(GAMMA2)) throw new Error("Wrong GAMMA2");
	const BETA = TAU * ETA;
	const isGamma2_2 = GAMMA2 === GAMMA2_2;
	const INV_Q = 1 / Q;
	const { highBitsAndPackW1, lowBitsSub, useHintAndPackW1 } = getRounding(GAMMA2);
	const ETA_POLY_BYTES = ETA === 2 ? 96 : 128;
	const Z_POLY_BYTES = GAMMA1 === GAMMA1_17 ? 576 : 640;
	const W1_POLY_BYTES = isGamma2_2 ? 128 : 192;
	const PK_LEN = 32 + K * 320;
	const SK_LEN = 64 + TR_BYTES + (L + K) * ETA_POLY_BYTES + K * 416;
	const SIG_LEN = C_TILDE_BYTES + L * Z_POLY_BYTES + OMEGA + K;
	const packEta = ETA === 2 ? packEta2 : packEta4;
	const unpackEta = ETA === 2 ? unpackEta2 : unpackEta4;
	const packZ = GAMMA1 === GAMMA1_17 ? packZ18 : packZ20;
	const unpackZ = GAMMA1 === GAMMA1_17 ? unpackZ18 : unpackZ20;
	const matRowMul = (w, wOff, A, aRow, z) => {
		const a0 = aRow;
		const a1 = aRow + 256;
		const a2 = aRow + 512;
		const a3 = aRow + 768;
		if (L === 7) {
			const a4 = aRow + 1024;
			const a5 = aRow + 1280;
			const a6 = aRow + 1536;
			for (let c = 0; c < N; c++) {
				const sum = A[a0 + c] * z[c] + A[a1 + c] * z[256 + c] + A[a2 + c] * z[512 + c] + A[a3 + c] * z[768 + c] + A[a4 + c] * z[1024 + c] + A[a5 + c] * z[1280 + c] + A[a6 + c] * z[1536 + c];
				w[wOff + c] = sum - (sum * INV_Q | 0) * Q | 0;
			}
		} else if (L === 5) {
			const a4 = aRow + 1024;
			for (let c = 0; c < N; c++) {
				const sum = A[a0 + c] * z[c] + A[a1 + c] * z[256 + c] + A[a2 + c] * z[512 + c] + A[a3 + c] * z[768 + c] + A[a4 + c] * z[1024 + c];
				w[wOff + c] = sum - (sum * INV_Q | 0) * Q | 0;
			}
		} else for (let c = 0; c < N; c++) {
			const sum = A[a0 + c] * z[c] + A[a1 + c] * z[256 + c] + A[a2 + c] * z[512 + c] + A[a3 + c] * z[768 + c];
			w[wOff + c] = sum - (sum * INV_Q | 0) * Q | 0;
		}
	};
	const expandMask = (sp, rhoPrime, kappa, maskBuf, out, outOff) => {
		const { st, st32 } = sp;
		st32.fill(0);
		st.set(rhoPrime, 0);
		st[64] = kappa & 255;
		st[65] = kappa >> 8 & 255;
		st[66] = 31;
		st[135] = 128;
		let off = 0;
		for (let b = 0; b < 4; b++) {
			permute(st32);
			maskBuf.set(st.subarray(0, 136), off);
			off += 136;
		}
		permute(st32);
		maskBuf.set(st.subarray(0, Z_POLY_BYTES - 544), off);
		unpackZ(out, outOff, maskBuf, 0);
	};
	const signRandBytes = 32;
	const internal = Object.freeze({
		info: Object.freeze({ type: "internal-ml-dsa" }),
		lengths: Object.freeze({
			secretKey: SK_LEN,
			publicKey: PK_LEN,
			seed: 32,
			signature: SIG_LEN,
			signRand: signRandBytes
		}),
		keygen: (seed) => {
			const seedDst = /* @__PURE__ */ new Uint8Array(34);
			const randSeed = seed === void 0;
			if (randSeed) seed = randomBytes(32);
			abytesDoc(seed, 32, "seed");
			seedDst.set(seed);
			if (randSeed) cleanBytes(seed);
			seedDst[32] = K;
			seedDst[33] = L;
			const sp = newSponge();
			const seedExpanded = /* @__PURE__ */ new Uint8Array(128);
			const s1 = new Int32Array(L * N);
			const s2 = new Int32Array(K * N);
			const s1Hat = new Int32Array(L * N);
			const acc = new Float64Array(N);
			const t = new Int32Array(N);
			const t0 = new Int32Array(N);
			const t1 = new Int32Array(N);
			try {
				shake256Fixed(sp, seedDst, null, null, seedExpanded);
				const rho = seedExpanded.subarray(0, 32);
				const rhoPrime = seedExpanded.subarray(32, 96);
				const K_ = seedExpanded.subarray(96, 128);
				for (let i = 0; i < L; i++) expandEta(sp, rhoPrime, i, ETA, s1, i * N);
				for (let i = 0; i < K; i++) expandEta(sp, rhoPrime, L + i, ETA, s2, i * N);
				s1Hat.set(s1);
				for (let i = 0; i < L; i++) nttForward(s1Hat, i * N);
				const publicKey = new Uint8Array(PK_LEN);
				publicKey.set(rho, 0);
				const secretKey = new Uint8Array(SK_LEN);
				secretKey.set(rho, 0);
				secretKey.set(K_, 32);
				let skOff = 64 + TR_BYTES;
				for (let i = 0; i < L; i++, skOff += ETA_POLY_BYTES) packEta(secretKey, skOff, s1, i * N);
				for (let i = 0; i < K; i++, skOff += ETA_POLY_BYTES) packEta(secretKey, skOff, s2, i * N);
				for (let i = 0, pkOff = 32; i < K; i++, pkOff += 320, skOff += 416) {
					acc.fill(0);
					for (let j = 0; j < L; j++) expandPolyAMAC(sp, rho, j, i, acc, s1Hat, j * N);
					for (let c = 0; c < N; c++) {
						const s = acc[c];
						t[c] = s - (s * INV_Q | 0) * Q | 0;
					}
					nttInverse(t, 0);
					power2RoundInto(t1, t0, t, s2, i * N);
					packT1(publicKey, pkOff, t1);
					packT0(secretKey, skOff, t0);
				}
				shake256Fixed(sp, publicKey, null, null, secretKey.subarray(64, 64 + TR_BYTES));
				return {
					publicKey,
					secretKey
				};
			} finally {
				cleanBytes(sp.st, seedDst, seedExpanded, s1, s2, s1Hat, t, t0, t1);
				acc.fill(0);
			}
		},
		getPublicKey: (secretKey) => {
			abytesDoc(secretKey, SK_LEN, "secretKey");
			const rho = secretKey.subarray(0, 32);
			const sp = newSponge();
			const s1Hat = new Int32Array(L * N);
			const s2 = new Int32Array(K * N);
			const acc = new Float64Array(N);
			const tmp = new Int32Array(N);
			const t1 = new Int32Array(N);
			try {
				let off = 64 + TR_BYTES;
				for (let i = 0; i < L; i++, off += ETA_POLY_BYTES) {
					unpackEta(s1Hat, i * N, secretKey, off);
					nttForward(s1Hat, i * N);
				}
				for (let i = 0; i < K; i++, off += ETA_POLY_BYTES) unpackEta(s2, i * N, secretKey, off);
				const publicKey = new Uint8Array(PK_LEN);
				publicKey.set(rho, 0);
				for (let i = 0, pkOff = 32; i < K; i++, pkOff += 320) {
					acc.fill(0);
					for (let j = 0; j < L; j++) expandPolyAMAC(sp, rho, j, i, acc, s1Hat, j * N);
					for (let c = 0; c < N; c++) {
						const s = acc[c];
						tmp[c] = s - (s * INV_Q | 0) * Q | 0;
					}
					nttInverse(tmp, 0);
					power2RoundInto(t1, tmp, tmp, s2, i * N);
					packT1(publicKey, pkOff, t1);
				}
				return publicKey;
			} finally {
				cleanBytes(sp.st, s1Hat, s2, tmp, t1);
				acc.fill(0);
			}
		},
		sign: (msg, secretKey, opts = {}) => {
			opts = validateSigOpts(opts, INTERNAL_SIG_OPT_KEYS);
			opts = validateInternalOpts(opts, INTERNAL_SIG_OPT_KEYS);
			const { extraEntropy: random, externalMu = false } = opts;
			if (externalMu) abytesDoc(msg, CRH_BYTES, "mu");
			else abytesDoc(msg, void 0, "msg");
			const ownRnd = random === false || random === void 0;
			const rnd = random === false ? /* @__PURE__ */ new Uint8Array(32) : random === void 0 ? randomBytes(signRandBytes) : random;
			abytesDoc(rnd, 32, "extraEntropy");
			const s1Hat = new Int32Array(L * N);
			const s2Hat = new Int32Array(K * N);
			const t0Hat = new Int32Array(K * N);
			try {
				abytesDoc(secretKey, SK_LEN, "secretKey");
				let off = 64 + TR_BYTES;
				for (let i = 0; i < L; i++, off += ETA_POLY_BYTES) {
					unpackEta(s1Hat, i * N, secretKey, off);
					nttForward(s1Hat, i * N);
				}
				for (let i = 0; i < K; i++, off += ETA_POLY_BYTES) {
					unpackEta(s2Hat, i * N, secretKey, off);
					nttForward(s2Hat, i * N);
				}
				for (let i = 0; i < K; i++, off += 416) {
					unpackT0(t0Hat, i * N, secretKey, off);
					nttForward(t0Hat, i * N);
				}
			} catch (error) {
				cleanBytes(s1Hat, s2Hat, t0Hat);
				if (ownRnd) cleanBytes(rnd);
				throw error;
			}
			const rho = secretKey.subarray(0, 32);
			const _K = secretKey.subarray(32, 64);
			const tr = secretKey.subarray(64, 64 + TR_BYTES);
			const sp = newSponge();
			const A = new Int32Array(K * L * N);
			const mu = externalMu ? msg : new Uint8Array(CRH_BYTES);
			const rhoprime = new Uint8Array(CRH_BYTES);
			const maskBuf = new Uint8Array(Z_POLY_BYTES);
			const y = new Int32Array(L * N);
			const zNtt = new Int32Array(L * N);
			const w = new Int32Array(K * N);
			const w1 = new Uint8Array(K * N);
			const cTildeIn = new Uint8Array(CRH_BYTES + K * W1_POLY_BYTES);
			const cTilde = new Uint8Array(C_TILDE_BYTES);
			const cHat = new Int32Array(N);
			const zOut = new Int32Array(L * N);
			const tmp = new Int32Array(N);
			const r0All = new Int32Array(K * N);
			const hintBuf = new Uint8Array(OMEGA + K);
			try {
				for (let i = 0; i < K; i++) for (let j = 0; j < L; j++) expandPolyA(sp, rho, j, i, A, (i * L + j) * N);
				if (!externalMu) shake256Fixed(sp, tr, msg, null, mu);
				shake256Fixed(sp, _K, rnd, mu, rhoprime);
				if (ownRnd) cleanBytes(rnd);
				cTildeIn.set(mu, 0);
				main_loop: for (let kappa = 0;;) {
					for (let i = 0; i < L; i++, kappa++) expandMask(sp, rhoprime, kappa, maskBuf, y, i * N);
					zNtt.set(y);
					for (let i = 0; i < L; i++) nttForward(zNtt, i * N);
					for (let i = 0, w1PackOff = CRH_BYTES; i < K; i++, w1PackOff += W1_POLY_BYTES) {
						const wOff = i * N;
						matRowMul(w, wOff, A, i * L * N, zNtt);
						nttInverse(w, wOff);
						highBitsAndPackW1(w, wOff, w1, cTildeIn, w1PackOff);
					}
					shake256Fixed(sp, cTildeIn, null, null, cTilde);
					sampleInBall(sp, cTilde, TAU, cHat);
					nttForward(cHat, 0);
					for (let i = 0; i < L; i++) {
						const zOff = i * N;
						mulNTTInto(tmp, s1Hat, zOff, cHat);
						nttInverse(tmp, 0);
						polyCenter(tmp);
						for (let c = 0; c < N; c++) zOut[zOff + c] = tmp[c] + y[zOff + c] | 0;
						if (polyChknormCentered(zOut, zOff, GAMMA1 - BETA)) continue main_loop;
					}
					for (let i = 0; i < K; i++) {
						const rOff = i * N;
						mulNTTInto(tmp, s2Hat, rOff, cHat);
						nttInverse(tmp, 0);
						lowBitsSub(r0All, rOff, w, tmp);
						if (polyChknormCentered(r0All, rOff, GAMMA2 - BETA)) continue main_loop;
					}
					let cnt = 0;
					hintBuf.fill(0);
					for (let i = 0; i < K; i++) {
						const hOff = i * N;
						mulNTTInto(tmp, t0Hat, hOff, cHat);
						nttInverse(tmp, 0);
						polyCenter(tmp);
						if (polyChknormCentered(tmp, 0, GAMMA2)) continue main_loop;
						for (let c = 0; c < N; c++) {
							const zSigned = r0All[hOff + c] + tmp[c] | 0;
							if (zSigned > GAMMA2 || zSigned < -GAMMA2 || zSigned === -GAMMA2 && w1[hOff + c] !== 0) {
								if (cnt >= OMEGA) continue main_loop;
								hintBuf[cnt++] = c;
							}
						}
						hintBuf[OMEGA + i] = cnt;
					}
					const res = new Uint8Array(SIG_LEN);
					res.set(cTilde, 0);
					let sigOff = C_TILDE_BYTES;
					for (let i = 0; i < L; i++, sigOff += Z_POLY_BYTES) packZ(res, sigOff, zOut, i * N);
					res.set(hintBuf, sigOff);
					return res;
				}
			} finally {
				cleanBytes(sp.st, A, s1Hat, s2Hat, t0Hat, rhoprime, maskBuf, y, zNtt, w, w1, cTildeIn, cTilde, cHat, zOut, tmp, r0All, hintBuf);
				if (ownRnd) cleanBytes(rnd);
				if (!externalMu) cleanBytes(mu);
			}
		},
		verify: (sig, msg, publicKey, opts = {}) => {
			opts = validateInternalOpts(opts, INTERNAL_VER_OPT_KEYS);
			const { externalMu = false } = opts;
			if (externalMu) abytesDoc(msg, CRH_BYTES, "mu");
			else abytesDoc(msg, void 0, "msg");
			abytesDoc(publicKey, PK_LEN, "publicKey");
			abytesDoc(sig, SIG_LEN, "signature");
			const sigCopy = copyBytes(sig);
			const cTilde = sigCopy.subarray(0, C_TILDE_BYTES);
			const hintOff = C_TILDE_BYTES + L * Z_POLY_BYTES;
			let prevK = 0;
			for (let i = 0; i < K; i++) {
				const ki = sigCopy[hintOff + OMEGA + i];
				if (ki < prevK || ki > OMEGA) return false;
				for (let j = prevK + 1; j < ki; j++) if (sigCopy[hintOff + j] <= sigCopy[hintOff + j - 1]) return false;
				prevK = ki;
			}
			for (let j = prevK; j < OMEGA; j++) if (sigCopy[hintOff + j] !== 0) return false;
			const z = new Int32Array(L * N);
			for (let i = 0; i < L; i++) {
				unpackZ(z, i * N, sigCopy, C_TILDE_BYTES + i * Z_POLY_BYTES);
				if (polyChknormCentered(z, i * N, GAMMA1 - BETA)) return false;
				nttForward(z, i * N);
			}
			const sp = newSponge();
			const rho = publicKey.subarray(0, 32);
			const tr = new Uint8Array(TR_BYTES);
			shake256Fixed(sp, publicKey, null, null, tr);
			const mu = externalMu ? msg : new Uint8Array(CRH_BYTES);
			if (!externalMu) shake256Fixed(sp, tr, msg, null, mu);
			const cHat = new Int32Array(N);
			sampleInBall(sp, cTilde, TAU, cHat);
			nttForward(cHat, 0);
			const c2In = new Uint8Array(CRH_BYTES + K * W1_POLY_BYTES);
			c2In.set(mu, 0);
			const acc = new Float64Array(N);
			const wApprox = new Int32Array(N);
			const t1Poly = new Int32Array(N);
			const hRow = new Uint8Array(N);
			for (let i = 0, hStart = 0, w1PackOff = CRH_BYTES; i < K; i++, w1PackOff += W1_POLY_BYTES) {
				unpackT1(t1Poly, publicKey, 32 + i * 320);
				for (let c = 0; c < N; c++) t1Poly[c] <<= D;
				nttForward(t1Poly, 0);
				acc.fill(0);
				for (let j = 0; j < L; j++) expandPolyAMAC(sp, rho, j, i, acc, z, j * N);
				for (let c = 0; c < N; c++) {
					const ti = t1Poly[c];
					const ci = cHat[c];
					const ct = Math.imul(ti, ci) - Math.imul(ti * ci * INV_Q | 0, Q) | 0;
					const sum = acc[c] - ct;
					wApprox[c] = sum - (sum * INV_Q | 0) * Q | 0;
				}
				nttInverse(wApprox, 0);
				const hEnd = sigCopy[hintOff + OMEGA + i];
				for (let j = hStart; j < hEnd; j++) hRow[sigCopy[hintOff + j]] = 1;
				useHintAndPackW1(wApprox, hRow, c2In, w1PackOff);
				for (let j = hStart; j < hEnd; j++) hRow[sigCopy[hintOff + j]] = 0;
				hStart = hEnd;
			}
			const c2 = new Uint8Array(C_TILDE_BYTES);
			shake256Fixed(sp, c2In, null, null, c2);
			return equalBytes(cTilde, c2);
		}
	});
	return Object.freeze({
		info: Object.freeze({ type: "ml-dsa" }),
		internal,
		securityLevel,
		keygen: internal.keygen,
		lengths: internal.lengths,
		getPublicKey: internal.getPublicKey,
		sign: (msg, secretKey, opts = {}) => {
			opts = validateSigOpts(opts);
			const M = getMessage(msg, opts.context);
			const res = internal.sign(M, secretKey, {
				extraEntropy: opts.extraEntropy,
				externalMu: false
			});
			cleanBytes(M);
			return res;
		},
		verify: (sig, msg, publicKey, opts = {}) => {
			opts = validateVerOpts(opts);
			abytesDoc(sig, void 0, "signature");
			return internal.verify(sig, getMessage(msg, opts.context), publicKey, { externalMu: false });
		},
		prehash: (hash) => {
			checkHash(hash, securityLevel);
			const rawHash = hash;
			return Object.freeze({
				info: Object.freeze({ type: "hashml-dsa" }),
				securityLevel,
				lengths: internal.lengths,
				keygen: internal.keygen,
				getPublicKey: internal.getPublicKey,
				sign: (msg, secretKey, opts = {}) => {
					opts = validateSigOpts(opts);
					const M = getMessagePrehash(rawHash, msg, opts.context);
					const res = internal.sign(M, secretKey, {
						extraEntropy: opts.extraEntropy,
						externalMu: false
					});
					cleanBytes(M);
					return res;
				},
				verify: (sig, msg, publicKey, opts = {}) => {
					opts = validateVerOpts(opts);
					abytesDoc(sig, void 0, "signature");
					return internal.verify(sig, getMessagePrehash(rawHash, msg, opts.context), publicKey, { externalMu: false });
				}
			});
		}
	});
}
/**
* ML-DSA-44 for 128-bit security level. Not recommended after 2030, as per ASD.
* @example
* Generate deterministic ML-DSA-44 keys, sign one message, and verify the signature.
* ```ts
* import { sha256 } from '@noble/hashes/sha2.js';
* import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
* const seed = new Uint8Array(ml_dsa44.lengths.seed!);
* const { secretKey, publicKey } = ml_dsa44.keygen(seed);
* const msg = new TextEncoder().encode('hello noble');
* const sig = ml_dsa44.sign(msg, secretKey);
* const isValid = ml_dsa44.verify(sig, msg, publicKey);
* const recovered = ml_dsa44.getPublicKey(secretKey);
* const context = new Uint8Array([1, 2, 3]);
* const prehash = ml_dsa44.prehash(sha256);
* const preSig = prehash.sign(msg, secretKey, { context });
* const preValid = prehash.verify(preSig, msg, publicKey, { context });
* const internalSig = ml_dsa44.internal.sign(msg, secretKey);
* ```
*/
const ml_dsa44 = /* @__PURE__ */ (() => getDilithium({
	...PARAMS[2],
	CRH_BYTES: 64,
	TR_BYTES: 64,
	C_TILDE_BYTES: 32,
	securityLevel: 128
}))();
/** ML-DSA-65 for 192-bit security level. Not recommended after 2030, as per ASD. */
const ml_dsa65 = /* @__PURE__ */ (() => getDilithium({
	...PARAMS[3],
	CRH_BYTES: 64,
	TR_BYTES: 64,
	C_TILDE_BYTES: 48,
	securityLevel: 192
}))();
/** ML-DSA-87 for 256-bit security level. OK after 2030, as per ASD. */
const ml_dsa87 = /* @__PURE__ */ (() => getDilithium({
	...PARAMS[5],
	CRH_BYTES: 64,
	TR_BYTES: 64,
	C_TILDE_BYTES: 64,
	securityLevel: 256
}))();

// ../../pqc/src/engine.ts
/**
* The ML-DSA implementation. It is the pinned @noble/post-quantum library: no custom cryptography lives in this repository.
* Verification is used by the offline verifier and the browser pages. Signing is used by the offline signer only, and is not
* exported to any browser bundle (see `signer.ts`).
*/
const IMPLEMENTATIONS = {
	"ML-DSA-44": ml_dsa44,
	"ML-DSA-65": ml_dsa65,
	"ML-DSA-87": ml_dsa87
};
const nobleEngine = { verify: (algorithm, publicKey, message, signature, context) => IMPLEMENTATIONS[algorithm].verify(signature, message, publicKey, { context }) };

// ../../src/pqc/trust.ts
/**
* The trust store: the only place a verifier learns which keys to believe.
*
* A store is a file the person running the verifier chooses. It is not inside any passport. Keys are named by fingerprint,
* pinned to one algorithm and the tenants they may sign for, and have a lifecycle:
*   ACTIVE   trusted inside its validity window.
*   RETIRED  rotated out. Signatures claimed at or before `retiredAt` are still accepted. Later ones are not.
*   REVOKED  every signature by it is rejected, whatever time it claims. (A forger can claim any time, so a revoked key cannot
*            safely keep any old signatures.)
* The store itself is not signed. Protect it as you protect the verifier: file permissions, or pin its SHA-256 out of band.
*/
const isRecord$1 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isTime = (value) => typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value));
const KEY_FIELDS = [
	"keyId",
	"algorithm",
	"publicKey",
	"label",
	"tenantIds",
	"status",
	"notBefore",
	"notAfter",
	"retiredAt",
	"successor",
	"revokedAt",
	"reason"
];
function parseTrustStore(text) {
	const bytes = new TextEncoder().encode(text).length;
	if (bytes > SIGNATURE_LIMITS.trustStoreBytes) return {
		store: null,
		problem: `The trust store is ${bytes} bytes. The limit is ${SIGNATURE_LIMITS.trustStoreBytes}.`,
		digest: null
	};
	let value;
	try {
		value = JSON.parse(text);
	} catch {
		return {
			store: null,
			problem: "The trust store is not valid JSON.",
			digest: null
		};
	}
	const problem = trustProblem(value);
	return problem ? {
		store: null,
		problem,
		digest: null
	} : {
		store: value,
		problem: null,
		digest: hex(sha256Bytes(new TextEncoder().encode(canonical(value))))
	};
}
/** A reason the store cannot be used, or null. Every key is checked, so one bad entry cannot hide behind good ones. */
function trustProblem(value) {
	if (!isRecord$1(value) || value.schema !== "king-trust-store-1") return `The trust store must be a ${TRUST_STORE_SCHEMA} file.`;
	for (const key of Object.keys(value)) if (![
		"schema",
		"name",
		"updatedAt",
		"keys"
	].includes(key)) return `The trust store has an unexpected field "${key.slice(0, 40)}".`;
	if (typeof value.name !== "string" || value.name.length > SIGNATURE_LIMITS.text || !isTime(value.updatedAt)) return "The trust store needs a name and an update time.";
	if (!Array.isArray(value.keys) || value.keys.length > SIGNATURE_LIMITS.keys) return `The trust store must list at most ${SIGNATURE_LIMITS.keys} keys.`;
	const seen = /* @__PURE__ */ new Set();
	for (const [index, entry] of value.keys.entries()) {
		const where = `Key ${index + 1}`;
		if (!isRecord$1(entry)) return `${where} is not an object.`;
		for (const field of Object.keys(entry)) if (!KEY_FIELDS.includes(field)) return `${where} has an unexpected field "${field.slice(0, 40)}".`;
		if (!isAlgorithm(entry.algorithm)) return `${where} names an algorithm this verifier does not support.`;
		const publicKey = fromBase64(entry.publicKey, ALGORITHMS[entry.algorithm].publicKeyBytes);
		if (!publicKey || publicKey.length !== ALGORITHMS[entry.algorithm].publicKeyBytes) return `${where} has a public key of the wrong form or length for ${entry.algorithm}.`;
		if (entry.keyId !== keyFingerprint(entry.algorithm, publicKey)) return `${where} has a key id that is not the fingerprint of its public key.`;
		if (seen.has(entry.keyId)) return `${where} repeats a key id.`;
		seen.add(entry.keyId);
		if (typeof entry.label !== "string" || entry.label.length > SIGNATURE_LIMITS.text) return `${where} needs a short label.`;
		if (!Array.isArray(entry.tenantIds) || entry.tenantIds.length > SIGNATURE_LIMITS.ids || entry.tenantIds.some((id) => typeof id !== "string" || !id || id.length > SIGNATURE_LIMITS.text)) return `${where} needs a list of tenant ids.`;
		if (![
			"ACTIVE",
			"RETIRED",
			"REVOKED"
		].includes(entry.status)) return `${where} has an unknown status.`;
		for (const field of [
			"notBefore",
			"notAfter",
			"retiredAt",
			"revokedAt"
		]) if (entry[field] !== void 0 && !isTime(entry[field])) return `${where} has an unreadable ${field}.`;
		if (entry.status === "RETIRED" && entry.retiredAt === void 0) return `${where} is retired without a retirement time.`;
		if (entry.status === "REVOKED" && entry.revokedAt === void 0) return `${where} is revoked without a revocation time.`;
		if (entry.successor !== void 0 && (typeof entry.successor !== "string" || !/^[a-f0-9]{64}$/.test(entry.successor))) return `${where} has a successor that is not a key id.`;
		if (entry.reason !== void 0 && (typeof entry.reason !== "string" || entry.reason.length > SIGNATURE_LIMITS.text)) return `${where} has a reason that is too long.`;
	}
	return null;
}

// ../../src/release/evidence.ts
/**
* Connected release evidence: a small, bounded record that ties one Decision Passport to the release it was made for.
*
* A record says which repository and commit the decision is about, and may add a pull request, one build with its test
* counts, one deployment and up to 16 approval entries. CI writes it, seals it (a SHA-256 digest over the canonical JSON) and
* may sign it offline with the existing ML-DSA signer. Nothing here talks to a provider: there is no network call, no
* Forge scope and no paid service.
*
* What the checks can and cannot show, kept apart on purpose:
*   - CHECKED_HERE    the verifier compared the item with something it holds itself: the Passport's own root and tenant,
*                     or a value the operator passed in from their own system (for example the commit CI is building).
*   - SIGNED_CLAIM    the item is covered by a valid signature from a key in the operator's trust store. That shows who
*                     vouches for these exact bytes. It does NOT show that the build ran, the tests passed or the approval
*                     was given: the signer could be wrong or dishonest.
*   - UNSIGNED_CLAIM  nobody vouches for the item. It is only what the file says.
*
* The signature is the passport signature format (src/pqc), unchanged. The record keeps its tenant in sections.audit.tenantId
* and its digest in digests.root because that is where the shared signature statement reads them, and its schema name is
* part of the signed statement, so a signature over a record can never be presented as a signature over a Passport.
*/
const EVIDENCE_SCHEMA = "king-release-evidence-1";
const EVIDENCE_VERSION = "1.0.0";
const EVIDENCE_LIMITS = {
	bytes: 65536,
	approvals: 16,
	text: 200,
	count: 1e7
};
const HEX64 = /^[a-f0-9]{64}$/;
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const ID = /^[A-Za-z0-9_.:@/#+-]{1,200}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const time = (value) => typeof value === "string" && ISO.test(value) && Number.isFinite(Date.parse(value));
const count = (value) => Number.isSafeInteger(value) && value >= 0 && value <= EVIDENCE_LIMITS.count;
const text = (value, pattern = ID) => typeof value === "string" && value.length <= EVIDENCE_LIMITS.text && pattern.test(value);
/** The digest a record carries: SHA-256 of the canonical record without its digests and signature. */
function evidenceDigest(record) {
	const { digests: _d, signature: _s, ...body } = record;
	return sha256Hex(canonical(body));
}
/** Exact keys only: an unknown field is refused rather than ignored, so nothing unchecked can ride along under a signature. */
function exact(value, name, required, optional = []) {
	if (!isRecord(value)) return {
		code: "EVIDENCE_MALFORMED",
		explanation: `${name} is not an object.`
	};
	for (const key of Object.keys(value)) if (!required.includes(key) && !optional.includes(key)) return {
		code: "EVIDENCE_MALFORMED",
		explanation: `${name} has an unexpected field "${key.slice(0, 40)}".`
	};
	for (const key of required) if (!(key in value)) return {
		code: "EVIDENCE_MALFORMED",
		explanation: `${name} has no "${key}".`
	};
	return null;
}
const bad = (explanation) => ({
	code: "EVIDENCE_MALFORMED",
	explanation
});
/** The first structural problem, or null. Schema and version problems get their own code so CI can tell them apart. */
function shapeProblem(record) {
	if (!isRecord(record)) return bad("The record is not a JSON object.");
	if (record.schema !== "king-release-evidence-1") return {
		code: "EVIDENCE_SCHEMA_UNSUPPORTED",
		explanation: `The schema is not ${EVIDENCE_SCHEMA}.`
	};
	if (!isRecord(record.generator) || record.generator.evidenceVersion !== "1.0.0") return {
		code: "EVIDENCE_SCHEMA_UNSUPPORTED",
		explanation: `The evidence version is not ${EVIDENCE_VERSION}.`
	};
	const top = exact(record, "The record", [
		"schema",
		"createdAt",
		"generator",
		"digests",
		"sections"
	], ["signature"]) ?? exact(record.generator, "generator", ["evidenceVersion"]) ?? exact(record.digests, "digests", ["canonicalization", "root"]);
	if (top) return top;
	if (record.digests.canonicalization !== "king-canonical-json-1" || !HEX64.test(record.digests.root)) return bad("The digests are not a king-canonical-json-1 SHA-256 digest.");
	if (!time(record.createdAt)) return bad("createdAt is not a UTC time such as 2026-12-19T10:00:00Z.");
	const s = record.sections;
	const sections = exact(s, "sections", ["subject", "audit"], [
		"pullRequest",
		"build",
		"deployment",
		"approvals",
		"provider"
	]);
	if (sections) return sections;
	const subject = exact(s.subject, "subject", [
		"passportRoot",
		"repository",
		"commit"
	]);
	if (subject) return subject;
	if (!HEX64.test(s.subject.passportRoot)) return bad("subject.passportRoot is not a SHA-256 digest.");
	if (!text(s.subject.repository, REPOSITORY)) return bad("subject.repository is not \"owner/name\".");
	if (typeof s.subject.commit !== "string" || !COMMIT.test(s.subject.commit)) return bad("subject.commit is not a full lowercase commit id (40 or 64 hexadecimal characters).");
	const audit = exact(s.audit, "audit", ["tenantId"]);
	if (audit) return audit;
	if (!text(s.audit.tenantId)) return bad("audit.tenantId is not a short identifier.");
	if (s.pullRequest !== void 0) {
		const problem = exact(s.pullRequest, "pullRequest", [
			"number",
			"headCommit",
			"state"
		]);
		if (problem) return problem;
		if (!Number.isSafeInteger(s.pullRequest.number) || s.pullRequest.number < 1 || s.pullRequest.number > 1e9) return bad("pullRequest.number is not a positive whole number.");
		if (typeof s.pullRequest.headCommit !== "string" || !COMMIT.test(s.pullRequest.headCommit)) return bad("pullRequest.headCommit is not a full commit id.");
		if (![
			"open",
			"merged",
			"closed"
		].includes(s.pullRequest.state)) return bad("pullRequest.state is not open, merged or closed.");
	}
	if (s.build !== void 0) {
		const problem = exact(s.build, "build", [
			"id",
			"status",
			"commit",
			"finishedAt",
			"tests"
		]) ?? exact(s.build.tests, "build.tests", [
			"passed",
			"failed",
			"skipped"
		]);
		if (problem) return problem;
		if (!text(s.build.id)) return bad("build.id is not a short identifier.");
		if (![
			"passed",
			"failed",
			"cancelled"
		].includes(s.build.status)) return bad("build.status is not passed, failed or cancelled.");
		if (typeof s.build.commit !== "string" || !COMMIT.test(s.build.commit)) return bad("build.commit is not a full commit id.");
		if (!time(s.build.finishedAt)) return bad("build.finishedAt is not a UTC time.");
		if (!count(s.build.tests.passed) || !count(s.build.tests.failed) || !count(s.build.tests.skipped)) return bad("build.tests holds counts that are not whole numbers from 0 to 10,000,000.");
	}
	if (s.deployment !== void 0) {
		const problem = exact(s.deployment, "deployment", [
			"id",
			"environment",
			"commit",
			"status",
			"deployedAt"
		]);
		if (problem) return problem;
		if (!text(s.deployment.id) || !text(s.deployment.environment, /^[a-z][a-z0-9-]{0,39}$/)) return bad("deployment.id or deployment.environment is not a short identifier (environment: lowercase, for example \"staging\").");
		if (typeof s.deployment.commit !== "string" || !COMMIT.test(s.deployment.commit)) return bad("deployment.commit is not a full commit id.");
		if (![
			"succeeded",
			"failed",
			"rolled-back"
		].includes(s.deployment.status)) return bad("deployment.status is not succeeded, failed or rolled-back.");
		if (!time(s.deployment.deployedAt)) return bad("deployment.deployedAt is not a UTC time.");
	}
	if (s.approvals !== void 0) {
		if (!Array.isArray(s.approvals) || s.approvals.length > EVIDENCE_LIMITS.approvals) return bad(`approvals is not a list of at most ${EVIDENCE_LIMITS.approvals} entries.`);
		const ids = /* @__PURE__ */ new Set();
		for (const item of s.approvals) {
			const problem = exact(item, "An approval", [
				"id",
				"approver",
				"role",
				"decision",
				"at"
			]);
			if (problem) return problem;
			if (!text(item.id) || !text(item.approver) || !text(item.role, /^[A-Za-z][A-Za-z0-9 _-]{0,59}$/)) return bad("An approval has an id, approver or role that is not a short identifier.");
			if (ids.has(item.id)) return bad(`Approval id "${item.id}" appears twice.`);
			ids.add(item.id);
			if (!["approved", "revoked"].includes(item.decision)) return bad("An approval decision is not approved or revoked.");
			if (!time(item.at)) return bad("An approval time is not a UTC time.");
		}
	}
	if (s.provider !== void 0) {
		const problem = exact(s.provider, "provider", ["name", "reference"]);
		if (problem) return problem;
		if (!text(s.provider.name, /^[A-Za-z0-9 ._-]{1,60}$/) || typeof s.provider.reference !== "string" || s.provider.reference.length > EVIDENCE_LIMITS.text || /[\u0000-\u001f]/.test(s.provider.reference)) return bad("provider.name or provider.reference is not short plain text.");
	}
	return null;
}
/** Approvers whose latest entry is "approved", in time order. A later revocation by the same approver withdraws theirs. */
function standingApprovals(approvals = []) {
	const latest = /* @__PURE__ */ new Map();
	for (const item of [...approvals].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id))) latest.set(item.approver, item);
	return [...latest.values()].filter((item) => item.decision === "approved").sort((a, b) => a.approver.localeCompare(b.approver));
}
const HOUR = 36e5;
const SKEW = 3e5;
/** Parses and checks one record against the Passport it claims to describe. Every failure rejects; nothing is skipped. */
function verifyReleaseEvidence(input, options) {
	const out = {
		verdict: "REJECTED",
		problems: [],
		evidenceRoot: null,
		record: null,
		signer: {
			trust: "NOT_EVALUATED",
			fingerprint: null,
			label: null
		},
		items: [],
		notes: []
	};
	const reject = (code, explanation) => {
		out.problems.push({
			code,
			explanation
		});
		return out;
	};
	let record = input;
	if (typeof input === "string") {
		if (new TextEncoder().encode(input).length > EVIDENCE_LIMITS.bytes) return reject("EVIDENCE_TOO_LARGE", `The record is larger than ${EVIDENCE_LIMITS.bytes} bytes.`);
		try {
			record = JSON.parse(input);
		} catch {
			return reject("EVIDENCE_UNREADABLE", "The record is not valid JSON.");
		}
	} else {
		let size = 0;
		try {
			size = new TextEncoder().encode(JSON.stringify(input)).length;
		} catch {
			return reject("EVIDENCE_UNREADABLE", "The record cannot be read.");
		}
		if (size > EVIDENCE_LIMITS.bytes) return reject("EVIDENCE_TOO_LARGE", `The record is larger than ${EVIDENCE_LIMITS.bytes} bytes.`);
	}
	const shape = shapeProblem(record);
	if (shape) return reject(shape.code, shape.explanation);
	const value = record;
	const s = value.sections;
	let digest;
	try {
		digest = evidenceDigest(value);
	} catch {
		return reject("EVIDENCE_UNREADABLE", "The record cannot be put in canonical form.");
	}
	if (digest !== value.digests.root) return reject("EVIDENCE_DIGEST_DIFFERS", "The record was changed after it was sealed: its digest does not match its content.");
	out.evidenceRoot = digest;
	out.record = value;
	if (!options.expectTenant) return reject("TENANT_REQUIRED", "No expected tenant was given. Evidence is never accepted for any tenant.");
	if (!options.passport.intact) return reject("PASSPORT_NOT_INTACT", "The Passport did not pass its own integrity check, so nothing can be bound to it.");
	if (s.subject.passportRoot !== options.passport.root) return reject("PASSPORT_ROOT_MISMATCH", "The record is for a different Passport: its passport root does not match the Passport given.");
	if (s.audit.tenantId !== options.expectTenant) return reject("TENANT_MISMATCH", `The record is for tenant ${s.audit.tenantId.slice(0, 40)}, not the expected ${options.expectTenant.slice(0, 40)}.`);
	if (options.passport.tenantId !== options.expectTenant) return reject("TENANT_MISMATCH", `The Passport is for tenant ${(options.passport.tenantId ?? "(none recorded)").slice(0, 40)}, not the expected ${options.expectTenant.slice(0, 40)}.`);
	for (const [name, commit] of [
		["pull request head", s.pullRequest?.headCommit],
		["build", s.build?.commit],
		["deployment", s.deployment?.commit]
	]) if (commit !== void 0 && commit !== s.subject.commit) return reject("COMMIT_MISMATCH", `The ${name} commit ${commit.slice(0, 12)} is not the release commit ${s.subject.commit.slice(0, 12)}.`);
	const expect = options.expect ?? {};
	if (expect.commit !== void 0 && expect.commit !== s.subject.commit) return reject("COMMIT_MISMATCH", `The record is for commit ${s.subject.commit.slice(0, 12)}, not the expected ${String(expect.commit).slice(0, 12)}.`);
	if (expect.repository !== void 0 && expect.repository !== s.subject.repository) return reject("REPOSITORY_MISMATCH", `The record is for ${s.subject.repository}, not the expected ${String(expect.repository).slice(0, 100)}.`);
	if (expect.environment !== void 0 && expect.environment !== s.deployment?.environment) return reject("ENVIRONMENT_MISMATCH", s.deployment ? `The deployment is to ${s.deployment.environment}, not the expected ${String(expect.environment).slice(0, 40)}.` : `The expected environment ${String(expect.environment).slice(0, 40)} was given, but the record has no deployment.`);
	const now = Date.parse(options.now);
	const created = Date.parse(value.createdAt);
	if (!Number.isFinite(now)) return reject("CLOCK_REQUIRED", "The verifier has no readable clock.");
	const maxAge = options.maxAgeHours ?? 168;
	if (!(maxAge > 0)) return reject("EVIDENCE_POLICY_INVALID", "The maximum age must be a positive number of hours.");
	if (created > now + SKEW) return reject("EVIDENCE_IN_FUTURE", "The record claims a creation time later than the verifier's clock.");
	if (now - created > maxAge * HOUR) return reject("EVIDENCE_STALE", `The record is ${Math.floor((now - created) / HOUR)} hours old. The limit is ${maxAge}.`);
	if (created < Date.parse(options.passport.createdAt)) return reject("EVIDENCE_PREDATES_PASSPORT", "The record claims to be created before the Passport it describes existed.");
	const later = [
		["build", s.build?.finishedAt],
		["deployment", s.deployment?.deployedAt],
		...(s.approvals ?? []).map((item) => [`approval ${item.id}`, item.at])
	].find(([, at]) => at !== void 0 && Date.parse(at) > created + SKEW);
	if (later) return reject("EVIDENCE_TIME_ORDER", `The ${later[0]} time is after the record was created. A record cannot describe its own future.`);
	let signedTrusted = false;
	if (value.signature === void 0) out.signer = {
		trust: "UNSIGNED",
		fingerprint: null,
		label: null
	};
	else {
		const result = checkSignature(value, options.signature?.engine ?? null, options.signature?.trust ?? null, {
			expectedTenant: options.expectTenant,
			now: options.now,
			minimumAlgorithm: options.signature?.minimumAlgorithm,
			requireSignature: false
		});
		out.signer = {
			trust: result.trust,
			fingerprint: result.signer?.fingerprint ?? null,
			label: result.signer?.label ?? null
		};
		if (result.trust === "REJECTED") {
			for (const problem of result.problems) out.problems.push(problem);
			return out;
		}
		signedTrusted = result.trust === "TRUSTED";
		out.notes.push(...result.notes);
	}
	if (options.requireTrustedSigner && !signedTrusted) return reject("SIGNER_NOT_TRUSTED", value.signature === void 0 ? "A trusted signer is required, but the record is not signed." : out.signer.trust === "NOT_CHECKED" ? "A trusted signer is required, but this environment could not check the signature." : "A trusted signer is required, but no key in your trust store vouches for this record.");
	const claim = signedTrusted ? "SIGNED_CLAIM" : "UNSIGNED_CLAIM";
	const claimed = signedTrusted ? "Claimed by the trusted signer. The signature shows who vouches for it, not that it happened." : "Claimed by the record. Nobody vouches for it.";
	out.items.push({
		id: "passport",
		title: "Bound to this Passport and tenant",
		basis: "CHECKED_HERE",
		detail: `Passport root ${options.passport.root.slice(0, 16)}… and tenant ${options.expectTenant.slice(0, 40)} match the Passport you gave.`
	});
	out.items.push({
		id: "commit",
		title: `Release commit ${s.subject.commit.slice(0, 12)} in ${s.subject.repository}`,
		basis: expect.commit !== void 0 && expect.repository !== void 0 ? "CHECKED_HERE" : claim,
		detail: expect.commit !== void 0 && expect.repository !== void 0 ? "Matches the commit and repository your CI supplied." : `${claimed}${expect.commit !== void 0 ? " The commit matches the one your CI supplied; the repository was not compared." : ""}`
	});
	if (s.pullRequest) out.items.push({
		id: "pull-request",
		title: `Pull request #${s.pullRequest.number} (${s.pullRequest.state})`,
		basis: claim,
		detail: claimed
	});
	if (s.build) out.items.push({
		id: "build",
		title: `Build ${s.build.id}: ${s.build.status}, ${s.build.tests.passed} passed, ${s.build.tests.failed} failed, ${s.build.tests.skipped} skipped`,
		basis: claim,
		detail: claimed
	});
	if (s.deployment) out.items.push({
		id: "deployment",
		title: `Deployment ${s.deployment.id} to ${s.deployment.environment}: ${s.deployment.status}`,
		basis: claim,
		detail: expect.environment !== void 0 ? `${claimed} The environment matches the one you expected.` : claimed
	});
	for (const item of s.approvals ?? []) out.items.push({
		id: `approval:${item.id}`,
		title: `${item.decision === "approved" ? "Approval" : "Revocation"} by ${item.approver} (${item.role})`,
		basis: claim,
		detail: claimed
	});
	if (s.provider) out.notes.push(`Provider reference "${s.provider.reference}" is shown for people to follow up. It was not opened or checked.`);
	out.notes.push("No provider was contacted. A record shows what its maker states; only items marked \"checked here\" were compared with something this verifier holds.");
	out.verdict = "ACCEPTED";
	return out;
}
const DEFAULT_RELEASE_POLICY = {
	required: ["build", "approval"],
	minApprovals: 1
};
/** The CI decision. Fail-closed: a rejected record, missing mandatory evidence or any failing item fails, and nothing passes by default. */
function releaseGate(verification, policy = DEFAULT_RELEASE_POLICY) {
	const reasons = [];
	if (verification.verdict !== "ACCEPTED" || !verification.record) return {
		decision: "FAIL",
		reasons: verification.problems.length ? verification.problems : [{
			code: "EVIDENCE_REJECTED",
			explanation: "The record was not accepted."
		}]
	};
	if (!Number.isSafeInteger(policy.minApprovals) || policy.minApprovals < 0) return {
		decision: "FAIL",
		reasons: [{
			code: "EVIDENCE_POLICY_INVALID",
			explanation: "The minimum number of approvals must be a whole number from 0."
		}]
	};
	const s = verification.record.sections;
	for (const item of policy.required) if (!(item === "pull-request" ? !!s.pullRequest : item === "build" ? !!s.build : item === "deployment" ? !!s.deployment : (s.approvals?.length ?? 0) > 0)) reasons.push({
		code: "MANDATORY_EVIDENCE_MISSING",
		explanation: `The policy requires ${item} evidence and the record has none.`
	});
	if (s.build && (s.build.status !== "passed" || s.build.tests.failed > 0)) reasons.push({
		code: "BUILD_NOT_PASSED",
		explanation: `Build ${s.build.id} is ${s.build.status} with ${s.build.tests.failed} failed tests.`
	});
	if (s.deployment && s.deployment.status !== "succeeded") reasons.push({
		code: "DEPLOYMENT_NOT_SUCCEEDED",
		explanation: `Deployment ${s.deployment.id} is ${s.deployment.status}.`
	});
	const standing = standingApprovals(s.approvals);
	if (policy.required.includes("approval") || policy.minApprovals > 0) {
		const revoked = (s.approvals ?? []).filter((item) => item.decision === "revoked").map((item) => item.approver);
		if (standing.length < Math.max(policy.minApprovals, policy.required.includes("approval") ? 1 : 0)) reasons.push({
			code: revoked.length ? "APPROVAL_REVOKED" : "APPROVAL_MISSING",
			explanation: `${standing.length} standing approval${standing.length === 1 ? "" : "s"}; the policy needs ${Math.max(policy.minApprovals, 1)}.${revoked.length ? ` Revoked by: ${[...new Set(revoked)].join(", ")}.` : ""}`
		});
	}
	return {
		decision: reasons.length ? "FAIL" : "PASS",
		reasons
	};
}

// ../../src/release/revalidate.ts
/**
* Continuous release assurance: is a decision that was accepted on earlier evidence still standing on today's evidence?
*
* This is the release-evidence half of the on-open revalidation the Decision Replay already does for Jira snapshots
* (src/quant/replay.ts: "current" or "stale"). It runs when someone checks, never on a schedule: it reads no Jira, stores
* nothing and starts no job. Both records must already have been accepted by verifyReleaseEvidence; this module compares
* their content only.
*
* The comparison is deterministic: the same two records, policy and clock always give the same findings in the same order.
* When required evidence changed, the recommendation recorded in the Passport is withdrawn pending revalidation. It is never
* silently kept, and never replaced by a new recommendation made here.
*/
const REVALIDATION_VERSION = "king-release-revalidation.1.0.0";
const ORDER = [
	"CURRENT_EVIDENCE_REJECTED",
	"PASSPORT_CHANGED",
	"COMMIT_CHANGED",
	"BUILD_FAILED",
	"BUILD_SUPERSEDED",
	"APPROVAL_REVOKED",
	"DEPLOYMENT_CHANGED",
	"SNAPSHOT_STALE",
	"MANDATORY_EVIDENCE_MISSING"
];
const present = (record, item) => {
	const s = record.sections;
	return item === "pull-request" ? !!s.pullRequest : item === "build" ? !!s.build : item === "deployment" ? !!s.deployment : (s.approvals?.length ?? 0) > 0;
};
/** How a deployment is named in a comparison: the commit is part of its identity, so a redeploy of another commit shows. */
const deploymentText = (item) => `${item.id} of ${item.commit.slice(0, 12)} to ${item.environment} (${item.status})`;
/**
* previous: the record the decision was accepted on. current: the accepted record CI produced now, or null. With null,
* context.currentRejected says whether CI produced a record that was rejected (CURRENT_EVIDENCE_REJECTED, with the
* rejection codes) or produced none (then every required item is missing).
*/
function revalidateRelease(previous, current, context) {
	const found = [];
	const add = (code, reason, nextAction) => found.push({
		code,
		reason,
		nextAction
	});
	const a = previous.sections;
	const b = current?.sections ?? null;
	const rejected = !current && context.currentRejected ? context.currentRejected : null;
	if (rejected) {
		const codes = [...new Set(rejected.map((item) => item.code))];
		add("CURRENT_EVIDENCE_REJECTED", `The current record was rejected (${codes.length ? codes.join(", ") : "EVIDENCE_REJECTED"}), so the earlier decision cannot be confirmed against it. Its content was not compared.`, "Resolve the rejection reasons for the current record, then check again. Do not release on the earlier record alone.");
	}
	if (b && b.subject.passportRoot !== a.subject.passportRoot) add("PASSPORT_CHANGED", "The current evidence describes a different Passport.", "Check the decision for the current Passport, or produce evidence for the Passport that was approved.");
	if (b && (b.subject.commit !== a.subject.commit || b.subject.repository !== a.subject.repository)) add("COMMIT_CHANGED", `The release moved from ${a.subject.repository}@${a.subject.commit.slice(0, 12)} to ${b.subject.repository}@${b.subject.commit.slice(0, 12)}.`, "Re-run the analysis for the new commit and create a new Passport before releasing.");
	if (b?.build && (b.build.status !== "passed" || b.build.tests.failed > 0)) add("BUILD_FAILED", `Build ${b.build.id} is ${b.build.status} with ${b.build.tests.failed} failed tests.`, "Fix the failing build and produce new evidence. Do not release on the earlier build.");
	if (a.build && b?.build && b.build.id !== a.build.id) add("BUILD_SUPERSEDED", `Build ${a.build.id} was superseded by build ${b.build.id}.`, "Confirm the decision against the new build's results.");
	if (b) {
		const was = new Set(standingApprovals(a.approvals).map((item) => item.approver));
		const still = new Set(standingApprovals(b.approvals).map((item) => item.approver));
		const withdrawn = [...was].filter((approver) => !still.has(approver)).sort();
		if (withdrawn.length) add("APPROVAL_REVOKED", `Approval no longer stands for: ${withdrawn.join(", ")}.`, "Ask the approver why, and obtain a fresh approval before releasing.");
	}
	if (a.deployment && b && (!b.deployment || b.deployment.id !== a.deployment.id || b.deployment.environment !== a.deployment.environment || b.deployment.commit !== a.deployment.commit || b.deployment.status !== a.deployment.status)) add("DEPLOYMENT_CHANGED", b.deployment ? `Deployment ${deploymentText(a.deployment)} is now ${deploymentText(b.deployment)}.` : `Deployment ${a.deployment.id} is no longer in the evidence.`, "Check what is actually deployed before relying on the decision.");
	const now = Date.parse(context.now);
	const maxAge = context.maxSnapshotAgeHours ?? 168;
	if (!Number.isFinite(now) || !(maxAge > 0) || now - Date.parse(context.passportCreatedAt) > maxAge * 36e5) add("SNAPSHOT_STALE", Number.isFinite(now) && maxAge > 0 ? `The decision snapshot is ${Math.floor((now - Date.parse(context.passportCreatedAt)) / 36e5)} hours old. The limit is ${maxAge}.` : "The age of the decision snapshot cannot be judged.", "Re-run the analysis on current Jira data and create a new Passport.");
	const missing = rejected ? [] : context.policy.required.filter((item) => !current || !present(current, item));
	if (missing.length) add("MANDATORY_EVIDENCE_MISSING", `Required evidence is missing: ${missing.join(", ")}.`, "Produce the missing evidence in CI. Until then the release gate fails.");
	const invalidations = found.sort((x, y) => ORDER.indexOf(x.code) - ORDER.indexOf(y.code));
	const status = invalidations.length ? "INVALIDATED" : "CURRENT";
	return {
		algorithmVersion: REVALIDATION_VERSION,
		status,
		invalidations,
		recommendation: {
			passportRoot: a.subject.passportRoot,
			status: status === "CURRENT" ? "STANDS" : "WITHDRAWN_PENDING_REVALIDATION",
			explanation: status === "CURRENT" ? "The evidence the decision depends on has not changed." : "Evidence the decision depends on changed. The Passport's recommendation is withdrawn until the decision is checked again; no replacement is made here."
		},
		before: {
			evidenceRoot: previous.digests.root,
			createdAt: previous.createdAt
		},
		after: current ? {
			evidenceRoot: current.digests.root,
			createdAt: current.createdAt
		} : null
	};
}

// ../../src/release/check.ts
/**
* One release-evidence check, shared by the command-line verifier (verifier/src/cli.ts) and the page (passportRuntime.ts),
* so both reach the same decision from the same inputs.
*
*   1. The Passport is checked by the existing Passport verifier. Only its root, tenant and creation time are used, and only
*      when it is intact. A Passport made by an earlier supported release is checked against that release's proof manifest,
*      chosen exactly as the Passport panel and `king-verify verify` choose it (formal-history.ts). Without this, every
*      release would make evidence for older, untouched Passports fail as "not intact" (defect R1). The choice is only among
*      releases compiled into the verifier: a manifest is never taken from the Passport or from the user.
*   2. The record is checked against that Passport (evidence.ts) and the CI policy is applied (releaseGate).
*   3. With an earlier accepted record, the decision accepted on it must still stand (revalidate.ts). If the current record
*      was rejected, revalidation says so with the rejection codes; a rejected record is never reported as a missing one.
* The result is PASS only when all three say so. It reads two or three texts and writes nothing.
*/
async function checkRelease(input) {
	const checked = await verifyPassportText(input.passportText, optionsForPassport(input.passportText, {
		manifest: input.manifest,
		now: input.now
	}).options);
	let tenantId = null;
	try {
		const value = JSON.parse(input.passportText);
		tenantId = typeof value?.sections?.audit?.tenantId === "string" ? value.sections.audit.tenantId : null;
	} catch {
		tenantId = null;
	}
	const passport = {
		root: checked.passportRoot ?? "",
		tenantId,
		createdAt: checked.summary.asOf.createdAt ?? "",
		intact: checked.summary.verdict !== "REJECTED" && checked.summary.evidenceIntegrity === "INTACT" && !!checked.passportRoot
	};
	const expect = Object.fromEntries(Object.entries(input.expect ?? {}).filter(([, value]) => typeof value === "string" && value !== ""));
	const options = {
		passport,
		expectTenant: input.expectTenant,
		now: input.now,
		maxAgeHours: input.maxAgeHours,
		expect,
		signature: {
			engine: input.engine,
			trust: input.trust,
			minimumAlgorithm: input.minimumAlgorithm
		},
		requireTrustedSigner: input.requireTrustedSigner !== false
	};
	const policy = input.policy ?? DEFAULT_RELEASE_POLICY;
	const verification = verifyReleaseEvidence(input.evidenceText, options);
	const reasons = [...releaseGate(verification, policy).reasons];
	let revalidation = null;
	if (input.previousText) {
		const previous = new TextEncoder().encode(input.previousText).length > EVIDENCE_LIMITS.bytes ? null : verifyReleaseEvidence(input.previousText, {
			...options,
			maxAgeHours: Number.MAX_SAFE_INTEGER,
			expect: {}
		});
		if (!previous || previous.verdict !== "ACCEPTED" || !previous.record) reasons.push({
			code: "PREVIOUS_EVIDENCE_REJECTED",
			explanation: `The earlier record was not accepted${previous ? `: ${previous.problems.map((item) => item.code).join(", ")}` : " (too large)"}.`
		});
		else {
			const accepted = verification.verdict === "ACCEPTED" && !!verification.record;
			revalidation = revalidateRelease(previous.record, accepted ? verification.record : null, {
				now: input.now,
				passportCreatedAt: passport.createdAt,
				maxSnapshotAgeHours: input.maxSnapshotAgeHours,
				policy,
				currentRejected: accepted ? void 0 : verification.problems.length ? verification.problems : [{
					code: "EVIDENCE_REJECTED",
					explanation: "The record was not accepted."
				}]
			});
		}
	}
	const recordReasons = [...reasons];
	if (revalidation) for (const item of revalidation.invalidations) {
		if (item.code === "CURRENT_EVIDENCE_REJECTED" || reasons.some((reason) => reason.code === item.code)) continue;
		reasons.push({
			code: item.code,
			explanation: `${item.reason} Next: ${item.nextAction}`
		});
	}
	return {
		decision: reasons.length || revalidation?.status === "INVALIDATED" ? "FAIL" : "PASS",
		reasons,
		recordReasons,
		passportRoot: passport.root || null,
		evidenceRoot: verification.evidenceRoot,
		verification,
		revalidation
	};
}

// ../../verifier/src/cli.ts
/**
* king-verify: check a KING Decision Passport offline.
*
*   node king-verify.mjs verify <passport.json> [options]
*
* It reads one file and writes to the terminal. It opens no network connection, writes
* no file, and needs no Jira or Forge. Exit codes: 0 accepted with limits, 1 rejected,
* 2 incomplete, 3 findings (the history breaks a rule), 64 wrong usage.
*
*   node king-verify.mjs evidence <release-evidence.json> --passport <passport.json> --trust <store.json> --expect-tenant <id> [options]
*     Checks a connected release evidence record (src/release/evidence.ts) against its Passport and decides PASS or FAIL.
*     Exit codes: 0 PASS, 1 FAIL, 64 wrong usage. It fails closed: anything it cannot establish fails.
*
* Trust: --require-signature only rejects a missing signature. --require-trusted-signer rejects anything short of a
* signer established by your --trust store (src/passport/trust-policy.ts). Gate automation on the latter.
*/
const bundled = formalAssurance_generated_default;
const USAGE = `Usage: king-verify verify <passport.json> [--json] [--expect-root <sha256>] [--expect-head <sha256>] [--expect-tenant <id>]
                           [--expect-policy <sha256>] [--max-age-hours <n>] [--now <time>] [--lean <repo-dir>]
                           [--trust <trust-store.json>] [--min-algorithm ML-DSA-65] [--require-signature]
                           [--require-trusted-signer]

  --expect-root    A root digest you got some other way. Without it, a matching digest only shows the file is unchanged.
  --expect-head    The audit head hash from a source you trust. It is the only way to notice a cut-off tail.
  --lean <dir>     Replay the Lean kernel using <dir>/formal-assurance/verify.sh. Slow, and needs the pinned Lean toolchain.
  --max-age-hours  Reject a passport older than this. The age is measured against --now, or this machine's clock.
  --trust          A trust store you chose (king-trust-store-1). A signed passport's signer is established only by a key in it. Keys that
                   merely travel inside the passport are never trusted. Use --expect-tenant to bind the check to one tenant.
  --min-algorithm  Lowest ML-DSA parameter set accepted (default ML-DSA-65).
  --require-signature  Reject a passport that carries no signature (a stripped signature otherwise leaves a valid unsigned passport).
                   It does NOT establish who signed: a valid signature by any key, trusted or not, still passes.
  --require-trusted-signer  Reject unless the signer is established by the --trust store: signed, valid, key in the store,
                   not revoked or expired, and bound to the passport's tenant. Needs --trust. Use this to gate automation.
  --json           Print the full result as JSON.`;
const EXIT = {
	ACCEPTED_WITH_LIMITS: 0,
	REJECTED: 1,
	INCOMPLETE: 2,
	FINDINGS: 3
};
function replayLean(directory) {
	const script = join(resolve(directory), "formal-assurance", "verify.sh");
	if (!existsSync(script)) return {
		passed: false,
		detail: `${script} does not exist.`,
		manifestMatches: false
	};
	const run = spawnSync("sh", [script], {
		encoding: "utf8",
		timeout: 6e5
	});
	if (run.status !== 0) return {
		passed: false,
		detail: `verify.sh exited with ${run.status}. ${(run.stderr || run.stdout || "").trim().split("\n").slice(-2).join(" ")}`,
		manifestMatches: false
	};
	const onDisk = JSON.parse(readFileSync(join(resolve(directory), "static", "main-custom-ui", "src", "lib", "formalAssurance.generated.json"), "utf8"));
	return {
		passed: true,
		detail: "The Lean kernel replay and the manifest comparison passed.",
		manifestMatches: canonical(pickFormal(onDisk)) === canonical(pickFormal(bundled))
	};
}
const EVIDENCE_USAGE = `Usage: king-verify evidence <release-evidence.json> --passport <passport.json> --trust <trust-store.json> --expect-tenant <id>
                           [--expect-commit <sha>] [--expect-repository <owner/name>] [--expect-environment <name>]
                           [--require build,deployment,approval,pull-request] [--min-approvals <n>] [--max-age-hours <n>]
                           [--previous <accepted-release-evidence.json>] [--max-snapshot-age-hours <n>] [--allow-unsigned] [--now <time>] [--json]

  Exit 0 only when the record is intact, bound to this Passport and tenant, fresh, signed by a key in YOUR trust store (unless
  --allow-unsigned), consistent with every --expect value, and meets the policy (default: --require build,approval --min-approvals 1).
  With --previous, the decision accepted on that earlier record must still stand: any change to required evidence fails.
  A trusted signature shows who vouches for the record. It does not show that a build ran or an approval was given.`;
const readBounded = (path, limit) => {
	try {
		if (statSync(path).size > limit) return null;
		return readFileSync(path, "utf8");
	} catch {
		return null;
	}
};
async function evidenceMain(file, rest) {
	if (!file) {
		console.error(EVIDENCE_USAGE);
		return 64;
	}
	const v = {};
	let json = false;
	let allowUnsigned = false;
	for (let i = 0; i < rest.length; i++) {
		const flag = rest[i];
		const value = rest[i + 1];
		if (flag === "--json") json = true;
		else if (flag === "--allow-unsigned") allowUnsigned = true;
		else if ([
			"--passport",
			"--trust",
			"--expect-tenant",
			"--expect-commit",
			"--expect-repository",
			"--expect-environment",
			"--require",
			"--min-approvals",
			"--max-age-hours",
			"--previous",
			"--max-snapshot-age-hours",
			"--now"
		].includes(flag) && value !== void 0) {
			v[flag.slice(2)] = value;
			i++;
		} else {
			console.error(`Unknown or incomplete option: ${flag}\n${EVIDENCE_USAGE}`);
			return 64;
		}
	}
	if (!v.passport || !v["expect-tenant"] || !v.trust && !allowUnsigned) {
		console.error(`evidence needs --passport, --expect-tenant and --trust (or --allow-unsigned).\n${EVIDENCE_USAGE}`);
		return 64;
	}
	const now = v.now ? Number.isFinite(Date.parse(v.now)) ? new Date(v.now).toISOString() : null : (/* @__PURE__ */ new Date()).toISOString();
	if (!now) {
		console.error("--now needs a time such as 2026-12-19T12:00:00Z.");
		return 64;
	}
	const required = (v.require ?? "build,approval").split(",").map((item) => item.trim()).filter(Boolean);
	if (required.some((item) => ![
		"build",
		"deployment",
		"approval",
		"pull-request"
	].includes(item))) {
		console.error("--require takes build, deployment, approval and pull-request, separated by commas.");
		return 64;
	}
	const numbers = Object.fromEntries([
		"min-approvals",
		"max-age-hours",
		"max-snapshot-age-hours"
	].filter((key) => v[key] !== void 0).map((key) => [key, Number(v[key])]));
	if (Object.values(numbers).some((value) => !Number.isFinite(value) || value < 0)) {
		console.error("--min-approvals, --max-age-hours and --max-snapshot-age-hours need non-negative numbers.");
		return 64;
	}
	let trust = null;
	if (v.trust) {
		const text = readBounded(v.trust, 262144);
		const parsed = text === null ? null : parseTrustStore(text);
		if (!parsed?.store) {
			console.error(`The trust store cannot be used${parsed ? `: ${parsed.problem}` : "."}`);
			return 64;
		}
		trust = parsed.store;
	}
	const passportText = readBounded(v.passport, PASSPORT_LIMITS.bytes);
	if (passportText === null) {
		console.error(`Cannot read ${v.passport} (or it is larger than ${PASSPORT_LIMITS.bytes} bytes).`);
		return 64;
	}
	const recordText = readBounded(file, EVIDENCE_LIMITS.bytes);
	if (recordText === null) {
		console.error(`Cannot read ${file} (or it is larger than ${EVIDENCE_LIMITS.bytes} bytes).`);
		return 1;
	}
	const previousText = v.previous ? readBounded(v.previous, EVIDENCE_LIMITS.bytes) : null;
	if (v.previous && previousText === null) {
		console.error(`Release evidence: FAIL · cannot read ${v.previous} (or it is larger than ${EVIDENCE_LIMITS.bytes} bytes).`);
		return 1;
	}
	const result = await checkRelease({
		passportText,
		evidenceText: recordText,
		previousText,
		manifest: bundled,
		now,
		expectTenant: v["expect-tenant"],
		trust,
		engine: nobleEngine,
		requireTrustedSigner: !allowUnsigned,
		expect: {
			commit: v["expect-commit"],
			repository: v["expect-repository"],
			environment: v["expect-environment"]
		},
		policy: {
			required,
			minApprovals: numbers["min-approvals"] ?? 1
		},
		maxAgeHours: numbers["max-age-hours"],
		maxSnapshotAgeHours: numbers["max-snapshot-age-hours"]
	});
	const { decision, reasons, verification, revalidation } = result;
	const passport = { root: result.passportRoot ?? "" };
	if (json) console.log(JSON.stringify({
		kind: "king-release-evidence-check",
		decision,
		reasons,
		verification: {
			...verification,
			record: void 0
		},
		revalidation,
		passportRoot: passport.root,
		evidenceRoot: verification.evidenceRoot
	}, null, 2));
	else {
		console.log(`Release evidence: ${decision}${verification.evidenceRoot ? ` · record ${verification.evidenceRoot.slice(0, 16)}…` : ""} · Passport ${passport.root.slice(0, 16)}… · signer ${verification.signer.trust.toLowerCase().replace(/_/g, " ")}`);
		for (const item of verification.items) console.log(`  ${item.basis === "CHECKED_HERE" ? "checked here " : item.basis === "SIGNED_CLAIM" ? "signed claim " : "unsigned claim"}  ${item.title}`);
		for (const reason of reasons) console.log(`  FAIL ${reason.code}: ${reason.explanation}`);
		if (revalidation) console.log(`  Decision: ${revalidation.recommendation.status.toLowerCase().replace(/_/g, " ")}. ${revalidation.recommendation.explanation}`);
		console.log("  A trusted signature shows who vouches for the record. It does not show that a build ran or an approval was given.");
		console.log("  Provider-verified: none. No code host, CI or deployment system is contacted; signed items remain claims.");
	}
	return decision === "PASS" ? 0 : 1;
}
async function main(argv) {
	const [command, file, ...rest] = argv;
	if (command === "evidence") return evidenceMain(file, rest);
	if (command !== "verify" || !file) {
		console.error(USAGE);
		return 64;
	}
	const options = {
		manifest: bundled,
		now: (/* @__PURE__ */ new Date()).toISOString()
	};
	let json = false;
	let lean = null;
	let trust = null;
	let requireSignature = false;
	let requireTrustedSigner = false;
	let minimum;
	for (let i = 0; i < rest.length; i++) {
		const flag = rest[i];
		const value = rest[i + 1];
		if (flag === "--json") json = true;
		else if (flag === "--require-signature") requireSignature = true;
		else if (flag === "--require-trusted-signer") requireTrustedSigner = true;
		else if ([
			"--expect-root",
			"--expect-head",
			"--expect-tenant",
			"--expect-policy",
			"--max-age-hours",
			"--lean",
			"--now",
			"--trust",
			"--min-algorithm"
		].includes(flag) && value !== void 0) {
			i++;
			if (flag === "--expect-root") options.expectRoot = value;
			else if (flag === "--expect-head") options.expectHead = value;
			else if (flag === "--expect-tenant") options.expectTenant = value;
			else if (flag === "--now") {
				if (!Number.isFinite(Date.parse(value))) {
					console.error("--now needs a time such as 2026-12-17T12:00:00Z.");
					return 64;
				}
				options.now = new Date(value).toISOString();
			} else if (flag === "--expect-policy") options.expectPolicyDigest = value;
			else if (flag === "--lean") lean = value;
			else if (flag === "--trust") {
				let text;
				try {
					if (statSync(value).size > 262144) {
						console.error("The trust store is too large.");
						return 64;
					}
					text = readFileSync(value, "utf8");
				} catch {
					console.error(`Cannot read ${value}.`);
					return 64;
				}
				const parsed = parseTrustStore(text);
				if (!parsed.store) {
					console.error(`The trust store cannot be used: ${parsed.problem}`);
					return 64;
				}
				trust = parsed.store;
			} else if (flag === "--min-algorithm") {
				if (!isAlgorithm(value)) {
					console.error(`--min-algorithm needs one of ${Object.keys(ALGORITHMS).join(", ")}.`);
					return 64;
				}
				minimum = value;
			} else {
				options.maxAgeHours = Number(value);
				if (!Number.isFinite(options.maxAgeHours) || options.maxAgeHours <= 0) {
					console.error("--max-age-hours needs a positive number.");
					return 64;
				}
			}
		} else {
			console.error(`Unknown or incomplete option: ${flag}\n${USAGE}`);
			return 64;
		}
	}
	if (requireTrustedSigner && !trust) {
		console.error("--require-trusted-signer needs --trust <trust-store.json>.");
		return 64;
	}
	let size;
	try {
		size = statSync(file).size;
	} catch {
		console.error(`Cannot read ${file}.`);
		return 64;
	}
	if (size > PASSPORT_LIMITS.bytes) {
		console.error(`${file} is ${size} bytes. The limit is ${PASSPORT_LIMITS.bytes}.`);
		return 1;
	}
	if (lean) options.kernelReplay = replayLean(lean);
	options.signature = {
		engine: nobleEngine,
		trust,
		policy: {
			minimumAlgorithm: minimum,
			expectedTenant: options.expectTenant,
			requireSignature
		}
	};
	const result = await verifyUnderPolicy(readFileSync(file, "utf8"), options, trustRequirement({
		requireSignature,
		requireTrustedSigner
	}));
	console.log(json ? JSON.stringify(result, null, 2) : renderText(result));
	return EXIT[result.summary.verdict];
}
main(process.argv.slice(2)).then((code) => {
	process.exitCode = code;
}, (error) => {
	console.error(`The verifier stopped: ${error instanceof Error ? error.message : "unknown error"}`);
	process.exitCode = 1;
});

export {  };