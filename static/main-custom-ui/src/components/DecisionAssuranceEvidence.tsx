import { useEffect, useRef, useState } from 'react';
import type { IntelligenceInput } from '../../../../src/quant/intel-kernel';
import type { DecisionAssuranceResult } from '../../../../src/quant/decision-assurance';
import { createDecisionCertificate, verifyDecisionCertificate } from '../../../../src/quant/decision-certificate';

/** Optional portable evidence for this new analysis; existing Passport and receipt formats remain intact. */
export function DecisionAssuranceEvidence({ input, result }: { input: IntelligenceInput; result: DecisionAssuranceResult }) {
  const [imported, setImported] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useEffect(() => () => { generation.current += 1; }, []);
  const download = async () => {
    const request = ++generation.current;
    setBusy(true); setFeedback('');
    try {
      const certificate = await createDecisionCertificate(input, result);
      if (request !== generation.current) return;
      const blob = new Blob([JSON.stringify(certificate, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = 'teamguard-decision-challenge.json'; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      setFeedback('Current challenge evidence downloaded. Its unsigned digest supports integrity verification; execution approval remains separate.');
    } catch {
      if (request === generation.current) setFeedback('Evidence could not be generated. A complete supported challenge is required.');
    } finally { if (request === generation.current) setBusy(false); }
  };
  const verify = async () => {
    const request = ++generation.current;
    setBusy(true); setFeedback('Verifying imported challenge evidence…');
    try {
      const verification = await verifyDecisionCertificate(imported);
      if (request === generation.current) setFeedback(`Imported evidence ${verification.status}. ${verification.reason}`);
    } catch {
      if (request === generation.current) setFeedback('Imported evidence verification failed. No verification success is established.');
    } finally { if (request === generation.current) setBusy(false); }
  };
  return <details className="help"><summary>Download or verify challenge evidence</summary>
    <p>Optional versioned evidence binds the snapshot, policy, assumptions and complete robust calculation. This export is separate from historical Decision Passports. Imported evidence describes its own snapshot and cannot establish current execution authorization or source authenticity.</p>
    <button type="button" className="button" disabled={busy || result.state !== 'complete'} onClick={() => void download()}>Download current challenge evidence</button>
    {result.state !== 'complete' && <p>Complete the bounded analysis before exporting verified calculation evidence.</p>}
    <label>External challenge evidence JSON<textarea aria-label="External challenge evidence JSON" rows={5} maxLength={262144} value={imported} onChange={event => { generation.current += 1; setImported(event.target.value); setFeedback(''); setBusy(false); }} /></label>
    <button type="button" className="button" disabled={busy || !imported.trim()} onClick={() => void verify()}>Verify imported challenge evidence</button>
    {feedback && <p role="status">{feedback}</p>}
  </details>;
}
