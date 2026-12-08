// The Slack inbound seam: what one raw request to /webhooks/slack means. It checks Slack's
// signature and gives the event (Oscar's DM to the bot, his message in a grill's thread, his click
// on a button under a settled grill, or Slack's check of the events URL), or "ignored" with the
// reason. Events arrive as JSON, and clicks (Slack's interactivity) form-encoded, at the same URL. Pure: no I/O, and the clock and the
// lookup of a thread's grill are passed in. The endpoint that answers
// Slack and acts on the event is slack-webhook.ts; the calls to Slack are in slack.ts.
import crypto from "node:crypto";
import type { GrillButton } from "./grill-lifecycle.ts";

/**
 * A message Oscar sent the bot in their DM that is no open grill's: outside any thread, or in a
 * thread no open grill has (`threadTs`). With Slack's Agents & AI Apps on, the app's DM is threads
 * only, so every message he starts there is of the second kind.
 */
export type SlackDm = { kind: "dm"; channel: string; ts: string; threadTs: string | null; text: string };

/** A file Oscar sent with a message: its name, or null when Slack's event doesn't carry one. */
export type SlackFile = { name: string | null };

/**
 * A message Oscar sent in a grill's thread. `grill` is the grill's id, `threadTs` its thread, and
 * `files` the files he sent with it, which the grill's session can't read: only that they were sent
 * reaches it (grill-lifecycle.ts).
 */
export type GrillMessage = { kind: "grill message"; grill: string; channel: string; ts: string; threadTs: string; text: string; files: SlackFile[] };

/**
 * Oscar's click on one of the buttons under a settled grill (grill-decision.ts posts them).
 * `grill` is the grill's id, which the button carries; `messageTs` is the message the buttons are in.
 */
export type GrillButtonClick = { kind: "grill button"; grill: string; action: GrillButton; channel: string; messageTs: string };

/** The `block_id` of the buttons under a settled grill, and each button's `action_id`. */
export const DECISION_BLOCK = "grill-decision";
export const BUTTONS: readonly GrillButton[] = ["approve", "reject", "keep-grilling"];

export type SlackInbound =
  | SlackDm
  | GrillMessage
  | GrillButtonClick
  /** Slack checking the events URL when it's saved: the answer is the challenge. */
  | { kind: "challenge"; challenge: string }
  | { kind: "ignored"; reason: "bad signature" | "retry" | "another user" | "not a message from a person" | "not a DM" | "unknown button" | "unreadable" };

/** The raw body as Slack sent it, byte for byte (the signature covers it), and the request's headers. */
export type SlackRequest = { body: string; headers: Record<string, string | string[] | undefined> };

/** Slack signs the timestamp too, and a request older than this is a replay. */
const MAX_AGE_SECONDS = 5 * 60;

/**
 * What a request means. Nothing is read from the body until the signature holds, so an unsigned
 * request can't even get a challenge answered. `oscar` is his Slack user ID, `now` is in ms, and
 * `grillOf` gives the id of the open grill whose thread is `threadTs` in `channel`, or null: a
 * message in any other thread (an ended grill's, one under a digest, or one Oscar started) is a DM.
 */
export function slackInbound(
  request: SlackRequest,
  { signingSecret, oscar, now, grillOf }: { signingSecret: string; oscar: string; now: number; grillOf: (channel: string, threadTs: string) => string | null },
): SlackInbound {
  if (!signed(request, signingSecret, now)) return ignored("bad signature");
  // Slack sends a delivery again when the ack was slow or failed. The first one was already
  // handled or is being handled, so a retry never gets a second reply.
  if (header(request, "x-slack-retry-num")) return ignored("retry");

  if (request.body.startsWith("payload=")) return interaction(request.body, oscar);

  const payload = parse(request.body);
  if (payload?.type === "url_verification" && typeof payload.challenge === "string") return { kind: "challenge", challenge: payload.challenge };
  if (payload?.type !== "event_callback" || !payload.event || typeof payload.event !== "object") return ignored("unreadable");

  const event = payload.event as Record<string, unknown>;
  if (event.type !== "message" || event.channel_type !== "im") return ignored("not a DM");
  // The bot's own replies come back as events, and so do edits and deletions (a subtype, no user).
  // The one subtype that is a message Oscar wrote is `file_share`: a message he sent with files.
  if (event.bot_id || (event.subtype && event.subtype !== "file_share")) return ignored("not a message from a person");
  if (event.user !== oscar) return ignored("another user");
  if (typeof event.channel !== "string" || typeof event.ts !== "string") return ignored("unreadable");
  const message = { channel: event.channel, ts: event.ts, text: typeof event.text === "string" ? event.text : "" };
  if (typeof event.thread_ts !== "string") return { kind: "dm", ...message, threadTs: null };
  const grill = grillOf(event.channel, event.thread_ts);
  return grill === null ? { kind: "dm", ...message, threadTs: event.thread_ts } : { kind: "grill message", grill, ...message, threadTs: event.thread_ts, files: files(event.files) };
}

/** The files a message was sent with, one per file. */
function files(sent: unknown): SlackFile[] {
  if (!Array.isArray(sent)) return [];
  return sent.map((file: unknown) => {
    const name = (file as { name?: unknown } | null)?.name;
    return { name: typeof name === "string" && name !== "" ? name : null };
  });
}

/**
 * What an interactivity delivery means: the body is a form with one field, `payload`, holding JSON.
 * The grill is the one the button's `value` names: the buttons are the bot's own, and Slack signed
 * the click, so nothing else is looked up here. A click for a grill that has ended changes nothing
 * (grill-lifecycle.ts).
 */
function interaction(body: string, oscar: string): SlackInbound {
  const payload = parse(new URLSearchParams(body).get("payload") ?? "");
  if (payload?.type !== "block_actions") return ignored("unreadable");
  if ((payload.user as { id?: unknown } | undefined)?.id !== oscar) return ignored("another user");
  const channel = (payload.channel as { id?: unknown } | undefined)?.id;
  const messageTs = (payload.message as { ts?: unknown } | undefined)?.ts;
  if (typeof channel !== "string" || typeof messageTs !== "string") return ignored("unreadable");
  const [click] = Array.isArray(payload.actions) ? (payload.actions as Record<string, unknown>[]) : [];
  const action = BUTTONS.find((b) => b === click?.action_id);
  if (!click || click.block_id !== DECISION_BLOCK || !action || typeof click.value !== "string" || !click.value) return ignored("unknown button");
  return { kind: "grill button", grill: click.value, action, channel, messageTs };
}

const ignored = (reason: Extract<SlackInbound, { kind: "ignored" }>["reason"]): SlackInbound => ({ kind: "ignored", reason });

function header(request: SlackRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/** Slack's v0 signature: HMAC-SHA256 of `v0:<timestamp>:<body>` with the app's signing secret. */
function signed(request: SlackRequest, signingSecret: string, now: number): boolean {
  const timestamp = header(request, "x-slack-request-timestamp");
  const signature = header(request, "x-slack-signature");
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > MAX_AGE_SECONDS) return false;
  const expected = Buffer.from(`v0=${crypto.createHmac("sha256", signingSecret).update(`v0:${timestamp}:${request.body}`).digest("hex")}`);
  const given = Buffer.from(signature);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function parse(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(body);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
