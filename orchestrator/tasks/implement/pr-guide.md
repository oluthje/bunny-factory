# The PR bodies

Oscar reads a PR body before the diff, without the ticket open. Write each with the `pr` skill's template, and hold it to these rules on top.

## One repo per body

A ticket that changes several repos gets a PR in each, and each body describes the diff Oscar is about to read: that repo's. Every section, Run notes included, covers only that repo.

- **Shared:** the problem, in a sentence or two at the top of each body. Then say what this repo's change does about it.
- **Another repo's part** gets a clause where this repo's change makes no sense without it ("the app reads this field"), never its own diagram, list or evidence. The factory links the ticket's PRs to each other.
- **A decision or gap that spans repos** goes in the repo whose code would change if Oscar chose differently. If that's more than one, put it in each, worded for that repo.
- **Merge order**, when it matters, goes under Merge Danger in every body it affects: which repo goes first, and what breaks otherwise.

**Done when** no body has a diagram, decision, evidence or run note about code that isn't in its own diff.

## Evidence

Use the Evidence section `factory-evidence` wrote: its table replaces the template's Before/After list. With several repos, each pair and its line go, as written, to the repo whose change they show. A pair that takes more than one repo goes to the one that renders the screen. A repo left with no pair gets the `pr` skill's execution evidence, such as a spec that failed before and passes now.

## Summary

- **Open with two or three plain sentences**: what goes wrong for a user today, and what happens after this PR. The diagram follows them. The factory puts the ticket's link above the body, so the first sentence starts on the problem.
- **Name each thing in words.** A label the ticket coined (`F-20`, `R3-4`) means nothing to Oscar: write what it is.

## Decisions and Gaps

End the Summary with the **Decisions** list: only the calls Oscar might have made differently, one line each, at most five. Then a **Gaps** list if you have any.

Every other decision from the run goes last in the body, collapsed:

```markdown
<details><summary>Run notes</summary>

- Where a test lives, and why.
- Which tests ran in place of the full suite.
- Review findings you left, and why.
- Which page or record you used for the evidence.

</details>
```

**Done when** each body's Decisions list holds five or fewer, and every other decision sits in Run notes.
