import { describe, expect, it } from 'vitest';
import { layoutDependencyGraph } from './graphLayout';

const edge = (predecessor: string, successor: string) => ({ predecessor, successor });
const timing = (issueKey: string, earliestStartDays: number, earliestFinishDays: number, critical = true) => ({ issueKey, earliestStartDays, earliestFinishDays, critical });

describe('dependency display layout', () => {
  it('places independent TGEXEC work in another lane without placing a box on the 2→4 edge', () => {
    const graph = layoutDependencyGraph(['TGEXEC-1', 'TGEXEC-2', 'TGEXEC-3', 'TGEXEC-4'], [edge('TGEXEC-1', 'TGEXEC-2'), edge('TGEXEC-2', 'TGEXEC-4')]);
    expect(graph.nodes['TGEXEC-3'].component).not.toBe(graph.nodes['TGEXEC-2'].component);
    expect(graph.nodes['TGEXEC-3'].y).toBeGreaterThan(graph.nodes['TGEXEC-2'].y);
    const connecting = graph.edges.find((item) => item.predecessor === 'TGEXEC-2')!;
    expect(connecting.path).not.toContain(String(graph.nodes['TGEXEC-3'].y + 28));
    expect(graph.edges).toHaveLength(2);
  });

  it('routes a long edge below unrelated nodes and keeps disconnected components separate', () => {
    const graph = layoutDependencyGraph(['A-1', 'A-2', 'A-3', 'B-1'], [edge('A-1', 'A-2'), edge('A-2', 'A-3'), edge('A-1', 'A-3')]);
    const long = graph.edges.find((item) => item.predecessor === 'A-1' && item.successor === 'A-3')!;
    const lane = Number(long.path.match(/L \d+ (\d+) L \d+ \1/)?.[1]);
    expect(lane).toBeGreaterThan(graph.nodes['A-2'].y + 56);
    expect(graph.nodes['B-1'].component).not.toBe(graph.nodes['A-1'].component);
    expect(graph.nodes['B-1'].y).toBeGreaterThan(lane);
  });

  it('supports branching, parallel critical paths and rejects a non-tight edge from critical highlighting', () => {
    const graph = layoutDependencyGraph(['A-1', 'A-2', 'A-3', 'A-4'], [edge('A-1', 'A-2'), edge('A-1', 'A-3'), edge('A-2', 'A-4'), edge('A-3', 'A-4'), edge('A-1', 'A-4')], [timing('A-1', 0, 1), timing('A-2', 1, 3), timing('A-3', 1, 3), timing('A-4', 3, 4)]);
    expect(graph.edges.filter((item) => item.critical)).toHaveLength(4);
    expect(graph.edges.find((item) => item.predecessor === 'A-1' && item.successor === 'A-4')?.critical).toBe(false);
    expect(graph.nodes['A-2'].y).not.toBe(graph.nodes['A-3'].y);
  });

  it('is deterministic and bounded by the caller-provided visible keys', () => {
    const keys = Array.from({ length: 50 }, (_, index) => `N-${index + 1}`);
    const dependencies = [edge('N-1', 'N-2'), edge('N-2', 'N-51')];
    const one = layoutDependencyGraph(keys, dependencies);
    expect(one).toEqual(layoutDependencyGraph([...keys], [...dependencies]));
    expect(Object.keys(one.nodes)).toHaveLength(50);
    expect(one.edges).toHaveLength(1);
    expect(one.width).toBeGreaterThanOrEqual(900);
  });
});
