import { createContext, useCallback, useContext, useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [href], [tabindex="0"]';

/**
 * How long the closing animation runs, read from the motion tokens. Zero when motion is
 * reduced or off (setting or device), or when no motion styles are loaded, so the dialog then
 * closes at once exactly as before.
 */
export function exitDurationMs(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 0;
  const root = document.documentElement;
  const setting = root.dataset.motion;
  if (setting === 'reduced' || setting === 'off') return 0;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 0;
  const raw = getComputedStyle(root).getPropertyValue('--motion-fast').trim();
  const match = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(raw);
  if (!match) return 0;
  const ms = Number(match[1]) * (match[2] === 's' ? 1000 : 1);
  return Number.isFinite(ms) ? Math.min(ms, 400) : 0;
}

/**
 * Plays the exit animation on a static, inert, hidden-from-assistive-tech copy of the dialog, then
 * removes it. The copy carries no ids, takes no input and is never read by screen readers.
 */
function playExit(backdrop: HTMLElement, ms: number) {
  const ghost = backdrop.cloneNode(true) as HTMLElement;
  ghost.classList.add('is-closing');
  ghost.dataset.state = 'closing';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  // No ids, roles or modal flags: nothing may treat the copy as an open dialog (Ctrl/Cmd+K checks aria-modal).
  for (const node of [ghost, ...ghost.querySelectorAll<HTMLElement>('[id], [role], [aria-modal], [aria-labelledby]')]) {
    node.removeAttribute('id'); node.removeAttribute('role'); node.removeAttribute('aria-modal'); node.removeAttribute('aria-labelledby');
  }
  // Keep what the user saw: control states and scroll positions are not copied by cloneNode.
  const from = backdrop.querySelectorAll<HTMLElement>('input, .dialog-body');
  const to = ghost.querySelectorAll<HTMLElement>('input, .dialog-body');
  document.body.appendChild(ghost);
  from.forEach((node, index) => {
    const copy = to[index];
    if (!copy) return;
    if (node instanceof HTMLInputElement && copy instanceof HTMLInputElement) copy.checked = node.checked;
    copy.scrollTop = node.scrollTop;
  });
  window.setTimeout(() => ghost.remove(), ms);
}

/** Closes the surrounding dialog with its exit animation, then runs `after`. */
const DialogCloseContext = createContext<((after?: () => void) => void) | null>(null);
export const useDialogClose = () => useContext(DialogCloseContext);

/** Modal dialog that keeps Tab inside, closes on Escape and returns focus to its opener. */
export function Dialog({ title, children, footer, onClose, role = 'dialog', wide = false, size }: { /** "drawer" slides in from the side and keeps the page in view. */ size?: 'studio' | 'palette' | 'drawer'; title: string; children: ReactNode; footer?: ReactNode; onClose: () => void; role?: 'dialog' | 'alertdialog'; wide?: boolean }) {
  const titleId = useId();
  const panel = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const first = panel.current?.querySelector<HTMLElement>('[data-autofocus]') ?? panel.current?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    return () => opener?.focus?.();
  }, []);
  // The owner is told at once, so state never waits on an animation (a dialog reopened within the
  // exit time is never lost, and focus returns immediately). The exit plays on an inert copy.
  const requestClose = useCallback((after?: () => void) => {
    const ms = exitDurationMs();
    const backdrop = panel.current?.parentElement;
    if (ms > 0 && backdrop) playExit(backdrop, ms);
    onCloseRef.current();
    after?.();
  }, []);
  return createPortal(<div className={`modal-backdrop ${size ? `backdrop-${size}` : ''}`} data-state="open" role="presentation" onClick={() => requestClose()} onKeyDown={(event) => {
    if (event.key === 'Escape') { event.stopPropagation(); requestClose(); return; }
    if (event.key !== 'Tab') return;
    const items = [...panel.current!.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const edge = event.shiftKey ? items[0] : items.at(-1);
    if (document.activeElement === edge) { event.preventDefault(); (event.shiftKey ? items.at(-1) : items[0])?.focus(); }
  }}>
    <section ref={panel} className={`dialog ${wide ? 'dialog-wide' : ''} ${size ? `dialog-${size}` : ''}`} role={role} aria-modal="true" aria-labelledby={titleId} onClick={(event) => event.stopPropagation()}>
      <DialogCloseContext.Provider value={requestClose}>
        <header className="dialog-head"><h2 id={titleId}>{title}</h2><button type="button" className="icon-button" aria-label={`Close ${title}`} onClick={() => requestClose()}><Icon name="close" /></button></header>
        <div className="dialog-body">{children}</div>
        {footer && <footer className="dialog-foot">{footer}</footer>}
      </DialogCloseContext.Provider>
    </section>
  </div>, document.body);
}
