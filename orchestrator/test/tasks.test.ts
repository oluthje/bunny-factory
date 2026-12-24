import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CANDIDATE_LABEL, GRILL_LABEL, HUMAN_NEEDED_LABEL, IN_PROGRESS_LABEL, NO_AUTO_MERGE_LABEL, SKIP_REVIEW_LABEL } from "../src/labels.ts";
import { promptTemplate, renderTemplate, SETTINGS_FILE, SKILLS_DIR, TASKS_DIR } from "../src/prompt.ts";
import { skillsFor, taskFromLabels, TASKS, type TaskName } from "../src/tasks.ts";
import { ticket } from "./fixtures.ts";

describe("taskFromLabels", () => {
  it("maps the implement label to the implement task", () => {
    expect(taskFromLabels(["Bug", "oscar-factory:implement"])).toEqual({ ok: true, task: "implement" });
  });

  it("maps the review label to the review task", () => {
    expect(taskFromLabels(["oscar-factory:review"])).toEqual({ ok: true, task: "review" });
  });

  it("rejects a factory label with no known task", () => {
    expect(taskFromLabels(["oscar-factory:deploy"])).toEqual({
      ok: false,
      reason: "Unknown factory label `oscar-factory:deploy`. Known: `oscar-factory:implement`, `oscar-factory:review`, `oscar-factory:explore`, `oscar-factory:merge`, `oscar-factory:refactor-scan`, `oscar-factory:resolve`, `oscar-factory:fix-ci`, `oscar-factory:qa`, `oscar-factory:qa-plan`, `oscar-factory:hunt`, `oscar-factory:adhoc`.",
    });
  });

  it("rejects more than one factory label", () => {
    const r = taskFromLabels(["oscar-factory:implement", "oscar-factory:review"]);
    expect(r.ok).toBe(false);
  });

  it("ignores the factory's own in-progress label", () => {
    expect(taskFromLabels(["oscar-factory:implement", IN_PROGRESS_LABEL])).toEqual({ ok: true, task: "implement" });
    expect(taskFromLabels([IN_PROGRESS_LABEL])).toEqual({ ok: false, reason: null });
  });

  it("ignores the factory's own human-needed label", () => {
    expect(taskFromLabels(["oscar-factory:review", HUMAN_NEEDED_LABEL])).toEqual({ ok: true, task: "review" });
    expect(taskFromLabels([HUMAN_NEEDED_LABEL])).toEqual({ ok: false, reason: null });
  });

  it("ignores flag labels, which change how a task behaves but queue none", () => {
    expect(NO_AUTO_MERGE_LABEL).toBe("oscar-factory:no-auto-merge");
    expect(taskFromLabels(["oscar-factory:review", NO_AUTO_MERGE_LABEL])).toEqual({ ok: true, task: "review" });
    expect(taskFromLabels([NO_AUTO_MERGE_LABEL])).toEqual({ ok: false, reason: null });
  });

  it("ignores the skip-review flag, which reads like the review task's label but isn't one", () => {
    expect(SKIP_REVIEW_LABEL).toBe("oscar-factory:skip-review");
    expect(taskFromLabels(["oscar-factory:implement", SKIP_REVIEW_LABEL])).toEqual({ ok: true, task: "implement" });
    expect(taskFromLabels([SKIP_REVIEW_LABEL])).toEqual({ ok: false, reason: null });
  });

  it("ignores the candidate flag, which the factory leaves on a candidate's ticket for good", () => {
    expect(taskFromLabels(["oscar-factory:implement", CANDIDATE_LABEL])).toEqual({ ok: true, task: "implement" });
    expect(taskFromLabels([CANDIDATE_LABEL])).toEqual({ ok: false, reason: null });
  });

  it("ignores the grill flag, which marks a candidate waiting for its grill and queues no run", () => {
    expect(GRILL_LABEL).toBe("oscar-factory:grill");
    expect(taskFromLabels([CANDIDATE_LABEL, GRILL_LABEL])).toEqual({ ok: false, reason: null });
  });

  it("ignores tickets with no factory label", () => {
    expect(taskFromLabels(["Bug"])).toEqual({ ok: false, reason: null });
  });
});

