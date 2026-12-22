import { useEffect, useState } from 'react';
import { shareFromPercent } from '../../../../src/quant/interpretation';
import type { IntelligenceResult } from '../../../../src/quant/intelligence';
import type { DecisionLabController } from './useDecisionLab';
import type { RecoveryController } from './useRecovery';

type Extras = { reductionBudget: string; maxChanges: string; maxMove: string; measuredOnly: boolean; objective: 'least-change' | 'max-chance'; setSize: '1' | '2' | '3' };
const DEFAULTS: Extras = { reductionBudget: '', maxChanges: '', maxMove: '', measuredOnly: false, objective: 'least-change', setSize: '3' };
/** A blank box means "not limited". It is sent as null and shown as such, never as a number the person did not type. */
const limit = (text: string, label: string, whole: boolean, maximum: number): { value: number | null; problem: string | null } => {
  if (!text.trim()) return { value: null, problem: null };
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 && value <= maximum && (!whole || Number.isInteger(value)) ? { value, problem: null } : { value: null, problem: `${label}: enter ${whole ? 'a whole number' : 'a number'} from 0 to ${maximum}, or leave it blank for no limit.` };
};

/**
 * Inputs for decision intelligence. The recovery inputs are shared with Release Rescue, so both views describe the same
 * question. The run goes through the Decision Lab, so its result, receipt and passport come from one snapshot.
 */
export function useIntelligence(lab: DecisionLabController, recovery: RecoveryController) {
  const [extras, setExtras] = useState<Extras>(DEFAULTS); const [problem, setProblem] = useState('');
  useEffect(() => { setExtras(DEFAULTS); setProblem(''); }, [lab.selectionKey, lab.scenario]);
  const update = (change: Partial<Extras>) => { setExtras((current) => ({ ...current, ...change })); setProblem(''); lab.invalidateDecisionResult(); };
  const result: IntelligenceResult | null = lab.visibleAnalysis?.intelligence ?? null;

  const find = () => {
    const { inputs } = recovery;
    const target = inputs.target.trim() ? shareFromPercent(Number(inputs.target)) : null;
    if (target !== null && !(target >= 0 && target <= 1)) return setProblem('Enter a required chance from 0 to 100 percent, or leave it blank.');
    const shortenDays = Number(inputs.shortenDays); const extendDeadlineDays = Number(inputs.extendDays);
    if (!(shortenDays >= 0 && shortenDays <= 30)) return setProblem('Shorten a task by 0 to 30 business days.');
    if (!Number.isInteger(extendDeadlineDays) || extendDeadlineDays < 0 || extendDeadlineDays > 365) return setProblem('Move the deadline by 0 to 365 whole business days.');
    const budget = limit(extras.reductionBudget, 'Faster-work capacity', false, 1000); const changes = limit(extras.maxChanges, 'Number of changes', true, 10); const move = limit(extras.maxMove, 'Deadline move', true, 365);
    const bad = budget.problem ?? changes.problem ?? move.problem; if (bad) return setProblem(bad);
    const confirmedOverlaps = Object.entries(inputs.overlaps).filter(([, evidence]) => evidence.trim()).map(([link, evidence]) => ({ predecessor: link.split('>')[0], successor: link.split('>')[1], evidence: evidence.trim() }));
    if (confirmedOverlaps.some(({ evidence }) => evidence.length < 10 || evidence.length > 300)) return setProblem('Give a reason of 10 to 300 characters for each overlap, or leave it blank.');
    setProblem('');
    void lab.run(undefined, undefined, undefined, undefined, {
      recovery: { targetProbability: target, shortenDays, allowParallel: inputs.allowParallel, extendDeadlineDays, optionalIssueKeys: inputs.optionalKeys, requiredApproval: inputs.approval, combineChanges: false, ...(confirmedOverlaps.length ? { confirmedOverlaps } : {}) },
      resources: { reductionDaysBudget: budget.value, maxChanges: changes.value, maxDeadlineMoveDays: move.value },
      requireMeasuredEstimates: extras.measuredOnly, objective: extras.objective, maxSetSize: Number(extras.setSize), utility: null,
    });
  };
  return { extras, update, problem, find, result };
}
export type IntelligenceController = ReturnType<typeof useIntelligence>;
