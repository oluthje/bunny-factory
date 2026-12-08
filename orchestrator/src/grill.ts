// A grill's runtime, decided: what a cold start took, how many runs a warm grill leaves room for,
// and what the session and Oscar are told. Pure: no I/O, and the clock is passed in.
// grill-runtime.ts does the I/O around it: the runner (sandbox.ts), the session on it
// (grill-session.ts), Slack (slack.ts, with grill-stream.ts deciding how a reply streams) and the
// grills table (db/).
//
// A grill is not a run (docs/glossary.md): it has no task and no Inngest function, and its runner
// outlives every message. The states a grill moves through, and the queue, are in
// grill-lifecycle.ts.
import { SETTLING } from "./grill-decision.ts";
import { IDLE_MINUTES, inQueueOrder, type GrillState } from "./grill-lifecycle.ts";
import { GRILLING } from "./grill-rounds.ts";

/** Daytona archives a grill's runner this long after it stopped, which frees its disk quota. */
export const ARCHIVE_MINUTES = 24 * 60;
/** The port the agent server listens on, on the runner (runner-files/grill-server/server.mjs). */
export const GRILL_PORT = 8787;

/** One start of a grill's runner, in seconds from the moment the orchestrator asked for it. */
export type ColdStart = {
  /** Daytona creating the runner, or starting the stopped one. */
  runnerSeconds: number;
  /** Uploading the agent server and installing its packages: a runner's first start only, else 0. */
  setUpSeconds: number;
  /** The agent server's process starting and answering. */
  serverSeconds: number;
  /** All of it: runner start to server ready. */
  readySeconds: number;
};

const seconds = (ms: number) => Math.round(ms / 100) / 10;

/** A start's phases, from the orchestrator's clock (ms) at each point. */
export function coldStart({ requestedAt, runnerAt, setUpAt, serverAt }: { requestedAt: number; runnerAt: number; setUpAt: number; serverAt: number }): ColdStart {
  return {
    runnerSeconds: seconds(runnerAt - requestedAt),
    setUpSeconds: seconds(setUpAt - runnerAt),
    serverSeconds: seconds(serverAt - setUpAt),
    readySeconds: seconds(serverAt - requestedAt),
  };
}

/**
 * Runner start to stack ready, in seconds. The server times its stack's boot on its own clock
 * (`bootMs`, from the server's start), and had been up `uptimeMs` when it first answered,
 * `readySeconds` in: so no two machines' clocks are compared.
 */
coldStart.stackSeconds = ({ readySeconds, uptimeMs, bootMs }: { readySeconds: number; uptimeMs: number; bootMs: number }): number =>
  seconds(readySeconds * 1000 - uptimeMs + bootMs);

/**
 * How many more runs pick-up-tickets may start: a warm grill's runner counts against the cap on
 * runs in flight. A grill never waits for a slot itself, so it may take the count one over.
 */
export function runSlots({ maxRuns, runsInFlight, warmGrills }: { maxRuns: number; runsInFlight: number; warmGrills: number }): number {
  return Math.max(0, maxRuns - runsInFlight - warmGrills);
}

/** The status under the thread while the session works: thinking, or the tool it started. */
export const statusFor = (tool: string | null): string => (tool ? `is working (${tool})…` : "is thinking…");

/**
 * The skills a grill's runner gets (grill-runtime.ts uploads them), each named in the system prompt
 * below: the reference for the stack on the runner, `grill-visual` with the `grilling` skill it
 * calls, and the approve sequence's `to-spec` and `to-tickets` (grill-decision.ts). All but the
 * first are read-only copies (runner-files/README.md).
 */
export const GRILL_SKILLS = ["factory-stack", "grill-visual", "grilling", "to-spec", "to-tickets"];

export type GrillTicket = { identifier: string; title: string; url: string; description: string };

/** Slack takes 12,000 characters of markdown in one message: the report card gets most of them. */
const REPORT_CARD_MAX = 10_000;

/**
 * The message that opens a grill's thread in Oscar's DM with the bot, in markdown: the ticket, then
 * its report card (the candidate ticket's description), cut when Slack wouldn't take it whole.
 */
