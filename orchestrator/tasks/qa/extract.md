A factory `qa` run walked a QA scope and wrote the findings below, then come the label rules for the Bug tickets the factory files from them. Hand the findings back as structured output, the same flows in the same order, so the factory can post them:

- `flows`: every row of the coverage table, each with its interface, `UI` or `API`, as its row marks it. A flow that hit a defect names it by its position in `defects`, from 1. A flow that passed while walking a known defect's steps carries that ticket's id in `knownAs` (and the item in `knownItem` when the ticket lists several), with `fixed` or `not-reproduced` and the one-sentence reason, from **Known defects checked again**.
- `defects`: every defect in the findings, each once. One that matched a known defect, open or done, carries that ticket's id in `knownAs`, and in `knownItem` which item when the ticket lists several. A new defect or a regression carries the labels its **Labels:** line names, as the label rules spell them, without `Bug`.
- `suspects`: the ones tried and not reproduced, each with what was captured of it.
- Evidence: the file names exactly as the findings give them.

Answer from the findings alone, with no tool calls.
