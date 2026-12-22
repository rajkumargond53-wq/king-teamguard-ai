import { createPersistentScheduledAssurance, kvsAssuranceStore } from './scheduled-assurance.js';

const persistentAssurance = createPersistentScheduledAssurance({
  store: kvsAssuranceStore(),
});

/**
 * Hourly Forge `scheduledTrigger` handler (`teamguard-scheduled-assurance`).
 *
 * Security invariants:
 *   - Disabled by default (`TEAMGUARD_SCHEDULED_ASSURANCE` unset; Staging/Production always refuse).
 *   - Strictly `sealed-snapshot-only`: passes NO `asUser` client and NO `asApp` Jira/Confluence
 *     client. Never claims live source-drift detection (`liveSourceDriftChecked: false`).
 *   - Never writes to Jira, Confluence, or the locked `governance` custom entity.
 */
export async function runTick(event = {}, context = {}) {
  const installContext = typeof context?.installContext === 'string'
    ? context.installContext
    : (typeof event?.installContext === 'string' ? event.installContext : undefined);
  return persistentAssurance.runScheduledTick({
    installContext,
    cloudId: context?.cloudId,
  });
}
