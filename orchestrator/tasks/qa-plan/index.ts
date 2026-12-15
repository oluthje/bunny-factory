// `qa-plan` splits QA of a branch, named by its ticket's `**Branch:**` line, into QA scopes, one
// product area each, reading code only. A first run proposes them and waits on Oscar; a later run
// revises them as his replies ask, and the factory files each one he accepted as a sub-ticket
// labelled `oscar-factory:qa`, which starts its run. It waits on Oscar while any is still proposed.
// It watches the QA scopes it filed and the defect tickets related to them: once every QA scope has
// finished, it posts the QA verdict on its ticket, and again whenever the verdict changes.
// The tree of its prompt is in tasks/README.md; the design is docs/qa-design.md.
import { config } from "../../src/config.ts";
import { commitsBetween, commitsSince } from "../../src/git.ts";
import { IN_PROGRESS_LABEL, QA_RELEASE_LABEL, taskLabel } from "../../src/labels.ts";
import { applyLabels, createTicket, postComment, type RatedTicket, ratedTickets, subTickets, ticketComments, ticketsWithLabel, ticketsWithLabelOpenOrDoneSince, ticketThreads } from "../../src/linear.ts";
import { commentText, hasCommentTag, linearComment } from "../../src/logic.ts";
import { skillSection } from "../../src/prompt.ts";
import { finish, passResult, type Outcome, type Prepared, type RunContext, type Task, type Watch } from "../../src/task.ts";
import { BUG_LABEL, doneSince, KNOWN_DEFECTS, knownDefectsOf, renderKnownDefectsFile, renderKnownIndex } from "../qa/defects.ts";
import { CHURN_DAYS, MAX_COMMITS, RELEASED, renderChurn, renderReleaseChanges, type RepoChanges } from "../qa/release.ts";
import { branchOf, flowsOf, focusOf, modeOf, scopeTitle } from "../qa/scope.ts";
import { countDefects, defectTickets, fingerprintOf, lastRunCoverage, lastRunCoverageAt, missingTargets, renderVerdict, type ScopeState, VERDICT_TAG } from "./verdict.ts";
import { type CoveredScope, PROPOSALS, promptVars, renderAlreadyCovered, renderMode, renderThread, renderWalked, WALKED_DAYS, type WalkedScope } from "./prompt.ts";
import { anyProposed, type Filed, filedByArea, needsHumanOf, oscarReplied, parseProposals, PROPOSALS_TAG, proposalsJsonSchema, proposalsRetryPrompt, renderProposals, scopeDescription, toFile } from "./proposals.ts";

export const qaPlan: Task = {
  skills: ["factory-rules"],
  docs: [],
  browser: false,
  stack: false,
  branch: "none", // reads origin/<base>; nothing it commits is pushed
  base: (ticket) => branchOf(ticket.description), // none: main
  timeLimitMinutes: 30,
  clock: null,
  onBulkParent: false,
  reviewsBatch: false,
  prepare,
  // The QA verdict: a sub-ticket's run ending, or a change to a defect ticket related to one (its
  // priority, its state), brings it here.
  watch: { flag: QA_RELEASE_LABEL, changed: postVerdict },
};

/** A filed QA scope: a sub-ticket titled as one, and not cancelled. */
const isQaScope = (t: { title: string; state: string }) => t.title.startsWith(scopeTitle("")) && t.state !== "cancelled";

/** How far the verdict follows a chain of duplicate marks: each link is a round of asking Linear. */
const MAX_DUPLICATE_HOPS = 5;

/**
 * Once every filed QA scope has finished (its coverage posted, and no qa run queued or working),
 * posts the QA verdict on the qa-plan ticket, unless the last one says the same.
 */
