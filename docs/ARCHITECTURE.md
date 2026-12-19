# Architecture

How TTT is put together. For setup and scripts see [CONTRIBUTING.md](../CONTRIBUTING.md); for what the app does see the [README](../README.md).

## Processes

TTT is an Electron app for macOS with three layers and one small helper app.

- **Main process** (`src/main`). Owns everything with side effects: the SQLite database, the window and the menu bar item, the Wi-Fi and location watcher, notifications, `ttt://` links, the global shortcut, exports, backups and the updater. Tray, timers and watchers live here, so tracking keeps running while the window is closed.
- **Preload** (`src/preload`). Exposes two objects to the page through `contextBridge`: `window.api`, one async function per IPC channel, and `window.events`, subscriptions to push events. Nothing else from Node or Electron reaches the page.
- **Renderer** (`src/renderer`). The React UI: Today, History, Stats and Settings, plus onboarding and the update dialog. It runs sandboxed with context isolation and a strict Content Security Policy. It holds no data of its own beyond view state; it asks the main process and refetches when told something changed.
- **Shared** (`src/shared`). Types and pure functions used by both sides: time math, targets and balance, monthly hours, breaks, rounding, stats, reports, validation, the JSON dump format, version comparison and changelog parsing. No Electron or Node APIs, so it is where the unit tests concentrate.
- **TTT Location.app** (`src/main/wifi/helper/ssid.swift`, built by `build/make-helper.sh`). A tiny Swift program wrapped in an app bundle and shipped in TTT's Resources. macOS only reveals the Wi-Fi name, and only gives a location, to an app with Location access, and only prompts for apps Launch Services knows. The helper reads the SSID through CoreWLAN, reports or requests the Location authorization, and prints a location fix. The main process runs it as a command and reads its output.

## IPC contract

`src/shared/ipc.ts` defines `IpcContract`, a map from channel name to argument and result types, and `CHANNELS`, the list of channels. The preload builds `window.api` from that list, and the main process registers one handler per channel; the handler table is typed against the contract, so a missing or mistyped handler fails the typecheck.

Channels are grouped by prefix: `app:` (version, changelog, diagnostics), `sessions:`, `schedule:`, `overrides:`, `projects:`, `settings:`, `stats:`, `wifi:` (network, Location access, location fix), `export:`, `data:` (JSON and CSV, import, backups, restore) and `update:`.

All calls go from the renderer to the main process. The other direction uses a few push events with no payload or a small one: sessions changed, projects changed, all data replaced (after an import), navigate (from a `ttt://` link) and update state changed. The renderer reacts by refetching.

Paths never travel from the renderer to the main process. File dialogs are opened by the main process, and actions on an exported file refer to "the last one", which the main process remembers.

## Data model

One SQLite database, `ttt.db` in the app's user data folder (`~/Library/Application Support/TTT`), opened with better-sqlite3 from the main process only. A development build (`npm run dev`) uses `TTT-dev` next to it instead, with its own single-instance lock, so it never migrates the real database; it also does not check for updates by itself. The schema is a list of migrations in `src/main/db/migrations.ts`; `PRAGMA user_version` records how many have run. Missing migrations run in one transaction after a backup of the existing file. A database with a higher version than the build knows comes from a newer TTT and is not opened for writing.

