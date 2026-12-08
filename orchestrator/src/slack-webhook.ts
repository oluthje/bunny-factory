// The endpoint Slack's Events API calls, at /webhooks/slack on the orchestrator's HTTP server
// (server.ts), next to Linear's (linear-webhook.ts). Slack wants an answer within 3 s and sends the
// delivery again otherwise, so the endpoint answers first and acts on the event afterwards.
// slack-inbound.ts decides what a request means; slack.ts makes the calls to Slack.
import type http from "node:http";
import { config } from "./config.ts";
import { slackInbound, type SlackDm, type SlackRequest } from "./slack-inbound.ts";
import { postMessage } from "./slack.ts";

/** The reply to any DM for now: the bot holds no conversations yet. */
export const HELP = "I'm the Bunny factory's bot. I can't hold a conversation here yet.";

/** What to answer Slack with, and the work to do once it's answered. `after` never rejects. */
export type SlackAnswer = { status: number; body: string; after: () => Promise<void> };

const nothing = async () => {};

/**
 * Answers one request to /webhooks/slack. A bad signature gets 401; everything else that's
 * ignored still gets 200, so Slack doesn't send it again.
 */
export function receiveSlack(request: SlackRequest): SlackAnswer {
  const inbound = slackInbound(request, { signingSecret: config.slackSigningSecret ?? "", oscar: config.slackOscarUserId ?? "", now: Date.now() });
  switch (inbound.kind) {
    case "challenge":
      return { status: 200, body: inbound.challenge, after: nothing };
    case "ignored":
      return { status: inbound.reason === "bad signature" ? 401 : 200, body: "", after: nothing };
    case "dm":
      return { status: 200, body: "", after: () => onDm(inbound).catch((err) => console.warn(`Couldn't handle a Slack DM: ${(err as Error).message}`)) };
  }
}

/** Acts on Oscar's DM: for now, the help reply, in the thread the DM is in. */
async function onDm(dm: SlackDm): Promise<void> {
  await postMessage({ channel: dm.channel, text: HELP, threadTs: dm.threadTs });
}

/** Slack's deliveries are a few KB; anything far larger isn't one. */
const MAX_BODY_BYTES = 1_000_000;

/**
 * The Node handler for /webhooks/slack, or null when SLACK_SIGNING_SECRET or SLACK_OSCAR_USER_ID
 * is unset. It reads the raw body (the signature covers its bytes), answers, and only then does
 * the event's work.
 */
export function slackWebhookHandler(): ((req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>) | null {
  if (!config.slackSigningSecret || !config.slackOscarUserId) return null;
  return async (req, res) => {
    if (req.method !== "POST") return void res.writeHead(405).end();
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of req as AsyncIterable<Buffer>) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) return void res.writeHead(413).end();
        chunks.push(chunk);
      }
    } catch {
      // The connection dropped mid-body: there's nobody to answer.
      return void res.destroy();
    }
    const answer = receiveSlack({ body: Buffer.concat(chunks).toString("utf8"), headers: req.headers });
    res.writeHead(answer.status, { "content-type": "text/plain" }).end(answer.body);
    await answer.after();
  };
}
