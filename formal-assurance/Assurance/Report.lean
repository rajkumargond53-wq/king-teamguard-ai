import Assurance.Policy
import Assurance.Governance

namespace Assurance

def outcomeName : Truth → String
  | .yes => "SATISFIED"
  | .no => "VIOLATED"
  | .unknown => "UNKNOWN"
  | .conflict => "CONFLICT"

def observation (id : String) (problems : Bool) (facts : Facts)
    (rules : List Rule) (conflicts : List (List String)) : String :=
  let rows := evaluate facts rules conflicts
  String.intercalate "|" ([
    id, outcomeName (policyOutcome problems rows),
    if eligible problems rows then "ELIGIBLE" else "WITHHELD",
    if approvalsRecorded problems rows then "APPROVALS_RECORDED" else "NOT_AUTHORIZED"
  ] ++ rows.map (fun row => s!"{row.id}:{(row.applies.map toString).getD "-"}:{(row.outcome.map outcomeName).getD "-"}"))

def approvalName : Option ApprovalProblem → String
  | none => "-"
  | some .invalidState => "INVALID_STATE"
  | some .self => "SELF_APPROVAL_NOT_ALLOWED"
  | some .duplicate => "DUPLICATE_APPROVER"
  | some .expired => "DECISION_EXPIRED"

end Assurance
