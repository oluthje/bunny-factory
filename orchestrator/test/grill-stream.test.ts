// How a grill's reply reaches its Slack thread (src/grill-stream.ts): the session's text, as it
// arrives, gives the calls to Slack's streaming methods.
import { describe, expect, it } from "vitest";
import { FLUSH_MS, MAX_STREAM_CHARS, MAX_STREAM_MS, newStream, streamStep, type StreamCall, type StreamEvent } from "../src/grill-stream.ts";

/** Feeds the events in order and gives the calls each one made. */
function calls(events: StreamEvent[]): StreamCall[][] {
  let state = newStream();
  return events.map((event) => {
    const step = streamStep(state, event);
    state = step.state;
    return step.calls;
  });
}

const text = (text: string, now: number): StreamEvent => ({ kind: "text", text, now });

describe("streamStep", () => {
  it("starts the streamed message with the first text, without waiting", () => {
    expect(calls([text("Hel", 1000)])).toEqual([[{ call: "start", text: "Hel" }]]);
  });

  it("holds text that follows closely, and appends it in one call once the flush interval has passed", () => {
    expect(calls([text("Hel", 1000), text("lo ", 1100), text("Oscar", 1200), text(".", 1000 + FLUSH_MS)])).toEqual([
      [{ call: "start", text: "Hel" }],
      [],
      [],
      [{ call: "append", text: "lo Oscar." }],
    ]);
  });

  it("appends held text on a tick, when no more text came to carry it", () => {
    expect(calls([text("Hel", 1000), text("lo", 1100), { kind: "tick", now: 1200 }, { kind: "tick", now: 1000 + FLUSH_MS }])).toEqual([
      [{ call: "start", text: "Hel" }],
      [],
      [],
      [{ call: "append", text: "lo" }],
    ]);
  });

  it("appends what's held and stops the message when the reply ends", () => {
    expect(calls([text("Hel", 1000), text("lo", 1100), { kind: "end", now: 1200 }])).toEqual([
      [{ call: "start", text: "Hel" }],
      [],
      [{ call: "append", text: "lo" }, { call: "stop" }],
    ]);
  });

  it("makes no call for a reply that ends with no text", () => {
    expect(calls([text("\n", 1000), { kind: "tick", now: 5000 }, { kind: "end", now: 6000 }])).toEqual([[], [], []]);
  });

  it("goes on in a new message when one would pass Slack's limit on a streamed message's length", () => {
    const most = "a".repeat(MAX_STREAM_CHARS - 2);
    expect(calls([text(most, 1000), text("bbbb", 1000 + FLUSH_MS), text("c", 1000 + 2 * FLUSH_MS)])).toEqual([
      [{ call: "start", text: most }],
      [{ call: "append", text: "bb" }, { call: "stop" }, { call: "start", text: "bb" }],
      [{ call: "append", text: "c" }],
    ]);
  });

  it("goes on in a new message when one has streamed for nearly as long as Slack lets a stream live", () => {
    expect(calls([text("first", 1000), text("second", 1000 + MAX_STREAM_MS)])).toEqual([
      [{ call: "start", text: "first" }],
      [{ call: "stop" }, { call: "start", text: "second" }],
    ]);
  });

  it("starts a new message after a reply ended", () => {
    expect(calls([text("one", 1000), { kind: "end", now: 1100 }, text("two", 9000)])[2]).toEqual([{ call: "start", text: "two" }]);
  });
});
