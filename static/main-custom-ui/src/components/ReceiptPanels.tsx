import type { DecisionLabController, ReceiptSource, VerificationStatus } from './useDecisionLab';

export const verificationLabels: Record<VerificationStatus, string> = {
  loading: 'Verification in progress',
  verified: 'Receipt verified',
  tampered: 'Receipt integrity check failed',
  invalid: 'Invalid receipt',
  'unsupported-version': 'Unsupported receipt version',
  failed: 'Verification failed',
};

export function ReceiptVerification({ lab, source }: { lab: DecisionLabController; source: ReceiptSource }) {
  const verification = lab.receiptVerifications[source];
  if (!verification) return null;
  const { status, reason } = verification;
  return <div className={`receipt-verification receipt-${status}`} role={status === 'verified' || status === 'loading' ? 'status' : 'alert'} aria-live="polite">
    <strong>{verificationLabels[status]}</strong>
    <span>{reason}</span>
    <small>Verification checks receipt integrity and repeatability. Jira evidence and forecast accuracy require separate validation.</small>
  </div>;
}

/** Receipt generated from the analysis currently held by the controller. */
export function CurrentReceipt({ lab }: { lab: DecisionLabController }) {
  const { currentReceipt, currentReceiptJson, live, loading, visibleAnalysis } = lab;
  if (!currentReceipt) return null;
  return <section className="phase3b-card" aria-label="Current analysis receipt">
    <h3>Current analysis receipt</h3>
    <p>Receipt generated from this analysis.</p>
    <label className="receipt-input">Current receipt JSON
      <textarea value={currentReceiptJson} readOnly />
    </label>
    <div className="receipt-actions">
      <button className="button button-secondary" type="button" disabled={!live || loading} onClick={() => lab.runReceiptVerification('current', currentReceiptJson)}>Verify current receipt</button>
      <button className="button button-secondary" type="button" onClick={() => lab.downloadReceipt(currentReceiptJson)}>Download receipt</button>
      <button className="button button-secondary" type="button" onClick={() => void lab.copyReceipt(currentReceiptJson)}>Copy receipt</button>
    </div>
    <ReceiptVerification lab={lab} source="current" />
    <details className="technical-evidence">
      <summary>Receipt hashes and versions</summary>
      <p>Snapshot time (UTC) <time>{currentReceipt.normalizedInput?.capturedAt ?? visibleAnalysis?.capturedAt}</time>. Receipt schema {currentReceipt.schemaVersion}, receipt algorithm {currentReceipt.algorithmVersion}, engine {currentReceipt.engineVersion}.</p>
      <dl className="decision-hashes">
        <dt>Graph snapshot SHA-256</dt>
        <dd>Identifies issue keys and dependency edges. <code>{currentReceipt.graphSnapshotSha256}</code></dd>
        <dt>Mathematical receipt SHA-256</dt>
        <dd>Checks the normalized receipt inputs and computed results. <code>{currentReceipt.mathematicalResultHash}</code></dd>
      </dl>
    </details>
  </section>;
}

/** Paste-and-verify flow for a saved or shared historical receipt. */
export function ExternalReceipt({ lab }: { lab: DecisionLabController }) {
  const { live, projectKeys, importedReceiptJson, loading } = lab;
  return <>
    <p>Paste JSON from a saved or shared receipt. Verification checks the pasted snapshot using your current Jira permissions.</p>
    <label className="receipt-input">External receipt JSON
      <textarea value={importedReceiptJson} onChange={(event) => lab.editImportedReceipt(event.target.value)} />
    </label>
    <button type="button" className="button button-secondary" disabled={!live || !projectKeys.length || !importedReceiptJson.trim() || loading} onClick={() => lab.runReceiptVerification('external', importedReceiptJson)}>Verify external receipt</button>
    <ReceiptVerification lab={lab} source="external" />
  </>;
}
