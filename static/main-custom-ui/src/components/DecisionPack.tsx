import { useEffect, useMemo, useState } from 'react';
import { buildDecisionPack, packToHtml, packToMarkdown, packToText, type PackFormat } from '../lib/decisionPack';
import type { ExecutiveDecision } from '../lib/executiveDecision';
import { copyPlain, copyRich, downloadText } from '../lib/share';
import { useFeedback } from './Feedback';
import type { DecisionLabController } from './useDecisionLab';
import type { Passport } from '../../../../src/passport/spec';

const formats: Array<[PackFormat, string]> = [['jira', 'Jira comment'], ['confluence', 'Confluence brief'], ['markdown', 'Markdown report']];

/** Preview first, then copy or save. Nothing is posted: a person pastes the text. */
export function DecisionPackPanel({ lab, decision, scope, passport }: { lab: DecisionLabController; decision: ExecutiveDecision | null; scope: string; passport?: Passport | null }) {
  const { notify } = useFeedback();
  const [format, setFormat] = useState<PackFormat>('jira');
  const [hideNames, setHideNames] = useState(false);
  const [approvedPreview, setApprovedPreview] = useState<string | null>(null);
  const { visibleAnalysis: analysis } = lab; const receipt = lab.receiptVerifications.current ?? null;
  // Permission to share covers the text that was on screen. A new result or
  // another level of detail needs a new look.
  useEffect(() => setApprovedPreview(null), [analysis?.inputHash, decision?.view?.digest, hideNames, format, passport]);
  const pack = useMemo(() => analysis && decision ? buildDecisionPack({ analysis, decision, receipt, scope, hideNames, passport }) : null, [analysis, decision, receipt, scope, hideNames, passport]);
  if (!pack || !decision) return <section className="panel" aria-labelledby="pack-empty"><h2 id="pack-empty">Decision pack</h2><p className="panel-description">A pack needs an analysis. Run one in the Decision Lab first.</p></section>;

  const text = format === 'markdown' ? packToMarkdown(pack) : packToText(pack, format);
  const allowed = approvedPreview === text;
  const name = formats.find(([id]) => id === format)![1];
  const copy = async () => {
    const result = format === 'markdown' ? await copyPlain(text) : await copyRich(packToHtml(pack, format), text);
    if (result === 'failed') notify({ tone: 'warning', title: `${name} not copied`, detail: 'Clipboard access is unavailable here. Select the preview text instead.', scope });
    else notify({ tone: 'positive', title: `${name} copied`, detail: result === 'formatted' ? 'Paste it where you need it. Nothing was posted.' : 'Copied without formatting. Nothing was posted.', scope });
  };
  return <section className="panel decision-pack" aria-labelledby="pack-title">
    <div className="panel-heading"><div><div className="section-overline">Share the decision</div><h2 id="pack-title">Decision pack</h2></div><span className="panel-tag">Nothing is posted</span></div>
    <fieldset className="pack-formats"><legend>Format</legend>{formats.map(([id, label]) => <label key={id}><input type="radio" name="pack-format" checked={format === id} onChange={() => setFormat(id)} />{label}</label>)}</fieldset>
    {receipt && receipt.status !== 'verified' && receipt.status !== 'loading' && <p className="decision-warning" role="alert">The receipt is not verified. The pack says so.</p>}
    <label className="receipt-input">Preview<textarea className="pack-preview" readOnly value={text} /></label>
    <label className="check-field"><input type="checkbox" checked={hideNames} onChange={(event) => setHideNames(event.target.checked)} /><span>Leave out project and issue keys<small>Use this when readers cannot open the project. Hashes stay in the text.</small></span></label>
    <label className="check-field"><input type="checkbox" checked={allowed} onChange={(event) => setApprovedPreview(event.target.checked ? text : null)} /><span>The readers may see this information<small>Copied text no longer follows Jira permissions.</small></span></label>
    <div className="receipt-actions">
      <button type="button" className="button button-primary" disabled={!allowed} onClick={() => void copy()}>Copy {name}</button>
      <button type="button" className="button" disabled={!allowed} onClick={() => { downloadText(packToMarkdown(pack), 'teamguard-decision.md', 'text/markdown'); notify({ title: 'Markdown report saved', scope }); }}>Download Markdown</button>
      <button type="button" className="button" disabled={!allowed || hideNames || !lab.currentReceipt} onClick={() => lab.downloadReceipt(lab.currentReceiptJson)}>Download receipt</button>
    </div>
    {hideNames && lab.currentReceipt && <p className="panel-foot">The receipt lists every issue key, so it cannot be saved while keys are left out.</p>}
    {!lab.currentReceipt && <p className="panel-foot">This analysis has no receipt. Create one in the Trust Center.</p>}
  </section>;
}
