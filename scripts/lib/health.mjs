// Problems that repeat across runs: the signals code records where a problem happens, and the problems they add up to.
// See "Repeating problems" in SPEC.md.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_ITEMS_RANGE, instanceDir } from "./config.mjs";

// A problem opens when its signal shows up in RUNS_TO_OPEN of the last RUNS_WINDOW runs
export const RUNS_WINDOW = 6;
export const RUNS_TO_OPEN = 3;
// An open problem clears after this many runs in a row without its signal
export const CLEAN_RUNS_TO_CLEAR = 3;
// Run ticks closer together than this count as one run
export const SAME_RUN_MINUTES = 15;
// The signals file keeps this many days, and at most MAX_SIGNALS lines
export const KEEP_DAYS = 14;
export const MAX_SIGNALS = 5000;
export const SNOOZE_DAYS = 7;
// The exit codes `gary` records for a command. 4 means paused and 5 means still running, so both are normal.
// `gary` records exit 3 only with a reason from setExitReason
export const RECORDED_EXITS = [1, 2, 3];

export const SIGNALS_FILE = "signals.jsonl";
export const DECISIONS_FILE = "health.json";
const COMMAND = /^[a-z][a-z-]{0,30}$/;
const REASON = /^[a-z][a-z-]{0,30}$/;
const CODE = /^[A-Za-z][A-Za-z0-9-]{0,40}$/;
const COLLECTIONS = ["items", "actions", "meta", "proposals", "learn"];
const DAY_MS = 24 * 60 * 60 * 1000;

const stateOf = (instance) => join(instanceDir(instance), "state");
export const signalsFile = (instance) => join(stateOf(instance), SIGNALS_FILE);
export const decisionsFile = (instance) => join(stateOf(instance), DECISIONS_FILE);

let recordedHere = false;
let exitReason = null;

/** Whether this process recorded a signal more specific than its exit code. */
export const recordedSpecific = () => recordedHere;
/** Names why the command is about to fail, as a stable word like "kind" or "invalid". */
export const setExitReason = (reason) => {
	exitReason = reason;
};
export const currentExitReason = () => exitReason;

let normalExit = false;
/** Marks the exit code of this process as a normal answer, like a draft that fails its checks. `gary` records no signal for it. */
export const markExitNormal = () => {
	normalExit = true;
};
export const exitIsNormal = () => normalExit;

/** The key a signal counts under, or null for a run tick or a malformed signal. Keys never carry ids, numbers or paths. */
export function keyOf(s) {
	if (!s || typeof s !== "object") return null;
	if (s.type === "snapshot-cut") return Number.isInteger(s.max) ? "snapshot-cut" : null;
	if (s.type === "command") {
		if (!COMMAND.test(s.command ?? "") || !RECORDED_EXITS.includes(s.exit) || !REASON.test(s.reason ?? "")) return null;
		if (s.sub !== undefined && !COMMAND.test(s.sub)) return null;
		return `command:${s.command}${s.sub ? " " + s.sub : ""}:${s.exit}:${s.reason}`;
	}
	if (s.type === "put-rejected") return COLLECTIONS.includes(s.collection) && CODE.test(s.code ?? "") ? `put:${s.collection}:${s.code}` : null;
	return null;
}

/** The first word after the command, when it is a subcommand like "due" or "items". Ids carry digits and never match. */
export function subcommandOf(args) {
	const first = args.find((a) => !a.startsWith("-"));
	return first && COMMAND.test(first) ? first : undefined;
}

function readLines(file) {
	let text;
	try {
		text = readFileSync(file, "utf8");
	} catch {
		return [];
	}
	const out = [];
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			const s = JSON.parse(line);
			if (s && typeof s === "object" && Number.isFinite(Date.parse(s.at))) out.push(s);
		} catch {
			// Skip a torn line from a write that was cut off
		}
	}
	return out;
}

/** The signals of an instance, oldest first. */
export const readSignals = (instance) => readLines(signalsFile(instance));

/**
 * Appends one signal to the instance's signals file. Synchronous, so `gary` can call it from its exit handler.
 * Does nothing for an instance without a directory. Never throws.
 */
export function recordSignal(instance, signal, now = new Date()) {
	try {
		if (!existsSync(instanceDir(instance))) return;
		const s = { at: now.toISOString(), ...signal };
		if (s.type !== "run" && !keyOf(s)) return;
		mkdirSync(stateOf(instance), { recursive: true });
		if (s.type === "run") prune(instance, now);
		appendFileSync(signalsFile(instance), JSON.stringify(s) + "\n");
		if (s.type !== "run") recordedHere = true;
	} catch {
		// A lost signal only delays a notice
	}
}

/** Drops signals older than KEEP_DAYS and all but the newest MAX_SIGNALS. */
export function prune(instance, now = new Date()) {
	const file = signalsFile(instance);
	if (!existsSync(file)) return;
	const cutoff = now.getTime() - KEEP_DAYS * DAY_MS;
	const all = readLines(file);
	const kept = all.filter((s) => Date.parse(s.at) >= cutoff).slice(-MAX_SIGNALS);
	if (kept.length === all.length) return;
	const tmp = `${file}.${process.pid}.tmp`;
	writeFileSync(tmp, kept.map((s) => JSON.stringify(s) + "\n").join(""));
	renameSync(tmp, file);
}

/** The start times of the runs, oldest first, with ticks less than SAME_RUN_MINUTES apart merged into one run. */
export function runsOf(signals) {
	const ticks = signals.filter((s) => s.type === "run").map((s) => Date.parse(s.at)).sort((a, b) => a - b);
	const runs = [];
	for (const t of ticks) if (!runs.length || t - runs.at(-1) >= SAME_RUN_MINUTES * 60 * 1000) runs.push(t);
	return runs;
}

