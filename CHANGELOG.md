# Changelog

What changed in each release. TTT shows the entries newer than your version before it updates.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[semantic versioning](https://semver.org/spec/v2.0.0.html).

<!-- Release links live up here, not at the bottom, so they never become part of the oldest entry. -->

[0.7.0-beta.1]: https://github.com/cayox/TTT/releases/tag/v0.7.0-beta.1
[0.6.0-beta.1]: https://github.com/cayox/TTT/releases/tag/v0.6.0-beta.1
[0.5.0-beta.1]: https://github.com/cayox/TTT/releases/tag/v0.5.0-beta.1
[0.4.0-beta.1]: https://github.com/cayox/TTT/releases/tag/v0.4.0-beta.1
[0.3.0-beta.1]: https://github.com/cayox/TTT/releases/tag/v0.3.0-beta.1
[0.2.0-beta.1]: https://github.com/cayox/TTT/releases/tag/v0.2.0-beta.1
[0.1.0-beta.2]: https://github.com/cayox/TTT/releases/tag/v0.1.0-beta.2
[0.1.0-beta.1]: https://github.com/cayox/TTT/releases/tag/v0.1.0-beta.1

## [0.7.0-beta.1] - 2026-12-19

### Added

- More of the German Working Hours Act with the break rules on: a heads-up 15 minutes before 6 and 9 hours of work while the break they need is still missing, a notice when you start less than 11 hours after the previous working day ended, and flags for short rest periods and Sunday work in History and on the timesheet.
- Plan time off ahead: History goes up to a year into the future, where days can be marked as vacation, sick or a holiday. **Add time off…** marks a whole stretch at once, skipping the days your weekly schedule has off, and one Undo takes it back. Days ahead never count toward a total until they come.
- **Daily summary as CSV** in the Export menu: one row per day with start, end, break, worked, target and difference, plus a total row that matches the timesheet.
- Exports can round in the employer's favour: start up, end down (**Settings → Data & export → Rounding direction**). The timesheet says which rounding it used and lists the month's vacation, sick and holiday days.
- CSV files can use semicolons and decimal commas, as German Excel expects (**Settings → Data & export → CSV separator**). Commas stay the default.
- Optional German public holidays: pick your state in **Settings → Work time → Public holidays** and its holidays count like days you mark as a holiday, in the balance, History, timesheets and the Sunday and holiday work flags. Automatic tracking does not start on them. Off by default; a day you mark yourself always wins.
- The menu bar menu shows your balance and has **Settings…** (<kbd>⌘</kbd><kbd>,</kbd>); Quit has <kbd>⌘</kbd><kbd>Q</kbd>.

### Changed

- Opened at login, TTT now starts quietly in the menu bar instead of opening its window. The Dock icon only shows while the window is open.
- The app menu no longer offers Reload and the developer tools outside development, and gets **Settings…** with <kbd>⌘</kbd><kbd>,</kbd>.
- With **Deduct missed breaks** on, a night shift is judged as one shift: 22:00 to 06:00 without a break loses 30 minutes, taken off the day it began. Before, it counted as 2 h and 6 h on two days, and nothing was deducted. Days that stay within their date count as before. Past months with such shifts are recalculated. The break flags in History and on the timesheet judge shifts the same way.
- The balance no longer drops by today's whole target in the morning. Today counts once its target is met, the way flextime this month already did, and the balance on Today moves with the running timer. Stats, History's month and week totals and the timesheet agree with it; Stats and the timesheet say how much of today is still to go.
- The database now refuses impossible sessions and days itself: a session that ends before it starts, a second running timer, a day off of an unknown kind or more than 24 hours a day. The upgrade repairs any such rows first (a second running session ends where the newer one began, an empty or backwards one becomes one second long), and saves a backup before it runs.
- The month you start tracking in counts from your first session on: days before it no longer show a target in History, Stats, the timesheet or your monthly hours.
- "Finish around" leaves room for your break when missed breaks are deducted, and no longer adds time a break would save.
- The ring on Today fills with the time that counts, and says so when a break was deducted.
- The clock-out button names the time the session ends at, also for a time already past.
- A session TTT tracked for longer than 24 hours can now be exported and imported again, and edited as long as it doesn't get longer.
- Starting, pausing or switching projects through a `ttt://` link always shows a notification, even with notifications turned off.
- When TTT ends a session left open at startup, it always tells you.
- `npm run dev` keeps its data in its own folder (`TTT-dev`), so a development build never touches your real database and can run next to the installed TTT.

### Fixed

- Automatic tracking no longer starts on a day you marked as vacation, sick or a holiday. Starting by hand still works.
- With **Ask about time away** off, a session left running through a long sleep (overnight, say) now ends when the Mac went to sleep once it counts as forgotten, instead of counting the night as work.
- Daily backups written by an unreleased test build (database version 7) can be restored again. TTT turns them back into the current format, taking each weekday's newest hours, instead of refusing them as coming from a newer TTT.
- Stats no longer counts days before your first session as undertime.
- Just after midnight you can clock out at a time before midnight.
- Moving a monthly-hours change to another month no longer merges it with a change already there; a month that is taken is refused.
- A session that stops while you edit it keeps its real end, and saving never restarts it.
- History no longer calls a credited day's target "tracked" on a day without sessions.
- The weekly Stats chart follows your week start.
- Pressing Start or Pause twice quickly acts only once.
- On the day the clocks go back, Today shows the last hour before midnight too.
- Clicking **Install and restart** twice could start two installs at once and leave no app behind.
- Opening TTT while it was already running could start a second copy on the same database.
- A session running past midnight no longer ends when TTT restarts shortly after midnight, for example for an update.
- A database that couldn't be opened for an ordinary reason (permissions, a lock, a disk error) was treated as damaged, and Enter restored an older backup over it. TTT now only offers a restore for real damage, and Quit is the default button.
- Updates now copy and check the new version before the installed app is moved aside.
- A backup that failed halfway could block that day's backup and stay in the backup list.
- Work places could match on an old cached location.
- The work schedule and custom days could save fractions of a minute.

## [0.6.0-beta.1] - 2026-12-17

### Added

- Projects that have sessions or monthly hours can only be archived, so deleting one can no longer change past months. Deleting an unused project asks first.
- **Clock out at…** accepts a time after midnight for night shifts.
- <kbd>⌘</kbd><kbd>Z</kbd> undoes the newest notification's action. Segmented controls, colour pickers, the Export menu and the History calendar work from the keyboard.
- A record of each update in `update.log`, more useful log lines, and crash dumps kept on your Mac.

### Changed

- TTT now needs macOS 13 or later.
- After a crash, a power loss or quitting with the timer running, the session ends at the last moment TTT was running, and TTT tells you. Before, the time until you opened it again counted as work.
- Time covered by two overlapping sessions counts once per project, for the session that started first, in Today, Stats and timesheets.
- Imports check every session and day the way TTT checks its own, and refuse the whole file with the first problems named. A session that was running at export ends at the export time. Settings the file got wrong are listed after the import.
- A release without a checksum is refused, and a download that stalls or arrives incomplete fails with a message and can be retried.
- Dates are always shown in English, day before month.
- Less background work: the network is only read when automatic tracking needs it, and the menu bar updates once a minute.
- TTT no longer falls back to the browser engine's location lookup when macOS shows no Location prompt; location is only ever read by the helper app on your Mac.

### Fixed

- **Round tracked times** now also applies when TTT ends or resumes a session itself: after time away from the Mac, for a forgotten session, and after a crash. Before, those times were kept to the second.
- Installing an update could delete the new version before it was copied into place. The copy is now checked, the old version comes back if anything fails, and TTT always restarts.
- A database from a newer TTT is no longer opened and changed by an older one, and TTT no longer upgrades its database when it cannot save a safety copy first.
- If TTT cannot start, it says why and where the log and your data are, instead of showing nothing. A database that cannot be read offers the newest working backup.
- Restoring a backup checks it first, keeps the replaced database next to it, and can no longer leave a half-copied file. Backups made before upgrades, imports and restores are no longer deleted to make room for manual ones.
- Settings no longer saves over your data when it fails to load, and a change that cannot be saved is taken back.
- Months before any project has monthly hours use the weekly schedule as the target again, instead of 0.
- Restoring an archived project in a later month brings its monthly hours back.
- Timesheet totals add up to the day rows, and with rounded export times the balance uses the same rounded times.
- Rounding tracked times works in the hour repeated when daylight saving time ends. Stopping in the minute you started no longer leaves an empty session.
- After clocking out at work, restarting TTT at the office no longer starts tracking again.
- A planned clock-out that falls while the Mac sleeps happens at its planned time, and **Remove it, keep tracking** no longer cancels it.
- Replaying the welcome tour no longer turns off automatic tracking for work places, and continuing it after an error no longer creates duplicate projects.
- Dialogs keep keyboard focus while a session runs. Number fields accept typing like "7.5".
- History and Stats update when tracking starts or stops from the menu bar, a shortcut or automatically. Stats shows an error with **Try again** instead of loading forever.
- Today no longer says "No work expected today" just after midnight.
- A `ttt://open` link that launches TTT opens one window, on the page it names.
- A crashed window reloads by itself, and a problem in one page no longer takes down the whole window.
- CSV exports can no longer run formulas in a spreadsheet; calendar exports have folded lines and unique event IDs.
- The top bar fits narrow windows, quiet text has better contrast, and animations hold still with Reduce Motion on.

## [0.5.0-beta.1] - 2026-12-08

### Changed

- Your monthly hours are now your target. Before, the target came from the weekly schedule, so a contract of 30 hours a month could show up as 27 hours on a timesheet. Each month's hours are now spread over its workdays like your weekly schedule, in whole minutes that add up to the monthly hours exactly. The balance, History, Stats, Today, the menu bar ring and timesheets all count against them, and past months are recalculated the same way.
- Every project needs its own monthly hours (0 h is fine). Set them in Settings → Work time → Monthly hours, or when you add a project. Today reminds you while a project has none. If you had one total, it moves to your default project. If monthly hours were off, every project asks for them, and until one has hours, the weekly schedule stays your target.
- Timesheets show the monthly hours for the whole month, also while the month is still running.

### Added

- A history for monthly hours. When your contract changes, add the new hours from that month on, and earlier months keep the hours they had. A new project's hours start in the month you add it. Archiving a project ends its hours after the current month, and restoring it carries them on.
- Round tracked times (Settings → Work time → Time entry): starting and stopping, by hand or automatically, can be rounded to the nearest interval, always up, or always down. Off by default. Times you enter yourself, planned clock-outs and corrections for time away stay exact. A rounded start never goes back before the previous session ended.

## [0.4.0-beta.1] - 2026-11-27

### Added

- Work places: automatic tracking by where you are, not only by Wi-Fi. In Settings → Automatic tracking, name a place and choose **Add where I am now**, then pick its radius and project. A work network still wins when both match.

### Changed

- Sessions started automatically are labeled **Auto** instead of **Wi-Fi**.

### Fixed

- **Allow location access** now shows the macOS prompt. Before, it could stay on "Waiting…" without macOS ever asking. If macOS still shows no prompt, TTT now offers to open System Settings instead. After this update, macOS may ask for Location access once more.

## [0.3.0-beta.1] - 2026-11-26

### Added

- A time interval for picking times (Settings → Work time → Time entry). Default is 15 minutes; choose 5, 10, 30 or any minute.
- Clock out ahead of time: on Today, **Clock out at…** sets when the running session ends, so you can do it before you leave. A time that has already passed ends the session right away.
- Break rules (German Working Hours Act): reminders when a break is due, the finish time on Today plans the break in, and History and timesheets flag days that miss it. Optionally deduct a missed break from the counted time (Settings → Work time → Breaks).
- Time away from your Mac: after a while without input, or after sleep, TTT asks when you are back whether that time was work, and can take it out (Settings → Tracking → Away from your Mac).
- Forgotten sessions: a session running 12 hours (adjustable) is ended when you were last at your Mac, or TTT asks if you are still there.
- Notifications for automatic tracking, today's hours done, breaks, planned clock-out and forgotten sessions, each switchable in Settings → General.
- Workdays with nothing tracked show on Today, one click away from fixing them in History.
- TTT suggests your usual project for the weekday and hour, and Today shows when you will reach your monthly hours at your current pace.
- Daily backups (two weeks kept), plus one before every database upgrade, with restore in Settings → Data & export.
- Export and import all data as JSON, every session as CSV, and a month as CSV or calendar file (.ics). Exports can round times to 5–30 minutes.
- A global shortcut to start or pause from any app, and `ttt://` links (start, pause, toggle, open) for Shortcuts and launchers.
- Search notes and filter by project in History; Undo after editing a session.
- Copy diagnostics and a log file for bug reports (Settings → Data & export).

### Changed

- Archiving a project with monthly hours offers to move its hours to the default project.
- The window runs sandboxed.

### Fixed

- Sessions can no longer overlap, end before they start or lie in the future; time already covered twice counts once, and History marks such sessions.
- Broken or out-of-range settings fall back to their defaults instead of breaking the numbers.
- Pausing while still on a work Wi-Fi no longer gets restarted by automatic tracking a few seconds later. It starts again once you have left the network and come back.
- Today and the menu bar now switch to the new day after midnight, even when no timer is running.
- Automatic tracking stops a Wi-Fi session again after TTT restarted (for example after an update); before, it ran until you paused it.
- Time asleep no longer counts: when the Mac wakes after a long sleep, even on the work network, the session ends when you were last seen and a new one starts.
- TTT now learns a work network's router whenever it can read the name, so it still recognizes the network when macOS hides the name later.
- A router that dropped out of the network cache is pinged once and read again, instead of counting as "away".

## [0.2.0-beta.1] - 2026-09-20

### Added

- Automatic updates: TTT checks GitHub releases, shows you what changed, and installs the update on your word.
- This changelog, readable in Settings under **What's new**.
- A proper Location permission request, so macOS lets TTT read Wi-Fi names instead of hiding them.

### Fixed

- Clicking the menu bar icon only opens its menu now; it no longer opens the window behind it.

## [0.1.0-beta.2] - 2026-09-19

### Changed

- Redesigned the Today page around a calmer hierarchy.

## [0.1.0-beta.1] - 2026-09-19

### Added

- First beta: day, week and month tracking with an overtime balance.
- Projects, with per-project monthly hours.
- Automatic tracking from your work Wi-Fi, with a grace period when you leave.
- A menu bar timer with a ring that fills as you work through the day.
- PDF timesheets and WhatsApp summaries.
- A welcome flow covering schedule, projects and automatic tracking.
