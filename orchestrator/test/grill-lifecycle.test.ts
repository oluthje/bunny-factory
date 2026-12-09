// A grill's lifecycle (src/grill-lifecycle.ts): a state plus an event give the next state and the
// actions to take, and the queue gives which grill is up next.
import { describe, expect, it } from "vitest";
import { grillQueueLines, grillStep, idleGrills, leftBehind, leftoverGrillSandboxes, nextUp, queueChanges, queueMayChange, reminderDue, WAKING, type GrillEvent, type GrillState } from "../src/grill-lifecycle.ts";

const AT = Date.parse("2026-12-08T12:00:00Z");
const minutesAgo = (n: number) => new Date(AT - n * 60_000).toISOString();
const daysAgo = (n: number) => minutesAgo(n * 24 * 60);

const message = (text: string): GrillEvent => ({ kind: "message", text });
/** What the actions do, in order, without their texts. */
const does = (state: GrillState, event: GrillEvent) => grillStep(state, event).actions.map((a) => a.do);
const ACTIVE = ["starting", "warm", "stopped"] as const;
const EVENTS: GrillEvent[] = [
  { kind: "promoted" },
  message("hello"),
  message("skip"),
  { kind: "button", action: "approve" },
  { kind: "button", action: "reject" },
  { kind: "button", action: "keep-grilling" },
  { kind: "approve finished", ok: true },
  { kind: "reject finished", ok: true },
  { kind: "idle timeout" },
  { kind: "runner started" },
  { kind: "runner exited" },
  { kind: "ticket closed" },
  { kind: "orchestrator restarted", thread: true },
];

describe("grillStep: the queue", () => {
  it("opens the thread and starts the runner when a queued grill is promoted", () => {
    expect(grillStep("queued", { kind: "promoted" })).toEqual({ state: "starting", actions: [{ do: "open-thread" }, { do: "start-runner" }] });
  });

  it("never promotes a grill that isn't queued", () => {
    for (const state of [...ACTIVE, "approving", "done", "rejected"] as const) expect(grillStep(state, { kind: "promoted" }), state).toEqual({ state, actions: [] });
  });

  it("tells Oscar a queued grill is waiting its turn when he writes in its thread, and forwards nothing", () => {
    const step = grillStep("queued", message("one more thing"));
    expect(step.state).toBe("queued");
    expect(step.actions).toEqual([{ do: "post", text: expect.stringContaining("queue") }]);
  });
});

describe("grillStep: Oscar's message", () => {
  it("forwards a message straight to a warm grill's session", () => {
    expect(grillStep("warm", message("why is this a smell?"))).toEqual({ state: "warm", actions: [{ do: "forward", text: "why is this a smell?" }] });
  });

  it("tells the session how many files Oscar sent with a message, by name, and that it can't see them", () => {
    const [forward] = grillStep("warm", { kind: "message", text: "this screen", files: [{ name: "invoice.png" }, { name: "export.csv" }] }).actions;
    expect(forward).toEqual({
      do: "forward",
      text: "this screen\n\n[Oscar sent 2 files with this message: invoice.png, export.csv. You can't see them: the runner can't reach Slack. Tell him so, and ask for what you need from them as text.]",
    });
  });

  it("tells the session of a file sent with no text, and of one Slack gave no name for", () => {
    expect(grillStep("warm", { kind: "message", text: "", files: [{ name: null }] }).actions).toEqual([
      { do: "forward", text: "[Oscar sent 1 file with this message. You can't see it: the runner can't reach Slack. Tell him so, and ask for what you need from it as text.]" },
    ]);
    const [forward] = grillStep("warm", { kind: "message", text: "", files: [{ name: "a.png" }, { name: null }, { name: null }] }).actions;
    expect(forward).toMatchObject({ text: expect.stringContaining("[Oscar sent 3 files with this message: a.png and 2 with no name.") });
  });

  it('still skips on "skip" sent with a file', () => {
    expect(grillStep("warm", { kind: "message", text: "skip", files: [{ name: "a.png" }] }).state).toBe("queued");
  });

  it("says it's waking up, starts the runner and then forwards, for a grill whose runner is stopped", () => {
    expect(grillStep("stopped", message("hi"))).toEqual({
      state: "starting",
      actions: [{ do: "post", text: WAKING }, { do: "start-runner" }, { do: "forward", text: "hi" }],
    });
    expect(WAKING).toContain("waking up");
  });

  it("says it's waking up and forwards, without a second start, for a grill whose runner is already starting", () => {
    expect(grillStep("starting", message("hi"))).toEqual({ state: "starting", actions: [{ do: "post", text: WAKING }, { do: "forward", text: "hi" }] });
  });

  it("holds a message that arrives while the approve sequence runs, and says so", () => {
    const step = grillStep("approving", message("wait"));
    expect(step.state).toBe("approving");
    expect(step.actions.map((a) => a.do)).toEqual(["post"]);
  });
});

