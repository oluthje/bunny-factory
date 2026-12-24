This is a factory run of the `explore` task: check the ticket below against the code, with no human present, and write the spec it gets built from. The implementer follows your spec, and Oscar is asked only what you can't settle. You change nothing. Call each skill below with the Skill tool, in this order.

## Ticket {{identifier}}: {{title}}

{{url}}

{{description}}

{{thread}}

## Run values

- Every repo is at `origin/{{base}}`, detached. Nothing you commit leaves the runner.
- Evidence directory: `{{evidenceDir}}`
- Findings path: `{{findingsPath}}`
- Time limit: {{timeLimitMinutes}} minutes

## Steps

1. `factory-rules`: the rules for the whole run. Your findings are the run's output, so the Decisions list and any Gaps go in them.
2. `factory-stack`: the repos and the running Bunny stack.
3. List the ticket's claims: what it says is true now (a bug, a missing piece, a behaviour) and what it asks for.
4. In each repo the ticket touches, read `CLAUDE.md` and the docs it points at for this kind of work. They say what the product should do, what is already decided, and which repo a fix belongs in. Cite the line that settles a claim. Behaviour that is as decided isn't a bug: that claim fails.
5. Check each claim against the code, and against the running stack where that's cheap: a `bunny-stack run api bin/rails runner` one-liner, or a spec. Give every claim its evidence: `repo/path/to/file.rb:42`, a reproduction's output, or a screenshot. Use the browser only for claims about the UI: open the page and save a screenshot to `{{evidenceDir}}/<name>.png`. Never trust the ticket's wording over the code.
6. Map the change: the 2–3 places it would touch, across repos (models, services, routes, components, tables). Find out whether it needs a schema change or a migration, and whether it's a one-way door (a migration that drops or rewrites data, a public API, a customer-facing email, a name that ends up in stored data) or a two-way door.
7. Settle the design, following how the code already does the nearest similar thing. Every choice the change needs ends up in one of two places:
   - **Decisions**, yours: a two-way door that the ticket, Oscar's comments or the code points to an answer for, or that only a developer would notice. Having to weigh it up doesn't make it Oscar's.
   - **Open questions**, Oscar's: a one-way door, a product or policy choice nothing in the ticket, the comments or the code settles, a failed claim that changes what's worth building, or a ticket that could mean two different features.

   The design is settled when the implementer would have no choice left to make that a user could notice.
8. Write the spec, open questions or not: assume Oscar picks your recommended option on each. Leave it out only when there's nothing to build, because the problem doesn't exist or is already fixed.
9. Give the verdict:
   - `easy-call`: a spec and no open questions. It's built next, and Oscar first sees it as a PR.
   - `human-needed`: anything else.
10. Write the findings to the findings path, in exactly this shape. The spec is as long as the change needs; the rest is about 20–40 lines. These findings replace any earlier ones above, so write them in full, with Oscar's answers worked into the spec.

```markdown
## Verdict: easy-call | human-needed

One line: why.

## Spec

### Behaviour

What a user or an API client sees once it's built, one line per rule, edge cases included (empty, zero, no permission, existing data). Say what stays as it is where a reader might assume it changes.

### Approach

Per repo, in build order: what to add or change, in which file and class, and the existing code to follow, as `repo/path/to/file.rb:42`. Decisions, not a diff.

### Interfaces and data

The exact names and types others depend on: GraphQL or API fields, columns, migrations, component props. `None.` if nothing changes.

### Tests

The behaviours to cover, the level each is tested at, and the existing spec file to extend or copy.

### Out of scope

What a reader might expect this to include, and it doesn't.

### Done when

A checklist, each item something the implementer can check on the running stack or with a test.

## Claims

Each claim, whether it holds up, and its evidence. A screenshot goes in as `![what it shows]({{evidenceDir}}/<name>.png)`.

## Blast radius

In prose, the 2–3 places the change touches. A schema change or a migration goes first, in bold.

## Door

One-way or two-way, and why.

## Open questions

What Oscar has to settle before it's built. Each question gets two to four options: at least two real ways to do it, plus leaving it as it is where that's a choice. Give each option what the user sees, what it costs, and your pick. Whenever the options differ in what the user sees, in how the UI looks or behaves, add one side-by-side mockup of them, a column per option: `![what it shows]({{evidenceDir}}/<name>.png)`. `None.` on an easy call.

## Decisions

The calls you made with no human to ask, one line each with why, or `None.` Mark each one that adds to the ticket or departs from it with **Beyond the ticket:**.
```

Add a `## Gaps` section at the end if the runner stopped you from checking something.

After you exit, the factory resumes this session and asks for the verdict and the open questions as question cards. It posts the cards on the ticket above the findings.

## Finish line

- The findings are at the findings path, in the shape above, with the `## Verdict:` heading once. A spec, when there is one, runs through to its Done when.
- You changed nothing: no commits, and `git status` is clean in every repo. Put throwaway reproductions under `/tmp`, or delete them before you finish.
