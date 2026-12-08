// The endpoint Slack's Events API and its interactivity call, at /webhooks/slack on the orchestrator's HTTP server
// (server.ts), next to Linear's (linear-webhook.ts). Slack wants an answer within 3 s and sends the
// delivery again otherwise, so the endpoint answers first and acts on the event afterwards.
// slack-inbound.ts decides what a request means; slack.ts makes the calls to Slack, and
// grill-queue.ts takes a message in a grill's thread to the grill (to its session, or, for "skip",
// to the back of the queue) and a click on a settled grill's button to its lifecycle. Slack's
// interactivity posts the clicks to this same URL (scripts/slack-bot-setup.sh sets both).
import type http from "node:http";
import { config } from "./config.ts";
import { onGrillButton, onGrillMessage } from "./grill-queue.ts";
import { grillOf } from "./grill-runtime.ts";
import { slackInbound, type SlackDm, type SlackRequest } from "./slack-inbound.ts";
import { postMessage } from "./slack.ts";

/** The reply to a DM outside a grill's thread: the bot holds conversations only in those. */
export const HELP = "I'm the Bunny factory's bot. I talk in a grill's thread: I open one for each ticket labelled `oscar-factory:grill`, one at a time, and answer there.";

/** What to answer Slack with, and the work to do once it's answered. `after` never rejects. */
export type SlackAnswer = { status: number; body: string; after: () => Promise<void> };

const nothing = async () => {};

/**
 * Answers one request to /webhooks/slack. A bad signature gets 401; everything else that's
 * ignored still gets 200, so Slack doesn't send it again.
 */
export function receiveSlack(request: SlackRequest): SlackAnswer {
  const inbound = slackInbound(request, { signingSecret: config.slackSigningSecret ?? "", oscar: config.slackOscarUserId ?? "", now: Date.now(), grillOf });
  switch (inbound.kind) {
    case "challenge":
      return { status: 200, body: inbound.challenge, after: nothing };
    case "ignored":
      // Said in the log, so a DM that gets no answer can be told from one Slack never sent. An
      // unsigned request isn't Slack's, and anyone can send one: it gets no line.
      if (inbound.reason !== "bad signature") console.log(`Ignored a Slack delivery: ${inbound.reason}`);
      return { status: inbound.reason === "bad signature" ? 401 : 200, body: "", after: nothing };
    case "dm":
      return { status: 200, body: "", after: () => onDm(inbound).catch((err) => console.warn(`Couldn't handle a Slack DM: ${(err as Error).message}`)) };
    case "grill message":
      // The reply takes as long as the session does: the endpoint has answered Slack long before.
      return { status: 200, body: "", after: () => onGrillMessage(inbound) };
    case "grill button":
      // An empty 200 leaves the message as it is; `onGrillButton` replaces the buttons itself.
      return { status: 200, body: "", after: () => onGrillButton(inbound).catch((err) => console.warn(`Couldn't handle a grill's button: ${(err as Error).message}`)) };
  }
}

/** Acts on Oscar's DM that is no grill's: the help reply, in the thread it came in if it came in one. */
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
