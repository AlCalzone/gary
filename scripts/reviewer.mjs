// A reviewer on a model the worker cannot reach, started by the master session.
//   gary reviewer request --model <m> [--provider <p>] [--item <itemId>] [--run <run>]
//        --brief <file> --out <file>            an existing brief that names its own findings file
//      | --subject <text> [--diff <file>] [--context <file>] [--worktree <dir>]
//                                               a second review, with the brief and the findings file made here
//   gary reviewer wait <id> [--timeout <seconds>]   wait for the result. Exit 5 while it still runs
//   gary reviewer start <id> --session <id>         the master: a session runs the request
//   gary reviewer done <id> [--reply <file>]        the master: the session ended
//   gary reviewer fail <id> --reason <text>         the master: the session could not start or broke
//   gary reviewer list                              the requests of the instance
// Exit 3 when refused. Starts no agent and writes nothing to GitHub.
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { instanceName, isContributions, loadConfig, personalFiles, profileDir, stateDir } from "./lib/config.mjs";
import { masterState } from "./lib/chat.mjs";
import { REQUEST_ID, REQUEST_TTL_MS, expired, jsonFromReply, listRequests, modelName, newRequestId, readRequest, requestDir, secondReviewPrompt, writeRequest } from "./lib/reviewers.mjs";
import { readHarness } from "./local-review.mjs";

export const USAGE = "Usage: gary reviewer request --model <m> [--provider <p>] [--item <itemId>] [--run <run>] (--brief <file> --out <file> | --subject <text> [--diff <file>] [--context <file>] [--worktree <dir>]) | wait <id> [--timeout <seconds>] | start <id> --session <id> | done <id> [--reply <file>] | fail <id> --reason <text> | list";
const VALUES = ["--model", "--provider", "--item", "--run", "--brief", "--out", "--subject", "--diff", "--context", "--worktree", "--timeout", "--session", "--reply", "--reason"];
const ITEM_ID = /^[a-z0-9][a-z0-9._-]{0,199}$/;
// GARY_REVIEWER_POLL_MS shortens the poll in tests
const POLL_MS = Number(process.env.GARY_REVIEWER_POLL_MS) || 2000;
const DEFAULT_WAIT_SEC = 540;
const MAX_WAIT_SEC = 3600;

class Refused extends Error {}
class Waiting extends Error {}

function parse(argv) {
	const out = {};
	const rest = [];
	for (let i = 0; i < argv.length; i++) {
		if (VALUES.includes(argv[i])) {
			if (argv[i + 1] === undefined) throw new Error(`${argv[i]} needs a value`);
			out[argv[i].slice(2)] = argv[++i];
		} else if (argv[i].startsWith("--")) throw new Error(USAGE);
		else rest.push(argv[i]);
	}
	return { out, rest };
}

function idArg(rest) {
	if (rest.length !== 1 || !REQUEST_ID.test(rest[0])) throw new Error(USAGE);
	return rest[0];
}

function fileArg(value, name, { exists = true } = {}) {
	if (typeof value !== "string" || !isAbsolute(value)) throw new Error(`--${name} must be an absolute path`);
	if (exists && !existsSync(value)) throw new Error(`--${name}: ${value} does not exist`);
	return value;
}

const oneLine = (value, max) => (typeof value === "string" && value.trim() && !/[\r\n]/.test(value) ? value.trim().slice(0, max) : null);

function rulesFiles() {
	const out = [];
	if (!isContributions(loadConfig())) {
		const file = join(profileDir(), "rules", "review.md");
		if (existsSync(file)) out.push(file);
	}
	return [...out, ...personalFiles().filter((f) => existsSync(f))];
}

const hasText = (file) => {
	try {
		return statSync(file).size > 0;
	} catch {
		return false;
	}
};

async function requestCmd(out) {
	const model = modelName(out.model);
	if (!model) throw new Error("--model must name the model, like gpt-6.2-sol");
	const provider = out.provider === undefined ? null : modelName(out.provider);
	if (out.provider !== undefined && !provider) throw new Error("--provider must name the provider, like copilot");
	if (out.item !== undefined && !ITEM_ID.test(out.item)) throw new Error("--item must be an item id");
	const own = out.brief !== undefined || out.out !== undefined;
	if (own && (out.subject !== undefined || out.diff !== undefined || out.context !== undefined || out.worktree !== undefined)) throw new Error(USAGE);
	if (!own && !oneLine(out.subject, 200)) throw new Error("--subject must say in one line what is reviewed, like acme/widgets#12");
	if (!own && out.diff === undefined && out.context === undefined) throw new Error("A second review needs --diff or --context");
	const diffFile = out.diff === undefined ? null : fileArg(out.diff, "diff");
	const contextFile = out.context === undefined ? null : fileArg(out.context, "context");
	const worktree = out.worktree === undefined ? null : fileArg(out.worktree, "worktree");
	const brief = own ? fileArg(out.brief, "brief") : null;
	const findings = own ? fileArg(out.out, "out", { exists: false }) : null;

	const harness = readHarness();
	const delegates = Array.isArray(harness?.delegates) ? harness.delegates : [];
	if (!delegates.length) throw new Refused(harness ? `The master runs in ${harness.harness} and starts no session on another provider there.` : "The master has not recorded which providers it reaches. It does that at its start.");
	if (provider && !delegates.includes(provider.toLowerCase())) throw new Refused(`The master reaches ${delegates.join(", ")}, not ${provider}.`);
	if (!masterState().running) throw new Refused("No master session follows the queue now, so nobody would start the reviewer.");

	const id = newRequestId();
	const dir = requestDir(stateDir(), id);
	const files = own ? { brief, out: findings } : { brief: join(dir, "brief.md"), out: join(dir, "findings.json") };
	if (!own) {
		await mkdir(dir, { recursive: true });
		await writeFile(files.brief, secondReviewPrompt({ subject: oneLine(out.subject, 200), diffFile, contextFile, worktree, rules: rulesFiles(), out: files.out }));
	}
	const doc = await writeRequest(stateDir(), { id, itemId: out.item ?? null, provider, model, ...files, status: "queued", createdAt: new Date().toISOString(), run: oneLine(out.run, 80) });
	return { ok: true, instance: instanceName(), id: doc.id, model, provider, ...files, prompt: `Read ${files.brief} and follow it exactly.` };
}

