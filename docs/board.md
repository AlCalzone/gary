# Working with the board

The board is at `http://gary.localhost:<port>/` or `http://127.0.0.1:<port>/`. The port is in `~/.config/gary/config.json`, 7878 by default.

![The board with two projects](images/board.png)

## The plan

The tab "All" combines your projects. Each project also has its own tab. In "All", an item shows its full ref, like `acme/widgets#412`.

Items are grouped by the attention they need: "Quick & Easy", "Afterwards" and "When you have time". Each item carries one of four categories:

- **Act**: something is due.
- **Unblock**: someone waits on you.
- **Land**: work that is nearly done.
- **Decide**: a question nobody actively waits on.

An item with nothing to do is hidden. It comes back when it changes on GitHub.

An issue or discussion with a fix in progress leaves the groups too. The line "Has a fix in progress" lists it until the fix PR is merged or closed, or the reporter writes again.

## An item

Each item has a verdict, a story of what happened so far, and cards with suggested actions. One card is recommended.

![A PR with a prepared review](images/item.png)

A card shows who acts after your click:

- **You**: replies to people, every close and every merge. The board copies the text and opens the thread on GitHub. You post or merge there.
- **The bot**: reviews with inline comments, requests for logs, labels, transfers. Anything that posts text asks for a second confirm.
- **The agent**: work that takes a session, like a fix with a test, a take-over of a contributor's PR, or addressing review comments.

A finished card collapses and shows its confirmation, like "Done · view on GitHub". An item you handled waits in the line "Handled, waiting for the next run".

## When a suggestion is wrong

Dismiss the card and say why. The agent never offers that kind of action on the item again.

"Analyze again" sends the item back to the agent. You can add a note or answer the agent's open questions first.

## Reviews

On a review card you can uncheck inline comments and edit their text. A suggested code change stays as the agent wrote it.

A review with a finding goes out as "Request changes". A clean PR gets an approval. A switch on the card picks another type.

For each open review thread you choose Fix or Dismiss. Only comments the agent judged valid start on Fix.

