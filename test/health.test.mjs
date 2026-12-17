// Problems that repeat across runs: the signals, the evaluator, the notices, the gary hooks that record them and the
// server's fix, snooze and dismiss.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { GARY, ROOT, freePort, makeHome, removeDir, runner, tempDir } from "./lib.mjs";

const T = tempDir();
const PORT = await freePort();
const { home, root, env } = makeHome(T, { port: PORT });
const CONTRIB = join(root, "instances", "mine");
mkdirSync(join(CONTRIB, "state", "board", "items"), { recursive: true });
writeFileSync(join(CONTRIB, "config.json"), JSON.stringify({ kind: "contributions", me: "octocat" }, null, "\t") + "\n");
process.env.GARY_HOME = root;
const health = await import("../scripts/lib/health.mjs");
const { CLEAN_RUNS_TO_CLEAR, KEEP_DAYS, MAX_SIGNALS, RUNS_TO_OPEN, RUNS_WINDOW, describe, evaluate, keyOf, maxItemsFix, prune, readSignals, recordSignal, runsOf, signalsFile, subcommandOf, visibleProblems } = health;
const { check, done } = runner("health");

const HOUR = 3600 * 1000;
const START = Date.parse("2026-12-07T10:00:00Z");
const at = (run, minutes = 1) => new Date(START + run * HOUR + minutes * 60000).toISOString();
const CUT = { type: "snapshot-cut", max: 150, left: 21 };
// One run per entry of `pattern`, with the signal in the runs marked 1
const history = (pattern, signal = CUT) => pattern.flatMap((hit, run) => [{ at: at(run, 0), type: "run" }, ...(hit ? [{ at: at(run), ...signal }] : [])]);

// ---------- the thresholds ----------
check("the thresholds are 3 of the last 6 runs, cleared after 3 clean runs", RUNS_WINDOW === 6 && RUNS_TO_OPEN === 3 && CLEAN_RUNS_TO_CLEAR === 3);
check("two runs with the signal open nothing", evaluate(history([1, 1, 0, 0])).length === 0);
let open = evaluate(history([1, 0, 1, 0, 1]));
check("three of the last six open the problem", open.length === 1 && open[0].key === "snapshot-cut" && open[0].runs === 3 && open[0].of === 5 && open[0].since === at(0, 0), open);
check("hits that slid out of the window count no more", evaluate(history([1, 0, 0, 0, 0, 0, 1, 1])).length === 0);
check("one bad run after a long clean stretch opens nothing", evaluate(history([0, 0, 0, 0, 0, 0, 0, 1])).length === 0);
open = evaluate(history([1, 1, 1, 1, 0, 0, 1, 0, 0]));
check("an open problem stays open with fewer than three of six while the last three runs are not clean", open.length === 1 && open[0].runs === 2, open);
check("three clean runs clear it", evaluate(history([1, 1, 1, 1, 0, 0, 0])).length === 0);
open = evaluate(history([1, 1, 1, 0, 0, 0, 1, 1, 1]));
check("a problem that comes back after clearing opens again with a new since", open.length === 1 && open[0].since === at(6, 0), open);
check("after clearing, hits from before the clear do not count toward opening again", evaluate(history([1, 1, 1, 0, 0, 0, 1])).length === 0);
check("a run with the signal several times counts once", evaluate([...history([1, 0, 0]), { at: at(0, 5), ...CUT }, { at: at(0, 9), ...CUT }]).length === 0);
check("signals before the first run count nowhere", evaluate([{ at: at(-1), ...CUT }, { at: at(-1, 5), ...CUT }, ...history([1, 1, 0])]).length === 0);
const ticks = [{ at: at(0, 0), type: "run" }, { at: at(0, 5), type: "run" }, { at: at(0, 20), type: "run" }];
check("ticks less than 15 minutes apart are one run", runsOf(ticks).length === 2);

