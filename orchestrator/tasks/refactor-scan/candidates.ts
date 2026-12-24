// The refactor-scan task's machine-readable parts: the findings its structured pass returns, each
// scored, which of them become candidates with a ticket (the selection: bar, dedupe against earlier
// candidates, cap), what each ticket says, the list of earlier candidates its prompt carries, and
// its report on the scan's ticket. Pure: no I/O, so it is unit-tested in candidates.test.ts.
import { z } from "zod/v4";
import { quote } from "../../src/comments.ts";
import { plural } from "../../src/logic.ts";
import { parseStructuredOutput, structuredRetryPrompt, toCliJsonSchema } from "../../src/structured.ts";

/** The most candidates one scan files tickets for: a throttle on what is built, or asked of Oscar, at once. */
export const CANDIDATE_CAP = 3;

/** The lowest score that gets a ticket: friction removed must beat blast radius by this much. */
export const BAR = 2;

const rating = (what: string) => z.number().int().min(1).max(5).describe(what);

const findingSchema = z.strictObject({
  title: z.string().min(1).describe("The finding's `## ` heading in the findings file, without the `## `."),
  summary: z.string().min(1).describe("One sentence: the smell, and what the refactor buys."),
  friction: rating("Its **Friction removed:** number, 1 to 5."),
  blastRadius: rating("Its **Blast radius:** number, 1 to 5."),
  alreadyProposed: z
    .string()
    .nullable()
    .describe("The ticket (`REC-123`) of the earlier candidate that already proposed this refactor, from the prompt's list. Null when it is new."),
  card: z
    .string()
    .describe(
      "Its report card: its whole section from the findings file, copied word for word, without the `## ` heading line. May be empty when it was already proposed, or when friction less blast radius is under the bar the prompt names.",
    ),
});

export const scanResultSchema = z
  .strictObject({ findings: z.array(findingSchema).describe("Every finding in the findings file, in its order.") })
  .describe("The refactor-scan run's findings, as written in its findings file.");

export type Finding = z.infer<typeof findingSchema>;

/** A candidate proposed before, as a later scan needs to know it. */
export type Earlier = {
  identifier: string;
  title: string;
  state: "open" | "done" | "cancelled";
  /** Oscar's last comment on a ticket he cancelled: why he turned it down. */
  rejection: string | null;
};

/** Friction removed against blast radius: what the selection ranks by, and holds to the bar. */
export function score(f: Pick<Finding, "friction" | "blastRadius">): number {
  return f.friction - f.blastRadius;
}

/** The JSON Schema handed to `claude --json-schema`. */
export const scanResultJsonSchema = (): string => toCliJsonSchema(scanResultSchema);

/**
 * The findings from the pass's `claude --output-format json` result, validated again here.
 * `earlier` are the candidates the run was given: a finding may name only one of those as proposed.
 */
export function parseScanResult(
  resultJson: string,
  earlier: readonly Pick<Earlier, "identifier">[],
  stderr = "",
): { ok: true; findings: Finding[] } | { ok: false; error: string } {
  const parsed = parseStructuredOutput(resultJson, scanResultSchema, { pass: "The findings pass", noun: "findings" }, stderr);
  if (!parsed.ok) return parsed;
  const { findings } = parsed.value;
  const known = new Set(earlier.map((e) => e.identifier));
  const problems = [
    ...findings.filter((f) => f.alreadyProposed !== null && !known.has(f.alreadyProposed)).map((f) => `"${f.title}" names ${f.alreadyProposed}, which is not an earlier candidate`),
    ...findings.filter((f) => f.alreadyProposed === null && score(f) >= BAR && !f.card.trim()).map((f) => `no card for "${f.title}", which clears the bar`),
  ];
  if (problems.length) return { ok: false, error: `The findings pass's findings are invalid: ${problems.join("; ")}.` };
  return { ok: true, findings };
}

export function findingsRetryPrompt(error: string): string {
  return structuredRetryPrompt(error, "Answer again with every finding in your findings file, in the same structure.");
}

