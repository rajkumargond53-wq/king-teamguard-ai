import { useCallback, useEffect, useRef, useState } from 'react';
import { jiraApi } from '../lib/api';
import type { Alternative } from '../lib/recoveryView';
import type { ApiResult, PlanCheck, PlanView } from '../types';
import { useFeedback } from './Feedback';
import type { DecisionLabController } from './useDecisionLab';

const randomKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * Proposals for modeled plans. The server owns every status; this hook only asks
 * and displays. Nothing is kept in browser storage, and a reply that belongs to an
 * older context is dropped. Synthetic data never reaches these requests.
 */
export function usePlans(lab: DecisionLabController, visible: boolean) {
  const { notify, confirm } = useFeedback();
  const { selectionKey, scenario, live } = lab;
  const enabled = live && !scenario;
  const [plans, setPlans] = useState<PlanView[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [checks, setChecks] = useState<Record<string, PlanCheck>>({});
  /** The proposal made from the result now on screen. */
  const [proposed, setProposed] = useState<{ receiptHash: string; change: string; plan: PlanView } | null>(null);
  const context = useRef(0);
  const loading = useRef(0);
  const active = useRef(false);

  const load = useCallback(async () => {
    const request = ++loading.current; const epoch = context.current;
    setError('');
    try {
      const result = await jiraApi.plans();
      if (request !== loading.current || epoch !== context.current) return;
      if (result.ok) setPlans(result.data.plans); else { setPlans(null); setError(result.error.message); }
    } catch { if (request === loading.current && epoch === context.current) { setPlans(null); setError('The plan list could not be loaded. Try again.'); } }
  }, []);

  useEffect(() => {
    // Another project, user or mode: forget everything that was shown.
    context.current += 1; active.current = false;
    setPlans(null); setError(''); setBusy(''); setChecks({}); setProposed(null);
  }, [selectionKey]);
  useEffect(() => {
    if (!enabled || !visible) return;
    void load();
    // An error from this list must not appear beside another workspace's controls.
    return () => setError('');
  }, [enabled, visible, load, selectionKey]);

  /** Run one request at a time, and show its reply only in the context it started in. */
  const act = async <T,>(label: string, call: () => Promise<ApiResult<T>>, done: (data: T) => void) => {
    if (active.current || !enabled) return;
    const epoch = context.current; active.current = true; setBusy(label); setError('');
    try {
      const result = await call();
      if (epoch !== context.current) { notify({ title: `${label}: finished after you switched context`, detail: 'Open Governance to see the recorded state.', scope: 'Plan approval' }); return; }
      if (result.ok) done(result.data);
      else { setError(result.error.message); notify({ tone: 'critical', title: `${label}: refused`, detail: result.error.message, scope: 'Plan approval' }); if (result.error.code !== 'PLAN_NOT_FOUND') void load().then(() => { if (epoch === context.current) setError(result.error.message); }); }
    } catch {
      if (epoch !== context.current) return;
      setError('The server did not reply. Reload the list before you try again.');
      notify({ tone: 'critical', title: `${label}: no reply`, detail: 'No success is assumed.', scope: 'Plan approval' });
    } finally { if (epoch === context.current) { active.current = false; setBusy(''); } }
  };
  const replace = (plan: PlanView) => {
    setPlans((current) => current ? [plan, ...current.filter((item) => item.envelope.planId !== plan.envelope.planId)].sort((a, b) => b.sequence - a.sequence) : current);
    setProposed((current) => current?.plan.envelope.planId === plan.envelope.planId ? { ...current, plan } : current);
  };

  const propose = async (plan: Alternative) => {
    const { visibleAnalysis: analysis, currentReceipt } = lab;
    if (!analysis?.recovery || !currentReceipt || !analysis.monteCarlo) return;
    const epoch = context.current;
    if (!await confirm({ title: 'Propose this plan for approval?', body: `${plan.label}. The server recalculates the plan from Jira and saves a proposal in TeamGuard. Jira is not changed. You cannot approve your own proposal.`, confirmLabel: 'Propose plan' }) || epoch !== context.current) return;
    await act('Propose plan', () => jiraApi.proposePlan({
      projectKeys: lab.projectKeys, seed: analysis.monteCarlo!.seed, deadline: analysis.evidence.deadline, durationAssumptions: lab.assumptionInputs,
      options: analysis.recovery!.options, change: plan.intervention!, receipt: currentReceipt, requestKey: randomKey(),
    }), (data) => {
      setProposed({ receiptHash: currentReceipt.mathematicalResultHash, change: JSON.stringify(plan.intervention), plan: data }); replace(data);
      notify({ tone: 'positive', title: 'Plan proposed', detail: 'It is waiting for another person to approve it.', scope: 'Plan approval' });
    });
  };
  const approve = async (plan: PlanView, label: string) => {
    const epoch = context.current;
    if (!await confirm({ title: 'Approve this modeled plan?', body: `${label}. The server checks it against current Jira evidence first. Approval does not authorize or make any Jira change.`, confirmLabel: 'Approve modeled plan' }) || epoch !== context.current) return;
    await act('Approve plan', () => jiraApi.approvePlan(plan.envelope.planId, plan.digest, randomKey()), (data) => { replace(data); notify({ tone: 'positive', title: data.status === 'APPROVED' ? 'Modeled plan approved' : 'Approval recorded', detail: data.status === 'APPROVED' ? 'No Jira change was made or authorized.' : 'One more approval is needed.', scope: 'Plan approval' }); });
  };
  const reject = async (plan: PlanView, label: string) => {
    const epoch = context.current;
    if (!await confirm({ title: 'Reject this plan?', body: `${label}. This closes the proposal. It stays in the history.`, confirmLabel: 'Reject plan' }) || epoch !== context.current) return;
    await act('Reject plan', () => jiraApi.rejectPlan(plan.envelope.planId, plan.digest), (data) => { replace(data); notify({ title: 'Plan rejected', scope: 'Plan approval' }); });
  };
  const check = (plan: PlanView) => act('Check evidence', () => jiraApi.checkPlan(plan.envelope.planId), (data) => setChecks((current) => ({ ...current, [plan.envelope.planId]: data })));

  /** The saved proposal for exactly this receipt and change, if there is one. */
  const proposalFor = (plan: Alternative) => proposed && proposed.receiptHash === lab.currentReceipt?.mathematicalResultHash && proposed.change === JSON.stringify(plan.intervention) ? proposed.plan : null;
  return { enabled, plans, error, busy, checks, load, propose, approve, reject, check, proposalFor };
}

export type PlansController = ReturnType<typeof usePlans>;
