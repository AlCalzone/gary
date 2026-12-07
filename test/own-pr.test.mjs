// Drive and Focus on the maintainer's own PR in a contributions instance: the facts, the rules, the working copy and
// the one push. Local bare repos stand in for GitHub through a `url.<base>.insteadOf` in the test's git config, so
// every fetch and push stays on this machine.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GARY, ROOT, freePort, makeHome, removeDir, runner, tempDir } from "./lib.mjs";
import { ME } from "./fixtures/github.mjs";
import { findClone, githubRepoOf, isInside, ownPrFacts, ownPrRefusal, readTakeOver, takeOverFacts, takeOverRefusalFor } from "../scripts/lib/own-pr.mjs";
import { validateItem } from "../scripts/lib/validate-item.mjs";
import { PROFILE_DEFAULTS, validateConfig } from "../scripts/lib/config.mjs";

const { check, done } = runner("own-pr");
const T = tempDir();
const PORT = await freePort();
const { root, env: baseEnv } = makeHome(T, { port: PORT });
const HOME = join(root, "instances", "mine");
const STATE = join(HOME, "state");
const BOARD = join(STATE, "board");
for (const c of ["items", "actions"]) mkdirSync(join(BOARD, c), { recursive: true });
const ROOTS = join(T, "repos");
// The local review has its own suite. Here it is off, so the push runs as it did before it existed
const writeConfig = (extra = {}) => writeFileSync(join(HOME, "config.json"), JSON.stringify({ kind: "contributions", me: ME, checkoutRoots: [ROOTS], review: { local: "off" }, ...extra }, null, "\t"));
writeConfig();

// ---------- git: two bare repos for GitHub, a clone of the maintainer's with a worktree on the PR's branch ----------

const REMOTES = join(T, "remotes");
const gitconfig = join(T, "gitconfig");
writeFileSync(gitconfig, `[url "file://${REMOTES}/"]\n\tinsteadOf = https://github.com/\n[user]\n\tname = Octo Cat\n\temail = octocat@example.com\n[init]\n\tdefaultBranch = main\n[protocol "file"]\n\tallow = always\n`);
const env = { ...baseEnv, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: "1" };
const git = (cwd, ...args) => {
	const r = spawnSync("git", args, { cwd, env, encoding: "utf8" });
	if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
	return r.stdout.trim();
};
for (const repo of ["other/lib", "octocat/lib"]) {
	mkdirSync(join(REMOTES, repo + ".git"), { recursive: true });
	git(join(REMOTES, repo + ".git"), "init", "--bare", "-q");
}
const seed = join(T, "seed");
mkdirSync(seed);
git(seed, "init", "-q");
writeFileSync(join(seed, "download.sh"), "curl -o typst.tar.xz $URL\n");
git(seed, "add", "-A");
git(seed, "commit", "-qm", "Initial");
git(seed, "push", "-q", "https://github.com/other/lib.git", "HEAD:refs/heads/main");
git(seed, "checkout", "-qb", "fix-sha");
writeFileSync(join(seed, "download.sh"), "curl -o typst.tar.xz $URL\ntar xf typst.tar.xz\n");
git(seed, "commit", "-qam", "Unpack the download");
const B = git(seed, "rev-parse", "HEAD");
git(seed, "push", "-q", "https://github.com/octocat/lib.git", "HEAD:refs/heads/fix-sha");
git(seed, "push", "-q", "https://github.com/other/lib.git", "HEAD:refs/pull/5/head");

mkdirSync(ROOTS);
const CLONE = join(ROOTS, "lib");
git(ROOTS, "clone", "-q", "https://github.com/other/lib.git", "lib");
writeFileSync(join(CLONE, "secret.txt"), "confidential, uncommitted\n");
git(CLONE, "fetch", "-q", "https://github.com/octocat/lib.git", "fix-sha:fix-sha");
const USER_WT = join(ROOTS, "lib-fix");
git(CLONE, "worktree", "add", "-q", USER_WT, "fix-sha");
mkdirSync(join(ROOTS, "unrelated"));
git(join(ROOTS, "unrelated"), "init", "-q");
// A repo of the maintainer's, a contributor's fork with the PR's branch, and the maintainer's clone of the repo
for (const repo of ["octocat/tool", "alice/tool"]) {
	mkdirSync(join(REMOTES, repo + ".git"), { recursive: true });
	git(join(REMOTES, repo + ".git"), "init", "--bare", "-q");
}
const tseed = join(T, "tseed");
mkdirSync(tseed);
git(tseed, "init", "-q");
mkdirSync(join(tseed, "src"));
writeFileSync(join(tseed, "src", "a.js"), "export const a = 1;\n");
git(tseed, "add", "-A");
git(tseed, "commit", "-qm", "Initial");
const TMAIN = git(tseed, "rev-parse", "HEAD");
git(tseed, "push", "-q", "https://github.com/octocat/tool.git", "HEAD:refs/heads/main");
git(tseed, "checkout", "-qb", "feature");
writeFileSync(join(tseed, "src", "a.js"), "export const a = 2;\n");
git(tseed, "commit", "-qam", "Bump a");
const T1 = git(tseed, "rev-parse", "HEAD");
git(tseed, "push", "-q", "https://github.com/alice/tool.git", "HEAD:refs/heads/feature");
git(tseed, "push", "-q", "https://github.com/octocat/tool.git", "HEAD:refs/pull/7/head");
const TOOL = join(ROOTS, "tool");
git(ROOTS, "clone", "-q", "https://github.com/octocat/tool.git", "tool");
writeFileSync(join(TOOL, "notes.txt"), "uncommitted\n");
const toolState = () => ({ head: git(TOOL, "rev-parse", "HEAD"), status: git(TOOL, "status", "--porcelain"), branches: git(TOOL, "branch", "--list") });
const toolBefore = toolState();

const cloneState = () => ({ head: git(CLONE, "rev-parse", "--abbrev-ref", "HEAD"), status: git(CLONE, "status", "--porcelain"), wtHead: git(USER_WT, "rev-parse", "HEAD"), wtStatus: git(USER_WT, "status", "--porcelain") });
const before = cloneState();

// ---------- facts and rules ----------

