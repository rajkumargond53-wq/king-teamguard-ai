import { useEffect, useMemo, useState } from 'react';
import { percentFromShare, shareFromPercent } from '../../../../src/quant/interpretation';
import { buildRecoveryView } from '../lib/recoveryView';
import type { Scenario } from '../types';
import type { DecisionLabController } from './useDecisionLab';

type Inputs = { target: string; shortenDays: string; allowParallel: boolean; extendDays: string; optionalKeys: string[]; approval: 'human' | 'dual'; combine: boolean;
  /** Reason per link, keyed "predecessor>successor". Blank means not confirmed. */
  overlaps: Record<string, string> };
const liveDefaults: Inputs = { target: '80', shortenDays: '1', allowParallel: true, extendDays: '0', optionalKeys: [], approval: 'human', combine: true, overlaps: {} };
/** Starting values for one context. Nothing typed in another context is an input here. */
const defaultsFor = (scenario: Scenario | null): Inputs => scenario
  ? { ...liveDefaults, target: String(percentFromShare(scenario.targetProbability)), shortenDays: '2', optionalKeys: scenario.optionalIssueKeys, overlaps: Object.fromEntries((scenario.confirmedOverlaps ?? []).map((item) => [`${item.predecessor}>${item.successor}`, item.evidence])) }
  : liveDefaults;

/** Inputs for a recovery search. Results stay in the Decision Lab, which already discards stale ones. */
export function useRecovery(lab: DecisionLabController) {
  const { scenario, selectionKey, visibleAnalysis } = lab;
  const [inputs, setInputs] = useState(() => defaultsFor(scenario));
  const [problem, setProblem] = useState('');
  // Links from the last search. They stay listed while options change, because
  // changing an option removes the result they came from.
  const [testedLinks, setTestedLinks] = useState<string[]>([]);

  useEffect(() => {
    // Every switch starts from this context's own defaults. Keeping any value from
    // the last context once sent synthetic targets to a live Jira analysis.
    setInputs(defaultsFor(scenario));
    setTestedLinks([]);
    setProblem('');
  }, [selectionKey, scenario]);

  const update = (change: Partial<Inputs>) => {
    setInputs((current) => ({ ...current, ...change }));
    setProblem('');
    // A result must never sit beside options it was not calculated with.
    lab.invalidateDecisionResult();
  };

  const validate = (): { error: string } | { target: number | null; shortenDays: number; extendDeadlineDays: number; confirmedOverlaps: Array<{ predecessor: string; successor: string; evidence: string }> } => {
    const target = inputs.target.trim() ? shareFromPercent(Number(inputs.target)) : null;
    const shortenDays = Number(inputs.shortenDays); const extendDeadlineDays = Number(inputs.extendDays);
    if (target !== null && !(target >= 0 && target <= 1)) return { error: 'Enter a target from 0 to 100 percent, or leave it blank.' };
    if (!(shortenDays >= 0 && shortenDays <= 30)) return { error: 'Shorten a task by 0 to 30 business days.' };
    if (!Number.isInteger(extendDeadlineDays) || extendDeadlineDays < 0 || extendDeadlineDays > 365) return { error: 'Move the deadline by 0 to 365 whole business days.' };
    if (!shortenDays && !inputs.allowParallel && !extendDeadlineDays && !inputs.optionalKeys.length) return { error: 'Choose at least one kind of change to evaluate.' };
    const confirmedOverlaps = Object.entries(inputs.overlaps).filter(([, evidence]) => evidence.trim()).map(([link, evidence]) => ({ predecessor: link.split('>')[0], successor: link.split('>')[1], evidence: evidence.trim() }));
    if (confirmedOverlaps.some(({ evidence }) => evidence.length < 10 || evidence.length > 300)) return { error: 'Give a reason of 10 to 300 characters for each overlap, or leave it blank.' };
    return { target, shortenDays, extendDeadlineDays, confirmedOverlaps };
  };
  const validateProblem = () => {
    const checked = validate();
    return 'error' in checked ? checked.error : null;
  };
  const find = () => {
    const checked = validate();
    if ('error' in checked) return setProblem(checked.error);
    setProblem('');
    return lab.run(undefined, undefined, undefined, { targetProbability: checked.target, shortenDays: checked.shortenDays, allowParallel: inputs.allowParallel, extendDeadlineDays: checked.extendDeadlineDays, optionalIssueKeys: inputs.optionalKeys, requiredApproval: inputs.approval, combineChanges: inputs.combine, ...(checked.confirmedOverlaps.length ? { confirmedOverlaps: checked.confirmedOverlaps } : {}) });
  };

  const view = useMemo(() => buildRecoveryView(visibleAnalysis), [visibleAnalysis]);
  useEffect(() => {
    const links = view?.alternatives.flatMap(({ intervention }) => intervention?.kind === 'unblock-dependency' ? [`${intervention.predecessor}>${intervention.successor}`] : []);
    if (links) setTestedLinks(links);
  }, [view]);
  const overlapLinks = [...new Set([...Object.keys(inputs.overlaps), ...testedLinks])];
  const targetProbability = inputs.target.trim() && Number.isFinite(Number(inputs.target)) ? shareFromPercent(Number(inputs.target)) : null;
  return { inputs, update, problem, validateProblem, find, view, targetProbability, overlapLinks };
}

export type RecoveryController = ReturnType<typeof useRecovery>;
