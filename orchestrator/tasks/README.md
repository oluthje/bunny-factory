# Tasks

One folder per task, holding everything the task owns (see [docs/coding-standards.md](../../docs/coding-standards.md)):

```
tasks/
├── index.ts            the registry: every task, by name
└── <task>/
    ├── prompt.md       the run's one entry point; reaches the runner
    ├── extract.md      the structured pass's prompt; reaches the runner
    ├── *.md            docs the prompt points at, listed in the task's `docs`; reach the runner
                        at {{runDir}}/<file>, read when their step comes up
    ├── index.ts        the task: its skills, browser, branch, time limit, and its part of the run
    │                   (inputs before it, the structured pass, what it does with the work, what it hands off to)
    ├── prompt.ts       its own placeholders in prompt.md (pure)
    └── *.ts, *.test.ts its pure logic, tested next to it
```

The engine that runs every task is in `src/`, and knows no task by name: the contract is the `Task` type in `src/task.ts`. Skills and Claude Code's settings are in [../runner-files/](../runner-files/README.md).


Runs start only from a ticket's `oscar-factory:<task>` label, and every run ends by moving the ticket's labels on. A task with a `clock` doesn't change that: on its cron the factory files a ticket with the task's label (`src/functions/clock.ts`), and `pick-up-tickets` starts the run. Each task decides what comes next (its `conclude` sets `next`: a task, `human` to wait on Oscar, or `done`), and `src/transitions.ts` moves the labels, holding back any run that didn't succeed. A task's `prepare` can also end the run before any runner, with a `Stop`.

The chain: `explore` (easy call) → `implement` (pushed commits) → `fix-ci` (CI green) → `review` (posted on a PR) → `merge` (merged: done). A review that leaves findings, smells included, hands them back to `implement`: that round goes through `fix-ci` and `review` again. A review after it hands its findings back again only while it still says CHANGES REQUESTED, up to 3 rounds (`REVIEW_ROUNDS`); then it goes on to `merge`. Into a bulk branch, where no agent judges the merge, a review still asking for changes waits on Oscar instead. While CI is red, `fix-ci` fixes it and hands the ticket back to itself to wait for CI again, up to 3 fixes per `implement` run. When a PR conflicts with its base, or is behind it, `merge` hands it to `resolve`, which merges the base in and hands it straight back to `merge`. Oscar's flag `oscar-factory:skip-review`, on a ticket or on its parent, takes `review` out of the chain: `fix-ci` hands green CI straight to `merge`.

`refactor-scan` sits before it: on its clock it files a ticket for each of a scan's strongest findings, at most 3, each a candidate queued for `implement`, or for `explore`, which asks Oscar on the ticket, when `fac auto-refactor` is off.

The QA tasks stand apart: they test a branch and change no code. A `qa-plan` run waits on Oscar; a `qa` run files its defects as Bug tickets and waits on no one (design: [docs/qa-design.md](../../docs/qa-design.md)). `qa-plan` proposes QA scopes → Oscar accepts → each is filed as a `qa` sub-ticket, and the `qa` runs go in parallel. Oscar can also file a `qa` ticket by hand. A `hunt` tests `main` instead of a branch: it takes one invariant and tries to break it (design: [docs/hunt-design.md](../../docs/hunt-design.md)). `adhoc` stands apart too: an open-ended brief, read-only, ending in a report that waits on Oscar.

### `implement`

Starts from: the `oscar-factory:implement` label. The factory picks one of two modes:
- **create** when the ticket's branch isn't on GitHub yet: it branches from `main`.
- **update** when it is: it builds on the branch and acts on Oscar's feedback, with the ticket, and its explore spec if it has one, still the spec. The feedback is Oscar's unresolved review threads where Oscar has the last word, plus Oscar's PR comments and ticket comments, plus, when a `review` run queued this one, the findings it handed back (`review/findings.ts`, read from its `review findings` ticket comment). Where an item contradicts the ticket, the agent follows the item and records the conflict as a decision.

Ends with: commits and a PR body per changed repo, each about its own repo only. The factory pushes without force, opens a draft PR per newly changed repo, replaces the body of the open ones, and links the ticket's PRs to each other. A repo whose branch ends with no diff from its base gets no PR (an update that reverted an earlier attempt leaves one). On an update it also posts a reply on each thread. If the run left a diff in a repo, the ticket's label becomes `oscar-factory:fix-ci`, which waits for CI before review.

```
implement/prompt.md          one prompt for both modes: {{mode}}, {{start}} and {{feedback}} differ
├── 1. factory-rules                headless decisions, time budget, gaps
├── 2. factory-stack                the repos and the running Bunny stack: services, specs, login, runner gaps
├── 3. factory-capture              how to take screenshots and videos, and check them
│   factory-evidence             steps 1–2: classify the change, capture the "before" on origin/main
│                                   (an update checks out origin/main to capture it, then returns)
├── 4. implement                    the ticket, with any explore spec, as the spec; an update acts on the feedback on top;
│   │                               its closing code-review is step 5's skill instead
│   └── tdd
│       ├── tests.md, mocking.md
│       └── codebase-design
│           └── DEEPENING.md, DESIGN-IT-TWICE.md
├── 5. factory-code-review          per changed repo, against origin/main; fixes what it agrees with, commits
├── 6. factory-evidence             steps 3–4: capture the "after" on reviewed code, the Evidence section
├── 7. pr                           a PR body per changed repo, for the whole PR there, held to
│                                   implement/pr-guide.md: only that repo's changes, plain
│                                   opening, labels written out, ≤5 Decisions, Gaps, the rest in
│                                   collapsed Run notes, its part of the Evidence step 6 wrote
└── Finish line                     commits with the ticket prefix, history only gains commits, clean git
                                    status, a PR body written per changed repo

implement/extract.md          update only, and only with review threads: not called by the agent. The
                                    factory resumes the session with it after the run, under `claude
                                    --json-schema`, for one reply per thread (done, declined or answered),
                                    checked again with the same zod schema (`replies.ts`), retried up to
                                    2 times. It posts each reply on its thread.
```

