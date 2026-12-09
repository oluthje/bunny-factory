// adhoc's placeholders in prompt.md: where to write the report and where the known defects are, how
// many there are, and the ticket's thread so far (Oscar's comments, and the last report).
// Pure: no I/O, so it is unit-tested in prompt.test.ts.
import { dated, type TicketComment } from "../../src/comments.ts";
import { artifact } from "../../src/runner-paths.ts";
import { isOscars } from "../explore/findings.ts";
import { KNOWN_DEFECTS } from "../qa/defects.ts";
import { latestReport, reportBlock } from "./report.ts";

/** Where the agent writes its report: what the factory posts on the ticket. */
export const REPORT = artifact("adhoc-report.md");

/** Oscar's comments on the ticket, and the latest report if an adhoc run reported before. */
export function renderThread(comments: readonly TicketComment[]): string {
  const latest = latestReport(comments);
  const mine = comments.filter(isOscars);
  const sections = [
    latest
      ? `## Earlier report\n\nThe last adhoc run on this ticket. Build on it: do what Oscar's comments since then ask, and don't repeat what it already settled unless they ask you to.\n\n${reportBlock(latest)}`
      : null,
    mine.length ? `## Oscar's comments\n\nOldest first. They refine the brief: where one contradicts the description, the comment is newer.\n\n${mine.map((c) => dated(c)).join("\n\n")}` : null,
  ].filter((s): s is string => s !== null);
  return sections.join("\n\n");
}

/** `thread` is `renderThread`'s output; `knownCount` is qa's `renderKnownCount`. */
export function promptVars(args: { thread: string; knownCount: string }): Record<string, string> {
  return { reportPath: REPORT, knownDefectsPath: KNOWN_DEFECTS, ...args };
}
