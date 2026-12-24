# QA tasks: design

Agreed 2026-11-25 and built; defects became Bug tickets on 2026-11-28. Two new tasks, `qa-plan` and `qa`, find defects in a branch before it ships and end in a QA verdict: go, go with caveats or no-go. Terms are in [glossary.md](glossary.md) once the entries under [Glossary](#glossary) are added.

## The shape

```
Oscar files a ticket: oscar-factory:qa-plan
  "Mode: find bugs. Focus: billing, portal checkout, the subscriptions API."
  or "Branch: release/2026-11-25. Mode: verify fixes."
        │
        ▼
qa-plan run ── proposes QA scopes in one comment, each numbered and folded ──▶ waits on Oscar
        │
        │  Oscar replies ("Accept 1, 2, 4. Drop 3. For 2 also cover coupon stacking")
        │  and puts oscar-factory:qa-plan back on the ticket
        ▼
qa-plan run ── revises what Oscar asked; files each accepted QA scope as a sub-ticket
        │      already labelled oscar-factory:qa; the rest stay proposals
        ▼
qa runs, in parallel up to FACTORY_MAX_RUNS, one per QA scope
  each files its new defects as Bug tickets, comments on the known ones it met,
  and posts a coverage summary on its own sub-ticket
        │
        ▼
QA verdict ── a sweep posts it on the qa-plan ticket once every filed QA scope has finished
```

Oscar does the partitioning: `qa-plan` proposes, he accepts, edits or drops. He can also file a `qa` ticket by hand with a QA scope in its description, skipping `qa-plan`.

## Inputs to both tasks

- **Branch.** A `**Branch:** <name>` line in the ticket's description; `main` when absent. `qa-plan` copies it into every QA scope it files. A release candidate is a branch like any other.
- **Mode.** A `**Mode:** find bugs | verify fixes` line; find bugs when absent. `qa-plan` copies it into every QA scope it files. The two never mix: a ticket either hunts for new bugs or checks fixes.
  - **Find bugs** hunts for bugs no ticket describes yet. A focus picks the areas, and the last release doesn't matter: each focus area is planned whole, and `qa`'s code hunt reads the area's own code. With no focus, churn picks the areas: `prepare` lists what landed on the branch in the last 30 days (`tasks/qa/release.ts`). Known defects are never a flow; they show where an area breaks and are matched against what a run finds.
  - **Verify fixes** checks that the fixes a release ships hold. `prepare` computes the release changes, `production..<branch>` in every repo: commits, PRs and their linked tickets. Each done known defect a release change fixes gets a flow, with the nearby cases the fix should cover; an open one never does. `qa`'s code hunt reads the release changes for cases a fix missed. Mostly run in bulk before a release.
- **Focus.** The rest of the description, in Oscar's words. It always comes first.
- **Known defects.** `prepare` gathers every open Bug ticket in the team and every one completed in the last 60 days, with no cap (the team has 250+ open). Too many for the prompt: their descriptions go to the runner as `~/run/known-defects.md`, and the prompt carries an index (id, state, title) and says to grep the file. See [Duplicates](#duplicates).
- **Runner gaps.** Both prompts carry the list (below), filled from `factory-stack`'s "Runner gaps" section by a placeholder so it lives in one place.

## `qa-plan`

- `branch: "none"` on the named branch, no stack, no browser. It reads code, and the release changes or the churn as its mode says.
- **Partitions by product area**, proposing QA scopes only for the areas its mode points at: the focus, the churn or the release changes. Every flow belongs to exactly one QA scope.
- **One flow, one thing to check**, marked `(UI)` or `(API)`: anything a user can do in the app is UI. Riskiest first, since the tail is what a `qa` run leaves unreached.
- **Sized to one `qa` run**: 8 minutes a UI flow, 4 an API flow, at most 64 a QA scope (about 8 UI flows) (`tasks/qa/scope.ts`). A `qa` run has no time limit; the cap keeps QA scopes small enough to run in parallel. The structured pass refuses a bigger proposed one, or one with unmarked flows; an accepted one stays as Oscar accepted it. An area too big for one run is split along its screens or features.
- **Knows what other plans cover.** Before the run, the orchestrator gathers the open QA scopes, with their flows, that other `qa-plan` tickets filed on the same branch, and the prompt lists them as **Already covered**: the runner has no Linear access to read them itself.
- **Aims where earlier runs didn't reach** (find bugs only). The orchestrator also gathers the QA scopes of the same branch whose last `qa` run finished in the last 30 days, from any plan, open or done, each flow with its result from the run's coverage. The prompt lists them as **Already walked**: a flow that passed isn't proposed again as it was, only its untested neighbours, or itself where commits since touched its code; a flow not reached is open ground and comes first; a blocked one stays out; a defect is a known defect.
- **Leaves out what only a runner gap would test.** A flow that sits entirely behind one is not proposed; it goes in the comment's **Needs a human** section, which the QA verdict repeats.
- **First run:** posts the proposals and waits on Oscar (`next: "human"`).
- **A later run:** reads Oscar's reply to the last proposals. Its structured pass returns the accepted QA scopes; the orchestrator files each as a sub-ticket of the `qa-plan` ticket, labelled `oscar-factory:qa`. QA scopes Oscar didn't mention stay proposals. The comment lists the filed QA scopes first, a linked line each, then the ones still proposed. While any is still proposed the run waits on Oscar; once none is, it ends `next: "done"`. The loop cap (5 runs) bounds the back-and-forth.

A QA scope's description, proposed or filed:

```markdown
**Branch:** release/2026-11-25
**Mode:** verify fixes
**Area:** Portal checkout
**Interface:** UI and API

**Flows**
1. Checkout with coupon, then plan change (UI)
2. Guest checkout with card, single plan (UI)
3. Create a subscription via the API, then fetch its invoice (API)

**Release changes in this area**
- api#1234 "Prorate on plan change" (REC-88)

**Owned by another QA scope**
- Invoice PDFs, refunds → QA: Billing (REC-201)
- Admin settings → QA: Settings (REC-202)
```

"Owned by another QA scope" is what keeps parallel runs from covering the same ground: overlaps show while Oscar reviews the proposals, not later as duplicate defects.

## `qa`

- `branch: "none"` on the QA scope's branch, with the stack and the browser. Nothing is pushed.
- **Job 1, end to end: walk every flow in the QA scope**, as the user or API client would, creating the data each flow needs. This is the main job.
  - **UI flows** in the browser. When the QA scope's interface includes the UI, a flow a user can do in the app is a UI flow, with the API only for seeding and checking, and the UI flows go first: API calls are quicker, and done first they use up the time the UI needs.
  - **API flows** as an external client: create an API client with client credentials enabled (`bin/rails runner`, or Settings → API Clients in the app), exchange its id and secret at `https://bunny.bunny.internal/oauth/token`, call `/graphql` and `/api/...` with the bearer token. Reuse the token: issuance is limited to 12 a minute per client. Check behaviour against the contract: `api/schema.graphql` and the developer docs in `~/bunny/docs-developer`. The dev-only `DevAuthAsUser` header is for seeding data only, never in an API flow.
- **Job 2, the code hunt.** Read-only subagents go through the code for suspects, in parallel: the area's own code to find bugs, the release changes in it to verify fixes. Each suspect becomes an extra flow to try in the UI or the API, or with a spec.
- **Walkers do the UI and API work.** The main agent briefs walkers, subagents with fresh contexts, one at a time since there is one browser and one database, each with two to four flows that share a screen: each walker pays to load the stack and the app afresh. A walker walks its flows, captures the evidence, reproduces any failure and reports back; the main agent matches known defects, grades and writes the findings. One context across every flow grew to 600k tokens, re-read on each of 300 turns.
- **No evidence, no defect.** A suspect that never reproduces goes in the summary's folded **Suspects, not reproduced** list, not in a comment of its own.
- **Runner gaps are never defects.** A flow stopped by one is blocked.
- **Known defects are matched, not reported again.** See [Duplicates](#duplicates).
- A run that succeeds ends done (`next: "done"`): its tickets are the result, and Oscar works them like any other Bug ticket. One that fails or is stopped as hung waits on Oscar.

### What a `qa` run posts

The runner never holds the Linear key: the run writes its evidence files and a findings file, the structured pass returns `{ flows, defects, suspects }` (zod-checked, retried up to 2 times), and the orchestrator uploads the evidence (`src/evidence.ts`), files and posts.

**One Bug ticket per new defect**, unassigned, with no parent, related to the QA scope:

- **Priority from severity:** Blocker → Urgent, High → High, Medium → Medium, Low → Low. Severity *is* the priority from then on: Oscar regrades a defect by changing it.
- **Labels:** `Bug`, plus the labels the structured pass chose from the team's label rules, read from Linear's label and label-group descriptions as the `linear-labels` skill reads them: Area exactly one, Surface (UI, API, Portal) all that apply, and any ungrouped label whose description fits. The orchestrator checks the choice against the rules.
- **The title:** `<Area>: <what's wrong>`, under 80 characters, in the screen's words: one wrong result, no code names unless the defect shows only in the API.
- **The description**, written for a reader who comes to it cold:

```markdown
A double click on Refund refunds the invoice twice, so the customer gets back double what they paid.

**Steps**

1. Given: a paid invoice
2. Open the invoice, click Refund, confirm; click Refund again before the modal closes

**Expected:** one credit note; the second click does nothing.

**Actual:** two credit notes, each for the full amount.

(the pictures)

**Evidence**

- ▶ double-refund.mp4
- refund_twice_spec.rb (fails: expected 1, got 2)

Found by QA of `production` in [REC-8927](…) · High · Invoices › Refunds

+++ Agent notes

**Where:** api/app/services/refund_invoice.rb:41, app/src/invoices/RefundModal.tsx:88
**Reproduced:** 3/3

spec output, console errors, network log excerpt

+++
```

A contract mismatch (the developer docs say one thing, the API does another) is a defect; it says which side looks wrong.

**The coverage summary**, one comment on the QA scope: a row per flow, every result linked to its evidence or its ticket, the passing evidence folded. The head counts new defects and known ones apart: `8 flows · 4 passed · 2 new · 1 known still reproduce · 1 blocked · 0 not reached`.

| Flow | Result |
|---|---|
| Guest checkout, card | ✅ Passed |
| Coupon then plan change | ❌ New: REC-9001 (High) |
| Refund a paid invoice | ❌ Known: REC-201, still reproduces (High) |
| Pay with a third-party gateway | ⛔ Blocked: third-party APIs unreachable |
| ... | ⏭ Not reached |

When the QA scope covers the UI and the run left UI flows unwalked, a line under the head says how many: `⚠️ **UI not covered:** none of the 8 UI flows was walked.` The QA verdict lists it under **Needs a human**. The commits tested go under the table, one SHA per repo. "Not reached" keeps an unfinished run honest.

### Evidence

| Result | UI | API |
|---|---|---|
| ✅ Passed | End-state screenshot | Transcript of the key calls, and a screenshot of the result in the app when the app shows it |
| ❌ Defect | Screenshot, or a video when it takes several steps | Transcript (request, status, response; secrets masked) or a failing request spec, and a screenshot or video of it in the app |
| ⛔ Blocked | The runner gap that blocked it | The runner gap that blocked it |

Anything wrong a user can see in the app gets a screenshot or video of it there, however it was found: a defect, and a suspect too, even one seen once. One found through the API or a spec is opened in the app and captured where it shows (a stale total after a price adjustment is a video in the quote builder, not only a transcript). Only what leaves no trace in the app goes without. A suspect's capture is linked from its line in the folded list.

Screenshots are cheap, so every pass gets one; videos only for defects and suspects, since one for every passing flow would eat the time and the storage. A UI flow walked with no screenshot or video among its evidence, or its defect's, is named on a `⚠️ **No picture:**` line under the coverage head. A failing spec is the best evidence: it becomes the red test when the defect is fixed.

### Duplicates

The review of the first runs ([REC-8910](https://linear.app/bunnyinc/issue/REC-8910), [REC-8919](https://linear.app/bunnyinc/issue/REC-8919)) found 10 of 88 defects were duplicates the runs missed: the Escape bug filed five times across parallel QA scopes, older open bugs past the 100 the runs were shown, and regressions of done tickets the runs never saw.

- **Matched by behaviour.** The agent compares each defect with the known defects: the same steps and the same wrong result. Never by area (a feature or docs ticket in the same area isn't a match) or code location, which moves between commits.
- **A match to an open Bug ticket is a comment on it**, not a new ticket: "Reproduced on `<branch>` (`<shas>`)", the QA scope, the run's severity and the fresh evidence. The ticket is related to the QA scope. The coverage row reads ❌ Known: REC-201.
- **A match to a done Bug ticket is a regression:** a new ticket titled `Regression: …`, related to the done one, whose first line names it. The done ticket is never reopened.
- **A known ticket that bundles several defects** is matched item by item: the structured pass names the item (`knownItem`). A whole-ticket "no longer reproduces" needs every item walked.
- **An open known defect whose flow now passes** gets a "No longer reproduces on `<branch>`" comment, fixed or not reproduced, with its passing evidence. Nothing is closed. A flow a runner gap stopped is blocked, never "no longer reproduces".
- **Between parallel QA scopes**, which can't see each other: just before filing, the orchestrator lists the Bug tickets created since the run started. When there are any, it resumes the session once more (`Prepared.followUp`) and asks, for each defect it would file, whether it is the same behaviour as one of them. A match becomes a comment on that ticket. If that check fails, the defects are filed anyway and the report says they may be duplicates.
- **What's left** Oscar marks a duplicate in Linear, as with any ticket. The QA verdict counts the pair once, at the graver severity.

### Severity

| Severity | Meaning |
|---|---|
| **Blocker** | Don't ship: data loss, wrong money, a core flow broken, a security hole |
| **High** | Ship only with a fix or a conscious waiver |
| **Medium** | Real, with a workaround; fix soon |
| **Low** | Cosmetic or rare |

## The QA verdict

A watch on the `qa-plan` ticket notices when every filed QA scope has finished, and posts the QA verdict there. Linear's webhook tells it when a QA scope changes, or a ticket related to one does: a defect ticket's priority or state.

- **The defects are tickets:** those each QA scope's last coverage names, the ones it filed and the known ones that reproduced.
- **The verdict, by rule, not by an agent:** no-go on any Blocker, go with caveats on any High, otherwise go. Each ticket's severity is its Linear priority now, so Oscar overrules the verdict by changing a priority. A change posts the verdict again.
- **Each defect once.** A Canceled ticket doesn't count. A ticket marked a duplicate counts with the one it duplicates, at the graver severity: the coupon bug filed as [REC-8981](https://linear.app/bunnyinc/issue/REC-8981) (Blocker) and [REC-8969](https://linear.app/bunnyinc/issue/REC-8969) (High), both duplicates of [REC-8176](https://linear.app/bunnyinc/issue/REC-8176), is one Blocker. A ticket two QA scopes hit is one defect.
- A table per QA scope: passed, defects by severity, blocked, not reached.
- The Blockers and Highs, with their titles.
- The commits tested.
- **Needs a human:** what `qa-plan` left out and every blocked flow.

## Runner gaps

What production does that the runner can't. Both prompts carry this list; a flow stopped by one is blocked.

- The login, widget, metabase and admin routes return 502: those services aren't in the stack. Login itself works: it lives in app at `/app/login`.
- Third-party APIs are unreachable.
- No GitHub or Linear access.
- **Gateway rate limits.** Production Kong limits `/graphql` per token; Caddy doesn't. Rails' own limits (token issuance, `/oauth/register`) do run.
- **Gateway behaviour we can't see.** The production Kong config lives in a `kubernetes-infrastructure` repo; `kong/kong-production.yml` is from 2022. Request size limits, allowlists and any other plugins are unknown.
- **Other hosts.** Only `bunny.bunny.internal` resolves, so behaviour across warrens and on the generic `auth` host is limited.

Auth is not a gap: Rails validates tokens, not Kong, and Caddy routes `/oauth`, `/graphql`, `/api` and `/.well-known/oauth-*` as Kong does.

## Engine changes

Each is a hook or fix any task can use, in its own commit (see [coding-standards.md](coding-standards.md)).

1. **Choosing the branch.** Today `branch: "none"` means `origin/<base>`, and the base is `main` or a bulk branch. Add a way for `prepare` to set the run's base from the ticket. Merging stays impossible: `production` is in `PROTECTED_BASES`, and `qa` never pushes.
2. **Rebuilding databases that are ahead of the code.** The snapshot's databases are migrated to a recent `main`, and catch-up only runs `db:migrate`, which never undoes a migration. On a branch behind `main` (`production`, a release candidate, an old feature branch) the code runs against a newer schema: false defects, or real ones hidden. In `bunny-stack up`, before services start:
   - **The check**, for each of api's three databases (`primary`, `events`, `queue`, each with its own `db/migrate/<db>` and schema file) and their test copies: a version in `schema_migrations` with no file in the branch's migrations folder, ignoring versions older than the folder's oldest file (so a squash doesn't trigger it).
   - **The rebuild**, when any is ahead: development `db:drop`, then `bunny-stack setup`'s fresh path (`db:setup db:migrate`, the CORS whitelist); test `RAILS_ENV=test db:drop db:prepare`.
   - **A line in `catch-up.log`** naming each database that was ahead and by which versions.
   - A few minutes, only on runs that need it. Every task gets it; it fixes stale `implement` updates too. It needs a snapshot rebuild. A second warm snapshot built from `production` is the fallback if QA on `production` becomes frequent.
3. **The snapshot check against the run's branch.** The pre-run check compares the snapshot with `main`'s Ruby, Node and private gem versions; it must compare with the run's branch. `production` already differs: api#7409 put Ruby 3.4.13 there as a hotfix.
4. **The QA verdict sweep**, unless a hook for "every sub-ticket of a ticket finished" already fits.

## Glossary

Add a **QA** section after _Tasks and runs_, and `qa-plan` and `qa` to the task list in _Task_. Rename `factory-stack`'s "Known gaps" to "Runner gaps".

**QA scope**:
One bounded piece of QA work: a branch, a mode, an area, its flows, the changes in it, and what other QA scopes own. Proposed in a `qa-plan` comment and, once Oscar accepts it, filed as a `qa` sub-ticket.
_Avoid_: charter, slice, area, partition, test plan, plain "scope" (API clients have OAuth scopes)

**Flow**:
One end-to-end path a user or an API client takes, walked start to finish. Each flow gets one row in the coverage table.
_Avoid_: test case, scenario, journey, path, use case

**Suspect**:
A possible defect, from the code hunt or a hunch, not yet reproduced. It becomes a defect only with evidence.
_Avoid_: lead, hunch, potential bug, possible defect

**Defect**:
A reproduced failure of a flow, or a place where the UI or API breaks its documented contract, with evidence and a severity.
_Avoid_: bug, issue, finding, problem

**Runner gap**:
Something production does that the runner can't, such as calling a third-party API. A flow stopped by one is **blocked**, never a defect.
_Avoid_: known gap, limitation, unsupported

**QA verdict**:
The comment on a `qa-plan` ticket once every filed QA scope has finished: go, go with caveats or no-go, set by rule from the defects' severities.
_Avoid_: rollup, sign-off, approval, release verdict


## Build order

1. The engine changes 1–3: useful on their own, and `qa` gives false defects without 2.
2. `qa`, filed by hand: a QA scope in the description. That alone makes parallel QA possible.
3. `qa-plan`: proposals, then filing accepted QA scopes.
4. The QA verdict sweep.
