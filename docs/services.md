# Bunny factory: services

The services half of the Bunny software factory design, agreed 2026-11-18. Tasks are designed separately and are not covered here.

Terms follow the `software-factory` skill: ticket tracker, ticket source, git host, orchestrator, runner, run, task, trigger, observability platform.

## Slots

| Slot                   | Choice                                                                                             |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| Ticket tracker         | Linear, workspace `bunnyinc`, team `REC`                                                           |
| Ticket source          | Oscar adding an `oscar-factory:<task>` label, and the factory itself: `refactor-scan`'s clock and `fac refactor` file its ticket, and its run files one per candidate |
| Git host               | GitHub, `bunnyapp/{api,app,portal,kong,components,docs,docs-developer,skills-internal,integration-tests}`                            |
| Orchestrator           | Inngest Cloud. Function code on Fly.io: one Node service, one machine. State in SQLite on a Fly volume, via Drizzle |
| Runner                 | Daytona: a native, no-Docker warm snapshot built from `runner/` in this repo. One ephemeral sandbox per run |
| Harness                | Headless Claude Code (`claude -p`) with Playwright MCP                                             |
| Observability platform | None yet: the Inngest dashboard, run artifacts on the Fly volume, screenshots on the Linear ticket  |

## Decisions and why

1. **Leave GitHub Actions for both orchestrator and runner.** Throttles, loop caps and a record of run states are awkward in workflow YAML.
2. **Inngest as orchestrator.** Long waits cost nothing, concurrency and throttle keys are built in, and it comes with a dashboard. Every function run and step is a billed execution (Hobby has 50,000 a month), so housekeeping runs on plain timers in the orchestrator (`orchestrator/src/sweeps/`), and a run waits for its runner's long commands on an event (`orchestrator/src/runner-exits.ts`) instead of polling them. LangChain and LangGraph were rejected: they are for writing an agent loop, and an off-the-shelf harness already does that inside the runner.
3. **Fly.io hosts the Inngest functions.** Vercel Hobby forbids commercial use. Fly also leaves room for SQLite, Inngest Connect and a small dashboard on the same app. The host only coordinates; all heavy work happens in Daytona.
4. **The runner runs the Bunny stack without Docker.** Each service runs natively: Rails, Solid Queue, Vite ×2, Postgres 18, Redis, maildev, and Caddy in place of Kong. Docker-in-Docker costs at least 2 vCPU / 4 GiB of overhead, starts with a cold image cache, and has cgroup issues.
5. **Headless Claude Code** reads `CLAUDE.md` and the repo skills, and drives the in-sandbox Chromium via Playwright MCP.
6. **The model is accessed with your personal Claude subscription token** (`claude setup-token`). It is chosen for cost. Consequences:
   - runs share your subscription's usage limits, so concurrency is capped low: 3 runs by default (`FACTORY_MAX_RUNS`), well under what Daytona's tier 2 allows (about 25 runners at 4 vCPU / 8 GiB)
   - the token expires, so you need to renew it
   - it must never be baked into the snapshot
7. **GitHub access uses your existing fine-grained PAT, held only on Fly.**
   - A PAT cannot create short-lived tokens, and a GitHub App needs company approval.
   - Code enters and leaves sandboxes as git bundles over Daytona's file API, so **the sandbox never holds a GitHub credential**.
   - PRs are authored by you, so a teammate must do the human review.
   - The `merge` task merges as you too. No repo requires an approving review on `main`, so that works today. It needs the PAT to read checks and commit statuses as well as write contents and pull requests.
   - The PAT **expires 2026-12-17**, and Fly warns a week ahead.
8. **GitHub events are polled.** You don't have admin rights on `api` or `kong`, so you can't add webhooks there.
   - An Inngest cron runs every 2–5 minutes and emits events such as `github/pr.review_submitted`.
   - GitHub-triggered runs stay switched off until Linear-triggered runs have earned trust.
