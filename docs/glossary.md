# Glossary

The shared language for the Bunny factory. Use these terms, and only these, in code, docs, tickets and PRs. When you reach for a word under _Avoid_, use the canonical term instead.

A vendor's own name for its object is fine when you mean that object specifically (a Daytona _sandbox_, a Daytona _session_, a GitHub Actions _workflow_). Don't use it as a name for the factory concept.

## The factory

**Software factory**:
A system of agents that turns tickets, PRs and schedules into merged code, deployed on remote infrastructure we choose. A design has two halves: the **services**, each a slot filled with a product, and the **tasks** whose runs move work through them.

## Tasks and runs

**Task**:
A kind of work the factory performs, defined once and run many times: explore, implement, fix-ci, review, merge, resolve, refactor-scan, qa-plan, qa, hunt, adhoc, ratchet. A task may work on a ticket, a PR, or the codebase as a whole.
_Avoid_: job, workflow, action

**Trigger**:
The event that starts a run: a change in the ticket tracker or git host, a clock in the orchestrator, or another run.

**Run**:
One execution of a task on one runner, from its trigger to its finish, treated as a black box. A run never waits for a human: it ends, and the human's later change to the ticket tracker or git host triggers a new run.
_Avoid_: session

**Runner**:
The disposable machine a run executes on. Nothing on it survives the run: a run's only memory of earlier runs is the ticket tracker, the git host and the orchestrator. A grill's runner is the exception: it outlives every message of the grill, is stopped while the grill is idle and started again by the next message, with its files and the conversation kept, and is deleted only when the grill ends.
_Avoid_: server, host, box, compute, sandbox

