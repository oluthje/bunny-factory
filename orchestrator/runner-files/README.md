# What reaches the runner

Each run gets its task's prompt (and extract prompt), its task's skills, Claude Code's settings and `~/bunny`'s `CLAUDE.md`, nothing else. Changing any of them needs no snapshot rebuild.

A task may add input files too big for its prompt (`Prepared.inputs`): `qa`, `qa-plan` and `hunt` get the known defects as `~/run/known-defects.md`, with an index in `qa-plan`'s prompt.

The prompt's Linear uploads come along too: a mockup in the ticket or a screenshot in a comment needs the Linear API key, which the runner never holds. The orchestrator downloads each one to `~/run/linear-uploads/` and points the prompt at that copy (`src/linear-uploads.ts`).

```
runner-files/
├── skills/<skill>/ the skills runs upload to ~/.claude/skills/; which ones each task gets is its `skills` in tasks/<task>/index.ts
├── settings.json   Claude Code's user settings, uploaded to ~/.claude/settings.json for every task
├── bunny-CLAUDE.md uploaded to ~/bunny/CLAUDE.md for every task: imports the api's and the app's CLAUDE.md
└── grill-server/   the agent server a grill's runner runs: not for runs
tasks/<task>/
├── prompt.md       the run's one entry point
└── extract.md      the structured pass's prompt, when the task has one
```

