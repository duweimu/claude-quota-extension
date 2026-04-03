(function attachBackgroundCore(globalScope) {
  "use strict";

  var Shared = globalScope.ClaudeQuotaShared;
  if (!Shared && typeof require === "function") {
    Shared = require("./shared.js");
  }

  function createQuotaCoordinator(options) {
    var state = {
      snapshots: cloneObject(options.initialSnapshots || {}),
      uiState: cloneObject(options.initialUiState || Shared.DEFAULT_UI_STATE),
      activeOrgId: options.initialActiveOrgId || null,
      revisionCounter: getMaxRevision(options.initialSnapshots || {}),
      orgRefreshState: {},
      writeQueue: Promise.resolve()
    };

    function getOrgState(orgId) {
      if (!state.orgRefreshState[orgId]) {
        state.orgRefreshState[orgId] = {
          promise: null,
          revision: Number(state.snapshots[orgId] && state.snapshots[orgId].revision) || 0,
          timerId: null
        };
      }

      return state.orgRefreshState[orgId];
    }

    function getNow() {
      return typeof options.now === "function" ? options.now() : Date.now();
    }

    function queuePersist() {
      state.writeQueue = state.writeQueue.then(function persistLatestState() {
        return options.persist({
          quotaSnapshots: cloneObject(state.snapshots),
          quotaUiState: cloneObject(state.uiState),
          quotaActiveOrgId: state.activeOrgId
        });
      });

      return state.writeQueue;
    }

    async function applySnapshot(snapshot) {
      var current = state.snapshots[snapshot.orgId];
      var currentRevision = Number(current && current.revision) || 0;
      var nextRevision = Number(snapshot && snapshot.revision) || 0;

      if (current && currentRevision > nextRevision) {
        return current;
      }

      state.snapshots[snapshot.orgId] = cloneObject(snapshot);
      if (snapshot.orgId) {
        state.activeOrgId = snapshot.orgId;
      }

      await queuePersist();
      return state.snapshots[snapshot.orgId];
    }

    function shouldSkipAutoRefresh(orgId) {
      var current = state.snapshots[orgId];
      return Boolean(
        current &&
        current.status === "ok" &&
        Shared.isSnapshotFresh(current, getNow(), options.skipAutoRefreshMs || Shared.AUTO_REFRESH_SKIP_MS)
      );
    }

    function refreshOrg(orgId, context) {
      var orgState = getOrgState(orgId);
      if (orgState.promise) {
        return orgState.promise;
      }

      var revision = state.revisionCounter + 1;
      state.revisionCounter = revision;
      orgState.revision = revision;

      var previousSnapshot = state.snapshots[orgId] || null;
      var attemptedAt = getNow();
      var source = context && context.source ? context.source : "manual";

      var loadingSnapshot = Shared.buildLoadingSnapshot({
        orgId: orgId,
        previousSnapshot: previousSnapshot,
        attemptedAt: attemptedAt,
        revision: revision,
        source: source
      });

      var refreshPromise = (async function runRefresh() {
        await applySnapshot(loadingSnapshot);

        try {
          var bundle = await options.fetchQuota(orgId, {
            source: source,
            revision: revision,
            attemptedAt: attemptedAt,
            previousSnapshot: previousSnapshot
          });

          if (getOrgState(orgId).revision !== revision) {
            return state.snapshots[orgId] || null;
          }

          var nextSnapshot = Shared.normalizeQuotaSnapshot({
            orgId: orgId,
            usageResponse: bundle && bundle.usageResponse ? bundle.usageResponse : {},
            bootstrapResponse: bundle && bundle.bootstrapResponse ? bundle.bootstrapResponse : null,
            creditsResponse: bundle && bundle.creditsResponse ? bundle.creditsResponse : null,
            previousSnapshot: previousSnapshot,
            fetchedAt: getNow(),
            lastAttemptAt: attemptedAt,
            revision: revision,
            source: source
          });

          return applySnapshot(nextSnapshot);
        } catch (error) {
          if (getOrgState(orgId).revision !== revision) {
            return state.snapshots[orgId] || null;
          }

          return applySnapshot(Shared.buildFallbackSnapshot({
            orgId: orgId,
            previousSnapshot: previousSnapshot,
            attemptedAt: attemptedAt,
            revision: revision,
            source: source,
            error: stringifyError(error)
          }));
        } finally {
          if (orgState.promise === refreshPromise) {
            orgState.promise = null;
          }
        }
      })();

      orgState.promise = refreshPromise;
      return refreshPromise;
    }

    function scheduleRefresh(orgId, context) {
      var orgState = getOrgState(orgId);
      if (orgState.timerId) {
        options.clearTimer(orgState.timerId);
      }

      orgState.timerId = options.setTimer(function onTimer() {
        orgState.timerId = null;
        if (!(context && context.force) && shouldSkipAutoRefresh(orgId)) {
          return;
        }

        void refreshOrg(orgId, context).catch(function swallow(error) {
          if (typeof options.onError === "function") {
            options.onError(error);
          }
        });
      }, Number(context && context.delayMs) || 0);
    }

    async function setActiveOrgId(orgId) {
      if (!orgId || state.activeOrgId === orgId) {
        return state.activeOrgId;
      }

      state.activeOrgId = orgId;
      await queuePersist();
      return state.activeOrgId;
    }

    async function updateUiState(nextUiState) {
      state.uiState = {
        minimized: Boolean(nextUiState && nextUiState.minimized)
      };
      await queuePersist();
      return cloneObject(state.uiState);
    }

    function getView(preferredOrgId) {
      return Shared.pickActiveView({
        quotaSnapshots: state.snapshots,
        quotaUiState: state.uiState,
        quotaActiveOrgId: state.activeOrgId
      }, preferredOrgId);
    }

    function getStateSnapshot() {
      return {
        snapshots: cloneObject(state.snapshots),
        uiState: cloneObject(state.uiState),
        activeOrgId: state.activeOrgId,
        revisionCounter: state.revisionCounter
      };
    }

    return {
      applySnapshot: applySnapshot,
      getStateSnapshot: getStateSnapshot,
      getView: getView,
      refreshOrg: refreshOrg,
      scheduleRefresh: scheduleRefresh,
      setActiveOrgId: setActiveOrgId,
      shouldSkipAutoRefresh: shouldSkipAutoRefresh,
      updateUiState: updateUiState
    };
  }

  function cloneObject(value) {
    return JSON.parse(JSON.stringify(value || {}));
  }

  function getMaxRevision(snapshots) {
    return Object.keys(snapshots || {}).reduce(function reduceMax(acc, key) {
      var snapshot = snapshots[key];
      var revision = Number(snapshot && snapshot.revision) || 0;
      return Math.max(acc, revision);
    }, 0);
  }

  function stringifyError(error) {
    if (!error) {
      return "Unknown error";
    }

    return typeof error === "string" ? error : (error.message || String(error));
  }

  var API = {
    createQuotaCoordinator: createQuotaCoordinator
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = API;
  }

  globalScope.ClaudeQuotaBackgroundCore = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
