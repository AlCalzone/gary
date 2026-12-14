// The spec files: the workers' part fits in one Read, and every citation of a spec file names a section that file has.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { ROOT, runner } from "./lib.mjs";

const t = runner("spec");

// The Read tool refuses more than 25,000 tokens. SPEC.md came to about 2.9 bytes per token, so 45,000 bytes stay near 15,000 tokens.
const MAX_BYTES = 45_000;
const WORKER_FILES = readdirSync(join(ROOT, "spec"))
	.filter((n) => n.endsWith(".md"))
	.map((n) => `spec/${n}`);
t.check("spec/ holds items.md and routes.md", WORKER_FILES.includes("spec/items.md") && WORKER_FILES.includes("spec/routes.md"), WORKER_FILES);
for (const f of WORKER_FILES) {
	const size = statSync(join(ROOT, f)).size;
	t.check(`${f} has at most ${MAX_BYTES} bytes, so a worker reads it in one Read`, size <= MAX_BYTES, `${size} bytes`);
}

// Section names per spec file. A trailing note in parentheses is no part of the name.
const SPEC_FILES = ["SPEC.md", ...WORKER_FILES];
const sections = {};
const stubs = new Set();
const anchors = {};
for (const f of SPEC_FILES) {
	const lines = readFileSync(join(ROOT, f), "utf8").split("\n");
	sections[f] = new Set();
	anchors[f] = new Set();
	lines.forEach((l, i) => {
		const m = /^#+ (.*)$/.exec(l);
		if (!m) return;
		sections[f].add(m[1].replace(/ \([^)]*\)$/, ""));
		anchors[f].add(slug(m[1]));
		// A section of SPEC.md whose whole text is a pointer to spec/ is no target for a citation
		if (lines[i + 2]?.startsWith("This section is in [spec/") && /^#|^$/.test(lines[i + 4] ?? "")) stubs.add(`${f}#${m[1]}`);
	});
}
t.check("SPEC.md points to the moved sections", ["Accounts", "Categories", "Who acts", "Validation", "Actions"].every((s) => stubs.has(`SPEC.md#${s}`)), [...stubs]);

// GitHub's heading anchor
function slug(text) {
	return text
		.toLowerCase()
		.replace(/[^\p{L}\p{N} _-]/gu, "")
		.replace(/ /g, "-");
}

function filesUnder(dir, ext) {
	const out = [];
	for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
		const p = join(dir, e.name);
		if (e.isDirectory()) out.push(...filesUnder(p, ext));
		else if (ext.some((x) => e.name.endsWith(x))) out.push(p);
	}
	return out;
}
const SOURCES = [
	...filesUnder("skills", [".md"]),
	...filesUnder("docs", [".md"]),
	...filesUnder("profiles", [".md"]),
	...filesUnder("scripts", [".mjs"]),
	...filesUnder("server", [".mjs"]),
	...filesUnder("mcp-server", [".mjs"]),
	...filesUnder("test", [".mjs"]).filter((f) => f !== "test/spec.test.mjs"),
	"README.md",
	"AGENTS.md",
	...SPEC_FILES,
].filter((f) => existsSync(join(ROOT, f)));

// A file name inside a string literal of code is no citation
const FILE = "(?<![\"'\\w/.])`?(?:<core>/)?(SPEC\\.md|spec/[a-z0-9-]+\\.md)`?";
const cited = [];
for (const src of SOURCES) {
	const lines = readFileSync(join(ROOT, src), "utf8").split("\n");
	lines.forEach((line, i) => {
		const at = `${src}:${i + 1}`;
		// SPEC.md "Accounts", SPEC.md, "Day plan", SPEC.md ("Review drafts" and …), spec/routes.md under "Who acts", "Routes" and "Accounts"
		for (const m of line.matchAll(new RegExp(`${FILE},?\\s*(?:\\(|under\\s+)?((?:"[^"]+"(?:,\\s*|\\s+and\\s+)?)+)`, "g"))) {
			for (const q of m[2].matchAll(/"([^"]+)"/g)) cited.push({ at, file: m[1], name: q[1] });
		}
		// SPEC.md in the core is the contract, section "Chat"
		for (const m of line.matchAll(new RegExp(`${FILE}[^.]*?, section "([^"]+)"`, "g"))) cited.push({ at, file: m[1], name: m[2] });
		// "API edit" in SPEC.md, the section "Review drafts" of <core>/SPEC.md
		for (const m of line.matchAll(new RegExp(`"([^"]+)"\\s+(?:in|of)\\s+${FILE}`, "g"))) cited.push({ at, file: m[2], name: m[1] });
		// [spec/items.md](spec/items.md#categories)
		for (const m of line.matchAll(/\]\((?:\.\.\/)?(SPEC\.md|spec\/[a-z0-9-]+\.md)(?:#([^)]+))?\)/g)) cited.push({ at, file: m[1], anchor: m[2] });
		// A file of spec/ named anywhere exists
		for (const m of line.matchAll(/\bspec\/([a-z0-9-]+)\.md\b/g)) cited.push({ at, file: `spec/${m[1]}.md` });
	});
}
t.check("the citation scan finds citations in the skills", cited.filter((c) => c.at.startsWith("skills/") && c.name).length >= 10, cited.length);
for (const c of cited) {
	if (!SPEC_FILES.includes(c.file)) {
		t.check(`${c.at} cites ${c.file}, which exists`, false);
		continue;
	}
	if (c.name !== undefined) {
		t.check(`${c.at} cites "${c.name}", a section of ${c.file}`, sections[c.file].has(c.name));
		t.check(`${c.at} cites "${c.name}" in ${c.file}, where the section only points to spec/`, !stubs.has(`${c.file}#${c.name}`));
	}
	if (c.anchor !== undefined) t.check(`${c.at} links to #${c.anchor}, a heading of ${c.file}`, anchors[c.file].has(c.anchor));
}

// A skill names SPEC.md sections to read, never the whole file. The workers read spec/ whole.
for (const src of filesUnder("skills", [".md"])) {
	const text = readFileSync(join(ROOT, src), "utf8");
	for (const sentence of text.split(/(?<=\.)\s+/)) {
		if (!/SPEC\.md/.test(sentence) || !/\bread\b/i.test(sentence)) continue;
		t.check(`${relative(ROOT, join(ROOT, src))}: a sentence that tells a worker to read SPEC.md names a section or the grep for one: ${sentence.slice(0, 120)}`, /grep -n|"[^"]+"/.test(sentence));
	}
}

t.done();
