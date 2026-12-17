// The facts the snapshot computes per entry: the timeline, who we wait on, and the PR, issue and discussion facts.
// Unit checks on scripts/lib/facts.mjs, then `gary item` and `gary snapshot` against the fake gh.
import { validateItem } from "../scripts/lib/validate-item.mjs";
import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BOT, ME, prNodes } from "./fixtures/github.mjs";
import { GARY, PROFILE, makeHome, removeDir, runner, tempDir } from "./lib.mjs";

const t = runner("facts");
const T = tempDir();
const profile = join(T, "profile");
cpSync(PROFILE, profile, { recursive: true });
const pfile = join(profile, "profile.json");
const AUTOMATED = [{ name: "logfile feedback", pattern: "<!-- LOGFILE_COMMENT_TAG -->", origin: "a workflow" }, { name: "beep", pattern: "^\\*\\*Beep, boop! 🤖\\*\\*" }];
writeFileSync(pfile, JSON.stringify({ ...JSON.parse(readFileSync(pfile, "utf8")), automatedComments: AUTOMATED }));
const { root, env } = makeHome(T, { profile });
process.env.GARY_HOME = root;
const f = await import("../scripts/lib/facts.mjs");

// Unit checks
const user = (login) => ({ login, __typename: "User" });
const ctx = { us: [ME, BOT], patterns: AUTOMATED };
const at = (h) => new Date(Date.UTC(2026, 10, 17, h)).toISOString();
const ev = (h, login, kind = "comment", body = "text") => ({ at: at(h), author: user(login), body, kind });
const NOW = Date.UTC(2026, 10, 20, 12);

let tl = f.buildTimeline([ev(0, "hubot", "opened"), ev(1, ME)], ctx).timeline;
let s = f.speakerFacts(tl, NOW);
t.check("after our comment we wait on them", s.waitingOn === "them" && s.lastSpeaker === "us" && s.lastUsAt === at(1) && s.lastThemAt === at(0) && s.waitingDays === 3, s);
tl = f.buildTimeline([ev(0, "hubot", "opened"), ev(1, ME), ev(2, "hubot", "reply")], ctx).timeline;
s = f.speakerFacts(tl, NOW);
t.check("a reply after our comment flips waitingOn to us", s.waitingOn === "us" && s.lastSpeaker === "them" && s.lastThemAt === at(2), s);
tl = f.buildTimeline([ev(0, "hubot", "opened"), ev(2, BOT, "comment", "<!-- LOGFILE_COMMENT_TAG -->\nThanks"), ev(1, ME)], ctx).timeline;
s = f.speakerFacts(tl, NOW);
t.check("the timeline is sorted by time", JSON.stringify(tl.map((e) => e.at)) === JSON.stringify([at(0), at(1), at(2)]), tl);
t.check("an automated comment is marked and ignored for lastSpeaker", tl[2].side === "automated" && s.lastSpeaker === "us" && s.waitingOn === "them", { tl, s });
tl = f.buildTimeline([ev(0, ME, "opened"), ev(1, "hubot", "comment", "  **Beep, boop! 🤖** Here is what the docs say")], ctx).timeline;
t.check("a pattern anchored with ^ matches the start of the body only", tl[1].side === "automated" && f.buildTimeline([ev(1, "hubot", "comment", "Quote: **Beep, boop! 🤖**")], ctx).timeline[0].side === "them");
t.check("a bot without a pattern is a bot, not a person", f.buildTimeline([{ ...ev(1, "renovate"), author: { login: "renovate", __typename: "Bot" } }, ev(2, "dependabot[bot]")], ctx).timeline.every((e) => e.side === "bot"));
s = f.speakerFacts(f.buildTimeline([{ ...ev(1, "renovate", "opened"), author: { login: "renovate", __typename: "Bot" } }], ctx).timeline, NOW);
t.check("bots alone leave nobody to wait on", s.waitingOn === "nobody" && s.lastSpeaker === "bot" && s.waitingDays === 0, s);
t.check("an empty timeline waits on nobody", f.speakerFacts([], NOW).waitingOn === "nobody" && f.speakerFacts([], NOW).lastSpeaker === null);
const many = Array.from({ length: 250 }, (_, i) => ({ at: new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString(), author: user("hubot"), body: "", kind: "comment" }));
const big = f.buildTimeline(many, ctx);
t.check("the timeline keeps the newest 200 events and says it is truncated", big.timeline.length === 200 && big.timelineTruncated === true && big.timeline.at(-1).at === many.at(-1).at);
t.check("a timeline with every event is not truncated", f.buildTimeline(many.slice(0, 10), ctx).timelineTruncated === false);
t.check("the text an automated pattern sees is capped", !f.isAutomated("x".repeat(30000) + "<!-- LOGFILE_COMMENT_TAG -->", AUTOMATED) && f.isAutomated("<!-- LOGFILE_COMMENT_TAG -->" + "x".repeat(30000), AUTOMATED));

