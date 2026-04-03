# Claude Quota Overlay

A local-first Chrome extension that shows Claude web quota information directly inside `https://claude.ai/*`.

It displays:

- Current subscription tier
- Remaining percentage for each active limit
- Reset countdowns
- Last synced time
- Refresh status and stale/error state

This project is designed for local unpacked use first, but the repository is structured so it can be open-sourced cleanly on GitHub.

## Highlights

- Manifest V3 extension with no build step
- Real-time refresh triggered by Claude web activity
- Per-org quota snapshots with stale fallback
- Local-only storage, no analytics, no external backend
- Shared parsing logic with Node-based tests

## How It Works

1. The background service worker reads the active Claude org from the `lastActiveOrg` cookie.
2. It fetches quota data from Claude web endpoints such as:
   `GET /api/organizations/{orgId}/usage`
   `GET /api/bootstrap/{orgId}/app_start?...`
   `GET /api/organizations/{orgId}/prepaid/credits` when needed
3. The shared model normalizes raw responses into a stable snapshot format.
4. The content script injects a floating card into Claude pages and renders countdowns client-side.

## Repository Layout

- `manifest.json`: Chrome extension manifest
- `service-worker.js`: background logic, refresh scheduling, storage sync
- `background-core.js`: pure refresh coordinator used by tests
- `shared.js`: shared quota normalization and render decoration helpers
- `content-script.js`: injected overlay UI
- `fixtures/`: sample API fixtures for parsing tests
- `tests/`: Node test suite

Additional docs:

- [CONTRIBUTING.md](./CONTRIBUTING.md)
- [SECURITY.md](./SECURITY.md)
- [PRIVACY.md](./PRIVACY.md)
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- [docs/RELEASING.md](./docs/RELEASING.md)

## Install Locally

1. Open `chrome://extensions/`
2. Enable `Developer mode`
3. Click `Load unpacked`
4. Select the repository folder you cloned locally

## Development

This repository intentionally has no bundler and no framework build step.

Requirements:

- Chrome
- Node.js 22+

Run tests:

```powershell
cd claude-quota-extension
npm test
```

## Chrome Permissions

The extension currently requests:

- `storage`: save quota snapshots and UI state locally
- `webRequest`: detect Claude request/response activity to refresh data
- `cookies`: read `lastActiveOrg`
- `tabs`: resolve the current Claude tab and org context
- `https://claude.ai/*`: host access for Claude web pages and API requests

## Privacy

This project is local-first:

- No telemetry
- No analytics
- No third-party backend
- No quota data sent anywhere except Claude web requests already needed for the feature

See [PRIVACY.md](./PRIVACY.md) for the full privacy statement.

## License

This project is licensed under the [MIT License](./LICENSE).

## Known Limitations

- Claude internal web APIs may change without notice
- The extension is currently tested as a local unpacked Chrome extension, not as a Web Store package
- Some quota semantics are inferred from current Claude web responses

## Publishing Notes

Before making the repository public, you should still add:

- Repository topics and description
- Screenshots or demo GIFs
- A first GitHub release note

The release checklist in [docs/RELEASING.md](./docs/RELEASING.md) can help with that.
