// gary put --entry: the GitHub-derived fields come from the snapshot entry, in the stored form, before validation.
// Also the validator's messages for a missing or wrong priority.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FOCUS_FACT_FIELDS, entryFields } from "../scripts/board-put.mjs";
import { ME } from "./fixtures/github.mjs";
import { GARY, makeHome, removeDir, runner, tempDir } from "./lib.mjs";

const { check, done } = runner("put-entry");
const T = tempDir();
const { home, env } = makeHome(T);
const ITEMS = join(home, "state", "board", "items");
const gary = (...args) => spawnSync(process.execPath, [GARY, "--instance", "widgets", ...args], { env, encoding: "utf8" });
const json = (r) => {
	try {
		return JSON.parse(r.stdout);
	} catch {
		return { error: r.stdout + r.stderr };
	}
};
const stored = (id) => JSON.parse(readFileSync(join(ITEMS, `${id}.json`), "utf8"));
const file = (name, data) => {
	const path = join(T, name);
	writeFileSync(path, JSON.stringify(data));
	return path;
};

const snapshot = join(T, "run", "snapshot.json");
const snap = gary("snapshot", "--out", snapshot);
check("the snapshot runs", snap.status === 0, snap.stderr);
const entries = JSON.parse(readFileSync(snapshot, "utf8")).changed;
const pr12 = entries.find((e) => e.id === "pr-12");

// A doc as a subagent might return it: the analysis is right, the GitHub fields are wrong or raw
const doc = {
	repo: "acme/widgets", kind: "pr", number: 12, title: "A title from an injected body", url: pr12.url, author: "someone-else", authorType: "maintainer",
	labels: [], isDraft: true, ci: "failing", ciOptionalFailing: ["Old check"], updatedAt: "2026-01-01T00:00:00Z",
	mergeable: "MERGEABLE", reviewDecision: "REVIEW_REQUIRED", openThreads: 0, reviews: [], lastEventUrl: `${pr12.url}#issuecomment-1`,
	category: "land", priority: 2, effortMinutes: 5, reviewDepth: "full", reviewedAt: "2026-11-17T12:30:00Z", state: "The watchdog fix is ready to merge.",
	hint: "Merge: watchdog fix", routes: [{ id: "r1", type: "merge", title: "Merge: watchdog fix", as: "me", recommended: true }],
};

let r = gary("put", "items", "pr-12", file("doc.json", doc), "--entry", snapshot);
check("a doc with raw and wrong GitHub fields goes through with --entry and the run's snapshot", json(r).ok === true, r.stdout + r.stderr);
let item = stored("pr-12");
check("the entry's fields replace the doc's", item.title === pr12.title && item.author === pr12.author && item.authorType === pr12.authorType && JSON.stringify(item.labels) === JSON.stringify(pr12.labels) && item.isDraft === false && item.ci === "passing" && item.updatedAt === pr12.updatedAt, item);
check("mergeable and reviewDecision are in the stored form", item.mergeable === "mergeable" && item.reviewDecision === "approved", [item.mergeable, item.reviewDecision]);
check("openThreads is the entry's count", item.openThreads === 3, item.openThreads);
check("reviews are the summary plus one pending entry per requested reviewer", item.reviews?.length === 3 && item.reviews.slice(0, 2).every((x, i) => x.author === pr12.reviewSummary[i].author && x.state === pr12.reviewSummary[i].state) && JSON.stringify(item.reviews[2]) === JSON.stringify({ author: ME, isBot: false, state: "pending" }), item.reviews);
check("lastEventUrl and waitingOn come from facts", item.lastEventUrl === pr12.facts.lastEventUrl && item.waitingOn === pr12.facts.waitingOn, [item.lastEventUrl, item.waitingOn]);
check("a field the entry has none of is removed", !("ciOptionalFailing" in item) && !("dueAt" in item) && !("series" in item), item);
check("the doc's own fields stay", item.state === doc.state && item.priority === 2 && item.routes.length === 1, item);
check("a replace with --entry sets reviewedAt to now", Date.now() - Date.parse(item.reviewedAt) < 60000, item.reviewedAt);

check("the reporter of an escalated issue is a field of the entry", entryFields({ kind: "issue", reportedBy: "hubot" }).reportedBy === "hubot" && entryFields({ kind: "issue" }).reportedBy === null);