async function postVerdict({ step, parent }: Parameters<Watch["changed"]>[0]): Promise<unknown> {
  const scopes: ScopeState[] = await step.run("gather-coverage", async () => {
    const out: ScopeState[] = [];
    for (const t of (await subTickets(parent.id)).filter(isQaScope)) {
      const coverage = lastRunCoverage(await ticketThreads(t.id));
      const queued = t.labels.includes(taskLabel("qa")) || t.labels.includes(IN_PROGRESS_LABEL);
      out.push({ identifier: t.identifier, title: t.title, url: t.url, finished: coverage !== null && !queued, coverage });
    }
    return out;
  });
  const waiting = scopes.filter((s) => !s.finished).map((s) => s.identifier);
  if (!scopes.length || waiting.length) return { posted: false, waiting };

  // Each defect ticket's priority and state now, and the tickets they're marked duplicates of.
  const rated: RatedTicket[] = await step.run("rate-defects", async () => {
    const out = await ratedTickets(defectTickets(scopes));
    for (let hop = 0; hop < MAX_DUPLICATE_HOPS; hop++) {
      const more = missingTargets(out);
      if (!more.length) break;
      out.push(...(await ratedTickets(more)));
    }
    return out;
  });

  return step.run("post-verdict", async () => {
    const comments = await ticketComments(parent.id);
    const proposals = comments.findLast((c) => hasCommentTag(c.body, PROPOSALS_TAG));
    const text = renderVerdict({ scopes, defects: countDefects(scopes, rated), needsHuman: proposals ? needsHumanOf(commentText(proposals.body)) : [] });
    const last = comments.findLast((c) => hasCommentTag(c.body, VERDICT_TAG));
    if (last && fingerprintOf(commentText(last.body)) === fingerprintOf(text)) return { posted: false, unchanged: true };
    await postComment(parent.id, linearComment(text, null, VERDICT_TAG));
    return { posted: true };
  });
}

