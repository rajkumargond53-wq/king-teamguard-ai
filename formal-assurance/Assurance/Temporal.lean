import Std

/-!
# Temporal model of the sandbox decision lifecycle

`step` restates, as a function on recorded events, the rules that
`GovernanceService` in `src/governance/core.ts` applies and that
`verifyTrace` in `src/governance/temporal.ts` checks on the audit ledger. A run is
a list of events, and `Reach` is every state a run from a fresh decision can end in.

The theorems are about this model. They say nothing about Jira, storage
transactions or the clock. The model takes recorded events and their times as
given, and its link to TypeScript is a comparison of both on generated event
sequences (see `formal-assurance/check.mjs`).
-/
set_option linter.unusedSimpArgs false

namespace Assurance

inductive Life where
  | fresh | pending | approved | executing | executed | part | rolledBack
  | conflict | failed | rejected | expired
  deriving BEq, DecidableEq, Repr

inductive Undo where
  | idle | requested | verified | part | conflict
  deriving BEq, DecidableEq, Repr

/-- One decision. `need`, `independent` and `expiresAt` come from the saved proposal. -/
structure Run where
  life : Life
  undo : Undo
  proposer : String
  approvers : List String
  lastAt : Nat
  expiresAt : Nat
  need : Nat
  independent : Bool

inductive Ev where
  | propose (actor : String) (now : Nat)
  | approve (actor : String) (reached : Bool) (now : Nat)
  | reject (now : Nat)
  | expire (now : Nat)
  | intent (now : Nat)
  | reconRequired (now : Nat)
  | result (to : Life) (now : Nat)
  | reconciled (to : Life) (now : Nat)
  | undoConflict (now : Nat)
  | undoIntent (now : Nat)
  | undoResult (verified : Bool) (now : Nat)

def Ev.time : Ev → Nat
  | .propose _ t | .approve _ _ t | .reject t | .expire t | .intent t | .reconRequired t
  | .result _ t | .reconciled _ t | .undoConflict t | .undoIntent t | .undoResult _ t => t

/-- Statuses from which a rollback can start. -/
def settled : Life → Bool
  | .executed | .part => true
  | _ => false

/-- Statuses that need the required approvals behind them. -/
def progressed : Life → Bool
  | .approved | .executing | .executed | .part | .rolledBack | .conflict | .failed => true
  | _ => false

def terminal : Life → Bool
  | .rejected | .expired | .rolledBack | .failed | .conflict => true
  | _ => false

def newRun (need : Nat) (independent : Bool) (expiresAt : Nat) : Run :=
  { life := .fresh, undo := .idle, proposer := "", approvers := [], lastAt := 0,
    expiresAt := expiresAt, need := need, independent := independent }

/-- A step is taken only if time did not go backwards and its guard holds. -/
def guarded (r : Run) (now : Nat) (ok : Prop) [Decidable ok] (next : Run) : Option Run :=
  if r.lastAt ≤ now ∧ ok then some next else none

def step (r : Run) (e : Ev) : Option Run :=
  if r.life = .fresh then
    match e with
    | .propose actor now => some { r with life := .pending, proposer := actor, lastAt := now }
    | _ => none
  else match e with
    | .propose _ _ => none
    | .approve actor reached now =>
        guarded r now (r.life = .pending ∧ actor ∉ r.approvers ∧ (r.independent = false ∨ r.proposer ≠ actor)
            ∧ now < r.expiresAt ∧ reached = decide (r.need ≤ r.approvers.length + 1))
          { r with life := if reached then .approved else .pending, approvers := actor :: r.approvers, lastAt := now }
    | .reject now => guarded r now (r.life = .pending) { r with life := .rejected, lastAt := now }
    | .expire now =>
        guarded r now (r.life = .pending ∨ r.life = .approved) { r with life := .expired, lastAt := now }
    | .intent now =>
        guarded r now (r.life = .approved ∧ now < r.expiresAt ∧ r.need ≤ r.approvers.length)
          { r with life := .executing, lastAt := now }
    | .reconRequired now => guarded r now (r.life = .executing) { r with lastAt := now }
    | .result to now =>
        guarded r now (r.life = .executing ∧ (to = .executed ∨ to = .part ∨ to = .conflict))
          { r with life := to, lastAt := now }
    | .reconciled to now =>
        guarded r now (r.life = .executing ∧ (to = .executed ∨ to = .failed ∨ to = .part))
          { r with life := to, lastAt := now }
    | .undoConflict now =>
        guarded r now (settled r.life = true ∧ r.undo = .idle)
          { r with life := .conflict, undo := .conflict, lastAt := now }
    | .undoIntent now =>
        guarded r now (settled r.life = true ∧ r.undo = .idle) { r with undo := .requested, lastAt := now }
    | .undoResult verified now =>
        guarded r now (settled r.life = true ∧ r.undo = .requested)
          { r with life := if verified then .rolledBack else .part,
                   undo := if verified then .verified else .part, lastAt := now }

