// The review rounds a fix PR of Gary gets without a click. They run as a drive with `by: "fix"`.
//   gary fix-review start --pr <number> --sha <head sha> --run <run> [--dry-run]
//     Requests the first review and writes the waiting drive. The fix worker calls it right after `gary fix-record`.
//     When the instance asks no review bot, it skips the rounds: it marks the PR ready, queues its full review and
//     requests the maintainer's review, like a finish with `done`.
//   gary fix-review finish --pr <number> --outcome done|stopped --reason <text> [--seen-me <ISO>] [--seen-others <ISO>] [--request-maintainer] [--dry-run]
//     Ends a round: marks the PR ready after the first `done`, and queues the full review of the PR item.
//     With --request-maintainer and `done` the writing identity then requests the maintainer's review.
//     The drive file stays in the stage "watch", so the maintainer's later feedback starts the next round.
// Both refuse a PR that is not in <state>/fixes.json, and do nothing while the instance is paused.
// start exits 3 while a focus holds the PR.
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { runAction } from "./lib/actions.mjs";
import { boardDir, readJson, writeAtomic } from "./lib/board-store.mjs";
import { fixReviewOf, instanceName, loadInstance } from "./lib/config.mjs";
import { PAUSED_MESSAGE, isPaused } from "./lib/control.mjs";
import { focusHold, focusRefusal } from "./lib/focus.mjs";
import { driveDir, fixRecordOf, prItemId, readFixRecords, recordFixReady } from "./lib/fixes.mjs";
import { accountMode } from "./lib/gh.mjs";
import { askReviewBots, enterReview, enterWatch, requestMaintainerReview, seenMarks } from "./lib/watch.mjs";

export const USAGE = "Usage: gary fix-review start --pr <number> --sha <head sha> --run <run> [--dry-run] | finish --pr <number> --outcome done|stopped --reason <text> [--seen-me <ISO>] [--seen-others <ISO>] [--request-maintainer] [--dry-run]";
const OUTCOMES = ["done", "stopped"];
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const MAX_REASON = 500;

function options(argv, names) {
	const out = {};
	const rest = [];
	for (let i = 0; i < argv.length; i++) {
		if (names.includes(argv[i])) out[argv[i].slice(2)] = argv[++i];
		else rest.push(argv[i]);
	}
	return { out, rest };
}

async function writeAction(itemId, doc) {
	const dir = join(boardDir(), "actions");
	await mkdir(dir, { recursive: true });
	const id = `${itemId}-${Date.now()}-${randomBytes(2).toString("hex")}`;
	await writeAtomic(join(dir, id + ".json"), { itemId, ...doc });
	return id;
}

/** Everything both commands check first: the PR is Gary's recorded fix PR, and the instance is not paused. */
async function context(prArg) {
	const number = Number(prArg);
	if (!Number.isSafeInteger(number) || number <= 0) throw new Error("--pr must be a PR number");
	const instance = loadInstance(instanceName());
	const hit = fixRecordOf(await readFixRecords(), number);
	if (!hit) throw new Error(`PR #${number} is not a fix PR Gary recorded in fixes.json. The review rounds and the ready mark are only for those.`);
	return { number, instance, repo: instance.repos[0], itemId: prItemId(number), fixFor: hit.itemId, record: hit.record, startedBy: hit.record.startedBy, settings: fixReviewOf(instance.config, instance.profile) };
}