const withUrls = f.buildTimeline([{ ...ev(0, "hubot", "opened"), url: "u0" }, { ...ev(2, BOT, "comment", "<!-- LOGFILE_COMMENT_TAG -->"), url: "u2" }, { ...ev(1, ME), url: "u1" }], ctx);
t.check("lastEventUrl is the newest event's url, automated ones included", withUrls.lastEventUrl === "u2" && withUrls.timeline.every((e) => e.url === undefined), withUrls);
t.check("lastEventUrl is null with only the opening post", f.buildTimeline([{ ...ev(0, "hubot", "opened"), url: "u0" }], ctx).lastEventUrl === null);

const node = (over) => ({ headRefName: "fix-x", allCommits: { nodes: [{ commit: { message: "x", author: { name: "Jane", user: { login: "jane" } }, committer: { name: "Jane", user: { login: "jane" } } } }] }, ...over });
const commitBy = (name, login, message = "x") => ({ allCommits: { nodes: [{ commit: { message, author: { name, user: login ? { login } : null }, committer: { name: "GitHub", user: null } } }] } });
const takenOver = { author: { login: "jane" }, headRefName: "fix-x", allCommits: { nodes: [node().allCommits.nodes[0], commitBy("Widgets Bot", BOT).allCommits.nodes[0]] } };
const own = f.aiFacts(takenOver, { logins: [BOT], names: [], own: BOT });
t.check("our own commit on a contributor's PR does not make it AI-written", own.aiAuthored === false && own.ourCommits === 1 && own.aiSignals.length === 0, own);
t.check("the bot's own PR stays AI or bot authored", f.aiFacts({ ...takenOver, author: { login: BOT } }, { logins: [BOT], names: [], own: BOT }).aiAuthored === true);
t.check("another agent's commit next to ours still counts", f.aiFacts({ ...takenOver, allCommits: { nodes: [...takenOver.allCommits.nodes, commitBy("Copilot", "Copilot").allCommits.nodes[0]] } }, { logins: [BOT], names: [], own: BOT }).aiAuthored === true);
t.check("a human PR has no AI signals", f.aiFacts(node(), { logins: [BOT], names: [] }).aiAuthored === false);
t.check("the configured bot and botLogins count", f.aiFacts(node(commitBy("Widgets Bot", BOT)), { logins: [BOT], names: [] }).aiSignals[0] === `commit author ${BOT}`);
t.check("copilot logins and copilot/ branches count", f.aiFacts(node(commitBy("Copilot", "Copilot")), {}).aiAuthored && f.aiFacts(node({ headRefName: "copilot/fix-1" }), {}).aiSignals.includes("branch copilot/fix-1"));
t.check("aiAuthors adds name patterns", f.aiFacts(node(commitBy("Devin AI", null)), { logins: [], names: ["devin"] }).aiSignals[0] === "commit author Devin AI" && !f.aiFacts(node(commitBy("Devin AI", null)), {}).aiAuthored);
t.check("a Claudette is not Claude", !f.aiFacts(node(commitBy("Claudette", "claudette")), {}).aiAuthored);
t.check("a co-author email can name the agent", f.aiFacts(node(commitBy("Jane", "jane", "x\n\nCo-authored-by: Someone <copilot@users.noreply.github.com>")), {}).aiSignals[0] === "co-author Someone");

const pr = { ci: "passing", mergeable: "MERGEABLE", files: ["package.json", "yarn.lock"], changedFileCount: 2, reviewSummary: [{ author: ME, state: "approved" }] };
let p = f.prFacts(pr);
t.check("a PR that changes only manifests and lock files is dependency-only and clean", p.dependencyOnly && p.isClean && p.ciGreen && JSON.stringify(p.approvedBy) === `["${ME}"]` && p.openThreadCount === 0 && !p.touchesSensitive, p);
t.check("a PR with a source file is not dependency-only", !f.prFacts({ ...pr, files: ["package.json", "src/index.ts"] }).dependencyOnly);
t.check("a PR whose file list is cut short is not dependency-only", !f.prFacts({ ...pr, changedFileCount: 80 }).dependencyOnly);
t.check("nested manifests and requirements files count", f.prFacts({ ...pr, files: ["packages/core/package.json", "docs/requirements-docs.txt", "go.sum"], changedFileCount: 3 }).dependencyOnly);
p = f.prFacts({ ...pr, openThreadCount: 2, reviewSummary: [{ author: "hubot", state: "changes_requested" }], sensitiveFiles: ["package.json"] });
t.check("open threads or requested changes make a PR unclean", !p.isClean && p.openThreadCount === 2 && JSON.stringify(p.changesRequestedBy) === '["hubot"]' && p.touchesSensitive, p);
t.check("a PR names the sensitive files it touches", JSON.stringify(p.sensitiveFiles) === '["package.json"]' && p.sensitiveFileCount === 1 && f.prFacts(pr).sensitiveFiles === undefined && f.prFacts(pr).sensitiveFileCount === undefined, p);
p = f.prFacts({ ...pr, sensitiveFiles: Array.from({ length: 8 }, (_, i) => `.github/workflows/w${i}.yml`) });
t.check("the fact lists at most five sensitive files and counts all", p.sensitiveFiles.length === 5 && p.sensitiveFiles[0] === ".github/workflows/w0.yml" && p.sensitiveFileCount === 8 && p.touchesSensitive, p);
t.check("a discussion's category is a fact", f.issueFacts({ category: "Feature Requests" }, []).category === "Feature Requests" && !("category" in f.issueFacts({}, [])));
t.check("red CI or a conflict make a PR unclean", !f.prFacts({ ...pr, ci: "failing" }).isClean && !f.prFacts({ ...pr, mergeable: "CONFLICTING" }).isClean);
const opened = f.buildTimeline([ev(0, ME, "opened")], ctx).timeline;
t.check("issue facts", JSON.stringify(f.issueFacts({ closingPrs: [{ state: "closed" }, { state: "open" }], isAnswered: true }, opened)) === '{"hasClosingPr":true,"isAnswered":true,"authorIsUs":true}' && f.issueFacts({ closingPrs: [{ state: "closed" }] }, []).hasClosingPr === false);

