/* Replies are shown as text, tables and rules, each part in its own direction. */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

test("tables, rules, bold text and mixed directions", async () => {
  Object.assign(globalThis, { React });
  const { PeRichText } = await import("../../src/components/planning/pe-primitives");
  const html = renderToStaticMarkup(<PeRichText text={"## Programme\n\n| Time | Part |\n|---|---|\n| 18:00 | **Arrival** |\n\n***\n\nأهلاً بكم في Palestine House، الميزانية £1,500.\n\n- First <b>x</b>\n- Second"} />);
  assert.match(html, /<th[^>]*>Time<\/th>/);
  assert.match(html, /<strong>Arrival<\/strong>/);
  assert.match(html, /<hr\/>/);
  assert.match(html, /<p[^>]*dir="rtl"[^>]*>أهلاً/);
  assert.match(html, /&lt;b&gt;x/);
  assert.doesNotMatch(html, /\*\*|\|---|\*\*\*/);
});
