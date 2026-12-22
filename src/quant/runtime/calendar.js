/** Working days. Kept apart from the engine so that the browser can use the same rule. */
/** Inclusive UTC weekdays. A cutoff earlier than the snapshot yields zero capacity. */
export function businessDaysRemaining(capturedAt, deadline) {
    if (deadline === null)
        return null;
    const start = Date.parse(capturedAt);
    const end = Date.parse(deadline);
    if (!Number.isFinite(start) || !Number.isFinite(end))
        return null;
    if (end < start)
        return 0;
    const midnight = (time) => {
        const date = new Date(time);
        // Retain the existing UTC date normalization for historical receipt replay.
        return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
    };
    const first = midnight(start);
    const days = Math.max(0, (midnight(end) - first) / 86_400_000 + 1);
    const wholeWeeks = Math.floor(days / 7);
    const startWeekday = new Date(first).getUTCDay();
    let weekdays = wholeWeeks * 5;
    for (let offset = 0; offset < days % 7; offset++) {
        const day = (startWeekday + offset) % 7;
        if (day !== 0 && day !== 6)
            weekdays++;
    }
    return weekdays;
}
