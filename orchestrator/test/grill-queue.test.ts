// The grill queue (src/grill-queue.ts): Linear's labelled tickets, Oscar's messages and his clicks
// on a settled grill's buttons in, and out what happens to the grills: which one holds the place,
// what its thread, its runner and its ticket are asked to do, and what the digest says. Linear,
// Slack and the runner (grill-runtime.ts) are stand-ins; the decisions (grill-lifecycle.ts,
// grill-decision.ts) and SQLite are real.
import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.FACTORY_POLL = "on";
process.env.SLACK_OSCAR_USER_ID = "U0OSCAR";
process.env.SLACK_BOT_TOKEN = "xoxb-test";
process.env.GRILL_LINEAR_SECRET = "grill-linear-key";
// Before the orchestrator's modules load: this is when this orchestrator started.
vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T09:00:00Z") });

type Labelled = { id: string; identifier: string; title: string; url: string; description: string; createdAt: string };
const ticket = (n: number, createdAt: string): Labelled => ({ id: `t${n}`, identifier: `REC-${n}`, title: `Candidate ${n}`, url: `https://linear.app/bunnyinc/issue/REC-${n}`, description: "The report card.", createdAt });

/** Linear's open tickets labelled `oscar-factory:grill`, newest first as Linear gives them. */
let labelled: Labelled[] = [];
type Child = { id: string; identifier: string; title: string; url: string; description: string; labels: string[]; state: "open" | "done" | "cancelled" };
/** Each ticket's sub-tickets in Linear, by the parent's id. */
const children: Record<string, Child[]> = {};
const child = (n: number, labels: string[]): Child => ({ id: `t${n}`, identifier: `REC-${n}`, title: `Slice ${n}`, url: `https://linear.app/bunnyinc/issue/REC-${n}`, description: "", labels, state: "open" });
const named = (id: string) => `REC-${id.slice(1)}`;
vi.mock("../src/linear.ts", () => ({
  openTicketsWithLabel: async () => labelled,
  describedTicket: async (identifier: string) => labelled.find((t) => t.identifier === identifier) ?? null,
  subTickets: async (ticketId: string) => children[ticketId] ?? [],
  applyLabels: async (ticketId: string, change: { add: string[]; remove: string[] }) => {
    if (refused === named(ticketId)) throw new Error("Linear is down");
    did.push(`labels ${named(ticketId)}: +${change.add.join(",")} -${change.remove.join(",")}`);
    for (const c of Object.values(children).flat().filter((c) => c.id === ticketId)) c.labels = [...c.labels.filter((l) => !change.remove.includes(l)), ...change.add];
  },
  cancelTicket: async (ticketId: string) => {
    if (linearDown) throw new Error("Linear is down");
    did.push(`cancel-ticket ${named(ticketId)}`);
    labelled = labelled.filter((t) => t.id !== ticketId);
  },
}));
vi.mock("../src/slack.ts", () => ({ replaceMessage: async (channel: string, ts: string, text: string) => void did.push(`buttons ${channel} ${ts} become: ${text}`) }));

/** Linear refuses to cancel a ticket. */
let linearDown = false;
/** What else happens while a runner starts: nothing, until a test says. */
let whileStarting: () => Promise<void> = async () => {};
/** The ticket Linear refuses to label, by its identifier. */
let refused: string | null = null;
/** What the runner, the thread and the ticket were asked to do, as `<action> <ticket>`. */
const did: string[] = [];
/** What the grill's session does in Linear when it gets a message: nothing, until a test says. */
let session: (text: string) => boolean = () => true;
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
      await whileStarting();
      moveGrill(grill.id, "starting", "warm");
    },
    stopRunner: async (grill: Row) => void did.push(`stop-runner ${grill.ticketIdentifier}`),
    deleteRunner: async (grill: Row) => void did.push(`delete-runner ${grill.ticketIdentifier}`),
    post: async (grill: Row, text: string) => void did.push(`post ${grill.ticketIdentifier}: ${text}`),
    forward: async (grillId: string, text: string) => {
      did.push(`forward ${getGrill(grillId)!.ticketIdentifier}: ${text}`);
      return session(text);
    },
    offer: async (grill: Row) => void did.push(`offer ${grill.ticketIdentifier}`),
  };
});

