# Architecture

## Overview

The extension is split into three main runtime pieces:

- `service-worker.js`: Chrome runtime integration and Claude network fetching
- `background-core.js`: pure quota refresh coordination logic
- `content-script.js`: in-page floating overlay UI

Shared data shaping lives in `shared.js`.

## Data Flow

1. Claude page loads the content script.
2. The content script asks the background for the current state through `quota:get-state`.
3. The service worker resolves the active org from the `lastActiveOrg` cookie.
4. The refresh coordinator decides whether to reuse in-flight work, skip a refresh, or fetch new data.
5. Raw Claude responses are normalized into a persistent `QuotaSnapshot`.
6. The content script decorates the stored snapshot into render-time labels such as:
   `statusLabel`
   `lastSyncedLabel`
   `limits[].resetLabel`
7. The floating card re-renders on storage changes and on a local 30-second timer.

## Why `background-core.js` Exists

The extension originally mixed Chrome APIs with refresh logic directly in the service worker.

`background-core.js` isolates:

- revision tracking
- in-flight request reuse
- serialized persistence
- stale-write prevention
- per-org refresh scheduling

This makes concurrency behavior testable without a browser runtime.

## Snapshot Model

Persistent snapshot fields:

- `orgId`
- `subscriptionTier`
- `fetchedAt`
- `lastAttemptAt`
- `revision`
- `source`
- `status`
- `limits[]`
- `extraUsage`
- `error`

Render-time labels are intentionally derived later so they do not go stale in storage.

## Testing Strategy

- `tests/parser.test.js`: quota parsing, fallback behavior, render decoration
- `tests/background-core.test.js`: refresh concurrency, revision ordering, persistence behavior

Fixtures under `fixtures/` are meant to represent Claude response shapes without containing personal user data.
