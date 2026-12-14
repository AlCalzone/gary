# Gary: routes

This file is the part of the Gary contract that agents need to write the routes of an item doc: who acts, the accounts, the route types and the actions. [items.md](items.md) holds the item doc, its categories and its checks. Each of the two fits in one Read. [SPEC.md](../SPEC.md) holds the rest, for work on Gary itself. SPEC.md is too large for one Read. To follow a section this file names that is in neither file, find it with `grep -n '^#' <core>/SPEC.md` and read only that section, with offset and limit.

The examples use the project `acme/widgets`, the maintainer `octocat` and the bot `widgets-bot`.

## Who acts

Every route has an actor in `as`.

- `"me"`: the maintainer acts on GitHub under their own account. The board never does it for them. The button copies the route's text and opens the right GitHub page. The maintainer pastes and presses the final button there. This covers replies to people, every close and merge, also when they carry a comment.
- `"bot"`: the server executes the route after the click, as the bot or, in `own` mode, under the maintainer's login. See Accounts.
- `"agent"`: the click queues a request. The master session picks it up within seconds and an agent does the work. What it pushes or posts goes out as the bot.

The server serves every route with `actor`, who acts after a click in the current account mode: `me`, `bot`, `own`, `agent` or `unavailable`. A move to a repository carries `actors` with one entry per button.

## Accounts

`me` is the maintainer's GitHub login. `gh` acts for the maintainer with the login stored by `gh auth login`. `bot` is a second account with its own token, or `null`. The account mode follows from the config:

- `bot`: a bot is configured. Every GitHub write of Gary's code runs as the bot.
- `own`: no bot, `allowOwnTokenPushes: true`. Bot routes without a prefill run under the maintainer's stored login after a check that this login is `me`.
- `none`: no bot, `allowOwnTokenPushes: false`. Gary's code writes nothing to GitHub, except `request_review` for a review bot's review.

Rules:

- Without a bot, every route that would run as the bot becomes prefill for the maintainer where a prefill exists: reply, request_logs, reopen, a follow-up issue, a review body, the close of a move. Routes without a prefill (inline review comments, transfer, chores) are offered only in `own` mode, and the card shows the maintainer's avatar.
- Agent routes that push (`address_review`, `take_over`, `revise`, `drive`, `format`, a fix) need the `bot` or `own` mode. Otherwise the routine does not offer them and the server refuses them. The same holds for the API edit, which the server commits itself.
- `request_review` with `reviewer: "copilot"` or the login of a review bot with `trigger: "request"` runs under the maintainer's login in every mode, after the check that the login is `me`, or with `as: "bot"` under the bot's token. The helpers in `scripts/lib/gh.mjs` send only that one mutation or REST request.
- A review bot with `trigger: { comment }` gets its comment from `postReviewTrigger` in `scripts/lib/gh.mjs`, under the same account as a review request. It posts exactly the profile's text and takes nothing from a request, an item or an agent. Only `gary fix-review start`, `gary pr-watch review` and the server's request after an API edit call it. No `gary action` and no MCP tool reaches it.
- `request_review` with `reviewer: "maintainer"` runs under the account of the current mode like every other write. In the `own` mode that account is the maintainer's own login, so the request is skipped. In the `none` mode it is refused.
- With `escalateAs: "me"`, a click on the escalate button of a `move` to `issue` route posts the profile's `botCommands.escalate` on the discussion under the maintainer's login, in every mode, after the same login check. See "Escalate". With a bot configured, these helpers are the only code that reaches the maintainer's login.
- The bot commands are the values of `botCommands` and the trigger comments of `reviewBots`. No text the bot posts and no text an agent writes may contain one. Code checks it in `gary action`, the item check, the API edit, the answers to findings and the review drafts of a contributions instance, which check the trigger comments of every maintainer instance. The escalate button and `postReviewTrigger` are the only places a command is posted.

## Routes

A route is one way to resolve an item. The agent builds each dialog from typed route cards. It picks which cards appear, their order and their content. The page controls the look. The server controls what a click may do.

```jsonc
{
  "id": "r1",
  "type": "close",                 // see the table
  "title": "Close: fixed in 2.3.1",   // at most 60 characters, same format as `hint`
  "why": "One sentence on when to pick this route.",   // optional
  "as": "me",                      // me | bot | agent. Must be allowed for the type
  "params": {},
  "text": "",                      // draft, editable on the board
  "recommended": true,             // exactly one route per item
  "callout": ""                    // optional warning shown on the card
}
```

