The findings are written. Now hand them back as structured output, one entry per `## ` hotspot section of the findings file, in its order (`## Decisions` and `## Gaps` are not findings):

- The title, from the section's heading.
- A one-sentence summary: the smell, and what the refactor buys.
- The friction removed and the blast radius, the numbers on its **Friction removed:** and **Blast radius:** lines.
- Already proposed: the ticket (`REC-123`) of the earlier candidate in the prompt's list that proposed the same refactor, whatever its state. Null when none did.
- The card: its whole section word for word, from **Friction removed:** to its end, without the `## ` heading line. It may be empty when the finding was already proposed, or when its friction removed doesn't beat its blast radius by the bar the prompt names.

Answer from what you have already read, with no tool calls.
