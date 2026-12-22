import { useMemo } from 'react';
import type { BacktestResult } from '../../../../src/quant/backtest';
import { calibrationReport } from '../../../../src/quant/calibration';
import type { Method } from '../../../../src/quant/history';
import { percent } from '../lib/recoveryView';
import { Help } from './SubNav';

const range = (low: number, high: number) => `${percent(low)} to ${percent(high)}`;
const fixed = (value: number) => value.toFixed(3);
/** A p-value as written in statistics: "p < 0.001" when tiny, otherwise "p = 0.123". */
export const pText = (value: number) => (value < 0.001 ? 'p < 0.001' : `p = ${value.toFixed(3)}`);

/**
 * How well calibrated a method was on the past releases the backtest scored.
 * Computed here from the backtest's own cases; nothing is read or stored.
 */
export function CalibrationCheck({ accuracy, method, label, synthetic }: { accuracy: BacktestResult; method: Method; label: string; synthetic: boolean }) {
  const report = useMemo(() => calibrationReport(accuracy, method, synthetic ? 'synthetic' : 'jira'), [accuracy, method, synthetic]);
  return <div className="calibration-check" data-testid="calibration-check">
    <h3>Calibration check: {label}</h3>
    <p role="status"><strong>{report.state === 'reported' ? (report.reason.startsWith('Miscalibration') ? 'Miscalibration detected.' : 'No miscalibration detected.') : 'Not reported.'}</strong> {report.reason}</p>
    {synthetic && <p className="decision-warning">Generated history: this demonstrates the check and says nothing about real forecast accuracy.</p>}
    {report.state === 'reported' && <>
      <div className="table-scroll" role="group" aria-label="Forecast range coverage" tabIndex={0}><table className="data-table" data-testid="calibration-coverage">
        <caption>Did the real finish fall inside each forecast range?</caption>
        <thead><tr><th scope="col">Range</th><th scope="col">Finished inside</th><th scope="col">Share</th><th scope="col">95% interval</th><th scope="col">Promised</th><th scope="col">Check</th></tr></thead>
        <tbody>{report.coverage.map((item) => <tr key={item.level}><th scope="row">P{Math.round(item.level * 100)}</th><td>{item.inside} of {item.cases}</td><td>{percent(item.observed)}</td><td>{range(item.interval.low, item.interval.high)}</td><td>{percent(item.level)}</td>
          <td>{item.verdict === 'consistent' ? 'Consistent' : item.verdict === 'too-narrow' ? 'Too narrow (finishes were later)' : 'Too wide'} ({pText(item.pValue)})</td></tr>)}</tbody></table></div>
      <div className="table-scroll" role="group" aria-label="Brier score decomposition" tabIndex={0}><table className="data-table" data-testid="calibration-brier">
        <caption>Brier score, split into its parts</caption>
        <thead><tr><th scope="col">Question</th><th scope="col">Brier score</th><th scope="col">Reliability error</th><th scope="col">Resolution</th><th scope="col">Uncertainty</th><th scope="col">Skill against the base rate</th></tr></thead>
        <tbody>{report.brier.map((item) => <tr key={item.horizonDays}><th scope="row">Finished within {item.horizonDays} weekdays</th><td>{fixed(item.brier)}</td><td>{fixed(item.reliability)}</td><td>{fixed(item.resolution)}</td><td>{fixed(item.uncertainty)}</td>
          <td>{item.skill === null ? `Not defined: every release had the same answer (${percent(item.baseRate)})` : `${item.skill >= 0 ? '+' : ''}${item.skill.toFixed(2)}`}</td></tr>)}</tbody></table></div>
      <p className="panel-foot">Lower reliability error is better; higher resolution is better. Skill above zero beats always forecasting how often past releases finished in time.</p>
      <Help label="Forecast against what happened (10 weekdays)"><div className="table-scroll" tabIndex={0}><table className="data-table" data-testid="calibration-reliability">
        <thead><tr><th scope="col">Forecast chance</th><th scope="col">Releases</th><th scope="col">Average forecast</th><th scope="col">Finished in time</th><th scope="col">95% interval</th></tr></thead>
        <tbody>{report.reliability.filter((bin) => bin.horizonDays === 10).map((bin) => <tr key={bin.from}><th scope="row">{range(bin.from, bin.to)}</th><td>{bin.cases}</td><td>{percent(bin.meanForecast)}</td><td>{percent(bin.observed)}</td><td>{range(bin.interval.low, bin.interval.high)}</td></tr>)}</tbody></table></div></Help>
    </>}
    <Help label="What this check can and cannot show"><ul className="plain-list">{report.statements.map((item) => <li key={item}>{item}</li>)}</ul></Help>
  </div>;
}
