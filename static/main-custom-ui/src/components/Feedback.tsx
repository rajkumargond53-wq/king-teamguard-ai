import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

export type FeedbackTone = 'positive' | 'neutral' | 'warning' | 'critical';
export type ActivityEntry = { id: number; at: Date; tone: FeedbackTone; title: string; detail: string; scope: string };
export type Notice = { tone?: FeedbackTone; title: string; detail?: string; scope?: string };
type Confirmation = { title: string; body: string; confirmLabel: string };

type Feedback = {
  /** Report something that has actually finished. Never call this before the result is known. */
  notify: (notice: Notice) => void;
  confirm: (request: Confirmation) => Promise<boolean>;
  activity: ActivityEntry[];
  clearActivity: () => void;
};

// Modules rendered without the provider stay silent, and nothing is confirmed for the user.
const FeedbackContext = createContext<Feedback>({ notify: () => {}, confirm: async () => false, activity: [], clearActivity: () => {} });
export const useFeedback = () => useContext(FeedbackContext);

const ACTIVITY_LIMIT = 50;
const TOAST_LIMIT = 3;
const TOAST_MS = 6000;

export function FeedbackProvider({ toasts: toastsEnabled, children }: { toasts: boolean; children: ReactNode }) {
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [toasts, setToasts] = useState<ActivityEntry[]>([]);
  const [pending, setPending] = useState<(Confirmation & { resolve: (answer: boolean) => void }) | null>(null);
  const nextId = useRef(0);
  const enabled = useRef(toastsEnabled);
  enabled.current = toastsEnabled;

  const notify = useCallback(({ tone = 'neutral', title, detail = '', scope = '' }: Notice) => {
    const entry: ActivityEntry = { id: ++nextId.current, at: new Date(), tone, title, detail, scope };
    setActivity((current) => [entry, ...current].slice(0, ACTIVITY_LIMIT));
    if (enabled.current) setToasts((current) => [...current, entry].slice(-TOAST_LIMIT));
  }, []);
  const confirm = useCallback((request: Confirmation) => new Promise<boolean>((resolve) => setPending({ ...request, resolve })), []);
  const clearActivity = useCallback(() => setActivity([]), []);
  const dismiss = useCallback((id: number) => setToasts((current) => current.filter((toast) => toast.id !== id)), []);
  const answer = (value: boolean) => { pending?.resolve(value); setPending(null); };

  const value = useMemo(() => ({ notify, confirm, activity, clearActivity }), [notify, confirm, activity, clearActivity]);
  return <FeedbackContext.Provider value={value}>
    {children}
    <div className="toast-region" aria-live="polite" aria-label="Notifications">{toasts.map((toast) => <Toast key={toast.id} toast={toast} onDismiss={dismiss} />)}</div>
    {pending && <Dialog role="alertdialog" title={pending.title} onClose={() => answer(false)} footer={<>
      <button type="button" className="button" data-autofocus onClick={() => answer(false)}>Cancel</button>
      <button type="button" className="button button-primary" onClick={() => answer(true)}>{pending.confirmLabel}</button>
    </>}><p>{pending.body}</p></Dialog>}
  </FeedbackContext.Provider>;
}

function Toast({ toast, onDismiss }: { toast: ActivityEntry; onDismiss: (id: number) => void }) {
  const [held, setHeld] = useState(false);
  // Failures stay until dismissed. Everything else is also kept in the activity history.
  useEffect(() => {
    if (held || toast.tone === 'critical') return;
    const timer = window.setTimeout(() => onDismiss(toast.id), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [held, toast, onDismiss]);
  return <div className={`toast toast-${toast.tone}`} onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
    <div><strong>{toast.title}</strong>{toast.detail && <p>{toast.detail}</p>}</div>
    <button type="button" className="icon-button" aria-label={`Dismiss notification: ${toast.title}`} onClick={() => onDismiss(toast.id)}><Icon name="close" size={15} /></button>
  </div>;
}

export function ActivityHistory({ onClose }: { onClose: () => void }) {
  const { activity, clearActivity, confirm } = useFeedback();
  const clear = async () => {
    if (await confirm({ title: 'Clear activity history?', body: 'This removes the list from this page. The governance audit ledger on the server is not affected.', confirmLabel: 'Clear history' })) clearActivity();
  };
  return <Dialog title="Activity history" wide onClose={onClose} footer={activity.length > 0 && <button type="button" className="button" onClick={() => void clear()}>Clear history</button>}>
    <p className="muted">Completed and failed actions since this page opened. The list is kept in memory only. It is not the audit ledger.</p>
    {activity.length ? <ol className="activity-list">{activity.map((entry) => <li key={entry.id} className={`activity-${entry.tone}`}>
      <time dateTime={entry.at.toISOString()}>{entry.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
      <div><strong>{entry.title}</strong>{entry.detail ? <p>{entry.detail}</p> : ' '}{entry.scope && <small>{entry.scope}</small>}</div>
    </li>)}</ol> : <p className="empty-inline">Nothing yet. Run an analysis and its result will be listed here.</p>}
  </Dialog>;
}