// Against the fake gh
const gary = (...args) => spawnSync(process.execPath, [GARY, ...args], { env, encoding: "utf8" });
const item = (...args) => {
	const r = gary("item", ...args);
	try {
		return JSON.parse(r.stdout);
	} catch {
		return { error: r.stdout + r.stderr };
	}
};

const dep = item("pr", "17");
t.check("gary item gives a dependency PR its facts", dep.facts?.dependencyOnly === true && dep.facts.isClean === true && dep.facts.ciGreen === true && dep.facts.waitingOn === "nobody" && dep.facts.timeline.length === 1 && dep.facts.timeline[0].side === "bot", dep.facts ?? dep);
t.check("a bot commit marks a PR as AI or bot authored", dep.facts?.aiAuthored === true && dep.facts.aiSignals.includes("commit author renovate[bot]") && dep.facts.changedFiles === 2 && dep.facts.changedLines === 2, dep.facts);
t.check("gary item takes the id of an item that is not on the board", item("pr-17").id === "pr-17", item("pr-17").error);
const ai = item("pr", "18");
t.check("a claude/ branch and a co-author trailer are AI signals", ai.facts?.aiAuthored === true && ai.facts.aiSignals.includes("branch claude/restore-timeout") && ai.facts.aiSignals.includes("co-author Claude") && ai.facts.aiSignals.length === 2, ai.facts?.aiSignals);
t.check("changedLines leaves out lock files", ai.facts?.changedLines === 120 && ai.facts.changedFiles === 3, ai.facts);
const pr12 = item("pr", "12");
t.check("a PR without AI signals is not AI authored", pr12.facts?.aiAuthored === false && JSON.stringify(pr12.facts.aiSignals) === "[]", pr12.facts);
const kinds = pr12.facts?.timeline.map((e) => e.kind) ?? [];
t.check("a PR timeline holds reviews and thread comments", kinds.includes("opened") && kinds.includes("comment") && kinds.includes("review") && kinds.includes("thread_comment"), pr12.facts);
t.check("the snapshot entry's facts name its sensitive files", Array.isArray(pr12.facts?.sensitiveFiles) && pr12.facts.sensitiveFiles.length > 0 && pr12.facts.sensitiveFiles.every((x) => pr12.sensitiveFiles.includes(x)) && pr12.facts.sensitiveFileCount === pr12.sensitiveFiles.length, pr12.facts);
t.check("PR facts come from the entry", pr12.facts?.touchesSensitive === true && pr12.facts.openThreadCount === 3 && pr12.facts.dependencyOnly === false && JSON.stringify(pr12.facts.approvedBy) === `["${ME}"]`, pr12.facts);
const issue = item("issue", "23");
t.check("the bot's log feedback does not count as our turn", issue.facts?.lastSpeaker === "them" && issue.facts.waitingOn === "us" && issue.facts.timeline.at(-1).side === "automated" && issue.facts.authorIsUs === false, issue.facts);
const escalatedBody = (by) => `### Discussed in https://github.com/acme/widgets/discussions/35\n\n<div type='discussions-op-text'>\n\n<sup>Originally posted by **${by}** December 16, 2026</sup>\n\nThe LED stays red</div>`;
const reporterWith = (author, body) => {
	const path = join(T, "reporter.json");
	writeFileSync(path, JSON.stringify({ "issue-23": { author: { login: author, __typename: "User" }, body } }));
	return JSON.parse(spawnSync(process.execPath, [GARY, "item", "issue", "23"], { env: { ...env, FAKE_GH_OVERRIDES: path }, encoding: "utf8" }).stdout).reportedBy;
};
t.check("an issue the bot or a maintainer created from a discussion names its reporter", reporterWith(BOT, escalatedBody("@hubot")) === "hubot" && reporterWith(ME, escalatedBody("hubot")) === "hubot");
t.check("no reporter for a maintainer's discussion, an outside author or a quote further down", reporterWith(BOT, escalatedBody(`@${ME}`)) === undefined && reporterWith("jane", escalatedBody("@hubot")) === undefined && reporterWith(BOT, `See below\n\n${escalatedBody("@hubot")}`) === undefined);
t.check("issue facts are there", issue.facts?.hasClosingPr === false && item("issue", "22").facts?.hasClosingPr === true);
t.check("lastEventUrl points at the newest comment, also an automated one", issue.facts?.lastEventUrl === "https://github.com/acme/widgets/issues/23#issuecomment-333", issue.facts?.lastEventUrl);
t.check("lastEventUrl of a PR can be a review", pr12.facts?.lastEventUrl === "https://github.com/acme/widgets/pull/12#pullrequestreview-2", pr12.facts?.lastEventUrl);
t.check("lastEventUrl is absent without comments", dep.facts && !("lastEventUrl" in dep.facts), dep.facts);
const disc = item("discussion", "35");
const replies = disc.facts?.timeline.filter((e) => e.kind === "reply") ?? [];
t.check("more replies than the inline page are fetched", replies.length === 3 && !disc.facts.timelineTruncated && disc.facts.waitingOn === "us", disc.facts ?? disc);
t.check("lastEventUrl of a discussion is the newest fetched reply", disc.facts?.lastEventUrl === "https://github.com/acme/widgets/discussions/35#discussioncomment-507", disc.facts?.lastEventUrl);
t.check("a discussion says whether answers are possible and chosen", disc.facts?.answerable === true && disc.facts.answerChosen === false && issue.facts.answerable === undefined, disc.facts);
t.check("discussion facts are there", disc.facts?.isAnswered === false && disc.facts.hasClosingPr === false);

