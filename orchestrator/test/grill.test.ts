// The grill runtime's decisions (src/grill.ts): what Oscar's message needs before it can reach the
// session, which runners to stop, what a cold start took, and what the session is told.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SKILLS_DIR } from "../src/prompt.ts";
import { coldStart, GRILL_SKILLS, grillSystemPrompt, idleGrills, messagePlan, openingMessage, renderGrills, runSlots, statusFor, WAKING } from "../src/grill.ts";

const AT = Date.parse("2026-12-08T12:00:00Z");
const minutesAgo = (n: number) => new Date(AT - n * 60_000).toISOString();

describe("messagePlan", () => {
  it("forwards a message straight to a warm grill's session", () => {
    expect(messagePlan("warm")).toEqual({ first: null, then: "forward" });
  });

  it("says it's waking up, then starts the runner, for a grill whose runner is stopped", () => {
    expect(messagePlan("stopped")).toEqual({ first: WAKING, then: "wake" });
    expect(WAKING).toContain("waking up");
  });

  it("says it's waking up, then waits, for a grill whose runner is already starting", () => {
    expect(messagePlan("starting")).toEqual({ first: WAKING, then: "wait" });
  });
});

describe("idleGrills", () => {
  const grill = (id: string, state: "warm" | "stopped" | "starting" | "done", lastActiveAt: string) => ({ id, state, lastActiveAt });

  it("picks the warm grills with no message for 10 minutes", () => {
    const grills = [grill("a", "warm", minutesAgo(10)), grill("b", "warm", minutesAgo(9.9)), grill("c", "warm", minutesAgo(45))];
    expect(idleGrills(grills, new Date(AT), new Set()).map((g) => g.id)).toEqual(["a", "c"]);
  });

  it("leaves a grill whose runner isn't warm", () => {
    const grills = [grill("a", "stopped", minutesAgo(60)), grill("b", "starting", minutesAgo(60)), grill("c", "done", minutesAgo(60))];
    expect(idleGrills(grills, new Date(AT), new Set())).toEqual([]);
  });

  it("leaves a grill whose session is still writing a reply, however long ago the message came", () => {
    expect(idleGrills([grill("a", "warm", minutesAgo(30))], new Date(AT), new Set(["a"]))).toEqual([]);
  });
});

describe("coldStart", () => {
  it("gives the seconds from the start of the runner to the server being ready, by phase", () => {
    expect(coldStart({ requestedAt: 1_000, runnerAt: 9_400, setUpAt: 31_000, serverAt: 34_600 })).toEqual({ runnerSeconds: 8.4, setUpSeconds: 21.6, serverSeconds: 3.6, readySeconds: 33.6 });
  });

  it("gives the seconds to the stack being ready from the server's own clock, which the orchestrator's needn't match", () => {
    // The server had been up 2 s when it first answered, 33.6 s in; its stack took 150 s from its start.
    expect(coldStart.stackSeconds({ readySeconds: 33.6, uptimeMs: 2_000, bootMs: 150_000 })).toBe(181.6);
  });
});

describe("runSlots", () => {
  it("counts a warm grill against the cap on runs in flight", () => {
    expect(runSlots({ maxRuns: 3, runsInFlight: 1, warmGrills: 1 })).toBe(1);
  });

  it("never goes below zero when a grill took the cap one over", () => {
    expect(runSlots({ maxRuns: 3, runsInFlight: 3, warmGrills: 1 })).toBe(0);
  });
});

describe("statusFor", () => {
  it("says the bot is thinking, or which tool it's using", () => {
    expect(statusFor(null)).toBe("is thinking…");
    expect(statusFor("Grep")).toBe("is working (Grep)…");
  });
});

