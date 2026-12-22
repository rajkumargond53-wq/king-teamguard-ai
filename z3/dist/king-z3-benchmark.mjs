import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import v8 from "node:v8";
import vm from "node:vm";
import { init } from "z3-solver";
import { Worker } from "node:worker_threads";
// ../../src/quant/interpretation.ts
/** 0.07 becomes 7, not 7.000000000000001. */
const percentFromShare = (share) => Number((share * 100).toPrecision(15));
/**
* A limit with every digit that a person typed: at least one decimal, at most four.
* Rounding 80.05% to 80.1% would make a plan at 80.1% look like an exact match.
*/
const percentText = (share) => {
	const value = percentFromShare(share);
	const short = value.toFixed(1);
	return `${Number(short) === value ? short : Number(value.toFixed(4))}%`;
};
// ../../src/quant/symbolic.ts
/**
* KING symbolic policy core.
*
* Policies are data. Each rule compares named facts with fixed limits, and this
* file says whether a tested plan satisfies every rule. It calculates no chance
* and changes no simulated figure: the mathematics stays in the engine.
*
* Three properties matter most:
*
* 1. Rules only add requirements. No rule can waive another one, so a user policy
*    cannot weaken the mandatory rules. They are added here, not by the caller.
* 2. A missing fact is UNKNOWN. UNKNOWN never counts as satisfied.
* 3. Everything is bounded. Conditions are plain data with a fixed vocabulary.
*    No text is ever run as code.
*
* This is not a theorem prover. The conflict check covers exactly the conditions
* below, where every comparison sets one fact against one constant.
*
* It has no Node dependency, because the page uses the same code as the server.
*/
const POLICY_SCHEMA = "king-policy.1.0.0";
const LIMITS = {
	policies: 4,
	rules: 64,
	depth: 4,
	nodes: 32,
	children: 8,
	text: 200,
	magnitude: 1e9,
	/** Value combinations tried in one conflict question. */ cases: 2e4,
	/** Rule evaluations spent on all conflict questions together. */ steps: 4e5
};
/** Every fact a rule may name. A fact outside this list does not exist. */
const FACTS$1 = {
	chanceOnPlanDate: {
		label: "chance of meeting the plan’s date",
		kind: "share"
	},
	chanceOnOriginalDate: {
		label: "chance of meeting the original date",
		kind: "share"
	},
	deadlineMoveDays: {
		label: "business days the deadline moves",
		kind: "days",
		whole: true
	},
	unconfirmedOverlaps: {
		label: "overlaps without a recorded reason",
		kind: "count",
		whole: true
	},
	changeCount: {
		label: "changes made together",
		kind: "count",
		whole: true
	},
	overtimeDays: {
		label: "extra capacity days",
		kind: "days"
	},
	cost: {
		label: "cost",
		kind: "money"
	},
	scopeAuthorized: {
		label: "every issue in the change is in the evidence this user may read",
		kind: "flag"
	},
	mandatoryScopeKept: {
		label: "only work marked optional is deferred",
		kind: "flag"
	},
	withinEngineLimits: {
		label: "the change passed the engine’s feasibility checks",
		kind: "flag"
	},
	evidenceComplete: {
		label: "all requested evidence was read",
		kind: "flag"
	},
	evidenceIsLive: {
		label: "the evidence comes from Jira",
		kind: "flag"
	},
	evidenceAgeHours: {
		label: "age of the evidence",
		kind: "hours"
	},
	receiptVerified: {
		label: "the receipt was verified",
		kind: "flag"
	},
	approvalsRecorded: {
		label: "approvals recorded",
		kind: "count",
		whole: true
	},
	proposerApproved: {
		label: "the proposer approved their own plan",
		kind: "flag"
	}
};
const specOf = (fact) => FACTS$1[fact];
const atom = (fact, op, value) => ({
	op,
	fact,
	value
});
const is = (fact, value) => ({
	op: "eq",
	fact,
	value
});
/** Always in force. A caller can neither leave these out nor change them. */
const MANDATORY_POLICY = {
	schemaVersion: POLICY_SCHEMA,
	id: "king.mandatory",
	version: "1.0.0",
	provenance: {
		source: "built-in",
		description: "Security, evidence and approval rules that ship with TeamGuard."
	},
	rules: [
		{
			id: "king.scope-authorized",
			title: "The change stays inside the authorized scope",
			stage: "eligibility",
			priority: 900,
			require: is("scopeAuthorized", true),
			evidence: ["scopeAuthorized"],
			failure: "The change names work outside the evidence this user may read."
		},
		{
			id: "king.evidence-complete",
			title: "The evidence is complete",
			stage: "eligibility",
			priority: 800,
			require: is("evidenceComplete", true),
			evidence: ["evidenceComplete"],
			failure: "Only part of the requested evidence was read."
		},
		{
			id: "king.evidence-fresh",
			title: "Jira evidence is recent",
			stage: "eligibility",
			priority: 790,
			when: is("evidenceIsLive", true),
			require: atom("evidenceAgeHours", "lte", 24),
			evidence: ["evidenceAgeHours"],
			failure: "The Jira evidence is too old. Run the search again."
		},
		{
			id: "king.engine-limits",
			title: "The change is feasible in the model",
			stage: "eligibility",
			priority: 700,
			require: is("withinEngineLimits", true),
			evidence: ["withinEngineLimits"],
			failure: "The engine refused this change."
		},
		{
			id: "king.overlap-confirmed",
			title: "Every overlap has a recorded reason",
			stage: "eligibility",
			priority: 690,
			require: atom("unconfirmedOverlaps", "lte", 0),
			evidence: ["unconfirmedOverlaps"],
			failure: "No person has recorded why the linked work can overlap."
		},
		{
			id: "king.original-date-shown",
			title: "A moved deadline also shows the original date",
			stage: "eligibility",
			priority: 600,
			when: atom("deadlineMoveDays", "gt", 0),
			require: atom("chanceOnOriginalDate", "gte", 0),
			evidence: ["chanceOnOriginalDate"],
			failure: "The chance of meeting the original date is missing."
		},
		{
			id: "king.approval-independent",
			title: "The proposer does not approve their own plan",
			stage: "authorization",
			priority: 500,
			require: is("proposerApproved", false),
			evidence: ["proposerApproved"],
			failure: "The person who proposed a plan cannot approve it."
		},
		{
			id: "king.approval-human",
			title: "A person approves the plan",
			stage: "authorization",
			priority: 490,
			require: atom("approvalsRecorded", "gte", 1),
			evidence: ["approvalsRecorded"],
			failure: "No person has approved this plan."
		}
	]
};
const ID = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){0,7}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var Refused = class extends Error {
	code;
	at;
	constructor(code, at, message) {
		super(message);
		this.code = code;
		this.at = at;
	}
};
/** Unknown fields are refused, so a misspelled limit is never ignored in silence. */
function fields(value, at, names, optional = []) {
	if (!isObject(value)) throw new Refused("malformed", at, "An object is expected here.");
	if (Object.keys(value).find((key) => !names.includes(key) && !optional.includes(key)) !== void 0) throw new Refused("unsupported", at, "This object has a field that the policy language does not support.");
	if (names.some((name) => !Object.hasOwn(value, name))) throw new Refused("malformed", at, `These fields are required: ${names.join(", ")}.`);
	return value;
}
function text(value, at) {
	if (typeof value !== "string" || !value.trim() || value.length > LIMITS.text || /[\u0000-\u001f\u007f]/.test(value)) throw new Refused("malformed", at, `One line of text with at most ${LIMITS.text} characters is expected here.`);
	return value;
}
function factName(value, at) {
	if (typeof value !== "string" || !Object.hasOwn(FACTS$1, value)) throw new Refused("unsupported", at, "This fact is not part of the policy language.");
	return value;
}
/** Copies a condition field by field. The depth limit also stops circular objects. */
function readCondition(value, at, depth, size) {
	if (depth > LIMITS.depth || ++size.nodes > LIMITS.nodes) throw new Refused("too-large", at, `A condition may have ${LIMITS.depth} levels and ${LIMITS.nodes} parts.`);
	const op = isObject(value) ? value.op : void 0;
	if (op === "all" || op === "any") {
		const { of } = fields(value, at, ["op", "of"]);
		if (!Array.isArray(of) || !of.length) throw new Refused("malformed", at, "A group needs at least one condition.");
		if (of.length > LIMITS.children) throw new Refused("too-large", at, `A group may hold ${LIMITS.children} conditions.`);
		return {
			op,
			of: Array.from(of, (item, index) => readCondition(item, `${at}.${index}`, depth + 1, size))
		};
	}
	if (op === "not") return {
		op,
		of: readCondition(fields(value, at, ["op", "of"]).of, `${at}.not`, depth + 1, size)
	};
	if (op !== "gte" && op !== "lte" && op !== "gt" && op !== "lt" && op !== "eq") throw new Refused(isObject(value) && typeof op === "string" ? "unsupported" : "malformed", at, "This operator is not part of the policy language.");
	const raw = fields(value, at, [
		"op",
		"fact",
		"value"
	]);
	const fact = factName(raw.fact, at);
	const flag = specOf(fact).kind === "flag";
	if (isObject(raw.value)) throw new Refused("unsupported", at, "A fact can be compared with a fixed limit only.");
	if (flag) {
		if (op !== "eq" || typeof raw.value !== "boolean") throw new Refused("malformed", at, "This fact is yes or no, so it needs “eq” and true or false.");
		return {
			op,
			fact,
			value: raw.value
		};
	}
	if (typeof raw.value !== "number" || !Number.isFinite(raw.value) || Math.abs(raw.value) > LIMITS.magnitude) throw new Refused("malformed", at, "A finite number is expected here.");
	return {
		op,
		fact,
		value: raw.value
	};
}
function readPolicy(value, at, sources) {
	const raw = fields(value, at, [
		"schemaVersion",
		"id",
		"version",
		"provenance",
		"rules"
	]);
	if (raw.schemaVersion !== "king-policy.1.0.0") throw new Refused("unsupported", at, "This policy schema version is not supported.");
	if (typeof raw.id !== "string" || !ID.test(raw.id) || raw.id.length > 80) throw new Refused("malformed", at, "The policy identifier is not valid.");
	if (typeof raw.version !== "string" || !VERSION.test(raw.version)) throw new Refused("malformed", at, "The policy version must look like 1.0.0.");
	const origin = fields(raw.provenance, `${at}.provenance`, ["source", "description"]);
	const source = sources.find((item) => item === origin.source);
	if (!source) throw new Refused("reserved", at, "This policy claims an origin that it may not use.");
	const reserved = (id) => /^king(?:[.-]|$)/.test(id) || source === "organization" && /^limits(?:[.-]|$)/.test(id);
	if (reserved(raw.id)) throw new Refused("reserved", at, "This policy identifier is reserved.");
	if (!Array.isArray(raw.rules)) throw new Refused("malformed", at, "A list of rules is expected here.");
	if (raw.rules.length > LIMITS.rules) throw new Refused("too-large", at, `At most ${LIMITS.rules} rules are supported.`);
	const rules = Array.from(raw.rules, (item, index) => {
		const where = `${at}.rules.${index}`;
		const rule = fields(item, where, [
			"id",
			"title",
			"stage",
			"priority",
			"require",
			"evidence",
			"failure"
		], ["when"]);
		if (typeof rule.id !== "string" || !ID.test(rule.id) || rule.id.length > 80) throw new Refused("malformed", where, "The rule identifier is not valid.");
		if (reserved(rule.id)) throw new Refused("reserved", where, "This rule identifier is reserved.");
		if (rule.stage !== "eligibility" && rule.stage !== "authorization") throw new Refused("malformed", where, "The stage must be eligibility or authorization.");
		if (!Number.isInteger(rule.priority) || rule.priority < 0 || rule.priority > 999) throw new Refused("malformed", where, "The priority must be a whole number from 0 to 999.");
		if (!Array.isArray(rule.evidence) || !rule.evidence.length || rule.evidence.length > Object.keys(FACTS$1).length) throw new Refused("malformed", where, "A rule must name the evidence it needs.");
		const size = { nodes: 0 };
		return {
			id: rule.id,
			title: text(rule.title, `${where}.title`),
			stage: rule.stage,
			priority: rule.priority,
			...Object.hasOwn(rule, "when") ? { when: readCondition(rule.when, `${where}.when`, 1, size) } : {},
			require: readCondition(rule.require, `${where}.require`, 1, size),
			evidence: [...new Set(Array.from(rule.evidence, (name) => factName(name, `${where}.evidence`)))].sort(),
			failure: text(rule.failure, `${where}.failure`)
		};
	});
	return {
		schemaVersion: POLICY_SCHEMA,
		id: raw.id,
		version: raw.version,
		provenance: {
			source,
			description: text(origin.description, `${at}.provenance`)
		},
		rules
	};
}
const RANK = {
	"built-in": 0,
	"user-limits": 1,
	organization: 2
};
const lexical = (a, b) => a < b ? -1 : a > b ? 1 : 0;
/** One fixed order: mandatory rules, then the user's limits, then other policies. */
function orderedRules(policies) {
	return policies.flatMap((policy) => policy.rules.map((rule) => ({
		rule,
		policy
	}))).sort((a, b) => RANK[a.policy.provenance.source] - RANK[b.policy.provenance.source] || b.rule.priority - a.rule.priority || lexical(a.rule.id, b.rule.id));
}
/**
* Put the mandatory rules in force together with any others. When one policy
* cannot be read, nothing is guessed: the problem is kept and every plan is withheld.
*/
function enforceRules(limits = null, organization = []) {
	const policies = [MANDATORY_POLICY];
	const problems = [];
	const read = (value, at, source) => {
		try {
			policies.push(readPolicy(value, at, [source]));
		} catch (error) {
			problems.push(error instanceof Refused ? {
				code: error.code,
				at: error.at,
				message: error.message
			} : {
				code: "malformed",
				at,
				message: "This policy could not be read."
			});
		}
	};
	if (limits !== null) read(limits, "limits", "user-limits");
	if (!Array.isArray(organization)) problems.push({
		code: "malformed",
		at: "organization",
		message: "A list of policies is expected here."
	});
	else if (organization.length > LIMITS.policies) problems.push({
		code: "too-large",
		at: "organization",
		message: `At most ${LIMITS.policies} policies are supported.`
	});
	else Array.from(organization, (item, index) => read(item, `organization.${index}`, "organization"));
	const ids = policies.flatMap((policy) => policy.rules.map((rule) => rule.id));
	const names = policies.map((policy) => policy.id);
	if (ids.length > LIMITS.rules) problems.push({
		code: "too-large",
		at: "rules",
		message: `At most ${LIMITS.rules} rules are supported in total.`
	});
	if (new Set(ids).size !== ids.length || new Set(names).size !== names.length) problems.push({
		code: "duplicate",
		at: "rules",
		message: "Two policies or rules share one identifier."
	});
	policies.sort((a, b) => RANK[a.provenance.source] - RANK[b.provenance.source] || lexical(a.id, b.id));
	return {
		policies,
		problems,
		report: problems.length ? {
			conflicts: [],
			undecided: []
		} : findConflicts(orderedRules(policies).map(({ rule }) => rule))
	};
}
const compare$2 = (condition, value) => {
	if (condition.op === "eq") return value === condition.value;
	const left = value;
	const right = condition.value;
	return condition.op === "gte" ? left >= right : condition.op === "lte" ? left <= right : condition.op === "gt" ? left > right : left < right;
};
function comparisons(condition) {
	return condition.op === "not" ? comparisons(condition.of) : condition.op === "all" || condition.op === "any" ? condition.of.flatMap(comparisons) : [condition];
}
const holds$1 = (condition, values) => condition.op === "not" ? !holds$1(condition.of, values) : condition.op === "all" ? condition.of.every((item) => holds$1(item, values)) : condition.op === "any" ? condition.of.some((item) => holds$1(item, values)) : compare$2(condition, values.get(condition.fact));
/**
* Values that stand for all values of one fact. Limits cut the number line into
* pieces, and no comparison changes inside a piece. So each limit and one value
* from each piece cover every case.
*/
function samples(fact, limits) {
	const { kind, whole } = specOf(fact);
	if (kind === "flag") return [false, true];
	const top = kind === "share" ? 1 : Math.max(0, ...limits) + 2;
	const inside = limits.filter((value) => value >= 0 && value <= top);
	if (whole) return [.../* @__PURE__ */ new Set([0, ...inside.flatMap((value) => [
		Math.floor(value) - 1,
		Math.floor(value),
		Math.ceil(value),
		Math.ceil(value) + 1
	])])].filter((value) => value >= 0).sort((a, b) => a - b);
	const points = [.../* @__PURE__ */ new Set([
		0,
		...inside,
		top
	])].sort((a, b) => a - b);
	return points.flatMap((value, index) => index ? [(points[index - 1] + value) / 2, value] : [value]);
}
function findConflicts(rules) {
	const conflicts = [];
	const undecided = [];
	let steps = LIMITS.steps;
	/** Can all of these hold at once? Null when the bound was reached first. */
	const possible = (conditions) => {
		const limits = /* @__PURE__ */ new Map();
		for (const item of conditions.flatMap(comparisons)) limits.set(item.fact, [...limits.get(item.fact) ?? [], ...typeof item.value === "number" ? [item.value] : []]);
		const axes = [...limits].map(([fact, values]) => [fact, samples(fact, values)]);
		const cases = axes.reduce((product, [, values]) => product * values.length, 1);
		if (cases > LIMITS.cases) return null;
		const values = /* @__PURE__ */ new Map();
		for (let index = 0; index < cases; index++) {
			if ((steps -= conditions.length) < 0) return null;
			let rest = index;
			for (const [fact, options] of axes) {
				values.set(fact, options[rest % options.length]);
				rest = Math.floor(rest / options.length);
			}
			if (conditions.every((item) => holds$1(item, values))) return true;
		}
		return false;
	};
	const when = (rule) => rule.when ? [rule.when] : [];
	const factsOf = (rule) => new Set([...when(rule), rule.require].flatMap(comparisons).map((item) => item.fact));
	const unsure = (group) => undecided.push({
		ruleIds: group.map((rule) => rule.id),
		reason: "These rules have too many cases to check within the limit."
	});
	const add = (kind, group, explanation) => conflicts.push({
		kind,
		ruleIds: group.map((rule) => rule.id),
		explanation
	});
	const sound = rules.filter((rule) => {
		const alone = possible([...when(rule), rule.require]);
		if (alone) return true;
		if (alone === null) {
			unsure([rule]);
			return false;
		}
		const reachable = possible(when(rule));
		if (reachable === null) unsure([rule]);
		else if (reachable) add("impossible-requirement", [rule], `No value can satisfy “${rule.title}”: it requires ${describeCondition(rule.require)}.`);
		return false;
	});
	const paired = /* @__PURE__ */ new Set();
	sound.forEach((a, index) => {
		for (const b of sound.slice(index + 1)) {
			const shared = factsOf(b);
			if (![...factsOf(a)].some((fact) => shared.has(fact))) continue;
			const both = [...when(a), ...when(b)];
			const joint = possible([
				...both,
				a.require,
				b.require
			]);
			if (joint) continue;
			const alone = joint === null ? [null] : [possible([...both, a.require]), possible([...both, b.require])];
			if (alone.includes(false)) continue;
			if (alone.includes(null)) {
				unsure([a, b]);
				continue;
			}
			const simple = [a.require, b.require].every((item) => "fact" in item && typeof item.value === "number");
			add(simple ? "incompatible-thresholds" : "contradictory-rules", [a, b], `“${a.title}” requires ${describeCondition(a.require)}. “${b.title}” requires ${describeCondition(b.require)}. Both cannot hold${both.length ? " where both rules apply" : ""}.`);
			paired.add(a.id).add(b.id);
		}
	});
	const left = new Set(sound.filter((rule) => !paired.has(rule.id)));
	while (left.size) {
		const [start] = left;
		left.delete(start);
		const group = [start];
		const known = factsOf(start);
		for (let grown = true; grown;) {
			grown = false;
			for (const rule of left) if ([...factsOf(rule)].some((fact) => known.has(fact))) {
				left.delete(rule);
				group.push(rule);
				factsOf(rule).forEach((fact) => known.add(fact));
				grown = true;
			}
		}
		if (group.length < 3) continue;
		const met = (items) => possible(items.map((rule) => rule.when ? {
			op: "any",
			of: [{
				op: "not",
				of: rule.when
			}, rule.require]
		} : rule.require));
		const together = met(group);
		if (together) continue;
		if (together === null) {
			unsure(group);
			continue;
		}
		let core = group;
		for (const rule of group) {
			const fewer = core.filter((item) => item !== rule);
			if (met(fewer) === false) core = fewer;
		}
		core = rules.filter((rule) => core.includes(rule));
		add("contradictory-rules", core, `No plan can satisfy these rules together: ${core.map((rule) => `“${rule.title}”`).join(", ")}.`);
	}
	return {
		conflicts,
		undecided
	};
}
const trim = (value) => String(Number(value.toFixed(4)));
function formatValue(fact, value) {
	if (typeof value === "boolean") return value ? "yes" : "no";
	const { kind } = specOf(fact);
	return kind === "share" ? percentText(value) : kind === "hours" ? `${trim(value)} ${value === 1 ? "hour" : "hours"}` : kind === "days" ? `${trim(value)} ${value === 1 ? "day" : "days"}` : trim(value);
}
const WORDS = {
	gte: "at least",
	lte: "at most",
	gt: "more than",
	lt: "less than",
	eq: "exactly"
};
function describeCondition(condition) {
	if (condition.op === "not") return `not (${describeCondition(condition.of)})`;
	if (condition.op === "all" || condition.op === "any") return condition.of.map((item) => "fact" in item ? describeCondition(item) : `(${describeCondition(item)})`).join(condition.op === "all" ? " and " : " or ");
	if (condition.op === "gte" && condition.value === 0) return `${FACTS$1[condition.fact].label}: any known value`;
	return `${FACTS$1[condition.fact].label}: ${typeof condition.value === "boolean" ? "" : `${WORDS[condition.op]} `}${formatValue(condition.fact, condition.value)}`;
}
// ../../src/passport/sha256.ts
/**
* SHA-256 in plain JavaScript, with no import.
*
* The passport verifier uses this instead of node:crypto or the hashing helpers of
* the app. Two reasons. It runs unchanged in a browser, with no network and no
* build shim. And a digest made here is a second path: when it agrees with the hash
* the app wrote, two separate implementations agree.
*
* The round constants are derived from the first 64 primes, as the standard says,
* rather than typed in. Tests compare the output with node:crypto.
*/
const primes = [];
for (let candidate = 2; primes.length < 64; candidate++) if (primes.every((prime) => candidate % prime !== 0)) primes.push(candidate);
const fraction = (value) => Math.floor((value - Math.floor(value)) * 2 ** 32) >>> 0;
const K = primes.map((prime) => fraction(Math.cbrt(prime)));
const INITIAL = primes.slice(0, 8).map((prime) => fraction(Math.sqrt(prime)));
const rotr = (x, n) => x >>> n | x << 32 - n;
function sha256Bytes(data) {
	const length = data.length;
	const padded = new Uint8Array(length + 9 + 63 >> 6 << 6);
	padded.set(data);
	padded[length] = 128;
	const view = new DataView(padded.buffer);
	view.setUint32(padded.length - 8, Math.floor(length / 2 ** 29), false);
	view.setUint32(padded.length - 4, length << 3 >>> 0, false);
	const h = Uint32Array.from(INITIAL);
	const w = /* @__PURE__ */ new Uint32Array(64);
	for (let offset = 0; offset < padded.length; offset += 64) {
		for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
		for (let i = 16; i < 64; i++) {
			const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ w[i - 15] >>> 3;
			const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ w[i - 2] >>> 10;
			w[i] = w[i - 16] + s0 + w[i - 7] + s1 >>> 0;
		}
		let [a, b, c, d, e, f, g, hh] = h;
		for (let i = 0; i < 64; i++) {
			const t1 = hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + (e & f ^ ~e & g) + K[i] + w[i] >>> 0;
			const t2 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + (a & b ^ a & c ^ b & c) >>> 0;
			hh = g;
			g = f;
			f = e;
			e = d + t1 >>> 0;
			d = c;
			c = b;
			b = a;
			a = t1 + t2 >>> 0;
		}
		h[0] = h[0] + a >>> 0;
		h[1] = h[1] + b >>> 0;
		h[2] = h[2] + c >>> 0;
		h[3] = h[3] + d >>> 0;
		h[4] = h[4] + e >>> 0;
		h[5] = h[5] + f >>> 0;
		h[6] = h[6] + g >>> 0;
		h[7] = h[7] + hh >>> 0;
	}
	const out = /* @__PURE__ */ new Uint8Array(32);
	const outView = new DataView(out.buffer);
	h.forEach((word, i) => outView.setUint32(i * 4, word, false));
	return out;
}
function sha256Hex(text) {
	return [...sha256Bytes(new TextEncoder().encode(text))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
var CanonicalError = class extends Error {};
function canonical(value, depth = 0) {
	if (depth > 48) throw new CanonicalError("The value is nested deeper than the limit.");
	if (value === null) return "null";
	switch (typeof value) {
		case "string": return JSON.stringify(value);
		case "boolean": return value ? "true" : "false";
		case "number":
			if (!Number.isFinite(value)) throw new CanonicalError("A number is not finite.");
			return JSON.stringify(value);
		case "object": {
			if (Array.isArray(value)) return `[${value.map((item) => canonical(item, depth + 1)).join(",")}]`;
			const proto = Object.getPrototypeOf(value);
			if (proto !== Object.prototype && proto !== null) throw new CanonicalError("Only plain objects can be written.");
			const record = value;
			return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key], depth + 1)}`).join(",")}}`;
		}
		default: throw new CanonicalError(`A value of type ${typeof value} has no JSON form.`);
	}
}
// ../../src/solver/spec.ts
/**
* Constraint solver evidence: vocabulary, limits and shapes.
*
* This module imports no solver. The Z3 program lives in the separate z3/ package and runs
* outside the Forge runtime. Everything here is plain TypeScript, so a browser, the command
* line verifier and the tests can all read, rebuild and re-check solver evidence.
*
* Four kinds of statement are kept apart on purpose:
*   - a SOLVER RESULT is what Z3 answered to one exact query text;
*   - a RE-CHECK is an answer that independent code confirmed (a witness evaluated by the
*     reference evaluator, a contradiction found by the production engine too);
*   - a PROOF is a Lean theorem about the model. A solver answer is never a Lean proof;
*   - AUTHORIZATION is decided by the server. A solver answer never grants it.
*/
const SOLVER_SCHEMA = "king-solver-evidence-1";
const ENCODING_VERSION = "king-smt-1";
const SOLVER_LIMITS = {
	/** Largest evidence file a page or the command line will read. */
	bytes: 1048576,
	queries: 1500,
	policyRules: 64,
	pairQueries: 600,
	plans: 50,
	issues: 300,
	edges: 1200,
	decisions: 50,
	eventsPerDecision: 40,
	timeoutMsDefault: 1e4,
	timeoutMsMax: 12e4,
	text: 400
};
const STATUS_CODE = {
	SAT: "S",
	UNSAT: "U",
	UNKNOWN: "?",
	TIMEOUT: "T",
	UNSUPPORTED: "X",
	ERROR: "E"
};
const CODE_STATUS = Object.fromEntries(Object.entries(STATUS_CODE).map(([status, code]) => [code, status]));
const MODEL_SEMANTICS = [
	"Boolean facts are Z3 Booleans. Facts that count things in whole numbers are Z3 integers. All other numbers are Z3 reals, so a threshold is an exact decimal, not a binary double.",
	"A share is between 0 and 1. Every other number is 0 or more. These are the same limits the policy evaluator treats as usable.",
	"A rule applies where its \"when\" holds, and then its requirement must hold. A guarded rule is an implication.",
	"Questions are classical: every fact has one value. The production evaluator has four truth values, so a missing fact is a free variable here, and a result about a missing fact says what could be, not what is.",
	"The solver does not know about evidence age, Jira, probabilities or the engine's forecast. It treats each fact as an independent number."
];
const SOLVER_STATEMENTS = {
	solverResult: "A solver result answers one exact question in classical logic. It is not a Lean proof and not a measurement.",
	unsatTrust: "An UNSAT answer rests on Z3. It is cross-checked only where the production engine or the exhaustive grid reaches the same answer.",
	satTrust: "A SAT answer comes with a witness that independent code can evaluate.",
	authorization: "A solver answer never authorizes execution. The server decides execution, live.",
	mandatory: "The mandatory rules are always part of every question. A solver answer cannot remove or relax them."
};
/** Facts a person can change by choosing a different plan. Everything else is evidence or a forecast. */
const ADJUSTABLE = [
	"deadlineMoveDays",
	"overtimeDays",
	"changeCount",
	"cost",
	"unconfirmedOverlaps",
	"mandatoryScopeKept"
];
const FORECAST = ["chanceOnPlanDate", "chanceOnOriginalDate"];
// ../../src/solver/smt.ts
/**
* Turns KDPL policies, plan facts, dependency graphs and decision timelines into SMT-LIB text.
*
* The same text is hashed, shown to people, run by Z3 and rebuilt by the checker. Because the
* output depends only on the input and the encoding version, anyone can regenerate every
* query and confirm that the solver was asked what the evidence says it was asked.
*
* The semantics are those of the production symbolic core (src/quant/symbolic.ts), read
* in classical two-valued logic. See MODEL_SEMANTICS in spec.ts for the exact differences.
*/
const kindOf = (fact) => FACTS$1[fact];
const sortOf = (fact) => kindOf(fact).kind === "flag" ? "Bool" : kindOf(fact).whole ? "Int" : "Real";
/** The shortest decimal that reads back as the same double, written without an exponent. SMT-LIB decimals are exact. */
function decimal(value) {
	if (!Number.isFinite(value)) throw new RangeError("A finite number is expected.");
	const raw = String(Math.abs(value));
	let text = raw;
	const match = /^(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(raw);
	if (match) {
		const [, whole, fraction = "", exponent] = match;
		const digits = whole + fraction;
		const point = whole.length + Number(exponent);
		text = point <= 0 ? `0.${"0".repeat(-point)}${digits}` : point >= digits.length ? digits + "0".repeat(point - digits.length) : `${digits.slice(0, point)}.${digits.slice(point)}`;
	}
	if (!text.includes(".")) text += ".0";
	return value < 0 && Number(text) !== 0 ? `(- ${text})` : text;
}
const real = (value) => decimal(value);
const integer = (value) => value < 0 ? `(- ${Math.abs(value)})` : String(value);
const OP = {
	gte: ">=",
	lte: "<=",
	gt: ">",
	lt: "<",
	eq: "="
};
/** One comparison. Integers are lifted to reals so that a fractional limit keeps its exact meaning. */
function compare$1(item) {
	if (sortOf(item.fact) === "Bool") return item.value ? item.fact : `(not ${item.fact})`;
	const left = sortOf(item.fact) === "Int" ? `(to_real ${item.fact})` : item.fact;
	return `(${OP[item.op]} ${left} ${real(item.value)})`;
}
function cond(condition) {
	if (condition.op === "not") return `(not ${cond(condition.of)})`;
	if (condition.op === "all" || condition.op === "any") return condition.of.length === 1 ? cond(condition.of[0]) : `(${condition.op === "all" ? "and" : "or"} ${condition.of.map(cond).join(" ")})`;
	return compare$1(condition);
}
const walk = (condition, into) => {
	if (condition.op === "not") walk(condition.of, into);
	else if (condition.op === "all" || condition.op === "any") condition.of.forEach((item) => walk(item, into));
	else into.add(condition.fact);
	return into;
};
const factsOfRule = (rule, into = /* @__PURE__ */ new Set()) => {
	if (rule.when) walk(rule.when, into);
	walk(rule.require, into);
	rule.evidence.forEach((name) => into.add(name));
	return into;
};
const factsInFormulas = (rule) => {
	const into = /* @__PURE__ */ new Set();
	if (rule.when) walk(rule.when, into);
	walk(rule.require, into);
	return into;
};
const applies = (rule) => rule.when ? cond(rule.when) : "true";
const met = (rule) => cond(rule.require);
const guarded = (rule) => rule.when ? `(=> ${cond(rule.when)} ${cond(rule.require)})` : cond(rule.require);
const header = (id, title) => `; ${ENCODING_VERSION} ${id}: ${title}\n(set-logic QF_LIRA)\n`;
function declare(facts) {
	const names = [...new Set(facts)].sort();
	const lines = [];
	const vars = [];
	for (const name of names) {
		const sort = sortOf(name);
		vars.push({
			name,
			sort
		});
		lines.push(`(declare-const ${name} ${sort})`);
		if (sort === "Int") lines.push(`(assert (>= ${name} 0))`);
		else if (sort === "Real") lines.push(`(assert (>= ${name} 0.0))`, ...kindOf(name).kind === "share" ? [`(assert (<= ${name} 1.0))`] : []);
	}
	return {
		lines,
		vars
	};
}
function checkQuery(id, family, title, facts, asserts) {
	const { lines, vars } = declare(facts);
	return {
		id,
		family,
		kind: "check",
		title,
		vars,
		script: `${header(id, title)}${[...lines, ...asserts.map((item) => `(assert ${item})`)].join("\n")}\n(check-sat)\n(get-model)\n`
	};
}
function policyQueries(policies) {
	const rules = orderedRules(policies).map(({ rule }) => rule);
	const out = [];
	const all = /* @__PURE__ */ new Set();
	rules.forEach((rule) => factsOfRule(rule, all));
	const label = (index) => rules[index].id;
	{
		const { lines, vars } = declare(all);
		const guards = rules.map((rule, index) => ({
			name: `a${index}`,
			label: rule.id
		}));
		const id = "policy.together";
		const title = "Can any plan satisfy every rule in force, where each rule applies?";
		const body = [
			...lines,
			...guards.map(({ name }) => `(declare-const ${name} Bool)`),
			...rules.map((rule, index) => `(assert (=> a${index} ${guarded(rule)}))`)
		];
		out.push({
			id,
			family: "policy",
			kind: "core",
			title,
			vars,
			guards,
			script: `${header(id, title)}${rules.map((rule, index) => `; a${index} = ${rule.id}`).join("\n")}\n${body.join("\n")}\n(check-sat-assuming (${guards.map(({ name }) => name).join(" ")}))\n(get-model)\n`
		});
	}
	const eligibility = rules.filter((rule) => rule.stage === "eligibility");
	out.push(checkQuery("policy.eligibility", "policy", "Can any plan satisfy every eligibility rule in force?", all, eligibility.map(guarded)));
	rules.forEach((rule, index) => {
		const facts = factsOfRule(rule);
		if (rule.when) out.push(checkQuery(`rule.${index}.applies`, "policy", `Can “${label(index)}” apply to some plan?`, facts, [applies(rule)]));
		out.push(checkQuery(`rule.${index}.met`, "policy", `Can “${label(index)}” be met where it applies?`, facts, [applies(rule), met(rule)]));
	});
	let pairs = 0;
	let capped = false;
	rules.forEach((a, i) => {
		const shared = factsInFormulas(a);
		rules.slice(i + 1).forEach((b, offset) => {
			const j = i + 1 + offset;
			if (![...factsInFormulas(b)].some((fact) => shared.has(fact))) return;
			if (pairs >= SOLVER_LIMITS.pairQueries) {
				if (!capped) {
					capped = true;
					out.push({
						...checkQuery("pair.limit", "policy", "Rule pair questions beyond the bounded budget", [], []),
						unsupported: `More than ${SOLVER_LIMITS.pairQueries / 3} rule pairs share facts. The pairs after the first ${SOLVER_LIMITS.pairQueries / 3} were not asked.`
					});
				}
				return;
			}
			const facts = factsOfRule(b, factsOfRule(a));
			const both = [applies(a), applies(b)];
			out.push(checkQuery(`pair.${i}.${j}.both`, "policy", `Can “${label(i)}” and “${label(j)}” be met together where both apply?`, facts, [
				...both,
				met(a),
				met(b)
			]));
			out.push(checkQuery(`pair.${i}.${j}.first`, "policy", `Can “${label(i)}” be met where both apply?`, facts, [...both, met(a)]));
			out.push(checkQuery(`pair.${i}.${j}.second`, "policy", `Can “${label(j)}” be met where both apply?`, facts, [...both, met(b)]));
			pairs += 3;
		});
	});
	return out;
}
/** A fact the evaluator treats as a known number or flag. Anything else is a free variable here. */
function usableValue(fact, value) {
	const { kind, whole } = kindOf(fact);
	if (kind === "flag") return typeof value === "boolean" ? value : null;
	return typeof value === "number" && Number.isFinite(value) && value >= 0 && (kind !== "share" || value <= 1) && (!whole || Number.isInteger(value)) ? value : null;
}
const pin = (fact, value) => sortOf(fact) === "Bool" ? value ? fact : `(not ${fact})` : sortOf(fact) === "Int" ? `(= ${fact} ${integer(value)})` : `(= ${fact} ${real(value)})`;
function planQueries(policies, plans) {
	const rules = orderedRules(policies).map(({ rule }) => rule).filter((rule) => rule.stage === "eligibility");
	const used = /* @__PURE__ */ new Set();
	rules.forEach((rule) => factsOfRule(rule, used));
	const out = [];
	plans.slice(0, SOLVER_LIMITS.plans).forEach((plan, k) => {
		const known = [...used].flatMap((fact) => {
			const value = usableValue(fact, plan.facts[fact]);
			return value === null ? [] : [[fact, value]];
		});
		const pins = known.map(([fact, value]) => pin(fact, value));
		out.push(checkQuery(`plan.${k}.possible`, "plan", `Is some completion of plan “${plan.id}” eligible?`, used, [...rules.map(guarded), ...pins]));
		out.push(checkQuery(`plan.${k}.necessary`, "plan", `Does every completion of plan “${plan.id}” break an eligibility rule?`, used, [`(not (and true ${rules.map(guarded).join(" ")}))`, ...pins]));
		if (plan.eligibility === "ELIGIBLE") return;
		for (const [suffix, free, title] of [[
			"fixA",
			new Set(ADJUSTABLE),
			"Which fewest decisions would make this plan eligible, holding evidence and forecast as observed?"
		], [
			"fixB",
			/* @__PURE__ */ new Set([...ADJUSTABLE, ...FORECAST]),
			"Which decisions and forecast values would make this plan eligible, holding evidence as observed?"
		]]) {
			const { lines, vars } = declare(used);
			const kept = known.filter(([fact]) => !free.has(fact));
			const softs = known.filter(([fact]) => free.has(fact));
			const distance = softs.filter(([fact]) => sortOf(fact) !== "Bool").map(([fact, value]) => `(ite (>= ${sortOf(fact) === "Int" ? `(to_real ${fact})` : fact} ${real(value)}) (- ${sortOf(fact) === "Int" ? `(to_real ${fact})` : fact} ${real(value)}) (- ${real(value)} ${sortOf(fact) === "Int" ? `(to_real ${fact})` : fact}))`);
			const id = `plan.${k}.${suffix}`;
			const body = [
				...lines,
				...rules.map((rule) => `(assert ${guarded(rule)})`),
				...kept.map(([fact, value]) => `(assert ${pin(fact, value)})`),
				...softs.map(([fact, value]) => `(assert-soft ${pin(fact, value)} :weight 1 :id keep)`),
				...distance.length ? [`(minimize (+ 0.0 ${distance.join(" ")}))`] : []
			];
			out.push({
				id,
				family: "plan",
				kind: "optimize",
				title,
				vars,
				script: `${header(id, title)}${body.join("\n")}\n(check-sat)\n(get-objectives)\n(get-model)\n`
			});
		}
	});
	return out;
}
const safe = (key) => `i${key.replace(/[^A-Za-z0-9]/g, "_")}`;
function scheduleQueries(input) {
	const { issues, edges, durations } = input;
	const out = [];
	const unsupported = issues.length > SOLVER_LIMITS.issues || edges.length > SOLVER_LIMITS.edges ? `The graph has more than ${SOLVER_LIMITS.issues} issues or ${SOLVER_LIMITS.edges} links, beyond the bounded budget.` : issues.some((key) => !durations[key]) ? "Some issues have no duration, so the schedule is not defined." : issues.length === 0 ? "The graph has no issues." : null;
	const names = new Map(issues.map((key) => [key, safe(key)]));
	const distinct = new Set(names.values()).size === issues.length;
	const ask = (id, title, kind, vars, body, tail) => ({
		id,
		family: "schedule",
		kind,
		title,
		vars,
		...unsupported || !distinct ? { unsupported: unsupported ?? "Two issue keys map to one solver name." } : {},
		script: `${header(id, title)}${issues.map((key) => `; ${names.get(key)} = ${key}`).join("\n")}\n${body.join("\n")}\n${tail}`
	});
	const rank = issues.map((key) => names.get(key));
	out.push(ask("schedule.acyclic", "Can the issues be ordered so that every blocker comes first?", "core", rank.map((name) => ({
		name: `r_${name}`,
		sort: "Int"
	})), [...rank.map((name) => `(declare-const r_${name} Int)`), ...edges.map(([p, s], index) => `(declare-const e${index} Bool)\n(assert (=> e${index} (< r_${names.get(p)} r_${names.get(s)})))`)], `(check-sat-assuming (${edges.map((_, index) => `e${index}`).join(" ")}))\n(get-model)\n`));
	out[out.length - 1].guards = edges.map(([p, s], index) => ({
		name: `e${index}`,
		label: `${p} blocks ${s}`
	}));
	for (const variant of [
		"optimistic",
		"mostLikely",
		"pessimistic"
	]) {
		const d = (key) => real(durations[key]?.[variant] ?? 0);
		const base = [
			...rank.map((name) => `(declare-const s_${name} Real)\n(assert (>= s_${name} 0.0))`),
			"(declare-const makespan Real)",
			...edges.map(([p, s]) => `(assert (>= s_${names.get(s)} (+ s_${names.get(p)} ${d(p)})))`),
			...issues.map((key) => `(assert (>= makespan (+ s_${names.get(key)} ${d(key)})))`)
		];
		const vars = [...rank.map((name) => ({
			name: `s_${name}`,
			sort: "Real"
		})), {
			name: "makespan",
			sort: "Real"
		}];
		out.push(ask(`schedule.makespan.${variant}`, `What is the shortest finish time if every duration is its ${variant} value?`, "optimize", vars, [...base, "(minimize makespan)"], "(check-sat)\n(get-objectives)\n(get-model)\n"));
		if (input.remainingDays !== null) out.push(ask(`schedule.deadline.${variant}`, `Can the work finish within ${input.remainingDays} business days if every duration is its ${variant} value?`, "check", vars, [...base, `(assert (<= makespan ${real(input.remainingDays)}))`], "(check-sat)\n(get-model)\n"));
	}
	return out;
}
const APPROVES = /* @__PURE__ */ new Set(["APPROVAL_RECORDED", "PLAN_APPROVAL_RECORDED"]);
const STARTS = /* @__PURE__ */ new Set(["EXECUTION_INTENT"]);
const isApproval = (eventType) => APPROVES.has(eventType);
const isStart = (eventType) => STARTS.has(eventType);
/** Only a decision that waits for approval, or has enough approvals and has not started, can still gain approvals or a start. */
const OPEN = /* @__PURE__ */ new Set(["PENDING_APPROVAL", "APPROVED"]);
const isTerminalStatus = (status) => status === null || !OPEN.has(status);
function lifecycleQueries(decisions) {
	const out = [];
	decisions.slice(0, SOLVER_LIMITS.decisions).forEach((decision, k) => {
		const events = decision.events.slice(0, SOLVER_LIMITS.eventsPerDecision);
		const why = decision.expiresAt === null ? "The expiry is not bound to the ledger, so no time question can be asked." : decision.events.length > SOLVER_LIMITS.eventsPerDecision ? "The decision has too many events for the bounded budget." : events.length === 0 ? "The decision has no events." : void 0;
		const names = events.map((_, index) => `t${index}`);
		const guards = [];
		const body = [
			...names.map((name) => `(declare-const ${name} Int)`),
			...events.map((event, index) => `(assert (= t${index} ${integer(event.at)}))`),
			`(declare-const expiry Int)`,
			`(assert (= expiry ${integer(decision.expiresAt ?? 0)}))`
		];
		events.forEach((event, index) => {
			if (index > 0) {
				guards.push({
					name: `g${guards.length}`,
					label: `event ${events[index - 1].sequence} is not after event ${event.sequence}`
				});
				body.push(`(declare-const g${guards.length - 1} Bool)\n(assert (=> g${guards.length - 1} (<= t${index - 1} t${index})))`);
			}
			if (isApproval(event.eventType) || isStart(event.eventType)) {
				guards.push({
					name: `g${guards.length}`,
					label: `${event.eventType} at event ${event.sequence} is not before the expiry`
				});
				body.push(`(declare-const g${guards.length - 1} Bool)\n(assert (=> g${guards.length - 1} (< t${index} expiry)))`);
			}
		});
		const id = `life.${k}.consistent`;
		const title = `Do the recorded times of decision “${decision.decisionId}” obey the lifecycle rules?`;
		out.push({
			id,
			family: "lifecycle",
			kind: "core",
			title,
			vars: [],
			guards,
			...why ? { unsupported: why } : {},
			script: `${header(id, title)}${body.join("\n")}\n(check-sat-assuming (${guards.map(({ name }) => name).join(" ")}))\n`
		});
		const open = !isTerminalStatus(decision.finalStatus);
		const missing = Math.max(0, (decision.requiredApprovals ?? 0) - events.filter((event) => isApproval(event.eventType)).length);
		const last = events.length ? events[events.length - 1].at : decision.asOf;
		const from = Math.max(last, decision.asOf);
		const steps = Array.from({ length: missing + 1 }, (_, index) => `x${index}`);
		const wid = `life.${k}.window`;
		const wtitle = `Can decision “${decision.decisionId}” still collect ${missing} approval${missing === 1 ? "" : "s"} and start before it expires?`;
		out.push({
			id: wid,
			family: "lifecycle",
			kind: "check",
			title: wtitle,
			vars: steps.map((name) => ({
				name,
				sort: "Int"
			})),
			...why ? { unsupported: why } : decision.requiredApprovals === null ? { unsupported: "The approval count is not bound to the ledger." } : !open ? { unsupported: "The decision is already finished, so no further time is needed." } : {},
			script: `${header(wid, wtitle)}${[
				...steps.map((name) => `(declare-const ${name} Int)`),
				`(assert (>= x0 ${integer(from)}))`,
				...steps.slice(1).map((name, index) => `(assert (>= ${name} x${index}))`),
				`(assert (< ${steps[steps.length - 1]} ${integer(decision.expiresAt ?? 0)}))`
			].join("\n")}\n(check-sat)\n(get-model)\n`
		});
	});
	return out;
}
function planOf(queries) {
	return {
		queries,
		digest: sha256Hex(canonical(queries.map((query) => [
			query.id,
			query.kind,
			query.unsupported ?? null,
			sha256Hex(query.script)
		])))
	};
}
function inputDigest(input) {
	return sha256Hex(canonical(input));
}
function buildQueries(input) {
	const policies = input.policies;
	const queries = [];
	if (input.policyProblems === 0 && policies.length) queries.push(...policyQueries(policies), ...planQueries(policies, input.plans));
	if (input.schedule) queries.push(...scheduleQueries(input.schedule));
	queries.push(...lifecycleQueries(input.lifecycle));
	if (queries.length > SOLVER_LIMITS.queries) throw new RangeError(`More than ${SOLVER_LIMITS.queries} solver questions.`);
	return planOf(queries);
}
// ../../src/solver/exact.ts
/**
* Exact arithmetic and an independent evaluator for the solver's encoding.
*
* Z3 reasons over exact rationals. To check a witness without trusting Z3, this file
* evaluates a rule on rationals held as pairs of BigInts. It shares no code with Z3
* or with the production evaluator, which uses IEEE doubles.
*/
const gcd = (a, b) => b === 0n ? a < 0n ? -a : a : gcd(b, a % b);
const q = (n, d = 1n) => {
	if (d === 0n) throw new RangeError("Division by zero.");
	if (d < 0n) {
		n = -n;
		d = -d;
	}
	const g = gcd(n, d) || 1n;
	return {
		n: n / g,
		d: d / g
	};
};
const cmp = (a, b) => {
	const left = a.n * b.d;
	const right = b.n * a.d;
	return left < right ? -1 : left > right ? 1 : 0;
};
const show = (a) => a.d === 1n ? String(a.n) : `${a.n}/${a.d}`;
/** Reads "3", "-1/2", "0.25" or "(- 0.25)". Anything else is refused, never guessed. */
function parseQ(text) {
	const flat = text.trim();
	const negative = /^\(- (.+)\)$/.exec(flat);
	if (negative) {
		const inner = parseQ(negative[1]);
		return inner && q(-inner.n, inner.d);
	}
	let m = /^(-?\d{1,40})\/(\d{1,40})$/.exec(flat);
	if (m && BigInt(m[2]) !== 0n) return q(BigInt(m[1]), BigInt(m[2]));
	m = /^(-?)(\d{1,40})(?:\.(\d{1,40}))?$/.exec(flat);
	if (!m) return null;
	const fraction = m[3] ?? "";
	const n = BigInt(m[2] + fraction) * (m[1] ? -1n : 1n);
	return q(n, 10n ** BigInt(fraction.length));
}
/** The exact value the encoder gives a double. */
const exactOf = (value) => parseQ(decimal(value));
const compare = (op, a, b) => {
	const c = cmp(a, b);
	return op === "gte" ? c >= 0 : op === "lte" ? c <= 0 : op === "gt" ? c > 0 : op === "lt" ? c < 0 : c === 0;
};
/** Classical truth of a condition on a complete assignment. Null when a fact is missing or ill-typed. */
function holds(condition, facts) {
	if (condition.op === "not") {
		const inner = holds(condition.of, facts);
		return inner === null ? null : !inner;
	}
	if (condition.op === "all" || condition.op === "any") {
		const parts = condition.of.map((item) => holds(item, facts));
		if (parts.includes(null)) return null;
		return condition.op === "all" ? parts.every(Boolean) : parts.some(Boolean);
	}
	const seen = facts[condition.fact];
	const kind = FACTS$1[condition.fact].kind;
	if (seen === void 0) return null;
	if (kind === "flag") return typeof seen === "boolean" ? condition.value === seen : null;
	if (typeof seen === "boolean" || typeof condition.value !== "number") return null;
	return compare(condition.op, seen, exactOf(condition.value));
}
/** A rule is met on an assignment when it does not apply or its requirement holds. */
function guardedHolds(rule, facts) {
	const applies = rule.when ? holds(rule.when, facts) : true;
	if (applies === null) return null;
	return applies ? holds(rule.require, facts) : true;
}
function appliesTo(rule, facts) {
	return rule.when ? holds(rule.when, facts) : true;
}
/** Reads a model into typed values and checks the domain of every fact. Returns a reason when it is not a valid assignment. */
function readAssignment(model) {
	const facts = {};
	for (const [name, text] of Object.entries(model)) {
		const info = FACTS$1[name];
		if (!info) continue;
		if (info.kind === "flag") {
			if (text !== "true" && text !== "false") return {
				facts,
				problem: `${name} is not a flag.`
			};
			facts[name] = text === "true";
			continue;
		}
		const value = parseQ(text);
		if (!value) return {
			facts,
			problem: `${name} is not a number.`
		};
		if (value.n < 0n) return {
			facts,
			problem: `${name} is negative.`
		};
		if (info.kind === "share" && cmp(value, q(1n)) > 0) return {
			facts,
			problem: `${name} is above 1.`
		};
		if (info.whole && value.d !== 1n) return {
			facts,
			problem: `${name} is not a whole number.`
		};
		facts[name] = value;
	}
	return {
		facts,
		problem: null
	};
}
// ../../src/solver/findings.ts
/**
* What the answers add up to. The runner and the checker both call deriveFindings, so the
* conclusions in an evidence file are reproducible from its per-query answers alone.
*/
/** Only these answers keep their model. The others are reduced to a status, which keeps evidence small. */
const keepsModel = (query) => query.id === "policy.together" || query.id === "policy.eligibility" || /^(rule|pair)\./.test(query.id) || /^plan\.\d+\.(possible|necessary|fixA|fixB)$/.test(query.id) || /^schedule\.(deadline|makespan)\./.test(query.id) || /^life\.\d+\.window$/.test(query.id);
const keepsCore = (query) => query.kind === "core";
function deriveFindings(input, answers) {
	const get = (id) => answers.status(id) ?? "UNSUPPORTED";
	let policy = null;
	if (input.policyProblems === 0 && input.policies.length) {
		const rules = orderedRules(input.policies).map(({ rule }) => rule);
		const ids = rules.map((rule) => rule.id);
		const impossible = [];
		const neverApplies = [];
		const pairs = [];
		const sound = rules.map((rule, index) => get(`rule.${index}.met`) === "SAT");
		rules.forEach((rule, index) => {
			const reachable = rule.when ? get(`rule.${index}.applies`) : "SAT";
			if (rule.when && reachable === "UNSAT") neverApplies.push(ids[index]);
			if (reachable === "SAT" && get(`rule.${index}.met`) === "UNSAT") impossible.push(ids[index]);
		});
		rules.forEach((_, i) => rules.slice(i + 1).forEach((__, offset) => {
			const j = i + 1 + offset;
			if (answers.status(`pair.${i}.${j}.both`) === void 0 || !sound[i] || !sound[j]) return;
			if (get(`pair.${i}.${j}.both`) === "UNSAT" && get(`pair.${i}.${j}.first`) === "SAT" && get(`pair.${i}.${j}.second`) === "SAT") pairs.push([ids[i], ids[j]]);
		}));
		const core = answers.detail("policy.together")?.core;
		policy = {
			satisfiableTogether: get("policy.together"),
			eligibilityFeasible: get("policy.eligibility"),
			impossible: impossible.sort(),
			neverApplies: neverApplies.sort(),
			pairs: pairs.map((pair) => [...pair].sort()).sort((a, b) => a.join() < b.join() ? -1 : 1),
			cores: get("policy.together") === "UNSAT" && core ? [core.map((position) => ids[position]).sort()] : [],
			pairsComplete: answers.status("pair.limit") === void 0
		};
	}
	const plans = input.plans.slice(0, 50).map((plan, k) => ({
		id: plan.id,
		possible: get(`plan.${k}.possible`),
		necessary: get(`plan.${k}.necessary`),
		fixDecisions: answers.status(`plan.${k}.fixA`) ?? "NOT_ASKED",
		fixForecast: answers.status(`plan.${k}.fixB`) ?? "NOT_ASKED"
	}));
	const variants = [
		"optimistic",
		"mostLikely",
		"pessimistic"
	];
	const schedule = input.schedule ? {
		acyclic: get("schedule.acyclic"),
		makespan: Object.fromEntries(variants.map((variant) => [variant, get(`schedule.makespan.${variant}`) === "SAT" ? answers.detail(`schedule.makespan.${variant}`)?.model?.makespan ?? null : null])),
		deadline: input.schedule.remainingDays === null ? null : Object.fromEntries(variants.map((variant) => [variant, get(`schedule.deadline.${variant}`)]))
	} : null;
	const lifecycle = input.lifecycle.slice(0, 50).map((decision, k) => ({
		decisionId: decision.decisionId,
		consistent: get(`life.${k}.consistent`),
		window: get(`life.${k}.window`)
	}));
	return {
		policy,
		plans,
		schedule,
		lifecycle
	};
}
// ../../src/solver/check.ts
/**
* Checks solver evidence without running a solver.
*
* A reader who holds the evidence and the input it was made from can:
*   1. rebuild every question and compare its digest, so the solver was asked what is claimed;
*   2. derive the findings again from the per-question answers;
*   3. evaluate each witness with exact arithmetic that shares no code with Z3;
*   4. confirm UNSAT answers where the production engine or a plain algorithm reaches the same answer.
* An answer that none of this can confirm is labeled solver-only. It is never dressed up.
*/
const same = (a, b) => canonical(a) === canonical(b);
/** Kahn's algorithm. Returns the issues left over once everything with no blocker is peeled off. */
function leftover(issues, edges) {
	const incoming = new Map(issues.map((key) => [key, 0]));
	const next = /* @__PURE__ */ new Map();
	for (const [from, to] of edges) {
		if (!incoming.has(from) || !incoming.has(to)) continue;
		incoming.set(to, incoming.get(to) + 1);
		next.set(from, [...next.get(from) ?? [], to]);
	}
	const ready = issues.filter((key) => incoming.get(key) === 0);
	const done = /* @__PURE__ */ new Set();
	while (ready.length) {
		const key = ready.pop();
		done.add(key);
		for (const to of next.get(key) ?? []) {
			incoming.set(to, incoming.get(to) - 1);
			if (incoming.get(to) === 0) ready.push(to);
		}
	}
	return new Set(issues.filter((key) => !done.has(key)));
}
/** Longest path with exact arithmetic. Null when the graph has a cycle. */
function exactMakespan(issues, edges, length) {
	if (leftover(issues, edges).size) return null;
	const blockers = new Map(issues.map((key) => [key, []]));
	for (const [from, to] of edges) blockers.get(to)?.push(from);
	const finish = /* @__PURE__ */ new Map();
	const visit = (key) => {
		const known = finish.get(key);
		if (known) return known;
		let start = q(0n);
		for (const from of blockers.get(key) ?? []) {
			const done = visit(from);
			if (cmp(done, start) > 0) start = done;
		}
		const out = {
			n: start.n * length(key).d + length(key).n * start.d,
			d: start.d * length(key).d
		};
		const reduced = q(out.n, out.d);
		finish.set(key, reduced);
		return reduced;
	};
	let longest = q(0n);
	for (const key of issues) {
		const done = visit(key);
		if (cmp(done, longest) > 0) longest = done;
	}
	return longest;
}
function checkEvidence(evidence, input) {
	const items = [];
	const claims = [];
	const add = (id, label, state, detail) => items.push({
		id,
		label,
		state,
		detail
	});
	const statuses = Object.fromEntries([
		"SAT",
		"UNSAT",
		"UNKNOWN",
		"TIMEOUT",
		"UNSUPPORTED",
		"ERROR"
	].map((name) => [name, 0]));
	for (const code of evidence.statuses) statuses[CODE_STATUS[code]] += 1;
	add("shape", "Evidence has the expected shape", "PASS", `${evidence.encoding.queryCount} answers from ${evidence.solver.name} ${evidence.solver.version}.`);
	if (!input) {
		add("input", "Input supplied", "NOT_CHECKED", "No input was supplied, so the questions, answers and witnesses were not re-checked.");
		return finish(items, claims, statuses);
	}
	if (inputDigest(input) !== evidence.inputDigest) {
		add("input", "Input matches the evidence", "FAIL", "The input does not hash to the digest in the evidence.");
		return finish(items, claims, statuses);
	}
	add("input", "Input matches the evidence", "PASS", "The input hashes to the digest in the evidence.");
	let plan;
	try {
		plan = buildQueries(input);
	} catch (error) {
		add("queries", "Questions can be rebuilt", "FAIL", error.message);
		return finish(items, claims, statuses);
	}
	if (plan.queries.length !== evidence.encoding.queryCount || plan.digest !== evidence.encoding.queriesDigest) {
		add("queries", "The questions asked are the questions rebuilt from the input", "FAIL", "The rebuilt questions differ from the ones the evidence names.");
		return finish(items, claims, statuses);
	}
	add("queries", "The questions asked are the questions rebuilt from the input", "PASS", `${plan.queries.length} questions rebuilt; their digest matches.`);
	const byId = /* @__PURE__ */ new Map();
	plan.queries.forEach((query, index) => byId.set(query.id, {
		query,
		status: CODE_STATUS[evidence.statuses[index]]
	}));
	const mislabeled = plan.queries.filter((query) => !!query.unsupported !== (byId.get(query.id).status === "UNSUPPORTED"));
	add("unsupported", "Unsupported questions are reported as unsupported", mislabeled.length ? "FAIL" : "PASS", mislabeled.length ? `${mislabeled.length} question${mislabeled.length === 1 ? " is" : "s are"} labeled differently from the encoder.` : "Every unsupported question is labeled UNSUPPORTED, and nothing else is.");
	const stray = Object.keys(evidence.details).filter((id) => {
		const entry = byId.get(id);
		return !entry || !!evidence.details[id].model && (!keepsModel(entry.query) || entry.status !== "SAT") || !!evidence.details[id].core && (!keepsCore(entry.query) || entry.status !== "UNSAT");
	});
	add("details", "Details belong to questions that have them", stray.length ? "FAIL" : "PASS", stray.length ? `Unexpected details for ${stray.slice(0, 3).join(", ")}.` : "Every model or core belongs to a question with that answer.");
	const rebuilt = deriveFindings(input, {
		status: (id) => byId.get(id)?.status,
		detail: (id) => evidence.details[id]
	});
	add("findings", "Findings follow from the answers", same(rebuilt, evidence.findings) ? "PASS" : "FAIL", same(rebuilt, evidence.findings) ? "The findings derived again are identical." : "The findings differ from the ones derived from the answers.");
	const policies = input.policies;
	const rules = input.policyProblems === 0 ? orderedRules(policies).map(({ rule }) => rule) : [];
	const witnessProblems = [];
	let witnesses = 0;
	const witness = (id, test) => {
		const entry = byId.get(id);
		const model = evidence.details[id]?.model;
		if (!entry || entry.status !== "SAT") return;
		if (!model) {
			witnessProblems.push(`${id}: no model was kept.`);
			return;
		}
		const { facts, problem } = readAssignment(model);
		witnesses += 1;
		const failed = problem ?? test(facts, model);
		if (failed) witnessProblems.push(`${id}: ${failed}`);
	};
	const allMet = (set) => (facts) => {
		const bad = set.find((rule) => guardedHolds(rule, facts) !== true);
		return bad ? `rule ${bad.id} is not met by the witness.` : null;
	};
	witness("policy.together", allMet(rules));
	witness("policy.eligibility", allMet(rules.filter((rule) => rule.stage === "eligibility")));
	const met = (index) => (facts) => appliesTo(rules[index], facts) === true && holds(rules[index].require, facts) === true;
	const applies = (index) => (facts) => appliesTo(rules[index], facts) === true;
	rules.forEach((rule, index) => {
		witness(`rule.${index}.applies`, (facts) => applies(index)(facts) ? null : `rule ${rule.id} does not apply under the witness.`);
		witness(`rule.${index}.met`, (facts) => met(index)(facts) ? null : `rule ${rule.id} is not met where it applies under the witness.`);
	});
	for (const [id] of byId) {
		const pair = /^pair\.(\d+)\.(\d+)\.(both|first|second)$/.exec(id);
		if (!pair) continue;
		const [i, j] = [Number(pair[1]), Number(pair[2])];
		if (!rules[i] || !rules[j]) {
			witnessProblems.push(`${id}: the pair points outside the rules.`);
			continue;
		}
		witness(id, (facts) => !(applies(i)(facts) && applies(j)(facts)) ? "the rules do not both apply under the witness." : pair[3] === "both" && !(met(i)(facts) && met(j)(facts)) ? "the rules are not both met under the witness." : pair[3] === "first" && !met(i)(facts) ? `rule ${rules[i].id} is not met under the witness.` : pair[3] === "second" && !met(j)(facts) ? `rule ${rules[j].id} is not met under the witness.` : null);
	}
	const eligibility = rules.filter((rule) => rule.stage === "eligibility");
	input.plans.slice(0, SOLVER_LIMITS.plans).forEach((plan_, k) => {
		const pinned = (facts, free) => {
			for (const [fact, raw] of Object.entries(plan_.facts)) {
				if (free.includes(fact)) continue;
				const value = usableValue(fact, raw);
				const seen = facts[fact];
				if (value === null || seen === void 0) continue;
				if (typeof value === "boolean" ? seen !== value : typeof seen === "boolean" || cmp(seen, exactOf(value)) !== 0) return `${fact} differs from the plan.`;
			}
			return null;
		};
		witness(`plan.${k}.possible`, (facts) => allMet(eligibility)(facts) ?? pinned(facts, []));
		witness(`plan.${k}.fixA`, (facts) => allMet(eligibility)(facts) ?? pinned(facts, ADJUSTABLE));
		witness(`plan.${k}.necessary`, (facts) => eligibility.some((rule) => guardedHolds(rule, facts) === false) ? pinned(facts, []) : "every eligibility rule is met under the witness, so it is no counterexample.");
		witness(`plan.${k}.fixB`, (facts) => allMet(eligibility)(facts) ?? pinned(facts, [
			...ADJUSTABLE,
			"chanceOnPlanDate",
			"chanceOnOriginalDate"
		]));
	});
	if (input.schedule) {
		const { issues, edges, durations } = input.schedule;
		for (const variant of [
			"optimistic",
			"mostLikely",
			"pessimistic"
		]) {
			const length = (key) => exactOf(durations[key]?.[variant] ?? 0);
			const optimum = exactMakespan(issues, edges, length);
			const entry = byId.get(`schedule.makespan.${variant}`);
			const model = evidence.details[entry?.query.id ?? ""]?.model;
			if (entry?.status === "SAT" && model && optimum) {
				witnesses += 1;
				const got = parseQ(model.makespan ?? "");
				if (!got || cmp(got, optimum) !== 0) witnessProblems.push(`schedule.makespan.${variant}: ${model.makespan} is not the longest path ${show(optimum)}.`);
			}
			const deadline = byId.get(`schedule.deadline.${variant}`);
			if (deadline && deadline.status !== "UNSUPPORTED" && optimum && input.schedule.remainingDays !== null) {
				const fits = cmp(optimum, exactOf(input.schedule.remainingDays)) <= 0;
				witnesses += 1;
				if (fits !== (deadline.status === "SAT")) witnessProblems.push(`schedule.deadline.${variant}: the solver said ${deadline.status}, the longest path is ${show(optimum)}.`);
			}
		}
	}
	add("witnesses", "Witnesses and optima are re-evaluated with exact arithmetic", witnessProblems.length ? "FAIL" : witnesses ? "PASS" : "NOT_CHECKED", witnessProblems.length ? witnessProblems.slice(0, 3).join(" ") : witnesses ? `${witnesses} witness${witnesses === 1 ? "" : "es"} or optim${witnesses === 1 ? "um" : "a"} confirmed.` : "There was no satisfiable answer to re-evaluate.");
	const unsatProblems = [];
	let confirmed = 0;
	let soloUnsat = 0;
	const engine = rules.length ? findConflicts(rules).conflicts : [];
	if (byId.get("policy.together")?.status === "UNSAT") {
		const core = evidence.details["policy.together"]?.core;
		const ids = core ? core.map((position) => rules[position]?.id) : [];
		if (!core || ids.some((id) => id === void 0)) unsatProblems.push("policy.together: the core is missing or points outside the rules.");
		else if (engine.some((item) => same([...item.ruleIds].sort(), [...ids].sort()))) {
			confirmed += 1;
			claims.push({
				id: "policy.core",
				claim: `The rules ${ids.join(", ")} cannot all be met.`,
				trust: "engine-confirmed",
				detail: "The production contradiction search found the same group."
			});
		} else if (engine.length) {
			confirmed += 1;
			claims.push({
				id: "policy.core",
				claim: `The rules ${ids.join(", ")} cannot all be met.`,
				trust: "engine-confirmed",
				detail: "The production search also found a contradiction, but it names a different group of rules."
			});
		} else {
			soloUnsat += 1;
			claims.push({
				id: "policy.core",
				claim: `The rules ${ids.join(", ")} cannot all be met.`,
				trust: "solver-only",
				detail: "The production contradiction search found no contradiction. Treat this as a disagreement to investigate."
			});
		}
	}
	if (input.schedule) {
		const acyclic = byId.get("schedule.acyclic");
		const stuck = leftover(input.schedule.issues, input.schedule.edges);
		if (acyclic && acyclic.status !== "UNSUPPORTED") {
			if (acyclic.status === "UNSAT" !== stuck.size > 0) unsatProblems.push(`schedule.acyclic: the solver said ${acyclic.status}, a plain topological sort says ${stuck.size ? "cycle" : "no cycle"}.`);
			else if (acyclic.status === "UNSAT") {
				const picked = (evidence.details["schedule.acyclic"]?.core ?? []).map((position) => input.schedule.edges[position]);
				const cyclic = picked.length > 0 && picked.every(Boolean) && leftover(input.schedule.issues, picked).size > 0;
				const minimal = cyclic && picked.every((_, skip) => leftover(input.schedule.issues, picked.filter((__, index) => index !== skip)).size === 0);
				if (!cyclic || !minimal) unsatProblems.push("schedule.acyclic: the core is not a minimal cycle.");
				else confirmed += 1;
			} else confirmed += 1;
		}
	}
	input.lifecycle.slice(0, SOLVER_LIMITS.decisions).forEach((decision, k) => {
		const events = decision.events.slice(0, SOLVER_LIMITS.eventsPerDecision);
		const consistent = byId.get(`life.${k}.consistent`);
		if (consistent && consistent.status !== "UNSUPPORTED" && decision.expiresAt !== null) {
			const broken = events.some((event, index) => index > 0 && events[index - 1].at > event.at || (isApproval(event.eventType) || isStart(event.eventType)) && event.at >= decision.expiresAt);
			if (consistent.status === "UNSAT" !== broken) unsatProblems.push(`life.${k}.consistent: the solver said ${consistent.status}, a direct comparison says ${broken ? "inconsistent" : "consistent"}.`);
			else confirmed += 1;
		}
		const window = byId.get(`life.${k}.window`);
		if (window && window.status !== "UNSUPPORTED" && decision.expiresAt !== null) {
			const last = events.length ? events[events.length - 1].at : decision.asOf;
			const room = Math.max(last, decision.asOf) < decision.expiresAt;
			if (room !== (window.status === "SAT")) unsatProblems.push(`life.${k}.window: the solver said ${window.status}, a direct comparison says ${room ? "room" : "no room"}.`);
			else confirmed += 1;
		}
	});
	add("unsat", "Unsatisfiable answers are cross-checked", unsatProblems.length ? "FAIL" : confirmed ? "PASS" : statuses.UNSAT ? "NOT_CHECKED" : "PASS", unsatProblems.length ? unsatProblems.slice(0, 3).join(" ") : `${confirmed} of ${statuses.UNSAT} unsatisfiable answer${statuses.UNSAT === 1 ? "" : "s"} confirmed by the production engine or a plain algorithm; the other ${Math.max(0, statuses.UNSAT - confirmed)} rest on Z3 alone.`);
	const hasPolicies = input.policyProblems === 0 && input.policies.length > 0;
	const shipped = policies.find((policy) => policy && policy.id === MANDATORY_POLICY.id);
	const intact = hasPolicies && !!shipped && same(shipped, MANDATORY_POLICY);
	add("mandatory", "Mandatory rules are part of every policy question", hasPolicies ? intact ? "PASS" : "FAIL" : "NOT_CHECKED", hasPolicies ? intact ? "The mandatory policy is present and identical to the one that ships." : "The mandatory policy is missing or differs from the one that ships." : "The input holds no policy questions.");
	const planProblems = [];
	input.plans.slice(0, SOLVER_LIMITS.plans).forEach((plan, k) => {
		const row = evidence.findings.plans[k];
		if (!row || row.possible === "UNSUPPORTED") return;
		if (row.possible === "UNSAT" && row.necessary === "UNSAT") planProblems.push(`${plan.id}: no completion is eligible, and every completion is eligible.`);
		const known = {};
		for (const [fact, raw] of Object.entries(plan.facts)) {
			const value = usableValue(fact, raw);
			if (value !== null) known[fact] = typeof value === "boolean" ? value : exactOf(value);
		}
		const names = /* @__PURE__ */ new Set();
		const collect = (c) => {
			if (c.op === "not") collect(c.of);
			else if (c.op === "all" || c.op === "any") c.of.forEach(collect);
			else names.add(c.fact);
		};
		for (const rule of rules.filter((item) => item.stage === "eligibility")) {
			if (rule.when) collect(rule.when);
			collect(rule.require);
		}
		if (![...names].every((name) => name in known)) return;
		const eligible = rules.filter((item) => item.stage === "eligibility").every((rule) => guardedHolds(rule, known) === true);
		if (row.possible === "SAT" !== eligible || row.necessary === "UNSAT" !== eligible) planProblems.push(`${plan.id}: the plan states every fact its rules read and an exact evaluation says ${eligible ? "eligible" : "not eligible"}, which the solver answers do not match.`);
	});
	add("plans", "Plan answers agree with each other and with an exact evaluation", planProblems.length ? "FAIL" : input.plans.length ? "PASS" : "NOT_CHECKED", planProblems.length ? planProblems.slice(0, 3).join(" ") : input.plans.length ? "No plan answer contradicts another or the exact evaluation." : "The input holds no plans.");
	addClaims(claims, evidence, input, rules, engine);
	return finish(items, claims, statuses);
}
function addClaims(claims, evidence, input, rules, engine) {
	const f = evidence.findings;
	const has = (ids) => engine.some((item) => same([...item.ruleIds].sort(), [...ids].sort()));
	if (f.policy) {
		claims.push({
			id: "policy.together",
			claim: `Rules in force can be met together: ${f.policy.satisfiableTogether}.`,
			trust: f.policy.satisfiableTogether === "SAT" ? "rechecked" : f.policy.satisfiableTogether === "UNSAT" ? "engine-confirmed" : "not-confirmed",
			detail: f.policy.satisfiableTogether === "SAT" ? "The witness was evaluated with exact arithmetic." : f.policy.satisfiableTogether === "UNSAT" ? "See the contradiction group." : "No claim is made."
		});
		for (const id of f.policy.impossible) claims.push({
			id: `impossible.${id}`,
			claim: `${id} can never be met where it applies.`,
			trust: has([id]) ? "engine-confirmed" : "solver-only",
			detail: has([id]) ? "The production contradiction search reports the same rule." : "Z3 alone reports this. The production search does not."
		});
		for (const pair of f.policy.pairs) claims.push({
			id: `pair.${pair.join("+")}`,
			claim: `${pair.join(" and ")} cannot be met together.`,
			trust: has(pair) ? "engine-confirmed" : "solver-only",
			detail: has(pair) ? "The production contradiction search reports the same pair." : "Z3 alone reports this pair. The production search does not."
		});
	}
	const eligibility = rules.filter((rule) => rule.stage === "eligibility");
	input.plans.slice(0, SOLVER_LIMITS.plans).forEach((plan, k) => {
		if (f.plans[k]?.possible !== "UNSAT") return;
		const known = {};
		for (const [fact, raw] of Object.entries(plan.facts)) {
			const value = usableValue(fact, raw);
			if (value !== null) known[fact] = typeof value === "boolean" ? value : exactOf(value);
		}
		const broken = eligibility.find((rule) => {
			const names = /* @__PURE__ */ new Set();
			const collect = (c) => {
				if (c.op === "not") collect(c.of);
				else if (c.op === "all" || c.op === "any") c.of.forEach(collect);
				else names.add(c.fact);
			};
			if (rule.when) collect(rule.when);
			collect(rule.require);
			return [...names].every((name) => name in known) && guardedHolds(rule, known) === false;
		});
		claims.push({
			id: `plan.${plan.id}`,
			claim: `No completion of plan ${plan.id} is eligible.`,
			trust: broken ? "rechecked" : "solver-only",
			detail: broken ? `Rule ${broken.id} is broken by the plan's own facts, which an exact evaluation confirms.` : "Z3 alone reports this. No single rule is broken by the plan's known facts."
		});
	});
}
function finish(items, claims, statuses) {
	const summary = {
		pass: 0,
		fail: 0,
		notChecked: 0
	};
	for (const item of items) summary[item.state === "PASS" ? "pass" : item.state === "FAIL" ? "fail" : "notChecked"] += 1;
	return {
		ok: summary.fail === 0,
		items,
		claims,
		summary,
		statuses
	};
}
// ../../z3/src/asker.ts
/**
* Asks one solver question with Z3, the official WebAssembly build. Nothing here touches Jira,
* Forge or the network. The worker thread (worker.ts) and the tests both call this function.
*/
/**
* z3-solver frees its native objects when the JavaScript collector finalizes them. In a tight loop
* the collector lags, and the WebAssembly heap grew to about 1 GB over 4,000 questions in a measurement
* on the target machine. Collecting every few questions keeps it near 180 MB.
*/
v8.setFlagsFromString("--expose-gc");
const collect = vm.runInNewContext("gc");
const COLLECT_EVERY = 20;
const DEFAULT_ASKER = {
	timeoutMs: 1e4,
	rlimit: 5e7,
	memoryMB: 1024
};
let shared = null;
async function z3(memoryMB) {
	shared ??= init().then((api) => {
		api.setParam("memory_max_size", String(memoryMB));
		return {
			api,
			z: api.Context("main")
		};
	});
	return shared;
}
/** The WebAssembly file that is actually loaded, by SHA-256, so evidence names the exact binary that answered. */
function wasmDigest() {
	try {
		const dir = createRequire(import.meta.url).resolve("z3-solver/package.json").replace(/package\.json$/, "");
		return createHash("sha256").update(readFileSync(`${dir}build/z3-built.wasm`)).digest("hex");
	} catch {
		return "unavailable";
	}
}
async function solverVersion() {
	const { api } = await z3(DEFAULT_ASKER.memoryMB);
	return {
		version: api.getVersionString(),
		full: api.getFullVersion(),
		wasmSha256: wasmDigest()
	};
}
/** A model value as an exact rational in lowest terms: "3", "-1/2", "true". */
function exact(text) {
	const flat = text.replace(/\s+/g, " ").trim();
	const negative = /^\(- (.+)\)$/.exec(flat);
	if (negative) {
		const inner = exact(negative[1]);
		return inner.startsWith("-") ? inner.slice(1) : `-${inner}`;
	}
	const quotient = /^\(\/ (-?[\d.]+) (-?[\d.]+)\)$/.exec(flat);
	if (quotient) return rational(quotient[1], quotient[2]);
	if (/^-?\d+\/\d+$/.test(flat) || /^-?\d+$/.test(flat) || flat === "true" || flat === "false") return flat;
	if (/^-?\d+\.\d+$/.test(flat)) {
		const [whole, fraction] = flat.split(".");
		return reduce(BigInt(whole + fraction), 10n ** BigInt(fraction.length));
	}
	return flat;
}
/** Exact: Z3 prints big numerators such as 12146388888888889.0, which a JavaScript Number would round. */
const wholeNumber = (text) => {
	const [whole, fraction = ""] = text.split(".");
	if (/[^0]/.test(fraction)) throw new RangeError("A whole number is expected.");
	return BigInt(whole);
};
const rational = (a, b) => reduce(wholeNumber(a), wholeNumber(b));
function reduce(n, d) {
	const gcd = (x, y) => y === 0n ? x < 0n ? -x : x : gcd(y, x % y);
	const g = gcd(n, d) || 1n;
	const [a, b] = [n / g, d / g];
	return b === 1n ? String(a) : `${a}/${b}`;
}
const constant = (c, name, sort) => sort === "Bool" ? c.Bool.const(name) : sort === "Int" ? c.Int.const(name) : c.Real.const(name);
function readModel(z, model, query) {
	return Object.fromEntries(query.vars.map(({ name, sort }) => [name, exact(model.eval(constant(z, name, sort), true).toString())]));
}
async function createAsker(options = DEFAULT_ASKER) {
	const { z } = await z3(options.memoryMB);
	const { timeoutMs, rlimit } = options;
	let asked = 0;
	return async function ask(query) {
		if (++asked % COLLECT_EVERY === 0) collect();
		const started = performance.now();
		const finish = (result) => ({
			...result,
			ms: Math.round((performance.now() - started) * 100) / 100
		});
		if (query.unsupported) return finish({
			status: "UNSUPPORTED",
			reason: query.unsupported
		});
		try {
			const solver = query.kind === "optimize" ? new z.Optimize() : new z.Solver();
			solver.set("timeout", timeoutMs);
			if (query.kind !== "optimize") solver.set("rlimit", rlimit);
			solver.fromString(query.script);
			const guards = (query.guards ?? []).map((guard) => z.Bool.const(guard.name));
			const verdict = await solver.check(...guards);
			if (verdict === "sat") return finish({
				status: "SAT",
				model: readModel(z, solver.model(), query)
			});
			if (verdict === "unsat") {
				if (query.kind !== "core") return finish({ status: "UNSAT" });
				const vector = solver.unsatCore();
				let core = Array.from({ length: vector.length() }, (_, i) => guards.findIndex((guard) => guard.toString() === vector.get(i).toString()));
				for (const position of [...core]) {
					const rest = core.filter((item) => item !== position);
					const again = await solver.check(...rest.map((item) => guards[item]));
					if (again === "unsat") core = rest;
					else if (again !== "sat") return finish({
						status: "UNKNOWN",
						reason: "The unsat core could not be minimized."
					});
				}
				return finish({
					status: "UNSAT",
					core: core.sort((a, b) => a - b)
				});
			}
			const why = String(solver.reasonUnknown?.() ?? "");
			return finish(/timeout|canceled|max\. resource|rlimit/i.test(why) ? {
				status: "TIMEOUT",
				reason: `Z3 stopped: ${why}`
			} : {
				status: "UNKNOWN",
				reason: why || "Z3 answered unknown."
			});
		} catch (error) {
			return finish({
				status: "ERROR",
				reason: String(error?.message ?? error).slice(0, 300)
			});
		}
	};
}
// ../../z3/src/run.ts
/**
* Runs a list of solver questions and returns one answer for each, whatever happens.
*
* worker mode: a worker thread asks the questions. If one ignores its own timeout, the watchdog
* ends the thread and reports TIMEOUT for that question alone, then carries on with the next.
* inline mode: used by tests. No watchdog, so only for questions known to finish.
*/
async function runQueries(queries, options = {}) {
	const asker = {
		...DEFAULT_ASKER,
		...options
	};
	const results = new Array(queries.length);
	if ((options.mode ?? "worker") === "inline") {
		const ask = await createAsker(asker);
		for (const [index, query] of queries.entries()) {
			results[index] = await ask(query);
			options.onProgress?.(index + 1, queries.length);
		}
		return results;
	}
	if (!options.workerUrl) throw new Error("Worker mode needs the worker file.");
	const grace = options.graceMs ?? 3e3;
	let next = 0;
	let finished = 0;
	while (next < queries.length) {
		const batch = queries.slice(next).map((query, offset) => ({
			...query,
			index: next + offset
		}));
		const worker = new Worker(options.workerUrl, { workerData: {
			queries: batch,
			options: {
				timeoutMs: asker.timeoutMs,
				rlimit: asker.rlimit,
				memoryMB: asker.memoryMB
			}
		} });
		await new Promise((resolve) => {
			let current = -1;
			let timer;
			let started = 0;
			let settled = false;
			const settle = () => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				resolve();
			};
			const fail = (status, reason) => {
				if (current >= 0 && !results[current]) {
					results[current] = {
						status,
						reason,
						ms: Math.round(performance.now() - started)
					};
					finished += 1;
					options.onProgress?.(finished, queries.length);
					next = current + 1;
				} else next = Math.max(next, current + 1);
				worker.terminate().then(settle);
			};
			worker.on("message", (message) => {
				if (message.started !== void 0) {
					current = message.started;
					started = performance.now();
					clearTimeout(timer);
					const limit = options.watchdogMs ?? asker.timeoutMs + grace;
					timer = setTimeout(() => fail("TIMEOUT", `The solver did not stop within ${limit / 1e3} seconds and was ended.`), limit);
				} else if (message.index !== void 0 && message.result) {
					clearTimeout(timer);
					results[message.index] = message.result;
					finished += 1;
					options.onProgress?.(finished, queries.length);
					next = message.index + 1;
				} else if (message.done) {
					next = queries.length;
					worker.terminate().then(settle);
				}
			});
			worker.on("error", (error) => fail("ERROR", String(error?.message ?? error).slice(0, 300)));
			worker.on("exit", () => {
				if (!settled) fail("ERROR", "The solver thread ended unexpectedly.");
			});
		});
	}
	return results;
}
// ../../z3/src/analyze.ts
/** Builds the questions for one input, runs them, and writes the evidence file. */
async function analyze(input, options = {}) {
	const plan = buildQueries(input);
	const started = performance.now();
	const cpu = process.cpuUsage();
	const timeoutMs = Math.min(options.timeoutMs ?? SOLVER_LIMITS.timeoutMsDefault, SOLVER_LIMITS.timeoutMsMax);
	const results = await runQueries(plan.queries, {
		...options,
		timeoutMs
	});
	const byId = new Map(plan.queries.map((query, index) => [query.id, results[index]]));
	const details = {};
	plan.queries.forEach((query, index) => {
		const result = results[index];
		const detail = {};
		if (keepsModel(query) && result.model) detail.model = result.model;
		if (keepsCore(query) && result.core) detail.core = result.core;
		if (result.reason && !["SAT", "UNSAT"].includes(result.status)) detail.reason = result.reason;
		if (Object.keys(detail).length) details[query.id] = detail;
	});
	const findings = deriveFindings(input, {
		status: (id) => byId.get(id)?.status,
		detail: (id) => details[id]
	});
	const used = process.cpuUsage(cpu);
	const version = await solverVersion();
	return {
		evidence: {
			schema: SOLVER_SCHEMA,
			createdAt: (/* @__PURE__ */ new Date()).toISOString(),
			solver: {
				name: "Z3",
				version: version.version,
				build: `z3-solver npm package, WebAssembly build ${version.full}, z3-built.wasm sha256 ${version.wasmSha256}`,
				runsOutsideForge: true
			},
			encoding: {
				version: ENCODING_VERSION,
				semantics: [...MODEL_SEMANTICS],
				queryCount: plan.queries.length,
				queriesDigest: plan.digest
			},
			inputDigest: inputDigest(input),
			limits: { timeoutMs },
			statuses: results.map((result) => STATUS_CODE[result.status]).join(""),
			details,
			findings,
			resources: {
				totalMs: Math.round(performance.now() - started),
				cpuMs: Math.round((used.user + used.system) / 1e3),
				peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024),
				node: process.version
			},
			statements: SOLVER_STATEMENTS
		},
		results,
		queryIds: plan.queries.map((query) => query.id)
	};
}
// ../../z3/src/benchmark.ts
/**
* Measures the solver on synthetic workloads. One workload per process, so that peak memory belongs to it.
*   node dist/king-z3-benchmark.mjs <workload> [runs]
* Workloads: mandatory, rules-8, rules-24, rules-64, plans-50, graph-50, graph-300, timelines-50.
* Everything measured is made up. It says how long Z3 takes on this machine for inputs of this size.
*/
const [name = "mandatory", runsText = "5"] = process.argv.slice(2);
const runs = Number(runsText);
let seed = 12345;
const next = () => {
	seed = seed * 1664525 + 0x3c6ef35f >>> 0;
	return seed / 2 ** 32;
};
const FACTS = [
	"chanceOnPlanDate",
	"changeCount",
	"overtimeDays",
	"cost",
	"receiptVerified",
	"mandatoryScopeKept"
];
const leaf = () => {
	const fact = FACTS[Math.floor(next() * FACTS.length)];
	if (fact === "receiptVerified" || fact === "mandatoryScopeKept") return {
		op: "eq",
		fact,
		value: next() < .5
	};
	const value = fact === "chanceOnPlanDate" ? Math.floor(next() * 9) / 8 : fact === "changeCount" ? Math.floor(next() * 6) : Math.floor(next() * 20) / 2;
	return {
		op: [
			"gte",
			"lte",
			"gt",
			"lt"
		][Math.floor(next() * 4)],
		fact,
		value
	};
};
const condition = (depth) => depth && next() < .45 ? {
	op: next() < .5 ? "all" : "any",
	of: [condition(depth - 1), condition(depth - 1)]
} : leaf();
const names = (c, into = /* @__PURE__ */ new Set()) => {
	if (c.op === "not") names(c.of, into);
	else if (c.op === "all" || c.op === "any") c.of.forEach((item) => names(item, into));
	else into.add(c.fact);
	return into;
};
const policyOf = (count) => ({
	schemaVersion: "king-policy.1.0.0",
	id: "org.bench",
	version: "1.0.0",
	provenance: {
		source: "organization",
		description: "Synthetic benchmark policy."
	},
	rules: Array.from({ length: count }, (_, n) => {
		const require = condition(2);
		const when = next() < .3 ? condition(1) : void 0;
		return {
			id: `b${n}`,
			title: `Rule ${n}`,
			stage: "eligibility",
			priority: 10,
			require,
			evidence: [...names(require, when ? names(when) : /* @__PURE__ */ new Set())].sort(),
			failure: "Not met.",
			...when ? { when } : {}
		};
	})
});
const base = (rules) => {
	const force = enforceRules(null, rules ? [policyOf(rules)] : []);
	return {
		policies: force.policies,
		policyProblems: force.problems.length,
		plans: [],
		schedule: null,
		lifecycle: []
	};
};
const graph = (count) => {
	const issues = Array.from({ length: count }, (_, n) => `TG-${n + 1}`);
	const edges = [];
	for (let j = 1; j < count; j++) for (let k = 0; k < 3; k++) {
		const i = Math.floor(next() * j);
		if (!edges.some(([a, b]) => a === issues[i] && b === issues[j])) edges.push([issues[i], issues[j]]);
	}
	const durations = Object.fromEntries(issues.map((key) => {
		const a = Math.floor(next() * 8) / 4;
		const m = a + Math.floor(next() * 8) / 4;
		return [key, {
			optimistic: a,
			mostLikely: m,
			pessimistic: m + Math.floor(next() * 8) / 4
		}];
	}));
	return {
		...base(0),
		policies: [],
		schedule: {
			issues,
			edges,
			durations,
			remainingDays: 60
		}
	};
};
const workloads = {
	mandatory: () => base(0),
	"rules-8": () => base(8),
	"rules-24": () => base(24),
	"rules-64": () => base(56),
	"plans-50": () => {
		const input = base(6);
		input.plans = Array.from({ length: 50 }, (_, n) => ({
			id: `plan-${n}`,
			eligibility: "WITHHELD",
			facts: {
				chanceOnPlanDate: Math.floor(next() * 17) / 16,
				changeCount: Math.floor(next() * 8),
				overtimeDays: Math.floor(next() * 12) / 4,
				cost: Math.floor(next() * 400),
				scopeAuthorized: true,
				evidenceComplete: true,
				withinEngineLimits: true,
				unconfirmedOverlaps: 0,
				deadlineMoveDays: 0,
				evidenceIsLive: false,
				proposerApproved: false,
				approvalsRecorded: 0,
				mandatoryScopeKept: next() < .5,
				receiptVerified: next() < .5
			}
		}));
		return input;
	},
	"graph-50": () => graph(50),
	"graph-300": () => graph(300),
	"timelines-50": () => ({
		...base(0),
		lifecycle: Array.from({ length: 50 }, (_, n) => ({
			decisionId: `d${n}`,
			finalStatus: "PENDING_APPROVAL",
			expiresAt: 1e5,
			requiredApprovals: 2,
			asOf: 10,
			events: Array.from({ length: 6 }, (__, k) => ({
				sequence: k + 1,
				eventType: k === 0 ? "PROPOSED" : "APPROVAL_RECORDED",
				at: 1e3 * (k + 1)
			}))
		}))
	})
};
const make = workloads[name];
if (!make) {
	console.error(`Unknown workload. Choose one of: ${Object.keys(workloads).join(", ")}`);
	process.exit(2);
}
const input = make();
const encodeStart = performance.now();
const plan = buildQueries(input);
const encodeMs = performance.now() - encodeStart;
const latencies = [];
const cpus = [];
let last = null;
const startedAt = performance.now();
for (let run = 0; run < runs; run++) {
	const cpu = process.cpuUsage();
	const t = performance.now();
	last = await analyze(input, {
		workerUrl: new URL("./king-z3-worker.mjs", import.meta.url),
		timeoutMs: 2e4
	});
	latencies.push(performance.now() - t);
	const used = process.cpuUsage(cpu);
	cpus.push((used.user + used.system) / 1e3);
}
const checkStart = performance.now();
const report = checkEvidence(last.evidence, input);
const checkMs = performance.now() - checkStart;
const sorted = [...latencies].sort((a, b) => a - b);
const pick = (p) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
const statuses = Object.fromEntries([
	"S",
	"U",
	"?",
	"T",
	"X",
	"E"
].map((code) => [code, [...last.evidence.statuses].filter((c) => c === code).length]));
console.log(JSON.stringify({
	workload: name,
	questions: plan.queries.length,
	runs,
	encodeMs: Math.round(encodeMs * 10) / 10,
	firstRunMs: Math.round(latencies[0]),
	medianMs: Math.round(pick(.5)),
	p95Ms: Math.round(pick(.95)),
	maxMs: Math.round(sorted[sorted.length - 1]),
	cpuMsPerRun: Math.round(cpus.reduce((a, b) => a + b, 0) / cpus.length),
	checkMs: Math.round(checkMs * 10) / 10,
	checkOk: report.ok,
	statuses,
	wallMs: Math.round(performance.now() - startedAt),
	node: process.version
}));
process.exit(0);
export {};
