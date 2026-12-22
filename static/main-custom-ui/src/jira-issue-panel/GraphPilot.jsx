import React, { useEffect, useRef, useState } from 'react';

/** The issue key selects evidence only. The resolver independently authorizes its user and project. */
/** @param {{issueKeys?: string[]}} props */
export default function GraphPilot({ issueKeys = [] }) {
  const [result, setResult] = useState(null);
  const generation = useRef(0);
  const [selectedKey, setSelectedKey] = useState('');
  useEffect(() => () => { generation.current++; }, []);
  const read = async () => {
    const current = ++generation.current;
    setResult({ loading: true });
    try {
      const { invoke, view } = await import('@forge/bridge');
      const context = await view.getContext();
      const issueKey = selectedKey || context.extension?.issue?.key;
      const response = await invoke('readTeamworkGraphPilot', { issueKey });
      if (current === generation.current) setResult(response);
    } catch {
      if (current === generation.current) setResult({ ok: false, error: { code: 'GRAPH_READ_UNAVAILABLE', message: 'The Graph evidence could not be verified.' } });
    }
  };
  return <details><summary>Teamwork Graph membership pilot</summary>
    <p>On-demand verification of this issue's project membership using your Jira access.</p>
    {issueKeys.length > 0 && <label>Visible sandbox issue <select value={selectedKey} onChange={event => { generation.current++; setSelectedKey(event.target.value); setResult(null); }}><option value="">Select an issue</option>{issueKeys.map(key => <option key={key} value={key}>{key}</option>)}</select></label>}
    <button type="button" onClick={read} disabled={result?.loading}>Verify Graph membership</button>
    <div role="status">{result?.loading ? 'Reading authorized Graph evidence…' : result?.ok
      ? `${result.data.issueKey} belongs to ${result.data.projectKey}. Source: Teamwork Graph. Read at ${result.data.fetchedAt}.`
      : result?.error ? `${result.error.code}: ${result.error.message}` : ''}</div>
  </details>;
}
