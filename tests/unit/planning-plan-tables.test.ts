import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalSection, parseBudget, parseProgramme, sectionTable, serialiseBudget, serialiseProgramme, sectionText } from "../../src/lib/planning/plan-tables";
import { makeEvent } from "./planning-fixtures";

const event = makeEvent({ startTime: "18:00", endTime: "21:00", currency: "GBP", budgetAmount: 1500 });

test("a programme shows start, end and duration for every row and a total", () => {
  const t = sectionTable("programme", "Welcome & Arrival | 30\nDinner | 150", event)!;
  assert.deepEqual(t.rows, [["18:00", "18:30", "Welcome & Arrival", "30"], ["18:30", "21:00", "Dinner", "150"]]);
  assert.deepEqual(t.totals, [["", "", "Total scheduled minutes", "180"]]);
  assert.equal(t.attention, false);
});

test("the shapes a model uses for a programme are all read as the same rows", () => {
  for (const text of [
    "| Activity | Minutes |\n|---|---|\n| Welcome | 30 |\n| **Dinner** | 150 mins |",
    "Activity | Duration (minutes)\nWelcome | 30 minutes\nDinner | 150\nTotal | 180",
    "Welcome | ٣٠\nDinner | ١٥٠ دقيقة",
  ]) assert.equal(canonicalSection("programme", text), "Welcome | 30\nDinner | 150", text);
  for (const text of ["18:00–18:30 | Welcome\n18:30–21:00 | Dinner", "| Time | Activity |\n|--|--|\n| 18:00 - 18:30 | Welcome |\n| 18:30 - 21:00 | Dinner |", "- 18:00-18:30: Welcome\n- 18:30-21:00: Dinner"]) {
    assert.equal(canonicalSection("event_day", text), "18:00-18:30 | Welcome\n18:30-21:00 | Dinner", text);
  }
});

test("prose is left exactly as written", () => {
  const prose = "Guests arrive from 18:00.\nWe serve maqluba, then stories.";
  assert.equal(canonicalSection("programme", prose), prose);
  assert.equal(sectionTable("programme", prose, event), null);
  assert.equal(parseBudget("About £300 for food"), null);
});

test("a budget shows amounts in one currency format with total and remainder", () => {
  const t = sectionTable("budget_breakdown", "| Item | Cost | Status |\n|---|---|---|\n| Food | £750.00 | estimate |\n| Venue | 250 | confirmed |\n| Total | £1,000 | |", event)!;
  assert.deepEqual(t.rows, [["Food", "£750", "Estimate"], ["Venue", "£250", "Confirmed"]]);
  assert.deepEqual(t.totals, [["Total of listed costs", "£1,000", ""], ["Remaining budget", "£500", ""]]);
  assert.match(t.notes.join(" "), /includes estimates/);
});

test("a cost is confirmed only when it says so", () => {
  assert.equal(parseBudget("Food | 10 | to be confirmed")![0].status, "estimate");
  assert.equal(parseBudget("Food | 10 | not confirmed")![0].status, "estimate");
  assert.equal(parseBudget("Food | 10")![0].status, "estimate");
});

test("overspending and unfinished rows are pointed out, never hidden", () => {
  const over = sectionTable("budget_breakdown", "Food | 1600 | estimate\nVenue | | estimate", event)!;
  assert.match(over.notes.join(" "), /exceed the saved budget by £100/);
  assert.equal(over.rows[1][1], "Not known");
  const half = sectionTable("programme", "Welcome | 30\nDinner | ", event)!;
  assert.equal(half.rows[1].at(-1), "Not set"); assert.equal(half.attention, true);
});

test("Arabic tables have Arabic headings and copied text has no storage format", () => {
  const t = sectionTable("programme", "استقبال | 30\nعشاء | 150", event, true)!;
  assert.deepEqual(t.headings, ["البداية", "النهاية", "النشاط", "الدقائق"]);
  for (const [k, v] of [["programme", "Welcome | 30"], ["budget_breakdown", "Food | 750 | estimate"], ["team", "Host | Greets guests"]] as const) {
    assert.doesNotMatch(sectionText(k, v, event), /\|/);
  }
  assert.equal(parseProgramme("Role | Person"), null);
});

test("a row that is only half filled in stays a table row", () => {
  for (const rows of [[{ label: "", minutes: 30, start: null, end: null }], [{ label: "Dinner", minutes: null, start: null, end: null }], [{ label: "Dinner", minutes: null, start: "18:00", end: "" }]]) {
    assert.deepEqual(parseProgramme(serialiseProgramme(rows)), rows);
  }
  for (const rows of [[{ label: "", amount: "5", status: "estimate" as const }], [{ label: "Food", amount: "", status: "confirmed" as const }]]) {
    assert.deepEqual(parseBudget(serialiseBudget(rows)), rows);
  }
});