| Table           | Holds                                                                                                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sessions`      | One row per stretch of work: start and end as epoch milliseconds (end is null while running), `source` (`manual` or `wifi`), note, `project_id`.   |
| `projects`      | Name, color key, archived flag. A "General" project is created by the migration that introduced projects.                                          |
| `schedule`      | Expected minutes per weekday, Monday = 0.                                                                                                          |
| `day_overrides` | Days off and special days by local date: kind (`vacation`, `sick`, `holiday`, `custom`) and an optional number of expected minutes.                |
| `settings`      | Key and JSON value. Read and written through a sanitizer, so unknown or malformed values fall back to defaults (`DEFAULT_SETTINGS` in `types.ts`). |
| `meta`          | Runtime state that must survive a restart: the heartbeat of a running session, a planned clock-out, which reminders were already sent today.       |

`source = 'wifi'` marks any session that automatic tracking started, whether by Wi-Fi or by work place; the UI labels it "Auto".

Sessions are checked before they are written: they end after they start, do not overlap, do not lie in the future, and at most one runs. The same rules apply to an imported JSON file, which imports whole or not at all. Times typed for a new session may span at most 24 hours, which catches a mistyped date; tracking itself has no such limit, so a longer session TTT recorded stays editable (up to its own length) and imports again from TTT's own export (`sessionProblemUpTo` in `src/shared/data.ts`). Since schema version 6 the database enforces the simple ones itself (CHECK constraints on sessions, the schedule and days off, and a unique index that allows one running session), so no bug can write a backwards session or a second timer.

Schema version 7 is reserved: an unreleased build used it for a schedule history and left databases and daily backups at that version. TTT recognizes such a file by its tables and turns it back into version 6, after the usual safety copy, before it looks at the version; any other version 7 is refused as coming from a newer TTT. The next migration is number 8 (see the comment in `migrations.ts`).

Monthly hours live in settings as `projectHours`: per project, a list of changes "from month X on, N minutes a month", oldest first. Older formats (one total, or a map per project) are upgraded at startup and on import.

## Targets and the balance

The logic is in `src/shared/time.ts` and `src/shared/hours.ts`.

1. **Worked time per day.** Sessions are split at local midnight. A day's work is the union of its intervals, so overlapping sessions count once. A running session counts up to now. With break deduction on, a missed legal break is taken off (`breaks.ts`), judged per shift (`shifts` in `time.ts`): work that runs past midnight stays in the shift it began in, so a night shift 22:00–06:00 is one 8 h shift, and its deduction comes off the day it began (the next day only for what that day is too short for). Work that stays within its day is judged by calendar day as before. The timesheet does the same on the times it shows.
2. **Target per day.** Without monthly hours, a day expects what the weekly schedule says. With monthly hours, each month's total is spread over that month's days in proportion to the weekly schedule, in whole minutes that add up to the monthly total exactly (largest remainder). The total for a month is the sum of the hours in effect that month for all projects. A day off of a credited kind keeps its share; an uncredited one expects nothing; a custom day expects exactly its own minutes. A day before the first session expects nothing (`fromFirstSession`), so the month TTT starts in counts from that day on, in every view: Stats ranges, History, the timesheet and the monthly hours.
3. **Day balance.** Worked minus target. On a credited day off, worked counts as at least the target, so it never leaves a deficit.
4. **Running balance.** The sum of day balances from the first session through today, plus the starting balance carried over from before TTT. Today only counts once its target is met (`runningBalance`): before that it adds nothing, so a day in progress does not read as a deficit. Today, Stats, History's month and week totals and the timesheet follow the same rule; a past month's timesheet counts its last day in full.
5. **Flextime this month.** Today's view compares what was worked this month with the share of the monthly hours due so far. Today only adds once its own share is covered, so a day in progress does not read as behind.

All date math uses local calendar days and is written to be safe across DST changes. CI runs the tests in UTC and in Europe/Berlin for that reason.

## Automatic tracking

The watcher (`src/main/wifi/watcher.ts`) polls every few seconds while automatic tracking is on.

- **Which network.** The SSID comes from `networksetup` or, when macOS hides it, from the helper. The router's MAC address (default gateway via `route`, then `arp`) is read alongside. A work network matches by name, or by its router when the name is hidden. When a network is seen with both, its router is remembered, so it is recognized later without Location access.
- **Which place.** Only when work places are set and no work network matches, the helper is asked for a location, at most once a minute, with the last fix kept through short gaps. The helper reports how old its fix is; one older than two minutes (a cached fix macOS handed out when it had no new one) is not used. A place matches when the fix lies within its radius.
- **Start.** On a work network or at a work place, with no session running, a session starts on the project assigned to that network or place. Not on a day marked as vacation, sick or holiday, or on a public holiday of the chosen state (`src/main/dayOff.ts`); starting by hand still works then.
- **Stop.** A session the watcher started ends once the Mac has been off work for the grace period (minimum one minute). It ends at the last time work was seen, not when the grace period runs out.
- **Clocking out by hand** while still at work holds automatic tracking until you have left for the grace period, so it does not start again right away.
- **Sleep.** A long gap between polls means the Mac slept. A session the watcher started ends at the last sighting before sleep.
- **Restart.** Whether the watcher owns the running session is kept in memory and recovered from the session's `source` after a restart.

Away detection (`src/main/away.ts`) is separate: when there was no input for a while, or the Mac slept, while any session ran, TTT asks on return whether that time was work. Sessions running unusually long are caught there too; one that is still running after a long sleep ends when the Mac went to sleep, also with asking about time away turned off.

A heartbeat is written to `meta` while a session runs. At the next launch, a session whose heartbeat is only minutes old goes on, also past midnight: TTT was just restarted, for an update or a quick quit. A session left open longer by a quit, crash or power loss ends at that heartbeat, so it does not turn into a phantom overnight session, and a notification says so (`src/main/recovery.ts`).

## Backups and restore

Backups are SQLite snapshots (`VACUUM INTO`) in a `backups` folder next to the database: one a day, one before each schema upgrade, before an import and before a restore, and on demand. Each kind is pruned separately (two weeks of daily ones, a fixed number of the others), so routine backups never push out the copy made before an upgrade.

At startup the database is opened, its schema version checked, and SQLite's `quick_check` run before anything writes to it. If SQLite finds damage, or says the file is not a database, TTT offers to restore the newest backup; Quit is the default button, so Enter never replaces the database. Other errors (no permission, a lock, a disk error) say nothing about the data and are reported as they are, without the offer.

A restore works on a copy: the chosen backup is copied next to the database and checked, the live file is set aside rather than deleted, the checked copy takes its place, and the app restarts. JSON import replaces all data in one transaction after a backup.

## Updates

The updater lives in `src/main/update`.

1. **Check.** A few seconds after launch and then every few hours (if enabled), TTT reads this repository's releases from `api.github.com`. Drafts are ignored, and pre-releases only count for someone already on a pre-release. The release notes are parsed with the same parser as `CHANGELOG.md`.
2. **Offer.** The renderer shows the notes of every newer release. Nothing is downloaded until the user says so; a version can be skipped.
3. **Download.** The zip for this Mac's architecture is streamed to a temporary folder and hashed on the way. Its SHA-256 must match the digest GitHub lists for the asset; a release without a digest is refused.
4. **Stage.** The zip is unpacked with `ditto`, the bundle's version must be the one offered, and `codesign --verify --strict` must pass.
5. **Install.** The app writes a small shell script and starts it detached, then quits. The script waits for TTT to exit, copies the new bundle next to the installed one and verifies its signature there while the old app is still in place, then swaps the two with renames, puts the old one back if that fails, and starts TTT again. The outcome is logged and reported at the next launch.

TTT is signed ad hoc, so these checks prove a download is complete and consistent, not who built it. The trust anchor is HTTPS to GitHub and the GitHub account that publishes releases. See [SECURITY.md](../SECURITY.md).

Releases are built by `.github/workflows/ci.yml` from a `v*` tag. The release description is the tag's section of `CHANGELOG.md` (`build/release-notes.mjs`), the same text the app shows before it updates; the build fails when that section is missing.

## Decisions

Decisions made while building TTT that still hold.

| Topic              | Decision                                                                                                                                                                                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Platform           | macOS only.                                                                                                                                                                                                                                                                      |
| Stack              | Electron, React, Tailwind CSS, TypeScript, built with electron-vite.                                                                                                                                                                                                             |
| Storage            | SQLite through better-sqlite3, in the main process only. Its prebuilt binaries cover Electron, so there is no native rebuild step.                                                                                                                                               |
| Renderer           | Never touches the database or the OS; only the typed IPC bridge.                                                                                                                                                                                                                 |
| Background         | Menu bar item, closes to the tray, single instance, optional launch at login (starts in the menu bar). Dock icon only while the window is open.                                                                                                                                  |
| Sessions           | Several per day. A pause is a stop and a new start; breaks are the gaps between sessions.                                                                                                                                                                                        |
| Automatic tracking | Starts on joining a work network or arriving at a work place, stops after a grace period (5 minutes by default). Starting and pausing by hand always works.                                                                                                                      |
| Hidden Wi-Fi names | Without Location access macOS redacts the SSID everywhere, so networks are also recognized by their router's MAC address, which needs no permission. The Swift helper reads the name when allowed.                                                                               |
| Days off           | Vacation, sick days and holidays are credited with the day's target by default (configurable per kind), so they never create a deficit.                                                                                                                                          |
| Out of scope       | A vacation budget is deliberately left out. Public holidays are opt-in: off by default, or the German holidays of one state (`src/shared/holidays.ts`, computed offline), which count like days marked as holidays; a marker of your own wins. Other countries are out of scope. |
| Week               | Starts on Monday by default; Sunday is an option.                                                                                                                                                                                                                                |
| Export             | A printable A4 timesheet as PDF with signature lines, a WhatsApp-style text summary, CSV and calendar files. (An early plan for a .docx timesheet became the PDF.)                                                                                                               |
| Breaks             | German working-time rules (ArbZG) are built in and can be switched off: breaks and the 10 h limit (with reminders 15 minutes ahead), 11 h of rest between working days, Sunday and holiday work. Deducting a missed break is opt-in.                                             |
| Distribution       | Ad-hoc signed, not notarized; updates come from GitHub releases with a checksum and signature check, and need the user's consent.                                                                                                                                                |
| Design             | Light, dark and system themes.                                                                                                                                                                                                                                                   |
