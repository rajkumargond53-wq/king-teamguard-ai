/** Copy formatted text when the browser allows it, and plain text otherwise. */
export async function copyRich(html: string, text: string): Promise<'formatted' | 'plain' | 'failed'> {
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      return 'formatted';
    }
  } catch { /* Embedded pages may refuse formatted text but still allow plain text. */ }
  return copyPlain(text);
}

export async function copyPlain(text: string): Promise<'plain' | 'failed'> {
  try { await navigator.clipboard.writeText(text); return 'plain'; } catch { return 'failed'; }
}

/** Save text as a file. Nothing is sent to a server. */
export function downloadText(text: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name; anchor.click();
  URL.revokeObjectURL(url);
}
