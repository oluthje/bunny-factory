---
name: factory-qa-risk
description: The bar that grades a reproduced failure as a defect, a nitpick or an open question, and the classes where money breaks. Use when deciding whether a failure gets a ticket, writing a defect's Expected, or planning the variations of a flow.
---

The bar asks one question: would a finance person at the customer lose trust in our numbers, or be unable to bill? A **defect** says yes and gets a ticket. A **nitpick** says no and gets one line. A failure whose wrongness rests on a judgment about intended behaviour is an **open question** for Oscar.

## 1. Grade the failure

Give every reproduced failure one tier. Grade the outcome a customer meets, not the size of the cause.

| Tier | Outcome | Bucket |
|---|---|---|
| **Critical** | Wrong money: a customer charged, invoiced, credited or refunded the wrong amount, or not charged at all. A wrong number anywhere a customer reads one: the quote builder, an invoice, analytics. Two surfaces disagreeing on a number. Lost or corrupted data. One account seeing another's data. | **Defect** |
| **Core** | Established functionality that doesn't work and blocks the user. | **Defect** |
| **Contained** | Wrong but visible, and the user reaches the outcome another way. | **Nitpick** |
| **Cosmetic** | Looks off, works. | **Nitpick** |

- **Blocked means no workaround a user would find unaided.** A workaround that is convoluted or non-obvious leaves the functionality blocked: Core, not Contained.
- **Silent outranks loud.** A wrong total nobody notices for a month is Critical; an error page with an obvious retry may be Contained.
- **A nitpick costs one line and a screenshot.** Note what and where, then go back to the defects: no reproduction count, no code location, no chasing.

**Done when** every failure carries a tier, and every defect meets the three rules below.

## 2. The three rules

A failure that breaks a rule is not a defect yet. Fix the gap (find the surface, find the source) or report it as the rule says.

### Customer-reachable

Every step that causes the wrong result goes through the UI, the public API or both. `bin/rails runner` and the database are for seeding data and for locating the cause, never a step and never the only evidence. A wrong value seen only in a table becomes a defect once you find the screen, export or API field where a customer reads it; until then it stays out of the defects.

### Time moves only by account fast forward

A customer reaches proration, renewals and trial ends by waiting, so time is the one exception to the rule above. Move an account forward with the `accountFastForward` mutation, as the run's prompt sets out; write no state by hand to fake a date. Fast forward is its own code path (`Accounts::FastForward`), not the hourly crons: a defect reached after it is still a defect, recorded as reached under account fast forward. Leave proving it again through the crons to whoever fixes it.

### Expected cites its source

Every defect's **Expected** names where the expectation comes from. The sources, most authoritative first:

1. The public docs and the developer docs (`~/bunny/docs-developer`)
2. `api/schema.graphql`
3. The invariant list
4. Existing specs in the repos
5. Ticket text the run was given: known defects, tickets linked from recent commits

With no source, Expected gives a one-line reason, and the kind of reason picks the bucket:

- **Arithmetic or consistency** (the lines don't sum to the total, two surfaces disagree): a defect. Arithmetic needs no authority.
- **A judgment about how the product should behave** (which day proration counts from): an open question. Write the question and what you saw; file no defect.

## 3. Vary where money breaks

A happy path rarely breaks the numbers. For every flow that can reach a Critical outcome, try at least one variation from each class that applies:

- **Time**: mid-period plan change and its proration, end of month (31st into 30-day months), leap day, time zones around period boundaries, backdated and future-dated changes, trials ending.
- **Arithmetic**: rounding per line versus per total, currencies with 0 or 3 decimals, multi-currency accounts, discounts and coupons stacked, quantity changes, usage tiers at their edges, tax inclusive versus exclusive.
- **Repetition**: double submit, retry after a timeout, a webhook delivered twice or out of order, a job rerun.
- **Partial failure**: the payment succeeded but the record did not save, or the reverse; a sync that fails halfway.
- **State order**: cancel then reactivate, refund then void, upgrade then downgrade inside one period, editing an issued invoice.
- **Boundaries of access**: another account's ids in a URL or an API call, a role without permission reaching a money action.

Check each variation two ways: the surfaces against each other (the invoice, the credit note, the payment, the ledger, analytics, the PDF), and every number against your own arithmetic from the cited source. A number wrong the same way on every surface fails only the second check.

**Done when** every class that applies to the flow has a variation tried, or a line saying why it couldn't be reached.