**Grill**:
A long-lived conversation between Oscar and an agent about one ticket, such as a candidate, held in a Slack thread on its own runner, which ends when he approves or rejects it. Grills are held one at a time: each open ticket labelled `oscar-factory:grill` has one, the **active** grill has the thread and the runner, and the rest wait in the **grill queue** in the order their tickets were filed. A grill is not a run: a run never waits for a human, and a grill does nothing but wait for one. It has no task, no trigger and no loop cap.
_Avoid_: chat, session (the session is the agent's conversation on the runner), interview

**Explore spec**:
What to build for a ticket, written by an `explore` run after it checked the ticket against the code: the `## Spec` section of its findings comment. Optional: a ticket that goes straight to `implement` has none, and is itself the spec. `implement` follows it with the ticket, and Oscar's later comments over both.
_Avoid_: plan, design doc, PRD

**Candidate**:
A refactor a refactor-scan run proposes, filed as its own ticket: the run files its strongest findings, at most 3, each labelled `oscar-factory:candidate` for good. With **auto-refactor** on (`fac auto-refactor`), its ticket goes straight to `implement`; off, to `explore`, which asks Oscar on the ticket, and nothing is built until he adds `oscar-factory:implement`. He turns one down by cancelling its ticket.
_Avoid_: suggestion, opportunity, proposal

**Digest**:
The hourly Slack DM listing everything waiting on Oscar: tickets that need his merge, bulk branches ready for review, runs that failed or were held, and the grill queue with a reminder when the active grill has been silent for 2 days. Built from **notifications**, the rows the orchestrator records when a run ends waiting on him, a bulk branch's PR into main is ready, or a grill has gone silent. Sent on weekdays 08:00–18:00 Copenhagen time, and never for an hour with nothing new.
_Avoid_: summary, report, alert

## QA

**QA scope**:
One bounded piece of QA work: a branch, an area, its flows, the release changes in it, and what other QA scopes own. Proposed in a `qa-plan` comment and, once Oscar accepts it, filed as a `qa` sub-ticket.
_Avoid_: charter, slice, area, partition, test plan, plain "scope" (API clients have OAuth scopes)

**Flow**:
One end-to-end path a user or an API client takes, walked start to finish. Each flow gets one row in the coverage table.
_Avoid_: test case, scenario, journey, path, use case

**Suspect**:
A possible defect, from the code hunt or a hunch, not yet reproduced. It becomes a defect only with evidence.
_Avoid_: lead, hunch, potential bug, possible defect

**Walker**:
A subagent of a `qa` run that walks a few flows sharing a screen, and the suspects there, in a fresh context, captures the evidence and reports back. The run's main agent briefs walkers one at a time and writes the findings from their reports.
_Avoid_: tester, worker, runner (the runner is the machine)

**Defect**:
A reproduced failure of a flow, or a place where the UI or API breaks its documented contract, with evidence and a severity. A `qa` run files each new one as a Linear ticket labelled Bug, whose priority is its severity; a **known defect** is any open Bug ticket, or one done lately, which a match turns into a regression. A `hunt` grades by tier instead of severity (the `factory-qa-risk` skill): a Critical or Core failure is a defect, filed Urgent or High; a Contained or Cosmetic one is a nitpick.
_Avoid_: bug, issue, finding, problem (Bug is fine as the name of the Linear label)

**Hunt**:
The task that takes one invariant and tries to break it on `main`, filing a ticket per defect. Also one run of it.
_Avoid_: bug hunt, bug bash, audit, sweep (the orchestrator has sweeps)

**Invariant**:
A relationship between numbers that must hold across surfaces, such as an accepted quote equalling its first invoice. Listed in `orchestrator/tasks/hunt/invariants.md`.
_Avoid_: rule, check, assertion, reconciliation

**Nitpick**:
A reproduced failure in the Contained or Cosmetic tier. One line in a hunt's summary comment, never a ticket.
_Avoid_: minor defect, low severity, polish, papercut

**Open question**:
An expected behaviour a run could neither source nor settle by arithmetic. Oscar answers it; the answer goes into `invariants.md`.
_Avoid_: ambiguity, unknown

**Runner gap**:
Something production does that the runner can't, such as calling a third-party API. A flow stopped by one is **blocked**, never a defect.
_Avoid_: known gap, limitation, unsupported

**QA verdict**:
The comment on a `qa-plan` ticket once every filed QA scope has finished: go, go with caveats or no-go, set by rule from the defect tickets' priorities.
_Avoid_: rollup, sign-off, approval, release verdict

## Services

**Service**:
A slot in the factory's design, filled with a product. One product can fill several slots.

**Ticket tracker**:
Where tickets live, and the factory's human interface: humans schedule work by filing tickets, talk to agents in their comments, and their changes to tickets trigger runs.
_Avoid_: issue tracker, ticket manager, project board

**Ticket source**:
Anything outside the factory that creates tickets in the ticket tracker: a feedback button, a monitor, an error tracker, an inbox.
_Avoid_: data source, trigger source, intake

**Git host**:
Where branches, PRs and reviews live.
_Avoid_: code host, forge, repo

**Orchestrator**:
The component that receives triggers, starts runs on runners, and records which runs are queued, in flight or finished.
_Avoid_: dispatcher, scheduler, control plane

**Observability platform**:
Where runners send logs, traces and status, so a human can see what happened inside each run. Optional.
_Avoid_: observability, logs, monitoring, dashboard

## Brakes

Every trigger is an accelerator; brakes keep the factory from becoming a slop cannon.

**Automated checks**:
Deterministic gates (types, lint, tests) that every run must pass.

**Automated review**:
A separate run that reads the diff cold against the codebase's standards and the ticket, when there is one.

**Human review**:
A human reads the PR before it merges. What it catches becomes new automated checks and sharper automated review.

**Throttle**:
A limit on how often a trigger fires (one bug report in ten, a clock once a day). Opened as the brakes earn trust.

**Merge check**:
The merge task's gate before any merge: an agent judges whether each of the ticket's PRs is an easy call, then the orchestrator's own checks (CI green, mergeable, not into production, unchanged since judged) must pass too. All of a ticket's PRs merge, or none.

**Bulk branch**:
A parent ticket's `factory/bulk/<parent>` branch, opted in with `oscar-factory:bulk`. Its sub-tickets' PRs merge into it with no per-PR human review, no agent judgement and no CI; Oscar reviews the batch as one PR into main. It trades per-PR human review for one human review of the batch. With `oscar-factory:skip-review` on the parent too, it trades per-PR automated review for one automated review of the whole batch, which runs on the parent once every sub-ticket is closed, and again after a sub-ticket added later merges. The batch's PR carries each sub-PR's Decisions and Gaps.
_Avoid_: integration branch, batch branch

**Dry run**:
The factory doing everything a merge needs except merging, and saying what it would merge. On until `FACTORY_MERGE_DRY_RUN` is `false`.

**Loop cap**:
The maximum number of tries in a loop of runs before a human must step in.
