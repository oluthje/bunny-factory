// The Slack inbound seam (src/slack-inbound.ts): a raw request Slack signed gives the event, and
// anything else is ignored.
import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { slackInbound } from "../src/slack-inbound.ts";

const SECRET = "test-signing-secret";
const OSCAR = "U0OSCAR";
const NOW = 1_800_000_000_000;
/** One grill is open, in the thread under 1800000000.000100. */
const grillOf = (channel: string, threadTs: string) => (channel === "D1" && threadTs === "1800000000.000100" ? "grill-1" : null);
const opts = { signingSecret: SECRET, oscar: OSCAR, now: NOW, grillOf };

/** A request as Slack sends it: the body, signed with the app's signing secret at `at`. */
function request(body: string, { secret = SECRET, at = NOW, headers = {} as Record<string, string> } = {}) {
  const timestamp = String(Math.floor(at / 1000));
  const signature = `v0=${crypto.createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`;
  return { body, headers: { "x-slack-request-timestamp": timestamp, "x-slack-signature": signature, ...headers } };
}

/** An Events API delivery of a message Oscar sent the bot in their DM. */
function dm(event: object = {}): string {
  return JSON.stringify({
    type: "event_callback",
    event_id: "Ev1",
    event: { type: "message", channel_type: "im", channel: "D1", user: OSCAR, text: "hello", ts: "1800000000.000100", ...event },
  });
}

/** An interactivity delivery, form-encoded as Slack sends it: Oscar clicking a button under a settled grill. */
function click(payload: object = {}): string {
  const whole = {
    type: "block_actions",
    user: { id: OSCAR },
    channel: { id: "D1" },
    message: { ts: "1800000000.000300" },
    actions: [{ type: "button", block_id: "grill-decision", action_id: "approve", value: "grill-1" }],
    ...payload,
  };
  return `payload=${encodeURIComponent(JSON.stringify(whole))}`;
}

