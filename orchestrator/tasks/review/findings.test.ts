import { describe, expect, it } from "vitest";
import { linearComment } from "../../src/logic.ts";
import { findingsFold, latestReviewFindings, REVIEW_FINDINGS_TAG, REVIEW_ROUNDS, reviewHandOff, reviewRounds } from "./findings.ts";
import type { Finding } from "./review.ts";

const finding = (over: Partial<Finding> = {}): Finding => ({ axis: "standards", repo: "api", where: "app/models/quote.rb:12", body: "Possible Duplicated Code.", ...over });
const comment = (body: string, createdAt = "2026-11-28T10:00:00Z") => ({ body, createdAt, isMe: true });

describe("reviewHandOff", () => {
  const args = { posted: true, findings: 2, changesRequested: false, rounds: 0, intoBulk: false, bulkParent: false, queuedBy: null as string | null };
  const handOff = (over: Partial<typeof args> = {}) => reviewHandOff({ ...args, ...over });

  it("hands findings back to implement for the first round, whatever the verdict", () => {
    expect(handOff()).toBe("implement");
    expect(handOff({ changesRequested: true })).toBe("implement");
  });

  it("goes on to merge after the first round when the review passed, or with no findings left", () => {
    expect(handOff({ rounds: 1 })).toBe("merge");
    expect(handOff({ findings: 0 })).toBe("merge");
  });

  it("hands findings back again while the review still asks for changes, up to REVIEW_ROUNDS", () => {
    expect(handOff({ rounds: 1, changesRequested: true })).toBe("implement");
    expect(handOff({ rounds: REVIEW_ROUNDS - 1, changesRequested: true })).toBe("implement");
    expect(handOff({ rounds: REVIEW_ROUNDS, changesRequested: true })).toBe("merge");
  });

  it("stops a sub-ticket into a bulk branch for Oscar when changes are still asked for: no agent judges that merge", () => {
    expect(handOff({ rounds: REVIEW_ROUNDS, changesRequested: true, intoBulk: true })).toBe("human");
    expect(handOff({ findings: 0, changesRequested: true, intoBulk: true })).toBe("human");
    expect(handOff({ rounds: 1, intoBulk: true })).toBe("merge");
  });

  it("ends a batch's review on Oscar's review, never merge, which doesn't run on a bulk parent", () => {
    expect(handOff({ findings: 0, bulkParent: true })).toBe("human-review");
    expect(handOff({ rounds: 1, changesRequested: true, bulkParent: true, queuedBy: "fix-ci" })).toBe("human-review");
  });

  it("starts a new round on a batch review the sweep queued, though review queued the last implement run", () => {
    expect(handOff({ rounds: 1, bulkParent: true, queuedBy: null })).toBe("implement");
  });

  it("waits on Oscar with no PR to post on", () => {
    expect(handOff({ posted: false })).toBe("human");
  });
});

describe("reviewRounds", () => {
  const run = (task: string, next: string | null, status = "succeeded") => ({ task, status, next });

  it("counts the implement runs review queued in a row, back to one something else queued", () => {
    expect(reviewRounds([])).toBe(0);
    expect(reviewRounds([run("implement", "fix-ci"), run("review", null, "running")])).toBe(0);
    expect(reviewRounds([run("implement", "review"), run("review", "implement"), run("implement", "review"), run("review", null, "running")])).toBe(1);
    expect(
      reviewRounds([run("implement", "review"), run("review", "implement"), run("implement", "fix-ci"), run("fix-ci", "review"), run("review", "implement"), run("implement", "review")]),
    ).toBe(2);
  });

  it("starts over when Oscar queues implement himself", () => {
    expect(reviewRounds([run("review", "implement"), run("implement", "review"), run("review", "human"), run("implement", "review")])).toBe(0);
  });

  it("skips cancelled runs, as handedOffBy does", () => {
    expect(reviewRounds([run("review", "implement"), run("implement", null, "cancelled"), run("implement", "review")])).toBe(1);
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
