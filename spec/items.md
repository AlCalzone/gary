# Gary: items

This file is the part of the Gary contract that agents need to write an item doc: the categories, the day plan, the checks of `gary put` and the doc shapes. [routes.md](routes.md) holds the routes, who acts on them, the accounts and the actions. Each of the two fits in one Read. [SPEC.md](../SPEC.md) holds the rest, for work on Gary itself. SPEC.md is too large for one Read. To follow a section this file names that is in neither file, find it with `grep -n '^#' <core>/SPEC.md` and read only that section, with offset and limit.

The examples use the project `acme/widgets`, the maintainer `octocat` and the bot `widgets-bot`.

## Categories

Each item has exactly one `category`. It names the kind of move the maintainer makes. A contributions instance adds `fyi`, see "Contributions":

1. Act (`act`): something is due or time-critical. An item with a due date (see "Due dates"), a release blocker, a security report, a regression in the latest release.
2. Unblock (`unblock`): someone outside our side waits on the maintainer and cannot go on without them. A reporter who waits for the maintainer's answer or diagnosis, a contributor PR that waits for the maintainer's review, a question an agent asked the maintainer.
3. Land (`land`): the work is nearly done, and the maintainer's final step finishes it. A merge, an approval, closing a solved issue, finishing what Gary pushed or a job the maintainer asked for. A series of related items that together finish a feature counts too, see "Series".
4. Decide (`decide`): it needs the maintainer's judgment, and nobody waits actively. Design questions, feature requests, fix or won't fix, backlog `Implement:` cards, and what only real hardware can settle. A contribution that needs a design decision before a code review makes sense is `decide` too, even while its contributor waits.

`needsHardware: true` flags an item that cannot be reproduced with the project's test setup. It is no category. The row shows a quiet `hardware` chip.

`replyOwed: true` on an issue or discussion says that the thread needs an answer which its fix PR does not give. The item then stays in the day plan while the fix PR is a draft or open. It needs a recommended `reply` route. Without the flag a fix in progress takes the item out of the plan.

Items written before categories carry `section`. The validator, `gary put`, the server and the page map it: `active` to `unblock`, `easy` and `almost` to `land`, `review` to `unblock` for an item with `authorType: "contributor"` and to `land` otherwise, `deferred` to `decide`, and `hardware` to `decide` with `needsHardware: true`. `gary put` writes the mapped form. The routine's rule hash changes with the rule files, so every open item is classified again once (routine skill, step 4b).

### Due dates

A due date comes only from GitHub, attached to the issue or PR: its milestone's `dueOn`, or a date field of one of its GitHub Projects (v2) items whose name is in the profile's `dueDateFields`, matched without regard to case. The earliest one wins. Text in the thread never sets one. The snapshot puts `dueAt` (`YYYY-MM-DD`) and `dueSource`, like `milestone 2026.12` or `project "Roadmap" · Target date`, into the entry and its `facts`. Reading project items needs the `read:project` scope. The snapshot checks it with one small query per run and skips project dates without it. `gary doctor` says so. Discussions have neither milestones nor project items.

### Series

A series is a group of related open items that together finish one feature. The snapshot finds it from GitHub facts only:

- Stacked PRs: a PR whose base branch is the head branch of another open PR in the repository builds on it.
- Sub-issues: an issue follows its parent issue.
- A PR that closes an issue of such a series joins it, after that issue.

Wording like "part 2 of 3" or "part of #1234" never makes a series on its own. Each item of a series carries `series: { id, title, position, size, unready? }`: the id and title of its first item, its own place, and the number of items. A draft PR without its own entry still counts as a part. `unready` is the number of PRs in the series that cannot be merged yet: a draft, conflicts, failing CI or requested changes. It is absent when every PR could be merged. While it is set, no part of the series recommends `merge`, and `gary put` refuses an item that does. `merge` may be an alternative route. The order follows the links: a base before the PR stacked on it, a parent before its sub-issues, and the number where the links leave it open. `gary item` takes the series from the last snapshot.

## Day plan

The board shows three groups, filled from category, effort and due date:

- "Quick & Easy": every item with `effortMinutes` of 2 or less, whatever its category, and every `act` item due within 2 days or overdue.
- "Afterwards": the other `act`, `unblock` and `land` items, and `decide` items someone outside waits on (`waitingOn: "us"`). Without `waitingOn`, a `waitingDays` counts as waiting.
- "When you have time": the other `decide` items, the other `fyi` items of a contributions instance, and snoozed items.

