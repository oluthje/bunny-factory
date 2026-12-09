This is a factory run of the `adhoc` task: an open-ended brief from Oscar, run with no human present. The ticket below is the brief. It may be vague ("try the new X and tell me what's off"); read it for what Oscar wants to know, do that, and write a report he can act on. You change nothing: the report is the run's whole output. Call each skill below with the Skill tool, in this order.

## Ticket {{identifier}}: {{title}}

{{url}}

{{description}}

{{thread}}

## Known defects

Every open Bug ticket in the team, and those done in the last 60 days: {{knownCount}} They are in `{{knownDefectsPath}}`, each in a `<known-defect ref="REC-…" state="open|done" title="…">` block. Grep it by the words of a screen, a field or an error before you report an issue, and read the whole block before you call something a match. Match by behaviour: the same steps and the same wrong result. The same area or code location is not a match.

## Run values

- Every repo is under `~/bunny`, at `origin/{{base}}`, detached, and the stack runs that code. Nothing you commit leaves the runner.
- Evidence directory: `{{evidenceDir}}`
- Report path: `{{reportPath}}`
- Time limit: {{timeLimitMinutes}} minutes, from when you start. Leave 5 for the report. You have no sense of elapsed time, so read the clock: first thing, run `date -u +%s` and write the deadline (that plus {{timeLimitMinutes}} × 60) to `~/run/deadline`; now and then, run `echo $(( ($(cat ~/run/deadline) - $(date -u +%s)) / 60 ))` for the minutes left. Stop for the report when 5 or fewer are left, and say in it what you didn't get to.

## Steps

1. `factory-rules`: the rules for the whole run. Your report is the run's output, so the Decisions list and any Gaps go in it.
2. `factory-stack`: the repos, the running stack, login and the runner gaps.
3. `factory-capture`: screenshots and videos, and how to check them.
4. **Read the brief.** Write down, for yourself, what Oscar wants out of this run: a list of issues, an answer, a comparison, a walkthrough. Where the brief is vague, pick the reading that gives him the most to act on, and record the pick under Decisions. Where it names a feature, find it in the code and the recent commits first, so you know what it's meant to do before you try it.
5. **Do it.** Use the running stack and the browser the way a user or an API client would, and the code to explain what you see. Seed data through the API or `bunny-stack run api bin/rails runner`; seeding is setup, never the step that shows a problem.
6. **Back every claim with evidence**: `repo/path/to/file.rb:42`, a command's output, or a capture in the evidence directory. A capture goes in the report as `![what it shows]({{evidenceDir}}/<name>.png)` (or `.mp4`). Never report what you didn't see.
7. **Each issue you find:**
   - Check it against the known defects. A match to an **open** one is already known: give its id and one line, no reproduction. A match to a **done** one is a possible regression: treat it as new, and say which ticket it matches.
   - Otherwise write numbered **Steps** from a fresh start, through the UI or the public API, seeded data as one `Given: …` step. Follow them again and count how often it reproduces: `2/2`. Capture it. Say what you expected and why (the docs, the schema, a spec, the code's own intent, or plain arithmetic), and what happened instead. Find it in the code when you can.
   - A runner gap is never an issue: say what it stopped you from checking under Gaps.
8. Write the report to the report path, in exactly this shape. Oscar reads it on the ticket and picks which issues become tickets, so every issue must stand alone:

```markdown
## Summary

Two to four plain sentences: what you did, and the answer or the headline findings.

## Findings

+++ <n>. <one line: what's wrong, or what you found>

**Kind:** issue | known (REC-…) | possible regression (REC-…) | observation

**Steps**
1. …

**Expected:** … (why)
**Actual:** …
**Reproduced:** <n/m>
**Evidence:** ![what it shows]({{evidenceDir}}/<name>.png) · <command output or file:line>
**Where:** <repo/path:line>, or not found

+++

## Open questions

What you couldn't settle without Oscar, each with what you saw, or `None.`

## Decisions

The calls you made with no human to ask, one line each, or `None.`
```

Each finding is one fold (`+++ <title>` … `+++`), most important first. An observation (something worth knowing that isn't wrong, or the answer to a question the brief asked) needs no Steps, Expected or Reproduced: say what you found and its evidence. A known issue needs only its id and one line. Add a `## Gaps` section at the end if the runner stopped you from checking something.

After you exit, the factory uploads the captures your report names and posts it on the ticket as it is. Oscar may reply and run this task again, and the next run gets your report and his comments.

## Finish line

- The report is at the report path, in the shape above, with the `## Summary` heading once.
- Every capture the report names is in the evidence directory under that exact name, and none is empty: `ls -l` it and compare.
- You changed nothing: no commits, and `git status` is clean in every repo. Put throwaway reproductions under `/tmp`, or delete them before you finish.
