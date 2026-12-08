// The end of a grill, decided: how the session says the grill is settled, the Approve, Reject and
// Keep grilling buttons the thread then gets, what they become once Oscar clicked, what each step
// of the approve sequence tells the session, whether the step left what it should in Linear, and
// the links the thread gets at the end. Pure: no I/O.
//
// The approve sequence, in the grill's own session so the spec keeps everything the grill settled:
//   1. `to-spec` writes the spec into the ticket's description            (the session)
//   2. `oscar-factory:bulk` and `oscar-factory:skip-review` go on the
//      ticket, and `oscar-factory:grill` comes off                        (the factory)
//   3. `to-tickets` files the sub-tickets, with no factory label          (the session)
//   4. every sub-ticket gets `oscar-factory:implement`, and the spec's
//      and the sub-tickets' links are posted in the thread                (the factory)
//
// No sub-ticket enters the chain before the whole set is filed and checked: the implement label is
// the factory's last write. A sequence that fails, or whose orchestrator is gone, is taken back
// (`UNAPPROVED_LABELS`, `childrenToUnlabel`): the ticket is a candidate labelled for its grill
// again, and no sub-ticket carries the implement label. What stays is the spec in the description
// and the sub-tickets already filed, unlabelled: the next Approve files only what's missing. A run
// that started on a sub-ticket in the seconds before its label came off isn't stopped.
//
// Its neighbours: grill-lifecycle.ts decides when the sequence runs and what follows it,
// grill-queue.ts runs it (`approveSequence`), grill-runtime.ts posts the buttons when the session
// reports `settled` (grill-session.ts), and slack-inbound.ts reads a click.
import { escape } from "./digest.ts";
import type { GrillButton, GrillState } from "./grill-lifecycle.ts";
import { BULK_LABEL, GRILL_LABEL, SKIP_REVIEW_LABEL, taskLabel } from "./labels.ts";
import { DECISION_BLOCK } from "./slack-inbound.ts";
import type { LabelChange } from "./transitions.ts";

/**
 * The label an approved grill's sub-tickets carry, so the chain starts on each with no further step
 * from Oscar. The one task the engine names: REC-9489 fixes it as what approving a grill queues.
 */
export const IMPLEMENT_LABEL = taskLabel("implement");

/**
 * The part of the session's system prompt (grill.ts, `grillSystemPrompt`) about ending the grill:
 * how to say it's settled, and that the approve sequence's two skills wait for the factory's word.
 * The file it has the session write, `~/grill/settled`, is the one the agent server reports and
 * removes (runner-files/grill-server/server.mjs, `SETTLED_FILE`).
 */
export const SETTLING = `## When the grill is settled

The grill is settled when its frontier is empty: no open question is left, and Oscar has answered the last round. Then:

1. Reply with a short summary of what was decided: the refactor in a sentence or two, then each decision in a line.
2. In the same turn, run \`date > ~/grill/settled\`. When your turn ends the runner reports that file, and the bot posts Approve, Reject and Keep grilling buttons under your summary. Don't write out the buttons or ask Oscar to approve in words.

If Oscar then clicks Keep grilling, or keeps talking, go on with the grill, and do both steps again once it's settled again.

Approving runs two more skills in this conversation, \`to-spec\` and then \`to-tickets\`. Never run either on your own, and never write the spec or file a sub-ticket before the factory asks: each arrives as a \`<runner-note>\` after Oscar clicks Approve, and says what differs here from what the skill has written.`;

type Block = { type: string; [key: string]: unknown };
const plain = (text: string) => ({ type: "plain_text", text });

/** What the buttons' message says where blocks don't show, such as a notification. */
export const DECISION_TEXT = "The grill is settled: approve it, reject it, or keep grilling.";

/**
 * The buttons under a settled grill, as Slack's blocks. Each carries the grill's id as its value,
 * since a click's payload isn't sure to say which thread it was in. Reject asks first: it cancels
 * the ticket.
 */
export function decisionBlocks(grillId: string): Block[] {
  const button = (action: GrillButton, label: string, extra: object = {}) => ({ type: "button", action_id: action, text: plain(label), value: grillId, ...extra });
  return [
    { type: "section", text: { type: "mrkdwn", text: "*Settled?* Approve writes the spec into the ticket and files its tickets for the factory. Reject cancels the ticket." } },
    {
      type: "actions",
      block_id: DECISION_BLOCK,
      elements: [
        button("approve", "Approve", { style: "primary" }),
        button("reject", "Reject", {
          style: "danger",
          confirm: { title: plain("Reject this candidate?"), text: plain("Its ticket is cancelled and the grill ends."), confirm: plain("Reject"), deny: plain("Back"), style: "danger" },
        }),
        button("keep-grilling", "Keep grilling"),
      ],
    },
  ];
}

/**
 * What the buttons' message becomes once Oscar clicked (Slack's mrkdwn), from the state the click
 * found the grill in; null for a grill that's gone. The buttons go either way: a settled grill gets
 * new ones.
 */
export function decided(state: GrillState | null, action: GrillButton): string {
  if (state === null || state === "done" || state === "rejected") return "_This grill has ended._";
  if (state === "queued") return "_This grill is waiting in the queue: nothing was decided._";
  if (state === "approving") return ":white_check_mark: *Already approved*: the spec and the tickets are being written.";
  if (action === "approve") return ":white_check_mark: *Approved*";
  if (action === "reject") return ":x: *Rejected*";
  return ":speech_balloon: *Keep grilling*";
}

type Named = { identifier: string; title: string; url: string };