describe("skillsFor", () => {
  it("ships implement the rules, the stack, capture, evidence, implement and what it calls, factory-verify, factory-code-review and pr", () => {
    expect(skillsFor("implement")).toEqual([
      "factory-rules", "factory-stack", "factory-capture", "factory-evidence", "implement", "tdd", "codebase-design",
      "factory-verify", "factory-code-review", "pr",
    ]);
  });

  it("ships review the rules, the stack for running specs, and factory-code-review: no evidence, no PR body", () => {
    expect(skillsFor("review")).toEqual(["factory-rules", "factory-stack", "factory-code-review"]);
  });
});

describe("TASKS", () => {
  it("gives resolve the stack for specs, no browser, the branch on GitHub, and 30 minutes", () => {
    expect(TASKS.resolve).toMatchObject({ browser: false, stack: true, branch: "required", timeLimitMinutes: 30, onBulkParent: true });
    expect(skillsFor("resolve")).toEqual(["factory-rules", "factory-stack"]);
  });

  it("gives fix-ci the stack for running checks, no browser, the branch on GitHub, and 30 minutes", () => {
    expect(TASKS["fix-ci"]).toMatchObject({ browser: false, stack: true, branch: "required", timeLimitMinutes: 30, onBulkParent: true });
    expect(skillsFor("fix-ci")).toEqual(["factory-rules", "factory-stack"]);
  });

  it("gives implement the browser and the stack, no time limit, and lets it create or update the branch", () => {
    expect(TASKS.implement).toMatchObject({ browser: true, stack: true, branch: "optional", timeLimitMinutes: null });
  });

  it("gives review no browser, the stack for specs, and needs the branch on GitHub", () => {
    expect(TASKS.review).toMatchObject({ browser: false, stack: true, branch: "required" });
  });

  it("has exactly one task review a whole bulk batch, review, which may run on a bulk parent", () => {
    const batchReviewers = (Object.keys(TASKS) as TaskName[]).filter((t) => TASKS[t].reviewsBatch);
    expect(batchReviewers).toEqual(["review"]);
    expect(TASKS.review.onBulkParent).toBe(true);
  });

  it("gives merge only the rules and its rubric: no browser, no stack, the branch read-only, and 10 minutes", () => {
    expect(TASKS.merge).toMatchObject({ browser: false, stack: false, branch: "read", timeLimitMinutes: 10, docs: ["rubric.md"] });
    expect(skillsFor("merge")).toEqual(["factory-rules"]);
  });

  it("has refactor-scan as the one task that proposes refactors", () => {
    expect(Object.keys(TASKS).sort()).toEqual(["adhoc", "explore", "fix-ci", "hunt", "implement", "merge", "qa", "qa-plan", "refactor-scan", "resolve", "review"]);
  });

  it("gives refactor-scan origin/main only, no stack and no browser, 40 minutes, and the scans' clock", () => {
    expect(TASKS["refactor-scan"]).toMatchObject({ browser: false, stack: false, branch: "none", timeLimitMinutes: 40, docs: [], onBulkParent: false });
    expect(TASKS["refactor-scan"].clock).not.toBeNull();
    expect(skillsFor("refactor-scan")).toEqual(["factory-rules", "refactor-codebase", "codebase-design"]);
  });

  it("gives qa the browser, the stack, the branch its ticket names, nothing pushed, and 90 minutes", () => {
    expect(TASKS.qa).toMatchObject({ browser: true, stack: true, branch: "none", timeLimitMinutes: 90, onBulkParent: false, clock: null });
    expect(skillsFor("qa")).toEqual(["factory-rules", "factory-stack", "factory-capture"]);
    expect(TASKS.qa.base?.(ticket({ description: "**Branch:** production\n**Area:** Billing" }))).toBe("production");
    expect(TASKS.qa.base?.(ticket({ description: "Billing." }))).toBeNull();
  });

  it("gives qa-plan only the rules: no stack, no browser, the branch its ticket names, and 30 minutes", () => {
    expect(TASKS["qa-plan"]).toMatchObject({ browser: false, stack: false, branch: "none", timeLimitMinutes: 30, onBulkParent: false, clock: null });
    expect(skillsFor("qa-plan")).toEqual(["factory-rules"]);
    expect(TASKS["qa-plan"].base?.(ticket({ description: "**Branch:** release/2026-11-25\n\nBilling first." }))).toBe("release/2026-11-25");
    expect(TASKS["qa-plan"].watch?.flag).toBe("oscar-factory:qa-release");
    for (const task of Object.keys(TASKS) as TaskName[]) if (task !== "qa-plan") expect(TASKS[task].watch, task).toBeNull();
  });

  it("gives hunt the browser, the stack, origin/main, nothing pushed, 60 minutes and the invariant list", () => {
    expect(TASKS.hunt).toMatchObject({ browser: true, stack: true, branch: "none", base: null, timeLimitMinutes: 60, onBulkParent: false, clock: null, docs: ["invariants.md"] });
    expect(skillsFor("hunt")).toEqual(["factory-rules", "factory-stack", "factory-qa-risk", "factory-capture"]);
  });

  it("gives adhoc the browser, the stack, the branch its ticket names, nothing pushed, and 45 minutes", () => {
    expect(TASKS.adhoc).toMatchObject({ browser: true, stack: true, branch: "none", timeLimitMinutes: 45, onBulkParent: false, clock: null, docs: [] });
    expect(skillsFor("adhoc")).toEqual(["factory-rules", "factory-stack", "factory-capture"]);
    expect(TASKS.adhoc.base?.(ticket({ description: "**Branch:** release/2026-12-09\n\nTry the new quote builder." }))).toBe("release/2026-12-09");
    expect(TASKS.adhoc.base?.(ticket({ description: "Try the new quote builder." }))).toBeNull();
  });

  it("gives explore the browser, the stack, origin/main only, and 20 minutes", () => {
    expect(TASKS.explore).toMatchObject({ browser: true, stack: true, branch: "none", timeLimitMinutes: 20 });
    expect(skillsFor("explore")).toEqual(["factory-rules", "factory-stack"]);
  });
});

