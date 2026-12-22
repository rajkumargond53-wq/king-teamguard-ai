import Std

namespace Assurance

inductive Evidence (α : Type) where
  | known (value : α)
  | missing
  | conflicting

inductive Truth where
  | yes | no | unknown | conflict
  deriving BEq, Repr, DecidableEq, ReflBEq, LawfulBEq

inductive Comparison where
  | eq | gte | lte | gt | lt

structure Facts where
  flags : String → Evidence Bool
  numbers : String → Evidence Nat

/-- Numeric atoms use the ordered bit encoding of finite nonnegative binary64
    values, with both zeros identified. Validation occurs before this boundary. -/
inductive Condition where
  | flag (fact : String) (expected : Bool)
  | number (fact : String) (op : Comparison) (threshold : Int)
  | all (parts : List Condition)
  | any (parts : List Condition)
  | negate (condition : Condition)

def compareNumber (op : Comparison) (left right : Int) : Bool :=
  match op with
  | .eq => left == right
  | .gte => decide (left ≥ right)
  | .lte => decide (left ≤ right)
  | .gt => decide (left > right)
  | .lt => decide (left < right)

def predicate (evidence : Evidence α) (test : α → Bool) : Truth :=
  match evidence with
  | .known value => if test value then .yes else .no
  | .missing => .unknown
  | .conflicting => .conflict

def combine (decisive defaultValue : Truth) (parts : List Truth) : Truth :=
  if parts.contains decisive then decisive
  else if parts.contains .conflict then .conflict
  else if parts.contains .unknown then .unknown
  else defaultValue

def truth (facts : Facts) : Condition → Truth
  | .flag fact expected => predicate (facts.flags fact) (· == expected)
  | .number fact op threshold => predicate (facts.numbers fact) (fun n => compareNumber op (Int.ofNat n) threshold)
  | .all parts => combine .no .yes (parts.map (truth facts))
  | .any parts => combine .yes .no (parts.map (truth facts))
  | .negate condition =>
    match truth facts condition with
    | .yes => .no
    | .no => .yes
    | other => other

inductive Fact where
  | flag (name : String)
  | number (name : String)

inductive Stage where
  | eligibility | authorization
  deriving BEq, Repr, DecidableEq, ReflBEq, LawfulBEq

structure Rule where
  id : String
  stage : Stage
  guard : Option Condition
  require : Condition
  evidence : List Fact

structure Trace where
  id : String
  stage : Stage
  applies : Option Bool
  outcome : Option Truth
  deriving BEq, Repr, DecidableEq, ReflBEq, LawfulBEq

/-- Known values here mean the typed fact was present. The rule still tests its
    value separately, even when a condition could settle on another fact. -/
def evidenceState (facts : Facts) : Fact → Truth
  | .flag name => predicate (facts.flags name) (fun _ => true)
  | .number name => predicate (facts.numbers name) (fun _ => true)

def evaluateRule (facts : Facts) (rule : Rule) : Trace :=
  let (applies, outcome) :=
    match rule.guard.map (truth facts) |>.getD .yes with
    | .no => (some false, none)
    | .unknown => (none, some .unknown)
    | .conflict => (none, some .conflict)
    | .yes =>
      let needed := combine .conflict .yes (rule.evidence.map (evidenceState facts))
      (some true, some (if needed == .yes then truth facts rule.require else needed))
  ⟨rule.id, rule.stage, applies, outcome⟩

/-- The input groups are contradictions reported by the bounded analysis in
    TypeScript. A group of two or fewer affects this plan only if all apply. -/
def markConflicts (groups : List (List String)) (rows : List Trace) : List Trace :=
  let applies := fun id => rows.any (fun row => row.id == id && row.applies == some true)
  let conflicting := groups.filter (fun ids => decide (ids.length > 2) || ids.all applies) |>.flatten
  rows.map (fun row =>
    if row.applies == some true && conflicting.contains row.id then { row with outcome := some .conflict }
    else row)

