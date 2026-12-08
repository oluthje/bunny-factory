// The orchestrator's side of the wire to a grill's agent server on its runner
// (runner-files/grill-server/server.mjs), reached through Daytona's preview URL. `sessionEvents`
// is pure; `health` and `sendMessage` are the I/O. grill-runtime.ts gets the URL and its token
// (sandbox.ts, `grillPreview`) and re-reads them after every start of the runner, since the token
// changes with each one.

import { isRound } from "./grill-rounds.ts";

/** One line of the server's answer to a message. The runner's half is turn.mjs. */
export type SessionEvent =
  /** The session wrote `text`. */
  | { type: "text"; text: string }
  /** The session started using a tool. */
  | { type: "working"; tool: string }
  /** The turn is still going, with nothing to show: sent every few seconds of quiet. */
  | { type: "alive" }
  /** The session wrote, or rewrote, visual round `round`'s questionnaire on the runner (grill-rounds.ts, `roundFile`). Sent just before `end`. */
  | { type: "round"; round: number }
  /** The session said the grill is settled, by writing ~/grill/settled (grill-decision.ts, `SETTLING`). Sent just before `end`. */
  | { type: "settled" }
  /** The turn is over. Not `ok`: it failed, and `error` says how. */
  | { type: "end"; ok: boolean; error?: string };

/** Whether the Bunny stack is up on the runner, as the server tells it. Times are the server's own. */
export type Stack = { state: "booting"; startedAt: number; estimateMs: number } | { state: "ready"; bootMs: number } | { state: "failed"; exitCode: number | null };

export type Health = { ok: true; uptimeMs: number; stack: Stack; sessionId: string | null; busy: boolean };

/** Where the server is: Daytona's preview URL for its port, and the token a request to it carries. */
export type Connection = { url: string; token: string };

const EVENT_TYPES: readonly string[] = ["text", "working", "alive", "round", "settled", "end"];

/** The events in `chunk`, after what an earlier chunk left unfinished (`rest`), and what this one leaves. */
export function sessionEvents(rest: string, chunk: string): { events: SessionEvent[]; rest: string } {
  const lines = (rest + chunk).split("\n");
  const left = lines.pop() ?? "";
  const events = lines.flatMap((line) => {
    try {
      const event: unknown = JSON.parse(line);
      if (!event || typeof event !== "object" || !EVENT_TYPES.includes((event as { type?: string }).type ?? "")) return [];
      // The number becomes part of a path on the runner and on the data volume.
      if ((event as { type: string }).type === "round" && !isRound((event as { round?: unknown }).round)) return [];
      return [event as SessionEvent];
    } catch {
      return [];
    }
  });
  return { events, rest: left };
}

const headers = (connection: Connection) => ({ "x-daytona-preview-token": connection.token });

/** The server's health, or null when it doesn't answer: not started yet, or the runner is stopped. */
export async function health(connection: Connection): Promise<Health | null> {
  try {
    const res = await fetch(new URL("/health", connection.url), { headers: headers(connection), signal: AbortSignal.timeout(5_000) });
    if (!res.ok) return null;
    const body = (await res.json()) as Health;
    return body.ok === true ? body : null;
  } catch {
    return null;
  }
}

/**
 * Sends Oscar's message to the session and gives the turn's events as they arrive. It ends after
 * the `end` event. Throws when the server can't be reached or the answer breaks off before the end:
 * the runner was stopped, or the token is an earlier start's.
 */
export async function* sendMessage(connection: Connection, text: string): AsyncGenerator<SessionEvent, void> {
  const res = await fetch(new URL("/message", connection.url), {
    method: "POST",
    headers: { ...headers(connection), "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok || !res.body) throw new Error(`The grill's agent server answered ${res.status}`);
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of res.body) {
    const read = sessionEvents(rest, decoder.decode(chunk, { stream: true }));
    rest = read.rest;
    for (const event of read.events) {
      yield event;
      if (event.type === "end") return;
    }
  }
  throw new Error("The grill's agent server stopped answering before the turn ended");
}
