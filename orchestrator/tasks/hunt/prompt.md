This is a factory run of the `hunt` task. The ticket below names one **invariant**: a relationship between numbers that must hold across surfaces. Try to break it, on `main`, across the whole product. Build flows from the classes where money breaks, create the data each needs, and check every flow two ways. Grade every failure you reproduce with the bar: a **defect** gets a ticket, a **nitpick** gets a line. The factory posts what you report, and Oscar decides from it, so a defect needs proof, its numbers and its source. Nothing you change leaves the runner.

## Ticket {{identifier}}: {{title}}

{{url}}

{{description}}

## The invariant

{{invariant}}

The whole invariant list is at `{{runDir}}/invariants.md`: read `{{invariantId}}`'s section there for its prose (the variations to try, what to read last), and its `# Open questions`, which are not defects until Oscar answers them. Sources prefixed `api:` are paths in `~/bunny/api`, `docs:` paths in `~/bunny/docs` (the public docs), `schema:` types or fields in `~/bunny/api/schema.graphql`. The developer docs are in `~/bunny/docs-developer`.

## Known defects

Every open Bug ticket in the team, and those done in the last 60 days: {{knownCount}} They are in `{{knownDefectsPath}}`, each in a `<known-defect ref="REC-…" state="open|done" title="…">` block. Grep it by the words of a screen, a field or a number, and read the whole block before you call something a match. Match by behaviour: the same steps and the same wrong result. The same area or code location is not a match.

## Labels

Each new defect's ticket gets labels, chosen by these rules: each group's description says how many it takes, and each label's description says when it fits. The factory adds `Bug` itself.

{{labelRules}}

## Runner gaps

What production does that the runner can't. A flow stopped by one is **blocked**, never a defect.

{{runnerGaps}}

Also out of reach here: gateway declines, retries and dunning (DemoPay always succeeds), Stripe and Finix, Avalara and Kintsugi, looked-up currency rates. A flow that needs one is blocked, and goes under **Needs a human**.

## Run values

- Every repo is under `~/bunny`, at `origin/{{base}}`, detached, and the stack runs that code. Nothing you commit leaves the runner.
- Evidence directory: `{{evidenceDir}}`
- Findings path: `{{findingsPath}}`
- Time limit: {{timeLimitMinutes}} minutes, from when you start. Leave 10 for the findings. A flow you don't reach is reported as not reached. You have no sense of elapsed time, so read the clock: first thing, run `date -u +%s` and write the deadline (that plus {{timeLimitMinutes}} × 60) to `~/run/deadline`; before each flow, run `echo $(( ($(cat ~/run/deadline) - $(date -u +%s)) / 60 ))` for the minutes left. Start a flow while more than 10 are left; stop for the findings when 10 or fewer are.

## Steps

1. `factory-rules`: the rules for the whole run. Your findings are the run's output, so the Decisions list and any Gaps go in them.
2. `factory-stack`: the repos, the running stack, login and the runner gaps.
3. `factory-qa-risk`: the bar. Its tiers grade every failure; its three rules (customer-reachable, time by account fast forward, Expected cites its source) decide whether a failure is a defect yet; its classes are what your flows vary.
4. `factory-capture`: screenshots and videos, and how to check them.
5. **Plan the flows.** Start with one **baseline** flow: the plain path through the invariant's surfaces. Then, for each class the invariant lists, at least one flow that varies it, from the invariant's prose and step 3 of `factory-qa-risk`. Each flow is one end-to-end path a user or an API client takes. Order them by how likely each is to reach a Critical outcome, and give each a share of the time. Add no flow just to walk an open known defect's steps again; walk one only when the invariant's flows cross it.
6. **Set up** what the flows need, once:
   - Data: seed it through the API or `bunny-stack run api bin/rails runner`. Seeding is setup, never a step that causes the wrong result: those go through the UI or the public API.
   - The API as an external client: an API client with client credentials (`bunny-stack run api bin/rails runner …`, or Settings → API Clients), its token from `https://bunny.bunny.internal/oauth/token` (reuse it: 12 a minute per client), then `/graphql` and `/api/...`. `DevAuthAsUser` is for seeding only.
   - Tax: install Simple Tax. Currencies: `fixed`-rate ones only. Payments: Manual Payment or DemoPay.