describe("grillSystemPrompt", () => {
  const ticket = { identifier: "REC-42", title: "Split the invoice builder", url: "https://linear.app/bunnyinc/issue/REC-42", description: "The builder does three jobs." };

  it("gives the session the ticket, and limits its Linear changes to that ticket and its children", () => {
    const prompt = grillSystemPrompt({ ticket, linear: true });
    expect(prompt).toContain("REC-42");
    expect(prompt).toContain("The builder does three jobs.");
    expect(prompt).toMatch(/change .*only REC-42 and its sub-tickets/i);
    expect(prompt).toContain("$LINEAR_API_KEY");
  });

  it("says there's no Linear access when the runner has none", () => {
    const prompt = grillSystemPrompt({ ticket, linear: false });
    expect(prompt).not.toContain("$LINEAR_API_KEY");
    expect(prompt).toContain("no access to Linear");
  });

  it("says the runner can't push", () => {
    expect(grillSystemPrompt({ ticket, linear: true })).toMatch(/can't push/);
  });

  it("has the session grill with grill-visual, read by path since the Skill tool won't load it", () => {
    const prompt = grillSystemPrompt({ ticket, linear: true });
    expect(prompt).toContain("~/.claude/skills/grill-visual/SKILL.md");
    expect(prompt).toContain("disable-model-invocation");
    expect(prompt).toMatch(/`grilling`.* Skill tool/);
  });

  it("overrides grill-visual's local-only parts: where a round is written, no `open`, and fonts inlined as base64", () => {
    const prompt = grillSystemPrompt({ ticket, linear: true });
    expect(prompt).toContain("`~/grill/rounds/round-<n>.html`");
    expect(prompt).toContain("not under `~/development/_tmp_ignore`");
    expect(prompt).toMatch(/Don't run `open`/);
    expect(prompt).toMatch(/base64/);
    expect(prompt).toMatch(/never .*`file:\/\/`/);
    expect(prompt).toContain("~/bunny/app/public/fonts");
  });

  it("names every skill a grill's runner gets, and each is there to ship", () => {
    const prompt = grillSystemPrompt({ ticket, linear: true });
    expect(GRILL_SKILLS).toEqual(["factory-stack", "grill-visual", "grilling"]);
    for (const skill of GRILL_SKILLS) {
      expect(prompt, skill).toContain(`\`${skill}\``);
      expect(fs.existsSync(path.join(SKILLS_DIR, skill, "SKILL.md")), skill).toBe(true);
    }
    for (const file of ["REPOS.md", "template.html"]) expect(fs.existsSync(path.join(SKILLS_DIR, "grill-visual", file)), file).toBe(true);
  });
});

describe("openingMessage", () => {
  it("opens the thread with the ticket, linked", () => {
    expect(openingMessage({ identifier: "REC-42", title: "Split the invoice builder", url: "https://linear.app/bunnyinc/issue/REC-42" })).toContain(
      "<https://linear.app/bunnyinc/issue/REC-42|REC-42> Split the invoice builder",
    );
  });
});

describe("renderGrills", () => {
  const start = { kind: "create" as const, startedAt: "2026-12-08T11:00:00.000Z", snapshot: "bunny-warm-1", runnerSeconds: 8.4, setUpSeconds: 21.6, serverSeconds: 3.6, readySeconds: 33.6 };

  it("lists the open grills with their runner's state, and each start with what it took", () => {
    expect(
      renderGrills({
        grills: [{ ticketIdentifier: "REC-42", state: "warm", lastActiveAt: minutesAgo(4) }],
        starts: [
          { ...start, ticketIdentifier: "REC-42", stackSeconds: 181.6 },
          { ...start, ticketIdentifier: "REC-42", kind: "start", startedAt: "2026-12-08T11:40:00.000Z", runnerSeconds: 5, setUpSeconds: 0, serverSeconds: 2, readySeconds: 7, stackSeconds: null },
        ],
        now: new Date(AT),
      }),
    ).toBe(
      [
        "Grills",
        "  REC-42  warm  last message 4m ago",
        "",
        "Starts of a grill's runner (seconds from the start)",
        "  2026-12-08 11:00  REC-42  create  server ready 33.6 (runner 8.4, set-up 21.6, server 3.6)  stack ready 181.6  bunny-warm-1",
        "  2026-12-08 11:40  REC-42  start   server ready 7 (runner 5, set-up 0, server 2)  stack not ready yet  bunny-warm-1",
      ].join("\n"),
    );
  });

  it("says so when there are none", () => {
    expect(renderGrills({ grills: [], starts: [], now: new Date(AT) })).toBe("Grills\n  none open\n\nStarts of a grill's runner (seconds from the start)\n  none yet");
  });
});
