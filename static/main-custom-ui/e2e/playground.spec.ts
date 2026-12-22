import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { open, searched, start, tab } from '../capture/pages';
import { measureContrast } from './contrast';

const editor = (page: Page) => page.getByRole('textbox', { name: 'Policy text' });
const results = (page: Page) => page.getByRole('region', { name: /tested plans? may be put forward under this draft/ });
const counts = (page: Page) => results(page).locator('.kdpl-counts [data-result]').evaluateAll((nodes) => Object.fromEntries(nodes.map((node) => [(node as HTMLElement).dataset.result, Number(node.querySelector('dd')!.textContent)])));
const choose = (page: Page, name: string) => page.getByRole('combobox', { name: 'Template' }).selectOption({ label: name });
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
test('a valid policy runs on real results: 92.9% withheld, 86.7% eligible', async ({ page }) => {
  await start(page); await searched(page); await press(page, 'Validate'); await expect(page.locator('#kdpl-state')).toHaveText('Valid. 3 rules read.'); await expect(results(page)).toHaveCount(0);
  await press(page, 'Evaluate'); const shown = results(page); await expect(shown).toBeVisible();
  await expect(shown.getByRole('region', { name: 'Withheld plan' })).toContainText('Chance of 92.9%'); const eligible = shown.getByRole('region', { name: 'Eligible plan' });
  await expect(eligible).toContainText('Chance of 86.7%'); await expect(eligible).toContainText('Two people other than the proposer must approve it.');
  const row = shown.getByRole('row', { name: /Every overlap has a recorded reason/ }); await expect(row).toContainText('Not met'); await expect(shown.getByRole('row', { name: /The plan is likely to meet its date/ })).toContainText('Met');
  const total = await counts(page); expect(total.SATISFIED).toBeGreaterThan(0); expect(total.VIOLATED).toBeGreaterThan(0); expect([total.UNKNOWN, total.CONFLICT]).toEqual([0, 0]);
  await expect(shown).toContainText('This page cannot approve or carry out anything.'); await expect(shown).toContainText('This draft would not withhold it.'); await expect(page.locator('.kdpl')).not.toContainText(/Propose for approval/);
  // Another limit gives another result, so nothing is written down in advance.
  const text = await editor(page).inputValue(); await editor(page).fill(text.replace('>= 80%', '>= 86.8%')); await expect(results(page)).toHaveCount(0); await press(page, 'Evaluate');
  await expect(results(page).getByRole('region', { name: 'Withheld plan' })).toHaveCount(2); await expect(results(page)).toContainText('This draft would withhold it.');
  // The recommendation in Release Rescue is untouched by the draft.
  await tab(page, 'Release Rescue'); await expect(page.locator('.policy-check').getByRole('region', { name: 'Eligible plan' })).toContainText('Chance of 86.7%');
});

test('missing evidence gives UNKNOWN, and contradicting rules give CONFLICT', async ({ page }) => {
  await start(page); await searched(page); await choose(page, 'Cost limit without cost evidence'); await press(page, 'Evaluate');
  let total = await counts(page); expect(total.UNKNOWN).toBeGreaterThan(0); expect([total.SATISFIED, total.VIOLATED, total.CONFLICT]).toEqual([0, 0, 0]); await expect(results(page).getByRole('heading', { level: 2 })).toContainText(/^0 of/); await expect(results(page).getByRole('row', { name: /within the budget/ })).toContainText('No evidence');
  await choose(page, 'Two rules that contradict each other'); await expect(results(page)).toHaveCount(0); await press(page, 'Evaluate');
  total = await counts(page); expect(total.CONFLICT).toBeGreaterThan(0); expect(total.SATISFIED).toBe(0); await expect(results(page)).toContainText('1 contradiction between rules'); await expect(results(page).getByRole('heading', { level: 2 })).toContainText(/^0 of/);
});

test('mistakes and a bypass are refused at their exact place, and nothing is evaluated', async ({ page }) => {
  await start(page); await searched(page); await choose(page, 'Text with mistakes'); await press(page, 'Evaluate'); await expect(results(page)).toHaveCount(0); const list = page.getByRole('list', { name: 'Problems in the policy text' });
  await expect(list.getByRole('listitem')).toHaveCount(2); await expect(page.locator('#kdpl-state')).toContainText('Not valid. 2 problems found'); await expect(editor(page)).toHaveAttribute('aria-invalid', 'true');
  await list.getByRole('button').first().click(); expect(await editor(page).evaluate((node: HTMLTextAreaElement) => node.value.slice(node.selectionStart, node.selectionEnd))).toBe('=>'); await expect(editor(page)).toBeFocused();
  await choose(page, 'Attempt to bypass a built-in rule'); await press(page, 'Evaluate'); await expect(list).toContainText('A policy can only add requirements.'); await expect(list).toContainText('KDPL401'); await expect(results(page)).toHaveCount(0);
  // With the first attempt removed, the two others are found.
  await editor(page).fill((await editor(page).inputValue()).replace('disable king.overlap-confirmed', '')); await press(page, 'Evaluate'); await expect(list).toContainText('KDPL402'); await expect(list).toContainText('KDPL403'); await expect(results(page)).toHaveCount(0);
});

