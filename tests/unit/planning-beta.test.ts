import assert from "node:assert/strict";
import test from "node:test";
import { betaEntryUrl, betaPolicy, betaRoute } from "../../src/lib/planning/beta";

const betaUser = "00000000-0000-4000-8000-000000000101";
const otherUser = "00000000-0000-4000-8000-000000000102";
const configured = {
  DARB_BETA_MODE: "test",
  DARB_BETA_USER_IDS: betaUser,
  NEXT_PUBLIC_SUPABASE_URL: "https://sdszcralogcrujtyghig.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fixture-public",
  DARB_TEST_SUPABASE_SECRET_KEY: "fixture-server",
};

test("Beta accepts only a configured TEST deployment and its explicit roster", () => {
  const policy = betaPolicy(configured);
  assert.equal(policy.ready, true);
  assert.equal(policy.permits(betaUser), true);
  assert.equal(policy.permits(otherUser), false);
  for (const overrides of [
    { NEXT_PUBLIC_SUPABASE_URL: "https://jwogtqizqujwhbvpoziu.supabase.co" },
    { NEXT_PUBLIC_SUPABASE_URL: configured.NEXT_PUBLIC_SUPABASE_URL + ".example.org" },
    { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "" },
    { DARB_TEST_SUPABASE_SECRET_KEY: "" },
    { DARB_BETA_USER_IDS: "" },
    { DARB_BETA_USER_IDS: betaUser + ",bad-id" },
  ]) {
    const invalid = betaPolicy({ ...configured, ...overrides });
    assert.equal(invalid.ready, false);
    assert.equal(invalid.permits(betaUser), false);
    assert.equal(betaRoute("/api/agent", invalid), "unavailable");
    assert.equal(betaRoute("/api/planning/event/word", invalid), "unavailable");
    assert.equal(betaRoute("/my-events/event/plan", invalid), "entry");
  }
});

test("official and Beta deployments expose different app routes", () => {
  const official = betaPolicy({ ...configured, DARB_BETA_MODE: undefined });
  const beta = betaPolicy(configured);
  for (const path of ["/", "/program/library", "/api/program-library/file/id/film", "/dashboard"]) {
    assert.equal(betaRoute(path, official), "normal");
  }
  assert.equal(betaRoute("/my-events/event/plan", official), "entry");
  assert.equal(betaRoute("/api/agent", official), "unavailable");
  assert.equal(betaRoute("/api/planning/event/word", official), "unavailable");
  for (const path of ["/login", "/auth/confirm", "/my-events/event/plan", "/api/agent", "/api/planning/event/word"]) {
    assert.equal(betaRoute(path, beta), "normal");
  }
  for (const path of ["/apply", "/program/library", "/api/program-library/file/id/film", "/admin"]) {
    assert.equal(betaRoute(path, beta), "blocked");
  }
  assert.equal(betaRoute("/darb-beta", beta), "entry-page");
  assert.equal(betaRoute("/program/example/guide", beta), "official-resource");
  assert.equal(betaRoute("/privacy", beta), "official-resource");
});

test("the official site only links to a separate HTTPS Beta origin", () => {
  assert.equal(betaEntryUrl("https://beta.example.org"), "https://beta.example.org/darb-beta");
  for (const bad of ["https://www.palestine-house.com", "http://beta.example.org",
    "https://beta.example.org/login", "https://beta.example.org/?token=fixture",
    "https://user@beta.example.org", "//beta.example.org"]) {
    assert.equal(betaEntryUrl(bad), null);
  }
});

test("the web manifest is readable on every deployment", () => {
  assert.equal(betaRoute("/manifest.webmanifest", betaPolicy(configured)), "public-file");
  assert.equal(betaRoute("/manifest.webmanifest", betaPolicy({ ...configured, DARB_BETA_USER_IDS: "" })), "public-file");
  assert.equal(betaRoute("/manifest.webmanifest.bak", betaPolicy(configured)), "blocked");
});
