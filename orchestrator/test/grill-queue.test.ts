// The grill queue (src/grill-queue.ts): Linear's labelled tickets and Oscar's messages in, and out
// what happens to the grills: which one holds the place, what its thread and runner are asked to do,
// and what the digest says. Linear, Slack and the runner (grill-runtime.ts) are stand-ins; the
// decisions (grill-lifecycle.ts) and SQLite are real.
import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.FACTORY_POLL = "on";
process.env.SLACK_OSCAR_USER_ID = "U0OSCAR";
process.env.SLACK_BOT_TOKEN = "xoxb-test";

type Labelled = { id: string; identifier: string; title: string; url: string; description: string; createdAt: string };
const ticket = (n: number, createdAt: string): Labelled => ({ id: `t${n}`, identifier: `REC-${n}`, title: `Candidate ${n}`, url: `https://linear.app/bunnyinc/issue/REC-${n}`, description: "The report card.", createdAt });

/** Linear's open tickets labelled `oscar-factory:grill`, newest first as Linear gives them. */
let labelled: Labelled[] = [];
vi.mock("../src/linear.ts", () => ({ openTicketsWithLabel: async () => labelled }));

/** What the runner and the thread were asked to do, as `<action> <ticket>`. */
const did: string[] = [];
vi.mock("../src/grill-runtime.ts", async () => {
  const { getGrill, moveGrill, updateGrill } = await import("../src/db/index.ts");
  type Row = NonNullable<ReturnType<typeof getGrill>>;
  return {
    inTurn: (_id: string, work: () => Promise<unknown>) => work(),
    openThread: async (grill: Row) => {
      did.push(`${grill.threadTs ? "back in thread" : "open-thread"} ${grill.ticketIdentifier}`);
      updateGrill(grill.id, { channel: "D1", threadTs: `thread-${grill.ticketIdentifier}` });
    },
    startRunner: async (grill: Row) => {
      did.push(`start-runner ${grill.ticketIdentifier}`);
      moveGrill(grill.id, "starting", "warm");
    },
    stopRunner: async (grill: Row) => void did.push(`stop-runner ${grill.ticketIdentifier}`),
    deleteRunner: async (grill: Row) => void did.push(`delete-runner ${grill.ticketIdentifier}`),
    post: async (grill: Row, text: string) => void did.push(`post ${grill.ticketIdentifier}: ${text}`),
    forward: async (grillId: string, text: string) => void did.push(`forward ${getGrill(grillId)!.ticketIdentifier}: ${text}`),
  };
});

const { openGrillInThread, openGrills, unsentNotifications } = await import("../src/db/index.ts");
const { buildDigest } = await import("../src/digest.ts");
const { grillQueueLines } = await import("../src/grill-lifecycle.ts");
const { onGrillMessage, syncGrillQueue } = await import("../src/grill-queue.ts");

const states = () => Object.fromEntries(openGrills().map((g) => [g.ticketIdentifier, g.state]));
const say = (identifier: string, text: string) =>
  onGrillMessage({ kind: "grill message", grill: openGrillInThread("D1", `thread-${identifier}`)!.id, channel: "D1", ts: "1.1", threadTs: `thread-${identifier}`, text });

// One story, in order: the tests share the queue they build.
describe("the grill queue", () => {
  beforeEach(() => void (did.length = 0));

  it("grills the ticket filed first, and queues the other: one thread at a time", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T09:00:00Z") });
    labelled = [ticket(2, "2026-12-02T10:00:00.000Z"), ticket(1, "2026-12-01T10:00:00.000Z")];
    expect(await syncGrillQueue()).toEqual({ queued: ["REC-1", "REC-2"], ended: [], promoted: "REC-1", reminded: [] });
    expect(did).toEqual(["open-thread REC-1", "start-runner REC-1"]);
    expect(states()).toEqual({ "REC-1": "warm", "REC-2": "queued" });
  });

  it("does nothing more while the first grill is active, however often it syncs", async () => {
    expect(await syncGrillQueue()).toBeNull();
    expect(did).toEqual([]);
  });

  it("takes Oscar's message in the thread to the grill's session", async () => {
    await say("REC-1", "why is this a smell?");
    expect(did).toEqual(["forward REC-1: why is this a smell?"]);
  });

  it('sends the active grill to the back of the queue on "skip", and opens the next one\'s thread', async () => {
    await say("REC-1", "skip");
    expect(did).toEqual(["stop-runner REC-1", expect.stringContaining("post REC-1: _Skipped"), "open-thread REC-2", "start-runner REC-2"]);
    expect(states()).toEqual({ "REC-1": "queued", "REC-2": "warm" });
  });

  it("keeps a skipped grill behind every ticket filed before the skip, one labelled afterwards included", async () => {
    labelled = [ticket(3, "2026-12-03T10:00:00.000Z"), ...labelled];
    expect((await syncGrillQueue())?.queued).toEqual(["REC-3"]);
    expect(grillQueueLines(openGrills(), new Date()).map((l) => l.match(/REC-\d+/)![0])).toEqual(["REC-2", "REC-3", "REC-1"]);
  });

  it("reminds Oscar in the digest after 2 days of silence on the active grill, with the queue, and cancels nothing", async () => {
    vi.setSystemTime(new Date("2026-12-09T09:30:00Z"));
    expect((await syncGrillQueue())?.reminded).toEqual(["REC-2"]);
    expect(states()).toEqual({ "REC-1": "queued", "REC-2": "warm", "REC-3": "queued" });
    const digest = buildDigest({ now: new Date(), notifications: unsentNotifications(), grillQueue: grillQueueLines(openGrills(), new Date()) })!;
    const section = digest.text.slice(digest.text.indexOf("*Grill queue and reminders*")).split("\n");
    expect(section[1]).toMatch(/^• <https:\/\/linear\.app\/bunnyinc\/issue\/REC-2\|REC-2> — No message in this grill for 2 days/);
    expect(section.slice(2)).toEqual([
      "• <https://linear.app/bunnyinc/issue/REC-2|REC-2> Candidate 2 — in its thread, last message 2d ago",
      "• <https://linear.app/bunnyinc/issue/REC-3|REC-3> Candidate 3 — queued",
      "• <https://linear.app/bunnyinc/issue/REC-1|REC-1> Candidate 1 — queued",
    ]);
    // Not again an hour later.
    vi.setSystemTime(new Date("2026-12-09T10:30:00Z"));
    expect(await syncGrillQueue()).toBeNull();
  });

  it("ends the active grill when its ticket is closed or unlabelled in Linear, deletes its runner and promotes the next", async () => {
    labelled = labelled.filter((t) => t.identifier !== "REC-2");
    expect(await syncGrillQueue()).toEqual({ queued: [], ended: ["REC-2"], promoted: "REC-3", reminded: [] });
    expect(did).toEqual(["delete-runner REC-2", expect.stringContaining("post REC-2: _The ticket was closed"), "open-thread REC-3", "start-runner REC-3"]);
    expect(states()).toEqual({ "REC-1": "queued", "REC-3": "warm" });
  });

  it("brings a skipped grill back in the thread it has, once the grills ahead of it have ended", async () => {
    labelled = labelled.filter((t) => t.identifier === "REC-1");
    expect(await syncGrillQueue()).toEqual({ queued: [], ended: ["REC-3"], promoted: "REC-1", reminded: [] });
    expect(did.slice(-2)).toEqual(["back in thread REC-1", "start-runner REC-1"]);
    expect(states()).toEqual({ "REC-1": "warm" });
  });
});
