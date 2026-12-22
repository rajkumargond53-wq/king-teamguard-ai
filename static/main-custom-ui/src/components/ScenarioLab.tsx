import type { Scenario } from '../types';
import type { WorkspaceId } from '../lib/workspaces';
import { ApprovalRehearsal } from './PlanApprovals';
import type { RecoveryController } from './useRecovery';

/** Shown in every workspace while synthetic data is open, so it is never mistaken for Jira. */
export function ScenarioBanner({ scenario, onExit, brief = false }: { /** Other workspaces need the warning, not the story again. */ brief?: boolean; scenario: Scenario; onExit: () => void }) {
  return <div className="scenario-banner" role="note" aria-label="Synthetic scenario"><div><strong>Synthetic scenario: {scenario.title}</strong><span>{brief ? '' : `${scenario.story} `}No figure on this page comes from Jira.</span></div><button type="button" className="button" onClick={onExit}>Return to Jira data</button></div>;
}

/** Governance for a synthetic plan explains the gates. It offers no live control. */
export function ScenarioGovernance({ recovery, receiptHash, onOpenRescue, onNavigate }: { recovery: RecoveryController; receiptHash: string | null; onOpenRescue: () => void; onNavigate: (id: WorkspaceId) => void }) {
  const plan = recovery.view?.plan;
  return <><section className="panel" aria-labelledby="scenario-governance"><div className="panel-heading"><div><div className="section-overline">Govern</div><h2 id="scenario-governance">{plan ? plan.label : 'No plan is waiting for review'}</h2></div><span className="panel-tag">Synthetic</span></div>
    {plan ? <><p className="panel-description">{plan.policy.reasons.join(' ')}</p><dl className="impact-list impact-row"><div><dt>Policy result</dt><dd>Needs approval</dd></div><div><dt>Approvals required</dt><dd>{plan.policy.outcome === 'REQUIRE_DUAL_APPROVAL' ? 2 : 1}</dd></div><div><dt>Approvals recorded</dt><dd>0<small>Synthetic plans cannot be approved.</small></dd></div></dl></> : <p className="panel-description">{recovery.view ? 'No tested change met the limits, so there is nothing to approve.' : 'Find recovery options for the scenario first.'}</p>}
    <p className="panel-description">The live approval, execution and rollback controls are hidden while synthetic data is open. Return to Jira data to use them.</p>
    <div className="receipt-actions"><button type="button" className="button button-primary" onClick={onOpenRescue}>Open Release Rescue</button>{plan && <button type="button" className="button" onClick={() => onNavigate('decision-trust')}>Check the evidence</button>}</div>
  </section>
  {plan && receiptHash && <ApprovalRehearsal plan={plan} receiptHash={receiptHash} onProve={() => onNavigate('decision-trust')} />}</>;
}