describe("renderTemplate", () => {
  it("fills every placeholder", () => {
    expect(renderTemplate("{{a}} and {{ b }}", { a: "1", b: "2" })).toBe("1 and 2");
  });

  it("fails on a placeholder with no value", () => {
    expect(() => renderTemplate("{{missing}}", {})).toThrow(/missing/);
  });
});

describe("runner files", () => {
  const tasks = Object.keys(TASKS) as TaskName[];

  it("names the time limit in every prompt whose task has one, and in no other", () => {
    for (const task of tasks) expect(promptTemplate(task).includes("{{timeLimitMinutes}}"), task).toBe(TASKS[task].timeLimitMinutes !== null);
  });

  it("has a SKILL.md for every skill a task ships", () => {
    for (const task of tasks) {
      for (const skill of skillsFor(task)) {
        expect(fs.existsSync(path.join(SKILLS_DIR, skill, "SKILL.md")), skill).toBe(true);
      }
    }
  });

  it("has a prompt for every task that starts with the rules", () => {
    for (const task of tasks) expect(promptTemplate(task), task).toMatch(/^1\. `factory-rules`/m);
  });

  it("names every skill its task ships, so the prompt is the one place to read the order", () => {
    for (const task of tasks) {
      for (const skill of skillsFor(task)) expect(promptTemplate(task), `${task}: ${skill}`).toContain(`\`${skill}\``);
    }
  });

  it("ships every doc a task lists, and its prompt points at each one", () => {
    for (const task of tasks) {
      for (const doc of TASKS[task].docs) {
        expect(fs.existsSync(path.join(TASKS_DIR, task, doc)), `${task}: ${doc}`).toBe(true);
        expect(promptTemplate(task), `${task}: ${doc}`).toContain(`{{runDir}}/${doc}`);
      }
    }
  });

  it("has an extract prompt for every task with a structured pass", () => {
    // resolve, fix-ci and adhoc have no pass: their resolution, fix and report are posted as written.
    for (const task of tasks.filter((t) => !["resolve", "fix-ci", "adhoc"].includes(t))) expect(fs.existsSync(path.join(TASKS_DIR, task, "extract.md")), task).toBe(true);
  });

  it("has Claude Code settings that parse, with every env value a string", () => {
    const settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
    for (const [k, v] of Object.entries(settings.env ?? {})) expect(typeof v, k).toBe("string");
  });
});
