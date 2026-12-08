import path from "node:path";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

export const config = {
  /** Run folders, git mirrors and the SQLite file. A Fly volume in production. */
  dataDir: path.resolve(process.env.DATA_DIR ?? "./data"),
  port: Number(process.env.PORT ?? 3000),

  linearTeam: process.env.FACTORY_TEAM ?? "REC",
  /** The team's state for a ticket whose PRs wait only on Oscar's review before they merge. */
  reviewState: process.env.FACTORY_REVIEW_STATE ?? "In Review",

  githubOwner: process.env.GITHUB_OWNER ?? "bunnyapp",
  /**
   * Repos bundled into every run. Order matters only for logs. Each must be cloned in the warm
   * snapshot (runner/Dockerfile.warm), so a deploy that adds one goes out after the snapshot rebuild.
   */
  repos: (
    process.env.FACTORY_REPOS ?? "api,app,portal,kong,components,docs,docs-developer,skills-internal,integration-tests"
  ).split(","),
  baseBranch: "main",
  draftPrs: (process.env.FACTORY_DRAFT_PRS ?? "true") === "true",
  /**
   * The factory says which PRs it would merge, and merges none. Anything but "false" keeps it on,
   * so a typo never starts merging.
   */
  mergeDryRun: (process.env.FACTORY_MERGE_DRY_RUN ?? "true") !== "false",

  /** The time zone clock triggers fire in, and the one a ticket the factory files is dated in. */
  timeZone: process.env.FACTORY_TZ ?? "America/Los_Angeles",
  /**
   * When the clock files a refactor-scan ticket: a five-field cron in `timeZone`, such as
   * `0 7 * * 1,4`. Unset, the clock is off and only `fac refactor` files one. refactor-scan took
   * the clock over from deepen-scan, so the cron set under the old name still counts.
   */
  refactorScanCron: (process.env.FACTORY_REFACTOR_SCAN_CRON ?? process.env.FACTORY_DEEPEN_SCAN_CRON)?.trim() || null,

  snapshot: () => required("FACTORY_SNAPSHOT"),
  claudeSecret: process.env.CLAUDE_SECRET ?? "claude-oauth-token",
  /** How long Claude may run before the factory gives up. */
  claudeTimeoutMinutes: Number(process.env.CLAUDE_TIMEOUT_MINUTES ?? 60),
  /**
   * The most runs in flight at once, across all tickets. Each runner takes the snapshot's 4 vCPU and
   * 8 GiB, so Daytona's tier 2 allows about 25; the shared Claude subscription's rate limits bind first.
   */
  maxRuns: Number(process.env.FACTORY_MAX_RUNS ?? 3),

  /**
   * `on` lets this machine start runs; anything else, or unset, starts none. Set only as a Fly
   * secret, so a laptop never starts runs. `fac stop` (scripts/factory.ts) stops a machine that has it.
   */
  poll: process.env.FACTORY_POLL,
  /** The commit the image was built from, and when it was deployed: set by the Dockerfile. */
  deploy: { commit: process.env.FACTORY_COMMIT ?? null, at: process.env.FACTORY_DEPLOYED_AT ?? null },
  /** The day GH_TOKEN, a fine-grained PAT, expires (docs/services.md, decision 7). */
  patExpires: process.env.GH_TOKEN_EXPIRES ?? "2026-12-17",

  ghToken: () => required("GH_TOKEN"),
  linearApiKey: () => required("LINEAR_API_KEY"),
  /**
   * The signing secret of the Linear webhook that calls /webhooks/linear (src/linear-webhook.ts).
   * Unset, the endpoint answers 404 and only the backstop picks tickets up.
   */
  linearWebhookSecret: process.env.LINEAR_WEBHOOK_SECRET || null,
  /**
   * The Bunny Factory Slack app's signing secret, and Oscar's Slack user ID: the only user the bot
   * listens to, and whom the digest is sent to as a DM (functions/digest.ts). With either unset,
   * /webhooks/slack (src/slack-webhook.ts) answers 404; with no user ID, no digest is sent and its
   * notifications wait.
   */
  slackSigningSecret: process.env.SLACK_SIGNING_SECRET || null,
  slackOscarUserId: process.env.SLACK_OSCAR_USER_ID || null,
  /**
   * The app's Bot User OAuth Token (xoxb-…), which the orchestrator posts with (src/slack.ts).
   * Unset, no digest is sent, and a call to Slack throws.
   */
  slackBotToken: process.env.SLACK_BOT_TOKEN || null,
  /**
   * The name of a Daytona Secret holding a Linear API key, mounted in a grill's runner as
   * LINEAR_API_KEY (src/grill-runtime.ts): the runner sees a placeholder, which Daytona swaps for the
   * key on requests to Linear. Unset, a grill's session has no Linear access and is told so. The
   * Secret must exist in the Daytona organization, or the runner can't be created.
   */
  grillLinearSecret: process.env.GRILL_LINEAR_SECRET || null,
  /**
   * The orchestrator's address as Oscar's browser reaches it, such as
   * `https://oscar-bunny-factory.fly.dev`: what a grill's hosted round is linked under
   * (src/grill-round-host.ts). Unset, it is the origin Inngest is told to call (fly.toml sets that
   * one); with neither, a round can't be linked and the grill's thread says so.
   */
  publicUrl: process.env.FACTORY_PUBLIC_URL || process.env.INNGEST_SERVE_ORIGIN || null,
  daytonaApiKey: () => required("DAYTONA_API_KEY"),
};
