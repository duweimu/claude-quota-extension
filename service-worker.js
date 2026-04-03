importScripts("shared.js", "background-core.js");

"use strict";

var Shared = globalThis.ClaudeQuotaShared;
var BackgroundCore = globalThis.ClaudeQuotaBackgroundCore;
var coordinatorPromise = null;

var REQUEST_FILTERS = {
  urls: [
    "https://claude.ai/api/organizations/*/completion",
    "https://claude.ai/api/organizations/*/retry_completion",
    "https://claude.ai/api/organizations/*/chat_conversations/*",
    "https://claude.ai/v1/sessions/*/events"
  ]
};

chrome.runtime.onInstalled.addListener(function handleInstall() {
  void ensureCoordinator();
});

chrome.webRequest.onBeforeRequest.addListener(
  function handleBeforeRequest(details) {
    if (details.method === "POST" && isCompletionLike(details.url)) {
      void scheduleRefreshForOrg(extractOrgIdFromUrl(details.url), "completion-request", 1800);
    }
  },
  REQUEST_FILTERS
);

chrome.webRequest.onCompleted.addListener(
  function handleCompleted(details) {
    if (details.method === "GET" && isConversationTreeResponse(details.url)) {
      void scheduleRefreshForOrg(extractOrgIdFromUrl(details.url), "conversation-response", 500);
      return;
    }

    if (isSessionEvents(details.url)) {
      void scheduleRefreshForTab(details.tabId, "session-events", 800);
    }
  },
  REQUEST_FILTERS
);

chrome.runtime.onMessage.addListener(function onMessage(message, sender, sendResponse) {
  void handleMessage(message, sender).then(function onSuccess(response) {
    sendResponse(response);
  }).catch(function onError(error) {
    sendResponse({
      ok: false,
      error: stringifyError(error)
    });
  });

  return true;
});

async function handleMessage(message, sender) {
  if (!message || typeof message.type !== "string") {
    return { ok: false, error: "Unknown message" };
  }

  var coordinator = await ensureCoordinator();
  var tab = sender && sender.tab ? sender.tab : null;
  var activeOrgId = tab ? await getActiveOrgIdForTab(tab) : null;

  if (activeOrgId) {
    await coordinator.setActiveOrgId(activeOrgId);
  }

  if (message.type === "quota:get-state") {
    if (activeOrgId) {
      var currentView = coordinator.getView(activeOrgId);
      if (Boolean(message.force) || !Shared.isSnapshotFresh(currentView.snapshot)) {
        await coordinator.refreshOrg(activeOrgId, {
          force: Boolean(message.force),
          source: message.source || "content-script"
        });
      }
    }

    return buildViewResponse(coordinator.getView(activeOrgId));
  }

  if (message.type === "quota:refresh") {
    if (activeOrgId) {
      await coordinator.refreshOrg(activeOrgId, {
        force: true,
        source: message.source || "manual-refresh"
      });
    }

    return buildViewResponse(coordinator.getView(activeOrgId));
  }

  if (message.type === "quota:toggle-minimize") {
    await coordinator.updateUiState({
      minimized: Boolean(message.minimized)
    });

    return buildViewResponse(coordinator.getView(activeOrgId));
  }

  return { ok: false, error: "Unsupported message type" };
}

function buildViewResponse(view) {
  return {
    ok: true,
    activeOrgId: view.activeOrgId,
    minimized: view.minimized,
    snapshot: view.snapshot
  };
}

async function ensureCoordinator() {
  if (coordinatorPromise) {
    return coordinatorPromise;
  }

  coordinatorPromise = (async function createCoordinator() {
    var storageState = await getStorage({
      quotaSnapshots: {},
      quotaUiState: Shared.DEFAULT_UI_STATE,
      quotaActiveOrgId: null
    });

    return BackgroundCore.createQuotaCoordinator({
      initialSnapshots: storageState.quotaSnapshots || {},
      initialUiState: storageState.quotaUiState || Shared.DEFAULT_UI_STATE,
      initialActiveOrgId: storageState.quotaActiveOrgId || null,
      skipAutoRefreshMs: Shared.AUTO_REFRESH_SKIP_MS,
      now: function now() {
        return Date.now();
      },
      persist: function persist(payload) {
        return setStorage(payload);
      },
      fetchQuota: fetchQuotaBundle,
      setTimer: function setTimer(callback, delayMs) {
        return setTimeout(callback, delayMs);
      },
      clearTimer: function clearTimer(timerId) {
        clearTimeout(timerId);
      },
      onError: function onError(error) {
        console.warn("[claude-quota-extension] scheduled refresh failed", error);
      }
    });
  })();

  return coordinatorPromise;
}

