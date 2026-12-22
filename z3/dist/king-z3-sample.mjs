import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import v8 from "node:v8";
import vm from "node:vm";
import { init } from "z3-solver";
import { Worker } from "node:worker_threads";
// ../../src/quant/calendar.ts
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
const ALGORITHM_VERSION = "king-quant-3b.1.0.1";
const MONTE_CARLO_RUNS = 1e3;
const MAX_NODES = 1e3;
const MAX_EDGES = 12e3;
const MAX_DURATION_DAYS = 3650;
const lexical$2 = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const issue = (code, keys, message) => ({
	code,
	issueKeys: [...new Set(keys)].sort(),
	message
});
const finite = (value) => typeof value === "number" && Number.isFinite(value);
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
function normalizeGraph(input) {
	const nodes = (Array.isArray(input?.issues) ? input.issues : []).map((item) => item?.issueKey).filter((key) => typeof key === "string").sort();
	const validation = [];
	const counts = /* @__PURE__ */ new Map();
	for (const key of nodes) counts.set(key, (counts.get(key) ?? 0) + 1);
	for (const [key, count] of counts) if (count > 1) validation.push(issue("DUPLICATE_ISSUE", [key], `Issue ${key} appears more than once.`));
	if (nodes.length > MAX_NODES || (input?.dependencies?.length ?? 0) > MAX_EDGES) validation.push(issue("INVALID_INPUT", [], "Graph exceeds the supported node or edge bound."));
	const nodeSet = new Set(nodes);
	const missing = /* @__PURE__ */ new Set();
	const edgeMap = /* @__PURE__ */ new Map();
	let unrelated = 0;
	for (const edge of Array.isArray(input?.dependencies) ? input.dependencies : []) {
		if (!edge || edge.relation !== "blocks") {
			unrelated += 1;
			continue;
		}
		if (typeof edge.predecessor !== "string" || typeof edge.successor !== "string") {
			validation.push(issue("INVALID_INPUT", [], "A dependency edge has invalid endpoint keys."));
			continue;
		}
		if (edge.predecessor === edge.successor) {
			validation.push(issue("SELF_DEPENDENCY", [edge.predecessor], "An issue cannot block itself."));
			continue;
		}
		for (const endpoint of [edge.predecessor, edge.successor]) if (!nodeSet.has(endpoint)) missing.add(endpoint);
		const key = `${edge.predecessor}\u0000${edge.successor}`;
		if (!edgeMap.has(key)) edgeMap.set(key, edge);
	}
	for (const endpoint of missing) validation.push(issue("MISSING_ENDPOINT", [endpoint], `Dependency endpoint ${endpoint} is outside the retrieved issue set.`));
	const edges = [...edgeMap.values()].sort((a, b) => lexical$2(a.predecessor, b.predecessor) || lexical$2(a.successor, b.successor));
	const outgoing = new Map(nodes.map((key) => [key, []]));
	const incoming = new Map(nodes.map((key) => [key, []]));
	for (const edge of edges) {
		if (!nodeSet.has(edge.predecessor) || !nodeSet.has(edge.successor)) continue;
		outgoing.get(edge.predecessor).push(edge.successor);
		incoming.get(edge.successor).push(edge.predecessor);
	}
	for (const list of [...outgoing.values(), ...incoming.values()]) list.sort();
	let index = 0;
	const indices = /* @__PURE__ */ new Map();
	const low = /* @__PURE__ */ new Map();
	const stack = [];
	const onStack = /* @__PURE__ */ new Set();
	const cycles = [];
	const visit = (node) => {
		indices.set(node, index);
		low.set(node, index);
		index += 1;
		stack.push(node);
		onStack.add(node);
		for (const next of outgoing.get(node) ?? []) if (!indices.has(next)) {
			visit(next);
			low.set(node, Math.min(low.get(node), low.get(next)));
		} else if (onStack.has(next)) low.set(node, Math.min(low.get(node), indices.get(next)));
		if (low.get(node) === indices.get(node)) {
			const component = [];
			let member = "";
			do {
				member = stack.pop();
				onStack.delete(member);
				component.push(member);
			} while (member !== node);
			if (component.length > 1) cycles.push(component.sort());
		}
	};
	for (const node of nodes) if (!indices.has(node)) visit(node);
	cycles.sort((a, b) => lexical$2(a[0], b[0]));
	for (const component of cycles) validation.push(issue("CYCLE", component, `Blocking dependency cycle: ${component.join(" → ")}.`));
	const indegree = new Map(nodes.map((key) => [key, (incoming.get(key) ?? []).length]));
	const ready = nodes.filter((key) => indegree.get(key) === 0);
	const order = [];
	while (ready.length) {
		const node = ready.shift();
		order.push(node);
		for (const next of outgoing.get(node) ?? []) {
			indegree.set(next, indegree.get(next) - 1);
			if (indegree.get(next) === 0) {
				ready.push(next);
				ready.sort();
			}
		}
	}
	const reachCount = (start, adjacency) => {
		const reached = /* @__PURE__ */ new Set();
		const pending = [...adjacency.get(start) ?? []];
		while (pending.length) {
			const next = pending.pop();
			if (reached.has(next)) continue;
			reached.add(next);
			pending.push(...adjacency.get(next) ?? []);
		}
		return reached.size;
	};
	const blastRadius = Object.fromEntries(nodes.map((key) => [key, {
		upstream: reachCount(key, incoming),
		downstream: reachCount(key, outgoing)
	}]));
	return {
		nodes: [...new Set(nodes)],
		edges,
		order,
		cycles,
		missing: [...missing].sort(),
		issues: validation,
		unrelated,
		incoming,
		outgoing,
		blastRadius
	};
}
function validDuration(value) {
	if (!value || typeof value !== "object") return false;
	const duration = value;
	return duration.kind === "triangular" && finite(duration.optimisticDays) && finite(duration.mostLikelyDays) && finite(duration.pessimisticDays) && duration.optimisticDays >= 0 && duration.optimisticDays <= duration.mostLikelyDays && duration.mostLikelyDays <= duration.pessimisticDays && duration.pessimisticDays <= MAX_DURATION_DAYS && (duration.source === "jira-original-estimate" || duration.source === "human-estimate") && typeof duration.assumptionId === "string" && duration.assumptionId.length > 0 && duration.assumptionId.length <= 160;
}
function computeCpm(graph, durations, inputHash, deadlineMet, version) {
	const timing = /* @__PURE__ */ new Map();
	for (const key of graph.order) {
		const es = Math.max(0, ...(graph.incoming.get(key) ?? []).map((predecessor) => timing.get(predecessor)?.ef ?? 0));
		timing.set(key, {
			es,
			ef: es + durations[key].mostLikelyDays,
			ls: 0,
			lf: 0
		});
	}
	const durationDays = Math.max(0, ...[...timing.values()].map((item) => item.ef));
	for (const key of [...graph.order].reverse()) {
		const item = timing.get(key);
		const successors = (graph.outgoing.get(key) ?? []).map((successor) => timing.get(successor).ls);
		item.lf = successors.length ? Math.min(...successors) : durationDays;
		item.ls = item.lf - durations[key].mostLikelyDays;
	}
	const nodeTimings = graph.nodes.map((issueKey) => {
		const item = timing.get(issueKey);
		const slackDays = Math.max(0, item.ls - item.es);
		return {
			issueKey,
			earliestStartDays: item.es,
			earliestFinishDays: item.ef,
			latestStartDays: item.ls,
			latestFinishDays: item.lf,
			slackDays,
			critical: slackDays < 1e-9
		};
	});
	const criticalSinks = graph.order.filter((key) => timing.get(key).ef === durationDays && nodeTimings.find((node) => node.issueKey === key)?.critical);
	const criticalPath = [];
	let pathCursor = criticalSinks[0];
	while (pathCursor) {
		criticalPath.push(pathCursor);
		pathCursor = (graph.incoming.get(pathCursor) ?? []).filter((key) => nodeTimings.find((node) => node.issueKey === key)?.critical && Math.abs(timing.get(key).ef - timing.get(pathCursor).es) < 1e-9).sort()[0];
	}
	criticalPath.reverse();
	return {
		state: "computed",
		inputHash,
		algorithmVersion: version,
		projectDurationDays: durationDays,
		deadlineMet,
		criticalPath,
		nodeTimings
	};
}
function sampleTriangularValue(value, duration) {
	const { optimisticDays: min, mostLikelyDays: mode, pessimisticDays: max } = duration;
	if (max === min) return min;
	return value < (mode - min) / (max - min) ? min + Math.sqrt(value * (max - min) * (mode - min)) : max - Math.sqrt((1 - value) * (max - min) * (max - mode));
}
function firstMulberry32(seed) {
	let value = (seed >>> 0) + 0x6d2b79f5 >>> 0;
	value = Math.imul(value ^ value >>> 15, value | 1);
	value ^= value + Math.imul(value ^ value >>> 7, value | 61);
	return ((value ^ value >>> 14) >>> 0) / 4294967296;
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
const newDrawCache = () => ({
	uniforms: /* @__PURE__ */ new Map(),
	samples: /* @__PURE__ */ new Map()
});
/** One uniform per run. FNV-1a gives each canonical issue/run pair a stable Mulberry32 stream (common random numbers). */
function issueUniforms(seed, issueKey, cache) {
	const id = `${seed} ${issueKey}`;
	const known = cache.uniforms.get(id);
	if (known) return known;
	const codes = Array.from(issueKey, (char) => char.charCodeAt(0));
	const out = new Float64Array(MONTE_CARLO_RUNS);
	for (let run = 0; run < MONTE_CARLO_RUNS; run += 1) {
		let hash = (seed ^ run) >>> 0;
		for (let index = 0; index < codes.length; index += 1) hash = Math.imul(hash ^ codes[index], 16777619);
		out[run] = firstMulberry32(hash >>> 0);
	}
	cache.uniforms.set(id, out);
	return out;
}
function durationSamples(seed, issueKey, duration, cache) {
	const id = `${seed} ${issueKey} ${duration.optimisticDays} ${duration.mostLikelyDays} ${duration.pessimisticDays}`;
	const known = cache.samples.get(id);
	if (known) return known;
	const uniforms = issueUniforms(seed, issueKey, cache);
	const out = new Float64Array(MONTE_CARLO_RUNS);
	for (let run = 0; run < MONTE_CARLO_RUNS; run += 1) out[run] = sampleTriangularValue(uniforms[run], duration);
	cache.samples.set(id, out);
	return out;
}
function simulate(graph, durations, remainingDays, inputHash, seed, version, cache) {
	const samples = new Float64Array(MONTE_CARLO_RUNS);
	const finishes = /* @__PURE__ */ new Map();
	for (const key of graph.order) {
		const finish = new Float64Array(MONTE_CARLO_RUNS);
		for (const predecessor of graph.incoming.get(key) ?? []) {
			const before = finishes.get(predecessor);
			for (let run = 0; run < MONTE_CARLO_RUNS; run += 1) if (before[run] > finish[run]) finish[run] = before[run];
		}
		const duration = durationSamples(seed, key, durations[key], cache);
		for (let run = 0; run < MONTE_CARLO_RUNS; run += 1) {
			finish[run] += duration[run];
			if (finish[run] > samples[run]) samples[run] = finish[run];
		}
		finishes.set(key, finish);
	}
	samples.sort();
	const completionDays = {
		p50Days: nearestRankPercentile(samples, .5),
		p80Days: nearestRankPercentile(samples, .8),
		p95Days: nearestRankPercentile(samples, .95)
	};
	const deadlineSuccessProbability = remainingDays === null ? null : samples.filter((duration) => meetsDeadline(duration, remainingDays, version)).length / MONTE_CARLO_RUNS;
	return {
		state: "computed",
		inputHash,
		algorithmVersion: version,
		seed: seed >>> 0,
		runCount: MONTE_CARLO_RUNS,
		completionDays,
		deadlineSuccessProbability,
		resultHash: "",
		validationIssues: []
	};
}
/** Pure graph/schedule analysis. The only platform primitive used is Web Crypto for SHA-256. */
async function analyzeGraph(input, options) {
	const version = options.version ?? "king-quant-3b.1.0.1";
	const graph = normalizeGraph(input);
	const issueKeys = graph.nodes;
	const durations = {};
	for (const key of issueKeys) {
		const duration = input?.durationsByIssue?.[key];
		if (!duration) graph.issues.push(issue("MISSING_DURATION", [key], `No duration evidence or user assumption exists for ${key}.`));
		else if (!validDuration(duration)) graph.issues.push(issue("INVALID_DURATION", [key], `Duration for ${key} is outside the validated business-day bounds.`));
		else durations[key] = duration;
	}
	const modeledDurations = Object.values(durations);
	if (modeledDurations.length > 0 && modeledDurations.every((duration) => duration.optimisticDays === duration.pessimisticDays)) graph.issues.push(issue("DURATION_UNCERTAINTY_NOT_MODELED", issueKeys, "All durations are point estimates; percentile spread and deadline probability do not model duration uncertainty."));
	const inputHash = await sha256(canonicalJson({
		schemaVersion: input.schemaVersion,
		capturedAt: input.capturedAt,
		projectKeys: [...input.projectKeys].sort(),
		issues: [...input.issues].map((item) => ({
			issueKey: item.issueKey,
			projectKey: item.projectKey
		})).sort((a, b) => lexical$2(a.issueKey, b.issueKey)),
		dependencies: graph.edges,
		durationsByIssue: Object.fromEntries(Object.entries(durations).sort(([a], [b]) => lexical$2(a, b))),
		deadline: input.deadline
	}));
	const issues = [...graph.issues].sort((a, b) => lexical$2(a.code, b.code) || lexical$2(a.issueKeys.join(), b.issueKeys.join()));
	const partial = options.retrieval.state === "partial";
	const empty = graph.nodes.length === 0;
	const structurallyInvalid = graph.nodes.length > MAX_NODES || graph.edges.length > MAX_EDGES || graph.cycles.length > 0 || graph.missing.length > 0 || issues.some((item) => [
		"DUPLICATE_ISSUE",
		"SELF_DEPENDENCY",
		"INVALID_INPUT"
	].includes(item.code));
	const allDurations = graph.nodes.length > 0 && graph.nodes.every((key) => Boolean(durations[key]));
	let cpm = null;
	let monteCarlo = null;
	if (!partial && !empty && !structurallyInvalid && allDurations) {
		const pointDurations = Object.fromEntries(Object.entries(durations).map(([key, value]) => [key, {
			...value,
			optimisticDays: value.mostLikelyDays,
			pessimisticDays: value.mostLikelyDays
		}]));
		const remainingDays = businessDaysRemaining(input.capturedAt, input.deadline);
		cpm = computeCpm(graph, pointDurations, inputHash, null, version);
		if (remainingDays !== null && cpm.state === "computed") cpm.deadlineMet = meetsDeadline(cpm.projectDurationDays, remainingDays, version);
		const seed = options.seed >>> 0;
		monteCarlo = simulate(graph, durations, remainingDays, inputHash, seed, version, options.draws ?? newDrawCache());
		monteCarlo.resultHash = await sha256(canonicalJson({
			inputHash,
			algorithmVersion: version,
			seed,
			runCount: MONTE_CARLO_RUNS,
			completionDays: monteCarlo.completionDays,
			deadlineSuccessProbability: monteCarlo.deadlineSuccessProbability
		}));
	}
	return {
		schemaVersion: "1.0.0",
		algorithmVersion: version,
		state: empty ? "empty" : partial ? "partial" : structurallyInvalid ? "invalid-input" : !allDurations ? "insufficient-evidence" : "complete",
		capturedAt: input.capturedAt,
		retrieval: options.retrieval,
		inputHash,
		graph: {
			nodeCount: graph.nodes.length,
			edgeCount: graph.edges.length,
			unrelatedLinkCount: graph.unrelated,
			externalDependencyCount: graph.missing.length,
			missingNodes: graph.missing,
			cycleComponents: graph.cycles,
			topologicalOrder: graph.order,
			blastRadiusByIssue: graph.blastRadius
		},
		cpm,
		monteCarlo,
		validationIssues: issues,
		evidence: {
			issues: [...options.evidence].sort((a, b) => lexical$2(a.key, b.key)),
			dependencies: graph.edges,
			durationAssumptions: Object.values(durations).filter((duration) => duration.source === "human-estimate").map((duration) => duration.assumptionId).sort(),
			deadline: input.deadline,
			calendar: "UTC business days, Monday-Friday, 8 hours per day; no holiday calendar",
			durationConversion: "Jira original estimate seconds ÷ 28,800 = business days; effort is treated as elapsed task duration without a resource calendar",
			percentileMethod: "nearest-rank: sorted[ceil(p*n)-1]"
		}
	};
}
// ../../src/quant/phase3b.ts
const PHASE3B_VERSION = "king-phase3b.1.0.0";
const lexical$1 = (a, b) => a < b ? -1 : a > b ? 1 : 0;
async function createMathReceipt(input, analysis, seed) {
	const normalizedInput = {
		capturedAt: input.capturedAt,
		projectKeys: [...input.projectKeys].sort(),
		issueKeys: input.issues.map((x) => x.issueKey).sort(),
		dependencies: [...analysis.evidence.dependencies].sort((a, b) => lexical$1(canonicalJson(a), canonicalJson(b))),
		durationsByIssue: Object.fromEntries(Object.entries(input.durationsByIssue).sort(([a], [b]) => lexical$1(a, b))),
		deadline: input.deadline,
		seed: seed >>> 0,
		runCount: MONTE_CARLO_RUNS,
		calendar: "UTC weekdays Monday-Friday; 8 hours/business day; no holidays",
		percentileMethod: "nearest-rank ceil(p*n)-1"
	};
	const graphSnapshotSha256 = await sha256(canonicalJson({
		issueKeys: normalizedInput.issueKeys,
		dependencies: normalizedInput.dependencies
	}));
	const result = {
		state: analysis.state,
		cpm: analysis.cpm,
		monteCarlo: analysis.monteCarlo
	};
	const mathematicalResultHash = await sha256(canonicalJson({
		schemaVersion: "1.0.0",
		algorithmVersion: analysis.algorithmVersion,
		normalizedInput,
		graphSnapshotSha256,
		result
	}));
	return {
		schemaVersion: "1.0.0",
		algorithmVersion: PHASE3B_VERSION,
		engineVersion: analysis.algorithmVersion,
		normalizedInput,
		graphSnapshotSha256,
		mathematicalResultHash,
		result
	};
}
// ../../src/quant/interpretation.ts
/** "99.9" becomes 0.999. Plain division gives 0.9990000000000001, which a 99.9% plan misses. */
const shareFromPercent = (percent) => Number((percent / 100).toPrecision(15));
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
const specOf$1 = (fact) => FACTS[fact];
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
const ID$1 = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){0,7}$/;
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
	const flag = specOf$1(fact).kind === "flag";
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
	if (typeof raw.id !== "string" || !ID$1.test(raw.id) || raw.id.length > 80) throw new Refused("malformed", at, "The policy identifier is not valid.");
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
		if (typeof rule.id !== "string" || !ID$1.test(rule.id) || rule.id.length > 80) throw new Refused("malformed", where, "The rule identifier is not valid.");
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
const compare$2 = (condition, value) => {
	if (condition.op === "eq") return value === condition.value;
	const left = value;
	const right = condition.value;
	return condition.op === "gte" ? left >= right : condition.op === "lte" ? left <= right : condition.op === "gt" ? left > right : left < right;
};
/** A value outside its range is treated as missing. It proves nothing. */
function usable(fact, value) {
	const { kind, whole } = specOf$1(fact);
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
	return observed.state === "missing" ? "unknown" : observed.state === "conflicting" ? "conflict" : compare$2(condition, observed.value) ? "true" : "false";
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
const holds$1 = (condition, values) => condition.op === "not" ? !holds$1(condition.of, values) : condition.op === "all" ? condition.of.every((item) => holds$1(item, values)) : condition.op === "any" ? condition.of.some((item) => holds$1(item, values)) : compare$2(condition, values.get(condition.fact));
/**
* Values that stand for all values of one fact. Limits cut the number line into
* pieces, and no comparison changes inside a piece. So each limit and one value
* from each piece cover every case.
*/
function samples(fact, limits) {
	const { kind, whole } = specOf$1(fact);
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
	const { kind } = specOf$1(fact);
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
/** Characters of source, rules per policy, nested brackets, and problems reported at once. */
const KDPL_LIMITS = {
	source: 16e3,
	rules: 32,
	nesting: 16,
	diagnostics: 20,
	decimals: 4
};
/** The name of each fact in the language. These names are part of the language version. */
const VOCABULARY = {
	"chance.plan": "chanceOnPlanDate",
	"chance.original": "chanceOnOriginalDate",
	"deadline.move": "deadlineMoveDays",
	"overlap.unconfirmed": "unconfirmedOverlaps",
	"changes.count": "changeCount",
	"capacity.extra": "overtimeDays",
	"cost.total": "cost",
	"scope.authorized": "scopeAuthorized",
	"scope.mandatory-kept": "mandatoryScopeKept",
	"model.feasible": "withinEngineLimits",
	"evidence.complete": "evidenceComplete",
	"evidence.live": "evidenceIsLive",
	"evidence.age": "evidenceAgeHours",
	"receipt.verified": "receiptVerified",
	"approvals.recorded": "approvalsRecorded",
	"approvals.by-proposer": "proposerApproved"
};
const NAME_OF = Object.fromEntries(Object.entries(VOCABULARY).map(([name, fact]) => [fact, name]));
const APPROVAL_FACTS = /* @__PURE__ */ new Set(["approvalsRecorded", "proposerApproved"]);
const specOf = (fact) => FACTS[fact];
const unitOf = (fact) => ({
	share: "%",
	hours: "hours",
	days: "days",
	flag: "flag"
})[specOf(fact).kind] ?? "";
var Problem = class extends Error {
	code;
	span;
	constructor(code, span, message) {
		super(message);
		this.code = code;
		this.span = span;
	}
};
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufffd]/;
/** Every step takes at least one character, so the work grows with the length only. */
function tokenize(source) {
	const tokens = [];
	const problems = [];
	let at = 0;
	const take = (pattern) => {
		pattern.lastIndex = at;
		return pattern.exec(source)?.[0] ?? null;
	};
	const push = (kind, text) => {
		tokens.push({
			kind,
			text,
			start: at,
			end: at + text.length
		});
		at += text.length;
	};
	const hidden = (text) => {
		const found = HIDDEN.exec(text);
		if (found) problems.push(new Problem("KDPL103", {
			start: at + found.index,
			end: at + found.index + 1
		}, "This text holds a hidden or control character. Remove it."));
	};
	while (at < source.length) {
		const space = take(/[ \t\r\n]+/y);
		if (space) {
			at += space.length;
			continue;
		}
		const comment = take(/#[^\n]*/y);
		if (comment) {
			hidden(comment.replace(/\r$/, ""));
			push("comment", comment);
			continue;
		}
		const quoted = take(/"(?:[^"\\\n]|\\["\\])*"/y);
		if (quoted) {
			hidden(quoted);
			push("string", quoted);
			continue;
		}
		const word = take(/[A-Za-z][A-Za-z0-9._-]*/y);
		if (word) {
			push("word", word);
			continue;
		}
		const number = take(/\d[\d.]*/y);
		if (number) {
			push("number", number);
			continue;
		}
		const symbol = take(/>=|<=|[<>=%(){}]/y);
		if (symbol) {
			push("symbol", symbol);
			continue;
		}
		if (source[at] === "\"") {
			const rest = take(/"[^\n]*/y);
			problems.push(new Problem("KDPL102", {
				start: at,
				end: at + rest.length
			}, "This text needs a closing quotation mark on the same line. Inside it, write \\\" for a quotation mark and \\\\ for a backslash."));
			at += rest.length;
			continue;
		}
		const symbolText = String.fromCodePoint(source.codePointAt(at));
		problems.push(new Problem("KDPL101", {
			start: at,
			end: at + symbolText.length
		}, HIDDEN.test(symbolText) ? "There is a hidden or control character here. Remove it." : symbolText === "-" ? "Numbers cannot be negative in this language." : `“${symbolText}” is not part of the language.`));
		at += symbolText.length;
	}
	return {
		tokens,
		problems
	};
}
const OPERATORS = {
	">=": "gte",
	"<=": "lte",
	">": "gt",
	"<": "lt",
	"=": "eq"
};
const SYMBOL_OF = {
	gte: ">=",
	lte: "<=",
	gt: ">",
	lt: "<",
	eq: "="
};
const REMOVALS = /* @__PURE__ */ new Set([
	"allow",
	"approve",
	"authorize",
	"bypass",
	"delete",
	"disable",
	"except",
	"execute",
	"exempt",
	"grant",
	"ignore",
	"override",
	"permit",
	"remove",
	"run",
	"skip",
	"waive"
]);
var Parser = class {
	tokens;
	length;
	at = 0;
	problems = [];
	constructor(tokens, length) {
		this.tokens = tokens;
		this.length = length;
	}
	get next() {
		return this.tokens[this.at];
	}
	get span() {
		return this.next ?? {
			start: this.length,
			end: this.length
		};
	}
	get shown() {
		return this.next ? `“${this.next.text.length > 40 ? `${this.next.text.slice(0, 40)}…` : this.next.text}”` : "the end of the text";
	}
	is(text) {
		return this.next?.text === text && this.next.kind !== "string";
	}
	wrong(expected) {
		const { next } = this;
		if (next?.kind === "word" && REMOVALS.has(next.text.toLowerCase())) throw new Problem("KDPL401", next, `“${next.text}” is not an operation of this language. A policy can only add requirements. It cannot switch off a built-in rule, approve a plan or carry one out.`);
		throw new Problem("KDPL201", this.span, `Expected ${expected}, but found ${this.shown}.`);
	}
	take(text) {
		if (!this.is(text)) this.wrong(`“${text}”`);
		return this.tokens[this.at++];
	}
	kind(kind, expected) {
		if (this.next?.kind !== kind) this.wrong(expected);
		return this.tokens[this.at++];
	}
	text(expected) {
		const token = this.kind("string", expected);
		return {
			start: token.start,
			end: token.end,
			text: token.text.slice(1, -1).replace(/\\(["\\])/g, "$1")
		};
	}
	name(expected) {
		const { start, end, text } = this.kind("word", expected);
		return {
			start,
			end,
			text
		};
	}
	document() {
		try {
			const { start } = this.take("kdpl");
			const version = this.kind("number", `the language version 1.0`);
			if (version.text !== "1.0") throw new Problem("KDPL203", version, `Language version ${version.text} is not supported. This app reads version 1.0.`);
			this.take("policy");
			const id = this.name("a policy identifier, such as release.guardrails");
			this.take("version");
			const { start: from, end: to, text } = this.kind("number", "a policy version, such as 1.0.0");
			const title = this.text("a policy title in quotation marks");
			this.take("{");
			const rules = [];
			do {
				const rule = this.recover();
				if (rule) rules.push(rule);
			} while (this.next && !this.is("}"));
			if (!this.problems.length) {
				this.take("}");
				if (this.next) throw new Problem("KDPL204", this.next, `The policy has ended, so ${this.shown} does not belong here. A text holds one policy.`);
			}
			return this.problems.length ? null : {
				start,
				end: this.length,
				language: "1.0",
				id,
				version: {
					start: from,
					end: to,
					text
				},
				title,
				rules
			};
		} catch (error) {
			if (!(error instanceof Problem)) throw error;
			this.problems.push(error);
			return null;
		}
	}
	/** One broken rule should not hide the problems in the next. Always moves forward. */
	recover() {
		const from = this.at;
		try {
			return this.rule();
		} catch (error) {
			if (!(error instanceof Problem)) throw error;
			this.problems.push(error);
			this.at = Math.max(this.at, from + 1);
			while (this.next && !((this.is("rule") || this.is("approval")) && this.tokens[this.at + 1]?.kind === "word")) this.at += 1;
			return null;
		}
	}
	rule() {
		if (!this.is("rule") && !this.is("approval")) this.wrong("“rule” or “approval”");
		const head = this.tokens[this.at++];
		const id = this.name("a rule identifier, such as enough-chance");
		const title = this.text("a rule title in quotation marks");
		this.take("{");
		let priority = null;
		if (this.is("priority")) {
			this.at += 1;
			const token = this.kind("number", "a whole number from 0 to 999");
			priority = {
				start: token.start,
				end: token.end,
				value: /^\d{1,3}$/.test(token.text) ? Number(token.text) : NaN
			};
		}
		let when = null;
		if (this.is("when")) {
			this.at += 1;
			when = this.condition(0);
		}
		this.take("require");
		const require = this.condition(0);
		this.take("otherwise");
		const otherwise = this.text("one sentence in quotation marks");
		return {
			start: head.start,
			end: this.take("}").end,
			kind: head.text,
			id,
			title,
			priority,
			when,
			require,
			otherwise
		};
	}
	condition(depth) {
		return this.group("or", "any", () => this.group("and", "all", () => this.part(depth)));
	}
	group(word, type, part) {
		const of = [part()];
		while (this.is(word)) {
			this.at += 1;
			of.push(part());
		}
		if (of.length === 1) return of[0];
		return {
			type,
			start: of[0].start,
			end: of.at(-1).end,
			of: of.flatMap((item) => item.type === type ? item.of : [item])
		};
	}
	part(depth) {
		if (depth >= KDPL_LIMITS.nesting) throw new Problem("KDPL202", this.span, `A condition may hold ${KDPL_LIMITS.nesting} levels of brackets and “not”.`);
		if (this.is("not")) {
			const { start } = this.tokens[this.at++];
			const of = this.part(depth + 1);
			return {
				type: "not",
				start,
				end: of.end,
				of
			};
		}
		if (this.is("(")) {
			this.at += 1;
			const inner = this.condition(depth + 1);
			this.take(")");
			return inner;
		}
		const token = this.name("a fact, such as chance.plan");
		const factSpan = {
			start: token.start,
			end: token.end
		};
		if ([
			"and",
			"or",
			"is",
			"require",
			"otherwise",
			"when",
			"rule",
			"approval",
			"priority"
		].includes(token.text)) {
			this.at -= 1;
			this.wrong("a fact, such as chance.plan");
		}
		if (this.is("is")) {
			this.at += 1;
			if (!this.is("yes") && !this.is("no")) this.wrong("“yes” or “no”");
			const answer = this.tokens[this.at++];
			return {
				type: "compare",
				start: token.start,
				end: answer.end,
				fact: token.text,
				factSpan,
				op: "eq",
				value: answer.text === "yes",
				unit: "flag",
				valueSpan: {
					start: answer.start,
					end: answer.end
				}
			};
		}
		const op = this.next?.kind === "symbol" ? OPERATORS[this.next.text] : void 0;
		if (!op) this.wrong("“>=”, “<=”, “>”, “<”, “=” or “is”");
		const sign = this.tokens[this.at++];
		const after = this.next;
		if (sign.text === "=" && after?.kind === "symbol" && after.start === sign.end && /^[<>=]$/.test(after.text)) throw new Problem("KDPL205", {
			start: sign.start,
			end: after.end
		}, `“=${after.text}” is not a comparison of this language. Write “${after.text === "=" ? "=" : `${after.text}=`}”.`);
		const number = this.kind("number", "a number");
		if (!new RegExp(`^\\d{1,10}(?:\\.\\d{1,${KDPL_LIMITS.decimals}})?$`).test(number.text)) throw new Problem("KDPL104", number, `A number has at most 10 digits, then at most ${KDPL_LIMITS.decimals} decimals after a point.`);
		let unit = "";
		let { end } = number;
		if (this.is("%")) {
			unit = "%";
			end = this.tokens[this.at++].end;
		} else if (this.is("hours") || this.is("hour")) {
			unit = "hours";
			end = this.tokens[this.at++].end;
		} else if (this.is("days") || this.is("day")) {
			unit = "days";
			end = this.tokens[this.at++].end;
		}
		return {
			type: "compare",
			start: token.start,
			end,
			fact: token.text,
			factSpan,
			op,
			value: Number(number.text),
			unit,
			valueSpan: {
				start: number.start,
				end
			}
		};
	}
};
const ID = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){0,7}$/;
const parts = (item) => item.type === "compare" ? [item] : item.type === "not" ? parts(item.of) : item.of.flatMap(parts);
/** How many edits turn one name into another. Both names are short. */
function distance(a, b) {
	let row = Array.from({ length: b.length + 1 }, (_, index) => index);
	for (let i = 1; i <= a.length; i++) row = row.reduce((next, above, j) => {
		next.push(j ? Math.min(above + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1])) : i);
		return next;
	}, []);
	return row[b.length];
}
function closest(name) {
	const [best] = Object.keys(VOCABULARY).map((item) => [item, distance(name.slice(0, 40).toLowerCase(), item)]).sort((a, b) => a[1] - b[1]);
	return best[1] <= 4 ? ` Did you mean ${best[0]}?` : ` The facts are ${Object.keys(VOCABULARY).join(", ")}.`;
}
/** The smallest or largest value that meets a limit. For whole numbers, "> 0" is "at least 1". */
const bound = (op, value, whole) => whole ? op === "gt" ? Math.floor(value) + 1 : op === "gte" ? Math.ceil(value) : op === "lt" ? Math.ceil(value) - 1 : Math.floor(value) : value;
const BUILT_IN = orderedRules([MANDATORY_POLICY]).flatMap(({ rule }) => "fact" in rule.require && typeof rule.require.value === "number" && !(rule.require.op === "gte" && rule.require.value === 0) ? [{
	title: rule.title,
	fact: rule.require.fact,
	op: rule.require.op,
	value: rule.require.value
}] : []);
function check(policy) {
	const problems = [];
	const add = (code, span, message) => problems.push(new Problem(code, span, message));
	const identifier = (name, what) => {
		if (/^(?:king|limits)(?:[.-]|$)/.test(name.text.toLowerCase())) add("KDPL402", name, `Names that start with “king” or “limits” belong to the rules that ship with TeamGuard. This ${what} cannot replace or change one of them.`);
		else if (!ID.test(name.text) || name.text.length > 80) add("KDPL308", name, `A ${what} uses small letters, digits, points and hyphens, such as release.guardrails, with at most 80 characters.`);
	};
	const line = (item) => {
		if (!item.text.trim() || item.text.length > LIMITS.text) add("KDPL310", item, `A text needs 1 to ${LIMITS.text} characters.`);
	};
	identifier(policy.id, "policy identifier");
	line(policy.title);
	if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(policy.version.text)) add("KDPL311", policy.version, "A policy version has three numbers, such as 1.0.0.");
	if (policy.rules.length > KDPL_LIMITS.rules) add("KDPL307", policy.rules[KDPL_LIMITS.rules], `A policy may hold ${KDPL_LIMITS.rules} rules.`);
	const seen = /* @__PURE__ */ new Set();
	for (const rule of policy.rules) {
		identifier(rule.id, "rule identifier");
		line(rule.title);
		line(rule.otherwise);
		if (seen.has(rule.id.text)) add("KDPL306", rule.id, `Two rules share the identifier ${rule.id.text}.`);
		seen.add(rule.id.text);
		if (rule.priority && !Number.isInteger(rule.priority.value)) add("KDPL303", rule.priority, "A priority is a whole number from 0 to 999.");
		const size = { nodes: 0 };
		const measure = (item, depth) => {
			size.nodes += 1;
			if (depth > LIMITS.depth) throw new Problem("KDPL307", item, `A condition may have ${LIMITS.depth} levels. Split it into several rules.`);
			if (size.nodes > LIMITS.nodes) throw new Problem("KDPL307", item, `The conditions of one rule may have ${LIMITS.nodes} parts. Split them into several rules.`);
			if (item.type === "compare") return;
			if (item.type !== "not" && item.of.length > LIMITS.children) throw new Problem("KDPL307", item, `At most ${LIMITS.children} conditions can be joined by one “and” or “or”.`);
			for (const part of item.type === "not" ? [item.of] : item.of) measure(part, depth + 1);
		};
		try {
			for (const item of [rule.when, rule.require]) if (item) measure(item, 1);
		} catch (error) {
			if (!(error instanceof Problem)) throw error;
			problems.push(error);
		}
		for (const [clause, item] of [["when", rule.when], ["require", rule.require]]) for (const part of item ? parts(item) : []) {
			if (!Object.hasOwn(VOCABULARY, part.fact)) {
				add("KDPL301", part.factSpan, `“${part.fact}” is not a fact of this language.${closest(part.fact)}`);
				continue;
			}
			const fact = VOCABULARY[part.fact];
			const unit = unitOf(fact);
			const { whole, label } = specOf(fact);
			if (unit === "flag" ? part.unit !== "flag" : part.unit !== unit) {
				add("KDPL302", part.valueSpan, unit === "flag" ? `${part.fact} is answered with yes or no, so write “${part.fact} is yes”.` : part.unit === "flag" ? `${part.fact} is a number, so compare it with a limit.` : unit === "" ? `${part.fact} has no unit, so write the number alone.` : `${part.fact} needs its unit, such as “${unit === "%" ? "80%" : `5 ${unit}`}”.`);
				continue;
			}
			if (typeof part.value === "number") {
				if (unit === "%" && part.value > 100) add("KDPL303", part.valueSpan, "A chance lies between 0% and 100%.");
				else if (part.value > LIMITS.magnitude) add("KDPL303", part.valueSpan, `A number may not exceed ${LIMITS.magnitude}.`);
				if (whole && !Number.isInteger(part.value)) add("KDPL304", part.valueSpan, `${label[0].toUpperCase()}${label.slice(1)}: only whole numbers are possible.`);
			}
			const approval = APPROVAL_FACTS.has(fact);
			if (approval && (rule.kind === "rule" || clause === "when")) add("KDPL309", part.factSpan, rule.kind === "rule" ? `${part.fact} belongs in an “approval” block. A “rule” decides whether a plan may be put forward, before anyone approves it.` : `${part.fact} can be required, but it cannot decide when a rule applies.`);
			if (!approval && rule.kind === "approval" && clause === "require") add("KDPL309", part.factSpan, `An “approval” block requires approvals. Put ${part.fact} in a “rule”, or after “when”.`);
		}
		const main = rule.require;
		if (main.type === "compare" && typeof main.value === "number" && Object.hasOwn(VOCABULARY, main.fact)) {
			const fact = VOCABULARY[main.fact];
			const { whole = false } = specOf(fact);
			const fixed = BUILT_IN.find((item) => item.fact === fact && item.op[0] === main.op[0] && (item.op[0] === "g" ? bound(main.op, main.value, whole) < item.value : bound(main.op, main.value, whole) > item.value));
			if (fixed) add("KDPL403", main, `This is looser than the built-in rule “${fixed.title}”, which requires ${NAME_OF[fact]} ${SYMBOL_OF[fixed.op]} ${fixed.value}. A policy can be stricter than a built-in rule, never looser.`);
		}
	}
	return problems;
}
const DEFAULT_PRIORITY = 100;
const ordered = (policy) => [...policy.rules].sort((a, b) => (b.priority?.value ?? DEFAULT_PRIORITY) - (a.priority?.value ?? DEFAULT_PRIORITY) || (a.id.text < b.id.text ? -1 : 1));
function condition(item) {
	if (item.type === "not") return {
		op: "not",
		of: condition(item.of)
	};
	if (item.type !== "compare") return {
		op: item.type,
		of: item.of.map(condition)
	};
	return {
		op: item.op,
		fact: VOCABULARY[item.fact],
		value: item.unit === "%" ? shareFromPercent(item.value) : item.value
	};
}
function compile(policy) {
	return {
		schemaVersion: POLICY_SCHEMA,
		id: policy.id.text,
		version: policy.version.text,
		provenance: {
			source: "organization",
			description: "Draft written in KDPL. It is evaluated on request and is not in force."
		},
		rules: ordered(policy).map((rule) => ({
			id: rule.id.text,
			title: rule.title.text,
			stage: rule.kind === "rule" ? "eligibility" : "authorization",
			priority: rule.priority?.value ?? DEFAULT_PRIORITY,
			...rule.when ? { when: condition(rule.when) } : {},
			require: condition(rule.require),
			evidence: [...new Set(parts(rule.require).map((part) => VOCABULARY[part.fact]))].sort(),
			failure: rule.otherwise.text
		}))
	};
}
const quote = (text) => `"${text.replace(/["\\]/g, "\\$&")}"`;
function write$1(item) {
	if (item.type === "compare") return typeof item.value === "boolean" ? `${item.fact} is ${item.value ? "yes" : "no"}` : `${item.fact} ${SYMBOL_OF[item.op]} ${item.value}${item.unit === "%" ? "%" : item.unit && item.unit !== "flag" ? ` ${item.unit}` : ""}`;
	if (item.type === "not") return `not ${item.of.type === "not" ? write$1(item.of) : `(${write$1(item.of)})`}`;
	return item.of.map((part) => part.type === "all" || part.type === "any" ? `(${write$1(part)})` : write$1(part)).join(item.type === "all" ? " and " : " or ");
}
/**
* One fixed spelling for one meaning. Comments, spacing, spare brackets and the order of
* the rules disappear. The digest of this text therefore names the meaning of a policy.
*/
function canonicalText(policy) {
	return [
		`kdpl ${policy.language}`,
		"",
		`policy ${policy.id.text} version ${policy.version.text} ${quote(policy.title.text)} {`,
		...ordered(policy).flatMap((rule) => [
			`  ${rule.kind} ${rule.id.text} ${quote(rule.title.text)} {`,
			`    priority ${rule.priority?.value ?? DEFAULT_PRIORITY}`,
			...rule.when ? [`    when ${write$1(rule.when)}`] : [],
			`    require ${write$1(rule.require)}`,
			`    otherwise ${quote(rule.otherwise.text)}`,
			"  }"
		]),
		"}",
		""
	].join("\n");
}
function compileKdpl(source) {
	const refuse = (problems, text, tree = null) => {
		const starts = [0];
		for (let index = text.indexOf("\n"); index >= 0; index = text.indexOf("\n", index + 1)) starts.push(index + 1);
		const place = ({ code, message, span: { start, end } }) => {
			let line = starts.length;
			while (starts[line - 1] > start) line -= 1;
			return {
				code,
				message,
				line,
				column: start - starts[line - 1] + 1,
				start,
				end
			};
		};
		return {
			ok: false,
			tree,
			policy: null,
			canonical: null,
			diagnostics: [...problems].sort((a, b) => a.span.start - b.span.start).slice(0, KDPL_LIMITS.diagnostics).map(place)
		};
	};
	if (typeof source !== "string") return refuse([new Problem("KDPL105", {
		start: 0,
		end: 0
	}, "A policy is written as text.")], "");
	if (source.length > KDPL_LIMITS.source) return refuse([new Problem("KDPL105", {
		start: 0,
		end: 0
	}, `A policy may have ${KDPL_LIMITS.source} characters. This one has ${source.length}.`)], "");
	const { tokens, problems } = tokenize(source);
	if (problems.length) return refuse(problems, source);
	const parser = new Parser(tokens.filter((token) => token.kind !== "comment"), source.length);
	const tree = parser.document();
	if (!tree) return refuse(parser.problems, source);
	const meaning = check(tree);
	if (meaning.length) return refuse(meaning, source, tree);
	const canonical = canonicalText(tree);
	if (canonical.length > KDPL_LIMITS.source) return refuse([new Problem("KDPL105", tree.id, `Written out in full, this policy passes ${KDPL_LIMITS.source} characters. Split it.`)], source, tree);
	return {
		ok: true,
		tree,
		policy: compile(tree),
		canonical,
		diagnostics: []
	};
}
// ../../src/governance/temporal.ts
/**
* Temporal verification of the governance audit ledger.
*
* The audit ledger already records every governance step as an ordered event.
* This file reads those events as a trace and decides whether the trace is a legal
* run of the workflow implemented in core.ts (sandbox decisions) and
* plan-approvals.ts (modeled plans). It does not change any record, it does not
* call Jira, and it has no storage dependency. It is a pure function of events.
*
* Where the rules come from
*   LIFECYCLE below restates the transitions that the services perform. Each row
*   names the service function that emits the event. The bounded exploration in
*   formal-assurance/temporal drives the real services and checks that every
*   event they emit is allowed here, so this table cannot drift silently.
*
* What a pass means
*   The recorded events form a legal run. It does not prove the events are
*   complete (a tail can be cut off without a trusted external checkpoint) or that
*   Jira data was true. Hash-chain integrity is checked separately by
*   verifyLedger and verifyPagedLedger in core.ts.
*/
const TEMPORAL_SCHEMA = "king-temporal-verification-1";
const COUNTEREXAMPLE_SCHEMA = "king-temporal-counterexample-1";
const LIFECYCLE = [
	{
		family: "decision",
		event: "PROPOSED",
		from: "INITIAL",
		to: ["PENDING_APPROVAL"],
		statusFromOutcome: false,
		emittedBy: "GovernanceService.propose"
	},
	{
		family: "decision",
		event: "APPROVAL_RECORDED",
		from: ["PENDING_APPROVAL"],
		to: ["PENDING_APPROVAL", "APPROVED"],
		statusFromOutcome: true,
		emittedBy: "GovernanceService.approve"
	},
	{
		family: "decision",
		event: "REJECTED",
		from: ["PENDING_APPROVAL"],
		to: ["REJECTED"],
		statusFromOutcome: false,
		emittedBy: "GovernanceService.reject"
	},
	{
		family: "decision",
		event: "EXPIRED",
		from: ["PENDING_APPROVAL", "APPROVED"],
		to: ["EXPIRED"],
		statusFromOutcome: false,
		emittedBy: "GovernanceService.approve, GovernanceService.execute"
	},
	{
		family: "decision",
		event: "EXECUTION_INTENT",
		from: ["APPROVED"],
		to: ["EXECUTING"],
		statusFromOutcome: false,
		emittedBy: "GovernanceService.execute"
	},
	{
		family: "decision",
		event: "EXECUTION_RECONCILIATION_REQUIRED",
		from: ["EXECUTING"],
		to: ["EXECUTING"],
		statusFromOutcome: false,
		emittedBy: "GovernanceService.execute"
	},
	{
		family: "decision",
		event: "EXECUTION_RESULT",
		from: ["EXECUTING"],
		to: [
			"EXECUTED",
			"PARTIAL",
			"CONFLICT"
		],
		statusFromOutcome: true,
		emittedBy: "GovernanceService.execute"
	},
	{
		family: "decision",
		event: "EXECUTION_RECONCILED",
		from: ["EXECUTING"],
		to: [
			"EXECUTED",
			"FAILED",
			"PARTIAL"
		],
		statusFromOutcome: true,
		emittedBy: "GovernanceService.reconcile"
	},
	{
		family: "decision",
		event: "ROLLBACK_CONFLICT",
		from: ["EXECUTED", "PARTIAL"],
		to: ["CONFLICT"],
		rollbackFrom: ["none"],
		rollbackTo: "conflict",
		statusFromOutcome: false,
		emittedBy: "GovernanceService.rollback"
	},
	{
		family: "decision",
		event: "ROLLBACK_INTENT",
		from: ["EXECUTED", "PARTIAL"],
		to: ["EXECUTED", "PARTIAL"],
		rollbackFrom: ["none"],
		rollbackTo: "pending",
		statusFromOutcome: false,
		keeps: true,
		emittedBy: "GovernanceService.rollback"
	},
	{
		family: "decision",
		event: "ROLLBACK_RESULT",
		from: ["EXECUTED", "PARTIAL"],
		to: ["ROLLED_BACK", "PARTIAL"],
		rollbackFrom: ["pending"],
		statusFromOutcome: true,
		emittedBy: "GovernanceService.rollback"
	},
	{
		family: "plan",
		event: "PLAN_PROPOSED",
		from: "INITIAL",
		to: ["PENDING_APPROVAL"],
		statusFromOutcome: true,
		emittedBy: "PlanApprovalService.propose"
	},
	{
		family: "plan",
		event: "PLAN_APPROVAL_RECORDED",
		from: ["PENDING_APPROVAL"],
		to: ["PENDING_APPROVAL", "APPROVED"],
		statusFromOutcome: true,
		emittedBy: "PlanApprovalService.approve"
	},
	{
		family: "plan",
		event: "PLAN_REJECTED",
		from: ["PENDING_APPROVAL"],
		to: ["REJECTED"],
		statusFromOutcome: true,
		emittedBy: "PlanApprovalService.reject"
	},
	{
		family: "plan",
		event: "PLAN_EXPIRED",
		from: ["PENDING_APPROVAL"],
		to: ["EXPIRED"],
		statusFromOutcome: true,
		emittedBy: "PlanApprovalService.approve"
	},
	{
		family: "plan",
		event: "PLAN_STALE",
		from: ["PENDING_APPROVAL"],
		to: ["STALE"],
		statusFromOutcome: true,
		emittedBy: "PlanApprovalService.approve"
	}
];
const APPROVAL_EVENTS = ["APPROVAL_RECORDED", "PLAN_APPROVAL_RECORDED"];
const FAMILY_OF = new Map(LIFECYCLE.map((row) => [row.event, row.family]));
const propertyByCode = new Map([
	{
		id: "T1",
		code: "ILLEGAL_TRANSITION",
		name: "Legal transitions only",
		statement: "Every event is a transition the workflow allows from the status before it, and its recorded outcome is one of the allowed results.",
		guards: ["GovernanceService.*", "PlanApprovalService.*"]
	},
	{
		id: "T2",
		code: "APPROVAL_BYPASS",
		name: "No approval bypass",
		statement: "A decision becomes APPROVED, and execution starts, only after the required number of approvals was recorded.",
		guards: [
			"GovernanceService.approve",
			"GovernanceService.execute",
			"requiredApprovalCount",
			"requiredPlanApprovals"
		]
	},
	{
		id: "T3",
		code: "DUPLICATE_REVIEWER",
		name: "Distinct reviewers",
		statement: "One account is recorded as an approver at most once per decision.",
		guards: ["planApprovalProblem", "GovernanceService.approve"]
	},
	{
		id: "T4",
		code: "SELF_APPROVAL",
		name: "Proposer does not approve",
		statement: "When approval must be independent, the proposer is never a recorded approver.",
		guards: ["planApprovalProblem", "GovernanceService.approve"]
	},
	{
		id: "T5",
		code: "EXPIRED_AUTHORIZATION",
		name: "No authority after expiry",
		statement: "After EXPIRED, and at or after the saved expiry time, no approval or execution start is recorded.",
		guards: [
			"planApprovalProblem",
			"GovernanceService.approve",
			"GovernanceService.execute"
		]
	},
	{
		id: "T6",
		code: "STALE_EVIDENCE",
		name: "No approval on stale evidence",
		statement: "After STALE no approval is recorded, and no event changes the evidence hash that the proposal was approved against.",
		guards: ["PlanApprovalService.approve", "PlanApprovalService.compare"]
	},
	{
		id: "T7",
		code: "REPLAY",
		name: "No replayed events",
		statement: "No event hash appears twice, no decision is proposed twice, and no execution operation identifier is reused.",
		guards: ["TenantTransaction.claimReplayKey", "TenantTransaction.claimIdempotencyKey"]
	},
	{
		id: "T8",
		code: "INVALID_ROLLBACK",
		name: "Rollback only after verified execution",
		statement: "A rollback starts only from EXECUTED or PARTIAL, once, and its result follows its intent.",
		guards: ["verifiedRollbackChanges", "GovernanceService.rollback"]
	},
	{
		id: "T9",
		code: "TIME_REGRESSION",
		name: "Time moves forward",
		statement: "Within one decision, event times do not decrease.",
		guards: ["appendAuditEvent"]
	},
	{
		id: "T10",
		code: "EVIDENCE_REBOUND",
		name: "One proposal, one digest",
		statement: "Every event of a decision carries the proposal digest recorded when it was proposed.",
		guards: ["assertProposalIntegrity", "assertPlanIntegrity"]
	}
].map((p) => [p.code, p]));
const step = (event, index) => ({
	index,
	sequence: event.sequence,
	eventType: event.eventType,
	outcome: event.outcome,
	actor: event.actorAccountId,
	occurredAt: event.occurredAt
});
/** Plain words for each violation. The counterexample carries the evidence. */
const EXPLAIN = {
	ILLEGAL_TRANSITION: (e, s, d) => s ? `${e.eventType} with outcome "${e.outcome}" cannot follow status ${s.status}. ${d}` : `${e.eventType} appears before the decision was proposed. ${d}`,
	APPROVAL_BYPASS: (e, s, d) => `${e.eventType} moved the decision forward without the approvals it needs. ${d}`,
	DUPLICATE_REVIEWER: (e) => `Account ${e.actorAccountId} was recorded as an approver a second time.`,
	SELF_APPROVAL: (e) => `Account ${e.actorAccountId} proposed this decision and was also recorded as its approver.`,
	EXPIRED_AUTHORIZATION: (e, s, d) => `${e.eventType} happened after the approval window closed. ${d}`,
	STALE_EVIDENCE: (e, s, d) => `${e.eventType} happened after the evidence was marked stale or changed. ${d}`,
	REPLAY: (e, s, d) => `${d}`,
	INVALID_ROLLBACK: (e, s, d) => `${e.eventType} is not a valid rollback step here. ${d}`,
	TIME_REGRESSION: (e, s, d) => `${e.eventType} is dated before the previous event of this decision. ${d}`,
	EVIDENCE_REBOUND: (e, s, d) => `${e.eventType} carries a different proposal digest or input hash than the proposal. ${d}`
};
function violation(code, trace, index, state, detail) {
	const property = propertyByCode.get(code);
	const event = trace[index];
	return {
		schemaVersion: COUNTEREXAMPLE_SCHEMA,
		property: {
			id: property.id,
			code,
			name: property.name
		},
		decisionId: event.decisionId,
		family: state?.family ?? FAMILY_OF.get(event.eventType) ?? "unknown",
		atIndex: index,
		sequence: event.sequence,
		trace: trace.slice(0, index + 1).map(step),
		stateBefore: {
			status: state?.status ?? "NONE",
			approvers: [...state?.approvers ?? []],
			rollback: state?.rollback ?? "none"
		},
		explanation: EXPLAIN[code](event, state, detail).trim()
	};
}
/**
* Decide whether one decision's events are a legal run. Returns the first
* violation, which is also the shortest violating prefix, or null.
*/
function verifyTrace(trace, context = {}) {
	let state = null;
	const expiresAt = context.expiresAt === void 0 ? NaN : Date.parse(context.expiresAt);
	for (let index = 0; index < trace.length; index++) {
		const event = trace[index];
		const at = Date.parse(event.occurredAt);
		const family = FAMILY_OF.get(event.eventType);
		const rows = LIFECYCLE.filter((row) => row.event === event.eventType);
		const bad = (code, detail = "") => ({
			violation: violation(code, trace, index, state, detail),
			finalStatus: state?.status ?? null,
			family: state?.family ?? null
		});
		if (!family || !rows.length) return bad("ILLEGAL_TRANSITION", "The event type is not part of the workflow.");
		if (!state) {
			if (!rows.find((row) => row.from === "INITIAL")) return bad("ILLEGAL_TRANSITION", "The first event of a decision must be its proposal.");
			if (event.outcome !== (family === "decision" ? "pending approval" : "PENDING_APPROVAL")) return bad("ILLEGAL_TRANSITION", "The proposal did not start in a pending state.");
			state = {
				family,
				status: "PENDING_APPROVAL",
				proposer: event.actorAccountId,
				approvers: [],
				rollback: "none",
				inputHash: event.inputHash,
				planHash: event.planHash,
				lastAt: at,
				proposedAt: at
			};
			continue;
		}
		if (event.eventType === "PROPOSED" || event.eventType === "PLAN_PROPOSED") return bad("REPLAY", `Decision ${event.decisionId} was proposed again.`);
		if (family !== state.family) return bad("ILLEGAL_TRANSITION", "The event belongs to the other approval workflow.");
		if (event.planHash !== state.planHash || event.inputHash !== state.inputHash) return bad(APPROVAL_EVENTS.includes(event.eventType) ? "STALE_EVIDENCE" : "EVIDENCE_REBOUND", "The recorded hashes differ from the proposal.");
		if (Number.isFinite(at) && at < state.lastAt) return bad("TIME_REGRESSION", `${event.occurredAt} is earlier than the previous event.`);
		const isApproval = APPROVAL_EVENTS.includes(event.eventType);
		const row = rows.find((candidate) => candidate.from !== "INITIAL" && candidate.from.includes(state.status) && (!candidate.rollbackFrom || candidate.rollbackFrom.includes(state.rollback)));
		if (!row) {
			if (state.status === "EXPIRED" && (isApproval || event.eventType === "EXECUTION_INTENT")) return bad("EXPIRED_AUTHORIZATION", "The decision had already expired.");
			if (state.status === "STALE" && isApproval) return bad("STALE_EVIDENCE", "The plan had already been closed as stale.");
			if (event.eventType === "EXECUTION_INTENT" && state.status === "PENDING_APPROVAL") return bad("APPROVAL_BYPASS", "Execution started while the decision was still waiting for approval.");
			if (event.eventType.startsWith("ROLLBACK")) return bad("INVALID_ROLLBACK", `Status ${state.status} with rollback ${state.rollback} does not allow it.`);
			if (isApproval && state.approvers.includes(event.actorAccountId ?? "")) return bad("DUPLICATE_REVIEWER");
			return bad("ILLEGAL_TRANSITION");
		}
		if (row.statusFromOutcome && !row.to.includes(event.outcome)) return bad("ILLEGAL_TRANSITION", `Allowed outcomes: ${row.to.join(", ")}.`);
		if (isApproval) {
			const actor = event.actorAccountId ?? "";
			if (state.approvers.includes(actor)) return bad("DUPLICATE_REVIEWER");
			if ((context.independentApproval ?? state.family === "plan") && actor === state.proposer) return bad("SELF_APPROVAL");
			if (Number.isFinite(expiresAt) && at >= expiresAt) return bad("EXPIRED_AUTHORIZATION", `The approval is dated ${event.occurredAt}, at or after the expiry ${context.expiresAt}.`);
			const count = state.approvers.length + 1;
			const needed = context.requiredApprovals;
			if (event.outcome === "APPROVED" && count < (needed ?? 1)) return bad("APPROVAL_BYPASS", `${count} approval(s) recorded, ${needed ?? 1} needed.`);
			if (event.outcome === "PENDING_APPROVAL" && needed !== void 0 && count >= needed) return bad("ILLEGAL_TRANSITION", "The required approvals were reached but the decision stayed pending.");
			state.approvers.push(actor);
		}
		if (event.eventType === "EXECUTION_INTENT") {
			if (Number.isFinite(expiresAt) && at >= expiresAt) return bad("EXPIRED_AUTHORIZATION", `Execution is dated ${event.occurredAt}, at or after the expiry ${context.expiresAt}.`);
			if (state.approvers.length < (context.requiredApprovals ?? 1)) return bad("APPROVAL_BYPASS", `${state.approvers.length} approval(s) were recorded before execution.`);
		}
		state.status = row.keeps ? state.status : row.statusFromOutcome ? event.outcome : row.to[0];
		if (row.rollbackTo) state.rollback = row.rollbackTo;
		if (event.eventType === "ROLLBACK_RESULT") state.rollback = event.outcome === "ROLLED_BACK" ? "verified" : "partial";
		state.lastAt = Number.isFinite(at) ? at : state.lastAt;
	}
	return {
		violation: null,
		finalStatus: state?.status ?? null,
		family: state?.family ?? null
	};
}
/**
* Events the storage and sandbox-authorization code writes to the same ledger. They are not part of the
* approval lifecycle, so they are set aside, but only in the exact shape the writers use. Any other
* unknown event type is still reported as an illegal transition.
*/
const ADMINISTRATIVE = {
	SANDBOX_STORAGE_DIAGNOSTIC_CONSUMED: (event) => event.decisionId === "sandbox-authorization",
	DIAGNOSTIC_STARTED: (event) => event.decisionId === event.operationId,
	DIAGNOSTIC_CHECKS_PASSED: (event) => event.decisionId === event.operationId
};
const isAdministrativeEvent = (event) => ADMINISTRATIVE[event.eventType]?.(event) === true;
/** Check every decision in a ledger slice, plus the rules that span decisions. */
function verifyAuditTraces(events, contextFor = () => ({})) {
	const byDecision = /* @__PURE__ */ new Map();
	const violations = [];
	const hashes = /* @__PURE__ */ new Map();
	const operations = /* @__PURE__ */ new Map();
	const ordered = [...events].sort((a, b) => a.sequence - b.sequence);
	let administrativeEvents = 0;
	for (const event of ordered) {
		if (isAdministrativeEvent(event)) {
			administrativeEvents++;
			if (event.eventHash) {
				if (hashes.has(event.eventHash)) violations.push(violation("REPLAY", [event], 0, null, `Event hash ${event.eventHash.slice(0, 12)}… also appears at sequence ${hashes.get(event.eventHash).sequence}.`));
				else hashes.set(event.eventHash, event);
			}
			continue;
		}
		const list = byDecision.get(event.decisionId) ?? [];
		list.push(event);
		byDecision.set(event.decisionId, list);
		if (event.eventHash) {
			if (hashes.has(event.eventHash)) violations.push(violation("REPLAY", list, list.length - 1, null, `Event hash ${event.eventHash.slice(0, 12)}… also appears at sequence ${hashes.get(event.eventHash).sequence}.`));
			else hashes.set(event.eventHash, event);
		}
		if (event.eventType === "EXECUTION_INTENT" && event.operationId) {
			const owner = operations.get(event.operationId);
			if (owner !== void 0 && owner !== event.decisionId) violations.push(violation("REPLAY", list, list.length - 1, null, `Operation ${event.operationId.slice(0, 12)}… was already started by decision ${owner}.`));
			else if (owner === event.decisionId) violations.push(violation("REPLAY", list, list.length - 1, null, `Operation ${event.operationId.slice(0, 12)}… was started twice by this decision.`));
			else operations.set(event.operationId, event.decisionId);
		}
	}
	const decisions = [...byDecision].map(([decisionId, trace]) => {
		const result = verifyTrace(trace, contextFor(decisionId));
		if (result.violation) violations.push(result.violation);
		return {
			decisionId,
			family: result.family,
			events: trace.length,
			finalStatus: result.finalStatus,
			valid: !result.violation
		};
	});
	const replayed = new Set(violations.filter((v) => v.property.code === "REPLAY").map((v) => v.decisionId));
	for (const decision of decisions) if (replayed.has(decision.decisionId)) decision.valid = false;
	const notVerified = [];
	if (!events.length || administrativeEvents === events.length) notVerified.push({
		decisionId: "-",
		check: "EVENTS",
		reason: "The ledger holds no lifecycle events, so there is nothing to check."
	});
	for (const [decisionId, trace] of byDecision) {
		const context = contextFor(decisionId);
		if (!trace.some((event) => APPROVAL_EVENTS.includes(event.eventType) || event.eventType === "EXECUTION_INTENT")) continue;
		if (context.requiredApprovals === void 0) notVerified.push({
			decisionId,
			check: "APPROVAL_COUNT",
			reason: "The saved number of required approvals is not in the audit ledger, so approval bypass by count was not decided."
		});
		if (context.expiresAt === void 0 || !Number.isFinite(Date.parse(context.expiresAt))) notVerified.push({
			decisionId,
			check: "EXPIRY",
			reason: "The saved expiry is not in the audit ledger, so approval or execution after expiry was not decided."
		});
	}
	const verdict = violations.length ? "VIOLATION" : notVerified.length ? "NOT_VERIFIED" : "PASS";
	return {
		schemaVersion: TEMPORAL_SCHEMA,
		verdict,
		valid: verdict === "PASS",
		eventsChecked: events.length,
		administrativeEvents,
		decisions,
		violations,
		notVerified
	};
}
const HASH = /^[a-f0-9]{64}$/;
const time = (value) => typeof value === "string" ? Date.parse(value) : NaN;
function correlateDecision(decisionId, events, record, tenantId, tools) {
	const checks = [];
	const add = (name, status, detail) => checks.push({
		name,
		status,
		detail
	});
	const done = () => {
		return {
			decisionId,
			status: checks.every((check) => check.status === "BOUND") ? "BOUND" : "NOT_VERIFIED",
			checks,
			context: null
		};
	};
	if (!record || typeof record !== "object" || !record.envelope || typeof record.envelope !== "object") {
		add("RECORD", "UNAVAILABLE", "No saved decision record was available for this decision.");
		return done();
	}
	const { envelope } = record;
	if (envelope.decisionId !== decisionId) {
		add("RECORD", "INCONSISTENT", "The saved record names a different decision.");
		return done();
	}
	add("RECORD", "BOUND", "A saved record was read for this decision.");
	const own = events.filter((event) => event.decisionId === decisionId);
	add("TENANT", envelope.tenantId === tenantId && own.every((event) => event.tenantId === tenantId) ? "BOUND" : "INCONSISTENT", envelope.tenantId === tenantId && own.every((event) => event.tenantId === tenantId) ? "The record and every audit event belong to this tenant." : "The record or an audit event belongs to another tenant.");
	let digest = "";
	try {
		digest = tools.digestOf(envelope);
	} catch {
		digest = "";
	}
	const stored = HASH.test(record.decisionDigest ?? "") && record.decisionDigest === digest;
	const proposed = own.find((event) => event.eventType === "PROPOSED");
	const bound = own.every((event) => event.planHash === digest);
	if (!stored) add("DIGEST", "INCONSISTENT", "The saved envelope does not hash to the digest stored with it.");
	else if (!proposed) add("DIGEST", "UNAVAILABLE", "The ledger has no PROPOSED event, so the digest was never bound.");
	else if (!bound) add("DIGEST", "INCONSISTENT", "An audit event for this decision carries a different envelope digest.");
	else add("DIGEST", "BOUND", "The saved envelope hashes to the digest that every audit event carries.");
	const versionOk = envelope.schemaVersion === "phase4b-decision-1.1.0" && envelope.proposalVersion === 1 && own.every((event) => event.policyVersion === envelope.policyVersion && event.algorithmVersion === envelope.algorithmVersion && event.inputHash === envelope.snapshotHash) && (record.approvals ?? []).every((approval) => approval.decisionDigest === digest && approval.proposalRevision === envelope.proposalVersion);
	add("VERSION", versionOk ? "BOUND" : "INCONSISTENT", versionOk ? "Envelope version, policy version, algorithm version and snapshot hash agree with the ledger." : "A version, policy, algorithm or snapshot value differs between the record and the ledger.");
	const approvalEvents = own.filter((event) => event.eventType === "APPROVAL_RECORDED");
	const actors = approvalEvents.map((event) => event.actorAccountId);
	const recorded = (record.approvals ?? []).map((approval) => approval.accountId);
	const distinct = (list) => list.every((id) => typeof id === "string" && id.length > 0) && new Set(list).size === list.length;
	const sameSet = distinct(actors) && distinct(recorded) && actors.length === recorded.length && actors.every((id) => id !== null && recorded.includes(id));
	const proposerOk = !proposed || proposed.actorAccountId === envelope.proposedByAccountId;
	if (!sameSet) add("APPROVAL_IDENTITIES", "INCONSISTENT", "The approvers saved in the record are not the approvers the ledger recorded, or an identity repeats.");
	else if (!proposerOk) add("APPROVAL_IDENTITIES", "INCONSISTENT", "The ledger proposer is not the proposer saved in the envelope.");
	else add("APPROVAL_IDENTITIES", "BOUND", `${actors.length} approver identit${actors.length === 1 ? "y matches" : "ies match"} between the record and the ledger.`);
	const expires = time(envelope.expiresAt);
	const approvalTimesOk = (record.approvals ?? []).every((approval) => {
		const event = approvalEvents.find((candidate) => candidate.actorAccountId === approval.accountId);
		return !!event && Number.isFinite(time(approval.approvedAt)) && Math.abs(time(approval.approvedAt) - time(event.occurredAt)) <= 6e4;
	});
	if (!own.every((event, index) => Number.isFinite(time(event.occurredAt)) && (index === 0 || time(event.occurredAt) >= time(own[index - 1].occurredAt))) || !approvalTimesOk) add("TIMESTAMPS", "INCONSISTENT", "Event times are out of order, unreadable, or differ from the saved approval times.");
	else add("TIMESTAMPS", "BOUND", "Event times are in order and match the saved approval times within one minute.");
	if (!Number.isFinite(expires)) add("EXPIRY", "UNAVAILABLE", "The saved envelope has no readable expiry.");
	else if (proposed && expires <= time(proposed.occurredAt)) add("EXPIRY", "INCONSISTENT", "The saved expiry is not after the proposal time.");
	else add("EXPIRY", "BOUND", "The expiry comes from the envelope that the ledger binds.");
	const result = done();
	if (result.status === "BOUND") result.context = {
		requiredApprovals: tools.requiredApprovals(envelope),
		expiresAt: envelope.expiresAt
	};
	return result;
}
/** Correlate every decision that has events. Records for decisions that have none are ignored. */
function correlateEvidence(events, records, tenantId, tools, administrative = () => false) {
	return [...new Set(events.filter((event) => !administrative(event)).map((event) => event.decisionId))].sort().map((id) => correlateDecision(id, events.filter((event) => !administrative(event)), records.get(id), tenantId, tools));
}
/**
* The temporal check with saved-record evidence. A decision whose evidence is BOUND
* gets its approval count and expiry decided. Any other decision keeps the
* NOT_VERIFIED answer from verifyAuditTraces, with the reason the evidence failed.
*/
function verifyWithEvidence(events, records, tenantId, tools) {
	const evidence = correlateEvidence(events, records, tenantId, tools, isAdministrativeEvent);
	const contexts = new Map(evidence.filter((item) => item.context).map((item) => [item.decisionId, item.context]));
	const report = verifyAuditTraces(events, (id) => contexts.get(id) ?? {});
	report.notVerified = report.notVerified.map((item) => {
		const failed = evidence.find((entry) => entry.decisionId === item.decisionId)?.checks.filter((check) => check.status !== "BOUND") ?? [];
		return failed.length ? {
			...item,
			reason: `The saved decision record was not accepted as evidence. ${failed.map((check) => check.detail).join(" ")}`
		} : item;
	});
	return {
		report,
		evidence
	};
}
// ../../src/governance/core.ts
const GOVERNANCE_ALGORITHM_VERSION = "phase4b-governance-1.1.0";
const RECONCILIATION_WAIT_MS = 3e4;
const FIELDS = [
	"labels",
	"priority",
	"duedate"
];
var GovernanceError = class extends Error {
	code;
	constructor(code, message) {
		super(message);
		this.code = code;
	}
};
function fenceRoleAuthorization(tx, actor, subject, authorization, now) {
	if (!authorization || !tx.expectRoleAuthorization || authorization.actor.tenantId !== actor.tenantId || authorization.actor.accountId !== actor.accountId || authorization.subject.kind !== subject.kind || authorization.subject.id !== subject.id || authorization.subject.digest !== subject.digest || authorization.subject.revision !== subject.revision) throw new GovernanceError("AUTHORIZATION_FENCE_REQUIRED", "Current server authorization for the exact subject is required.");
	if (!Number.isFinite(authorization.validBefore) || now >= authorization.validBefore) throw new GovernanceError("DECISION_EXPIRED", "The authorization has expired.");
	tx.expectRoleAuthorization(authorization);
	return authorization;
}
const dispatchKey = (operationId, direction, issueKey, operation, attempt = 0) => canonicalDigest(direction === "rollback" && attempt > 0 ? {
	operationId,
	direction,
	issueKey,
	operation,
	attempt
} : {
	operationId,
	direction,
	issueKey,
	operation
});
function stable(value) {
	if (value === null || typeof value !== "object") return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
	return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
}
function canonicalDigest(value) {
	return createHash("sha256").update(stable(value)).digest("hex");
}
function decisionDigest(envelope) {
	return canonicalDigest(envelope);
}
function assertProposalIntegrity(record) {
	if (!record || !record.envelope || !/^[a-f0-9]{64}$/.test(record.decisionDigest ?? "") || record.decisionDigest !== decisionDigest(record.envelope)) throw new GovernanceError("PROPOSAL_CORRUPTED", "Persisted proposal integrity validation failed.");
}
function requiredApprovalCount(envelope) {
	return envelope.approvalMode === "dual" || envelope.policyOutcome === "REQUIRE_DUAL_APPROVAL" ? 2 : 1;
}
function approvalsMatchProposal(record) {
	const identities = record.approvals.map((approval) => approval.accountId);
	return identities.every((identity) => typeof identity === "string" && identity.length > 0) && new Set(identities).size === identities.length && (requiredApprovalCount(record.envelope) !== 2 || !identities.includes(record.envelope.proposedByAccountId)) && record.approvals.every((approval) => approval.decisionDigest === record.decisionDigest && approval.proposalRevision === record.envelope.proposalVersion) && identities.length >= requiredApprovalCount(record.envelope);
}
function assertApprovalLease(record, lease) {
	if (!lease || !Number.isSafeInteger(lease.revision) || lease.revision < 1 || lease.tenantId !== record.envelope.tenantId || record.envelope.projectIds.length !== 1 || record.envelope.projectIds[0] !== lease.projectId || record.approvals.some((approval) => approval.sandboxLeaseRevision !== lease.revision)) throw new GovernanceError("APPROVAL_LEASE_STALE", "Create a fresh proposal and collect approvals under the current sandbox lease.");
}
function validFieldValue(field, value) {
	if (field === "labels") return Array.isArray(value) && value.length <= 50 && value.every((x) => typeof x === "string" && x.length > 0 && x.length <= 255) && new Set(value).size === value.length;
	if (field === "priority") return value === null || typeof value === "string" && value.length <= 64;
	if (value === null) return true;
	if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const parsed = /* @__PURE__ */ new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function validateEnvelope(envelope) {
	if (!envelope || envelope.schemaVersion !== "phase4b-decision-1.1.0" || envelope.proposalVersion !== 1 || !envelope.decisionId || !envelope.tenantId || !envelope.proposedByAccountId || !envelope.snapshotId || !/^[a-f0-9]{64}$/.test(envelope.snapshotHash)) throw new GovernanceError("INVALID_ENVELOPE", "Decision evidence is incomplete or malformed.");
	if (!["decision-plan", "governance-annotation"].includes(envelope.actionKind) || !envelope.utilityAssumptions || !["none", "explicit"].includes(envelope.utilityAssumptions.kind) || typeof envelope.utilityAssumptions.description !== "string" || envelope.utilityAssumptions.description.length > 1e3) throw new GovernanceError("INVALID_ENVELOPE", "Action type or utility assumptions are invalid.");
	if (!envelope.mathematicalEvidence || typeof envelope.mathematicalEvidence.engineVersion !== "string" || !/^[a-f0-9]{64}$/.test(envelope.mathematicalEvidence.inputHash) || !/^[a-f0-9]{64}$/.test(envelope.mathematicalEvidence.graphDigest) || typeof envelope.mathematicalEvidence.forecastProduced !== "boolean" || !Array.isArray(envelope.mathematicalEvidence.warnings) || envelope.mathematicalEvidence.warnings.length > 100) throw new GovernanceError("INVALID_ENVELOPE", "Mathematical evidence binding is malformed.");
	if (envelope.actionKind === "governance-annotation" && (envelope.utilityAssumptions.kind !== "none" || envelope.mathematicalEvidence.forecastProduced)) throw new GovernanceError("INVALID_ENVELOPE", "Governance annotations cannot carry utility claims or schedule forecasts.");
	if (!Array.isArray(envelope.projectKeys) || !envelope.projectKeys.length || new Set(envelope.projectKeys).size !== envelope.projectKeys.length || envelope.projectKeys.some((x) => !/^[A-Z][A-Z0-9_]{0,49}$/.test(x))) throw new GovernanceError("INVALID_SCOPE", "Authorized project scope is invalid.");
	if (!Array.isArray(envelope.projectIds) || envelope.projectIds.length !== envelope.projectKeys.length || new Set(envelope.projectIds).size !== envelope.projectIds.length || envelope.projectIds.some((x) => !/^\d+$/.test(x))) throw new GovernanceError("INVALID_SCOPE", "Immutable Jira project IDs are required.");
	if (!Array.isArray(envelope.issueKeys) || !envelope.issueKeys.length || new Set(envelope.issueKeys).size !== envelope.issueKeys.length || envelope.issueKeys.some((x) => !/^[A-Z][A-Z0-9_]*-\d+$/.test(x))) throw new GovernanceError("INVALID_SCOPE", "Affected issue scope is invalid.");
	if (!Array.isArray(envelope.issueIds) || envelope.issueIds.length !== envelope.issueKeys.length || new Set(envelope.issueIds).size !== envelope.issueIds.length || envelope.issueIds.some((x) => !/^\d+$/.test(x))) throw new GovernanceError("INVALID_SCOPE", "Immutable Jira issue IDs are required.");
	if (!Array.isArray(envelope.changes) || !envelope.changes.length || envelope.changes.length > 100) throw new GovernanceError("INVALID_CHANGES", "Mutation set is empty or exceeds the supported limit.");
	const seen = /* @__PURE__ */ new Set();
	for (const c of envelope.changes) {
		const id = `${c.issueKey}:${c.field}`;
		if (!FIELDS.includes(c.field) || !["set", "add-label"].includes(c.operation ?? "set") || seen.has(id) || !envelope.issueKeys.includes(c.issueKey) || !envelope.projectKeys.includes(c.projectKey) || !validFieldValue(c.field, c.before) || !validFieldValue(c.field, c.after) || stable(c.before) === stable(c.after)) throw new GovernanceError("INVALID_CHANGE", "A proposed change is unsupported, duplicated, out of scope, or not reversible.");
		if (c.operation === "add-label") {
			const before = c.before;
			const after = c.after;
			const additions = after.filter((label) => !before.includes(label));
			if (envelope.actionKind !== "governance-annotation" || c.field !== "labels" || additions.length !== 1 || before.some((label) => !after.includes(label)) || additions[0] !== "teamguard-deferral-candidate") throw new GovernanceError("INVALID_CHANGE", "Governance annotations must add only the fixed candidate label without removing existing labels.");
		} else if (envelope.actionKind === "governance-annotation") throw new GovernanceError("INVALID_CHANGE", "A governance annotation plan cannot authorize other Jira edits.");
		seen.add(id);
	}
	const changedIssues = [...new Set(envelope.changes.map((c) => c.issueKey))].sort();
	if (changedIssues.length !== envelope.issueKeys.length || changedIssues.some((key, i) => key !== [...envelope.issueKeys].sort()[i])) throw new GovernanceError("INVALID_SCOPE", "Issue scope must exactly match the issues with proposed field changes.");
	if (!["single", "dual"].includes(envelope.approvalMode) || envelope.policyOutcome === "REQUIRE_DUAL_APPROVAL" && envelope.approvalMode !== "dual") throw new GovernanceError("INVALID_APPROVAL_MODE", "Approval mode does not satisfy the persisted policy.");
	if (Number.isNaN(Date.parse(envelope.expiresAt))) throw new GovernanceError("INVALID_EXPIRY", "Decision expiry is invalid.");
}
function ledgerEvent(ledger, input) {
	const withoutHash = {
		...input,
		sequence: ledger.sequence + 1,
		tenantId: ledger.tenantId,
		previousHash: ledger.headHash
	};
	return {
		...withoutHash,
		eventHash: canonicalDigest(withoutHash)
	};
}
"0".repeat(64);
async function appendAuditEvent(tx, fields) {
	const ledger = await tx.getLedger();
	const event = ledgerEvent(ledger, fields);
	const next = {
		tenantId: ledger.tenantId,
		sequence: event.sequence,
		headHash: event.eventHash
	};
	await tx.putLedger(next, event, ledger.sequence);
}
function clone(v) {
	return structuredClone(v);
}
function scopeMatch(actor, envelope) {
	if (actor.tenantId !== envelope.tenantId) throw new GovernanceError("TENANT_MISMATCH", "Decision belongs to a different Jira tenant.");
}
function policyAllows(outcome) {
	return outcome === "ALLOW_PROPOSAL" || outcome === "REQUIRE_APPROVAL" || outcome === "REQUIRE_DUAL_APPROVAL";
}
function assertIssueIdentity(envelope, key, issue) {
	const issueIndex = envelope.issueKeys.indexOf(key);
	const projectIndex = envelope.projectKeys.indexOf(key.slice(0, key.lastIndexOf("-")));
	if (issueIndex < 0 || projectIndex < 0 || issue.issueKey !== key || issue.projectKey !== envelope.projectKeys[projectIndex] || issue.projectId !== envelope.projectIds[projectIndex] || issue.issueId !== envelope.issueIds[issueIndex]) throw new GovernanceError("SCOPE_MISMATCH", "Jira immutable project or issue identity differs from the persisted proposal.");
}
function annotationLabel(change) {
	return change.after.find((label) => !change.before.includes(label));
}
function matchesChange(change, value, side) {
	if (change.operation === "add-label") return Array.isArray(value) && value.includes(annotationLabel(change)) === (side === "after");
	return value !== void 0 && stable(value) === stable(change[side]);
}
/** Rollback is limited to effects actually observed in the recorded post-state. */
function verifiedRollbackChanges(record) {
	if (!["EXECUTED", "PARTIAL"].includes(record.status) || !record.execution || !record.actualAfter || record.rollbackStatus) return [];
	const snapshots = new Map(record.actualAfter.map((snapshot) => [snapshot.issueKey, snapshot]));
	const changes = [];
	for (const change of record.envelope.changes) {
		const snapshot = snapshots.get(change.issueKey);
		if (!snapshot || snapshot.projectKey !== change.projectKey) return [];
		const value = snapshot.fields[change.field];
		if (matchesChange(change, value, "after")) {
			if (record.execution.authorization && !record.execution.completedIssueKeys.includes(change.issueKey)) continue;
			changes.push(change);
		} else if (record.status === "EXECUTED" || !matchesChange(change, value, "before")) return [];
	}
	return changes;
}
var GovernanceService = class {
	repository;
	jira;
	policy;
	authorizer;
	now;
	constructor(repository, jira, policy, authorizer, now = () => /* @__PURE__ */ new Date()) {
		this.repository = repository;
		this.jira = jira;
		this.policy = policy;
		this.authorizer = authorizer;
		this.now = now;
	}
	async propose(actor, envelope) {
		scopeMatch(actor, envelope);
		validateEnvelope(envelope);
		if (actor.accountId !== envelope.proposedByAccountId) throw new GovernanceError("PROPOSER_MISMATCH", "Proposal creator must match the trusted Forge invocation identity.");
		const policyResult = this.policy.evaluate(envelope);
		if (!policyAllows(envelope.policyOutcome) || envelope.policyVersion !== this.policy.version || policyResult.outcome !== envelope.policyOutcome || policyResult.policyHash !== envelope.policyHash) throw new GovernanceError("POLICY_BLOCKED", "Denied, incomplete, or stale policy evidence cannot enter approval.");
		const decisionHash = decisionDigest(envelope);
		return this.repository.transact(actor.tenantId, async (tx) => {
			if (await tx.getDecision(envelope.decisionId)) throw new GovernanceError("DUPLICATE_DECISION", "Decision ID already exists.");
			const record = {
				envelope: clone(envelope),
				decisionDigest: decisionHash,
				revision: 1,
				status: "PENDING_APPROVAL",
				approvals: [],
				rejectedBy: null,
				execution: null,
				actualAfter: null,
				rollbackDigest: null,
				rollbackStatus: null,
				updatedAt: this.now().toISOString()
			};
			await tx.putDecision(record, null);
			await appendAuditEvent(tx, this.event(record, actor.accountId, "PROPOSED", "pending approval"));
			return clone(record);
		});
	}
	async get(actor, id) {
		return this.repository.transact(actor.tenantId, async (tx) => {
			const record = await this.required(tx, id);
			scopeMatch(actor, record.envelope);
			assertProposalIntegrity(record);
			validateEnvelope(record.envelope);
			if (!await this.authorizer.isAuthorized(actor, record.envelope, "view")) throw new GovernanceError("PROPOSAL_UNAUTHORIZED", "Current Jira permissions do not allow access to this proposal.");
			return clone(record);
		});
	}
	async approve(actor, id, replayKey) {
		if (!actor.accountId || replayKey.length < 16 || replayKey.length > 128) throw new GovernanceError("APPROVAL_UNAUTHORIZED", "Approver authorization or replay evidence is invalid.");
		const reviewed = await this.repository.transact(actor.tenantId, async (tx) => {
			const r = await this.required(tx, id);
			scopeMatch(actor, r.envelope);
			assertProposalIntegrity(r);
			validateEnvelope(r.envelope);
			return clone(r);
		});
		const lease = this.repository.requiresAuthorizationFence ? await this.repository.getSandboxConfiguration(actor.tenantId) : null;
		if (!await this.authorizer.isAuthorized(actor, reviewed.envelope, "approve")) throw new GovernanceError("APPROVAL_UNAUTHORIZED", "Approver is not authorized for this tenant and decision.");
		const outcome = await this.repository.transact(actor.tenantId, async (tx) => {
			const r = await this.required(tx, id);
			scopeMatch(actor, r.envelope);
			assertProposalIntegrity(r);
			validateEnvelope(r.envelope);
			if (r.decisionDigest !== reviewed.decisionDigest || decisionDigest(r.envelope) !== reviewed.decisionDigest) throw new GovernanceError("PROPOSAL_CORRUPTED", "Persisted proposal changed while approval was checked.");
			if (r.revision !== reviewed.revision) throw new GovernanceError("CONCURRENT_CHANGE", "Decision changed while approver permission was checked.");
			if (r.status !== "PENDING_APPROVAL" || !policyAllows(r.envelope.policyOutcome)) throw new GovernanceError("INVALID_STATE", "Decision is not eligible for approval.");
			if (actor.accountId === r.envelope.proposedByAccountId && (r.envelope.approvalMode === "dual" || this.policy.allowsSelfApproval?.(r.envelope) !== true)) throw new GovernanceError("SELF_APPROVAL_NOT_ALLOWED", "Current server policy requires a distinct approver for this proposal.");
			if (Date.parse(r.envelope.expiresAt) <= this.now().getTime()) {
				r.status = "EXPIRED";
				r.revision += 1;
				r.updatedAt = this.now().toISOString();
				await tx.putDecision(r, r.revision - 1);
				await appendAuditEvent(tx, this.event(r, actor.accountId, "EXPIRED", "approval expired"));
				return { expired: true };
			}
			const currentPolicy = this.policy.evaluate(r.envelope);
			if (r.envelope.policyVersion !== this.policy.version || currentPolicy.outcome !== r.envelope.policyOutcome || currentPolicy.policyHash !== r.envelope.policyHash) throw new GovernanceError("POLICY_OR_APPROVAL_STALE", "Current policy no longer matches the proposed decision.");
			if (this.repository.requiresAuthorizationFence) {
				assertApprovalLease(r, lease);
				if (!tx.expectSandbox) throw new GovernanceError("AUTHORIZATION_FENCE_REQUIRED", "Approvals require a transactional sandbox lease.");
				await tx.expectSandbox(lease);
			}
			const replayHash = canonicalDigest({
				tenantId: actor.tenantId,
				replayKey
			});
			if (r.approvals.some((a) => a.accountId === actor.accountId) || !await tx.claimReplayKey(replayHash)) throw new GovernanceError("REPLAY_OR_DUPLICATE_APPROVER", "Approval replay or duplicate approver was rejected.");
			const approval = {
				accountId: actor.accountId,
				decisionDigest: r.decisionDigest,
				proposalRevision: r.envelope.proposalVersion,
				approvedAt: this.now().toISOString(),
				replayKey: replayHash,
				...lease ? { sandboxLeaseRevision: lease.revision } : {}
			};
			r.approvals.push(approval);
			const required = requiredApprovalCount(r.envelope);
			if (r.approvals.length >= required) r.status = "APPROVED";
			r.revision += 1;
			r.updatedAt = this.now().toISOString();
			await tx.putDecision(r, r.revision - 1);
			await appendAuditEvent(tx, this.event(r, actor.accountId, "APPROVAL_RECORDED", r.status));
			return {
				record: clone(r),
				expired: false
			};
		});
		if (outcome.expired) throw new GovernanceError("DECISION_EXPIRED", "Approval has expired.");
		return outcome.record;
	}
	async reject(actor, id) {
		const reviewed = await this.repository.transact(actor.tenantId, async (tx) => {
			const r = await this.required(tx, id);
			scopeMatch(actor, r.envelope);
			this.assertCurrent(r);
			return clone(r);
		});
		if (!await this.authorizer.isAuthorized(actor, reviewed.envelope, "reject")) throw new GovernanceError("APPROVAL_UNAUTHORIZED", "Rejector is not authorized.");
		return this.repository.transact(actor.tenantId, async (tx) => {
			const r = await this.required(tx, id);
			scopeMatch(actor, r.envelope);
			this.assertCurrent(r);
			if (r.revision !== reviewed.revision) throw new GovernanceError("CONCURRENT_CHANGE", "Decision changed while rejector permission was checked.");
			if (r.status !== "PENDING_APPROVAL") throw new GovernanceError("INVALID_STATE", "Decision is not pending approval.");
			r.status = "REJECTED";
			r.rejectedBy = actor.accountId;
			r.revision += 1;
			r.updatedAt = this.now().toISOString();
			await tx.putDecision(r, r.revision - 1);
			await appendAuditEvent(tx, this.event(r, actor.accountId, "REJECTED", "rejected"));
			return clone(r);
		});
	}
	async execute(actor, id, confirmationDigest, idempotencyKey, authorization) {
		if (!this.repository.durable || !this.jira.enabled) throw new GovernanceError("CAPABILITY_DISABLED", "Execution requires authorized Jira write capability and durable transactional storage.");
		if (!await this.jira.isExecutionAuthorized(actor)) throw new GovernanceError("SANDBOX_NOT_AUTHORIZED", "Execution is disabled until an administrator authorizes the sandbox and validates durable storage.");
		if (!/^[a-f0-9]{64}$/.test(idempotencyKey) || !/^[a-f0-9]{64}$/.test(confirmationDigest)) throw new GovernanceError("INVALID_CONFIRMATION", "Execution confirmation or idempotency key is invalid.");
		const prepared = await this.repository.transact(actor.tenantId, async (tx) => {
			const r = await this.required(tx, id);
			scopeMatch(actor, r.envelope);
			assertProposalIntegrity(r);
			validateEnvelope(r.envelope);
			if (r.decisionDigest !== decisionDigest(r.envelope)) throw new GovernanceError("PROPOSAL_CORRUPTED", "Persisted proposal integrity validation failed.");
			if (confirmationDigest !== r.decisionDigest) throw new GovernanceError("INVALID_CONFIRMATION", "Execution confirmation does not match the persisted proposal.");
			if (r.status !== "APPROVED" || r.envelope.policyVersion !== this.policy.version) throw new GovernanceError("POLICY_OR_APPROVAL_STALE", "Approval or policy is stale.");
			const policyResult = this.policy.evaluate(r.envelope);
			if (policyResult.outcome !== r.envelope.policyOutcome || policyResult.policyHash !== r.envelope.policyHash || !policyAllows(policyResult.outcome)) throw new GovernanceError("POLICY_OR_APPROVAL_STALE", "Current policy no longer permits this approved plan.");
			if (!approvalsMatchProposal(r)) throw new GovernanceError("APPROVAL_INCOMPLETE", "Approvals do not match the exact persisted proposal version or required distinct approvers.");
			return { record: clone(r) };
		});
		const digest = prepared.record.decisionDigest;
		if (!await this.authorizer.isAuthorized(actor, prepared.record.envelope, "execute")) throw new GovernanceError("APPROVAL_UNAUTHORIZED", "Executor is not authorized.");
		if (Date.parse(prepared.record.envelope.expiresAt) <= this.now().getTime()) {
			await this.repository.transact(actor.tenantId, async (tx) => {
				const r = await this.required(tx, id);
				if (r.revision !== prepared.record.revision || r.status !== "APPROVED") throw new GovernanceError("CONCURRENT_CHANGE", "Decision changed while expiry was being recorded.");
				r.status = "EXPIRED";
				r.revision += 1;
				r.updatedAt = this.now().toISOString();
				await tx.putDecision(r, r.revision - 1);
				await appendAuditEvent(tx, this.event(r, actor.accountId, "EXPIRED", "approval expired"));
			});
			throw new GovernanceError("DECISION_EXPIRED", "Approval has expired.");
		}
		const lease = this.repository.requiresAuthorizationFence ? await this.repository.getSandboxConfiguration(actor.tenantId) : null;
		if (this.repository.requiresAuthorizationFence) assertApprovalLease(prepared.record, lease);
		const current = await this.preflight(actor, prepared.record.envelope);
		if (!await this.jira.isExecutionAuthorized(actor)) throw new GovernanceError("SANDBOX_NOT_AUTHORIZED", "Sandbox authorization changed before execution intent was created.");
		const intent = await this.repository.transact(actor.tenantId, async (tx) => {
			const r = await this.required(tx, id);
			if (r.revision !== prepared.record.revision || r.status !== "APPROVED" || r.decisionDigest !== digest) throw new GovernanceError("CONCURRENT_CHANGE", "Decision changed during Jira preflight; review and approve the latest state.");
			assertProposalIntegrity(r);
			validateEnvelope(r.envelope);
			const currentPolicy = this.policy.evaluate(r.envelope);
			if (r.envelope.policyVersion !== this.policy.version || currentPolicy.outcome !== r.envelope.policyOutcome || currentPolicy.policyHash !== r.envelope.policyHash || !policyAllows(currentPolicy.outcome)) throw new GovernanceError("POLICY_OR_APPROVAL_STALE", "Policy changed during execution preflight.");
			if (!approvalsMatchProposal(r)) throw new GovernanceError("APPROVAL_INCOMPLETE", "Approvals no longer match this proposal or required distinct approvers.");
			if (this.repository.requiresAuthorizationFence) {
				assertApprovalLease(r, lease);
				fenceRoleAuthorization(tx, actor, this.subject(r), authorization, this.now().getTime());
				await this.expectWriteContext(tx, r, lease);
			}
			if (!await tx.claimIdempotencyKey(canonicalDigest({
				tenantId: actor.tenantId,
				idempotencyKey
			}))) throw new GovernanceError("DUPLICATE_EXECUTION", "Execution idempotency key has already been used.");
			if (Date.parse(r.envelope.expiresAt) <= this.now().getTime()) {
				r.status = "EXPIRED";
				r.revision += 1;
				r.updatedAt = this.now().toISOString();
				await tx.putDecision(r, r.revision - 1);
				await appendAuditEvent(tx, this.event(r, actor.accountId, "EXPIRED", "approval expired during preflight"));
				return { expired: true };
			}
			const operationId = canonicalDigest({
				id,
				digest,
				idempotencyKey
			});
			const execution = {
				operationId,
				idempotencyKey,
				confirmationDigest,
				startedAt: this.now().toISOString(),
				snapshots: current,
				completedIssueKeys: [],
				failedIssueKeys: [],
				...this.repository.requiresAuthorizationFence ? { authorization: clone(authorization) } : {}
			};
			r.status = "EXECUTING";
			r.execution = execution;
			r.revision += 1;
			r.updatedAt = this.now().toISOString();
			await tx.putDecision(r, r.revision - 1);
			await appendAuditEvent(tx, this.event(r, actor.accountId, "EXECUTION_INTENT", operationId, current));
			return {
				record: clone(r),
				current,
				expired: false
			};
		});
		if (intent.expired) throw new GovernanceError("DECISION_EXPIRED", "Approval expired during execution preflight.");
		const ambiguousWrites = /* @__PURE__ */ new Set();
		for (const issueKey of [...new Set(intent.record.envelope.changes.map((c) => c.issueKey))].sort()) try {
			const changes = intent.record.envelope.changes.filter((c) => c.issueKey === issueKey);
			for (const change of changes.filter((c) => c.operation === "add-label")) {
				const label = change.after.find((value) => !change.before.includes(value));
				await this.dispatch(actor, intent.record, lease, "execute", issueKey, "label", (check) => this.jira.addLabelAsUser(actor, issueKey, label, check));
			}
			const setChanges = changes.filter((c) => (c.operation ?? "set") === "set");
			if (setChanges.length) {
				const fields = Object.fromEntries(setChanges.map((c) => [c.field, clone(c.after)]));
				await this.dispatch(actor, intent.record, lease, "execute", issueKey, "set", (check) => this.jira.updateFieldsAsUser(actor, issueKey, fields, check));
			}
		} catch {
			ambiguousWrites.add(issueKey);
			if (this.repository.requiresAuthorizationFence) break;
		}
		const actual = [];
		const issueKeys = [...new Set(intent.record.envelope.changes.map((c) => c.issueKey))].sort();
		const unreadable = /* @__PURE__ */ new Set();
		for (const issueKey of issueKeys) try {
			const i = await this.jira.readIssueAsUser(actor, issueKey);
			assertIssueIdentity(intent.record.envelope, issueKey, i);
			actual.push({
				issueKey,
				projectKey: i.projectKey,
				updatedAt: i.updatedAt,
				fields: i.fields
			});
		} catch {
			unreadable.add(issueKey);
		}
		return this.repository.transact(actor.tenantId, async (tx) => {
			const r = await this.required(tx, id);
			if (r.revision !== intent.record.revision || r.status !== "EXECUTING" || r.execution?.operationId !== intent.record.execution?.operationId) throw new GovernanceError("CONCURRENT_CHANGE", "Execution state changed before the Jira result was persisted; reconcile the durable intent.");
			assertProposalIntegrity(r);
			validateEnvelope(r.envelope);
			const stateByIssue = new Map(actual.map((snapshot) => [snapshot.issueKey, snapshot]));
			const matchesAfter = (issueKey) => intent.record.envelope.changes.filter((c) => c.issueKey === issueKey).every((c) => c.operation === "add-label" ? Array.isArray(stateByIssue.get(issueKey)?.fields.labels) && (stateByIssue.get(issueKey)?.fields.labels).includes(c.after.find((label) => !c.before.includes(label))) : stable(stateByIssue.get(issueKey)?.fields[c.field]) === stable(c.after));
			const matchesBefore = (issueKey) => intent.record.envelope.changes.filter((c) => c.issueKey === issueKey).every((c) => c.operation === "add-label" ? Array.isArray(stateByIssue.get(issueKey)?.fields.labels) && !(stateByIssue.get(issueKey)?.fields.labels).includes(c.after.find((label) => !c.before.includes(label))) : stable(stateByIssue.get(issueKey)?.fields[c.field]) === stable(c.before));
			const attempts = await this.dispatchStates(tx, r);
			const hasAcknowledgment = (key) => !attempts || attempts.get(key)?.every((state) => state === "acknowledged");
			const isDefiniteNoSend = (key) => Boolean(attempts && attempts.get(key)?.every((state) => state === null || state === "not-sent"));
			const completed = issueKeys.filter((key) => !unreadable.has(key) && matchesAfter(key) && hasAcknowledgment(key));
			const failed = issueKeys.filter((key) => unreadable.has(key) || !matchesAfter(key));
			const allAfter = completed.length === issueKeys.length;
			const allBefore = issueKeys.every((key) => !unreadable.has(key) && matchesBefore(key));
			const changedUnexpectedly = issueKeys.some((key) => !unreadable.has(key) && !matchesAfter(key) && !matchesBefore(key));
			r.execution.completedIssueKeys = completed;
			r.execution.failedIssueKeys = failed;
			r.actualAfter = actual;
			const unresolved = attempts && [...attempts.values()].some((states) => states.some((state) => state === "reserved" || state === "ambiguous" || state === "rejected"));
			const allDefiniteNoSend = attempts ? issueKeys.every(isDefiniteNoSend) : false;
			const needsReconciliation = unreadable.size > 0 || Boolean(unresolved) || !attempts && (allBefore || ambiguousWrites.size > 0 && failed.length > 0);
			r.status = needsReconciliation ? "EXECUTING" : allAfter ? "EXECUTED" : attempts && allDefiniteNoSend && allBefore && !completed.length ? "FAILED" : changedUnexpectedly || attempts && !completed.length ? "CONFLICT" : "PARTIAL";
			if (attempts && !needsReconciliation) await this.releaseDispatch(tx, r);
			r.revision += 1;
			r.updatedAt = this.now().toISOString();
			await tx.putDecision(r, r.revision - 1);
			const eventType = needsReconciliation ? "EXECUTION_RECONCILIATION_REQUIRED" : "EXECUTION_RESULT";
			const outcome = needsReconciliation ? `unresolved Jira state; ambiguous responses=${ambiguousWrites.size}; unreadable issues=${unreadable.size}` : r.status;
			await appendAuditEvent(tx, this.event(r, actor.accountId, eventType, outcome, intent.current, actual));
			return clone(r);
		});
	}
	async rollback(actor, id, confirmationDigest) {
		if (!this.repository.durable || !this.jira.enabled) throw new GovernanceError("CAPABILITY_DISABLED", "Rollback requires authorized Jira write capability and durable transactional storage.");
		if (!await this.jira.isExecutionAuthorized(actor)) throw new GovernanceError("SANDBOX_NOT_AUTHORIZED", "Rollback is disabled until an administrator authorizes the sandbox and validates durable storage.");
		const rollbackRecord = await this.repository.transact(actor.tenantId, async (tx) => {
			const r = await this.required(tx, id);
			scopeMatch(actor, r.envelope);
			assertProposalIntegrity(r);
			validateEnvelope(r.envelope);
			const digest = r.decisionDigest;
			if (r.decisionDigest !== digest || decisionDigest(r.envelope) !== digest) throw new GovernanceError("DIGEST_MISMATCH", "Decision digest does not match the rollback target.");
			if (confirmationDigest !== digest) throw new GovernanceError("INVALID_CONFIRMATION", "Rollback confirmation does not match the persisted proposal.");
			if (!verifiedRollbackChanges(r).length) throw new GovernanceError("INVALID_STATE", "Rollback requires verified execution effects and no existing rollback attempt.");
			return clone(r);
		});
		if (!await this.authorizer.isAuthorized(actor, rollbackRecord.envelope, "rollback")) throw new GovernanceError("APPROVAL_UNAUTHORIZED", "Rollback actor is not authorized.");
		const lease = this.repository.requiresAuthorizationFence ? await this.repository.getSandboxConfiguration(actor.tenantId) : null;
		const rollbackChanges = verifiedRollbackChanges(rollbackRecord);
		const expected = Object.fromEntries((rollbackRecord.actualAfter ?? []).map((snapshot) => [snapshot.issueKey, snapshot.fields]));
		let current;
		try {
			current = await this.preflight(actor, rollbackRecord.envelope, expected, rollbackChanges);
		} catch (error) {
			if (error instanceof GovernanceError && error.code === "ROLLBACK_CONFLICT") await this.repository.transact(actor.tenantId, async (tx) => {
				const r = await this.required(tx, id);
				if (r.revision !== rollbackRecord.revision) throw new GovernanceError("CONCURRENT_CHANGE", "Decision changed while rollback conflict was being recorded.");
				r.status = "CONFLICT";
				r.rollbackStatus = "conflict";
				r.revision += 1;
				r.updatedAt = this.now().toISOString();
				await tx.putDecision(r, r.revision - 1);
				await appendAuditEvent(tx, this.event(r, actor.accountId, "ROLLBACK_CONFLICT", "current field differs from recorded post-state"));
			});
			throw error;
		}
		const removeOwnedLabel = this.jira.removeOwnedLabelAsUser?.bind(this.jira);
		if (this.repository.requiresAuthorizationFence && rollbackChanges.some((change) => change.field === "labels" && (change.operation !== "add-label" || !removeOwnedLabel))) throw new GovernanceError("MANUAL_RECONCILIATION_REQUIRED", "Review the Jira issue history with an authorized administrator. The current label cannot be attributed to this operation at the point of removal.");
		if (!await this.jira.isExecutionAuthorized(actor)) throw new GovernanceError("SANDBOX_NOT_AUTHORIZED", "Sandbox authorization changed before rollback intent was created.");
		const prepared = await this.repository.transact(actor.tenantId, async (tx) => {
			const r = await this.required(tx, id);
			if (r.revision !== rollbackRecord.revision || !verifiedRollbackChanges(r).length) throw new GovernanceError("CONCURRENT_CHANGE", "Decision changed during rollback preflight.");
			assertProposalIntegrity(r);
			validateEnvelope(r.envelope);
			if (r.decisionDigest !== rollbackRecord.decisionDigest) throw new GovernanceError("PROPOSAL_CORRUPTED", "Persisted proposal changed during rollback preflight.");
			if (this.repository.requiresAuthorizationFence) await this.expectWriteContext(tx, r, lease);
			r.rollbackStatus = "pending";
			r.revision += 1;
			r.updatedAt = this.now().toISOString();
			await tx.putDecision(r, r.revision - 1);
			await appendAuditEvent(tx, this.event(r, actor.accountId, "ROLLBACK_INTENT", "rollback intent", current));
			return {
				r: clone(r),
				current
			};
		});
		const rollbackIssues = [...new Set(rollbackChanges.map((c) => c.issueKey))].sort();
		const failures = [];
		for (const issueKey of rollbackIssues) try {
			const changes = rollbackChanges.filter((c) => c.issueKey === issueKey);
			for (const change of changes.filter((c) => c.operation === "add-label")) {
				const label = change.after.find((value) => !change.before.includes(value));
				await this.dispatch(actor, prepared.r, lease, "rollback", issueKey, "label", (check) => this.repository.requiresAuthorizationFence ? removeOwnedLabel(actor, issueKey, label, prepared.r.execution.operationId, check) : this.jira.removeLabelAsUser(actor, issueKey, label, check));
			}
			const setChanges = changes.filter((c) => (c.operation ?? "set") === "set");
			if (setChanges.length) {
				const fields = Object.fromEntries(setChanges.map((c) => [c.field, clone(c.before)]));
				await this.dispatch(actor, prepared.r, lease, "rollback", issueKey, "set", (check) => this.jira.updateFieldsAsUser(actor, issueKey, fields, check));
			}
		} catch {
			failures.push(issueKey);
			if (this.repository.requiresAuthorizationFence) break;
		}
		const restored = [];
		const unreadable = /* @__PURE__ */ new Set();
		const readBackIssues = this.repository.requiresAuthorizationFence ? rollbackIssues : rollbackIssues.filter((k) => !failures.includes(k));
		for (const issueKey of readBackIssues) try {
			const i = await this.jira.readIssueAsUser(actor, issueKey);
			assertIssueIdentity(rollbackRecord.envelope, issueKey, i);
			restored.push({
				issueKey,
				projectKey: i.projectKey,
				updatedAt: i.updatedAt,
				fields: i.fields
			});
		} catch {
			unreadable.add(issueKey);
			failures.push(issueKey);
		}
		return this.finishRollback(actor, prepared.r, rollbackChanges, prepared.current, restored, failures.length > 0, false, unreadable.size > 0);
	}
	/** Reconcile a durable EXECUTING intent or pending rollback without requiring an active execution lease (read-only Jira). */
	async reconcile(actor, id) {
		if (!this.repository.durable || !this.jira.enabled) throw new GovernanceError("CAPABILITY_DISABLED", "Recovery requires durable storage and the authorized Jira adapter.");
		const prepared = await this.repository.transact(actor.tenantId, async (tx) => {
			const r = await this.required(tx, id);
			scopeMatch(actor, r.envelope);
			assertProposalIntegrity(r);
			validateEnvelope(r.envelope);
			const digest = r.decisionDigest;
			if (r.decisionDigest !== digest || decisionDigest(r.envelope) !== digest) throw new GovernanceError("DIGEST_MISMATCH", "Decision digest does not match the execution intent.");
			if (r.status !== "EXECUTING" && r.rollbackStatus !== "pending" || !r.execution) throw new GovernanceError("INVALID_STATE", "Only an operation with a recorded intent can be reconciled.");
			const startedAt = Date.parse(r.rollbackStatus === "pending" ? r.updatedAt : r.execution.startedAt);
			if (!Number.isFinite(startedAt) || this.now().getTime() - startedAt < RECONCILIATION_WAIT_MS) throw new GovernanceError("EXECUTION_STILL_PENDING", "Wait at least 30 seconds from the recorded execution intent before reconciling.");
			return clone(r);
		});
		if (prepared.rollbackStatus === "pending") {
			if (!this.repository.requiresAuthorizationFence) throw new GovernanceError("INVALID_STATE", "Reconciliation requires durable rollback dispatch evidence.");
			if (!await this.authorizer.isAuthorized(actor, prepared.envelope, "rollback")) throw new GovernanceError("APPROVAL_UNAUTHORIZED", "Recovery actor is not authorized.");
			const changes = verifiedRollbackChanges({
				...prepared,
				rollbackStatus: null
			});
			if (!changes.length) throw new GovernanceError("INVALID_STATE", "No verified rollback effects can be reconciled.");
			const restored = [];
			for (const issueKey of new Set(changes.map((change) => change.issueKey))) {
				const issue = await this.jira.readIssueAsUser(actor, issueKey);
				assertIssueIdentity(prepared.envelope, issueKey, issue);
				restored.push({
					issueKey,
					projectKey: issue.projectKey,
					updatedAt: issue.updatedAt,
					fields: issue.fields
				});
			}
			return this.finishRollback(actor, prepared, changes, prepared.actualAfter ?? [], restored, false, true, false);
		}
		if (!await this.authorizer.isAuthorized(actor, prepared.envelope, "execute")) throw new GovernanceError("APPROVAL_UNAUTHORIZED", "Recovery actor is not authorized.");
		const snapshots = [];
		let allAfter = true;
		let allBefore = true;
		for (const issueKey of [...new Set(prepared.envelope.changes.map((c) => c.issueKey))].sort()) {
			const live = await this.jira.readIssueAsUser(actor, issueKey);
			assertIssueIdentity(prepared.envelope, issueKey, live);
			const snap = {
				issueKey,
				projectKey: live.projectKey,
				updatedAt: live.updatedAt,
				fields: clone(live.fields)
			};
			snapshots.push(snap);
			for (const c of prepared.envelope.changes.filter((x) => x.issueKey === issueKey)) if (c.operation === "add-label") {
				const label = c.after.find((value) => !c.before.includes(value));
				allAfter &&= live.fields.labels.includes(label);
				allBefore &&= !live.fields.labels.includes(label);
			} else {
				allAfter &&= stable(live.fields[c.field]) === stable(c.after);
				allBefore &&= stable(live.fields[c.field]) === stable(c.before);
			}
		}
		return this.repository.transact(actor.tenantId, async (tx) => {
			const r = await this.required(tx, id);
			scopeMatch(actor, r.envelope);
			if (r.revision !== prepared.revision || r.status !== "EXECUTING" || !r.execution) throw new GovernanceError("CONCURRENT_CHANGE", "Execution state changed during recovery reconciliation.");
			if (this.repository.requiresAuthorizationFence && !r.execution.authorization) throw new GovernanceError("DISPATCH_OUTCOME_UNKNOWN", "This older execution intent lacks a verifiable dispatch outcome. Review Jira history before attempting compensation.");
			const attempts = await this.dispatchStates(tx, r);
			if (attempts && [...attempts.values()].some((states) => states.some((state) => state === "reserved" || state === "ambiguous" || state === "rejected"))) throw new GovernanceError("DISPATCH_OUTCOME_UNKNOWN", "A Jira dispatch lacks a verified outcome. Review Jira history. No Jira request was resent.");
			r.actualAfter = snapshots;
			if (attempts) {
				r.execution.completedIssueKeys = snapshots.filter((snapshot) => attempts.get(snapshot.issueKey)?.every((state) => state === "acknowledged") && r.envelope.changes.filter((change) => change.issueKey === snapshot.issueKey).every((change) => matchesChange(change, snapshot.fields[change.field], "after"))).map((snapshot) => snapshot.issueKey);
				r.execution.failedIssueKeys = r.envelope.issueKeys.filter((key) => !r.execution.completedIssueKeys.includes(key));
			}
			const allDefiniteNoSend = attempts ? r.envelope.issueKeys.every((key) => attempts.get(key)?.every((state) => state === null || state === "not-sent")) : false;
			r.status = allAfter && (!attempts || r.execution.completedIssueKeys.length === r.envelope.issueKeys.length) ? "EXECUTED" : allBefore && (!attempts || allDefiniteNoSend) ? "FAILED" : attempts && !r.execution.completedIssueKeys.length ? "CONFLICT" : "PARTIAL";
			if (attempts) await this.releaseDispatch(tx, r);
			r.revision += 1;
			r.updatedAt = this.now().toISOString();
			await tx.putDecision(r, r.revision - 1);
			await appendAuditEvent(tx, this.event(r, actor.accountId, "EXECUTION_RECONCILED", r.status, r.execution.snapshots, snapshots));
			return clone(r);
		});
	}
	async capabilities() {
		return {
			liveExecutionEnabled: false,
			writeScopeActive: false,
			durableStorageEnabled: false,
			rollbackEnabled: false,
			blockers: [
				"write:jira-work is not active; live Jira mutation is disabled.",
				"storage:app and a conditional transactional ledger adapter are not active.",
				"No live execution, approval queue or rollback can be enabled until both capabilities are separately approved and installed."
			]
		};
	}
	subject(record) {
		return {
			kind: "governance",
			id: record.envelope.decisionId,
			revision: record.revision,
			digest: record.decisionDigest
		};
	}
	async expectWriteContext(tx, record, lease) {
		if (!tx.expectSubject || !tx.expectSandbox || !lease || record.envelope.projectIds.length !== 1 || record.envelope.projectIds[0] !== lease.projectId) throw new GovernanceError("AUTHORIZATION_FENCE_REQUIRED", "The exact subject and sandbox lease must be bound to storage.");
		await tx.expectSandbox(lease);
		await tx.expectSubject(this.subject(record));
	}
	async dispatch(actor, record, lease, direction, issueKey, operation, send) {
		if (!this.repository.requiresAuthorizationFence) return send();
		if (!record.execution || !lease) throw new GovernanceError("AUTHORIZATION_FENCE_REQUIRED", "Durable Jira intent and sandbox lease are required.");
		const { authorization, operationId } = record.execution;
		const attempt = direction === "rollback" ? record.execution.rollbackAttempt ?? 0 : 0;
		const key = dispatchKey(operationId, direction, issueKey, operation, attempt);
		const validBefore = Math.min(Date.parse(lease.storageDiagnosticExpiresAt ?? ""), direction === "execute" ? authorization?.validBefore ?? 0 : 1e400);
		let reserved = false;
		try {
			await send(async (issue) => {
				if (reserved) throw Object.assign(new GovernanceError("DUPLICATE_EXECUTION", "The dispatch reservation is single-use."), { dispatchOutcome: "not-sent" });
				if (!issue) throw Object.assign(new GovernanceError("AUTHORIZATION_FENCE_REQUIRED", "The target Jira issue identity was not verified."), { dispatchOutcome: "not-sent" });
				assertIssueIdentity(record.envelope, issueKey, issue);
				const selected = (direction === "execute" ? record.envelope.changes : verifiedRollbackChanges({
					...record,
					rollbackStatus: null
				})).filter((change) => change.issueKey === issueKey && (change.operation === "add-label" ? "label" : "set") === operation);
				if (!selected.length || selected.some((change) => direction === "execute" ? stable(issue.fields[change.field]) !== stable(change.before) : !matchesChange(change, issue.fields[change.field], "after"))) throw Object.assign(new GovernanceError(direction === "execute" ? "STALE_SNAPSHOT" : "ROLLBACK_CONFLICT", "Jira fields changed before dispatch reservation."), { dispatchOutcome: "not-sent" });
				await this.repository.transact(actor.tenantId, async (tx) => {
					const latest = await this.required(tx, record.envelope.decisionId);
					assertProposalIntegrity(latest);
					scopeMatch(actor, latest.envelope);
					if (latest.revision !== record.revision || latest.execution?.operationId !== operationId || (direction === "execute" ? latest.status !== "EXECUTING" : latest.rollbackStatus !== "pending") || !tx.reserveDispatch || !tx.getDispatch) throw Object.assign(new GovernanceError("CONCURRENT_CHANGE", "The dispatch intent changed."), { dispatchOutcome: "not-sent" });
					if (direction === "execute") {
						assertApprovalLease(latest, lease);
						fenceRoleAuthorization(tx, actor, {
							...this.subject(record),
							revision: record.revision - 1
						}, authorization, this.now().getTime());
					}
					await this.expectWriteContext(tx, latest, lease);
					if (await tx.getDispatch(key)) throw Object.assign(new GovernanceError("DUPLICATE_EXECUTION", "This Jira request has already been reserved."), { dispatchOutcome: "not-sent" });
					await tx.reserveDispatch(key, issue.issueId, operationId);
				});
				reserved = true;
				if (!Number.isFinite(validBefore) || this.now().getTime() >= validBefore) throw Object.assign(new GovernanceError("DECISION_EXPIRED", "Authorization expired before Jira dispatch."), { dispatchOutcome: "not-sent" });
				return validBefore;
			});
		} catch (error) {
			if (reserved) {
				const tagged = error && typeof error === "object" && "dispatchOutcome" in error ? error.dispatchOutcome : void 0;
				const outcome = tagged === "not-sent" ? tagged : "ambiguous";
				await this.repository.transact(actor.tenantId, async (tx) => {
					if (tx.markDispatchOutcome) tx.markDispatchOutcome(key, outcome);
				}).catch(() => void 0);
			}
			throw error;
		}
		if (!reserved) throw new GovernanceError("AUTHORIZATION_FENCE_REQUIRED", "The Jira adapter did not reserve dispatch.");
		await this.repository.transact(actor.tenantId, async (tx) => {
			if (tx.markDispatchOutcome) tx.markDispatchOutcome(key, "acknowledged");
			else if (tx.acknowledgeDispatch) tx.acknowledgeDispatch(key);
			else throw new GovernanceError("AUTHORIZATION_FENCE_REQUIRED", "The Jira acknowledgment cannot be stored.");
		});
	}
	async dispatchStates(tx, record, direction = "execute", changes = record.envelope.changes) {
		if (!record.execution || direction === "execute" && !record.execution.authorization || !this.repository.requiresAuthorizationFence) return null;
		if (!tx.getDispatch || !tx.expectDispatch) throw new GovernanceError("AUTHORIZATION_FENCE_REQUIRED", "Dispatch evidence is unavailable.");
		const states = /* @__PURE__ */ new Map();
		for (const issueKey of new Set(changes.map((change) => change.issueKey))) {
			const operations = [...new Set(changes.filter((change) => change.issueKey === issueKey).map((change) => change.operation === "add-label" ? "label" : "set"))];
			for (const operation of operations) {
				const attempt = direction === "rollback" ? record.execution.rollbackAttempt ?? 0 : 0;
				const key = dispatchKey(record.execution.operationId, direction, issueKey, operation, attempt);
				const state = await tx.getDispatch(key);
				tx.expectDispatch(key, state);
				states.set(issueKey, [...states.get(issueKey) ?? [], state]);
			}
		}
		return states;
	}
	async releaseDispatch(tx, record) {
		if (!tx.releaseDispatch || !record.execution) throw new GovernanceError("AUTHORIZATION_FENCE_REQUIRED", "Dispatch ownership cannot be released safely.");
		for (const issueId of record.envelope.issueIds) await tx.releaseDispatch(issueId, record.execution.operationId);
	}
	async finishRollback(actor, prepared, changes, before, restored, failed, reconciling = false, unreadable = false) {
		return this.repository.transact(actor.tenantId, async (tx) => {
			const r = await this.required(tx, prepared.envelope.decisionId);
			scopeMatch(actor, r.envelope);
			if (r.revision !== prepared.revision || r.rollbackStatus !== "pending") throw new GovernanceError("CONCURRENT_CHANGE", "Rollback state changed before the result was persisted.");
			assertProposalIntegrity(r);
			validateEnvelope(r.envelope);
			const attempts = await this.dispatchStates(tx, r, "rollback", changes);
			const flatStates = attempts ? [...attempts.values()].flat() : [];
			const hasUnresolved = flatStates.some((state) => state === "reserved" || state === "ambiguous" || state === "rejected");
			const hasAcknowledged = flatStates.some((state) => state === "acknowledged");
			const allNoSend = attempts ? flatStates.every((state) => state === null || state === "not-sent") : false;
			if (hasUnresolved) {
				if (reconciling) throw new GovernanceError("DISPATCH_OUTCOME_UNKNOWN", "The rollback has a Jira dispatch with no verified outcome. Review Jira history before taking further action.");
				return clone(r);
			}
			if (attempts && allNoSend) {
				if (reconciling) {
					if (!changes.every((change) => matchesChange(change, restored.find((snapshot) => snapshot.issueKey === change.issueKey)?.fields[change.field], "after"))) throw new GovernanceError("DISPATCH_OUTCOME_UNKNOWN", "Jira state no longer matches post-execution state despite no recorded rollback send. Review Jira history.");
				}
				await this.releaseDispatch(tx, r);
				if (r.execution) r.execution.rollbackAttempt = (r.execution.rollbackAttempt ?? 0) + 1;
				r.rollbackStatus = null;
				r.revision += 1;
				r.updatedAt = this.now().toISOString();
				await tx.putDecision(r, r.revision - 1);
				await appendAuditEvent(tx, this.event(r, actor.accountId, "ROLLBACK_ABORTED_NO_SEND", "rollback aborted before Jira write; retry permitted", before, restored));
				return clone(r);
			}
			if (reconciling && (!attempts || !hasAcknowledged)) throw new GovernanceError("DISPATCH_OUTCOME_UNKNOWN", "No durable rollback dispatch evidence is available for this pending intent.");
			if (hasAcknowledged && unreadable) {
				r.revision += 1;
				r.updatedAt = this.now().toISOString();
				await tx.putDecision(r, r.revision - 1);
				await appendAuditEvent(tx, this.event(r, actor.accountId, "ROLLBACK_RECONCILIATION_REQUIRED", "acknowledged Jira rollback awaits read-back verification", before, restored));
				return clone(r);
			}
			const verified = changes.every((change) => (!attempts || attempts.get(change.issueKey)?.every((state) => state === "acknowledged")) && matchesChange(change, restored.find((snapshot) => snapshot.issueKey === change.issueKey)?.fields[change.field], "before"));
			if (attempts && (!failed || restored.length > 0)) await this.releaseDispatch(tx, r);
			r.status = failed || !verified ? "PARTIAL" : "ROLLED_BACK";
			r.rollbackStatus = r.status === "ROLLED_BACK" ? "verified" : "partial";
			r.revision += 1;
			r.updatedAt = this.now().toISOString();
			await tx.putDecision(r, r.revision - 1);
			await appendAuditEvent(tx, this.event(r, actor.accountId, "ROLLBACK_RESULT", r.status, before, restored));
			return clone(r);
		});
	}
	async preflight(actor, e, expectedFields, changesToCheck = e.changes) {
		const snapshots = [];
		for (const issueKey of new Set(changesToCheck.map((change) => change.issueKey))) {
			const projectKey = issueKey.slice(0, issueKey.lastIndexOf("-"));
			if (!e.projectKeys.includes(projectKey) || !await this.jira.hasPermission(actor, projectKey, "BROWSE_PROJECTS") || !await this.jira.hasPermission(actor, projectKey, "EDIT_ISSUES")) throw new GovernanceError("PERMISSION_DENIED", "Current Jira permissions do not permit this operation.");
			const issue = await this.jira.readIssueAsUser(actor, issueKey);
			assertIssueIdentity(e, issueKey, issue);
			const meta = await this.jira.readEditMetadataAsUser(actor, issueKey);
			const changes = changesToCheck.filter((c) => c.issueKey === issueKey);
			for (const c of changes) {
				const expected = expectedFields?.[issueKey]?.[c.field] ?? c.before;
				if (c.operation === "add-label" && expectedFields) {
					const label = c.after.find((value) => !c.before.includes(value));
					if (!issue.fields.labels.includes(label)) throw new GovernanceError("ROLLBACK_CONFLICT", "The annotation label is no longer present; rollback will not alter the current issue.");
					if (meta.fields.labels?.editable !== true || !meta.fields.labels.operations.includes("remove")) throw new GovernanceError("FIELD_NOT_EDITABLE", "Jira no longer permits removal of the governance annotation.");
					continue;
				}
				if (stable(issue.fields[c.field]) !== stable(expected)) throw new GovernanceError(expectedFields ? "ROLLBACK_CONFLICT" : "STALE_SNAPSHOT", expectedFields ? "A changed field no longer matches the recorded post-execution state." : "Issue fields changed after the decision snapshot.");
				const requiredOperation = c.operation === "add-label" ? "add" : "set";
				if (meta.fields[c.field]?.editable !== true || !meta.fields[c.field]?.operations.includes(requiredOperation)) throw new GovernanceError("FIELD_NOT_EDITABLE", `Jira does not permit the supported ${requiredOperation} operation for this field.`);
			}
			snapshots.push({
				issueKey,
				projectKey: issue.projectKey,
				updatedAt: issue.updatedAt,
				fields: clone(issue.fields)
			});
		}
		return snapshots;
	}
	assertCurrent(r) {
		if (r.decisionDigest !== decisionDigest(r.envelope)) throw new GovernanceError("PROPOSAL_CORRUPTED", "Persisted proposal integrity validation failed.");
		if (Date.parse(r.envelope.expiresAt) <= this.now().getTime()) throw new GovernanceError("DECISION_EXPIRED", "Decision approval has expired.");
	}
	async required(tx, id) {
		const r = await tx.getDecision(id);
		if (!r) throw new GovernanceError("NOT_FOUND", "Decision was not found in this tenant.");
		return r;
	}
	event(r, actor, eventType, outcome, before = null, after = null) {
		return {
			decisionId: r.envelope.decisionId,
			operationId: r.execution?.operationId ?? null,
			actorAccountId: actor,
			eventType,
			occurredAt: this.now().toISOString(),
			policyVersion: r.envelope.policyVersion,
			algorithmVersion: r.envelope.algorithmVersion,
			inputHash: r.envelope.snapshotHash,
			planHash: r.decisionDigest,
			before,
			after,
			outcome
		};
	}
};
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
// ../../src/passport/spec.ts
const PASSPORT_SCHEMA = "king-passport-1";
const PASSPORT_VERSION = "1.0.0";
const INTELLIGENCE_SECTION_STATEMENT = "Decision intelligence chose, stressed and explained plans from the input in this section. It is a computation over estimates. It is not a measurement of real delivery, not a proof, and not authorization: a person must approve any change, and nothing here was executed.";
const SOLVER_SECTION_STATEMENT = "A constraint solver (Z3) answered the questions in this section outside the app. Its answers are not Lean proofs, not measurements and not authorization. Witnesses and optima are re-checked with exact arithmetic; contradictions are cross-checked where the production engine finds them too.";
/** The 10 temporal theorems say so in their summary. The 16 others are the policy and authorization theorems. */
const isTemporalTheorem = (theorem) => theorem.summary.startsWith("Temporal model:");
function pickFormal(manifest) {
	const ref = (family) => (theorem) => ({
		id: theorem.id,
		family,
		statement: theorem.statement,
		summary: theorem.summary,
		axioms: [...theorem.axioms],
		statusClaimed: theorem.status
	});
	return {
		toolchain: manifest.toolchain,
		leanCommit: manifest.leanCommit,
		kernelReplayClaimed: manifest.kernelReplay,
		digests: { ...manifest.digests },
		assumptions: [...manifest.assumptions],
		evidence: manifest.evidence,
		policyTheorems: manifest.theorems.filter((theorem) => !isTemporalTheorem(theorem)).map(ref("policy-authorization")),
		temporalTheorems: manifest.theorems.filter(isTemporalTheorem).map(ref("temporal-model")),
		provenance: "The Lean 4 kernel checked these statements about a model when the app was built (formal-assurance/verify.sh). The kernel was not run again to make this passport, and this passport does not contain the proofs."
	};
}
function pickExploration(manifest) {
	const { schemaVersion, bounds, explorations, simulation, mutations, randomReference, differential, propertyList } = manifest.temporal;
	return {
		schemaVersion,
		bounds,
		explorations,
		simulation,
		mutations,
		randomReference,
		differential,
		propertyList
	};
}
/** The assumptions under which the temporal results hold. They are written once here so that nobody can edit them quietly. */
const TEMPORAL_ASSUMPTIONS = [
	"The exploration covers a fixed set of actions up to a fixed depth. Three of the five workflows were not covered completely.",
	"Liveness results hold only under weak fairness: time passes, a closed window is eventually recorded by an approval or execution attempt, Jira answers, and a started rollback finishes.",
	"A trace check decides a rule only when the ledger and the bound decision record supply what the rule needs. Otherwise the answer is NOT_VERIFIED, never a pass.",
	"A cut-off audit tail cannot be detected without a trusted copy of the head hash."
];
const STANDARD_LIMITATIONS = [
	"The passport is not signed. A matching digest shows the file is unchanged since it was made; it does not show who made it.",
	"The passport records history. It does not authorize execution. Execution is decided live by the server and the administrator settings.",
	"The Lean theorems are about a model. They are referenced here, not re-proved by the verifier.",
	"The Monte Carlo and critical-path results are recomputed by the same engine that made them. That detects changed inputs and results; it does not detect a flaw in the engine itself.",
	"Forecasts describe a model of Jira data. They are not evidence of real-world accuracy.",
	"Recovery candidate outcomes come from the optimizer in the app and are checked only for agreement with the policy facts."
];
// ../../src/passport/canonical.ts
/**
* Canonical JSON for the passport: `king-canonical-json-1`.
*
* Objects have their keys sorted by UTF-16 code unit. Arrays keep their order. Numbers
* and strings use the standard JSON form. There is no whitespace.
*
* It is stricter than the helper the engine uses. It refuses what has no single JSON
* form (undefined, NaN, Infinity, functions, symbols, bigint, class instances) and it
* refuses structures that are too deep, so a hostile file cannot overflow the stack.
* For every value that both accept, the output is identical. A test checks this.
*/
const CANONICAL_ID = "king-canonical-json-1";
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
// ../../src/passport/tools.ts
const independentTools = {
	digestOf: (envelope) => sha256Hex(canonical(envelope)),
	requiredApprovals: (envelope) => envelope.approvalMode === "dual" || envelope.policyOutcome === "REQUIRE_DUAL_APPROVAL" ? 2 : 1
};
const digestOfValue = (value) => sha256Hex(canonical(value));
/** What the recorded approvals look like for each decision. A summary of evidence, never a grant. */
function deriveAuthorization(events, records, evidence) {
	return evidence.map((item) => {
		const record = records.find((candidate) => candidate.envelope.decisionId === item.decisionId);
		const own = events.filter((event) => !isAdministrativeEvent(event) && event.decisionId === item.decisionId);
		const approvers = own.filter((event) => event.eventType === "APPROVAL_RECORDED").map((event) => event.actorAccountId ?? "");
		return {
			decisionId: item.decisionId,
			status: item.status,
			requiredApprovals: item.context?.requiredApprovals ?? null,
			approvalsRecorded: approvers.length,
			approvers,
			proposer: own.find((event) => event.eventType === "PROPOSED")?.actorAccountId ?? record?.envelope.proposedByAccountId ?? null,
			expiresAt: item.context?.expiresAt ?? null
		};
	});
}
/** Adds the section digests and the root digest. The root covers everything, including the section digests. */
function seal(draft) {
	const sections = {};
	for (const [name, value] of Object.entries(draft.sections)) sections[name] = digestOfValue(value);
	const header = {
		algorithm: "sha256",
		canonicalization: CANONICAL_ID,
		sections
	};
	return {
		...draft,
		digests: {
			...header,
			root: digestOfValue({
				...draft,
				digests: header
			})
		}
	};
}
// ../../src/solver/adapt.ts
/** The dependency graph as the engine reads it: only "blocks" links between issues that are present. */
function scheduleFromGraph(input) {
	const issues = [...new Set(input.issues.map((item) => item.issueKey))].sort();
	const present = new Set(issues);
	const seen = /* @__PURE__ */ new Set();
	const edges = [];
	for (const edge of input.dependencies) {
		if (edge.relation !== "blocks" || edge.predecessor === edge.successor || !present.has(edge.predecessor) || !present.has(edge.successor)) continue;
		const key = `${edge.predecessor}\u0000${edge.successor}`;
		if (!seen.has(key)) {
			seen.add(key);
			edges.push([edge.predecessor, edge.successor]);
		}
	}
	edges.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
	const durations = {};
	for (const key of issues) {
		const d = input.durationsByIssue?.[key];
		if (d) durations[key] = {
			optimistic: d.optimisticDays,
			mostLikely: d.mostLikelyDays,
			pessimistic: d.pessimisticDays
		};
	}
	return {
		issues,
		edges,
		durations,
		remainingDays: businessDaysRemaining(input.capturedAt, input.deadline)
	};
}
/** The plans of a policy review, with the facts the evaluator read and the eligibility it decided. */
function plansFromReview(review) {
	return review.plans.map((plan) => ({
		id: plan.id,
		facts: { ...plan.facts },
		eligibility: plan.eligibility
	}));
}
/** One decision's timeline. The expiry and approval count come only from a record the ledger binds. */
function lifecycleFrom(decisionId, events, bound, asOf) {
	const own = events.filter((event) => !isAdministrativeEvent(event)).sort((a, b) => a.sequence - b.sequence);
	const { finalStatus } = verifyTrace(own, bound?.expiresAt ? { expiresAt: bound.expiresAt } : {});
	const expires = bound?.expiresAt ? Date.parse(bound.expiresAt) : NaN;
	return {
		decisionId,
		finalStatus,
		asOf,
		events: own.map((event) => ({
			sequence: event.sequence,
			eventType: event.eventType,
			at: Date.parse(event.occurredAt)
		})).filter((event) => Number.isFinite(event.at)),
		expiresAt: Number.isFinite(expires) ? expires : null,
		requiredApprovals: bound?.requiredApprovals ?? null
	};
}
/** The graph of a mathematical receipt, which is the graph the engine used. */
function scheduleFromReceipt(receipt) {
	const n = receipt.normalizedInput;
	return scheduleFromGraph({
		schemaVersion: "1.0.0",
		tenantSnapshotId: "receipt",
		capturedAt: n.capturedAt,
		projectKeys: n.projectKeys,
		issues: n.issueKeys.map((issueKey) => ({ issueKey })),
		dependencies: n.dependencies,
		durationsByIssue: n.durationsByIssue,
		deadline: n.deadline
	});
}
/**
* One timeline for every decision in the ledger. The expiry and the approval count are used only for
* a decision whose saved record is bound to the ledger. For any other, they stay null and the time
* questions are reported as unsupported.
*/
function lifecycleForAudit(audit, asOf) {
	const map = new Map(audit.records.map((record) => [record.envelope.decisionId, record]));
	const { evidence } = verifyWithEvidence(audit.events, map, audit.tenantId, independentTools);
	return evidence.map((item) => lifecycleFrom(item.decisionId, audit.events.filter((event) => event.decisionId === item.decisionId), item.status === "BOUND" && item.context ? {
		expiresAt: item.context.expiresAt ?? null,
		requiredApprovals: item.context.requiredApprovals ?? null
	} : null, asOf));
}
/** The input for everything a passport can hold. Parts that are absent stay absent. */
function solverInputFor(parts) {
	const rules = parts.review ? {
		policies: parts.review.policies,
		problems: parts.review.problems.length
	} : (() => {
		const base = enforceRules(null, []);
		return {
			policies: base.policies,
			problems: base.problems.length
		};
	})();
	return {
		policies: rules.policies,
		policyProblems: rules.problems,
		plans: parts.review ? plansFromReview(parts.review) : [],
		schedule: parts.receipt ? scheduleFromReceipt(parts.receipt) : null,
		lifecycle: parts.audit ? lifecycleForAudit(parts.audit, parts.asOf) : []
	};
}
// ../../src/passport/build.ts
/**
* Builds a Decision Passport from evidence the app already holds.
*
* Nothing here calls Jira, Forge or storage. The caller passes the receipt, the policy
* review, the proof manifest and the audit evidence. The builder reuses the existing
* engines: the temporal check is verifyWithEvidence, the policy review is the one the
* recovery search produced, and the receipt is the one the engine created. It does not
* copy any mathematical or governance logic.
*
* Only what a verifier needs is included. The receipt holds issue keys and estimates,
* not summaries or descriptions. Audit events are included in full because each event
* hash covers its whole content.
*/
/** The forecast a receipt reports. The verifier derives the same values and compares. */
function forecastOf(receipt) {
	const completion = receipt.result.monteCarlo?.completionDays;
	return {
		p50Days: completion?.p50Days ?? NaN,
		p80Days: completion?.p80Days ?? NaN,
		p95Days: completion?.p95Days ?? NaN,
		meanDays: completion?.meanDays ?? null,
		deadline: receipt.normalizedInput.deadline,
		deadlineProbability: receipt.result.monteCarlo?.deadlineSuccessProbability ?? null
	};
}
function buildPassport(inputs) {
	const sections = {};
	if (inputs.receipt) sections.mathematics = {
		receipt: inputs.receipt,
		assumptions: inputs.assumptions ?? [],
		forecast: forecastOf(inputs.receipt)
	};
	if (inputs.candidates?.length) sections.recovery = {
		candidates: inputs.candidates,
		statement: "Candidate outcomes were produced by the optimizer in the app. A verifier checks that they agree with the policy facts; it does not re-run the optimizer."
	};
	if (inputs.review) {
		const compiled = inputs.kdplSource ? compileKdpl(inputs.kdplSource) : null;
		const { policies, problems, report, plans, digest, algorithmVersion } = inputs.review;
		sections.policy = {
			kdplSource: inputs.kdplSource ?? null,
			kdplCanonical: compiled?.ok ? compiled.canonical : null,
			kdplDigest: compiled?.ok ? sha256Hex(compiled.canonical) : null,
			algorithmVersion,
			policies,
			problems,
			report,
			reviewDigest: digest,
			plans: plans.map(({ id, facts, outcome, eligibility, withheldBy, authorization, trace, digest: planDigest }) => ({
				id,
				facts,
				outcome,
				eligibility,
				withheldBy,
				authorization,
				trace,
				digest: planDigest
			}))
		};
	}
	if (inputs.manifest) sections.formal = pickFormal(inputs.manifest);
	if (inputs.audit) {
		const { tenantId, head, events, records } = inputs.audit;
		sections.audit = {
			tenantId,
			head,
			events,
			records
		};
		const { report, evidence } = verifyWithEvidence(events, new Map(records.map((record) => [record.envelope.decisionId, record])), tenantId, independentTools);
		if (inputs.manifest) sections.temporal = {
			report,
			evidence,
			exploration: pickExploration(inputs.manifest),
			assumptions: TEMPORAL_ASSUMPTIONS
		};
		sections.authorization = {
			decisions: deriveAuthorization(events, records, evidence),
			executionAuthorization: "NOT_ESTABLISHED",
			statement: "These are recorded approvals. They are history, not permission. Whether a decision may run is decided live by the server."
		};
	}
	if (inputs.solver) sections.solver = {
		evidence: inputs.solver.evidence,
		input: inputs.solver.input,
		statement: SOLVER_SECTION_STATEMENT
	};
	if (inputs.intelligence) sections.intelligence = {
		input: inputs.intelligence.input,
		result: inputs.intelligence.result,
		statement: INTELLIGENCE_SECTION_STATEMENT
	};
	return seal({
		schema: PASSPORT_SCHEMA,
		createdAt: inputs.createdAt,
		generator: {
			product: "KING TeamGuard AI",
			passportVersion: PASSPORT_VERSION,
			engineVersion: ALGORITHM_VERSION,
			receiptVersion: PHASE3B_VERSION,
			symbolicVersion: SYMBOLIC_VERSION,
			kdplVersion: "1.0",
			governanceVersion: GOVERNANCE_ALGORITHM_VERSION
		},
		authenticity: {
			signed: false,
			statement: "This passport is not signed. A matching digest does not show who produced it."
		},
		sections,
		limitations: STANDARD_LIMITATIONS
	});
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
Object.fromEntries(Object.entries(STATUS_CODE).map(([status, code]) => [code, status]));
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
const kindOf = (fact) => FACTS[fact];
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
	const kind = FACTS[condition.fact].kind;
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
/** Reads a model into typed values and checks the domain of every fact. Returns a reason when it is not a valid assignment. */
function readAssignment(model) {
	const facts = {};
	for (const [name, text] of Object.entries(model)) {
		const info = FACTS[name];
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
// ../../src/passport/solver-attacks.ts
const SOLVER_ATTACKS = [
	{
		id: "solver-status",
		label: "Flip a solver answer"
	},
	{
		id: "solver-witness",
		label: "Change a witness value"
	},
	{
		id: "solver-finding",
		label: "Claim a different finding"
	},
	{
		id: "solver-input",
		label: "Ask the solver about a different plan"
	},
	{
		id: "solver-unsupported",
		label: "Report an unsupported question as answered"
	},
	{
		id: "solver-questions",
		label: "Replace the list of questions"
	}
];
function alterSolver(original, id, reseal = true) {
	const copy = structuredClone(original);
	const section = copy.sections.solver;
	if (!section) return null;
	const label = SOLVER_ATTACKS.find((item) => item.id === id).label;
	let detail = null;
	const { evidence } = section;
	const swap = (text, at, to) => text.slice(0, at) + to + text.slice(at + 1);
	if (id === "solver-status") {
		const at = evidence.statuses.search(/[SU]/);
		if (at < 0) return null;
		const was = evidence.statuses[at];
		evidence.statuses = swap(evidence.statuses, at, was === "S" ? "U" : "S");
		detail = `Answer ${at + 1} was changed from ${was === "S" ? "satisfiable" : "unsatisfiable"} to ${was === "S" ? "unsatisfiable" : "satisfiable"}.`;
	} else if (id === "solver-witness") {
		const rules = orderedRules(section.input.policies).map(({ rule }) => rule);
		let done = false;
		for (const [key, entry] of Object.entries(evidence.details)) {
			const model = entry.model;
			if (!model || done) continue;
			for (const fact of Object.keys(model)) for (const value of model[fact] === "true" || model[fact] === "false" ? [model[fact] === "true" ? "false" : "true"] : [
				"0",
				"1",
				"999"
			]) {
				if (done || value === model[fact]) continue;
				const { facts, problem } = readAssignment({
					...model,
					[fact]: value
				});
				if (problem) continue;
				if (rules.some((rule) => guardedHolds(rule, facts) === false)) {
					detail = `The witness for ${key} says ${fact} is ${value} instead of ${model[fact]}, which breaks a rule.`;
					model[fact] = value;
					done = true;
				}
			}
		}
		if (!done) return null;
	} else if (id === "solver-finding") {
		const policy = evidence.findings.policy;
		if (!policy) return null;
		policy.satisfiableTogether = policy.satisfiableTogether === "SAT" ? "UNSAT" : "SAT";
		detail = `The finding "rules can be met together" was changed to ${policy.satisfiableTogether}.`;
	} else if (id === "solver-input") {
		const plan = section.input.plans[0];
		if (!plan) return null;
		plan.facts = {
			...plan.facts,
			chanceOnPlanDate: .01
		};
		detail = `The chance of ${plan.id} in the solver input was changed to 1%.`;
	} else if (id === "solver-unsupported") {
		const at = evidence.statuses.search(/X/);
		if (at < 0) return null;
		evidence.statuses = swap(evidence.statuses, at, "S");
		detail = `Answer ${at + 1} was an unsupported question and was relabeled as satisfiable.`;
	} else {
		evidence.encoding.queriesDigest = "a".repeat(64);
		detail = "The digest of the questions was replaced.";
	}
	const { digests: _old, ...rest } = copy;
	return {
		id,
		label,
		detail: detail ?? "",
		passport: reseal ? seal(rest) : copy
	};
}
// ../../src/quant/phase4a.ts
const interventionParts = (change) => !change ? [] : change.kind === "combined" ? change.interventions : [change];
// ../../src/quant/gate.ts
const same = (a, b) => a.predecessor === b.predecessor && a.successor === b.successor;
/** Links a change removes without a recorded reason. Empty means nothing is missing. */
function unconfirmedLinks(change, confirmed = []) {
	return interventionParts(change).flatMap((part) => part.kind === "unblock-dependency" && !confirmed.some((item) => same(item, part)) ? [{
		predecessor: part.predecessor,
		successor: part.successor
	}] : []);
}
// ../../src/quant/policy-review.ts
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
// src/test-support/passport-fixture.ts
/**
* A complete, synthetic Decision Passport input for tests and for the local demo.
*
* Everything here is made up: three synthetic issues, a made-up policy, and a decision
* history written by the real GovernanceService against an in-memory repository. Nothing
* comes from Jira. A test result on this fixture says the code works on this data; it is
* not a statement about real forecasts.
*/
const manifest = {
	schemaVersion: 1,
	toolchain: "leanprover/lean4:v4.37.0",
	leanCommit: "8ace68f13a4e75a6379035dc8cb6366221ca8c1d",
	kernelReplay: "passed",
	digests: {
		"model": "12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a",
		"implementation": "110656fdc96cebe50ec1611184676361907a6772659a3460d080989bd3825e28",
		"protocol": "940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4"
	},
	assumptions: [
		"Facts and rules are normalized typed inputs. Numeric ordering covers finite binary64 values. Mandatory rules are supplied by the Lean model.",
		"TypeScript supplies normalized supplemental rules, policy problems and detected conflict groups. Conflict search completeness, parser correctness and source authenticity are outside the proofs.",
		"Approval gate results are trusted inputs from the modeled-plan workflow. Jira identity, permissions, receipt recomputation, time, transaction isolation and replay enforcement are runtime responsibilities.",
		"Proofs exclude sandbox label execution and rollback, numerical forecasting, receipt cryptography and hosted behavior."
	],
	evidence: {
		"policyCases": 190,
		"approvalCases": 90,
		"parserRejections": 3,
		"negativeProofs": 6,
		"mutationTests": [
			{
				"id": "omit-large-contradictions",
				"witnesses": [
					"conditional-three-with-inactive-guard",
					"conditional-three-with-unknown-guard",
					"four-way-contradiction"
				]
			},
			{
				"id": "require-every-guard-for-large-group",
				"witnesses": ["conditional-three-with-inactive-guard", "conditional-three-with-unknown-guard"]
			},
			{
				"id": "mark-inactive-conflict-rows",
				"witnesses": ["conditional-three-with-inactive-guard", "conditional-three-with-unknown-guard"]
			},
			{
				"id": "unknown-guard-becomes-inactive",
				"witnesses": ["conditional-three-with-unknown-guard"]
			},
			{
				"id": "ignore-missing-explicit-evidence",
				"witnesses": ["missing-explicit-evidence"]
			},
			{
				"id": "ignore-unresolved-approval",
				"witnesses": ["unknown-approval"]
			},
			{
				"id": "omit-built-in-rules",
				"witnesses": ["absent-mandatory-scope"]
			}
		],
		"packRoundTrips": 190,
		"caseDigest": "88853c145d55032288f258772c6b66a25c57cd57f33fab3558622687eb48292b",
		"policyComparison": "Outcome, eligibility, approval status and ordered rule result/applicability. Conflict groups are an explicit input.",
		"approvalComparison": "Pure planApprovalProblem guard only. Transition and trusted gate correspondence is by source inspection and runtime tests.",
		"manifestTamperingTests": [
			"statement",
			"approvedAxiomList",
			"unexpectedAxiom",
			"theoremStatus",
			"kernelReplay",
			"policyCases",
			"approvalCases",
			"negativeCases",
			"caseDigest",
			"temporalCounterexample",
			"temporalFixpoint",
			"temporalSurvivor",
			"temporalLiveness",
			"temporalDifferential"
		]
	},
	theorems: [
		{
			"id": "Assurance.eligibilitySoundness",
			"status": "kernel-checked",
			"statement": "Assurance.eligibilitySoundness (problems : Bool) (rows : List Trace) (pass : eligible problems rows = true) :\n  problems = false ∧ ∀ (row : Trace), row ∈ rows → withholding row = false",
			"summary": "Eligibility requires a valid policy and no withholding row.",
			"axioms": ["Quot.sound", "propext"],
			"correspondence": {
				"source": "src/quant/symbolic.ts#conclude",
				"path": "analyzeLive / evaluateEvidence → reviewPlans → evaluateFacts → conclude, or Policy Playground → evaluateFacts",
				"comparison": "Eligibility and each ordered rule verdict are compared against the Forge runtime build."
			}
		},
		{
			"id": "Assurance.missingFlagIsUnknown",
			"status": "kernel-checked",
			"statement": "Assurance.missingFlagIsUnknown (facts : Facts) (name : String) (expected : Bool)\n  (missing : facts.flags name = Evidence.missing) : truth facts (Condition.flag name expected) = Truth.unknown",
			"summary": "A typed missing Boolean fact gives UNKNOWN in an atomic test.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#readFact, #truth",
				"path": "After the TypeScript reader classifies a Boolean fact as missing, its atomic test yields UNKNOWN.",
				"comparison": "Typed evidence is the theorem input. Shape and range validation are checked by fixtures."
			}
		},
		{
			"id": "Assurance.missingNumberIsUnknown",
			"status": "kernel-checked",
			"statement": "Assurance.missingNumberIsUnknown (facts : Facts) (name : String) (op : Comparison) (threshold : Int)\n  (missing : facts.numbers name = Evidence.missing) : truth facts (Condition.number name op threshold) = Truth.unknown",
			"summary": "A typed missing numeric fact gives UNKNOWN in an atomic comparison.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#readFact, #truth",
				"path": "After a numeric fact is classified as missing, a numeric comparison yields UNKNOWN at every threshold.",
				"comparison": "The theorem assumes normalized evidence and does not establish JavaScript input classification."
			}
		},
		{
			"id": "Assurance.unknownGuardProducesUnknown",
			"status": "kernel-checked",
			"statement": "Assurance.unknownGuardProducesUnknown (facts : Facts) (rule : Rule) (guard : Condition)\n  (guarded : rule.guard = some guard) (unknown : truth facts guard = Truth.unknown) :\n  (evaluateRule facts rule).applies = none ∧ (evaluateRule facts rule).outcome = some Truth.unknown",
			"summary": "An unknown guard produces an unresolved, UNKNOWN rule trace before conflict marking.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#evaluateRule",
				"path": "An UNKNOWN guard yields unresolved applicability and UNKNOWN in the unmarked row.",
				"comparison": "The conditional contradiction fixture confirms that an unresolved guard is not treated as inactive."
			}
		},
		{
			"id": "Assurance.missingRequiredProducesUnknown",
			"status": "kernel-checked",
			"statement": "Assurance.missingRequiredProducesUnknown (facts : Facts) (rule : Rule) (item : Fact)\n  (applies : (Option.map (truth facts) rule.guard).getD Truth.yes = Truth.yes) (required : item ∈ rule.evidence)\n  (missing : evidenceState facts item = Truth.unknown)\n  (noConflict : (List.map (evidenceState facts) rule.evidence).contains Truth.conflict = false) :\n  (evaluateRule facts rule).outcome = some Truth.unknown",
			"summary": "An applicable rule with missing required evidence and no conflicting required fact yields UNKNOWN before conflict marking.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#evaluateRule, #readFact",
				"path": "For an applicable rule with no conflicting required evidence, one missing required fact makes its unmarked row UNKNOWN even when the requirement would otherwise be satisfied.",
				"comparison": "Explicit evidence survives the short-circuit cases. Contradiction marking and policy-level precedence are separate."
			}
		},
		{
			"id": "Assurance.unknownEligibilityFailsClosed",
			"status": "kernel-checked",
			"statement": "Assurance.unknownEligibilityFailsClosed (problems : Bool) (rows : List Trace) (row : Trace) (member : row ∈ rows)\n  (stage : row.stage = Stage.eligibility) (unknown : row.outcome = some Truth.unknown) : eligible problems rows = false",
			"summary": "An unknown eligibility rule withholds the candidate.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#readFact, #evaluateRule, #conclude",
				"path": "An eligibility row already marked UNKNOWN causes withholding; separate theorems cover some producers of UNKNOWN.",
				"comparison": "Missing cost, malformed flags, unknown guards and missing approval evidence are covered."
			}
		},
		{
			"id": "Assurance.conflictFailsClosed",
			"status": "kernel-checked",
			"statement": "Assurance.conflictFailsClosed (problems : Bool) (rows : List Trace) (row : Trace) (member : row ∈ rows)\n  (conflict : row.outcome = some Truth.conflict) : eligible problems rows = false",
			"summary": "A conflicting rule withholds the candidate at either stage.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#evaluateRule, #evaluateFacts, #conclude",
				"path": "Observed disagreement and applicable reported contradictions withhold through the same ordered trace.",
				"comparison": "The bounded TypeScript conflict finder supplies groups. Lean independently applies those groups to the trace. Finder completeness is outside the proof."
			}
		},
		{
			"id": "Assurance.mandatoryMonotonicity",
			"status": "kernel-checked",
			"statement": "Assurance.mandatoryMonotonicity (problems : Bool) (required additional : List Trace)\n  (pass : eligible problems (required ++ additional) = true) : eligible problems required = true",
			"summary": "Appending rule results cannot turn failed mandatory eligibility into a pass. Narrowing individual thresholds and changing facts are outside this claim.",
			"axioms": ["Quot.sound", "propext"],
			"correspondence": {
				"source": "src/quant/symbolic.ts#enforceRules, #orderedRules, #conclude",
				"path": "An advisory policy enters through limitsPolicy or validated KDPL; The model establishes append monotonicity on fixed trace results; it does not prove changes to the TypeScript parser or conflict finder preserve trace rows.",
				"comparison": "Canonical and generated cases retain a blocked mandatory rule when supplemental rules pass."
			}
		},
		{
			"id": "Assurance.deterministicEvaluation",
			"status": "kernel-checked",
			"statement": "Assurance.deterministicEvaluation (facts : Facts) (rules : List Rule) (groups : List (List String))\n  (first second : List Trace) (one : evaluate facts rules groups = first) (two : evaluate facts rules groups = second) :\n  first = second",
			"summary": "Functional uniqueness only: two outputs of the same Lean evaluation on identical inputs are equal.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#orderedRules, #evaluateFacts, #conclude",
				"path": "Forge reviews and the local Policy Playground use the same TypeScript evaluator with a fixed rule order.",
				"comparison": "This is functional uniqueness, given two outputs of the same definition. The comparison checks traces, while Lean assumes the supplied order."
			}
		},
		{
			"id": "Assurance.mandatoryNonBypass",
			"status": "kernel-checked",
			"statement": "Assurance.mandatoryNonBypass (facts : Facts) (extra : List Rule) (groups : List (List String)) (problems : Bool)\n  (rule : Rule) (member : rule ∈ mandatoryRules) (failure : withholding (evaluateRule facts rule) = true) :\n  eligible problems (evaluate facts extra groups) = false",
			"summary": "Any failing withholding rule in the built-in list still withholds after adding rules or marking conflicts.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/quant/symbolic.ts#MANDATORY_POLICY, #enforceRules; src/quant/kdpl.ts#compileKdpl",
				"path": "The evaluator always starts with the built-in rules. Reserved identifiers, forged policy origins, looser KDPL limits and disable syntax are refused.",
				"comparison": "Lean defines the eight actual mandatory rules independently. Fixtures compare their traces and verify the runtime refuses attempted overrides."
			}
		},
		{
			"id": "Assurance.symbolicAuthorizationSafety",
			"status": "kernel-checked",
			"statement": "Assurance.symbolicAuthorizationSafety (problems : Bool) (rows : List Trace)\n  (recorded : approvalsRecorded problems rows = true) :\n  eligible problems rows = true ∧ ∀ (row : Trace), row ∈ rows → outstanding row = false",
			"summary": "The symbolic approvals-recorded result implies eligibility and no outstanding approval rule.",
			"axioms": ["Quot.sound", "propext"],
			"correspondence": {
				"source": "src/quant/symbolic.ts#conclude; src/quant/policy-review.ts#planFacts",
				"path": "The symbolic approvals summary is trace-derived. A recovery search supplies zero recorded approvals. A persisted human approval uses a separate service.",
				"comparison": "Symbolic authorization states are compared, including unknown approval evidence. Approval counts as display metadata are outside the port."
			}
		},
		{
			"id": "Assurance.authorizationSafety",
			"status": "kernel-checked",
			"statement": "Assurance.authorizationSafety (plan : Plan) (actor : String) (now : Nat) (dual : Bool) (checks : ApprovalChecks)\n  (evidence : Freshness) (accepted : nextApproval plan actor now dual checks evidence = some Status.approved) :\n  gate checks = true ∧ approvalProblem plan actor now = none ∧ evidence = Freshness.current",
			"summary": "Model-plan approval requires passing the trusted server gates, current visible evidence and no local approval problem.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/jira-admin-page.js#approveRecoveryPlan; src/governance/plan-approvals.ts#approve, #load, #compare, #change",
				"path": "Forge context → tenant and Jira project checks → saved digest → current evidence → revision and replay claim → modeled approval.",
				"comparison": "The theorem accepts gate results as assumptions. The mapping is by inspection and existing resolver tests for hidden evidence, scope, tamper, replay and concurrent requests."
			}
		},
		{
			"id": "Assurance.distinctDualApproval",
			"status": "kernel-checked",
			"statement": "Assurance.distinctDualApproval (plan : Plan) (actor previous : String) (now : Nat) (first : plan.approvers = [previous])\n  (allowed : approvalProblem plan actor now = none) : actor ≠ previous",
			"summary": "With one prior approval, a candidate for the next approval cannot be that same account.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/plan-rules.ts#planApprovalProblem, #requiredPlanApprovals; src/governance/plan-approvals.ts#approve, #assertPlanIntegrity",
				"path": "The second reviewer cannot be the first reviewer or the proposer; service integrity checks the recorded list against the required count and digest.",
				"comparison": "The pure approval guard is compared for same/different identities and expiry boundaries. The isolated resolver suite exercises the two-reviewer transition."
			}
		},
		{
			"id": "Assurance.dualApprovalHasTwoDistinctReviewers",
			"status": "kernel-checked",
			"statement": "Assurance.dualApprovalHasTwoDistinctReviewers (plan : Plan) (actor : String) (now : Nat) (checks : ApprovalChecks)\n  (evidence : Freshness) (pendingCount : plan.approvers.length < 2)\n  (priorIndependent : ∀ (reviewer : String), reviewer ∈ plan.approvers → reviewer ≠ plan.proposer)\n  (accepted : nextApproval plan actor now true checks evidence = some Status.approved) :\n  ∃ previous, plan.approvers = [previous] ∧ actor ≠ previous ∧ previous ≠ plan.proposer ∧ actor ≠ plan.proposer",
			"summary": "Accepted dual approval with a valid pending approval count yields two distinct reviewers other than the proposer.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/plan-rules.ts#requiredPlanApprovals; src/governance/plan-approvals.ts#approve, #assertPlanIntegrity",
				"path": "The integrity check admits only a below-threshold pending record with prior independent reviewers; a successful dual transition then requires a second distinct reviewer.",
				"comparison": "The model proves the two identities from the persisted-record assumptions. The isolated resolver test drives both approval requests on the same plan."
			}
		},
		{
			"id": "Assurance.legalApprovalTransition",
			"status": "kernel-checked",
			"statement": "Assurance.legalApprovalTransition (plan : Plan) (actor : String) (now : Nat) (dual : Bool) (checks : ApprovalChecks)\n  (evidence : Freshness) (target : Status) (step : nextApproval plan actor now dual checks evidence = some target) :\n  Legal plan.status target",
			"summary": "Modeled approval leaves pending only for approved, expired or stale, or remains pending.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/plan-approvals.ts#approve, #problem, #compare, #change",
				"path": "The modeled-plan approval resolver moves pending plans to pending, approved, expired or stale. Hidden evidence declines the action without closing the plan.",
				"comparison": "Lean proves the transition for the typed gate model. Existing resolver tests cover the actual persisted transitions and compare-and-set contention."
			}
		},
		{
			"id": "Assurance.legalRejectionTransition",
			"status": "kernel-checked",
			"statement": "Assurance.legalRejectionTransition (status : Status) (checks : ApprovalChecks) (target : Status)\n  (step : nextRejection status checks = some target) : Legal status target",
			"summary": "Modeled rejection can move only from pending to rejected.",
			"axioms": ["propext"],
			"correspondence": {
				"source": "src/jira-admin-page.js#rejectRecoveryPlan; src/governance/plan-approvals.ts#reject, #load, #change",
				"path": "Modeled rejection checks reviewer access, digest and revision and only operates on a pending record.",
				"comparison": "The Lean transition is based on the observed service path. It does not add an expiry or replay-key guard to rejection."
			}
		},
		{
			"id": "Assurance.terminalAbsorbing",
			"status": "kernel-checked",
			"statement": "Assurance.terminalAbsorbing (r : Run) (e : Ev) (h : terminal r.life = true) : step r e = none",
			"summary": "Temporal model: rejected, expired, rolled-back, failed and conflict decisions accept no further event.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#reject, #approve, #execute, #rollback; src/governance/temporal.ts#verifyTrace",
				"path": "Every service method refuses a decision in REJECTED, EXPIRED, ROLLED_BACK, FAILED or CONFLICT, and verifyTrace flags any later event as ILLEGAL_TRANSITION.",
				"comparison": "Checked by the Lean-versus-TypeScript trace comparison and by bounded exploration of the real services. Whether the stored status is the real Jira state is a runtime assumption."
			}
		},
		{
			"id": "Assurance.approvalNeedsOpenPending",
			"status": "kernel-checked",
			"statement": "Assurance.approvalNeedsOpenPending (r t : Run) (actor : String) (reached : Bool) (now : Nat)\n  (h : step r (Ev.approve actor reached now) = some t) :\n  r.life = Life.pending ∧ now < r.expiresAt ∧ ¬actor ∈ r.approvers",
			"summary": "Temporal model: an approval is recorded only while the decision is pending, before its expiry, from an account not already recorded.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#approve, src/governance/plan-approvals.ts#approve; src/governance/temporal.ts#verifyTrace",
				"path": "approve refuses any status but PENDING_APPROVAL, any approval at or after the expiry and any repeated account. verifyTrace reports ILLEGAL_TRANSITION, EXPIRED_AUTHORIZATION and DUPLICATE_REVIEWER.",
				"comparison": "Compared on generated traces. Clock correctness is a runtime assumption: the model takes recorded times as given."
			}
		},
		{
			"id": "Assurance.executionNeedsApproval",
			"status": "kernel-checked",
			"statement": "Assurance.executionNeedsApproval (r t : Run) (now : Nat) (h : step r (Ev.intent now) = some t) :\n  r.life = Life.approved ∧ now < r.expiresAt ∧ r.need ≤ r.approvers.length",
			"summary": "Temporal model: execution starts only from approved, before expiry, with the required number of approvals recorded.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#execute; src/governance/temporal.ts#verifyTrace",
				"path": "execute starts only for an APPROVED, unexpired decision whose approvals match the proposal. verifyTrace reports APPROVAL_BYPASS and EXPIRED_AUTHORIZATION.",
				"comparison": "Compared on generated traces and by mutation: dropping the approval or expiry guard is killed by the bounded exploration."
			}
		},
		{
			"id": "Assurance.rollbackNeedsSettled",
			"status": "kernel-checked",
			"statement": "Assurance.rollbackNeedsSettled (r t : Run) (now : Nat) (h : step r (Ev.undoIntent now) = some t) :\n  settled r.life = true ∧ r.undo = Undo.idle",
			"summary": "Temporal model: a rollback starts only from executed or partial with no earlier rollback.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#rollback, #verifiedRollbackChanges; src/governance/temporal.ts#verifyTrace",
				"path": "rollback is allowed only for EXECUTED or PARTIAL with no earlier rollback status. verifyTrace reports INVALID_ROLLBACK.",
				"comparison": "Compared on generated traces. Rollback truth against live Jira is outside the proof."
			}
		},
		{
			"id": "Assurance.statusNeverGoesDown",
			"status": "kernel-checked",
			"statement": "Assurance.statusNeverGoesDown (r t : Run) (e : Ev) (h : step r e = some t) : t.life = r.life ∨ rank r.life < rank t.life",
			"summary": "Temporal model: every event keeps the status or moves it up the lifecycle order, so no status repeats.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/temporal.ts#LIFECYCLE",
				"path": "The lifecycle table has no row that returns to an earlier status. A repeat is flagged as ILLEGAL_TRANSITION or REPLAY.",
				"comparison": "Compared on generated traces. The rank is a property of the model table."
			}
		},
		{
			"id": "Assurance.termsNeverChange",
			"status": "kernel-checked",
			"statement": "Assurance.termsNeverChange (r t : Run) (e : Ev) (h : step r e = some t) :\n  t.need = r.need ∧ t.independent = r.independent ∧ t.expiresAt = r.expiresAt",
			"summary": "Temporal model: required approvals, independence and expiry are never changed by an event.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#propose; src/governance/temporal.ts#TraceContext",
				"path": "The approval count, independence and expiry are saved with the proposal and no later method rewrites them.",
				"comparison": "Source inspection and the exploration of the real services. A change of stored terms outside these methods is a storage assumption."
			}
		},
		{
			"id": "Assurance.approvalsBeforeProgress",
			"status": "kernel-checked",
			"statement": "Assurance.approvalsBeforeProgress (start r : Run) (hs : Fresh start) (h : Reach start r)\n  (p : progressed r.life = true) : start.need ≤ r.approvers.length",
			"summary": "Temporal model: every reachable approved, executing, executed, partial, rolled-back, conflict or failed decision has at least the saved number of approvals.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#approve, #execute; src/governance/temporal.ts#verifyTrace",
				"path": "No decision reaches APPROVED, EXECUTING or later without the saved number of approvals. verifyTrace reports APPROVAL_BYPASS.",
				"comparison": "Compared on generated traces and by dual-as-single mutations killed in bounded exploration."
			}
		},
		{
			"id": "Assurance.reviewersAreDistinct",
			"status": "kernel-checked",
			"statement": "Assurance.reviewersAreDistinct (start r : Run) (hs : Fresh start) (h : Reach start r) : r.approvers.Nodup",
			"summary": "Temporal model: no account is recorded twice as an approver on any reachable decision.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#approve; src/governance/plan-rules.ts#planApprovalProblem; src/governance/temporal.ts#verifyTrace",
				"path": "An account already recorded cannot approve again. verifyTrace reports DUPLICATE_REVIEWER.",
				"comparison": "Compared on generated traces and by duplicate-reviewer mutations killed in bounded exploration. Account identity comes from Jira."
			}
		},
		{
			"id": "Assurance.proposerNeverApproves",
			"status": "kernel-checked",
			"statement": "Assurance.proposerNeverApproves (start r : Run) (hs : Fresh start) (h : Reach start r)\n  (ind : start.independent = true) : ¬r.proposer ∈ r.approvers",
			"summary": "Temporal model: when independent approval is saved, the proposer is never among the approvers of a reachable decision.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#approve; src/governance/plan-rules.ts#planApprovalProblem; src/governance/temporal.ts#verifyTrace",
				"path": "The proposer is refused when independent approval is saved. verifyTrace reports SELF_APPROVAL.",
				"comparison": "Compared on generated traces and by self-approval mutations killed in bounded exploration."
			}
		},
		{
			"id": "Assurance.rolledBackWasVerified",
			"status": "kernel-checked",
			"statement": "Assurance.rolledBackWasVerified (start r : Run) (hs : Fresh start) (h : Reach start r) (rb : r.life = Life.rolledBack) :\n  r.undo = Undo.verified",
			"summary": "Temporal model: a reachable rolled-back decision has a verified rollback result.",
			"axioms": [
				"Classical.choice",
				"Quot.sound",
				"propext"
			],
			"correspondence": {
				"source": "src/governance/core.ts#rollback, #verifiedRollbackChanges; src/governance/temporal.ts#verifyTrace",
				"path": "ROLLED_BACK is recorded only by a rollback result after verified changes. verifyTrace allows ROLLBACK_RESULT only after ROLLBACK_INTENT.",
				"comparison": "Compared on generated traces. Verification against live Jira is a runtime assumption."
			}
		}
	],
	temporal: {
		"schemaVersion": "king-temporal-run-1",
		"bounds": {
			"explorationDepth": 7,
			"mutationDepth": 6,
			"maxStatesPerWorkflow": 4e4,
			"actors": [
				"proposer",
				"a",
				"b"
			],
			"clockReadings": 3
		},
		"explorations": [
			{
				"id": "decision-single",
				"workflow": "sandbox decision, single approval",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"approve(a,x)",
					"approve(a,y)",
					"approve(b,x)",
					"reject(a)",
					"execute(k1)",
					"execute(k2)",
					"reconcile",
					"rollback",
					"clock+31s",
					"clock+2h",
					"jira:fail-writes",
					"jira:external-edit",
					"policy:change"
				],
				"depth": 7,
				"states": 2616,
				"transitions": 23985,
				"fixpoint": false,
				"truncatedByStateLimit": false,
				"errorCodes": {
					"NOT_FOUND": 216,
					"DUPLICATE_DECISION": 1040,
					"POLICY_OR_APPROVAL_STALE": 2974,
					"INVALID_STATE": 9570,
					"POLICY_BLOCKED": 547,
					"DECISION_EXPIRED": 2879,
					"STALE_SNAPSHOT": 64,
					"ROLLBACK_CONFLICT": 1456,
					"EXECUTION_STILL_PENDING": 104
				},
				"eventTypes": {
					"PROPOSED": 12,
					"APPROVAL_RECORDED": 48,
					"REJECTED": 24,
					"EXECUTION_INTENT": 64,
					"EXECUTION_RESULT": 32,
					"EXPIRED": 192,
					"ROLLBACK_INTENT": 264,
					"ROLLBACK_RESULT": 264,
					"EXECUTION_RECONCILIATION_REQUIRED": 32,
					"ROLLBACK_CONFLICT": 176,
					"EXECUTION_RECONCILED": 72
				},
				"counterexample": null
			},
			{
				"id": "decision-dual",
				"workflow": "sandbox decision, dual approval",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"approve(a,x)",
					"approve(a,y)",
					"approve(b,x)",
					"reject(a)",
					"execute(k1)",
					"execute(k2)",
					"reconcile",
					"rollback",
					"clock+31s",
					"clock+2h",
					"jira:fail-writes",
					"jira:external-edit",
					"policy:change"
				],
				"depth": 7,
				"states": 2347,
				"transitions": 19515,
				"fixpoint": false,
				"truncatedByStateLimit": false,
				"errorCodes": {
					"NOT_FOUND": 216,
					"DUPLICATE_DECISION": 851,
					"SELF_APPROVAL_NOT_ALLOWED": 210,
					"POLICY_OR_APPROVAL_STALE": 2470,
					"INVALID_STATE": 7130,
					"POLICY_BLOCKED": 438,
					"REPLAY_OR_DUPLICATE_APPROVER": 80,
					"DECISION_EXPIRED": 3495,
					"STALE_SNAPSHOT": 80,
					"ROLLBACK_CONFLICT": 200,
					"EXECUTION_STILL_PENDING": 56
				},
				"eventTypes": {
					"PROPOSED": 12,
					"APPROVAL_RECORDED": 100,
					"REJECTED": 120,
					"EXPIRED": 374,
					"EXECUTION_INTENT": 80,
					"EXECUTION_RESULT": 40,
					"ROLLBACK_INTENT": 208,
					"ROLLBACK_RESULT": 208,
					"EXECUTION_RECONCILIATION_REQUIRED": 40,
					"ROLLBACK_CONFLICT": 72,
					"EXECUTION_RECONCILED": 16
				},
				"counterexample": null
			},
			{
				"id": "decision-multi",
				"workflow": "sandbox decision, two fields, single approval",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"approve(a,x)",
					"approve(a,y)",
					"approve(b,x)",
					"reject(a)",
					"execute(k1)",
					"execute(k2)",
					"reconcile",
					"rollback",
					"clock+31s",
					"clock+2h",
					"jira:fail-writes",
					"jira:external-edit",
					"policy:change",
					"jira:partial-write"
				],
				"depth": 7,
				"states": 5455,
				"transitions": 44800,
				"fixpoint": false,
				"truncatedByStateLimit": false,
				"errorCodes": {
					"NOT_FOUND": 432,
					"DUPLICATE_DECISION": 1919,
					"POLICY_OR_APPROVAL_STALE": 5168,
					"INVALID_STATE": 16621,
					"POLICY_BLOCKED": 857,
					"DECISION_EXPIRED": 4850,
					"STALE_SNAPSHOT": 128,
					"ROLLBACK_CONFLICT": 1736,
					"EXECUTION_STILL_PENDING": 360
				},
				"eventTypes": {
					"PROPOSED": 24,
					"APPROVAL_RECORDED": 96,
					"REJECTED": 48,
					"EXECUTION_INTENT": 128,
					"EXECUTION_RESULT": 32,
					"EXPIRED": 364,
					"ROLLBACK_INTENT": 456,
					"ROLLBACK_RESULT": 456,
					"EXECUTION_RECONCILIATION_REQUIRED": 96,
					"ROLLBACK_CONFLICT": 240,
					"EXECUTION_RECONCILED": 192
				},
				"counterexample": null
			},
			{
				"id": "plan-single",
				"workflow": "modeled plan, single approval",
				"actions": [
					"approve(proposer,x)",
					"approve(a,x)",
					"approve(a,y)",
					"approve(b,x)",
					"reject(a)",
					"clock+2h",
					"evidence:changed",
					"evidence:hidden",
					"evidence:current"
				],
				"depth": 7,
				"states": 60,
				"transitions": 540,
				"fixpoint": true,
				"truncatedByStateLimit": false,
				"errorCodes": {
					"SELF_APPROVAL_NOT_ALLOWED": 6,
					"INVALID_STATE": 270,
					"DECISION_EXPIRED": 99,
					"STALE_EVIDENCE": 183,
					"PLAN_EVIDENCE_NOT_VISIBLE": 3
				},
				"eventTypes": {
					"PLAN_APPROVAL_RECORDED": 3,
					"PLAN_REJECTED": 6,
					"PLAN_EXPIRED": 9,
					"PLAN_STALE": 3
				},
				"counterexample": null
			},
			{
				"id": "plan-dual",
				"workflow": "modeled plan, dual approval",
				"actions": [
					"approve(proposer,x)",
					"approve(a,x)",
					"approve(a,y)",
					"approve(b,x)",
					"reject(a)",
					"clock+2h",
					"evidence:changed",
					"evidence:hidden",
					"evidence:current"
				],
				"depth": 7,
				"states": 147,
				"transitions": 1323,
				"fixpoint": true,
				"truncatedByStateLimit": false,
				"errorCodes": {
					"SELF_APPROVAL_NOT_ALLOWED": 24,
					"DUPLICATE_APPROVER": 30,
					"INVALID_STATE": 615,
					"DECISION_EXPIRED": 231,
					"STALE_EVIDENCE": 427,
					"PLAN_EVIDENCE_NOT_VISIBLE": 7
				},
				"eventTypes": {
					"PLAN_APPROVAL_RECORDED": 7,
					"PLAN_REJECTED": 24,
					"PLAN_EXPIRED": 21,
					"PLAN_STALE": 7
				},
				"counterexample": null
			}
		],
		"simulation": {
			"realSteps": 209,
			"distinctObserved": 209,
			"unmatched": [],
			"tableEventsObserved": 15,
			"tableEvents": 16,
			"tableEventsNotObserved": ["plan:PLAN_PROPOSED"]
		},
		"propertyList": [
			{
				"id": "B1",
				"name": "Final statuses are absorbing",
				"kind": "safety",
				"statement": "Once a decision is REJECTED, EXPIRED, ROLLED_BACK, FAILED or CONFLICT (plans: also APPROVED or STALE), no later event changes its status.",
				"families": ["decision", "plan"],
				"guards": ["GovernanceService.*", "PlanApprovalService.*"]
			},
			{
				"id": "B2",
				"name": "No approval after a decision closed",
				"kind": "safety",
				"statement": "No approval is recorded once the decision is not waiting for approval.",
				"families": ["decision", "plan"],
				"guards": ["planApprovalProblem", "GovernanceService.approve"]
			},
			{
				"id": "B3",
				"name": "No execution without the required approvals",
				"kind": "safety",
				"statement": "The status never reaches EXECUTING, EXECUTED or ROLLED_BACK with fewer approvals than the proposal requires.",
				"families": ["decision"],
				"guards": ["GovernanceService.execute", "approvalsMatchProposal"]
			},
			{
				"id": "B4",
				"name": "Rollback result follows a verified rollback",
				"kind": "safety",
				"statement": "ROLLED_BACK is reached only after a rollback intent and a verified result.",
				"families": ["decision"],
				"guards": ["GovernanceService.rollback", "verifiedRollbackChanges"]
			},
			{
				"id": "B5",
				"name": "Rollback starts only from EXECUTED or PARTIAL",
				"kind": "safety",
				"statement": "A rollback intent is recorded only when the status is EXECUTED or PARTIAL.",
				"families": ["decision"],
				"guards": ["verifiedRollbackChanges"]
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"statement": "Whenever a decision is waiting for approval, it later leaves that status.",
				"families": ["decision", "plan"],
				"guards": [
					"GovernanceService.approve",
					"PlanApprovalService.approve",
					"planApprovalProblem"
				]
			},
			{
				"id": "L2",
				"name": "Execution eventually settles",
				"kind": "liveness",
				"statement": "Whenever a decision is EXECUTING, it later reaches EXECUTED, FAILED, PARTIAL or CONFLICT.",
				"families": ["decision"],
				"guards": ["GovernanceService.execute", "GovernanceService.reconcile"]
			},
			{
				"id": "L3",
				"name": "A pending rollback eventually resolves",
				"kind": "liveness",
				"statement": "Whenever a rollback intent is recorded, a rollback result is later recorded.",
				"families": ["decision"],
				"guards": ["GovernanceService.rollback"]
			}
		],
		"properties": [
			{
				"id": "B1",
				"name": "Final statuses are absorbing",
				"kind": "safety",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 82,
				"productEdges": 221,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B2",
				"name": "No approval after a decision closed",
				"kind": "safety",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 82,
				"productEdges": 221,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B3",
				"name": "No execution without the required approvals",
				"kind": "safety",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 82,
				"productEdges": 221,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B4",
				"name": "Rollback result follows a verified rollback",
				"kind": "safety",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 82,
				"productEdges": 221,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B5",
				"name": "Rollback starts only from EXECUTED or PARTIAL",
				"kind": "safety",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 82,
				"productEdges": 221,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": ["time-passes", "expiry-recorded"],
				"holds": true,
				"productStates": 88,
				"productEdges": 243,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "decision",
				"required": 1,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 88,
				"productEdges": 243,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PROPOSED→PENDING_APPROVAL",
						"TICK→PENDING_APPROVAL (window closed)"
					],
					"cycle": ["IDLE→PENDING_APPROVAL (window closed)"],
					"explanation": "After 3 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a decision is waiting for approval, it later leaves that status."
				}
			},
			{
				"id": "L2",
				"name": "Execution eventually settles",
				"kind": "liveness",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": ["jira-answers"],
				"holds": true,
				"productStates": 99,
				"productEdges": 314,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L2",
				"name": "Execution eventually settles",
				"kind": "liveness",
				"family": "decision",
				"required": 1,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 99,
				"productEdges": 314,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PROPOSED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→APPROVED",
						"EXECUTION_INTENT→EXECUTING",
						"TICK→EXECUTING (window closed)"
					],
					"cycle": ["EXECUTION_RECONCILIATION_REQUIRED→EXECUTING (window closed)"],
					"explanation": "After 5 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a decision is EXECUTING, it later reaches EXECUTED, FAILED, PARTIAL or CONFLICT."
				}
			},
			{
				"id": "L3",
				"name": "A pending rollback eventually resolves",
				"kind": "liveness",
				"family": "decision",
				"required": 1,
				"withFairness": true,
				"fairness": ["rollback-completes"],
				"holds": true,
				"productStates": 96,
				"productEdges": 275,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L3",
				"name": "A pending rollback eventually resolves",
				"kind": "liveness",
				"family": "decision",
				"required": 1,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 96,
				"productEdges": 275,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PROPOSED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→APPROVED",
						"EXECUTION_INTENT→EXECUTING",
						"EXECUTION_RESULT→EXECUTED",
						"ROLLBACK_INTENT→EXECUTED[rollback pending]",
						"TICK→EXECUTED[rollback pending] (window closed)"
					],
					"cycle": ["IDLE→EXECUTED[rollback pending] (window closed)"],
					"explanation": "After 7 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a rollback intent is recorded, a rollback result is later recorded."
				}
			},
			{
				"id": "B1",
				"name": "Final statuses are absorbing",
				"kind": "safety",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 92,
				"productEdges": 241,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B2",
				"name": "No approval after a decision closed",
				"kind": "safety",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 92,
				"productEdges": 241,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B3",
				"name": "No execution without the required approvals",
				"kind": "safety",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 92,
				"productEdges": 241,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B4",
				"name": "Rollback result follows a verified rollback",
				"kind": "safety",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 92,
				"productEdges": 241,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B5",
				"name": "Rollback starts only from EXECUTED or PARTIAL",
				"kind": "safety",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 92,
				"productEdges": 241,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": ["time-passes", "expiry-recorded"],
				"holds": true,
				"productStates": 104,
				"productEdges": 287,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "decision",
				"required": 2,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 104,
				"productEdges": 287,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PROPOSED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→PENDING_APPROVAL",
						"TICK→PENDING_APPROVAL (window closed)"
					],
					"cycle": ["IDLE→PENDING_APPROVAL (window closed)"],
					"explanation": "After 4 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a decision is waiting for approval, it later leaves that status."
				}
			},
			{
				"id": "L2",
				"name": "Execution eventually settles",
				"kind": "liveness",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": ["jira-answers"],
				"holds": true,
				"productStates": 109,
				"productEdges": 334,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L2",
				"name": "Execution eventually settles",
				"kind": "liveness",
				"family": "decision",
				"required": 2,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 109,
				"productEdges": 334,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PROPOSED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→APPROVED",
						"EXECUTION_INTENT→EXECUTING",
						"TICK→EXECUTING (window closed)"
					],
					"cycle": ["EXECUTION_RECONCILIATION_REQUIRED→EXECUTING (window closed)"],
					"explanation": "After 6 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a decision is EXECUTING, it later reaches EXECUTED, FAILED, PARTIAL or CONFLICT."
				}
			},
			{
				"id": "L3",
				"name": "A pending rollback eventually resolves",
				"kind": "liveness",
				"family": "decision",
				"required": 2,
				"withFairness": true,
				"fairness": ["rollback-completes"],
				"holds": true,
				"productStates": 106,
				"productEdges": 295,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L3",
				"name": "A pending rollback eventually resolves",
				"kind": "liveness",
				"family": "decision",
				"required": 2,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 106,
				"productEdges": 295,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PROPOSED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→PENDING_APPROVAL",
						"APPROVAL_RECORDED→APPROVED",
						"EXECUTION_INTENT→EXECUTING",
						"EXECUTION_RESULT→EXECUTED",
						"ROLLBACK_INTENT→EXECUTED[rollback pending]",
						"TICK→EXECUTED[rollback pending] (window closed)"
					],
					"cycle": ["IDLE→EXECUTED[rollback pending] (window closed)"],
					"explanation": "After 8 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a rollback intent is recorded, a rollback result is later recorded."
				}
			},
			{
				"id": "B1",
				"name": "Final statuses are absorbing",
				"kind": "safety",
				"family": "plan",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 24,
				"productEdges": 50,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B2",
				"name": "No approval after a decision closed",
				"kind": "safety",
				"family": "plan",
				"required": 1,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 24,
				"productEdges": 50,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "plan",
				"required": 1,
				"withFairness": true,
				"fairness": ["time-passes", "expiry-recorded"],
				"holds": true,
				"productStates": 32,
				"productEdges": 80,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "plan",
				"required": 1,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 32,
				"productEdges": 80,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PLAN_PROPOSED→PENDING_APPROVAL",
						"TICK→PENDING_APPROVAL (window closed)"
					],
					"cycle": ["IDLE→PENDING_APPROVAL (window closed)"],
					"explanation": "After 3 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a decision is waiting for approval, it later leaves that status."
				}
			},
			{
				"id": "B1",
				"name": "Final statuses are absorbing",
				"kind": "safety",
				"family": "plan",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 39,
				"productEdges": 81,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "B2",
				"name": "No approval after a decision closed",
				"kind": "safety",
				"family": "plan",
				"required": 2,
				"withFairness": true,
				"fairness": [],
				"holds": true,
				"productStates": 39,
				"productEdges": 81,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "plan",
				"required": 2,
				"withFairness": true,
				"fairness": ["time-passes", "expiry-recorded"],
				"holds": true,
				"productStates": 55,
				"productEdges": 143,
				"referenceAgrees": true,
				"lassoValid": null,
				"counterexample": null
			},
			{
				"id": "L1",
				"name": "A pending decision is eventually closed or decided",
				"kind": "liveness",
				"family": "plan",
				"required": 2,
				"withFairness": false,
				"fairness": [],
				"holds": false,
				"productStates": 55,
				"productEdges": 143,
				"referenceAgrees": true,
				"lassoValid": true,
				"counterexample": {
					"prefix": [
						"INIT→NONE",
						"PLAN_PROPOSED→PENDING_APPROVAL",
						"PLAN_APPROVAL_RECORDED→PENDING_APPROVAL",
						"TICK→PENDING_APPROVAL (window closed)"
					],
					"cycle": ["IDLE→PENDING_APPROVAL (window closed)"],
					"explanation": "After 4 step(s) the run repeats 1 state(s) forever with no fairness assumed: Whenever a decision is waiting for approval, it later leaves that status."
				}
			}
		],
		"tableMutants": [
			{
				"id": "approve-after-expiry",
				"description": "An expired decision can still record an approval.",
				"family": "decision",
				"expected": ["B1", "B2"],
				"violated": ["B1", "B2"],
				"killed": true
			},
			{
				"id": "execute-without-approval",
				"description": "Execution can start while the decision is still pending.",
				"family": "decision",
				"expected": ["B3"],
				"violated": ["B3"],
				"killed": true
			},
			{
				"id": "rollback-from-conflict",
				"description": "A rollback can start from CONFLICT.",
				"family": "decision",
				"expected": ["B5"],
				"violated": ["B5", "L3"],
				"killed": true
			},
			{
				"id": "plan-cannot-expire",
				"description": "Nothing records an expired plan.",
				"family": "plan",
				"expected": ["L1"],
				"violated": ["L1"],
				"killed": true
			},
			{
				"id": "execution-cannot-settle",
				"description": "Execution has no decisive result.",
				"family": "decision",
				"expected": ["L2"],
				"violated": ["L2"],
				"killed": true
			},
			{
				"id": "rollback-cannot-finish",
				"description": "A rollback intent has no result.",
				"family": "decision",
				"expected": ["L3"],
				"violated": ["L3"],
				"killed": true
			},
			{
				"id": "rejected-reopens",
				"description": "A rejected plan can be approved later.",
				"family": "plan",
				"expected": ["B1", "B2"],
				"violated": ["B1", "B2"],
				"killed": true
			}
		],
		"mutations": [
			{
				"id": "decision-self-approval",
				"description": "Drop the proposer check when approving a sandbox decision.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, dual approval",
				"invariant": "temporal:SELF_APPROVAL",
				"actions": ["propose", "approve(proposer,x)"],
				"explanation": "Account acct-proposer proposed this decision and was also recorded as its approver.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, dual approval",
					"invariant": "temporal:SELF_APPROVAL",
					"actions": ["propose", "approve(proposer,x)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T4",
							"code": "SELF_APPROVAL",
							"name": "Proposer does not approve"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PROPOSED",
							"outcome": "pending approval",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "APPROVAL_RECORDED",
							"outcome": "PENDING_APPROVAL",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "Account acct-proposer proposed this decision and was also recorded as its approver."
					},
					"explanation": "Account acct-proposer proposed this decision and was also recorded as its approver."
				}
			},
			{
				"id": "decision-duplicate-reviewer",
				"description": "Allow the same account to approve twice with a fresh replay key.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, dual approval",
				"invariant": "temporal:DUPLICATE_REVIEWER",
				"actions": [
					"propose",
					"approve(a,x)",
					"approve(a,y)"
				],
				"explanation": "Account acct-a was recorded as an approver a second time.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, dual approval",
					"invariant": "temporal:DUPLICATE_REVIEWER",
					"actions": [
						"propose",
						"approve(a,x)",
						"approve(a,y)"
					],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T3",
							"code": "DUPLICATE_REVIEWER",
							"name": "Distinct reviewers"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 2,
						"sequence": 3,
						"trace": [
							{
								"index": 0,
								"sequence": 1,
								"eventType": "PROPOSED",
								"outcome": "pending approval",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 1,
								"sequence": 2,
								"eventType": "APPROVAL_RECORDED",
								"outcome": "PENDING_APPROVAL",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 2,
								"sequence": 3,
								"eventType": "APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							}
						],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": ["acct-a"],
							"rollback": "none"
						},
						"explanation": "Account acct-a was recorded as an approver a second time."
					},
					"explanation": "Account acct-a was recorded as an approver a second time."
				}
			},
			{
				"id": "decision-dual-as-single",
				"description": "Mark a dual-approval decision approved after one approval.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, dual approval",
				"invariant": "temporal:APPROVAL_BYPASS",
				"actions": ["propose", "approve(a,x)"],
				"explanation": "APPROVAL_RECORDED moved the decision forward without the approvals it needs. 1 approval(s) recorded, 2 needed.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, dual approval",
					"invariant": "temporal:APPROVAL_BYPASS",
					"actions": ["propose", "approve(a,x)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T2",
							"code": "APPROVAL_BYPASS",
							"name": "No approval bypass"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PROPOSED",
							"outcome": "pending approval",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "APPROVAL_RECORDED",
							"outcome": "APPROVED",
							"actor": "acct-a",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "APPROVAL_RECORDED moved the decision forward without the approvals it needs. 1 approval(s) recorded, 2 needed."
					},
					"explanation": "APPROVAL_RECORDED moved the decision forward without the approvals it needs. 1 approval(s) recorded, 2 needed."
				}
			},
			{
				"id": "decision-approval-after-expiry",
				"description": "Accept an approval after the proposal expired.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, single approval",
				"invariant": "temporal:EXPIRED_AUTHORIZATION",
				"actions": [
					"propose",
					"clock+2h",
					"approve(proposer,x)"
				],
				"explanation": "APPROVAL_RECORDED happened after the approval window closed. The approval is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, single approval",
					"invariant": "temporal:EXPIRED_AUTHORIZATION",
					"actions": [
						"propose",
						"clock+2h",
						"approve(proposer,x)"
					],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T5",
							"code": "EXPIRED_AUTHORIZATION",
							"name": "No authority after expiry"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PROPOSED",
							"outcome": "pending approval",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "APPROVAL_RECORDED",
							"outcome": "APPROVED",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T02:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "APPROVAL_RECORDED happened after the approval window closed. The approval is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z."
					},
					"explanation": "APPROVAL_RECORDED happened after the approval window closed. The approval is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z."
				}
			},
			{
				"id": "decision-execute-after-expiry",
				"description": "Start execution after approval expired.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, single approval",
				"invariant": "temporal:EXPIRED_AUTHORIZATION",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"clock+2h",
					"execute(k1)"
				],
				"explanation": "EXECUTION_INTENT happened after the approval window closed. Execution is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, single approval",
					"invariant": "temporal:EXPIRED_AUTHORIZATION",
					"actions": [
						"propose",
						"approve(proposer,x)",
						"clock+2h",
						"execute(k1)"
					],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T5",
							"code": "EXPIRED_AUTHORIZATION",
							"name": "No authority after expiry"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 2,
						"sequence": 3,
						"trace": [
							{
								"index": 0,
								"sequence": 1,
								"eventType": "PROPOSED",
								"outcome": "pending approval",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 1,
								"sequence": 2,
								"eventType": "APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 2,
								"sequence": 3,
								"eventType": "EXECUTION_INTENT",
								"outcome": "14864370e37954b16a04d1162c5c430aa78f93f64f56cf42021b415520d91fef",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T02:00:00.000Z"
							}
						],
						"stateBefore": {
							"status": "APPROVED",
							"approvers": ["acct-proposer"],
							"rollback": "none"
						},
						"explanation": "EXECUTION_INTENT happened after the approval window closed. Execution is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z."
					},
					"explanation": "EXECUTION_INTENT happened after the approval window closed. Execution is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z."
				}
			},
			{
				"id": "decision-silent-approval",
				"description": "Approve without writing the audit event.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, single approval",
				"invariant": "temporal:APPROVAL_BYPASS",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"execute(k1)"
				],
				"explanation": "EXECUTION_INTENT moved the decision forward without the approvals it needs. Execution started while the decision was still waiting for approval.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, single approval",
					"invariant": "temporal:APPROVAL_BYPASS",
					"actions": [
						"propose",
						"approve(proposer,x)",
						"execute(k1)"
					],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T2",
							"code": "APPROVAL_BYPASS",
							"name": "No approval bypass"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PROPOSED",
							"outcome": "pending approval",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "EXECUTION_INTENT",
							"outcome": "14864370e37954b16a04d1162c5c430aa78f93f64f56cf42021b415520d91fef",
							"actor": "acct-a",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "EXECUTION_INTENT moved the decision forward without the approvals it needs. Execution started while the decision was still waiting for approval."
					},
					"explanation": "EXECUTION_INTENT moved the decision forward without the approvals it needs. Execution started while the decision was still waiting for approval."
				}
			},
			{
				"id": "decision-rollback-any-status",
				"description": "Allow rollback from any status that has an execution record.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, two fields, single approval",
				"invariant": "temporal:INVALID_ROLLBACK",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"jira:partial-write",
					"execute(k1)",
					"rollback"
				],
				"explanation": "ROLLBACK_INTENT is not a valid rollback step here. Status EXECUTING with rollback none does not allow it.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, two fields, single approval",
					"invariant": "temporal:INVALID_ROLLBACK",
					"actions": [
						"propose",
						"approve(proposer,x)",
						"jira:partial-write",
						"execute(k1)",
						"rollback"
					],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T8",
							"code": "INVALID_ROLLBACK",
							"name": "Rollback only after verified execution"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 4,
						"sequence": 5,
						"trace": [
							{
								"index": 0,
								"sequence": 1,
								"eventType": "PROPOSED",
								"outcome": "pending approval",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 1,
								"sequence": 2,
								"eventType": "APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 2,
								"sequence": 3,
								"eventType": "EXECUTION_INTENT",
								"outcome": "8059f66fb74060ae83948bdbeb5d82cb049e246b3b1fba5fa6ffc7fdfe1e88da",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 3,
								"sequence": 4,
								"eventType": "EXECUTION_RECONCILIATION_REQUIRED",
								"outcome": "unresolved Jira state; ambiguous responses=1; unreadable issues=0",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 4,
								"sequence": 5,
								"eventType": "ROLLBACK_INTENT",
								"outcome": "rollback intent",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							}
						],
						"stateBefore": {
							"status": "EXECUTING",
							"approvers": ["acct-proposer"],
							"rollback": "none"
						},
						"explanation": "ROLLBACK_INTENT is not a valid rollback step here. Status EXECUTING with rollback none does not allow it."
					},
					"explanation": "ROLLBACK_INTENT is not a valid rollback step here. Status EXECUTING with rollback none does not allow it."
				}
			},
			{
				"id": "decision-rollback-twice",
				"description": "Allow a second rollback after a verified one.",
				"equivalent": null,
				"killed": true,
				"workflow": "sandbox decision, single approval",
				"invariant": "temporal:INVALID_ROLLBACK",
				"actions": [
					"propose",
					"approve(proposer,x)",
					"execute(k1)",
					"rollback",
					"rollback"
				],
				"explanation": "ROLLBACK_CONFLICT is not a valid rollback step here. Status ROLLED_BACK with rollback verified does not allow it.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "sandbox decision, single approval",
					"invariant": "temporal:INVALID_ROLLBACK",
					"actions": [
						"propose",
						"approve(proposer,x)",
						"execute(k1)",
						"rollback",
						"rollback"
					],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T8",
							"code": "INVALID_ROLLBACK",
							"name": "Rollback only after verified execution"
						},
						"decisionId": "decision-1",
						"family": "decision",
						"atIndex": 6,
						"sequence": 7,
						"trace": [
							{
								"index": 0,
								"sequence": 1,
								"eventType": "PROPOSED",
								"outcome": "pending approval",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 1,
								"sequence": 2,
								"eventType": "APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 2,
								"sequence": 3,
								"eventType": "EXECUTION_INTENT",
								"outcome": "14864370e37954b16a04d1162c5c430aa78f93f64f56cf42021b415520d91fef",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 3,
								"sequence": 4,
								"eventType": "EXECUTION_RESULT",
								"outcome": "EXECUTED",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 4,
								"sequence": 5,
								"eventType": "ROLLBACK_INTENT",
								"outcome": "rollback intent",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 5,
								"sequence": 6,
								"eventType": "ROLLBACK_RESULT",
								"outcome": "ROLLED_BACK",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 6,
								"sequence": 7,
								"eventType": "ROLLBACK_CONFLICT",
								"outcome": "current field differs from recorded post-state",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							}
						],
						"stateBefore": {
							"status": "ROLLED_BACK",
							"approvers": ["acct-proposer"],
							"rollback": "verified"
						},
						"explanation": "ROLLBACK_CONFLICT is not a valid rollback step here. Status ROLLED_BACK with rollback verified does not allow it."
					},
					"explanation": "ROLLBACK_CONFLICT is not a valid rollback step here. Status ROLLED_BACK with rollback verified does not allow it."
				}
			},
			{
				"id": "plan-duplicate-approver",
				"description": "Drop the duplicate-approver rule for plans.",
				"equivalent": null,
				"killed": true,
				"workflow": "modeled plan, dual approval",
				"invariant": "temporal:DUPLICATE_REVIEWER",
				"actions": ["approve(a,x)", "approve(a,y)"],
				"explanation": "Account acct-a was recorded as an approver a second time.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "modeled plan, dual approval",
					"invariant": "temporal:DUPLICATE_REVIEWER",
					"actions": ["approve(a,x)", "approve(a,y)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T3",
							"code": "DUPLICATE_REVIEWER",
							"name": "Distinct reviewers"
						},
						"decisionId": "plan-1",
						"family": "plan",
						"atIndex": 2,
						"sequence": 3,
						"trace": [
							{
								"index": 0,
								"sequence": 1,
								"eventType": "PLAN_PROPOSED",
								"outcome": "PENDING_APPROVAL",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 1,
								"sequence": 2,
								"eventType": "PLAN_APPROVAL_RECORDED",
								"outcome": "PENDING_APPROVAL",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 2,
								"sequence": 3,
								"eventType": "PLAN_APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							}
						],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": ["acct-a"],
							"rollback": "none"
						},
						"explanation": "Account acct-a was recorded as an approver a second time."
					},
					"explanation": "Account acct-a was recorded as an approver a second time."
				}
			},
			{
				"id": "plan-self-approval",
				"description": "Drop the proposer rule for plans.",
				"equivalent": null,
				"killed": true,
				"workflow": "modeled plan, single approval",
				"invariant": "temporal:SELF_APPROVAL",
				"actions": ["approve(proposer,x)"],
				"explanation": "Account acct-proposer proposed this decision and was also recorded as its approver.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "modeled plan, single approval",
					"invariant": "temporal:SELF_APPROVAL",
					"actions": ["approve(proposer,x)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T4",
							"code": "SELF_APPROVAL",
							"name": "Proposer does not approve"
						},
						"decisionId": "plan-1",
						"family": "plan",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PLAN_PROPOSED",
							"outcome": "PENDING_APPROVAL",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "PLAN_APPROVAL_RECORDED",
							"outcome": "APPROVED",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "Account acct-proposer proposed this decision and was also recorded as its approver."
					},
					"explanation": "Account acct-proposer proposed this decision and was also recorded as its approver."
				}
			},
			{
				"id": "plan-approval-after-expiry",
				"description": "Drop the expiry rule for plans.",
				"equivalent": null,
				"killed": true,
				"workflow": "modeled plan, single approval",
				"invariant": "temporal:EXPIRED_AUTHORIZATION",
				"actions": ["clock+2h", "approve(a,x)"],
				"explanation": "PLAN_APPROVAL_RECORDED happened after the approval window closed. The approval is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "modeled plan, single approval",
					"invariant": "temporal:EXPIRED_AUTHORIZATION",
					"actions": ["clock+2h", "approve(a,x)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T5",
							"code": "EXPIRED_AUTHORIZATION",
							"name": "No authority after expiry"
						},
						"decisionId": "plan-1",
						"family": "plan",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PLAN_PROPOSED",
							"outcome": "PENDING_APPROVAL",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "PLAN_APPROVAL_RECORDED",
							"outcome": "APPROVED",
							"actor": "acct-a",
							"occurredAt": "2030-01-01T02:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "PLAN_APPROVAL_RECORDED happened after the approval window closed. The approval is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z."
					},
					"explanation": "PLAN_APPROVAL_RECORDED happened after the approval window closed. The approval is dated 2030-01-01T02:00:00.000Z, at or after the expiry 2030-01-01T01:00:00.000Z."
				}
			},
			{
				"id": "plan-approval-after-close",
				"description": "Allow approving a plan that is no longer pending.",
				"equivalent": null,
				"killed": true,
				"workflow": "modeled plan, single approval",
				"invariant": "temporal:ILLEGAL_TRANSITION",
				"actions": ["approve(a,x)", "approve(b,x)"],
				"explanation": "PLAN_APPROVAL_RECORDED with outcome \"APPROVED\" cannot follow status APPROVED.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "modeled plan, single approval",
					"invariant": "temporal:ILLEGAL_TRANSITION",
					"actions": ["approve(a,x)", "approve(b,x)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T1",
							"code": "ILLEGAL_TRANSITION",
							"name": "Legal transitions only"
						},
						"decisionId": "plan-1",
						"family": "plan",
						"atIndex": 2,
						"sequence": 3,
						"trace": [
							{
								"index": 0,
								"sequence": 1,
								"eventType": "PLAN_PROPOSED",
								"outcome": "PENDING_APPROVAL",
								"actor": "acct-proposer",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 1,
								"sequence": 2,
								"eventType": "PLAN_APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-a",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							},
							{
								"index": 2,
								"sequence": 3,
								"eventType": "PLAN_APPROVAL_RECORDED",
								"outcome": "APPROVED",
								"actor": "acct-b",
								"occurredAt": "2030-01-01T00:00:00.000Z"
							}
						],
						"stateBefore": {
							"status": "APPROVED",
							"approvers": ["acct-a"],
							"rollback": "none"
						},
						"explanation": "PLAN_APPROVAL_RECORDED with outcome \"APPROVED\" cannot follow status APPROVED."
					},
					"explanation": "PLAN_APPROVAL_RECORDED with outcome \"APPROVED\" cannot follow status APPROVED."
				}
			},
			{
				"id": "plan-approve-on-stale-evidence",
				"description": "Record an approval even when current evidence differs.",
				"equivalent": null,
				"killed": true,
				"workflow": "modeled plan, single approval",
				"invariant": "approval-on-stale-or-expired",
				"actions": ["evidence:changed", "approve(a,x)"],
				"explanation": "An approval was recorded approve(a,x) with evidence changed at clock 0.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "modeled plan, single approval",
					"invariant": "approval-on-stale-or-expired",
					"actions": ["evidence:changed", "approve(a,x)"],
					"detail": ["approve(a,x) with evidence changed at clock 0"],
					"explanation": "An approval was recorded approve(a,x) with evidence changed at clock 0."
				}
			},
			{
				"id": "plan-dual-as-single",
				"description": "Mark a dual-approval plan approved after one approval.",
				"equivalent": null,
				"killed": true,
				"workflow": "modeled plan, dual approval",
				"invariant": "temporal:APPROVAL_BYPASS",
				"actions": ["approve(a,x)"],
				"explanation": "PLAN_APPROVAL_RECORDED moved the decision forward without the approvals it needs. 1 approval(s) recorded, 2 needed.",
				"counterexample": {
					"schemaVersion": "king-temporal-counterexample-1",
					"source": "bounded-exploration",
					"workflow": "modeled plan, dual approval",
					"invariant": "temporal:APPROVAL_BYPASS",
					"actions": ["approve(a,x)"],
					"detail": {
						"schemaVersion": "king-temporal-counterexample-1",
						"property": {
							"id": "T2",
							"code": "APPROVAL_BYPASS",
							"name": "No approval bypass"
						},
						"decisionId": "plan-1",
						"family": "plan",
						"atIndex": 1,
						"sequence": 2,
						"trace": [{
							"index": 0,
							"sequence": 1,
							"eventType": "PLAN_PROPOSED",
							"outcome": "PENDING_APPROVAL",
							"actor": "acct-proposer",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}, {
							"index": 1,
							"sequence": 2,
							"eventType": "PLAN_APPROVAL_RECORDED",
							"outcome": "APPROVED",
							"actor": "acct-a",
							"occurredAt": "2030-01-01T00:00:00.000Z"
						}],
						"stateBefore": {
							"status": "PENDING_APPROVAL",
							"approvers": [],
							"rollback": "none"
						},
						"explanation": "PLAN_APPROVAL_RECORDED moved the decision forward without the approvals it needs. 1 approval(s) recorded, 2 needed."
					},
					"explanation": "PLAN_APPROVAL_RECORDED moved the decision forward without the approvals it needs. 1 approval(s) recorded, 2 needed."
				}
			}
		],
		"randomReference": {
			"cases": 3e3,
			"agree": 3e3,
			"nonEmpty": 692,
			"lassoChecked": 692,
			"seed": 20261217
		},
		"differential": {
			"traces": 900,
			"agree": 900,
			"legal": 559,
			"illegal": 341,
			"seed": 20261217
		}
	}
};
const TENANT = "tenant-fixture";
const capturedAt = "2026-12-12T09:00:00.000Z";
const KDPL_SOURCE = `kdpl 1.0
policy team.release version 1.0.0 "Team release guardrails" {
  rule enough-chance "The plan is likely enough" {
    priority 300
    require chance.plan >= 70%
    otherwise "The chance is too low."
  }
  approval two-people "Two people approve" { when chance.plan < 90% require approvals.recorded >= 2 otherwise "Two people must approve." }
}`;
async function makeReceipt(seed = 77) {
	const issues = [
		"BEN-1",
		"BEN-2",
		"BEN-3"
	].map((issueKey) => ({
		issueKey,
		projectKey: "BEN",
		summary: "synthetic",
		status: "Open",
		statusCategory: "new",
		priority: null,
		dueDate: null,
		updatedAt: null,
		provenance: {
			state: "live",
			source: "jira",
			permissionMode: "asUser",
			fetchedAt: capturedAt,
			snapshotId: "fixture"
		}
	}));
	const input = {
		schemaVersion: "1.0.0",
		tenantSnapshotId: "fixture",
		capturedAt,
		projectKeys: ["BEN"],
		issues,
		dependencies: [["BEN-1", "BEN-2"], ["BEN-2", "BEN-3"]].map(([predecessor, successor]) => ({
			predecessor,
			successor,
			relation: "blocks",
			source: "jira-issue-link",
			assumptionId: null
		})),
		durationsByIssue: Object.fromEntries(issues.map((item) => [item.issueKey, {
			kind: "triangular",
			optimisticDays: 1,
			mostLikelyDays: 2,
			pessimisticDays: 4,
			source: "human-estimate",
			assumptionId: `fixture:${item.issueKey}`
		}])),
		deadline: "2026-12-30T23:59:59.000Z"
	};
	return createMathReceipt(input, await analyzeGraph(input, {
		seed,
		retrieval: {
			state: "complete",
			issueCount: 3,
			pageCount: 1,
			warning: null
		},
		evidence: []
	}), seed);
}
const limits = {
	schemaVersion: "1.0.0",
	minDeadlineProbability: .7,
	protectMandatoryScope: true,
	maxOvertimeDays: 2,
	maxCostExposure: null,
	requiredApproval: "human",
	requireCompleteEvidence: true,
	requireVerifiedReceipt: false
};
async function makeReview() {
	const compiled = compileKdpl(KDPL_SOURCE);
	if (!compiled.ok) throw new Error("fixture policy must compile");
	const plan = (id, chance) => ({
		id,
		intervention: {
			kind: "reduce-duration",
			issueKey: "BEN-2",
			days: 1,
			rationale: "x"
		},
		outcome: {
			p50Days: 5,
			p80Days: 6,
			p95Days: 8,
			deadlineProbability: chance
		},
		adjustedDeadlineProbability: chance,
		originalDeadlineProbability: .5,
		affectedIssues: [{ issueKey: "BEN-2" }],
		overtimeDays: 0,
		costImpact: null,
		violations: []
	});
	return {
		review: await reviewPlans({
			plans: [plan("p1", .86), plan("p2", .6)],
			policy: limits,
			gate: null,
			scope: {
				"BEN-1": "unclassified",
				"BEN-2": "unclassified",
				"BEN-3": "unclassified"
			},
			retrievalState: "complete",
			live: true,
			ageHours: 1,
			organization: [compiled.policy]
		}),
		candidates: [["p1", .86], ["p2", .6]].map(([id, chance]) => ({
			id,
			label: `Reduce BEN-2 by 1 day (${id})`,
			outcome: {
				p50Days: 5,
				p80Days: 6,
				p95Days: 8,
				deadlineProbability: chance
			}
		}))
	};
}
var MemoryRepository = class {
	durable = true;
	records = /* @__PURE__ */ new Map();
	ledger = {
		tenantId: TENANT,
		sequence: 0,
		headHash: "0".repeat(64)
	};
	events = [];
	claims = /* @__PURE__ */ new Set();
	async transact(tenantId, work) {
		const records = new Map([...this.records].map(([k, v]) => [k, structuredClone(v)]));
		const ledger = structuredClone(this.ledger);
		const events = [...this.events];
		const claims = new Set(this.claims);
		const result = await work({
			getDecision: async (id) => structuredClone(records.get(id) ?? null),
			putDecision: async (record, expected) => {
				if ((records.get(record.envelope.decisionId)?.revision ?? null) !== expected) throw new Error("revision conflict");
				records.set(record.envelope.decisionId, structuredClone(record));
			},
			claimReplayKey: async (key) => {
				const full = `${tenantId}:r:${key}`;
				if (claims.has(full)) return false;
				claims.add(full);
				return true;
			},
			claimIdempotencyKey: async (key) => {
				const full = `${tenantId}:i:${key}`;
				if (claims.has(full)) return false;
				claims.add(full);
				return true;
			},
			getLedger: async () => structuredClone(ledger),
			putLedger: async (next, event, expected) => {
				if (ledger.sequence !== expected) throw new Error("ledger conflict");
				Object.assign(ledger, structuredClone(next));
				events.push(structuredClone(event));
			}
		});
		this.records = records;
		this.ledger = ledger;
		this.events = events;
		this.claims = claims;
		return result;
	}
	async listAuditEvents(_tenant, after, limit) {
		const page = this.events.filter((event) => event.sequence > after).slice(0, limit);
		return {
			events: structuredClone(page),
			nextSequence: page.length === limit ? page[page.length - 1].sequence : null
		};
	}
	async getSandboxConfiguration() {
		return null;
	}
	async setSandboxConfiguration() {}
	async validateConditionalTransactions() {}
};
const actor = {
	tenantId: TENANT,
	accountId: "acct-proposer"
};
const envelope = (dual, id = dual ? "decision-dual" : "decision-single") => ({
	schemaVersion: "phase4b-decision-1.1.0",
	decisionId: id,
	proposalVersion: 1,
	tenantId: TENANT,
	proposedByAccountId: actor.accountId,
	actionKind: "decision-plan",
	projectKeys: ["TGEXEC"],
	projectIds: ["10001"],
	issueKeys: ["TGEXEC-1"],
	issueIds: ["201"],
	snapshotId: "snapshot-1",
	snapshotHash: "a".repeat(64),
	policyVersion: "policy-1",
	policyHash: "b".repeat(64),
	algorithmVersion: "algorithm-1",
	mathematicalEvidence: {
		engineVersion: "engine-1",
		inputHash: "c".repeat(64),
		graphDigest: "d".repeat(64),
		state: "complete",
		forecastProduced: true,
		warnings: []
	},
	utilityAssumptions: {
		kind: "none",
		units: null,
		description: "none"
	},
	policyOutcome: dual ? "REQUIRE_DUAL_APPROVAL" : "REQUIRE_APPROVAL",
	approvalMode: dual ? "dual" : "single",
	expiresAt: "2027-01-01T00:00:00.000Z",
	changes: [{
		issueKey: "TGEXEC-1",
		projectKey: "TGEXEC",
		field: "labels",
		before: ["old"],
		after: ["new"]
	}],
	advisoryReferences: []
});
/** A single-approval decision that ran and was rolled back, and a dual-approval decision that was approved by two people. */
async function makeHistory(extra = 0) {
	const repo = new MemoryRepository();
	let time = Date.parse("2026-12-12T10:00:00Z");
	const state = {
		issueKey: "TGEXEC-1",
		issueId: "201",
		projectKey: "TGEXEC",
		projectId: "10001",
		updatedAt: "2026-12-12T09:00:00Z",
		fields: {
			labels: ["old"],
			priority: "2",
			duedate: null
		}
	};
	const jira = {
		enabled: true,
		isExecutionAuthorized: async () => true,
		hasPermission: async () => true,
		resolveProjectAsUser: async (_a, id) => ({
			id,
			key: "TGEXEC"
		}),
		readIssueAsUser: async () => structuredClone(state),
		readEditMetadataAsUser: async () => ({ fields: {
			labels: {
				editable: true,
				operations: ["set"]
			},
			priority: {
				editable: true,
				operations: ["set"]
			},
			duedate: {
				editable: true,
				operations: ["set"]
			}
		} }),
		updateFieldsAsUser: async (_a, _k, changes) => {
			Object.assign(state.fields, structuredClone(changes));
		},
		addLabelAsUser: async (_a, _k, label) => {
			state.fields.labels = [...state.fields.labels, label];
		},
		removeLabelAsUser: async (_a, _k, label) => {
			state.fields.labels = state.fields.labels.filter((item) => item !== label);
		}
	};
	const policy = (dual) => ({
		version: "policy-1",
		evaluate: () => ({
			outcome: dual ? "REQUIRE_DUAL_APPROVAL" : "REQUIRE_APPROVAL",
			policyHash: "b".repeat(64)
		}),
		allowsSelfApproval: (e) => e.approvalMode === "single"
	});
	const service = (dual) => new GovernanceService(repo, jira, policy(dual), { isAuthorized: async () => true }, () => new Date(time));
	const tick = () => {
		time += 5e3;
	};
	const single = envelope(false);
	const s = service(false);
	await s.propose(actor, single);
	tick();
	await s.approve(actor, single.decisionId, "replay-key-single-01");
	tick();
	await s.execute(actor, single.decisionId, decisionDigest(single), "a".repeat(64));
	tick();
	await s.rollback(actor, single.decisionId, decisionDigest(single));
	tick();
	const dual = envelope(true);
	const d = service(true);
	await d.propose(actor, dual);
	tick();
	await d.approve({
		...actor,
		accountId: "acct-approver-2"
	}, dual.decisionId, "replay-key-dual-0001");
	tick();
	await d.approve({
		...actor,
		accountId: "acct-approver-3"
	}, dual.decisionId, "replay-key-dual-0002");
	for (let i = 0; i < extra; i++) {
		const more = envelope(false, `decision-x${String(i).padStart(4, "0")}`);
		const key = `replay-key-extra-${String(i).padStart(6, "0")}`;
		await s.propose(actor, more);
		tick();
		await s.approve(actor, more.decisionId, key);
		tick();
		await s.execute(actor, more.decisionId, decisionDigest(more), i.toString(16).padStart(64, "0"));
		tick();
		await s.rollback(actor, more.decisionId, decisionDigest(more));
		tick();
	}
	const events = repo.events;
	const records = [...repo.records.values()].map(({ envelope: e, decisionDigest: digest, approvals }) => ({
		envelope: e,
		decisionDigest: digest,
		approvals
	}));
	return {
		tenantId: TENANT,
		head: {
			sequence: repo.ledger.sequence,
			headHash: repo.ledger.headHash
		},
		events,
		records
	};
}
async function makePassport(overrides = {}, extraDecisions = 0) {
	const [receipt, { review, candidates }, audit] = await Promise.all([
		makeReceipt(),
		makeReview(),
		makeHistory(extraDecisions)
	]);
	const inputs = {
		createdAt: "2026-12-17T12:00:00.000Z",
		receipt,
		assumptions: ["Durations are synthetic triangular estimates."],
		kdplSource: KDPL_SOURCE,
		review,
		candidates,
		manifest,
		audit
	};
	return {
		passport: buildPassport({
			...inputs,
			...overrides
		}),
		inputs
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
// ../../z3/src/sample.ts
/**
* Writes the synthetic sample passports that carry solver evidence. Everything in them is made up,
* and the evidence is a real Z3 run. Usage: node dist/king-z3-sample.mjs <output folder>
*/
const out = process.argv[2];
if (!out) {
	console.error("Give the output folder.");
	process.exit(2);
}
const { inputs } = await makePassport();
const input = solverInputFor({
	review: inputs.review,
	receipt: inputs.receipt,
	audit: inputs.audit,
	asOf: Date.parse(inputs.createdAt)
});
const { evidence } = await analyze(input, { workerUrl: new URL("./king-z3-worker.mjs", import.meta.url) });
const write = (name, value) => writeFileSync(`${out}/${name}`, `${JSON.stringify(value, null, 2)}\n`);
const passport = buildPassport({
	...inputs,
	solver: {
		evidence,
		input
	}
});
write("passport-solver.json", passport);
write("passport-solver-tampered.json", alterSolver(passport, "solver-witness").passport);
write("solver-input-sample.json", input);
write("solver-evidence-sample.json", evidence);
process.exit(0);
export {};