// ---------- keys ----------
const cmd = (command, sub, exit, reason) => ({ type: "command", command, ...(sub && { sub }), exit, reason });
check("a command key holds the command, subcommand, exit code and reason", keyOf(cmd("reconcile", "due", 3, "kind")) === "command:reconcile due:3:kind" && keyOf(cmd("snapshot", undefined, 1, "error")) === "command:snapshot:1:error");
check("a put key holds the collection and the validator code", keyOf({ type: "put-rejected", collection: "items", code: "effortMinutes" }) === "put:items:effortMinutes");
check("malformed signals have no key", [cmd("Snap shot", undefined, 1, "error"), cmd("put", "issue-12", 1, "error"), cmd("put", undefined, 7, "error"), cmd("put", undefined, 1, "<b>"), { type: "put-rejected", collection: "items", code: "a b" }, { type: "put-rejected", collection: "x", code: "c" }, { type: "snapshot-cut" }, { type: "other" }].every((s) => keyOf(s) === null));
check("the subcommand is the first word that is not a flag and holds no digit", subcommandOf(["due", "--json"]) === "due" && subcommandOf(["--merge", "items", "issue-12", "f.json"]) === "items" && subcommandOf(["issue-12", "fix"]) === undefined && subcommandOf(["--out", "/tmp/r/snapshot.json"]) === undefined && subcommandOf([]) === undefined);
open = evaluate([
	...history([1, 1, 1], { type: "put-rejected", collection: "items", code: "effortMinutes" }),
	{ at: at(0, 3), type: "put-rejected", collection: "items", code: "priority" },
	{ at: at(1, 3), ...cmd("reconcile", "due", 3, "kind") },
	{ at: at(2, 3), ...cmd("reconcile", "due", 3, "kind") },
]);
check("each key counts on its own", open.length === 1 && open[0].key === "put:items:effortMinutes", open.map((p) => p.key));

// ---------- notices ----------
const cut = describe(evaluate(history([1, 1, 1, 1, 0, 1]))[0]);
check("the cut notice", cut.title === "The snapshot was cut in 5 of the last 6 runs" && cut.text === "Each time it stopped at maxItems 150, so threads past that limit are missing from the board.", cut);
check("the cut notice offers a raise that covers the threads, rounded up to tens", cut.fix?.key === "maxItems" && cut.fix.value === 210 && cut.fix.label === "Raise maxItems to 210", cut.fix);
check("the raise stays within the allowed range", maxItemsFix({ max: 450, left: 80 }) === 500 && maxItemsFix({ max: 500, left: 3 }) === null && maxItemsFix({ max: 150 }) === 180);
const atTop = describe(evaluate(history([1, 1, 1], { type: "snapshot-cut", max: 500, left: 4 }))[0]);
check("at the top of the range the notice names include and exclude, with no button", !atTop.fix && /the highest value allowed\. Narrow "include" or add repos to "exclude" in config\.json\./.test(atTop.text), atTop);
const kind = describe(evaluate(history([1, 1, 1], cmd("reconcile", "due", 3, "kind")))[0]);
check("a kind refusal", kind.title === '"gary reconcile due" was refused in 3 of the last 3 runs' && kind.text === "It does not run for this kind of instance. The skill step that runs it must skip instances of this kind.", kind);
const failed = describe(evaluate(history([1, 1, 1], cmd("snapshot", undefined, 1, "error")))[0]);
check("a failed command", failed.title === '"gary snapshot" failed in 3 of the last 3 runs' && failed.text === "It ended with an error each time. Run it by hand to see the error." && !failed.fix, failed);
const put = describe(evaluate(history([1, 1, 1], { type: "put-rejected", collection: "items", code: "effortMinutes" }))[0]);
check("a put rejection", put.title === '"gary put items" rejected documents for "effortMinutes" in 3 of the last 3 runs' && put.text === 'Workers write documents that break the check "effortMinutes". Check what the skills tell workers about it.', put);

