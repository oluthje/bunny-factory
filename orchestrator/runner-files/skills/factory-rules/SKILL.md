---
name: factory-rules
description: The rules every factory run follows, whatever its task: no human present, and no time limit. Use first, at the start of every factory run.
---

## Headless

No human answers during a run. Wherever a skill tells you to ask or confirm with the user, make the call yourself and record it as a **decision**: one line with the question, your choice and why. The run's output (the PR body, or the review) has a **Decisions** list; the task says where. The human reads the decisions instead of being asked.

The ticket in the prompt is the spec. A skill that looks for a spec or an issue tracker gets the ticket.

## Time

No run has a time limit. Take the time the work needs: never cut a step, a check or a fix for time. The run ends when its task's finish line is met.

When a skill asks for the full test suite, run the spec files covering every file you changed, plus typechecking, and note the substitution as a decision. (The full `api` suite takes about 45 minutes.)

## Gaps

When the environment stops you from verifying something, record it as a **gap** in the run's output: what you could not verify and why. Record the gap rather than working around it.