const commitBy = (login, message = "x") => ({ commit: { oid: "c".repeat(40), message, author: { name: login, email: `${login}@example.com`, user: { login } }, committer: { name: login, email: `${login}@example.com`, user: { login } } } });
const ownNode = (extra = {}) => ({
	number: 5, state: "OPEN", headRefName: "fix-sha", headRefOid: B, isCrossRepository: true, author: { login: ME },
	baseRepository: { nameWithOwner: "other/lib" }, headRepository: { nameWithOwner: "octocat/lib", owner: { login: ME }, viewerPermission: "ADMIN" },
	allCommits: { totalCount: 1, nodes: [commitBy(ME)] }, ...extra,
});
const f = ownPrFacts(ownNode(), { me: ME });
check("a PR from the maintainer's own fork is pushable and has no foreign commit", f.pushable === true && f.foreign === null && f.headRepo === "octocat/lib" && f.headRef === "fix-sha", f);
check("a fork of someone else without write access is not pushable", ownPrFacts(ownNode({ headRepository: { nameWithOwner: "org/lib", owner: { login: "org" }, viewerPermission: "READ" } }), { me: ME }).notPushable === "your login cannot push to org/lib");
check("write access to another fork is enough", ownPrFacts(ownNode({ headRepository: { nameWithOwner: "org/lib", owner: { login: "org" }, viewerPermission: "WRITE" } }), { me: ME }).pushable === true);
check("a deleted head repo is not pushable", ownPrFacts(ownNode({ headRepository: null }), { me: ME }).pushable === false);
const foreign = ownPrFacts(ownNode({ allCommits: { totalCount: 2, nodes: [commitBy(ME), commitBy("bob")] } }), { me: ME });
check("a commit by someone else is foreign", foreign.foreign === "commit 2 of 2 was authored by bob", foreign);
check("a human co-author is foreign, an AI co-author is not", /co-author bob/.test(ownPrFacts(ownNode({ allCommits: { totalCount: 1, nodes: [commitBy(ME, "x\n\nCo-authored-by: bob <bob@example.com>")] } }), { me: ME }).foreign) && ownPrFacts(ownNode({ allCommits: { totalCount: 1, nodes: [commitBy(ME, "x\n\nCo-authored-by: Claude <noreply@anthropic.com>")] } }), { me: ME }).foreign === null);
check("an incomplete commit list counts as foreign", /incomplete/.test(ownPrFacts(ownNode({ allCommits: { totalCount: 101, nodes: [commitBy(ME)] } }), { me: ME }).foreign));
const item = { kind: "pr", number: 5, author: ME };
const entry = { author: ME, githubState: "open", ownPr: f };
check("ownPrRefusal lets the maintainer's own pushable PR through", ownPrRefusal(item, entry, ME) === null);
check("ownPrRefusal refuses other people's PRs, issues, closed PRs and foreign commits", /not your PR/.test(ownPrRefusal({ ...item, author: "alice" }, { ...entry, author: "alice" }, ME)) && /Only a PR/.test(ownPrRefusal({ ...item, kind: "issue" }, entry, ME)) && /merged/.test(ownPrRefusal(item, { ...entry, githubState: "merged" }, ME)) && /Someone else has commits/.test(ownPrRefusal(item, { ...entry, ownPr: foreign }, ME)) && /no snapshot/.test(ownPrRefusal(item, undefined, ME)));
check("a remote URL names its GitHub repo", githubRepoOf("git@github.com:Other/Lib.git") === "other/lib" && githubRepoOf("https://github.com/other/lib") === "other/lib" && githubRepoOf("https://gitlab.com/other/lib.git") === null);
check("isInside keeps paths in their directory", isInside("/a/b/c", "/a/b") && !isInside("/a/bc", "/a/b") && !isInside("/a/b", "/a/b"));
check("checkoutRoots takes absolute and ~/ paths", validateConfig({ kind: "contributions", me: ME, checkoutRoots: ["~/repositories", "/srv/src"] }).length === 0 && validateConfig({ kind: "contributions", me: ME, checkoutRoots: ["repositories"] }).some((e) => /checkoutRoots/.test(e)) && validateConfig({ kind: "contributions", me: ME, checkoutRoots: "~/x" }).some((e) => /checkoutRoots/.test(e)));
check("a maintainer config treats checkoutRoots as unknown", validateConfig({ kind: "maintainer", me: ME, profile: "x", checkoutRoots: [] }).join() === 'unknown field "checkoutRoots"');

// ---------- the snapshot ----------

const ghData = join(T, "contributions.json");
const H = 3600000;
const ago = (h) => new Date(Date.now() - h * H).toISOString();
const user = (login) => ({ login, __typename: "User" });
const list = (nodes) => ({ totalCount: nodes.length, nodes });
const prNode = (number, author, extra = {}) => ({
	__typename: "PullRequest", number, title: `PR ${number}`, url: `https://github.com/other/lib/pull/${number}`, body: "Body", createdAt: ago(300), updatedAt: ago(1), closedAt: null, isDraft: false, state: "OPEN",
	repository: { nameWithOwner: "other/lib", viewerPermission: "READ" }, author: user(author), authorAssociation: "CONTRIBUTOR", labels: list([]), assignees: list([]),
	headRefOid: B, headRefName: "fix-sha", reviewDecision: "CHANGES_REQUESTED", mergeable: "MERGEABLE", commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
	recentCommits: { nodes: [] }, comments: list([]), timelineComments: list([]), statusEvents: { nodes: [] },
	allReviews: { nodes: [{ author: user("bob"), state: "CHANGES_REQUESTED", submittedAt: ago(2), url: "https://github.com/other/lib/pull/5#r1", body: "Verify the Typst download against its SHA." }] },
	reviewRequests: { nodes: [] }, reviewThreads: { nodes: [] }, ...extra,
});
// PR 7 by alice in octocat/tool, from her fork, which the maintainer owns
const takeNode = (pr = {}, repo = {}) => ({
	nameWithOwner: "octocat/tool", viewerPermission: "ADMIN", owner: { __typename: "User", login: ME }, ...repo,
	pullRequest: { number: 7, state: "OPEN", headRefName: "feature", headRefOid: T1, isCrossRepository: true, maintainerCanModify: true, author: { login: "alice" }, baseRepository: { nameWithOwner: "octocat/tool" }, headRepository: { nameWithOwner: "alice/tool" }, files: ["src/a.js"], ...pr },
});
const toolPr = () => prNode(7, "alice", { url: "https://github.com/octocat/tool/pull/7", repository: { nameWithOwner: "octocat/tool", viewerPermission: "ADMIN" }, headRefOid: T1, headRefName: "feature", reviewRequests: { nodes: [{ requestedReviewer: { __typename: "User", login: ME } }] } });
const ghWith = (own = ownNode(), take = takeNode()) => writeFileSync(ghData, JSON.stringify({
	searches: [
		{ match: "review-requested:@me", nodes: [prNode(6, "alice", { reviewRequests: { nodes: [{ requestedReviewer: { __typename: "User", login: ME } }] } }), toolPr()] },
		{ match: "is:pr draft:false author:@me", nodes: [prNode(5, ME)] },
	],
	items: { "other/lib#5": prNode(5, ME), "octocat/tool#7": toolPr() },
	ownPrs: { "other/lib#5": own },
	takeOvers: { "octocat/tool#7": take },
}));
ghWith();
const cli = (args, extra = {}) => spawnSync(process.execPath, [GARY, "--instance", "mine", ...args], { env: { ...env, FAKE_GH_CONTRIBUTIONS: ghData, ...extra }, encoding: "utf8" });
const json = (r) => {
	try {
		return JSON.parse(r.stdout);
	} catch {
		return { raw: r.stdout + r.stderr };
	}
};
const out = join(T, "run", "snapshot.json");
let r = cli(["snapshot", "--out", out]);
check("the snapshot runs", r.status === 0, r.stderr);
const snap = JSON.parse(readFileSync(out, "utf8"));
const own = snap.changed.find((e) => e.id === "other.lib.pr-5");
check("the maintainer's own PR carries ownPr and its head branch", own?.facts.ownPr?.pushable === true && own.facts.ownPr.foreign === null && own.headRef === "fix-sha", own?.facts.ownPr);
check("a PR of someone else carries no ownPr", !snap.changed.find((e) => e.id === "other.lib.pr-6")?.facts.ownPr);
cli(["snapshot", "--commit"]);
const committed = JSON.parse(readFileSync(join(STATE, "snapshot.json"), "utf8")).items;
check("the committed entry keeps ownPr for the server", committed["other.lib.pr-5"]?.ownPr?.headRepo === "octocat/lib" && committed["other.lib.pr-5"].headRef === "fix-sha", committed["other.lib.pr-5"]);

// ---------- the item rules ----------

