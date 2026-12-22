import type { ReactNode } from 'react';
import { evidenceLineage } from '../lib/lineage';
import { AuditLedger, GovernanceControls } from './GovernanceWorkspace';
import { CurrentReceipt, ExternalReceipt } from './ReceiptPanels';
import { describeExecution } from './ExecutionStatus';
import type { DecisionLabController } from './useDecisionLab';
import type { GovernanceController } from './useGovernance';

export function TrustCenter({ lab, governance, onOpenLab, onInspect, extra }: { onInspect?: () => void; extra?: ReactNode; lab: DecisionLabController; governance: GovernanceController; onOpenLab: () => void }) {
  const { visibleAnalysis: analysis, loading, live, receiptMessage, error } = lab;
  const execution = describeExecution(governance);
  const lineage = evidenceLineage(lab);

  return <div className="trust-grid">
    <section className="panel" aria-labelledby="dna-title">
      <div className="panel-heading"><div><div className="section-overline">Decision DNA</div><h2 id="dna-title">Evidence lineage</h2></div><span className="panel-tag">{analysis ? analysis.state : 'No analysis'}</span></div>
      <p className="panel-description">Identifiers the engine recorded for the current analysis.</p>
      <ol className="lineage">{lineage.map((step) => <li key={step.title} className={step.value ? 'lineage-present' : ''}>
        <strong>{step.title}</strong>
        {step.value ? <code>{step.value}</code> : <span className="lineage-missing">Not available</span>}
        <small>{step.detail}</small>
      </li>)}</ol>
      <div className="receipt-actions">
        {analysis?.state === 'complete' && <button type="button" className="button button-primary" disabled={!live || loading} onClick={() => void lab.run({ mode: 'receipt' })}>Create math receipt</button>}
        {analysis && onInspect && <button type="button" className="button" onClick={onInspect}>Inspect evidence</button>}
        {!analysis && <button type="button" className="button button-primary" onClick={onOpenLab} disabled={loading}>{loading ? 'Analyzing Jira…' : 'Set up an analysis'}</button>}
      </div>
      {error && <p className="decision-error" role="alert">{error}</p>}
      {receiptMessage && <p className="receipt-message" role="status">{receiptMessage}</p>}
      <CurrentReceipt lab={lab} />
    </section>

    <div className="trust-column">
      <section className="panel" aria-labelledby="external-receipt-title">
        <div className="panel-heading"><div><div className="section-overline">Receipt verification</div><h2 id="external-receipt-title">Check a historical receipt</h2></div></div>
        <ExternalReceipt lab={lab} />
        <p className="panel-foot">No Jira setup required for exported Decision Passports: drop or paste any Passport JSON below, or verify offline with <code>node verifier/dist/king-verify.mjs</code>.</p>
      </section>
      {!lab.scenario && <section className="panel governance-panel" aria-labelledby="audit-title">
        <div className="panel-heading"><div><div className="section-overline">Audit ledger</div><h2 id="audit-title">Governance chain integrity</h2></div></div>
        <p className="panel-description">Verification reads the tenant ledger on the server and does not change it.</p>
        {governance.visibleFailure && <div role="alert" className="governance-blocked"><strong>{governance.visibleFailure.code}</strong><p>{governance.visibleFailure.message}</p></div>}
        <AuditLedger governance={governance} />
      </section>}
    </div>

    {extra && <div className="trust-wide trust-extra">{extra}</div>}
    {!lab.scenario && <section className="panel trust-wide" aria-labelledby="controls-title">
      <div className="panel-heading"><div><div className="section-overline">Current controls</div><h2 id="controls-title">{execution.label}</h2></div><span className="panel-tag">Server reported</span></div>
      <p className="panel-description">{execution.detail}</p>
      <GovernanceControls governance={governance} />
      <p className="trust-note">Decision evidence hashes are integrity digests, not digital signatures. They show whether recorded content changed, not who produced it. Diagnostics are isolated and never enable execution automatically.</p>
    </section>}
    {lab.scenario && <section className="panel trust-wide"><p className="trust-note">The live audit ledger and execution controls are hidden while synthetic data is open. A scenario receipt proves that the synthetic inputs give this result. It says nothing about a real project.</p></section>}
  </div>;
}
