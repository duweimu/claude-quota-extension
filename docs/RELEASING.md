# Releasing / Publishing Checklist

Use this checklist before publishing the repository or creating a GitHub release.

## Repository Basics

- Confirm the `LICENSE` file matches your intended distribution model
- Add a repository description
- Add topics such as `chrome-extension`, `claude`, `manifest-v3`, `browser-extension`
- Make sure `README.md` matches the current feature set

## Code And Documentation

- Run `npm test`
- Verify the extension still loads through `chrome://extensions/`
- Confirm permission descriptions in `README.md` and `PRIVACY.md`
- Review `SECURITY.md` and make sure the reporting guidance is still correct
- Update docs if any endpoint assumptions changed

## Public Release Assets

- Add at least one screenshot or short GIF
- Tag the first release, for example `v0.1.0`
- Write release notes describing supported behavior and known limitations

## Suggested GitHub Release Notes Template

```markdown
## Added
- Initial public release of the Claude quota overlay

## Features
- Shows current Claude tier
- Shows remaining quota percentages and reset countdowns
- Refreshes from Claude page activity

## Notes
- Currently intended for local unpacked Chrome usage
- Claude internal endpoints may change over time
```

## Optional Next Steps

- Add screenshots to the README
- Add a CI workflow that runs `npm test`
