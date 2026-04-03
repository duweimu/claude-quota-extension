"use strict";

(function initContentScript() {
  var Shared = globalThis.ClaudeQuotaShared;
  var STORAGE_KEYS = Shared.STORAGE_KEYS;
  var UI = Shared.UI_STRINGS;
  var ROOT_ID = "claude-quota-extension-root";
  var RENDER_TICK_MS = 30 * 1000;
  var MOUNT_GUARD_MS = 2 * 1000;

  var state = {
    view: {
      activeOrgId: null,
      minimized: false,
      snapshot: null
    },
    pendingRefresh: false,
    renderTimerId: null,
    mountGuardId: null
  };

  ensureMounted();
  bindStorageListener();
  bindRouteListener();
  startRenderTicker();
  startMountGuard();
  void hydrateFromStorage();
  void requestState("initial-load");

  function bindStorageListener() {
    chrome.storage.onChanged.addListener(function onStorageChanged(changes, areaName) {
      if (areaName !== "local") {
        return;
      }

      if (
        changes[STORAGE_KEYS.snapshots] ||
        changes[STORAGE_KEYS.ui] ||
        changes[STORAGE_KEYS.activeOrgId]
      ) {
        void hydrateFromStorage();
      }
    });
  }

  function bindRouteListener() {
    var lastHref = location.href;
    var onNavigate = debounce(function handleNavigate() {
      if (location.href === lastHref) {
        return;
      }

      lastHref = location.href;
      ensureMounted();
      void requestState("route-change");
    }, 180);

    var originalPushState = history.pushState;
    var originalReplaceState = history.replaceState;

    history.pushState = function patchedPushState() {
      originalPushState.apply(history, arguments);
      onNavigate();
    };

    history.replaceState = function patchedReplaceState() {
      originalReplaceState.apply(history, arguments);
      onNavigate();
    };

    window.addEventListener("popstate", onNavigate);
    window.addEventListener("hashchange", onNavigate);
  }

  function startRenderTicker() {
    if (state.renderTimerId) {
      return;
    }

    state.renderTimerId = setInterval(function onRenderTick() {
      render();
    }, RENDER_TICK_MS);
  }

  function startMountGuard() {
    if (state.mountGuardId) {
      return;
    }

    state.mountGuardId = setInterval(function guardMount() {
      ensureMounted();
    }, MOUNT_GUARD_MS);
  }

  async function hydrateFromStorage() {
    var storageState = await getStorage({
      quotaSnapshots: {},
      quotaUiState: Shared.DEFAULT_UI_STATE,
      quotaActiveOrgId: null
    });

    state.view = Shared.pickActiveView(storageState);
    ensureMounted();
    render();
  }

  async function requestState(source) {
    state.pendingRefresh = true;
    render();

    try {
      var response = await sendMessage({
        type: "quota:get-state",
        source: source
      });

      if (response && response.ok) {
        state.view.activeOrgId = response.activeOrgId || null;
        state.view.minimized = Boolean(response.minimized);
        state.view.snapshot = response.snapshot || null;
      }
    } catch (error) {
      console.warn("[claude-quota-extension] requestState failed", error);
    } finally {
      state.pendingRefresh = false;
      render();
    }
  }

  async function triggerManualRefresh() {
    state.pendingRefresh = true;
    render();

    try {
      var response = await sendMessage({
        type: "quota:refresh",
        source: "manual-refresh"
      });

      if (response && response.ok) {
        state.view.activeOrgId = response.activeOrgId || null;
        state.view.minimized = Boolean(response.minimized);
        state.view.snapshot = response.snapshot || null;
      }
    } catch (error) {
      console.warn("[claude-quota-extension] manual refresh failed", error);
    } finally {
      state.pendingRefresh = false;
      render();
    }
  }

  async function toggleMinimized() {
    state.view.minimized = !state.view.minimized;
    render();

    try {
      await sendMessage({
        type: "quota:toggle-minimize",
        minimized: state.view.minimized
      });
    } catch (error) {
      console.warn("[claude-quota-extension] toggle minimize failed", error);
    }
  }

  function ensureMounted() {
    if (document.getElementById(ROOT_ID)) {
      return;
    }

    var host = document.createElement("div");
    host.id = ROOT_ID;
    host.style.all = "initial";
    host.style.position = "fixed";
    host.style.top = "84px";
    host.style.right = "14px";
    host.style.maxWidth = "calc(100vw - 28px)";
    host.style.zIndex = "2147483646";
    document.documentElement.appendChild(host);

    var shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = getTemplate();

    shadow.getElementById("refreshButton").addEventListener("click", function onRefresh() {
      void triggerManualRefresh();
    });

    shadow.getElementById("toggleButton").addEventListener("click", function onToggle() {
      void toggleMinimized();
    });

    shadow.getElementById("pillButton").addEventListener("click", function onPillToggle() {
      void toggleMinimized();
    });
  }

  function render() {
    var host = document.getElementById(ROOT_ID);
    if (!host || !host.shadowRoot) {
      return;
    }

    var shadow = host.shadowRoot;
    var rawSnapshot = state.view.snapshot;
    var snapshot = Shared.decorateSnapshotForRender(rawSnapshot, Date.now());
    var minimized = Boolean(state.view.minimized);
    var loading = state.pendingRefresh || (snapshot && snapshot.status === "loading");
    var topLimit = snapshot && snapshot.limits && snapshot.limits.length > 0 ? snapshot.limits[0] : null;

    setText(shadow, "titleText", UI.title);
    setText(shadow, "eyebrowText", UI.eyebrow);
    setText(shadow, "refreshButton", UI.refresh);
    setText(shadow, "toggleButton", minimized ? UI.expand : UI.collapse);
    setText(shadow, "orgLabel", UI.org);
    setText(shadow, "syncLabel", UI.lastSynced);
    setText(shadow, "sourceLabel", UI.source);
    setText(shadow, "hintLabel", UI.hint);
    setText(shadow, "hintValue", UI.hintValue);

    shadow.getElementById("card").style.display = minimized ? "none" : "block";
    shadow.getElementById("pillButton").style.display = minimized ? "inline-flex" : "none";
    shadow.getElementById("refreshButton").disabled = loading;

    setText(
      shadow,
      "statusPill",
      loading ? UI.loading : (snapshot ? snapshot.statusLabel : UI.disconnected)
    );
    shadow.getElementById("statusPill").dataset.status = loading
      ? "loading"
      : (snapshot ? snapshot.status : "error");

    setText(
      shadow,
      "tierBadge",
      snapshot ? snapshot.subscriptionTierLabel : "Unknown"
    );
    setText(
      shadow,
      "orgValue",
      state.view.activeOrgId || UI.notRecognized
    );
    setText(
      shadow,
      "syncValue",
      snapshot ? snapshot.lastSyncedLabel : UI.notSynced
    );
    setText(
      shadow,
      "sourceValue",
      snapshot ? snapshot.sourceLabel : UI.waiting
    );

    setText(
      shadow,
      "pillButton",
      topLimit
        ? "Claude " + topLimit.label + " " + topLimit.remainingPercent + "%"
        : UI.pillTitle
    );

    renderLimits(shadow, snapshot, loading);
    renderExtraUsage(shadow, snapshot);
    renderError(shadow, snapshot);
  }

  function renderLimits(shadow, snapshot, loading) {
    var body = shadow.getElementById("limitsBody");
    body.innerHTML = "";

    if (!snapshot || snapshot.limits.length === 0) {
      var emptyState = document.createElement("div");
      emptyState.className = "empty-state";
      emptyState.textContent = loading
        ? UI.emptyLoading
        : (snapshot && snapshot.status === "error" ? UI.emptyError : UI.emptyIdle);
      body.appendChild(emptyState);
      return;
    }

    snapshot.limits.forEach(function appendLimit(limit) {
      var row = document.createElement("div");
      row.className = "limit-row" + (limit.isCritical ? " is-critical" : "");

      row.innerHTML =
        "<div class=\"limit-head\">" +
        "<span class=\"limit-label\"></span>" +
        "<span class=\"limit-value\"></span>" +
        "</div>" +
        "<div class=\"meter\"><div class=\"meter-fill\"></div></div>" +
        "<div class=\"limit-meta\"></div>";

      row.querySelector(".limit-label").textContent = limit.label;
      row.querySelector(".limit-value").textContent = limit.remainingPercent + "%";
      row.querySelector(".meter-fill").style.width = Math.max(3, limit.remainingPercent) + "%";
      row.querySelector(".limit-meta").textContent = UI.resetAt + ": " + limit.resetLabel;

      body.appendChild(row);
    });
  }

  function renderExtraUsage(shadow, snapshot) {
    var extraUsage = shadow.getElementById("extraUsage");
    if (snapshot && snapshot.extraUsageLabel) {
      extraUsage.style.display = "block";
      extraUsage.textContent = snapshot.extraUsageLabel;
      return;
    }

    extraUsage.style.display = "none";
    extraUsage.textContent = "";
  }

  function renderError(shadow, snapshot) {
    var errorBox = shadow.getElementById("errorBox");
    if (snapshot && snapshot.error) {
      errorBox.style.display = "block";
      errorBox.textContent = snapshot.error;
      return;
    }

    errorBox.style.display = "none";
    errorBox.textContent = "";
  }

  function setText(shadow, id, value) {
    shadow.getElementById(id).textContent = value;
  }

  function getTemplate() {
    return "" +
      "<style>" +
      ":host{" +
      "--panel:rgba(24,19,15,0.92);" +
      "--soft:rgba(250,236,219,0.1);" +
      "--line:rgba(255,217,167,0.18);" +
      "--line-strong:rgba(255,217,167,0.34);" +
      "--ink:#f9efd9;" +
      "--muted:#c7b79f;" +
      "--accent:#f3a75f;" +
      "--accent-strong:#ffcc8a;" +
      "--ok:#8fd0ad;" +
      "--warn:#f3c36a;" +
      "--error:#ff9288;" +
      "font-family:'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;" +
      "color:var(--ink);" +
      "}" +
      "*{box-sizing:border-box;}" +
      "#shell{width:min(340px, calc(100vw - 28px));}" +
      "#card{position:relative;overflow:hidden;padding:14px;border:1px solid var(--line);border-radius:20px;" +
      "background:radial-gradient(circle at top right, rgba(243,167,95,0.22), transparent 38%)," +
      "linear-gradient(180deg, rgba(255,255,255,0.05), rgba(255,255,255,0.02)),var(--panel);" +
      "box-shadow:0 22px 54px rgba(0,0,0,0.34);backdrop-filter:blur(16px);}" +
      "#card::after{content:'';position:absolute;inset:8px;border:1px solid rgba(255,255,255,0.04);border-radius:14px;pointer-events:none;}" +
      ".header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;}" +
      ".title-wrap{display:flex;flex-direction:column;gap:6px;}" +
      ".eyebrow{font-size:10px;letter-spacing:0.26em;text-transform:uppercase;color:var(--muted);}" +
      ".title{margin:0;font-family:Georgia,'Times New Roman',serif;font-size:22px;line-height:1;font-weight:700;}" +
      ".badges{display:flex;flex-wrap:wrap;gap:8px;}" +
      ".badge{display:inline-flex;align-items:center;padding:5px 10px;border:1px solid var(--line);border-radius:999px;font-size:12px;background:rgba(255,255,255,0.04);}" +
      ".badge[data-status='ok']{color:var(--ok);}" +
      ".badge[data-status='loading']{color:var(--warn);}" +
      ".badge[data-status='stale'],.badge[data-status='error']{color:var(--error);}" +
      ".actions{display:flex;gap:8px;}" +
      ".ghost-button{appearance:none;border:1px solid var(--line);background:rgba(255,255,255,0.03);color:var(--ink);border-radius:12px;padding:7px 10px;cursor:pointer;font-size:12px;" +
      "transition:transform 120ms ease,border-color 120ms ease,background 120ms ease;}" +
      ".ghost-button:hover{transform:translateY(-1px);border-color:var(--line-strong);background:rgba(255,255,255,0.06);}" +
      ".ghost-button:disabled{opacity:0.5;cursor:progress;transform:none;}" +
      ".meta-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px;}" +
      ".meta-card{padding:11px 12px;border-radius:16px;background:var(--soft);border:1px solid rgba(255,255,255,0.05);}" +
      ".meta-label{font-size:11px;text-transform:uppercase;letter-spacing:0.18em;color:var(--muted);}" +
      ".meta-value{margin-top:7px;font-size:13px;line-height:1.45;word-break:break-word;}" +
      "#limitsBody{display:grid;gap:12px;margin-top:14px;}" +
      ".limit-row{padding:12px;border-radius:16px;background:rgba(255,255,255,0.035);border:1px solid rgba(255,255,255,0.06);}" +
      ".limit-row.is-critical{border-color:rgba(255,146,136,0.36);background:rgba(255,146,136,0.08);}" +
      ".limit-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px;}" +
      ".limit-label{font-size:13px;font-weight:600;}" +
      ".limit-value{font-size:15px;font-weight:700;color:var(--accent-strong);}" +
      ".limit-row.is-critical .limit-value{color:#ffd6d2;}" +
      ".meter{height:8px;border-radius:999px;background:rgba(255,255,255,0.08);overflow:hidden;}" +
      ".meter-fill{height:100%;border-radius:999px;background:linear-gradient(90deg, #ff9554 0%, #ffd197 100%);box-shadow:0 0 20px rgba(255,195,112,0.35);}" +
      ".limit-row.is-critical .meter-fill{background:linear-gradient(90deg, #ff6f61 0%, #ffb8a8 100%);box-shadow:0 0 20px rgba(255,111,97,0.3);}" +
      ".limit-meta{margin-top:9px;font-size:12px;color:var(--muted);}" +
      ".empty-state{padding:18px;border-radius:16px;border:1px dashed rgba(255,255,255,0.1);color:var(--muted);font-size:13px;line-height:1.6;background:rgba(255,255,255,0.02);}" +
      "#extraUsage{margin-top:14px;padding:10px 12px;border-radius:15px;background:rgba(143,208,173,0.08);border:1px solid rgba(143,208,173,0.18);font-size:12px;color:#cbe9d8;}" +
      "#errorBox{margin-top:12px;padding:10px 12px;border-radius:15px;background:rgba(255,146,136,0.08);border:1px solid rgba(255,146,136,0.16);font-size:12px;line-height:1.55;color:#ffd2ce;}" +
      "#pillButton{display:none;appearance:none;border:none;cursor:pointer;padding:11px 15px;border-radius:999px;color:var(--ink);" +
      "background:linear-gradient(135deg, rgba(24,19,15,0.94), rgba(53,37,24,0.96));border:1px solid rgba(255,217,167,0.2);" +
      "box-shadow:0 18px 38px rgba(0,0,0,0.28);font-size:12px;font-weight:600;}" +
      "@media (max-width:1100px){#shell{width:min(300px, calc(100vw - 28px));}}" +
      "</style>" +
      "<div id=\"shell\">" +
      "<button id=\"pillButton\" type=\"button\"></button>" +
      "<section id=\"card\">" +
      "<div class=\"header\">" +
      "<div class=\"title-wrap\">" +
      "<span class=\"eyebrow\" id=\"eyebrowText\"></span>" +
      "<h2 class=\"title\" id=\"titleText\"></h2>" +
      "<div class=\"badges\">" +
      "<span class=\"badge\" id=\"tierBadge\"></span>" +
      "<span class=\"badge\" id=\"statusPill\" data-status=\"loading\"></span>" +
      "</div></div>" +
      "<div class=\"actions\">" +
      "<button class=\"ghost-button\" id=\"refreshButton\" type=\"button\"></button>" +
      "<button class=\"ghost-button\" id=\"toggleButton\" type=\"button\"></button>" +
      "</div></div>" +
      "<div class=\"meta-grid\">" +
      "<div class=\"meta-card\"><div class=\"meta-label\" id=\"orgLabel\"></div><div class=\"meta-value\" id=\"orgValue\"></div></div>" +
      "<div class=\"meta-card\"><div class=\"meta-label\" id=\"syncLabel\"></div><div class=\"meta-value\" id=\"syncValue\"></div></div>" +
      "</div>" +
      "<div class=\"meta-grid\">" +
      "<div class=\"meta-card\"><div class=\"meta-label\" id=\"sourceLabel\"></div><div class=\"meta-value\" id=\"sourceValue\"></div></div>" +
      "<div class=\"meta-card\"><div class=\"meta-label\" id=\"hintLabel\"></div><div class=\"meta-value\" id=\"hintValue\"></div></div>" +
      "</div>" +
      "<div id=\"limitsBody\"></div>" +
      "<div id=\"extraUsage\"></div>" +
      "<div id=\"errorBox\"></div>" +
      "</section>" +
      "</div>";
  }

  function getStorage(defaults) {
    return new Promise(function resolveStorage(resolve) {
      chrome.storage.local.get(defaults, function onGet(value) {
        resolve(value);
      });
    });
  }

  function sendMessage(payload) {
    return new Promise(function resolveMessage(resolve, reject) {
      chrome.runtime.sendMessage(payload, function onResponse(response) {
        if (chrome.runtime.lastError) {
          reject(chrome.runtime.lastError);
          return;
        }

        resolve(response);
      });
    });
  }

  function debounce(callback, wait) {
    var timerId = null;

    return function debounced() {
      clearTimeout(timerId);
      timerId = setTimeout(callback, wait);
    };
  }
})();