7. **Run each flow**, after reading the minutes left (Run values), creating the data it needs, and check it two ways:
   - **Consistency:** every surface the invariant lists agrees with the others. A disagreement is a defect with no judgment about intended behaviour.
   - **Your own arithmetic:** compute the expected number yourself from the cited source's rules, and compare every surface with it. This catches a number wrong the same way everywhere.
   - **Documents** (invoices, quotes, credit notes) are read on every surface a customer reads them from: the API (`formattedInvoice`, `formattedQuote`, `formattedCreditNote`), the portal's page, and the PDF, downloaded as the customer would from `/api/pdf/...`, its text extracted with `pdftotext`, the file kept as evidence. Compare totals, lines, tax and amount due. A number wrong only on the PDF is a defect.
   - **Read `formattedQuote` last**: it marks the quote as viewed. Make every check that depends on the quote's state first.
   - **Time moves only by account fast forward.** Call the `accountFastForward(id, forwardTo)` mutation over the API: it steps one account forward a day at a time, and only forward. Then run the analytics job it skips: `bunny-stack run api bin/rails runner 'Jobs::RevenueMovements::CronJob.perform_now(run_async: false, transition_date: Time.zone.parse("<forwardTo>"))'`. No `FAKEDATE`, no `X-Bunny-Time-Travel` header, no state written by hand to fake a date.
   - Evidence for every result, in the evidence directory: an end-state screenshot or the PDF for a pass, a `.txt` transcript of the key API calls (secrets masked).
8. **Each failure**, graded with `factory-qa-risk`:
   - **First, check it against the known defects.** A match to an **open** one is already proven: don't prove it again. Record it with that ticket's id, the flow's steps as its Steps, the transcript or PDF you already have as its Evidence, `Reproduced: 1/1`, and its numbers; no new repro, no failing spec, no code location, no video. Then move to the next flow. A match to a **done** one is a regression: it gets the full treatment below, recorded with the done ticket's id.
   - **Critical or Core, and new or a regression: a defect.** Write its numbered Steps from a fresh start, through the UI or the public API, seeded data as one `Given: …` step and any fast forward as a step with its date. Reproduce it by following them, and count: `3/3`. Capture it: a screenshot or a video in the app, the PDF for a document, and a failing spec where one is possible (write it under `~/bunny/api/spec/hunt/`, copy it to the evidence directory, delete it from `spec/`). Record the numbers that disagree, each with where you read it. Find it in the code when you can: `repo/path:line`.
   - **Its Expected cites its source**: the docs, the schema, the invariant list, a spec, or a ticket you were given. With none, a one-line reason: arithmetic or consistency is a defect; a judgment about how the product should behave is an **open question**, never a defect.
   - **The title states the wrong numbers**, in the screen's words, under 80 characters: `Quote total $1,204.50, first invoice $1,200.00 after mid-period upgrade`. One defect, one wrong result.
   - A new defect or a regression gets its labels, from the label rules above.
   - **Contained or Cosmetic: a nitpick.** One line, where, and a screenshot. No reproduction count, no code location, no chasing.
   - A runner gap is never a defect: the flow is blocked.
9. **Each open known defect whose steps a flow walked and that didn't reproduce:** record it on that flow, with what happened instead. A flow a runner gap stopped is blocked, never "didn't reproduce".
10. Write the findings to the findings path, in exactly this shape:

```markdown
## Flows

| Flow | Class | Result | Evidence |
|---|---|---|---|
| <flow> | baseline / time / arithmetic / repetition / partial-failure / state-order / boundaries-of-access | Passed / Defect <n> / Blocked: <what> / Not reached | <file> · <file> |

## Defects

### <n>. <the wrong numbers>

<Summary: one to three plain sentences>

**Tier:** Critical | Core · **Area:** <Area › Part> · **Known as:** <REC-…, or none>
**Labels:** <from the label rules; none for a match to an open known defect>

**Steps**
1. …

**Expected:** …
**Source:** docs | schema | invariants | spec | ticket | arithmetic | consistency: <the reference, or the one-line reason>
**Actual:** …
**Numbers:** <where> = <number>; <where> = <number>; run's arithmetic = <number>
**Evidence:** <file> · <file> (<what it shows>)
**Where:** <repo/path:line>, or not found
**Reproduced:** <n/m> · **Under account fast forward:** yes | no
**Agent notes:** spec output, console errors, the cause

## Known defects checked again

- <REC-…>: still reproduces (defect <n>) / regression (defect <n>) / no longer reproduces (<flow>: what happened instead)

## Nitpicks

- <what> · <where> · <area> · <file>

## Open questions

- <the question> · what you saw

## Needs a human

- <what you couldn't reach, and why>

## Decisions

The calls you made with no human to ask, one line each, or `None.`
```

Add a `## Gaps` section at the end if the runner stopped you from checking something.

After you exit, the factory starts a fresh session with your findings and asks for them as structured output. It uploads your evidence, files a Bug ticket for each new defect and each regression from your defect's section as you wrote it, comments on each open known defect that reproduced or no longer does, and posts a summary comment here: a row per flow, each defect linked to its ticket, the known defects, the nitpicks, the open questions and what needs a human. With any open question, the ticket waits on Oscar.

## Finish line

- The findings are at the findings path, in the shape above: every flow has a row, and every defect a section with its source, its numbers and its evidence.
- Every evidence file the findings name is in the evidence directory under that exact name, and none is empty: `ls -l` it and compare.
- No commits, and `git status` is clean in every repo.
