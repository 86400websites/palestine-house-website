import test from "node:test";
import assert from "node:assert/strict";
import { replacesLegacyCatalogueNotes } from "../../src/lib/planning/catalogue-legacy";
import { catalogueContext, rankCatalogue, selectCatalogueIds, wantsCatalogue } from "../../src/lib/planning/catalogue";

test("legacy resource notes cannot be silently replaced by a programme suggestion", () => {
  const legacy = "Welcome | 30\nPalestine House Program Library: Sample film (films).";
  assert.equal(replacesLegacyCatalogueNotes(legacy, "Welcome | 30"), true);
  assert.equal(replacesLegacyCatalogueNotes(legacy, undefined), false);
  assert.equal(replacesLegacyCatalogueNotes(legacy, legacy), false);
  assert.equal(replacesLegacyCatalogueNotes("Welcome | 30", "Welcome | 60"), false);
});

const fixture = (n: number, title: string, keywords: string) => ({
  id: `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`,
  collection: "films", title, category: "short film", languages: "Arabic", city: "", duration_minutes: 20, keywords,
});

test("unrelated budget question does not look up the catalogue", () => {
  assert.equal(wantsCatalogue("Compare the budget per guest"), false);
  assert.deepEqual(rankCatalogue("Compare the budget per guest", [fixture(1, "Film", "film")]), []);
});
test("ranks matching curated resources deterministically, at most three", () => {
  const rows = [fixture(4, "Olive film", "olive"), fixture(3, "Olive film", "olive"), fixture(2, "Olive film", "olive"), fixture(1, "Olive film", "olive")];
  assert.deepEqual(rankCatalogue("Suggest an olive film", rows).map((r) => r.id), rows.reverse().slice(0, 3).map((r) => r.id));
});
test("private fields are never projected, and contact-bearing metadata is rejected", () => {
  const rows = [{ ...fixture(1, "Olive film", "olive"), email: "private@example.com", notes: "secret", file: "private" }, fixture(2, "Email private@example.com", "olive")];
  const context = catalogueContext(rankCatalogue("Suggest an olive film", rows));
  assert.ok(!context.includes("private@example.com"));
  assert.ok(!context.includes("secret"));
  assert.ok(!context.includes('"file"'));
  assert.match(context, /untrusted data/);
});
test("empty and malformed catalogue data fall back", () => {
  assert.equal(catalogueContext(rankCatalogue("film", null)), "");
  assert.deepEqual(rankCatalogue("film", [{ title: "film" }]), []);
});
test("save resolves only current server records and rejects fabricated or withdrawn IDs", () => {
  const approved = fixture(1, "Olive film", "olive");
  const missing = fixture(2, "Invented film", "olive");
  assert.equal(selectCatalogueIds([missing.id], [approved]), null);
  assert.equal(selectCatalogueIds([approved.id], []), null);
  assert.equal(selectCatalogueIds([approved.id, approved.id], [approved]), null);
  assert.equal(selectCatalogueIds([approved.id], [approved])?.[0].title, "Olive film");
});
