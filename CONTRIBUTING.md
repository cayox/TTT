# Contributing

TTT is a personal tool, shared as is. Bug reports are welcome. For anything bigger than a small fix, please open an issue first, since the app is shaped around one person's working-time setup and not every feature will fit.

## Setup

You need macOS 13 or later and Node.js 22.13 or later (CI uses Node 24, the version Electron embeds; `.nvmrc` names it for nvm). The location helper needs the Xcode command line tools (`xcode-select --install`).

```bash
npm install
npm run dev
```

`npm run dev` keeps its data, lock and crash dumps in `~/Library/Application Support/TTT-dev`, apart from the installed TTT, so migrations on a branch never reach your real database. It does not check for updates by itself.

`npm run dev` uses `build/TTT Location.app` for the Wi-Fi name when it exists; build it once with `npm run helper`. Without it, work networks are still recognized by their router.

Tests, typecheck, lint and formatting run on any OS. Building and running the app needs a Mac.

## Scripts

| Script                  |                                                                    |
| ----------------------- | ------------------------------------------------------------------ |
| `npm run dev`           | Run the app with hot reload                                        |
| `npm test`              | Unit tests (Vitest)                                                |
| `npm run coverage`      | Unit tests with a coverage report in `coverage/`                   |
| `npm run typecheck`     | TypeScript                                                         |
| `npm run lint`          | ESLint                                                             |
| `npm run format`        | Format everything with Prettier (`format:check` only reports)      |
| `npm run build`         | Production bundle in `out/`                                        |
| `npm run helper`        | Build `build/TTT Location.app`, the Wi-Fi name and location helper |
| `npm run dist`          | Package DMG and zip for arm64 and x64 into `release/`              |
| `npm run release-notes` | Print the changelog section for a version                          |

CI runs typecheck, lint, format check and the tests (in UTC and in Europe/Berlin) on every pull request.

## Code

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the processes, the IPC contract, the data model and how the numbers are computed. In short: `src/shared` holds the pure logic and its tests, `src/main` the Electron main process, `src/renderer` the React UI, and the renderer reaches the main process only through the typed bridge in `src/preload`.

Logic that decides a number someone sees (targets, balances, breaks, rounding) belongs in `src/shared` with a test.

## Changelog and releases

Every change a user would notice gets a line under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md), written for the person using the app. The app shows these lines before it updates.

To release, the maintainer renames `[Unreleased]` to the new version with a date, bumps the version in `package.json`, commits, and pushes a matching tag:

```bash
npm version 0.7.0-beta.1 --no-git-tag-version
git commit -am "Release 0.7.0-beta.1" && git tag v0.7.0-beta.1
git push origin main v0.7.0-beta.1
```

The workflow fails when the tag and `package.json` disagree, builds and checks both architectures, and publishes a GitHub release with the changelog section as its description. It fails when that section is missing.
