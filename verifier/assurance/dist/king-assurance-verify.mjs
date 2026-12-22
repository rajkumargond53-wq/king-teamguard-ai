import { readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";

// src/quant/calendar.ts
/** Working days. Kept apart from the engine so that the browser can use the same rule. */
/** Inclusive UTC weekdays. A cutoff earlier than the snapshot yields zero capacity. */
function businessDaysRemaining(capturedAt, deadline) {
	if (deadline === null) return null;
	const start = Date.parse(capturedAt);
	const end = Date.parse(deadline);
	if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
	if (end < start) return 0;
	const midnight = (time) => {
		const date = new Date(time);
		return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
	};
	const first = midnight(start);
	const days = Math.max(0, (midnight(end) - first) / 864e5 + 1);
	const wholeWeeks = Math.floor(days / 7);
	const startWeekday = new Date(first).getUTCDay();
	let weekdays = wholeWeeks * 5;
	for (let offset = 0; offset < days % 7; offset++) {
		const day = (startWeekday + offset) % 7;
		if (day !== 0 && day !== 6) weekdays++;
	}
	return weekdays;
}

// src/quant/engine.ts
const LEGACY_ALGORITHM_VERSION = "king-quant-3b.1.0.0";
const ALGORITHM_VERSION = "king-quant-3b.1.0.1";
/** Stable JSON serialization for reproducible hashes and order-independent inputs. */
function canonicalJson(value) {
	if (value === null || typeof value !== "object") return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	const object = value;
	return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(",")}}`;
}
async function sha256(value) {
	return createHash("sha256").update(value, "utf8").digest("hex");
}
function meetsDeadline(completion, capacity, version = ALGORITHM_VERSION) {
	if (completion <= capacity) return true;
	if (version === "king-quant-3b.1.0.0" || capacity === 0) return false;
	return completion - capacity <= 1008 * Number.EPSILON * capacity;
}
function nearestRankPercentile(sorted, percentile) {
	if (!sorted.length || !Number.isFinite(percentile) || percentile <= 0 || percentile > 1) throw new Error("Percentile requires a non-empty sample and p in (0, 1].");
	return sorted[Math.max(0, Math.ceil(percentile * sorted.length) - 1)];
}

// src/quant/phase4a.ts
const RUNS = 1e3;
const MAX_NODES = 1e3;
const DAY_LIMIT = 3650;
const lex$1 = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const finite$1 = (n) => typeof n === "number" && Number.isFinite(n);
const interventionParts = (change) => !change ? [] : change.kind === "combined" ? change.interventions : [change];
function randomFirst(seed) {
	let value = (seed >>> 0) + 0x6d2b79f5 >>> 0;
	value = Math.imul(value ^ value >>> 15, value | 1);
	value ^= value + Math.imul(value ^ value >>> 7, value | 61);
	return ((value ^ value >>> 14) >>> 0) / 4294967296;
}
/** Every run's uniform draw for one issue. The same bits as calling issueUniform for each run, with the key read once. */
function uniformsFor(seed, key) {
	const codes = Array.from(key, (c) => c.charCodeAt(0));
	const out = new Float64Array(RUNS);
	const base = seed >>> 0;
	for (let run = 0; run < RUNS; run++) {
		let hash = (base ^ run) >>> 0;
		for (let index = 0; index < codes.length; index++) hash = Math.imul(hash ^ codes[index], 16777619);
		out[run] = randomFirst(hash >>> 0);
	}
	return out;
}
function triangular(u, d) {
	const { optimisticDays: a, mostLikelyDays: m, pessimisticDays: b } = d;
	if (a === b) return a;
	return u < (m - a) / (b - a) ? a + Math.sqrt(u * (b - a) * (m - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - m));
}
const usableDuration = (d) => !!d && d.kind === "triangular" && finite$1(d.optimisticDays) && finite$1(d.mostLikelyDays) && finite$1(d.pessimisticDays) && d.optimisticDays >= 0 && d.optimisticDays <= d.mostLikelyDays && d.mostLikelyDays <= d.pessimisticDays && d.pessimisticDays <= DAY_LIMIT;
function prepare(input) {
	if (!input || !Array.isArray(input.issues) || input.issues.length === 0 || input.issues.length > MAX_NODES || !Array.isArray(input.dependencies) || !input.durationsByIssue) return null;
	const keys = [...new Set(input.issues.map((x) => x.issueKey))].sort(lex$1);
	if (keys.length !== input.issues.length) return null;
	const keySet = new Set(keys);
	const edgesMap = /* @__PURE__ */ new Map();
	for (const e of input.dependencies) if (e.relation === "blocks") {
		if (!keySet.has(e.predecessor) || !keySet.has(e.successor) || e.predecessor === e.successor) return null;
		edgesMap.set(`${e.predecessor}\0${e.successor}`, {
			predecessor: e.predecessor,
			successor: e.successor
		});
	}
	const edges = [...edgesMap.values()].sort((a, b) => lex$1(a.predecessor, b.predecessor) || lex$1(a.successor, b.successor));
	const incoming = new Map(keys.map((k) => [k, []]));
	const outgoing = new Map(keys.map((k) => [k, []]));
	for (const e of edges) {
		incoming.get(e.successor).push(e.predecessor);
		outgoing.get(e.predecessor).push(e.successor);
	}
	for (const x of incoming.values()) x.sort(lex$1);
	for (const x of outgoing.values()) x.sort(lex$1);
	const deg = new Map(keys.map((k) => [k, incoming.get(k).length]));
	const ready = keys.filter((k) => deg.get(k) === 0);
	const order = [];
	while (ready.length) {
		const key = ready.shift();
		order.push(key);
		for (const next of outgoing.get(key)) {
			deg.set(next, deg.get(next) - 1);
			if (deg.get(next) === 0) {
				ready.push(next);
				ready.sort(lex$1);
			}
		}
	}
	if (order.length !== keys.length) return null;
	const durations = {};
	for (const key of keys) {
		const d = input.durationsByIssue[key];
		if (!usableDuration(d)) return null;
		durations[key] = d;
	}
	return {
		keys,
		order,
		incoming,
		outgoing,
		durations,
		edges,
		deadlineDays: businessDaysRemaining(input.capturedAt, input.deadline)
	};
}
/**
* Reasons why changes cannot be simulated together. A conflict is refused and
* named. It is never repaired, because a repair would test a different plan.
*/
function combinationConflicts(graph, parts) {
	const problems = [];
	const seen = /* @__PURE__ */ new Set();
	const shortened = /* @__PURE__ */ new Set();
	const deferred = /* @__PURE__ */ new Set();
	for (const part of parts) if (part.kind === "defer-scope") {
		const queue = [...part.issueKeys];
		for (const key of part.issueKeys) if (deferred.has(key)) problems.push(`${key} is deferred twice.`);
		while (queue.length) {
			const key = queue.shift();
			if (!deferred.has(key)) {
				deferred.add(key);
				queue.push(...graph.outgoing.get(key) ?? []);
			}
		}
	}
	let deadlineMoves = 0;
	for (const part of parts) {
		const { rationale: _rationale, ...change } = part;
		const id = canonicalJson(change);
		if (seen.has(id)) {
			problems.push("The same change is listed twice.");
			continue;
		}
		seen.add(id);
		if (part.kind === "resource-reallocation") problems.push("Moving capacity cannot be combined, because shared capacity is not modeled.");
		if (part.kind === "adjust-deadline" && ++deadlineMoves > 1) problems.push("A plan can move the deadline only once.");
		if (part.kind === "reduce-duration") {
			if (shortened.has(part.issueKey)) problems.push(`${part.issueKey} is shortened twice. Enter one total reduction.`);
			shortened.add(part.issueKey);
			if (deferred.has(part.issueKey)) problems.push(`${part.issueKey} cannot be both shortened and deferred.`);
			else if (part.days > graph.durations[part.issueKey].mostLikelyDays) problems.push(`${part.issueKey} is shorter than the ${part.days} day reduction.`);
		}
		if (part.kind === "unblock-dependency") {
			for (const key of [part.predecessor, part.successor]) if (deferred.has(key)) problems.push(`${key} is deferred, so its link cannot also be changed.`);
		}
	}
	return problems;
}
function applyIntervention(graph, intervention, request) {
	if (intervention.kind !== "combined") return applySingle(graph, intervention, request);
	const conflicts = combinationConflicts(graph, intervention.interventions);
	let state = {
		graph,
		affected: [],
		violations: conflicts,
		scopeRetained: graph.keys.length,
		overtimeDays: 0,
		costImpact: request.costEvidence?.amount ?? null
	};
	if (conflicts.length) return state;
	const merged = intervention.interventions.flatMap((part) => part.kind === "defer-scope" ? part.issueKeys : []);
	const steps = [...intervention.interventions.filter((part) => part.kind !== "defer-scope"), ...merged.length ? [{
		kind: "defer-scope",
		issueKeys: merged,
		rationale: intervention.rationale
	}] : []];
	for (const step of steps) {
		const next = applySingle(state.graph, step, request);
		state = {
			...next,
			affected: [.../* @__PURE__ */ new Set([...state.affected, ...next.affected])].sort(lex$1),
			violations: [...state.violations, ...next.violations]
		};
	}
	return {
		...state,
		scopeRetained: state.graph.keys.length
	};
}
function applySingle(graph, intervention, request) {
	const next = { ...graph };
	const violations = [];
	let affected = [];
	let scopeRetained = graph.keys.length;
	let overtimeDays = 0;
	let costImpact = request.costEvidence?.amount ?? null;
	if (intervention.kind === "defer-scope") {
		const closure = new Set(intervention.issueKeys);
		const queue = [...closure];
		while (queue.length) for (const nextKey of next.outgoing.get(queue.shift()) ?? []) if (!closure.has(nextKey)) {
			closure.add(nextKey);
			queue.push(nextKey);
		}
		affected = [...closure].sort(lex$1);
		for (const key of affected) if (request.scopeClassifications[key] !== "optional") violations.push(`${key} is mandatory or unclassified and cannot be deferred.`);
		if (!violations.length) {
			scopeRetained = graph.keys.length - affected.length;
			next.keys = graph.keys.filter((k) => !closure.has(k));
			if (!next.keys.length) violations.push("A proposal cannot defer the entire authorized scope.");
			next.order = graph.order.filter((k) => !closure.has(k));
			next.edges = graph.edges.filter((e) => !closure.has(e.predecessor) && !closure.has(e.successor));
			next.incoming = new Map(next.keys.map((k) => [k, graph.incoming.get(k)]));
			next.outgoing = new Map(next.keys.map((k) => [k, graph.outgoing.get(k).filter((x) => !closure.has(x))]));
			next.durations = Object.fromEntries(next.keys.map((k) => [k, graph.durations[k]]));
		}
	} else if (intervention.kind === "reduce-duration" || intervention.kind === "resource-reallocation") {
		affected = [intervention.issueKey];
		const d = next.durations[intervention.issueKey];
		if (!d) violations.push("Intervention issue is outside authorized evidence.");
		if (intervention.kind === "resource-reallocation" && (!intervention.capacityEvidence.trim() || intervention.days > intervention.availableCapacityDays)) violations.push("Resource proposal requires explicit, sufficient capacity evidence.");
		if (d && !violations.length) {
			const reduction = intervention.days;
			const optimistic = Math.max(0, d.optimisticDays - reduction);
			const likely = Math.max(optimistic, d.mostLikelyDays - reduction);
			const pessimistic = Math.max(likely, d.pessimisticDays - reduction);
			next.durations = {
				...next.durations,
				[intervention.issueKey]: {
					...d,
					optimisticDays: optimistic,
					mostLikelyDays: likely,
					pessimisticDays: pessimistic,
					assumptionId: `phase4a:${intervention.issueKey}`
				}
			};
			if (intervention.kind === "resource-reallocation") overtimeDays = intervention.days;
		}
	} else if (intervention.kind === "unblock-dependency") {
		affected = [intervention.predecessor, intervention.successor].sort(lex$1);
		if (!next.edges.some((e) => e.predecessor === intervention.predecessor && e.successor === intervention.successor)) violations.push("Dependency proposal does not match an authorized blocking edge.");
		else {
			next.edges = next.edges.filter((e) => !(e.predecessor === intervention.predecessor && e.successor === intervention.successor));
			next.incoming = new Map(graph.incoming).set(intervention.successor, graph.incoming.get(intervention.successor).filter((k) => k !== intervention.predecessor));
			next.outgoing = new Map(graph.outgoing).set(intervention.predecessor, graph.outgoing.get(intervention.predecessor).filter((k) => k !== intervention.successor));
		}
	} else if (intervention.kind === "adjust-deadline") {
		affected = [];
		if (!Number.isInteger(intervention.businessDays) || intervention.businessDays < 1 || intervention.businessDays > 365) violations.push("Deadline adjustment must be 1–365 business days.");
	}
	if (overtimeDays > request.maxOvertimeDays) violations.push("Proposal exceeds the configured overtime/capacity limit.");
	return {
		graph: next,
		affected,
		violations,
		scopeRetained,
		overtimeDays,
		costImpact
	};
}
const newSampleCache = (parent = null) => ({
	samples: /* @__PURE__ */ new Map(),
	uniforms: parent?.uniforms ?? /* @__PURE__ */ new Map(),
	parent,
	negative: parent?.negative ?? false
});
const sampleCache = /* @__PURE__ */ new WeakMap();
function uniformsOf(cache, seed, key) {
	const id = `${seed >>> 0} ${key}`;
	let uniforms = cache.uniforms.get(id);
	if (!uniforms) {
		uniforms = uniformsFor(seed, key);
		cache.uniforms.set(id, uniforms);
	}
	return uniforms;
}
function sampledDuration(cache, seed, key, d) {
	const id = `${seed >>> 0} ${key} ${d.optimisticDays} ${d.mostLikelyDays} ${d.pessimisticDays}`;
	let samples = cache.samples.get(id) ?? cache.parent?.samples.get(id);
	if (!samples) {
		const uniforms = uniformsOf(cache, seed, key);
		samples = new Float64Array(RUNS);
		for (let run = 0; run < RUNS; run++) {
			const value = triangular(uniforms[run], d);
			if (value < 0) cache.negative = true;
			samples[run] = value;
		}
		cache.samples.set(id, samples);
	}
	return samples;
}
/** finish = latest predecessor finish (or zero) + duration, for every run. One issue at a time, so the loops are short and predictable. */
function finishColumn(out, before, duration) {
	if (before.length === 0) {
		for (let run = 0; run < RUNS; run++) out[run] = 0 + duration[run];
		return;
	}
	const first = before[0];
	for (let run = 0; run < RUNS; run++) out[run] = first[run] > 0 ? first[run] : 0;
	for (let index = 1; index < before.length; index++) {
		const other = before[index];
		for (let run = 0; run < RUNS; run++) if (other[run] > out[run]) out[run] = other[run];
	}
	for (let run = 0; run < RUNS; run++) out[run] += duration[run];
}
/** The project finishes when its last issue does. With no negative duration, only issues that block nothing can be last. */
function projectFinish(graph, columnOf, negative) {
	const result = new Float64Array(RUNS);
	for (const key of graph.order) {
		if (!negative && graph.outgoing.get(key).length) continue;
		const column = columnOf(key);
		for (let run = 0; run < RUNS; run++) if (column[run] > result[run]) result[run] = column[run];
	}
	return result;
}
function finishColumns(graph, seed, cache) {
	const columns = /* @__PURE__ */ new Map();
	for (const key of graph.order) {
		const column = new Float64Array(RUNS);
		finishColumn(column, graph.incoming.get(key).map((item) => columns.get(item)), sampledDuration(cache, seed, key, graph.durations[key]));
		columns.set(key, column);
	}
	return columns;
}
/**
* Simulate many variations of one graph. A change can only move the issues it touches and the issues after them, so every
* other finish column is reused from the base graph. The arithmetic for each issue is the same as in `simulate`: the same
* maximum, then one addition. The result is therefore the same to the last bit, and no run is skipped.
*/
function makeSimulator(base, seed, cache) {
	const baseColumns = finishColumns(base, seed, cache);
	const scratch = /* @__PURE__ */ new Map();
	return (graph) => {
		const moved = /* @__PURE__ */ new Set();
		for (const key of graph.order) {
			const before = graph.incoming.get(key);
			if (graph.durations[key] === base.durations[key] && before === base.incoming.get(key) && (moved.size === 0 || !before.some((item) => moved.has(item)))) continue;
			let column = scratch.get(key);
			if (!column) {
				column = new Float64Array(RUNS);
				scratch.set(key, column);
			}
			finishColumn(column, before.map((item) => moved.has(item) ? scratch.get(item) : baseColumns.get(item)), sampledDuration(cache, seed, key, graph.durations[key]));
			moved.add(key);
		}
		return projectFinish(graph, (key) => moved.has(key) ? scratch.get(key) : baseColumns.get(key), cache.negative);
	};
}
/** The same graph with other estimates. It returns null exactly when `prepare` would refuse those estimates. */
function withDurations(graph, durationsByIssue) {
	const durations = {};
	for (const key of graph.keys) {
		const d = durationsByIssue[key];
		if (!usableDuration(d)) return null;
		durations[key] = d;
	}
	return {
		...graph,
		durations
	};
}
/** Sorted once, then read for any number of deadlines. The mean adds the values in sorted order, as it always has. */
function sortedSamples(samples) {
	const sorted = Float64Array.from(samples).sort();
	let sum = 0;
	for (let run = 0; run < sorted.length; run++) sum += sorted[run];
	const base = {
		meanDays: sum / sorted.length,
		p50Days: nearestRankPercentile(sorted, .5),
		p80Days: nearestRankPercentile(sorted, .8),
		p95Days: nearestRankPercentile(sorted, .95)
	};
	return { summary: (deadline) => {
		if (deadline === null) return {
			...base,
			deadlineProbability: null
		};
		let low = 0;
		let high = sorted.length;
		while (low < high) {
			const mid = low + high >> 1;
			if (meetsDeadline(sorted[mid], deadline)) low = mid + 1;
			else high = mid;
		}
		return {
			...base,
			deadlineProbability: low / sorted.length
		};
	} };
}
/** The cache hangs on the input object, so a perturbed copy of an input never shares draws with the original. */
function sampleCacheFor(input) {
	const cache = sampleCache.get(input) ?? newSampleCache();
	sampleCache.set(input, cache);
	return cache;
}

// src/quant/gate.ts
const same = (a, b) => a.predecessor === b.predecessor && a.successor === b.successor;
/** Links a change removes without a recorded reason. Empty means nothing is missing. */
function unconfirmedLinks(change, confirmed = []) {
	return interventionParts(change).flatMap((part) => part.kind === "unblock-dependency" && !confirmed.some((item) => same(item, part)) ? [{
		predecessor: part.predecessor,
		successor: part.successor
	}] : []);
}

// src/quant/interpretation.ts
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

// src/quant/symbolic.ts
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
const SYMBOLIC_VERSION = "king-symbolic.1.0.0";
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
const FACTS = {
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
const specOf = (fact) => FACTS[fact];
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
/** Hours after which Jira evidence is too old. The approval service uses the same limit. */
const MAX_EVIDENCE_AGE_HOURS = 24;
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
	if (typeof value !== "string" || !Object.hasOwn(FACTS, value)) throw new Refused("unsupported", at, "This fact is not part of the policy language.");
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
		if (!Array.isArray(rule.evidence) || !rule.evidence.length || rule.evidence.length > Object.keys(FACTS).length) throw new Refused("malformed", where, "A rule must name the evidence it needs.");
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
const compare = (condition, value) => {
	if (condition.op === "eq") return value === condition.value;
	const left = value;
	const right = condition.value;
	return condition.op === "gte" ? left >= right : condition.op === "lte" ? left <= right : condition.op === "gt" ? left > right : left < right;
};
/** A value outside its range is treated as missing. It proves nothing. */
function usable(fact, value) {
	const { kind, whole } = specOf(fact);
	if (kind === "flag") return typeof value === "boolean";
	return typeof value === "number" && Number.isFinite(value) && value >= 0 && (kind !== "share" || value <= 1) && (!whole || Number.isInteger(value));
}
function readFact(facts, fact) {
	const value = Object.hasOwn(facts, fact) ? facts[fact] : null;
	if (isObject(value) && Array.isArray(value.conflicting) && value.conflicting.length > 1 && value.conflicting.every((item) => usable(fact, item))) return {
		state: "conflicting",
		values: value.conflicting
	};
	return usable(fact, value) ? {
		state: "known",
		value
	} : { state: "missing" };
}
function truth(condition, facts) {
	if (condition.op === "not") {
		const inner = truth(condition.of, facts);
		return inner === "true" ? "false" : inner === "false" ? "true" : inner;
	}
	if (condition.op === "all" || condition.op === "any") {
		const parts = condition.of.map((item) => truth(item, facts));
		const settles = condition.op === "all" ? "false" : "true";
		return parts.includes(settles) ? settles : parts.includes("conflict") ? "conflict" : parts.includes("unknown") ? "unknown" : condition.op === "all" ? "true" : "false";
	}
	const observed = readFact(facts, condition.fact);
	return observed.state === "missing" ? "unknown" : observed.state === "conflicting" ? "conflict" : compare(condition, observed.value) ? "true" : "false";
}
const OUTCOME = {
	true: "SATISFIED",
	false: "VIOLATED",
	unknown: "UNKNOWN",
	conflict: "CONFLICT"
};
function evaluateRule(rule, facts) {
	const applies = rule.when ? truth(rule.when, facts) : "true";
	if (applies === "false") return {
		applies: false,
		outcome: null
	};
	if (applies !== "true") return {
		applies: null,
		outcome: OUTCOME[applies]
	};
	const needed = rule.evidence.map((fact) => readFact(facts, fact).state);
	return {
		applies: true,
		outcome: needed.includes("conflicting") ? "CONFLICT" : needed.includes("missing") ? "UNKNOWN" : OUTCOME[truth(rule.require, facts)]
	};
}
const worst = (outcomes) => [
	"CONFLICT",
	"UNKNOWN",
	"VIOLATED"
].find((item) => outcomes.includes(item)) ?? "SATISFIED";
function evaluateFacts(inForce, facts) {
	const rules = orderedRules(inForce.policies);
	const first = rules.map(({ rule }) => evaluateRule(rule, facts));
	const applied = new Set(rules.filter((_, index) => first[index].applies).map(({ rule }) => rule.id));
	const clashing = new Set(inForce.report.conflicts.filter((item) => item.ruleIds.length > 2 || item.ruleIds.every((id) => applied.has(id))).flatMap((item) => item.ruleIds));
	return conclude(inForce, first.map(({ applies, outcome }, index) => ({
		applies,
		outcome: applies && clashing.has(rules[index].rule.id) ? "CONFLICT" : outcome
	})));
}
/**
* What follows from the result of each rule, in the fixed rule order. A saved trace
* goes through here as well, so reading one evaluates no rule a second time.
*/
function conclude({ policies, problems }, results) {
	const rules = orderedRules(policies);
	const trace = rules.map(({ rule, policy }, index) => ({
		ruleId: rule.id,
		policyId: policy.id,
		policyVersion: policy.version,
		stage: rule.stage,
		applies: results[index].applies,
		outcome: results[index].outcome
	}));
	const failed = trace.filter((item) => item.outcome !== null && item.outcome !== "SATISFIED");
	const withheldBy = failed.filter((item) => item.stage === "eligibility" || item.outcome === "CONFLICT").map((item) => item.ruleId);
	const outstanding = failed.filter((item) => item.stage === "authorization").map((item) => item.ruleId);
	const eligible = !problems.length && !withheldBy.length;
	const approvalsRequired = Math.max(1, ...rules.filter(({ rule }, index) => rule.stage === "authorization" && trace[index].applies !== false).flatMap(({ rule }) => comparisons(rule.require)).flatMap((item) => item.fact === "approvalsRecorded" && (item.op === "gte" || item.op === "eq") ? [Math.ceil(item.value)] : []));
	return {
		outcome: problems.length ? "UNKNOWN" : worst(trace.filter((item) => item.stage === "eligibility" || item.outcome === "CONFLICT").map((item) => item.outcome)),
		eligibility: eligible ? "ELIGIBLE" : "WITHHELD",
		withheldBy,
		authorization: {
			state: eligible && !outstanding.length ? "APPROVALS_RECORDED" : "NOT_AUTHORIZED",
			approvalsRequired,
			outstanding
		},
		trace
	};
}
function comparisons(condition) {
	return condition.op === "not" ? comparisons(condition.of) : condition.op === "all" || condition.op === "any" ? condition.of.flatMap(comparisons) : [condition];
}
const holds = (condition, values) => condition.op === "not" ? !holds(condition.of, values) : condition.op === "all" ? condition.of.every((item) => holds(item, values)) : condition.op === "any" ? condition.of.some((item) => holds(item, values)) : compare(condition, values.get(condition.fact));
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
			if (conditions.every((item) => holds(item, values))) return true;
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
	if (condition.op === "gte" && condition.value === 0) return `${FACTS[condition.fact].label}: any known value`;
	return `${FACTS[condition.fact].label}: ${typeof condition.value === "boolean" ? "" : `${WORDS[condition.op]} `}${formatValue(condition.fact, condition.value)}`;
}

// src/quant/policy-review.ts
/**
* Applies the symbolic policy core to the plans of one recovery search.
*
* Nothing is simulated or ranked here. The optimizer has tested the plans and the
* overlap gate has chosen among them. This file turns their results into facts,
* checks each plan against the rules, and keeps the trace. A plan that fails a
* rule is withheld. A plan that passes is not promoted.
*/
/** The user's limits, as rules. They come from the same policy object the optimizer used. */
function limitsPolicy(policy) {
	const rule = (id, title, priority, require, fact, failure, stage = "eligibility") => ({
		id,
		title,
		stage,
		priority,
		require,
		evidence: [fact],
		failure
	});
	const most = (fact, value) => ({
		op: "lte",
		fact,
		value
	});
	const yes = (fact) => ({
		op: "eq",
		fact,
		value: true
	});
	const { minDeadlineProbability: chance, maxOvertimeDays: overtime, maxCostExposure: cost, requiredApproval } = policy;
	const approvals = requiredApproval === "dual" ? 2 : 1;
	return {
		schemaVersion: POLICY_SCHEMA,
		id: "limits.search",
		version: policy.schemaVersion,
		provenance: {
			source: "user-limits",
			description: "Limits chosen for this search."
		},
		rules: [
			...policy.requireVerifiedReceipt ? [rule("limits.receipt", "The receipt was verified", 590, yes("receiptVerified"), "receiptVerified", "A verified receipt is required.")] : [],
			...chance !== null ? [rule("limits.chance", "The plan reaches the required chance", 580, {
				op: "gte",
				fact: "chanceOnPlanDate",
				value: chance
			}, "chanceOnPlanDate", `The chance is below the required ${percentText(chance)}.`)] : [],
			...policy.protectMandatoryScope ? [rule("limits.mandatory-scope", "Only optional work is deferred", 570, yes("mandatoryScopeKept"), "mandatoryScopeKept", "The plan defers work that nobody marked optional.")] : [],
			...overtime !== null ? [rule("limits.capacity", "Extra capacity stays within the limit", 560, most("overtimeDays", overtime), "overtimeDays", "The plan needs more extra capacity than allowed.")] : [],
			...cost !== null ? [rule("limits.cost", "The cost stays within the limit", 550, most("cost", cost), "cost", "The plan costs more than allowed.")] : [],
			...requiredApproval !== "none" ? [rule("limits.approval", approvals === 2 ? "Two people approve the plan" : "One person approves the plan", 480, {
				op: "gte",
				fact: "approvalsRecorded",
				value: approvals
			}, "approvalsRecorded", approvals === 2 ? "Two people must approve this plan." : "One person must approve this plan.", "authorization")] : []
		]
	};
}
/** Where the same fact was recorded twice, both records must agree. */
const agreed = (a, b) => b === void 0 || a === b ? a : a === null || b === null ? null : { conflicting: [a, b] };
function planFacts(plan, input) {
	const parts = interventionParts(plan.intervention);
	const { scope, gate } = input;
	const named = parts.flatMap((part) => part.kind === "defer-scope" ? part.issueKeys : part.kind === "unblock-dependency" ? [part.predecessor, part.successor] : "issueKey" in part ? [part.issueKey] : []);
	const affected = (plan.affectedIssues ?? []).map((item) => item.issueKey);
	const deferred = parts.flatMap((part) => part.kind === "defer-scope" ? part.issueKeys : []);
	const links = unconfirmedLinks(plan.intervention, input.confirmed).length;
	return {
		chanceOnPlanDate: agreed(plan.outcome?.deadlineProbability ?? null, plan.adjustedDeadlineProbability),
		chanceOnOriginalDate: plan.originalDeadlineProbability ?? null,
		deadlineMoveDays: parts.reduce((days, part) => days + (part.kind === "adjust-deadline" ? part.businessDays : 0), 0),
		changeCount: parts.length,
		unconfirmedOverlaps: agreed(links, gate ? gate.unconfirmed.find((item) => item.id === plan.id)?.links.length ?? 0 : void 0),
		overtimeDays: plan.overtimeDays ?? null,
		cost: plan.costImpact ?? null,
		scopeAuthorized: [...named, ...affected].every((key) => Object.hasOwn(scope, key)),
		mandatoryScopeKept: deferred.every((key) => Object.hasOwn(scope, key) && scope[key] === "optional"),
		withinEngineLimits: Array.isArray(plan.violations) ? plan.violations.length === 0 : null,
		evidenceComplete: input.retrievalState === "complete",
		evidenceIsLive: input.live,
		evidenceAgeHours: input.ageHours,
		receiptVerified: null,
		approvalsRecorded: 0,
		proposerApproved: false
	};
}
async function reviewPlans(input) {
	const rules = enforceRules(limitsPolicy(input.policy), input.organization ?? []);
	const basis = {
		algorithmVersion: SYMBOLIC_VERSION,
		...rules
	};
	const inForce = await sha256(canonicalJson(basis));
	const plans = [];
	for (const plan of input.plans) {
		const facts = planFacts(plan, input);
		const evaluation = evaluateFacts(rules, facts);
		plans.push({
			id: plan.id,
			facts,
			...evaluation,
			digest: await sha256(canonicalJson({
				rules: inForce,
				id: plan.id,
				facts,
				...evaluation
			}))
		});
	}
	const digests = plans.map(({ id, digest }) => ({
		id,
		digest
	})).sort((a, b) => a.id < b.id ? -1 : 1);
	return {
		...basis,
		plans,
		digest: await sha256(canonicalJson({
			rules: inForce,
			plans: digests
		}))
	};
}

// src/quant/intel-kernel.ts
const INTEL_LIMITS = {
	pool: 8,
	setSize: 3,
	issues: 200,
	candidatesDays: 30,
	deadlineDays: 365,
	resultPlans: 12
};
const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/;
const lex = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const labelOf = (part) => {
	switch (part.kind) {
		case "reduce-duration": return `Shorten ${part.issueKey} by ${part.days} day${part.days === 1 ? "" : "s"}`;
		case "unblock-dependency": return `Let ${part.successor} start without waiting for ${part.predecessor}`;
		case "adjust-deadline": return `Move the deadline by ${part.businessDays} business day${part.businessDays === 1 ? "" : "s"}`;
		case "defer-scope": return `Defer ${part.issueKeys.join(", ")}`;
		case "resource-reallocation": return `Reallocate ${part.days} day(s) to ${part.issueKey}`;
	}
};
const partKey = (part) => {
	const { rationale: _r, ...rest } = part;
	return canonicalJson(rest);
};
const RATIONALE = "Modeled change. The people doing the work must confirm it is possible.";
/** Build the graph input the optimizer reads. Snapshots are minimal: the math uses only keys, links, durations and dates. */
function graphInputOf(graph) {
	const done = new Set(graph.doneKeys);
	return {
		schemaVersion: "1.0.0",
		tenantSnapshotId: "intelligence",
		capturedAt: graph.capturedAt,
		projectKeys: [...new Set(graph.issueKeys.map((key) => key.slice(0, key.lastIndexOf("-"))))].sort(),
		issues: graph.issueKeys.map((issueKey) => ({
			issueKey,
			projectKey: issueKey.slice(0, issueKey.lastIndexOf("-")),
			summary: "",
			status: "",
			statusCategory: done.has(issueKey) ? "done" : "indeterminate",
			priority: null,
			dueDate: null,
			updatedAt: null,
			provenance: {
				state: "synthetic",
				source: "bundled-scenario",
				scenarioId: "intelligence"
			}
		})),
		dependencies: graph.dependencies,
		durationsByIssue: graph.durationsByIssue,
		deadline: graph.deadline
	};
}
/** Returns a problem in plain words, or null. Untrusted input never reaches the math without passing this. */
function validateIntelligenceInput(input) {
	const bad = (message) => message;
	if (!input || typeof input !== "object" || Array.isArray(input)) return bad("The request is not an object.");
	const value = input;
	const { graph, constraints } = value;
	if (!graph || typeof graph !== "object" || !Array.isArray(graph.issueKeys) || !Array.isArray(graph.dependencies) || !graph.durationsByIssue || typeof graph.durationsByIssue !== "object" || !Array.isArray(graph.doneKeys)) return bad("The graph is incomplete.");
	if (graph.issueKeys.length < 1 || graph.issueKeys.length > INTEL_LIMITS.issues) return bad(`The graph must hold between 1 and ${INTEL_LIMITS.issues} issues.`);
	if (graph.issueKeys.some((key) => typeof key !== "string" || !ISSUE_KEY.test(key)) || new Set(graph.issueKeys).size !== graph.issueKeys.length) return bad("Issue keys must be distinct Jira keys.");
	const keys = new Set(graph.issueKeys);
	if (!Number.isFinite(Date.parse(graph.capturedAt)) || graph.deadline !== null && !Number.isFinite(Date.parse(graph.deadline))) return bad("A date is not readable.");
	if (graph.doneKeys.some((key) => !keys.has(key))) return bad("A done issue is not in the graph.");
	if (Object.keys(graph.durationsByIssue).some((key) => !keys.has(key)) || graph.issueKeys.some((key) => !Object.hasOwn(graph.durationsByIssue, key))) return bad("Every issue needs exactly one duration.");
	for (const key of graph.issueKeys) {
		const d = graph.durationsByIssue[key];
		if (!d || d.kind !== "triangular" || ![
			d.optimisticDays,
			d.mostLikelyDays,
			d.pessimisticDays
		].every(finite) || d.optimisticDays < 0 || d.optimisticDays > d.mostLikelyDays || d.mostLikelyDays > d.pessimisticDays || d.pessimisticDays > 3650) return bad(`The duration of ${key} is not usable.`);
	}
	if (graph.dependencies.some((edge) => !edge || !keys.has(edge.predecessor) || !keys.has(edge.successor) || edge.predecessor === edge.successor)) return bad("A dependency names an unknown issue.");
	if (graph.dependencies.some((edge) => edge.relation !== "blocks")) return bad("Only \"blocks\" dependencies are supported.");
	if (!Number.isSafeInteger(value.seed) || value.seed < 0 || value.seed > 0xffffffff) return bad("The seed is not valid.");
	if (!["least-change", "max-chance"].includes(value.objective) || ![
		1,
		2,
		3
	].includes(value.maxSetSize)) return bad("The objective or search size is not supported.");
	if (!value.scope || typeof value.scope !== "object" || Object.keys(value.scope).some((key) => !keys.has(key) || ![
		"mandatory",
		"optional",
		"unclassified"
	].includes(value.scope[key])) || graph.issueKeys.some((key) => !Object.hasOwn(value.scope, key))) return bad("Every issue needs a scope label.");
	if (!value.evidenceSources || typeof value.evidenceSources !== "object" || Object.keys(value.evidenceSources).some((key) => !keys.has(key))) return bad("Evidence sources must belong to this graph.");
	if (!Array.isArray(value.criticalKeys) || value.criticalKeys.some((key) => !keys.has(key))) return bad("Critical issues must belong to this graph.");
	if (!["complete", "partial"].includes(value.retrievalState) || typeof value.live !== "boolean") return bad("The retrieval state is not valid.");
	if (!Array.isArray(value.candidates) || value.candidates.length > INTEL_LIMITS.pool) return bad(`At most ${INTEL_LIMITS.pool} candidate changes can be combined.`);
	const seen = /* @__PURE__ */ new Set();
	for (const part of value.candidates) {
		if (!part || typeof part !== "object") return bad("A candidate change is malformed.");
		const known = (key) => typeof key === "string" && keys.has(key);
		if (!(part.kind === "reduce-duration" ? known(part.issueKey) && finite(part.days) && part.days > 0 && part.days <= INTEL_LIMITS.candidatesDays : part.kind === "unblock-dependency" ? known(part.predecessor) && known(part.successor) && graph.dependencies.some((edge) => edge.predecessor === part.predecessor && edge.successor === part.successor) : part.kind === "adjust-deadline" ? Number.isInteger(part.businessDays) && part.businessDays >= 1 && part.businessDays <= INTEL_LIMITS.deadlineDays : part.kind === "defer-scope" ? Array.isArray(part.issueKeys) && part.issueKeys.length >= 1 && part.issueKeys.length <= 12 && part.issueKeys.every(known) && new Set(part.issueKeys).size === part.issueKeys.length : false)) return bad("A candidate change is not supported or does not match this graph.");
		const id = partKey(part);
		if (seen.has(id)) return bad("A candidate change is listed twice.");
		seen.add(id);
	}
	if (!constraints || typeof constraints !== "object" || !constraints.policy || constraints.policy.schemaVersion !== "1.0.0" || !constraints.resources || !constraints.evidence || !Array.isArray(constraints.confirmedOverlaps)) return bad("The constraints are incomplete.");
	const { policy, resources } = constraints;
	if (policy.minDeadlineProbability !== null && (!finite(policy.minDeadlineProbability) || policy.minDeadlineProbability < 0 || policy.minDeadlineProbability > 1)) return bad("The required chance must be between 0 and 1.");
	for (const limit of [
		resources.reductionDaysBudget,
		resources.maxChanges,
		resources.maxDeadlineMoveDays
	]) if (limit !== null && (!finite(limit) || limit < 0 || limit > 1e4)) return bad("A resource limit is not valid.");
	if (typeof constraints.evidence.requireMeasuredEstimates !== "boolean") return bad("The evidence requirement is not valid.");
	if (value.utility !== null && (!value.utility || !finite(value.utility.deadlineSuccess) || !finite(value.utility.completionDayPenalty) || !finite(value.utility.retainedIssue) || value.utility.completionDayPenalty < 0)) return bad("The utility is not valid.");
	return null;
}
/** `guard` runs before each plan. It can stop the work by throwing. It can never change a result. */
function makeKernel(graphInput, seed, scope, deadlineShift = 0, guard) {
	const prepared = prepare(graphInput);
	if (!prepared) return null;
	const cache = sampleCacheFor(graphInput);
	return kernelOf(prepared, seed, scope, deadlineShift, cache, makeSimulator(prepared, seed, cache), guard);
}
function kernelOf(prepared, seed, scope, deadlineShift, cache, simulate, guard) {
	const issueCount = prepared.keys.length;
	const baseDeadline = prepared.deadlineDays === null ? null : Math.max(0, prepared.deadlineDays + deadlineShift);
	const request = {
		schemaVersion: "1.0.0",
		seed,
		retrievalState: "complete",
		scopeClassifications: scope,
		interventions: [],
		maxOvertimeDays: 0,
		deadlinePriority: .6,
		scopePriority: .2
	};
	return {
		prepared,
		baseDeadline,
		issueCount,
		cache,
		stressed(durationsByIssue, shift) {
			if (!durationsByIssue) return kernelOf(prepared, seed, scope, shift, cache, simulate, guard);
			const graph = withDurations(prepared, durationsByIssue);
			if (!graph) return null;
			const own = newSampleCache(cache);
			return kernelOf(graph, seed, scope, shift, own, makeSimulator(graph, seed, own), guard);
		},
		evaluate(parts, id) {
			guard?.();
			const intervention = parts.length === 0 ? null : parts.length === 1 ? parts[0] : {
				kind: "combined",
				interventions: parts,
				rationale: RATIONALE
			};
			const applied = intervention ? applyIntervention(prepared, intervention, request) : {
				graph: prepared,
				affected: [],
				violations: [],
				scopeRetained: issueCount,
				overtimeDays: 0,
				costImpact: null
			};
			const moves = parts.reduce((sum, part) => sum + (part.kind === "adjust-deadline" ? part.businessDays : 0), 0);
			const reduction = parts.reduce((sum, part) => sum + (part.kind === "reduce-duration" ? part.days : 0), 0);
			const deferred = parts.reduce((sum, part) => sum + (part.kind === "defer-scope" ? part.issueKeys.length : 0), 0);
			const base = {
				id,
				label: parts.length ? parts.map(labelOf).join(" + ") : "No change",
				changes: parts.map(labelOf),
				changeCount: parts.length,
				deadlineMoveDays: moves,
				reductionDays: reduction,
				deferredCount: deferred,
				parts,
				refused: applied.violations.length ? applied.violations[0] : null,
				intervention,
				affectedIssues: applied.affected.map((issueKey) => ({
					issueKey,
					jiraIssueId: null
				})),
				scopeRetained: applied.scopeRetained,
				scopeRetention: applied.scopeRetained / issueCount,
				overtimeDays: applied.overtimeDays,
				costImpact: applied.costImpact,
				violations: applied.violations
			};
			if (applied.violations.length) {
				const empty = {
					meanDays: NaN,
					p50Days: NaN,
					p80Days: NaN,
					p95Days: NaN,
					deadlineProbability: null
				};
				return {
					...base,
					meanDays: NaN,
					p50Days: NaN,
					p80Days: NaN,
					chanceOriginal: null,
					chancePlan: null,
					outcome: empty,
					originalDeadlineProbability: null,
					adjustedDeadlineProbability: null,
					completion: null,
					deadline: baseDeadline
				};
			}
			const completion = simulate(applied.graph);
			const sorted = sortedSamples(completion);
			const deadline = baseDeadline === null ? null : baseDeadline + moves;
			const outcome = sorted.summary(deadline);
			const original = sorted.summary(baseDeadline);
			return {
				...base,
				meanDays: outcome.meanDays,
				p50Days: outcome.p50Days,
				p80Days: outcome.p80Days,
				chanceOriginal: original.deadlineProbability,
				chancePlan: outcome.deadlineProbability,
				outcome,
				originalDeadlineProbability: original.deadlineProbability,
				adjustedDeadlineProbability: outcome.deadlineProbability,
				completion,
				deadline
			};
		}
	};
}
/** Every subset of the pool of size 0..max, in a fixed order, so the same input always yields the same plan numbering. */
function* subsetsOf(items, max) {
	const pick = function* (start, size, chosen) {
		if (chosen.length === size) {
			yield [...chosen];
			return;
		}
		for (let index = start; index < items.length; index++) {
			chosen.push(items[index]);
			yield* pick(index + 1, size, chosen);
			chosen.pop();
		}
	};
	for (let size = 0; size <= max; size++) yield* pick(0, size, []);
}
/** Order candidates canonically, so the input order never changes the answer. */
const orderedPool = (pool) => [...pool].sort((a, b) => lex(partKey(a), partKey(b)));
const SIZE_TOLERANCE = 1e-9;
/** Plain reasons a plan may not be used, from the limits the person declared. Empty means every limit is met. */
function limitReasons(plan, constraints, sources) {
	const reasons = [];
	const { resources, evidence } = constraints;
	if (resources.maxChanges !== null && plan.changeCount > resources.maxChanges) reasons.push(`It makes ${plan.changeCount} changes and the limit is ${resources.maxChanges}.`);
	if (resources.reductionDaysBudget !== null && plan.reductionDays > resources.reductionDaysBudget + SIZE_TOLERANCE) reasons.push(`It needs ${plan.reductionDays} days of faster work and the capacity is ${resources.reductionDaysBudget}.`);
	if (resources.maxDeadlineMoveDays !== null && plan.deadlineMoveDays > resources.maxDeadlineMoveDays) reasons.push(`It moves the date by ${plan.deadlineMoveDays} days and the limit is ${resources.maxDeadlineMoveDays}.`);
	if (evidence.requireMeasuredEstimates) {
		const named = plan.parts.flatMap((part) => part.kind === "reduce-duration" ? [part.issueKey] : part.kind === "unblock-dependency" ? [part.predecessor, part.successor] : []);
		const unmeasured = [...new Set(named)].filter((key) => sources[key] !== "jira-original-estimate").sort();
		if (unmeasured.length) reasons.push(`The duration of ${unmeasured.join(", ")} is assumed, not taken from a Jira estimate.`);
	}
	if (plan.refused) reasons.push(plan.refused);
	return reasons;
}
const ruleTitles = (review) => new Map(review.policies.flatMap((policy) => policy.rules.map((rule) => [rule.id, rule.title])));
const titlesOf = (rules, entry) => (entry?.withheldBy ?? []).map((id) => `Rule not met: ${rules.get(id) ?? id}`);
/** Judge plans with the symbolic core first and then with the declared limits. A plan is eligible only when both agree. */
async function judgePlans(plans, input, confirmed = input.constraints.confirmedOverlaps) {
	const review = await reviewPlans({
		plans,
		policy: input.constraints.policy,
		gate: null,
		confirmed,
		scope: input.scope,
		retrievalState: input.retrievalState,
		live: input.live,
		ageHours: input.live ? 0 : null
	});
	const rules = ruleTitles(review);
	const entries = new Map(review.plans.map((item) => [item.id, item]));
	return {
		judged: plans.map((plan) => {
			const entry = entries.get(plan.id);
			const reasons = [...entry && entry.eligibility !== "ELIGIBLE" ? titlesOf(rules, entry) : [], ...limitReasons(plan, input.constraints, input.evidenceSources)];
			const links = unconfirmedLinks(plan.intervention, confirmed);
			return {
				plan,
				eligible: plan.refused === null && entry?.eligibility === "ELIGIBLE" && reasons.length === 0 && links.length === 0,
				reasons: [...new Set(reasons)],
				needsConfirmation: links.length > 0
			};
		}),
		review
	};
}

// src/quant/intel-robust.ts
/** The declared grid. It is part of the algorithm version: changing it changes the version. Ordered from mild to severe within each axis. */
const ROBUSTNESS_GRID = [
	{
		axis: "estimate-scale",
		value: 1.1,
		label: "All estimates 10% longer"
	},
	{
		axis: "estimate-scale",
		value: 1.25,
		label: "All estimates 25% longer"
	},
	{
		axis: "estimate-scale",
		value: 1.5,
		label: "All estimates 50% longer"
	},
	{
		axis: "estimate-scale",
		value: .9,
		label: "All estimates 10% shorter"
	},
	{
		axis: "estimate-spread",
		value: 1.25,
		label: "Uncertainty around each estimate 25% wider"
	},
	{
		axis: "estimate-spread",
		value: 1.5,
		label: "Uncertainty 50% wider"
	},
	{
		axis: "estimate-spread",
		value: 2,
		label: "Uncertainty twice as wide"
	},
	{
		axis: "critical-slip",
		value: 1.25,
		label: "Critical-path issues 25% longer"
	},
	{
		axis: "critical-slip",
		value: 1.5,
		label: "Critical-path issues 50% longer"
	},
	{
		axis: "capacity-realized",
		value: .75,
		label: "Only 75% of the planned speed-up is achieved"
	},
	{
		axis: "capacity-realized",
		value: .5,
		label: "Only half of the planned speed-up is achieved"
	},
	{
		axis: "capacity-realized",
		value: .25,
		label: "Only a quarter of the speed-up is achieved"
	},
	{
		axis: "capacity-realized",
		value: 0,
		label: "None of the planned speed-up is achieved"
	},
	{
		axis: "overlap-fails",
		value: 1,
		label: "The overlap turns out not to be possible (the link stays)"
	},
	{
		axis: "deadline-shift",
		value: -1,
		label: "The date is one business day earlier"
	},
	{
		axis: "deadline-shift",
		value: -2,
		label: "The date is two business days earlier"
	},
	{
		axis: "deadline-shift",
		value: 1,
		label: "The date is one business day later"
	}
];
const scaleDuration = (d, factor) => ({
	...d,
	optimisticDays: d.optimisticDays * factor,
	mostLikelyDays: d.mostLikelyDays * factor,
	pessimisticDays: d.pessimisticDays * factor
});
const widenDuration = (d, width) => ({
	...d,
	optimisticDays: Math.max(0, d.mostLikelyDays - (d.mostLikelyDays - d.optimisticDays) * width),
	pessimisticDays: d.mostLikelyDays + (d.pessimisticDays - d.mostLikelyDays) * width
});
function perturbGraph(graph, scenario, criticalKeys) {
	const critical = new Set(criticalKeys);
	const durationsByIssue = Object.fromEntries(graph.issueKeys.map((key) => {
		const d = graph.durationsByIssue[key];
		return [key, scenario.axis === "estimate-scale" ? scaleDuration(d, scenario.value) : scenario.axis === "estimate-spread" ? widenDuration(d, scenario.value) : scenario.axis === "critical-slip" && critical.has(key) ? scaleDuration(d, scenario.value) : d];
	}));
	return {
		...graph,
		durationsByIssue
	};
}
/** The change set that is realized under a scenario. Capacity and overlap scenarios change what a plan achieves, not what it asks. */
function realizedParts(parts, scenario) {
	if (scenario.axis === "capacity-realized") return {
		applicable: parts.some((part) => part.kind === "reduce-duration"),
		parts: parts.flatMap((part) => part.kind !== "reduce-duration" ? [part] : scenario.value === 0 ? [] : [{
			...part,
			days: part.days * scenario.value
		}])
	};
	if (scenario.axis === "overlap-fails") return {
		applicable: parts.some((part) => part.kind === "unblock-dependency"),
		parts: parts.filter((part) => part.kind !== "unblock-dependency")
	};
	return {
		applicable: true,
		parts
	};
}

// src/quant/decision-assurance.ts
/** Additive, read-only robust decision analysis. Historical ADI and receipt contracts are untouched. */
const DECISION_ASSURANCE_VERSION = "king-decision-assurance.1.2.1";
/** The previous exported version. Its certificates are verified by recomputing with 1.2.1 and removing the added fields. */
const LEGACY_DECISION_ASSURANCE_VERSION = "king-decision-assurance.1.2.0";
/** Fields 1.2.1 adds to 1.2.0 results. Nothing else differs. */
const ADDED_IN_1_2_1 = {
	plan: ["nominalPlanDateProbability", "worstTestedPlanDateProbability"],
	scenario: ["planDateProbabilities"]
};
/** The shipped policy keeps every declared scenario mandatory, exactly as 1.0.0 and 1.1.0 rechecked them. */
const DEFAULT_ACCEPTANCE_POLICY = Object.freeze({
	id: "king-acceptance.all-mandatory.1.0.0",
	diagnostic: Object.freeze([])
});
/** Three declared combined challenges added to the existing 17 single stresses. No exhaustive adversarial claim. */
const COMBINED = [
	[{
		axis: "estimate-scale",
		value: 1.25,
		label: "Estimates 25% longer"
	}, {
		axis: "critical-slip",
		value: 1.25,
		label: "Critical tasks another 25% longer"
	}],
	[{
		axis: "estimate-spread",
		value: 1.5,
		label: "Uncertainty 50% wider"
	}, {
		axis: "critical-slip",
		value: 1.25,
		label: "Critical tasks 25% longer"
	}],
	[{
		axis: "estimate-scale",
		value: 1.25,
		label: "Estimates 25% longer"
	}, {
		axis: "capacity-realized",
		value: .5,
		label: "Half of requested speed-up realized"
	}]
];
const scenarioLabel = (group) => group.map((scenario) => scenario.label).join(" + ");
/** Every declared scenario group, in the fixed evaluation order. */
const DECLARED_SCENARIOS = [...ROBUSTNESS_GRID.map((scenario) => [scenario]), ...COMBINED];
/** Reject a malformed policy, and one that would leave no mandatory scenario. */
function validateAcceptancePolicy(policy) {
	if (!policy || typeof policy !== "object" || Array.isArray(policy)) return "The acceptance policy is malformed.";
	const { id, diagnostic } = policy;
	if (Object.keys(policy).length !== 2 || typeof id !== "string" || !/^[a-z0-9][a-z0-9.-]{2,79}$/.test(id)) return "The acceptance policy needs a plain identifier.";
	const known = new Set(DECLARED_SCENARIOS.map(scenarioLabel));
	if (!Array.isArray(diagnostic) || diagnostic.some((label) => typeof label !== "string" || !known.has(label)) || new Set(diagnostic).size !== diagnostic.length) return "Every diagnostic scenario must be a distinct declared scenario.";
	if (diagnostic.length >= known.size) return "At least one declared scenario must stay mandatory.";
	return null;
}
/** Empirical upper-tail CVaR: integrate the worst (1-alpha) mass, including fractional boundary observations. */
function empiricalCvar(losses, alpha = .95) {
	if (!Number.isFinite(alpha) || alpha < 0 || alpha >= 1 || losses.length < 1 || losses.length > 1e5) throw new Error("Invalid CVaR sample or confidence.");
	const sorted = Array.from(losses);
	if (sorted.some((loss) => !Number.isFinite(loss) || loss < 0)) throw new Error("Losses must be finite nonnegative business days.");
	sorted.sort((a, b) => b - a);
	const mass = (1 - alpha) * sorted.length;
	const whole = Math.floor(mass);
	let total = 0;
	for (let i = 0; i < whole; i++) total += sorted[i];
	if (whole < sorted.length) total += (mass - whole) * sorted[whole];
	return total / mass;
}
/** Each row is an action, each column the same tested scenario. Units are expected business-day lateness. */
function minimaxRegrets(losses, eligibility) {
	if (!losses.length) return [];
	const width = losses[0].length;
	if (!width || losses.some((row) => row.length !== width || row.some((value) => !Number.isFinite(value) || value < 0))) throw new Error("Invalid aligned loss matrix.");
	if (eligibility && (eligibility.length !== losses.length || eligibility.some((row) => row.length !== width || row.some((value) => typeof value !== "boolean")))) throw new Error("Invalid eligibility matrix.");
	const best = Array.from({ length: width }, (_, s) => {
		const feasible = losses.filter((_, action) => !eligibility || eligibility[action][s]).map((row) => row[s]);
		if (!feasible.length) throw new Error("No admissible comparator in a scenario.");
		return Math.min(...feasible);
	});
	return losses.map((row) => Math.max(...row.map((loss, s) => Math.max(0, loss - best[s]))));
}
/** No weighted aggregation: maximize worst chance and retained scope; minimize CVaR and requested interventions/capacity.
*  Only ROBUST_ELIGIBLE plans take part, so a plan that fails a mandatory scenario can never dominate one that does not. */
function robustPareto(plans) {
	const robust = plans.filter((p) => p.classification === "ROBUST_ELIGIBLE");
	if (robust.some((p) => p.worstTestedProbability === null || p.cvarDays === null)) throw new Error("A robust plan needs every aligned figure.");
	const objectives = (p) => [
		-p.worstTestedProbability,
		p.cvarDays,
		p.changeCount,
		p.reductionDays,
		-p.scopeRetention
	];
	return robust.filter((p) => !robust.some((q) => {
		if (q.id === p.id) return false;
		const a = objectives(q);
		const b = objectives(p);
		return a.every((value, i) => value <= b[i]) && a.some((value, i) => value < b[i]);
	})).map((plan) => plan.id).sort();
}
/**
* Every nominally admissible plan in the bounded enumeration is evaluated in every applicable declared scenario.
* Loss is lateness against each scenario deadline before any candidate extension. Exogenous deadline shocks change that
* comparison target; a plan extension cannot manufacture lower loss.
* A partial scenario batch is discarded. An incomplete run cannot issue a recommendation.
* Scenario policy eligibility (including the required chance) is rechecked in every scenario; mandatory scenarios decide
* the plan class. Nothing is relaxed to obtain a recommendation: when no plan is ROBUST_ELIGIBLE the decision is ABSTAIN.
*/
async function analyzeDecisionAssurance(input, options = {}) {
	const now = options.now ?? (() => performance.now());
	const start = now();
	const budget = options.budgetMs ?? 12e3;
	const policy = options.acceptancePolicy ?? DEFAULT_ACCEPTANCE_POLICY;
	const search = {
		candidatePool: 0,
		maxSetSize: 0,
		enumeratedPlans: 0,
		nominallyEligiblePlans: 0,
		evaluatedPlans: 0,
		scenarioEvaluations: 0,
		reusedEvaluations: 0,
		complete: false,
		statement: "The search covers every subset of at most the declared set size drawn from the declared candidates. A recommendation is the best ROBUST_ELIGIBLE plan within that finite set and the declared scenarios; global optimality over all possible plans is not established."
	};
	const result = {
		algorithmVersion: DECISION_ASSURANCE_VERSION,
		state: "unavailable",
		reason: null,
		decision: "ABSTAIN",
		acceptancePolicy: {
			id: typeof policy?.id === "string" ? policy.id : "",
			diagnostic: Array.isArray(policy?.diagnostic) ? [...policy.diagnostic] : []
		},
		plans: [],
		recommendedId: null,
		nominalBestId: null,
		paretoIds: [],
		evaluatedScenarios: 0,
		skippedScenarios: 0,
		evaluatedCandidates: 0,
		skippedCandidates: 0,
		testedScenarios: [],
		regretScenarioCount: 0,
		search,
		requiredEvidence: [],
		alpha: .95,
		iterations: 1e3,
		notes: [
			"Read-only proposal analysis; existing human or distinct dual approvals remain required. This result never authorizes execution.",
			"CVaR is the empirical worst 5% of lateness draws, using equal weight for each evaluated scenario. Scenario weights are a test design, not probabilities of real futures.",
			"Regret compares expected lateness with the best policy-admissible action per scenario, against that scenario deadline before any candidate extension. The action set is the nominally admissible plans that can be carried out in every tested scenario. A scenario with no admissible action is left out of regret and counted. No global optimality or worst-case guarantee is established.",
			"ROBUST_ELIGIBLE plans meet every limit, including the required chance, nominally and in every mandatory scenario. NOMINALLY_ELIGIBLE plans are shown for analysis and human review only; they are never a robust recommendation.",
			"Simulation sampling uncertainty, evidence confidence, and scenario robustness are distinct. Forecast accuracy is uncalibrated."
		]
	};
	const problem = validateIntelligenceInput(input) ?? validateAcceptancePolicy(policy);
	if (problem || !Number.isFinite(budget) || budget <= 0 || budget > 18e3) return {
		...result,
		state: "invalid-input",
		reason: problem ?? "Budget must be positive and at most 18 seconds."
	};
	if (input.retrievalState !== "complete" || input.graph.deadline === null) return {
		...result,
		reason: "Complete evidence and an explicit deadline are required for lateness analysis."
	};
	if (input.graph.issueKeys.length > 100) return {
		...result,
		reason: "Decision assurance supports at most 100 issues."
	};
	const kernel = makeKernel(graphInputOf(input.graph), input.seed, input.scope);
	if (!kernel || kernel.baseDeadline === null) return {
		...result,
		reason: "A complete acyclic supported schedule is required."
	};
	const nominal = [];
	const exhausted = () => now() - start >= budget;
	const pool = orderedPool(input.candidates);
	search.candidatePool = pool.length;
	search.maxSetSize = input.maxSetSize;
	for (const parts of subsetsOf(pool, input.maxSetSize)) {
		if (exhausted()) return {
			...result,
			state: "partial",
			reason: "Budget ended during nominal evaluation; no recommendation."
		};
		nominal.push(kernel.evaluate(parts, `plan-${String(nominal.length).padStart(2, "0")}`));
	}
	search.enumeratedPlans = nominal.length;
	const { judged } = await judgePlans(nominal, input);
	const field = judged.filter((row) => row.eligible).map((row) => row.plan);
	search.nominallyEligiblePlans = field.length;
	if (!field.length) return {
		...result,
		reason: "No policy-admissible action exists. Valuation and recommendation are withheld."
	};
	const diagnostic = new Set(policy.diagnostic);
	const scenarios = DECLARED_SCENARIOS.filter((group) => group.every((scenario) => field.some((plan) => realizedParts(plan.parts, scenario).applicable)));
	const runs = [];
	let stop = null;
	for (const scenarioGroup of scenarios) {
		if (exhausted()) {
			stop = "Budget ended during scenario evaluation; no recommendation.";
			break;
		}
		let graph = input.graph;
		for (const scenario of scenarioGroup) graph = perturbGraph(graph, scenario, input.criticalKeys);
		const shift = scenarioGroup.reduce((sum, scenario) => sum + (scenario.axis === "deadline-shift" ? scenario.value : 0), 0);
		const stressed = kernel.stressed(graph.durationsByIssue, shift);
		if (!stressed || stressed.baseDeadline === null) {
			stop = `The scenario "${scenarioLabel(scenarioGroup)}" could not be modelled; no recommendation.`;
			break;
		}
		const memo = /* @__PURE__ */ new Map();
		const evaluated = [];
		for (const plan of field) {
			if (exhausted()) break;
			const parts = scenarioGroup.reduce((parts, scenario) => realizedParts(parts, scenario).parts, plan.parts);
			const key = JSON.stringify(parts);
			const seen = memo.get(key);
			if (seen) {
				search.reusedEvaluations++;
				evaluated.push({
					...seen,
					id: plan.id
				});
				continue;
			}
			const fresh = stressed.evaluate(parts, plan.id);
			memo.set(key, fresh);
			evaluated.push(fresh);
			search.scenarioEvaluations++;
		}
		if (evaluated.length !== field.length) {
			stop = "Budget ended during scenario evaluation; no recommendation.";
			break;
		}
		const judgedHere = await judgePlans(evaluated, input);
		if (exhausted()) {
			stop = "Budget ended during policy evaluation; no recommendation.";
			break;
		}
		runs.push({
			group: scenarioGroup,
			role: diagnostic.has(scenarioLabel(scenarioGroup)) ? "diagnostic" : "mandatory",
			deadline: stressed.baseDeadline,
			evaluated,
			eligible: judgedHere.judged.map((row) => row.eligible)
		});
	}
	result.evaluatedScenarios = runs.length;
	result.skippedScenarios = scenarios.length - runs.length;
	if (stop) return {
		...result,
		state: "partial",
		reason: stop,
		requiredEvidence: ["Rerun with enough computation budget to evaluate every eligible plan in every declared scenario."]
	};
	if (!runs.length) return {
		...result,
		state: "partial",
		reason: "No tested scenario applies to these plans. No recommendation."
	};
	result.evaluatedCandidates = search.evaluatedPlans = field.length;
	search.complete = true;
	const carried = (plan) => !plan.refused && !!plan.completion && plan.completion.length === 1e3;
	const lossRows = runs.map((run) => run.evaluated.map((plan) => carried(plan) ? Array.from(plan.completion, (days) => Math.max(0, days - run.deadline)) : null));
	const means = lossRows.map((row) => row.map((losses) => losses ? losses.reduce((sum, x) => sum + x, 0) / losses.length : null));
	result.testedScenarios = runs.map((run, s) => ({
		label: scenarioLabel(run.group),
		role: run.role,
		assumptions: run.group.map((scenario) => ({ ...scenario })),
		probabilities: run.evaluated.map((plan) => carried(plan) ? plan.chanceOriginal : null),
		planDateProbabilities: run.evaluated.map((plan) => carried(plan) ? plan.chancePlan : null),
		expectedLatenessDays: means[s],
		eligible: [...run.eligible]
	}));
	const everywhere = field.map((_, i) => runs.every((run) => carried(run.evaluated[i])));
	const kept = field.map((_, i) => i).filter((i) => everywhere[i]);
	const comparable = runs.map((run, s) => kept.some((i) => run.eligible[i]) ? s : -1).filter((s) => s >= 0);
	result.regretScenarioCount = comparable.length;
	const regrets = kept.length && comparable.length ? minimaxRegrets(kept.map((i) => comparable.map((s) => means[s][i])), kept.map((i) => comparable.map((s) => runs[s].eligible[i]))) : [];
	const wins = field.map(() => 0);
	for (const s of comparable) {
		const best = Math.min(...kept.filter((i) => runs[s].eligible[i]).map((i) => means[s][i]));
		for (const i of kept) if (runs[s].eligible[i] && means[s][i] === best) wins[i]++;
	}
	result.plans = field.map((plan, i) => {
		const probabilities = runs.flatMap((run) => carried(run.evaluated[i]) ? [run.evaluated[i].chanceOriginal] : []);
		const planDate = runs.flatMap((run) => carried(run.evaluated[i]) ? [run.evaluated[i].chancePlan] : []);
		const failed = runs.map((run, s) => !carried(run.evaluated[i]) || !run.eligible[i] ? s : -1).filter((s) => s >= 0);
		const failedMandatory = failed.filter((s) => runs[s].role === "mandatory");
		const k = kept.indexOf(i);
		return {
			id: plan.id,
			label: plan.label,
			classification: everywhere[i] && !failedMandatory.length ? "ROBUST_ELIGIBLE" : "NOMINALLY_ELIGIBLE",
			nominalProbability: plan.chanceOriginal,
			worstTestedProbability: probabilities.length ? Math.min(...probabilities) : null,
			bestTestedProbability: probabilities.length ? Math.max(...probabilities) : null,
			nominalPlanDateProbability: plan.chancePlan,
			worstTestedPlanDateProbability: planDate.length ? Math.min(...planDate) : null,
			cvarDays: everywhere[i] ? empiricalCvar(lossRows.flatMap((row) => row[i])) : null,
			maxRegretDays: k >= 0 && comparable.length ? regrets[k] : null,
			meanLatenessDays: everywhere[i] ? means.reduce((sum, row) => sum + row[i], 0) / runs.length : null,
			stableShare: everywhere[i] ? wins[i] / runs.length : null,
			scenarioCount: probabilities.length,
			carriedOutInAllScenarios: everywhere[i],
			failedMandatory,
			failedDiagnostic: failed.filter((s) => runs[s].role === "diagnostic"),
			changeCount: plan.changeCount,
			reductionDays: plan.reductionDays,
			scopeRetention: plan.scopeRetention,
			policyEligibleInAllScenarios: !failed.length,
			approvalRequired: input.constraints.policy.requiredApproval === "dual" ? "dual" : "human"
		};
	});
	result.nominalBestId = [...result.plans].sort((a, b) => b.nominalProbability - a.nominalProbability || a.id.localeCompare(b.id))[0].id;
	result.paretoIds = robustPareto(result.plans);
	for (const [i, plan] of result.plans.entries()) if (!plan.carriedOutInAllScenarios) {
		const s = runs.findIndex((run) => !carried(run.evaluated[i]));
		result.notes.push(`Not in the regret comparison: ${plan.label} cannot be carried out under "${result.testedScenarios[s].label}": ${runs[s].evaluated[i].refused ?? "no completion sample"}`);
	}
	result.state = "complete";
	const robust = result.plans.filter((plan) => plan.classification === "ROBUST_ELIGIBLE").sort((a, b) => (a.maxRegretDays ?? 1e400) - (b.maxRegretDays ?? 1e400) || b.worstTestedProbability - a.worstTestedProbability || a.cvarDays - b.cvarDays || a.id.localeCompare(b.id));
	if (robust.length) {
		result.decision = "ROBUST_ELIGIBLE";
		result.recommendedId = robust[0].id;
		return result;
	}
	const mandatory = runs.map((run, s) => run.role === "mandatory" ? s : -1).filter((s) => s >= 0);
	const blocking = mandatory.filter((s) => !result.plans.some((plan, i) => everywhere[i] && runs[s].eligible[i]));
	const closest = [...result.plans].sort((a, b) => a.failedMandatory.length - b.failedMandatory.length || a.id.localeCompare(b.id))[0];
	result.reason = !mandatory.length ? "No mandatory acceptance scenario applies to these plans. Abstain." : `No plan is ROBUST_ELIGIBLE: every nominally eligible plan fails at least one of ${mandatory.length} mandatory scenarios. Abstain. Nominal alternatives are shown for analysis and human review only.`;
	const named = blocking.slice(0, 5).map((s) => `Under "${result.testedScenarios[s].label}" (mandatory), no plan that can be carried out in every tested scenario meets every limit, including the required chance. A robust recommendation there needs better evidence (for example measured estimates), more capacity or a different change.`);
	if (blocking.length > 5) named.push(`${blocking.length - 5} more mandatory scenarios block every plan in the same way.`);
	if (!blocking.length && mandatory.length) named.push(`Each mandatory scenario has some passing plan, but no single plan passes all of them. The closest, ${closest.label}, fails ${closest.failedMandatory.length}.`);
	result.requiredEvidence = named;
	return result;
}

// src/quant/decision-certificate.ts
/** Optional portable sidecar. Legacy Passports, receipts and signatures retain their original formats. */
const DECISION_CERTIFICATE_SCHEMA = "king-decision-assurance-certificate-1";
const DECISION_CERTIFICATE_LIMIT_BYTES = 262144;
const HASH = /^[a-f0-9]{64}$/;
const STATEMENT = "Unsigned integrity and mathematical recomputation evidence. Jira authenticity, signer identity, formal proof and execution authorization are not established by this certificate.";
const INPUT_FIELDS = [
	"graph",
	"seed",
	"scope",
	"candidates",
	"maxSetSize",
	"objective",
	"constraints",
	"evidenceSources",
	"criticalKeys",
	"retrievalState",
	"live",
	"utility"
];
const CERTIFICATE_FIELDS = [
	"schema",
	"algorithmVersion",
	"statement",
	"passportRoot",
	"input",
	"result",
	"inputSha256",
	"resultSha256",
	"certificateSha256"
];
function exactFields(value, fields) {
	return value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === fields.length && fields.every((key) => Object.hasOwn(value, key));
}
/** Reject non-JSON values before serialization can silently coerce them; bound depth and allocation. */
function safeJson(value) {
	let count = 0;
	function visit(item, depth) {
		count++;
		if (count > 4e4 || depth > 24) return false;
		if (item === null || typeof item === "boolean") return true;
		if (typeof item === "number") return Number.isFinite(item);
		if (typeof item === "string") return item.length <= DECISION_CERTIFICATE_LIMIT_BYTES;
		if (typeof item !== "object") return false;
		if (Array.isArray(item)) return item.length <= 2e4 && item.every((child) => visit(child, depth + 1));
		if (Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) return false;
		return Object.entries(item).every(([key, child]) => ![
			"__proto__",
			"constructor",
			"prototype"
		].includes(key) && visit(child, depth + 1));
	}
	return visit(value, 0);
}
function supportedInput(value) {
	if (!safeJson(value) || !exactFields(value, INPUT_FIELDS)) return false;
	try {
		return validateIntelligenceInput(value) === null;
	} catch {
		return false;
	}
}
/** Certificates cover the shipped all-mandatory acceptance policy only; any other policy is unsupported here. */
const defaultPolicy = (result) => !!result && typeof result === "object" && canonicalJson(result.acceptancePolicy ?? null) === canonicalJson({
	id: DEFAULT_ACCEPTANCE_POLICY.id,
	diagnostic: []
});
const SUPPORTED = /* @__PURE__ */ new Set([DECISION_ASSURANCE_VERSION, LEGACY_DECISION_ASSURANCE_VERSION]);
/** Express a current result in an older version's exact shape: remove only the fields added since, and relabel it. */
function asVersion(result, version) {
	if (version === "king-decision-assurance.1.2.1") return result;
	const copy = JSON.parse(canonicalJson(result));
	copy.algorithmVersion = version;
	for (const plan of copy.plans) for (const key of ADDED_IN_1_2_1.plan) delete plan[key];
	for (const scenario of copy.testedScenarios) for (const key of ADDED_IN_1_2_1.scenario) delete scenario[key];
	return copy;
}
function unsigned(certificate) {
	const { certificateSha256: _digest, ...content } = certificate;
	return content;
}
/** Offline verification checks digests and reruns the actual bounded engine. No network or storage writes. */
async function verifyDecisionCertificate(serialized) {
	const invalid = (reason) => ({
		status: "invalid",
		reason
	});
	if (typeof serialized !== "string" || new TextEncoder().encode(serialized).length > 262144) return invalid("Certificate exceeds its byte limit.");
	let value;
	try {
		value = JSON.parse(serialized);
	} catch {
		return invalid("Certificate is not JSON.");
	}
	if (!safeJson(value) || !exactFields(value, CERTIFICATE_FIELDS)) return invalid("Certificate fields are invalid.");
	const certificate = value;
	if (certificate.schema !== "king-decision-assurance-certificate-1" || !SUPPORTED.has(certificate.algorithmVersion)) return {
		status: "unsupported-version",
		reason: "The certificate or algorithm version is unsupported."
	};
	if (certificate.statement !== STATEMENT || !supportedInput(certificate.input) || certificate.input.graph.issueKeys.length > 100 || !safeJson(certificate.result) || !certificate.result || typeof certificate.result !== "object" || certificate.result.algorithmVersion !== certificate.algorithmVersion || certificate.passportRoot !== null && (typeof certificate.passportRoot !== "string" || !HASH.test(certificate.passportRoot)) || ![
		certificate.inputSha256,
		certificate.resultSha256,
		certificate.certificateSha256
	].every((hash) => typeof hash === "string" && HASH.test(hash))) return invalid("The input, result or integrity fields are unsupported.");
	if (!defaultPolicy(certificate.result)) return {
		status: "unsupported-version",
		reason: "Only the shipped all-mandatory acceptance policy is supported."
	};
	if (certificate.result.state !== "complete") return {
		status: "incomplete",
		reason: "Incomplete analysis cannot establish a complete certificate."
	};
	if (await sha256(canonicalJson(certificate.input)) !== certificate.inputSha256 || await sha256(canonicalJson(certificate.result)) !== certificate.resultSha256 || await sha256(canonicalJson(unsigned(certificate))) !== certificate.certificateSha256) return {
		status: "tampered",
		reason: "An input, result or certificate SHA-256 does not match."
	};
	try {
		const recomputed = await analyzeDecisionAssurance(certificate.input);
		if (recomputed.state !== "complete") return {
			status: "incomplete",
			reason: "Independent bounded recomputation did not complete. No verification success is established."
		};
		if (canonicalJson(asVersion(recomputed, certificate.algorithmVersion)) !== canonicalJson(certificate.result)) return {
			status: "tampered",
			reason: "The mathematical result does not match independent recomputation."
		};
		return {
			status: "verified",
			reason: STATEMENT
		};
	} catch {
		return invalid("The certificate could not be independently recomputed.");
	}
}

// verifier/assurance/src/cli.ts
/** Offline read-only sidecar verifier. Writes only the verification status to stdout. */
async function main() {
	const [command, file, ...extra] = process.argv.slice(2);
	if (command !== "verify" || !file || extra.length) {
		console.error("Usage: node king-assurance-verify.mjs verify <certificate.json>");
		return 64;
	}
	try {
		const stat = statSync(file);
		if (!stat.isFile() || stat.size > 262144) {
			console.log(JSON.stringify({
				status: "invalid",
				reason: "A regular certificate file of at most 256 KiB is required."
			}));
			return 1;
		}
		const result = await verifyDecisionCertificate(readFileSync(file, "utf8"));
		console.log(JSON.stringify(result));
		return result.status === "verified" ? 0 : result.status === "incomplete" ? 2 : 1;
	} catch {
		console.log(JSON.stringify({
			status: "invalid",
			reason: "The certificate could not be read or independently recomputed."
		}));
		return 1;
	}
}
main().then((code) => {
	process.exitCode = code;
});

export {  };