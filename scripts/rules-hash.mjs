// gary rules-hash [--json]   the hash over the rule files a classifier reads, the one stored in meta.json and whether they differ
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT, instanceName, loadInstance, personalFile } from "./lib/config.mjs";

const REFERENCES = join(ROOT, "skills", "triage-routine", "references");

// The core references that hold rules, in the order they enter the hash. board-db.md and local-review.md describe steps only
const coreReferences = (kind) => [`classification.${kind === "contributions" ? "contributions" : "maintainer"}.md`, "item-doc.md", "voice.md", "accounts.md"];

function mdNames(dir) {
	try {
		return readdirSync(dir).filter((n) => n.endsWith(".md")).sort();
	} catch (e) {
		if (e.code === "ENOENT" || e.code === "ENOTDIR") return [];
		throw e;
	}
}

/**
 * The rule files of an instance as `[name, path]`, in the fixed order of the hash.
 * Each name is relative to the core, the profile or the personal root, so the hash is the same on every machine.
 */
export function ruleFiles(instance) {
	const i = loadInstance(instance);
	const files = coreReferences(i.kind).map((n) => [`core/skills/triage-routine/references/${n}`, join(REFERENCES, n)]);
	if (i.profileDir) {
		for (const sub of ["rules", "templates"]) files.push(...mdNames(join(i.profileDir, sub)).map((n) => [`profile/${sub}/${n}`, join(i.profileDir, sub, n)]));
	}
	for (const path of i.personal) files.push([path === personalFile() ? "personal/personal.md" : "personal/instance/personal.md", path]);
	return files;
}

/** `{ hash, previous, changed, files }`. `previous` is `rulesHash` from the board's meta.json, or null. A missing file is left out. */
export function rulesHash(instance) {
	const h = createHash("sha256");
	const files = [];
	for (const [name, path] of ruleFiles(instance)) {
		let text;
		try {
			text = readFileSync(path);
		} catch (e) {
			if (e.code === "ENOENT") continue;
			throw e;
		}
		h.update(name).update("\0").update(text).update("\0");
		files.push(name);
	}
	const hash = h.digest("hex").slice(0, 16);
	let stored;
	try {
		stored = JSON.parse(readFileSync(join(loadInstance(instance).board, "meta.json"), "utf8")).rulesHash;
	} catch {
		stored = null;
	}
	const previous = typeof stored === "string" ? stored : null;
	return { hash, previous, changed: hash !== previous, files };
}

export async function main(argv) {
	const data = rulesHash(instanceName());
	if (argv.includes("--json")) return console.log(JSON.stringify(data, null, 2));
	console.log(`${data.hash} ${data.changed ? `changed, stored ${data.previous ?? "none"}` : "unchanged"}`);
	for (const f of data.files) console.log(`  ${f}`);
}