### `fix-ci`

Starts from: the `oscar-factory:fix-ci` label, which an `implement` run that pushed commits sets, a `fix-ci` run that pushed a fix sets again, or Oscar does.

Ends with: CI green and the ticket handed to `review`, or a fix pushed and the ticket back on `fix-ci`. Before any runner, `prepare` waits for CI on every PR as `merge` does (`src/ci-wait.ts`: polls every 2 minutes for up to 28). Green hands the ticket to `oscar-factory:review` with no runner; still running when the wait runs out goes to Oscar. A sub-ticket's PR into its bulk branch has no CI, and goes straight to review.

When Oscar's flag `oscar-factory:skip-review` is on the ticket, or on its parent (which covers every sub-ticket), the ticket goes to `oscar-factory:merge` instead of review, and the factory marks its PRs ready for review first, since merge refuses a draft (gates.ts `skipReviewFrom`). It works on any ticket: into main, merge still waits for CI and has its agent judge the PRs; into a bulk branch, the sub-ticket's PRs merge with only the orchestrator's checks, and the batch's review on the parent, then Oscar's, review them with the rest of the batch. A bulk parent's own PR into main is still reviewed: on a parent, the flag is for its sub-tickets. So is a ticket whose last `implement` run hit its time limit (`handOffTimedOut`, from the run's recorded exit code): its own `factory-code-review` step, the only review a skip leaves, may not have run. The implement prompt's step 5 says which applies, so the agent knows whether a review run follows.

On red, the agent gets each failed check with its log up to the last error (`logs.ts`; GitHub Actions jobs only, other checks give their summary). It reproduces the failure, checks whether `origin/<base>` fails the same way, fixes it in the ticket's code, and commits. The factory pushes without force, posts the fix on each PR, and hands the ticket back to `oscar-factory:fix-ci`, which waits for CI on the new head. Nothing committed, a timeout, or a failure the base has too waits on Oscar. Before any runner, a check that fails on the base's head as well stops for Oscar (gates.ts `alsoRedOnBase`), and so does red CI once 3 fix runs (`FIX_ROUNDS`) since the last `implement` run haven't made it green.

It gets the stack for running checks, no browser, and 30 minutes. It has no structured pass.

```
fix-ci/prompt.md             each red PR's failed checks, with their log excerpts, and the fix round
├── 1. factory-rules
├── 2. factory-stack                for running the failed checks
├── 3. reproduce                    the command CI ran, from the repo's CI config, on the branch
├── 4. whose failure                the same command on origin/<base>: red there too stops for Oscar
├── 5–6. fix and check              the smallest fix in this ticket's code; never skip or loosen a test
├── 7. commit                       each fix on its own, with the ticket prefix
├── 8. the fix                      per check: cause, change, what was run; **Decision:** marks
└── Finish line                     the checks pass locally and git is clean, or nothing committed and
                                    the fix file says why
```

### `review`

Starts from: the `oscar-factory:review` label, which a `fix-ci` run that found CI green sets, the `bulk-batches` sweep sets on a bulk parent, or Oscar does.

Ends with: fix commits and a review file. The factory pushes the fixes, posts the review, and marks the PRs ready for review, skipping any closed during the run. If it posted on a PR and left findings, smells and judgement calls included but not its "Decision needed" ones, it hands them back: the ticket gets them in a comment tagged `review findings`, and its label becomes `oscar-factory:implement`. The first round goes whatever the verdict. After it (`reviewRounds`: the `implement` runs a review's hand-back queued in a row, from each run's recorded `next`), findings go back only while either verdict is CHANGES REQUESTED, up to 3 rounds (`REVIEW_ROUNDS`). Otherwise the label becomes `oscar-factory:merge`, as it does when nothing is left: merge's agent weighs the findings itself. Into a bulk branch no agent judges the merge, so a review still asking for changes waits on Oscar instead, and `bulkBlockers` refuses the merge while it stands. With no PR to post on, the ticket waits on Oscar.

It fixes only the findings it's sure of and comments on the rest. It runs specs, so it starts the Bunny stack and gets `factory-stack`. It gets no browser.

On a bulk parent it reviews the whole batch (`reviewsBatch`): the branch is the bulk branch, the PR the batch's PR into `main`, and the prompt adds the sub-tickets' specs, to check against the parent and against each other. The `bulk-batches` sweep queues it once every sub-ticket is closed, and again whenever a sub-PR merged after its last run there, so a sub-ticket added later is reviewed too. Its findings go to `implement` on the parent once a round, whatever the verdict, a run the sweep queued starting a new round; then it ends on Oscar's review of the batch (`human-review`), never `merge`, which doesn't run on a bulk parent.

```
review/prompt.md
├── 1. factory-rules
├── 2. factory-stack                for running specs
├── 3. factory-code-review          per changed repo, against origin/main, with the ticket as the spec,
│                                   read with the PR bodies' Decisions (the prompt carries every open
│                                   PR's body as context, e.g. for a change Oscar asked for that departs from it)
│                                   Standards, Spec and Bugs sub-agents, on what the branch introduced only;
│                                   bugs are reported under Spec
├── 4. fix what it's sure of        one clear fix Oscar would plainly accept; the rest stay findings,
│                                   product calls marked "Decision needed", each with its options
├── 5. the review                   fixed headings: Fixed / Standards / Spec verdicts (after its fixes),
│                                   Decisions, rules it wanted
└── Finish line                     the review written, fixes committed with the ticket prefix, no push

review/extract.md             not called by the agent: the factory resumes the session with it after
                                    the run, under `claude --json-schema`, for the findings it left that
                                    point at a line, every finding it left but its "Decision needed" ones
                                    (for implement), and those as question cards,
                                    checked again with the same zod schema (`review.ts`). If that fails,
                                    it resumes again with the error, up to 2 more times.
                                    After pushing the fixes, it posts one GitHub review per open PR on the
                                    new head: the review as its body, those findings as inline comments (any
                                    outside the diff are dropped). The ticket gets one line pointing at the
                                    PRs, and the findings it hands back to implement, folded. Only with no PR to post on do the question cards and the folded
                                    review go on the ticket.
```

### `merge`

Starts from: the `oscar-factory:merge` label, which a `review` run that posted on a PR sets, a `fix-ci` run that found CI green on a ticket with `oscar-factory:skip-review` sets, or Oscar does.

Ends with: the ticket's PRs merged, all of them or none. Merged, the ticket keeps no factory label (`next: "done"`). A PR that conflicts with its base, or is behind it, sends the ticket to `oscar-factory:resolve`, up to 3 rounds (`RESOLVE_ROUNDS`) since its last `implement` run. Anything else waits on Oscar, with the reason on the ticket and on each PR. When nothing but Oscar's say stands before the merge (the agent held a PR back, `oscar-factory:no-auto-merge` is on, or the dry run would have merged), the ticket also moves to Linear's In Review (`next: "human-review"`, the state named by `FACTORY_REVIEW_STATE`). Red CI, a draft, a failed or partial merge and the like stay where they are. A bulk parent moves to In Review when its batch's PR is marked ready.

Before any runner, `prepare` stops the run when the ticket has Oscar's flag label `oscar-factory:no-auto-merge`, has no open PR, or has the branch in a repo with no PR. Then it reads each PR's mergeable state, and a conflict or a branch behind its base goes to `resolve` before any CI wait or agent (gates.ts `stale`). Then it waits for CI on every PR, polling every 2 minutes for up to 28, and stops on red or a timeout. A PR with no checks at all counts as still running for the first 3 polls, while GitHub registers them. The agent gets no stack and no browser, only `factory-rules` and `rubric.md`, and 10 minutes. It changes nothing: its branch mode is `read`, so nothing it commits is pushed.

Into a bulk branch (`src/bulk.ts`), when the ticket's parent has `oscar-factory:bulk` or its bulk branch exists, `prepare` takes `mergeIntoBulk` instead and no runner starts: no CI wait (CI runs only on PRs into `main`), no agent and no rubric. The orchestrator's checks (`bulkBlockers`) are the gate: no flag label, no review since the last `implement` run still asking for changes (one with `oscar-factory:skip-review` has none), and every PR open, not a draft, unchanged since the run started, and into the ticket's bulk branch, which is never `main` or `production`. A PR that adds a migration whose version the bulk branch already has (`migrationClashes`) stops for Oscar: git merges it cleanly, and every run on the bulk branch after it would fail catch-up. A PR that conflicts with the bulk branch, often because another sub-ticket merged first, goes to `resolve`. Then it squash-merges each PR, live whatever `FACTORY_MERGE_DRY_RUN` says, and closes the ticket. Closing it unblocks: each ticket it blocked whose blockers are now all done or cancelled gets an "Unblocked" comment, which brings it back to `pick-up-tickets`. It starts no run on a ticket with an open blocker. The `bulk-batches` sweep (`src/sweeps/bulk-batches.ts`) opens the bulk branch's draft PR into `main`, keeps each merged sub-PR's Decisions and Gaps in its body, with the findings its last factory review left open (`leftByReview`), queues `review` on the parent once every sub-ticket is closed (which marks the PR ready), marks it ready itself if a review couldn't, and closes the parent when Oscar merges it.

After the run, the orchestrator checks every PR again itself (`gates.ts`): open, not a draft, not into `production`, mergeable, CI green, head unchanged since the agent read it, no flag label. A PR the agent cleared that has gone stale since goes to `resolve`. With `FACTORY_MERGE_DRY_RUN` on, the default, it only says what it would merge. Otherwise it merges in order, each with a merge commit guarded by the head the agent judged, and deletes the branch. A merge that hits a 5xx or a dropped connection is tried up to 3 times, and one GitHub already took counts as merged. A merge that fails after another went in stops there with a partial-merge note: merges aren't undone. Comments on the PRs and the ticket report are separate steps, so a retried report doesn't post on the PRs twice.

```
merge/prompt.md              each open PR with its CI, body, reviews, unresolved threads and comments;
                                   Oscar's ticket comments and the explore findings
├── 1. factory-rules
├── 2. merge/rubric.md             what an easy call is: clear ticket, diff does just that, small,
│                                  tested, local; never a question, an open Decision needed, a one-way
│                                  door, shared framework code, money rules, or auth
├── 3–5. read and judge            the whole diff per repo, against the ticket; review's findings as
│                                  evidence, not the verdict; the PRs judged as one change
├── 6. the verdict                 fixed headings: Verdict / one per PR / Order
└── Finish line                    verdict written, no commits, clean git status

merge/extract.md             not called by the agent: the factory resumes the session with it under
                                   `claude --json-schema` for `{ summary, prs: [{ repo, verdict, reason }],
                                   order }`, checked again with the same zod schema (`verdict.ts`), which
                                   also wants every open PR judged once, retried up to 2 times. An order
                                   that doesn't name every repo once falls back to api, app, portal,
                                   kong (`order.ts`).
```

### `resolve`

Starts from: the `oscar-factory:resolve` label, which a `merge` run that found a stale PR sets, or Oscar does.

Ends with: `origin/<base>` merged into the branch (a merge commit, never a rebase), conflicts resolved, and the typecheck and specs of the touched files run. The factory pushes without force, posts the resolution on each PR, and hands the ticket back to `oscar-factory:merge`, skipping `review`: merge judges the new head again and waits for CI. On a bulk parent it fixes the batch's PR into `main` and waits on Oscar. A run that can't resolve without changing what the base built, or dropping part of the ticket, aborts the merge, commits nothing, and waits on Oscar with the reason.

It gets the stack for specs, no browser, and 30 minutes. It has no structured pass.

```
resolve/prompt.md            each open PR, with why it needs the base: conflicts, or behind
├── 1. factory-rules
├── 2. factory-stack                for typechecking and running specs
├── 3–4. merge and resolve          git merge origin/<base> per repo; keep both sides' intent, adapt
│                                   this ticket's change, never the base's
├── 5. check                        typecheck or lint, and the specs of every file the merge touched
├── 6. commit                       `<id>: Merge <base>`, then any fix on its own
├── 7. the resolution               one line per conflicted file and fix, the checks, **Decision:** marks
└── Finish line                     merged and clean, or nothing committed and the resolution says why
```

### `explore`

Starts from: the `oscar-factory:explore` label, which Oscar sets, or a `refactor-scan` run on its candidates when `fac auto-refactor` is off. It's optional: a ticket can go straight to `implement`.

Ends with: findings, which hold the spec to build, a verdict, and no commits. It settles reversible choices itself and records them; it asks Oscar only about one-way doors, product choices nothing settles, and claims that didn't hold up. The spec is written as if Oscar picks each recommended option, so a yes needs no new run. `implement` follows the spec, and Oscar's later comments over it. The factory posts the findings on the ticket, with any screenshots inline, as a comment tagged `explore findings`, with its open questions as question cards above them. On `easy-call` the ticket's label becomes `oscar-factory:implement`, except on a candidate (`oscar-factory:candidate`), which always waits on Oscar; on `human-needed`, a timeout or no readable verdict, it waits on Oscar.

It works on `origin/main` only (`branch: "none"`): every repo is detached, the ticket's branch is never fetched, and nothing is pushed. It gets the browser for UI claims, and 40 minutes.

```
explore/prompt.md            Oscar's comments on the ticket, and the last findings if it was explored before
├── 1. factory-rules
├── 2. factory-stack
├── 3–6. claims, docs, evidence, map
│                                   each claim checked against the repo's CLAUDE.md and the docs it points at,
│                                   then the code (file:line, a reproduction, or a screenshot); the 2–3 places
│                                   it touches, schema change, one- or two-way door
├── 7. settle the design            decides what's reversible; the rest are open questions
├── 8. the spec                     Behaviour / Approach / Interfaces and data / Tests / Out of scope / Done when
├── 9. verdict                      easy-call: a spec and no open questions; anything else human-needed
├── 10. the findings                fixed headings: Verdict / Spec / Claims / Blast radius / Door / Open questions /
│                                   Decisions (and Gaps); each open question has options and,
│                                   whenever what the user sees differs, a side-by-side mockup
└── Finish line                     findings written, no commits, clean git status

explore/extract.md           not called by the agent: the factory resumes the session with it under
                                   `claude --json-schema` for `{ verdict, questions }`, checked again with the
                                   same zod schema (`findings.ts`), retried up to 2 times. The questions are
                                   rendered as cards (`src/questions.ts`) above the findings, which fold
                                   once the cards carry what Oscar must answer, or on an easy call.
```

### `adhoc`

Starts from: the `oscar-factory:adhoc` label, on a ticket Oscar files by hand whose description is an open-ended brief: "try the new quote builder and tell me what's off", "find out how proration treats a mid-period seat change". An optional `**Branch:** <name>` line picks the branch it works on (`qa/scope.ts` `branchOf`); without one, `main`.

Ends with: a report, and no commits. The factory uploads the captures the report names and posts it on the ticket as written, captures inline, as a comment tagged `adhoc report`. The ticket always waits on Oscar: he picks which findings become tickets, or replies and puts the label back, and the next run gets his comments and the last report. A timed-out run posts what it wrote, flagged as maybe unfinished. There is no structured pass: nothing is routed on the report.

It works on `origin/<base>` (`branch: "none"`): every repo is detached and nothing is pushed. It gets the stack, the browser and 45 minutes. `prepare` gives it the known defects as `qa` does (`qa/defects.ts`), so an issue already ticketed is named, not reported again.

```
adhoc/prompt.md              the brief, Oscar's comments and the last report (renderThread), how many
│                            known defects there are; the known defects file at ~/run/known-defects.md
├── 1. factory-rules
├── 2. factory-stack
├── 3. factory-capture              screenshots and videos, and checking them
├── 4–5. read the brief, do it      the reading that gives Oscar the most to act on, recorded as a Decision
├── 6–7. evidence, each issue       every claim backed; an issue matched against the known defects, else
│                                   Steps from a fresh start, reproduced n/m, Expected with why, captured
├── 8. the report                   fixed headings: Summary / Findings (one fold each: issue, known,
│                                   possible regression or observation) / Open questions / Decisions (and Gaps)
└── Finish line                     report written, captures on disk, no commits, clean git status
```

### `refactor-scan`

Starts from: the `oscar-factory:refactor-scan` label, on a ticket the factory files itself, titled `Refactor scan: <date> <time>` in `FACTORY_TZ` (California by default). Two triggers file it (`ticket.ts`):
- **the clock**, on `FACTORY_REFACTOR_SCAN_CRON`, a five-field cron in that time zone (`0 7 * * 1,4` is Mondays and Thursdays at 07:00). Unset, the clock is off. It files nothing while 3 or more candidates wait undecided: open, and queued for `explore`, waiting on Oscar, or in a grill he asked for.
- **`fac refactor [direction]`**, which always files one, with the direction to look in as the ticket's description.

Ends with: a findings file and an HTML report, and no commits. A finding is one hotspot with its smells and the refactor that removes them, scored twice from 1 to 5: the friction the refactor removes, and its blast radius. Its score is the first less the second. The factory files a ticket for a finding when (`candidates.ts`, `decide`):
- no earlier candidate proposed it: the structured pass names the earlier candidate's ticket, or its title matches an earlier candidate's, whatever that ticket's state;
- its score is 2 or more (`BAR`);
- it is among the 3 strongest left (`CANDIDATE_CAP`), by score, then by friction removed.

Each ticket is titled `Refactor: <finding>`, and has the finding's report card as its description, with a Done when: the card is the spec that gets built. It is labelled `oscar-factory:candidate`, a flag, and with the task that comes next (`candidateTask`), which `fac auto-refactor` decides: on, `oscar-factory:implement`, and the chain takes it from there; off, `oscar-factory:explore`, which always waits on Oscar for a candidate. The factory posts every finding on the scan's ticket with its score and what became of it, the report linked as a file and the findings folded below, then closes the scan's ticket as Done. A run that timed out, or whose findings couldn't be read, files no ticket and leaves the scan's ticket waiting on Oscar.

Before any runner, `prepare` gathers every ticket with the `oscar-factory:candidate` label: its state, and Oscar's last comment where he cancelled it. The prompt carries them, the structured pass may name only those as already proposed, and the selection dedupes against them.

It works on `origin/main` only (`branch: "none"`), across every repo, with no stack and no browser, and 40 minutes.

```
refactor-scan/prompt.md      the ticket's description as the direction, and the earlier candidates
├── 1. factory-rules
├── 2. refactor-codebase            read by path (`disable-model-invocation`); its steps 1 and 2: scope the
│   │                               hotspots from the direction or the commit history, then a sub-agent
│   │                               checks each against its SMELLS.md
│   └── codebase-design             its vocabulary, for a deepening follow-up
├── 3. the findings file            one report card per hotspot: Friction removed / Blast radius / Repos /
│                                   Files / Smells / Problem / Fix (/ Deepening follow-up / Standards); then
│                                   Decisions (and Gaps)
├── 4. the skill's step 3           the HTML report, from the findings as written, at the report path in
│                                   the artifacts dir, not under `$TMPDIR`, and never `open`ed
└── Finish line                     findings and report written, no commits, clean git status

refactor-scan/extract.md     not called by the agent: the factory resumes the session with it under
                                   `claude --json-schema` for `{ findings: [{ title, summary, friction,
                                   blastRadius, alreadyProposed, card }] }`, checked again with the same zod
                                   schema (`candidates.ts`), which also wants a card for every finding that
                                   could be filed, and `alreadyProposed` to be an earlier candidate the run
                                   was given, retried up to 2 times.
```

### `qa-plan`

Starts from: the `oscar-factory:qa-plan` label, on a ticket Oscar files: a `**Branch:**` line (`main` without one), a `**Mode:**` line (`find bugs` without one, or `verify fixes`) and the focus, in his words. The mode is copied into every QA scope it files.

Ends with: proposals, and no commits. The factory posts them as one comment tagged `qa-plan proposals`: the filed QA scopes first, a linked line each, then each one still proposed folded under its number and title, then **Needs a human**, the flows only a runner gap would test. While any is still proposed, the ticket waits on Oscar, who replies ("Accept 1, 2, 4. Drop 3. For 2 also cover coupon stacking") and adds the label again. A later run revises what he asked, and the factory files each QA scope he accepted that isn't filed yet as a sub-ticket titled `QA: <Area>`, with its description (`tasks/qa/scope.ts`, whose `**Branch:**` line `qa` reads). Each is filed already labelled `oscar-factory:qa`, which starts its run, and names the other QA scopes by title, with their tickets where they are filed already. The ones he didn't mention stay proposals. A filed QA scope lives on its ticket from then on: it is never filed again, even cancelled, nor rewritten, and the proposals comment links it instead of repeating it. Once none is left proposed, the run ends done: nothing waits on Oscar, and the QA verdict follows on its own. The comment ends with the proposals as the agent wrote them, folded, for its Decisions and Gaps. Filing anything adds the flag label `oscar-factory:qa-release` to the ticket, never taken off: it is how the QA verdict finds the release. The loop cap (5 runs) bounds the back-and-forth. A run that timed out, or whose proposals couldn't be read, files nothing.

**The QA verdict** is qa-plan's `watch` (`verdict.ts`), not a run. Linear's webhook tells it when a sub-ticket of an `oscar-factory:qa-release` ticket changes, or a ticket related to one does, such as a defect ticket's priority or state (see `Task.watch` in `src/task.ts`). Once every filed QA scope, a sub-ticket titled `QA: …` and not cancelled, has finished, it posts the QA verdict on the qa-plan ticket, tagged `qa verdict`. A QA scope has finished when its last run's report is its coverage, and no `qa` run is queued or working: a run that failed without coverage holds the QA verdict back. The verdict is set by rule: no-go on any Blocker, go with caveats on any High, otherwise go. It counts the tickets each QA scope's last coverage names, the ones it filed and the known ones that reproduced, each at its Linear priority now (Urgent is Blocker; no priority counts as Low): Oscar regrades a defect by changing its priority. A Canceled ticket doesn't count. A ticket marked a duplicate counts once with the ticket it duplicates, at the graver severity, and a ticket two QA scopes hit counts once. Under the verdict come a row per QA scope (passed, defects by severity, blocked, not reached), the Blockers and Highs with their titles, the commits tested, and **Needs a human**: the proposals' list and every blocked flow. It ends with a fingerprint, and is posted again only when that changes: a priority, a ticket cancelled or marked a duplicate, a QA scope run again or one more filed. A coverage posted before defects were tickets still reads: its counts and its known tickets count, its `QA-n` comments don't.

Before any runner, the run's base is the ticket's `**Branch:**` line, and `prepare` gathers what steers the plan by its mode (verify fixes: the release changes; find bugs with no focus: the churn, what landed on the branch in the last 30 days; find bugs with a focus: nothing), the known defects and their file, and the runner gaps, plus the last proposals, every reply of Oscar's since the first proposals, the QA scopes already filed, and **Already covered**: the open QA scopes, with their flows, that other `qa-release` tickets filed on the same branch, and, for find bugs, **Already walked**: the QA scopes of the branch whose last `qa` run finished in the last 30 days, each flow with its result (`parseCoverage`'s `walked`). The runner has no Linear access, so it can't read the other plans itself. It gets no stack and no browser, `branch: "none"`, and 30 minutes.

