/** Display geometry only. The quantitative engine always analyzes the full graph. */
export interface DisplayEdge { predecessor: string; successor: string }
export interface DisplayTiming { issueKey: string; earliestStartDays: number; earliestFinishDays: number; critical: boolean }
export interface DisplayNode { x: number; y: number; component: number; rank: number }
export interface RoutedEdge extends DisplayEdge { path: string; critical: boolean }
export interface GraphLayout { nodes: Record<string, DisplayNode>; edges: RoutedEdge[]; width: number; height: number }

const NODE_WIDTH = 128;
const NODE_HEIGHT = 56;
const COLUMN_STEP = 200;
const ROW_STEP = 100;
const EPSILON = 1e-9;

/** Weak components keep independent work in separate lanes. Ranks follow the supplied DAG order. */
export function layoutDependencyGraph(keys: string[], dependencies: DisplayEdge[], timings: DisplayTiming[] = []): GraphLayout {
  const visible = new Set(keys);
  const edges = dependencies.filter((edge) => visible.has(edge.predecessor) && visible.has(edge.successor) && edge.predecessor !== edge.successor);
  const neighbors = new Map(keys.map((key) => [key, [] as string[]]));
  for (const edge of edges) { neighbors.get(edge.predecessor)!.push(edge.successor); neighbors.get(edge.successor)!.push(edge.predecessor); }
  const seen = new Set<string>();
  const components: string[][] = [];
  for (const key of keys) {
    if (seen.has(key)) continue;
    const component: string[] = []; const pending = [key]; seen.add(key);
    while (pending.length) {
      const next = pending.shift()!; component.push(next);
      for (const neighbor of neighbors.get(next) ?? []) if (!seen.has(neighbor)) { seen.add(neighbor); pending.push(neighbor); }
    }
    components.push(component.sort((a, b) => keys.indexOf(a) - keys.indexOf(b)));
  }
  const nodes: Record<string, DisplayNode> = {};
  const routed: RoutedEdge[] = [];
  const timing = new Map(timings.map((item) => [item.issueKey, item]));
  let top = 52; let maxRank = 0;
  components.forEach((component, componentIndex) => {
    const member = new Set(component);
    const componentEdges = edges.filter((edge) => member.has(edge.predecessor));
    const rank = new Map(component.map((key) => [key, 0]));
    // A cyclic or incomplete display cannot trap layout in a recursive walk.
    for (const key of component) for (const edge of componentEdges) if (edge.predecessor === key) rank.set(edge.successor, Math.max(rank.get(edge.successor) ?? 0, (rank.get(key) ?? 0) + 1));
    const rows = new Map<number, number>();
    for (const key of component) {
      const column = Math.min(component.length - 1, rank.get(key) ?? 0);
      const row = rows.get(column) ?? 0; rows.set(column, row + 1);
      nodes[key] = { x: 90 + column * COLUMN_STEP, y: top + row * ROW_STEP, component: componentIndex, rank: column };
      maxRank = Math.max(maxRank, column);
    }
    const boxBottom = top + Math.max(1, ...rows.values()) * ROW_STEP;
    let longEdge = 0;
    for (const edge of componentEdges) {
      const source = nodes[edge.predecessor]; const target = nodes[edge.successor];
      const sx = source.x + NODE_WIDTH; const sy = source.y + NODE_HEIGHT / 2;
      const tx = target.x; const ty = target.y + NODE_HEIGHT / 2;
      let path: string;
      if (target.rank === source.rank + 1) {
        const middle = (sx + tx) / 2;
        path = sy === ty ? `M ${sx} ${sy} L ${tx} ${ty}` : `M ${sx} ${sy} L ${middle} ${sy} L ${middle} ${ty} L ${tx} ${ty}`;
      } else {
        // Long edges travel below their component, outside unrelated node boxes.
        const lane = boxBottom + 24 + longEdge * 8; longEdge += 1;
        path = `M ${sx} ${sy} L ${sx + 24} ${sy} L ${sx + 24} ${lane} L ${tx - 24} ${lane} L ${tx - 24} ${ty} L ${tx} ${ty}`;
      }
      const from = timing.get(edge.predecessor); const to = timing.get(edge.successor);
      routed.push({ ...edge, path, critical: Boolean(from?.critical && to?.critical && Math.abs(from.earliestFinishDays - to.earliestStartDays) <= EPSILON) });
    }
    top = boxBottom + 36 + longEdge * 8;
  });
  return { nodes, edges: routed, width: Math.max(900, 180 + maxRank * COLUMN_STEP + NODE_WIDTH), height: Math.max(135, top + 16) };
}

/** Crop unused lanes around the nodes. Geometry inside the crop is unchanged. */
export function cropLayout(layout: GraphLayout): { width: number; height: number; viewBox: string } {
  const points = Object.values(layout.nodes);
  if (!points.length) return { width: layout.width, height: layout.height, viewBox: `0 0 ${layout.width} ${layout.height}` };
  const left = Math.min(...points.map((point) => point.x)) - 12;
  const top = Math.min(...points.map((point) => point.y)) - 12;
  const right = Math.max(...points.map((point) => point.x)) + NODE_WIDTH + 12;
  // Edges that skip a rank travel in a lane below the nodes, so keep that lane.
  const hasLane = layout.edges.some((edge) => layout.nodes[edge.successor].rank !== layout.nodes[edge.predecessor].rank + 1);
  const bottom = hasLane ? layout.height : Math.max(...points.map((point) => point.y)) + NODE_HEIGHT + 12;
  return { width: right - left, height: bottom - top, viewBox: `${left} ${top} ${right - left} ${bottom - top}` };
}
