const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const Shared = require("../shared.js");

const FIXTURE_DIR = path.join(__dirname, "..", "fixtures");
const NOON_UTC = Date.parse("2026-04-03T12:00:00.000Z");

function loadFixture(name) {
  return JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, name), "utf8"));
}

function normalizeFromFixture(name, extras) {
  const fixture = loadFixture(name);
  return Shared.normalizeQuotaSnapshot({
    orgId: fixture.orgId,
    usageResponse: fixture.usage,
    bootstrapResponse: fixture.bootstrap,
    creditsResponse: fixture.credits,
    fetchedAt: NOON_UTC,
    lastAttemptAt: NOON_UTC - 1000,
    revision: 7,
    source: "test",
    ...(extras || {})
  });
}

test("normalizes free quota fixture", () => {
  const snapshot = normalizeFromFixture("free.json");

  assert.equal(snapshot.subscriptionTier, "claude_free");
  assert.equal(snapshot.status, "ok");
  assert.equal(snapshot.revision, 7);
  assert.equal(snapshot.lastAttemptAt, NOON_UTC - 1000);
  assert.deepEqual(snapshot.limits.map((limit) => limit.key), ["weekly", "session"]);
  assert.equal(snapshot.limits[1].remainingPercent, 78);
  assert.equal("resetLabel" in snapshot.limits[0], false);
});

test("normalizes pro quota fixture", () => {
  const snapshot = normalizeFromFixture("pro.json");

  assert.equal(snapshot.subscriptionTier, "claude_pro");
  assert.equal(snapshot.limits[0].key, "weekly");
  assert.equal(snapshot.limits[0].remainingPercent, 43);
  assert.equal(snapshot.limits[1].key, "session");
  assert.equal(snapshot.limits[1].remainingPercent, 52);
});

test("normalizes max quota fixture with model-specific limits", () => {
  const snapshot = normalizeFromFixture("max.json");

  assert.equal(snapshot.subscriptionTier, "claude_max_20x");
  assert.deepEqual(
    snapshot.limits.map((limit) => limit.key),
    ["sonnetWeekly", "session", "weekly", "opusWeekly"]
  );
  assert.equal(snapshot.limits[0].remainingPercent, 18);
  assert.equal(snapshot.limits[3].remainingPercent, 85);
});

test("normalizes extra usage data and team tier", () => {
  const snapshot = normalizeFromFixture("extra-usage.json");

  assert.equal(snapshot.subscriptionTier, "claude_team");
  assert.equal(snapshot.extraUsage.enabled, true);
  assert.equal(snapshot.extraUsage.remaining, 4100);
  assert.equal(snapshot.extraUsage.usedCredits, 2750);
});

test("keeps unknown limit keys and humanizes their labels", () => {
  const snapshot = normalizeFromFixture("unknown-limit.json");

  assert.equal(snapshot.limits[0].key, "workspace_month");
  assert.equal(snapshot.limits[0].label, "Workspace Month");
  assert.equal(snapshot.limits[0].remainingPercent, 9);
});

test("uses previous tier when bootstrap is missing", () => {
  const previousSnapshot = normalizeFromFixture("pro.json");
  const snapshot = normalizeFromFixture("no-bootstrap.json", {
    orgId: "org-no-bootstrap",
    bootstrapResponse: null,
    previousSnapshot
  });

  assert.equal(snapshot.subscriptionTier, "claude_pro");
});

test("extra usage remaining is capped by current credit balance", () => {
  const snapshot = normalizeFromFixture("low-credit.json");

  assert.equal(snapshot.extraUsage.remaining, 3200);
  assert.equal(snapshot.extraUsage.monthlyLimit, 15000);
});

test("decorateSnapshotForRender derives countdowns, freshness labels, and critical state", () => {
  const snapshot = normalizeFromFixture("expired-reset.json", {
    fetchedAt: NOON_UTC - 2 * 60 * 1000,
    lastAttemptAt: NOON_UTC - 3 * 60 * 1000
  });
  const renderSnapshot = Shared.decorateSnapshotForRender(snapshot, NOON_UTC);

  assert.equal(renderSnapshot.statusLabel, "已同步");
  assert.match(renderSnapshot.lastSyncedLabel, /2 分钟前/);
  assert.equal(renderSnapshot.limits[0].key, "session");
  assert.equal(renderSnapshot.limits[0].isCritical, true);
  assert.equal(renderSnapshot.limits[0].resetLabel, "已重置");
});

test("buildFallbackSnapshot keeps prior quota as stale state", () => {
  const previousSnapshot = normalizeFromFixture("pro.json");
  const fallback = Shared.buildFallbackSnapshot({
    orgId: previousSnapshot.orgId,
    previousSnapshot,
    source: "manual-refresh",
    attemptedAt: Date.parse("2026-04-03T12:15:00.000Z"),
    revision: 9,
    error: "HTTP 500"
  });

  assert.equal(fallback.status, "stale");
  assert.equal(fallback.fetchedAt, previousSnapshot.fetchedAt);
  assert.equal(fallback.lastAttemptAt, Date.parse("2026-04-03T12:15:00.000Z"));
  assert.equal(fallback.revision, 9);
  assert.equal(fallback.error, "HTTP 500");
});
