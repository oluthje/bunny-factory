// Reading the agent server's answer (src/grill-session.ts): bytes as they arrive give the
// session's events, one per line, however the network cut them up.
import { describe, expect, it } from "vitest";
import { sessionEvents } from "../src/grill-session.ts";

describe("sessionEvents", () => {
  it("gives each whole line's event, and keeps a cut-off line for the next chunk", () => {
    const first = sessionEvents("", '{"type":"text","text":"Hel"}\n{"type":"te');
    expect(first).toEqual({ events: [{ type: "text", text: "Hel" }], rest: '{"type":"te' });
    expect(sessionEvents(first.rest, 'xt","text":"lo"}\n{"type":"end","ok":true}\n')).toEqual({
      events: [{ type: "text", text: "lo" }, { type: "end", ok: true }],
      rest: "",
    });
  });

  it("skips blank lines and lines that aren't an event", () => {
    expect(sessionEvents("", '\n<html>502</html>\n{"no":"type"}\n{"type":"alive"}\n').events).toEqual([{ type: "alive" }]);
  });
});