const snap = gary("snapshot");
let out = {};
try {
	out = JSON.parse(snap.stdout);
} catch {
	out = { error: snap.stdout + snap.stderr };
}
t.check("the full snapshot carries lastEventUrl too", out.changed?.find((e) => e.id === "issue-23")?.facts.lastEventUrl === "https://github.com/acme/widgets/issues/23#issuecomment-333");
t.check("GitHub's merge state maps to the stored form", f.storedMergeable("MERGEABLE") === "mergeable" && f.storedMergeable("CONFLICTING") === "conflicting" && f.storedMergeable("UNKNOWN") === "unknown" && f.storedMergeable("conflicting") === "conflicting" && f.storedMergeable(undefined) === "unknown");
t.check("GitHub's review decision maps to the stored form", f.storedReviewDecision("APPROVED") === "approved" && f.storedReviewDecision("CHANGES_REQUESTED") === "changes_requested" && f.storedReviewDecision("REVIEW_REQUIRED") === "pending" && f.storedReviewDecision("pending") === "pending" && f.storedReviewDecision(null) === null);
t.check("a clean PR in the stored form is clean", f.prFacts({ ...pr, mergeable: "mergeable" }).isClean && !f.prFacts({ ...pr, mergeable: "conflicting" }).isClean);
const entry12 = out.changed?.find((e) => e.id === "pr-12");
const entry18 = out.changed?.find((e) => e.id === "pr-18");
t.check("snapshot entries carry mergeable and reviewDecision in the stored form", entry12?.mergeable === "mergeable" && entry12.reviewDecision === "approved" && entry18?.reviewDecision === null && pr12.mergeable === "mergeable" && pr12.reviewDecision === "approved", { entry12: entry12 && [entry12.mergeable, entry12.reviewDecision], entry18: entry18?.reviewDecision, item: [pr12.mergeable, pr12.reviewDecision] });
const decisionErrors = (reviewDecision) => validateItem("pr-12", { kind: "pr", reviewDecision }, { mode: "bot", profile: { repo: "acme/widgets" } }).errors.filter((e) => e.code === "reviewDecision");
t.check("an item may hold a null reviewDecision, copied from an entry of a repo that requires no review", decisionErrors(null).length === 0 && decisionErrors("pending").length === 0 && decisionErrors("review_required").length === 1);
t.check("every snapshot entry has facts", out.changed?.length > 0 && out.changed.every((e) => e.facts && Array.isArray(e.facts.timeline) && typeof e.facts.waitingOn === "string"), out);
t.check("the full snapshot fetches the missing replies too", out.changed?.find((e) => e.id === "disc-35")?.facts.timeline.filter((e) => e.kind === "reply").length === 3, out.changed?.find((e) => e.id === "disc-35"));
const pending = JSON.parse(readFileSync(join(root, "instances", "widgets", "state", "snapshot.pending.json"), "utf8"));
t.check("the staged snapshot keeps labels and assignees for every entry", Object.values(pending.items).every((e) => Array.isArray(e.labels) && Array.isArray(e.assignees)) && JSON.stringify(pending.items["pr-17"]?.assignees) === `["${ME}"]`, pending.items["pr-17"]);
const act12 = pending.items["pr-12"]?.activity;
t.check("the staged snapshot keeps the activity of a PR for the timeline", act12?.events.filter((e) => e.kind === "review").map((e) => e.state).join() === "approved,commented" && act12.openThreads.length === 3 && !act12.events.some((e) => e.kind === "thread_reply") && act12.ci.map((c) => c.state).join() === "passing", act12);
t.check("the work list leaves the activity out", out.changed?.every((e) => e.activity === undefined));

