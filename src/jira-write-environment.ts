/**
 * Where Jira may be changed. The governance annotation, its rollback and its reconciliation write to Jira, and they run
 * only when Forge itself reports the DEVELOPMENT environment. Staging, production, an unknown environment or an unreadable
 * context all refuse, whoever asks (administrators included) and whatever the page sends: the value comes from the
 * platform, never from the request. Reading Jira and the app's own governance storage are not affected.
 *
 * This lives outside src/governance/, whose sources are preserved byte for byte (docs/preservation). The resolvers check
 * first; DevelopmentOnlyJiraExecutionAdapter checks again immediately before each write the real adapter would send.
 */
import api, { getAppContext, route } from '@forge/api';
import { GovernanceError } from './governance/core';
import { ForgeJiraExecutionAdapter } from './governance/forge-adapters';
import type { BeforeJiraWrite, GovernanceActor, JiraFieldValue, ReversibleField } from './governance/contracts';

type AppContextReader = () => { environmentType?: string | null } | null | undefined;

export function jiraMutationEnvironment(appContext: AppContextReader = () => getAppContext()): { allowed: boolean; environmentType: string | null } {
  let environmentType: string | null = null;
  try { environmentType = appContext()?.environmentType ?? null; } catch { environmentType = null; }
  return { allowed: environmentType === 'DEVELOPMENT', environmentType };
}

export function assertJiraMutationEnvironment(appContext?: AppContextReader): void {
  const { allowed, environmentType } = jiraMutationEnvironment(appContext);
  if (!allowed) throw new GovernanceError('JIRA_WRITES_DISABLED_IN_ENVIRONMENT', `Jira writes are disabled in the ${environmentType ? environmentType.toLowerCase().slice(0, 20) : 'unidentified'} environment. They run only in Development, on the reserved TGEXEC sandbox.`);
}

export function isFencedJiraDispatchEnabled(): boolean {
  return process.env.TEAMGUARD_FENCED_DISPATCH === 'on';
}

export function assertFencedJiraDispatch(): void {
  if (!isFencedJiraDispatchEnabled()) throw new GovernanceError('CAPABILITY_DISABLED', 'Fenced Jira dispatch is disabled.');
}

/** The real Forge adapter, unchanged, with the environment checked again before every write entry point. */
/**
 * Hosted acceptance is limited to ONE disposable issue, named by key and immutable ID in the Development variable
 * TEAMGUARD_ACCEPTANCE_ISSUE ("TGEXEC-<n>:<issueId>"). It is read from the platform environment, never from a request.
 * Unset, malformed, protected-fixture (TGEXEC-1 to TGEXEC-4) or non-TGEXEC values are refused, so every write fails closed.
 */
export const PROTECTED_FIXTURE_KEYS: readonly string[] = ['TGEXEC-1', 'TGEXEC-2', 'TGEXEC-3', 'TGEXEC-4'];
export interface AcceptanceIssueScope { key: string; id: string }
const ACCEPTANCE_ISSUE = /^(TGEXEC-([1-9][0-9]{0,8})):([1-9][0-9]{0,17})$/;

export function acceptanceIssueScope(raw: string | undefined = process.env.TEAMGUARD_ACCEPTANCE_ISSUE): AcceptanceIssueScope | null {
  const match = typeof raw === 'string' ? ACCEPTANCE_ISSUE.exec(raw) : null;
  if (!match || PROTECTED_FIXTURE_KEYS.includes(match[1])) return null;
  return { key: match[1], id: match[3] };
}

export function requireAcceptanceIssueScope(raw: string | undefined = process.env.TEAMGUARD_ACCEPTANCE_ISSUE): AcceptanceIssueScope {
  const scope = acceptanceIssueScope(raw);
  if (!scope) throw new GovernanceError('ACCEPTANCE_ISSUE_NOT_CONFIGURED', 'Live Jira dispatch needs one valid disposable acceptance issue (TEAMGUARD_ACCEPTANCE_ISSUE). Protected fixtures are not accepted.');
  return scope;
}

/** The decision (or issue) must name exactly the acceptance issue, by key and by immutable ID. */
export function assertAcceptanceIssue(scope: AcceptanceIssueScope, keys: readonly string[], ids: readonly string[]): void {
  if (keys.length !== 1 || ids.length !== 1 || keys[0] !== scope.key || ids[0] !== scope.id) {
    throw new GovernanceError('ACCEPTANCE_ISSUE_MISMATCH', 'This operation does not target the configured disposable acceptance issue.');
  }
}

