import type { Indicator } from '../lib/evidenceQuality';

const words = { strong: 'Strong', partial: 'Partial', weak: 'Weak', unknown: 'Not known' } as const;

/** One row per input. The word carries the meaning, and the color only repeats it. */
export function EvidenceQuality({ indicators, headingId = 'quality-title' }: { indicators: Indicator[]; headingId?: string }) {
  return <section aria-labelledby={headingId}><h3 id={headingId}>Quality of the inputs</h3>
    <ul className="quality-list">{indicators.map((item) => <li key={item.id}><strong>{item.title}</strong><span className={`quality-level quality-${item.level}`}>{words[item.level]}</span><p>{item.reason}{item.improve && <> <em>{item.improve}</em></>}</p></li>)}</ul>
    <p className="panel-foot">This describes the inputs. It is not a chance of delivery and not a measure of past accuracy.</p>
  </section>;
}
