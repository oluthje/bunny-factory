---
name: factory-stack
description: Reference for the Bunny stack in a factory run: repos, services, specs, browser login, seed data and runner gaps. Use when running, testing or looking at Bunny during a factory run.
---

## Repos

The Bunny repos are in `~/bunny`: `api` (Rails), `app` and `portal` (Vite), and `kong`. Each has its own `CLAUDE.md` / `AGENTS.md`; read it before changing that repo.

`components`, `docs`, `docs-developer`, `skills-internal` and `integration-tests` are there too, checked out like the others, but nothing is running for them:

- `components` is the `@bunnyapp/components` package. `app` and `portal` install it from npm, so a change here doesn't reach the running stack. To run its checks, `npm ci` there first.
- `docs` is the public docs site (Jekyll, with Tailwind through npm). Its gems and `node_modules` aren't installed.
- `docs-developer` is the developer docs, in GitBook markdown. There's nothing to build.
- `skills-internal` is the Bunny AI agent's skills (`SKILL.md` files), a gem the api loads from GitHub at the commit its `Gemfile.lock` pins. The running api doesn't read `~/bunny/skills-internal`, so an edit there doesn't reach the chat. The api picks up a change only after the skills-internal PR merges and a later api PR bumps the pin with `bundle update skills-internal --conservative`. Don't bump it in the same run: the pin must name a commit on skills-internal's `main`. To try an edit in the running stack, run `bundle config set --local local.skills-internal ~/bunny/skills-internal` and `bundle config set --local disable_local_branch_check true` in `~/bunny/api`, then `bunny-stack restart api`. That also rewrites the api's `Gemfile.lock`: afterwards, `bundle config unset --local local.skills-internal`, `bundle config unset --local disable_local_branch_check` and `git checkout Gemfile.lock`, and commit none of it.
- `integration-tests` is the Cucumber + Capybara end-to-end suite, with its gems installed on its own Ruby. Run its scenarios against this stack's `testdata` company with `bunny-stack cucumber features/<file>.feature:<line>`: Chrome, headed on the virtual display (`HEADLESS=true` for headless). Run one scenario per call, under `timeout 600`: a hung browser otherwise fails every later scenario too. Scenarios that need Stripe keys fail for the runner, and its SAML identity provider is a throwaway key pair.

Set one up only when the ticket needs it.

## Stack

Every service is already running natively (no Docker): Rails, Solid Queue, both Vite servers, Postgres, Redis, maildev and Caddy.

- App: https://bunny.bunny.internal/app
- Portal: https://bunny.bunny.internal/portal
- Mail: http://127.0.0.1:8025
- Manage services with `bunny-stack status`, `bunny-stack logs <svc>`, `bunny-stack restart <svc>` and `bunny-stack run api <command>`.

## Specs

`cd ~/bunny/api && bunny-stack run api bin/rspec <files>`: plain `bin/rspec` lacks the stack's database settings and fails before any example runs. The test database is prepared.

Run only the spec files you wrote or changed, plus the specs of the files you changed: a few minutes at most. Never run a whole directory or component. CI runs the full suite on main every hour and catches the rest.

## Migrations

Create a migration with `bunny-stack run api bin/rails generate migration <Name> --database=primary`, so it lands in `db/migrate/primary/` (the api has one migrations folder per database) and its version is the current time. Never type a version yourself, rounded or invented: other runs are writing migrations for related tickets at the same time, their branches are merged together, and Rails refuses two migrations with the same version.

Run `bunny-stack run api bin/rails db:migrate` while no specs are running: specs running across a migration fail with `PreparedStatementCacheExpired`. It rewrites `db/schema.rb` from the runner's database, which has drifted from the repo's, so the diff holds changes that aren't yours. Note your migration's lines and the new version, `git checkout db/schema.rb`, and add just those back.

## Browser

A headless Chromium is available through the Playwright MCP server, and it trusts the `bunny.internal` certificate. To log in as the seeded admin, open the URL this prints:

```sh
bunny-stack run api bin/rails runner 'puts Users::GenerateLoginLink.call(user: User.find_by!(email: "admin@bunny.com"), host: "bunny.bunny.internal").data[:login_url]'
```

## API

To call the API as a customer's client does, create an API client with client credentials enabled (`bunny-stack run api bin/rails runner …`, or Settings → API Clients in the app), exchange its id and secret at `https://bunny.bunny.internal/oauth/token` and call `/graphql` and `/api/...` with the bearer token. Reuse the token: a client gets 12 a minute. The contract is `~/bunny/api/schema.graphql` and `~/bunny/docs-developer`. The dev-only `DevAuthAsUser` header is for seeding, never for showing that something works.

## Data

The runner's database starts with no accounts, products, plans or price lists. When a ticket needs some, seed them yourself; an empty database is never a reason to skip a check or a screenshot.

Bunny's own demo data covers most billing and quoting tickets. It takes a few minutes, and it replaces any demo data already there:

```sh
bunny-stack run api bin/rails runner 'op = Workflows.without_workflow { Warrens::CreateDemoData.call(warren: User.find_by!(email: "admin@bunny.com").warren) }; puts op.success? ? "ok" : op.errors.full_messages'
```

It builds a `Demo` product with plans `Basic` (flat), `Pro` (tiered annual, volume monthly with usage) and `Ultimate` (tiered annual, volume monthly with usage), each with an `Annual` and a `Monthly` price list (codes such as `pro-annual`), and 13 accounts. Nine of them have subscriptions with a year of history, a plan change and a quantity upgrade among them. Its source, `~/bunny/api/components/general/operations/warrens/create_demo_data.rb`, has every name and amount.

When the ticket needs something it doesn't build (another currency, a proration, a specific tier), add just that on top with `bunny-stack run api bin/rails runner` or the API. Seeding is setup: what shows the change goes through the UI or the public API.

## Runner gaps

What production does that the runner can't. They fail because of the runner, not because of the code:

- The login, widget, metabase and admin routes return 502: those services aren't in the stack. Login itself works: it lives in app at `/app/login`.
- Third-party APIs are unreachable: the runner's network is restricted.
- There is no GitHub or Linear access.
- **Gateway rate limits.** Production Kong limits `/graphql` per token; Caddy doesn't. Rails' own limits (token issuance, `/oauth/register`) do run.
- **Gateway behaviour we can't see.** The production Kong config lives in a `kubernetes-infrastructure` repo; `kong/kong-production.yml` is from 2022. Request size limits, allowlists and any other plugins are unknown.
- **Other hosts.** Only `bunny.bunny.internal` resolves, so behaviour across warrens and on the generic `auth` host is limited.

Auth is not a gap: Rails validates tokens, not Kong, and Caddy routes `/oauth`, `/graphql`, `/api` and `/.well-known/oauth-*` as Kong does.
