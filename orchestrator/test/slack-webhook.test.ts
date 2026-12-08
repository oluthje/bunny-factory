// The /webhooks/slack endpoint (src/slack-webhook.ts): Oscar's DM gets the help reply after the
// ack, and anything else gets no reply. What a request means is covered in slack-inbound.test.ts.
import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "test-signing-secret";
const OSCAR = "U0OSCAR";
process.env.SLACK_SIGNING_SECRET = SECRET;
process.env.SLACK_OSCAR_USER_ID = OSCAR;

const postMessage = vi.fn(async (_message: { channel: string; text: string; threadTs?: string | null }) => ({ ts: "1.2" }));
vi.mock("../src/slack.ts", () => ({ postMessage }));

const { HELP, receiveSlack, slackWebhookHandler } = await import("../src/slack-webhook.ts");

function delivery(event: object, { secret = SECRET, headers = {} as Record<string, string> } = {}) {
  const body = JSON.stringify({ type: "event_callback", event: { type: "message", channel_type: "im", channel: "D1", user: OSCAR, text: "hi", ts: "10.1", ...event } });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v0=${crypto.createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`;
  return { body, headers: { "x-slack-request-timestamp": timestamp, "x-slack-signature": signature, ...headers } };
}

describe("receiveSlack", () => {
  beforeEach(() => postMessage.mockClear());

  it("acks Oscar's DM before replying, then replies with the help text", async () => {
    const answer = receiveSlack(delivery({}));
    expect(answer.status).toBe(200);
    expect(postMessage).not.toHaveBeenCalled();
    await answer.after();
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ channel: "D1", text: HELP, threadTs: null });
  });

  it("replies in the thread the DM is in", async () => {
    await receiveSlack(delivery({ thread_ts: "9.9" })).after();
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ channel: "D1", text: HELP, threadTs: "9.9" });
  });

  it("sends no reply to another user, a bad signature or a retry", async () => {
    const answers = [
      receiveSlack(delivery({ user: "U0SOMEONE" })),
      receiveSlack(delivery({}, { secret: "wrong" })),
      receiveSlack(delivery({}, { headers: { "x-slack-retry-num": "1" } })),
    ];
    for (const answer of answers) await answer.after();
    expect(answers.map((a) => a.status)).toEqual([200, 401, 200]);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("answers Slack's check of the events URL with the challenge", () => {
    const body = JSON.stringify({ type: "url_verification", challenge: "abc123" });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = `v0=${crypto.createHmac("sha256", SECRET).update(`v0:${timestamp}:${body}`).digest("hex")}`;
    expect(receiveSlack({ body, headers: { "x-slack-request-timestamp": timestamp, "x-slack-signature": signature } })).toMatchObject({ status: 200, body: "abc123" });
  });

  it("doesn't throw when the reply can't be sent", async () => {
    postMessage.mockRejectedValueOnce(new Error("slack is down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(receiveSlack(delivery({})).after()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("slackWebhookHandler", () => {
  it("is on when the signing secret and Oscar's user ID are set", () => {
    expect(slackWebhookHandler()).toBeTypeOf("function");
  });
});
