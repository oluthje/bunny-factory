// qa-plan's placeholders in prompt.md: where to write the proposals, how big a QA scope may be (from
// tasks/qa/scope.ts, qa's contract), what prepare gathered (the release changes, the known defects'
// index and where their file is, the runner gaps, the QA scopes other plans of the branch filed, and
// for find bugs what earlier qa runs of the branch walked and how each flow came out), and
// the ticket's thread so far: the last proposals, Oscar's replies to them and the QA scopes already
// filed. Pure: no I/O, so it is unit-tested in prompt.test.ts.
import { dated, type TicketComment } from "../../src/comments.ts";
import { commentText } from "../../src/logic.ts";
import { artifact } from "../../src/runner-paths.ts";
import { KNOWN_DEFECTS } from "../qa/defects.ts";
import { CHURN_DAYS } from "../qa/release.ts";
import type { WalkedFlow } from "../qa/report.ts";
import { FLOW_MINUTES, QA_TIME_LIMIT_MINUTES, SCOPE_BUDGET_MINUTES } from "../qa/scope.ts";
import { MODE_WORDS, type QaMode } from "../qa/scope.ts";
import { latestProposals } from "./proposals.ts";

/** Where the agent writes its proposals: the run's own record, and what the structured pass reads. */
export const PROPOSALS = artifact("qa-proposals.md");

/** The last proposals and Oscar's replies to them, and the QA scopes filed so far. */
export function renderThread(comments: readonly TicketComment[], filed: readonly { identifier: string; title: string; state: string }[]): string {
  const latest = latestProposals(comments);
  if (!latest) return "## Earlier proposals\n\nNone: this is the first run. Propose, and accept nothing.";
  const sections = [
    `## Earlier proposals\n\nThe last proposals. Revise them as Oscar's replies ask: keep each QA scope's number, mark accepted every one he accepted, leave out every one he dropped, and leave the ones he didn't mention as proposals.\n\n<proposals date="${latest.proposals.createdAt.slice(0, 10)}">\n${commentText(latest.proposals.body)}\n</proposals>`,
    `## Oscar's replies\n\nOldest first, every one since the first proposals: what he accepted in an earlier round still holds.\n\n${latest.replies.length ? latest.replies.map((c) => dated(c)).join("\n\n") : "None yet."}`,
    `## Filed QA scopes\n\nFiled as sub-tickets, cancelled ones too: each lives on its ticket now, and is never filed again. Keep each in the proposals unchanged, under the same number and area; a change Oscar asks of one is his to make on its ticket.\n\n${filed.length ? filed.map((f) => `- ${f.identifier}: ${f.title}${f.state === "cancelled" ? " (cancelled)" : ""}`).join("\n") : "None yet."}`,
  ];
  return sections.join("\n\n");
}

/** A QA scope another qa-plan ticket filed on the same branch, with its flows. */
export type CoveredScope = { identifier: string; title: string; plan: string; flows: readonly string[] };

/** The QA scopes other plans of the branch filed and that are still open: their ground is taken. */
export function renderAlreadyCovered(scopes: readonly CoveredScope[]): string {
  if (!scopes.length) return "None: no other plan of this branch has an open QA scope.";
  return scopes
    .map((s) => [`- ${s.identifier} ${s.title} (planned in ${s.plan})`, ...s.flows.map((f, i) => `  ${i + 1}. ${f}`)].join("\n"))
    .join("\n");
}

/** How far back a finished qa run's flows still count as walked: the churn's window, so code that changed since shows in it. */
export const WALKED_DAYS = CHURN_DAYS;

/** A QA scope of the branch whose last qa run finished lately, with each flow's result. */
export type WalkedScope = { identifier: string; title: string; plan: string; at: string; commits: string; flows: readonly WalkedFlow[] };

const RESULT_WORDS: Record<WalkedFlow["result"], string> = { passed: "passed", defect: "hit", blocked: "blocked", "not-reached": "not reached" };

/**
 * What earlier qa runs of the branch walked, a line per flow with its result. Only find bugs reads
 * it: verify fixes walks each fix whatever ran before.
 */
export function renderWalked(mode: QaMode, scopes: readonly WalkedScope[]): string {
  if (mode === "verify") return "Not used: verify fixes walks each fix whatever ran before.";
  if (!scopes.length) return `None: no qa run of this branch finished in the last ${WALKED_DAYS} days.`;
  return scopes
    .map((s) =>
      [
        `- ${s.identifier} ${s.title} (planned in ${s.plan}, walked ${s.at.slice(0, 10)} on ${s.commits})`,
        ...s.flows.map((f, i) => `  ${i + 1}. ${RESULT_WORDS[f.result]}${f.ticket ? ` ${f.ticket}` : ""}: ${f.flow}`),
      ].join("\n"),
    )
    .join("\n");
}

export function promptVars(args: { thread: string; mode: string; knownDefects: string; alreadyCovered: string; walked: string; runnerGaps: string }): Record<string, string> {
  return {
    proposalsPath: PROPOSALS,
    knownDefectsPath: KNOWN_DEFECTS,
    qaTimeLimit: String(QA_TIME_LIMIT_MINUTES),
    uiMinutes: String(FLOW_MINUTES.UI),
    apiMinutes: String(FLOW_MINUTES.API),
    scopeBudget: String(SCOPE_BUDGET_MINUTES),
    maxUiFlows: String(Math.floor(SCOPE_BUDGET_MINUTES / FLOW_MINUTES.UI)),
    walkedDays: String(WALKED_DAYS),
    ...args,
  };
}

/** The hunt: what every find-bugs flow checks, and where such checks break. */
const HUNT = `Every flow checks a rule the product must obey, such as "the invoice, the credit note and the payment agree with each other and with hand arithmetic", under the conditions where such rules break: period edges and calendar dates, rounding and currencies, retries and double submits, a job or sync failing halfway, steps done in an unusual order, another account's ids.

Known defects are never a flow: an open one is already reported, and walking its steps again tells Oscar nothing new. Read them for where an area breaks, and aim flows at what's near it and untested: the same code on other inputs, other dates, other currencies, other orders of steps.`;

/**
 * The mode section: what the plan is for, and what steers it. `changes` is the release changes for
 * verify fixes, the churn for find bugs with no focus, and unused for find bugs with a focus.
 */
export function renderMode(mode: QaMode, focus: string | null, changes: string): string {
  const head = `## Mode: ${MODE_WORDS[mode]}`;
  if (mode === "verify")
    return `${head}

This plan checks that the fixes shipping in this branch hold. It doesn't hunt for new bugs: a find-bugs plan does that.

- Every **done** known defect that a release change below fixes gets a flow citing it: its own steps, then the nearby cases the same fix should cover (other inputs, dates, currencies, orders of steps).
- A release change that fixes no ticket gets a flow checking it does what its PR says.
- **Open** known defects get no flow. An area no release change touches gets no QA scope.
- Under each QA scope's **Release changes in this area**, list the changes its flows verify.

### Release changes

What this branch adds to production.

${changes}`;
  const steer = focus
    ? `The focus above picks the areas. What the last release changed doesn't matter here: plan each focus area whole, from its code and its product flows. Under each QA scope's **Release changes in this area**, write None.`
    : `No focus was given, so churn picks the areas: code that changed a lot lately is likeliest to break. Plan QA scopes for the areas the commits below touch most, deepest first, and list those commits under each QA scope's **Release changes in this area**.

### Recent changes

${changes}`;
  return `${head}

This plan hunts for bugs no ticket describes yet. ${steer}

${HUNT}`;
}