Rules:

- An item has 0 to 4 routes. With routes, exactly one is `recommended`. Its `title` equals the item's `hint`.
- An item without routes is not shown on the board. Nothing to do means not on the list. Two cases: it needs analysis first (`reviewDepth` is not `full`, or a review thread is `unjudged`), and the routine analyzes it on its own without a click, within `maxFullReviewsPerRun`. Or nothing can be done until someone else acts, and it returns when it changes on GitHub. Never write a placeholder route for these.
- The dialog shows the recommended route expanded. Every other route is one line with its title and expands on click.
- A card whose action is done collapses on its own, once, at the moment the state arrives: a bot route that ran, an agent route that was queued or taken, and a used `as: "me"` route. Its header row then shows a check and the confirmation on the right: "Done · view on GitHub" with the link, "Requested", "The agent took this on", or "Copied and opened, 21:42". The row is muted and has no dismiss "x". No other card opens in its place. The maintainer can expand it to see what was sent, read-only. A card they expand afterwards stays open, and on a fresh page load done cards start collapsed. A failed or refused action never collapses. A used `as: "me"` card with an unused label or answer button stays expanded until the maintainer closes it, and a done label or answer shows in the collapsed header as words, like "Label added".
- A finding with `routeId` belongs to that route. The card shows the finding as its reason. Findings without `routeId` stay in the collapsed findings list.
- Routes never contain "hide", "dismiss" or "snooze". The dialog footer has those.
- "Analyze again" is a footer action next to Snooze, never a route. A click reveals a full-width note field of 3 to 4 rows and a send button.
- Every finding, in the findings list and on a route card, has a quiet "Reply" link. It opens a small box under the finding, see "Answers to findings". While answers are written, the footer button reads "Send 2 answers and analyze again". It opens the note panel, so the maintainer can add instructions, and the panel's button "Send 2 answers to the agent" sends them.
- A card can have more than one button. Each button shows who acts. A card with buttons for different actors shows no actor on its header.
- A route without inputs (no text, no choices) is a compact row. The row carries the button. It does not expand.
- Canned texts come from `<profile>/templates/<name>.md`. The agent copies the template into the route's `text` and adapts it. The text stays editable on the card.

