// Defects as Linear holds them: each one a ticket labelled Bug, its severity the ticket's priority.
// A qa run files each new defect as one, and matches what it finds against the known defects: every
// open Bug ticket in the team, and those completed lately, which a match turns into a regression. The
// known defects go to the runner as a file (too many for the prompt). qa's prompt says only how many
// there are: a run greps the file. qa-plan's carries an index, one line each, and the QA verdict
// reads severities back through `severityOf`.
// Pure: no I/O, so it is unit-tested in defects.test.ts.
import type { BugTicket, Priority } from "../../src/linear.ts";
import { RUN_DIR } from "../../src/runner-paths.ts";

/** The label on the team's bug tickets (Linear's Type group): every defect a qa run files has it. */
export const BUG_LABEL = "Bug";

/** How far back a completed Bug ticket is still a known defect: a match to one is a regression. */
export const DONE_WINDOW_DAYS = 60;

/** Where the known defects go on the runner: the prompt carries only their count, or their index. */
export const KNOWN_DEFECTS = `${RUN_DIR}/known-defects.md`;

/** The most of a known defect's description the file carries: past it, the ticket's link says where the rest is. */
export const MAX_DESCRIPTION_CHARS = 4000;

export const SEVERITIES = ["Blocker", "High", "Medium", "Low"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** The graver of two severities. */
export const graver = (a: Severity, b: Severity): Severity => (SEVERITIES.indexOf(a) <= SEVERITIES.indexOf(b) ? a : b);

/** A defect ticket's priority: Blocker is Urgent, the rest by name. */
export const PRIORITY_OF: Record<Severity, Priority> = { Blocker: 1, High: 2, Medium: 3, Low: 4 };

/** A ticket's severity, read from its priority now: Oscar regrades by changing it. No priority counts as Low. */
export function severityOf(priority: Priority): Severity {
  return priority === 1 ? "Blocker" : priority === 2 ? "High" : priority === 3 ? "Medium" : "Low";
}

/** A defect the run matches its failures against, by its ticket. */
export type KnownDefect = {
  /** The ticket's identifier, `REC-201`: how the run refers to it. */
  ref: string;
  ticketId: string;
  url: string;
  title: string;
  /** Completed: a match is a regression, filed as a new ticket. Otherwise open. */
  done: boolean;
  /** What the file shows: the ticket's description, as written. */
  text: string;
};

/** The Bug tickets as known defects: a cancelled one, a duplicate say, isn't one. */
export function knownDefectsOf(bugs: readonly BugTicket[]): KnownDefect[] {
  return bugs
    .filter((b) => b.state !== "cancelled")
    .map((b) => ({ ref: b.identifier, ticketId: b.id, url: b.url, title: b.title, done: b.state === "done", text: b.description.trim() || "(no description)" }));
}

/** The ISO date `DONE_WINDOW_DAYS` before `now`: completed after it, a Bug ticket is still known. */
export const doneSince = (now: Date): string => new Date(now.getTime() - DONE_WINDOW_DAYS * 86_400_000).toISOString();

const stateWord = (k: KnownDefect) => (k.done ? "done" : "open");
const attr = (s: string) => s.replaceAll('"', "'").replaceAll("\n", " ");

/** The known defects file: each one's whole description, under its reference, open ones first. */
export function renderKnownDefectsFile(known: readonly KnownDefect[]): string {
  if (!known.length) return "None.\n";
  const ordered = [...known.filter((k) => !k.done), ...known.filter((k) => k.done)];
  return `${ordered
    .map((k) => {
      const text = k.text.length > MAX_DESCRIPTION_CHARS ? `${k.text.slice(0, MAX_DESCRIPTION_CHARS)}\n… (cut: the rest is on ${k.url})` : k.text;
      return `<known-defect ref="${k.ref}" state="${stateWord(k)}" title="${attr(k.title)}">\n${text}\n</known-defect>`;
    })
    .join("\n\n")}\n`;
}

/** How many known defects there are, open and done: what qa's prompt says of them. */
export function renderKnownCount(known: readonly KnownDefect[]): string {
  if (!known.length) return "None.";
  return `${known.filter((k) => !k.done).length} open, ${known.filter((k) => k.done).length} done in the last ${DONE_WINDOW_DAYS} days.`;
}

/**
 * The index qa-plan's prompt carries: one line per known defect, open ones first, then the done ones.
 * A qa run greps the file instead: the index alone is 30k tokens, read again on each of its hundreds of turns.
 */
export function renderKnownIndex(known: readonly KnownDefect[]): string {
  if (!known.length) return "None.";
  const line = (k: KnownDefect) => `- ${k.ref} · ${stateWord(k)} · ${k.title.replaceAll("\n", " ")}`;
  const open = known.filter((k) => !k.done);
  const done = known.filter((k) => k.done);
  return [
    renderKnownCount(known),
    ...(open.length ? ["", "**Open**", ...open.map(line)] : []),
    ...(done.length ? ["", "**Done**", ...done.map(line)] : []),
  ].join("\n");
}
