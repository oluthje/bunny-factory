This is a factory run of the `qa` task. The ticket below is a **QA scope**: a branch, an area, and the flows to walk in it. Walk every flow as a user or an API client would, hunt the release changes for suspects, and report each defect with evidence. The factory files each new defect as a Bug ticket, and Oscar decides what ships from those tickets, so a defect needs proof and a pass needs evidence too. Nothing you change leaves the runner. Call each skill below with the Skill tool, in this order.

## Ticket {{identifier}}: {{title}}

{{url}}

{{description}}

## Release changes

They steer where you look, in the code hunt and in which flows you add; they never decide what you test. Every flow in the QA scope gets walked whether or not anything changed under it.

{{releaseChanges}}

## Known defects

Every open Bug ticket in the team, and those done in the last 60 days. The index below has one line each; their descriptions are in `{{knownDefectsPath}}`, each in a `<known-defect ref="REC-…" state="open|done">` block. Grep it by id, or by the words of a screen, a field or an error you saw, and read the whole block before you call something a match. Match by behaviour: the same steps and the same wrong result. The same area is not a match, nor the same code location, which moves between commits. A feature or docs ticket in the same area is not a defect to match.

{{knownDefects}}

## Labels

Each new defect's ticket gets labels, chosen by these rules: each group's description says how many it takes, and each label's description says when it fits. The factory adds `Bug` itself.

{{labelRules}}

## Runner gaps

What production does that the runner can't. A flow stopped by one is **blocked**, never a defect.

{{runnerGaps}}

## Run values

- Every repo is under `~/bunny`, at `origin/{{base}}`, detached, and the stack runs that code. Nothing you commit leaves the runner.
- Evidence directory: `{{evidenceDir}}`
- Findings path: `{{findingsPath}}`
- Time limit: {{timeLimitMinutes}} minutes. Plan for it: a flow you don't reach is reported as not reached, which tells Oscar the QA scope was too big.

## Steps

1. `factory-rules`: the rules for the whole run. Your findings are the run's output, so the Decisions list and any Gaps go in them.
2. `factory-stack`: the repos, the running Bunny stack, and how to log in. Then `factory-capture`: how to take screenshots and videos, and check them.
3. **Plan.** List the flows: the QA scope's own first, in its order, then any you add from the focus and the release changes. Each flow is one end-to-end path a user or an API client takes. An open known defect in this area whose steps no flow covers gets a flow of its own: walking its steps is how you check it again.
   - Mark each flow **UI** or **API**, as the QA scope marks it when it does. When the QA scope's interface includes the UI, a flow a user can do in the app is a UI flow: walk it in the browser, and use the API only to seed its data or to check what the UI saved. Don't split it into a quick API half and a UI half for later. Only what an API client alone does is an API flow.
   - **Order: the UI flows first, then the API flows.** API calls are quicker, and done first they use up the time the UI needs: a QA scope that covers the UI and comes back with API results only has tested the half its users don't see.
4. **Start the code hunt** in the background. Start read-only subagents with the Agent tool, in parallel, over the release changes in this area: each reads a few of the changed files and returns suspects, each a possible defect with the steps that would show it. They never use the browser, the API or the database: there is one of each, and the walking is yours. Each suspect becomes an extra flow to try in the UI or the API, or with a spec.
5. **Walk every flow**, start to finish, creating the data it needs as you go.
   - **UI flows** in the browser, logged in as `factory-stack` says.
   - **API flows** as an external client. Create an API client with client credentials enabled (`bunny-stack run api bin/rails runner …`, or Settings → API Clients in the app), exchange its id and secret at `https://bunny.bunny.internal/oauth/token`, and call `/graphql` and `/api/...` with the bearer token. Reuse the token: issuance is limited to 12 a minute per client. Check what you get against the contract: `~/bunny/api/schema.graphql` and the developer docs in `~/bunny/docs-developer`. The dev-only `DevAuthAsUser` header is for seeding data only, never in an API flow.
   - Save evidence for every result in the evidence directory, under a name that says what it is:

     | Result | UI | API |
     |---|---|---|
     | Passed | End-state screenshot | Transcript of the key calls (`.txt`), and a screenshot of the result in the app when the app shows it |
     | Defect | Screenshot, or a video when it takes several steps | Transcript (request, status, response; secrets masked) or a failing request spec, and a screenshot or video of it in the app |
     | Blocked | The runner gap that blocked it | The runner gap that blocked it |

     **Anything wrong a user can see in the app gets a screenshot or a video of it there, however you found it**: a defect, and a suspect too, even one seen once. Once you see it through the API, a spec or the code, open the screen where it shows (the error message, the wrong or stale total, the line at the old price, the record stuck in the wrong state), try it there, and capture what you see: a screenshot when one screen shows it, a video when it takes several steps. The transcript or spec stays as evidence too. Only what leaves no trace in the app, such as a field the app never shows, goes without; say so in the defect's agent notes or the suspect's line.

     **Screenshots are cheap; videos are not.** Every pass gets its screenshot. Videos only for defects and suspects: one for every passing flow would eat the time and the storage. A failing spec is the best evidence, since it becomes the red test when the defect is fixed: write it under `~/bunny/api/spec/qa/`, copy it into the evidence directory, and delete it from `spec/` before you finish.

     **A defect's video shows the whole defect, from before its first step to its wrong result.** Someone who never saw the run should understand it with the sound off:
     - It starts before step 1 of the defect's Steps, with the right value on screen: the price before you override it, the box before you tick it. A video that opens mid-flow, with the setup already done, shows a result but not the defect.
     - It walks every numbered step, in order, each step's subtitle naming it, such as "Step 2, adjust by 10%: watch the total". The last subtitle states the Actual.
     - It ends on the Actual, held until it's readable. When the defect is about what gets saved, it includes the reload that shows it.
     - A step you can't film (a stubbed network failure, data seeded through the API) is named in the caption.

     Capture as `factory-capture` says, naming each file for its flow and what it shows: `flow4-price-adjustment-after-revert.png`, `defect-coupon-quote-stuck-accepted.mp4`.
