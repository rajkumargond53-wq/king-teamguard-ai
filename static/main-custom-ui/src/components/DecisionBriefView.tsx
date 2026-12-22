import { useMemo } from 'react';
import { briefToText, buildDecisionBrief } from '../lib/decisionBrief';
import { useFeedback } from './Feedback';
import { ForecastComparison } from './ForecastComparison';
import { OutcomeComparison } from './OutcomeComparison';
import type { DecisionLabController } from './useDecisionLab';

const List = ({ items }: { items: string[] }) => <ul className="plain-list">{items.map((item) => <li key={item}>{item}</li>)}</ul>;

export function DecisionBriefView({ lab, scope, onOpenRescue }: { lab: DecisionLabController; scope: string; onOpenRescue: () => void }) {
  const { notify } = useFeedback();
  const { visibleAnalysis: analysis, receiptVerifications } = lab;
  const checked = receiptVerifications.current ?? null;
  const brief = useMemo(() => buildDecisionBrief(analysis, checked), [analysis, checked]);
  if (!brief) return <section className="panel onboarding" aria-labelledby="brief-empty"><h2 id="brief-empty">No decision to brief yet</h2>
    <p>{analysis ? `The evidence state is “${analysis.state.replaceAll('-', ' ')}”. A brief needs a complete analysis.` : 'A brief needs a complete analysis of the current selection.'}</p>
    <button type="button" className="button button-primary" onClick={onOpenRescue} disabled={lab.loading}>{lab.loading ? 'Calculating…' : 'Open Release Rescue'}</button></section>;

  const copy = async () => {
    try { await navigator.clipboard.writeText(briefToText(brief, scope)); notify({ tone: 'positive', title: 'Brief copied', scope }); }
    catch { notify({ tone: 'warning', title: 'Brief not copied', detail: 'Clipboard access is unavailable here. Select the text on the page instead.', scope }); }
  };
  const { view } = brief; const shown = view?.plan ?? view?.closest;
  return <article className="panel decision-brief" aria-labelledby="decision-brief-title">
    <div className="panel-heading"><div><div className="section-overline">{scope}{brief.synthetic && ' · synthetic data'}</div><h2 id="decision-brief-title">Decision brief</h2></div><button type="button" className="button" onClick={() => void copy()}>Copy brief</button></div>
    <div className="brief-answers">
      <section aria-labelledby="brief-what"><h3 id="brief-what">What happened?</h3><List items={brief.happened} /></section>
      <section aria-labelledby="brief-why"><h3 id="brief-why">Why does it matter?</h3><List items={brief.matters} /></section>
      <section className="brief-action" aria-labelledby="brief-do"><h3 id="brief-do">What should management do?</h3><p className="stage-lead">{brief.action.title}</p><List items={brief.action.points} />
        <button type="button" className="button button-primary" onClick={onOpenRescue}>{view ? 'Review the tested changes' : 'Find recovery options'}</button></section>
      <section aria-labelledby="brief-proof"><h3 id="brief-proof">What evidence supports the decision?</h3><List items={brief.evidence} /></section>
    </div>
    {analysis?.remaining && <section aria-labelledby="brief-forecasts"><h3 id="brief-forecasts">Total and remaining time</h3><ForecastComparison analysis={analysis} /></section>}
    {view && shown && <section aria-labelledby="brief-impact"><h3 id="brief-impact">Decision impact</h3><OutcomeComparison baseline={view.baseline.outcome} changed={shown.outcome} changedLabel={view.plan ? 'Recommended' : 'Closest result, not recommended'} /></section>}
    <details className="technical-evidence"><summary>Technical details</summary><dl className="decision-hashes">
      <dt>Engine</dt><dd>{analysis!.algorithmVersion}{analysis!.recovery && `, recovery ${analysis!.recovery.algorithmVersion}`}</dd>
      <dt>Input SHA-256</dt><dd><code>{analysis!.inputHash}</code></dd>
      <dt>Simulation SHA-256</dt><dd><code>{analysis!.monteCarlo!.resultHash}</code></dd>
      {lab.currentReceipt && <><dt>Receipt SHA-256</dt><dd><code>{lab.currentReceipt.mathematicalResultHash}</code></dd></>}
      {view?.digest && <><dt>Proposal evidence SHA-256</dt><dd><code>{view.digest}</code></dd></>}
      {analysis!.remaining && <><dt>Remaining forecast</dt><dd>{analysis!.remaining.algorithmVersion} <code>{analysis!.remaining.digest}</code></dd></>}
      {view?.combined?.digest && <><dt>Combination search SHA-256</dt><dd><code>{view.combined.digest}</code></dd></>}
      <dt>Calendar</dt><dd>{analysis!.evidence.calendar}</dd>
    </dl></details>
    <p className="panel-foot">These are model results, not delivery commitments. Hashes are integrity digests, not signatures.</p>
  </article>;
}
