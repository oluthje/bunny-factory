// The orchestrator's sweeps: housekeeping on plain timers in the server's process (server.ts), not
// Inngest crons. They need no durable steps, and every Inngest run and step is a billed execution:
// as crons every 5 minutes they cost about 2,500 executions a day with the factory idle.
// - sweep-runs.ts: lost runs, leftover sandboxes, run folders and inputs on the data volume.
// - bulk-batches.ts: each bulk branch's PR into main.
// A sweep never overlaps itself, and one that throws is logged and runs again on its next tick.
import { bulkBatches } from "./bulk-batches.ts";
import { sweepRuns } from "./sweep-runs.ts";

const SWEEP_MINUTES = 5;

const SWEEPS: Record<string, () => Promise<unknown>> = { "sweep-runs": sweepRuns, "bulk-batches": bulkBatches };

/** Starts every sweep: each one minute after the server starts, then every SWEEP_MINUTES. */
export function startSweeps(): void {
  for (const [name, sweep] of Object.entries(SWEEPS)) {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        const result = await sweep();
        console.log(`${name}: ${JSON.stringify(result)}`);
      } catch (err) {
        console.error(`${name} failed:`, err);
      } finally {
        running = false;
      }
    };
    setTimeout(() => void tick(), 60_000);
    setInterval(() => void tick(), SWEEP_MINUTES * 60_000);
  }
}