async function prepare({ step, runId, ticket, base, timeLimitMinutes }: RunContext): Promise<Prepared> {
  // What steers the plan: verify fixes reads the release changes; find bugs reads its focus, or
  // with none the churn; never the release.
  const mode = modeOf(ticket.description);
  const focus = focusOf(ticket.description);
  const changes: string = await step.run("gather-changes", async (): Promise<string> => {
    if (mode === "verify") {
      const repos: RepoChanges[] = base === RELEASED ? [] : await Promise.all(config.repos.map(async (repo) => ({ repo, changes: await commitsBetween(repo, RELEASED, base, MAX_COMMITS) })));
      return renderReleaseChanges(base, repos);
    }
    if (focus) return "";
    return renderChurn(base, await Promise.all(config.repos.map(async (repo) => ({ repo, changes: await commitsSince(repo, base, CHURN_DAYS, MAX_COMMITS) }))));
  });

  // The same known defects a qa run gets: every open Bug ticket, and those done lately.
  const known = await step.run("gather-known-bugs", async () => knownDefectsOf(await ticketsWithLabelOpenOrDoneSince(BUG_LABEL, doneSince(new Date()))));

  // The open QA scopes other plans of this branch filed: their ground is taken. The runner has no
  // Linear access, so it can't read the other plans itself.
  const covered: CoveredScope[] = await step.run("gather-other-plans", async () => {
    const out: CoveredScope[] = [];
    for (const plan of await ticketsWithLabel(QA_RELEASE_LABEL)) {
      if (plan.id === ticket.id || plan.state !== "open") continue;
      for (const s of await subTickets(plan.id)) {
        if (!isQaScope(s) || s.state !== "open" || (branchOf(s.description) ?? "main") !== base) continue;
        out.push({ identifier: s.identifier, title: s.title, plan: plan.identifier, flows: flowsOf(s.description) });
      }
    }
    return out;
  });

  // For find bugs, what earlier qa runs of this branch walked lately, flow by flow: the plan aims
  // where they didn't reach. A QA scope still taken (in `covered`) or queued again isn't listed.
  const walked: WalkedScope[] = await step.run("gather-walked", async () => {
    if (mode === "verify") return [];
    const since = new Date(Date.now() - WALKED_DAYS * 86_400_000).toISOString();
    const taken = new Set(covered.map((c) => c.identifier));
    const out: WalkedScope[] = [];
    for (const plan of await ticketsWithLabel(QA_RELEASE_LABEL)) {
      if (plan.id === ticket.id) continue;
      for (const s of await subTickets(plan.id)) {
        if (!isQaScope(s) || taken.has(s.identifier) || (branchOf(s.description) ?? "main") !== base) continue;
        if (s.labels.includes(taskLabel("qa")) || s.labels.includes(IN_PROGRESS_LABEL)) continue;
        const last = lastRunCoverageAt(await ticketThreads(s.id));
        if (!last || last.at < since) continue;
        out.push({ identifier: s.identifier, title: s.title, plan: plan.identifier, at: last.at, commits: last.coverage.commits, flows: last.coverage.walked });
      }
    }
    return out;
  });

  // The last proposals, Oscar's replies, and what's filed already.
  const { thread, replied } = await step.run("gather-thread", async () => {
    const comments = await ticketComments(ticket.id);
    return { thread: renderThread(comments, await subTickets(ticket.id)), replied: oscarReplied(comments) };
  });
  const runnerGaps = await step.run("read-runner-gaps", () => skillSection("factory-stack", "Runner gaps"));

  return {
    vars: promptVars({
      thread,
      mode: renderMode(mode, focus, changes),
      knownDefects: renderKnownIndex(known),
      alreadyCovered: renderAlreadyCovered(covered),
      walked: renderWalked(mode, walked),
      runnerGaps,
    }),
    outputs: { proposals: PROPOSALS },
    inputs: { [KNOWN_DEFECTS]: renderKnownDefectsFile(known) },
    followUp: null,
    pass: {
      schema: proposalsJsonSchema(),
      parse: (text, stderr) => parseProposals(text, replied, stderr),
      retryPrompt: proposalsRetryPrompt,
      needs: PROPOSALS,
    },

    conclude: async ({ files, structured, passError, timedOut }: Outcome) => {
      const written = files.proposals!.trim();
      const extracted = !written ? null : passResult(passError, () => parseProposals(structured, replied));
      const proposals = extracted?.ok ? extracted.proposals : null;
      // A run that ran out of time may have left half its proposals: post them, file nothing.
      const status = timedOut ? "timed_out" : proposals ? "succeeded" : "failed";

      let text: string;
      // Once every QA scope is filed, nothing waits on Oscar: the QA verdict follows on its own.
      let next: "human" | "done" = "human";
      if (proposals && !timedOut) {
        // What's filed already, read again: Oscar may have filed or cancelled one meanwhile. A filed
        // QA scope, cancelled or not, is never filed again.
        const filed: Filed = await step.run("read-filed", async () => filedByArea(proposals, await subTickets(ticket.id)));

        // Each one filed already labelled, so its run starts: its description names the QA scopes
        // filed before it by ticket, and the rest by title.
        for (const s of toFile(proposals, filed)) {
          const t = await step.run(`file-scope-${s.number}`, () =>
            createTicket({ title: scopeTitle(s.area), description: scopeDescription(s, proposals, base, mode, filed), labels: [taskLabel("qa")], parentId: ticket.id }),
          );
          filed[s.area.toLowerCase()] = { ...t, cancelled: false };
        }
        // The QA verdict finds the release by its flag.
        if (Object.keys(filed).length) await step.run("flag-release", () => applyLabels(ticket.id, { add: [QA_RELEASE_LABEL], remove: [] }));
        text = renderProposals(proposals, base, mode, filed, written);
        if (!anyProposed(proposals, filed)) next = "done";
      } else {
        const why = !written ? "without writing proposals" : !proposals ? `without readable proposals (${extracted && !extracted.ok ? extracted.error : "none"})` : "";
        const head = timedOut ? `Timed out after ${timeLimitMinutes} minutes${why ? ` ${why}` : ""}. Nothing was filed.` : `Finished ${why}. Nothing was filed.`;
        text = written ? `${head}\n\n+++ Proposals\n\n${written}\n\n+++` : head;
      }

      await step.run("report", () =>
        finish({
          runId,
          ticketId: ticket.id,
          end: { status, next },
          text,
          record: proposals ? {} : { error: !written ? "The agent wrote no proposals." : "No readable proposals." },
          // Only real proposals are tagged: a failure note must not hide the last ones.
          tag: proposals && !timedOut ? PROPOSALS_TAG : undefined,
        }),
      );
      return { status, prUrls: [] };
    },
  };
}