| type | allowed `as` | params | what the click does |
| --- | --- | --- | --- |
| `reply` | `me` (default), `bot` | `alsoLabel`: `{ add, remove }`, optional. `threadId`, optional, with `as: "me"` | `me`: copy `text`, open the thread, at the review thread `threadId` names when it is the `id` of an entry in `threads`. `bot`: post `text`. With `alsoLabel` see below |
| `request_logs` | `bot`, `me` | `alsoLabel`, as for `reply` | post `text`, a request for logs or details (template `request-logs`). `me` is accepted in every account mode and is always prefill |
| `close` | `me` | `reason`: `completed`, `not_planned`, `duplicate`. `duplicateOf`: number, with `duplicate`. `alsoAnswer`: `{ commentId, url, gist }`, discussions only | copy `text` when present, open the thread. The maintainer closes there with that reason. For a PR there is no reason. With `alsoAnswer` see below |
| `reopen` | `bot` (default), `me` | | `bot`: reopen, and post `text` first when present. `me`: copy `text`, open the thread |
| `merge` | `me` | | copy `text` when present, open the PR page |
| `review` | `bot`, `me` (in every account mode, always prefill of the body, no inline comments) | `event`: `approve`, `request_changes`, `comment`. `comments`: `[{ id, path, line, startLine, text, diffHunk, original, suggestion }]`. `diffHunk` holds the at most 12 diff lines the comment refers to, starting with its `@@` header, shown on the card and never sent to GitHub. A comment that proposes a change carries `suggestion`, the replacement text without a fence, and `original`, the exact text of lines `startLine`..`line` (or `line` alone) of the file at `reviewedSha`, joined with newlines. The server composes the GitHub body from `text` and `suggestion`. `line` is on the right side of a diff hunk at `reviewedSha`. `startLine` is optional, for a range | submit one PR review with `text` as the body and the checked `comments` inline |
| `address_review` | `agent` | | offered only where `drive` is: on PRs by a maintainer, a bot or Copilot, and on contributor PRs with `takenOver: true`. These are the PRs we control. Pushing our commits to any other contributor PR is always a take-over. Also offered only when every open thread has a verdict, and when the bot cannot push to the branch only if no thread needs a fix. The agent fixes or dismisses each open review thread per the maintainer's decisions, replies in each thread, resolves it and pushes to the PR branch |
| `follow_up` | `agent`, `bot`, `me` | `title` for an issue | `agent`: queued as `start_fix` with the route's `text` as instructions and `params.finding`. `bot`: file an issue with `title` and `text`, then link it in the thread. `me`: open GitHub's new-issue form with `title` and `text` filled in |
| `take_over` | `agent`, or `bot` for an API edit | `mode`: `push` (default), `replace`. For an API edit `via: "api"`, `edits` and `message`, see "API edit" | `push`: the agent finishes the PR in the contributor's PR with our commits, pushed as the bot. `replace`: it opens a replacement PR. `replace` is the exception and needs a `callout` that says why pushing is not possible. Only for contributor PRs that are not taken over (`takenOver` is not true). On every PR where `drive` is allowed, `take_over` is invalid: the validator rejects it and the server refuses the click, and changes there go through `revise`. On a contributor PR that is not taken over, open review threads are handled by a `take_over` with mode `push`, with the same per-thread decisions as `address_review`. After a take-over the item carries `takenOver: true`, and from then on `address_review`, `drive` and `revise` are allowed and `take_over` is not. A contributions instance has its own take-over, only `as: "agent"` in the push mode, on someone else's PR in a repo the maintainer owns, see "Take-over in your own repos" |
| `revise` | `agent`, or `bot` for an API edit | none. For an API edit `via: "api"`, `edits` and `message`, see "API edit" | the card and its button are called "Change". The agent changes a PR we already control by the instructions in `text` and pushes to the PR branch, as the bot or, with `allowOwnTokenPushes`, under the maintainer's login. `text` is required: it holds the agent's proposal, and the maintainer can edit it on the card. No params and no `mode`. It never opens a replacement PR and never sets `takenOver`. Offered exactly where `drive` is: on PRs by a maintainer, a bot or Copilot, and on contributor PRs with `takenOver: true`. It carries no thread decisions: open review threads stay with `address_review` and `drive`. Like a take-over it never merges, approves, closes or marks the PR ready. It may set the PR title, and on a PR by the bot also the description |
| `drive` | `agent` | `maxRounds`: 1 to 3, default 3 | the agent drives the PR on its own: address the open review comments by its own verdicts, push, ask the review bots, wait for all of them, repeat. It stops when no valid comment is left, after `maxRounds`, or when it is stuck. Offered only on PRs by a maintainer, a bot or Copilot, and on contributor PRs with `takenOver: true` |
| `format` | `agent` | | no text, no params, no input. Applies the project's autofix to the PR branch and pushes the result, as the bot or, with `allowOwnTokenPushes`, under the maintainer's login. Offered on any open PR whose `autofix` has `changes: true`, also on a contributor PR that is not taken over: running the project's own formatter is not a take-over, so neither `takenOver` nor the push rule of `address_review` and `drive` applies, and it never sets `takenOver`. Without a bot and without `allowOwnTokenPushes` it is unavailable. Without `autofixCommands` in the profile it does not exist |
| `move` | per button | `to`: a name from `relatedRepos`, `discussion`, or `issue` | Repo name, on an issue: two buttons, both bot. "Transfer" moves the issue. "Close, ask to reopen there" posts `text` (template `reopen-elsewhere`) and closes as not planned, for issues that lack the info the other repo needs. `discussion`, on an issue: `me`, opens the issue, the maintainer converts it there. GitHub has no API for it and it needs no reply. `issue`, on a discussion: `me`, copies `botCommands.escalate` and opens the discussion. With `escalateAs: "me"` a primary button posts the command under the maintainer's login, see "Escalate". Without that command the button copies nothing and opens the discussion, where GitHub's sidebar has "Create issue from discussion". Optional `issueKind`: `bug` or `enhancement` |
| `open` | `me` | `threadId`, optional | no text. Opens the thread on GitHub, at the review thread `threadId` names when it is the `id` of an entry in `threads`. For items the agent could not analyze, see `blocked` |
| `chore` | `bot` | `action`: `label`, `assign`, `ready`, `answer_discussion`, `react`, `update_branch`, `rerun_ci`, plus that action's params | run the action |