export function openingMessage(ticket: GrillTicket): string {
  const card = ticket.description.trim();
  const shown = card.length > REPORT_CARD_MAX ? `${card.slice(0, REPORT_CARD_MAX).trimEnd()}…\n\n_The rest is on the ticket._` : card;
  return [`**Grill:** [${ticket.identifier}](${ticket.url}) ${ticket.title}`, ...(shown ? [shown] : []), `_Reply in this thread to talk about it. "skip" sends it to the back of the queue._`].join("\n\n");
}

/** What a grill's thread is told when the grill, skipped earlier, is up again. */
export const BACK = "_This grill is up again. Reply here to go on._";

/**
 * What the session is told on top of Claude Code's own system prompt: who it's talking to, the
 * ticket, and what it may touch. `linear` says whether the runner holds a Linear API key.
 */
export function grillSystemPrompt({ ticket, linear }: { ticket: GrillTicket; linear: boolean }): string {
  const linearAccess = linear
    ? `- **Linear.** \`$LINEAR_API_KEY\` is set: call Linear's GraphQL API with curl (\`-H "Authorization: $LINEAR_API_KEY"\`, https://api.linear.app/graphql). You may read anything, and change only ${ticket.identifier} and its sub-tickets: their descriptions, comments, labels, state, and new sub-tickets under ${ticket.identifier}. Never change any other ticket, even when asked.`
    : `- **Linear.** This runner has no access to Linear: the ticket below is all you have of it. Say so when asked to read or change a ticket.`;
  return `# Grill

You are the Bunny factory's bot, in a grill: a conversation with Oscar about one ticket, held in a Slack thread. Each message you get is one he wrote in the thread, and your reply streams back into it as you write. Talk as you would in Claude Code, and keep replies short enough to read in Slack: plain markdown, no tables, no headings.

## Where you are

- **The runner.** You are on a factory runner, in \`~/bunny\`, with every Bunny repo checked out at a recent \`main\`. Read whatever helps. It has no GitHub credential, so you can't push, open a PR or fetch: don't try, and don't commit. Oscar gets code changes made by approving work for the factory, not from this conversation.
- **The running app.** The Bunny stack boots on this runner after you start. Call the \`factory-stack\` skill before you use it: it has the URLs, the login and \`bunny-stack\`'s commands. A message that arrives while the stack boots, or after it failed, opens with a \`<runner-note>\` saying so, which the runner wrote, not Oscar. Follow it and don't quote it.
${linearAccess}
- **Stops.** The runner is stopped after ${IDLE_MINUTES} minutes with no message, and started again by the next one. The conversation and the files survive that; running processes don't.

${GRILLING}

${SETTLING}

## The ticket

${ticket.identifier}: ${ticket.title}
${ticket.url}

<ticket-description>
${ticket.description.trim() || "(no description)"}
</ticket-description>
`;
}

/** The Daytona name of a grill's runner. */
export function grillRunnerName(identifier: string, grillId: string): string {
  return `oscar-factory-grill-${identifier}-${grillId.slice(0, 8)}`.toLowerCase();
}

/** What `fac grill` prints: the open grills, the active one first and then the queue, and the last starts with what each took (times in UTC). */
export function renderGrills({
  grills,
  starts,
  now,
}: {
  grills: readonly { ticketIdentifier: string; state: GrillState; queuedAt: string; lastActiveAt: string }[];
  starts: readonly ({ ticketIdentifier: string; kind: "create" | "start"; startedAt: string; snapshot: string | null; stackSeconds: number | null } & ColdStart)[];
  now: Date;
}): string {
  const open = inQueueOrder(grills).map((g) => `  ${g.ticketIdentifier}  ${g.state}${g.state === "queued" ? "" : `  last message ${Math.floor((now.getTime() - Date.parse(g.lastActiveAt)) / 60_000)}m ago`}`);
  const started = starts.map(
    (s) =>
      `  ${s.startedAt.slice(0, 16).replace("T", " ")}  ${s.ticketIdentifier}  ${s.kind.padEnd(6)}  ` +
      `server ready ${s.readySeconds} (runner ${s.runnerSeconds}, set-up ${s.setUpSeconds}, server ${s.serverSeconds})  ` +
      `${s.stackSeconds === null ? "stack not ready yet" : `stack ready ${s.stackSeconds}`}  ${s.snapshot ?? ""}`.trimEnd(),
  );
  return ["Grills", ...(open.length ? open : ["  none open"]), "", "Starts of a grill's runner (seconds from the start)", ...(started.length ? started : ["  none yet"])].join("\n");
}
