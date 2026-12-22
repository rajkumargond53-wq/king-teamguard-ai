import { useEffect, useState } from 'react';

/** Shows real ongoing work, optional backend stage, and elapsed time. Never invents a percentage. */
export function Waiting({ label, stage, onStop }: { label: string; stage?: string | null; onStop: () => void }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => { const started = performance.now(); const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - started) / 1000)), 1000); return () => window.clearInterval(timer); }, []);
  // The counter is hidden from screen readers, which would otherwise read every second.
  return <div className="waiting"><span className="spinner" aria-hidden="true" /><span role="status">{label}{stage ? ` · ${stage}` : ''}</span><span aria-hidden="true" className="muted">{seconds} s</span><button type="button" className="button button-small" onClick={onStop} title="The server finishes on its own. Its answer is ignored.">Stop waiting</button></div>;
}
