import { parentPort, workerData } from "node:worker_threads";
import v8 from "node:v8";
import vm from "node:vm";
import { init } from "z3-solver";
// ../../z3/src/asker.ts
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
// ../../z3/src/worker.ts
/**
* Runs solver questions one at a time inside a worker thread, so that the main thread can stop
* a question that ignores its own timeout.
*/
const { queries, options } = workerData;
const ask = await createAsker(options);
for (const query of queries) {
	parentPort.postMessage({ started: query.index });
	parentPort.postMessage({
		index: query.index,
		result: await ask(query)
	});
}
parentPort.postMessage({ done: true });
export {};
