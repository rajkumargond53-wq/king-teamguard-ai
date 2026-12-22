import { useState } from 'react';
import { compileKdpl, type Compiled } from '../../../../src/quant/kdpl';
import { evaluateDraft, TEMPLATES, type DraftResult } from '../lib/playground';
import type { RecoveryView } from '../lib/recoveryView';

/**
 * The draft lives in memory, so it survives a change of page and ends with the tab.
 * It is never written to the browser's storage, to Jira or to the app's storage.
 */
export function usePlayground(view: RecoveryView | null) {
  const [template, setTemplate] = useState(TEMPLATES[0].id);
  const [source, setSource] = useState(TEMPLATES[0].source);
  const [previous, setPrevious] = useState<string | null>(null);
  const [compiled, setCompiled] = useState<Compiled | null>(null);
  const [finished, setFinished] = useState<{ result: DraftResult; view: RecoveryView; source: string } | null>(null);

  /** A result must never sit beside a text it was not calculated from. */
  const write = (text: string, keep: string | null = null) => { setSource(text); setPrevious(keep); setCompiled(null); setFinished(null); };
  const replace = (text: string) => { if (text !== source) write(text, source); };
  const validate = () => { const next = compileKdpl(source); setCompiled(next); if (!next.ok) setFinished(null); return next; };
  const evaluate = async () => {
    const next = validate(); if (!next.ok || !view?.policy) return;
    const result = await evaluateDraft(next, view.policy, view.analysis.capturedAt, Date.now());
    setFinished({ result, view, source });
  };
  return {
    template, source, previous, compiled,
    // Also covers a text or a search that changed while the check ran.
    result: finished && finished.view === view && finished.source === source ? finished.result : null,
    edit: (text: string) => write(text), replace, validate, evaluate,
    choose: (id: string) => { const next = TEMPLATES.find((item) => item.id === id); if (next) { setTemplate(id); replace(next.source); } },
    reset: () => replace(TEMPLATES.find((item) => item.id === template)!.source),
    undo: () => { if (previous !== null) write(previous); },
  };
}
export type PlaygroundController = ReturnType<typeof usePlayground>;