def withholding (row : Trace) : Bool :=
  row.outcome == some .conflict ||
    (row.stage == .eligibility && row.outcome.isSome && row.outcome != some .yes)

def outstanding (row : Trace) : Bool :=
  row.stage == .authorization && row.outcome.isSome && row.outcome != some .yes

def eligible (problems : Bool) (rows : List Trace) : Bool :=
  !problems && rows.all (fun row => !withholding row)

def policyOutcome (problems : Bool) (rows : List Trace) : Truth :=
  if problems then .unknown
  else
    let outcomes := (rows.filter fun row => row.stage == .eligibility ||
      row.outcome == some .conflict).filterMap Trace.outcome
    if outcomes.contains .conflict then .conflict
    else if outcomes.contains .unknown then .unknown
    else if outcomes.contains .no then .no else .yes

def approvalsRecorded (problems : Bool) (rows : List Trace) : Bool :=
  eligible problems rows && rows.all (fun row => !outstanding row)

/-- Mandatory eligibility is distinct from the optional mandatory-scope limit
    and from the separate runtime approval service. Numeric constants encode
    0, 1 and 24 using the same positive binary64 representation as the inputs. -/
def mandatoryRules : List Rule :=
  [⟨"king.scope-authorized", .eligibility, none, .flag "scopeAuthorized" true, [.flag "scopeAuthorized"]⟩,
   ⟨"king.evidence-complete", .eligibility, none, .flag "evidenceComplete" true, [.flag "evidenceComplete"]⟩,
   ⟨"king.evidence-fresh", .eligibility, some (.flag "evidenceIsLive" true), .number "evidenceAgeHours" .lte 4627448617123184640, [.number "evidenceAgeHours"]⟩,
   ⟨"king.engine-limits", .eligibility, none, .flag "withinEngineLimits" true, [.flag "withinEngineLimits"]⟩,
   ⟨"king.overlap-confirmed", .eligibility, none, .number "unconfirmedOverlaps" .lte 0, [.number "unconfirmedOverlaps"]⟩,
   ⟨"king.original-date-shown", .eligibility, some (.number "deadlineMoveDays" .gt 0), .number "chanceOnOriginalDate" .gte 0, [.number "chanceOnOriginalDate"]⟩,
   ⟨"king.approval-independent", .authorization, none, .flag "proposerApproved" false, [.flag "proposerApproved"]⟩,
   ⟨"king.approval-human", .authorization, none, .number "approvalsRecorded" .gte 4607182418800017408, [.number "approvalsRecorded"]⟩]

def evaluate (facts : Facts) (supplement : List Rule) (groups : List (List String)) : List Trace :=
  markConflicts groups ((mandatoryRules ++ supplement).map (evaluateRule facts))

theorem eligibilitySoundness (problems : Bool) (rows : List Trace)
    (pass : eligible problems rows = true) :
    problems = false ∧ ∀ row ∈ rows, withholding row = false := by
  simpa [eligible, List.all_eq_true] using pass

theorem missingFlagIsUnknown (facts : Facts) (name : String) (expected : Bool)
    (missing : facts.flags name = .missing) :
    truth facts (.flag name expected) = .unknown := by
  simp [truth, predicate, missing]

theorem missingNumberIsUnknown (facts : Facts) (name : String) (op : Comparison) (threshold : Int)
    (missing : facts.numbers name = .missing) :
    truth facts (.number name op threshold) = .unknown := by
  simp [truth, predicate, missing]

theorem unknownGuardProducesUnknown (facts : Facts) (rule : Rule) (guard : Condition)
    (guarded : rule.guard = some guard) (unknown : truth facts guard = .unknown) :
    (evaluateRule facts rule).applies = none ∧
      (evaluateRule facts rule).outcome = some .unknown := by
  simp [evaluateRule, guarded, unknown]