```
qa-plan/prompt.md            the focus (the ticket's description), the last proposals, Oscar's replies, the
                             filed QA scopes, the mode section (renderMode: what the mode is for, with
                             the release changes or the churn), the known defects' index (their
                             descriptions in ~/run/known-defects.md), Already covered, Already walked,
                             the runner gaps
├── 1. factory-rules
├── 2. map the product              areas and flows, from routes, pages, schema.graphql and docs-developer
├── 3–4. split by area              only the areas the mode section points at, every flow in exactly one;
│                                   depth where it points hardest; one thing to check a flow, marked (UI) or (API), riskiest
│                                   first; sized to one qa run (tasks/qa/scope.ts's budget, checked by the
│                                   structured pass); runner-gap-only flows → Needs a human
├── 5. a later run                  revise what Oscar asked; accepted stays accepted; dropped leaves
├── 6. the proposals                a section per QA scope in the QA scope's own shape, then Needs a human /
│                                   Decisions (and Gaps)
└── Finish line                     proposals written, nothing accepted Oscar didn't accept, clean git status

qa-plan/extract.md           not called by the agent: the factory resumes the session with it under
                             `claude --json-schema` for `{ scopes, needsHuman }`, checked again with the
                             same zod schema (`proposals.ts`), which also wants numbers, areas and flows unique,
                             owners real, and nothing accepted before Oscar's first reply, retried up to 2
                             times.
```

