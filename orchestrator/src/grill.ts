// A grill's runtime, decided: what Oscar's message needs before it reaches the session, which
// runners to stop for being idle, what a cold start took, and what the session and Oscar are told.
// Pure: no I/O, and the clock is passed in. grill-runtime.ts does the I/O around it: the runner
// (sandbox.ts), the session on it (grill-session.ts), Slack (slack.ts, with grill-stream.ts
// deciding how a reply streams) and the grills table (db/).
//
// A grill is not a run (docs/glossary.md): it has no task and no Inngest function, and its runner
// outlives every message. This file holds only what the runtime needs; the queue and the rest of a
// grill's life (approving, rejecting) aren't here yet.
import { GRILLING } from "./grill-rounds.ts";

/**
 * Where a grill's runner is. `starting`: being created or started. `warm`: started, its agent
 * server answering. `stopped`: stopped for being idle, or not created yet. `done`: the grill ended
 * and its runner is deleted.
 */
export type GrillState = "starting" | "warm" | "stopped" | "done";

/** A warm grill's runner is stopped after this long with no message from Oscar and no reply being written. */
export const IDLE_MINUTES = 10;
/** Daytona archives a grill's runner this long after it stopped, which frees its disk quota. */
export const ARCHIVE_MINUTES = 24 * 60;
/** The port the agent server listens on, on the runner (runner-files/grill-server/server.mjs). */
export const GRILL_PORT = 8787;

/** What Oscar is told at once when his message finds the runner stopped. */
export const WAKING = "_waking up…_";

/**
 * What Oscar's message needs before it reaches the session: something to tell him first, and then
 * a runner to `wake`, a start already under way to `wait` for, or nothing (`forward`).
 */
export function messagePlan(state: Exclude<GrillState, "done">): { first: string | null; then: "forward" | "wake" | "wait" } {
  if (state === "warm") return { first: null, then: "forward" };
  return { first: WAKING, then: state === "stopped" ? "wake" : "wait" };
}

/** The grills whose runner to stop now: warm, idle for IDLE_MINUTES, and not `busy` writing a reply. */
export function idleGrills<G extends { id: string; state: GrillState; lastActiveAt: string }>(grills: readonly G[], now: Date, busy: ReadonlySet<string>): G[] {
  const before = now.getTime() - IDLE_MINUTES * 60_000;
  return grills.filter((g) => g.state === "warm" && !busy.has(g.id) && Date.parse(g.lastActiveAt) <= before);
}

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
 * below: the reference for the stack on the runner, and `grill-visual` with the `grilling` skill it
 * calls. Both grill skills are read-only copies (runner-files/README.md).
 */
export const GRILL_SKILLS = ["factory-stack", "grill-visual", "grilling"];

export type GrillTicket = { identifier: string; title: string; url: string; description: string };

/** The message that opens a grill's thread in Oscar's DM with the bot (Slack's mrkdwn). */
export function openingMessage(ticket: Pick<GrillTicket, "identifier" | "title" | "url">): string {
  return `*Grill:* <${ticket.url}|${ticket.identifier}> ${ticket.title}\nReply in this thread to talk about it.`;
}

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

/** What `fac grill` prints with no ticket: the open grills, and the last starts with what each took (times in UTC). */
export function renderGrills({
  grills,
  starts,
  now,
}: {
  grills: readonly { ticketIdentifier: string; state: GrillState; lastActiveAt: string }[];
  starts: readonly ({ ticketIdentifier: string; kind: "create" | "start"; startedAt: string; snapshot: string | null; stackSeconds: number | null } & ColdStart)[];
  now: Date;
}): string {
  const open = grills.map((g) => `  ${g.ticketIdentifier}  ${g.state}  last message ${Math.floor((now.getTime() - Date.parse(g.lastActiveAt)) / 60_000)}m ago`);
  const started = starts.map(
    (s) =>
      `  ${s.startedAt.slice(0, 16).replace("T", " ")}  ${s.ticketIdentifier}  ${s.kind.padEnd(6)}  ` +
      `server ready ${s.readySeconds} (runner ${s.runnerSeconds}, set-up ${s.setUpSeconds}, server ${s.serverSeconds})  ` +
      `${s.stackSeconds === null ? "stack not ready yet" : `stack ready ${s.stackSeconds}`}  ${s.snapshot ?? ""}`.trimEnd(),
  );
  return ["Grills", ...(open.length ? open : ["  none open"]), "", "Starts of a grill's runner (seconds from the start)", ...(started.length ? started : ["  none yet"])].join("\n");
}
