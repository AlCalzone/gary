// Usage: gary push-check --pr <number> [--sha <head sha>] [--head <new head sha>] [--repo <owner/name>] [--focus-session <id>]
// Says from GitHub's state right now whether an agent may push to a PR from a checkout of its branch.
// While a focus holds the PR, only its own session may push, and it names itself with --focus-session.
// With --head, the commit about to be pushed, it also needs a finished local review of that head when the instance
// has local reviewers. Without local reviewers --head changes nothing.
// Prints one JSON object. The exit code is 0 when the push is allowed and 3 when it is refused.
import { instanceName, loadInstance, stateDir } from "./lib/config.mjs";
import { focusHold, focusRefusal } from "./lib/focus.mjs";
import { localReviewOf, pushAllowed, readRecord } from "./lib/local-review.mjs";
import { fetchItem } from "./snapshot.mjs";

export const USAGE = "Usage: gary push-check --pr <number> [--sha <head sha>] [--head <new head sha>] [--repo <owner/name>] [--focus-session <id>]";
const OPTIONS = ["--pr", "--sha", "--head", "--repo", "--focus-session"];

function options(argv) {
	const out = {};
	for (let i = 0; i < argv.length; i++) {
		if (!OPTIONS.includes(argv[i]) || argv[i + 1] === undefined) throw new Error(USAGE);
		out[argv[i].slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = argv[++i];
	}
	return out;
}

/**
 * Why an agent may not push to the PR of this fresh snapshot entry from a checkout, or null when it may.
 * `sha` is the head the agent's work is based on. The entry must list every changed file of the PR.
 */
export function pushCheckRefusal(entry, sha) {
	if (entry.githubState !== "open") return `PR #${entry.number} is ${entry.githubState}.`;
	if (sha !== undefined && entry.headSha !== sha) return `The head of PR #${entry.number} is ${entry.headSha}, not ${sha}. Someone pushed to it.`;
	const files = entry.sensitiveFiles ?? [];
	if (files.length && entry.facts?.sensitiveOurs !== true) {
		return `PR #${entry.number} changes sensitive files (${files.join(", ")}) and is not ours alone: ${entry.facts?.sensitiveNotOurs ?? "its commits could not be checked"}. No agent works in a checkout of it.`;
	}
	return null;
}

export async function main(argv) {
	const opts = options(argv);
	const number = Number(opts.pr);
	if (!Number.isSafeInteger(number) || number <= 0) throw new Error(USAGE);
	if (opts.sha !== undefined && !/^[0-9a-f]{40}$/.test(opts.sha)) throw new Error("--sha must be a full 40-character SHA");
	if (opts.head !== undefined && !/^[0-9a-f]{40}$/.test(opts.head)) throw new Error("--head must be a full 40-character SHA");
	const instance = loadInstance(instanceName());
	const repo = opts.repo ?? instance.repos[0];
	const plan = localReviewOf(instance.config, instance.profile);
	// A focus session pushes what the maintainer told it to push, so the maintainer is its reviewer
	const inFocus = opts.focusSession !== undefined && focusHold(`pr-${number}`)?.session?.id === opts.focusSession;
	const gate = opts.head !== undefined && plan.reviewers.length > 0 && !inFocus;
	const focus = focusHold(`pr-${number}`);
	if (focus && focus.session?.id !== opts.focusSession) {
		console.log(JSON.stringify({ ok: false, pr: number, repo, focus: { status: focus.status, session: focus.session }, refused: focusRefusal(`pr-${number}`, focus) }));
		process.exitCode = 3;
		return;
	}
	const entry = await fetchItem("pr", number, repo, { allFiles: true });
	const local = gate ? pushAllowed(plan, await readRecord(stateDir(), `pr-${number}`), { head: opts.head, base: opts.sha }) : null;
	const refusal = pushCheckRefusal(entry, opts.sha) ?? (local && !local.ok ? local.reason : null);
	console.log(JSON.stringify({
		ok: !refusal,
		pr: number,
		repo,
		headSha: entry.headSha,
		sensitiveFiles: entry.sensitiveFiles ?? [],
		sensitiveOurs: entry.facts?.sensitiveOurs === true,
		...(local && { localReview: { head: opts.head, ok: local.ok, ...(local.pass && { pass: local.pass }) } }),
		...(refusal && { refused: refusal }),
	}));
	process.exitCode = refusal ? 3 : 0;
}