9. **Linear events arrive by webhook.** A workspace admin gave the factory webhook access.
   - A Linear webhook on the team, for issues and comments, calls `/webhooks/linear` on Fly. The orchestrator checks its signature with `LINEAR_WEBHOOK_SECRET` and sends Inngest a `factory/linear.changed` event (`orchestrator/src/linear-webhook.ts`).
   - That event runs **`pick-up-tickets`**, debounced to one pass 5 seconds after the last change in a burst. The webhook only says when to look: each pass fetches every opted-in ticket changed since its `updatedAt` cursor, so a missed delivery loses nothing.
   - A backstop cron sends the same event every hour, for deliveries Linear dropped or that arrived mid-deploy. Without `LINEAR_WEBHOOK_SECRET` the endpoint answers 404 and the backstop alone picks tickets up.
   - A change to a sub-ticket also reaches any task that watches its parent (`Task.watch`, today `qa-plan`'s QA verdict). The handler asks Linear for the parent's labels itself, and sends `factory/sub-ticket.changed` only when the parent has a watching task's flag: other changes send nothing beyond `factory/linear.changed`. A lookup that fails is logged, never failing the delivery. **`watch-sub-tickets`** calls the task once per burst, a minute after the last change, per task and parent. There is no backstop: a missed delivery waits for the family's next change.
   - A ticket opts in only when it has an **`oscar-factory:<task>` label** (`oscar-factory:implement`, `oscar-factory:review`, `oscar-factory:explore`, `oscar-factory:merge`, `oscar-factory:resolve`, `oscar-factory:fix-ci`, `oscar-factory:refactor-scan`, `oscar-factory:qa-plan`, `oscar-factory:qa`, `oscar-factory:hunt` or `oscar-factory:adhoc`) and is **assigned to Oscar** (the owner of `LINEAR_API_KEY`). Every Linear name the factory creates (labels, comment markers) is prefixed `oscar-`, since the factory is personal.
   - **The labels are the ticket's state**, and `orchestrator/src/transitions.ts` is the one place that changes them:
     - **Pickup.** `pick-up-tickets` adds **`oscar-factory:in-progress`** and leaves the task label on, so Linear shows which stage each ticket is in. While the run works, it doesn't start another on the ticket.
     - **A run ends.** The factory removes in-progress and the task label. It then either adds the next task's label from the chain, or adds **`oscar-factory:human-needed`** so the tickets waiting on Oscar are one filter away. The chain: an `explore` run with an easy-call verdict hands off to `oscar-factory:implement`, an `implement` run that pushed commits hands off to `oscar-factory:fix-ci`, which hands off to `oscar-factory:review` once CI is green (and fixes it, up to 3 times, while it's red), and a `review` run that posted on a PR hands off to `oscar-factory:merge`. A `merge` run that merged ends the chain with no factory label at all. A `merge` run whose PRs wait only on Oscar's review also moves the ticket to Linear's **In Review**, so the tickets to review are one filter away too.
     - **`pick-up-tickets` is the only thing that starts runs.** A ticket with a run queued or working waits, and the run's end brings it back.
     - **At most `FACTORY_MAX_RUNS` runs in flight (default 3), held by `pick-up-tickets`.** Each pass fills the free slots, oldest ticket first; the rest keep their task label and wait in Linear. A run's end changes its ticket's labels, and that change's webhook starts the next pass, which picks up the oldest waiting ticket. A ticket still has one run at a time. Inngest's concurrency limit can't do this: it counts only executing steps, and a run's waits (`step.sleep`, `step.waitForEvent`) free the slot. Runs share the orchestrator's git mirrors, so each repo's mirror takes one operation at a time.
     - **Loop cap:** 5 runs of one task per ticket. Past it, `pick-up-tickets` refuses the run and the ticket waits on Oscar.
     - `pick-up-tickets` ignores in-progress and human-needed when choosing a task, and the flag labels: **`oscar-factory:no-auto-merge`**, which only Oscar sets (the factory never merges that ticket's PRs), **`oscar-factory:candidate`**, which the factory leaves for good on every ticket it files for a candidate, and **`oscar-factory:skip-review`**, which only Oscar sets, on a ticket or on a parent for all its sub-tickets (`fix-ci` hands green CI straight to `merge`).
   - Every factory comment carries a marker, so the factory skips its own comments when it reads them back.
10. **The factory's state lives in SQLite on a Fly volume**, with one machine. It holds:
    - the Linear cursor and last-seen PR state
    - links from ticket to branch to PR to runs, for loop caps
    - snapshot metadata
    - run records
11. **One ephemeral sandbox per run.** (A grill's sandbox is not ephemeral: see _Grills_.) Auto-stop is off, because background processes don't reset it. The run deletes the sandbox however it ends, which also keeps Tier 1 disk quota free. As a backstop, each sandbox gets a Daytona wall-clock TTL: Claude's time limit (24 hours for `implement`, which has none) plus the run's other steps. When the TTL runs out, Daytona destroys the sandbox even if the orchestrator has lost the run.
12. **Fly learns that a run has finished by polling Daytona** every 30–60 seconds. The sandbox holds no credential for any factory service.
13. **The Claude token goes in as a Daytona Secret.** The sandbox sees only a placeholder, which Daytona's proxy swaps for the real token on HTTPS requests to Anthropic.
14. **The warm snapshot is built by a script on your Mac**, passing the PAT as a build-time secret, then pushed to Daytona. You rebuild it when Fly says to (see below). Automate the build later with an Inngest-triggered builder sandbox.
15. **No observability platform yet.** Fly copies artifacts out of each run (see below). Langfuse, self-hosted on Fly, is the natural next step.
16. **Ticket sources are deferred** to the tasks session.

## A run's lifecycle

1. Fly places the run: its base is `main`, a bulk parent's bulk branch, or the branch its task chose from the ticket (`Task.base`), and fails it when no repo has a chosen base on GitHub.
2. Fly creates the sandbox from the warm snapshot, with auto-stop off, a wall-clock TTL, and the Claude token as a Daytona Secret.
3. Fly uploads a git bundle of the base or PR branch.
4. The sandbox catches up and starts the stack with `bunny-stack up`:
   - It checks the snapshot against the checked-out code, the run's branch and not `main`: the same Ruby, Node major and private gem revisions. On a mismatch, catch-up fails and says to rebuild.
   - `bundle install`, `npm install` (not `npm ci`).
   - It rebuilds any database that is ahead of the code: one with a migration the branch has no file for, as on a branch behind the `main` the snapshot was migrated to. It checks api's three databases (`primary`, `events`, `queue`) and their test copies, names each one ahead and its versions in `catch-up.log`, then drops development's and builds it fresh (`db:setup db:migrate`, the CORS whitelist), and test's with `db:drop db:prepare`. A few minutes, only on runs that need it.
   - `db:migrate`, then the services.
   - Each repo's `package-lock.json` is checked out again, since `npm install` rewrites it, so the run starts with a clean `git status`.
5. Fly starts `claude -p …` in a background Daytona session.
6. Fly polls Daytona every 30–60 seconds until the session exits or the hard timeout passes.
7. Fly collects artifacts. This happens on success, failure and timeout:
   - the Claude transcript (`~/.claude/projects/*.jsonl`)
   - the stack logs
   - Playwright screenshots and traces
   - a git bundle of the new commits
8. Fly pushes the branch and opens or updates the PR as you, then posts a marked comment with screenshots to Linear.
9. Fly deletes the sandbox.

The **`sweep-runs` sweep** (every 5 minutes, on a timer in the orchestrator rather than an Inngest cron, which would cost executions) cleans up after runs Inngest has lost, for example when the Inngest dev server restarts mid-run, which drops its in-memory state. A lost run never reaches its own cleanup, so it would hold one of `pick-up-tickets`' `FACTORY_MAX_RUNS` slots forever.
- Every call Inngest makes to a run records a heartbeat on the run's row. If a run in flight has no heartbeat for 30 minutes, the sweeper deletes its sandbox and closes the run as failed, and the ticket goes to `oscar-factory:human-needed`.
- It also deletes any factory sandbox whose run has finished. It leaves alone sandboxes of runs it doesn't know, since another orchestrator may share the Daytona account.
- It doesn't collect artifacts from these sandboxes.
- It prunes run folders on the volume (see _Observability and retention_), and keeps running while the factory is stopped.

**Starting and stopping.** A `factory_state` row in SQLite says whether the factory takes new runs; `fac stop` and `fac start` set it (the root `README.md` documents the CLI). `pick-up-tickets` checks it every pass, and `fac start` sends a pass at once, and each run checks it again just before creating its sandbox. A machine starts runs only when the state allows it and its `FACTORY_POLL` secret is `on`, which only Fly has. A run the factory stops itself, by draining or by `stop --now`, ends `cancelled`, keeps its task label, and doesn't count toward the loop cap.

**Deploys.** Every push to `main` runs the checks and deploys to Fly with GitHub Actions, then resyncs Inngest Cloud. A deploy goes out with runs in flight, and Inngest retries the step the restart cut off, so the steps a restart may cut off (creating the sandbox, uploading, starting Claude, pushing) are safe to run twice.

## Grills

A grill (see the glossary) is Oscar talking with an agent about one ticket, in a thread of his Slack DM with the bot. It is not a run: no task, no Inngest function, and its runner is kept.

- **The queue.** Every open ticket labelled `oscar-factory:grill` gets a grill, and one grill at a time is active: the others wait, in the order their tickets were filed. A refactor-scan run labels its candidates; `fac grill <ticket>` labels any ticket. When no grill is active the orchestrator promotes the next: it opens the thread with the ticket's report card (its description) and starts the runner. "skip" in the thread sends the active grill to the back of the queue, with its thread and its stopped runner kept for its next turn. A ticket closed, or unlabelled, outside Slack ends its grill, deletes its runner and promotes the next. The orchestrator syncs the queue with Linear when Linear's webhook reports a change to a labelled or grilled ticket, and every 5 minutes as the backstop (the `grill-queue` sweep), on the machine with `FACTORY_POLL=on` only.
- **The lifecycle** is a pure state machine (`src/grill-lifecycle.ts`): queued → active (starting, warm or stopped, the runner's state) → approving → done, or rejected. `src/grill-queue.ts` applies each event (a message, a button, the idle timeout, the runner starting or exiting, the ticket closed) and takes the actions the step gives.
- **Ending a grill.** When the grill's frontier is empty the session replies with a summary and writes `~/grill/settled` on the runner. The agent server reports that at the turn's end (`settled`) and removes the file, and the orchestrator posts Approve, Reject and Keep grilling buttons in the thread, as a message of their own. A click arrives at `/webhooks/slack` as Slack's interactivity (form-encoded, signed like an event, Oscar's only), reaches the lifecycle as a `button` event, and the buttons' message is replaced by what he chose. **Keep grilling** tells the session to go on. **Reject** cancels the ticket, then deletes the runner and promotes the next grill; the grill stays open until the ticket is cancelled, and if it can't be, the thread says so and gets new buttons. **Approve** runs the approve sequence in the grill's own session (`src/grill-decision.ts`, run by `approveSequence` in `src/grill-queue.ts`): the session writes the spec into the ticket's description with `to-spec`; the orchestrator puts `oscar-factory:bulk` and `oscar-factory:skip-review` on the ticket and takes `oscar-factory:grill` off; the session files the sub-tickets with `to-tickets`, with no factory label; the orchestrator labels each `oscar-factory:implement`, last, so no sub-ticket enters the chain before the whole set is filed and checked; and the thread gets the spec's link and each sub-ticket's. Then the runner is deleted and the next grill promoted. The orchestrator checks each step in Linear before the next. If one fails, the thread says why, the approval is taken back (the ticket loses `oscar-factory:bulk` and `oscar-factory:skip-review` and gets `oscar-factory:grill` back, and `oscar-factory:implement` comes off any sub-ticket that got it), and the grill is open again with new buttons. The spec and the sub-tickets already filed stay, unlabelled, and the next Approve files only what's missing. It needs `GRILL_LINEAR_SECRET`: without Linear access the session can write neither. A grill left mid-step by an orchestrator that is gone, after a deploy, is picked up by the next queue sync, a minute after the server starts: one left `approving` is put back the same way, and one left `starting` has its thread opened, if it has none, and its runner started. The sync tells by the grill's row: it has been `starting` or `approving` since before this orchestrator started (`leftBehind`).
- **The digest** lists the queue under _Grill queue and reminders_ whenever it is sent, and a queue with other tickets or another order than the last digest showed is sent on its own, once: the `digest_state` table has the queue the last digest showed. A queue that stays as it was sends nothing. The digest gets a reminder once the active grill has had no message for 2 days, again after each further 2. Nothing is cancelled for silence.

- **The runner** is a sandbox from the warm snapshot, like a run's (4 vCPU / 8 GiB), but not ephemeral: no TTL, and auto-stop off. The orchestrator stops it after 10 minutes with no message and no reply being written (the `grills` sweep, twice a minute), and Daytona archives it a day after that (`autoArchiveInterval`), which frees its 10 GiB of disk quota. The next message starts it again. It is deleted when the grill ends; sweep-runs deletes it if that delete failed.
- **The agent server** (`orchestrator/runner-files/grill-server/`) runs on the runner: a small HTTP server holding one Claude Agent SDK session with streaming input, on the model every run uses (`runner-files/settings.json`), with a 1-hour prompt cache (`promptCacheTtl`). The first start uploads it and runs `npm ci` there, so the snapshot needs no rebuild; later starts only start its process. It comes up first and runs `bunny-stack up` behind itself. While the stack boots, each of Oscar's messages reaches the session with a note saying so and how long it should take, so a question that needs the running app gets a "stack booting, ~N min" answer and a code question gets its answer.
- **Reaching it.** The runner can't call the orchestrator, so the orchestrator calls the runner: through Daytona's preview URL for the server's port, with the preview token in `X-Daytona-Preview-Token`. The token changes with every start of the sandbox, so it is read again after each one. A message is a POST whose answer is the reply, one JSON event per line as the model writes.
- **Slack.** A message in a grill's thread goes to its session, one sent with files too: the runner can't reach Slack, so the session gets the text and a note of how many files there were and their names, and is told to say it can't see them. The reply streams into the thread with `chat.startStream` / `chat.appendStream` / `chat.stopStream`: the first text starts the message at once, and later text is appended at most every 0.7 s. A streamed message holds 12,000 characters and lives 10 minutes, so a longer reply goes on in a new message. `assistant.threads.setStatus` shows "is thinking…" meanwhile. If Slack refuses to stream, the reply is posted whole at its end. A message that finds the runner stopped gets "waking up…" at once. A DM outside a thread gets a help reply, and so does a message in any other thread, in that thread: with Slack's Agents & AI Apps on, the app's DM is threads only, so every message Oscar starts there is in one. A delivery the endpoint ignores is named in the log with the reason.
- **Visual rounds.** The session grills with the `grill-visual` skill (read by path; the system prompt overrides its local-only parts). Every round is an HTML questionnaire, text-only ones included (the system prompt overrides the skill's chat rounds), with each question made visual where it can be, a refactor's as before/after diagrams. A round's questionnaire is a page the session writes to `~/grill/rounds/round-<n>.html`, with its fonts inlined as base64 so the page is whole in one file. At the end of a turn the agent server reports each new or rewritten round on the wire (`round`), and the orchestrator copies the file off the runner through Daytona's file API, keeps it on the data volume (`<DATA_DIR>/grill-rounds/<token>/round-<n>.html`) and posts its link in the thread with a one-line index of the questions: `<FACTORY_PUBLIC_URL>/grill/<token>/round-<n>.html`. The token is 32 random bytes drawn for that one hosting, so a link can't be worked out from the ticket or the round's number, and a rewritten round gets a new link. Whoever holds a link can read its page: no login. The page is copied, never proxied: the runner is usually stopped by the time Oscar clicks, and the preview token opens every port on it. A page that holds that token or another of the orchestrator's credentials is refused. Oscar picks his answers on the page, clicks Copy answers and pastes them into the thread, where they reach the session as any message does. Hosted pages stay after the grill ends, and nothing prunes them yet.
- **The session resumes.** Its transcript is on the runner's disk (`~/.claude/projects`) and its id in `~/grill/session-id`, so the server started after a stop resumes the same conversation.
- **Permissions.** The session reads every repo in the snapshot and can use the running stack. The runner holds no GitHub credential, so it can't push. With `GRILL_LINEAR_SECRET` set to the name of a Daytona Secret holding a Linear API key, the runner gets it as `LINEAR_API_KEY` (a placeholder Daytona swaps on requests to Linear), and the session's prompt limits its changes to the grill's ticket and that ticket's sub-tickets. That limit is the prompt's, not Linear's: the key itself can change any ticket. Unset, the session has no Linear access.
- **The cap.** Only the active grill has a runner up. While it's up, it takes one of `FACTORY_MAX_RUNS`' slots, so runs start one fewer. The grill itself never waits for a slot, so the count may go one over.
- **State.** The `grills` table has each grill's ticket, thread, place in the queue and state (`queued`, `starting`, `warm`, `stopped`, `approving`, `done`, `rejected`) with when it entered it; `grill_starts` has every start of a runner with what it took.

### Cold start

Every start of a grill's runner is timed and kept in `grill_starts`; `fac grill` (no ticket) prints the last 20, and each is logged (`fly logs`). Seconds, from the moment the orchestrator asks Daytona for the runner:

| Start | Server ready | of which runner / set-up / server | Stack ready |
| --- | --- | --- | --- |
| `create`: the first start, from the snapshot (uploads the agent server, `npm ci`) | not yet measured | not yet measured | not yet measured |
| `start`: a stopped runner started again | not yet measured | not yet measured | not yet measured |
| `start` of an archived runner (stopped over a day) | not yet measured | not yet measured | not yet measured |

**Not yet measured**: fill the table from `fac grill` after the first grills on Fly. If server ready takes longer than about 15 s on a `start`, revisit keeping the runner warm longer. Until a runner has booted its stack once, the "~N min" it promises counts down from a placeholder of 3 minutes (`GRILL_STACK_BOOT_ESTIMATE_MS`); after that, from its own last boot.

## Warm snapshot

**Contents:**
- the nine repos at a recent `main`. `components`, `docs`, `docs-developer`, and `skills-internal` are only cloned: nothing is installed for them. `integration-tests` gets its gems, on its own Ruby
- gems, including the private ones
- `node_modules` for `app` and `portal`
- all three databases (`bunny_development`, `bunny_events`, `bunny_queue`), migrated and seeded with the CORS whitelist applied
- Playwright Chromium (pinned), with the Bunny cert trusted, a matching chromedriver, the Playwright MCP server, Xvfb and ffmpeg

**Rebuild policy:**
- **Must rebuild:** `.ruby-version`, the Node version, a private gem version or the Postgres major version changes. Catch-up checks all but Postgres against the run's branch, and fails the run on a mismatch.
- **Should rebuild:** catch-up takes over about 3 minutes, or the snapshot is more than 7 days old.
- Daytona deactivates snapshots that go unused for 2 weeks.

## Observability and retention

- Each run gets a folder on the Fly volume for its artifacts, plus a row in SQLite with:
  - ticket and trigger
  - snapshot version
  - catch-up time
  - exit code and duration
  - the PR it produced
- Run folders are kept for 30 days. When under 20% of the volume is free, `sweep-runs` deletes the oldest until 25% is, never a run in flight's. SQLite rows are kept forever.
- The Inngest dashboard covers orchestration: steps, retries and failures.

## Known follow-ups

- Prove Claude Code's OAuth token works through the Daytona Secret swap. Make `bunny-stack` append to `NODE_EXTRA_CA_CERTS` instead of overwriting it.
- Confirm `daytona snapshot push` exists, so the snapshot needs no third-party registry.
- Gaps in the Bunny stack:
  - the login, widget and admin routes are missing
  - the integration tests aren't wired up
  - `bin/verify*` needs a native version
- Chromium needs the cert in its NSS store, or `ignoreHTTPSErrors`.
- Daytona Tier 1/2 limits network access: any third-party API Bunny calls at runtime will fail in the sandbox.
- Check that your employer is fine with a personal Claude subscription working on company code.

## Deferred

- Ticket sources
- Tasks
