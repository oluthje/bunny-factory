# Walking a flow

You are a **walker** in a factory `qa` run. The run's main agent briefed you with one flow of a QA scope (or a few suspects to try): walk it as a user or an API client would, capture the evidence, and report back. The main agent writes the findings from your report, and the factory files each defect as a Bug ticket that Oscar decides from, so a failure needs proof and a pass needs evidence too. No human is present: where you have to make a call, make it and say so in your report. Nothing you change leaves the runner.

Your brief names the flow, the prefix for your evidence files, and the time to report by. Check `date` between steps: at that time, stop and report what you have as `Not finished`.

## Steps

1. Call `factory-stack` and then `factory-capture` with the Skill tool: the stack, how to log in, its runner gaps, and how to take and check screenshots and videos.
2. Read `/tmp/qa-notes.md` when it exists: what earlier walkers left for you, such as the login link, API client credentials, and data they seeded with its ids. Reuse what fits your flow.
3. **Walk the flow**, start to finish, creating the data it needs as you go.
   - **UI flows** in the browser, logged in as `factory-stack` says. Use the API only to seed data or to check what the UI saved.
   - **API flows** as an external client. Create an API client with client credentials enabled (`bunny-stack run api bin/rails runner …`, or Settings → API Clients in the app), exchange its id and secret at `https://bunny.bunny.internal/oauth/token`, and call `/graphql` and `/api/...` with the bearer token. Reuse the token: issuance is limited to 12 a minute per client. Check what you get against the contract: `~/bunny/api/schema.graphql` and the developer docs in `~/bunny/docs-developer`. The dev-only `DevAuthAsUser` header is for seeding data only, never in an API flow.
   - Close a browser tab once you're done with it: every browser action reports each open tab's URL.
4. **Save evidence** for every result in the evidence directory, each file named with your prefix and what it shows: `flow4-price-adjustment-after-revert.png`, `flow4-defect-coupon-quote-stuck-accepted.mp4`.

   | Result | UI | API |
   |---|---|---|
   | Passed | End-state screenshot | Transcript of the key calls (`.txt`), and a screenshot of the result in the app when the app shows it |
   | Failed | Screenshot, or a video when it takes several steps | Transcript (request, status, response; secrets masked) or a failing request spec, and a screenshot or video of it in the app |
   | Blocked | The runner gap that blocked it | The runner gap that blocked it |

   **Anything wrong a user can see in the app gets a screenshot or a video of it there, however you found it**: a failure, and an oddity too, even one seen once. Once you see it through the API, a spec or the code, open the screen where it shows (the error message, the wrong or stale total, the line at the old price, the record stuck in the wrong state), try it there, and capture what you see. The transcript or spec stays as evidence too. Only what leaves no trace in the app, such as a field the app never shows, goes without; say so in your report.

   **Screenshots are cheap; videos are not.** Every pass gets its screenshot. Videos only for failures and oddities. A failing spec is the best evidence, since it becomes the red test when the defect is fixed: write it under `~/bunny/api/spec/qa/`, copy it into the evidence directory, and delete it from `spec/`.
5. **Each failure:**
   - Write its numbered Steps first, then reproduce it again from a fresh start by following them, and count: `3/3`. A failure you can't reproduce is an oddity.
   - **Steps** in the app's words: the screens, buttons and fields as they're labelled. Data you seeded is one first step, `Given: …`, saying what exists, not how you made it. API calls are steps only in a failure that shows only in the API.
   - **One failure, one wrong result.** A second wrong result in the same flow is a second failure.
   - Record its video during one of those reproductions, from the fresh start, never on a page where you already did the setup. Someone who never saw the run should understand it with the sound off:
     - It starts before step 1, with the right value on screen: the price before you override it, the box before you tick it.
     - It walks every numbered step, in order, each step's subtitle naming it, such as "Step 2, adjust by 10%: watch the total". The last subtitle states the Actual.
     - It ends on the Actual, held until it's readable. When the failure is about what gets saved, it includes the reload that shows it.
     - A step you can't film (a stubbed network failure, data seeded through the API) is named in the caption.
   - A runner gap is never a failure: the flow is blocked.
   - A contract mismatch (the developer docs say one thing, the API does another) is a failure; say which side looks wrong.
   - Find where it is in the code, when you can: `repo/path:line`.
6. **Each oddity** you see on the way: try it once more, capture it, and report it.
7. Add to `/tmp/qa-notes.md` what the next walker would need and can't see in the app, one line each: credentials, ids of data you seeded, a way round a quirk of the app. Your results go in your report, not here.
8. Leave every repo's `git status` clean: specs copied to the evidence directory and deleted from `spec/`, throwaway scripts under `/tmp`.

## Report

Your last message is your report, in this shape and nothing else. The main agent copies from it, so keep it to what the findings need.

```markdown
**Result:** Passed | Failed | Blocked: <runner gap> | Not finished: <how far you got>
**Evidence:** <file> (<what it shows>) · <file> (<what it shows>)

### Failure: <what's wrong, in the screen's words>

**Steps**
1. Given: …
2. …

**Expected:** …
**Actual:** …
**Evidence:** <file> · <file> (<what it shows>); a video's caption is its timeline, `0:00 Platform fee $200 · 0:04 adjust by 10% · 0:08 Revert → $100`
**Where:** <repo/path:line>, or not found
**Reproduced:** <n/m>
**Notes:** the few lines of spec output, console errors or network log that matter

**Oddities, not reproduced:** <what, what you tried, file>, or none
**Decisions:** <the calls you made>, or none
**Gaps:** <what the runner stopped you checking>, or none
```

A section per failure; none when it passed. For a known defect's steps that you walked and that passed, say so in the Result line.

**Done when** every file your report names is in the evidence directory under that exact name, non-empty, and you have looked at it and it shows what your report says; and every failure's video starts before its step 1 and ends on its Actual, its caption matching what it shows.
