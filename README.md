# Bunny factory

A software factory for Bunny: agents that turn tickets, PRs and schedules into merged code. The design is in [docs/services.md](docs/services.md); the vocabulary is in [docs/glossary.md](docs/glossary.md).

The orchestrator runs on Fly.io as the app `oscar-bunny-factory`: one always-on machine, with a 40 GB volume at `/data` holding `factory.db`, the git mirrors and the run folders. The laptop never starts runs: only a machine with the secret `FACTORY_POLL=on` does, and only Fly has it. Linear's webhook calls the Fly machine at `/webhooks/linear`, signed with `LINEAR_WEBHOOK_SECRET`. Local work means tests (`cd orchestrator && npm test`).

Everything waiting on Oscar reaches him as the digest: one Slack DM on the hour, weekdays 08:00–18:00 Copenhagen time, and none for an hour with nothing new. It needs the Fly secrets `SLACK_BOT_TOKEN` (the Bunny Factory app's bot token) and `SLACK_OSCAR_USER_ID` (Oscar's Slack member ID, the same one [the Slack bot](#the-slack-bot) listens to); with either unset, the notifications wait unsent.

## The `fac` CLI

`bin/fac` drives the factory on Fly. Put it on your PATH once:

```sh
ln -s "$PWD/bin/fac" ~/.local/bin/fac
```

Each command runs `orchestrator/scripts/factory.ts` inside the machine over `fly ssh console`, against its SQLite. It needs `flyctl`, logged in.

| Command | What it does |
| --- | --- |
| `fac status` | One screen: the state (running, draining with the runs left, or stopped) and the deployed commit; whether auto-refactor is on; the runs in flight with ticket, task, current step and time elapsed, out of `FACTORY_MAX_RUNS`; the grill queue, with the active grill's state (warm, stopped, booting stack) and then the queued ones in order; the last 10 finished runs with outcome, duration and PR; and health: when Linear was last checked, disk used, days until the GitHub PAT expires, and the snapshot's age. `⚠` marks anything to act on. |
| `fac stop` | Drains. No new run starts. A queued run with no runner yet ends `cancelled`, keeps its task label, and doesn't count toward the loop cap. Runs that already have a runner finish. |
| `fac stop --now` | Stops at once: every run in flight is cancelled, its runner deleted, and its ticket's task label put back, so it runs again after `start`. |
| `fac start` | New runs start again. It checks Linear at once, so tickets labelled while the factory was stopped start then. |
| `fac refactor [direction]` | Files a `refactor-scan` ticket now and prints its URL; the scan starts within seconds, once Linear's webhook arrives. The direction says where to look (`fac refactor billing in api`), in letters, digits and `. , / _ -`; without one the commit history's hotspots choose. The scan files 0 to 3 candidate tickets, each labelled `oscar-factory:candidate` and queued for `implement`, or for `explore` when `fac auto-refactor` is off. The same ticket is filed by the clock when `FACTORY_REFACTOR_SCAN_CRON` is set: `fly secrets set FACTORY_REFACTOR_SCAN_CRON='0 7 * * 1,4' -a oscar-bunny-factory` is Mondays and Thursdays at 07:00 California time (`FACTORY_TZ`). The clock holds back while 3 candidates wait undecided; `fac refactor` doesn't. See [orchestrator/tasks/README.md](orchestrator/tasks/README.md#refactor-scan). |
| `fac auto-refactor on` / `off` | Whether the candidates a scan files are built without asking you. `on`, the default: they go straight to `implement`, then through CI, review and merge like any ticket. `off`: they go to `explore`, which checks the candidate, posts its questions on the ticket and waits; add `oscar-factory:implement` to build it, or cancel the ticket to turn it down. It applies to candidates filed from then on. `fac auto-refactor` alone prints which it is, and so does `fac status`. |
| `fac grill <ticket>` | Puts the ticket in the grill queue (`fac grill REC-123`) by labelling it `oscar-factory:grill`. Grills are held one at a time, in the order their tickets were filed: when a grill's turn comes, the bot opens a thread in your Slack DM with the ticket's report card and starts a runner with an agent on it. Talk in the thread; the reply streams in. The runner is stopped after 10 minutes with no message, and the next message starts it again ("waking up…") in the same conversation. "skip" in the thread sends the grill to the back of the queue. See [docs/services.md](docs/services.md#grills). |
| `fac grill <ticket> --end` | Takes `oscar-factory:grill` off the ticket, which ends its grill, deletes its runner and starts the next grill in the queue. Closing the ticket in Linear does the same. |
| `fac grill` | Lists the open grills, the active one first and then the queue, and the last 20 starts of a grill's runner with what each took: the cold-start numbers. |

The state is a row in `factory.db`, so it survives deploys and restarts. `sweep-runs` keeps running while the factory is stopped. For logs, use `fly logs -a oscar-bunny-factory` and the Inngest dashboard.

## Deploys

Every push to `main` runs [.github/workflows/deploy.yml](.github/workflows/deploy.yml): `npm ci`, `typecheck` and `test` in `orchestrator/`, then `flyctl deploy`, then a resync of Inngest Cloud. A failed check deploys nothing. Deploys queue behind each other. A deploy goes out with runs in flight: the machine restarts, and Inngest retries the step it cut off.

## Disk

A run deletes its inputs (`in/`, a bundle of every repo, about 350 MB) once it has uploaded them to the runner; `sweep-runs` catches any run that ended before that. What a retro reads stays: the prompt, the artifacts (transcript, logs, evidence) and the bundles of new commits.

`sweep-runs` deletes run folders (`/data/runs/<id>`) older than 30 days, and when under 20% of the volume is free, the oldest ones until 25% is. It never deletes a run in flight's folder, the mirrors or `factory.db`, and SQLite rows are kept. `fac status` warns when that isn't enough.

## Setting up Fly from scratch

[orchestrator/scripts/fly-cutover.sh](orchestrator/scripts/fly-cutover.sh) walks through the steps only a human can do: stopping the local orchestrator, creating the app, volume and secrets, the first deploy, copying `factory.db` up, syncing Inngest Cloud, and the deploy token for GitHub. Run it from the repo root.

## The Slack bot

Oscar DMs the Bunny Factory Slack app, and Slack's Events API calls `/webhooks/slack` on the orchestrator, which listens to him only. [orchestrator/scripts/slack-bot-setup.sh](orchestrator/scripts/slack-bot-setup.sh) walks through the setup: the signing secret and Oscar's member ID (in `.env` and as Fly secrets), the app's scopes, and the events and buttons URLs. Run it from the repo root, after a deploy that has the endpoint.

The bot holds a conversation only in a grill's thread, which it opens itself for each ticket labelled `oscar-factory:grill`, one at a time: a DM outside one gets a help reply. For a grill's agent to read and change its ticket in Linear, create a Daytona Secret holding a Linear API key, allowed for `api.linear.app`, and set its name as the Fly secret `GRILL_LINEAR_SECRET`; without it the agent has only the ticket's text, and Approve can't write the spec or file the tickets. When a grill is settled the bot posts Approve, Reject and Keep grilling buttons in its thread; Slack sends the clicks to the app's Interactivity request URL, which `orchestrator/scripts/slack-bot-setup.sh` sets to `/webhooks/slack`.

Every round of a grill is a page, which arrives in its thread as a link to `/grill/<token>/round-<n>.html` on the orchestrator, under `FACTORY_PUBLIC_URL`, or `INNGEST_SERVE_ORIGIN` (which `fly.toml` sets) when that's unset. Anyone holding a link can open it, so don't pass one on. See [docs/services.md](docs/services.md#grills).
