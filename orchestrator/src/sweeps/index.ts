// The orchestrator's sweeps: housekeeping on plain timers in the server's process (server.ts), not
// Inngest crons. They need no durable steps, and every Inngest run and step is a billed execution:
// as crons every 5 minutes they cost about 2,500 executions a day with the factory idle.
// - sweep-runs.ts: lost runs, leftover sandboxes, run folders and inputs on the data volume.
// - bulk-batches.ts: each bulk branch's PR into main.
// - grills (../grill-runtime.ts, `sweepGrills`): stops the runner of a grill idle for 10 minutes.
//   Twice a minute, so a runner is stopped within half a minute of that.
// - grill-queue (../grill-queue.ts, `syncGrillQueue`): keeps the grill queue in step with Linear's
//   labelled tickets, promotes the next grill and records the digest's reminders. Linear's webhook
//   syncs it at once; this is the backstop.
// A sweep never overlaps itself, and one that throws is logged and runs again on its next tick.
// A sweep that gives null did nothing, and logs nothing.
import { syncGrillQueue } from "../grill-queue.ts";
import { sweepGrills } from "../grill-runtime.ts";
import { bulkBatches } from "./bulk-batches.ts";
import { sweepRuns } from "./sweep-runs.ts";

const SWEEP_MINUTES = 5;

const SWEEPS: Record<string, { sweep: () => Promise<unknown>; minutes: number }> = {
  "sweep-runs": { sweep: sweepRuns, minutes: SWEEP_MINUTES },
  "bulk-batches": { sweep: bulkBatches, minutes: SWEEP_MINUTES },
  grills: { sweep: sweepGrills, minutes: 0.5 },
  "grill-queue": { sweep: syncGrillQueue, minutes: SWEEP_MINUTES },
};

/** Starts every sweep: each one minute after the server starts, then at its own interval. */
export function startSweeps(): void {
  for (const [name, { sweep, minutes }] of Object.entries(SWEEPS)) {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        const result = await sweep();
        if (result !== null) console.log(`${name}: ${JSON.stringify(result)}`);
      } catch (err) {
        console.error(`${name} failed:`, err);
      } finally {
        running = false;
      }
    };
    setTimeout(() => void tick(), 60_000);
    setInterval(() => void tick(), minutes * 60_000);
  }
}
