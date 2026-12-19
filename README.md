<p align="center">
  <img src="docs/icon.png" width="112" alt="TTT app icon">
</p>

<h1 align="center">TTT <sup><kbd>beta</kbd></sup></h1>

<p align="center">
  <b>Time Tracking Tool.</b> A calm macOS menu bar app for your working hours and overtime balance.
</p>

<p align="center">
  <a href="https://github.com/cayox/TTT/releases"><b>Download for macOS</b></a>
  <br>
  <sub>macOS 13 Ventura or later</sub>
</p>

![Today: live timer, remaining time, overtime balance and monthly hours](docs/screenshots/today.jpg)

> [!NOTE]
> TTT is in **beta**. It is used daily, but expect rough edges, and keep an eye on your data after updates. Please [open an issue](https://github.com/cayox/TTT/issues) for anything that looks wrong.

## Status

TTT is a personal tool. It was built for one person's working-time setup (a German employment contract with monthly hours and flextime) and is shared as is. It does what its owner needs; it may not fit yours, and there is no roadmap. Bug reports are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md).

## What it does

- **One click to start.** Start or pause from the window, the menu bar menu or <kbd>⌘</kbd><kbd>↩</kbd>. The menu bar ring fills up as you work through the day and shows a dot while the timer runs. The menu also shows your balance. At login TTT starts quietly in the menu bar; the Dock icon is there only while the window is open.
- **A running overtime balance.** Each project has the monthly hours from your contract; together they are your target. TTT spreads them over each month's workdays like your weekly schedule and keeps the difference between what you worked and that target, day by day, including a balance you carry over from before. Today counts once its target is met, so the balance never drops in the morning.
- **Hands-free at the office.** Add your work Wi-Fi and TTT starts when you join it and stops a few minutes after you leave. If macOS hides the network name, TTT recognizes the network by its router. Places without their own Wi-Fi, like a client site, work by location instead.
- **Projects.** Every session belongs to a project, so you can see where the time went, today and over any range.
- **Days off.** Mark vacation, sick days and holidays in History, also ahead of time and for a whole stretch at once (**Add time off…**). Credited days count as a full workday, so they never leave a deficit, and automatic tracking does not start on a day off. Optionally, the public holidays of your German state count on their own (**Settings → Work time → Public holidays**, off by default).
- **Monthly hours with flextime.** With flextime (Gleitzeit) TTT shows what is left this month, what each remaining workday needs, and how far ahead or behind you are. Timesheets count against the same monthly hours.
- **Breaks done right.** TTT knows the German working-time rules (30 min of breaks after 6 h, 45 after 9 h, at most 10 h a day, 11 h of rest between working days), reminds you ahead of time, plans the break into your finish time and flags days that miss them, and Sunday work. It can also deduct a missed break, the way payroll does.
- **No phantom hours.** Away from your Mac for a while, or the lid closed with the timer running? TTT asks when you are back whether that was work. A session left running all night is caught and ended when you were last there.
- **Smart nudges.** Notifications when your hours are done, a break is due or a planned clock-out is near; workdays you forgot to track; your usual project for this time of day; when you will finish your monthly hours at your current pace.
- **Export.** A printable A4 timesheet as PDF with signature lines, a short summary for WhatsApp, CSV for spreadsheets (every session, or one row per day; commas or semicolons) or a calendar file. Optional rounding to 5–30 minutes, to the nearest step or start up and end down.
- **Private and safe.** Everything is stored locally in SQLite. No account, no server. TTT backs up its database every day, keeps two weeks of backups, and can export or import everything as one JSON file.

## Screenshots

|                                                                               |                                                                                        |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| ![History: month heatmap and editable sessions](docs/screenshots/history.jpg) | ![Stats: balance, monthly hours, projects and daily hours](docs/screenshots/stats.jpg) |
| **History.** Month heatmap, sessions grouped by week, days off.               | **Stats.** Balance, monthly hours and projects over 7 days to all time.                |
| ![Onboarding: pick your work week](docs/screenshots/onboarding-schedule.jpg)  | ![Settings: weekly schedule, monthly hours and balance](docs/screenshots/settings.jpg) |
| **Setup.** A short first-run guide: work week, projects, Wi-Fi.               | **Settings.** Work time, projects, automatic tracking, general.                        |

## Install

1. Download the `.dmg` for your Mac from the newest entry on the [releases page](https://github.com/cayox/TTT/releases): `arm64` for Apple Silicon, `x64` for Intel. Every release so far is a pre-release, so GitHub's "latest release" link finds nothing yet. TTT needs macOS 13 Ventura or later. Intel builds are produced by every release but are not tested on an Intel Mac.
2. Open it and drag **TTT** to Applications.
3. TTT is not notarized by Apple, so the first launch is blocked. Right-click TTT in Applications and choose **Open**, or run:

```bash
xattr -dr com.apple.quarantine /Applications/TTT.app
```

macOS only reveals Wi-Fi names to apps with Location access, so TTT asks for it when you switch automatic tracking on — during onboarding or in Settings → Tracking, which also has an **Allow location access** button. Work places need it too. Say no and work networks still work: TTT then recognizes them by their router instead of their name. Because the app is only ad-hoc signed, macOS may ask again after an update.

## Updates

TTT looks at its own [GitHub releases](https://github.com/cayox/TTT/releases) a few times a day and offers what it finds. You see the release notes before anything is downloaded, and nothing installs until you say so. Turn the checking off in **Settings → General → Updates**, where you can also check by hand and read the full changelog under **What's new**.

Choosing **Update** downloads the zip for your Mac, checks it against the checksum GitHub publishes, confirms the build really is the version it claims and that its signature is intact, and only then replaces the app and restarts it. If that last step fails, the old version is put straight back. TTT needs to be somewhere it can write, such as Applications — from a read-only volume it will point you to the release page instead.

What those checks prove is limited. They catch a broken or mixed-up download. They do not prove who built the app: TTT is signed ad hoc, without an Apple Developer ID, and the checksum comes from the same GitHub reply as the download. Trust rests on HTTPS and on the GitHub account that publishes the releases. [SECURITY.md](SECURITY.md) has the details.

Every change is written down in [CHANGELOG.md](CHANGELOG.md), which is also what the release notes are made of.

## Privacy

- Your data stays on your Mac, in a SQLite database in TTT's Application Support folder, together with its backups and a log file. There is no account, no server and no analytics.
- TTT talks to the network for updates only: it asks `api.github.com` for this repository's releases, and when you choose **Update** it downloads the zip from GitHub. Turn the background check off in **Settings → General → Updates**; then nothing goes out unless you press **Check now**.
- Location access is used to read the name of your Wi-Fi network and, if you add work places, to tell whether you are at one. The Wi-Fi name, your location and your router's address are used on your Mac only; TTT does not send them anywhere.
- **Copy diagnostics** (Settings → Data & export) puts versions, counts and recent errors on the clipboard for a bug report. It leaves out your sessions, notes and network names, and nothing is sent unless you paste it somewhere.

## Keyboard shortcuts

| Shortcut                                             | Action                              |
| ---------------------------------------------------- | ----------------------------------- |
| <kbd>⌘</kbd><kbd>↩</kbd>                             | Start or pause, anywhere in the app |
| <kbd>Space</kbd>                                     | Start or pause on Today             |
| <kbd>⌘</kbd><kbd>1</kbd> to <kbd>⌘</kbd><kbd>4</kbd> | Today, History, Stats, Settings     |
| <kbd>←</kbd> <kbd>→</kbd>                            | Previous or next month in History   |

A global shortcut to start or pause from any app can be switched on in **Settings → General**.

## Links

TTT answers `ttt://` links, so Shortcuts, Focus modes, Raycast or Alfred can control it:

| Link                       | Action                                       |
| -------------------------- | -------------------------------------------- |
| `ttt://start`              | Start on your usual project                  |
| `ttt://start?project=Acme` | Start on a project (or switch to it)         |
| `ttt://pause`              | Pause                                        |
| `ttt://toggle`             | Start or pause                               |
| `ttt://open?page=history`  | Open a page: today, history, stats, settings |

A web page can offer these links too, so every start, pause or project switch made by a link shows a notification, even with notifications turned off.

## Development

Electron, React, Tailwind CSS and SQLite (better-sqlite3), built with electron-vite. macOS only.

```bash
npm install
```

```bash
npm run dev
```

`npm run dev` keeps its data in `~/Library/Application Support/TTT-dev`, apart from the installed TTT, so a branch with a new migration never touches your real database, and both can run at the same time.

| Script              |                                                               |
| ------------------- | ------------------------------------------------------------- |
| `npm run dev`       | Run the app with hot reload                                   |
| `npm test`          | Unit tests (Vitest)                                           |
| `npm run coverage`  | Unit tests with a coverage report in `coverage/`              |
| `npm run typecheck` | TypeScript                                                    |
| `npm run lint`      | ESLint                                                        |
| `npm run format`    | Format everything with Prettier (`format:check` only reports) |
| `npm run build`     | Production bundle in `out/`                                   |
| `npm run helper`    | Build the Wi-Fi name and location helper app                  |
| `npm run dist`      | Package DMG and zip for arm64 and x64 into `release/`         |

```
src/
  main/       Electron main process: window, tray, IPC, SQLite, Wi-Fi watcher, export, updater
  preload/    Typed bridge between main and renderer
  renderer/   React app: pages, components, design tokens
  shared/     Types and pure logic (time math, stats, monthly hours), unit tested
build/        App icon sources, the location helper app and the release-notes script
docs/         Architecture notes and screenshots
```

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) describes how the pieces fit together, and [CONTRIBUTING.md](CONTRIBUTING.md) how to work on it.

The app icon is drawn in `build/icon.svg`; `build/make-icon.sh` renders `icon.png` and `icon.icns`. The menu bar glyph is drawn in code in `src/main/tray/icon.ts`.

## Releases

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) typechecks, lints, checks formatting and tests every pull request and every push to main, then packages the app and keeps the DMGs and zips as workflow artifacts. Pushing a version tag also publishes a GitHub release with them attached.

The release commit bumps the version in `package.json` (and the lockfile), and the tag must match it — the workflow fails otherwise:

```bash
npm version 0.7.0-beta.1 --no-git-tag-version
git commit -am "Release 0.7.0-beta.1" && git tag v0.7.0-beta.1
git push origin main v0.7.0-beta.1
```

Builds that are not tagged get a development version that sorts just above the release they grew from (`0.7.0-beta.1.dev.<run>`, or `0.7.1-0.dev.<run>` after a final `0.7.0`), so the in-app updater never offers them older code. Tags with a suffix such as `-beta.1` are published as pre-releases, and only reach people who already run a pre-release.

The release description comes from `CHANGELOG.md`. Changes collect under `## [Unreleased]`; before tagging, rename that heading to the version and add its release link to the list above the first entry:

```markdown
## [0.7.0-beta.1] - 2027-01-15

### Added

- What changed, in a sentence someone else would understand.
```

`npm run release-notes 0.7.0-beta.1` prints what the release will say, and the workflow fails when the section is missing — the app shows these notes before it updates, so a release without them is a bug.

## License

[MIT](LICENSE)
