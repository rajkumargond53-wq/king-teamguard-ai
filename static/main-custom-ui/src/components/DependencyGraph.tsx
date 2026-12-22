import { useMemo } from 'react';
import type { JiraIssue } from '../types';
import { cropLayout, layoutDependencyGraph } from './graphLayout';

const NODE_LIMIT = 8;

/** Interactive map of the explicit "Blocks" links between issues on the current Jira page. */
export function DependencyGraph({ issues, onSelect }: { issues: JiraIssue[]; onSelect: (issue: JiraIssue) => void }) {
  const { nodes, layout } = useMemo(() => {
    const shown = issues.slice(0, NODE_LIMIT);
    const edges = shown.flatMap((issue) => issue.links
      .filter((link) => link.type.trim().toLocaleLowerCase('en-US') === 'blocks')
      .map((link) => link.direction === 'outward'
        ? { predecessor: issue.key, successor: link.issueKey }
        : { predecessor: link.issueKey, successor: issue.key }))
      // Jira reports a link on both of its issues, so keep the first copy only.
      .filter((edge, index, all) => all.findIndex((other) => other.predecessor === edge.predecessor && other.successor === edge.successor) === index);
    return { nodes: shown, layout: layoutDependencyGraph(shown.map((issue) => issue.key), edges) };
  }, [issues]);

  if (nodes.length === 0) return <div className="empty-inline">No issues are available for a dependency map yet.</div>;
  const crop = cropLayout(layout);
  return (
    <div className="graph-scroll" role="group" tabIndex={0} aria-label={`Issue dependency map with ${nodes.length} issues and ${layout.edges.length} linked relationships`}>
      <svg className="dependency-graph" style={{ width: crop.width }} viewBox={crop.viewBox}>
        <defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L8,4 L0,8 z" className="quant-arrowhead" /></marker></defs>
        {layout.edges.map((edge) => <path key={`${edge.predecessor}-${edge.successor}`} d={edge.path} className="quant-edge" fill="none" markerEnd="url(#arrow)" />)}
        {nodes.map((issue) => {
          const point = layout.nodes[issue.key];
          return (
            <g key={issue.key} className="graph-node" role="button" tabIndex={0} aria-label={`${issue.key}: ${issue.summary}`} onClick={() => onSelect(issue)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(issue); } }}>
              <title>{issue.key}: {issue.summary}</title>
              <rect x={point.x} y={point.y} width="128" height="56" rx="8" className="quant-node" />
              <text x={point.x + 10} y={point.y + 22} className="quant-key">{issue.key}</text>
              <text x={point.x + 10} y={point.y + 41} className="quant-summary">{issue.summary.slice(0, 16)}{issue.summary.length > 16 ? '…' : ''}</text>
            </g>
          );
        })}
      </svg>
      <p className="graph-caption">Showing up to {NODE_LIMIT} issues. Only explicit “Blocks” links on the current page are drawn.</p>
    </div>
  );
}
