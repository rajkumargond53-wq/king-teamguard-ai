import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { analyzeDecisionAssurance } from '../../../../src/quant/decision-assurance';
import { createDecisionCertificate } from '../../../../src/quant/decision-certificate';
import type { IntelligenceInput } from '../../../../src/quant/intel-kernel';
import fixtures from '../quant/fixtures/intelligence-1.0.0.json';
import { DecisionAssuranceEvidence } from './DecisionAssuranceEvidence';
afterEach(cleanup);

async function evidence() {
  const input = structuredClone(fixtures.cases[0].input) as IntelligenceInput;
  const result = await analyzeDecisionAssurance(input);
  if (result.state !== 'complete') throw new Error('The portable evidence fixture must be complete.');
  return { input, result, certificate: await createDecisionCertificate(input, result) };
}

describe('portable decision challenge evidence controls', () => {
  it('verifies a real certificate, clears prior success after edits and rejects modified evidence', async () => {
    const { input, result, certificate } = await evidence();
    render(<DecisionAssuranceEvidence input={input} result={result} />);
    fireEvent.click(screen.getByText('Download or verify challenge evidence'));
    const field = screen.getByRole('textbox', { name: 'External challenge evidence JSON' });
    fireEvent.change(field, { target: { value: JSON.stringify(certificate) } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify imported challenge evidence' }));
    expect(await screen.findByText(/Imported evidence verified/)).toBeInTheDocument();
    fireEvent.change(field, { target: { value: '{malformed' } });
    expect(screen.queryByText(/Imported evidence verified/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Verify imported challenge evidence' }));
    expect(await screen.findByText(/Imported evidence invalid/)).toBeInTheDocument();
    expect(screen.getByText(/cannot establish current execution authorization/)).toBeInTheDocument();
  });
  it('prevents exporting an incomplete challenge', async () => {
    const { input, result } = await evidence();
    render(<DecisionAssuranceEvidence input={input} result={{ ...result, state: 'partial', recommendedId: null }} />);
    fireEvent.click(screen.getByText('Download or verify challenge evidence'));
    expect(screen.getByRole('button', { name: 'Download current challenge evidence' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Verify imported challenge evidence' })).toBeDisabled();
  });
});