// Due dates come from GitHub only: a milestone's dueOn or a project date field named in dueDateFields
const ms = { title: "2026.12", dueOn: "2026-12-01T08:00:00Z" };
const project = (title, fields) => ({ nodes: [{ project: { title }, fieldValues: { nodes: [...fields.map(([name, date]) => ({ date, field: { name } })), {}] } }] });
t.check("a milestone's due date counts", JSON.stringify(f.dueFacts({ milestone: ms })) === JSON.stringify({ dueAt: "2026-12-01", dueSource: "milestone 2026.12" }));
t.check("a project date field counts, matched without case, and the earliest date wins", JSON.stringify(f.dueFacts({ milestone: ms, projectItems: project("Roadmap", [["target DATE", "2026-11-24"], ["Start date", "2026-11-01"]]) })) === JSON.stringify({ dueAt: "2026-11-24", dueSource: 'project "Roadmap" · target DATE' }));
t.check("a profile's own field names replace the defaults", f.dueFacts({ projectItems: project("Roadmap", [["Target date", "2026-11-24"]]) }, ["Ship by"]).dueAt === undefined && f.dueFacts({ projectItems: project("Roadmap", [["Ship by", "2026-11-25"]]) }, ["Ship by"]).dueAt === "2026-11-25");
t.check("text never sets a due date", f.dueFacts({ title: "Due 2026-11-21", body: "Deadline: 2026-11-21", milestone: null }).dueAt === undefined);

// Series: stacked PRs, sub-issues and the PRs that close them. Wording alone never makes one
const stackPr = (number, head, base, extra) => ({ number, title: "PR " + number, headRefName: head, baseRefName: base, isCrossRepository: false, ...extra });
let series = f.seriesOf([stackPr(40, "part-1", "main"), stackPr(41, "part-2", "part-1")]);
t.check("a stacked pair is a series in base order", JSON.stringify(series.get("pr-40")) === JSON.stringify({ id: "pr-40", title: "PR 40", position: 1, size: 2 }) && series.get("pr-41")?.position === 2 && series.get("pr-41").id === "pr-40", [...series]);
series = f.seriesOf([stackPr(60, "s1", "main"), stackPr(61, "s2", "s1"), stackPr(62, "s3", "s2", { isDraft: true }), stackPr(63, "s4", "s3", { mergeable: "CONFLICTING" })]);
t.check("a draft part counts in its series, and unready counts the PRs that cannot be merged yet", series.get("pr-61")?.size === 4 && series.get("pr-61").position === 2 && series.get("pr-61").unready === 2, series.get("pr-61"));
const stackItem = (recommendMerge) => ({ series: { id: "pr-60", title: "PR 60", position: 2, size: 4, unready: 2 }, routes: [{ id: "r1", type: recommendMerge ? "merge" : "review", recommended: true }, { id: "r2", type: recommendMerge ? "review" : "merge" }] });
const seriesErrors = (doc) => validateItem("pr-61", doc, { mode: "bot", profile: { repo: "acme/widgets" } }).errors.map((e) => e.code);
t.check("a part of an unready stack never recommends merge, but may offer it second", seriesErrors(stackItem(true)).includes("series-merge") && !seriesErrors(stackItem(false)).some((c) => c === "series-merge" || c === "series"), seriesErrors(stackItem(false)));
series = f.seriesOf([stackPr(42, "a", "main", { title: "Part 1 of 2" }), stackPr(43, "b", "main", { title: "Part 2 of 2, part of #42" })]);
t.check("an unrelated pair is no series, whatever the titles say", series.size === 0, [...series]);
series = f.seriesOf([stackPr(44, "x", "part-1", { isCrossRepository: true }), stackPr(45, "part-1", "main", { isCrossRepository: true })]);
t.check("a fork's branch name stacks nothing", series.size === 0, [...series]);
series = f.seriesOf([stackPr(46, "fix", "main", { closingIssuesReferences: { nodes: [{ number: 51 }] } }), stackPr(47, "other", "main", { closingIssuesReferences: { nodes: [{ number: 60 }] } })], [{ number: 50, title: "Feature" }, { number: 51, parent: { number: 50 } }, { number: 52, parent: { number: 50 } }, { number: 60 }]);
t.check("sub-issues follow their parent, and a PR that closes one joins the series", ["issue-50", "issue-51", "issue-52", "pr-46"].every((id) => series.get(id)?.id === "issue-50" && series.get(id).size === 4) && series.get("issue-50").position === 1 && series.get("pr-46").position > series.get("issue-51").position && !series.has("pr-47") && !series.has("issue-60"), [...series]);

