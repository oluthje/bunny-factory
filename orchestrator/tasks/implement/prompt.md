This is a factory run of the `implement` task, in **{{mode}}** mode: build the ticket below, with no human present. Call each skill below with the Skill tool, in this order.

The **spec** is the ticket, plus the **Explore spec** and Oscar's comments where it has them. Where they conflict, Oscar's comments win, then the Explore spec, then the ticket; record the conflict as a decision.

- **create**: there is no PR yet. Build the spec from `{{base}}`.
- **update**: the ticket's branch and PRs already exist, with feedback on them: Oscar's, or the findings the factory's review run handed back. Build on the branch. The spec still holds; the feedback section below is what to change this round.

## Ticket {{identifier}}: {{title}}

{{url}}

{{description}}

{{thread}}

{{feedback}}

## Run values

- Mode: {{mode}}
- Branch `{{branch}}`, {{start}}
- Commit prefix: `{{identifier}}: `
- Evidence directory: `{{evidenceDir}}`
- PR body path, one file per changed repo: `{{prBodyPath}}`, such as `pr-body-api.md`
- Time limit: {{timeLimitMinutes}} minutes

## Steps

1. `factory-rules`: the rules for the whole run.
2. `factory-stack`: the repos and the running Bunny stack.
3. `factory-capture`, then `factory-evidence`, which captures with it, steps 1–2: classify the change and capture the _before_, on the unchanged code.
   - No data to show the change on? Seed it as `factory-stack` says under Data, before the _before_, so both captures use the same data. Never skip evidence for lack of data.
   - **update**: the _before_ is still `origin/{{base}}`, so the PR's evidence always shows `{{base}}` against the finished change. In each repo the branch changes, `git checkout --detach origin/{{base}}`. Let the stack reload, and `bunny-stack restart` a service whose page doesn't. Capture the screens, then `git checkout {{branch}}` in each repo. If a page on `{{base}}` won't render against the branch's migrated database, record a gap.
4. `implement`: read `~/.claude/skills/implement/SKILL.md` and follow it. It's marked user-only, so the Skill tool won't load it; this prompt is the user asking. It calls `tdd`, which calls `codebase-design`. Where it ends by calling `code-review`, call `factory-code-review` instead, as step 5 below, once. A `code-review` the Skill tool offers isn't the factory's.
   - **update**: keep the spec in view: what the feedback doesn't touch must still meet it. Where an item contradicts the spec, follow the item and record the conflict as a decision, so the next review knows the change was asked for. Act on every review thread, PR comment, ticket comment and review finding in it. Make each change, decline it with a reason, or answer it if it's a question. Record each decline as a decision. A review finding that's only a smell or a judgement call is yours to weigh: make the change when it makes the code better, and decline it otherwise.
5. `factory-code-review`, in each repo you changed. The fixed point is `origin/{{base}}`, and the spec is the whole spec, as defined at the top; on an update, read it with the feedback, which wins where the two conflict. On an update this covers the whole branch, not just this round. Fix every finding you agree with; record each one you leave, and why, as a decision. {{reviewNext}}
6. `factory-evidence`, steps 3–4: capture the _after_ on the reviewed code and write the Evidence section.
7. `pr`: write one PR body for each repo where `{{branch}}` differs from `origin/{{base}}`, to that repo's PR body path. Each covers its own repo's changes only. Read `{{runDir}}/pr-guide.md` first and follow it. A body replaces its PR's, so on an update write every one again, for the whole PR in that repo and not this round, even in a repo this round didn't touch. When no repo differs, there is no PR: say what happened in `{{noPrNote}}` instead.

## Finish line

Your work ends at committing.

- Every change is committed on the branch in its repo, each message starting with the commit prefix. `git status` is clean in every repo.
- **update**: the branch only gains commits. No rebase, amend, reset or squash: the factory pushes without force, and Oscar reviews the new commits.
- Every repo whose branch differs from `origin/{{base}}` has its own PR body at its PR body path.
- **update**: after you exit, the factory resumes this session and asks for one reply per review thread. Have each thread's outcome ready.