A grill's runner gets something else: `grill-server/`, the agent server that holds the grill's session (`src/grill-runtime.ts` uploads it and runs `npm ci` there on the runner's first start), with the same `settings.json` and `bunny-CLAUDE.md`, and the grill's skills: `factory-stack`, `grill-visual` with the `grilling` skill it calls, and `to-spec` and `to-tickets` for the approve sequence (`GRILL_SKILLS` in `src/grill.ts`). A grill has no task prompt: its session's system prompt (`grillSystemPrompt`) names each of them, has `grill-visual` read by path, and overrides its local-only parts (`GRILLING` in `src/grill-rounds.ts`). `to-spec` and `to-tickets` are read by path too, each when the orchestrator sends its step of the approve sequence, and that message overrides what differs on a runner (`toSpecMessage` and `toTicketsMessage` in `src/grill-decision.ts`). Its `turn.mjs` is pure and tested from `test/grill-server.test.ts`; it is plain JavaScript because the runner's Node (20) runs it as it is. See [docs/services.md](../../docs/services.md#grills).

Everything else in `tasks/<task>/` is orchestrator code, and stays on the orchestrator. The tasks, and each prompt's tree, are in [../tasks/README.md](../tasks/README.md).

`settings.json` holds what Claude Code reads at startup, not what the agent should do (that's the prompt):
- `DISABLE_AUTOUPDATER`: the snapshot pins Claude Code's version; a run doesn't update itself.
- `BASH_DEFAULT_TIMEOUT_MS` (10 min) and `BASH_MAX_TIMEOUT_MS` (30 min): spec runs outlast the 2-minute default.
- `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`: every sub-agent (forks too) and Bash command blocks the turn that started it. Parallel sub-agents still run side by side when spawned in one message. In `-p` mode a turn that ends while background work runs can end the session: the CLI stops that work 10 minutes after the last turn and exits, and the run's uncommitted work is lost.

`bunny-CLAUDE.md` is there because a session starts in `~/bunny`, and Claude Code loads only that folder's `CLAUDE.md` at the start, not the repos' below it. It imports the two repos most tickets change, and points at the rest.

Permissions stay on the command line (`--dangerously-skip-permissions` in `src/functions/run-ticket.ts`), and the Playwright MCP server stays in `--mcp-config`, passed only to tasks with `browser: true`: Claude Code doesn't read MCP servers from `settings.json`.

**The prompt is the one place to read a task.** It lists every skill call, in order, always with the Skill tool except for a skill marked `disable-model-invocation`, which it reads by path (see the root `CLAUDE.md`; today `implement`, `refactor-codebase` and, in a grill, `grill-visual`, `to-spec` and `to-tickets`), and ends with the run's finish line. No skill tells the agent to go and read another skill, except a wrapper calling the skill it wraps (below). A skill may refer to one the prompt has already called: `factory-evidence` captures as `factory-capture` says, and the prompts call `factory-capture` first. An upstream copy that calls another (like `implement` → `tdd`) is named in the prompt too.

## Skills

| Skill | What it is | Tasks |
|---|---|---|
| `factory-rules` | The rules every run follows: headless decisions, time budget, gaps | all |
| `factory-stack` | Reference for the Bunny stack in the runner: repos, services, specs, login, seed data, runner gaps | `implement`, `review`, `explore`, `resolve`, `fix-ci`, `qa` (its walkers), `hunt` |
| `factory-capture` | How to take screenshots and videos (Playwright browser, with cursor and subtitles, or screen recording, with its scripts), and check them | `implement`, `qa` (its walkers), `hunt` |
| `factory-evidence` | Before-and-after screenshots or videos for a visual change, taken as `factory-capture` says | `implement` |
| `factory-code-review` | Reviews what a branch introduced, with parallel Standards, Spec and Bugs sub-agents; bugs are reported under Spec, so a review keeps its two verdicts. Started from Matt Pocock's `code-review`, which it replaced on 2026-12-24: it had no bug pass and no limit to what the branch introduced | `implement`, `review` |
| `factory-qa-risk` | The bar: grades a reproduced failure as a defect (Critical, Core), a nitpick (Contained, Cosmetic) or an open question; the customer-reachable rule, account fast forward and "Expected cites its source"; the classes where money breaks | `hunt` |
| `implement`, `tdd`, `codebase-design` | Matt Pocock's skills, copied from `~/development/.claude/skills` on 2026-11-18 | `implement`; `codebase-design` also `refactor-scan` |
| `refactor-codebase` | Oscar's own, copied unchanged from `~/development/.claude/skills` on 2026-12-08, with its `SMELLS.md` and `HTML-REPORT.md`. It has no upstream, so `skills-lock.json` has no entry for it | `refactor-scan` |
| `grill-visual` | Oscar's own, copied unchanged from `~/development/.claude/skills` on 2026-12-08, with its `REPOS.md` and `template.html`. It has no upstream, so `skills-lock.json` has no entry for it | none: a grill's session |
| `grilling` | Matt Pocock's, which `grill-visual` calls; copied unchanged from `~/development/.claude/skills` on 2026-12-08 (`skills-lock.json` has the commit) | none: a grill's session |
| `to-spec`, `to-tickets` | Matt Pocock's (`skills/engineering/` in `mattpocock/skills`), copied unchanged from `~/development/.claude/skills` on 2026-12-08. `skills-lock.json` has no entry for them: the source's own lock records no commit | none: a grill's session, in the approve sequence |
| `pr` | Dex Horthy's `show-me`, via `~/development/.claude/skills/pr` (see its `CREDITS.md`) | `implement` |

The `factory-` skills are ours. The others, `refactor-codebase` and `grill-visual` included, are **read-only copies**: refresh them from source, never edit them. To change how one behaves in a run, say so in the task's prompt, at the step that calls it (as `implement`'s prompt does to run `factory-code-review` where `implement` calls `code-review`).

## Wrapping a read-only skill

When the change is more than a line or two, or several tasks need the same change, wrap the skill instead: a `factory-<skill>` skill that calls the read-only one with the Skill tool and says what to do differently.

- One level only: a wrapper calls the skill it wraps and nothing else, and nothing wraps a wrapper.
- The task ships both, and the prompt names both at the step ("call `factory-tdd`, which wraps `tdd`"). The task's tree in `tasks/README.md` shows the wrapped skill under the wrapper.

## Adding a skill

Add `skills/<skill>/SKILL.md`, call it from a prompt's steps, add it to that task's `skills` in `tasks/<task>/index.ts`, and add it to the task's tree in `tasks/README.md`.

`test/tasks.test.ts` checks that every shipped skill has a `SKILL.md`, and that each prompt starts with `factory-rules` and names every skill its task ships.