const { grillQueueShown, markNotificationsSent, moveGrill, openGrillInThread, openGrills, promoteGrill, recordGrill, recordGrillQueueShown, unsentNotifications } = await import("../src/db/index.ts");
const { buildDigest } = await import("../src/digest.ts");
const { grillQueueLines } = await import("../src/grill-lifecycle.ts");
const { onGrillButton, onGrillMessage, syncGrillQueue } = await import("../src/grill-queue.ts");
const { getGrill } = await import("../src/db/index.ts");

const states = () => Object.fromEntries(openGrills().map((g) => [g.ticketIdentifier, g.state]));
const say = (identifier: string, text: string, files: { name: string | null }[] = []) =>
  onGrillMessage({ kind: "grill message", grill: openGrillInThread("D1", `thread-${identifier}`)!.id, channel: "D1", ts: "1.1", threadTs: `thread-${identifier}`, text, files });

/** The digest an hourly clock would send now, from what the database holds. */
const nextDigest = () => buildDigest({ now: new Date(), notifications: unsentNotifications(), grillQueue: grillQueueLines(openGrills(), new Date()), grillQueueShown: grillQueueShown() });

const click = (grill: string, action: "approve" | "reject" | "keep-grilling") => onGrillButton({ kind: "grill button", grill, action, channel: "D1", messageTs: "7.7" });
const grillFor = (identifier: string) => openGrillInThread("D1", `thread-${identifier}`)!.id;
/** Moves a grill as an orchestrator that has since gone did: before this one started. */
const byAGoneOrchestrator = (move: () => void) => {
  const now = Date.now();
  vi.setSystemTime(new Date("2026-12-07T08:00:00Z"));
  move();
  vi.setSystemTime(now);
};
/** Checks what was done against how each should start: a prompt to the session is long. */
const expectDid = (starts: string[]) => {
  expect(did.map((d, i) => (starts[i] !== undefined && d.startsWith(starts[i]!) ? starts[i] : d))).toEqual(starts);
};

