import { describe, expect, it } from "vitest";
import { linearComment } from "../../src/logic.ts";
import type { PastRun } from "../../src/transitions.ts";
import { heldReason, implementHandOff, parseVerifyVerdict, VERIFY_FAILURE_TAG, verifyFailureFold, verifyFailureToFix } from "./verify.ts";

const BROKEN = "## Verdict: broken\n\n| Check | Result |\n| --- | --- |\n| Ctrl+Enter saves | Broken |\n\n### Broken: Ctrl+Enter saves nothing\n\n**Tried:** a hotkey on the popover.";

describe("parseVerifyVerdict", () => {
  it("reads the one verdict heading", () => {
    expect(parseVerifyVerdict("## Verdict: works\n\n| Check |")).toBe("works");
    expect(parseVerifyVerdict(BROKEN)).toBe("broken");
  });

  it("is null for no file, an unknown verdict, the unfilled template, or two verdicts", () => {
    expect(parseVerifyVerdict("")).toBeNull();
    expect(parseVerifyVerdict("## Verdict: mostly works")).toBeNull();
    expect(parseVerifyVerdict("## Verdict: works | broken")).toBeNull();
    expect(parseVerifyVerdict(`${BROKEN}\n\n## Verdict: works`)).toBeNull();
  });
});

describe("implementHandOff", () => {
  it("sends only a change that works on to CI", () => {
    expect(implementHandOff(true, "works")).toBe("fix-ci");
    expect(implementHandOff(true, "broken")).toBe("human");
    expect(implementHandOff(true, null)).toBe("human");
  });

  it("waits on Oscar when the run changed nothing", () => {
    expect(implementHandOff(false, "works")).toBe("human");
  });
});

describe("heldReason", () => {
  it("tells a broken change from one with no verdict, and is null when it works", () => {
    expect(heldReason("works")).toBeNull();
    expect(heldReason("broken")).toContain("still broken when used");
    expect(heldReason(null)).toContain("didn't record whether the change works");
  });
});

describe("verifyFailureToFix", () => {
  const comment = (body: string) => ({ isMe: true, body, createdAt: "2026-12-24T10:00:00Z" });
  const failure = comment(linearComment(`${heldReason("broken")}\n\n${verifyFailureFold(BROKEN)}\n\nOpened app#1.`, "r1", VERIFY_FAILURE_TAG));
  const run = (task: string, next: string | null, status = "succeeded"): PastRun => ({ task, status, next });

  it("gives the next implement run the result, without the rest of the comment", () => {
    expect(verifyFailureToFix([run("implement", "human"), run("implement", null, "running")], [failure])).toBe(BROKEN);
  });

  it("skips a cancelled run in between", () => {
    const runs = [run("implement", "human"), run("implement", null, "cancelled"), run("implement", null, "running")];
    expect(verifyFailureToFix(runs, [failure])).toBe(BROKEN);
  });

  it("is null once a run has handed on, for a ticket's first run, and with no failure comment", () => {
    expect(verifyFailureToFix([run("implement", "fix-ci"), run("implement", null, "running")], [failure])).toBeNull();
    expect(verifyFailureToFix([run("implement", "human"), run("review", "implement"), run("implement", null, "running")], [failure])).toBeNull();
    expect(verifyFailureToFix([run("implement", null, "running")], [failure])).toBeNull();
    expect(verifyFailureToFix([run("implement", "human"), run("implement", null, "running")], [comment("Opened app#1.")])).toBeNull();
  });
});