const overrides = join(T, "overrides.json");
writeFileSync(overrides, JSON.stringify({
	"pr-12": { projectItems: project("Roadmap", [["Target date", "2026-11-24"]]) },
	"issue-23": { milestone: ms },
	"issue-22": { body: "Please fix this by 2026-11-21, the deadline for the release." },
	"pr-25": { baseRefName: "claude/restore-timeout" },
}));
const snapWith = (extra) => {
	const r = spawnSync(process.execPath, [GARY, "snapshot"], { env: { ...env, FAKE_GH_OVERRIDES: overrides, ...extra }, encoding: "utf8" });
	try {
		return JSON.parse(r.stdout);
	} catch {
		return { error: r.stdout + r.stderr };
	}
};
out = snapWith({});
const entryOf = (id) => out.changed?.find((e) => e.id === id) ?? {};
t.check("the snapshot reads a project date field", entryOf("pr-12").dueAt === "2026-11-24" && entryOf("pr-12").dueSource === 'project "Roadmap" · Target date' && entryOf("pr-12").facts?.dueAt === "2026-11-24", entryOf("pr-12"));
t.check("the snapshot reads a milestone's due date", entryOf("issue-23").dueAt === "2026-12-01" && entryOf("issue-23").facts?.dueSource === "milestone 2026.12", entryOf("issue-23"));
t.check("a date in the thread text is no due date", entryOf("issue-22").dueAt === undefined && entryOf("issue-22").facts && !("dueAt" in entryOf("issue-22").facts), entryOf("issue-22"));
t.check("the snapshot finds the stacked pair", entryOf("pr-18").series?.position === 1 && entryOf("pr-25").series?.id === "pr-18" && entryOf("pr-25").series.position === 2 && entryOf("pr-25").facts?.series?.size === 2, [entryOf("pr-18").series, entryOf("pr-25").series]);
t.check("PRs on the default branch form no series", entryOf("pr-12").series === undefined && entryOf("pr-17").series === undefined);
let staged = JSON.parse(readFileSync(join(root, "instances", "widgets", "state", "snapshot.pending.json"), "utf8")).items;
t.check("the staged snapshot keeps the due date, the series and who we wait on for the board", staged["pr-12"]?.dueAt === "2026-11-24" && staged["pr-12"].dueSource && staged["pr-25"]?.series?.position === 2 && staged["issue-23"]?.waitingOn === "us", [staged["pr-12"], staged["issue-23"]?.waitingOn]);
t.check("gary item takes the series from the staged snapshot", spawnSync(process.execPath, [GARY, "item", "pr", "25"], { env: { ...env, FAKE_GH_OVERRIDES: overrides }, encoding: "utf8" }).stdout.includes('"position": 2'));

out = snapWith({ FAKE_GH_NO_PROJECTS: "1" });
t.check("without read:project the snapshot runs and skips project dates", !out.error && entryOf("pr-12").dueAt === undefined && entryOf("issue-23").dueAt === "2026-12-01", out.error ?? entryOf("pr-12"));
const doctorLine = (extra) => JSON.parse(spawnSync(process.execPath, [GARY, "doctor", "--json"], { env: { ...env, ...extra }, encoding: "utf8" }).stdout).find((c) => c.name === "due dates");
t.check("doctor says once that project dates are skipped", doctorLine({ FAKE_GH_NO_PROJECTS: "1" })?.status === "warn" && /read:project/.test(doctorLine({ FAKE_GH_NO_PROJECTS: "1" }).detail), doctorLine({ FAKE_GH_NO_PROJECTS: "1" }));
t.check("doctor names the project fields it reads", doctorLine({})?.status === "ok" && /"Target date"/.test(doctorLine({}).detail), doctorLine({}));

// A due date that appears makes the item changed, also without a new comment
spawnSync(process.execPath, [GARY, "snapshot", "--commit"], { env, encoding: "utf8" });
out = snapWith({});
t.check("a new due date counts as a change", entryOf("pr-12").reason === "updated" && out.unchanged?.includes("pr-17"), { changed: out.changed?.map((e) => e.id), unchanged: out.unchanged });

