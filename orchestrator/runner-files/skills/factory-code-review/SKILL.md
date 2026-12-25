---
name: factory-code-review
description: Review what a branch introduced, with parallel Standards, Spec and Bugs sub-agents. Use when a factory run's prompt asks for a review of a repo's branch against its base.
---

Three sub-agents review one repo's diff side by side, each with a fresh context, so no axis hides another: code can follow every standard and build the wrong thing, or build the right thing and break on an edge case.

- **Standards**: does the code follow the repo's documented standards, and is it free of the smells below?
- **Spec**: does the code do what the spec asked?
- **Bugs**: does the code break, for some input or state?

## Scope: what the branch introduced

A finding counts only if the branch **introduced** it: it isn't there at the merge-base with the fixed point.

- **Introduced**: a problem in the lines the branch adds or changes, a new copy of an old pattern, and unchanged code the branch breaks, such as a caller of a method whose behaviour it changed.
- **Already there**: everything else, even in a file or method the branch touches, or on a line it only moved. Leave it out of the report and leave the code as it is.
- **The one exception**: a problem the spec asks to fix. If it's still there, that's a missed requirement, so a Spec finding.

## 1. Pin the diff

The prompt gives the fixed point and the spec. The review reads commits, so commit any work in the repo first. Then run `git merge-base <fixed point> HEAD`, and note the diff command, `git diff <merge-base>..HEAD`, and the commits, `git log <merge-base>..HEAD --oneline`. The diff must be non-empty.

## 2. Find the standards

List every file in the repo that says how its code should be written: `CLAUDE.md`, `AGENTS.md`, and the guidelines they point at or that sit in `docs/`, for the kinds of code the diff touches.

## 3. Spawn the three sub-agents

Spawn all three in one message. They see none of this conversation, so give each one:

- the repo's path, the merge-base, the diff command and the commits
- the **Scope** section above, in full
- its brief below, in full
- "Only read: no edits, commits, checkouts or test runs. The others are reading the same checkout."
- "For each finding, give its file and line, what's wrong, what it breaks, and what to do instead, in one short paragraph. Report every finding that meets the brief, worst first, or say there are none."

### Standards brief

Add the list of standards files from step 2, each to be read at the fixed point (`git show <fixed point>:<file>`): a rule added since the branch forked applies to it.

> Read the standards files, then the diff. Report every place the diff breaks a documented standard, citing the file and the rule, and every smell below, naming it and quoting the hunk. A broken standard can be a hard violation; a smell is always a judgement call, so mark it as one. Where a documented standard endorses what a smell would flag, the standard wins. Skip what the repo's linters and type checker already enforce.
>
> - **Mysterious Name**: a name that doesn't say what the thing does or holds. → Rename it; if no honest name comes, the design is murky.
> - **Duplicated Code**: the same logic in more than one hunk, or a new copy of logic the repo already has. → Extract it, or call the one that exists.
> - **Feature Envy**: a method that uses another object's data more than its own. → Move it to that data.
> - **Data Clumps**: the same few fields or params travelling together. → Make them one type.
> - **Primitive Obsession**: a primitive or string standing in for a domain concept. → Give the concept its own small type.
> - **Repeated Switches**: the same `switch` or `if` cascade on the same type in several places. → Polymorphism, or one map they share.
> - **Shotgun Surgery**: one logical change scattered across many files. → Gather what changes together.
> - **Divergent Change**: one module edited for several unrelated reasons. → Split it by reason.
> - **Speculative Generality**: abstraction, parameters or hooks that nothing in the code needs yet. → Delete it.
> - **Message Chains**: a long `a.b().c().d()` walk the caller shouldn't depend on. → Hide it behind one method.
> - **Middle Man**: a class or function that mostly delegates. → Call the target directly.
> - **Refused Bequest**: a subclass that ignores or overrides most of what it inherits. → Use composition.

### Spec brief

Add the spec in full: the ticket, and whatever the prompt says to read with it, such as the PR body's Decisions.

> Read the spec, then the diff. Report (a) requirements that are missing or partial, (b) behaviour in the diff that nothing in the spec or the decisions asked for, and (c) requirements that look built but don't do what the spec says. Quote the spec line for each. A change recorded as asked for by a human is part of the spec, even where it departs from the ticket.

### Bugs brief

Add one or two sentences on what the change is for.

> Read the diff, then the code around it: each changed method in full, its callers, and what it calls. Report every bug: a specific input or state, and the wrong result, error or lost data it leads to. Trace the path through the real code. If you can't finish tracing one, report it anyway and say which step you couldn't confirm: every finding is checked again after you, so a missed bug costs more than a wrong report. Hunt in particular for:
>
> - callers that relied on what a changed method used to return, raise or accept
> - a guard, validation, scope or authorization check the diff removed, narrowed or went around
> - failures that are now silent: a rescued error, or a nil or default where the code used to raise
> - nil, empty, zero, negative and boundary values, and the untouched branch of a changed condition
> - money: rounding, currency, proration, and totals that no longer add up
> - dates: time zones, period ends, and off-by-one days
> - work that runs twice or half-finishes: retries, concurrent requests, a missing transaction
> - existing data the new code or migration doesn't expect

## 4. Check the findings

For each finding, read the code it points at, on the branch and at the merge-base (`git show <merge-base>:<path>`). Drop it if it was already there, or if the code doesn't bear it out. For a bug, follow its path yourself, and run it when a test or a one-line `rails runner` script can settle it.

## 5. Report

Give the findings under two headings, worst first in each:

- `## Standards`: the Standards findings.
- `## Spec`: the Spec findings and the bugs, each bug starting with **Bug:** and giving the input or state that triggers it. When both sub-agents found the same problem, keep one.

Keep each finding under its own heading, and say so where a heading has none.
