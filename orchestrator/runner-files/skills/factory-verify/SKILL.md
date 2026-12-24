---
name: factory-verify
description: Use a change in the running product as its user or API client would, try to break it, and fix what breaks. Use in a factory run once a change is built and its tests pass, and again when later edits change what it does.
---

Tests show the code does what its author expected. **Walking** the change, using it through the surface its user or client uses, shows it works.

## 1. List the checks

Read `docs/agents/VERIFYING.md` in each repo you changed, where there is one: how to reach that repo's surfaces, the data they need and what tends to break. Skip any step in it that needs GitHub or Linear.

Then write the checks, each with the result you expect, taken from the ticket and not from the code:

- **What it should do:** one check per thing the ticket says a user or client can now do, start to finish.
- **What it should refuse:** at least one check that should fail, picked for this change: an invalid or empty value, a missing permission, a double submit, a record in the wrong state, a request that errors halfway.
- **What it shouldn't touch:** one flow that already worked and goes through the code you changed.

**Done when** every requirement in the ticket has a check, and at least one check should fail.

## 2. Walk them

Walk each check on the committed code, through the surface the change reaches:

- **app, portal:** the Playwright browser. Reload after anything that saves, to see what was really stored, and read the console and network errors before you call a check good.
- **api:** an external client's requests, as `factory-stack` says under API. A change that shows in the app or portal is walked there too.
- **components:** its story in Storybook, since the running stack doesn't use your copy.
- **A job, an email, a document:** set it off the way the product does, then read what came out: the record, the mail, the PDF's text.
- **Nothing a user or client reaches** (a refactor, internal code): one flow that runs through it. When nothing runs it (docs, tests), write that as the only row.

`bin/rails runner` and the database seed data and confirm what was stored. They never stand in for the walk.

**Done when** every check has a result you saw: Works, Broken, or Blocked by a runner gap you name.

## 3. Fix what breaks

A check that should fail but goes through is broken too, and so is anything else wrong you notice that this change caused. Something `origin/<base>` does as well isn't this change's: record it as a gap.

For each broken check: find the cause, write the failing test that would have caught it, fix it, commit, then walk that check again, and every other check the fix could reach.

Keep going until every check works or is blocked. Leave one broken only when three fixes, each from a different diagnosis, have failed, or when the fix is a product call or lies outside the ticket.

## 4. Write the result

Write it to the verify result path, in exactly this shape:

```markdown
## Verdict: works | broken

| Check | Walked through | Expected | Result |
| --- | --- | --- | --- |
| Refund a paid invoice twice | app, invoice page | Second refund refused | Works: "Already refunded", one credit note |

### Broken: <what's wrong, in the screen's words>

**Steps**, numbered, from seeded data. **Expected**, **Actual**, and **Where**: `repo/path:line`.
**Tried:** each fix and why it didn't hold.
```

`works` means no check is broken; one blocked by the runner is a gap, not a failure. `broken` holds the ticket for Oscar, and the next run starts from its `Broken` sections, one per broken check.

The verdict is about the branch's last commit. After any later edit that changes behaviour, walk the checks it could reach again and update the file.

**Done when** the file has one verdict, a row per check, and holds for the last commit.