async function known(id) {
	const doc = await readRequest(stateDir(), id);
	if (!doc) throw new Refused(`There is no reviewer request ${id}.`);
	return doc;
}

const fail = (doc, reason) => writeRequest(stateDir(), { ...doc, status: "failed", reason, finishedAt: new Date().toISOString() });

async function waitCmd(id, out) {
	const seconds = out.timeout === undefined ? DEFAULT_WAIT_SEC : Number(out.timeout);
	if (!Number.isInteger(seconds) || seconds < 0 || seconds > MAX_WAIT_SEC) throw new Error(`--timeout must be a whole number of seconds from 0 to ${MAX_WAIT_SEC}`);
	const until = Date.now() + seconds * 1000;
	for (;;) {
		const doc = await known(id);
		if (doc.status === "done") return { ok: true, id, status: "done", model: doc.model, out: doc.out };
		if (doc.status === "failed") throw new Refused(doc.reason ?? "The reviewer failed.");
		if (expired(doc)) {
			const reason = doc.status === "queued" ? `The master started no reviewer on ${doc.model} within ${REQUEST_TTL_MS / 60000} minutes.` : `The reviewer on ${doc.model} gave no result within ${REQUEST_TTL_MS / 60000} minutes.`;
			await fail(doc, reason);
			throw new Refused(reason);
		}
		if (Date.now() >= until) throw new Waiting(`The reviewer on ${doc.model} is ${doc.status}. Run gary reviewer wait ${id} again.`);
		await new Promise((r) => setTimeout(r, Math.min(POLL_MS, Math.max(until - Date.now(), 1))));
	}
}

async function startCmd(id, out) {
	const session = oneLine(out.session, 300);
	if (!session) throw new Error("--session must name the session that runs the reviewer");
	const doc = await known(id);
	if (doc.status !== "queued") throw new Refused(`The request is ${doc.status}${doc.reason ? `: ${doc.reason}` : ""}. Start no session for it.`);
	await writeRequest(stateDir(), { ...doc, status: "started", session, startedAt: new Date().toISOString() });
	return { ok: true, id, status: "started" };
}

async function doneCmd(id, out) {
	const doc = await known(id);
	if (doc.status === "done") return { ok: true, id, status: "done", out: doc.out };
	if (doc.status === "failed") throw new Refused(`The request failed already: ${doc.reason ?? "no reason"}. The worker no longer waits for it.`);
	// A session that could not write the file answers with its findings
	if (!hasText(doc.out) && out.reply !== undefined) {
		const reply = jsonFromReply(readFileSync(fileArg(out.reply, "reply"), "utf8"));
		if (reply && reply.toLowerCase() !== "done") await writeFile(doc.out, reply + "\n");
	}
	if (!hasText(doc.out)) {
		await fail(doc, `The reviewer on ${doc.model} ended without findings.`);
		throw new Refused(`The reviewer wrote nothing to ${doc.out}. The request is failed.`);
	}
	await writeRequest(stateDir(), { ...doc, status: "done", finishedAt: new Date().toISOString() });
	return { ok: true, id, status: "done", out: doc.out };
}

async function failCmd(id, out) {
	const reason = oneLine(out.reason, 300);
	if (!reason) throw new Error("--reason must say in one line why the reviewer did not run");
	const doc = await known(id);
	if (doc.status === "done" || doc.status === "failed") throw new Refused(`The request is ${doc.status} already.`);
	await fail(doc, reason);
	return { ok: true, id, status: "failed", reason };
}

export async function main(argv) {
	const [command, ...args] = argv;
	let outcome;
	let code = 0;
	try {
		const { out, rest } = parse(args);
		if (command === "request") {
			if (rest.length) throw new Error(USAGE);
			outcome = await requestCmd(out);
		} else if (command === "wait") outcome = await waitCmd(idArg(rest), out);
		else if (command === "start") outcome = await startCmd(idArg(rest), out);
		else if (command === "done") outcome = await doneCmd(idArg(rest), out);
		else if (command === "fail") outcome = await failCmd(idArg(rest), out);
		else if (command === "list") {
			if (rest.length) throw new Error(USAGE);
			outcome = { ok: true, instance: instanceName(), requests: await listRequests(stateDir()) };
		} else throw new Error(USAGE);
	} catch (e) {
		code = e instanceof Refused ? 3 : e instanceof Waiting ? 5 : 1;
		outcome = { ok: false, ...(e instanceof Refused && { refused: e.message }), ...(e instanceof Waiting && { waiting: true }), result: e.message };
	}
	console.log(JSON.stringify(outcome));
	process.exitCode = code;
}
