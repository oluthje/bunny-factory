// The registry: every task, by name. The only file in tasks/ that src/ imports, and one no task
// imports. Adding a task is a folder in tasks/ and a line here (see docs/coding-standards.md).
import type { Task } from "../src/task.ts";
import { deepenRefute } from "./deepen-refute/index.ts";
import { deepenScan } from "./deepen-scan/index.ts";
import { explore } from "./explore/index.ts";
import { fixCi } from "./fix-ci/index.ts";
import { hunt } from "./hunt/index.ts";
import { implement } from "./implement/index.ts";
import { merge } from "./merge/index.ts";
import { qa } from "./qa/index.ts";
import { qaPlan } from "./qa-plan/index.ts";
import { resolve } from "./resolve/index.ts";
import { review } from "./review/index.ts";

export type TaskName = "implement" | "review" | "explore" | "merge" | "deepen-scan" | "deepen-refute" | "resolve" | "fix-ci" | "qa" | "qa-plan" | "hunt";

export const TASKS: Record<TaskName, Task> = { implement, review, explore, merge, "deepen-scan": deepenScan, "deepen-refute": deepenRefute, resolve, "fix-ci": fixCi, qa, "qa-plan": qaPlan, hunt };
