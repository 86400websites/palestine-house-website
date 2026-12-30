import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { PePlanDocument } from "../../src/components/planning/pe-plan-document";
import { PwToastProvider } from "../../src/components/workspace-v2/pw-toast";
import { makeEvent } from "./planning-fixtures";

test("printable PDF view uses the saved current attendance decision", () => {
  (globalThis as typeof globalThis & { React: typeof React }).React = React;
  const event = makeEvent({ expectedAttendance: 100, decisions: [
    { id: "current", text: "Expected attendance: 100 guests", stage: "audience", status: "confirmed" },
  ] });
  const html = renderToStaticMarkup(<PwToastProvider><PePlanDocument event={event} tasks={[]} /></PwToastProvider>);
  assert.match(html, /Expected attendance: 100 guests/);
  assert.doesNotMatch(html, /50 guests/);
});

test("printable plan uses restored attendance and current budget per guest", () => {
  (globalThis as typeof globalThis & { React: typeof React }).React = React;
  const event = makeEvent({ expectedAttendance: 50, budgetAmount: 1500, currency: "GBP", decisions: [
    { id: "current", text: "Expected attendance: 50 guests", stage: "audience", status: "confirmed", subject: "attendance", value: 50 },
  ] });
  const html = renderToStaticMarkup(<PwToastProvider><PePlanDocument event={event} tasks={[]} /></PwToastProvider>);
  assert.match(html, /Expected attendance: 50 guests/);
  assert.match(html, /£30/);
  assert.doesNotMatch(html, /100 guests/);
});

test("printable plan keeps selected resources separate from the timed schedule", () => {
  (globalThis as typeof globalThis & { React: typeof React }).React = React;
  const event = makeEvent({ startTime: "18:00", endTime: "21:00", plan: { programme: "Welcome | 30\nFilm | 90\nDiscussion | 60" },
    acceptedResources: [{ id: "film-1", title: "[Sample] Olive film", collection: "films", category: "film" }] });
  const html = renderToStaticMarkup(<PwToastProvider><PePlanDocument event={event} tasks={[]} /></PwToastProvider>);
  assert.match(html, /Total scheduled minutes<\/th><td[^>]*><bdi>180</);
  assert.match(html, /18:00/);
  assert.match(html, /\[Sample\] Olive film/);
});