Within a group the page ranks: items with a due date come first, the earliest first. Then items by outside contributors and reporters who wait on us for at most `activeMaxWaitDays`. Then work the maintainer asked for that finished (an agent job of the maintainer's like a take-over, a change, an address-review, a drive, a format or a fix, done, or an item whose `pushed.sha` equals its `reviewedSha`). Then the other items by outside contributors and reporters, like one with an older wait. An issue with `reportedBy` counts as that contributor's, whoever created it. The maintainer's own and bot work comes last. An `fyi` item ranks with the maintainer's own work whoever opened it, because nobody waits on news. Within those the lowest `effortMinutes` comes first, then `priority`, then the newest `updatedAt`. Snoozed items come last. The items of one series sit next to each other in their group, in series order, at the place of the series' first unfinished item. An item that is handled or gone no longer counts, so the next item gives the series its place.

## Validation

`gary put` and `gary validate` check an item against these rules. A broken rule refuses the write and lists every problem.

- The required fields are present and every enum holds one of its values: `kind`, `number`, `title`, `url`, `author`, `authorType`, `category`, `priority`, `effortMinutes`, `reviewDepth`, `state`, and where present `ci`, `mergeable`, `reviewDecision`, `classifiedBy`, `waitingOn`, thread verdicts and finding severities. An old `section` is mapped first, see "Categories", and an unknown one is refused. `needsHardware` is true or false. `reportedBy` is a login, only on an issue. `replyOwed` is true or false, and true only on an issue or discussion with a recommended `reply` route. `dueAt` and `dueSource` come together, an ISO date and a string of at most 200 characters. `series` is `{ id, title, position, size }` with `size` at least 2 and `position` from 1 to `size`. `repo` is present and one of the instance's repos. The id matches the opaque id pattern. An item without routes needs no `priority`, because the routine ranks only items with routes.
- `priority` is a whole number from 0. An item with routes needs one, an item without routes may have none. A replace keeps the stored `priority` when the doc has none. A new item, or one that had no routes before, has none stored, and its refusal says to set `priority` in the doc.
- 0 to 4 routes with the ids `r1` to `r4`, each id once. With routes, exactly one is `recommended`, and `hint` equals its title and has at most 60 characters. An item without routes needs no hint.
- No routes while a thread is `unjudged`.
- Every route's `as` is allowed for its type and is not `unavailable` in the current account mode.
- A `review` route with a preset `event: "comment"` is a warning, except on a PR by a bot: a review with something for the contributor is a change request.
- `address_review` only when every thread has an id and a verdict, and only where `drive` would be accepted. `drive`, `take_over` and `revise` only where the server would accept them: `take_over` only on a contributor PR that is not taken over, `revise` only where `drive` is allowed, with a non-empty `text` and no params.
- On a PR whose snapshot entry lists `sensitiveFiles` and no `sensitiveOurs`: no `address_review`, `drive` or `format`, and `take_over` and `revise` only as an API edit. On a PR whose entry lists no sensitive files, no API edit. The same holds when the entry lists them with `sensitiveOurs`: no API edit, with the checkout routes under their usual rules. Without an entry neither is checked. An API edit passes the limits in "API edit" that need no GitHub read, has `as: "bot"`, and needs a 40-character `reviewedSha`. A `revise` as an API edit may have an empty `text`.
- `pushed` is `{ action, sha, at }` on a PR. While `pushed.sha` equals `reviewedSha`, the agent's push made the current head, and the item needs at least one route that decides the PR: `merge`, `review`, `revise`, `address_review` or `close`. A `reply` that reports the push is not one. This holds while CI still runs on the new head: the route then carries a callout that says so.
- An item with `blocked` has exactly one route, of type `open`. An `open` route has no text and no params, and is allowed without `blocked` too.
- No route whose type is in the item's `dismissedRoutes`. The message names the dismissed route and its reason. `move` targets are in `relatedRepos`. A `move` to `issue` needs a discussion that the refresh did not find closed, the profile's `botCommands.escalate`, and an `issueKind` of `bug` or `enhancement` when it has one. `discussionCategory` is a non-empty string and only on a discussion. Chores name a chore action.
- No text the bot would post contains a bot command: a `botCommands` string or a trigger comment of `reviewBots`.
- Every `findings[].routeId` names a route of the item.
- `findings[].id`, when present, is 1 to 40 letters, digits, `-` or `_`, and no two findings of an item share one.
- `findings[].certain` is true or false. A finding with `certain: true` needs `evidence`, the concrete case that shows the problem, in at most 400 characters. A `question` or an `idea` is never certain.
- `effortMinutes` is required and one of 1, 2, 5, 10, 15, 30, 60 and 120. The message names the allowed values.
- `params.alsoAnswer` only on `close` routes of items with `kind: "discussion"`, with a node id, a `url` that starts with the item's `url` and `#`, and a `gist` of at most 200 characters.
- `handled` is `{ at, routeId, routeType, verified }` with a `verified` from its list. `fixFor` only on PRs, as `{ itemId, ref }`.
- No `follow_up` with `as: "agent"` while the item's fix state is `working`, `draft` or `open`. `gary put` and `gary validate` compute it like the server.
- `lastEventUrl`, when present, starts with the item's own `url` followed by `#`.
- On a PR whose snapshot entry is a draft without `garyFix`: only `reply` routes, no `reviewDepth: "full"` and no `wants`.
- `params.alsoLabel` only on `reply` and `request_logs`, as `{ add?, remove? }` with at least one label, every label in `autoLabels`, and no label in both lists.
- `autofix`, only on PRs, is `{ changes, files, lines, tools }` with `changes` true exactly when `files` is above 0. A `format` route needs `autofix.changes: true` and a `reviewedSha`, and has no text and no params. Both `autofix` and the `format` route need a non-empty `autofixCommands` in the profile, and the server refuses a `format` click without it.
- `wants` is `{ labels?: { add?, remove? }, assignees? }`. Every label in it is one of the profile's `autoLabels`, no label is both added and removed, and `wantsReason` is required with `wants` and refused without it.
- A review comment with `suggestion` has `original` with exactly `line - startLine + 1` lines (1 without `startLine`), no ```` ```suggestion ```` fence in `text`, and a `diffHunk`, when present, that starts with `@@`.

A `review` that approves or a `merge` route while a thread is judged `valid` is a warning on stderr, not a refusal. So is a review comment without `suggestion` whose `text` holds a suggestion fence, the old form.

## Database

One JSON file per doc under each instance's `<state>/board/`. Item ids are opaque, matching `^[a-z0-9][a-z0-9._-]{0,99}$`, and no code derives a repo, kind or number from one. Maintainer instances keep ids like `pr-12`. Outside one instance an item is addressed as `{ instance, id }`. The routine writes items and `meta.json` with `gary put`: a full item replaces the stored one, a partial update uses `--merge`. The server writes them on clicks and pushes every file change to the open page.

Every writer replaces a file atomically: it writes a temporary file in the same directory, then renames it over the target. Readers never see a half-written file. There are no versions. A writer that updates an item re-reads the file right before writing and keeps fields the other side owns.

### `items/<id>.json`

`id` is `pr-<n>`, `issue-<n>` or `disc-<n>`.

```jsonc
{
  "repo": "acme/widgets",          // required, one of the instance's repos
  "kind": "pr",                    // pr | issue | discussion
  "number": 512,
  "title": "…",
  "url": "https://github.com/…",
  "author": "someone",
  "authorType": "contributor",     // maintainer | bot | copilot | contributor
  "reportedBy": "someone",         // optional, issues, from the snapshot: the contributor whose discussion became this issue
  "labels": ["bug"],
  "isDraft": false,
  "ci": "passing",                 // passing | failing | pending | none   (PRs), see "CI state" under Snapshot
  "ciOptionalFailing": ["Verify"], // PRs, from the snapshot: the failing optional checks, see "CI state" under Snapshot. Absent without any
  "category": "land",              // act | unblock | land | decide, see Categories. A contributions instance adds fyi
  "newsAt": "ISO",                 // contributions, fyi only: the newest relevant event its state reports
  "gotIt": { "at": "ISO" },        // contributions, the maintainer's: their last "Got it" on the board
  "needsHardware": false,          // optional: only real hardware can settle it
  "replyOwed": true,               // optional, issues and discussions: the thread needs an answer its fix PR does not give, so the fix does not park it
  "dueAt": "2026-11-24",           // optional, from the snapshot: the due date GitHub has for the item
  "dueSource": "milestone 2026.12",   // with dueAt: where GitHub has it
  "series": { "id": "pr-511", "title": "…", "position": 2, "size": 3 },   // optional, from the snapshot, see Series
  "waitingOn": "us",               // optional, from facts.waitingOn: us | them | nobody
  "priority": 2,                   // the agent's rank, used after the page's own keys, see Day plan
  "effortMinutes": 5,              // estimated maintainer time to read up and decide: 1, 2, 5, 10, 15, 30, 60 or 120
  "waitingDays": 12,               // optional: days an outside question or request has gone unanswered
  "updatedAt": "ISO",              // GitHub updatedAt
  "reviewedAt": "ISO",             // when the agent last looked
  "reviewedSha": "abc123",         // PR head at review time
  "reviewDepth": "full",           // quick | full | pending
  "state": "One sentence, at most 25 words: what the maintainer has to decide or do.",
  "story": "…",                    // 3 to 5 sentences: what happened so far, for someone who has not read the thread
  "hint": "Reply: PR welcome",     // suggested action, at most 60 characters, shown in the list
  "mergeable": "mergeable",        // PRs, from the snapshot: mergeable | conflicting | unknown
  "openThreads": 2,                // PRs: unresolved review threads, from the snapshot
  "autofix": { "changes": true, "files": 2, "lines": 14, "tools": ["eslint", "prettier"] },   // PRs, optional: what the project's autofix would change at reviewedSha. Formatting and lint are not findings
  "reviews": [                     // PRs: one per reviewer, copied from the snapshot's reviewSummary, plus one "pending" entry per requested reviewer
    { "author": "octocat", "isBot": false, "state": "approved", "submittedAt": "ISO", "url": "…", "openThreadCount": 0 }
  ],
  "threads": [                     // PRs: unresolved review threads with the agent's judgement
    { "id": "PRRT_…", "author": "copilot-pull-request-reviewer", "isBot": true, "path": "…", "line": 120, "url": "…",
      "summary": "One line: what the comment asks for.", "verdict": "valid", "note": "One sentence of reasoning." }
  ],                               // verdict: valid | optional | wrong | unjudged
  "reviewDecision": "pending",     // PRs, from the snapshot: approved | changes_requested | pending
  "isAnswered": false,             // discussions, from the snapshot
  "discussionCategory": "Feature Requests",   // discussions, from the snapshot: the category's name on GitHub. Items written before categories carry it in `category`
  "solved": false,                 // issues and discussions: the agent thinks it is resolved
  "findings": [                    // optional, full reviews only
    { "id": "f1", "severity": "blocker", "text": "…", "ref": "src/…:123", "routeId": "r2" },   // blocker | major | minor | idea | question. id and routeId are optional. id is 1 to 40 letters, digits, "-" or "_", unique in the item
    { "severity": "major", "text": "…", "ref": "…", "certain": true, "evidence": "The value 200 passes the range check and the device rejects it." }   // certain and evidence are optional. Only such a finding may go out in an automatic review
  ],
  "walkthrough": {                 // optional, PRs with a full review: the PR for a reader who has not seen it. Today only review drafts write it, see "Review drafts"
    "why": "…",                    // why the current code is not enough, at most 400 characters
    "what": "…",                   // what the PR does, at most 400 characters
    "how": [ { "text": "…", "path": "src/…", "line": 42 } ]   // 1 to 6 steps: how the changed pieces fit. path is a changed file, line a line of the diff's right side. The server serves each step with `url`, its link into the diff
  },
  "routes": [ … ],                // see Routes
  "pushed": { "action": "take_over", "sha": "…", "at": "ISO" },   // PRs: our last push and the head it made, by an agent or by an API edit. action is take_over, revise, address_review, drive or format
  "takenOver": false,              // PRs: true after a take_over ran, also as an API edit. Allows `drive`, `address_review` and `revise` on a contributor PR
  "lastEventUrl": "https://github.com/…/issues/12#issuecomment-123",   // optional, copied from the snapshot's facts.lastEventUrl. The board opens the thread there, at its bottom
  "classifiedBy": "fast",          // optional, the agent's: fast | standard | full, the tier that wrote this item
  "analyzedBy": "fallback",        // optional: a safety filter stopped the `review` model's triage and the fallback model did it, see "Models". Only value "fallback"
  "blocked": { "reason": "safety_filter", "at": "ISO" },   // optional: the agent could not analyze the item. reason: safety_filter | failed. A successful triage writes the item without it
  "rounds": [                      // PRs: written when a drive ended
    { "n": 1, "fixed": ["…"], "dismissed": [ { "summary": "…", "reason": "…" } ], "open": ["…"] }
  ],
  "links": [ { "label": "Draft fix", "url": "…" } ],
  "hidden": false,                 // set by dismiss, cleared by the routine when updatedAt changes
  "snoozedUntil": null,
  "dismissedRoutes": [             // set by dismiss_route, never cleared by the routine
    { "type": "close", "title": "Close: fixed in 2.3.1", "reason": "Not fixed for them yet", "at": "ISO" }
  ],
  "findingAnswers": [              // the maintainer's answers to findings, see "Answers to findings". Kept on replace
    { "finding": "f1", "findingText": "…", "text": "Yes, 0x00 means off.", "at": "ISO" }
  ],
  "wants": { "labels": { "add": ["needs-info"], "remove": [] }, "assignees": ["octocat"] },   // optional, the agent's: labels and assignees it would set. Replaced with the doc
  "wantsReason": "One sentence.",  // required with wants
  "handled": { "at": "ISO", "routeId": "r1", "routeType": "reply", "verified": null },   // the maintainer's, see below
  "live": { "state": "closed", "checkedAt": "ISO" },   // set by a refresh that found the thread closed or merged. The next snapshot drops the item
  "visited": { "at": "ISO", "kind": "review", "state": "approved" },   // set by a refresh: the maintainer's newest review or comment on GitHub after they opened the item from the board, see "Items on the server" in SPEC.md
  "fixFor": { "itemId": "issue-23", "ref": "acme/widgets#23" }   // code-owned, PRs: the item this Gary fix PR is for, with `ref` naming that item, from <state>/fixes.json. The server serves it from the records. It follows a move to an issue
}
```

`handled` says the maintainer acted on the item. The server sets it when the maintainer reports a prefill button (`/api/decision`), when a bot route or a second button ran, and when an agent route was queued. `verified` is `null` (not checked), `"closed"`, `"merged"`, `"commented"` (a comment by `me`, a maintainer or the bot newer than `at`), `"labeled"` (the route's labels are on the thread) or `"unchanged"`. A posted text sets `"commented"`, a label `"labeled"`, a queued agent job `null`. It is a maintainer field like `hidden`: a replace keeps it, `gary put --merge` with `{ "handled": null }` clears it.

### `actions/<id>.json`

`id` is `<itemId>-<timestamp>`.

```jsonc
{
  "itemId": "pr-512",
  "routeId": "r1",                 // the clicked route
  "route": "review",               // its type
  "draftHash": "…",                // the draft the maintainer saw
  "edited": false,                 // whether the maintainer changed the text
  "action": "review",              // the GitHub action or agent request it ran or queued
  "params": {},
  "text": "",
  "status": "queued",              // queued | done | failed
  "via": "server",                 // server for GitHub actions, API edits and link_issue, queue for agent requests
  "createdAt": "ISO",
  "finishedAt": null,
  "result": ""                     // URL of the created comment, or the error message
}
```

The server writes an action file for every bot or agent click, and for the escalate button, whose doc has `action: "escalate"` and `as` with the maintainer's login. A GitHub action gets `status: "done"` or `"failed"` and `via: "server"`. A failed one stays failed: nothing retries it. Agent requests always get `status: "queued"` and `via: "queue"`. This gives the routine a log of what the maintainer decided. The one other done write is `link_issue`, which code logs without a click under `<itemId>-linked-<other item id>`, see "Fix PRs of an escalated discussion".

The maintainer's fields in an item are `snoozedUntil`, `hidden` and `dismissedRoutes`. The routine keeps them when it rewrites an item, and `gary put` carries them over in replace mode. It clears `hidden` only when the item changed on GitHub since the last run, and it never clears `dismissedRoutes`.

### `meta.json`

```jsonc
{ "lastRunAt": "ISO", "lastRunSummary": "…", "pendingReviews": 12, "staleIssues": 240, "staleDiscussions": 500,
  "rulesHash": "…",                // optional: the `hash` of `gary rules-hash` in the last run
  "rulesPending": ["pr-12"] }      // optional: item ids still to triage again under the current rules
```

`gary put meta` refuses a `rulesHash` that is not a non-empty string of at most 200 characters, and a `rulesPending` that is not a list of item ids.
