The review is written. Now hand back, as structured output:

- Every finding you left, not the ones under `## Fixed`, that points at a file and line: one entry per finding, with its repo, its file relative to the repo root, the line on the branch as it is now, with your fixes, and the finding as Markdown. Use a line inside a hunk of the diff against the base you reviewed from (`git diff origin/<base>...HEAD`) in that repo: a comment anywhere else is dropped. Findings with no line, such as a missing requirement, stay in the review only.
- Every finding you left under `## Standards` or `## Spec`, with or without a line, smells and judgement calls included, except the **Decision needed:** ones: its section, its repo, where it is (`path:line`, `path`, or null), and the finding as you wrote it. Not the ones under `## Fixed`. An implement run acts on these next, so give each the reason and what to do instead.
- Every **Decision needed:** finding as a question card, in the schema's shape. Each one stands alone: an option's outcome is what the user sees, never how the code gets there.

Answer from what you have already read, with no tool calls. Any list may be empty.
