# Contributing

Thanks for taking the time to contribute.

## Development Principles

- Keep the extension local-first
- Do not introduce telemetry or third-party tracking
- Prefer small, framework-free changes unless complexity clearly justifies more tooling
- Preserve the current message contract:
  `quota:get-state`
  `quota:refresh`
  `quota:toggle-minimize`

## Local Setup

```powershell
cd claude-quota-extension
npm test
```

Load the extension through `chrome://extensions/` using `Load unpacked`.

## What To Include In Changes

- Parsing changes should come with fixture updates and tests
- Refresh coordination changes should include concurrency or stale-state tests
- UI changes should keep the overlay readable on both wide and narrow Claude layouts
- Permission changes should be justified clearly in the pull request

## Pull Request Checklist

- Tests pass locally
- The change works in an unpacked Chrome extension
- README or docs were updated if behavior changed
- No new external service dependency was introduced
- No secrets, cookies, or personal Claude data were committed

## Issue Reports

When opening an issue, include:

- Chrome version
- Whether the extension is loaded unpacked
- A short description of the Claude page state
- Console errors if available
- Whether the problem is reproducible across multiple tabs or orgs
