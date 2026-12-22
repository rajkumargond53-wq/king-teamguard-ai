/**
 * Synthetic history for the Scenario Lab.
 *
 * Every issue, date and release here is invented by the generator below. It lets
 * a user see how the historical views work when a project has years of clean data.
 * It says nothing about how accurate TeamGuard is on real projects: the generator
 * and the models share assumptions, so scores on this data are a demonstration.
 */
import { mulberry32 } from '../quant/runtime/engine.js';
import { SCENARIO_PROJECT_KEY, scenario, scenarioIssues } from './release-crisis.js';

const DAY = 86_400_000;
const RELEASES = 24;
const ISSUES_PER_RELEASE = 8;
const iso = (time) => new Date(time).toISOString();
// Move a weekend moment to the Monday after it. The invented teams rest.
const working = (time) => { const day = new Date(time).getUTCDay(); return day === 6 ? time + 2 * DAY : day === 0 ? time + DAY : time; };
const addWeekdays = (time, days) => { let left = days; let now = working(time); while (left >= 1) { now = working(now + DAY); left -= 1; } return working(now + left * DAY); };
const step = (at, fromId, from, toId, to) => ({ at: iso(at), fromId, from, toId, to });

function build() {
  const random = mulberry32(20260302);
  const issues = []; const releases = [];
  let begin = Date.parse('2024-03-04T09:00:00.000Z'); let number = 101;
  for (let release = 1; release <= RELEASES; release += 1) {
    const id = `synthetic-version-${release}`; const keys = Array.from({ length: ISSUES_PER_RELEASE }, (_, index) => `${SCENARIO_PROJECT_KEY}-${number + index}`);
    const ends = [];
    keys.forEach((key, index) => {
      const created = begin - (3 + index % 3) * DAY; const estimateDays = [1, 2, 3, 5, 8][Math.floor(random() * 5)];
      // Two chains of three issues, then two independent issues.
      const before = index % 4 === 0 || index > 5 ? null : index - 1;
      // Real work tends to run late, and sometimes much later. The skew is invented.
      const actual = Math.max(0.2, estimateDays * Math.exp(0.25 + 0.45 * (random() + random() + random() - 1.5)));
      const startedAt = working(Math.max(begin + index * 0.5 * DAY, before === null ? 0 : ends[before] + 3 * 3_600_000));
      let finishedAt = addWeekdays(startedAt, actual);
      const statusEvents = [step(startedAt, '1', 'new', '2', 'indeterminate')];
      if (random() < 0.08) { // Reopened once, then finished again.
        statusEvents.push(step(finishedAt, '2', 'indeterminate', '3', 'done')); const again = addWeekdays(finishedAt, 1); statusEvents.push(step(again, '3', 'done', '2', 'indeterminate')); finishedAt = addWeekdays(again, 1);
      }
      statusEvents.push(step(finishedAt, '2', 'indeterminate', '3', 'done')); ends.push(finishedAt);
      const linkedAt = iso(created + 3_600_000);
      issues.push({ key, created: iso(created), category: 'done', estimateDays, statusEvents, historyComplete: true,
        blocks: [], blockedBy: before === null ? [] : [keys[before]], estimateEvents: [], versions: [id], versionEvents: [],
        linkEvents: before === null ? [] : [{ at: linkedAt, added: keys[before], removed: null }] });
    });
    const last = Math.max(...ends);
    releases.push({ id, name: `Synthetic release ${release}`, releaseDate: iso(last).slice(0, 10), released: true });
    number += ISSUES_PER_RELEASE; begin = working(begin + 28 * DAY);
  }
  return { issues, releases };
}

const past = build();
/** Invented starting dates for the scenario's own issues. */
const startedDaysAgo = { [`${SCENARIO_PROJECT_KEY}-3`]: 2, [`${SCENARIO_PROJECT_KEY}-4`]: 1, [`${SCENARIO_PROJECT_KEY}-6`]: 3 };
const now = Date.parse(scenario.capturedAt);
const current = scenarioIssues.map((issue) => {
  const finished = issue.statusCategory === 'done'; const started = startedDaysAgo[issue.key];
  const statusEvents = finished ? [step(now - 14 * DAY, '1', 'new', '2', 'indeterminate'), step(now - 12 * DAY, '2', 'indeterminate', '3', 'done')] : started ? [step(working(now - started * DAY), '1', 'new', '2', 'indeterminate')] : [];
  const linked = (direction) => issue.links.filter((link) => link.direction === direction).map((link) => link.issueKey);
  return { key: issue.key, created: iso(now - 28 * DAY), category: issue.statusCategory, estimateDays: issue.estimateSeconds / 28_800, statusEvents, historyComplete: true,
    blocks: linked('outward'), blockedBy: linked('inward'), estimateEvents: [], versions: [], versionEvents: [], linkEvents: [] };
});

export const scenarioHistory = { issues: [...past.issues, ...current], releases: past.releases };
