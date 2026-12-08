// The grill runtime's decisions (src/grill.ts): what a cold start took, how many runs a warm grill
// leaves room for, and what the session and Oscar are told.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SKILLS_DIR } from "../src/prompt.ts";
import { coldStart, GRILL_SKILLS, grillSystemPrompt, openingMessage, renderGrills, runSlots, statusFor } from "../src/grill.ts";

const AT = Date.parse("2026-12-08T12:00:00Z");
const minutesAgo = (n: number) => new Date(AT - n * 60_000).toISOString();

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
    expect(GRILL_SKILLS).toEqual(["factory-stack", "grill-visual", "grilling", "to-spec", "to-tickets"]);
    for (const skill of GRILL_SKILLS) {
      expect(prompt, skill).toContain(`\`${skill}\``);
      expect(fs.existsSync(path.join(SKILLS_DIR, skill, "SKILL.md")), skill).toBe(true);
    }
    for (const file of ["REPOS.md", "template.html"]) expect(fs.existsSync(path.join(SKILLS_DIR, "grill-visual", file)), file).toBe(true);
  });
});

describe("openingMessage", () => {
  const ticket = { identifier: "REC-42", title: "Split the invoice builder", url: "https://linear.app/bunnyinc/issue/REC-42", description: "## Smell\n\nThe builder does three jobs.\n" };

  it("opens the thread with the ticket, linked, and then its report card", () => {
    const message = openingMessage(ticket);
    expect(message.startsWith("**Grill:** [REC-42](https://linear.app/bunnyinc/issue/REC-42) Split the invoice builder\n\n## Smell\n\nThe builder does three jobs.\n\n")).toBe(true);
    expect(message.split("\n\n").at(-1)).toContain("Reply in this thread");
  });

  it("cuts a report card longer than Slack takes in one message, and says where the rest is", () => {
    const message = openingMessage({ ...ticket, description: "x".repeat(30_000) });
    expect(message.length).toBeLessThan(12_000);
    expect(message).toContain("The rest is on the ticket");
  });

  it("opens with the ticket alone when it has no description", () => {
    expect(openingMessage({ ...ticket, description: "" })).not.toContain("\n\n\n");
  });
});

describe("renderGrills", () => {
  const start = { kind: "create" as const, startedAt: "2026-12-08T11:00:00.000Z", snapshot: "bunny-warm-1", runnerSeconds: 8.4, setUpSeconds: 21.6, serverSeconds: 3.6, readySeconds: 33.6 };

  it("lists the open grills, the active one first and then the queue, and each start with what it took", () => {
    expect(
      renderGrills({
        grills: [
          { ticketIdentifier: "REC-44", state: "queued", queuedAt: minutesAgo(10), lastActiveAt: minutesAgo(10) },
          { ticketIdentifier: "REC-43", state: "queued", queuedAt: minutesAgo(50), lastActiveAt: minutesAgo(50) },
          { ticketIdentifier: "REC-42", state: "warm", queuedAt: minutesAgo(90), lastActiveAt: minutesAgo(4) },
          { ticketIdentifier: "REC-41", state: "rejected", queuedAt: minutesAgo(900), lastActiveAt: minutesAgo(400) },
        ],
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
        "  REC-43  queued",
        "  REC-44  queued",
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