`alsoLabel` holds the labels a reply or log request also sets, like `{ "add": ["needs-info"] }`. Every label is one of the profile's `autoLabels`, at least one is named, and none is in both lists. When the maintainer posts the text themself, the card shows a second button next to the copy button. That button runs the `label` action with exactly the route's `alsoLabel`, as the bot, or under the maintainer's own login in `own` mode. It is refused without a bot and without `allowOwnTokenPushes`, while paused, when the settings are invalid, and when the thread is closed or merged. Newer comments do not block it. It has its own done state: the served route carries `labelDone: { status, result }` next to `done`, and a repeat answers 409. Its key is the labels and the item's `reviewedAt`. Its action doc has `part: "label"`, `labelHash`, `action: "label"` and the labels as `params`, and no `draftHash`. The button logs no decision. A bot route that also set labels records them in its action doc as `label: { params, status, result }`. A label failure after a successful post keeps the click done and answers `{ ok: true, result, warning: "Posted. The label could not be set: …" }`.

`alsoAnswer` names the comment a discussion close also marks as the answer: `commentId` is its node id, `url` its URL in the discussion, `gist` at most 200 characters of what it says. The card shows a second button next to the copy button, sent as `{ input: { part: "answer" } }` without `text` and `draftHash`. It runs `answer_discussion` with exactly the route's `commentId`, as the bot or under the maintainer's own login in `own` mode, and has the same rules as the label button, except that a closed discussion does not block it. The served route carries `answerDone: { status, result }`, its action doc has `part: "answer"` and `answerHash`.

## Actions

One implementation in `scripts/lib/actions.mjs`, used by the board server, `gary action` and the MCP server. Input: `{ instance, repo, action, kind, number, params, text }`. The server maps a clicked route to one or more of these. `instance` scopes the settings, the bot token and the profile. `repo` is the item's `repo`, by default the instance's one repo, and an action on a repo outside the instance's allowed list is refused. The freshness guard reads the thread of the item's repo the same way. `gary action` with an `itemId` takes kind, number and repo from the stored item doc.

GitHub actions, executed with `gh` under the account of the current mode (see Accounts):