// One story, in order: the tests share the queue they build.
describe("the grill queue", () => {
  beforeEach(() => void (did.length = 0));

  it("grills the ticket filed first, and queues the other: one thread at a time", async () => {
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

  it("takes a message Oscar sent with a file to the session too, and says the file can't be seen", async () => {
    await say("REC-1", "this screen", [{ name: "invoice.png" }]);
    expect(did).toEqual([expect.stringMatching(/^forward REC-1: this screen\n\n\[Oscar sent 1 file with this message: invoice\.png\. You can't see it/)]);
  });

  it('sends the active grill to the back of the queue on "skip", and opens the next one\'s thread', async () => {
    await say("REC-1", "skip");
    expect(did).toEqual(["stop-runner REC-1", expect.stringContaining("post REC-1: _Skipped"), "open-thread REC-2", "start-runner REC-2"]);
    expect(states()).toEqual({ "REC-1": "queued", "REC-2": "warm" });
  });

  it("keeps a skipped grill behind every ticket filed before the skip, one labelled afterwards included", async () => {
    labelled = [ticket(3, "2026-12-03T10:00:00.000Z"), ...labelled];
    expect((await syncGrillQueue())?.queued).toEqual(["REC-3"]);
    expect(grillQueueLines(openGrills(), new Date()).map((l) => l.ticket)).toEqual(["REC-2", "REC-3", "REC-1"]);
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
    // Nor the queue that digest showed, which is as it was.
    markNotificationsSent(digest.sent);
    recordGrillQueueShown(digest.grillQueue);
    expect(nextDigest()).toBeNull();
  });

  it("ends the active grill when its ticket is closed or unlabelled in Linear, deletes its runner and promotes the next", async () => {
    labelled = labelled.filter((t) => t.identifier !== "REC-2");
    expect(await syncGrillQueue()).toEqual({ queued: [], ended: ["REC-2"], promoted: "REC-3", reminded: [] });
    expect(did).toEqual(["delete-runner REC-2", expect.stringContaining("post REC-2: _The ticket was closed"), "open-thread REC-3", "start-runner REC-3"]);
    expect(states()).toEqual({ "REC-1": "queued", "REC-3": "warm" });
  });

  it("shows the queue in the next digest once it has changed, with nothing else to say, and only once", () => {
    const digest = nextDigest()!;
    expect(digest.text.split("\n")).toEqual([
      "*The grill queue changed*",
      "",
      "*Grill queue and reminders*",
      expect.stringMatching(/^• <https:\/\/linear\.app\/bunnyinc\/issue\/REC-3\|REC-3> Candidate 3 — in its thread/),
      "• <https://linear.app/bunnyinc/issue/REC-1|REC-1> Candidate 1 — queued",
    ]);
    recordGrillQueueShown(digest.grillQueue);
    expect(nextDigest()).toBeNull();
  });

  it("brings a skipped grill back in the thread it has, once the grills ahead of it have ended", async () => {
    labelled = labelled.filter((t) => t.identifier === "REC-1");
    expect(await syncGrillQueue()).toEqual({ queued: [], ended: ["REC-3"], promoted: "REC-1", reminded: [] });
    expect(did.slice(-2)).toEqual(["back in thread REC-1", "start-runner REC-1"]);
    expect(states()).toEqual({ "REC-1": "warm" });
  });

  it("goes on with the grill when Oscar clicks Keep grilling, and takes the buttons off", async () => {
    await click(grillFor("REC-1"), "keep-grilling");
    expect(did).toEqual(["buttons D1 7.7 become: :speech_balloon: *Keep grilling*", expect.stringMatching(/^forward REC-1: <runner-note>Oscar clicked Keep grilling/)]);
    expect(states()).toEqual({ "REC-1": "warm" });
  });

  it("goes back to the grill and offers the buttons again when Oscar approves but the session writes no spec", async () => {
    await click(grillFor("REC-1"), "approve");
    expectDid([
      "buttons D1 7.7 become: :white_check_mark: *Approved*",
      "forward REC-1: <runner-note>Oscar clicked Approve. Write the spec n",
      "post REC-1: :warning: Approving didn't finish: the ticket's descri",
      "labels REC-1: +oscar-factory:grill -oscar-factory:bulk,oscar-factory:skip-review",
      "post REC-1: :warning: The spec and the tickets weren't finished. T",
      "offer REC-1",
    ]);
    expect(states()).toEqual({ "REC-1": "warm" });
  });

  it("puts the ticket's labels back as they were when the spec was written and the ticket labelled, but no sub-ticket was filed", async () => {
    session = (text) => {
      if (text.includes("to-spec")) labelled = labelled.map((t) => ({ ...t, description: "## Problem Statement\n\nThe builder does three jobs." }));
      return true;
    };
    await click(grillFor("REC-1"), "approve");
    expectDid([
      "buttons D1 7.7 become: :white_check_mark: *Approved*",
      "forward REC-1: <runner-note>Oscar clicked Approve. Write the spec n",
      "labels REC-1: +oscar-factory:bulk,oscar-factory:skip-review -oscar-factory:grill",
      "forward REC-1: <runner-note>The spec is in REC-1, which the factory",
      "post REC-1: :warning: Approving didn't finish: no sub-ticket was f",
      "labels REC-1: +oscar-factory:grill -oscar-factory:bulk,oscar-factory:skip-review",
      "post REC-1: :warning: The spec and the tickets weren't finished. T",
      "offer REC-1",
    ]);
    expect(states()).toEqual({ "REC-1": "warm" });
  });

  it("takes the implement label back off the sub-tickets when not all of them could be labelled: no sub-ticket runs under a grill that is still open", async () => {
    session = (text) => {
      if (text.includes("to-tickets")) children.t1 = [child(11, []), child(12, [])];
      return true;
    };
    refused = "REC-12";
    await click(grillFor("REC-1"), "approve");
    refused = null;
    expectDid([
      "buttons D1 7.7 become: :white_check_mark: *Approved*",
      "forward REC-1: <runner-note>Oscar clicked Approve. Write the spec n",
      "labels REC-1: +oscar-factory:bulk,oscar-factory:skip-review -oscar-factory:grill",
      "forward REC-1: <runner-note>The spec is in REC-1, which the factory",
      "labels REC-11: +oscar-factory:implement -",
      "post REC-1: :warning: Approving didn't finish: Linear is down",
      "labels REC-1: +oscar-factory:grill -oscar-factory:bulk,oscar-factory:skip-review",
      "labels REC-11: + -oscar-factory:implement",
      "post REC-1: :warning: The spec and the tickets weren't finished. T",
      "offer REC-1",
    ]);
    expect(children.t1!.map((c) => c.labels)).toEqual([[], []]);
    expect(states()).toEqual({ "REC-1": "warm" });
  });

  it("approves: the spec, then the ticket's labels, then the sub-tickets labelled for implement, then the links, and the next grill", async () => {
    labelled = [ticket(4, "2026-12-09T08:00:00.000Z"), ...labelled];
    await syncGrillQueue();
    did.length = 0;
    session = (text) => {
      if (text.includes("to-tickets")) children.t1 = [child(11, ["oscar-factory:implement"]), child(12, [])];
      return true;
    };
    const id = grillFor("REC-1");
    await click(id, "approve");
    expectDid([
      "buttons D1 7.7 become: :white_check_mark: *Approved*",
      "forward REC-1: <runner-note>Oscar clicked Approve. Write the spec n",
      "labels REC-1: +oscar-factory:bulk,oscar-factory:skip-review -oscar-factory:grill",
      "forward REC-1: <runner-note>The spec is in REC-1, which the factory",
      "labels REC-12: +oscar-factory:implement -",
      "post REC-1: :white_check_mark: *Approved.* The spec is in <https:/",
      "delete-runner REC-1",
      "open-thread REC-4",
      "start-runner REC-4",
    ]);
    const links = did.find((d) => d.startsWith("post REC-1: :white_check_mark:"))!;
    for (const identifier of ["REC-1", "REC-11", "REC-12"]) expect(links, identifier).toContain(`<https://linear.app/bunnyinc/issue/${identifier}|${identifier}>`);
    expect(getGrill(id)!.state).toBe("done");
    expect(states()).toEqual({ "REC-4": "warm" });
  });

  it("leaves an approved grill ended when Linear then shows its ticket without the grill label", async () => {
    labelled = labelled.filter((t) => t.identifier !== "REC-1");
    expect(await syncGrillQueue()).toBeNull();
  });

  it("keeps the grill open with new buttons when Oscar rejects but the ticket can't be cancelled, and never queues its ticket again", async () => {
    labelled = [ticket(5, "2026-12-09T09:00:00.000Z"), ...labelled];
    await syncGrillQueue();
    did.length = 0;
    linearDown = true;
    await click(grillFor("REC-4"), "reject");
    linearDown = false;
    expectDid(["buttons D1 7.7 become: :x: *Rejected*", "post REC-4: :warning: That didn't work: Linear is down", "post REC-4: :warning: The ticket couldn't be cancelled", "offer REC-4"]);
    expect(await syncGrillQueue()).toBeNull();
    expect(states()).toEqual({ "REC-4": "warm", "REC-5": "queued" });
  });

  it("rejects: the ticket is cancelled, then the runner deleted, and the next grill starts", async () => {
    const id = grillFor("REC-4");
    await click(id, "reject");
    expect(did).toEqual(["buttons D1 7.7 become: :x: *Rejected*", "cancel-ticket REC-4", "delete-runner REC-4", expect.stringContaining("post REC-4: _Rejected"), "open-thread REC-5", "start-runner REC-5"]);
    expect(getGrill(id)!.state).toBe("rejected");
    expect(states()).toEqual({ "REC-5": "warm" });
  });

  it("approves a grill whose runner was stopped, though the queue syncs while the runner starts: one sequence, and the grill ends", async () => {
    const id = grillFor("REC-5");
    moveGrill(id, "warm", "stopped");
    session = (text) => {
      if (text.includes("to-spec")) labelled = labelled.map((t) => ({ ...t, description: "## Problem Statement\n\nThe exporter is two modules." }));
      if (text.includes("to-tickets")) children.t5 = [child(51, [])];
      return true;
    };
    whileStarting = async () => void (await syncGrillQueue());
    await click(id, "approve");
    whileStarting = async () => {};
    expectDid([
      "buttons D1 7.7 become: :white_check_mark: *Approved*",
      "start-runner REC-5",
      "forward REC-5: <runner-note>Oscar clicked Approve. Write the spec n",
      "labels REC-5: +oscar-factory:bulk,oscar-factory:skip-review -oscar-factory:grill",
      "forward REC-5: <runner-note>The spec is in REC-5, which the factory",
      "labels REC-51: +oscar-factory:implement -",
      "post REC-5: :white_check_mark: *Approved.* The spec is in <https:/",
      "delete-runner REC-5",
    ]);
    expect(getGrill(id)!.state).toBe("done");
    labelled = [];
  });

  it("opens the thread and starts the runner of a grill an orchestrator that is gone had promoted but opened no thread for, and keeps the queue behind it", async () => {
    labelled = [ticket(7, "2026-12-09T10:10:00.000Z"), ticket(6, "2026-12-09T10:00:00.000Z")];
    const left = recordGrill({ ticketId: "t6", ticketIdentifier: "REC-6", ticketTitle: "Candidate 6", queuedAt: "2026-12-09T10:00:00.000Z" });
    byAGoneOrchestrator(() => promoteGrill(left.id));
    expect(await syncGrillQueue()).toEqual({ queued: ["REC-7"], ended: [], promoted: null, reminded: [] });
    expect(did).toEqual(["open-thread REC-6", "start-runner REC-6"]);
    expect(states()).toEqual({ "REC-6": "warm", "REC-7": "queued" });
  });

  it("starts the runner of a grill left starting in its thread by an orchestrator that is gone, and opens no second thread", async () => {
    const id = grillFor("REC-6");
    byAGoneOrchestrator(() => void (moveGrill(id, "warm", "stopped"), moveGrill(id, "stopped", "starting")));
    await syncGrillQueue();
    expect(did).toEqual(["start-runner REC-6"]);
    expect(states()).toEqual({ "REC-6": "warm", "REC-7": "queued" });
  });

  it("takes back an approve sequence an orchestrator that is gone was running, and offers the buttons again", async () => {
    const id = grillFor("REC-6");
    byAGoneOrchestrator(() => moveGrill(id, "warm", "approving"));
    await syncGrillQueue();
    expectDid(["labels REC-6: +oscar-factory:grill -oscar-factory:bulk,oscar-factory:skip-review", "post REC-6: :warning: The spec and the tickets weren't finished. T", "offer REC-6"]);
    expect(states()).toEqual({ "REC-6": "warm", "REC-7": "queued" });
  });

  it("does nothing on a click that comes after the grill ended, but says so where the buttons were", async () => {
    const ended = openGrills().length;
    await onGrillButton({ kind: "grill button", grill: "no-such-grill", action: "approve", channel: "D1", messageTs: "7.7" });
    expect(did).toEqual(["buttons D1 7.7 become: _This grill has ended._"]);
    expect(openGrills()).toHaveLength(ended);
  });
});
