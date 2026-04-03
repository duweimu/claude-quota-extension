# Security Policy

## Supported Versions

This project currently supports the latest state of the default branch.

Older tagged versions may not receive fixes, especially when Claude web endpoints change.

## Reporting A Security Issue

If you believe you found a security issue, please do not post sensitive details in a public issue immediately.

Please include:

- A short description of the issue
- Impact and attack scenario
- Reproduction steps
- Whether the issue involves local storage, cookie handling, or network requests

If you do not have a private reporting channel configured yet, create one before distributing the extension broadly.

## Scope Notes

This extension is intentionally local-first and does not run a backend service.

Likely security-sensitive areas include:

- cookie access for `lastActiveOrg`
- local quota snapshot storage
- assumptions about Claude internal endpoints
- any future permission expansion

## Hardening Expectations For Contributors

- Do not add telemetry or remote logging without explicit documentation updates
- Keep permissions minimal
- Avoid storing any Claude conversation content
- Treat any new host permission or external request as security-sensitive
