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

  it("gives a visual round the session wrote, by its number", () => {
    expect(sessionEvents("", '{"type":"round","round":2}\n{"type":"end","ok":true}\n').events).toEqual([{ type: "round", round: 2 }, { type: "end", ok: true }]);
  });

  it("gives the session's word that the grill is settled", () => {
    expect(sessionEvents("", '{"type":"settled"}\n{"type":"end","ok":true}\n').events).toEqual([{ type: "settled" }, { type: "end", ok: true }]);
  });

  it("skips a round whose number isn't one a round can have", () => {
    const lines = ['{"type":"round"}', '{"type":"round","round":"../../etc/passwd"}', '{"type":"round","round":0}', '{"type":"round","round":1.5}', '{"type":"round","round":10000}'];
    expect(sessionEvents("", lines.join("\n") + "\n").events).toEqual([]);
  });
});