// A draft PR gets an entry only while a comment on it waits on our side
const dctx = { us: [ME, BOT, "alcalzone"], maintainers: [ME, "alcalzone"], patterns: AUTOMATED };
const dc = (h, login, body, extra = {}) => ({ author: login.endsWith("[bot]") ? { login, __typename: "Bot" } : user(login), createdAt: at(h), body, url: `https://github.com/acme/widgets/pull/24#c${h}`, ...extra });
const draft = ({ comments = [], threads = [], reviews = [] } = {}) => ({
	isDraft: true, author: user("hubot"),
	timelineComments: { totalCount: comments.length, nodes: comments },
	reviewThreads: { nodes: threads.map((cs, i) => ({ id: `T${i}`, allComments: { nodes: cs } })) },
	allReviews: { nodes: reviews.map((r) => ({ author: r.author, state: "COMMENTED", submittedAt: r.createdAt, url: r.url })) },
	reviews: { nodes: reviews.map((r) => ({ url: r.url, body: r.body })) },
});
let w = f.draftWaiting(draft({ comments: [dc(2, "hubot", "@octocat is this the right approach")] }), dctx);
t.check("a draft comment that mentions the maintainer waits on us", w?.why === "mention" && w.by === "hubot" && w.at === at(2) && w.url.endsWith("#c2"), w);
t.check("a mention inside a quote is no mention", f.draftWaiting(draft({ comments: [dc(2, "hubot", "> @octocat said so\nOk.")] }), dctx) === null);
w = f.draftWaiting({ ...draft(), createdAt: at(1), body: "@octocat is this the right approach?", url: "https://github.com/acme/widgets/pull/24" }, dctx);
t.check("a question in the draft's body waits on us", w?.why === "mention" && w.at === at(1) && w.url === "https://github.com/acme/widgets/pull/24" && w.by === "hubot", w);
t.check("a body we already answered waits on nobody", f.draftWaiting({ ...draft({ comments: [dc(3, ME, "Yes.")] }), createdAt: at(1), body: "Is this the right approach?" }, dctx) === null);
t.check("a mention of the bot is a bot command and waits on nobody", f.draftWaiting(draft({ comments: [dc(2, "hubot", "@" + BOT + " fix lint")] }), dctx) === null);
t.check("a mention of a maintainer from the profile counts", f.draftWaiting(draft({ comments: [dc(2, "hubot", "Thoughts, @AlCalzone.")] }), dctx)?.why === "mention");
t.check("a comment older than our last comment waits on nobody", f.draftWaiting(draft({ comments: [dc(2, "hubot", "@octocat is this right?"), dc(3, ME, "Looks fine.")] }), dctx) === null);
t.check("our last review counts as our last word", f.draftWaiting(draft({ comments: [dc(2, "hubot", "@octocat is this right?")], reviews: [dc(3, ME, "Fine.")] }), dctx) === null);
t.check("a bot comment never waits on us", f.draftWaiting(draft({ comments: [dc(2, "renovate[bot]", "@octocat please review?")] }), dctx) === null);
t.check("an automated comment never waits on us", f.draftWaiting(draft({ comments: [dc(2, "hubot", "<!-- LOGFILE_COMMENT_TAG -->\n@octocat?")] }), dctx) === null);
t.check("a plain draft waits on nobody", f.draftWaiting(draft(), dctx) === null && f.draftWaiting(draft({ comments: [dc(2, "hubot", "Still working on it.")] }), dctx) === null);
w = f.draftWaiting(draft({ threads: [[dc(1, ME, "Why this?"), dc(2, "someone", "Because of the spec.")]] }), dctx);
t.check("a reply in a review thread we commented in waits on us", w?.why === "thread" && w.by === "someone", w);
w = f.draftWaiting(draft({ comments: [dc(1, ME, "Did you try the reset pin?"), dc(2, "hubot", "Yes, no change.")] }), dctx);
t.check("the author's answer to our question waits on us", w?.why === "answer", w);
t.check("someone else's comment after our question is no answer", f.draftWaiting(draft({ comments: [dc(1, ME, "Did you try the reset pin?"), dc(2, "someone", "Same here.")] }), dctx) === null);
t.check("an open question waits on us", f.draftWaiting(draft({ comments: [dc(2, "hubot", "Should the parser live in core?")] }), dctx)?.why === "question");
t.check("a question someone else answered waits on nobody", f.draftWaiting(draft({ comments: [dc(2, "someone", "Is this needed?"), dc(3, "hubot", "Yes, for W1.")] }), dctx) === null);

