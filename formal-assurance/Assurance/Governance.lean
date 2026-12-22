import Std

namespace Assurance

inductive Status where
  | pending | approved | rejected | expired | stale
  deriving BEq, Repr, DecidableEq

inductive ApprovalProblem where
  | invalidState | self | duplicate | expired
  deriving BEq, Repr, DecidableEq

structure Plan where
  status : Status
  proposer : String
  approvers : List String
  expiresAt : Nat

def approvalProblem (plan : Plan) (actor : String) (now : Nat) : Option ApprovalProblem :=
  if plan.status ≠ .pending then some .invalidState
  else if actor = plan.proposer then some .self
  else if actor ∈ plan.approvers then some .duplicate
  else if now ≥ plan.expiresAt then some .expired
  else none

inductive Freshness where
  | current | stale | hidden
  deriving BEq, DecidableEq

/-- These flags are the server gate results for the same actor, proposal and
    transaction. Forge/Jira, receipt recomputation and CAS supply the results. -/
structure ApprovalChecks where
  tenantMatches : Bool
  canBrowse : Bool
  canAdminister : Bool
  digestMatches : Bool
  revisionMatches : Bool
  replayUnused : Bool

def gate (checks : ApprovalChecks) : Bool :=
  checks.tenantMatches && checks.canBrowse && checks.canAdminister &&
    checks.digestMatches && checks.revisionMatches && checks.replayUnused

def nextApproval (plan : Plan) (actor : String) (now : Nat) (dual : Bool)
    (checks : ApprovalChecks) (evidence : Freshness) : Option Status :=
  if !gate checks then none
  else match approvalProblem plan actor now with
  | some .expired => some .expired
  | some _ => none
  | none =>
    match evidence with
    | .hidden => none
    | .stale => some .stale
    | .current => some (if plan.approvers.length + 1 ≥ (if dual then 2 else 1) then .approved else .pending)

def nextRejection (status : Status) (checks : ApprovalChecks) : Option Status :=
  if decide (status = .pending) && checks.tenantMatches && checks.canBrowse &&
    checks.canAdminister && checks.digestMatches && checks.revisionMatches then some .rejected else none

inductive Legal : Status → Status → Prop where
  | remainsPending : Legal .pending .pending
  | approves : Legal .pending .approved
  | rejects : Legal .pending .rejected
  | expires : Legal .pending .expired
  | closesStale : Legal .pending .stale

theorem authorizationSafety (plan : Plan) (actor : String) (now : Nat) (dual : Bool)
    (checks : ApprovalChecks) (evidence : Freshness)
    (accepted : nextApproval plan actor now dual checks evidence = some .approved) :
    gate checks = true ∧ approvalProblem plan actor now = none ∧ evidence = .current := by
  unfold nextApproval at accepted
  split at accepted
  · contradiction
  · rename_i enabled
    cases problem : approvalProblem plan actor now with
    | none =>
      cases evidence <;> simp_all
    | some problemKind => cases problemKind <;> simp_all

theorem distinctDualApproval (plan : Plan) (actor previous : String) (now : Nat)
    (first : plan.approvers = [previous]) (allowed : approvalProblem plan actor now = none) :
    actor ≠ previous := by
  intro equal
  subst previous
  unfold approvalProblem at allowed
  by_cases pending : plan.status = .pending <;> by_cases same : actor = plan.proposer <;>
    simp [first, pending, same] at allowed

theorem dualApprovalHasTwoDistinctReviewers (plan : Plan) (actor : String) (now : Nat)
    (checks : ApprovalChecks) (evidence : Freshness)
    (pendingCount : plan.approvers.length < 2)
    (priorIndependent : ∀ reviewer ∈ plan.approvers, reviewer ≠ plan.proposer)
    (accepted : nextApproval plan actor now true checks evidence = some .approved) :
    ∃ previous, plan.approvers = [previous] ∧ actor ≠ previous ∧
      previous ≠ plan.proposer ∧ actor ≠ plan.proposer := by
  obtain ⟨enabled, allowed, current⟩ := authorizationSafety plan actor now true checks evidence accepted
  have enough : plan.approvers.length + 1 ≥ 2 := by
    by_cases enoughApprovals : plan.approvers.length + 1 ≥ 2
    · exact enoughApprovals
    · simp [nextApproval, enabled, allowed, current, enoughApprovals] at accepted
  have actorIndependent : actor ≠ plan.proposer := by
    intro equal
    by_cases pending : plan.status = .pending <;> simp [approvalProblem, pending, equal] at allowed
  cases saved : plan.approvers with
  | nil => simp [saved] at enough
  | cons previous rest =>
    cases rest with
    | nil =>
      exact ⟨previous, ⟨rfl, distinctDualApproval plan actor previous now saved allowed,
        priorIndependent previous (by simp [saved]), actorIndependent⟩⟩
    | cons another tail =>
      simp [saved] at pendingCount
      omega

theorem legalApprovalTransition (plan : Plan) (actor : String) (now : Nat) (dual : Bool)
    (checks : ApprovalChecks) (evidence : Freshness) (target : Status)
    (step : nextApproval plan actor now dual checks evidence = some target) :
    Legal plan.status target := by
  have pending : plan.status = .pending := by
    cases status : plan.status
    · rfl
    all_goals simp [nextApproval, approvalProblem, status] at step
  rw [pending]
  by_cases enabled : gate checks = true
  · cases problem : approvalProblem plan actor now with
    | none =>
      cases evidence
      · by_cases enough : plan.approvers.length + 1 ≥ (if dual then 2 else 1)
        · have dest : .approved = target := by simpa [nextApproval, enabled, problem, enough] using step
          cases dest; exact .approves
        · have dest : .pending = target := by simpa [nextApproval, enabled, problem, enough] using step
          cases dest; exact .remainsPending
      · simp [nextApproval, enabled, problem] at step
        cases step; exact .closesStale
      · simp [nextApproval, enabled, problem] at step
    | some issue =>
      cases issue <;> simp [nextApproval, enabled, problem] at step
      cases step; exact .expires
  · simp [nextApproval, enabled] at step

theorem legalRejectionTransition (status : Status) (checks : ApprovalChecks) (target : Status)
    (step : nextRejection status checks = some target) : Legal status target := by
  cases status <;> simp [nextRejection] at step
  obtain ⟨_, ending⟩ := step
  cases ending
  exact .rejects

end Assurance
