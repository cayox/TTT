/**
 * The schema, one migration per version: `migrations[n]` takes a database from user_version n to
 * n + 1, and SCHEMA_VERSION (in ./index) is how many there are.
 *
 * Version 7 is burnt. An unreleased build once used it for a different schema (the weekly schedule
 * in `schedule_versions`, `schedule` dropped), and that build left databases and daily backups at
 * user_version 7 on a real Mac. Such a file is recognized by its tables (isBranchV7) and turned
 * back into version 6 (BRANCH_V7_TO_V6) before anything else looks at its version: openUnmigrated,
 * migrate and checkDbFile all do that first, so it can never be taken for a version 7 of this line.
 *
 * So the next migration must be numbered 8: append BURNT_V7 (a no-op that only a version 6
 * database ever runs) and then the real one. A test checks that slot. Leaving the number out
 * instead would make the array index and user_version disagree, which every reader of this file
 * would have to remember; a no-op entry keeps `migrations.length` the schema version.
 * Until then SCHEMA_VERSION is 6, and a version 7 file that is not the old branch's is refused
 * as coming from a newer TTT.
 */
export const migrations: string[] = [
  `
  CREATE TABLE sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    start_ts INTEGER NOT NULL,
    end_ts INTEGER,
    source TEXT NOT NULL DEFAULT 'manual',
    note TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX idx_sessions_start ON sessions(start_ts);
  CREATE TABLE schedule (weekday INTEGER PRIMARY KEY, expected_minutes INTEGER NOT NULL);
  CREATE TABLE day_overrides (
    date TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    expected_minutes INTEGER
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  `
  CREATE TABLE projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'brass',
    archived INTEGER NOT NULL DEFAULT 0
  );
  ALTER TABLE sessions ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;
  CREATE INDEX idx_sessions_project ON sessions(project_id);
  INSERT INTO projects (name, color) VALUES ('General', 'brass');
  UPDATE sessions SET project_id = (SELECT id FROM projects LIMIT 1);
  `,
  `
  -- Existing installs already know their way around: skip the welcome flow for them.
  INSERT OR IGNORE INTO settings (key, value) SELECT 'onboarded', 'true' WHERE EXISTS (SELECT 1 FROM sessions);
  `,
  `
  -- The monthly goal became monthly contract hours.
  INSERT OR IGNORE INTO settings (key, value) SELECT 'monthlyHoursMin', value FROM settings WHERE key = 'monthlyGoalMin';
  DELETE FROM settings WHERE key = 'monthlyGoalMin';
  `,
  // Written for an unreleased build and kept as it ran there, so databases that build already
  // migrated stay identical. Its stop() kept an empty session as one second; this line's stop()
  // removes it instead, but the repair below keeps every row rather than deleting tracked data.
  // It also runs cleanly on a version 5 database that already has these CHECKs and the index.
  `
  -- v6: the schema enforces the data rules (SQLite adds CHECKs only by rebuilding a table).
  -- Rows that would break them are repaired first, so this never fails on real data.
  -- Foreign keys stay on: only child tables are rebuilt, and checks wait for the commit.
  PRAGMA defer_foreign_keys = ON;

  -- More than one running session: all but the newest end where the newest began.
  UPDATE sessions SET end_ts = (SELECT start_ts FROM sessions WHERE end_ts IS NULL ORDER BY start_ts DESC, id DESC LIMIT 1)
  WHERE end_ts IS NULL AND id <> (SELECT id FROM sessions WHERE end_ts IS NULL ORDER BY start_ts DESC, id DESC LIMIT 1);
  -- Zero-length or backwards: one second long, as stop() now does.
  UPDATE sessions SET end_ts = start_ts + 1000 WHERE end_ts IS NOT NULL AND end_ts <= start_ts;
  UPDATE sessions SET source = 'manual' WHERE source NOT IN ('manual', 'wifi');
  UPDATE sessions SET project_id = NULL WHERE project_id IS NOT NULL AND project_id NOT IN (SELECT id FROM projects);

  CREATE TABLE sessions_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    start_ts INTEGER NOT NULL,
    end_ts INTEGER CHECK (end_ts IS NULL OR end_ts > start_ts),
    source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'wifi')),
    note TEXT NOT NULL DEFAULT '',
    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL
  );
  INSERT INTO sessions_new (id, start_ts, end_ts, source, note, project_id)
    SELECT id, start_ts, end_ts, source, note, project_id FROM sessions;
  -- Keep AUTOINCREMENT's high-water mark, so ids of deleted sessions are never reused.
  DELETE FROM sqlite_sequence WHERE name = 'sessions_new';
  INSERT INTO sqlite_sequence (name, seq) SELECT 'sessions_new', seq FROM sqlite_sequence WHERE name = 'sessions';
  DROP TABLE sessions;
  ALTER TABLE sessions_new RENAME TO sessions;
  CREATE INDEX idx_sessions_start ON sessions(start_ts);
  CREATE INDEX idx_sessions_project ON sessions(project_id);
  -- At most one running session.
  CREATE UNIQUE INDEX idx_sessions_one_running ON sessions((end_ts IS NULL)) WHERE end_ts IS NULL;

  DELETE FROM schedule WHERE weekday IS NULL OR weekday NOT BETWEEN 0 AND 6 OR expected_minutes IS NULL;
  UPDATE schedule SET expected_minutes = MIN(MAX(expected_minutes, 0), 1440);
  CREATE TABLE schedule_new (
    weekday INTEGER PRIMARY KEY CHECK (weekday BETWEEN 0 AND 6),
    expected_minutes INTEGER NOT NULL CHECK (expected_minutes BETWEEN 0 AND 1440)
  );
  INSERT INTO schedule_new (weekday, expected_minutes) SELECT weekday, expected_minutes FROM schedule;
  DROP TABLE schedule;
  ALTER TABLE schedule_new RENAME TO schedule;

  -- A day marker of unknown kind or on no real day cannot be shown; it goes.
  DELETE FROM day_overrides
  WHERE kind NOT IN ('holiday', 'vacation', 'sick', 'custom') OR length(date) <> 10 OR date(date) IS NOT date;
  UPDATE day_overrides SET expected_minutes = MIN(MAX(expected_minutes, 0), 1440) WHERE expected_minutes IS NOT NULL;
  CREATE TABLE day_overrides_new (
    date TEXT PRIMARY KEY CHECK (length(date) = 10 AND date(date) IS date),
    kind TEXT NOT NULL CHECK (kind IN ('holiday', 'vacation', 'sick', 'custom')),
    expected_minutes INTEGER CHECK (expected_minutes IS NULL OR expected_minutes BETWEEN 0 AND 1440)
  );
  INSERT INTO day_overrides_new (date, kind, expected_minutes) SELECT date, kind, expected_minutes FROM day_overrides;
  DROP TABLE day_overrides;
  ALTER TABLE day_overrides_new RENAME TO day_overrides;
  `
]

/** What migrations[6] must be once a version 8 exists: version 7 was used by an unreleased build (see above). */
export const BURNT_V7 = `
  -- v7: deliberately empty. An unreleased build used version 7 for another schema; see migrations.ts.
  `

/** The user_version an unreleased build gave its schedule history schema. */
export const BRANCH_V7 = 7

/**
 * Turns a database of that unreleased build back into version 6. Its version 6 was this line's,
 * so only the schedule differs: `schedule` is rebuilt as version 6 defines it, each weekday
 * taking the minutes of its newest version (the greatest effective_from), and the history goes.
 * A weekday without any row is left out, so the repos fall back to its default, as for version 6.
 */
export const BRANCH_V7_TO_V6 = `
  CREATE TABLE schedule (
    weekday INTEGER PRIMARY KEY CHECK (weekday BETWEEN 0 AND 6),
    expected_minutes INTEGER NOT NULL CHECK (expected_minutes BETWEEN 0 AND 1440)
  );
  INSERT INTO schedule (weekday, expected_minutes)
    SELECT v.weekday, MIN(MAX(v.expected_minutes, 0), 1440) FROM schedule_versions v
    WHERE v.weekday BETWEEN 0 AND 6 AND v.expected_minutes IS NOT NULL
      AND v.effective_from = (SELECT MAX(w.effective_from) FROM schedule_versions w WHERE w.weekday = v.weekday);
  DROP TABLE schedule_versions;
  `