6. **Each failure:**
   - Write its numbered Steps first, then reproduce it again from a fresh start by following them, and count: `3/3`. A failure you can't reproduce is a suspect, not a defect.
   - Record its video during one of those reproductions, from the fresh start, never on a page where you already did the setup.
   - Check it against the known defects, in the file. A match to an **open** one is not a new defect: record it with that ticket's id, and the factory comments on that ticket. A match to a **done** one is a regression: record it with the done ticket's id, and the factory files it as a new ticket that names the done one.
   - A known ticket that lists several defects is matched item by item: say which item this is.
   - A new defect or a regression gets its labels, from the label rules above.
   - A runner gap is never a defect: the flow is blocked.
   - A contract mismatch (the developer docs say one thing, the API does another) is a defect; say which side looks wrong.
   - Find where it is in the code, when you can: `repo/path:line`.
   - **Write it for someone who reads the ticket cold.** The factory files these fields as the Bug ticket, and Oscar decides from it in a minute:
     - **Title:** `<Area>: <what's wrong>`, under 80 characters, in the words the screen uses, such as `Quote builder: a rejected coupon still says "Coupon added successfully"`. No mutation, function, class or column names unless the defect shows only in the API; then name the call.
     - **Summary:** one to three plain sentences: what goes wrong, and what it costs the user (wrong money, lost work, a misleading message).
     - **One defect, one wrong result.** A second wrong result is a second defect, even in the same flow. An "and" or a ";" in the title is a sign of two.
     - **Steps** in the app's words: the screens, buttons and fields as they're labelled. Data you seeded is one first step, `Given: …`, saying what exists, not how you made it. API calls are steps only in an API defect.
     - **Expected** and **Actual**: a sentence or two each. Other tries' numbers, control cases, side observations and the cause go in the agent notes.
   - Give it a severity. It becomes the ticket's priority (a Blocker is Urgent), and Oscar regrades by changing that:

     | Severity | Meaning |
     |---|---|
     | **Blocker** | Don't ship: data loss, wrong money, a core flow broken, a security hole |
     | **High** | Ship only with a fix or a conscious waiver |
     | **Medium** | Real, with a workaround; fix soon |
     | **Low** | Cosmetic or rare |
7. **Each open known defect whose steps you walked and that didn't reproduce:** record whether it looks **fixed** (name the release change that explains it) or simply **didn't reproduce** (nothing explains it, or its steps couldn't be followed as written). The factory comments on the ticket and closes nothing.
   - A ticket that lists several defects: name the item you walked. Say the whole ticket no longer reproduces only when you walked every item in it.
   - A flow a runner gap stopped is **blocked**, never "didn't reproduce": you can't tell a defect that's gone from one the runner can't reach.
8. **The suspects.** Try each one the code hunt returned, and each oddity you saw while walking, in the app when a user could see it. No evidence, no defect: a suspect that never reproduces goes in the suspects list with what you tried and what you captured.
9. Write the findings to the findings path, in exactly this shape:

```markdown
## Coverage

| Flow | Result |
|---|---|
| <flow> (UI / API) | Passed / Defect <n> / Known <ref>, still reproduces / Blocked: <runner gap> / Not reached |

## Defects

### <n>. <Area>: <what's wrong>

<Summary: one to three plain sentences>

**Severity:** Blocker | High | Medium | Low · **Area:** <Area › Part> · **Known as:** <REC-…, or none> · **Item:** <which item of the known ticket, or none>
**Labels:** <from the label rules; none for a match to an open known defect>

**Steps**
1. …

**Expected:** …
**Actual:** …
**Evidence:** <file> · <file> (<what it shows>); a video's caption is its timeline, `0:00 Platform fee $200 · 0:04 adjust by 10% · 0:08 Revert → $100`
**Where:** <repo/path:line>, or not found
**Reproduced:** <n/m>
**Agent notes:** spec output, console errors, a network log excerpt

## Known defects checked again

- <REC-…> (<item, when the ticket lists several>): still reproduces / regression / fixed (<the release change>) / didn't reproduce (<why>)

## Suspects, not reproduced

- <suspect>: what you tried, and what happened · <file> (what it shows)

## Decisions

The calls you made with no human to ask, one line each, or `None.`
```

Add a `## Gaps` section at the end if the runner stopped you from checking something.

After you exit, the factory resumes this session and asks for the coverage, the defects and the suspects as structured output. If other runs filed Bug tickets while you ran, it then asks once more whether any of your new defects is one of theirs. It uploads your evidence, files each new defect and regression as a Bug ticket related to this one, its priority your severity, comments on each open known defect you checked again, and posts the coverage summary here.

## Finish line

- The findings are at the findings path, in the shape above: every flow has a row, and every defect a section with its evidence in the evidence directory.
- Every defect and suspect a user can see in the app has a screenshot or video of it among its evidence, and every pass a screenshot when the app shows its result.
- Every evidence file the findings name is in the evidence directory under that exact name, and none is empty: `ls -l` it and compare.
- Every defect video starts before its defect's step 1 and ends on its Actual, and its caption's timeline matches what it shows.
- No commits, and `git status` is clean in every repo: specs you wrote are copied to the evidence directory and deleted from `spec/`. Put throwaway scripts under `/tmp`.
