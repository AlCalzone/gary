# Configuration

Gary has three layers. Each kind of change has one place.

- **Core**: this repository. It holds no repo name, no account name and no path of one machine. Nobody edits it to adapt the tool.
- **Profile**: one directory per project, named by `profile` in the instance's `config.json`. It can live in its own repo or inside your project.
- **Home**: `~/.config/gary/` or `$GARY_HOME`.

```
~/.config/gary/
  config.json                 the board's port, default models
  personal.md                 your rules and writing style, for all projects
  style/                      examples of your replies and the report of the triage-voice skill
  instances/<name>/
    config.json               this project on this machine
    personal.md               optional, your rules for this project
    state/                    the board's data
```

The agents read a rule in this order: core, the profile file of the same topic, the shared `personal.md`, the instance's `personal.md`. A later file wins.

The limits in [safety.md](safety.md) cannot be changed by a profile or by `personal.md`.

## Your writing style

Ask Gary to learn how you write, and the `triage-voice` skill builds the section "How I write on GitHub" of the shared `personal.md`. It reads your own replies, PR bodies and review comments across your repos for a date range you pick, measures them, and tests the result with blind drafts and a blind judge. Before it writes anything, it asks you to pick between variants of 8 replies. It writes the section between two markers, keeps a backup in `style/backups/`, and leaves the rest of the file alone. It reads GitHub only and posts nothing.

Pick a range from before you used AI for your GitHub writing, so Gary learns your style and not its own.

## The profile

`profiles/template/` is the skeleton. The `triage-setup` skill fills it from your repo.

`profiles/gary/` is the profile Gary uses for its own repository. It is a small real example.

- `profile.json`: project facts, see below.
- `rules/classification.md`: what goes into which category.
- `rules/voice.md`: the project's texts, like canned requests and their links. How you write goes into `personal.md`.
- `rules/review.md`: how PRs are reviewed, the CI jobs that fail on formatting.
- `rules/issues.md`: how issues and discussions are triaged.
- `templates/*.md`: canned texts, like a request for logs.

`profile.json` may carry `//` comments and trailing commas. The template explains every field in a comment.

Fields of `profile.json`:

| Field | Meaning |
| --- | --- |
| `name`, `repo` | The project's name and its `owner/name` |
| `maintainers` | Logins that count as "us" |
| `botLogins` | Bots whose posts count as automated |
| `reviewBots` | GitHub review bots Gary asks after a push, see below. Empty means no review bot rounds |
| `relatedRepos` | Repos an item can be moved to |
| `sensitivePaths` | Globs no agent may touch in someone else's PR, like `.github/**` |
| `autoLabels` | Labels Gary may set without a click |
| `botCommands` | Commands your bot understands, like `escalate`. No text Gary's agents write may contain one, or a review bot's trigger comment |
| `escalateResult` | Pattern of the comment your bot posts after it turned a discussion into an issue |
| `automatedComments` | Patterns of bot comments that are noise |
| `aiAuthors` | Logins whose PRs count as AI-written |
| `autoReviewPaths` | Paths the automatic first review may cover |
| `formatCommand` | The command a contributor runs to format, named by the automatic review when Gary cannot push |
| `autofixCommands` | Formatter and lint autofix commands with the placeholder `{files}`, default `[]`, see below |
| `autofixSetup` | One command that prepares a fresh worktree of the base branch, default `null`, see below |
| `mergeMethod` | `squash`, the default, `merge` or `rebase`. How Gary merges, and whether the PR title becomes the commit message |
| `commitFormat` | `"conventional"` when the repo uses conventional commits, or `null`, the default. Sets the format of the commit message of an API edit |
| `requiredTools` | Tools the agents need, like an MCP server for logs |
| `dueDateFields` | GitHub Project fields read as due dates |

### Format check

```json
{
  "autofixCommands": [
    "npx prettier --write --ignore-unknown {files}",
    { "run": "npx eslint --fix {files}", "files": ["**/*.ts", "**/*.js"] }
  ],
  "autofixSetup": "ln -s {checkout}/node_modules node_modules"
}
```