async function start(argv) {
	const { out, rest } = options(argv, ["--pr", "--sha", "--run"]);
	const dryRun = rest.includes("--dry-run");
	if (rest.filter((a) => a !== "--dry-run").length || !out.pr || !out.run) throw new Error(USAGE);
	if (typeof out.sha !== "string" || !/^[0-9a-f]{7,64}$/.test(out.sha)) throw new Error("--sha must be the head commit of the fix PR");
	const c = await context(out.pr);
	if (!c.settings.on && !c.settings.noReviewBot) return { ok: true, started: false, reason: c.settings.reason ?? "fixReview is off" };
	const focus = focusHold(c.itemId);
	if (focus) return { ok: false, started: false, refused: true, result: focusRefusal(c.itemId, focus) };
	if (isPaused()) return { ok: false, started: false, paused: true, result: PAUSED_MESSAGE };
	const stateFile = join(driveDir(), c.itemId + ".json");
	if (await readJson(stateFile)) return { ok: true, started: false, reason: `The review rounds of PR #${c.number} already run` };
	if (c.settings.noReviewBot) return skipRounds(c, out.sha, dryRun);

	const request = await askReviewBots({ repo: c.repo, number: c.number, bots: c.settings.bots, sha: out.sha, as: c.settings.requestAs, dryRun });
	if (request.paused) return { ok: false, started: false, paused: true, result: PAUSED_MESSAGE };
	if (!request.ok) return { ok: false, started: false, result: request.result };
	const now = new Date().toISOString();
	const params = { maxRounds: c.settings.maxRounds, by: "fix", fixFor: c.fixFor };
	const base = { repo: c.repo, number: c.number, ...params, markReady: c.settings.markReady, rounds: [], lastPushedSha: out.sha, lastPushedAt: now, watch: true, seenAt: { me: now, others: now }, startedAt: now };
	const { actionId: _, ...drive } = enterReview(base, { sha: out.sha, actionId: null, used: 0, now, bots: request.asked });
	// The doc carries a claim from the start, so the queue watcher prints the drive only when its review arrived
	const action = { action: "drive", params, text: "", status: "queued", via: "queue", createdAt: now, finishedAt: null, result: `claimed by run ${out.run}` };
	if (dryRun) return { ok: true, started: false, dryRun: true, invocations: request.invocations, wouldWrite: { action: { itemId: c.itemId, ...action }, drive } };
	const actionId = await writeAction(c.itemId, action);
	await mkdir(driveDir(), { recursive: true });
	await writeAtomic(stateFile, { actionId, ...drive });
	return { ok: true, started: true, actionId, itemId: c.itemId, statePath: stateFile, maxRounds: c.settings.maxRounds, bots: request.asked.map((b) => b.key), ...(request.warning && { warning: request.warning }) };
}

/**
 * Ends the rounds of a fix PR before they start, because the instance asks no review bot: marks the PR ready when
 * `fixReview.markReady` is on, queues its full review and requests the maintainer's review.
 */
async function skipRounds(c, sha, dryRun) {
	const skipped = `${capital(c.settings.reason)}, so the fix PR gets no review rounds.`;
	const invocations = [];
	let ready = false;
	let readyNote = null;
	if (c.settings.markReady !== false && !c.record.readyAt) {
		const r = await runAction({ action: "ready", kind: "pr", number: c.number, repo: c.repo, params: {}, dryRun });
		if (r.ok) {
			ready = true;
			if (dryRun) invocations.push(...r.result.invocations);
		} else if (r.paused) return { ok: false, started: false, paused: true, result: PAUSED_MESSAGE };
		else readyNote = `Marking the PR ready failed: ${r.result}`;
	}
	const now = new Date().toISOString();
	const review = {
		action: "full_review",
		params: { repo: c.repo, number: c.number, by: "fix", fixFor: c.fixFor, outcome: "done", ready: ready || !!c.record.readyAt, rounds: [], lastPushedSha: sha },
		text: [skipped, readyNote].filter(Boolean).join(" "),
		status: "queued",
		via: "queue",
		createdAt: now,
		finishedAt: null,
		result: "",
	};
	if (dryRun) {
		const maintainerReview = await requestMaintainerReview({ repo: c.repo, number: c.number, dryRun, markedReady: ready });
		if (maintainerReview.invocations) invocations.push(...maintainerReview.invocations);
		return { ok: true, started: false, skipped, dryRun: true, ready, invocations, maintainerReview, wouldWrite: { action: { itemId: c.itemId, ...review } } };
	}
	if (ready) await recordFixReady(c.number, now);
	const reviewId = await writeAction(c.itemId, review);
	const maintainerReview = await requestMaintainerReview({ repo: c.repo, number: c.number });
	return { ok: true, started: false, skipped, ready, ...(readyNote && { warning: readyNote }), reviewId, itemId: c.itemId, maintainerReview };
}

