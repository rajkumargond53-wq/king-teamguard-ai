/**
 * Second reading of KDPL, for tests only. The app never imports it.
 *
 * It imports nothing from the language or the symbolic core, and it works another way on
 * purpose. The shipped parser descends from the top and builds a tree that the core walks.
 * This one splits the text with one pattern, reorders each condition with the shunting-yard
 * method, and answers it on a stack, straight from the words. Its fact names, units and
 * truth tables are written out again by hand from the documented grammar.
 */
type Facts = Record<string, any>;
const NAMES: Record<string, string> = {
  'chance.plan': 'chanceOnPlanDate', 'chance.original': 'chanceOnOriginalDate', 'deadline.move': 'deadlineMoveDays', 'overlap.unconfirmed': 'unconfirmedOverlaps', 'changes.count': 'changeCount', 'capacity.extra': 'overtimeDays', 'cost.total': 'cost',
  'scope.authorized': 'scopeAuthorized', 'scope.mandatory-kept': 'mandatoryScopeKept', 'model.feasible': 'withinEngineLimits', 'evidence.complete': 'evidenceComplete', 'evidence.live': 'evidenceIsLive', 'evidence.age': 'evidenceAgeHours', 'receipt.verified': 'receiptVerified', 'approvals.recorded': 'approvalsRecorded', 'approvals.by-proposer': 'proposerApproved',
};
const words = (text: string): string[] => text.replace(/("(?:\\.|[^"\\])*")|#.*/g, '$1').match(/"(?:\\.|[^"\\])*"|[A-Za-z][\w.-]*|\d+(?:\.\d+)?(?:\.\d+)?|>=|<=|[<>=%(){}]/g) ?? [];
// Rows and columns: yes, no, missing, sources that disagree.
const AND: Record<string, string> = { YY: 'Y', YN: 'N', NY: 'N', NN: 'N', YM: 'M', MY: 'M', NM: 'N', MN: 'N', MM: 'M', YD: 'D', DY: 'D', ND: 'N', DN: 'N', MD: 'D', DM: 'D', DD: 'D' };
const FLIP: Record<string, string> = { Y: 'N', N: 'Y', M: 'M', D: 'D' };
const or = (a: string, b: string) => FLIP[AND[FLIP[a] + FLIP[b]]];
const RANK: Record<string, number> = { or: 1, and: 2, not: 3 };

/** One comparison. The share is compared as hundredths, so no percentage is divided. */
function answer(fact: string, op: string, limit: string, percent: boolean, facts: Facts): string {
  const seen = facts[NAMES[fact]]; if (seen === null || seen === undefined) return 'M'; if (typeof seen === 'object') return 'D';
  if (op === 'is') return seen === (limit === 'yes') ? 'Y' : 'N';
  const left = percent ? Math.round((seen as number) * 1e8) : seen as number; const right = percent ? Math.round(Number(limit) * 1e6) : Number(limit);
  return (op === '>=' ? left >= right : op === '<=' ? left <= right : op === '>' ? left > right : op === '<' ? left < right : left === right) ? 'Y' : 'N';
}
/** Reads a condition from `at`, and answers it. Stops at the first word that no condition holds. */
function solve(text: string[], at: number, facts: Facts): { value: string; at: number; named: string[] } {
  const values: string[] = []; const waiting: string[] = []; const named: string[] = [];
  const apply = () => { const op = waiting.pop()!; const b = values.pop()!; values.push(op === 'not' ? FLIP[b] : op === 'and' ? AND[values.pop()! + b] : or(values.pop()!, b)); };
  for (; at < text.length; at++) {
    const word = text[at];
    if (word === '(' || word === 'not') waiting.push(word);
    else if (word === ')') { while (waiting.at(-1) !== '(') apply(); waiting.pop(); }
    else if (word === 'and' || word === 'or') { while (waiting.length && waiting.at(-1) !== '(' && RANK[waiting.at(-1)!] >= RANK[word]) apply(); waiting.push(word); }
    else if (NAMES[word]) { const unit = text[at + 3]; values.push(answer(word, text[at + 1], text[at + 2], unit === '%', facts)); named.push(NAMES[word]); at += ['%', 'hours', 'hour', 'days', 'day'].includes(unit) ? 3 : 2; }
    else break;
  }
  while (waiting.length) apply();
  return { value: values[0], at, named };
}
const RESULT: Record<string, string> = { Y: 'SATISFIED', N: 'VIOLATED', M: 'UNKNOWN', D: 'CONFLICT' };
/** The result of every rule in the text, by identifier. Null means that it does not apply. */
export function referenceRun(source: string, facts: Facts): Record<string, { kind: string; outcome: string | null }> {
  const text = words(source); const results: Record<string, { kind: string; outcome: string | null }> = {};
  for (let at = 0; at < text.length; at++) {
    if (text[at] !== 'require') continue;
    let head = at; while (text[head] !== '{') head -= 1; const [kind, id] = [text[head - 3], text[head - 2]];
    const when = text.indexOf('when', head); const gate = when > 0 && when < at ? solve(text, when + 1, facts).value : 'Y'; const need = solve(text, at + 1, facts);
    const states = need.named.map((name) => facts[name] === null || facts[name] === undefined ? 'M' : typeof facts[name] === 'object' ? 'D' : 'Y');
    results[id] = { kind, outcome: gate === 'N' ? null : gate !== 'Y' ? RESULT[gate] : states.includes('D') ? 'CONFLICT' : states.includes('M') ? 'UNKNOWN' : RESULT[need.value] };
  }
  return results;
}

export const FACT_NAMES = NAMES;
