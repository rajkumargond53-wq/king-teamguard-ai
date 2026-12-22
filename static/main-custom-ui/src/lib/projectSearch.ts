import type { Project } from '../types';

/** Filter only the caller-visible projects already returned by Jira. */
export function filterProjects(projects: Project[], query: string): Project[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return projects;
  return projects.filter((project) => project.key.toLowerCase().includes(needle)
    || project.name.toLowerCase().includes(needle));
}

/** Merge paged project results without duplicating Jira project IDs or keys. */
export function mergeProjects(current: Project[], incoming: Project[]): Project[] {
  const seen = new Set(current.flatMap((project) => [`id:${project.id}`, `key:${project.key.toLowerCase()}`]));
  const merged = [...current];
  for (const project of incoming) {
    const id = project.id;
    const key = project.key.toLowerCase();
    if (seen.has(`id:${id}`) || seen.has(`key:${key}`)) continue;
    seen.add(`id:${id}`);
    seen.add(`key:${key}`);
    merged.push(project);
  }
  return merged;
}
