// The orchestrator's calls to Slack's Web API, as the Bunny Factory app's bot (SLACK_BOT_TOKEN).
// All I/O. What comes in from Slack is slack-inbound.ts (what a request means) and
// slack-webhook.ts (the endpoint); functions/digest.ts sends the digest through here, and
// grill-runtime.ts a grill's replies, streamed as grill-stream.ts decides.
// runner/build-snapshot.sh posts with the same bot token from the shell.
import { config } from "./config.ts";

/**
 * Calls one Web API method with a JSON body and gives its response. Slack answers 200 with
 * `ok: false` for most failures, so both that and an HTTP error throw, naming the method, as does
 * an unset SLACK_BOT_TOKEN.
 */
export async function slackApi<T extends object = object>(method: string, body: object): Promise<T> {
  if (!config.slackBotToken) throw new Error(`Slack ${method} needs SLACK_BOT_TOKEN, which is not set`);
  const res = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: { authorization: `Bearer ${config.slackBotToken}`, "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Slack ${method} answered ${res.status}`);
  const json = (await res.json()) as { ok: boolean; error?: string } & T;
  if (!json.ok) throw new Error(`Slack ${method} failed: ${json.error ?? "unknown error"}`);
  return json;
}

/**
 * Posts a message (Slack's mrkdwn) as the bot and gives its `ts`. `channel` is a channel or DM ID,
 * or a user ID for that user's DM with the bot; `threadTs` puts it in a thread. Links aren't
 * unfurled: the digest is a list of them.
 */
export async function postMessage({ channel, text, threadTs }: { channel: string; text: string; threadTs?: string | null }): Promise<{ ts: string; channel: string }> {
  const posted = await slackApi<{ ts: string; channel: string }>("chat.postMessage", { channel, text, unfurl_links: false, unfurl_media: false, ...(threadTs ? { thread_ts: threadTs } : {}) });
  // Slack answers with the conversation's own ID: for a user ID, the DM's (D…), which is what its events carry.
  return { ts: posted.ts, channel: posted.channel };
}

/** Posts a message written in standard markdown, as a model writes it (`postMessage` takes Slack's mrkdwn), in a thread. */
export async function postMarkdown({ channel, threadTs }: Thread, markdown: string): Promise<void> {
  await slackApi("chat.postMessage", { channel, thread_ts: threadTs, markdown_text: markdown, unfurl_links: false, unfurl_media: false });
}

/**
 * Posts a message written in standard markdown outside any thread, and gives the thread it starts.
 * `channel` is as in `postMessage`: a user ID opens that user's DM with the bot.
 */
export async function startThread(channel: string, markdown: string): Promise<Thread> {
  const posted = await slackApi<{ ts: string; channel: string }>("chat.postMessage", { channel, markdown_text: markdown, unfurl_links: false, unfurl_media: false });
  return { channel: posted.channel, threadTs: posted.ts };
}

/**
 * Posts a message of Slack's blocks in a thread, such as a grill's buttons, and gives its `ts`.
 * `text` is what shows where blocks don't: a notification.
 */
export async function postBlocks({ channel, threadTs }: Thread, text: string, blocks: object[]): Promise<{ ts: string }> {
  const { ts } = await slackApi<{ ts: string }>("chat.postMessage", { channel, thread_ts: threadTs, text, blocks, unfurl_links: false, unfurl_media: false });
  return { ts };
}

/** Replaces one of the bot's own messages with `text` (Slack's mrkdwn), which takes its blocks off: a clicked button's. */
export async function replaceMessage(channel: string, ts: string, text: string): Promise<void> {
  await slackApi("chat.update", { channel, ts, text, blocks: [] });
}

/** A thread: the conversation's ID and the `ts` of its first message. */
export type Thread = { channel: string; threadTs: string };

/**
 * Starts a streamed message in a thread, opening with `text` (markdown), and gives its `ts` for
 * `appendStream` and `stopStream`. One streamed message holds 12,000 characters and lives 10
 * minutes; grill-stream.ts keeps within both. A DM needs no recipient; a channel would.
 */
export async function startStream({ channel, threadTs }: Thread, text: string): Promise<{ ts: string }> {
  const { ts } = await slackApi<{ ts: string }>("chat.startStream", { channel, thread_ts: threadTs, markdown_text: text });
  return { ts };
}

/** Adds `text` (markdown) to a streamed message. */
export async function appendStream(channel: string, ts: string, text: string): Promise<void> {
  await slackApi("chat.appendStream", { channel, ts, markdown_text: text });
}

/** Ends a streamed message: it becomes an ordinary one. */
export async function stopStream(channel: string, ts: string): Promise<void> {
  await slackApi("chat.stopStream", { channel, ts });
}

/**
 * Shows a status under a thread ("Bunny Factory is thinking…"), or clears it with "". Slack clears
 * it itself when the bot posts in the thread, and after two minutes. It never throws: a status is
 * decoration, and Slack may refuse one in a thread it doesn't count as an assistant's.
 */
export async function setStatus({ channel, threadTs }: Thread, status: string): Promise<void> {
  await slackApi("assistant.threads.setStatus", { channel_id: channel, thread_ts: threadTs, status }).catch((err) => {
    if (!statusRefused) console.warn(`Couldn't set a Slack thread's status: ${(err as Error).message}`);
    statusRefused = true;
  });
}

/** Whether a status has been refused since the server started, so the warning is logged once. */
let statusRefused = false;
