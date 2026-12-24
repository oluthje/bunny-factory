# Hunt task: design

Agreed 2026-12-08 and revised the same day against `main`, where `qa`, `qa-plan`, the QA verdict and PrinceXML in the runner are built. The bar (the `factory-qa-risk` skill), its glossary entries, the invariant list and the `hunt` task are built, filing a ticket per defect included; the first hunt (step 5) has not run yet. The spec is [REC-9498](https://linear.app/bunnyinc/issue/REC-9498). One new task, `hunt`, looks for the defects that would make a customer decide Bunny is not mature enough: wrong numbers, wrong money, and established functionality that blocks them. Everything smaller is a nitpick: one line in the hunt's summary comment, no ticket. Terms are in [glossary.md](glossary.md): hunt, invariant, defect, nitpick and open question are in its QA section.

`qa` ([qa-design.md](qa-design.md)) looks for defects in a branch before it ships. `hunt` looks for the defects already in the product. It runs on `main`, on the whole product, with no release changes.

## The bar

One standard, in the `factory-qa-risk` skill: four tiers, three rules and the classes where money breaks. The skill is the one home of the bar, so an agent on a run grades a failure without reading this doc. `hunt` ships it. `qa` and `qa-plan` keep their four severities (Blocker, High, Medium, Low), which the QA verdict rules on, until a later ticket moves them to the bar. The bar is written so they can adopt it unchanged.

| Tier | Outcome | Bucket |
|---|---|---|
| **Critical** | Wrong money: a customer charged, invoiced, credited or refunded the wrong amount, or not charged at all. A wrong number anywhere a customer reads one: the quote builder, an invoice, analytics. Two surfaces disagreeing on a number. Lost or corrupted data. One account seeing another's data. | **Defect**: gets a ticket |
| **Core** | Established functionality that doesn't work and blocks the user. | **Defect**: gets a ticket |
| **Contained** | Wrong but visible, and the user can get the outcome another way. | **Nitpick**: one line in the summary comment |
| **Cosmetic** | Looks off, works. | **Nitpick**: one line in the summary comment |

- **The test in one line:** would a finance person at the customer lose trust in our numbers, or be unable to bill?
- **Blocking means no workaround a user would find unaided.** A workaround that is convoluted or not obvious doesn't count: the functionality is still blocked.
- **Customer-reachable.** Every step that causes the wrong result goes through the UI, the public API or both. `bin/rails runner` and the database are for seeding data and for locating the cause, never a step and never the only evidence. A wrong value visible only in a table is not a defect until the run finds the screen, export or API field where it surfaces.
- **Time is the one exception.** A customer reaches proration, renewals and trial ends by waiting. A run may move an account forward with account fast forward, as [Moving time](#moving-time) sets out. It never writes state by hand.

### Expected cites its source

Every defect's **Expected** names where the expectation comes from. Sources a run can reach, in order of authority:

1. The public docs and the developer docs (`~/bunny/docs-developer`)
2. `api/schema.graphql`
3. `invariants.md` (below)
4. Existing specs in the repos
5. Ticket text `prepare` passes in: known defects, and tickets linked from recent commits

Slack is out: the runner can't reach it. A decision that lives only there gets written into `invariants.md` once, then it is citable.

With no source, Expected gives a one-line reason, and what kind of reason decides the bucket:

- **Arithmetic or consistency** (the lines don't sum to the total, two surfaces disagree): a defect. Arithmetic needs no authority.
- **A judgment about how the product should behave** (which day proration counts from): an **open question** for Oscar, not a defect.

## Invariants

A hunt doesn't walk a list of flows to see what breaks. It takes one invariant, a relationship between numbers that must hold across surfaces, and tries to break it. For example:

- The quote builder's total = the sum of its lines = the portal's quote page, the quote PDF and the API
- An accepted quote = its first invoice
- An invoice = its payments, credit notes and ledger entries
- MRR and ARR in analytics = the sum of active subscription charges

Two checks per flow:

- **Consistency:** the surfaces agree with each other. A disagreement is a defect with no judgment about intended behaviour.
- **Independent arithmetic:** the run computes the expected number itself from the cited source's rules, which catches a number wrong the same way everywhere, such as a proration.

**The list** is `orchestrator/tasks/hunt/invariants.md`, checked in, approved by Oscar, and uploaded to the runner as one of the task's docs. Each invariant has a stable id (`quote-first-invoice`), the relationship in one sentence, the surfaces it compares and the classes that apply to it, in a format the orchestrator can parse: `prepare` looks an invariant up by id. A read-only pass over the api code seeds it, starting from what the product's own math check, `Jobs::Documents::CheckMathJob`, asserts. It grows by hand in a normal working session, two ways: a hunt turns up a new relationship, or Oscar answers an open question. It is the written definition of "the numbers add up".

**Documents are checked on every surface a customer reads them from.** An invariant that includes an invoice, a quote or a credit note compares the API (`formattedInvoice`, `formattedQuote`, `formattedCreditNote`), the portal's page and the rendered PDF: totals, lines, tax and amount due. The run downloads the PDF as the customer would (`/api/pdf/...`), extracts its text with `pdftotext`, and attaches the file as evidence. A number wrong only on the PDF is a defect. `formattedQuote` marks the quote as viewed, so the run reads it after the checks that depend on the quote's state.

## `hunt`

- **Trigger:** a ticket labelled `oscar-factory:hunt` whose description names one invariant in an `**Invariant:** <id>` line, read the way `qa` reads `**Branch:**`. No line, or an id the list doesn't have, stops the run before any runner starts, with the ids listed. One invariant per run. Filed by hand; "next untried" and a clock come later.
- `branch: "none"` on `main`, `base: null`, with the stack and the browser. No time limit: the run ends when every planned flow is run or blocked. Nothing is pushed.
- **`prepare`** looks up the invariant and gathers the known defects as `qa` does: every open Bug ticket and those completed in the last 60 days, sent to the runner as a file.
- **The prompt** loads `factory-rules`, `factory-stack`, `factory-qa-risk` and `factory-capture`, then gives the invariant method: build flows for the invariant from the classes in `factory-qa-risk` that apply to it (time, arithmetic, repetition, partial failure, state order, boundaries of access), create the data each needs, and run both checks on every one. The method lives in the prompt, not the skill.
- **Setup a run may do:** install Simple Tax, set fixed-rate currencies, seed data. Payments go through Manual Payment or DemoPay.
- **The run writes** a findings file and its evidence files. The structured pass reads the findings in a fresh session, as `qa`'s does.
- **Nitpicks cost nothing.** A run that trips over one notes a line and a screenshot and moves on: no reproduction count, no code location, no chasing.
- **Ends done**: the tickets are the result. With any open question it ends waiting on Oscar (`next: "human"`).
- **The first hunt**, started by hand: "an accepted quote = its first invoice". It crosses two surfaces and needs neither a payment nor moved time.

Everything `hunt` owns lives in `orchestrator/tasks/hunt/`. It has a `hunt` section in `tasks/README.md`, and the new `oscar-factory:hunt` label has a description in the style of the others.

### Reuse

- **From the engine, as it is:** `uploadEvidence`, `relateTickets`, `createTicket`, `teamLabels`, `baseShas`, `Prepared.inputs` and `Prepared.followUp`. `hunt` needs no engine change.
- **From `qa`, by importing its pure modules, never its `index.ts`:** the known defects (`defects.ts`), the label rules (`bug-labels.ts`) and the duplicate follow-up (`parallel.ts`).
- **Its own:** `hunt` renders its own ticket body and summary. They differ from `qa`'s: the expected's source, the disagreeing numbers, the fast-forward line.

### Moving time

- **Account fast forward only.** The run calls the `accountFastForward(id, forwardTo)` mutation over the API. It is a shipped feature, allowed on sandbox warrens and in development, that steps one account forward a day at a time and runs credit expiry, renewals, subscription transitions and billing. It is per account, so one run can hold several accounts at different dates. It only goes forward.
- **Then the analytics job it skips**, with `bunny-stack run api bin/rails runner`: `Jobs::RevenueMovements::CronJob`, which recalculates revenue and MRR. Not `Jobs::Warrens::RecordMrrJob`: that records into Bunny's own warren.
- **No process-wide clock.** No `FAKEDATE`, no `X-Bunny-Time-Travel` header.
- **Fast forward is not the hourly crons.** It is its own code path (`Accounts::FastForward`). A defect found after it is still filed, and its ticket says "Reproduced under account fast forward". The run doesn't try to prove it again through the cron jobs; whoever fixes it checks which path is wrong.

### What a hunt can reach

| Surface | In the stack | Needs a human |
|---|---|---|
| Payments | Manual Payment and DemoPay, both enabled on every warren and fully offline | Declines, retries, dunning (DemoPay always succeeds), anything specific to Stripe or Finix |
| PDFs | Rendered: Prince 16 is in the runner image, unlicensed, so the first page carries a watermark that doesn't touch the numbers. Text extraction needs `pdftotext` (below) | |
| Tax | Simple Tax, installed by the run as part of its setup: a built-in rate table, no outside call | Avalara, Kintsugi, EU VAT number validation |
| Currencies | The base currency and `fixed`-rate currencies | `lookup` rates, which call an outside service |
| Usage | Drained once the stack consumes the `usage` queue (below) | |

Two stack changes. Both are baked into the runner image, so they reach runs at the next snapshot rebuild:

1. **Consume the `usage` and `documents_check` queues** in `runner/stack/queue.yml`. Today usage events are never drained, so every usage invariant would fail for a reason that isn't a defect, and `CheckMathJob` never runs. `documents_check` joins the existing worker. `usage` gets a worker of its own with one thread: `Jobs::UsageEvents::DrainJob` runs for a minute at a time and would hold up `default`. The stack stays one process (`--mode=async`); check what the second worker costs in memory.
2. **Add `pdftotext`** (the `poppler-utils` package) to the runner image.

On a rebuilt snapshot, check that an invoice PDF downloads from `/api/pdf/...` and its text extracts.

### The structured pass

The runner never holds the Linear key: the structured pass returns one result, checked against a zod schema, then again by the orchestrator, and the orchestrator posts.

- **`flows`**: name, class, result (passed, defect, blocked, not reached), the defect it hit, what blocked it, evidence, and a known defect it walked that no longer reproduces.
- **`defects`**: title, summary, tier (Critical or Core), area, steps, expected, the expected's source, actual, the disagreeing numbers, evidence, where, reproduced, whether it was reached under account fast forward, `knownAs`, labels.
- **The expected's source** is a kind and a reference. The kinds are docs, schema, invariants, spec, ticket, arithmetic and consistency. There is no kind for a judgment: that is an open question, so the schema's shape keeps an opinion from becoming a ticket.
- **`nitpicks`**: what, where, area, evidence.
- **`openQuestions`**: the question and what the run saw.
- **`needsHuman`**: what the run couldn't reach.

### What a hunt posts

- **A ticket per new defect, and per regression**, filed straight away, with no review step before it. In the factory's team, unassigned, related to the hunt ticket (not a sub-ticket: it outlives the hunt), with the Bug label, the labels the label rules give it, and no factory label: Oscar gates the fix by adding `oscar-factory:implement`. Priority Urgent for Critical, High for Core, so hunt tickets sort with `qa`'s. A `**Found by:**` line names the hunt ticket, the invariant and the commits tested. The title states the wrong numbers: "Quote total $1,204.50, first invoice $1,200.00 after mid-period upgrade". The body: Steps, Expected with its source, Actual, the disagreeing numbers, Evidence (a failing spec where possible), Where, Reproduced, and "Reproduced under account fast forward" when that is how it was reached.
- **A known defect is matched by behaviour.** A match to an open one is a comment on its ticket with fresh evidence and the commits tested, never a new ticket. A match to one completed in the last 60 days is a regression ticket. A known defect whose flow now passes gets a "no longer reproduces" comment.
- **Before filing**, the follow-up pass `qa` uses asks whether a defect is one another run filed meanwhile, so two hunts at once don't file it twice.
- **A summary comment** on the hunt ticket: a row per flow with its class, result and evidence, the tickets filed, known defects that reproduced or no longer do, the nitpicks (a line and a screenshot each), the open questions, and **Needs a human**: what the run couldn't reach.

### Open questions

Listed in the summary comment. Oscar replies on the hunt ticket; the answer is added to `invariants.md` by hand. No automation: there will be few, and each is a decision about intended behaviour worth a deliberate edit.

## Testing

A good test checks what a pure module returns for a given input, never how it gets there. Tested, each next to its module in `tasks/hunt/`:

- The structured-pass schema: accepts a valid result; rejects a defect with no evidence, no expected or no source; rejects a `knownAs` the run wasn't given.
- Parsing `invariants.md`: ids, classes, and the lookup by a ticket's `**Invariant:**` line, including an unknown id.
- Rendering a defect into a ticket title and body, including the "Reproduced under account fast forward" line, the expected's source and the priority for its tier.
- Rendering the summary comment.
- The prompt's placeholders.

Prior art: `qa`'s `result`, `report` and `scope` modules with their tests, and each task's prompt test. The registry and boundary tests cover `hunt` once it is registered. Not unit-tested: Linear I/O in the task's run code, and the run itself. The acceptance step is the first hunt.

## Build order

Each step is its own PR. Steps 1 to 5 are [REC-9498](https://linear.app/bunnyinc/issue/REC-9498); steps 3 and 5 stop for Oscar.

1. **The stack**: the `queue.yml` change and `pdftotext`, then a snapshot rebuild.
2. **The bar**: the `factory-qa-risk` skill, shipped to `hunt` only, and the glossary entries.
3. **The invariant list**, seeded by a read-only pass over the api code. Oscar approves it.
4. **The `hunt` task**: a named invariant, a ticket per defect, a summary comment.
5. **The first hunt**, started by hand on "an accepted quote = its first invoice". Oscar judges its tickets, summary and nitpicks.

## Later

Shaped by what the first hunt shows:

- **The nitpick log**: a Linear document with a section per product area and a line per nitpick (what, where, evidence link, date), each counted. Matched by behaviour, which needs the agent: `prepare` sends the log to the runner and the structured pass names the line a repeat matches, so each line has a stable id. A repeat raises that line's count and adds nothing. Its glossary entry waits for this ticket.
- **Coverage**: invariant × class, with the result and the date, and "next untried" picking the invariant with the least coverage.
- Both keep their state in the orchestrator's database, with the Linear documents rendered from it: parallel hunts don't overwrite each other, and a hand edit breaks nothing.
- `qa` and `qa-plan` adopting the bar, which changes what the QA verdict counts.
- Hunts on a clock.

Not planned: gateway declines, retries and dunning; Stripe and Finix; Avalara and Kintsugi; looked-up currency rates (a hunt lists these under "Needs a human"). Fixing the nitpicks, or automating the batch fix. Any automation for answering open questions.
