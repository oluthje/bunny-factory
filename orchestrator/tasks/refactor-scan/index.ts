// `refactor-scan` scans the hotspots of the codebase, read-only on origin/main, for code smells,
// and proposes the refactor that removes each one. Its ticket is filed by its clock or by
// `fac refactor` (ticket.ts), not by a human. The run ends with a findings file and an HTML report;
// a structured pass scores each finding, and the factory files a ticket for at most 3 that clear
// the bar and no earlier scan proposed (candidates.ts), each a candidate queued for implement, or for
// explore when `fac auto-refactor` is off, reports on the scan's ticket and closes it. The tree of its prompt is in tasks/README.md.
import { config } from "../../src/config.ts";
import { getAutoRefactor } from "../../src/db/index.ts";
import { CANDIDATE_LABEL, taskLabel } from "../../src/labels.ts";
import { closeTicket, createTicket, ticketComments, ticketsWithLabel, uploadFile } from "../../src/linear.ts";
import { isFactoryComment } from "../../src/logic.ts";
import { finish, passResult, type Outcome, type Prepared, type RunContext, type Task } from "../../src/task.ts";
import { candidateTask, candidateTicket, decide, filing, findingsRetryPrompt, parseScanResult, renderEarlier, scanReport, scanResultJsonSchema, type Earlier } from "./candidates.ts";
import { FINDINGS, promptVars, REPORT } from "./prompt.ts";
import { scanTicket, undecided, UNDECIDED_CAP } from "./ticket.ts";

export const refactorScan: Task = {
  skills: ["factory-rules", "refactor-codebase", "codebase-design"],
  docs: [],
  browser: false,
  stack: false,
  branch: "none", // reads origin/<base>, main unless the ticket is in a bulk batch; nothing it commits is pushed
  base: null,
  timeLimitMinutes: 40,
  clock: { cron: config.refactorScanCron, ticket: clockTicket },
  onBulkParent: false,
  reviewsBatch: false,
  prepare,
  watch: null,
};

/** The clock's throttle: no new scan while candidates pile up undecided. `fac refactor` has none. */
async function clockTicket(now: Date): Promise<{ title: string; description: string } | { skip: string }> {
  const waiting = undecided(await ticketsWithLabel(CANDIDATE_LABEL));
  if (waiting.length >= UNDECIDED_CAP) {
    return { skip: `${waiting.length} candidates wait undecided (${waiting.map((t) => t.identifier).join(", ")}); the cap is ${UNDECIDED_CAP}.` };
  }
  return scanTicket(now, config.timeZone, "");
}

/** Every candidate proposed so far, with how it fared: the scan's memory of earlier scans. */
async function earlierCandidates(): Promise<Earlier[]> {
  const tickets = await ticketsWithLabel(CANDIDATE_LABEL);
  return Promise.all(
    tickets.map(async (t) => {
      // Only a cancelled ticket's comments are read: Oscar's last one says why he turned it down.
      const oscars = t.state === "cancelled" ? (await ticketComments(t.id)).filter((c) => c.isMe && !isFactoryComment(c.body)) : [];
      return { identifier: t.identifier, title: t.title, state: t.state, rejection: oscars.at(-1)?.body ?? null };
    }),
  );
}

async function prepare({ step, runId, ticket, timeLimitMinutes }: RunContext): Promise<Prepared> {
  // The same list goes to the prompt, checks the pass, and dedupes the selection: a candidate filed
  // while the run works is one this scan never saw, so it isn't held against it.
  const earlier = await step.run("gather-earlier-candidates", earlierCandidates);

  return {
    vars: promptVars(renderEarlier(earlier)),
    outputs: { findings: FINDINGS, report: REPORT },
    inputs: {},
    followUp: null,
    pass: {
      schema: scanResultJsonSchema(),
      parse: (text, stderr) => parseScanResult(text, earlier, stderr),
      retryPrompt: findingsRetryPrompt,
      needs: FINDINGS,
    },

    conclude: async ({ files, structured, passError, timedOut }: Outcome) => {
      const markdown = files.findings!.trim();
      const html = files.report!;
      const extracted = !markdown ? null : passResult(passError, () => parseScanResult(structured, earlier));
      const decisions = extracted?.ok ? decide(extracted.findings, earlier) : null;
      // A scan that ran out of time may have left half its findings: post them, but file no ticket.
      const status = timedOut ? "timed_out" : markdown && decisions ? "succeeded" : "failed";

      // One step per ticket: a retry after a failure files only the ones still missing.
      const filed: { identifier: string; url: string }[] = [];
      // Read once, so every ticket and the report agree even if Oscar flips it meanwhile.
      const auto = await step.run("read-auto-refactor", () => getAutoRefactor());
      if (status === "succeeded") {
        for (const [i, finding] of filing(decisions!).entries()) {
          filed.push(
            await step.run(`file-candidate-${i}`, () => createTicket({ ...candidateTicket(finding, ticket, auto), labels: [CANDIDATE_LABEL, taskLabel(candidateTask(auto))] })),
          );
        }
      }

      // The report is for Oscar's eyes and for debugging: a failed upload costs the link only.
      const reportUrl = !html.trim()
        ? null
        : await step.run("upload-report", () =>
            uploadFile(Buffer.from(html), `${ticket.identifier}-refactor-report.html`, "text/html").catch(() => null),
          );

      await step.run("report", async () => {
        const link = reportUrl ? `\n\n[📄 The report (HTML)](${reportUrl})` : "";
        const text = !markdown
          ? timedOut
            ? `Timed out after ${timeLimitMinutes} minutes without writing findings.`
            : "Finished without writing findings."
          : timedOut
            ? `Timed out after ${timeLimitMinutes} minutes. These findings may be unfinished, so no ticket was filed.${link}\n\n${markdown}`
            : decisions
              ? scanReport({ decisions, filed, auto, reportUrl, markdown })
              : `Scanned, **without readable findings** (${extracted && !extracted.ok ? extracted.error : "none"}), so no ticket was filed.${link}\n\n${markdown}`;
        const error = !markdown ? "The agent wrote no findings." : extracted && !extracted.ok ? `No findings: ${extracted.error}` : null;
        await finish({ runId, ticketId: ticket.id, end: { status, next: "done" }, text, record: error ? { error } : {} });
      });
      // Nothing on the scan's ticket waits on anyone: the decisions live on the candidates' tickets.
      if (status === "succeeded") await step.run("close-ticket", () => closeTicket(ticket.id));
      return { status, prUrls: [] };
    },
  };
}
