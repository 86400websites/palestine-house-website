/* F1 regression: Darb's internal update must never be readable, and must
   never be silently lost. The replies are the ones recorded, word for word,
   in the final acceptance review on 29 December 2026. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { StreamSplitter } from "../../src/lib/planning/ai/stream-split";
import { readableReply, splitInternalData } from "../../src/lib/planning/ai/internal-data";
import { choicesForReply, readAiUpdate, validateReplyChoices } from "../../src/lib/planning/updates";
import { selectRecentMessages } from "../../src/lib/planning/memory";
import type { PlanningMessage } from "../../src/lib/planning/types";

type Recorded = { message: number; organiser: string; reply: string };
const recorded = JSON.parse(readFileSync("tests/fixtures/darb-recorded/food-nights-replies.json", "utf8")) as Recorded[];
const LEAK = /PH.?PLAN|UPDATE\*|"facts"|"decisions"|"summary"|"next_step"|"plan_draft"|open_questions|\[Choice|<<<|>>>|[{}]/;

function stream(text: string, size: number) {
  const splitter = new StreamSplitter();
  let shown = "";
  for (let i = 0; i < text.length; i += size) {
    shown += splitter.push(text.slice(i, i + size));
    assert.doesNotMatch(shown, LEAK, `leaked after ${i + size} characters`);
  }
  const end = splitter.finish();
  shown += end.tail;
  assert.doesNotMatch(shown, LEAK);
  return { shown, ...end };
}

/* The page copies ***PH_PLAN_UPDATE*** as *PH_PLAN_UPDATE*; the screenshots
   show the raw form had three asterisks. Both must work. */
const STYLES = [
  "*PH_PLAN_UPDATE*", "***PH_PLAN_UPDATE***", "<<<PH_PLAN_UPDATE>>>", "**PH_PLAN_UPDATE**", "PH_PLAN_UPDATE", "### PH_PLAN_UPDATE",
  "`PH_PLAN_UPDATE`", "<PH_PLAN_UPDATE>", "PH\\_PLAN\\_UPDATE", "ph_plan_update:", "[PH_PLAN_UPDATE]", "PH PLAN UPDATE", "<< PH-PLAN-UPDATE >>",
];

test("every recorded reply stays readable and hides its internal data at any chunk size", () => {
  for (const { message, reply } of recorded) {
    for (const size of [1, 2, 3, 7, 16, 61, 5000]) {
      const result = stream(reply, size);
      assert.ok(result.visibleText.length > 300, `reply ${message} kept its prose`);
      assert.equal(result.visibleText, readableReply(reply), "live and stored text agree");
    }
  }
});

test("recorded updates are recovered in full", () => {
  const update = (n: number) => readAiUpdate(stream(recorded[n - 1].reply, 9).updateJson);
  const second = update(2);
  assert.equal(second.status, "ok");
  assert.deepEqual(second.update.facts, { expected_attendance: 50, venue: "Palestine House", location: "London", start_time: "18:00", end_time: "21:00" });
  assert.match(second.update.planDraft?.programme ?? "", /^Welcome & Arrival \| 30\n/);
  assert.equal(second.update.tasks.length, 1);
  const third = update(3);
  assert.equal(third.update.facts.budget_amount, 1500);
  assert.equal(third.update.planDraft?.budget_breakdown?.split("\n").length, 7);
  assert.equal(update(5).update.facts.expected_attendance, 100);
  assert.equal(update(6).status, "ok");
  assert.equal(readAiUpdate(stream(recorded[0].reply, 9).updateJson).status, "none");
});

test("a menu written into the prose becomes real choices", () => {
  const first = stream(recorded[0].reply, 5);
  assert.equal(first.inlineChoices.length, 3);
  const choices = validateReplyChoices(first.inlineChoices);
  assert.equal(choicesForReply(first.visibleText, choices).length, 3);
  assert.doesNotMatch(first.visibleText, /Write my own/);
});

test("the marker is recognised in every styling, with and without a fence", () => {
  const json = '{\n"facts": {"expected_attendance": 80}\n}';
  for (const marker of STYLES) for (const [open, close] of [["", ""], ["```json\n", "\n```"], ["\n\n```\n", "\n```\n"]]) {
    const result = stream(`Here is the plan for **80 guests**.\n\n***\n\n${marker}\n${open}${json}${close}`, 3);
    assert.equal(result.visibleText, "Here is the plan for **80 guests**.", marker);
    assert.equal(readAiUpdate(result.updateJson).update.facts.expected_attendance, 80, marker);
  }
});

