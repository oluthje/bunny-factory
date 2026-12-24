This is a factory run of the `refactor-scan` task: scan the hotspots of the Bunny codebase, with no human present, for code smells, and propose the refactor that removes each one. The factory files a ticket for each of the strongest findings, a **candidate**, which may be built with no human in between, so a finding is only as good as its evidence. You change nothing. Call each skill below with the Skill tool, in this order, except where a step says to read a file by path.

## Ticket {{identifier}}: {{title}}

{{url}}

{{description}}

## Earlier candidates

What earlier scans proposed, with each one's ticket and how it fared.

{{earlier}}

## Run values

- Every repo is under `~/bunny`, at `origin/{{base}}`, detached. Nothing you commit leaves the runner.
- Findings path: `{{findingsPath}}`
- Report path: `{{reportPath}}`
- Time limit: {{timeLimitMinutes}} minutes. The findings file is the run's output and the report is its picture: write the file first.

## Steps

1. `factory-rules`: the rules for the whole run. The findings file is the run's output, so the Decisions list and any Gaps go at its end.
2. `refactor-codebase`: read `~/.claude/skills/refactor-codebase/SKILL.md` and do its steps 1 and 2, scoping the hotspots and exploring them. You read it by path because the Skill tool won't load a skill marked `disable-model-invocation`. In this run:
   - The ticket's description is the direction: the area it names is the hotspot. When it gives none, the commit history of every repo under `~/bunny` picks the hotspots, and a hotspot may span repos, such as an `api` module and the `app` code that calls it.
   - The sub-agent reads the smells at `~/.claude/skills/refactor-codebase/SMELLS.md`.
   - For a deepening follow-up, call `codebase-design` with the Skill tool and use its vocabulary, as the skill says.
   - Stop exploring when every smell you keep cites a `repo/path/to/file.rb:10-24` you opened, at `origin/{{base}}`.
3. Write the findings file at the findings path: one section per hotspot, the hotspot's **report card**, in exactly this shape. A section is one finding, and one candidate if the factory files it: the card becomes its ticket's description, word for word, and the spec it's built from, so it must stand on its own. Candidates may be built at the same time, so where two fixes would change the same code, make them one finding.

````markdown
## <the hotspot and the refactor, e.g. "Invoice totals: move pricing onto LineItem">

**Friction removed:** <1–5>. One sentence on why.

**Blast radius:** <1–5>. One sentence on why.

**Repos:** api, app

### Files

The files involved, as `repo/path`.

### Smells

For each smell: its SMELLS.md name, `repo/path/to/file.rb:10-24`, and a before and an after snippet of at most 10 lines each, in fenced code blocks.

### Problem

One sentence: what hurts, and how often these files changed lately.

### Fix

One sentence, naming the Fowler refactoring or refactorings.

### Deepening follow-up

Only when friction survives the smell fix: one sentence in `codebase-design`'s vocabulary.

### Standards

Only when an ADR or a documented standard bears on the fix: one line.
````

   Score each finding on two scales, as whole numbers:
   - **Friction removed**, what the refactor buys: 1 is cosmetic, in code nobody has touched lately; 3 is a smell that slowed or complicated several recent commits; 5 is one that nearly every recent change to the hotspot paid for.
   - **Blast radius**, what the refactor risks: 1 is one file or one module behind an unchanged interface, covered by tests; 3 is several modules or their callers in one repo; 5 crosses repos, changes a public API or the schema, or touches money rules or auth.

   The factory files a ticket only for a finding that is not among the earlier candidates and whose friction removed beats its blast radius by at least {{bar}}, and for at most {{candidateCap}} a scan, strongest first. Score what you found, not what would get filed. A refactor an earlier candidate already proposed, whatever its ticket's state, still gets its section when you find the smell again: say which ticket proposed it in its Problem. Prefer hotspots the earlier candidates leave alone.

   End the file with `## Decisions` (the calls you made with no human to ask, one line each, or `None.`), and `## Gaps` if the runner stopped you from checking something.
4. Do the skill's step 3, the HTML report, from the findings you wrote: same hotspots, same order, same smells. In this run, write it to the report path, not under `$TMPDIR`. Don't `open` it and don't print its path: nobody is present, and the factory collects it from the report path. The run ends there: what happens next is the factory's and Oscar's.

After you exit, the factory resumes this session and asks for the findings as structured output. It files the tickets, posts your findings on this ticket with the report attached, and closes it.

## Finish line

- The findings file is at the findings path, in the shape above, one `## ` section per hotspot, each with both scores.
- The report is at the report path, with a card for every hotspot in the file.
- You changed nothing: no commits, and `git status` is clean in every repo. Put throwaway scripts under `/tmp`.