async function scheduleRefreshForOrg(orgId, source, delayMs) {
  if (!orgId) {
    return;
  }

  var coordinator = await ensureCoordinator();
  coordinator.scheduleRefresh(orgId, {
    source: source,
    delayMs: delayMs,
    force: false
  });
}

async function scheduleRefreshForTab(tabId, source, delayMs) {
  if (!Number.isFinite(tabId) || tabId < 0) {
    return;
  }

  var tab = await getTab(tabId);
  if (!tab || !tab.url || tab.url.indexOf("https://claude.ai/") !== 0) {
    return;
  }

  var orgId = await getActiveOrgIdForTab(tab);
  if (!orgId) {
    return;
  }

  await scheduleRefreshForOrg(orgId, source, delayMs);
}

async function fetchQuotaBundle(orgId) {
  var usageResponse = await fetchClaudeJson("https://claude.ai/api/organizations/" + orgId + "/usage");
  var bootstrapResponse = null;
  var creditsResponse = null;

  try {
    bootstrapResponse = await fetchClaudeJson(
      "https://claude.ai/api/bootstrap/" + orgId + "/app_start?statsig_hashing_algorithm=djb2"
    );
  } catch (tierError) {
    console.warn("[claude-quota-extension] bootstrap fetch failed", tierError);
  }

  if (usageResponse.extra_usage && usageResponse.extra_usage.is_enabled) {
    try {
      creditsResponse = await fetchClaudeJson(
        "https://claude.ai/api/organizations/" + orgId + "/prepaid/credits"
      );
    } catch (creditError) {
      console.warn("[claude-quota-extension] credits fetch failed", creditError);
    }
  }

  return {
    usageResponse: usageResponse,
    bootstrapResponse: bootstrapResponse,
    creditsResponse: creditsResponse
  };
}

async function fetchClaudeJson(url) {
  var response = await fetch(url, {
    credentials: "include",
    headers: {
      accept: "application/json"
    }
  });

  if (!response.ok) {
    throw new Error("HTTP " + response.status + " when fetching " + url);
  }

  return response.json();
}

function isCompletionLike(url) {
  return /\/(completion|retry_completion)(\?|$)/.test(url || "");
}

function isConversationTreeResponse(url) {
  if (!/\/chat_conversations\//.test(url || "")) {
    return false;
  }

  return /[?&]tree=True/i.test(url) && /render_all_tools=true/i.test(url);
}

function isSessionEvents(url) {
  return /\/v1\/sessions\/[^/]+\/events/.test(url || "");
}

function extractOrgIdFromUrl(url) {
  var match = /\/organizations\/([^/]+)/.exec(url || "");
  return match ? match[1] : null;
}

async function getActiveOrgIdForTab(tab) {
  if (!tab || !tab.url) {
    return null;
  }

  var cookieDetails = {
    url: "https://claude.ai",
    name: "lastActiveOrg"
  };

  var storeId = await resolveCookieStoreId(tab.id);
  if (storeId) {
    cookieDetails.storeId = storeId;
  }

  var cookie = await getCookie(cookieDetails);
  return cookie && cookie.value ? cookie.value : null;
}

async function resolveCookieStoreId(tabId) {
  if (!Number.isFinite(tabId) || !chrome.cookies.getAllCookieStores) {
    return null;
  }

  var stores = await getAllCookieStores();
  for (var i = 0; i < stores.length; i += 1) {
    if (stores[i].tabIds && stores[i].tabIds.indexOf(tabId) >= 0) {
      return stores[i].id;
    }
  }

  return null;
}

function getStorage(defaults) {
  return new Promise(function resolveStorage(resolve) {
    chrome.storage.local.get(defaults, function onGet(value) {
      resolve(value);
    });
  });
}

function setStorage(payload) {
  return new Promise(function wrapSet(resolve, reject) {
    chrome.storage.local.set(payload, function onSet() {
      if (chrome.runtime.lastError) {
        reject(chrome.runtime.lastError);
        return;
      }

      resolve();
    });
  });
}

function getCookie(details) {
  return new Promise(function resolveCookie(resolve) {
    chrome.cookies.get(details, function onCookie(cookie) {
      resolve(cookie || null);
    });
  });
}

function getAllCookieStores() {
  return new Promise(function resolveStores(resolve) {
    chrome.cookies.getAllCookieStores(function onStores(stores) {
      resolve(stores || []);
    });
  });
}

function getTab(tabId) {
  return new Promise(function resolveTab(resolve) {
    chrome.tabs.get(tabId, function onTab(tab) {
      resolve(chrome.runtime.lastError ? null : tab);
    });
  });
}

function stringifyError(error) {
  if (!error) {
    return "Unknown error";
  }

  return typeof error === "string" ? error : (error.message || String(error));
}
