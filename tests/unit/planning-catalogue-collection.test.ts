import test from "node:test";
import assert from "node:assert/strict";
import { rankCatalogue } from "../../src/lib/planning/catalogue";

const base = {
  category: "",
  languages: "",
  city: "",
  duration_minutes: null,
  keywords: "",
};

const rows = [
  {
    ...base,
    id: "54867777-004e-4ab9-92cf-e4263e60e182",
    collection: "films",
    title: "Songs for the Love of Palestine (Sample)",
  },
  {
    ...base,
    id: "2ef5c0a1-7dc0-4bf0-9fdf-417b79458bbd",
    collection: "speakers",
    title: "Dr. Nabil Zahr (Sample)",
  },
];

test("finds film and speaker by collection in English", () => {
  const matches = rankCatalogue(
    "Recommend a film and a guest speaker from Palestine House Program Library",
    rows
  );

  assert.deepEqual(
    new Set(matches.map((item) => item.collection)),
    new Set(["films", "speakers"])
  );
});

test("finds film and speaker by collection in Arabic", () => {
  const matches = rankCatalogue(
    "اقترح لي فيلم فلسطيني ومتحدث للأمسية",
    rows
  );

  assert.deepEqual(
    new Set(matches.map((item) => item.collection)),
    new Set(["films", "speakers"])
  );
});