/**
 * The open problems, most runs first. Each is `{ key, type, runs, of, since, lastAt, last }`: the problem was seen in
 * `runs` of the last `of` runs, opened at `since` and last seen at `lastAt`. `last` is its newest signal.
 * A signal belongs to the newest run that started before it. Signals before the first run count nowhere.
 */
export function evaluate(signals) {
	const runs = runsOf(signals);
	const byKey = new Map();
	for (const s of signals) {
		const key = keyOf(s);
		if (!key) continue;
		const at = Date.parse(s.at);
		let i = runs.length - 1;
		while (i >= 0 && runs[i] > at) i--;
		if (i < 0) continue;
		const e = byKey.get(key) ?? { hits: new Set(), last: null };
		e.hits.add(i);
		if (!e.last || Date.parse(e.last.at) <= at) e.last = s;
		byKey.set(key, e);
	}
	const open = [];
	for (const [key, { hits, last }] of byKey) {
		let since = null;
		// Hits up to the run that cleared the problem count no more
		let cleared = -1;
		for (let i = 0; i < runs.length; i++) {
			const window = [...hits].filter((h) => h > Math.max(cleared, i - RUNS_WINDOW) && h <= i);
			const clean = i + 1 >= CLEAN_RUNS_TO_CLEAR && ![...hits].some((h) => h > i - CLEAN_RUNS_TO_CLEAR && h <= i);
			if (since !== null && clean) {
				since = null;
				cleared = i;
			} else if (since === null && hits.has(i) && window.length >= RUNS_TO_OPEN) since = runs[Math.min(...window)];
		}
		if (since === null) continue;
		const n = runs.length - 1;
		const runsSeen = [...hits].filter((h) => h > n - RUNS_WINDOW).length;
		open.push({ key, type: last.type, runs: runsSeen, of: Math.min(RUNS_WINDOW, runs.length), since: new Date(since).toISOString(), lastAt: last.at, last });
	}
	return open.sort((a, b) => b.runs - a.runs || a.key.localeCompare(b.key));
}

/** The maintainer's decisions on problems: `{ [key]: { dismissedSince } | { snoozedUntil } | { fixedAt } }`. */
export function readProblemDecisions(instance) {
	try {
		const data = JSON.parse(readFileSync(decisionsFile(instance), "utf8"));
		return data && typeof data === "object" && !Array.isArray(data) ? data : {};
	} catch {
		return {};
	}
}

/**
 * The problems the board shows. A dismissed problem stays hidden until it clears and opens again.
 * A fixed one stays hidden until its signal comes back after the fix.
 */
export function visibleProblems(problems, decisions, now = Date.now()) {
	return problems.filter((p) => {
		const d = decisions[p.key];
		if (!d || typeof d !== "object") return true;
		if (d.dismissedSince === p.since) return false;
		if (Date.parse(d.snoozedUntil) > now) return false;
		if (Date.parse(d.fixedAt) >= Date.parse(p.lastAt)) return false;
		return true;
	});
}

/** The maxItems that covers the threads of a cut snapshot with room to grow, or null when the limit is reached. */
export function maxItemsFix(last) {
	const [, top] = MAX_ITEMS_RANGE;
	const left = Number.isInteger(last.left) && last.left > 0 ? last.left : 0;
	const value = Math.min(top, Math.ceil(((last.max + left) * 1.2) / 10) * 10);
	return value > last.max ? value : null;
}

const quoted = (last) => `"gary ${last.command}${last.sub ? " " + last.sub : ""}"`;

// What to do about a failed command, per reason
const COMMAND_HELP = {
	kind: "It does not run for this kind of instance. The skill step that runs it must skip instances of this kind.",
	settings: 'The instance\'s settings were invalid each time. Run "gary doctor" to see why.',
	invalid: "Workers send a document that fails its checks. Run the command by hand to see the problems.",
	usage: 'Workers call it with arguments it does not accept. Compare the skill step that runs it with "gary <command> --help".',
	refused: "Gary refused it each time. Check whether the skill step that runs it expects the refusal.",
	error: "It ended with an error each time. Run it by hand to see the error.",
};

/**
 * The notice for one problem: `{ key, title, text, fix }`. Code builds every word from the problem's numbers,
 * command names and validator codes. `fix` is `{ label, key, value }` for a one-click config change, or absent.
 */
export function describe(p) {
	const count = `in ${p.runs} of the last ${p.of} runs`;
	const last = p.last;
	if (p.type === "snapshot-cut") {
		const value = maxItemsFix(last);
		const text = value
			? `Each time it stopped at maxItems ${last.max}, so threads past that limit are missing from the board.`
			: `Each time it stopped at maxItems ${last.max}, the highest value allowed. Narrow "include" or add repos to "exclude" in config.json.`;
		return { key: p.key, title: `The snapshot was cut ${count}`, text, ...(value && { fix: { label: `Raise maxItems to ${value}`, key: "maxItems", value } }) };
	}
	if (p.type === "put-rejected") {
		return {
			key: p.key,
			title: `"gary put ${last.collection}" rejected documents for "${last.code}" ${count}`,
			text: `Workers write documents that break the check "${last.code}". Check what the skills tell workers about it.`,
		};
	}
	const verb = last.exit === 3 ? "was refused" : "failed";
	return { key: p.key, title: `${quoted(last)} ${verb} ${count}`, text: COMMAND_HELP[last.reason] ?? `It ended with exit ${last.exit} each time.` };
}

/** The notices of an instance for the board, without the hidden ones. */
export function problemNotices(instance, now = Date.now()) {
	return visibleProblems(evaluate(readSignals(instance)), readProblemDecisions(instance), now).map(describe);
}