// ---------- decisions ----------
const [p] = evaluate(history([1, 1, 1]));
const now = Date.parse(at(3));
check("no decision shows the problem", visibleProblems([p], {}, now).length === 1);
check("a snooze hides it until it ends", visibleProblems([p], { [p.key]: { snoozedUntil: at(10) } }, now).length === 0 && visibleProblems([p], { [p.key]: { snoozedUntil: at(2) } }, now).length === 1);
check("a dismissal hides it while it stays the same problem", visibleProblems([p], { [p.key]: { dismissedSince: p.since } }, now).length === 0 && visibleProblems([p], { [p.key]: { dismissedSince: at(-5) } }, now).length === 1);
check("a fix hides it until the signal comes back", visibleProblems([p], { [p.key]: { fixedAt: at(2, 30) } }, now).length === 0 && visibleProblems([{ ...p, lastAt: at(3, 5) }], { [p.key]: { fixedAt: at(2, 30) } }, now).length === 1);

// ---------- the file ----------
const day = new Date("2026-12-14T10:00:00Z");
recordSignal("widgets", { type: "run" }, new Date(day.getTime() - (KEEP_DAYS + 1) * 24 * HOUR));
recordSignal("widgets", CUT, new Date(day.getTime() - (KEEP_DAYS + 1) * 24 * HOUR));
recordSignal("widgets", { type: "command", command: "put", exit: 1, reason: "<script>" }, day);
check("a signal goes into <state>/signals.jsonl, a malformed one does not", readSignals("widgets").length === 2 && signalsFile("widgets") === join(home, "state", "signals.jsonl"));
recordSignal("widgets", { type: "run" }, day);
check("a run tick drops signals older than the kept days", readSignals("widgets").length === 1 && readSignals("widgets")[0].at === day.toISOString());
writeFileSync(signalsFile("widgets"), Array.from({ length: MAX_SIGNALS + 50 }, () => JSON.stringify({ at: day.toISOString(), type: "run" }) + "\n").join("") + "{torn\n");
prune("widgets", day);
check("the file keeps at most MAX_SIGNALS lines and skips torn ones", readSignals("widgets").length === MAX_SIGNALS);
recordSignal("nobody", { type: "run" });
check("an unknown instance gets no directory", !existsSync(join(root, "instances", "nobody")));
writeFileSync(signalsFile("widgets"), "");