/-- Run a list of events from a state. -/
def run (r : Run) : List Ev → Option Run
  | [] => some r
  | e :: rest => match step r e with
    | some next => run next rest
    | none => none

/-- The states a run from `start` can reach. -/
inductive Reach (start : Run) : Run → Prop where
  | here : Reach start start
  | next {r t : Run} (e : Ev) : Reach start r → step r e = some t → Reach start t

/-- A decision before its proposal. -/
def Fresh (r : Run) : Prop := r.life = .fresh ∧ r.approvers = []

/-- Order of statuses. A step never goes down. -/
def rank : Life → Nat
  | .fresh => 0 | .pending => 1 | .approved => 2 | .executing => 3 | .executed => 4
  | .part => 5 | .rolledBack => 6 | .conflict => 7 | .failed => 7 | .rejected => 7 | .expired => 7

/-- Final statuses have no further step. -/
theorem terminalAbsorbing (r : Run) (e : Ev) (h : terminal r.life = true) : step r e = none := by
  have hl : r.life = .rejected ∨ r.life = .expired ∨ r.life = .rolledBack ∨ r.life = .failed ∨ r.life = .conflict := by
    cases hh : r.life <;> simp_all [terminal]
  rcases hl with hl | hl | hl | hl | hl <;> cases e <;> simp [step, guarded, hl, settled]

/-- An approval is recorded only while the decision is pending and open. -/
theorem approvalNeedsOpenPending (r t : Run) (actor : String) (reached : Bool) (now : Nat)
    (h : step r (.approve actor reached now) = some t) :
    r.life = .pending ∧ now < r.expiresAt ∧ actor ∉ r.approvers := by
  simp only [step, guarded] at h
  split at h
  · simp at h
  · split at h
    · rename_i ok; exact ⟨ok.2.1, ok.2.2.2.2.1, ok.2.2.1⟩
    · simp at h

/-- Execution starts only from APPROVED, before expiry, with the required approvals. -/
theorem executionNeedsApproval (r t : Run) (now : Nat) (h : step r (.intent now) = some t) :
    r.life = .approved ∧ now < r.expiresAt ∧ r.need ≤ r.approvers.length := by
  simp only [step, guarded] at h
  split at h
  · simp at h
  · split at h
    · rename_i ok; exact ok.2
    · simp at h

/-- A rollback starts only from EXECUTED or PARTIAL, and only once. -/
theorem rollbackNeedsSettled (r t : Run) (now : Nat) (h : step r (.undoIntent now) = some t) :
    settled r.life = true ∧ r.undo = .idle := by
  simp only [step, guarded] at h
  split at h
  · simp at h
  · split at h
    · rename_i ok; exact ok.2
    · simp at h

/-- Every step either keeps the status or moves it strictly up, so no status repeats. -/
theorem statusNeverGoesDown (r t : Run) (e : Ev) (h : step r e = some t) :
    t.life = r.life ∨ rank r.life < rank t.life := by
  cases e <;> dsimp only [step, guarded] at h
  iterate 3 (all_goals (try split at h))
  all_goals (first | (obtain rfl := Option.some.inj h) | exact absurd h (by simp))
  all_goals simp_all [rank]
  all_goals (try (split <;> simp_all [settled]))