describe("grillStep: skip", () => {
  it("sends the active grill to the back of the queue, stops its runner and promotes the next", () => {
    expect(does("warm", message("skip"))).toEqual(["stop-runner", "post", "promote-next"]);
    expect(grillStep("warm", message("skip")).state).toBe("queued");
    expect(grillStep("starting", message("skip")).state).toBe("queued");
    expect(does("starting", message("skip"))).toEqual(["stop-runner", "post", "promote-next"]);
  });

  it("has no runner to stop when the skipped grill's is stopped already", () => {
    expect(grillStep("stopped", message("skip")).state).toBe("queued");
    expect(does("stopped", message("skip"))).toEqual(["post", "promote-next"]);
  });

  it("reads skip whatever its case, spaces or full stop, and nothing longer", () => {
    for (const text of ["Skip", "  skip  ", "SKIP.", "skip!"]) expect(grillStep("warm", message(text)).state, text).toBe("queued");
    for (const text of ["skip the second question", "don't skip", "skipping"]) expect(does("warm", message(text)), text).toEqual(["forward"]);
  });

  it("forwards nothing of a skip to the session", () => {
    for (const state of ACTIVE) expect(does(state, message("skip")), state).not.toContain("forward");
  });
});

describe("grillStep: the runner", () => {
  it("stops a warm grill's runner on the idle timeout", () => {
    expect(grillStep("warm", { kind: "idle timeout" })).toEqual({ state: "stopped", actions: [{ do: "stop-runner" }] });
  });

  it("leaves every other grill alone on the idle timeout, the approve sequence included", () => {
    for (const state of ["queued", "starting", "stopped", "approving", "done", "rejected"] as const) {
      expect(grillStep(state, { kind: "idle timeout" }), state).toEqual({ state, actions: [] });
    }
  });

  it("is warm once its runner has started", () => {
    expect(grillStep("starting", { kind: "runner started" })).toEqual({ state: "warm", actions: [] });
  });

  it("stays approving when its runner starts under the approve sequence", () => {
    expect(grillStep("approving", { kind: "runner started" })).toEqual({ state: "approving", actions: [] });
  });

  it("is stopped when its runner exits or doesn't start: the next message starts it again", () => {
    expect(grillStep("warm", { kind: "runner exited" })).toEqual({ state: "stopped", actions: [] });
    expect(grillStep("starting", { kind: "runner exited" })).toEqual({ state: "stopped", actions: [] });
    expect(grillStep("stopped", message("still there?")).actions).toContainEqual({ do: "start-runner" });
  });

  it("stays queued, or ended, whatever its runner does", () => {
    for (const state of ["queued", "done", "rejected"] as const) {
      expect(grillStep(state, { kind: "runner exited" }), state).toEqual({ state, actions: [] });
      expect(grillStep(state, { kind: "runner started" }), state).toEqual({ state, actions: [] });
    }
  });
});

