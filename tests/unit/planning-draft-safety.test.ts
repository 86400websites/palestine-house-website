import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewSaveBlock, temporaryDraftIsCurrent } from "../../src/lib/planning/draft-safety";

test("temporary suggestions fail closed when the event changed or the baseline is missing", () => {
  assert.equal(temporaryDraftIsCurrent(4, 4), true);
  assert.equal(temporaryDraftIsCurrent(4, 5), false);
  assert.equal(temporaryDraftIsCurrent(undefined, 4), false);
});

test("reviews cannot save temporary sections or proposals from an older screen", () => {
  assert.equal(reviewSaveBlock(4, 4, true, true), "temporary");
  assert.equal(reviewSaveBlock(4, 5, false, false), "changed");
  assert.equal(reviewSaveBlock(4, 4, false, true), null);
  assert.equal(reviewSaveBlock(4, 4, true, false), null);
});