| action | params | effect |
| --- | --- | --- |
| `comment` | | post `text` on the PR, issue or discussion |
| `merge` | `method` (`squash`, `merge` or `rebase`, default the profile's `mergeMethod`), `sha` | merge the PR. With `sha` the merge fails when the head moved since the review. The board never offers it |
| `ready` | | mark a draft PR ready for review |
| `close` | `reason` (`completed`, `not_planned`, `duplicate`), `duplicateOf` | optional `text` as comment first, then close. The board offers it only inside a `move` route |
| `review` | `event`, `comments: [{ path, line, startLine, text }]`, `sha` | one PR review with body `text` and inline comments |
| `create_issue` | `title` | open an issue with body `text`, returns its URL |
| `transfer` | `repo` | transfer the issue to a repository in the profile's `relatedRepos` |
| `update_branch` | `sha` | merge the base branch into the PR branch |
| `rerun_ci` | | restart the failed checks of the PR head |
| `reopen` | | optional `text` as comment first, then reopen |
| `request_review` | `reviewer` (`copilot`, the login of a review bot with `trigger: "request"`, or `maintainer`), `as` (`me`, default, or `bot`, only for a review bot) | `copilot`: request a Copilot review on the PR. It runs under the maintainer's own login, after the check that the login is `me`, or with `as: "bot"` under the bot's token. It needs `copilot` in `reviewBots`. A login: request that bot's review through REST `requested_reviewers`, under the same accounts. The profile must list the login with `trigger: "request"`. A bot with a trigger comment is refused: no action posts its comment, see "Review bots". `maintainer`: the account of the current mode requests the maintainer's review, see "The maintainer's review request". Neither is offered on the board: no route type maps to it, and a chore cannot run it |
| `label` | `add: []`, `remove: []` | change labels |
| `assign` | `assignees: []` | assign |
| `react` | `content` (`THUMBS_UP`, `HEART`, `HOORAY`, `ROCKET`, `EYES`), `commentId` (optional) | add a reaction to the comment, or to the thread itself without `commentId` |
| `answer_discussion` | `commentId` | mark a discussion comment as the answer |

Board-only actions, no GitHub call. The page applies them to the item file through the server:

| action | effect |
| --- | --- |
| `dismiss` | `hidden: true` until the item changes on GitHub. The board calls it "Hide until it changes" |
| `snooze` | `params.days`, sets `snoozedUntil` |
| `dismiss_route` | removes one route, see Routes. The server applies it through `/api/action` |
| `accept_proposal`, `dismiss_proposal` | decide a proposal, see Learning. The server applies them through `/api/action` |
| `request_reconcile` | ask for a reconcile pass, see "Reconcile". The server applies it through `/api/action` |
| `end_focus` | end the focus on the item without a summary, see "Focus". The server applies it through `/api/action` |
| `got_it` | a contributions instance's fyi item: sets `gotIt: { at }` and logs a done action doc, see "Contributions". The server applies it through `/api/action` |

Agent requests. The server writes them as queued action docs when their route is clicked. The page writes only the `reanalyze` doc of "Analyze again" without answers. With answers the server writes it, see "Answers to findings". The master session watches the queue between runs (`gary watch-queue` under the Monitor tool) and starts them within seconds. If the master is not running, the next hourly run picks them up:

| action | effect |
| --- | --- |
| `full_review` | run the full review for this item, outside the budget. With `params: { repo, number, by: "auto_review", reRequestedAt }` the PR's author re-requested the automatic review, and the worker ends with the post step of "Automatic first review". After the review rounds of a fix PR it carries `params: { repo, number, by: "fix", fixFor, outcome, ready, rounds, lastPushedSha }` and the reason the rounds ended as `text`, plus `trigger` after a round for feedback, see "Watched PRs". The PR may have no board item yet then, so the worker reads repo and number from the params. With `params: { repo, number, by: "api_edit", pushed: { action, sha } }` the server committed an API edit, and the review looks at the new head and ends in a route that decides the PR. `params.reviewBotRound` says that a review bot round on that head follows, and the item's `state` says so |
| `reanalyze` | `text` holds an optional maintainer instruction for the agent. `params.answers`, when present, holds the maintainer's answers to findings: `[{ finding, findingText, text }]`. Each answer is the maintainer's decision on that finding. `params: { by: "focus", focus: { endedBy, session } }` follows the end of a focus, and `text` carries the session's closing summary, see "Focus" |
| `start_fix` | attempt a fix with repro test and draft PR. Optional `text` holds instructions, `params.finding` the finding it came from. `params.askReporter` is true when the maintainer switched on "Ask the reporter to test": only then the PR body ends with one request to the reporter. A fix nobody clicked asks nobody |
| `address_review` | `params.decisions` as sent by the card. The agent fixes or dismisses each thread and pushes to the PR branch as the bot |
| `take_over` | `params.mode` `push` or `replace`, optional `params.decisions` as for `address_review`, optional `text` with instructions |
| `revise` | no params. `text` holds the instructions. The agent makes that change and pushes to the PR branch as the bot. It leaves the open review threads alone, never opens a replacement PR and never sets `takenOver` |
| `format` | `params.reviewedSha`, the head the autofix check ran on. `params.by: "auto_review"` marks the job the PR's author accepted, which `gary auto-review` queues and no click starts. The worker refuses when the PR head moved since, runs the profile's autofix and pushes only its changes. It never sets `takenOver` |
| `focus` | no params. The maintainer wants to handle the item 1 on 1 in an agent session. The master handles it itself and starts no worker, see "Focus". The server writes it through `/api/action` |
| `drive` | `params.maxRounds`. `params.by: "fix"` with `params.fixFor` marks the review rounds of a fix PR, which `gary fix-review start` writes and no click starts. `params.trigger` (`maintainer` or `others`) with `params.at` marks a round for feedback on a watched PR, which `gary pr-watch round` writes, with `params.by: "watch"` on a PR that is no fix PR. `params.after` (`revise`, `take_over`, `address_review` or `api_edit`) marks the review bot rounds that follow such a push, which `gary pr-watch review --after` or the server writes, see "Review bot rounds after a push". When it ends the agent writes `rounds: [{ n, fixed: ["…"], dismissed: [{ summary, reason }], open: ["…"] }]` into the item and the fitting routes: merge when nothing is open, otherwise a review or address_review card. The dialog shows the rounds as a short summary |

A worker that pushed writes `result`, the URL of its last commit, and `resultParts: { commits: [url], threads: [{ url, resolved }] }` into the action doc. The page shows a finished agent job by name, "Take-over done", "Change done", "Review addressed", "Drive done" or "Formatted", and its result as short text with links, like "Pushed 1 commit · replied in 1 thread, resolved". A doc without `resultParts` shows its `result` string, with GraphQL node ids removed. No text for the maintainer carries a node id.

Every action returns `{ ok, result }` and never throws past the entry point. `--dry-run` applies the account rules and the read-only lookups and returns the writes it would send instead.
