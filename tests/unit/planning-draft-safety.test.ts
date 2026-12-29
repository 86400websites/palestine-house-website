import { test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDraftIsCurrent } from "../../src/lib/planning/draft-safety";

test("temporary suggestions fail closed when the event changed or the baseline is missing", () => {
  assert.equal(temporaryDraftIsCurrent(4, 4), true);
  assert.equal(temporaryDraftIsCurrent(4, 5), false);
  assert.equal(temporaryDraftIsCurrent(undefined, 4), false);
});
