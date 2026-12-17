// Every `gary` call the skills, the spec and the docs write must match `gary <command> --help`: the command, its
// subcommand and its flags. The skills send a worker to --help, so a flag missing there is an error too.
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { GARY, ROOT, runner, testEnv } from "./lib.mjs";

const t = runner("skill-commands");
const run = (...args) => spawnSync(process.execPath, [GARY, ...args], { env: testEnv(), encoding: "utf8" }).stdout;
const commands = new Map([...run("help").matchAll(/^ {2}([a-z][a-z-]*) +(.*)$/gm)].map((m) => [m[1], m[2]]));
commands.set("help", "");
const helpOf = new Map();
const help = (command) => helpOf.get(command) ?? helpOf.set(command, run(command, "--help")).get(command);
t.check("gary help lists the commands", commands.size > 20, commands.size);

// The commands whose first word is a subcommand, with the words their help names
const SUBCOMMANDS = ["auto-review", "board", "chat", "fix-review", "focus", "local-review", "own-pr", "pr-watch", "put", "reconcile", "review-draft", "reviewer", "shadow", "voice"];

const files = ["skills", "spec", "docs"].flatMap((dir) => readdirSync(join(ROOT, dir), { recursive: true }).filter((f) => f.endsWith(".md")).map((f) => join(dir, f)));
let calls = 0;
for (const file of ["SPEC.md", "scripts/lib/focus-brief.mjs", ...files]) {
	const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
	let fenced = false;
	for (const [i, line] of lines.entries()) {
		if (line.trimStart().startsWith("```")) fenced = !fenced;
		const spans = fenced ? [line] : [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1].replace(/\\$/, ""));
		for (const span of spans) {
			const m = /^(?:.*(?:[;&|(]|\bdo) *)?gary (?:--instance \S+ )?([a-z][a-z-]*)(.*)$/.exec(span.trim());
			if (!m) continue;
			calls++;
			const [, command, rest] = m;
			const at = `${file}:${i + 1} ${span.trim().slice(0, 120)}`;
			if (!commands.has(command)) {
				t.check(`a command exists: ${at}`, false);
				continue;
			}
			const own = ["paths", "help"].includes(command) ? commands.get(command) : help(command);
			for (const [flag] of rest.matchAll(/(?<![\w-])--[a-z][a-z-]*/g)) {
				if (!["--help", "--instance"].includes(flag)) t.check(`--help names ${flag}: ${at}`, new RegExp(`${flag}(?![a-z-])`).test(own));
			}
			const sub = /^ (?:--[a-z-]+ )*([a-z][a-z-]*)(?= |$|\|)/.exec(rest)?.[1];
			if (sub && SUBCOMMANDS.includes(command)) t.check(`--help names ${sub}: ${at}`, new RegExp(`(?<![\\w-])${sub}(?![\\w-])`).test(own));
		}
	}
}
t.check("it found the calls", calls > 200, calls);
t.done();
