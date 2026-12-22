const KEY = 'teamguard-welcome';
/** Remembers only that the welcome panel was closed in this browser. */
export const welcomeSeen = () => { try { return localStorage.getItem(KEY) === 'closed'; } catch { return false; } };
export const closeWelcome = () => { try { localStorage.setItem(KEY, 'closed'); } catch { /* It will simply show again. */ } };
