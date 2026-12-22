import { useCallback, useEffect, useRef, useState } from 'react';
import { toAlternative, type Alternative, type Intervention, type OptimizerResult, type Plan, type SingleChange } from '../lib/recoveryView';
import type { DecisionLabController } from './useDecisionLab';

export const WHAT_IF_DELAY_MS = 600;
export const WHAT_IF_LIMIT = 6;
export type LeverKind = 'reduce-duration' | 'unblock-dependency' | 'adjust-deadline' | 'defer-scope';
export type Lever = { id: number; kind: LeverKind; target: string; days: number };
export type WhatIfResult = { baseline: Plan; byLever: Record<number, Alternative | { refused: string }>;
  /** Every change applied to one plan and simulated. Null with fewer than two changes. */
  together: Alternative | { refused: string } | null; digest: string | null; capturedAt: string; seed: number; baselineMoved: boolean };

const toIntervention = ({ kind, target, days }: Lever): SingleChange => {
  const rationale = 'What-if assumption entered by the user.';
  if (kind === 'reduce-duration') return { kind, issueKey: target, days, rationale };
  if (kind === 'adjust-deadline') return { kind, businessDays: days, rationale };
  if (kind === 'defer-scope') return { kind, issueKeys: [target], rationale };
  const [predecessor, successor] = target.split('>');
  return { kind, predecessor, successor, rationale };
};

/**
 * Runs the user's changes through the bounded optimizer.
 *
 * A burst of edits becomes one request: edits wait for a short pause, at most
 * one request is in flight, and only the newest edit is sent after it returns.
 * Forge cannot cancel a running request, so each reply carries the generation it
 * was sent with. A reply for older inputs is dropped, never displayed.
 */
export function useWhatIf(lab: DecisionLabController, automatic: boolean) {
  const { visibleAnalysis: analysis, analyze, projectKeys } = lab;
  const ready = analysis?.state === 'complete' && analysis.retrieval.state === 'complete' ? analysis : null;
  const [levers, setLevers] = useState<Lever[]>([]);
  const [result, setResult] = useState<WhatIfResult | null>(null);
  const [status, setStatus] = useState<'idle' | 'waiting' | 'running'>('idle');
  const [error, setError] = useState('');
  const generation = useRef(0);
  const inFlight = useRef(false);
  const queued = useRef(false);
  const nextId = useRef(0);
  // The newest inputs, so a queued request never sends values from an old render.
  const latest = useRef({ ready, levers, lab, analyze, projectKeys });
  latest.current = { ready, levers, lab, analyze, projectKeys };

  const send = useCallback(async () => {
    const { ready: base, levers: active, lab: current, analyze: call, projectKeys: keys } = latest.current;
    if (!base || !active.length) return;
    if (inFlight.current) { queued.current = true; return; }
    const sent = generation.current;
    inFlight.current = true; queued.current = false;
    setStatus('running'); setError('');
    const optional = new Set(active.filter((lever) => lever.kind === 'defer-scope').map((lever) => lever.target));
    const seed = base.monteCarlo!.seed;
    const changes = active.map(toIntervention);
    const interventions: Intervention[] = changes.length > 1 ? [...changes, { kind: 'combined', interventions: changes, rationale: 'What-if changes simulated together.' }] : changes;
    const request = {
      schemaVersion: '1.0.0', seed, retrievalState: 'complete', interventions,
      scopeClassifications: Object.fromEntries(base.evidence.issues.map(({ key }) => [key, optional.has(key) ? 'optional' : 'unclassified'])),
      maxOvertimeDays: 0, deadlinePriority: 0.6, scopePriority: 0.2,
      policy: { schemaVersion: '1.0.0', minDeadlineProbability: null, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false },
    };
    let failure = ''; let next: WhatIfResult | null = null;
    try {
      const response = await call(keys, seed, base.evidence.deadline, current.assumptionInputs, undefined, { mode: 'optimize', request });
      if (!response.ok) failure = response.error.message;
      else {
        const optimized = response.data.phase4a?.result as OptimizerResult | undefined;
        const baseline = optimized?.evaluatedPlans?.find((plan) => plan.id === 'baseline');
        if (!baseline) failure = optimized?.reason ?? 'The engine could not evaluate these changes. Run the analysis again.';
        else {
          const read = (index: number) => {
            const id = `proposal-${String(index + 1).padStart(2, '0')}`;
            const plan = optimized!.evaluatedPlans!.find((item) => item.id === id);
            return plan ? toAlternative(plan, baseline) : { refused: optimized!.skippedDetails?.find((item) => item.id === id)?.reason ?? 'The engine did not evaluate this change.' };
          };
          next = {
          baseline, digest: optimized!.evidence?.digest ?? null, capturedAt: response.data.capturedAt, seed,
          byLever: Object.fromEntries(active.map((lever, index) => [lever.id, read(index)])),
          together: active.length > 1 ? read(active.length) : null,
          // Jira may have changed since the analysis the user started from.
          baselineMoved: baseline.outcome.p80Days !== base.monteCarlo!.completionDays!.p80Days || baseline.outcome.deadlineProbability !== base.monteCarlo!.deadlineSuccessProbability,
          };
        }
      }
    } catch { failure = 'The simulation could not reach the resolver. Try again.'; }
    inFlight.current = false;
    if (sent === generation.current) { setResult(next); setError(failure); setStatus('idle'); }
    if (queued.current) void send();
  }, []);

  const inputHash = ready?.inputHash ?? '';
  const previousHash = useRef(inputHash);
  useEffect(() => {
    // New evidence can remove issues and links, so old changes are not reused.
    if (previousHash.current === inputHash) return;
    previousHash.current = inputHash;
    generation.current += 1; queued.current = false;
    setLevers([]);
  }, [inputHash]);

  useEffect(() => {
    generation.current += 1;
    queued.current = false;
    setResult(null); setError('');
    if (!levers.length || !inputHash) { setStatus('idle'); return; }
    if (!automatic) { setStatus('idle'); return; }
    setStatus('waiting');
    const timer = window.setTimeout(() => void send(), WHAT_IF_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [levers, inputHash, automatic, send]);

  const add = (kind: LeverKind, target: string, days: number) => setLevers((current) => current.length >= WHAT_IF_LIMIT ? current : [...current, { id: ++nextId.current, kind, target, days }]);
  const change = (id: number, update: Partial<Omit<Lever, 'id' | 'kind'>>) => setLevers((current) => current.map((lever) => lever.id === id ? { ...lever, ...update } : lever));
  const remove = (id: number) => setLevers((current) => current.filter((lever) => lever.id !== id));
  return { ready, levers, result, status, error, add, change, remove, clear: () => setLevers([]), send, automatic };
}

export type WhatIfController = ReturnType<typeof useWhatIf>;