Gary's reviews never list formatting problems. When the project's formatter would change a PR, the item shows a badge and a "Format" card. That card commits exactly those fixes to the PR, without taking it over. This needs `autofixCommands` in the profile, see [configuration.md](configuration.md#format-check).

After the agent pushed to a PR, the item offers the decision: merge, a review with what is left, or another pass.

## Replies

A reply card copies the text and opens the thread. You post it yourself.

![An issue with a prepared reply](images/reply.png)

A reply that asks the reporter for something has a second button that also sets the project's "waiting" label. When you post without it, the next run sets the label.

## Fixes

A "Start fix" card starts an agent that writes a failing test, the fix and a draft PR.

The switch "Ask the reporter to test" is off by default. Without it, a fix PR mentions nobody.

Gary can also start fixes for clear bugs on its own, see [safety.md](safety.md#fixes-without-a-click).

## FYI items

An FYI item on the contributions tab has one button, "Got it". It hides the item until there is news again.

It can also mark the thread's notification as done in your GitHub inbox, see [configuration.md](configuration.md#your-contributions-elsewhere).

## Review drafts

On the contributions tab, a PR that asks for your review can carry a review draft. The dialog shows a short walkthrough of the PR: why the current code is not enough, what the PR does, and how the changed files fit, each step linked into the diff. The review card has the findings as inline comments, which you can uncheck or edit, and the verdict Gary suggests. A clean PR gets a plain approval.

"Prepare pending review on GitHub" creates a pending review under your login and opens the PR's files view. Only you see it. You submit it there with the verdict the card names, or discard it. When no draft started by itself, the dialog says why and offers "Prepare review". See [safety.md](safety.md#your-pending-reviews).

## Your own PRs on the contributions tab

When a reviewer asks for a code change on a PR you opened, the card is "Drive", with the change as instructions you can edit. Failing CI caused by the PR and merge conflicts get one too. A click queues an agent. It makes the change in its own worktree and pushes one commit to your PR's branch under your login. It posts nothing. The item then drafts your reply to the reviewer.

Such a PR also has "Focus" in the footer. The session works on the PR's branch in a worktree of Gary's, or joins the session that already has the branch checked out.

Gary offers neither when someone else has commits on the branch, or your login cannot push to it. See [safety.md](safety.md#pushes-to-your-own-prs).

## Take-overs on the contributions tab

Someone else's PR in a repo you own can carry a "Take over" card next to your review. It has the change as instructions you can edit, and the button's tooltip says where the commits go: "An agent changes this PR and pushes commits to alice's branch under your GitHub login". A click queues an agent. It makes the change in its own worktree of your clone, runs nothing from the branch and pushes its commits to the contributor's branch. It posts nothing. The item then says what the agent changed and drafts your approval with a note for the contributor, which you post yourself.

Gary never suggests the take-over as the first card. It offers none when the PR changes a sensitive file like a workflow or an agent instruction file, or when the fork allows no edits by maintainers. A take-over gets no Focus. See [safety.md](safety.md#take-overs-in-your-own-repos).

## Reviewing on GitHub

You can open an item on GitHub and handle it there. When you return to the board tab, Gary checks the item. A merged or closed item moves to "Handled, waiting for the next run".

## Focus

Focus works on one item 1 on 1 with an agent. The button sits in the footer of every item. On the contributions tab, the session of your own PR may push to it. On every other thread there, the session reads and discusses with you, and pushes nothing.

1. The master session looks for a session that already works on the item, like the one with its PR branch checked out. Otherwise it starts a new one in a new worktree.
2. The session reads Gary's analysis, posts a short summary and waits for you.
3. When you tell the session you are done, it sends Gary a summary. Gary analyzes the item again with it. In T3 Code the session also settles its thread.

The session follows Gary's rules. It acts as the bot and drafts text in your name for you to post. It never merges. It posts under your account only when you tell it to.

Gary holds the item meanwhile. No worker, review round or push touches it. The item stays in your plan with the chip "In focus" and a link to the session.

A session that has been quiet for 30 minutes shows as "Focus paused", with "Resume" and "End focus". Gary still touches nothing until you click one of them or archive the session.

## Talk to Gary

Click the Gary logo in the header to chat with Gary. Ask how a setting works, have Gary change one, or tell it what to do with items, like "Mark all FYI items for merged PRs as Got it" or "Snooze everything from dependabot for 3 days". For a request about many items, Gary lists what matches before it reports what it did.

Gary uses the board's own buttons for that: Got it, snooze, hide, show again, dismiss a card, Analyze again and a full review. It never posts on GitHub. For a reply or a review it points you to the item's card.

The master session hands your message to a chat session, so the answer takes a moment. When the master is not running, the dialog says so. Your message then waits for the next hourly run. There is one chat at a time, and every open board shows it. It stays when you close the dialog or reload the page. "New chat" archives it and starts over, and Gary closes the old chat's session.

## Repeating problems

When something goes wrong in 3 of the last 6 hourly runs, a notice shows above the board, on the project's tab and on "All":

```
Contributions: The snapshot was cut in 5 of the last 6 runs. Each time it stopped at maxItems 150, so threads past that limit are missing from the board.
[Raise maxItems to 210]  [Snooze 7 days]  [Dismiss]
```

Gary counts three things: a snapshot cut at `maxItems`, a `gary` command that failed for workers, and item docs that `gary put` rejected for the same check. The notice names the command or the check and says what to do.

- The fix button, when there is one, writes the setting into the instance's `config.json`. The notice goes away and comes back only if the problem does.
- "Snooze 7 days" hides the notice for a week.
- "Dismiss" hides it until the problem stops. If it starts again later, the notice comes back.

A notice also goes away by itself after 3 runs without the problem.

## Items Gary could not analyze

Such an item shows one card that opens the thread on GitHub. That happens when the model's safety filter stopped the agent, or the analysis failed three times. "Analyze again" retries.

## Learning

Gary proposes a small rule when you often dismiss the same kind of card, pick the alternative, or rewrite drafts the same way.

Proposals appear behind the lightbulb in the header. You edit, accept or dismiss them. An accepted rule is appended to your profile or `personal.md`.

Gary decides whether a rule is for one project or for all of them. It checks whether the same pattern shows up in the decisions of your other projects. A rule for one project goes to that project's profile, and a rule for all projects goes to your `personal.md`.

A proposal can also replace one of Gary's core rules when your decisions keep going against it. The card shows the core rule struck through, and for which projects the new rule replaces it. The core files stay as they are. Your rule wins because Gary reads the profile and `personal.md` after core.

Once a week Gary checks its rules for ones that repeat, conflict or name things that no longer exist. A rule that two project profiles both have becomes a proposal to move it into `personal.md`. It proposes each change as a before and after. "Check rules" in the suggestions dialog runs that check sooner.