// ---------- gary records signals ----------
const gary = (args, input) => spawnSync(process.execPath, [GARY, ...args], { env: { ...env, GARY_INSTANCE: "widgets" }, input, encoding: "utf8" });
const lines = (instance) => readSignals(instance).map(({ at: _, ...rest }) => rest);
let r = gary(["--instance", "mine", "fix-record", "issue-1", "--pr", "2", "--branch", "b", "--run", "r", "--by", "routine"]);
check("a kind refusal records the command, its exit and the reason, never the arguments", r.status === 3 && JSON.stringify(lines("mine")) === JSON.stringify([{ type: "command", command: "fix-record", exit: 3, reason: "kind" }]), lines("mine"));
r = gary(["--instance", "mine", "reconcile", "due", "--json"]);
check("reconcile due answers not due for a contributions instance and records nothing", r.status === 0 && lines("mine").length === 1);
writeFileSync(signalsFile("mine"), "");
r = gary(["claims", "--json"]);
check("a command that succeeds records nothing", r.status === 0 && !readFileSync(signalsFile("widgets"), "utf8"), r.stderr);
const doc = join(T, "item.json");
writeFileSync(doc, JSON.stringify({ kind: "issue", repo: "acme/widgets", number: 5, title: "t", url: "https://github.com/acme/widgets/issues/5", author: "a", authorType: "contributor", category: "act", state: "s", reviewDepth: "full", routes: [] }));
r = gary(["put", "items", "issue-5", doc]);
check("a rejected item records each validator code once and no command signal", r.status === 1 && JSON.stringify(lines("widgets")) === JSON.stringify([{ type: "put-rejected", collection: "items", code: "effortMinutes" }]), { out: r.stdout, lines: lines("widgets") });
writeFileSync(signalsFile("widgets"), "");
writeFileSync(doc, JSON.stringify({ rulesHash: "" }));
r = gary(["put", "meta", doc]);
check("an invalid meta.json records the command with the reason invalid", r.status === 1 && JSON.stringify(lines("widgets")) === JSON.stringify([{ type: "command", command: "put", sub: "meta", exit: 1, reason: "invalid" }]), lines("widgets"));
writeFileSync(signalsFile("widgets"), "");
r = gary(["put", "items", "issue-5"]);
check("a put without a file records exit 1 as an error", r.status === 1 && lines("widgets").at(-1)?.reason === "error", lines("widgets"));
writeFileSync(signalsFile("widgets"), "");
r = gary(["release", "issue-5", "--run", "a"]);
check("a call with wrong arguments exits 2 and records the reason usage", r.status === 2 && /Usage: gary release/.test(r.stderr) && JSON.stringify(lines("widgets")) === JSON.stringify([{ type: "command", command: "release", exit: 2, reason: "usage" }]), { err: r.stderr, lines: lines("widgets") });
writeFileSync(signalsFile("widgets"), "");
r = gary(["release", "--help"]);
check("--help prints the command's arguments, exits 0 and records nothing", r.status === 0 && /^gary release: .*release <itemId> <fix\|review\|push> --run <run>/.test(r.stdout) && !readFileSync(signalsFile("widgets"), "utf8"), r.stdout + r.stderr);
writeFileSync(doc, JSON.stringify({ kind: "issue", repo: "acme/widgets", number: 5, title: "t", url: "https://github.com/acme/widgets/issues/5", author: "a", authorType: "contributor", category: "act", state: "s", reviewDepth: "full", routes: [] }));
r = gary(["validate", "issue-5", "--file", doc]);
check("a draft that fails its check exits 1, names the problem and records nothing", r.status === 1 && /effortMinutes/.test(r.stdout) && !readFileSync(signalsFile("widgets"), "utf8"), r.stdout + r.stderr);
r = gary(["validate", doc]);
check("a file that is not named after an item is a usage error", r.status === 2 && /Usage: gary validate/.test(r.stderr), r.stdout + r.stderr);
writeFileSync(signalsFile("widgets"), "");
const drafts = ["issue-5", "issue-6"].map((id) => join(T, `${id}.json`));
for (const file of drafts) writeFileSync(file, readFileSync(doc));
r = gary(["validate", ...drafts]);
check("validate takes draft files named after their items", r.status === 1 && /2 items checked, 2 fail/.test(r.stdout) && /error +issue-6: .*effortMinutes/.test(r.stdout) && !readFileSync(signalsFile("widgets"), "utf8"), r.stdout + r.stderr);
const entries = join(T, "snapshot.json");
writeFileSync(entries, JSON.stringify({ changed: [{ id: "issue-5", kind: "issue", repo: "acme/widgets", number: 5, title: "t" }] }));
r = gary(["validate", ...drafts, "--entry", entries]);
check("validate takes one snapshot for several drafts and names a draft without an entry", r.status === 1 && /no snapshot entry for issue-6/.test(r.stdout + r.stderr), r.stdout + r.stderr);
writeFileSync(signalsFile("widgets"), "");
r = gary(["validate", "issue-5", drafts[1]]);
check("validate refuses ids and files in one call", r.status === 2 && /Usage: gary validate/.test(r.stderr), r.stdout + r.stderr);
writeFileSync(signalsFile("widgets"), "");
r = gary(["claim", "issue-5", "fix", "--run", "a"]);
const held = gary(["claim", "issue-5", "fix", "--run", "b"]);
check("a refusal without a named reason, like a claim another run holds, records nothing", r.status === 0 && held.status === 3 && !readFileSync(signalsFile("widgets"), "utf8"), held.stdout);

