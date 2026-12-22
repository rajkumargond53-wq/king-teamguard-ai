import { useCallback, useEffect, useRef, useState } from 'react';
import type { SolverEvidence, SolverInput, SmtQuery } from '../../../../src/solver/spec';
import type { CheckReport } from '../../../../src/solver/check';
import type { PolicyReview } from '../../../../src/quant/policy-review';
import type { MathReceiptV1 } from '../../../../src/quant/phase3b';

type Runtime = typeof import('../lib/solverRuntime');
const load = (): Promise<Runtime> => import('../lib/solverRuntime');

export interface SolverController {
  input: SolverInput | null;
  /** The questions that would be asked. Computed from the input alone, with no solver. */
  questions: { list: SmtQuery[]; digest: string; unsupported: number } | null;
  imported: { name: string; evidence: SolverEvidence; report: CheckReport } | null;
  error: string; busy: boolean;
  importText: (text: string, name: string) => Promise<void>;
  clear: () => void;
}

/**
 * Holds solver evidence that a person brought in. It lives in this page's memory only: it is never
 * written to the browser's storage, to Jira or to the app's storage, and it ends with the tab.
 * When the input changes, imported evidence is dropped, because it answers a different question.
 */
export function useSolverEvidence(input: SolverInput | null): SolverController {
  const [questions, setQuestions] = useState<SolverController['questions']>(null);
  const [imported, setImported] = useState<SolverController['imported']>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const epoch = useRef(0);
  useEffect(() => {
    const mine = ++epoch.current; setImported(null); setError(''); setQuestions(null);
    if (!input) return;
    void load().then((runtime) => {
      if (mine !== epoch.current) return;
      try { const plan = runtime.buildQueries(input); setQuestions({ list: plan.queries, digest: plan.digest, unsupported: plan.queries.filter((query) => query.unsupported).length }); }
      catch (failure) { setError(`The questions could not be built: ${(failure as Error).message}`); }
    });
  }, [input]);
  const importText = useCallback(async (text: string, name: string) => {
    if (!input) { setError('There is nothing to compare the evidence with yet.'); return; }
    const mine = ++epoch.current; setBusy(true); setError('');
    try {
      const runtime = await load(); const parsed = runtime.parseEvidence(text);
      if (mine !== epoch.current) return;
      if (!parsed.evidence) { setImported(null); setError(parsed.error ?? 'The file could not be read.'); return; }
      const report = runtime.checkEvidence(parsed.evidence, input);
      setImported({ name: name.slice(0, 80), evidence: parsed.evidence, report });
      if (!report.items.some((item) => item.id === 'input' && item.state === 'PASS')) setError('This evidence was not made from the input on this page. It is shown, but nothing was re-checked against it.');
    } catch { if (mine === epoch.current) setError('The evidence could not be checked. Nothing was concluded.'); }
    finally { if (mine === epoch.current) setBusy(false); }
  }, [input]);
  const clear = useCallback(() => { epoch.current += 1; setImported(null); setError(''); setBusy(false); }, []);
  return { input, questions, imported, error, busy, importText, clear };
}

/**
 * The solver input for what is on screen: the policies and plans of the last review, and the graph of
 * the current receipt. It holds no audit timelines, because the page does not load the ledger. The
 * passport adds those.
 */
export function useSolverInput(review: PolicyReview | null | undefined, receipt: MathReceiptV1 | null | undefined): SolverInput | null {
  const [input, setInput] = useState<SolverInput | null>(null);
  useEffect(() => {
    let current = true; setInput(null);
    if (!review) return;
    void load().then((runtime) => { if (current) setInput(runtime.solverInputFor({ review, receipt: receipt ?? null, audit: null, asOf: 0 })); });
    return () => { current = false; };
  }, [review, receipt]);
  return input;
}
