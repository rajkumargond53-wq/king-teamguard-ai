import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DecisionPassportPanel } from '../components/DecisionPassport';
import { ReleaseEvidenceCheck } from '../components/ReleaseEvidence';
import { usePassport } from '../components/usePassport';
import type { DecisionLabController } from '../components/useDecisionLab';
import type { RecoveryController } from '../components/useRecovery';
import { verifyWithSignature, NO_SIGNATURE_SETTINGS, type ReleaseCheck } from '../lib/passportRuntime';
import { DEFAULT_VERDICT_POLICY } from '../../../../src/quant/verdict';
import { verifyMathReceipt } from '../../../../src/quant/phase3b';
import { buildExecutiveDecision } from '../lib/executiveDecision';
import { coordinate, type Services } from './coordinator';
import { DecisionImmune } from './DecisionImmune';
import { ImmuneEvidenceProvider, immuneScopeKey, useImmuneEvidence } from './EvidenceSignals';
import { fixture } from './test-fixture';

vi.mock('../lib/api', () => ({ jiraApi: {} }));

const read = (name: string) => readFileSync(resolve(process.cwd(), '../../verifier/samples', name), 'utf8');
const policy = { ...DEFAULT_VERDICT_POLICY, goProbability: 0.8 };
afterEach(() => { cleanup(); vi.useRealTimers(); });

function SignalProbe() {
  const { scope, signals } = useImmuneEvidence();
  return <output data-testid="probe">{JSON.stringify({ scope, signals })}</output>;
}
function BindScope({ scope }: { scope: string }) {
  const { bind } = useImmuneEvidence();
  useEffect(() => { bind(scope); }, [scope, bind]);
  return null;
}

