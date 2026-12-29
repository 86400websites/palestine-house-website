import test from "node:test";
import assert from "node:assert/strict";
import { explicitAttendance, explicitAttendanceExperimentEnabled, isExplicitAttendanceChange } from "../../src/lib/planning/explicit-facts";

test("experimental attendance writes are disabled unless explicitly enabled in development", () => {
  assert.equal(explicitAttendanceExperimentEnabled({}), false);
  assert.equal(explicitAttendanceExperimentEnabled({ NODE_ENV: "development" }), false);
  assert.equal(explicitAttendanceExperimentEnabled({ NODE_ENV: "production", DARB_EXPLICIT_ATTENDANCE_ENABLED: "true" }), false);
  assert.equal(explicitAttendanceExperimentEnabled({ NODE_ENV: "development", DARB_EXPLICIT_ATTENDANCE_ENABLED: "true" }), true);
});

test("recognises only explicit standalone attendance statements", () => {
  assert.equal(explicitAttendance("Attendance: 50"), 50);
  assert.equal(explicitAttendance("Change attendance to 100 guests"), 100);
  assert.equal(explicitAttendance("We expect 1,000 people."), 1000);
  assert.equal(isExplicitAttendanceChange("Change attendance to 100 guests"), true);
  assert.equal(isExplicitAttendanceChange("We expect 100 guests"), false);
  for (const text of ["Could attendance be 100?", "Maybe 100 guests", "Change attendance to 50 or 100", "Expect 0 people", "Expect 100001 guests", "I have 50 volunteers and 100 guests"]) {
    assert.equal(explicitAttendance(text), null, text);
  }
});
