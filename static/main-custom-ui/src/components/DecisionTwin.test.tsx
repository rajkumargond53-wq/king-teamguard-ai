import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import validPassport from '../../../../verifier/samples/passport-valid.json';
import hostedCertificate from '../quant/fixtures/hosted-dev-4.6.0-decision-assurance-1.2.0.json';
import { DecisionTwin, TWIN_LIMITS as PANEL_LIMITS } from './DecisionTwin';
import { TWIN_LIMITS } from '../../../../src/quant/decision-twin';
import type { DecisionLabController } from './useDecisionLab';

const outcome = vi.fn();
vi.mock('../lib/api', () => ({ jiraApi: { outcome: (...args: unknown[]) => outcome(...args) } }));
afterEach(() => { cleanup(); outcome.mockReset(); });

const lab = (live = true) => ({ live, selectionKey: 'k', scenario: null }) as unknown as DecisionLabController;
const json = (name: string, value: unknown) => new File([JSON.stringify(value)], name, { type: 'application/json' });
const open = (...files: File[]) => fireEvent.change(screen.getByLabelText('Evidence files'), { target: { files } });

describe('Decision digital twin panel', () => {
  it('verifies opened files, shows the timeline and forecast, and stores nothing', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    render(<DecisionTwin lab={lab()} />);
    open(json('passport-valid.json', validPassport), json('notes.json', { hello: 1 }));
    expect(await screen.findByText('Decision timeline', {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.getByTestId('twin-files')).toHaveTextContent('passport-valid.json: passport, accepted.');
    expect(screen.getByTestId('twin-files')).toHaveTextContent('notes.json: unrecognized, not used (unsupported)');
    expect(screen.getByTestId('twin-timeline')).toHaveTextContent('Decision record (Passport)');
    expect(screen.getByTestId('twin-trajectory')).toHaveTextContent('100.0%');
    expect(screen.getByTestId('twin-statements')).toHaveTextContent('does not authorize any change');
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });

  it('refuses to mix projects', async () => {
    render(<DecisionTwin lab={lab()} />);
    open(json('passport.json', validPassport), json('hosted.json', hostedCertificate));
    expect(await screen.findByText('Files about different projects', {}, { timeout: 20_000 })).toBeInTheDocument();
    expect(screen.queryByTestId('twin-timeline')).not.toBeInTheDocument();
  }, 30_000);

  it('adds the outcome only through the existing checked lookup', async () => {
    outcome.mockResolvedValue({ ok: true, data: { observedAt: '2026-12-19T00:00:00.000Z', retrieval: { state: 'complete' }, verification: { status: 'verified', reason: '' },
      outcome: { state: 'not-finished', reason: '1 of 3 issues are done.', scope: 3, done: 1, openAtSnapshot: 3, finishedAt: null, actualDays: null, metDeadline: null, comparison: null, comparisonWithheld: null } } });
    render(<DecisionTwin lab={lab()} />);
    open(json('passport.json', validPassport));
    fireEvent.click(await screen.findByRole('button', { name: 'Look up what happened to the latest forecast' }, { timeout: 10_000 }));
    await waitFor(() => expect(screen.getByTestId('twin-timeline')).toHaveTextContent('Outcome: not finished yet'), { timeout: 10_000 });
    expect(outcome).toHaveBeenCalledTimes(1);
    expect(outcome.mock.calls[0][0]).toEqual((validPassport as any).sections.mathematics.receipt);
  });

  it('refuses an oversized file before reading it, and keeps its limits equal to the engine', async () => {
    expect(PANEL_LIMITS).toEqual(TWIN_LIMITS);
    render(<DecisionTwin lab={lab()} />);
    const big = new File(['x'], 'big.json'); Object.defineProperty(big, 'size', { value: TWIN_LIMITS.bytesPerFile + 1 });
    const text = vi.spyOn(big, 'text');
    open(big);
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was read.');
    expect(text).not.toHaveBeenCalled();
  });

  it('cannot look up an outcome without a live selection', async () => {
    render(<DecisionTwin lab={lab(false)} />);
    open(json('passport.json', validPassport));
    expect(await screen.findByRole('button', { name: 'Look up what happened to the latest forecast' }, { timeout: 10_000 })).toBeDisabled();
  });
});
