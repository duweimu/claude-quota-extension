# Privacy Policy

## Summary

This extension is designed to operate locally in the browser.

It does not send analytics, usage metrics, or personal data to any server controlled by this project.

## What The Extension Accesses

The extension interacts with:

- `https://claude.ai/*` pages
- Claude web API endpoints used to retrieve quota information
- The `lastActiveOrg` cookie on `claude.ai`
- Local extension storage through `chrome.storage.local`

## What Data Is Stored Locally

The extension may store:

- Quota snapshots per Claude org
- The currently active org id
- Whether the floating card is minimized

This data is stored only in the browser's extension storage area on your machine.

## What Data Is Not Collected

This project does not collect or transmit:

- Analytics events
- Crash reports
- Claude message content
- Claude account credentials
- Billing identifiers outside the quota metadata already returned by Claude web endpoints

## Network Behavior

The extension only makes requests to Claude endpoints needed for quota rendering, such as:

- `/api/organizations/{orgId}/usage`
- `/api/bootstrap/{orgId}/app_start`
- `/api/organizations/{orgId}/prepaid/credits`

It does not use a separate backend proxy.

## Open Source Note

If you fork this project and add telemetry, external logging, or cloud sync, update this document accordingly before distributing your version.