const base = { repo: "other/lib", kind: "pr", number: 5, title: "PR 5", url: "https://github.com/other/lib/pull/5", author: ME, authorType: "maintainer", category: "act", state: "Bob asked to verify the download.", reviewDepth: "quick", effortMinutes: 5, priority: 1 };
const drive = { id: "r1", type: "drive", as: "agent", title: "Drive: verify the download against its SHA", recommended: true, text: "Check the SHA-256 of the archive before unpacking it." };
const withRoutes = (doc, ...routes) => ({ ...doc, hint: routes.find((x) => x.recommended)?.title, routes });
const opts = { mode: "none", profile: { ...PROFILE_DEFAULTS, name: "Contributions", repo: null }, repos: ["other/lib"], kind: "contributions", entry: committed["other.lib.pr-5"], me: ME };
const codes = (doc, o = opts, id = "other.lib.pr-5") => validateItem(id, doc, o).errors.map((e) => e.code);
check("a drive passes on the maintainer's own pushable PR", codes(withRoutes(base, drive)).length === 0, validateItem("other.lib.pr-5", withRoutes(base, drive), opts).errors);
check("a drive is refused on a PR of someone else", codes(withRoutes({ ...base, number: 6, author: "alice", authorType: "contributor", url: "https://github.com/other/lib/pull/6" }, drive), { ...opts, entry: committed["other.lib.pr-6"] }, "other.lib.pr-6").includes("contribution-drive"));
check("a drive is refused when someone else committed to the branch", codes(withRoutes(base, drive), { ...opts, entry: { ...opts.entry, ownPr: { ...opts.entry.ownPr, foreign: "commit 2 of 2 was authored by bob" } } }).includes("contribution-drive"));
check("a drive needs its text and runs as the agent", codes(withRoutes(base, { ...drive, text: "" })).includes("contribution-drive") && codes(withRoutes(base, { ...drive, as: "me" })).includes("contribution-as"));
const change = { id: "r1", type: "open", as: "me", title: "Change: verify the Typst download against its SHA", recommended: true };
check("an open card named Change is refused where a drive is allowed", codes(withRoutes(base, change)).includes("contribution-change"));
check("an open card named Change stays allowed where no drive is", !codes(withRoutes(base, change), { ...opts, entry: { ...opts.entry, ownPr: { ...opts.entry.ownPr, pushable: false, notPushable: "x" } } }).includes("contribution-change"));
const itemFile = join(T, "item.json");
writeFileSync(itemFile, JSON.stringify(withRoutes(base, drive, { id: "r2", type: "reply", as: "me", title: "Reply: on it", text: "On it." })));
r = cli(["put", "items", "other.lib.pr-5", itemFile]);
check("gary put writes the item with its drive", r.status === 0, r.stdout + r.stderr);
writeFileSync(join(BOARD, "items", "other.lib.pr-6.json"), JSON.stringify(withRoutes({ ...base, number: 6, author: "alice", authorType: "contributor", url: "https://github.com/other/lib/pull/6", category: "unblock" }, { ...drive, id: "r1" })));

// ---------- the working copy ----------

r = cli(["own-pr", "locate", "other.lib.pr-5"]);
const loc = json(r);
check("locate finds the clone by its remote and the worktree with the PR's branch", r.status === 0 && loc.clone === CLONE && loc.fresh === false && loc.branchWorktree === USER_WT && loc.refused === null, loc);
const action = (id, extra = {}) => writeFileSync(join(BOARD, "actions", id + ".json"), JSON.stringify({ itemId: "other.lib.pr-5", action: "drive", params: { ownPr: true, headSha: B }, text: "x", status: "queued", createdAt: new Date().toISOString(), ...extra }));
action("drive-1");
r = cli(["own-pr", "workdir", "other.lib.pr-5", "--sha", B]);
check("workdir needs the request", r.status === 1 && /--request/.test(json(r).result), json(r));
action("other-1", { action: "reanalyze" });
check("a request that is no drive does not count", cli(["own-pr", "workdir", "other.lib.pr-5", "--request", "other-1"]).status === 3);
r = cli(["own-pr", "workdir", "other.lib.pr-5", "--request", "drive-1", "--sha", "f".repeat(40)]);
check("workdir refuses a head that moved", r.status === 3 && /Someone pushed/.test(json(r).refused), json(r));
r = cli(["own-pr", "workdir", "other.lib.pr-5", "--request", "drive-1", "--sha", B]);
const wd = json(r);
check("workdir adds a detached worktree of the PR head under the state directory", r.status === 0 && wd.worktree === join(STATE, "own-pr", "worktrees", "other.lib.pr-5") && wd.headSha === B && wd.clone === CLONE && git(wd.worktree, "rev-parse", "HEAD") === B, wd);
check("the maintainer's clone and worktree are untouched", JSON.stringify(cloneState()) === JSON.stringify(before), [before, cloneState()]);

// ---------- the push ----------

