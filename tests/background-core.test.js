const test = require("node:test");
const assert = require("node:assert/strict");

const Shared = require("../shared.js");
const BackgroundCore = require("../background-core.js");

function createLimit(utilization, resetsAt) {
  return {
    five_hour: {
      utilization,
      resets_at: resetsAt
    }
  };
}

function createCoordinator(overrides) {
  const persistPayloads = [];
  const timerCalls = [];
  let nowValue = Date.parse("2026-04-03T12:00:00.000Z");

  const coordinator = BackgroundCore.createQuotaCoordinator({
    initialSnapshots: {},
    initialUiState: Shared.DEFAULT_UI_STATE,
    initialActiveOrgId: null,
    skipAutoRefreshMs: Shared.AUTO_REFRESH_SKIP_MS,
    now: () => nowValue,
    persist: async (payload) => {
      persistPayloads.push(payload);
    },
    fetchQuota: overrides.fetchQuota,
    setTimer: (callback, delayMs) => {
      const timer = { callback, delayMs };
      timerCalls.push(timer);
      return timer;
    },
    clearTimer: () => {}
  });

  return {
    coordinator,
    persistPayloads,
    timerCalls,
    setNow(nextValue) {
      nowValue = nextValue;
    }
  };
}

test("same org concurrent refresh shares one in-flight request", async () => {
  let fetchCalls = 0;
  let resolveFetch;
  const fetchPromise = new Promise((resolve) => {
    resolveFetch = resolve;
  });

  const { coordinator } = createCoordinator({
    fetchQuota: async () => {
      fetchCalls += 1;
      return fetchPromise;
    }
  });

  const first = coordinator.refreshOrg("org-shared", {
    source: "manual-refresh",
    force: true
  });
  const second = coordinator.refreshOrg("org-shared", {
    source: "manual-refresh",
    force: true
  });

  assert.strictEqual(first, second);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchCalls, 1);

  resolveFetch({
    usageResponse: createLimit(25, "2026-04-03T14:00:00.000Z")
  });

  const snapshot = await first;
  assert.equal(snapshot.orgId, "org-shared");
  assert.equal(snapshot.revision, 1);
});

test("older revisions cannot overwrite newer snapshots", async () => {
  const { coordinator } = createCoordinator({
    fetchQuota: async () => ({
      usageResponse: createLimit(20, "2026-04-03T14:00:00.000Z")
    })
  });

  const newerSnapshot = Shared.normalizeQuotaSnapshot({
    orgId: "org-revision",
    usageResponse: createLimit(10, "2026-04-03T14:00:00.000Z"),
    fetchedAt: Date.parse("2026-04-03T12:05:00.000Z"),
    lastAttemptAt: Date.parse("2026-04-03T12:04:00.000Z"),
    revision: 5,
    source: "test"
  });

  const olderSnapshot = Shared.normalizeQuotaSnapshot({
    orgId: "org-revision",
    usageResponse: createLimit(90, "2026-04-03T14:00:00.000Z"),
    fetchedAt: Date.parse("2026-04-03T12:01:00.000Z"),
    lastAttemptAt: Date.parse("2026-04-03T12:00:30.000Z"),
    revision: 4,
    source: "test"
  });

  await coordinator.applySnapshot(newerSnapshot);
  await coordinator.applySnapshot(olderSnapshot);

  const state = coordinator.getStateSnapshot();
  assert.equal(state.snapshots["org-revision"].revision, 5);
  assert.equal(state.snapshots["org-revision"].limits[0].remainingPercent, 90);
});

test("two org refreshes keep both snapshots after serialized persistence", async () => {
  const { coordinator, persistPayloads, setNow } = createCoordinator({
    fetchQuota: async (orgId) => ({
      usageResponse: createLimit(
        orgId === "org-a" ? 30 : 60,
        orgId === "org-a"
          ? "2026-04-03T14:00:00.000Z"
          : "2026-04-03T16:00:00.000Z"
      )
    })
  });

  await coordinator.refreshOrg("org-a", {
    source: "manual-refresh",
    force: true
  });
  setNow(Date.parse("2026-04-03T12:01:00.000Z"));
  await coordinator.refreshOrg("org-b", {
    source: "manual-refresh",
    force: true
  });

  const state = coordinator.getStateSnapshot();
  assert.deepEqual(Object.keys(state.snapshots).sort(), ["org-a", "org-b"]);
  assert.equal(persistPayloads[persistPayloads.length - 1].quotaSnapshots["org-a"].orgId, "org-a");
  assert.equal(persistPayloads[persistPayloads.length - 1].quotaSnapshots["org-b"].orgId, "org-b");
});

test("scheduleRefresh skips auto refresh when the org snapshot is still fresh", async () => {
  let fetchCalls = 0;
  const { coordinator, timerCalls } = createCoordinator({
    fetchQuota: async () => {
      fetchCalls += 1;
      return {
        usageResponse: createLimit(35, "2026-04-03T14:00:00.000Z")
      };
    }
  });

  await coordinator.applySnapshot(Shared.normalizeQuotaSnapshot({
    orgId: "org-fresh",
    usageResponse: createLimit(35, "2026-04-03T14:00:00.000Z"),
    fetchedAt: Date.parse("2026-04-03T12:00:00.000Z"),
    lastAttemptAt: Date.parse("2026-04-03T11:59:30.000Z"),
    revision: 3,
    source: "conversation-response"
  }));

  coordinator.scheduleRefresh("org-fresh", {
    source: "session-events",
    delayMs: 250,
    force: false
  });

  assert.equal(timerCalls.length, 1);
  timerCalls[0].callback();

  assert.equal(fetchCalls, 0);
});