### `qa`

Starts from: the `oscar-factory:qa` label, on a QA scope `qa-plan` filed, or a ticket Oscar files by hand with a QA scope as its description: a `**Branch:**` line, a `**Mode:**` line (`find bugs` without one), the area, its flows, and what other QA scopes own.

Ends with: findings and evidence, and no commits. The factory uploads the evidence the structured pass names. Before it files anything, when Bug tickets were created since the run started (other QA scopes run in parallel and can't see each other), a follow-up pass (`parallel.ts`, `Prepared.followUp`) asks once, in a fresh session given the findings, whether each new defect is one of them; a match is treated as a known defect. Then:
- **A new defect** is a Bug ticket (`report.ts` `renderBugTicket`): unassigned, its priority from its severity (Blocker is Urgent), labelled `Bug` plus the labels the structured pass chose from the team's label rules (`bug-labels.ts`: Area exactly one, Surface all that apply, and any ungrouped label whose description fits), and related to the QA scope. Its title is `<Area>: <what's wrong>`, and its description is written for a reader who comes to it cold: a plain summary, then Steps, Expected, Actual, its pictures, the evidence a file per line, and "Found by QA of `<branch>` in <QA scope> · severity · area"; Where, Reproduced and the agent's notes are folded.
- **A match to a done Bug ticket** is a regression: a new ticket titled `Regression: …`, related to the done one, which stays done.
- **A match to an open Bug ticket** is a comment on it, "Reproduced on" the branch and its commits, with the item when the ticket lists several, the run's severity and the fresh evidence, and the ticket is related to the QA scope.
- **An open known defect whose steps passed** gets "No longer reproduces on", fixed (naming the release change) or not reproduced, for the item walked. Nothing is closed.

Then the coverage summary, tagged `qa coverage`: a head counting new defects and known ones that still reproduce apart, a row per flow, linked to its evidence or its ticket, a **UI not covered** line when the QA scope's `**Interface:**` includes the UI and UI flows went unwalked (the QA verdict lists it under Needs a human), a **No picture** line naming the UI flows walked without a screenshot or video, the commits tested, and the passing evidence and the suspects folded. A run that succeeds ends done: the tickets are its result. A timed-out run with readable coverage files and posts it too, and waits on Oscar: its unreached flows say how far it got. When the follow-up pass fails, every new defect is filed anyway and the report says they may duplicate another QA scope's.

Before any runner, the run's base is the ticket's `**Branch:**` line (`Task.base`; `main` without one), and `prepare` gathers:
- the release changes, for verify fixes only: each repo's first-parent commits in `production..<branch>`, with their PRs and the tickets they name, up to 100 per repo (`release.ts`). None on `production` itself. Find bugs gets none: its code hunt reads the area's own code.
- the known defects (`defects.ts`): every open Bug ticket in the team and every one completed in the last 60 days, page by page with no cap. Their descriptions go to the runner as `~/run/known-defects.md` (`Prepared.inputs`), each cut at 4000 characters; the prompt says only how many there are, and the run greps the file. The label rules go as `~/run/label-rules.md` too, for the structured pass.
- the label rules, from the team's labels and their descriptions (`bug-labels.ts`), for the tickets it files.
- the runner gaps, from `factory-stack`'s "Runner gaps" section, so the list lives in one place.

It gets the stack and the browser, `branch: "none"` on its base, and 90 minutes.

```
qa/prompt.md                 the QA scope (the ticket's description), the mode section (renderMode), how many
                             known defects there are (their descriptions in ~/run/known-defects.md), the
                             label rules, the runner gaps. The main agent runs the QA scope; walkers walk it.
├── 1. factory-rules
├── 2. plan                         the QA scope's flows first, then any from the mode section; no flow just
│                                   to walk an open known defect again; each flow UI or API, the UI flows first
├── 3. the code hunt                read-only subagents, in parallel, over the area's own code (find bugs) or
│                                   the release changes (verify fixes): suspects only
├── 4. walk every flow              two to four flows to a walker, grouped by screen with their suspects,
│                                   one walker at a time (one browser, one database), each briefed with a
│                                   time to report by:
│   └── qa/walk.md                  a walker's brief, uploaded to ~/run/walk.md: factory-stack, then
│       ├── factory-stack           factory-capture; the notes earlier walkers left; UI in the browser, API
│       └── factory-capture         as an external client; evidence for every result; each failure reproduced
│                                   and counted, with its video from before step 1 to the Actual; a short
│                                   report in a fixed shape, a line per flow. Each walker starts with a
│                                   fresh context, so no group's clicks and screenshots weigh on the next,
│                                   or on the main agent
├── 5–7. failures, known defects,   match known defects by behaviour (open: a comment; done: a regression; a
│   suspects                        bundled ticket item by item), labels, runner gaps are blocked, written for
│                                   a cold reader, severity; fixed or not reproduced, never on a runner gap;
│                                   no evidence, no defect
├── 8. the findings                 fixed headings: Coverage / Defects / Known defects checked again /
│                                   Suspects, not reproduced / Decisions (and Gaps)
└── Finish line                     findings written, every evidence file there, clean git status

qa/extract.md                not called by the agent: the factory starts a fresh session with it, the
                             findings and the label rules (`Pass.fresh`: resuming would load the run's
                             whole context again) under `claude --json-schema` for `{ flows, defects, suspects }`,
                             checked again with the
                             same zod schema (`result.ts`), which also wants each flow's result and its fields
                             to agree, every known reference to be one the run was given, each known ticket
                             or item checked once, and each ticket it files to have labels that fit the
                             rules, retried up to 2 times. `report.ts` renders what is filed and posted.
qa's follow-up               not a file: when Bug tickets were created since the run started, the factory
                             asks once more, in a fresh session given the findings, under
                             `claude --json-schema` for `{ sameAs }` (`parallel.ts`), retried up to 2 times.
```

An `implement` run that creates gets Oscar's ticket comments, which refine the ticket, and the latest findings if there are any, as context, not the spec. Comments after the findings answer their open questions. An update's feedback skips them, as it skips every factory comment.

### `hunt`

Starts from: the `oscar-factory:hunt` label, on a ticket Oscar files by hand whose description names one invariant in an `**Invariant:** <id>` line (`invariants.ts`), from `hunt/invariants.md`.

Ends with: findings and evidence, and no commits. The factory uploads the evidence the structured pass names. Before it files anything, when Bug tickets were created since the run started (two hunts, or a hunt and a `qa`, can run at once), `qa`'s follow-up pass (`qa/parallel.ts`, `Prepared.followUp`) asks once, in a fresh session given the findings, whether each defect it would file is one of them; a match is commented on, not filed. Then, each call in a step of its own so a replay files nothing twice (`ticket.ts` renders each):
- **A new defect** is a Bug ticket in the factory's team: unassigned, priority Urgent for Critical and High for Core, labelled `Bug` plus the labels the structured pass chose from the label rules, no factory label (Oscar gates the fix with `oscar-factory:implement`), and related to the hunt ticket, not a sub-ticket. Its title is the defect's, which states the wrong numbers. Its body: the summary, a `**Found by:**` line (the hunt ticket, the invariant, the commits tested), tier and area, Steps, Expected with its source, Actual, the numbers that disagree, its pictures, the evidence a file per line, Where, Reproduced, "Reproduced under account fast forward" when that is how it was reached, and the agent's notes folded.
- **A match to a Bug ticket done in the last 60 days** is a regression: a new ticket titled `Regression: …`, naming the done one in its body and related to it.
- **A match to an open Bug ticket, or to one filed meanwhile,** is a comment on it, "Reproduced on" the commits tested, with the tier, Actual, the numbers and the fresh evidence, and the ticket is related to the hunt ticket.
- **An open known defect whose flow passed** gets "No longer reproduces on", with the flow, what happened instead and the passing evidence, and is related to the hunt ticket. Nothing is closed.

Then the summary comment on the hunt ticket (`report.ts` `renderSummary`, untagged: nothing reads it back): a head counting the flows by result, the tickets filed, the known ones that still reproduce, the nitpicks and the open questions; a row per flow with its class, its result and its evidence or ticket; each defect linked to its ticket; the known defects that reproduced or no longer do; the nitpicks; the open questions; **Needs a human**; and the commits tested. A run that succeeds ends done: the tickets are its result. With any open question it waits on Oscar. A timed-out run with readable results files and posts them too, and waits on Oscar. When the follow-up pass fails, every defect is filed anyway and the report says they may duplicate another run's. A run without readable results files nothing, posts its findings folded, and waits on Oscar.

Before any runner, `prepare` reads `invariants.md` and looks up the ticket's invariant: no `**Invariant:**` line, or an id the list doesn't have, ends the run there with the ids listed (a `Stop`), and so does a list that doesn't parse. Then it gathers, as `qa` does and from `qa`'s pure modules:
- the known defects (`qa/defects.ts`), sent to the runner as `~/run/known-defects.md`, with their count in the prompt.
- the label rules (`qa/bug-labels.ts`), in the prompt and as `~/run/label-rules.md` for the structured pass.
- the runner gaps, from `factory-stack`'s "Runner gaps" section.

It gets the stack and the browser, `branch: "none"` on `main`, and 60 minutes.

```
hunt/prompt.md               the ticket, the invariant (renderInvariant), how many known defects there are
                             (their descriptions in ~/run/known-defects.md), the label rules, the runner gaps
├── 1. factory-rules
├── 2. factory-stack
├── 3. factory-qa-risk              the bar: tiers, the three rules, the classes where money breaks
├── 4. factory-capture
│   hunt/invariants.md           the invariant list, uploaded to ~/run/invariants.md: the invariant's prose
│                                   and the open questions; `docs:` sources are in ~/bunny/docs
├── 5. plan the flows               a baseline, then at least one variation per class the invariant lists
├── 6. set up                       seeded data, Simple Tax, fixed-rate currencies, Manual Payment or DemoPay
├── 7. run each flow                consistency across surfaces and the run's own arithmetic; documents on
│                                   the API, the portal and the PDF (pdftotext); formattedQuote last; time
│                                   only by accountFastForward, then Jobs::RevenueMovements::CronJob
├── 8–9. failures, known defects    matched against known defects first: an open one recorded from the evidence
│                                   at hand, not proved again; then graded by the bar: a new defect or a
│                                   regression reproduced, its Expected sourced, its numbers, labelled; a nitpick
│                                   a line and a screenshot; a judgment an open question
├── 10. the findings                fixed headings: Flows / Defects / Known defects checked again / Nitpicks /
│                                   Open questions / Needs a human / Decisions (and Gaps)
└── Finish line                     findings written, every evidence file there, clean git status

hunt/extract.md              not called by the agent: the factory starts a fresh session with it, the
                             findings and the label rules (`Pass.fresh`) under `claude --json-schema` for
                             `{ flows, defects, nitpicks, openQuestions, needsHuman }`, checked again with the
                             same zod schema (`result.ts`), which has no source kind for a judgment and also
                             wants each flow's result and its fields to agree, every known reference to be one
                             the run was given and checked once, and each defect that would get a ticket to have
                             labels that fit the rules, retried up to 2 times.
hunt's follow-up             not a file: qa's (`qa/parallel.ts`), asked the same way when Bug tickets were
                             created since the run started.
```

## Adding a task

1. Add `tasks/<task>/` with `prompt.md`, `extract.md` if it has a structured pass, `prompt.ts` for its placeholders, and `index.ts` exporting its `Task`.
2. Add it to `TaskName` and `TASKS` in `tasks/index.ts`.
3. Add its Linear label, `oscar-factory:<task>`, and its tree above.
4. Give it `clock: null`, unless a clock should file its tickets: then a `Clock` with its cron and the ticket to file (see `refactor-scan`).

If it needs something the engine doesn't offer yet, add a hook to `Task` that any task could use, in its own commit. `test/boundaries.test.ts` fails if `src/` imports a task's files, or if a task imports another task's `index.ts` or the registry.
