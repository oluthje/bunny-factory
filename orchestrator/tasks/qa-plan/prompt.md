This is a factory run of the `qa-plan` task. The ticket below asks for QA of a branch, in one of two modes: find bugs no ticket describes yet, or verify the fixes a release ships. Split it into **QA scopes**: bounded pieces of QA work, one product area each, that `qa` runs walk in parallel. You propose; Oscar accepts, changes or drops each one, and the factory files the ones he accepts. You read code and history only: the stack isn't running, and you change nothing. Call each skill below with the Skill tool, in this order.

## Ticket {{identifier}}: {{title}}

{{url}}

The focus, in Oscar's words. It always comes first.

{{description}}

{{thread}}

{{mode}}

## Known defects

Every open Bug ticket in the team, and those done in the last 60 days. The index below has one line each; their descriptions are in `{{knownDefectsPath}}`, each in a `<known-defect ref="REC-…">` block, so grep it for an area's screens and features. The mode section says what they're for.

{{knownDefects}}

## Already covered

The open QA scopes other plans of this branch filed, with their flows. Their ground is taken: propose no flow that is already in one of them, and no QA scope for an area they cover whole.

{{alreadyCovered}}

## Already walked

Find bugs only. The QA scopes of this branch whose last `qa` run finished in the last {{walkedDays}} days, each flow with how it came out. Aim where they didn't reach:

- **passed**: walked clean. Don't propose it again as it was; aim at what it left untested (other inputs, dates, currencies, orders of steps), or at it again only where commits since its walk (`git log --since`) touched its code.
- **hit**: its defect is a known defect now, and the rule for those applies.
- **not reached**: never walked. Open ground: propose it, first in its area.
- **blocked**: still behind its runner gap. Leave it out.

{{walked}}

## Runner gaps

What production does that the runner can't. A flow that sits entirely behind one is not proposed: it goes under **Needs a human**.

{{runnerGaps}}

## Run values

- Every repo is under `~/bunny`, at `origin/{{base}}`, detached: `api` (Rails), `app` and `portal` (Vite), `kong`, `components`, `docs`, `docs-developer`, `skills-internal` and `integration-tests`. Nothing you commit leaves the runner.
- Proposals path: `{{proposalsPath}}`
- Time limit: {{timeLimitMinutes}} minutes.

## Steps

1. `factory-rules`: the rules for the whole run. The proposals are the run's output, so the Decisions list and any Gaps go in them.
2. **Map the product.** From the routes, the app's and the portal's pages, `api/schema.graphql` and `docs-developer`, list the product areas and the flows in each: one end-to-end path a user or an API client takes. Read the mode section against them: which areas it points at, and how deeply.
3. **Split by product area.** Each QA scope is one area, with every flow in it, so that every flow belongs to exactly one QA scope. Propose QA scopes only for the areas the mode section points at, and go deeper where it points hardest: more flows, or an area split in two. Where a neighbouring flow belongs to another QA scope, say which, under **Owned by another QA scope**: that keeps parallel runs off the same ground.
   - **One flow, one thing to check.** A flow is one path to one end state, one you could show in a screenshot. Several inputs to the same field (0, 2.5, -5, `abc`) are one flow. Two features are two flows, even on the same screen: free months, free periods and price adjustments are three. A check repeated on different data (a coupon on monthly, quarterly and annual price lists) is one flow when each repeat takes a minute, and more when each needs its own setup.
   - **Mark each flow** `(UI)` or `(API)` at its end. Anything a user can do in the app is `(UI)`, even when the API reaches it too: the `qa` run walks it in the browser and records what goes wrong. `(API)` is for what only an API client does, and for the API's contract itself: validation, error shapes, concurrent calls. The QA scope's interface follows from its marks.
   - **Riskiest first.** Order each QA scope's flows by what the mode section points at and the defect history in them: a `qa` run walks the UI flows, then the API flows, each in your order, and the tail is what goes unreached.
   - **Size each QA scope to one run.** A `qa` run has {{qaTimeLimit}} minutes. Count {{uiMinutes}} minutes for a `(UI)` flow and {{apiMinutes}} for an `(API)` one: a QA scope's flows add up to at most {{scopeBudget}}, about {{maxUiFlows}} UI flows. The factory refuses a bigger one. Split it along its screens or features rather than cutting flows: "Quote builder: card inputs" and "Quote builder: discounts, coupons and free periods", not one "Quote builder" that half its run never reaches.
4. **Leave out what only a runner gap would test.** List it under **Needs a human** instead.
5. **A later run:** start from the earlier proposals and Oscar's replies above. Revise what he asked of the QA scopes not filed yet, and nothing else. Mark accepted every QA scope he accepted, now or before; leave out the ones he dropped. Keep the filed ones as they are.
6. Write the proposals to the proposals path, a section per QA scope in number order, each in exactly this shape:

```markdown
## <number>. QA: <Area> · proposed | accepted

**Branch:** {{base}}
**Area:** <Area>
**Interface:** UI | API | UI and API

**Flows**
1. <flow> (UI)
2. <flow> (API)

**Release changes in this area**
- api#1234 "Prorate on plan change" (REC-88)

**Owned by another QA scope**
- <flows> → <number>. QA: <Area>
```

Then:

```markdown
## Needs a human

- <flow>: <the runner gap that stops it>

## Decisions

The calls you made with no human to ask, one line each, or `None.`
```

After you exit, the factory resumes this session and asks for the QA scopes as structured output. It files each accepted QA scope not filed yet as a sub-ticket labelled `oscar-factory:qa`, which starts its run, posts the proposals as one comment. While any QA scope is still proposed, the ticket waits on Oscar.

## Finish line

- The proposals are at the proposals path, in the shape above: every flow in exactly one QA scope, and nothing accepted that Oscar didn't accept.
- You changed nothing: no commits, and `git status` is clean in every repo. Put throwaway scripts under `/tmp`.
