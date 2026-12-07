// Watches the long commands a run starts on its runner (catch-up, Claude, each structured-output
// pass) and sends RUNNER_EXITED when one exits, so run-ticket waits on an event instead of sleeping
// and polling: every Inngest step is a billed execution, and polling every 30 seconds made a
// one-hour run cost about 240.
// The runner can't call the orchestrator itself (Daytona's Tier 1/2 egress reaches only essential
// services), so the orchestrator polls Daytona, outside Inngest, every WATCH_SECONDS.
// The watch list lives in memory: a deploy or restart empties it. run-ticket's wait times out
// every few minutes, polls once itself, and watches again, so a lost watch only delays a run.
import { inngest, RUNNER_EXITED } from "./inngest.ts";
import { exitCodeOf, getSandbox } from "./sandbox.ts";

const WATCH_SECONDS = 15;
/** Drop a watch whose sandbox has failed this many checks in a row: the run deleted it, or is gone. */
const MAX_FAILURES = 20;

type Watch = { runId: string; sandboxId: string; session: string; cmdId: string; failures: number };

const watches = new Map<string, Watch>();
let timer: NodeJS.Timeout | null = null;
let checking = false;

/** What RUNNER_EXITED carries. run-ticket matches on `runId` and `session`. */
export type RunnerExited = { runId: string; session: string; exitCode: number };

/** Watches the command `cmdId` in the run's Daytona session `session`. Safe to repeat. */
export function watchExit(w: { runId: string; sandboxId: string; session: string; cmdId: string }): void {
  watches.set(`${w.runId}/${w.session}`, { ...w, failures: watches.get(`${w.runId}/${w.session}`)?.failures ?? 0 });
  timer ??= setInterval(() => void checkAll(), WATCH_SECONDS * 1000);
}

async function checkAll(): Promise<void> {
  if (checking) return;
  checking = true;
  try {
    for (const [key, w] of watches) {
      try {
        const exitCode = await exitCodeOf(await getSandbox(w.sandboxId), w.session, w.cmdId);
        w.failures = 0;
        if (exitCode === null) continue;
        // The id dedupes: one event per command, however often it is seen exited.
        await inngest.send({
          id: `exit-${w.runId}-${w.session}-${w.cmdId}`,
          name: RUNNER_EXITED,
          data: { runId: w.runId, session: w.session, exitCode } satisfies RunnerExited,
        });
        watches.delete(key);
      } catch (err) {
        if (++w.failures >= MAX_FAILURES) {
          watches.delete(key);
          console.warn(`runner-exits: dropped ${key} after ${MAX_FAILURES} failed checks:`, err);
        }
      }
    }
    if (watches.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  } finally {
    checking = false;
  }
}
