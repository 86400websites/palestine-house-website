import test from "node:test";
import assert from "node:assert/strict";
import { analyseBudget, analyseSchedule, budgetPerAttendee, scheduleWarning } from "../../src/lib/planning/calculations";
import { choicesForReply } from "../../src/lib/planning/updates";

test("150 minutes of a three-hour event leave 30 minutes and yield times", () => {
  const plan = analyseSchedule("Welcome | 30\nStory | 25\nDinner | 60\nDiscussion | 35", "18:00", "21:00");
  assert.equal(plan.total, 150);
  assert.equal(plan.window, 180);
  assert.equal(plan.difference, 30);
  assert.equal(plan.rows[0].start, "18:00");
  assert.equal(plan.rows.at(-1)?.end, "20:30");
  assert.match(scheduleWarning(plan) ?? "", /30 minutes remain/);
});
test("revised schedule, overflow, overnight, invalid and free text remain distinct", () => {
  assert.equal(analyseSchedule("A | 30\nB | 30\nC | 60\nD | 30", "18:00", "21:00").difference, 30);
  assert.equal(analyseSchedule("A | 200", "18:00", "21:00").difference, -20);
  assert.equal(analyseSchedule("A | 90", "23:30", "01:00").rows[0].end, "01:00");
  assert.equal(analyseSchedule("A | 0", "18:00", "21:00").kind, "invalid");
  assert.equal(analyseSchedule("Meet and eat", "18:00", "21:00").kind, "unstructured");
});
test("explicit clock slots identify overlap, uncovered time and out-of-window activities", () => {
  const plan = analyseSchedule("18:00-19:00 | Welcome\n18:30-20:00 | Supper", "18:00", "21:00");
  assert.equal(plan.overlapMinutes, 30);
  assert.equal(plan.difference, 60);
  assert.match(scheduleWarning(plan) ?? "", /overlap by 30/);
  const outside = analyseSchedule("17:30-18:30 | Setup", "18:00", "21:00");
  assert.equal(outside.outsideMinutes, 30);
  assert.equal(outside.difference, 150);
  const overnight = analyseSchedule("23:30-00:15 | Stories\n00:15-01:00 | Food", "23:30", "01:00");
  assert.equal(overnight.difference, 0);
  assert.equal(overnight.overlapMinutes, 0);
});
test("total budget per attendee changes when attendance changes", () => {
  assert.equal(budgetPerAttendee(1500, 50), 30);
  assert.equal(budgetPerAttendee(1500, 100), 15);
  assert.equal(budgetPerAttendee(1500, 0), null);
});
test("budget totals separate estimates and confirmed items without inventing unknown costs", () => {
  const budget = analyseBudget("Catering | 1000 | estimate\nVenue | 250 | confirmed", "GBP", 1500);
  assert.equal(budget?.total, 1250);
  assert.equal(budget?.remaining, 250);
  assert.equal(budget?.estimated, true);
  assert.equal(analyseBudget("Venue | unknown", "GBP", 1500), null);
  assert.equal(analyseBudget("Venue | 1.001 | estimate", "GBP", 1500), null);
});
test("reply choices require a visible final question", () => {
  const choices = ["Register online", "Register in person"];
  assert.deepEqual(choicesForReply("Here is your invitation.", choices), []);
  assert.deepEqual(choicesForReply("How should guests register?", choices), choices);
  assert.deepEqual(choicesForReply("كيف يسجل الضيوف؟", choices), choices);
});
