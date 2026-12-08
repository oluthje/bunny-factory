// The digest: the hourly Slack DM listing everything waiting on Oscar. Here: which notification a
// run's end records, and the DM that the unsent notifications give at a given time, or none.
// Pure: no I/O, so it is unit-tested in test/digest.test.ts. Its neighbours: db/index.ts keeps the
// notification rows, task.ts, sweeps/bulk-batches.ts and grill-queue.ts record them, and
// functions/digest.ts is the clock that sends the DM (slack.ts) and marks the rows sent.

/**
 * What a notification is about, and so its section of the digest:
 * - `needs-merge`: a run ended with the ticket's PRs waiting only on Oscar's review (`human-review`).
 * - `refactor-ready`: a bulk branch's PR into main is ready for review.
 * - `held`: a run ended waiting on Oscar for any other reason (`human`), a failed run included.
 * - `grill-reminder`: the active grill has had no message for 2 days (grill-queue.ts). It has the
 *   digest's last section, with the grill queue.
 */
export type NotificationKind = "needs-merge" | "refactor-ready" | "held" | "grill-reminder";

/** One notification row, as the digest reads it. */
export type Notification = {
  id: string;
  kind: NotificationKind;
  /** The ticket's identifier, `REC-12`. */
  ticket: string;
  /** The task of the run that recorded it, or null when no run did. */
  task: string | null;
  prUrls: string[];
  /** Why it waits on Oscar: Markdown, as the factory wrote it on the ticket. Its first line is shown. */
  reason: string;
  createdAt: string;
};

export type DigestInput = {
  now: Date;
  /** The notifications not yet sent. */
  notifications: readonly Notification[];
  /** The grill queue, one line per grill, already in Slack's mrkdwn. Shown only in a digest that has notifications. */
  grillQueue?: readonly string[];
};

/** The DM to send, and the ids of the notifications it covers, to mark sent once it is posted. */
export type Digest = { text: string; sent: string[] };

/** The digest's hours are Oscar's, whatever time zone the clocks that file tickets use. */
export const DIGEST_TIME_ZONE = "Europe/Copenhagen";
/** Weekdays from 08:00 through the 18:00 digest. */
export const DIGEST_HOURS = { first: 8, last: 18 };
/** The digest clock's cron, in `DIGEST_TIME_ZONE`: on the hour, in the hours `buildDigest` sends in. */
export const DIGEST_CRON = `TZ=${DIGEST_TIME_ZONE} 0 ${DIGEST_HOURS.first}-${DIGEST_HOURS.last} * * 1-5`;

const LINEAR_WORKSPACE = "bunnyinc";
const REASON_MAX = 200;

const SECTIONS: { title: string; kinds: NotificationKind[] }[] = [
  { title: "Needs your merge", kinds: ["needs-merge"] },
  { title: "Refactor ready", kinds: ["refactor-ready"] },
  { title: "Failed or held", kinds: ["held"] },
];
const GRILL_SECTION = "Grill queue and reminders";

/**
 * The notification a run's end records, from what the run handed the ticket to (`nextTask`), or
 * null when nothing waits on Oscar.
 */
export function notificationKind(next: string): NotificationKind | null {
  return next === "human-review" ? "needs-merge" : next === "human" ? "held" : null;
}

/** Whether the digest may be sent now: a weekday, 08:00 through 18:59, in Copenhagen. */
export function inDigestHours(now: Date): boolean {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: DIGEST_TIME_ZONE, weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  const hour = Number(part("hour"));
  return !["Sat", "Sun"].includes(part("weekday")) && hour >= DIGEST_HOURS.first && hour <= DIGEST_HOURS.last;
}

/** Text made safe for Slack's mrkdwn. */
export const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const link = (url: string, label: string) => `<${url}|${escape(label)}>`;
/** A ticket's identifier, linked to it in Linear, in Slack's mrkdwn. */
export const ticketLink = (identifier: string) => link(`https://linear.app/${LINEAR_WORKSPACE}/issue/${identifier}`, identifier);
const prLink = (url: string) => link(url, url.replace("https://github.com/", "").replace("/pull/", "#"));

/** The reason's first line for Slack: Markdown links down to their labels, bold as Slack writes it, cut to length. */
function reasonLine(reason: string): string {
  const first = reason.split("\n").map((l) => l.trim()).find((l) => l !== "") ?? "";
  const plain = first.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replaceAll("**", "*");
  return escape(plain.length > REASON_MAX ? `${plain.slice(0, REASON_MAX - 1).trimEnd()}…` : plain);
}

function itemLine(n: Notification): string {
  const head = [ticketLink(n.ticket), n.task, ...n.prUrls.map(prLink)].filter(Boolean).join(" · ");
  const reason = reasonLine(n.reason);
  return `• ${head}${reason ? ` — ${reason}` : ""}`;
}

/**
 * One line per ticket and kind: when a ticket was notified about twice since the last digest, only
 * its newest notification is shown. Oldest first.
 */
function newestPerTicket(rows: readonly Notification[]): Notification[] {
  const newest = new Map<string, Notification>();
  for (const n of [...rows].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))) newest.set(n.ticket, n);
  return [...newest.values()].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
}

/**
 * The digest to send now, or null: nothing is sent with no notifications, at a weekend, or outside
 * 08:00–18:00 in Copenhagen. A notification held back stays unsent, so the first digest in hours
 * carries it. A ticket whose run ended waiting on Oscar more than once is shown once, by its newest
 * notification, under that one's section; every notification read is marked sent.
 */
export function buildDigest(input: DigestInput): Digest | null {
  const { now, notifications, grillQueue = [] } = input;
  if (notifications.length === 0 || !inDigestHours(now)) return null;

  const runEnds = newestPerTicket(notifications.filter((n) => n.kind === "needs-merge" || n.kind === "held"));
  const shown = [...runEnds, ...newestPerTicket(notifications.filter((n) => n.kind === "refactor-ready"))];
  const sections = SECTIONS.map(({ title, kinds }) => ({ title, lines: shown.filter((n) => kinds.includes(n.kind)).map(itemLine) }));
  const reminders = newestPerTicket(notifications.filter((n) => n.kind === "grill-reminder")).map(itemLine);
  sections.push({ title: GRILL_SECTION, lines: [...reminders, ...grillQueue.map((l) => `• ${l}`)] });

  const count = shown.length + reminders.length;
  const body = sections.filter((s) => s.lines.length > 0).flatMap((s) => ["", `*${s.title}*`, ...s.lines]);
  return { text: [`*${count} waiting on you*`, ...body].join("\n"), sent: notifications.map((n) => n.id) };
}
