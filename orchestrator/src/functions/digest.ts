// The digest clock: on the hour, weekdays 08:00–18:00 in Copenhagen, sends Oscar one Slack DM of
// the notifications no digest has carried yet and the grill queue, then marks them sent and records
// the queue as shown. src/digest.ts decides whether there is a DM and what it says; this only reads
// the rows, the grill queue and the one the last digest showed, posts (slack.ts) and marks. Its neighbours: clock.ts has the clocks that file tickets; task.ts,
// sweeps/bulk-batches.ts and grill-queue.ts record the notifications.
import { config } from "../config.ts";
import { grillQueueShown, markNotificationsSent, openGrills, recordGrillQueueShown, unsentNotifications } from "../db/index.ts";
import { buildDigest, DIGEST_CRON } from "../digest.ts";
import { grillQueueLines } from "../grill-lifecycle.ts";
import { inngest } from "../inngest.ts";
import { postMessage } from "../slack.ts";

/**
 * A post that fails leaves its notifications unsent and its grill queue unshown, and the next hour's
 * digest carries them: the firing isn't retried, so one hour never sends two. The rows are marked,
 * and the queue recorded as shown, only after Slack took the DM. A stopped factory still sends: what waits on Oscar still waits.
 */
export const digestClock = inngest.createFunction(
  { id: "clock-digest", triggers: [{ cron: DIGEST_CRON }], concurrency: { limit: 1 }, retries: 0 },
  async ({ step }) =>
    step.run("send-digest", async () => {
      const oscar = config.slackOscarUserId;
      if (!config.slackBotToken || !oscar) return { sent: 0, skipped: "SLACK_BOT_TOKEN or SLACK_OSCAR_USER_ID isn't set." };
      const now = new Date();
      const digest = buildDigest({ now, notifications: unsentNotifications(), grillQueue: grillQueueLines(openGrills(), now), grillQueueShown: grillQueueShown() });
      if (!digest) return { sent: 0, skipped: "Nothing to send now." };
      await postMessage({ channel: oscar, text: digest.text });
      markNotificationsSent(digest.sent);
      recordGrillQueueShown(digest.grillQueue);
      return { sent: digest.sent.length, skipped: null };
    }),
);