test('export and import keep the text, and a bad file changes nothing', async ({ page }) => {
  await start(page); await open(page, 'Decision Lab'); await tab(page, 'Policy Playground');
  await expect(page.getByRole('button', { name: 'Evaluate', exact: true })).toBeDisabled(); await expect(page.getByText('There are no tested plans yet.')).toBeVisible();
  const text = await editor(page).inputValue(); const [file] = await Promise.all([page.waitForEvent('download'), press(page, 'Export')]); expect(file.suggestedFilename()).toBe('release.guardrails.kdpl'); expect(readFileSync((await file.path())!, 'utf8')).toBe(text);
  const load = (name: string, body: string | Buffer) => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(body as string) });
  for (const [name, body, reason] of [['a.txt', text, 'ending .kdpl'], ['a.kdpl', 'x'.repeat(60_000), 'too large'], ['a.kdpl', Buffer.from([0xff, 0xfe, 0x00]), 'not UTF-8'], ['a.kdpl', text.replace('require', 'run'), 'Line 7, column']] as const) { await load(name, body); await expect(page.getByText(reason).last()).toBeVisible(); await expect(editor(page)).toHaveValue(text); }
  const other = text.replace('release.guardrails', 'team.other').replaceAll('\n', '\r\n'); await load('b.kdpl', other); await expect(editor(page)).toHaveValue(other.replaceAll('\r\n', '\n'));
  await press(page, 'Undo replacement'); await expect(editor(page)).toHaveValue(text); await editor(page).fill('kdpl'); await press(page, 'Export'); await expect(page.getByText('Policy not exported')).toBeVisible(); await press(page, 'Reset example'); await expect(editor(page)).toHaveValue(text);
  // The draft outlives a change of page, and is never stored.
  await editor(page).fill(`${text}# mine`); await tab(page, 'What-if'); await tab(page, 'Policy Playground'); await expect(editor(page)).toHaveValue(`${text}# mine`);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('kdpl'); await page.reload(); await open(page, 'Decision Lab'); await tab(page, 'Policy Playground'); await expect(editor(page)).toHaveValue(text);
});

test('the coloured text lies exactly under the typed text, and Tab leaves the field', async ({ page }) => {
  await start(page); await open(page, 'Decision Lab'); await tab(page, 'Policy Playground'); await editor(page).fill(`${await editor(page).inputValue()}\n# ${'long '.repeat(60)}\n\n`);
  const size = await page.locator('.kdpl-text').evaluate((node) => { const [pre, field] = [node.querySelector('pre')!, node.querySelector('textarea')!]; const style = (item: Element) => { const { fontFamily, fontSize, lineHeight, paddingLeft, paddingTop, letterSpacing } = getComputedStyle(item); return [fontFamily, fontSize, lineHeight, paddingLeft, paddingTop, letterSpacing]; }; return { same: JSON.stringify(style(pre)) === JSON.stringify(style(field)), wide: field.scrollWidth - field.clientWidth, tall: field.scrollHeight - field.clientHeight, cut: pre.scrollHeight - pre.clientHeight, apart: Math.round(Math.abs(pre.getBoundingClientRect().height - field.getBoundingClientRect().height)), text: pre.textContent === `${field.value}\n`, lines: document.querySelectorAll('.kdpl-lines span').length === field.value.split('\n').length }; });
  expect(size).toEqual({ same: true, wide: 0, tall: 0, cut: 0, apart: 0, text: true, lines: true });
  await editor(page).focus(); await page.keyboard.press('Tab'); await expect(page.getByRole('button', { name: 'Validate', exact: true })).toBeFocused();
});

test('is readable in every theme and fits a phone', async ({ page }) => {
  test.setTimeout(120_000); await start(page); await searched(page); const settings = page.getByRole('dialog', { name: 'Settings' });
  const expand = async () => { for (const name of ['Parsed policy', 'Language reference']) { const part = page.locator('details', { has: page.locator('summary', { hasText: new RegExp(`^${name}$`) }) }); if (await part.count() && !await part.evaluate((node: HTMLDetailsElement) => node.open)) await part.locator('summary').click(); } };
  const read = async (theme: string) => { for (const name of ['Two rules that contradict each other', 'Text with mistakes']) { await choose(page, name); await press(page, 'Evaluate'); await expect(page.locator('#kdpl-state')).toContainText(/alid/); await expand(); await page.mouse.move(700, 5); expect((await measureContrast(page)).findings, `${theme}, ${name}`).toEqual([]); } };
  for (const theme of ['Match Jira Theme', 'System Auto', 'Professional Light', 'Obsidian Dark', 'Midnight Navy', 'High Contrast']) {
    await open(page, 'Settings'); await settings.getByRole('radio', { name: theme, exact: true }).check(); await settings.getByRole('group', { name: 'Motion' }).getByRole('radio', { name: 'Off', exact: true }).check(); await page.keyboard.press('Escape'); await read(theme);
  }
  await choose(page, 'Release guardrails'); await press(page, 'Evaluate'); await expect(results(page)).toBeVisible(); await expand();
  for (const width of [1280, 768, 390, 320]) { await page.setViewportSize({ width, height: 800 }); expect(await page.evaluate(() => { const pane = document.querySelector('.workspace-scroll')!; return Math.max(document.documentElement.scrollWidth - innerWidth, pane.scrollWidth - pane.clientWidth); }), String(width)).toBeLessThanOrEqual(0); }
});