/** A title as the dedupe compares it: without the ticket prefix, case, punctuation or spacing. */
function titleKey(title: string): string {
  return title
    .replace(/^Refactor: /, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** What the selection does with one finding. */
export type Fate = { kind: "file" } | { kind: "proposed"; by: string } | { kind: "under-bar" } | { kind: "over-cap" };
export type Decision = { finding: Finding; score: number; fate: Fate };

/** Strongest first: by score, then by friction removed, then in the scan's order. */
function ranked(decisions: readonly Decision[]): Decision[] {
  return [...decisions].sort((a, b) => b.score - a.score || b.finding.friction - a.finding.friction);
}

/**
 * The selection: every finding with its fate, in the scan's order. A finding gets a ticket when no
 * earlier candidate proposed it (the run said so, or its title matches one's, or an earlier finding
 * of this scan's), its score clears the bar, and it is among the strongest up to the cap.
 */
export function decide(findings: readonly Finding[], earlier: readonly Earlier[]): Decision[] {
  const proposedBy = new Map(earlier.map((e) => [titleKey(e.title), e.identifier]));
  const seen = new Set<string>();
  const decisions = findings.map((finding): Decision => {
    const key = titleKey(finding.title);
    const by = finding.alreadyProposed ?? proposedBy.get(key) ?? (seen.has(key) ? "this scan" : null);
    seen.add(key);
    const s = score(finding);
    return { finding, score: s, fate: by ? { kind: "proposed", by } : s < BAR ? { kind: "under-bar" } : { kind: "file" } };
  });
  for (const d of ranked(decisions.filter((d) => d.fate.kind === "file")).slice(CANDIDATE_CAP)) d.fate = { kind: "over-cap" };
  return decisions;
}

/** The findings that get a ticket, strongest first: the order their tickets are filed in. */
export function filing(decisions: readonly Decision[]): Finding[] {
  return ranked(decisions.filter((d) => d.fate.kind === "file")).map((d) => d.finding);
}

/** The structured pass's findings plus the earlier candidates give the tickets to file. */
export function toFile(findings: readonly Finding[], earlier: readonly Earlier[]): Finding[] {
  return filing(decide(findings, earlier));
}

/**
 * The task a candidate's ticket is queued for: with auto-refactor on, implement builds it; off,
 * explore puts its questions to Oscar on the ticket, and nothing is built until he says so.
 */
export function candidateTask(auto: boolean): "implement" | "explore" {
  return auto ? "implement" : "explore";
}

/**
 * A candidate's ticket: its report card as the description, what done means, since the card is the
 * spec implement builds and review checks, and where it came from.
 */
export function candidateTicket(f: Finding, scan: { identifier: string; url: string }, auto: boolean): { title: string; description: string } {
  return {
    title: `Refactor: ${f.title}`,
    description:
      `${f.card.trim()}\n\n### Done when\n\n` +
      "The Fix is in place, the smells above are gone, and nothing behaves differently. A Deepening follow-up is context, not part of this ticket.\n\n" +
      `---\n\nA candidate from the refactor scan [${scan.identifier}](${scan.url}), ` +
      `scored ${score(f)} (friction removed ${f.friction}, blast radius ${f.blastRadius}).` +
      (auto ? "" : " Nobody asked for this refactor: whether it's built, and how, is Oscar's call on this ticket."),
  };
}

/** The earlier candidates for the prompt, oldest first. */
export function renderEarlier(earlier: readonly Earlier[]): string {
  if (earlier.length === 0) return "None: this is the first scan.";
  return earlier
    .map((e) => {
      const fate = e.state === "cancelled" ? "turned down by Oscar" : e.state === "done" ? "done" : "open";
      const lines = [`- **${e.title.replace(/^Refactor: /, "")}** (${e.identifier}, ${fate})`];
      if (e.rejection) lines.push(`  Oscar's reason:\n${quote(e.rejection).replace(/^/gm, "  ")}`);
      return lines.join("\n");
    })
    .join("\n");
}

type Filed = { identifier: string; url: string };

/**
 * The run's Linear report on the scan's ticket: what it found, each finding's score and fate with
 * the tickets filed (`filed`, in `filing`'s order) and what they're queued for, the HTML report when it was uploaded, then
 * every finding folded.
 */
export function scanReport(r: { decisions: readonly Decision[]; filed: readonly Filed[]; auto: boolean; reportUrl: string | null; markdown: string }): string {
  const order = filing(r.decisions);
  const count = plural(r.decisions.length, "finding");
  const queued = r.auto ? "queued for `implement`" : "queued for `explore`, which asks Oscar on the ticket";
  const head = r.filed.length === 0 ? `Scanned: ${count}. No ticket filed.` : `Scanned: ${count}. Filed ${r.filed.length}, each ${queued}.`;
  const list = r.decisions.map(({ finding: f, score: s, fate }) => {
    const ticket = fate.kind === "file" ? r.filed[order.indexOf(f)] : undefined;
    const note = ticket
      ? ` → [${ticket.identifier}](${ticket.url})`
      : fate.kind === "proposed"
        ? ` (proposed before in ${fate.by}: no ticket)`
        : fate.kind === "under-bar"
          ? ` (under the bar of ${BAR}: no ticket)`
          : fate.kind === "over-cap"
            ? ` (over the cap of ${CANDIDATE_CAP}: no ticket)`
            : "";
    return `- **${s}** (${f.friction} − ${f.blastRadius}) · ${f.title}${note}: ${f.summary}`;
  });
  return [
    head,
    list.join("\n") || null,
    r.reportUrl ? `[📄 The report (HTML): every hotspot with its smells, before and after](${r.reportUrl})` : null,
    `+++ All findings\n\n${r.markdown.trim()}\n\n+++`,
  ]
    .filter((s): s is string => s !== null)
    .join("\n\n");
}