describe("slackInbound", () => {
  it("gives Oscar's DM to the bot", () => {
    expect(slackInbound(request(dm()), opts)).toEqual({ kind: "dm", channel: "D1", ts: "1800000000.000100", threadTs: null, text: "hello" });
  });

  it("gives a message in a grill's thread, with the grill it's for", () => {
    expect(slackInbound(request(dm({ ts: "1800000000.000200", thread_ts: "1800000000.000100" })), opts)).toEqual({
      kind: "grill message",
      grill: "grill-1",
      channel: "D1",
      ts: "1800000000.000200",
      threadTs: "1800000000.000100",
      text: "hello",
      files: [],
    });
  });

  it("gives a message Oscar sent with files in a grill's thread, with its text and each file's name", () => {
    const sent = dm({
      subtype: "file_share",
      ts: "1800000000.000200",
      thread_ts: "1800000000.000100",
      text: "this screen",
      files: [{ id: "F1", name: "invoice.png" }, { id: "F2", file_access: "check_file_info" }],
    });
    expect(slackInbound(request(sent), opts)).toEqual({
      kind: "grill message",
      grill: "grill-1",
      channel: "D1",
      ts: "1800000000.000200",
      threadTs: "1800000000.000100",
      text: "this screen",
      files: [{ name: "invoice.png" }, { name: null }],
    });
  });

  it("gives a file Oscar sent with no text, and still ignores another user's or the bot's", () => {
    const files = [{ id: "F1", name: "invoice.png" }];
    expect(slackInbound(request(dm({ subtype: "file_share", thread_ts: "1800000000.000100", text: "", files })), opts)).toMatchObject({ kind: "grill message", text: "", files: [{ name: "invoice.png" }] });
    expect(slackInbound(request(dm({ subtype: "file_share", files })), opts)).toEqual({ kind: "dm", channel: "D1", ts: "1800000000.000100", threadTs: null, text: "hello" });
    expect(slackInbound(request(dm({ subtype: "file_share", user: "U0SOMEONE", files })), opts)).toEqual({ kind: "ignored", reason: "another user" });
    expect(slackInbound(request(dm({ subtype: "file_share", bot_id: "B1", files })), opts)).toEqual({ kind: "ignored", reason: "not a message from a person" });
  });

  it("gives a message in a thread no open grill has as a DM, with its thread", () => {
    // With Slack's Agents & AI Apps on, the app's DM is threads only: every message Oscar sends is in one.
    expect(slackInbound(request(dm({ ts: "1800000000.000900", thread_ts: "1800000000.000800" })), opts)).toEqual({
      kind: "dm",
      channel: "D1",
      ts: "1800000000.000900",
      threadTs: "1800000000.000800",
      text: "hello",
    });
  });

  it("answers Slack's check of the events URL with its challenge", () => {
    expect(slackInbound(request(JSON.stringify({ type: "url_verification", challenge: "abc123" })), opts)).toEqual({ kind: "challenge", challenge: "abc123" });
  });

  it("ignores a request signed with another secret, unsigned, or more than five minutes old", () => {
    expect(slackInbound(request(dm(), { secret: "wrong" }), opts)).toEqual({ kind: "ignored", reason: "bad signature" });
    expect(slackInbound({ body: dm(), headers: {} }, opts)).toEqual({ kind: "ignored", reason: "bad signature" });
    expect(slackInbound(request(dm(), { at: NOW - 6 * 60_000 }), opts)).toEqual({ kind: "ignored", reason: "bad signature" });
    expect(slackInbound(request(JSON.stringify({ type: "url_verification", challenge: "abc123" }), { secret: "wrong" }), opts)).toEqual({ kind: "ignored", reason: "bad signature" });
  });

  it("ignores a body other than the one that was signed", () => {
    const signed = request(dm());
    expect(slackInbound({ ...signed, body: dm({ text: "something else" }) }, opts)).toEqual({ kind: "ignored", reason: "bad signature" });
  });

  it("ignores a delivery Slack is retrying", () => {
    expect(slackInbound(request(dm(), { headers: { "x-slack-retry-num": "1", "x-slack-retry-reason": "http_timeout" } }), opts)).toEqual({ kind: "ignored", reason: "retry" });
  });

  it("ignores every user but Oscar", () => {
    expect(slackInbound(request(dm({ user: "U0SOMEONE" })), opts)).toEqual({ kind: "ignored", reason: "another user" });
  });

  it("ignores the bot's own messages, and edits and deletions", () => {
    expect(slackInbound(request(dm({ user: OSCAR, bot_id: "B1" })), opts)).toEqual({ kind: "ignored", reason: "not a message from a person" });
    expect(slackInbound(request(dm({ subtype: "message_changed", user: undefined })), opts)).toEqual({ kind: "ignored", reason: "not a message from a person" });
    expect(slackInbound(request(dm({ subtype: "message_deleted", user: undefined })), opts)).toEqual({ kind: "ignored", reason: "not a message from a person" });
  });

  it("ignores a message outside a DM, and other kinds of event", () => {
    expect(slackInbound(request(dm({ channel_type: "channel", channel: "C1" })), opts)).toEqual({ kind: "ignored", reason: "not a DM" });
    expect(slackInbound(request(dm({ type: "reaction_added" })), opts)).toEqual({ kind: "ignored", reason: "not a DM" });
  });

  it("gives Oscar's click on a grill's button, with the grill and the message the buttons are in", () => {
    expect(slackInbound(request(click()), opts)).toEqual({ kind: "grill button", grill: "grill-1", action: "approve", channel: "D1", messageTs: "1800000000.000300" });
    for (const action of ["reject", "keep-grilling"]) {
      const body = click({ actions: [{ type: "button", block_id: "grill-decision", action_id: action, value: "grill-1" }] });
      expect(slackInbound(request(body), opts)).toMatchObject({ kind: "grill button", action });
    }
  });

  it("ignores a click that is unsigned, retried, or another user's", () => {
    expect(slackInbound(request(click(), { secret: "wrong" }), opts)).toEqual({ kind: "ignored", reason: "bad signature" });
    expect(slackInbound(request(click(), { headers: { "x-slack-retry-num": "1" } }), opts)).toEqual({ kind: "ignored", reason: "retry" });
    expect(slackInbound(request(click({ user: { id: "U0SOMEONE" } })), opts)).toEqual({ kind: "ignored", reason: "another user" });
  });

  it("ignores a click on anything but a grill's three buttons, and other interactions", () => {
    const button = { type: "button", block_id: "grill-decision", action_id: "approve", value: "grill-1" };
    expect(slackInbound(request(click({ actions: [{ ...button, action_id: "delete-everything" }] })), opts)).toEqual({ kind: "ignored", reason: "unknown button" });
    expect(slackInbound(request(click({ actions: [{ ...button, block_id: "something-else" }] })), opts)).toEqual({ kind: "ignored", reason: "unknown button" });
    expect(slackInbound(request(click({ actions: [{ ...button, value: "" }] })), opts)).toEqual({ kind: "ignored", reason: "unknown button" });
    expect(slackInbound(request(click({ actions: [] })), opts)).toEqual({ kind: "ignored", reason: "unknown button" });
    expect(slackInbound(request(click({ type: "view_submission" })), opts)).toEqual({ kind: "ignored", reason: "unreadable" });
    expect(slackInbound(request(click({ channel: undefined })), opts)).toEqual({ kind: "ignored", reason: "unreadable" });
  });

  it("ignores a signed body it can't read", () => {
    expect(slackInbound(request("payload=%7B%7D"), opts)).toEqual({ kind: "ignored", reason: "unreadable" });
    expect(slackInbound(request("payload=%7Bnot-json"), opts)).toEqual({ kind: "ignored", reason: "unreadable" });
    expect(slackInbound(request(JSON.stringify({ type: "app_rate_limited" })), opts)).toEqual({ kind: "ignored", reason: "unreadable" });
  });
});
