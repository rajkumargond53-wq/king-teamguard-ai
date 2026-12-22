import { useState } from 'react';
import {
  CONFLUENCE_PREREQUISITES,
  evaluateRunsOnAtlassianEligibility,
} from './atlassian-native-adapter';
import { EXTERNAL_PREREQUISITES, GITHUB_LIMITS } from './github-adapter';
import { ConfluenceEvidencePanel } from './ConfluenceEvidencePanel';

/**
 * Read-only disclosure showing Atlassian-native connectivity, Runs on Atlassian eligibility
 * (evaluating GitHub egress separately), and the local GitHub boundary inside Release Evidence.
 * Lazy-mounted on open; plain text only (no `role="status"` collision).
 */
export function EnterpriseIntegrationStatus() {
  const [open, setOpen] = useState(false);
  const eligibility = evaluateRunsOnAtlassianEligibility();

  return (
    <details
      className="help"
      data-testid="enterprise-integration-status"
      open={open}
    >
      <summary onClick={(event) => { event.preventDefault(); setOpen((prev) => !prev); }}>Live enterprise integration (Jira and Confluence read-only · GitHub egress disabled)</summary>
      {open && (
        <>
          <p>
            <strong>Runs on Atlassian eligibility:</strong> Jira REST (<code>asUser()</code>, <code>read:jira-work</code>) is active with zero external egress. External GitHub egress (<code>api.github.com</code>) is kept <strong>disabled</strong> to preserve eligibility; prefer offline signed <code>king-release-evidence-1</code> CI artifacts.
          </p>
          <ul className="plain-list" data-testid="runs-on-atlassian-matrix">
            {eligibility.map((row) => (
              <li key={row.connector}>
                <b>{row.label}</b> — {row.runsOnAtlassianEligible ? 'Runs on Atlassian eligible' : 'Not eligible (external egress)'} · {row.activeToday ? 'active' : 'disabled'}. <small>{row.recommendation}</small>
              </li>
            ))}
          </ul>
          <ConfluenceEvidencePanel />
          <p>
            <strong>Confluence evidence status:</strong>
          </p>
          <ol className="plain-list">
            {CONFLUENCE_PREREQUISITES.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ol>
          <p>
            <strong>GitHub read-only adapter bounds:</strong> Status: <strong>Disabled — external egress not authorized.</strong> Simulated or fixture records are never labeled as live. Read-only <code>GET</code> only · {GITHUB_LIMITS.maxRequestsPerCheck} GETs/check · {Math.round(GITHUB_LIMITS.maxResponseBytes / 1024)} KiB/response · {Math.round(GITHUB_LIMITS.requestTimeoutMs / 1000)} s timeout · {GITHUB_LIMITS.maxCheckRuns} check runs · {GITHUB_LIMITS.maxDeployments} deployments · {GITHUB_LIMITS.maxEvidenceAgeHours} h max age · secret redaction.
          </p>
          <p><strong>External prerequisites required before enabling live GitHub checks:</strong></p>
          <ol className="plain-list">
            {EXTERNAL_PREREQUISITES.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ol>
        </>
      )}
    </details>
  );
}