const draftItem = (routes, extra = {}) => ({ repo: "acme/widgets", kind: "pr", number: 24, title: "WIP", url: "https://github.com/acme/widgets/pull/24", author: "hubot", authorType: "contributor", category: "unblock", state: "A question waits.", reviewDepth: "quick", effortMinutes: 2, priority: 1, hint: "Reply", routes, ...extra });
const draftErrors = (doc, entry) => validateItem("pr-24", doc, { mode: "bot", profile: { repo: "acme/widgets", autoLabels: [] }, entry }).errors.filter((e) => e.code === "draft").map((e) => e.message);
const replyRoute = { id: "r1", type: "reply", as: "me", title: "Reply: yes", text: "Yes, go ahead.", recommended: true };
t.check("a waiting draft may carry reply routes", draftErrors(draftItem([replyRoute]), { isDraft: true }).length === 0);
t.check("a waiting draft gets no review route and no full review", draftErrors(draftItem([replyRoute, { id: "r2", type: "review", as: "bot", title: "Review", text: "x" }], { reviewDepth: "full" }), { isDraft: true }).length === 2);
t.check("a waiting draft gets no label changes", draftErrors(draftItem([replyRoute], { wants: { labels: ["bug"] }, wantsReason: "x" }), { isDraft: true }).length === 1);
t.check("Gary's draft fix PR keeps its routes", draftErrors(draftItem([{ id: "r2", type: "chore", as: "bot", title: "Ready", params: { action: "ready" } }], { reviewDepth: "full" }), { isDraft: true, garyFix: { itemId: "issue-23" } }).length === 0);

const draftOverrides = join(T, "draft-overrides.json");
const writeDraft = (extra) => writeFileSync(draftOverrides, JSON.stringify({ "pr-24": { ...prNodes[25], number: 24, url: "https://github.com/acme/widgets/pull/24", isDraft: true, ...extra } }));
const snapDraft = () => {
	const r = spawnSync(process.execPath, [GARY, "snapshot"], { env: { ...env, FAKE_GH_OVERRIDES: draftOverrides }, encoding: "utf8" });
	try {
		return JSON.parse(r.stdout);
	} catch {
		return { error: r.stdout + r.stderr };
	}
};
const asked = { timelineComments: { totalCount: 1, nodes: [{ author: user("hubot"), createdAt: at(5), body: `@${ME} is this the right approach?`, url: "https://github.com/acme/widgets/pull/24#issuecomment-1" }] } };
writeDraft(asked);
out = snapDraft();
let pr24 = out.changed?.find((e) => e.id === "pr-24");
t.check("the snapshot lists a draft whose comment mentions the maintainer", pr24?.isDraft === true && pr24.facts?.draftWaiting?.why === "mention" && pr24.facts.draftWaiting.url.endsWith("#issuecomment-1") && pr24.facts.draftWaiting.by === "hubot", pr24 ?? out);
t.check("gary item gives such a draft the same fact", spawnSync(process.execPath, [GARY, "item", "pr", "24"], { env: { ...env, FAKE_GH_OVERRIDES: draftOverrides }, encoding: "utf8" }).stdout.includes('"why": "mention"'));
spawnSync(process.execPath, [GARY, "snapshot", "--commit"], { env, encoding: "utf8" });
writeDraft({ ...asked, isDraft: false, updatedAt: at(6) });
out = snapDraft();
t.check("a waiting draft that is marked ready comes back as new", out.changed?.find((e) => e.id === "pr-24")?.reason === "new", out.changed?.find((e) => e.id === "pr-24") ?? out);
writeDraft({ timelineComments: { totalCount: 2, nodes: [asked.timelineComments.nodes[0], { author: user(ME), createdAt: at(6), body: "Yes, go ahead.", url: "https://github.com/acme/widgets/pull/24#issuecomment-2" }] } });
out = snapDraft();
t.check("a draft whose only comment is older than ours stays out", !out.error && !out.changed?.some((e) => e.id === "pr-24") && !out.unchanged?.includes("pr-24"), out.error ?? out.changed?.map((e) => e.id));
writeDraft({ timelineComments: { totalCount: 1, nodes: [{ author: { login: "renovate[bot]", __typename: "Bot" }, createdAt: at(5), body: `@${ME} please merge?` }] } });
out = snapDraft();
t.check("a draft with only a bot comment stays out", !out.error && !out.changed?.some((e) => e.id === "pr-24"), out.error ?? out.changed?.map((e) => e.id));
writeDraft({ body: "Should the parser live in core?", updatedAt: at(7), timelineComments: { totalCount: 0, nodes: [] } });
out = snapDraft();
pr24 = out.changed?.find((e) => e.id === "pr-24");
t.check("the snapshot lists a draft whose only question is in its body", pr24?.facts?.draftWaiting?.why === "question" && pr24.facts.draftWaiting.url === "https://github.com/acme/widgets/pull/24", pr24 ?? out.error ?? out.changed?.map((e) => e.id));
writeDraft({});
out = snapDraft();
t.check("a plain draft stays out", !out.error && !out.changed?.some((e) => e.id === "pr-24"), out.error ?? out.changed?.map((e) => e.id));

removeDir(T);
t.done();
