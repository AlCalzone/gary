// gary rules-hash: a fixed file list, a hash that does not depend on the machine's paths, and the stored value from meta.json.
import { spawnSync } from "node:child_process";
import { cpSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ME } from "./fixtures/github.mjs";
import { GARY, PROFILE, makeHome, removeDir, runner, tempDir } from "./lib.mjs";

const { check, done } = runner("rules-hash");

function setup(profileDir) {
	const dir = tempDir();
	const profile = join(dir, "profile");
	cpSync(PROFILE, profile, { recursive: true });
	const { home, root, env } = makeHome(dir, { profile: profileDir ? profileDir(dir, profile) : profile });
	writeFileSync(join(root, "personal.md"), "# Personal\n\nNo emoji.\n");
	return { dir, home, root, env, profile };
}

const run = (env, ...args) => spawnSync(process.execPath, [GARY, ...args], { env, encoding: "utf8" });
const hashOf = (env, instance = "widgets") => {
	const r = run(env, "--instance", instance, "rules-hash", "--json");
	return r.status === 0 ? JSON.parse(r.stdout) : { error: r.stdout + r.stderr };
};

const a = setup();
const first = hashOf(a.env);
check("the hash is 16 hex characters", /^[0-9a-f]{16}$/.test(first.hash ?? ""), first);
check("the files are the kind's core references, the profile's rules and templates and personal.md, in a fixed order", JSON.stringify(first.files) === JSON.stringify([
	"core/skills/triage-routine/references/classification.maintainer.md",
	"core/skills/triage-routine/references/item-doc.md",
	"core/skills/triage-routine/references/voice.md",
	"core/skills/triage-routine/references/accounts.md",
	"profile/rules/classification.md",
	"profile/rules/issues.md",
	"profile/rules/review.md",
	"profile/rules/voice.md",
	"profile/templates/reopen-elsewhere.md",
	"profile/templates/request-logs.md",
	"personal/personal.md",
]), first.files);
check("without a stored hash, previous is null and changed is true", first.previous === null && first.changed === true, first);
check("a second run gives the same hash", hashOf(a.env).hash === first.hash);

const b = setup();
check("another root with the same files gives the same hash", hashOf(b.env).hash === first.hash);
const c = setup((dir, profile) => {
	const link = join(dir, "linked-profile");
	symlinkSync(profile, link);
	return link;
});
check("a profile reached through a symlink gives the same hash", hashOf(c.env).hash === first.hash);

writeFileSync(join(a.home, "state", "board", "meta.json"), JSON.stringify({ rulesHash: first.hash }));
const stored = hashOf(a.env);
check("with the stored hash in meta.json, changed is false", stored.previous === first.hash && stored.changed === false, stored);
writeFileSync(join(a.home, "state", "board", "meta.json"), JSON.stringify({ rulesHash: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" }));
check("a hash written by hand counts as changed", hashOf(a.env).changed === true);

writeFileSync(join(a.profile, "rules", "review.md"), "# Review\n\nAsk for a test.\n");
check("a changed profile rule changes the hash", hashOf(a.env).hash !== first.hash);
writeFileSync(join(b.root, "personal.md"), "# Personal\n\nNo emoji, ever.\n");
check("a changed personal.md changes the hash", hashOf(b.env).hash !== first.hash);
writeFileSync(join(c.home, "personal.md"), "# Instance\n\nShort replies.\n");
const own = hashOf(c.env);
check("the instance's own personal.md counts too", own.hash !== first.hash && own.files.at(-1) === "personal/instance/personal.md", own);

// A contributions instance has no profile
const mine = makeHome(a.dir, {}, "mine");
writeFileSync(join(mine.home, "config.json"), JSON.stringify({ kind: "contributions", me: ME }));
const contrib = hashOf(a.env, "mine");
check("a contributions instance gets a hash", /^[0-9a-f]{16}$/.test(contrib.hash ?? ""), contrib);
check("its files are the contributions references and personal.md, without profile files", contrib.files?.[0] === "core/skills/triage-routine/references/classification.contributions.md" && !contrib.files.some((f) => f.startsWith("profile/")) && contrib.files.includes("personal/personal.md"), contrib.files);

const text = run(a.env, "--instance", "widgets", "rules-hash");
check("without --json it prints the hash and the files", text.status === 0 && text.stdout.startsWith(hashOf(a.env).hash) && text.stdout.includes("profile/rules/review.md"), text.stdout + text.stderr);

for (const x of [a, b, c]) removeDir(x.dir);
done();
