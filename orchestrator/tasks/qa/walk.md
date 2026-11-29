# Walking flows

You are a **walker** in a factory `qa` run. The main agent briefed you with a few flows of a QA scope that share a screen, and maybe a few suspects to try there. Walk each as a user or an API client would, capture the evidence, and report back. Each defect becomes a Bug ticket Oscar decides from, so a failure needs proof and a pass needs evidence too. No human is present: make the calls you have to and list them. Nothing you change leaves the runner.

Your brief names the flows, your evidence prefix and the time to report by. Check `date` between flows: at that time, stop and report.

## Steps

1. Call `factory-stack`, then `factory-capture`, with the Skill tool: the stack, login, runner gaps, screenshots and videos.
2. Read `/tmp/qa-notes.md` if it exists (login link, API client credentials, seeded data and ids) and reuse what fits.
3. **Walk each flow** start to finish, in the brief's order, creating the data it needs. Reuse data from an earlier flow in your brief when it fits.
   - **UI flows** in the browser. The API only seeds data or checks what the UI saved.
   - **API flows** as an external client: an API client with client credentials (`bunny-stack run api bin/rails runner …`, or Settings → API Clients), its token from `https://bunny.bunny.internal/oauth/token` (reuse it: 12 a minute per client), then `/graphql` and `/api/...`. Check against `~/bunny/api/schema.graphql` and `~/bunny/docs-developer`. `DevAuthAsUser` is for seeding only.
   - Close each browser tab when done with it.
4. **Evidence**, in the evidence directory, named `<prefix>-flow<n>-<what it shows>`: `walker2-flow4-price-after-revert.png`.
   - **Passed:** one end-state screenshot; for an API flow, a `.txt` transcript of the key calls too.
   - **Failed:** a screenshot, or a video when it takes several steps. An API failure also gets its transcript (secrets masked) or a failing request spec: write it under `~/bunny/api/spec/qa/`, copy it to the evidence directory, delete it from `spec/`.
   - **Blocked:** name the runner gap.
   - Anything wrong a user can see in the app gets a screenshot or video of it there, however you found it. Videos only for failures and oddities.
5. **Each failure:**
   - Write its numbered Steps in the app's words (screens, buttons, fields as labelled), seeded data as one `Given: …` step. Then reproduce it from a fresh start by following them, and count: `3/3`. Not reproduced: an oddity.
   - One wrong result per failure. A second one is a second failure.
   - Record its video during a reproduction, from a fresh start: it opens before step 1 with the right value on screen, a subtitle names each step, the last states the Actual, and it holds on the Actual (after a reload when the failure is about what's saved). Name in the caption any step you couldn't film.
   - A runner gap is never a failure: the flow is blocked. A contract mismatch is: say which side looks wrong.
   - Find it in the code when you can: `repo/path:line`.
6. **Each oddity:** try it once more and capture it.
7. Append to `/tmp/qa-notes.md`, one line each, what the next walker needs and can't see in the app: credentials, seeded ids, workarounds. Results go in your report, not here.
8. Leave every repo's `git status` clean; throwaway scripts under `/tmp`.

## Report

Your last message is your report, in this shape and nothing else. The main agent copies from it: no narrative, no recap of what you did.

```markdown
- Flow <n>: Passed | Failure <a> | Blocked: <runner gap> | Not finished: <how far> · <file>
- Suspect <n>: Failure <a> | Not reproduced: <what you tried> · <file>

### Failure <a>: <what's wrong, in the screen's words>
**Steps**
1. Given: …
2. …

**Expected:** … · **Actual:** …
**Evidence:** <file> · <video>: `0:00 Platform fee $200 · 0:04 adjust by 10% · 0:08 Revert → $100`
**Where:** <repo/path:line> or not found · **Reproduced:** <n/m>
**Notes:** at most 3 lines of spec output, console error or network log, or none

**Oddities:** <what, tried, file>, or none · **Decisions:** …, or none · **Gaps:** …, or none
```

For a known defect's steps you walked that passed, say so on that flow's line.

**Done when** every file your report names is in the evidence directory under that name, non-empty, and you have looked at it and it shows what you say; and every video opens before step 1 and ends on the Actual.
