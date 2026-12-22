import type { JiraIssue, Project } from '../types';

// This small, isolated fixture is used only by the local development route
// (`?demo=1`). It is never returned by Forge resolvers or described as live Jira data.
export const demoProjects: Project[] = [
  { id: 'demo-1', key: 'NOVA', name: 'Nova Platform', projectTypeKey: 'software', avatarUrl: null },
  { id: 'demo-2', key: 'ORBIT', name: 'Orbit Operations', projectTypeKey: 'service_desk', avatarUrl: null },
  { id: 'demo-3', key: 'CLSD', name: 'Cloud Service Delivery', projectTypeKey: 'software', avatarUrl: null },
  { id: 'demo-4', key: 'KTG', name: 'KING TeamGuard', projectTypeKey: 'software', avatarUrl: null },
  { id: 'demo-5', key: 'CX', name: 'Customer Experience', projectTypeKey: 'business', avatarUrl: null },
  ...Array.from({ length: 30 }, (_, index) => ({ id: `demo-extra-${index + 1}`, key: `DEMO${String(index + 1).padStart(2, '0')}`, name: `Demo Project ${String(index + 1).padStart(2, '0')}`, projectTypeKey: 'software', avatarUrl: null })),
];

export const demoIssues: JiraIssue[] = [
  { id: 'd-1', key: 'NOVA-184', summary: 'Rotate customer signing certificates', projectKey: 'NOVA', status: 'In Progress', statusCategory: 'indeterminate', priority: 'Highest', issueType: 'Task', assignee: 'Maya Chen', dueDate: '2026-01-10', created: '2025-12-10T09:00:00.000Z', resolved: null, links: [{ type: 'blocks', direction: 'outward', issueKey: 'NOVA-190', summary: 'Enable new auth gateway' }] },
  { id: 'd-2', key: 'NOVA-190', summary: 'Enable new auth gateway', projectKey: 'NOVA', status: 'To Do', statusCategory: 'new', priority: 'High', issueType: 'Story', assignee: null, dueDate: null, created: '2025-12-18T09:00:00.000Z', resolved: null, links: [{ type: 'is blocked by', direction: 'inward', issueKey: 'NOVA-184', summary: 'Rotate customer signing certificates' }] },
  { id: 'd-3', key: 'ORBIT-72', summary: 'Publish incident review playbook', projectKey: 'ORBIT', status: 'Review', statusCategory: 'indeterminate', priority: 'Medium', issueType: 'Task', assignee: 'Jordan Lee', dueDate: null, created: '2025-12-20T09:00:00.000Z', resolved: null, links: [] },
  { id: 'd-4', key: 'ORBIT-65', summary: 'Update escalation contacts', projectKey: 'ORBIT', status: 'Done', statusCategory: 'done', priority: 'Low', issueType: 'Task', assignee: 'Maya Chen', dueDate: null, created: '2025-12-15T09:00:00.000Z', resolved: '2025-12-22T10:00:00.000Z', links: [] },
  { id: 'd-5', key: 'CLSD-5', summary: 'Validate delivery schedule', projectKey: 'CLSD', status: 'In Progress', statusCategory: 'indeterminate', priority: 'High', issueType: 'Task', assignee: 'Maya Chen', dueDate: null, created: '2026-01-02T09:00:00.000Z', resolved: null, links: [] },
  { id: 'd-6', key: 'KTG-7', summary: 'Review delivery guardrails', projectKey: 'KTG', status: 'To Do', statusCategory: 'new', priority: 'Medium', issueType: 'Story', assignee: 'Jordan Lee', dueDate: null, created: '2026-01-03T09:00:00.000Z', resolved: null, links: [] },
  { id: 'd-7', key: 'CX-3', summary: 'Update service onboarding', projectKey: 'CX', status: 'Review', statusCategory: 'indeterminate', priority: 'Low', issueType: 'Task', assignee: null, dueDate: null, created: '2026-01-04T09:00:00.000Z', resolved: null, links: [] },
];