writeFileSync(join(wd.worktree, "download.sh"), "curl -o typst.tar.xz $URL\nsha256sum -c typst.sha256\ntar xf typst.tar.xz\n");
git(wd.worktree, "commit", "-qam", "Verify the download against its SHA");
const C = git(wd.worktree, "rev-parse", "HEAD");
const fork = join(REMOTES, "octocat/lib.git");
const pushCmd = (extra = [], envExtra = {}) => cli(["own-pr", "push", "other.lib.pr-5", "--worktree", wd.worktree, "--sha", B, "--request", "drive-1", ...extra], envExtra);
r = pushCmd(["--dry-run"]);
check("a dry run names the push and sends nothing", r.status === 0 && json(r).dryRun === true && json(r).invocation.command.includes("HEAD:refs/heads/fix-sha") && !json(r).invocation.command.includes("--force") && git(fork, "rev-parse", "fix-sha") === B, json(r));
check("GARY_DRY_RUN stops the push too", pushCmd([], { GARY_DRY_RUN: "1" }).status === 0 && git(fork, "rev-parse", "fix-sha") === B);
writeFileSync(join(STATE, "control.json"), JSON.stringify({ paused: true }));
r = pushCmd();
check("a paused instance pushes nothing, exit 4", r.status === 4 && git(fork, "rev-parse", "fix-sha") === B, json(r));
writeFileSync(join(STATE, "control.json"), JSON.stringify({ paused: false }));
ghWith(ownNode({ allCommits: { totalCount: 2, nodes: [commitBy(ME), commitBy("bob")] } }));
r = pushCmd();
check("a foreign commit on GitHub now refuses the push", r.status === 3 && /Someone else has commits/.test(json(r).refused) && git(fork, "rev-parse", "fix-sha") === B, json(r));
ghWith();
r = cli(["own-pr", "push", "other.lib.pr-5", "--worktree", USER_WT, "--sha", B, "--request", "drive-1"]);
check("a push from the maintainer's own worktree is refused", r.status === 3 && /not one of Gary's worktrees/.test(json(r).refused), json(r));
r = pushCmd([], { FAKE_GH_LOGIN: "someone" });
check("another stored gh login pushes nothing", r.status !== 0 && git(fork, "rev-parse", "fix-sha") === B, json(r));
// The default local review of a contributions instance is the self review, and the push waits for it
writeConfig({ review: undefined });
r = pushCmd();
check("with the default self review a push without a local review is refused", r.status === 3 && /has no local review/.test(json(r).refused) && git(fork, "rev-parse", "fix-sha") === B, json(r));
cli(["focus", "start", "other.lib.pr-5", "--harness", "t3code", "--session", "s-focus"]);
r = cli(["own-pr", "push", "other.lib.pr-5", "--worktree", wd.worktree, "--sha", B, "--focus-session", "s-focus", "--dry-run"]);
check("the focus session that holds the PR pushes without a local review", r.status === 0 && json(r).dryRun === true, json(r));
cli(["focus", "end", "other.lib.pr-5"]);
const quiet = join(T, "quiet-review.mjs");
writeFileSync(quiet, 'console.log(JSON.stringify({ findings: [] }));\n');
writeConfig({ review: { local: [{ kind: "cli", argv: [process.execPath, quiet] }] } });
r = cli(["local-review", "pass", "other.lib.pr-5", "--base", B, "--head", C, "--worktree", wd.worktree, "--job", "drive-1"]);
check("a CLI reviewer runs on the own PR's commit and finds nothing", r.status === 0 && json(r).findings === 0 && json(r).cli[0].status === "done", json(r));
check("gary own-pr push asks for the local review of its HEAD", cli(["local-review", "check", "other.lib.pr-5", "--head", C, "--base", B]).status === 0);
r = pushCmd();
check("the push puts the new commit on the PR's head branch", r.status === 0 && json(r).pushed === C && git(fork, "rev-parse", "fix-sha") === C && json(r).url === `https://github.com/other/lib/pull/5/commits/${C}`, json(r));
check("the maintainer's clone and worktree are still untouched", JSON.stringify(cloneState()) === JSON.stringify(before), [before, cloneState()]);
action("drive-1", { status: "done" });
check("a finished request pushes nothing more", pushCmd().status === 3);
r = cli(["own-pr", "cleanup", "other.lib.pr-5", "--worktree", wd.worktree]);
check("cleanup removes Gary's worktree and its ref from the clone", r.status === 0 && !existsSync(wd.worktree) && !git(CLONE, "worktree", "list").includes("own-pr") && !git(CLONE, "for-each-ref", "refs/gary").length, json(r));
check("cleanup refuses another path", cli(["own-pr", "cleanup", "other.lib.pr-5", "--worktree", USER_WT]).status === 3 && existsSync(USER_WT));
writeConfig({ checkoutRoots: [] });
r = cli(["own-pr", "locate", "other.lib.pr-5"]);
check("without a clone the work uses a fresh clone under the state directory", json(r).fresh === true && json(r).clone === join(STATE, "own-pr", "clones", "other-lib") && !existsSync(json(r).clone), json(r));
action("drive-2");
r = cli(["own-pr", "workdir", "other.lib.pr-5", "--request", "drive-2", "--sha", B]);
check("workdir clones the repo fresh when no root holds it", r.status === 0 && json(r).fresh === true && existsSync(join(STATE, "own-pr", "clones", "other-lib", ".git")) && git(json(r).worktree, "rev-parse", "HEAD") === B, json(r));
cli(["own-pr", "cleanup", "other.lib.pr-5", "--worktree", json(r).worktree]);
writeConfig();
action("drive-2", { status: "done" });
check("own-pr refuses an item that is no own PR", cli(["own-pr", "check", "other.lib.pr-6"]).status === 3);

// ---------- focus ----------

r = cli(["focus", "brief", "other.lib.pr-5", "--harness", "t3code", "--master", "m1"]);
const brief = json(r);
check("focus brief on the own PR names the clone and the worktree with its branch", r.status === 0 && brief.checkout === CLONE && brief.branchWorktree === USER_WT && brief.headRef === "fix-sha" && brief.worktree === null, brief);
r = cli(["focus", "brief", "other.lib.pr-5", "--harness", "t3code", "--master", "m1", "--worktree", "/tmp/w"]);
check("the briefing names Gary's worktree and the push command", /own-pr push other\.lib\.pr-5 --worktree \/tmp\/w/.test(json(r).briefing) && /Never check out, edit, commit or stash in any other checkout/.test(json(r).briefing) && !/push-check/.test(json(r).briefing), json(r).briefing);
r = cli(["focus", "brief", "other.lib.pr-6", "--harness", "t3code"]);
check("focus brief gives a PR of someone else a session that only reads", r.status === 0 && json(r).mode === "discuss" && json(r).checkout === CLONE && /Commit nothing, push nothing and open no PR/.test(json(r).briefing) && !/own-pr push/.test(json(r).briefing), json(r));
check("the own PR's brief names its mode", brief.mode === "own_pr");
check("focus workdir refuses the own PR", cli(["focus", "workdir", "other.lib.pr-5", "--request", "drive-1"]).status === 3);
git(seed, "push", "-q", "https://github.com/other/lib.git", `${B}:refs/pull/6/head`);
action("focus-6", { itemId: "other.lib.pr-6", action: "focus", params: {} });
const beforeRead = JSON.stringify(cloneState());
r = cli(["focus", "workdir", "other.lib.pr-6", "--request", "focus-6"]);
check("focus workdir adds a detached worktree of the PR's head for reading", r.status === 0 && json(r).worktree === join(STATE, "own-pr", "worktrees", "other.lib.pr-6") && git(json(r).worktree, "rev-parse", "HEAD") === B && JSON.stringify(cloneState()) === beforeRead, json(r));
r = cli(["focus", "brief", "other.lib.pr-6", "--harness", "t3code", "--worktree", json(r).worktree]);
check("the discuss briefing names Gary's worktree", json(r).briefing.includes(join(STATE, "own-pr", "worktrees", "other.lib.pr-6")) && /Do not run code from it/.test(json(r).briefing), json(r).briefing);
action("focus-6", { itemId: "other.lib.pr-6", action: "focus", params: {}, status: "done" });

// ---------- take-over in a repo of the maintainer's ----------

const tf = (pr, repo, paths = ["src/a.js"], complete = true) => takeOverFacts(takeNode(pr, repo), paths, { me: ME, complete });
check("a fork PR in the maintainer's own repo with edits allowed can be taken over", JSON.stringify(tf()) === JSON.stringify({ owns: true, headRepo: "alice/tool", headRef: "feature", pushable: true, filesChecked: true, sensitiveFiles: [], sensitiveFileCount: 0 }), tf());
check("an organization repo counts only with admin rights", tf({}, { owner: { __typename: "Organization", login: "acme" }, nameWithOwner: "acme/tool" }).owns === true && tf({}, { owner: { __typename: "Organization", login: "acme" }, nameWithOwner: "acme/tool", viewerPermission: "WRITE" }).notOwned === "your login is no admin of acme/tool");
check("a repo of another user is not the maintainer's", tf({}, { owner: { __typename: "User", login: "bob" }, nameWithOwner: "bob/tool" }).notOwned === "bob/tool belongs to bob");
check("a fork without edits by maintainers is not pushable, a branch in the repo is", /alice does not allow edits by maintainers on alice\/tool/.test(tf({ maintainerCanModify: false }).notPushable) && tf({ maintainerCanModify: false, isCrossRepository: false, headRepository: { nameWithOwner: "octocat/tool" } }).pushable === true);
const sens = tf({}, {}, ["src/a.js", ".github/workflows/ci.yml", "docs/CLAUDE.md", "pkg/.claude/settings.json", ".husky/pre-commit", "AGENTS.md"]);
check("agent instructions, workflows and hooks are sensitive in any case and folder", sens.sensitiveFileCount === 5 && !sens.sensitiveFiles.includes("src/a.js") && tf({}, {}, ["Docs/Claude.md"]).sensitiveFileCount === 1, sens);
const tEntry = (t = tf(), extra = {}) => ({ author: "alice", githubState: "open", takeOver: t, ...extra });
const tItem = { kind: "pr", number: 7, repo: "octocat/tool", author: "alice" };
check("takeOverRefusalFor lets an open PR of someone else in the maintainer's repo through", takeOverRefusalFor(tItem, tEntry(), ME) === null);
check("takeOverRefusalFor refuses the maintainer's own PR, a closed PR and a PR outside their repos", /your own PR/.test(takeOverRefusalFor({ ...tItem, author: ME }, tEntry(), ME)) && /your own PR/.test(takeOverRefusalFor(tItem, tEntry(tf(), { author: ME }), ME))
	&& /is merged/.test(takeOverRefusalFor(tItem, tEntry(tf(), { githubState: "merged" }), ME)) && /only in repos you own: octocat\/tool is none of them/.test(takeOverRefusalFor(tItem, tEntry(null), ME)) && /bob\/tool belongs to bob/.test(takeOverRefusalFor(tItem, tEntry(tf({}, { owner: { __typename: "User", login: "bob" }, nameWithOwner: "bob/tool" })), ME)));
check("takeOverRefusalFor refuses a fork without edits, sensitive files and an incomplete file list", /does not allow edits/.test(takeOverRefusalFor(tItem, tEntry(tf({ maintainerCanModify: false })), ME)) && /must not work with: \.github\/workflows\/ci\.yml\. Gary runs no agent/.test(takeOverRefusalFor(tItem, tEntry(tf({}, {}, [".github/workflows/ci.yml"])), ME))
	&& /could not read every changed file/.test(takeOverRefusalFor(tItem, tEntry(tf({}, {}, ["src/a.js"], false)), ME)) && /Only a PR/.test(takeOverRefusalFor({ ...tItem, kind: "issue" }, tEntry(), ME)) && /no snapshot/.test(takeOverRefusalFor(tItem, undefined, ME)));
const manyFiles = Array.from({ length: 250 }, (_, i) => `src/f${i}.js`).concat(".github/workflows/ci.yml");
const pagedGraphql = (total) => async (_q, v) => {
	const from = v.after ? Number(v.after) : 0;
	const nodes = manyFiles.slice(from, from + 100).map((path) => ({ path }));
	const { files, ...pr } = takeNode().pullRequest;
	return { repository: { ...takeNode(), pullRequest: { ...pr, files: { totalCount: total, pageInfo: { hasNextPage: from + 100 < manyFiles.length, endCursor: String(from + 100) }, nodes } } } };
};
const paged = await readTakeOver(pagedGraphql(manyFiles.length), { repo: "octocat/tool", number: 7, me: ME });
check("readTakeOver reads every page of the changed files and finds a sensitive file on the last one", paged.facts.filesChecked === true && paged.facts.sensitiveFiles.join() === ".github/workflows/ci.yml" && paged.node.number === 7, paged.facts);
check("a total above the files read leaves the list unchecked", (await readTakeOver(pagedGraphql(5000), { repo: "octocat/tool", number: 7, me: ME })).facts.filesChecked === false);
check("the snapshot carries the take-over facts of a PR in the maintainer's repo", committed["octocat.tool.pr-7"]?.takeOver?.owns === true && committed["octocat.tool.pr-7"].takeOver.pushable === true && committed["octocat.tool.pr-7"].takeOver.headRepo === "alice/tool", committed["octocat.tool.pr-7"]);
check("a PR in a repo without admin rights carries no take-over facts, and the own PR none either", !committed["other.lib.pr-6"]?.takeOver && !committed["other.lib.pr-5"]?.takeOver);

const toolBase = { repo: "octocat/tool", kind: "pr", number: 7, title: "PR 7", url: "https://github.com/octocat/tool/pull/7", author: "alice", authorType: "contributor", category: "unblock", state: "The review found two problems.", reviewDepth: "quick", effortMinutes: 5, priority: 1 };
const takeRoute = { id: "r1", type: "take_over", as: "agent", title: "Take over: fix the two findings", recommended: true, text: "Handle a missing config file. Rename b to count." };
const tOpts = { ...opts, repos: ["octocat/tool", "other/lib"], entry: committed["octocat.tool.pr-7"] };
const tCodes = (doc, o = tOpts) => validateItem("octocat.tool.pr-7", doc, o).errors.map((e) => e.code);
check("a take-over passes on someone else's PR in the maintainer's repo", tCodes(withRoutes(toolBase, takeRoute)).length === 0, validateItem("octocat.tool.pr-7", withRoutes(toolBase, takeRoute), tOpts).errors);
check("a take-over is refused outside the maintainer's repos and on the own PR", tCodes(withRoutes({ ...toolBase, repo: "other/lib", number: 6, url: "https://github.com/other/lib/pull/6" }, takeRoute), { ...tOpts, entry: committed["other.lib.pr-6"] }).includes("contribution-take-over")
	&& tCodes(withRoutes({ ...base }, takeRoute), { ...opts, entry: committed["other.lib.pr-5"] }).includes("contribution-take-over"));
check("a take-over is refused when the snapshot found sensitive files", tCodes(withRoutes(toolBase, takeRoute), { ...tOpts, entry: { ...tOpts.entry, takeOver: { ...tOpts.entry.takeOver, sensitiveFiles: ["AGENTS.md"], sensitiveFileCount: 1 } } }).includes("contribution-take-over"));
check("a take-over pushes as the agent, with a text, and never as a replacement PR or an API edit", tCodes(withRoutes(toolBase, { ...takeRoute, as: "me" })).includes("contribution-as") && tCodes(withRoutes(toolBase, { ...takeRoute, text: " " })).includes("contribution-take-over")
	&& tCodes(withRoutes(toolBase, { ...takeRoute, params: { mode: "replace" }, callout: "x" })).includes("contribution-take-over") && tCodes(withRoutes(toolBase, { ...takeRoute, as: "bot", params: { via: "api", edits: [], message: "x" } })).includes("contribution-take-over")
	&& tCodes(withRoutes(toolBase, { ...takeRoute, params: { mode: "push" } })).length === 0);
const approve = { id: "r1", type: "review", as: "me", title: "Approve: after the take-over", recommended: true, text: "Thanks! I pushed the two fixes.", params: { event: "approve" } };
const afterPush = { ...toolBase, reviewedSha: "d".repeat(40), pushed: { action: "take_over", sha: "d".repeat(40), at: new Date().toISOString() } };
check("pushed after a take-over passes with a route that decides the PR", tCodes(withRoutes(afterPush, approve, { ...takeRoute, id: "r2", recommended: false })).length === 0, validateItem("octocat.tool.pr-7", withRoutes(afterPush, approve), tOpts).errors);
check("pushed needs a deciding route, names a take-over only, and takenOver stays refused", tCodes(withRoutes(afterPush, takeRoute)).includes("pushed-decision") && tCodes(withRoutes({ ...afterPush, pushed: { ...afterPush.pushed, action: "drive" } }, approve)).includes("contribution-pushed")
	&& tCodes(withRoutes({ ...afterPush, takenOver: true }, approve)).includes("contribution-takenOver"));
writeFileSync(itemFile, JSON.stringify(withRoutes(toolBase, takeRoute)));
r = cli(["put", "items", "octocat.tool.pr-7", itemFile]);
check("gary put writes the item with its take-over", r.status === 0, r.stdout + r.stderr);

r = cli(["own-pr", "locate", "octocat.tool.pr-7"]);
check("locate finds the maintainer's clone of the repo for a take-over", r.status === 0 && json(r).takeOver === true && json(r).clone === TOOL && json(r).headRepo === "alice/tool" && json(r).refused === null, json(r));
r = cli(["own-pr", "check", "octocat.tool.pr-7", "--sha", T1]);
check("check reads the take-over from GitHub now", r.status === 0 && json(r).takeOver === true && json(r).headRepo === "alice/tool" && json(r).headRef === "feature" && json(r).headSha === T1, json(r));
const takeAction = (id, extra = {}) => writeFileSync(join(BOARD, "actions", id + ".json"), JSON.stringify({ itemId: "octocat.tool.pr-7", action: "take_over", params: { mode: "push", ownRepo: true, headSha: T1, headRepo: "alice/tool", headRef: "feature" }, text: "x", status: "queued", createdAt: new Date().toISOString(), ...extra }));
takeAction("take-0", { params: { mode: "push" } });
takeAction("take-d", { action: "drive", params: { ownPr: true } });
takeAction("take-1");
const twd = (extra = [], envExtra = {}) => cli(["own-pr", "workdir", "octocat.tool.pr-7", "--sha", T1, ...extra], envExtra);
check("workdir for a take-over needs a take-over request in a repo of yours", /no take-over in a repo of yours/.test(json(twd(["--request", "take-0"])).refused) && /no take_over request/.test(json(twd(["--request", "take-d"])).refused));
cli(["focus", "start", "octocat.tool.pr-7", "--harness", "t3code", "--session", "s-tool"]);
r = twd(["--focus-session", "s-tool"]);
check("a focus session gets no worktree to push to someone else's PR", r.status === 3 && /never pushes to a PR of someone else/.test(json(r).refused), json(r));
r = twd(["--request", "take-1"]);
check("a take-over request waits while the PR is in focus", r.status === 3 && /in focus/.test(json(r).refused), json(r));
cli(["focus", "end", "octocat.tool.pr-7"]);
const refusedWith = (take, pattern) => {
	ghWith(ownNode(), take);
	const res = twd(["--request", "take-1"]);
	ghWith();
	return [res.status === 3 && pattern.test(json(res).refused ?? ""), json(res)];
};
check("workdir refuses a repo of someone else", ...refusedWith(takeNode({}, { owner: { __typename: "User", login: "bob" } }), /only in repos you own/));
check("workdir refuses when GitHub names the maintainer as the author", ...refusedWith(takeNode({ author: { login: ME } }), /your own PR/));
check("workdir refuses a closed PR", ...refusedWith(takeNode({ state: "CLOSED" }), /is closed/));
check("workdir refuses a fork that allows no edits by maintainers", ...refusedWith(takeNode({ maintainerCanModify: false }), /does not allow edits/));
check("workdir refuses a PR with sensitive files", ...refusedWith(takeNode({ files: ["src/a.js", ".claude/settings.json"] }), /must not work with: \.claude\/settings\.json/));
const FORK_ROOTS = join(T, "fork-repos");
mkdirSync(FORK_ROOTS);
git(FORK_ROOTS, "clone", "-q", "https://github.com/alice/tool.git", "tool");
const FORK_CLONE = join(FORK_ROOTS, "tool");
const forkBefore = [git(FORK_CLONE, "worktree", "list", "--porcelain"), git(FORK_CLONE, "for-each-ref")];
writeConfig({ checkoutRoots: [FORK_ROOTS] });
r = cli(["own-pr", "locate", "octocat.tool.pr-7"]);
check("locate for a take-over skips a clone of the contributor's fork and names no branch worktree", r.status === 0 && json(r).fresh === true && json(r).clone === join(STATE, "own-pr", "clones", "octocat-tool") && json(r).branchWorktree === null, json(r));
r = twd(["--request", "take-1"]);
check("workdir clones the base repo fresh for a take-over when no root holds it", r.status === 0 && json(r).fresh === true && json(r).clone === join(STATE, "own-pr", "clones", "octocat-tool") && git(json(r).worktree, "rev-parse", "HEAD") === T1
	&& git(json(r).clone, "remote", "get-url", "origin").endsWith("octocat/tool.git"), json(r));
check("the clone of the contributor's fork is untouched", JSON.stringify([git(FORK_CLONE, "worktree", "list", "--porcelain"), git(FORK_CLONE, "for-each-ref")]) === JSON.stringify(forkBefore));
cli(["own-pr", "cleanup", "octocat.tool.pr-7", "--worktree", json(r).worktree]);
writeConfig();
r = twd(["--request", "take-1"]);
const twdOut = json(r);
const TWT = twdOut.worktree;
check("workdir adds a detached worktree of the contributor's head from the maintainer's clone", r.status === 0 && TWT === join(STATE, "own-pr", "worktrees", "octocat.tool.pr-7") && twdOut.clone === TOOL && twdOut.headRepo === "alice/tool" && git(TWT, "rev-parse", "HEAD") === T1, twdOut);
check("the maintainer's clone of the repo is untouched", JSON.stringify(toolState()) === JSON.stringify(toolBefore), [toolBefore, toolState()]);

writeFileSync(join(TWT, "src", "a.js"), "export const a = 3;\n");
git(TWT, "commit", "-qam", "Fix a");
const TC1 = git(TWT, "rev-parse", "HEAD");
const fork2 = join(REMOTES, "alice/tool.git");
const tpush = (extra = [], envExtra = {}) => cli(["own-pr", "push", "octocat.tool.pr-7", "--worktree", TWT, "--sha", T1, ...extra], envExtra);
r = tpush(["--focus-session", "s-tool"]);
check("a focus session cannot push a take-over", r.status === 3 && /never pushes to a PR of someone else/.test(json(r).refused) && git(fork2, "rev-parse", "feature") === T1, json(r));
writeFileSync(join(STATE, "control.json"), JSON.stringify({ paused: true }));
r = tpush(["--request", "take-1"]);
check("a paused instance pushes no take-over, exit 4", r.status === 4 && git(fork2, "rev-parse", "feature") === T1, json(r));
writeFileSync(join(STATE, "control.json"), JSON.stringify({ paused: false }));
writeConfig({ review: undefined });
r = tpush(["--request", "take-1"]);
check("a take-over without a local review pushes nothing", r.status === 3 && /has no local review/.test(json(r).refused) && git(fork2, "rev-parse", "feature") === T1, json(r));
writeConfig({ review: { local: [{ kind: "cli", argv: [process.execPath, quiet] }] } });
r = cli(["local-review", "pass", "octocat.tool.pr-7", "--base", T1, "--head", TC1, "--worktree", TWT, "--job", "take-1"]);
check("the local review runs on the take-over's commit", r.status === 0 && json(r).findings === 0, json(r));
ghWith(ownNode(), takeNode({ files: ["src/a.js", ".github/workflows/release.yml"] }));
r = tpush(["--request", "take-1"]);
check("a sensitive file on GitHub now refuses the push", r.status === 3 && /must not work with/.test(json(r).refused) && git(fork2, "rev-parse", "feature") === T1, json(r));
ghWith(ownNode(), takeNode({ maintainerCanModify: false }));
r = tpush(["--request", "take-1"]);
check("a contributor who turned off edits by maintainers stops the push", r.status === 3 && /does not allow edits/.test(json(r).refused) && git(fork2, "rev-parse", "feature") === T1, json(r));
ghWith();
// The contributor pushes, but GitHub's head still names T1: only git can see that the push needs a force
git(tseed, "commit", "-q", "--allow-empty", "-m", "Contributor's next commit");
git(tseed, "push", "-q", "https://github.com/alice/tool.git", "HEAD:refs/heads/feature");
r = tpush(["--request", "take-1"]);
check("a branch that moved needs a force, and git refuses the push", r.status === 3 && /git refused the push/.test(json(r).refused) && git(fork2, "rev-parse", "feature") !== TC1, json(r));
git(tseed, "push", "-q", "--force", "https://github.com/alice/tool.git", `${T1}:refs/heads/feature`);
git(tseed, "reset", "-q", "--hard", T1);
git(TWT, "checkout", "-q", "--detach", TMAIN);
git(TWT, "commit", "-q", "--allow-empty", "-m", "Off the PR");
r = cli(["own-pr", "push", "octocat.tool.pr-7", "--worktree", TWT, "--sha", T1, "--request", "take-1"]);
check("a HEAD that does not build on the PR's head is refused, Gary never forces", r.status === 3 && /does not build on/.test(json(r).refused) && git(fork2, "rev-parse", "feature") === T1, json(r));
git(TWT, "checkout", "-q", "--detach", TC1);
r = tpush(["--request", "take-1", "--dry-run"]);
check("a dry run names the push to the contributor's fork and sends nothing", r.status === 0 && json(r).invocation.command.includes("https://github.com/alice/tool.git") && json(r).invocation.command.includes("HEAD:refs/heads/feature") && !json(r).invocation.command.some((a) => /force/.test(a)) && git(fork2, "rev-parse", "feature") === T1, json(r));
r = tpush(["--request", "take-1"]);
check("the take-over pushes the new commit to the contributor's branch", r.status === 0 && json(r).takeOver === true && json(r).pushed === TC1 && git(fork2, "rev-parse", "feature") === TC1 && json(r).url === `https://github.com/octocat/tool/pull/7/commits/${TC1}`, json(r));
check("the base repo got no branch and the maintainer's clone is still untouched", !git(join(REMOTES, "octocat/tool.git"), "branch", "--list").includes("feature") && JSON.stringify(toolState()) === JSON.stringify(toolBefore));
takeAction("take-1", { status: "done" });
check("a finished take-over request pushes nothing more", tpush(["--request", "take-1"]).status === 3);
r = cli(["own-pr", "cleanup", "octocat.tool.pr-7", "--worktree", TWT]);
check("cleanup removes the take-over's worktree and ref", r.status === 0 && !existsSync(TWT) && !git(TOOL, "for-each-ref", "refs/gary").length, json(r));

// A second take-over on the same PR, on the head the first one made
ghWith(ownNode(), takeNode({ headRefOid: TC1 }));
git(tseed, "fetch", "-q", "https://github.com/alice/tool.git", "feature");
git(tseed, "push", "-q", "--force", "https://github.com/octocat/tool.git", `${TC1}:refs/pull/7/head`);
takeAction("take-2", { params: { mode: "push", ownRepo: true, headSha: TC1 } });
r = cli(["own-pr", "workdir", "octocat.tool.pr-7", "--request", "take-2", "--sha", TC1]);
check("a second take-over gets a new worktree on the new head", r.status === 0 && git(json(r).worktree, "rev-parse", "HEAD") === TC1, json(r));
writeFileSync(join(TWT, "src", "a.js"), "export const a = 4;\n");
git(TWT, "commit", "-qam", "Fix a again");
const TC2 = git(TWT, "rev-parse", "HEAD");
cli(["local-review", "pass", "octocat.tool.pr-7", "--base", TC1, "--head", TC2, "--worktree", TWT, "--job", "take-2"]);
r = cli(["own-pr", "push", "octocat.tool.pr-7", "--worktree", TWT, "--sha", TC1, "--request", "take-2"]);
check("the second take-over pushes too", r.status === 0 && git(fork2, "rev-parse", "feature") === TC2, json(r));
takeAction("take-2", { status: "done", params: { mode: "push", ownRepo: true, headSha: TC1 } });
cli(["own-pr", "cleanup", "octocat.tool.pr-7", "--worktree", TWT]);
takeAction("take-0", { params: { mode: "push" }, status: "failed" });
takeAction("take-d", { action: "drive", params: { ownPr: true }, status: "failed" });
writeConfig();
ghWith();

// ---------- the server ----------

const walkthrough = { why: "a stays 1.", what: "Bumps a.", how: [{ text: "Bump a", path: "src/a.js" }] };
const pendingRoute = { id: "r2", type: "review", as: "me", title: "Request changes: one comment", text: "Please also handle the missing file.", params: { pending: true, event: "request_changes", comments: [], bodies: { request_changes: "Please also handle the missing file." } } };
const toolItem = (extra = {}) => ({ ...withRoutes(toolBase, takeRoute, pendingRoute), reviewDepth: "full", reviewedSha: T1, walkthrough, ...extra });
writeFileSync(join(BOARD, "items", "octocat.tool.pr-7.json"), JSON.stringify(toolItem()));
const pr6 = JSON.parse(readFileSync(join(BOARD, "items", "other.lib.pr-6.json"), "utf8"));
writeFileSync(join(BOARD, "items", "other.lib.pr-6.json"), JSON.stringify({ ...pr6, routes: [...pr6.routes, { ...takeRoute, id: "r2", recommended: false }] }));

const child = spawn(process.execPath, [join(ROOT, "server", "server.mjs"), "--port", String(PORT)], { env: { ...env, FAKE_GH_CONTRIBUTIONS: ghData }, stdio: ["ignore", "ignore", "pipe"] });
process.on("exit", () => child.kill("SIGTERM"));
let stderr = "";
child.stderr.on("data", (d) => (stderr += d));
for (let i = 0; i < 50 && !stderr.includes(" on http://127.0.0.1:"); i++) await new Promise((res) => setTimeout(res, 100));
const TOKEN = readFileSync(join(root, "state", "server-token"), "utf8").trim();
async function api(path, body) {
	const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { method: body ? "POST" : "GET", headers: { "X-Board-Token": TOKEN, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
	return { status: res.status, data: await res.json() };
}
const queued = () => readdirSync(join(BOARD, "actions")).map((n) => JSON.parse(readFileSync(join(BOARD, "actions", n), "utf8"))).filter((a) => a.status === "queued");
try {
	const served = Object.fromEntries((await api("/api/state")).data.items.filter((i) => i.instance === "mine").map((i) => [i.id, i]));
	const ownItem = served["other.lib.pr-5"];
	check("the own PR is served as eligible, with its drive as an agent route", ownItem?.ownPr?.eligible === true && ownItem.routes[0].actor === "agent" && ownItem.routes[0].ownPr === true, ownItem?.routes);
	check("a drive stored on someone else's PR is served unavailable", served["other.lib.pr-6"]?.routes[0].actor === "unavailable" && served["other.lib.pr-6"].ownPr === undefined, served["other.lib.pr-6"]?.routes);
	const click = (id, routeId = "r1", extra = {}) => api("/api/action", { instance: "mine", action: served[id].routes.find((x) => x.id === routeId).type, itemId: id, routeId, draftHash: served[id].routes.find((x) => x.id === routeId).draftHash, ...extra });
	check("the reply card stays a prefill", (await click("other.lib.pr-5", "r2")).data.readOnly === true);
	let res = await click("other.lib.pr-6");
	check("a drive on someone else's PR is refused", res.data.ok === false && /not your PR/.test(res.data.result) && !queued().some((a) => a.itemId === "other.lib.pr-6"), res.data);
	res = await click("other.lib.pr-5", "r1", { text: "Check the SHA-256 before unpacking. Fail on a mismatch." });
	const doc = queued().find((a) => a.action === "drive" && a.itemId === "other.lib.pr-5");
	check("Drive queues one agent request with the head it saw", res.data.ok === true && res.data.queued === true && doc?.params?.ownPr === true && doc.params.headSha === B && doc.params.headRepo === "octocat/lib" && doc.params.headRef === "fix-sha" && /Fail on a mismatch/.test(doc.text), [res.data, doc]);
	res = await click("other.lib.pr-5");
	check("the same Drive does not queue twice", res.status === 409 && res.data.duplicate === true, res.data);
	res = await api("/api/action", { instance: "mine", action: "focus", itemId: "other.lib.pr-6" });
	check("Focus on someone else's PR queues a focus request too", res.data.ok === true && queued().some((a) => a.action === "focus" && a.itemId === "other.lib.pr-6"), res.data);
	res = await api("/api/action", { instance: "mine", action: "focus", itemId: "other.lib.pr-5" });
	check("Focus on the own PR queues a focus request", res.data.ok === true && queued().some((a) => a.action === "focus" && a.itemId === "other.lib.pr-5"), res.data);

	// A take-over in a repo of the maintainer's
	const toolServed = served["octocat.tool.pr-7"];
	check("someone else's PR in the maintainer's repo is served with its take-over as an agent route", toolServed?.takeOver?.eligible === true && toolServed.routes[0].actor === "agent" && toolServed.routes[0].ownRepo === true && toolServed.routes[0].type === "take_over" && toolServed.ownPr === undefined, toolServed?.routes);
	check("a take-over stored outside the maintainer's repos is served unavailable, with the reason", served["other.lib.pr-6"].routes[1].actor === "unavailable" && /only in repos you own/.test(served["other.lib.pr-6"].takeOver?.reason), served["other.lib.pr-6"]);
	res = await click("other.lib.pr-6", "r2");
	check("the take-over click is refused outside the maintainer's repos", res.data.ok === false && res.data.readOnly === true && /only in repos you own/.test(res.data.result) && !queued().some((a) => a.action === "take_over"), res.data);
	ghWith(ownNode(), takeNode({ maintainerCanModify: false }));
	res = await click("octocat.tool.pr-7");
	check("the click reads GitHub again and refuses what the snapshot still allowed", res.data.ok === false && /does not allow edits/.test(res.data.result) && !queued().some((a) => a.action === "take_over"), res.data);
	ghWith();
	cli(["focus", "start", "octocat.tool.pr-7", "--harness", "t3code", "--session", "s-tool"]);
	res = await click("octocat.tool.pr-7");
	check("a take-over waits while the PR is in focus", res.status === 409 && res.data.focus === true, res.data);
	cli(["focus", "end", "octocat.tool.pr-7"]);
	res = await click("octocat.tool.pr-7", "r1", { input: { decisions: [] } });
	check("a take-over here takes no thread decisions", res.data.ok === false && /input of a take-over/.test(res.data.result), res.data);
	res = await click("octocat.tool.pr-7", "r1", { text: "Handle a missing config file." });
	const takeDoc = queued().find((a) => a.action === "take_over" && a.itemId === "octocat.tool.pr-7");
	check("Take over queues one agent request with the head GitHub has now", res.data.ok === true && res.data.queued === true && /alice's branch under your login/.test(res.data.result) && takeDoc?.params?.ownRepo === true && takeDoc.params.mode === "push" && takeDoc.params.headSha === T1 && takeDoc.params.headRepo === "alice/tool" && takeDoc.params.headRef === "feature" && takeDoc.text === "Handle a missing config file.", [res.data, takeDoc]);
	res = await click("octocat.tool.pr-7");
	check("the same take-over does not queue twice", res.status === 409 && res.data.duplicate === true, res.data);
	res = await api("/api/action", { instance: "mine", action: "pending_review", itemId: "octocat.tool.pr-7", routeId: "r2", draftHash: toolServed.routes[1].draftHash, text: "x", input: { commentIds: [] } });
	check("the pending review waits while the take-over pushes", res.status === 409 && res.data.working === true, res.data);
	writeFileSync(join(BOARD, "items", "octocat.tool.pr-7.json"), JSON.stringify(toolItem({ reviewedAt: new Date().toISOString() })));
	const freshHash = async () => Object.fromEntries((await api("/api/state")).data.items.map((i) => [i.id, i]))["octocat.tool.pr-7"].routes[0].draftHash;
	res = await api("/api/action", { instance: "mine", action: "take_over", itemId: "octocat.tool.pr-7", routeId: "r1", draftHash: await freshHash() });
	check("a new take-over waits while the first one runs", res.status === 409 && res.data.working === true, res.data);
	writeFileSync(join(BOARD, "actions", `${readdirSync(join(BOARD, "actions")).find((n) => n.endsWith(".json") && JSON.parse(readFileSync(join(BOARD, "actions", n), "utf8")).action === "take_over" && JSON.parse(readFileSync(join(BOARD, "actions", n), "utf8")).status === "queued")}`), JSON.stringify({ ...takeDoc, status: "done", finishedAt: new Date().toISOString() }));
	res = await api("/api/action", { instance: "mine", action: "take_over", itemId: "octocat.tool.pr-7", routeId: "r1", draftHash: await freshHash() });
	check("a second take-over on the same PR queues after the first one finished", res.data.ok === true && queued().filter((a) => a.action === "take_over").length === 1, res.data);
	const pageWrite = await api("/api/db", { instance: "mine", op: "set", path: "actions/octocat.tool.pr-7-9", data: { itemId: "octocat.tool.pr-7", action: "take_over", status: "queued", createdAt: new Date().toISOString() } });
	check("a page write of a take-over request is refused", pageWrite.status === 409 && pageWrite.data.readOnly === true, pageWrite);
} finally {
	child.kill("SIGTERM");
}

// A dry-run server answers a Drive with the push it would run and queues nothing
for (const n of readdirSync(join(BOARD, "actions"))) if (/drive|focus|take_over/.test(readFileSync(join(BOARD, "actions", n), "utf8"))) writeFileSync(join(BOARD, "actions", n), JSON.stringify({ ...JSON.parse(readFileSync(join(BOARD, "actions", n), "utf8")), status: "done" }));
writeFileSync(itemFile, JSON.stringify(withRoutes({ ...base, state: "Bob asked again.", reviewedAt: new Date().toISOString() }, drive)));
cli(["put", "items", "other.lib.pr-5", itemFile]);
const PORT2 = await freePort();
writeFileSync(join(root, "config.json"), JSON.stringify({ port: PORT2 }));
const dry = spawn(process.execPath, [join(ROOT, "server", "server.mjs"), "--dry-run", "--port", String(PORT2)], { env: { ...env, FAKE_GH_CONTRIBUTIONS: ghData }, stdio: ["ignore", "ignore", "pipe"] });
process.on("exit", () => dry.kill("SIGTERM"));
let dryErr = "";
dry.stderr.on("data", (d) => (dryErr += d));
for (let i = 0; i < 50 && !dryErr.includes(" on http://127.0.0.1:"); i++) await new Promise((res) => setTimeout(res, 100));
try {
	const res2 = await fetch(`http://127.0.0.1:${PORT2}/api/state`, { headers: { "X-Board-Token": TOKEN } });
	const route = (await res2.json()).items.find((i) => i.id === "other.lib.pr-5").routes[0];
	const before2 = queued().length;
	const res = await (await fetch(`http://127.0.0.1:${PORT2}/api/action`, { method: "POST", headers: { "X-Board-Token": TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ instance: "mine", action: "drive", itemId: "other.lib.pr-5", routeId: "r1", draftHash: route.draftHash }) })).json();
	check("a dry run answers a Drive with the push and queues nothing", res.ok === true && res.result?.dryRun === true && queued().length === before2, res);
	writeFileSync(join(BOARD, "items", "octocat.tool.pr-7.json"), JSON.stringify(toolItem({ reviewedAt: new Date(Date.now() + 1000).toISOString() })));
	const toolRoute = (await (await fetch(`http://127.0.0.1:${PORT2}/api/state`, { headers: { "X-Board-Token": TOKEN } })).json()).items.find((i) => i.id === "octocat.tool.pr-7").routes[0];
	const dryTake = await (await fetch(`http://127.0.0.1:${PORT2}/api/action`, { method: "POST", headers: { "X-Board-Token": TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ instance: "mine", action: "take_over", itemId: "octocat.tool.pr-7", routeId: "r1", draftHash: toolRoute.draftHash }) })).json();
	check("a dry run answers a take-over with the push to the contributor's fork and queues nothing", dryTake.ok === true && dryTake.result?.dryRun === true && dryTake.result.invocations[0].command.includes("https://github.com/alice/tool.git") && queued().length === before2, dryTake);
} finally {
	dry.kill("SIGTERM");
	removeDir(T);
}
// ---------- clones one level below a root ----------
{
	const nested = join(T, "nested");
	const clone = (dir, repo) => {
		mkdirSync(dir, { recursive: true });
		spawnSync("git", ["init", "-q", dir]);
		spawnSync("git", ["-C", dir, "remote", "add", "upstream", `git@github.com:${repo}.git`]);
	};
	clone(join(nested, "core", "dev"), "acme/core");
	clone(join(nested, "flat"), "acme/flat");
	clone(join(nested, "flat", "inner"), "acme/inner");
	clone(join(nested, ".hidden", "x"), "acme/hidden");
	clone(join(nested, "a", "b", "c"), "acme/deep");
	check("a clone in a folder of checkouts is found", (await findClone([nested], ["acme/core"]))?.path === join(nested, "core", "dev"));
	check("a direct child is still found", (await findClone([nested], ["acme/flat"]))?.path === join(nested, "flat"));
	check("the search does not look inside a checkout, a hidden folder or two levels down", (await findClone([nested], ["acme/inner"])) === null && (await findClone([nested], ["acme/hidden"])) === null && (await findClone([nested], ["acme/deep"])) === null);
}

done();