describe("grillStep: approve", () => {
  it("runs the approve sequence when Oscar approves an active grill", () => {
    expect(grillStep("warm", { kind: "button", action: "approve" })).toEqual({ state: "approving", actions: [{ do: "approve" }] });
    expect(grillStep("starting", { kind: "button", action: "approve" })).toEqual({ state: "approving", actions: [{ do: "approve" }] });
  });

  it("starts a stopped runner first: the sequence runs in the grill's session", () => {
    expect(grillStep("stopped", { kind: "button", action: "approve" })).toEqual({ state: "approving", actions: [{ do: "start-runner" }, { do: "approve" }] });
  });

  it("ends the grill, deletes its runner and promotes the next when the sequence finishes", () => {
    expect(grillStep("approving", { kind: "approve finished", ok: true })).toEqual({ state: "done", actions: [{ do: "delete-runner" }, { do: "promote-next" }] });
  });

  it("takes back what the sequence set in Linear, goes back to the grill, says so and offers the buttons again, when the sequence fails", () => {
    const step = grillStep("approving", { kind: "approve finished", ok: false });
    expect(step.state).toBe("warm");
    expect(step.actions.map((a) => a.do)).toEqual(["unapprove", "post", "offer"]);
  });

  it("ignores a second click while the sequence runs", () => {
    for (const action of ["approve", "reject", "keep-grilling"] as const) expect(grillStep("approving", { kind: "button", action })).toEqual({ state: "approving", actions: [] });
  });
});

describe("grillStep: reject and keep grilling", () => {
  it("cancels the ticket first when Oscar rejects, and keeps the grill open until that's done: an open labelled ticket with no grill would be queued again", () => {
    for (const state of ACTIVE) expect(grillStep(state, { kind: "button", action: "reject" }), state).toEqual({ state, actions: [{ do: "cancel-ticket" }] });
  });

  it("ends the grill, deletes the runner and promotes the next once the ticket is cancelled", () => {
    for (const state of ACTIVE) {
      expect(grillStep(state, { kind: "reject finished", ok: true }).state, state).toBe("rejected");
      expect(does(state, { kind: "reject finished", ok: true }), state).toEqual(["delete-runner", "post", "promote-next"]);
    }
  });

  it("stays open, says so and offers the buttons again, when the ticket couldn't be cancelled", () => {
    for (const state of ACTIVE) {
      expect(grillStep(state, { kind: "reject finished", ok: false }).state, state).toBe(state);
      expect(does(state, { kind: "reject finished", ok: false }), state).toEqual(["post", "offer"]);
    }
  });

  it("takes the end of a reject from no grill that isn't active", () => {
    for (const state of ["queued", "approving", "done", "rejected"] as const) expect(grillStep(state, { kind: "reject finished", ok: true }), state).toEqual({ state, actions: [] });
  });

  it("tells the session to go on when Oscar keeps grilling, waking the runner as a message would", () => {
    expect(grillStep("warm", { kind: "button", action: "keep-grilling" })).toEqual({ state: "warm", actions: [{ do: "forward", text: expect.stringMatching(/keep grilling/i) }] });
    expect(grillStep("stopped", { kind: "button", action: "keep-grilling" }).state).toBe("starting");
    expect(does("stopped", { kind: "button", action: "keep-grilling" })).toEqual(["post", "start-runner", "forward"]);
  });

  it("ignores a click on a grill that isn't active", () => {
    for (const state of ["queued", "done", "rejected"] as const) {
      for (const action of ["approve", "reject", "keep-grilling"] as const) expect(grillStep(state, { kind: "button", action }), `${state} ${action}`).toEqual({ state, actions: [] });
    }
  });
});

describe("grillStep: a ticket closed or unlabelled outside Slack", () => {
  it("ends the active grill, deletes its runner, says so in the thread and promotes the next", () => {
    for (const state of ACTIVE) {
      expect(grillStep(state, { kind: "ticket closed" }).state, state).toBe("done");
      expect(does(state, { kind: "ticket closed" }), state).toEqual(["delete-runner", "post", "promote-next"]);
    }
  });

  it("takes a queued grill out of the queue, with the runner a skipped one may have", () => {
    expect(grillStep("queued", { kind: "ticket closed" })).toEqual({ state: "done", actions: [{ do: "delete-runner" }] });
  });

  it("leaves a grill being approved: the approve sequence takes the label off itself", () => {
    expect(grillStep("approving", { kind: "ticket closed" })).toEqual({ state: "approving", actions: [] });
  });
});

