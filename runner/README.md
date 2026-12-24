# runner

A Daytona snapshot that runs the bunny stack **without Docker**, so a coding agent can make
and verify end-to-end changes inside one small sandbox.

The team's standard stack (hop + docker compose) is untouched. This repo clones `api`,
`app`, `portal` and `kong` and runs them as they are. It also clones `components`, `docs`,
`docs-developer`, `skills-internal` and `integration-tests`, and runs nothing for them;
`integration-tests` gets its gems, for `bunny-stack cucumber`. Nothing in those repos is edited apart
from the gitignored `.env` files and build output.

## What runs where

| Standard stack (containers) | Here (plain processes) |
|---|---|
| `api` | `bundle exec rails server` on :3000, Puma in single mode |
| `queue` (5 processes) | `bin/jobs --mode=async -c stack/queue.yml`, one process |
| `app`, `portal` | Vite on :3002 and :3006 |
| `kong` | Caddy on :80/:443 (`stack/Caddyfile`, a port of `kong/kong.yml`) |
| `postgres:18`, `redis:7`, `maildev` | the same versions, run natively |

`bunny-infra` (runs as root at boot) starts postgres, redis, maildev and caddy. `bunny-stack`
(runs as the `daytona` user) does everything else:

```sh
bunny-stack up                 # first run: clone, gems, npm, db:setup + seeds; then start all
                               # (checks the snapshot fits the code, rebuilds databases ahead of it)
bunny-stack status
bunny-stack logs api -f
bunny-stack restart app
bunny-stack run api bin/rails c
bunny-stack run api env RAILS_ENV=test bin/rails db:prepare   # once, before running specs
bunny-stack smoke              # end-to-end check through caddy
bunny-stack display            # the virtual display (Xvfb :99) headed browsers and screen recording use
bunny-stack cucumber features/quotes.feature:42   # integration-tests against this stack
bunny-stack down
```

`pdftotext` (`poppler-utils`) is installed, to read the numbers in a PDF the api renders:
`pdftotext -layout invoice.pdf -`.

Browse at `https://bunny.bunny.internal/app` and `/portal`. Mail is at `http://127.0.0.1:8025`.
The team's `bunny.internal` dev cert, taken from the kong repo, is trusted system-wide. For
Playwright, either pass `ignoreHTTPSErrors: true` or add the cert to Chromium's NSS store.

## Keeping in step with the standard stack

These files copy settings from the team's setup. When those change, update them:

- `stack/api.env` copies the `environment:` block of the api service in hop's compose template.
- `stack/Caddyfile` copies `kong/kong.yml`.
- `svc_cmd` in `stack/bunny-stack` copies the `npm start` scripts and the compose commands.
- `Dockerfile` copies the Ruby version from `api/.ruby-version`, and `IT_RUBY_VERSION` from
  `integration-tests/.ruby-version` (the warm build fails when they differ).
- `Dockerfile` pins Playwright, and with it the Chromium build: chromedriver is fetched to match it.
  Bumping `PLAYWRIGHT_VERSION` moves the browser for every run, so try a run before rolling out.
- `Dockerfile` pins Claude Code (`CLAUDE_CODE_VERSION`), and with it the model runs use: they ask for
  `opus`, and each release decides which Opus that is. No rebuild moves it, the weekly one included,
  so bump it when a new release or model is out.
- `Dockerfile` copies the PrinceXML major version and font packages from `api/Dockerfile`.
- `stack/queue.yml` consumes every queue `api/config/queue.yml` consumes (`chat`, `default`,
  `solid_queue_recurring`, `documents_check`, `usage`). A queue no worker consumes takes jobs and
  never runs them.

## Differences from the standard stack
- Job queues share two worker threads in the one process. `chat`, `default`,
  `solid_queue_recurring` and `documents_check` share one, so a chat turn can wait behind a batch
  job that is already running. `usage` has the other, because `Jobs::UsageEvents::DrainJob` runs
  for a minute at a time. The queues are the ones `api/config/queue.yml` consumes.
- Puma runs one process. To change that, set `WEB_CONCURRENCY=2` in `~/bunny/stack.env`.
- kong's `/login`, `/widget`, `/bi` (metabase), `/packs`/`/assets` (admin) and `/plugins/zoom/`
  routes return 502. Those services aren't in the stack. Login itself works: it lives in app at `/app/login`.
- integration-tests scenarios that need Stripe keys fail: the runner has none. SAML scenarios use a
  throwaway identity provider key pair made at build time.

## Building

Snapshots are built on your Mac, never inside a sandbox: Tier 1/2 sandboxes can't reach
`gems.graphql.pro`, so a cold `bundle install` there fails.

1. Copy `.env.example` at the repo root to `.env` and fill it in. `.env` is gitignored and sits
   outside `runner/`, which is the build context Daytona uploads.
2. Turn on Docker Desktop's "Use Rosetta for x86_64/amd64 emulation" (Daytona runs amd64).
3. Run `runner/build-snapshot.sh`. It builds `Dockerfile` (the base) and `Dockerfile.warm` (repos,
   gems, `node_modules`, Chromium, dev and test databases), checks the image for the PAT, then
   pushes it to Daytona with `daytona-v0 snapshot push`. `--no-push` stops after the check.

The GitHub token needs read access to `api`, `app`, `portal`, `kong`, `components`, `docs`,
`docs-developer`, `integration-tests` and the private gem repos (`filter_parser`, `operationable`, `skills-internal`). It reaches the build only as a BuildKit
secret, and run sandboxes never hold it.

### Weekly rebuild

`runner/weekly-rebuild.sh` keeps the snapshot from falling behind `main` (a catch-up fails with
"the snapshot doesn't match this code" when a private gem moves). `runner/launchd/install.sh` runs it
every Sunday at 03:00 through launchd, or at the next wake if the Mac was asleep;
`--uninstall` removes it. Each run:

1. Skips if Docker isn't running.
2. Builds from its own worktree, `../bunny-factory-weekly-snapshot`, detached at `origin/main`.
3. Logs the Daytona CLI in with `DAYTONA_API_KEY`, then runs `build-snapshot.sh`, which pushes.
4. Sets the Fly secret `FACTORY_SNAPSHOT` to the new snapshot, and `FACTORY_SNAPSHOT` in `.env`.
   The machine restarts; runs in flight keep the runner they have, and new runs get the new snapshot.
5. Deletes all but the newest 2 snapshots.

It shows a macOS notification with the result, writes `runner/out/weekly-<stamp>.log` and
`runner/out/weekly-status`, and also posts to Slack when `SLACK_WEBHOOK_URL` is set in `.env`.
`fac status` flags an old snapshot, which catches a week the rebuild didn't run.

To build only the base on Daytona's builder instead, pass the whole directory as context:
`daytona-v0 snapshot create bunny-agent --dockerfile Dockerfile --context .` (a `--context stack`
argument drops the `stack/` directory).
