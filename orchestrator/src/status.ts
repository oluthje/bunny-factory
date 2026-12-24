// What `fac status` prints (scripts/factory.ts): the factory's state, its runs in flight, the
// grill queue, the last finished runs and the health checks, on one screen. Pure: the script
// gathers the input from SQLite, the volume and Daytona; this only renders it. Unit-tested in
// test/status.test.ts.
import type { RunRow } from "./db/index.ts";
import { holdsThePlace, inQueueOrder, type GrillState } from "./grill-lifecycle.ts";
import { DAY_MS as DAY, DISK_LOW, factoryMode, plural, span, type FactoryState, type VolumeSpace } from "./logic.ts";

export type StatusInput = {
  now: Date;
  state: FactoryState;
  /** Whether candidates are built without asking Oscar first (`fac auto-refactor`). */
  autoRefactor: boolean;
  /** Whether this machine picks tickets up at all: FACTORY_POLL is `on`. */
  polling: boolean;
  /** The commit this image was built from, and when it was deployed; null for a local checkout. */
  deploy: { commit: string | null; at: string | null };
  maxRuns: number;
  inFlight: { ticket: string; task: string; step: string | null; createdAt: string }[];
  /** The last finished runs, newest first. */
  recent: { ticket: string; task: string; status: RunRow["status"]; createdAt: string; finishedAt: string; prUrls: string[] | null }[];
  /**
   * Every open grill. `stackReady` says whether the Bunny stack has booted since the runner's last
   * start; null when that start isn't known.
   */
  grills: { ticket: string; state: GrillState; queuedAt: string; lastActiveAt: string; stackReady: boolean | null }[];
  /** When pick-up-tickets last fetched tickets from Linear. */
  lastPolledAt: string | null;
  disk: VolumeSpace;
  /** The day the GitHub PAT expires, `YYYY-MM-DD`. */
  patExpires: string;
  snapshot: { name: string; createdAt: string } | { error: string };
};

/**
 * Linear unchecked for longer than this, while the factory runs, is a warning: the backstop
 * (pick-up-tickets.ts) checks every hour even when no webhook arrives.
 */
const POLL_STALE_MINUTES = 75;
/** A snapshot older than this should be rebuilt (docs/services.md, "Rebuild policy"). */
const SNAPSHOT_STALE_DAYS = 7;
/** Warn this many days before the PAT expires. */
const PAT_WARN_DAYS = 7;

const WARN = "⚠ ";
const GB = 1024 ** 3;

const since = (now: Date, iso: string) => now.getTime() - Date.parse(iso);

/** Rows padded into columns. */
function table(rows: string[][]): string[] {
  const widths = rows.reduce<number[]>((w, r) => r.map((c, i) => Math.max(w[i] ?? 0, c.length)), []);
  return rows.map((r) => `  ${r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i]!))).join("  ")}`.trimEnd());
}

function stateLine(input: StatusInput): string {
  const mode = factoryMode(input.state, input.inFlight.length);
  const shown = mode === "draining" ? `draining (${plural(input.inFlight.length, "run")} left)` : mode;
  const { commit, at } = input.deploy;
  const deployed = commit ? `deployed ${commit.slice(0, 7)}${at ? ` ${span(since(input.now, at))} ago (${at.slice(0, 16).replace("T", " ")} UTC)` : ""}` : "not a deploy";
  return `State      ${shown} · ${deployed}`;
}

function healthLines(input: StatusInput): string[] {
  const { now } = input;
  const linear = !input.polling
    ? "not checked: FACTORY_POLL isn't on here"
    : input.state === "stopped"
      ? "not checked: the factory is stopped"
      : input.lastPolledAt === null
        ? `${WARN}never checked`
        : `${since(now, input.lastPolledAt) > POLL_STALE_MINUTES * 60_000 ? WARN : ""}last checked ${span(since(now, input.lastPolledAt))} ago`;

  const { total, free } = input.disk;
  const used = `${((total - free) / GB).toFixed(1)} of ${(total / GB).toFixed(1)} GB used (${Math.round(((total - free) / total) * 100)}%)`;
  const disk = free < total * DISK_LOW ? `${WARN}${used}: under ${Math.round(DISK_LOW * 100)}% free, more than sweep-runs can free` : used;

  const patDays = Math.ceil((Date.parse(`${input.patExpires}T00:00:00Z`) - now.getTime()) / DAY);
  const pat = `${patDays <= PAT_WARN_DAYS ? WARN : ""}${patDays < 0 ? `expired ${-patDays} days ago` : `expires in ${patDays} days`} (${input.patExpires})`;

  const snap = input.snapshot;
  const snapshot =
    "error" in snap
      ? `${WARN}${snap.error}`
      : (() => {
          const days = Math.floor(since(now, snap.createdAt) / DAY);
          return `${days > SNAPSHOT_STALE_DAYS ? WARN : ""}${snap.name}, ${plural(days, "day")} old`;
        })();

  return table([
    ["Linear", linear],
    ["Disk", disk],
    ["GitHub PAT", pat],
    ["Snapshot", snapshot],
  ]);
}

/** The grill queue: the active grill with its runner's state (warm, stopped, booting stack), then the queued ones in order. */
function grillLines(input: StatusInput): string[] {
  const open = inQueueOrder(input.grills);
  if (open.length === 0) return ["Grills     none"];
  const active = open.filter((g) => holdsThePlace(g.state)).length;
  const rows = open.map((g) => {
    if (g.state === "queued") return [g.ticket, "queued"];
    const runner = g.state === "warm" && g.stackReady === false ? "warm, booting stack" : g.state;
    return [g.ticket, runner, `last message ${span(since(input.now, g.lastActiveAt))} ago`];
  });
  return [`Grills     ${active} active, ${open.length - active} queued`, ...table(rows)];
}

export function renderStatus(input: StatusInput): string {
  const { now } = input;
  const inFlight = input.inFlight.length
    ? table(input.inFlight.map((r) => [r.ticket, r.task, r.step ?? "queued", span(since(now, r.createdAt))]))
    : ["  none"];
  const recent = input.recent.length
    ? table(
        input.recent.map((r) => [
          r.ticket,
          r.task,
          r.status,
          span(Date.parse(r.finishedAt) - Date.parse(r.createdAt)),
          (r.prUrls ?? []).join(" "),
        ]),
      )
    : ["  none"];
  return [
    stateLine(input),
    `Refactors  ${input.autoRefactor ? "automatic: candidates go straight to implement" : "ask first: candidates go to explore, then wait on you"}`,
    "",
    `In flight  ${input.inFlight.length} of ${input.maxRuns}`,
    ...inFlight,
    "",
    ...grillLines(input),
    "",
    "Recent",
    ...recent,
    "",
    "Health",
    ...healthLines(input),
  ].join("\n");
}
