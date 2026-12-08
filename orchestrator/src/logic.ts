// Pure logic: no I/O, so it is unit-tested in test/logic.test.ts.

export type Ticket = {
  id: string;
  identifier: string;
  title: string;
  description: string;
  url: string;
  branchName: string;
  labels: string[];
  updatedAt: string;
};

export type ChangedRepo = { repo: string; commits: number };

/** Every Linear comment the factory posts carries this marker, so the factory can skip them when it reads comments back. */
export const COMMENT_MARKER = "🏭 oscar-factory";

/**
 * Everything the factory posts on GitHub carries this marker. The factory posts as Oscar (the
 * PAT's owner), so the author alone can't tell Oscar's own comments from the factory's.
 */
export const GITHUB_MARKER = "<!-- oscar-factory -->";

export function markForGithub(body: string): string {
  return `${body.trimEnd()}\n\n${GITHUB_MARKER}`;
}

/** Posted by the factory: the marker, or the footer of a PR body or review from before it. */
export function isFactoryGithubBody(body: string): boolean {
  return body.includes(GITHUB_MARKER) || /(?:Opened|Posted) by Oscar's factory/.test(body);
}

/** Tickets on this page pick-up-tickets may start a run on, without duplicates. `busy` holds a ticket back. */
export function selectNewTickets(issues: Ticket[], busy: (ticket: Ticket) => boolean): Ticket[] {
  const seen = new Set<string>();
  return issues.filter((t) => {
    if (seen.has(t.id) || busy(t)) return false;
    seen.add(t.id);
    return true;
  });
}

/** The newest `updatedAt` seen so far. ISO-8601 strings in UTC sort as text. */
export function advanceCursor(prev: string | null, issues: Ticket[]): string | null {
  return issues.reduce<string | null>((max, t) => (max === null || t.updatedAt > max ? t.updatedAt : max), prev);
}

/**
 * The cursor after a pickup pass that left `waiting` (the oldest ticket it couldn't start) for
 * later: it stops short of that ticket, so the next pass fetches it again. With nothing waiting, `advanceCursor`.
 */
export function cursorAfterPoll(prev: string | null, issues: Ticket[], waiting: Ticket | null): string | null {
  return advanceCursor(prev, waiting ? issues.filter((t) => t.updatedAt < waiting.updatedAt) : issues);
}

/** A ticket on the other end of a "blocks" relation, with its state as Linear's state type says. */
export type Linked = { identifier: string; state: "open" | "done" | "cancelled" };

/** The blockers still open: a ticket with any waits, and pick-up-tickets starts no run on it. */
export function blockedBy(blockers: readonly Linked[]): string[] {
  return blockers.filter((b) => b.state === "open").map((b) => b.identifier);
}

/**
 * Of the tickets a just-closed ticket blocks, those it set free: still open, and every blocker
 * closed. Each gets a comment, which brings it back to pick-up-tickets.
 */
export function nowUnblocked(dependents: readonly (Linked & { id: string; blockers: readonly Linked[] })[]): { id: string; identifier: string }[] {
  return dependents.filter((d) => d.state === "open" && blockedBy(d.blockers).length === 0).map(({ id, identifier }) => ({ id, identifier }));
}

export type RunDecision<T> = { ticket: Ticket; task: T; outcome: "started" | "waiting" | "capped" };

/**
 * Which runnable tickets start, oldest first: up to `free` start, a ticket past the loop cap
 * (`capped`) never does and takes no slot, and the rest wait.
 */
export function decideRuns<T>(
  runnable: readonly { ticket: Ticket; task: T }[],
  free: number,
  capped: (ticket: Ticket, task: T) => boolean,
): RunDecision<T>[] {
  let left = free;
  return [...runnable]
    .sort((a, b) => (a.ticket.updatedAt < b.ticket.updatedAt ? -1 : a.ticket.updatedAt > b.ticket.updatedAt ? 1 : 0))
    .map(({ ticket, task }) => {
      if (capped(ticket, task)) return { ticket, task, outcome: "capped" as const };
      if (left <= 0) return { ticket, task, outcome: "waiting" as const };
      left--;
      return { ticket, task, outcome: "started" as const };
    });
}