/** Step 1 of the approve sequence, as the session gets it: the factory's words, not Oscar's. */
export function toSpecMessage(ticket: Named): string {
  return `<runner-note>Oscar clicked Approve. Write the spec now, with the \`to-spec\` skill: read \`~/.claude/skills/to-spec/SKILL.md\` and follow it. You read it by path because the Skill tool won't load a skill marked \`disable-model-invocation\`. On this runner:

- **Where the spec goes.** The issue tracker is Linear, and the spec becomes the description of ${ticket.identifier} (${ticket.url}), replacing what's there. Don't file a new ticket, and leave the ticket's title as it is.
- **No label.** Apply no label, \`ready-for-agent\` included, and don't change the ticket's state: the factory labels it once the spec is written. Ignore the skill's line about \`/setup-matt-pocock-skills\`.
- **Don't ask.** Oscar approved what this grill settled, and nobody answers a question now: don't ask him to confirm the testing seams, decide them.
- **The glossary** is each repo's own under \`~/bunny\`, where it has one.

Then reply with one line saying the spec is written, and stop: the factory asks for the tickets next. If you can't write it, say why in one line and change nothing.</runner-note>`;
}

/** Step 3 of the approve sequence, as the session gets it: the factory's words, not Oscar's. */
export function toTicketsMessage(ticket: Named): string {
  return `<runner-note>The spec is in ${ticket.identifier}, which the factory has labelled. File its tickets now, with the \`to-tickets\` skill: read \`~/.claude/skills/to-tickets/SKILL.md\` and follow it, from the spec you just wrote. You read it by path because the Skill tool won't load a skill marked \`disable-model-invocation\`. On this runner:

- **Skip step 4.** Don't quiz Oscar about the breakdown: he approved, and nobody answers a question now. Decide the granularity and the blocking edges yourself.
- **Where the tickets go.** The issue tracker is Linear. File each ticket as a sub-ticket of ${ticket.identifier}, in its team, assigned to whoever ${ticket.identifier} is assigned to, blockers first. Set each blocking edge as Linear's own "blocks" relation between the two sub-tickets, and leave the "Blocked by" section out.
- **No label.** Give the sub-tickets no factory label, and not \`ready-for-agent\`, which isn't used here: the factory adds \`${IMPLEMENT_LABEL}\` itself once the whole set is filed, since that label starts a run on the sub-ticket at once. File the whole set before you stop. Ignore the skill's line about \`/setup-matt-pocock-skills\`.
- **Nothing twice.** Sub-tickets already filed under ${ticket.identifier} by an earlier try stay as they are: file only what's missing.
- **The parent.** Don't change ${ticket.identifier} itself: not its description, labels or state.

Then reply with one line saying how many tickets you filed, and stop: the factory posts the links. If you can't file them, say why in one line.</runner-note>`;
}

/** Step 2 of the approve sequence: the labels the factory moves on the ticket once its spec is written. */
export const APPROVED_LABELS: LabelChange = { add: [BULK_LABEL, SKIP_REVIEW_LABEL], remove: [GRILL_LABEL] };
/**
 * Step 2 undone, for a sequence that didn't finish: the ticket is a candidate labelled for its
 * grill again, not a bulk parent, so Oscar can approve again and a Reject leaves nothing half-approved.
 */
export const UNAPPROVED_LABELS: LabelChange = { add: APPROVED_LABELS.remove, remove: APPROVED_LABELS.add };

/** A spec written with to-spec's template opens with this heading. */
const SPEC_HEADING = /^##\s+Problem Statement\s*$/m;

/**
 * Why step 1 can't be taken as done, or null when the ticket holds the spec: its description is
 * empty, or is still what it was before the step and isn't a spec an earlier approval wrote.
 */
export function specProblem({ before, after }: { before: string; after: string }): string | null {
  if (!after.trim()) return "the ticket's description is empty";
  if (after.trim() === before.trim() && !SPEC_HEADING.test(after)) return "the ticket's description hasn't changed: the spec wasn't written into it";
  return null;
}

type Child = Named & { id: string; labels: string[]; state: "open" | "done" | "cancelled" };
const open = <C extends Child>(children: readonly C[]) => children.filter((c) => c.state === "open");

/** Why step 3 can't be taken as done, or null when the ticket has sub-tickets for the factory. */
export function ticketsProblem(children: readonly Child[]): string | null {
  return open(children).length ? null : "no sub-ticket was filed under the ticket";
}

/** The open sub-tickets without the implement label: the factory labels them at the sequence's end. */
export function childrenToLabel<C extends Child>(children: readonly C[]): C[] {
  return open(children).filter((c) => !c.labels.includes(IMPLEMENT_LABEL));
}

/** The open sub-tickets that carry the implement label, which comes off when the sequence is taken back. */
export function childrenToUnlabel<C extends Child>(children: readonly C[]): C[] {
  return open(children).filter((c) => c.labels.includes(IMPLEMENT_LABEL));
}

const link = (t: Named) => `<${t.url}|${t.identifier}>`;

/** Step 4 of the approve sequence: what the thread gets (Slack's mrkdwn), with the spec's link and each sub-ticket's. */
export function approvedMessage({ ticket, children }: { ticket: Named; children: readonly Child[] }): string {
  const filed = open(children);
  return [
    `:white_check_mark: *Approved.* The spec is in ${link(ticket)}, which now carries \`${BULK_LABEL}\` and \`${SKIP_REVIEW_LABEL}\`.`,
    `The factory implements its ${filed.length} ${filed.length === 1 ? "ticket" : "tickets"} into one bulk branch:`,
    ...filed.map((c) => `• ${link(c)} ${escape(c.title)}`),
    "_This grill has ended._",
  ].join("\n");
}
