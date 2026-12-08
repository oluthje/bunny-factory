// Slack, as the orchestrator calls it: the Bunny Factory app's bot posts a message. Its neighbours:
// functions/digest.ts sends the digest through it; runner/build-snapshot.sh posts with the same
// bot token from the shell.
import { config } from "./config.ts";

/**
 * Posts `text` (Slack's mrkdwn) to a channel, or to a user as a DM when `channel` is a user ID.
 * Throws when Slack refuses it.
 */
export async function postMessage(channel: string, text: string): Promise<void> {
  if (!config.slackBotToken) throw new Error("SLACK_BOT_TOKEN is not set");
  const res = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: { Authorization: `Bearer ${config.slackBotToken}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ channel, text, unfurl_links: false, unfurl_media: false }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json()) as { ok: boolean; error?: string };
  if (!body.ok) throw new Error(`Slack chat.postMessage failed: ${body.error ?? res.status}`);
}