describe("grillStep: a grill left mid-step by an orchestrator that is gone", () => {
  it("opens the thread and starts the runner of a grill left starting with no thread, as its promotion would have", () => {
    expect(grillStep("starting", { kind: "orchestrator restarted", thread: false })).toEqual({ state: "starting", actions: [{ do: "open-thread" }, { do: "start-runner" }] });
  });

  it("starts the runner of a grill left starting in its thread, and opens no second thread", () => {
    expect(grillStep("starting", { kind: "orchestrator restarted", thread: true })).toEqual({ state: "starting", actions: [{ do: "start-runner" }] });
  });

  it("takes back the approve sequence nobody is running, goes back to the grill and offers the buttons again", () => {
    const step = grillStep("approving", { kind: "orchestrator restarted", thread: true });
    expect(step.state).toBe("warm");
    expect(step.actions.map((a) => a.do)).toEqual(["unapprove", "post", "offer"]);
  });

  it("leaves every grill that wasn't mid-step", () => {
    for (const state of ["queued", "warm", "stopped", "done", "rejected"] as const) expect(grillStep(state, { kind: "orchestrator restarted", thread: true }), state).toEqual({ state, actions: [] });
  });
});

describe("leftBehind", () => {
  const STARTED = minutesAgo(30);
  const grill = (state: GrillState, stateAt: string) => ({ state, stateAt });

  it("is true for a grill starting or approving since before this orchestrator started: whoever was at it is gone", () => {
    for (const state of ["starting", "approving"] as const) expect(leftBehind(grill(state, minutesAgo(31)), STARTED), state).toBe(true);
  });

  it("is false for a grill this orchestrator moved there itself, however long ago", () => {
    for (const state of ["starting", "approving"] as const) {
      expect(leftBehind(grill(state, STARTED), STARTED), state).toBe(false);
      expect(leftBehind(grill(state, minutesAgo(29)), STARTED), state).toBe(false);
    }
  });

  it("is false for a grill nobody is in the middle of", () => {
    for (const state of ["queued", "warm", "stopped", "done", "rejected"] as const) expect(leftBehind(grill(state, daysAgo(3)), STARTED), state).toBe(false);
  });

  it("is true for a grill mid-step whose row is older than the record of when it got there", () => {
    expect(leftBehind(grill("starting", ""), STARTED)).toBe(true);
  });
});

describe("grillStep: an ended grill", () => {
  it("stays ended and does nothing, whatever happens", () => {
    for (const state of ["done", "rejected"] as const) {
      for (const event of EVENTS) expect(grillStep(state, event), `${state} ${event.kind}`).toEqual({ state, actions: [] });
    }
  });
});

describe("nextUp", () => {
  const grill = (id: string, state: GrillState, queuedAt: string) => ({ id, state, queuedAt });

  it("picks the queued grill whose ticket was filed first", () => {
    const grills = [grill("b", "queued", daysAgo(1)), grill("a", "queued", daysAgo(3)), grill("c", "queued", daysAgo(2))];
    expect(nextUp(grills)?.id).toBe("a");
  });

  it("picks none while a grill is active or being approved: one grill at a time", () => {
    for (const state of [...ACTIVE, "approving"] as const) {
      expect(nextUp([grill("a", state, daysAgo(3)), grill("b", "queued", daysAgo(2))]), state).toBeNull();
    }
  });

  it("passes over ended grills, and picks none from an empty queue", () => {
    expect(nextUp([grill("a", "done", daysAgo(3)), grill("b", "rejected", daysAgo(2)), grill("c", "queued", daysAgo(1))])?.id).toBe("c");
    expect(nextUp([grill("a", "done", daysAgo(3))])).toBeNull();
    expect(nextUp([])).toBeNull();
  });

  it("puts a skipped grill, queued again just now, behind the ones already waiting", () => {
    const grills = [grill("skipped", "queued", minutesAgo(0)), grill("waiting", "queued", daysAgo(1))];
    expect(nextUp(grills)?.id).toBe("waiting");
  });
});

