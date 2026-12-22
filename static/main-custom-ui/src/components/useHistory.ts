import { useEffect, useRef, useState } from 'react';
import { jiraApi } from '../lib/api';
import type { HistoryAnalysis } from '../types';
import type { DecisionLabController } from './useDecisionLab';

/**
 * Historical forecasts for the current selection. They are read only on request,
 * because the history of a project is large. The result belongs to one context,
 * one seed and one deadline; when any of them changes it is dropped.
 */
export function useHistory(lab: DecisionLabController) {
  const context = JSON.stringify([lab.selectionKey, lab.seed, lab.deadline]);
  const active = useRef(context); active.current = context;
  const sequence = useRef(0);
  const [stored, setStored] = useState<{ context: string; data: HistoryAnalysis } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { sequence.current += 1; setStored(null); setLoading(false); setError(''); }, [context]);

  const load = async () => {
    if (!lab.live || !lab.projectKeys.length || loading) return;
    const seed = Number(lab.seed);
    if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) { setError('Seed must be an integer from 0 to 4294967295.'); return; }
    const request = ++sequence.current; const sent = context;
    const current = () => request === sequence.current && sent === active.current;
    setLoading(true); setError(''); setStored(null);
    const deadline = lab.deadline ? `${lab.deadline}T23:59:59.000Z` : null;
    try {
      const result = await (lab.scenario ? jiraApi.scenarioHistory(seed, deadline) : jiraApi.history(lab.projectKeys, seed, deadline));
      if (!current()) return;
      if (result.ok) setStored({ context: sent, data: result.data }); else setError(result.error.message);
    } catch { if (current()) setError('The history could not be read. Check your connection, then try again.'); }
    finally { if (current()) setLoading(false); }
  };
  return { data: stored?.context === context ? stored.data : null, loading, error, load,
    /** Forge cannot cancel a request, so its late answer is dropped instead. */
    stop: () => { sequence.current += 1; setLoading(false); } };
}

export type HistoryController = ReturnType<typeof useHistory>;
