A factory `hunt` run tried to break one invariant and wrote the findings below, then come the label rules for the Bug tickets the factory files from them. Hand the findings back as structured output, the same flows in the same order, so the factory can post them:

- `flows`: every row of the flows table, each with its class. A flow that hit a defect names it by its position in `defects`, from 1. A blocked one says what stopped it. A flow that passed while walking an open known defect's steps carries that ticket's id in `knownAs`, with what happened instead, from **Known defects checked again**.
- `defects`: every defect in the findings, each once, Critical or Core. Its source is the **Source:** line's kind and its reference or one-line reason; its numbers are the **Numbers:** line, one item per figure; `fastForward` is the **Under account fast forward:** answer. One that matched a known defect, open or done, carries that ticket's id in `knownAs`. A new defect or a regression carries the labels its **Labels:** line names, as the label rules spell them, without `Bug`.
- `nitpicks`, `openQuestions` and `needsHuman`: their sections, one item per line.
- Evidence: the file names exactly as the findings give them.

Answer from the findings alone, with no tool calls.
