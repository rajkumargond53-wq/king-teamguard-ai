import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MathReceiptV1 } from '../../../../src/quant/phase3b';
import { createContinuousAssurance, type ContinuousAssuranceController, type WatchSnapshot } from './continuous-assurance';
import { createLiveAdapters, type LiveAssuranceServices } from './live-adapters';

/** Stable, short, whitespace-free partition id for one browser context (mode, scenario, identity epoch, projects, inputs). */
export function partitionId(scope: string): string {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < scope.length; i++) { const c = scope.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = Math.imul(b + c, 0x85ebca6b) >>> 0; }
  return `ctx-${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
}

export interface AssuranceRecheck {
  /** True when a receipt is registered and a recheck can be requested. */
  ready: boolean;
  snapshot: WatchSnapshot | null;
  checking: boolean;
  recheck: () => void;
  cancel: () => void;
  reset: () => void;
}

/**
 * On-demand re-validation of the receipt behind the current Decision Immune assessment.
 * Nothing runs unless the person asks: no timer, no polling, no job. One recheck makes at most
 * two existing read-only calls (verify, then a fresh snapshot only if verification passed).
 * Any withdrawal calls `onWithdraw` so the assessment is retracted at once.
 */
export function useAssuranceRecheck({ scope, receipt, services, maxAgeHours, onWithdraw }: {
  scope: string; receipt: MathReceiptV1 | null; services: LiveAssuranceServices; maxAgeHours: number; onWithdraw: (snapshot: WatchSnapshot) => void;
}): AssuranceRecheck {
  const servicesRef = useRef(services); servicesRef.current = services;
  const withdrawRef = useRef(onWithdraw); withdrawRef.current = onWithdraw;
  const controller = useRef<ContinuousAssuranceController | null>(null);
  if (!controller.current) {
    controller.current = createContinuousAssurance({
      verifyReceipt: (t, r) => createLiveAdapters(servicesRef.current).verifyReceipt!(t, r),
      fetchFreshReceipt: (t, r) => createLiveAdapters(servicesRef.current).fetchFreshReceipt!(t, r),
    }, { onWithdraw: snapshot => withdrawRef.current(snapshot) });
  }
  const tenant = useMemo(() => partitionId(scope), [scope]);
  const hash = receipt?.mathematicalResultHash ?? null;
  const [view, setView] = useState<{ tenant: string; snapshot: WatchSnapshot } | null>(null);
  const [checking, setChecking] = useState(false);
  const watch = useRef<{ tenant: string; id: string } | null>(null);
  const ticket = useRef(0);

  useEffect(() => {
    const api = controller.current!;
    ticket.current++; setChecking(false); setView(null);
    if (!receipt || !hash) return;
    const registered = api.register(tenant, { kind: 'receipt', saved: receipt, maxSnapshotAgeHours: maxAgeHours });
    watch.current = { tenant, id: registered.snapshot.watchId };
    return () => {
      // Silent teardown: removing bumps the generation, so late responses are dropped without announcing a withdrawal.
      ticket.current++; api.removeWatch(tenant, registered.snapshot.watchId); watch.current = null;
    };
  }, [tenant, hash, receipt, maxAgeHours]);

  const recheck = useCallback(() => {
    const target = watch.current; if (!target || checking) return;
    const mine = ++ticket.current; setChecking(true);
    controller.current!.revalidateWatch(target.tenant, target.id).then(outcome => {
      if (ticket.current !== mine) return;
      setView({ tenant: target.tenant, snapshot: outcome.snapshot });
    }, () => {
      if (ticket.current !== mine) return;
      setView(null);
    }).finally(() => { if (ticket.current === mine) setChecking(false); });
  }, [checking]);
  const cancel = useCallback(() => {
    const target = watch.current; if (!target) return;
    ticket.current++; setChecking(false);
    const snapshot = controller.current!.cancelWatch(target.tenant, target.id);
    if (snapshot) setView({ tenant: target.tenant, snapshot });
  }, []);
  const reset = useCallback(() => {
    const target = watch.current; if (!target) return;
    ticket.current++; setChecking(false);
    const snapshot = controller.current!.resetWatch(target.tenant, target.id);
    if (snapshot) setView({ tenant: target.tenant, snapshot });
  }, []);
  return { ready: !!hash, snapshot: view && view.tenant === tenant ? view.snapshot : null, checking, recheck, cancel, reset };
}
