import { describe, expect, it } from "vitest";
import { linearComment } from "../../src/logic.ts";
import { findingsFold, latestReviewFindings, REVIEW_FINDINGS_TAG, reviewHandOff } from "./findings.ts";
import type { Finding } from "./review.ts";

const finding = (over: Partial<Finding> = {}): Finding => ({ axis: "standards", repo: "api", where: "app/models/quote.rb:12", body: "Possible Duplicated Code.", ...over });
const comment = (body: string, createdAt = "2026-11-28T10:00:00Z") => ({ body, createdAt, isMe: true });

describe("reviewHandOff", () => {
  it("hands findings back to implement when Oscar, not review, queued the latest implement run", () => {
    expect(reviewHandOff({ posted: true, findings: 2, implementQueuedBy: null, bulkParent: false, queuedBy: null })).toBe("implement");
    expect(reviewHandOff({ posted: true, findings: 2, implementQueuedBy: "explore", bulkParent: false, queuedBy: null })).toBe("implement");
  });

  it("goes on to merge after review's round, or with no findings left", () => {
    expect(reviewHandOff({ posted: true, findings: 2, implementQueuedBy: "review", bulkParent: false, queuedBy: "fix-ci" })).toBe("merge");
    expect(reviewHandOff({ posted: true, findings: 0, implementQueuedBy: null, bulkParent: false, queuedBy: null })).toBe("merge");
  });

  it("ends a batch's review on Oscar's review, never merge, which doesn't run on a bulk parent", () => {
    expect(reviewHandOff({ posted: true, findings: 0, implementQueuedBy: null, bulkParent: true, queuedBy: null })).toBe("human-review");
    expect(reviewHandOff({ posted: true, findings: 2, implementQueuedBy: "review", bulkParent: true, queuedBy: "fix-ci" })).toBe("human-review");
  });

  it("starts a new round on a batch review the sweep queued, though review queued the last implement run", () => {
    expect(reviewHandOff({ posted: true, findings: 2, implementQueuedBy: "review", bulkParent: true, queuedBy: null })).toBe("implement");
  });

  it("waits on Oscar with no PR to post on", () => {
    expect(reviewHandOff({ posted: false, findings: 2, implementQueuedBy: null, bulkParent: false, queuedBy: null })).toBe("human");
  });
});

describe("findingsFold and latestReviewFindings", () => {
  const findings = [
    finding(),
    finding({ axis: "spec", repo: "app", where: null, body: "No test of the trimmed term.\nTicket: \"no match clears the highlight\"." }),
  ];
  const handOff = (fs: Finding[]) => linearComment(`Reviewed: fine.\n\n${findingsFold(fs)}\n\nHanding off: \`oscar-factory:implement\` queued.`, "r1", REVIEW_FINDINGS_TAG);

  it("reads back what the fold wrote, without the head or the hand-off line", () => {
    expect(latestReviewFindings([comment(handOff(findings))])).toBe(
      [
        "- **Standards**, api `app/models/quote.rb:12`: Possible Duplicated Code.",
        '- **Spec**, app: No test of the trimmed term.\n  Ticket: "no match clears the highlight".',
      ].join("\n"),
    );
  });

  it("takes the latest tagged comment, skipping others", () => {
    const comments = [comment(handOff([finding({ body: "Old." })])), comment(handOff([finding({ body: "New." })])), comment(linearComment("Merged.", "r3"))];
    expect(latestReviewFindings(comments)).toContain("New.");
  });

  it("is null with no tagged comment, or Oscar's own text that only looks like one", () => {
    expect(latestReviewFindings([comment(linearComment(findingsFold(findings), "r1"))])).toBeNull();
    expect(latestReviewFindings([comment(`${REVIEW_FINDINGS_TAG}\n\n${findingsFold(findings)}`)])).toBeNull();
  });
});
