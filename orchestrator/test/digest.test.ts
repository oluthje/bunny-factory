// The digest (src/digest.ts): which unsent notifications, at which time, give which Slack DM, or none.
import { describe, expect, it } from "vitest";
import { buildDigest, notificationKind, type Notification } from "../src/digest.ts";

/** Tuesday 10:00 in Copenhagen (CET, UTC+1). */
const tuesday10 = new Date("2026-12-08T09:00:00.000Z");

let seq = 0;
const row = (over: Partial<Notification> = {}): Notification => ({
  id: `n${++seq}`,
  kind: "held",
  ticket: "REC-1",
  task: "implement",
  prUrls: [],
  reason: "The run failed.",
  createdAt: "2026-12-08T08:30:00.000Z",
  ...over,
});

/** The grill queue's lines for these tickets, in order. */
const queue = (...tickets: string[]) => tickets.map((ticket) => ({ ticket, line: `${ticket} is in the queue` }));

const lineWith = (text: string, needle: string) => text.split("\n").find((l) => l.includes(needle)) ?? "";

describe("buildDigest", () => {
  it("shows a run held for Oscar with its ticket link, PR links and the reason", () => {
    const digest = buildDigest({
      now: tuesday10,
      notifications: [
        row({
          id: "a",
          ticket: "REC-7",
          task: "fix-ci",
          prUrls: ["https://github.com/bunnyapp/app/pull/12", "https://github.com/bunnyapp/api/pull/3"],
          reason: "CI is still red after 3 rounds.",
        }),
      ],
    });
    const line = lineWith(digest!.text, "REC-7");
    expect(line).toContain("<https://linear.app/bunnyinc/issue/REC-7|REC-7>");
    expect(line).toContain("fix-ci");
    expect(line).toContain("<https://github.com/bunnyapp/app/pull/12|bunnyapp/app#12>");
    expect(line).toContain("<https://github.com/bunnyapp/api/pull/3|bunnyapp/api#3>");
    expect(line).toContain("CI is still red after 3 rounds.");
    expect(digest!.text).toContain("*Failed or held*");
    expect(digest!.sent).toEqual(["a"]);
  });

  it("shows a bulk PR into main as Refactor ready, with its link", () => {
    const digest = buildDigest({
      now: tuesday10,
      notifications: [row({ kind: "refactor-ready", ticket: "REC-40", task: null, prUrls: ["https://github.com/bunnyapp/app/pull/90"], reason: "Every sub-ticket is closed." })],
    });
    const lines = digest!.text.split("\n");
    const item = lines.findIndex((l) => l.includes("REC-40"));
    expect(lines[item - 1]).toBe("*Refactor ready*");
    expect(lines[item]).toContain("<https://github.com/bunnyapp/app/pull/90|bunnyapp/app#90>");
  });

  it("sends nothing in an hour with no notifications", () => {
    expect(buildDigest({ now: tuesday10, notifications: [] })).toBeNull();
    expect(buildDigest({ now: tuesday10, notifications: [], grillQueue: [], grillQueueShown: ["REC-50"] })).toBeNull();
  });

  it("shows the grill queue on its own once, when no digest has shown it yet", () => {
    const digest = buildDigest({ now: tuesday10, notifications: [], grillQueue: queue("REC-50", "REC-51") })!;
    expect(digest.text.split("\n")).toEqual(["*The grill queue changed*", "", "*Grill queue and reminders*", "• REC-50 is in the queue", "• REC-51 is in the queue"]);
    expect(digest.sent).toEqual([]);
    expect(digest.grillQueue).toEqual(["REC-50", "REC-51"]);
  });

  it("sends nothing for a grill queue the last digest showed, however long it stays", () => {
    expect(buildDigest({ now: tuesday10, notifications: [], grillQueue: queue("REC-50", "REC-51"), grillQueueShown: ["REC-50", "REC-51"] })).toBeNull();
  });

  it("shows the grill queue on its own again when a grill joined it, left it or changed place", () => {
    const shown = ["REC-50", "REC-51"];
    for (const now of [["REC-50", "REC-51", "REC-52"], ["REC-51"], ["REC-51", "REC-50"]]) {
      expect(buildDigest({ now: tuesday10, notifications: [], grillQueue: queue(...now), grillQueueShown: shown })?.grillQueue, now.join()).toEqual(now);
    }
  });

  it("holds a changed grill queue for the next digest in hours", () => {
    expect(buildDigest({ now: new Date("2026-12-12T09:00:00.000Z"), notifications: [], grillQueue: queue("REC-50") })).toBeNull();
    expect(buildDigest({ now: new Date("2026-12-08T19:00:00.000Z"), notifications: [], grillQueue: queue("REC-50") })).toBeNull();
  });

  it("says which grill queue a digest with notifications showed, an empty one too", () => {
    expect(buildDigest({ now: tuesday10, notifications: [row()], grillQueue: queue("REC-50"), grillQueueShown: ["REC-50"] })!.grillQueue).toEqual(["REC-50"]);
    expect(buildDigest({ now: tuesday10, notifications: [row()], grillQueueShown: ["REC-50"] })!.grillQueue).toEqual([]);
  });

  it("sends nothing at a weekend", () => {
    // Saturday and Sunday, 10:00 in Copenhagen.
    expect(buildDigest({ now: new Date("2026-12-12T09:00:00.000Z"), notifications: [row()] })).toBeNull();
    expect(buildDigest({ now: new Date("2026-12-13T09:00:00.000Z"), notifications: [row()] })).toBeNull();
  });

  it("sends from 08:00 through the 18:00 digest in Copenhagen, and not outside", () => {
    const at = (utc: string) => buildDigest({ now: new Date(`2026-12-08T${utc}:00.000Z`), notifications: [row()] });
    expect(at("06:59")).toBeNull(); // 07:59 CET
    expect(at("07:00")).not.toBeNull(); // 08:00
    expect(at("17:00")).not.toBeNull(); // 18:00
    expect(at("18:00")).toBeNull(); // 19:00
    expect(at("22:00")).toBeNull(); // 23:00
  });

  it("follows Copenhagen's summer time", () => {
    // Tuesday 2026-07-07: 08:00 CEST is 06:00 UTC.
    expect(buildDigest({ now: new Date("2026-07-07T05:59:00.000Z"), notifications: [row()] })).toBeNull();
    expect(buildDigest({ now: new Date("2026-07-07T06:00:00.000Z"), notifications: [row()] })).not.toBeNull();
  });

  it("holds overnight and weekend notifications for the next 08:00 digest", () => {
    const overnight = [row({ id: "fri", ticket: "REC-2", createdAt: "2026-12-04T21:00:00.000Z" }), row({ id: "sun", ticket: "REC-3", createdAt: "2026-12-06T12:00:00.000Z" })];
    expect(buildDigest({ now: new Date("2026-12-04T21:00:00.000Z"), notifications: overnight.slice(0, 1) })).toBeNull();
    // Monday 08:00 in Copenhagen.
    const digest = buildDigest({ now: new Date("2026-12-07T07:00:00.000Z"), notifications: overnight });
    expect(digest!.text).toContain("REC-2");
    expect(digest!.text).toContain("REC-3");
    expect(digest!.sent).toEqual(["fri", "sun"]);
  });

  it("groups as Needs your merge, Refactor ready, then Failed or held, and leaves out an empty group", () => {
    const all = buildDigest({
      now: tuesday10,
      notifications: [row({ ticket: "REC-1" }), row({ kind: "refactor-ready", ticket: "REC-2" }), row({ kind: "needs-merge", ticket: "REC-3" })],
    })!.text.split("\n");
    expect(all.filter((l) => /^\*.*\*$/.test(l))).toEqual(["*3 waiting on you*", "*Needs your merge*", "*Refactor ready*", "*Failed or held*"]);
    expect(all[all.indexOf("*Needs your merge*") + 1]).toContain("REC-3");
    expect(all[all.indexOf("*Refactor ready*") + 1]).toContain("REC-2");
    expect(all[all.indexOf("*Failed or held*") + 1]).toContain("REC-1");

    const one = buildDigest({ now: tuesday10, notifications: [row()] })!.text;
    expect(one).not.toContain("Needs your merge");
    expect(one).not.toContain("Refactor ready");
    expect(one).not.toContain("Grill queue");
  });

  it("shows a ticket once, by its newest notification, and marks every one sent", () => {
    const digest = buildDigest({
      now: tuesday10,
      notifications: [
        row({ id: "new", kind: "needs-merge", ticket: "REC-5", reason: "Would merge.", createdAt: "2026-12-08T08:50:00.000Z" }),
        row({ id: "old", kind: "held", ticket: "REC-5", reason: "CI is red.", createdAt: "2026-12-08T08:10:00.000Z" }),
      ],
    })!;
    expect(digest.text.split("\n").filter((l) => l.includes("REC-5"))).toHaveLength(1);
    expect(digest.text).toContain("Would merge.");
    expect(digest.text).not.toContain("Failed or held");
    expect(digest.text).toContain("*1 waiting on you*");
    expect(digest.sent.sort()).toEqual(["new", "old"]);
  });

  it("shows the reason's first line only, as Slack reads it", () => {
    const text = buildDigest({
      now: tuesday10,
      notifications: [row({ reason: "\nNot merging: [bunnyapp/app#3](https://github.com/bunnyapp/app/pull/3) has **red** CI & a <script>.\n\nA long report follows." })],
    })!.text;
    expect(lineWith(text, "REC-1")).toContain("Not merging: bunnyapp/app#3 has *red* CI &amp; a &lt;script&gt;.");
    expect(text).not.toContain("A long report follows.");
  });

  it("cuts a long reason short", () => {
    const text = buildDigest({ now: tuesday10, notifications: [row({ reason: "x".repeat(500) })] })!.text;
    expect(lineWith(text, "REC-1").length).toBeLessThan(300);
    expect(lineWith(text, "REC-1")).toContain("…");
  });

  it("ends with the grill queue and reminders once there are any", () => {
    const lines = buildDigest({
      now: tuesday10,
      notifications: [row(), row({ kind: "grill-reminder", ticket: "REC-60", task: null, reason: "Silent for 2 days." })],
      grillQueue: [{ ticket: "REC-61", line: "REC-61 is next" }],
    })!.text.split("\n");
    const at = lines.indexOf("*Grill queue and reminders*");
    expect(at).toBeGreaterThan(lines.indexOf("*Failed or held*"));
    expect(lines.slice(at + 1)).toEqual([expect.stringContaining("REC-60"), "• REC-61 is next"]);
  });
});

describe("notificationKind", () => {
  it("records a run that ended waiting on Oscar, and nothing for a hand-off or a finished ticket", () => {
    expect(notificationKind("human")).toBe("held");
    expect(notificationKind("human-review")).toBe("needs-merge");
    expect(notificationKind("done")).toBeNull();
    expect(notificationKind("review")).toBeNull();
  });
});
