import { describe, expect, it } from 'vitest';
import { filterProjects, mergeProjects } from './projectSearch';
import type { Project } from '../types';

const projects: Project[] = [
  { id: '1', key: 'KTG', name: 'King TeamGuard', projectTypeKey: 'software', avatarUrl: null },
  { id: '2', key: 'CX', name: 'Customer Experience', projectTypeKey: 'business', avatarUrl: null },
];

describe('visible project search', () => {
  it('matches project keys and names case-insensitively', () => {
    expect(filterProjects(projects, 'ktg').map((project) => project.key)).toEqual(['KTG']);
    expect(filterProjects(projects, 'cUsToMeR').map((project) => project.key)).toEqual(['CX']);
    expect(filterProjects(projects, '  ').map((project) => project.key)).toEqual(['KTG', 'CX']);
  });

  it('merges paginated results without repeating project IDs or keys', () => {
    const duplicateId = { ...projects[0], key: 'OTHER' };
    const duplicateKey = { ...projects[1], id: '3', name: 'Renamed Customer Experience' };
    const nextPage: Project[] = [duplicateId, duplicateKey, { id: '4', key: 'CLSD', name: 'Cloud Service Delivery', projectTypeKey: 'software', avatarUrl: null }];
    expect(mergeProjects(projects, nextPage).map((project) => project.key)).toEqual(['KTG', 'CX', 'CLSD']);
  });
});
