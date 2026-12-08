---
name: grill-visual
description: Grilling that asks any question that can be shown through an HTML questionnaire built from real-UI mockups.
disable-model-invocation: true
---

Call the Skill tool with "grilling" and run it with the rules below added.

## Visual questions

A question is **visual** when a picture would settle it faster than a paragraph. That covers:

- UI: layout, component variants, states, copy placement, density
- flows: journeys, wizards, navigation
- diagrams: state machines, sequences, data flow, schemas
- comparisons: options against criteria, before/after data shapes

**Show, don't tell**: render every option of a visual question.

A round with no visual question runs in chat as grilling defines it. A round with at least one visual question goes into an HTML questionnaire in full, text questions included, so all answers come back the same way.

## Each visual round

1. **Ground in the repo.** The first time a round touches a repo, read [REPOS.md](REPOS.md), then dispatch a subagent to gather:
   - the repo's design-token values and where they come from
   - the source of every component the round mocks
   - real copy and data shapes

   Done when every mock in the round has token values, a component path and realistic data behind it. Later rounds reuse what was gathered and dispatch only for components not seen yet.
2. **Write the questionnaire.** Copy [template.html](template.html) to `~/development/_tmp_ignore/grill/<slug>/round-<n>.html` and fill it in by the mockup rules below. Done when every question in the round has a section and every option of every visual question has a mockup.
3. **Hand it over.** Run `open` on the file. In chat, post the path and a one-line index of the questions, then wait for the user to paste their answers.

Answers come back as `Qn (title): <radio value>` lines, each followed by an optional `note:` line. An answer copied without changes accepts every recommendation.

## Mockup rules

- **Real tokens.** Replace the template's `TOKENS` block with the repo's token values and add a comment naming their source path. Load fonts by absolute `file://` path, because the report lives outside the repo and relative paths silently fall back to system fonts.
- **Real components.** Build each mock from the component's source. Label it with the path it imitates (`<!-- as built: src/.../Callout.tsx -->`) and repeat that path in the option's `.src` caption.
- **Real data.** Take copy, units, currencies, names and error messages from the codebase, or use plausible domain data.
- **Today baseline.** When the thing being decided already exists, show it as built in the question's `.today` block.
- **Structural options.** Give 2–4 options per question that differ in layout, hierarchy or primary affordance. A colour or wording variation belongs in an option's description.
- **Recommended first.** Put the recommendation first, pre-checked and badged, so that copying the answers unchanged accepts it. Write the radio `value` as the full choice spelled out for yourself, fuller than the label.
- **Diagrams and comparisons** go on a plain stage with no product chrome. Draw diagrams of up to about 8 nodes in inline SVG or HTML. Draw larger ones with Mermaid using the template's commented-out loader.
- **Text questions** in an HTML round get option cards with no stage.
- **Settled** lists every decision from earlier rounds. **Anything else?** lists what you will do by default unless the user objects.

## Escalate to a prototype

When a static mock cannot settle a question (interaction feel, motion, real data volume), make "build it with `/prototype`" the recommended option.