const notSent = <T extends Error>(error: T): T => Object.assign(error, { dispatchOutcome: 'not-sent' as const });

export class DevelopmentOnlyJiraExecutionAdapter extends ForgeJiraExecutionAdapter {
  override async updateFieldsAsUser(actor: GovernanceActor, issueKey: string, changes: Partial<Record<ReversibleField, JiraFieldValue>>, beforeWrite?: BeforeJiraWrite): Promise<void> {
    assertJiraMutationEnvironment(); const fenced = this.fencedWrite(beforeWrite); this.scopeFor(issueKey);
    return super.updateFieldsAsUser(actor, issueKey, changes, fenced);
  }
  override async addLabelAsUser(actor: GovernanceActor, issueKey: string, label: string, beforeWrite?: BeforeJiraWrite): Promise<void> {
    assertJiraMutationEnvironment(); const fenced = this.fencedWrite(beforeWrite); const scope = this.scopeFor(issueKey);
    return super.addLabelAsUser(actor, issueKey, label, this.recheckedWrite(actor, scope, label, 'add', fenced));
  }
  override async removeLabelAsUser(actor: GovernanceActor, issueKey: string, label: string, beforeWrite?: BeforeJiraWrite): Promise<void> {
    assertJiraMutationEnvironment(); const fenced = this.fencedWrite(beforeWrite); const scope = this.scopeFor(issueKey);
    return super.removeLabelAsUser(actor, issueKey, label, this.recheckedWrite(actor, scope, label, 'remove', fenced));
  }

  /** Defense in depth: the issue handed to a write (key or immutable ID) must be the configured acceptance issue. */
  private scopeFor(issueIdOrKey: string): AcceptanceIssueScope {
    try {
      const scope = requireAcceptanceIssueScope();
      if (issueIdOrKey !== scope.id && issueIdOrKey !== scope.key) throw new GovernanceError('ACCEPTANCE_ISSUE_MISMATCH', 'The Jira write does not target the configured disposable acceptance issue.');
      return scope;
    } catch (error) { throw error instanceof Error ? notSent(error) : error; }
  }

  /**
   * After the reservation commits and immediately before the PUT, read the issue again. A label that is already in the
   * state this write would create (or is already gone for a removal) means somebody else changed it; refuse as not-sent.
   * A human can still change the label between this read and Jira applying the PUT: Jira has no conditional issue update.
   */
  private recheckedWrite(actor: GovernanceActor, scope: AcceptanceIssueScope, label: string, operation: 'add' | 'remove', beforeWrite: BeforeJiraWrite): BeforeJiraWrite {
    return async (issue) => {
      const validBefore = await beforeWrite(issue);
      try {
        if (!actor?.tenantId || !actor.accountId) throw new GovernanceError('CONTEXT_UNAVAILABLE', 'Forge user and tenant context are required.');
        const params = new URLSearchParams({ fields: 'labels,project' });
        const response = await api.asUser().requestJira(route`/rest/api/3/issue/${scope.id}?${params}`);
        if (!response.ok) throw new GovernanceError('PRE_WRITE_READ_FAILED', `The issue could not be re-read before the Jira write (HTTP ${response.status}).`);
        const body = await response.json().catch(() => null);
        const labels = body?.fields?.labels;
        if (body?.id !== scope.id || body?.key !== scope.key || body?.fields?.project?.key !== 'TGEXEC' || !Array.isArray(labels) || labels.some((item: unknown) => typeof item !== 'string')) {
          throw new GovernanceError('PRE_WRITE_READ_FAILED', 'The pre-write issue read did not match the acceptance issue.');
        }
        if (labels.includes(label) === (operation === 'add')) throw new GovernanceError('LABEL_STATE_UNEXPECTED', 'The label already changed before the Jira write; nothing was sent.');
      } catch (error) { throw error instanceof Error ? notSent(error) : error; }
      return validBefore;
    };
  }

  private fencedWrite(beforeWrite?: BeforeJiraWrite): BeforeJiraWrite {
    assertFencedJiraDispatch();
    if (!beforeWrite) throw new GovernanceError('AUTHORIZATION_FENCE_REQUIRED', 'Jira dispatch requires a server-side reservation.');
    return beforeWrite;
  }

}
