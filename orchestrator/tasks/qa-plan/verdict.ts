// The QA verdict on a qa-plan ticket, once every filed QA scope has finished: go, go with caveats or
// no-go, by rule from the defects' severities. A defect is a ticket: the ones each QA scope's last
// coverage names (the tickets it filed, the known ones that reproduced), each at its Linear priority
// now, so Oscar regrades by changing it. A Canceled ticket doesn't count; one marked a duplicate
// counts once with what it duplicates, at the graver severity. It reads the coverage qa posts
// (tasks/qa/report.ts) and the proposals' Needs a human. Pure: no I/O, so it is unit-tested in
// verdict.test.ts.
import { createHash } from "node:crypto";
import type { RatedTicket, ThreadedComment } from "../../src/linear.ts";
import { commentText, hasCommentTag, isFactoryComment } from "../../src/logic.ts";
import { graver, type Severity, SEVERITIES, severityOf } from "../qa/defects.ts";
import { COVERAGE_TAG, type Coverage, parseCoverage } from "../qa/report.ts";

/** The tag on the QA verdict's marker line: the last one is compared before posting another. */
export const VERDICT_TAG = "qa verdict";

export type Verdict = "go" | "go with caveats" | "no-go";

/** A defect the QA verdict counts: a ticket, at its severity, with the QA scopes that hit it. */
export type Counted = { identifier: string; url: string; title: string; severity: Severity; scopes: string[] };

/** A filed QA scope, as the QA verdict sees it. */
export type ScopeState = { identifier: string; title: string; url: string; finished: boolean; coverage: Coverage | null };

/**
 * The coverage of the ticket's last run, or null when that run posted none (it failed, or is still
 * going) or none has run. Every run ends with one top-level report naming its run; a qa run's is its
 * coverage, so a later run that failed hides an earlier coverage.
 */
export function lastRunCoverage(comments: readonly ThreadedComment[]): Coverage | null {
  return lastRunCoverageAt(comments)?.coverage ?? null;
}

/** `lastRunCoverage`, with when it was posted. */
export function lastRunCoverageAt(comments: readonly ThreadedComment[]): { coverage: Coverage; at: string } | null {
  const report = comments.filter((c) => c.parentId === null && isRunReport(c.body)).at(-1);
  const coverage = report && hasCommentTag(report.body, COVERAGE_TAG) ? parseCoverage(commentText(report.body)) : null;
  return coverage ? { coverage, at: report!.createdAt } : null;
}

/**
 * A run's own report: a factory comment naming its run. Before defects were tickets, a run also
 * posted one comment per defect, tagged `qa defect`, before its coverage: never after it, so the
 * last report is still the coverage.
 */
const isRunReport = (body: string) => isFactoryComment(body) && body.split("\n", 1)[0]!.includes(" · run `");

/** Every ticket the QA scopes' coverages name, each once: what to ask Linear for. */
export const defectTickets = (scopes: readonly ScopeState[]): string[] => [...new Set(scopes.flatMap((s) => s.coverage?.defects.map((d) => d.identifier) ?? []))];

/** The tickets the rated ones are marked duplicates of that aren't rated yet: what to ask Linear for next. */
export function missingTargets(rated: readonly RatedTicket[]): string[] {
  const have = new Set(rated.map((r) => r.identifier));
  return [...new Set(rated.flatMap((r) => (r.duplicateOf && !have.has(r.duplicateOf) ? [r.duplicateOf] : [])))];
}

/**
 * Each defect once. A ticket marked a duplicate joins what it duplicates (to the end of the chain; a
 * loop ends at its smallest identifier), at the gravest severity among them. A group whose end is
 * Canceled without being a duplicate doesn't count, nor does a ticket Linear doesn't know.
 */