describe("queueChanges", () => {
  const ticket = (id: string, createdAt: string) => ({ id, createdAt });
  const grill = (id: string, ticketId: string, state: GrillState) => ({ id, ticketId, state });

  it("queues each labelled ticket that has no grill yet, in the order they were filed", () => {
    const tickets = [ticket("t3", daysAgo(1)), ticket("t1", daysAgo(3)), ticket("t2", daysAgo(2))];
    expect(queueChanges({ tickets, grills: [grill("g2", "t2", "warm")] })).toEqual({ enqueue: [ticket("t1", daysAgo(3)), ticket("t3", daysAgo(1))], closed: [] });
  });

  it("gives the grills whose ticket is no longer open and labelled", () => {
    const grills = [grill("g1", "t1", "warm"), grill("g2", "t2", "queued"), grill("g3", "t3", "queued")];
    expect(queueChanges({ tickets: [ticket("t3", daysAgo(1))], grills }).closed.map((g) => g.id)).toEqual(["g1", "g2"]);
  });

  it("queues a ticket again when it's labelled after its earlier grill ended", () => {
    const tickets = [ticket("t1", daysAgo(3))];
    expect(queueChanges({ tickets, grills: [grill("g1", "t1", "done")] })).toEqual({ enqueue: tickets, closed: [] });
    expect(queueChanges({ tickets: [], grills: [grill("g1", "t1", "rejected")] })).toEqual({ enqueue: [], closed: [] });
  });
});

describe("idleGrills", () => {
  const grill = (id: string, state: GrillState, lastActiveAt: string) => ({ id, state, lastActiveAt });

  it("picks the warm grills with no message for 10 minutes", () => {
    const grills = [grill("a", "warm", minutesAgo(10)), grill("b", "warm", minutesAgo(9.9)), grill("c", "warm", minutesAgo(45))];
    expect(idleGrills(grills, new Date(AT), new Set()).map((g) => g.id)).toEqual(["a", "c"]);
  });

  it("leaves a grill whose runner isn't warm", () => {
    const grills = (["stopped", "starting", "queued", "approving", "done", "rejected"] as const).map((state) => grill(state, state, minutesAgo(60)));
    expect(idleGrills(grills, new Date(AT), new Set())).toEqual([]);
  });

  it("leaves a grill whose session is still writing a reply, however long ago the message came", () => {
    expect(idleGrills([grill("a", "warm", minutesAgo(30))], new Date(AT), new Set(["a"]))).toEqual([]);
  });
});

describe("reminderDue", () => {
  const grill = (state: GrillState, lastActiveAt: string, remindedAt: string | null = null) => ({ state, lastActiveAt, remindedAt });

  it("is due once the active grill has been silent for 2 days", () => {
    expect(reminderDue(grill("stopped", daysAgo(2)), new Date(AT))).toBe(true);
    expect(reminderDue(grill("stopped", daysAgo(1.9)), new Date(AT))).toBe(false);
  });

  it("isn't due for a grill that is queued, being approved or ended", () => {
    for (const state of ["queued", "approving", "done", "rejected"] as const) expect(reminderDue(grill(state, daysAgo(5)), new Date(AT)), state).toBe(false);
  });

  it("comes once per 2 days of silence, not every hour", () => {
    expect(reminderDue(grill("stopped", daysAgo(3), daysAgo(1)), new Date(AT))).toBe(false);
    expect(reminderDue(grill("stopped", daysAgo(5), daysAgo(2)), new Date(AT))).toBe(true);
  });

  it("counts from Oscar's last message, whenever the last reminder was", () => {
    expect(reminderDue(grill("stopped", daysAgo(2), daysAgo(6)), new Date(AT))).toBe(true);
  });
});

