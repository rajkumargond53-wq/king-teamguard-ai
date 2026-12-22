/** Writes the synthetic sample passports. Everything in them is made up. */
import { writeFileSync } from 'node:fs';
import { alterPassport } from '../../src/passport/attacks';
import { buildPassport } from '../../src/passport/build';
import { makePassport } from '../../static/main-custom-ui/src/test-support/passport-fixture';

const out = process.argv[2];
const { passport, inputs } = await makePassport();
const write = (name: string, value: unknown) => writeFileSync(`${out}/${name}`, `${JSON.stringify(value, null, 2)}\n`);
write('passport-valid.json', passport);
write('passport-tampered-receipt.json', alterPassport(passport, 'math-input')!.passport);
write('passport-tampered-audit.json', alterPassport(passport, 'audit-event')!.passport);
write('passport-edited-without-resealing.json', alterPassport(passport, 'inflated-probability', false)!.passport);
write('passport-incomplete.json', buildPassport({ ...inputs, audit: null }));

// Decision intelligence: a run over the same graph as the receipt, and a copy whose stored recommendation was changed.
import { attachIntelligence } from '../../src/passport/build';
import { alterIntelligence } from '../../src/passport/intelligence-attacks';
import { intelligenceInputFromReceipt } from '../../src/passport/intelligence-input';
import { runIntelligence } from '../../src/quant/intelligence';
const keys = (passport.sections.mathematics as any).receipt.normalizedInput.issueKeys as string[];
const input = intelligenceInputFromReceipt((passport.sections.mathematics as any).receipt, {
  target: 0.8, optionalKeys: [], maxSetSize: 2,
  candidates: [{ kind: 'reduce-duration', issueKey: keys[0], days: 2, rationale: 'Sample change.' }, { kind: 'adjust-deadline', businessDays: 3, rationale: 'Sample change.' }],
});
const result = await runIntelligence(input);
const withIntelligence = attachIntelligence(passport, input, result);
write('passport-intelligence.json', withIntelligence);
write('passport-intelligence-tampered.json', alterIntelligence(withIntelligence, 'intelligence-decision')!.passport);
