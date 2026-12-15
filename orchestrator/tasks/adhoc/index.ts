// `adhoc` runs an open-ended brief from Oscar: the ticket's description is the whole ask ("try the new
// X and tell me what's off"). It works read-only on origin/main, or the branch a `**Branch:**` line
// names, with the stack and the browser, and ends with a report: a summary, then each finding in a
// fold, issues with their reproductions, matched against the known defects. The factory posts the
// report on the ticket as written, tagged so a later adhoc run builds on it, and the ticket waits on
// Oscar. No structured pass: there is nothing to route on. The tree of its prompt is in tasks/README.md.
import { publishEvidence } from "../../src/evidence.ts";
import { ticketComments, ticketsWithLabelOpenOrDoneSince } from "../../src/linear.ts";
import { inlineEvidence } from "../../src/logic.ts";
import { finish, type Outcome, type Prepared, type RunContext, type Task } from "../../src/task.ts";
import { BUG_LABEL, doneSince, KNOWN_DEFECTS, knownDefectsOf, renderKnownCount, renderKnownDefectsFile } from "../qa/defects.ts";
import { branchOf } from "../qa/scope.ts";
import { promptVars, renderThread, REPORT } from "./prompt.ts";
import { REPORT_TAG } from "./report.ts";

export const adhoc: Task = {
  skills: ["factory-rules", "factory-stack", "factory-capture"],
  docs: [],
  browser: true,
  stack: true,
  branch: "none", // works on origin/<base>; nothing it commits is pushed
  base: (ticket) => branchOf(ticket.description), // none: main
  timeLimitMinutes: 45,
  clock: null,
  onBulkParent: false,
  reviewsBatch: false,
  prepare,
  watch: null,
};

async function prepare({ step, runId, ticket, localDir, timeLimitMinutes }: RunContext): Promise<Prepared> {
  // Oscar's comments, and the last report if an adhoc run reported on this ticket before.
  const thread = await step.run("gather-thread", async () => renderThread(await ticketComments(ticket.id)));
  // The Bug tickets an issue is matched against, so a known one is named rather than reported again.
  const known = await step.run("gather-known-bugs", async () => knownDefectsOf(await ticketsWithLabelOpenOrDoneSince(BUG_LABEL, doneSince(new Date()))));

  return {
    vars: promptVars({ thread, knownCount: renderKnownCount(known) }),
    outputs: { report: REPORT },
    inputs: { [KNOWN_DEFECTS]: renderKnownDefectsFile(known) },
    pass: null,
    followUp: null,

    conclude: async ({ files, timedOut }: Outcome) => {
      const report = files.report!.trim();
      // A run that ran out of time may have left half its report: post it, flagged.
      const status = timedOut ? "timed_out" : report ? "succeeded" : "failed";
      const head = !report
        ? timedOut
          ? `Timed out after ${timeLimitMinutes} minutes without writing a report.`
          : "Finished without writing a report."
        : timedOut
          ? `Timed out after ${timeLimitMinutes} minutes. This report may be unfinished.`
          : null;
      const body = [head, report].filter(Boolean).join("\n\n");

      // Captures to Linear, shown inline in the report.
      const evidence = await step.run("publish-evidence", () => publishEvidence(localDir, body));

      await step.run("report", async () => {
        await finish({
          runId,
          ticketId: ticket.id,
          // Whatever happened, Oscar reads it next: he picks what becomes a ticket, or replies and runs it again.
          end: { status, next: "human" },
          text: inlineEvidence(body, evidence.urls),
          record: report ? {} : { error: "The agent wrote no report." },
          // Only a report is tagged: a failure note must not hide the last real report.
          tag: report ? REPORT_TAG : undefined,
        });
      });
      return { status, prUrls: [] };
    },
  };
}