async function finish(argv) {
	const { out, rest } = options(argv, ["--pr", "--outcome", "--reason", "--seen-me", "--seen-others"]);
	const dryRun = rest.includes("--dry-run");
	const requestMaintainer = rest.includes("--request-maintainer");
	if (rest.filter((a) => a !== "--dry-run" && a !== "--request-maintainer").length || !out.pr) throw new Error(USAGE);
	if (!OUTCOMES.includes(out.outcome)) throw new Error(`--outcome must be one of ${OUTCOMES.join(", ")}`);
	if (typeof out.reason !== "string" || !out.reason.trim() || out.reason.length > MAX_REASON) throw new Error(`--reason must say in at most ${MAX_REASON} characters why the rounds ended`);
	const seen = seenMarks(out);
	const c = await context(out.pr);
	if (isPaused()) return { ok: false, paused: true, result: PAUSED_MESSAGE };
	const stateFile = join(driveDir(), c.itemId + ".json");
	const drive = await readJson(stateFile);
	if (!drive || drive.by !== "fix" || typeof drive.actionId !== "string") throw new Error(`PR #${c.number} has no review rounds to end`);
	const roundDoc = await readJson(join(boardDir(), "actions", drive.actionId + ".json"));

	// A stopped drive leaves the PR a draft, so the maintainer sees that it is unfinished. A PR Gary marked ready once is not marked again
	const wantsReady = out.outcome === "done" && drive.markReady !== false && !c.record.readyAt;
	let ready = false;
	let readyNote = null;
	const invocations = [];
	if (wantsReady) {
		const r = await runAction({ action: "ready", kind: "pr", number: c.number, repo: c.repo, params: {}, dryRun });
		if (r.ok) {
			ready = true;
			if (dryRun) invocations.push(...r.result.invocations);
		} else if (r.paused) return { ok: false, paused: true, result: PAUSED_MESSAGE };
		else readyNote = `Marking the PR ready failed: ${r.result}`;
	}
	const now = new Date().toISOString();
	const rounds = Array.isArray(drive.rounds) ? drive.rounds : [];
	const review = {
		action: "full_review",
		params: { repo: c.repo, number: c.number, by: "fix", fixFor: c.fixFor, outcome: out.outcome, ready: ready || !!c.record.readyAt, rounds, lastPushedSha: drive.lastPushedSha ?? null, ...(roundDoc?.params?.trigger && { trigger: roundDoc.params.trigger }) },
		text: [out.reason.trim(), readyNote].filter(Boolean).join(" "),
		status: "queued",
		via: "queue",
		createdAt: now,
		finishedAt: null,
		result: "",
	};
	// Only a clean end hands the PR to the maintainer
	const askMaintainer = requestMaintainer && out.outcome === "done";
	const notAsked = requestMaintainer && !askMaintainer && { maintainerReview: { requested: false, skipped: "The rounds stopped, so your review is not requested." } };
	if (dryRun) {
		const maintainerReview = askMaintainer ? await requestMaintainerReview({ repo: c.repo, number: c.number, dryRun, markedReady: ready }) : null;
		if (maintainerReview?.invocations) invocations.push(...maintainerReview.invocations);
		return { ok: true, dryRun: true, ready, invocations, ...(maintainerReview && { maintainerReview }), ...notAsked, wouldWrite: { action: { itemId: c.itemId, ...review } } };
	}

	if (ready) await recordFixReady(c.number, now);
	const reviewId = await writeAction(c.itemId, review);
	if (roundDoc) await writeAtomic(join(boardDir(), "actions", drive.actionId + ".json"), { ...roundDoc, status: "done", finishedAt: now, result: review.text });
	// In the own mode the round's replies post under the maintainer's login, so all the maintainer's feedback up to now counts as seen
	const marks = accountMode() === "own" ? { ...seen, me: now } : seen;
	await writeAtomic(stateFile, enterWatch(drive, { sha: drive.lastPushedSha, seen: marks, now }));
	const maintainerReview = askMaintainer ? await requestMaintainerReview({ repo: c.repo, number: c.number }) : null;
	return { ok: true, ready, ...(readyNote && { warning: readyNote }), reviewId, itemId: c.itemId, rounds: rounds.length, stage: "watch", ...(maintainerReview && { maintainerReview }), ...notAsked };
}

export async function main(argv) {
	const [command, ...rest] = argv;
	let outcome;
	try {
		if (command === "start") outcome = await start(rest);
		else if (command === "finish") outcome = await finish(rest);
		else throw new Error(USAGE);
	} catch (e) {
		outcome = { ok: false, result: e.message };
	}
	console.log(JSON.stringify(outcome));
	process.exitCode = outcome.ok ? 0 : outcome.paused ? 4 : outcome.refused ? 3 : 1;
}