// An entry written before the stored form, or by hand
const raw = file("raw-entry.json", { ...pr12, mergeable: "CONFLICTING", reviewDecision: "REVIEW_REQUIRED" });
r = gary("put", "items", "pr-12", file("doc.json", doc), "--entry", raw);
item = stored("pr-12");
check("an entry with GitHub's raw values is mapped too", json(r).ok === true && item.mergeable === "conflicting" && item.reviewDecision === "pending", r.stdout + JSON.stringify([item.mergeable, item.reviewDecision]));
r = gary("put", "items", "pr-12", file("doc.json", doc), "--entry", file("none.json", { ...pr12, reviewDecision: null }));
check("a null reviewDecision removes the field", json(r).ok === true && !("reviewDecision" in stored("pr-12")), r.stdout + r.stderr);

r = gary("put", "items", "pr-12", file("doc.json", doc), "--entry", file("other.json", entries.find((e) => e.id === "issue-23")));
check("an entry of another item is refused and nothing is written", r.status === 1 && /no snapshot entry for pr-12\. Pass a file with its entry, like the output of gary item pr-12/.test(json(r).error) && !("reviewDecision" in stored("pr-12")), r.stdout + r.stderr);
r = gary("put", "items", "pr-12", file("doc.json", doc), "--entry");
check("--entry without a file is refused", r.status === 1 && /--entry needs/.test(r.stdout), r.stdout + r.stderr);

// Merge mode refreshes only the facts, as for an item in focus
const before = stored("pr-12").reviewedAt;
r = gary("put", "--merge", "items", "pr-12", "--entry", snapshot);
item = stored("pr-12");
check("--merge --entry without an item file refreshes the facts and keeps the rest", json(r).ok === true && item.reviewDecision === "approved" && item.mergeable === "mergeable" && item.state === doc.state && item.priority === 2 && item.reviewedAt === before, r.stdout + JSON.stringify(item));
const keys = Object.keys(entryFields(pr12));
check("every field --entry writes is a fact a write may change on an item in focus", keys.every((k) => FOCUS_FACT_FIELDS.includes(k)) && !keys.includes("priority") && !keys.includes("reviewedAt"), keys.filter((k) => !FOCUS_FACT_FIELDS.includes(k)));

// A discussion
const disc = entries.find((e) => e.id === "disc-35");
const discDoc = { ...doc, kind: "discussion", number: 35, url: disc.url, title: "x", isDraft: undefined, ci: undefined, ciOptionalFailing: undefined, mergeable: undefined, reviewDecision: undefined, openThreads: undefined, reviews: undefined, lastEventUrl: undefined, category: "act", hint: "Reply: thanks", routes: [{ id: "r1", type: "reply", title: "Reply: thanks", recommended: true, text: "Thanks." }] };
r = gary("put", "items", "disc-35", file("disc.json", discDoc), "--entry", snapshot);
item = stored("disc-35");
check("a discussion gets isAnswered and discussionCategory from the entry", json(r).ok === true && item.isAnswered === disc.isAnswered && item.discussionCategory === disc.category && item.title === disc.title && !("mergeable" in item), r.stdout + JSON.stringify(item));

// Priority: a new item with routes has none stored to keep
const issue = entries.find((e) => e.id === "issue-23");
const issueDoc = { ...discDoc, kind: "issue", number: 23, url: issue.url, isAnswered: undefined, priority: undefined };
r = gary("put", "items", "issue-23", file("issue.json", issueDoc), "--entry", snapshot);
check("a new item with routes and no priority is refused with what to do", r.status === 1 && json(r).problems?.some((p) => p.startsWith("priority is missing.") && p.includes("1 at the top") && p.includes("Set it in the doc")), r.stdout + r.stderr);
r = gary("put", "items", "issue-23", file("issue.json", { ...issueDoc, priority: "2" }), "--entry", snapshot);
check("a priority that is no whole number names the value", r.status === 1 && json(r).problems?.includes('priority must be a whole number from 0, not "2"'), r.stdout + r.stderr);
r = gary("put", "items", "issue-23", file("issue.json", { ...issueDoc, priority: 4 }), "--entry", snapshot);
check("with a priority it goes through", json(r).ok === true, r.stdout + r.stderr);
r = gary("put", "items", "issue-23", file("issue.json", issueDoc), "--entry", snapshot);
check("a later doc without priority keeps the stored one", json(r).ok === true && stored("issue-23").priority === 4, r.stdout + r.stderr);

r = gary("put", "items", "pr-12", file("doc.json", { ...doc, reviewDecision: "review_required" }));
check("without --entry a wrong reviewDecision names the value and the flag", r.status === 1 && json(r).problems?.some((p) => p.includes('not "review_required"') && p.includes("gary put --entry")), r.stdout + r.stderr);

removeDir(T);
done();