theorem missingRequiredProducesUnknown (facts : Facts) (rule : Rule) (item : Fact)
    (applies : (rule.guard.map (truth facts)).getD .yes = .yes)
    (required : item ∈ rule.evidence) (missing : evidenceState facts item = .unknown)
    (noConflict : (rule.evidence.map (evidenceState facts)).contains .conflict = false) :
    (evaluateRule facts rule).outcome = some .unknown := by
  have present : .unknown ∈ rule.evidence.map (evidenceState facts) :=
    List.mem_map.mpr ⟨item, required, missing⟩
  have presentBool : (rule.evidence.map (evidenceState facts)).contains .unknown = true := by
    simpa using present
  have resolved : combine .conflict .yes (rule.evidence.map (evidenceState facts)) = .unknown := by
    unfold combine
    rw [noConflict, presentBool]
    rfl
  simp [evaluateRule, applies, resolved]

theorem unknownEligibilityFailsClosed (problems : Bool) (rows : List Trace) (row : Trace)
    (member : row ∈ rows) (stage : row.stage = .eligibility)
    (unknown : row.outcome = some .unknown) : eligible problems rows = false := by
  cases result : eligible problems rows
  · rfl
  have safe := (eligibilitySoundness problems rows result).2 row member
  simp [withholding, stage, unknown] at safe

theorem conflictFailsClosed (problems : Bool) (rows : List Trace) (row : Trace)
    (member : row ∈ rows) (conflict : row.outcome = some .conflict) :
    eligible problems rows = false := by
  cases result : eligible problems rows
  · rfl
  have safe := (eligibilitySoundness problems rows result).2 row member
  simp [withholding, conflict] at safe

theorem mandatoryMonotonicity (problems : Bool) (required additional : List Trace)
    (pass : eligible problems (required ++ additional) = true) :
    eligible problems required = true := by
  obtain ⟨valid, safe⟩ := eligibilitySoundness problems (required ++ additional) pass
  simp only [eligible, valid, Bool.not_false, Bool.true_and, List.all_eq_true]
  intro row member
  simp [safe row (List.mem_append_left additional member)]

theorem deterministicEvaluation (facts : Facts) (rules : List Rule) (groups : List (List String))
    (first second : List Trace) (one : evaluate facts rules groups = first)
    (two : evaluate facts rules groups = second) : first = second := one.symm.trans two

private theorem markingPreservesWithholding (groups : List (List String)) (raw : List Trace)
    (row : Trace) (member : row ∈ raw) (failure : withholding row = true) :
    ∃ marked ∈ markConflicts groups raw, withholding marked = true := by
  simp only [markConflicts]
  refine ⟨_, List.mem_map.mpr ⟨row, member, rfl⟩, ?_⟩
  split
  · simp [withholding]
  · exact failure

theorem mandatoryNonBypass (facts : Facts) (extra : List Rule) (groups : List (List String))
    (problems : Bool) (rule : Rule) (member : rule ∈ mandatoryRules)
    (failure : withholding (evaluateRule facts rule) = true) :
    eligible problems (evaluate facts extra groups) = false := by
  have rawMember : evaluateRule facts rule ∈ (mandatoryRules ++ extra).map (evaluateRule facts) :=
    List.mem_map.mpr ⟨rule, List.mem_append_left extra member, rfl⟩
  obtain ⟨marked, present, blocked⟩ := markingPreservesWithholding groups _ _ rawMember failure
  cases result : eligible problems (evaluate facts extra groups)
  · rfl
  have safe := (eligibilitySoundness problems _ result).2 marked present
  rw [blocked] at safe
  contradiction

theorem symbolicAuthorizationSafety (problems : Bool) (rows : List Trace)
    (recorded : approvalsRecorded problems rows = true) :
    eligible problems rows = true ∧ ∀ row ∈ rows, outstanding row = false := by
  simpa [approvalsRecorded, List.all_eq_true] using recorded

end Assurance
