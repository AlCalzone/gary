// gary validate [<id> ...]: checks board items against the rules, read-only.
// Without ids it checks every item. --json prints the problems per item as JSON.
// gary validate <id> --file <item file> [--entry <entry file>]: checks a draft the way `gary put items <id> <item file>` would, and writes nothing.
// gary validate <item file> ... [--entry <entry file>]: the same for drafts whose files are named after their items, like items/pr-12.json.
// Exit 1 when an item fails.
import { readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { boardDir, ID_PATTERN, readJson } from "./lib/board-store.mjs";
import { instanceName, loadInstance, loadProfile } from "./lib/config.mjs";
import { sensitiveOurs, touchesSensitive } from "./lib/facts.mjs";
import { accountMode } from "./lib/gh.mjs";
import { fixStateOf, loadFixSources } from "./lib/fixes.mjs";
import { markExitNormal } from "./lib/health.mjs";
import { validateItem } from "./lib/validate-item.mjs";

export const USAGE = "Usage: gary validate [<id> ...] [--json] | gary validate <id> --file <item file> [--entry <entry file>] [--json] | gary validate <path/to/<id>.json> ... [--entry <entry file>] [--json]";

const isPath = (arg) => arg.includes("/") || arg.endsWith(".json");
const ITEM_FILE = /^([a-z0-9][a-z0-9._-]*\.)?(pr|issue|disc)-\d+\.json$/;

/** Checks the draft in `file` as item `id`. */
async function checkDraft(id, file, entry) {
	const { draftWrite, itemProblems } = await import("./board-put.mjs");
	const write = draftWrite(id, file, entry);
	const r = await itemProblems(instanceName(), write);
	// The routine ranks a new item after the draft is done, so a draft may come without priority
	if (write.data.priority == null) r.errors = r.errors.filter((e) => e.code !== "priority");
	return r;
}

/** Takes `name <value>` out of the arguments. */
function option(argv, name) {
	const i = argv.indexOf(name);
	if (i < 0) return { value: null, rest: argv };
	if (!argv[i + 1] || argv[i + 1].startsWith("--")) throw new Error(USAGE);
	return { value: argv[i + 1], rest: argv.filter((_, j) => j !== i && j !== i + 1) };
}

export async function main(argv) {
	const json = argv.includes("--json");
	const file = option(argv, "--file");
	const entry = option(file.rest, "--entry");
	const dir = join(boardDir(), "items");
	let ids = entry.rest.filter((a) => !a.startsWith("--"));
	if (entry.rest.some((a) => a.startsWith("--") && a !== "--json")) throw new Error(USAGE);
	if (ids.length && ids.every(isPath)) {
		if (file.value || !ids.every((path) => ITEM_FILE.test(basename(path)))) throw new Error(USAGE);
		const drafts = [];
		for (const path of ids) drafts.push(await checkDraft(basename(path, ".json"), path, entry.value));
		return report(drafts, json);
	}
	if (ids.some((id) => isPath(id) || !ID_PATTERN.test(id))) throw new Error(USAGE);
	if (file.value || entry.value) {
		if (!file.value || ids.length !== 1) throw new Error(USAGE);
		return report([await checkDraft(ids[0], file.value, entry.value)], json);
	}
	if (!ids.length) ids = (await readdir(dir)).filter((n) => n.endsWith(".json") && !n.startsWith(".")).map((n) => n.slice(0, -5)).sort();

	const options = { mode: accountMode(), profile: loadProfile(), repos: loadInstance(instanceName()).repos, kind: loadInstance(instanceName()).kind };
	const sources = await loadFixSources();
	const results = [];
	for (const id of ids) {
		const item = await readJson(join(dir, id + ".json"));
		const fix = item && (item.kind === "issue" || item.kind === "discussion") ? fixStateOf(id, sources) : null;
		const { errors, warnings } = item ? validateItem(id, item, { ...options, fix, sensitive: touchesSensitive(sources.snapshot[id]), sensitiveOurs: sensitiveOurs(sources.snapshot[id]), entry: sources.snapshot[id], me: loadInstance(instanceName()).config.me }) : { errors: [{ code: "unreadable", message: "missing or not a JSON object" }], warnings: [] };
		results.push({ id, errors, warnings });
	}

	report(results, json);
}

function report(results, json) {
	const failed = results.filter((r) => r.errors.length);
	if (json) {
		console.log(JSON.stringify({ checked: results.length, failed: failed.length, items: results.filter((r) => r.errors.length || r.warnings.length) }, null, 2));
	} else {
		for (const r of results) {
			for (const e of r.errors) console.log(`error    ${r.id}: ${e.message}`);
			for (const w of r.warnings) console.log(`warning  ${r.id}: ${w.message}`);
		}
		const byCode = new Map();
		for (const r of results) for (const e of r.errors) byCode.set(e.code, [...(byCode.get(e.code) ?? []), r.id]);
		console.log(`\n${results.length} items checked, ${failed.length} fail`);
		for (const [code, list] of [...byCode].sort((a, b) => b[1].length - a[1].length)) {
			console.log(`  ${code.padEnd(20)} ${list.length}  ${[...new Set(list)].join(", ")}`);
		}
	}
	// A failed check is the answer the caller asked for
	if (failed.length) markExitNormal();
	process.exitCode = failed.length ? 1 : 0;
}