/** A PR's URL as a short Markdown link: `[bunnyapp/app#3534](…)`. */
export const prRef = (u: string) => `[${u.replace("https://github.com/", "").replace("/pull/", "#")}](${u})`;
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * A run in flight is lost when Inngest hasn't called its function for `staleMinutes`: its heartbeat,
 * or its creation for a run that never started. Inngest calls a live run at every step and every
 * wake from a sleep, and no sleep or step in a run comes near the limit.
 */
export function isLostRun(run: { createdAt: string; lastSeenAt: string | null }, now: Date, staleMinutes: number): boolean {
  const seen = Date.parse(run.lastSeenAt ?? run.createdAt);
  return now.getTime() - seen > staleMinutes * 60_000;
}

/**
 * The factory sandboxes to delete: those whose run this orchestrator knows and has finished. A
 * sandbox of a run it doesn't know is left alone, since another orchestrator (local dev, or Fly)
 * shares the Daytona account and may own it.
 */
export function leftoverSandboxes(
  sandboxes: { id: string; runId: string | undefined }[],
  statuses: Record<string, string>,
): string[] {
  return sandboxes
    .filter(({ runId }) => runId !== undefined && statuses[runId] !== undefined && !["requested", "running"].includes(statuses[runId]!))
    .map(({ id }) => id);
}

export function sandboxName(identifier: string, runId: string): string {
  return `oscar-factory-${identifier}-${runId.slice(0, 8)}`.toLowerCase();
}

export function shQuote(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`;
}

/**
 * Daytona runs commands as root. Run them as the `daytona` user in a login shell instead:
 * `-E` keeps Daytona's proxy and CA variables and the Secret placeholder, and the login shell
 * adds ~/.local/bin (claude) and the NO_PROXY profile script.
 */
export function asDaytona(cmd: string): string {
  return `sudo -E -u daytona -H bash -lc ${shQuote(`cd ~ && ${cmd}`)}`;
}

/** Parses `<repo> <new commit count>` lines from the sandbox. */
export function parseChangedRepos(stdout: string): ChangedRepo[] {
  return stdout
    .split("\n")
    .map((line) => /^([a-z][\w-]*) (\d+)$/.exec(line.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ repo: m[1]!, commits: Number(m[2]) }))
    .filter((r) => r.commits > 0);
}

/**
 * A factory comment for Linear: the marker, the run it's about if any, a tag naming what the
 * comment is if it's one the factory reads back (`explore findings`), then the text.
 */
export function linearComment(text: string, runId: string | null, tag?: string): string {
  const head = [COMMENT_MARKER, runId ? `run \`${runId}\`` : null, tag ?? null].filter(Boolean).join(" · ");
  return `${head}\n\n${text}`;
}

/** Whether a factory comment carries the tag on its marker line. */
export function hasCommentTag(body: string, tag: string): boolean {
  const head = body.split("\n", 1)[0]!;
  return isFactoryComment(body) && head.split(" · ").includes(tag);
}

/** A factory comment's text, without its marker line. */
export function commentText(body: string): string {
  return isFactoryComment(body) ? body.slice(body.indexOf("\n") + 1).trim() : body.trim();
}

export function isFactoryComment(body: string): boolean {
  return body.startsWith(COMMENT_MARKER);
}

/** An evidence image in the agent's PR body: `![alt](evidence/<file>)`, relative or absolute. */
const EVIDENCE_IMAGE = /!\[([^\]]*)\]\((?:\S*\/)?evidence\/([^)\s]+)\)/g;

export type EvidenceRef = { alt: string; file: string };

/** Evidence files the PR body references, each once, in order. */
export function evidenceRefs(body: string): EvidenceRef[] {
  const seen = new Set<string>();
  return [...body.matchAll(EVIDENCE_IMAGE)].flatMap(([, alt, file]) => {
    if (seen.has(file!)) return [];
    seen.add(file!);
    return [{ alt: alt!, file: file! }];
  });
}

