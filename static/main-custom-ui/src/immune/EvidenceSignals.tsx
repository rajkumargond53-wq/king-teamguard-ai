import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
export type EvidenceSource = 'passport' | 'release' | 'incidents';
export type EvidenceSignal = { status: 'invalid' | 'stale' | 'risk' | 'checked' | 'unknown'; reason: string };
const SOURCES: readonly EvidenceSource[] = ['passport', 'release', 'incidents'];
const PRIORITY: Record<EvidenceSignal['status'], number> = { invalid: 5, stale: 4, unknown: 3, risk: 2, checked: 1 };
type OwnerMap = Partial<Record<EvidenceSource, Record<string, EvidenceSignal>>>;

const empty = {
  scope: '',
  signals: {} as Partial<Record<EvidenceSource, EvidenceSignal>>,
  bind: (_scope: string) => {},
  publish: (_scope: string, _source: string, _signal: EvidenceSignal, _owner?: string) => {},
};
const Context = createContext(empty);

/** Shared scope identity so App and DecisionImmune always bind the exact same context key. */
export function immuneScopeKey(selectionKey: string, seed: string, deadline: string, assumptionInputs: unknown, recoveryInputs: unknown, policy: unknown, inputHash: string | null) {
  const key = JSON.stringify([selectionKey, seed, deadline, assumptionInputs, recoveryInputs, policy]);
  return { key, scope: JSON.stringify([key, inputHash]) };
}

function summarize(entries: OwnerMap): Partial<Record<EvidenceSource, EvidenceSignal>> {
  const out: Partial<Record<EvidenceSource, EvidenceSignal>> = {};
  for (const source of SOURCES) {
    const owners = entries[source];
    if (!owners) continue;
    let best: EvidenceSignal | undefined;
    for (const signal of Object.values(owners)) {
      if (!best || PRIORITY[signal.status] > PRIORITY[best.status]) best = signal;
    }
    if (best) out[source] = best;
  }
  return out;
}

/** One current browser context, fixed sources, per-owner retention, no persistent cache or authority. Signals can withdraw advice only. */
export function ImmuneEvidenceProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ scope: string; entries: OwnerMap; signals: Partial<Record<EvidenceSource, EvidenceSignal>> }>({ scope: '', entries: {}, signals: {} });
  const bind = useCallback((scope: string) => setState(old => old.scope === scope ? old : { scope, entries: {}, signals: {} }), []);
  const publish = useCallback((scope: string, source: string, signal: EvidenceSignal, owner = 'default') => {
    if (!SOURCES.includes(source as EvidenceSource)) return;
    const key = source as EvidenceSource;
    setState(old => {
      if (old.scope !== scope) return old;
      const existing = old.entries[key]?.[owner];
      if (existing && existing.status === signal.status && existing.reason === signal.reason) return old;
      const entries: OwnerMap = { ...old.entries, [key]: { ...old.entries[key], [owner]: signal } };
      return { ...old, entries, signals: summarize(entries) };
    });
  }, []);
  const value = useMemo(() => ({ scope: state.scope, signals: state.signals, bind, publish }), [state.scope, state.signals, bind, publish]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export const useImmuneEvidence = () => useContext(Context);
