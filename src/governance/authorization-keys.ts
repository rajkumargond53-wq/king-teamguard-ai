import { createHash } from 'node:crypto';
import type { AuthorizationSubject } from './contracts.js';

export const rolePolicyKey = (tenant: string) => `tenant:${Buffer.from(tenant, 'utf8').toString('hex')}:role-policy:current`;
export const rolePolicyLatchKey = (tenant: string) => `tenant:${Buffer.from(tenant, 'utf8').toString('hex')}:role-policy:latch`;
export const roleAssignmentTransitionKey = (tenant: string, accountId: string) => `tenant:${Buffer.from(tenant, 'utf8').toString('hex')}:role-transition:${Buffer.from(accountId, 'utf8').toString('hex')}`;
export const roleHeadKey = (tenant: string) => `tenant:${Buffer.from(tenant, 'utf8').toString('hex')}:role-audit:head`;

export function authorizationSubjectKey(tenant: string, subject: Pick<AuthorizationSubject, 'kind' | 'id'>): string {
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  return `${subject.kind === 'plan' ? 'plan' : 'decision'}:${hash(tenant)}:${hash(subject.id)}`;
}