describe("grillQueueLines", () => {
  const grill = (ticketIdentifier: string, ticketTitle: string, state: GrillState, queuedAt: string, lastActiveAt = minutesAgo(0)) => ({ ticketIdentifier, ticketTitle, state, queuedAt, lastActiveAt });

  it("lists the active grill first with how long it has been silent, then the queue in order", () => {
    expect(
      grillQueueLines(
        [
          grill("REC-9", "Merge the two price lists", "queued", daysAgo(1)),
          grill("REC-7", "Split the invoice builder", "stopped", daysAgo(4), minutesAgo(3 * 60)),
          grill("REC-8", "Drop the <legacy> exporter", "queued", daysAgo(2)),
        ],
        new Date(AT),
      ),
    ).toEqual([
      { ticket: "REC-7", line: "<https://linear.app/bunnyinc/issue/REC-7|REC-7> Split the invoice builder — in its thread, last message 3h ago" },
      { ticket: "REC-8", line: "<https://linear.app/bunnyinc/issue/REC-8|REC-8> Drop the &lt;legacy&gt; exporter — queued" },
      { ticket: "REC-9", line: "<https://linear.app/bunnyinc/issue/REC-9|REC-9> Merge the two price lists — queued" },
    ]);
  });

  it("says when a grill is being approved, and leaves ended ones out", () => {
    const lines = grillQueueLines([grill("REC-7", "Split it", "approving", daysAgo(4)), grill("REC-6", "Old", "done", daysAgo(9)), grill("REC-5", "Older", "rejected", daysAgo(9))], new Date(AT));
    expect(lines).toEqual([{ ticket: "REC-7", line: "<https://linear.app/bunnyinc/issue/REC-7|REC-7> Split it — writing the spec and tickets" }]);
  });

  it("is empty with no grills", () => {
    expect(grillQueueLines([], new Date(AT))).toEqual([]);
  });
});

describe("queueMayChange", () => {
  const hasGrill = (ticketId: string) => ticketId === "grilled";
  const issue = (data: object, action = "update") => ({ type: "Issue", action, data });

  it("is true for a change to a ticket that carries the grill label: it may be new to the queue", () => {
    expect(queueMayChange(issue({ id: "t1", labels: [{ name: "oscar-factory:candidate" }, { name: "oscar-factory:grill" }] }), hasGrill)).toBe(true);
    expect(queueMayChange(issue({ id: "t1", labels: [{ name: "oscar-factory:grill" }] }, "create"), hasGrill)).toBe(true);
  });

  it("is true for a change to a ticket with an open grill, label or not: it may have been closed, unlabelled or deleted", () => {
    expect(queueMayChange(issue({ id: "grilled", labels: [] }), hasGrill)).toBe(true);
    expect(queueMayChange(issue({ id: "grilled" }, "remove"), hasGrill)).toBe(true);
  });

  it("is false for any other ticket, and for a comment", () => {
    expect(queueMayChange(issue({ id: "t1", labels: [{ name: "oscar-factory:implement" }] }), hasGrill)).toBe(false);
    expect(queueMayChange(issue({ id: "t1" }), hasGrill)).toBe(false);
    const comment = { type: "Comment", action: "create", data: { id: "c1", issueId: "grilled" } };
    expect(queueMayChange(comment, hasGrill)).toBe(false);
  });
});

describe("leftoverGrillSandboxes", () => {
  it("gives the sandboxes of grills this orchestrator knows and has ended", () => {
    const sandboxes = [
      { id: "sb-done", grillId: "g1" },
      { id: "sb-rejected", grillId: "g2" },
      { id: "sb-stopped", grillId: "g3" },
      { id: "sb-queued", grillId: "g4" },
      { id: "sb-another-orchestrators", grillId: "g9" },
      { id: "sb-a-runs", grillId: undefined },
    ];
    expect(leftoverGrillSandboxes(sandboxes, { g1: "done", g2: "rejected", g3: "stopped", g4: "queued" })).toEqual(["sb-done", "sb-rejected"]);
  });
});
