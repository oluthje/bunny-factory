// The orchestrator's calls to Slack's Web API, as the Bunny Factory app's bot (SLACK_BOT_TOKEN).
// All I/O. What comes in from Slack is slack-inbound.ts (what a request means) and
// slack-webhook.ts (the endpoint); functions/digest.ts sends the digest through here.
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
export async function postMessage({ channel, text, threadTs }: { channel: string; text: string; threadTs?: string | null }): Promise<{ ts: string }> {
  const { ts } = await slackApi<{ ts: string }>("chat.postMessage", { channel, text, unfurl_links: false, unfurl_media: false, ...(threadTs ? { thread_ts: threadTs } : {}) });
  return { ts };
}