/** Evidence images pointed at their uploaded URLs, for Linear, which shows them inline. A file with no URL is marked as not captured. */
export function inlineEvidence(body: string, urls: Record<string, string>): string {
  return body.replace(EVIDENCE_IMAGE, (_, alt: string, file: string) => {
    const url = urls[file];
    return url ? `![${alt}](${url})` : `${alt} _(not captured)_`;
  });
}

/**
 * Evidence images become links to their uploaded URLs: GitHub can't show Linear-hosted media
 * inline, so a labelled link beats a broken image. A file with no URL is marked as not captured.
 */
export function linkEvidence(body: string, urls: Record<string, string>): string {
  return body.replace(EVIDENCE_IMAGE, (_, alt: string, file: string) => {
    const url = urls[file];
    if (!url) return `${alt} _(not captured)_`;
    const icon = /\.(webm|mp4|mov)$/i.test(file) ? "▶" : "🖼";
    return `[${icon} ${alt}](${url})`;
  });
}

/**
 * Whether the orchestrator may start from a local checkout `behind` commits behind its upstream.
 * Returns the reason to refuse, or null to start. Code merged on the git host but not pulled
 * would otherwise run silently: REC-8812's explore posted the old findings layout because the
 * orchestrator started two commits behind the question-card merge.
 */
export function staleCheckoutRefusal(behind: number, branch: string, allowStale: boolean): string | null {
  if (behind === 0 || allowStale) return null;
  return (
    `This checkout is ${behind} commit${behind === 1 ? "" : "s"} behind origin/${branch}, so merged changes would not run. ` +
    `Pull first, or set FACTORY_ALLOW_STALE=1 to start anyway.`
  );
}

/** Whether the factory takes new runs: `fac start` and `fac stop` (scripts/factory.ts) set it. */
export type FactoryState = "running" | "stopped";

/**
 * Whether this machine may start a run: only with FACTORY_POLL exactly `on`, which only the Fly
 * machine sets, and only while the factory is running. A laptop, without it, never starts one.
 */
export function mayStartRuns(poll: string | undefined, state: FactoryState): boolean {
  return poll === "on" && state === "running";
}

/** What `fac status` calls the factory: stopped with runs still in flight is draining. */
export function factoryMode(state: FactoryState, inFlight: number): "running" | "draining" | "stopped" {
  if (state === "running") return "running";
  return inFlight > 0 ? "draining" : "stopped";
}

/** A day, in ms. */
export const DAY_MS = 86_400_000;

/** Run folders (`<dataDir>/runs/<id>`) are kept this long. SQLite rows are kept forever. */
export const RUN_FOLDER_DAYS = 30;
/** Below this share of the volume free, sweep-runs deletes run folders, oldest first... */
export const DISK_LOW = 0.2;
/** ...until this share is free. */
export const DISK_TARGET = 0.25;

/** A run's folder on the data volume: `at` is when it last changed (ms), `bytes` its size. */
export type RunFolder = { id: string; at: number; bytes: number };

/** The data volume's size and the bytes free on it. */
export type VolumeSpace = { total: number; free: number };
/**
 * The run folders sweep-runs deletes: every one older than RUN_FOLDER_DAYS, and, when less than
 * DISK_LOW of the volume is free, the oldest of the rest until DISK_TARGET is free. A run in flight
 * keeps its folder whatever its age. Only run folders are ever candidates: never the mirrors or
 * factory.db.
 */
export function runFoldersToPrune(
  folders: readonly RunFolder[],
  inFlight: ReadonlySet<string>,
  disk: VolumeSpace,
  now: Date,
): string[] {
  const maxAge = RUN_FOLDER_DAYS * DAY_MS;
  const target = disk.free < disk.total * DISK_LOW ? disk.total * DISK_TARGET : 0;
  let free = disk.free;
  return [...folders]
    .sort((a, b) => a.at - b.at)
    .filter((f) => {
      if (inFlight.has(f.id)) return false;
      if (now.getTime() - f.at <= maxAge && free >= target) return false;
      free += f.bytes;
      return true;
    })
    .map((f) => f.id);
}

/** A span as `45s`, `12m`, `1h 15m`, `2h`, `2d 4h` or `3d`. */
export function span(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return `${Math.max(0, Math.floor(ms / 1000))}s`;
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  return h % 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${Math.floor(h / 24)}d`;
}