export function countDefects(scopes: readonly ScopeState[], rated: readonly RatedTicket[]): Counted[] {
  const byId = new Map(rated.map((r) => [r.identifier, r]));
  const root = (r: RatedTicket): RatedTicket => {
    const seen: RatedTicket[] = [];
    let at: RatedTicket | undefined = r;
    while (at && !seen.includes(at)) {
      seen.push(at);
      at = at.duplicateOf ? byId.get(at.duplicateOf) : undefined;
    }
    if (!at) return seen.at(-1)!;
    const loop = seen.slice(seen.indexOf(at));
    return loop.reduce((min, x) => (x.identifier < min.identifier ? x : min));
  };
  const groups = new Map<string, Counted>();
  for (const s of scopes) {
    for (const d of s.coverage?.defects ?? []) {
      const t = byId.get(d.identifier);
      if (!t) continue;
      const r = root(t);
      if (r.state === "cancelled" && r.duplicateOf === null) continue;
      const g = groups.get(r.identifier);
      const severity = graver(g?.severity ?? severityOf(r.priority), severityOf(t.priority));
      groups.set(r.identifier, { identifier: r.identifier, url: r.url, title: r.title, severity, scopes: [...new Set([...(g?.scopes ?? []), s.identifier])] });
    }
  }
  return [...groups.values()];
}

/** The rule: no-go on any Blocker, go with caveats on any High, otherwise go. */
export function verdictOf(defects: readonly Counted[]): Verdict {
  if (defects.some((d) => d.severity === "Blocker")) return "no-go";
  if (defects.some((d) => d.severity === "High")) return "go with caveats";
  return "go";
}

/** The fingerprint line that ends a QA verdict: a short hash of the rest, which Linear may reformat. */
const FINGERPRINT = /^_Fingerprint `([0-9a-f]{12})`_$/m;

/** The fingerprint of a posted QA verdict's text, or null. */
export const fingerprintOf = (text: string): string | null => FINGERPRINT.exec(text)?.[1] ?? null;

/** The QA verdict's text. Only called once every QA scope has finished, so each has its coverage. */
export function renderVerdict(args: { scopes: readonly ScopeState[]; defects: readonly Counted[]; needsHuman: readonly string[] }): string {
  const { scopes, defects, needsHuman } = args;
  const verdict = verdictOf(defects);
  const branch = scopes.find((s) => s.coverage)?.coverage!.branch ?? "unknown";
  const tally = SEVERITIES.map((s) => `${defects.filter((d) => d.severity === s).length} ${s}`).join(", ");

  const bySeverity = (scope: string, s: Severity) => defects.filter((d) => d.scopes.includes(scope) && d.severity === s).length;
  const table = [
    "| QA scope | Passed | Blocker | High | Medium | Low | Blocked | Not reached |",
    "|---|---|---|---|---|---|---|---|",
    ...scopes.map((s) => {
      const c = s.coverage!;
      return `| [${s.identifier}](${s.url}) ${s.title} | ${c.passed}/${c.flows} | ${SEVERITIES.map((sev) => bySeverity(s.identifier, sev)).join(" | ")} | ${c.blocked} | ${c.notReached} |`;
    }),
  ].join("\n");

  const grave = defects.filter((d) => d.severity === "Blocker" || d.severity === "High");
  const commits = [...new Set(scopes.map((s) => s.coverage!.commits))];
  const human = [
    ...needsHuman,
    ...scopes.flatMap((s) => [
      ...(s.coverage!.uiGap ? [`${s.identifier}: UI not covered, ${s.coverage!.uiGap}`] : []),
      ...s.coverage!.blockedFlows.map((b) => `${b.flow} (${s.identifier}): blocked, ${b.gap}`),
    ]),
  ];

  const body = [
    `**QA verdict: ${verdict}** · \`${branch}\``,
    `${tally}: each defect ticket once, at its priority now. A Canceled ticket doesn't count; a duplicate counts with what it duplicates.`,
    table,
    ...(grave.length ? [`**Blockers and Highs**\n\n${grave.map((d) => `- **${d.severity}** [${d.identifier}](${d.url}) ${d.title}`).join("\n")}`] : []),
    commits.length === 1
      ? `**Commits tested:** ${commits[0]}`
      : `**Commits tested**\n\n${scopes.map((s) => `- ${s.identifier}: ${s.coverage!.commits}`).join("\n")}`,
    `**Needs a human**\n\n${human.length ? human.map((h) => `- ${h}`).join("\n") : "None."}`,
  ].join("\n\n");
  // Posted again only when this changes: a priority, a ticket cancelled or marked a duplicate, a QA scope run again.
  return `${body}\n\n_Fingerprint \`${createHash("sha256").update(body).digest("hex").slice(0, 12)}\`_`;
}
