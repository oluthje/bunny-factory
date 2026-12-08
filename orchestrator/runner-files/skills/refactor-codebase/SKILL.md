---
name: refactor-codebase
description: Scan hotspots for code smells, propose refactors (deepening only where smells don't resolve the friction), present them as a visual HTML report.
disable-model-invocation: true
---

# Refactor Codebase

Find **code smells** in the codebase's **hotspots** and propose the refactor that removes each one. Fix the smell first: a smell-level refactor often removes the friction outright, and deepening is only proposed where friction survives it.

## Process

### 1. Scope the hotspots

- If the user named an area (module, subsystem, pain point), that area is the hotspot. Skip the rest of this step.
- Otherwise, walk back a good stretch of `git log` and pick the hotspots: the files and areas recent work keeps returning to. If churn is scattered with no clear hotspot, widen the net.

Read `GLOSSARY.md` and any ADRs in `docs/adr/` touching the hotspots, plus the repo's documented coding standards (`CODING_STANDARDS.md`, `CONTRIBUTING.md`, and the like).

### 2. Explore

Spawn a sub-agent with a fresh context window. Give it the hotspot paths, the paths of the standards files and ADRs from step 1, and the path to [SMELLS.md](SMELLS.md) (tell it to read that file). The brief:

> Check every hotspot against every smell in SMELLS.md. For each smell found, report: the smell name, file and line range, a snippet of at most ~10 lines, and the Fowler refactoring that fixes it, with a short after-snippet. Then apply the deletion test to the refactored result: if friction remains (the code is still a shallow module, or understanding one concept still means bouncing between modules), say so and sketch the deepening. Documented repo standards and ADRs override smells: where one endorses what a smell would flag, drop the finding.

The step is done when every hotspot has been checked against every smell.

### 3. Write the report

Group findings into one card per hotspot. Write a self-contained HTML file to `${TMPDIR:-/tmp}/refactor-review-<timestamp>.html`, open it (`open` on macOS, `xdg-open` on Linux), and print the absolute path. Format: [HTML-REPORT.md](HTML-REPORT.md).

Name things with `GLOSSARY.md` terms, smells with their SMELLS.md names, fixes with Fowler refactoring names. For deepening follow-ups, call the Skill tool with "codebase-design" and use its vocabulary.

Stop after printing the path. The user decides what happens next.
