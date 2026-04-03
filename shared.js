(function attachShared(globalScope) {
  "use strict";

  var KNOWN_LIMITS = [
    { rawKey: "five_hour", key: "session", label: "Session" },
    { rawKey: "seven_day", key: "weekly", label: "Weekly" },
    { rawKey: "seven_day_sonnet", key: "sonnetWeekly", label: "Sonnet Weekly" },
    { rawKey: "seven_day_opus", key: "opusWeekly", label: "Opus Weekly" }
  ];

  var KNOWN_LIMIT_LOOKUP = KNOWN_LIMITS.reduce(function reduceKnown(acc, item) {
    acc[item.rawKey] = item;
    return acc;
  }, {});

  var UI_STRINGS = {
    title: "额度浮窗",
    pillTitle: "Claude 配额",
    eyebrow: "Claude Quota",
    refresh: "刷新",
    expand: "展开",
    collapse: "收起",
    disconnected: "未连接",
    loading: "同步中",
    notRecognized: "未识别",
    waiting: "等待中",
    notSynced: "尚未同步",
    lastSynced: "Last Synced",
    source: "Source",
    org: "Org",
    hint: "Hint",
    hintValue: "发送消息后会自动重刷",
    emptyLoading: "正在向 Claude 拉取额度信息…",
    emptyError: "当前拿不到配额数据，请确认 Claude 登录状态。",
    emptyIdle: "等待进入 Claude 对话页后同步额度。",
    resetAt: "重置时间",
    extraUsageRemaining: "Extra Usage 剩余",
    extraUsageUsed: "已用",
    status: {
      ok: "已同步",
      loading: "同步中",
      stale: "旧数据",
      error: "异常",
      unknown: "未知"
    },
    sourceLabels: {
      "initial-load": "初始加载",
      "route-change": "页面切换",
      "content-script": "页面请求",
      "manual-refresh": "手动刷新",
      "completion-request": "消息发出",
      "conversation-response": "响应完成",
      "session-events": "会话事件",
      manual: "手动触发"
    },
    time: {
      unknown: "未知",
      reset: "已重置",
      justNow: "刚刚同步",
      minutesAgo: "分钟前",
      hoursAgo: "小时前",
      minutesLater: "分钟后",
      hoursLater: "小时后",
      daysLater: "天后"
    }
  };

  var API = {
    STORAGE_KEYS: {
      snapshots: "quotaSnapshots",
      ui: "quotaUiState",
      activeOrgId: "quotaActiveOrgId"
    },
    SNAPSHOT_FRESH_MS: 2 * 60 * 1000,
    AUTO_REFRESH_SKIP_MS: 10 * 1000,
    CRITICAL_REMAINING_THRESHOLD: 15,
    DEFAULT_UI_STATE: {
      minimized: false
    },
    UI_STRINGS: UI_STRINGS,
    KNOWN_LIMITS: KNOWN_LIMITS,
    clampPercent: clampPercent,
    formatRelativeTime: formatRelativeTime,
    formatTimestamp: formatTimestamp,
    formatExtraUsageMoney: formatExtraUsageMoney,
    formatStatusLabel: formatStatusLabel,
    formatLastSyncedLabel: formatLastSyncedLabel,
    formatSourceLabel: formatSourceLabel,
    humanizeTier: humanizeTier,
    isLimitLike: isLimitLike,
    normalizeQuotaSnapshot: normalizeQuotaSnapshot,
    buildFallbackSnapshot: buildFallbackSnapshot,
    buildLoadingSnapshot: buildLoadingSnapshot,
    pickActiveView: pickActiveView,
    isSnapshotFresh: isSnapshotFresh,
    decorateSnapshotForRender: decorateSnapshotForRender
  };

  function clampPercent(value) {
    var numeric = Number(value);
    if (!Number.isFinite(numeric)) {
      return null;
    }

    return Math.max(0, Math.min(100, Math.round(numeric * 100) / 100));
  }

  function formatRelativeTime(target, now) {
    var targetTime = Number(target);
    var currentTime = Number.isFinite(now) ? now : Date.now();

    if (!Number.isFinite(targetTime)) {
      return UI_STRINGS.time.unknown;
    }

    var diff = targetTime - currentTime;
    if (diff <= 0) {
      return UI_STRINGS.time.reset;
    }

    var totalMinutes = Math.ceil(diff / 60000);
    if (totalMinutes < 60) {
      return totalMinutes + " " + UI_STRINGS.time.minutesLater;
    }

    var totalHours = Math.floor(totalMinutes / 60);
    var remainingMinutes = totalMinutes % 60;
    if (totalHours < 24) {
      return remainingMinutes > 0
        ? totalHours + " 小时 " + remainingMinutes + " " + UI_STRINGS.time.minutesLater
        : totalHours + " " + UI_STRINGS.time.hoursLater;
    }

    var totalDays = Math.floor(totalHours / 24);
    var remainingHours = totalHours % 24;
    return remainingHours > 0
      ? totalDays + " 天 " + remainingHours + " " + UI_STRINGS.time.hoursLater
      : totalDays + " " + UI_STRINGS.time.daysLater;
  }

  function formatTimestamp(value) {
    if (!Number.isFinite(value)) {
      return UI_STRINGS.notSynced;
    }

    var date = new Date(value);
    return date.toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function formatExtraUsageMoney(cents) {
    if (!Number.isFinite(cents)) {
      return UI_STRINGS.time.unknown;
    }

    return "$" + (Math.max(0, cents) / 100).toFixed(2);
  }

  function formatStatusLabel(status) {
    return UI_STRINGS.status[status] || UI_STRINGS.status.unknown;
  }

  function formatLastSyncedLabel(fetchedAt, now) {
    if (!Number.isFinite(fetchedAt)) {
      return UI_STRINGS.notSynced;
    }

    var currentTime = Number.isFinite(now) ? now : Date.now();
    var diff = Math.max(0, currentTime - fetchedAt);
    var absolute = formatTimestamp(fetchedAt);
    var diffMinutes = Math.floor(diff / 60000);

    if (diff < 60000) {
      return UI_STRINGS.time.justNow + " · " + absolute;
    }

    if (diffMinutes < 60) {
      return diffMinutes + " " + UI_STRINGS.time.minutesAgo + " · " + absolute;
    }

    var diffHours = Math.floor(diffMinutes / 60);
    if (diffHours < 24) {
      return diffHours + " " + UI_STRINGS.time.hoursAgo + " · " + absolute;
    }

    return absolute;
  }

  function formatSourceLabel(source) {
    return UI_STRINGS.sourceLabels[source] || source || UI_STRINGS.waiting;
  }

  function humanizeTier(tier) {
    switch (tier) {
      case "claude_free":
        return "Free";
      case "claude_pro":
        return "Pro";
      case "claude_team":
        return "Team";
      case "claude_enterprise":
        return "Enterprise";
      case "claude_max_5x":
        return "Max 5x";
      case "claude_max_20x":
        return "Max 20x";
      case "unknown":
      default:
        return "Unknown";
    }
  }

  function humanizeRawLimitKey(rawKey) {
    return String(rawKey || "unknown")
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, function capitalize(letter) {
        return letter.toUpperCase();
      });
  }

  function isLimitLike(value) {
    if (!value || typeof value !== "object") {
      return false;
    }

    return Number.isFinite(Number(value.utilization)) && Boolean(value.resets_at || value.resetsAt);
  }

  function inferSubscriptionTier(bootstrapResponse, previousSnapshot) {
    var user = bootstrapResponse &&
      bootstrapResponse.org_growthbook &&
      bootstrapResponse.org_growthbook.user;

    if (user && user.isMax) {
      return user.maxTier === "20x" ? "claude_max_20x" : "claude_max_5x";
    }

    if (user && (user.isEnterprise || user.isScale)) {
      return "claude_enterprise";
    }

    if (user && (user.isRaven || user.isTeam)) {
      return "claude_team";
    }

    if (user && user.isPro) {
      return "claude_pro";
    }

    if (previousSnapshot && previousSnapshot.subscriptionTier) {
      return previousSnapshot.subscriptionTier;
    }

    return "claude_free";
  }

  function normalizeLimit(rawKey, rawValue) {
    if (!isLimitLike(rawValue)) {
      return null;
    }

    var known = KNOWN_LIMIT_LOOKUP[rawKey];
    var usedPercent = clampPercent(rawValue.utilization);
    var resetsAt = Date.parse(rawValue.resets_at || rawValue.resetsAt);

    return {
      key: known ? known.key : rawKey,
      label: known ? known.label : humanizeRawLimitKey(rawKey),
      usedPercent: usedPercent,
      remainingPercent: clampPercent(100 - usedPercent),
      resetsAt: Number.isFinite(resetsAt) ? resetsAt : null
    };
  }

  function normalizeExtraUsage(rawExtraUsage, creditsAmount) {
    if (!rawExtraUsage || !rawExtraUsage.is_enabled) {
      return null;
    }

    var monthlyLimit = Number(rawExtraUsage.monthly_limit);
    var usedCredits = Number(rawExtraUsage.used_credits || 0);
    var creditBalance = Number(creditsAmount);
    var effectiveRemaining = Number.isFinite(creditBalance)
      ? Math.min(Math.max(0, monthlyLimit - usedCredits), Math.max(0, creditBalance))
      : Math.max(0, monthlyLimit - usedCredits);

    return {
      enabled: true,
      monthlyLimit: Number.isFinite(monthlyLimit) ? monthlyLimit : 0,
      usedCredits: Number.isFinite(usedCredits) ? usedCredits : 0,
      creditBalance: Number.isFinite(creditBalance) ? creditBalance : null,
      remaining: effectiveRemaining
    };
  }

  function normalizeQuotaSnapshot(input) {
    var usageResponse = input && input.usageResponse ? input.usageResponse : {};
    var previousSnapshot = input && input.previousSnapshot ? input.previousSnapshot : null;
    var limits = [];
    var consumedRawKeys = {};

    KNOWN_LIMITS.forEach(function addKnown(entry) {
      consumedRawKeys[entry.rawKey] = true;
      var normalized = normalizeLimit(entry.rawKey, usageResponse[entry.rawKey]);
      if (normalized) {
        limits.push(normalized);
      }
    });

    Object.keys(usageResponse).forEach(function addUnknown(rawKey) {
      if (consumedRawKeys[rawKey]) {
        return;
      }

      var normalized = normalizeLimit(rawKey, usageResponse[rawKey]);
      if (normalized) {
        limits.push(normalized);
      }
    });

    limits.sort(compareLimits);

    return {
      orgId: input.orgId || null,
      subscriptionTier: inferSubscriptionTier(input.bootstrapResponse, previousSnapshot),
      fetchedAt: Number.isFinite(input && input.fetchedAt) ? input.fetchedAt : Date.now(),
      lastAttemptAt: Number.isFinite(input && input.lastAttemptAt)
        ? input.lastAttemptAt
        : (Number.isFinite(input && input.fetchedAt) ? input.fetchedAt : Date.now()),
      revision: Number.isFinite(input && input.revision) ? input.revision : 0,
      source: input.source || "manual",
      status: "ok",
      limits: limits,
      extraUsage: normalizeExtraUsage(
        usageResponse.extra_usage,
        input.creditsResponse && input.creditsResponse.amount
      ),
      error: input.error || null
    };
  }

  function buildLoadingSnapshot(options) {
    var previousSnapshot = options && options.previousSnapshot ? options.previousSnapshot : null;
    var attemptedAt = Number.isFinite(options && options.attemptedAt) ? options.attemptedAt : Date.now();
    var revision = Number.isFinite(options && options.revision)
      ? options.revision
      : Number(previousSnapshot && previousSnapshot.revision) || 0;

    if (previousSnapshot) {
      return {
        orgId: previousSnapshot.orgId,
        subscriptionTier: previousSnapshot.subscriptionTier,
        fetchedAt: previousSnapshot.fetchedAt,
        lastAttemptAt: attemptedAt,
        revision: revision,
        source: options.source || previousSnapshot.source || "manual",
        status: "loading",
        limits: cloneLimits(previousSnapshot.limits),
        extraUsage: cloneObject(previousSnapshot.extraUsage),
        error: null
      };
    }

    return {
      orgId: options.orgId || null,
      subscriptionTier: "unknown",
      fetchedAt: null,
      lastAttemptAt: attemptedAt,
      revision: revision,
      source: options.source || "manual",
      status: "loading",
      limits: [],
      extraUsage: null,
      error: null
    };
  }

  function buildFallbackSnapshot(options) {
    var attemptedAt = Number.isFinite(options && options.attemptedAt) ? options.attemptedAt : Date.now();
    var previousSnapshot = options && options.previousSnapshot ? options.previousSnapshot : null;
    var revision = Number.isFinite(options && options.revision)
      ? options.revision
      : Number(previousSnapshot && previousSnapshot.revision) || 0;
    var errorMessage = String((options && options.error) || "同步失败");

    if (previousSnapshot) {
      return {
        orgId: previousSnapshot.orgId,
        subscriptionTier: previousSnapshot.subscriptionTier,
        fetchedAt: previousSnapshot.fetchedAt,
        lastAttemptAt: attemptedAt,
        revision: revision,
        source: options.source || previousSnapshot.source || "manual",
        status: "stale",
        limits: cloneLimits(previousSnapshot.limits),
        extraUsage: cloneObject(previousSnapshot.extraUsage),
        error: errorMessage
      };
    }

    return {
      orgId: options.orgId || null,
      subscriptionTier: "unknown",
      fetchedAt: null,
      lastAttemptAt: attemptedAt,
      revision: revision,
      source: options.source || "manual",
      status: "error",
      limits: [],
      extraUsage: null,
      error: errorMessage
    };
  }

  function isSnapshotFresh(snapshot, now, maxAgeMs) {
    if (!snapshot || !Number.isFinite(snapshot.fetchedAt)) {
      return false;
    }

    var currentTime = Number.isFinite(now) ? now : Date.now();
    var freshnessWindow = Number.isFinite(maxAgeMs) ? maxAgeMs : API.SNAPSHOT_FRESH_MS;
    return currentTime - snapshot.fetchedAt < freshnessWindow;
  }

  function pickActiveView(storageState, preferredOrgId) {
    var snapshots = storageState && storageState[API.STORAGE_KEYS.snapshots]
      ? storageState[API.STORAGE_KEYS.snapshots]
      : {};
    var ui = storageState && storageState[API.STORAGE_KEYS.ui]
      ? storageState[API.STORAGE_KEYS.ui]
      : API.DEFAULT_UI_STATE;
    var activeOrgId = preferredOrgId || (storageState && storageState[API.STORAGE_KEYS.activeOrgId]) || null;
    var fallbackOrgId = activeOrgId || Object.keys(snapshots)[0] || null;

    return {
      activeOrgId: fallbackOrgId,
      minimized: Boolean(ui.minimized),
      snapshot: fallbackOrgId ? snapshots[fallbackOrgId] || null : null,
      snapshots: snapshots
    };
  }

  function decorateSnapshotForRender(snapshot, now) {
    if (!snapshot) {
      return null;
    }

    var currentTime = Number.isFinite(now) ? now : Date.now();
    var limits = cloneLimits(snapshot.limits).map(function decorateLimit(limit) {
      return {
        key: limit.key,
        label: limit.label,
        usedPercent: limit.usedPercent,
        remainingPercent: limit.remainingPercent,
        resetsAt: limit.resetsAt,
        resetLabel: formatRelativeTime(limit.resetsAt, currentTime),
        isCritical: Number(limit.remainingPercent) <= API.CRITICAL_REMAINING_THRESHOLD
      };
    }).sort(compareLimits);

    return {
      orgId: snapshot.orgId,
      subscriptionTier: snapshot.subscriptionTier,
      subscriptionTierLabel: humanizeTier(snapshot.subscriptionTier),
      fetchedAt: snapshot.fetchedAt,
      lastAttemptAt: snapshot.lastAttemptAt,
      revision: snapshot.revision,
      source: snapshot.source,
      sourceLabel: formatSourceLabel(snapshot.source),
      status: snapshot.status,
      statusLabel: formatStatusLabel(snapshot.status),
      lastSyncedLabel: formatLastSyncedLabel(snapshot.fetchedAt, currentTime),
      limits: limits,
      extraUsage: cloneObject(snapshot.extraUsage),
      extraUsageLabel: snapshot.extraUsage && snapshot.extraUsage.enabled
        ? UI_STRINGS.extraUsageRemaining + " " + formatExtraUsageMoney(snapshot.extraUsage.remaining) +
          " / " + UI_STRINGS.extraUsageUsed + " " + formatExtraUsageMoney(snapshot.extraUsage.usedCredits)
        : "",
      error: snapshot.error || null
    };
  }

  function compareLimits(a, b) {
    var remainingDiff = Number(a.remainingPercent || 0) - Number(b.remainingPercent || 0);
    if (remainingDiff !== 0) {
      return remainingDiff;
    }

    var resetA = Number.isFinite(a.resetsAt) ? a.resetsAt : Number.MAX_SAFE_INTEGER;
    var resetB = Number.isFinite(b.resetsAt) ? b.resetsAt : Number.MAX_SAFE_INTEGER;
    return resetA - resetB;
  }

  function cloneLimits(limits) {
    return Array.isArray(limits)
      ? limits.map(function cloneLimit(limit) {
          return cloneObject(limit);
        })
      : [];
  }

  function cloneObject(value) {
    if (!value || typeof value !== "object") {
      return value || null;
    }

    return JSON.parse(JSON.stringify(value));
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = API;
  }

  globalScope.ClaudeQuotaShared = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