describe('Audit fixes: stale-response, scope binding, races and state consistency', () => {
  it('prevents a superseded slow Passport check from overwriting the active Passport signal', async () => {
    const validText = read('passport-valid.json');
    const badText = read('passport-tampered-receipt.json');
    const validRes = await verifyWithSignature(validText, NO_SIGNATURE_SETTINGS);
    const badRes = await verifyWithSignature(badText, NO_SIGNATURE_SETTINGS);
    const pending: Array<{ text: string; resolve: (value: typeof validRes) => void }> = [];

    function Harness() {
      const passport = usePassport({ selectionKey: 's1', currentReceiptJson: '' } as DecisionLabController, null);
      const wrapped = {
        ...passport,
        verifyText: (text: string, _sig?: typeof NO_SIGNATURE_SETTINGS, options?: Parameters<typeof passport.verifyText>[2]) =>
          new Promise<typeof validRes>((res) => {
            pending.push({
              text,
              resolve: (answer) => {
                // Delegate to real publish gating using the same shouldPublish predicate
                const status = answer.problem || !answer.result || answer.result.summary.verdict === 'REJECTED' || answer.result.summary.evidenceIntegrity !== 'INTACT' ? 'invalid' : 'checked';
                if (options?.shouldPublish ? options.shouldPublish() : true) {
                  publishDirect(options?.scope ?? '', 'passport', { status, reason: text === badText ? 'bad' : 'ok' }, options?.owner);
                }
                res(answer);
              },
            });
          }),
      };
      const immune = useImmuneEvidence();
      const publishDirect = immune.publish;
      return <DecisionPassportPanel passport={wrapped} live={false} />;
    }

    render(<ImmuneEvidenceProvider><BindScope scope="scope-1" /><Harness /><SignalProbe /></ImmuneEvidenceProvider>);
    const textarea = screen.getByLabelText('Or paste its text');
    fireEvent.change(textarea, { target: { value: badText } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify pasted passport' }));
    const validFile = new File([validText], 'valid.json', { type: 'application/json' });
    Object.defineProperty(validFile, 'text', { value: async () => validText });
    fireEvent.change(screen.getByLabelText('Passport file'), { target: { files: [validFile] } });

    await waitFor(() => expect(pending).toHaveLength(2));
    await act(async () => { pending[1].resolve(validRes); });
    expect(JSON.parse(screen.getByTestId('probe').textContent!).signals.passport?.status).toBe('checked');
    expect(screen.getByTestId('passport-result')).toHaveTextContent('Accepted with limits');

    await act(async () => { pending[0].resolve(badRes); });
    expect(JSON.parse(screen.getByTestId('probe').textContent!).signals.passport?.status).toBe('checked');
    expect(screen.getByTestId('passport-result')).toHaveTextContent('Accepted with limits');
  });

  it('prevents an in-flight Verify-this-passport from publishing after the generated Passport is rebuilt', async () => {
    const validText = read('passport-valid.json');
    const generated = JSON.parse(validText);
    const badRes = await verifyWithSignature(read('passport-tampered-receipt.json'), NO_SIGNATURE_SETTINGS);
    let resolveCheck!: (value: typeof badRes) => void;

    function Harness({ doc }: { doc: typeof generated }) {
      const passport = usePassport({ selectionKey: 's1', currentReceiptJson: '' } as DecisionLabController, null);
      const immune = useImmuneEvidence();
      const wrapped = {
        ...passport,
        passport: doc,
        verifyText: (_text: string, _sig?: typeof NO_SIGNATURE_SETTINGS, options?: Parameters<typeof passport.verifyText>[2]) =>
          new Promise<typeof badRes>((res) => {
            resolveCheck = (answer) => {
              if (options?.shouldPublish ? options.shouldPublish() : true) {
                immune.publish(options?.scope ?? '', 'passport', { status: 'invalid', reason: 'stale invalid' }, options?.owner);
              }
              res(answer);
            };
          }),
      };
      return <DecisionPassportPanel passport={wrapped} live={false} />;
    }

    const view = render(<ImmuneEvidenceProvider><BindScope scope="scope-1" /><Harness doc={generated} /><SignalProbe /></ImmuneEvidenceProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Verify this passport' }));
    view.rerender(<ImmuneEvidenceProvider><BindScope scope="scope-1" /><Harness doc={structuredClone(generated)} /><SignalProbe /></ImmuneEvidenceProvider>);
    await act(async () => { resolveCheck(badRes); });

    expect(JSON.parse(screen.getByTestId('probe').textContent!).signals.passport).toBeUndefined();
    expect(screen.getByTestId('passport-state')).toHaveTextContent('changed after the last check');
  });

  it('drops superseded usePassport.verifyText responses when shouldPublish returns false', async () => {
    const badText = read('passport-tampered-receipt.json');
    function Harness() {
      const passport = usePassport({ selectionKey: 's1', currentReceiptJson: '' } as DecisionLabController, null);
      return <button onClick={() => void passport.verifyText(badText, NO_SIGNATURE_SETTINGS, { scope: 'scope-1', owner: 'o1', shouldPublish: () => false })}>Run</button>;
    }
    render(<ImmuneEvidenceProvider><BindScope scope="scope-1" /><Harness /><SignalProbe /></ImmuneEvidenceProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await act(async () => { await new Promise((res) => setTimeout(res, 150)); });
    expect(JSON.parse(screen.getByTestId('probe').textContent!).signals.passport).toBeUndefined();
  });

  it('guards ReleaseEvidenceCheck against overlapping responses, A->B->A toggles, and maps edits to stale', async () => {
    const passport = read('passport-signed.json');
    const passCheck = { decision: 'PASS', recordReasons: [], reasons: [], evidenceRoot: 'a'.repeat(64), passportRoot: 'b'.repeat(64), verification: { items: [], signer: { trust: 'TRUSTED' } } } as unknown as ReleaseCheck;
    const failCheck = { ...passCheck, decision: 'FAIL' } as unknown as ReleaseCheck;
    const resolvers: Array<(value: { result: ReleaseCheck | null; problem: string | null }) => void> = [];
    const runtime = async () => ({
      checkReleaseText: () => new Promise<{ result: ReleaseCheck | null; problem: string | null }>((res) => { resolvers.push(res); }),
    }) as unknown as typeof import('../lib/passportRuntime');

    render(<ImmuneEvidenceProvider><BindScope scope="scope-r" /><ReleaseEvidenceCheck passportText={passport} settings={{ ...NO_SIGNATURE_SETTINGS, tenant: 'tenant-fixture' }} runtime={runtime} /><SignalProbe /></ImmuneEvidenceProvider>);
    fireEvent.change(screen.getByLabelText('Release evidence record'), { target: { value: 'ev-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check release evidence' }));
    await waitFor(() => expect(resolvers).toHaveLength(1));

    // Toggle A -> B -> A while check #1 is still in flight
    fireEvent.change(screen.getByLabelText('Expected commit'), { target: { value: 'b' } });
    fireEvent.change(screen.getByLabelText('Expected commit'), { target: { value: '' } });
    await act(async () => { resolvers[0]({ result: passCheck, problem: null }); });
    expect(screen.queryByTestId('release-evidence-result')).toBeNull();
    expect(JSON.parse(screen.getByTestId('probe').textContent!).signals.release).toBeUndefined();

    // Now test PASS -> edit maps to stale (not invalid)
    fireEvent.click(screen.getByRole('button', { name: 'Check release evidence' }));
    await waitFor(() => expect(resolvers).toHaveLength(2));
    await act(async () => { resolvers[1]({ result: passCheck, problem: null }); });
    expect(JSON.parse(screen.getByTestId('probe').textContent!).signals.release?.status).toBe('checked');

    fireEvent.change(screen.getByLabelText('Expected commit'), { target: { value: 'changed' } });
    expect(JSON.parse(screen.getByTestId('probe').textContent!).signals.release?.status).toBe('stale');

    // Overlapping re-check: older PASS resolves after newer FAIL
    fireEvent.click(screen.getByRole('button', { name: 'Check release evidence' }));
    await waitFor(() => expect(resolvers).toHaveLength(3));
    fireEvent.change(screen.getByLabelText('Expected commit'), { target: { value: 'changed-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check release evidence' }));
    await waitFor(() => expect(resolvers).toHaveLength(4));
    await act(async () => { resolvers[3]({ result: failCheck, problem: null }); });
    expect(JSON.parse(screen.getByTestId('probe').textContent!).signals.release?.status).toBe('invalid');
    await act(async () => { resolvers[2]({ result: passCheck, problem: null }); });
    expect(JSON.parse(screen.getByTestId('probe').textContent!).signals.release?.status).toBe('invalid');
    expect(screen.getByTestId('release-evidence-result')).toHaveTextContent('Release gate: fail');
  });

  it('drops a delayed file.text() read in DecisionPassportPanel when a newer paste check starts', async () => {
    const validText = read('passport-valid.json');
    const verifyText = vi.fn(async () => verifyWithSignature(validText, NO_SIGNATURE_SETTINGS));
    const state = { passport: null, busy: false, message: '', omitted: [], build: async () => {}, verifyText, runtime: () => import('../lib/passportRuntime') } as unknown as PassportState;
    let finishFile!: (value: string) => void;
    const fakeFile = new File([validText], 'delayed.json', { type: 'application/json' });
    Object.defineProperty(fakeFile, 'text', { value: () => new Promise<string>((res) => { finishFile = res; }) });

    render(<ImmuneEvidenceProvider><BindScope scope="scope-f" /><DecisionPassportPanel passport={state} live={false} /></ImmuneEvidenceProvider>);
    fireEvent.change(screen.getByLabelText('Passport file'), { target: { files: [fakeFile] } });
    fireEvent.change(screen.getByLabelText('Or paste its text'), { target: { value: validText } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify pasted passport' }));
    await waitFor(() => expect(screen.getByTestId('passport-result')).toHaveTextContent('Accepted with limits'));
    await act(async () => { finishFile(validText); });

    expect(verifyText).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passport-result')).toHaveTextContent('Accepted with limits');
  });

  it('keeps signals bound across tab unmount and aggregates per-owner Passport panels fail-safely', async () => {
    const data = await fixture();
    const { scope } = immuneScopeKey('sel-1', '314159', '2026-12-22', [], {}, policy, data.inputHash);
    function TwoOwners({ fixA }: { fixA: boolean }) {
      const { publish } = useImmuneEvidence();
      useEffect(() => {
        publish(scope, 'passport', { status: fixA ? 'checked' : 'invalid', reason: fixA ? 'fixed' : 'bad-a' }, 'panel-a');
        publish(scope, 'passport', { status: 'checked', reason: 'ok-b' }, 'panel-b');
      }, [fixA, publish]);
      return null;
    }
    const lab = { selectionKey: 'sel-1', seed: '314159', deadline: '2026-12-22', assumptionInputs: [], invalidAssumptionKeys: [], live: true, projectKeys: ['SYN'], loading: false, visibleAnalysis: data, scenario: { id: 'synthetic' }, invalidateAnalysis: vi.fn(), invalidateDecisionResult: vi.fn(), run: vi.fn(), runReceiptVerification: vi.fn(), analyze: vi.fn() } as unknown as DecisionLabController;
    const recovery = { inputs: {}, find: vi.fn() } as unknown as RecoveryController;

    const view = render(<ImmuneEvidenceProvider><BindScope scope={scope} /><TwoOwners fixA={false} /><SignalProbe /></ImmuneEvidenceProvider>);
    expect(JSON.parse(screen.getByTestId('probe').textContent!).signals.passport?.status).toBe('invalid');

    // Mount DecisionImmune later under the same scope: must immediately reflect the bound invalid signal
    view.rerender(<ImmuneEvidenceProvider><BindScope scope={scope} /><TwoOwners fixA={false} /><DecisionImmune lab={lab} recovery={recovery} policy={policy} decision={buildExecutiveDecision(data, { status: 'verified' }, policy, null)} onNavigate={vi.fn()} /></ImmuneEvidenceProvider>);
    expect(screen.getByTestId('immune-state')).toHaveTextContent('evidence invalidated');

    view.rerender(<ImmuneEvidenceProvider><BindScope scope={scope} /><TwoOwners fixA={true} /><SignalProbe /></ImmuneEvidenceProvider>);
    expect(JSON.parse(screen.getByTestId('probe').textContent!).signals.passport?.status).toBe('checked');
  });

  it('cancels an in-flight lab.run on focus recovery, while preserving visible analysis when idle', async () => {
    const data = await fixture();
    let finish!: (value: typeof data) => void;
    const lab = {
      selectionKey: 's1', seed: '314159', deadline: '2026-12-22', assumptionInputs: [], invalidAssumptionKeys: [], live: true, projectKeys: ['SYN'], loading: false, visibleAnalysis: data, scenario: { id: 'synthetic' },
      invalidateAnalysis: vi.fn(), invalidateDecisionResult: vi.fn(),
      run: vi.fn(() => new Promise<typeof data>((res) => { finish = res; })),
      runReceiptVerification: vi.fn(), analyze: vi.fn(),
    };
    const recovery = { inputs: {}, find: vi.fn() };
    const props = { lab: lab as unknown as DecisionLabController, recovery: recovery as unknown as RecoveryController, policy, decision: buildExecutiveDecision(data, { status: 'verified' }, policy, null), onNavigate: vi.fn() };

    render(<ImmuneEvidenceProvider><DecisionImmune {...props} /></ImmuneEvidenceProvider>);
    // Idle focus -> invalidateDecisionResult only, never invalidateAnalysis
    fireEvent(window, new Event('focus'));
    expect(lab.invalidateDecisionResult).toHaveBeenCalledTimes(1);
    expect(lab.invalidateAnalysis).not.toHaveBeenCalled();

    // In-flight focus -> invalidateAnalysis called, late reply ignored
    fireEvent.click(screen.getByRole('button', { name: 'Refresh and assess decision' }));
    fireEvent(window, new Event('focus'));
    expect(lab.invalidateAnalysis).toHaveBeenCalledTimes(1);
    await act(async () => { finish(data); });
    expect(lab.analyze).not.toHaveBeenCalled();
    expect(screen.getByTestId('immune-state')).toHaveTextContent('revalidation required');
  });

  it('passes verified=false before verification, verified=true only after verify+fresh, and surfaces recovery validation errors', async () => {
    const data = await fixture(10);
    const decideCalls: boolean[] = [];
    const strictPolicy = { ...policy, requireVerifiedReceipt: true };
    const services: Services = {
      forecast: vi.fn(async () => data),
      recover: vi.fn(async () => null),
      recoveryProblem: () => 'Enter a target from 0 to 100 percent, or leave it blank.',
      verify: vi.fn(async (receipt) => verifyMathReceipt(receipt, data.retrieval, ['SYN-1', 'SYN-2'], ['SYN'])),
      fresh: vi.fn(async () => data),
      decide: (value, verified = false) => {
        decideCalls.push(verified);
        return buildExecutiveDecision(value, verified ? { status: 'verified' } : null, verified ? strictPolicy : { ...strictPolicy, requireVerifiedReceipt: false }, null);
      },
    };
    const events: string[] = [];
    expect(await coordinate(services, () => true, (a) => events.push(`${a.state}:${a.reason}`))).toBeNull();
    expect(decideCalls).toEqual([false]);
    expect(events.at(-1)).toContain('Recovery settings were rejected: Enter a target from 0 to 100 percent');

    const okData = await fixture(1);
    const okDecide: boolean[] = [];
    const okServices: Services = {
      forecast: vi.fn(async () => okData),
      recover: vi.fn(async () => okData),
      verify: vi.fn(async (receipt) => verifyMathReceipt(receipt, okData.retrieval, ['SYN-1', 'SYN-2'], ['SYN'])),
      fresh: vi.fn(async () => okData),
      decide: (value, verified = false) => {
        okDecide.push(verified);
        return buildExecutiveDecision(value, verified ? { status: 'verified' } : null, verified ? strictPolicy : { ...strictPolicy, requireVerifiedReceipt: false }, null);
      },
    };
    const result = await coordinate(okServices, () => true, () => {});
    expect(result?.assessment.state).toBe('healthy');
    expect(okDecide).toEqual([false, true]);
  });
});

// Helper type import kept minimal for the fake file test
import type { PassportState } from '../components/usePassport';
