import Assurance.Policy

/- Additive model extension. Inputs assume the existing policy evaluator's typed traces.
   TypeScript correspondence requires separate conformance tests. This proves no
   forecast accuracy, trace authenticity, Jira permission or execution authorization. -/
namespace Assurance.DecisionAssurance

def recommend (complete fresh : Bool) (nominal : List Trace)
    (scenarios : List (List Trace)) (candidate : Nat) : Option Nat :=
  if complete && fresh && eligible false nominal &&
      scenarios.all (eligible false) then some candidate else none

theorem incompleteAbstains (fresh : Bool) (nominal : List Trace)
    (scenarios : List (List Trace)) (candidate : Nat) :
    recommend false fresh nominal scenarios candidate = none := by
  simp [recommend]

theorem staleAbstains (complete : Bool) (nominal : List Trace)
    (scenarios : List (List Trace)) (candidate : Nat) :
    recommend complete false nominal scenarios candidate = none := by
  simp [recommend]

theorem recommendationNominalSound (complete fresh : Bool) (nominal : List Trace)
    (scenarios : List (List Trace)) (candidate chosen : Nat)
    (selected : recommend complete fresh nominal scenarios candidate = some chosen) :
    eligible false nominal = true := by
  unfold recommend at selected
  split at selected
  · rename_i valid
    simp only [Bool.and_eq_true] at valid
    exact valid.1.2
  · contradiction

theorem recommendationScenarioSound (complete fresh : Bool) (nominal : List Trace)
    (scenarios : List (List Trace)) (candidate chosen : Nat)
    (selected : recommend complete fresh nominal scenarios candidate = some chosen) :
    ∀ rows ∈ scenarios, eligible false rows = true := by
  unfold recommend at selected
  split at selected
  · rename_i valid
    simp only [Bool.and_eq_true] at valid
    exact List.all_eq_true.mp valid.2
  · contradiction

#print axioms incompleteAbstains
#print axioms staleAbstains
#print axioms recommendationNominalSound
#print axioms recommendationScenarioSound
end Assurance.DecisionAssurance
