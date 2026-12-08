// The pure half of the grill's agent server on the runner (runner-files/grill-server/turn.mjs):
// what the Agent SDK's messages become on the wire to the orchestrator, what the session is told
// about the stack with each of Oscar's messages, and which visual rounds a turn's end reports.
import { describe, expect, it } from "vitest";
import { newTurn, roundsToReport, turnStep, withStackNote } from "../runner-files/grill-server/turn.mjs";

/** Feeds the SDK's messages in order and gives every wire event they made. */
function events(messages: object[]) {
  let state = newTurn();
  return messages.flatMap((message) => {
    const step = turnStep(state, message);
    state = step.state;
    return step.events;
  });
}

const stream = (event: object, parent: string | null = null) => ({ type: "stream_event", event, parent_tool_use_id: parent, session_id: "s1" });
const textDelta = (text: string, parent: string | null = null) => stream({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, parent);
const blockStart = (content_block: object) => stream({ type: "content_block_start", index: 0, content_block });
const success = { type: "result", subtype: "success", is_error: false, result: "Hello.", session_id: "s1" };

describe("turnStep", () => {
  it("gives the model's text as it's written, then the end of the turn", () => {
    expect(events([blockStart({ type: "text", text: "" }), textDelta("Hel"), textDelta("lo."), success])).toEqual([
      { type: "text", text: "Hel" },
      { type: "text", text: "lo." },
      { type: "end", ok: true },
    ]);
  });

  it("says which tool the session started using, and parts the text before it from the text after", () => {
    expect(
      events([
        blockStart({ type: "text", text: "" }),
        textDelta("Let me look."),
        blockStart({ type: "tool_use", id: "t1", name: "Grep", input: {} }),
        blockStart({ type: "text", text: "" }),
        textDelta("Found it."),
        success,
      ]),
    ).toEqual([
      { type: "text", text: "Let me look." },
      { type: "working", tool: "Grep" },
      { type: "text", text: "\n\nFound it." },
      { type: "end", ok: true },
    ]);
  });

  it("leaves out a sub-agent's text and its thinking", () => {
    expect(
      events([
        stream({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "hmm" } }),
        textDelta("from a sub-agent", "t1"),
        textDelta("Answer."),
        success,
      ]),
    ).toEqual([{ type: "text", text: "Answer." }, { type: "end", ok: true }]);
  });

  it("gives the session's id when the session starts", () => {
    expect(events([{ type: "system", subtype: "init", session_id: "s1" }])).toEqual([{ type: "session", sessionId: "s1" }]);
  });

  it("ends the turn with the error when the turn failed", () => {
    expect(events([{ type: "result", subtype: "error_during_execution", is_error: true, errors: ["the API said no"], session_id: "s1" }])).toEqual([
      { type: "end", ok: false, error: "the API said no" },
    ]);
    expect(events([{ type: "result", subtype: "success", is_error: true, result: "Credit balance is too low", session_id: "s1" }])).toEqual([
      { type: "end", ok: false, error: "Credit balance is too low" },
    ]);
  });

  it("starts the next turn's text without a parting gap", () => {
    expect(events([textDelta("One."), success, blockStart({ type: "text", text: "" }), textDelta("Two.")]).at(-1)).toEqual({ type: "text", text: "Two." });
  });
});

describe("withStackNote", () => {
  const AT = 1_800_000_000_000;

  it("passes Oscar's message on as it is once the stack is up", () => {
    expect(withStackNote("how does billing work?", { state: "ready", bootMs: 120_000 }, AT)).toBe("how does billing work?");
  });

  it("tells the session how long the stack still needs while it boots, in whole minutes", () => {
    const told = withStackNote("open the quote page", { state: "booting", startedAt: AT - 50_000, estimateMs: 180_000 }, AT);
    expect(told).toContain("open the quote page");
    expect(told).toContain("stack booting, ~3 min");
  });

  it("never promises less than a minute, even past the estimate", () => {
    expect(withStackNote("hi", { state: "booting", startedAt: AT - 600_000, estimateMs: 180_000 }, AT)).toContain("stack booting, ~1 min");
  });

  it("says so when the stack failed to start", () => {
    expect(withStackNote("hi", { state: "failed", exitCode: 1 }, AT)).toContain("failed to start");
  });
});

describe("roundsToReport", () => {
  const file = (name: string, mtimeMs = 1000, size = 2048) => ({ name, mtimeMs, size });

  it("reports each visual round's questionnaire once, in order, and nothing else in the folder", () => {
    const first = roundsToReport([file("round-2.html"), file("notes.md"), file("round-1.html"), file("round-x.html"), file("round-01.html")], {});
    expect(first.rounds).toEqual([1, 2]);
    expect(roundsToReport([file("round-1.html"), file("round-2.html")], first.reported).rounds).toEqual([]);
  });

  it("reports a round again when the session rewrote it", () => {
    const { reported } = roundsToReport([file("round-1.html")], {});
    expect(roundsToReport([file("round-1.html", 5000), file("round-2.html")], reported).rounds).toEqual([1, 2]);
  });

  it("leaves a file with nothing in it", () => {
    expect(roundsToReport([file("round-1.html", 1000, 0)], {}).rounds).toEqual([]);
  });
});
