# Security

## Reporting a problem

Please report security problems privately through GitHub: [open a security advisory](https://github.com/cayox/TTT/security/advisories/new) (Security tab → Report a vulnerability). Do not open a public issue. TTT is maintained by one person in their spare time, so expect a reply within a couple of weeks, not hours.

Only the newest release gets fixes.

## In scope

- The updater: anything that makes TTT download, accept or install a build that did not come from this repository's releases.
- Data handling: the local database, backups, JSON import and export, restore.
- The renderer reaching beyond its typed IPC bridge, or `ttt://` links doing more than the documented actions.
- The location helper (`TTT Location.app`) revealing the Wi-Fi name or location to anything other than TTT.

Out of scope: problems that need an attacker who already runs code as your user on your Mac, and the fact that TTT is not notarized (see below).

## How updates are trusted

TTT is signed ad hoc, not with an Apple Developer ID, and is not notarized. Before it installs an update it checks that:

- the zip's SHA-256 matches the digest GitHub lists for that release asset,
- the app inside reports the version that was offered,
- its code signature is intact (`codesign --verify --strict`).

This catches a corrupted, truncated or mixed-up download. It does not prove who built the app: the digest comes from the same GitHub API response as the download link, and an ad-hoc signature carries no identity. Trust therefore rests on HTTPS to github.com and on the GitHub account that publishes the releases. Anyone who controls that account, or the release workflow, can ship an update that TTT will accept.

Releases are built by [`.github/workflows/ci.yml`](.github/workflows/ci.yml) from a version tag; only its `release` job has write access to the repository.
