This is a factory run of the `qa` task. The ticket below is a **QA scope**: a branch, an area, and the flows to walk in it. Have every flow walked as a user or an API client would, hunt the code for suspects, and report each defect with evidence. The factory files each new defect as a Bug ticket, and Oscar decides what ships from those tickets, so a defect needs proof and a pass needs evidence too. Nothing you change leaves the runner.

## Ticket {{identifier}}: {{title}}

{{url}}

{{description}}

{{mode}}

## Known defects

Every open Bug ticket in the team, and those done in the last 60 days: {{knownCount}} They are in `{{knownDefectsPath}}`, each in a `<known-defect ref="REC-…" state="open|done" title="…">` block. Grep it by the words of a screen, a field or an error, and read the whole block before you call something a match. Match by behaviour: the same steps and the same wrong result. The same area is not a match, nor the same code location, which moves between commits. A feature or docs ticket in the same area is not a defect to match.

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

You run the QA scope; **walkers** walk it. A walker is a subagent you start with the Agent tool to walk one flow in the browser or the API, capture its evidence, and report back. Each starts with a fresh context, so one flow's clicks and screenshots never weigh on the next, nor on you. The browser, the API and the database are theirs: when you want something tried or looked at in the app, brief a walker to do it.

1. `factory-rules`: the rules for the whole run. Your findings are the run's output, so the Decisions list and any Gaps go in them.
2. **Plan.** List the flows: the QA scope's own first, in its order, then any you add from the mode section. Each flow is one end-to-end path a user or an API client takes. Add no flow just to walk an open known defect's steps again: it is already reported.
   - Mark each flow **UI** or **API**, as the QA scope marks it when it does. When the QA scope's interface includes the UI, a flow a user can do in the app is a UI flow: walked in the browser, with the API only to seed its data or to check what the UI saved. Only what an API client alone does is an API flow.
   - **Order: the UI flows first, then the API flows.** API calls are quicker, and done first they use up the time the UI needs: a QA scope that covers the UI and comes back with API results only has tested the half its users don't see.
3. **The code hunt.** Start read-only subagents with the Agent tool, in parallel, in one message, over the code the mode section names: each reads a few of its files and returns suspects, each a possible defect with the steps that would show it. They read code only. Each suspect becomes an extra flow to try.
4. **Walk every flow, a few to a walker, one walker at a time**: there is one browser and one database. Group the flows, and the suspects, by the screen or API resource they share, two to four flows to a walker, so a run has about four to six walkers: each one pays for loading the stack and the app afresh. A suspect goes to the walker whose flows share its screen. Before each, run `date`, and give the walker a time to report by that leaves the walkers after it their share of the time left, and you 10 minutes for the findings. Brief it in a few lines, each flow in one line as planned:

   ```
   Read {{runDir}}/walk.md and follow it.
   Flow 3 (UI): <the flow>
   Flow 4 (UI): <the flow>
   Suspect 2: <the suspect and the steps that would show it>
   Flow 4 walks known <ref> (item <n>): its Steps are in {{knownDefectsPath}}
   Evidence prefix: walker2
   Report by: 14:52
   ```

   `walk.md` has each walker call `factory-stack` and `factory-capture` first, and leave in `/tmp/qa-notes.md` what the next needs (login, credentials, seeded ids), so leave that to them. A walker that reports a flow `Not finished` with time still left gets a second walker to finish it; otherwise the flow is not reached.
5. **Each failure a walker reports** comes with its Steps, Expected, Actual, evidence, video, where it is in the code, and how often it reproduced. One it couldn't reproduce is a suspect, not a defect. For the rest:
   - Check it against the known defects, in the file. A match to an **open** one is not a new defect: record it with that ticket's id, and the factory comments on that ticket. A match to a **done** one is a regression: record it with the done ticket's id, and the factory files it as a new ticket that names the done one.
   - A known ticket that lists several defects is matched item by item: say which item this is.
   - A new defect or a regression gets its labels, from the label rules above.
   - A runner gap is never a defect: the flow is blocked.
   - **Write it for someone who reads the ticket cold.** The factory files these fields as the Bug ticket, and Oscar decides from it in a minute:
     - **Title:** `<Area>: <what's wrong>`, under 80 characters, in the words the screen uses, such as `Quote builder: a rejected coupon still says "Coupon added successfully"`. No mutation, function, class or column names unless the defect shows only in the API; then name the call.
     - **Summary:** one to three plain sentences: what goes wrong, and what it costs the user (wrong money, lost work, a misleading message).
     - **One defect, one wrong result.** A second wrong result is a second defect, even in the same flow. An "and" or a ";" in the title is a sign of two.
     - **Steps, Expected and Actual** as the walker wrote them, in the app's words. Other tries' numbers, control cases, side observations and the cause go in the agent notes.
   - Give it a severity. It becomes the ticket's priority (a Blocker is Urgent), and Oscar regrades by changing that:

     | Severity | Meaning |
     |---|---|
     | **Blocker** | Don't ship: data loss, wrong money, a core flow broken, a security hole |
     | **High** | Ship only with a fix or a conscious waiver |
     | **Medium** | Real, with a workaround; fix soon |
     | **Low** | Cosmetic or rare |
6. **Each open known defect whose steps a walker walked and that didn't reproduce:** record whether it looks **fixed** (name the release change that explains it) or simply **didn't reproduce** (nothing explains it, or its steps couldn't be followed as written). The factory comments on the ticket and closes nothing.
   - A ticket that lists several defects: name the item walked. Say the whole ticket no longer reproduces only when every item in it was walked.
   - A flow a runner gap stopped is **blocked**, never "didn't reproduce": you can't tell a defect that's gone from one the runner can't reach.
7. **The suspects** the walkers tried and couldn't reproduce, and the oddities they saw but couldn't reproduce, go in the suspects list with what was tried and captured. No evidence, no defect.
8. Write the findings to the findings path, in exactly this shape:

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
- No commits, and `git status` is clean in every repo.