// ---------- the server ----------
const write = (instance, signals) => writeFileSync(signalsFile(instance), signals.map((s) => JSON.stringify(s) + "\n").join(""));
// Recent runs, so the snooze and the fix compare against now
const recent = (pattern, signal) => pattern.flatMap((hit, i) => {
	const t = Date.now() - (pattern.length - i) * HOUR;
	return [{ at: new Date(t).toISOString(), type: "run" }, ...(hit ? [{ at: new Date(t + 60000).toISOString(), ...signal }] : [])];
});
write("mine", recent([1, 1, 1, 1], CUT));
write("widgets", recent([1, 1, 1], { type: "put-rejected", collection: "items", code: "effortMinutes" }));
const server = spawn(process.execPath, [join(ROOT, "server/server.mjs"), "--dry-run", "--port", String(PORT)], { env, stdio: ["ignore", "inherit", "pipe"] });
let stderr = "";
server.stderr.on("data", (d) => (stderr += d));
for (let i = 0; i < 50 && !stderr.includes(" on http://127.0.0.1:"); i++) await sleep(100);
const token = readFileSync(join(root, "state", "server-token"), "utf8").trim();
const api = async (path, body) => {
	const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { method: body ? "POST" : "GET", headers: { "X-Board-Token": token, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
	return { status: res.status, data: await res.json() };
};
const problemsOf = async (name) => (await api("/api/state")).data.board.instances.find((i) => i.name === name).problems;
try {
	let ps = await problemsOf("mine");
	check("board.instances[] carries the notices of a contributions instance", ps?.length === 1 && ps[0].key === "snapshot-cut" && ps[0].title === "The snapshot was cut in 4 of the last 4 runs" && ps[0].fix?.label === "Raise maxItems to 210", ps);
	ps = await problemsOf("widgets");
	check("and of a maintainer instance", ps?.length === 1 && ps[0].key === "put:items:effortMinutes" && !ps[0].fix, ps);

	let res = await api("/api/action", { instance: "mine", action: "problem_fix", key: "snapshot-cut", value: 9999 });
	const config = JSON.parse(readFileSync(join(CONTRIB, "config.json"), "utf8"));
	check("Fix writes the computed maxItems into config.json and ignores a value from the page", res.data.ok && config.maxItems === 210 && config.me === "octocat" && res.data.result === "maxItems is 210 now. The next run uses it.", { res: res.data, config });
	check("the fixed problem leaves the board", (await problemsOf("mine")) === undefined);
	write("mine", [...readSignals("mine"), { at: new Date().toISOString(), type: "snapshot-cut", max: 210, left: 3 }]);
	ps = await problemsOf("mine");
	check("a cut after the fix brings it back with the next raise", ps?.[0]?.fix?.value === 260, ps);

	res = await api("/api/action", { instance: "widgets", action: "problem_fix", key: "put:items:effortMinutes" });
	check("a problem without a fix refuses Fix", res.data.ok === false && res.data.result === "This problem has no fix to apply.", res.data);
	res = await api("/api/action", { instance: "widgets", action: "problem_snooze", key: "put:items:effortMinutes" });
	const decisions = JSON.parse(readFileSync(join(home, "state", "health.json"), "utf8"));
	check("Snooze hides it for 7 days", res.data.ok && (await problemsOf("widgets")) === undefined && Math.abs(Date.parse(decisions["put:items:effortMinutes"].snoozedUntil) - Date.now() - 7 * 24 * HOUR) < 60000, decisions);
	res = await api("/api/action", { instance: "mine", action: "problem_dismiss", key: "snapshot-cut" });
	check("Dismiss hides it until it clears", res.data.ok && res.data.result === "Dismissed until it clears." && (await problemsOf("mine")) === undefined);
	res = await api("/api/action", { instance: "mine", action: "problem_dismiss", key: "command:put:1:error" });
	check("a key that is not open is refused", res.data.ok === false && /has cleared/.test(res.data.result), res.data);
	res = await api("/api/action", { instance: "mine", action: "problem_dismiss", key: 5 });
	check("a key that is no string is rejected", res.status === 400);
} finally {
	server.kill();
	removeDir(T);
}
done();
