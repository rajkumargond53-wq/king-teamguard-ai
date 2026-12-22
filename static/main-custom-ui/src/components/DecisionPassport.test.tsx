/**
 * Finding R3: the Passport panel must never show a verdict for inputs other than the ones it was computed from.
 * Changing the Passport text, a chosen file, the tenant, the trust store or any policy setting hides the verdict at
 * once; an older check that finishes after a newer one is dropped; and the states not verified, verifying, outdated
 * and each verdict are told apart. The real verifier is used with the committed samples, including a genuine Passport
 * made by release 4.18.0. Only the out-of-order tests use a controllable stand-in for the verifier call.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The release evidence panel now holds the Confluence read control, which uses the Forge bridge.
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: {}, router: {}, requestJira: vi.fn() }));
import { DecisionPassportPanel } from './DecisionPassport';
import type { PassportState } from './usePassport';
import { verifyWithSignature, type SignatureSettings, type Verification } from '../lib/passportRuntime';

const samples = join(__dirname, '../../../../verifier/samples');
const read = (name: string) => readFileSync(join(samples, name), 'utf8');
const genuine = read('passport-valid.json');
const tampered = read('passport-tampered-receipt.json');
const signed = read('passport-signed.json');
const trust = read('trust-store-sample.json');
const historical = read('historical/4.18.0/passport-valid.json');

type Verify = PassportState['verifyText'];
const stateWith = (verifyText: Verify): PassportState => ({
  passport: null, busy: false, message: '', omitted: [], build: async () => {}, solverInput: async () => null, attachSolver: async () => ({ ok: false, message: '' }),
  verifyText, runtime: () => import('../lib/passportRuntime'),
} as unknown as PassportState);
const real: Verify = (text, settings) => verifyWithSignature(text, settings ?? { trustText: '', minimum: 'ML-DSA-65', requireSignature: false, tenant: '' });

const paste = (value: string) => fireEvent.change(screen.getByLabelText('Or paste its text'), { target: { value } });
const verify = () => fireEvent.click(screen.getByRole('button', { name: 'Verify pasted passport' }));
const verdict = async () => (await screen.findByTestId('passport-result', {}, { timeout: 20_000 })).textContent ?? '';
const stateText = () => screen.getByTestId('passport-state').textContent ?? '';
const outdated = () => expect(stateText()).toContain('changed after the last check');
const noVerdict = () => expect(screen.queryByTestId('passport-result')).toBeNull();

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(Date.parse(JSON.parse(signed).createdAt) + 2 * 3_600_000)); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('R3: a Passport verdict is shown only for the inputs it was computed from', () => {
  it('starts as not verified, then shows the verdict', async () => {
    render(<DecisionPassportPanel passport={stateWith(real)} live={false} />);
    expect(stateText()).toBe('Not verified yet.'); noVerdict();
    paste(genuine); verify();
    expect(await verdict()).toContain('Accepted with limits');
    expect(screen.queryByTestId('passport-state')).toBeNull();
  }, 30_000);

  it('a genuine Passport replaced by a tampered one hides the old verdict at once, and the new check rejects it', async () => {
    render(<DecisionPassportPanel passport={stateWith(real)} live={false} />);
    paste(genuine); verify(); expect(await verdict()).toContain('Accepted with limits');
    paste(tampered);
    noVerdict(); outdated();
    verify(); expect(await verdict()).toContain('Rejected');
  }, 30_000);

  it('changing the trust store, the tenant, the algorithm or either signature requirement hides the verdict', async () => {
    render(<DecisionPassportPanel passport={stateWith(real)} live={false} />);
    const settings: Array<() => void> = [
      () => fireEvent.change(screen.getByLabelText('Trust store text'), { target: { value: trust } }),
      () => fireEvent.change(screen.getByLabelText('Expected tenant'), { target: { value: 'tenant-fixture' } }),
      () => fireEvent.change(screen.getByLabelText('Lowest accepted algorithm'), { target: { value: 'ML-DSA-87' } }),
      () => fireEvent.click(screen.getByLabelText(/Reject a passport with no signature/)),
      () => fireEvent.click(screen.getByLabelText('Require a trusted signer from this trust store')),
    ];
    paste(signed);
    for (const change of settings) {
      verify(); await verdict();
      change();
      noVerdict(); outdated();
    }
  }, 60_000);

  it('a changed policy gives a different verdict only after a new check: trusted signer met, then a stranger tenant rejected', async () => {
    render(<DecisionPassportPanel passport={stateWith(real)} live={false} />);
    paste(signed);
    fireEvent.change(screen.getByLabelText('Trust store text'), { target: { value: trust } });
    fireEvent.change(screen.getByLabelText('Expected tenant'), { target: { value: 'tenant-fixture' } });
    fireEvent.click(screen.getByLabelText('Require a trusted signer from this trust store'));
    verify(); expect(await verdict()).toContain('Required: a trusted signer');
    fireEvent.change(screen.getByLabelText('Expected tenant'), { target: { value: 'tenant-other' } });
    noVerdict(); outdated();
    verify(); expect(await verdict()).toContain('Rejected');
  }, 30_000);

  it('a stale verdict is no longer the Passport that release evidence is checked against', async () => {
    render(<DecisionPassportPanel passport={stateWith(real)} live={false} />);
    paste(genuine); verify(); await verdict();
    expect(screen.queryByText(/Verify a Passport above first/)).toBeNull();
    paste(tampered);
    expect(screen.getByText(/Verify a Passport above first/)).toBeTruthy();
  }, 30_000);

  it('rapid input changes: only the text present at the click is checked, and editing during a check hides its answer', async () => {
    const calls: string[] = [];
    let release: (value: Awaited<ReturnType<Verify>>) => void = () => {};
    const slow: Verify = (text) => { calls.push(text); return new Promise((resolve) => { release = resolve; }); };
    render(<DecisionPassportPanel passport={stateWith(slow)} live={false} />);
    for (const value of ['{', '{"a"', tampered, genuine]) paste(value);
    verify();
    expect(calls).toEqual([genuine]);
    expect(stateText()).toContain('Verifying');
    paste(tampered); // edited while the check runs
    const answer = await real(genuine);
    await act(async () => { release(answer); });
    noVerdict(); outdated();
  }, 30_000);

  it('out-of-order answers: an older check that finishes last never replaces the newer verdict', async () => {
    const pending: Array<(value: Awaited<ReturnType<Verify>>) => void> = [];
    const controlled: Verify = () => new Promise((resolve) => { pending.push(resolve); });
    const { container } = render(<DecisionPassportPanel passport={stateWith(controlled)} live={false} />);
    paste(genuine); verify(); // first check: the genuine Passport, still pending
    const file = new File([tampered], 'tampered.json', { type: 'application/json' });
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
    await waitFor(() => expect(pending).toHaveLength(2)); // second check: the chosen file
    const rejected = await real(tampered); const accepted = await real(genuine);
    await act(async () => { pending[1](rejected); });
    expect(await verdict()).toContain('Rejected');
    await act(async () => { pending[0](accepted); }); // the older answer arrives last
    expect(await verdict()).toContain('Rejected');
    expect(screen.getByTestId('passport-result').textContent).not.toContain('Accepted with limits');
  }, 30_000);

  it('a chosen file is a Passport input too: editing the paste box afterwards hides the file verdict', async () => {
    const { container } = render(<DecisionPassportPanel passport={stateWith(real)} live={false} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { files: [new File([genuine], 'p.json', { type: 'application/json' })] } }); });
    expect(await verdict()).toContain('Accepted with limits');
    paste('{}');
    noVerdict(); outdated();
  }, 30_000);

  it('a problem note (an unusable trust store) is also hidden when the inputs change', async () => {
    render(<DecisionPassportPanel passport={stateWith(real)} live={false} />);
    fireEvent.change(screen.getByLabelText('Trust store text'), { target: { value: '{"schema":"king-trust-store-1"}' } });
    paste(genuine); verify();
    expect((await screen.findByRole('alert', {}, { timeout: 20_000 })).textContent).toContain('trust store cannot be used');
    fireEvent.change(screen.getByLabelText('Trust store text'), { target: { value: '' } });
    expect(screen.queryByRole('alert')).toBeNull(); outdated();
  }, 30_000);

  it('a genuine 4.18.0 Passport is still accepted and names its release (R1 preserved)', async () => {
    vi.setSystemTime(new Date('2026-12-19T14:00:00Z'));
    render(<DecisionPassportPanel passport={stateWith(real)} live={false} />);
    paste(historical); verify();
    const text = await verdict();
    expect(text).toContain('Accepted with limits'); expect(text).toContain('made by an earlier release (4.18.0)');
  }, 30_000);
});

// Kept so a future refactor of the settings type is caught here, not only by tsc.
const _settings: SignatureSettings = { trustText: '', minimum: 'ML-DSA-65', requireSignature: false, tenant: '' }; void _settings;
const _verification: Verification | null = null; void _verification;