/-- The proposal terms never change after the proposal is saved. -/
theorem termsNeverChange (r t : Run) (e : Ev) (h : step r e = some t) :
    t.need = r.need ∧ t.independent = r.independent ∧ t.expiresAt = r.expiresAt := by
  cases e <;> dsimp only [step, guarded] at h
  iterate 3 (all_goals (try split at h))
  all_goals (first | (obtain rfl := Option.some.inj h) | exact absurd h (by simp))
  all_goals simp_all

theorem settledProgressed (l : Life) (h : settled l = true) : progressed l = true := by
  cases l <;> simp_all [settled, progressed]

/-- What every reachable decision satisfies. -/
def Inv (r : Run) : Prop :=
  r.approvers.Nodup ∧ (r.independent = true → r.proposer ∉ r.approvers)
    ∧ (progressed r.life = true → r.need ≤ r.approvers.length)
    ∧ (r.life = .rolledBack → r.undo = .verified) ∧ (r.life = .fresh → r.approvers = [])

theorem invariantStep (r t : Run) (e : Ev) (h : step r e = some t) (hi : Inv r) : Inv t := by
  obtain ⟨hn, hp, hg, hr, hf⟩ := hi
  cases e <;> dsimp only [step, guarded] at h
  iterate 3 (all_goals (try split at h))
  all_goals (first | (obtain rfl := Option.some.inj h) | exact absurd h (by simp))
  all_goals simp_all [Inv, progressed, settled]
  all_goals (try (rintro rfl; simp_all [Inv, progressed, settled]))
  all_goals (try (rintro hind rfl; simp_all [Inv, progressed, settled]))
  all_goals (try (intro hind; intro hmem; simp_all [Inv, progressed, settled]))
  all_goals (try (rename_i hh; obtain ⟨_, _, hto⟩ := hh; rcases hto with rfl | rfl | rfl <;> simp_all))
  all_goals (try (cases hl : r.life <;> simp_all))

theorem invariantReach (start : Run) (hs : Fresh start) (r : Run) (h : Reach start r) : Inv r := by
  induction h with
  | here => obtain ⟨hl, ha⟩ := hs; simp [Inv, ha, hl, progressed]
  | next e _ hstep ih => exact invariantStep _ _ e hstep ih

/-- Proposal terms stay as saved along every run. -/
theorem termsConstant (start r : Run) (h : Reach start r) :
    r.need = start.need ∧ r.independent = start.independent := by
  induction h with
  | here => exact ⟨rfl, rfl⟩
  | next e _ hstep ih =>
      have := termsNeverChange _ _ e hstep
      exact ⟨this.1.trans ih.1, this.2.1.trans ih.2⟩

/-- Execution, and every status after it, has the required approvals behind it. -/
theorem approvalsBeforeProgress (start r : Run) (hs : Fresh start) (h : Reach start r)
    (p : progressed r.life = true) : start.need ≤ r.approvers.length := by
  rw [← (termsConstant start r h).1]; exact (invariantReach start hs r h).2.2.1 p

/-- One account is never recorded twice as an approver. -/
theorem reviewersAreDistinct (start r : Run) (hs : Fresh start) (h : Reach start r) : r.approvers.Nodup :=
  (invariantReach start hs r h).1

/-- When approval must be independent, the proposer is never among the approvers. -/
theorem proposerNeverApproves (start r : Run) (hs : Fresh start) (h : Reach start r)
    (ind : start.independent = true) : r.proposer ∉ r.approvers :=
  (invariantReach start hs r h).2.1 (by rw [(termsConstant start r h).2]; exact ind)

/-- ROLLED_BACK is reached only through a verified rollback result. -/
theorem rolledBackWasVerified (start r : Run) (hs : Fresh start) (h : Reach start r)
    (rb : r.life = .rolledBack) : r.undo = .verified :=
  (invariantReach start hs r h).2.2.2.1 rb

end Assurance