Each review runs these commands on the PR's changed files, in a fresh worktree of the base branch. Gary never reviews style. It shows a badge and a "Format" card that commits exactly what the commands change.

- `{files}` becomes the changed paths.
- The form `{ "run", "files" }` limits a command to the changed files that match its globs.
- A command without `{files}`, like `yarn lint --fix`, runs on the whole project. Only its changes to the PR's files count.
- `autofixSetup` runs first, in that worktree. `{checkout}` becomes the instance's checkout. Use it to install or link the tools, like `npm ci`.
- Setup and commands use the base branch's tools and configuration, never code from the PR.

With an empty `autofixCommands`, the default, there is no format check, no badge, no "Format" card and no format offer.

## An instance's config.json

| Field | Default | Meaning |
| --- | --- | --- |
| `profile` | | Path of the profile directory |
| `me` | | Your GitHub login |
| `checkout` | | Local checkout of the repo |
| `bot` | `null` | `{ "login", "tokenFile" }` of the bot account |
| `allowOwnTokenPushes` | `false` | Without a bot, run writes under your own login |
| `activeWindowDays` | `30` | Issues and discussions without activity for longer are left out |
| `maxFullReviewsPerRun` | `10` | Full reviews per hourly run |
| `maxAutoFixesPerRun` | `2` | Fixes Gary starts on its own per run. `0` turns them off |
| `maxPendingAutoFixes` | `10` | Open automatic fixes at a time |
| `fixReview` | | Review rounds on Gary's own fix PRs, see below |
| `review` | | Which of the profile's review bots this instance asks, and the local reviewers before a push, see below |
| `autoReview` | off | The one review without a click, see [safety.md](safety.md#the-automatic-first-review) |
| `escalateAs` | `prefill` | `me` posts the escalate command under your login after your click |
| `fastTier` | `off` | A faster model for obvious items, see below |
| `models` | | Models per role, see below |
| `tab` | | The project's look on the board, see below |

`gary doctor` and `gary setup` refuse unknown fields, so typos get caught.

### Tab

```json
{ "tab": { "icon": "zap", "color": "#0071bc", "background": true, "favorite": true } }
```

- `icon`: an image file, or one of `zap`, `home`, `star`, `globe`, `heart`, `user`, `shield`, `bot`, `sparkles`, `wrench`, `lightbulb`, `plug`, `eye`, `pr`, `issue`, `discussion`, `commit`, `comments`.
- `color`: a hex color, or one of `orange`, `blue`, `green`, `purple`, `rose`, `gray`.
- `background`: tint the whole page in that color while the tab is open. The board derives every surface, line and accent from the one color.
- `favorite`: show this tab before the others.

### Models

By default the master and the workers run on Sonnet. Every review, fix and push runs on Opus. The quick classification runs on Sonnet.

```json
{ "models": { "master": "sonnet", "worker": "sonnet", "review": "opus", "standard": "sonnet", "fast": "haiku" } }
```

Set it in `~/.config/gary/config.json` for the machine, or in an instance's `config.json` for one project. `gary models` prints what applies.

The master's own model is set on the scheduled task. The `triage-setup` skill does that or tells you where.

### Fast tier

Obvious items, like a green dependency update, can be classified by a smaller model. `fastTier` controls it:

- `off`: the default.
- `shadow`: the fast model runs next to the standard one, without effect. Gary compares both.
- `on`: the fast model decides obvious items.

Gary suggests switching to `on` once both agree on at least 95 percent of 40 or more comparisons. In `on` mode it keeps checking a sample. It suggests going back when the fast model does worse.

Both suggestions are cards on the board. Your click changes the setting. `gary shadow report --week` shows the numbers.

### Review bots

The profile's `reviewBots` lists the GitHub review bots, in three forms:

```json
{ "reviewBots": ["copilot", { "login": "octobot", "trigger": "request" }, { "login": "octobot2", "trigger": { "comment": "@octobot2 review" } }] }
```

- `"copilot"`: Gary requests a Copilot review.
- `{ "login", "trigger": "request" }`: Gary requests the review of that account, like the "Reviewers" box on GitHub does.
- `{ "login", "trigger": { "comment" } }`: Gary posts exactly that comment on the PR. The comment is one line of at most 200 characters. It counts as a bot command, so no text an agent writes may contain it.

A bot's key is `copilot`, or its login in lower case. Each key may appear once. The login is written without `[bot]`. A review by `octobot` or `octobot[bot]` counts as that bot's.

After every push to a PR Gary controls, Gary asks each bot once for the new head. A round is one push plus one ask of every bot, and a PR gets at most 3 rounds. Gary waits up to 30 minutes until every bot reviewed that head.

`review.github` in the instance's `config.json` picks among the profile's bots:

```json
{ "review": { "github": "profile" } }
```

- `"profile"`, the default: every bot that is asked by a review request. A bot with a trigger comment is left out. Gary posts that comment without a click, so the bot must be named here in the list. A shared profile alone never makes Gary post a text. `gary doctor` tells you when the profile has such a bot.
- `[]`: none. Pushes get no review bot rounds.
- A list of keys, like `["copilot"]`: only those. `gary doctor` warns about a key the profile does not list.

### Local review before a push

Local reviewers read an agent's commits before it pushes. The agent judges what they found, fixes the valid findings and commits. Then the reviewers read the new commit, up to `maxLocalPasses` times. After that the agent pushes, and the GitHub review bots review the push as usual.

```json
{
  "review": {
    "local": [
      { "kind": "self" },
      { "kind": "agent", "provider": "codex", "model": "gpt-5.1-codex" },
      { "kind": "cli", "argv": ["octo-review", "--base", "{base}", "--head", "{head}"], "timeoutSec": 600 }
    ],
    "maxLocalPasses": 2
  }
}
```

- `self`: a fresh agent on your `review` model. It sees the diff, the issue or PR text and your rules, never the reasoning of the agent that wrote the change, and looks for what is wrong.
- `agent`: the same prompt for another model or provider, started through the harness Gary runs in. A headless `claude -p` worker reaches only Claude models. It then asks the master session, which starts the reviewer where its harness offers the model, like T3 Code with a GitHub Copilot provider. `gary doctor` warns when neither can reach the provider.
- `cli`: a program on your machine, run with exactly this argv. `{base}`, `{head}` and `{worktree}` become the base commit, the new commit and a read-only checkout of it. No shell runs it, and its environment holds no GitHub token, see [safety.md](safety.md#local-reviewers). It prints JSON findings, `[{ "path", "line", "body" }]`, or plain text, which becomes one finding. `timeoutSec` is 10 to 3600, default 600. The checkout can hold a contributor's files, so name a program that loads no configuration or plugins from it.
- `maxLocalPasses` is 1 to 5, default 2.

Without `local`, or with `[]`, there is no local review when the instance asks a GitHub review bot. When it asks none, the default is `[{ "kind": "self" }]`. `"local": "off"` turns it off. A contributions instance takes `local` and `maxLocalPasses` too, and its default is the self review.

You can also ask for a second review of one item without any setting. Write it into the note of "Analyze again", like `Review with Claude plus gpt-6.2-sol, then consolidate both`. Gary asks the master session for a reviewer on that model, and the item's review consolidates both. A finding that came from the other model ends with `(found by gpt-6.2-sol)`. When the model is not reachable, the item says so in one finding. The diff and the thread's text go to that model's provider.

The reviewers can only be set in the instance's `config.json`. A profile with a `review` key is invalid, because a CLI reviewer runs a command on your machine.

The findings and the agent's verdicts show in the item's dialog. Nothing of them goes to GitHub. `gary local-review plan` prints the reviewers that apply.

### Review rounds on fix PRs

```json
{ "fixReview": { "requestAs": "me", "maxRounds": 3, "markReady": true } }
```

On its own fix PRs Gary asks the review bots, pushes fixes for their comments, and marks the PR ready. `requestAs` is `me` or `bot`: the account that asks. `"maxRounds": 0` turns the rounds off, and the fix PR stays a draft until you look at it. After a later push to that PR, for example after your feedback, Gary still asks the bots, up to 3 rounds. A drive you click on another PR still asks the bots. Without a review bot, a fix PR skips the rounds: Gary marks it ready and puts it on your board right after it opens.

An older config may still say `"reviewer": "copilot"` or `"reviewer": "off"`. Gary reads both as before. `gary migrate` drops `"copilot"` and turns `"off"` into `"maxRounds": 0`.

## Your contributions elsewhere

A contributions instance follows your own threads in repos outside your projects:

- your open PRs, issues and discussions
- the PRs that wait for your review
- the threads you commented on, reviewed or were mentioned in

```sh
gary setup --kind contributions --exclude "your-name/*"
gary --instance contributions doctor
```

It is its own tab. It needs no profile, bot or checkout. Gary posts nothing to GitHub for it. A reply card copies the text and opens the thread.

On a PR you opened, a requested code change gets a "Drive" card. Your click lets an agent make the change and push it to the PR's branch under your login. Such a PR also has "Focus". Both need a clone of the repo. Gary looks for one in the directories of `checkoutRoots`, by the git remotes of their direct children and of the checkouts one level below a child that is no checkout itself, and clones the repo fresh under the instance's state directory when it finds none. It works in a new worktree of its own and never touches your working tree. See [safety.md](safety.md#pushes-to-your-own-prs).

Someone else's PR in a repo you own gets a "Take over" card, also when the repo has no maintainer instance of its own. You own a repo when it is under your login, or when you are an admin of its organization. Your click lets an agent make the change you wrote and push it to the contributor's branch under your login. It uses a clone of the repo in `checkoutRoots` like Drive, or clones the repo fresh. A clone of the contributor's fork never counts. See [safety.md](safety.md#take-overs-in-your-own-repos).

Next to Act, Unblock, Land and Decide it has a fifth category, **FYI**: something new and relevant happened, and there is nothing to do. Examples are a maintainer's decision, a release with your fix, or your PR merged by someone else.

A PR that requests your review can get a review draft: findings, inline comments you can uncheck or edit, and a short walkthrough of the PR for a reader who has not seen it. "Prepare pending review on GitHub" turns the draft into a pending review under your login, which only you see. You pick the verdict and submit it on GitHub. Drafts start only on your click ("Prepare review") unless `maxAutoReviewDraftsPerRun` is above 0. The card says why a draft did not start by itself.

"Got it" hides an FYI item until there is news again. With `"clearNotifications": true` it also marks the thread's notification as done in your GitHub inbox. A new comment brings the notification back. Noise like "+1" comments, bot posts, label changes and CI reruns never shows up.

Its `config.json`:

| Field | Default | Meaning |
| --- | --- | --- |
| `kind` | | `"contributions"` |
| `me` | | Your GitHub login |
| `include`, `exclude` | `[]` | Repos as `owner/name` or `owner/*` |
| `maxItems` | `150` | Cap of one snapshot. The snapshot says when the cap cuts |
| `activeWindowDays` | `30` | Threads without activity for longer are left out |
| `mergeReminderDays` | `14` | Quiet days before an approved PR you cannot merge gets a reminder for the repo's maintainers |
| `mergeReminderDaysFor` | `{}` | The same per repo, like `{ "acme/*": 30 }`. An exact `owner/name` wins over `owner/*` |
| `clearNotifications` | `false` | "Got it" also marks the thread's notification as done in your GitHub inbox |
| `maxAutoReviewDraftsPerRun` | `0` | Review drafts Gary starts on its own per run, for PRs that request your review. `0` turns them off. A click always works |
| `maxPendingAutoReviewDrafts` | `5` | Automatic review drafts that may wait for you at once. A draft waits until you prepared its pending review, used another card, snoozed or dismissed it, or the PR closed or stopped requesting your review |
| `reviewDraftMaxLines` | `800` | A PR with more changed lines never gets a review draft without your click |
| `checkoutRoots` | `[]` | Directories that Drive, Take over and Focus search for a clone of the PR's repo, like `["~/repositories"]`. They look at the direct children, and one level deeper in a child that is no checkout itself, like `~/repositories/core/dev`. At most 20, each absolute or starting with `~/` |
| `review` | | `local` and `maxLocalPasses`, the local reviewers before the push of a Drive or a take-over, see [Local review before a push](#local-review-before-a-push). The default is the self review |
| `models`, `tab` | | As above |