test("an update with no marker at all is still hidden and read", () => {
  for (const text of [
    'Good choice.\n\n{"facts":{"venue":"Town Hall"}}',
    'Good choice. {"facts": {"venue": "Town Hall"}}',
    'Good choice.\n```json\n{ "stage": "idea", "facts": {"venue": "Town Hall"} }\n```',
    'Good choice.\n{ "update": 1, "facts": {"venue": "Town Hall"} }',
  ]) {
    const result = stream(text, 2);
    assert.equal(result.visibleText, "Good choice.");
    assert.equal(readAiUpdate(result.updateJson).update.facts.venue, "Town Hall");
  }
});

test("prose after a misplaced block is kept", () => {
  const result = stream('Before.\n\n<<<PH_PLAN_UPDATE>>>\n{"facts":{"venue":"Hall"}}\n\nAfter the block.', 4);
  assert.equal(result.visibleText, "Before.\n\nAfter the block.");
  assert.equal(readAiUpdate(result.updateJson).update.facts.venue, "Hall");
});

test("a reply cut off anywhere inside its update shows no fragment and says so", () => {
  const { reply } = recorded[1];
  const start = reply.indexOf("*PH_PLAN");
  for (let cut = start + 6; cut < reply.length - 1; cut += 11) {
    const result = stream(reply.slice(0, cut), 13);
    const read = readAiUpdate(result.updateJson);
    assert.notEqual(read.status, "none", `cut at ${cut} is reported`);
    if (read.status === "partial") {
      for (const [key, value] of Object.entries(read.update.facts)) {
        assert.equal(value, readAiUpdate(stream(reply, 50).updateJson).update.facts[key as "venue"], "no half-written value");
      }
    }
  }
});

test("malformed updates are repaired only in their punctuation, or reported", () => {
  assert.equal(readAiUpdate('{"facts":{"venue":"Hall",},}').update.facts.venue, "Hall");
  assert.equal(readAiUpdate("{“facts”:{“venue”:“Hall”}}").update.facts.venue, "Hall");
  assert.equal(readAiUpdate('{"plan_draft":{"programme":"Welcome | 30\nClose | 10"}}').update.planDraft?.programme, "Welcome | 30\nClose | 10");
  for (const bad of ["", "no object", "{facts:", "[1,2]", "{]", "x".repeat(60000)]) {
    assert.equal(readAiUpdate(bad).status, "unreadable", bad.slice(0, 20));
  }
  assert.equal(readAiUpdate("{}").status, "none");
  assert.equal(readAiUpdate(null).status, "none");
  assert.equal(readAiUpdate(`{"plan_draft":{"programme":"${"a".repeat(5000)}"},"summary":"x"}`).status, "partial", "a refused section is reported");
  assert.equal(readAiUpdate('{"facts":{"expected_attendance":"many"}}').status, "partial");
});

test("ordinary prose is never mistaken for internal data", () => {
  for (const text of [
    "We should update the plan with PH branding.", "Here is the PH plan update you asked for, in plain words.", "Use a *gentle* welcome - then `music`.",
    "**Schedule**\n- Welcome\n- Dinner\n\n***\n\nWhat next?", "Mr P", "The set {one, two} is fine", "Three stars ***", "اهلاً وسهلاً بكم في دار فلسطين؟", "Choice A or choice B?", "A [note] here",
  ]) {
    for (const size of [1, 4, 1000]) {
      const splitter = new StreamSplitter();
      let shown = "";
      for (let i = 0; i < text.length; i += size) shown += splitter.push(text.slice(i, i + size));
      const end = splitter.finish();
      assert.equal((shown + end.tail).trim(), text);
      assert.equal(end.updateJson, null, text);
    }
  }
});

test("leaked blocks already stored are not shown and not fed back to the model", () => {
  const messages: PlanningMessage[] = recorded.flatMap(({ message, organiser, reply }) => [
    { id: `u${message}`, clientId: `u${message}`, role: "user" as const, content: organiser, status: "complete" as const, createdAt: "2026-12-29T10:00:00Z" },
    { id: `a${message}`, clientId: `a${message}`, role: "assistant" as const, content: reply, status: "complete" as const, createdAt: "2026-12-29T10:00:01Z" },
  ]);
  const turns = selectRecentMessages([...messages, { ...messages[0], id: "z", clientId: "z", content: "And now?" }], 12, 60000);
  assert.ok(turns.length > 6);
  for (const turn of turns) assert.doesNotMatch(turn.text, LEAK);
});

test("an organiser may write about braces or plans without losing words", () => {
  const text = 'Use {"facts"} please';
  assert.equal(selectRecentMessages([{ id: "u", clientId: "u", role: "user", content: text, status: "complete", createdAt: "" }])[0].text, text);
  assert.equal(splitInternalData("plain").updateText, null);
});
