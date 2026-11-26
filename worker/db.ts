/**
 * SQLite Database initialization, schemas, and queries for ReyLa.
 * Durable Objects SQLite storage API.
 */

import {
  DEFAULT_ROOM_SETTINGS,
  type RoomSettings,
  type PlaybackState,
  type Profile,
  type SeatState,
} from '../shared/protocol';

export { DEFAULT_ROOM_SETTINGS, type RoomSettings, type PlaybackState, type Profile, type SeatState };

export const CURRENT_SCHEMA_VERSION = 5;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  k TEXT PRIMARY KEY,
  v TEXT
);

CREATE TABLE IF NOT EXISTS profiles (
  id INTEGER PRIMARY KEY CHECK (id IN (1, 2)),
  name TEXT NOT NULL,
  emoji TEXT NOT NULL,
  color TEXT NOT NULL,
  prefs_json TEXT,
  bio TEXT,
  mood_key TEXT,
  mood_text TEXT,
  ready_to_watch INTEGER NOT NULL DEFAULT 0,
  status_text TEXT,
  favorite_theme TEXT,
  avatar_key TEXT,
  avatar_updated_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  sid_hash TEXT PRIMARY KEY,
  profile_id INTEGER CHECK (profile_id IN (1, 2) OR profile_id IS NULL),
  epoch INTEGER NOT NULL,
  label TEXT,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS seats (
  profile_id INTEGER PRIMARY KEY CHECK (profile_id IN (1, 2)),
  conn_id TEXT,
  online INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  ready INTEGER NOT NULL DEFAULT 0,
  ready_media INTEGER NOT NULL DEFAULT 0,
  file_ok INTEGER NOT NULL DEFAULT 0,
  buffering INTEGER NOT NULL DEFAULT 0,
  rtt_ms INTEGER NOT NULL DEFAULT 0,
  caps_json TEXT,
  connected_at INTEGER NOT NULL DEFAULT 0,
  disconnected_at INTEGER NOT NULL DEFAULT 0,
  released INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS playback (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  media_id INTEGER NOT NULL DEFAULT 1,
  media_json TEXT,
  queue_json TEXT,
  phase TEXT NOT NULL DEFAULT 'paused',
  want_play INTEGER NOT NULL DEFAULT 0,
  position REAL NOT NULL DEFAULT 0.0,
  start_at INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  no_hold_until INTEGER NOT NULL DEFAULT 0,
  resume_on_return INTEGER CHECK (resume_on_return IN (1, 2) OR resume_on_return IS NULL),
  break_by INTEGER CHECK (break_by IN (1, 2) OR break_by IS NULL),
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS timers (
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  payload TEXT,
  PRIMARY KEY (kind, key)
);

CREATE TABLE IF NOT EXISTS chat (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL CHECK (profile_id IN (1, 2)),
  text TEXT NOT NULL,
  ts INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS playlists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'playlist',
  sort_key REAL NOT NULL,
  created_by INTEGER NOT NULL CHECK (created_by IN (1, 2)),
  created_at INTEGER NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  playlist_id TEXT NOT NULL,
  sort_key REAL NOT NULL,
  kind TEXT NOT NULL,
  url TEXT,
  yt_id TEXT,
  title TEXT NOT NULL,
  note TEXT,
  duration REAL,
  season INTEGER,
  episode INTEGER,
  fp_json TEXT,
  added_by INTEGER NOT NULL CHECK (added_by IN (1, 2)),
  added_at INTEGER NOT NULL,
  watched_at INTEGER,
  resume_pos REAL DEFAULT 0.0,
  heart1 INTEGER NOT NULL DEFAULT 0,
  heart2 INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_items_playlist_sort ON items(playlist_id, sort_key);

CREATE TABLE IF NOT EXISTS item_subs (
  item_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  data BLOB,
  added_by INTEGER NOT NULL CHECK (added_by IN (1, 2))
);

CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT,
  fp_json TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  watched_sec REAL NOT NULL DEFAULT 0.0,
  last_pos REAL NOT NULL DEFAULT 0.0,
  duration REAL,
  rating1 INTEGER,
  rating2 INTEGER,
  note1 TEXT,
  note2 TEXT,
  session_key TEXT
);

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  starts_at INTEGER NOT NULL,
  item_id TEXT,
  note TEXT,
  yearly INTEGER NOT NULL DEFAULT 0,
  reminder_minutes INTEGER NOT NULL DEFAULT 60,
  created_by INTEGER NOT NULL CHECK (created_by IN (1, 2))
);

CREATE TABLE IF NOT EXISTS nudges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id INTEGER NOT NULL CHECK (from_id IN (1, 2)),
  to_id INTEGER NOT NULL CHECK (to_id IN (1, 2)),
  ts INTEGER NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS login_attempts (
  k TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS lounge_messages (
  id TEXT PRIMARY KEY,
  sender_id INTEGER NOT NULL CHECK (sender_id IN (1, 2)),
  body TEXT NOT NULL,
  reply_to_id TEXT REFERENCES lounge_messages(id) ON DELETE SET NULL,
  is_spoiler INTEGER NOT NULL DEFAULT 0,
  reactions_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  edited_at INTEGER,
  deleted_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lounge_messages_created ON lounge_messages(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_lounge_messages_updated ON lounge_messages(updated_at ASC);

CREATE TABLE IF NOT EXISTS lounge_read_state (
  profile_id INTEGER PRIMARY KEY CHECK (profile_id IN (1, 2)),
  last_read_message_id TEXT,
  last_read_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS moments (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
  timecode_sec INTEGER NOT NULL DEFAULT 0 CHECK (timecode_sec >= 0),
  note TEXT NOT NULL,
  mood_emoji TEXT NOT NULL DEFAULT '✨',
  created_by INTEGER NOT NULL CHECK (created_by IN (1, 2)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_moments_created ON moments(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_moments_item ON moments(item_id);

CREATE TABLE IF NOT EXISTS pitches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  url TEXT,
  kind TEXT NOT NULL DEFAULT 'url',
  poster_url TEXT,
  note TEXT,
  proposed_by INTEGER NOT NULL CHECK (proposed_by IN (1, 2)),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'snoozed', 'declined')),
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  added_item_id TEXT REFERENCES items(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_pitches_status_created ON pitches(status, created_at DESC);

CREATE TABLE IF NOT EXISTS pitch_votes (
  pitch_id TEXT NOT NULL REFERENCES pitches(id) ON DELETE CASCADE,
  profile_id INTEGER NOT NULL CHECK (profile_id IN (1, 2)),
  vote INTEGER NOT NULL CHECK (vote IN (1, -1)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (pitch_id, profile_id)
);

CREATE INDEX IF NOT EXISTS idx_pitch_votes_profile ON pitch_votes(profile_id, vote);

CREATE TABLE IF NOT EXISTS plan_rsvps (
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  profile_id INTEGER NOT NULL CHECK (profile_id IN (1, 2)),
  status TEXT NOT NULL CHECK (status IN ('accept', 'maybe', 'decline')),
  note TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (plan_id, profile_id)
);

CREATE INDEX IF NOT EXISTS idx_plan_rsvps_profile ON plan_rsvps(profile_id);

CREATE TABLE IF NOT EXISTS plan_time_proposals (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  proposed_by INTEGER NOT NULL CHECK (proposed_by IN (1, 2)),
  proposed_starts_at INTEGER NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  responded_by INTEGER CHECK (responded_by IN (1, 2) OR responded_by IS NULL),
  responded_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plan_proposals_plan ON plan_time_proposals(plan_id, created_at DESC);

CREATE TABLE IF NOT EXISTS blind_reviews (
  id TEXT PRIMARY KEY,
  history_id INTEGER NOT NULL REFERENCES history(id) ON DELETE CASCADE,
  profile_id INTEGER NOT NULL CHECK (profile_id IN (1, 2)),
  rating_story INTEGER CHECK (rating_story BETWEEN 1 AND 5 OR rating_story IS NULL),
  rating_ending INTEGER CHECK (rating_ending BETWEEN 1 AND 5 OR rating_ending IS NULL),
  rating_emotion INTEGER CHECK (rating_emotion BETWEEN 1 AND 5 OR rating_emotion IS NULL),
  review_text TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  submitted_at INTEGER,
  UNIQUE (history_id, profile_id)
);

CREATE INDEX IF NOT EXISTS idx_blind_reviews_history ON blind_reviews(history_id, profile_id);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  profile_id INTEGER NOT NULL CHECK (profile_id IN (1, 2)),
  type TEXT NOT NULL CHECK (type IN ('lounge_message', 'pitch_created', 'pitch_accepted', 'pitch_match', 'moment_created', 'plan_rsvp', 'plan_time_proposal', 'plan_upcoming', 'nudge')),
  title TEXT NOT NULL,
  body TEXT,
  ref_type TEXT,
  ref_id TEXT,
  actor_id INTEGER CHECK (actor_id IN (1, 2) OR actor_id IS NULL),
  dedupe_key TEXT,
  read_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications(profile_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_profile_created ON notifications(profile_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  profile_id INTEGER NOT NULL CHECK (profile_id IN (1, 2)),
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_success_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_push_subs_profile ON push_subscriptions(profile_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS tmdb_cache (
  cache_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tmdb_cache_expires ON tmdb_cache(expires_at);

CREATE TABLE IF NOT EXISTS profile_avatars (
  profile_id INTEGER PRIMARY KEY CHECK (profile_id IN (1, 2)),
  mime_type TEXT NOT NULL,
  data BLOB NOT NULL,
  size_bytes INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

/**
 * Safe helper to fetch a single row from SqlStorageCursor without throwing on 0 rows.
 */
export function queryOne<T = any>(cursor: any): T | null {
  if (!cursor) return null;
  try {
    if (typeof cursor.toArray === 'function') {
      const arr = cursor.toArray();
      return arr.length > 0 ? (arr[0] as T) : null;
    }
    const next = cursor.next?.();
    if (next && !next.done) return next.value as T;
    return null;
  } catch {
    return null;
  }
}

/**
 * Creates a safe proxy around Cloudflare's SQLite storage.
 * Cloudflare's SqlStorageCursor.one() throws an exception if 0 rows are returned.
 * This proxy makes cursor.one() return null instead of throwing.
 */
export function createSafeSql(rawSql: any): any {
  if (!rawSql) return rawSql;
  return new Proxy(rawSql, {
    get(target, prop, receiver) {
      if (prop === 'exec') {
        return function (query: string, ...bindings: any[]) {
          const cursor = target.exec(query, ...bindings);
          if (!cursor) return cursor;
          return new Proxy(cursor, {
            get(cursorTarget, cursorProp) {
              if (cursorProp === 'one') {
                return function () {
                  return queryOne(cursorTarget);
                };
              }
              const val = cursorTarget[cursorProp];
              return typeof val === 'function' ? val.bind(cursorTarget) : val;
            },
          });
        };
      }
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
}

/**
 * Executes SQLite schema migration and seeds default rows inside ctx.blockConcurrencyWhile().
 */
export function initDatabase(sql: any): void {
  // Execute statements in schema
  const statements = SCHEMA_SQL.split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  for (const stmt of statements) {
    sql.exec(stmt);
  }

  // Ensure default meta
  const schemaVer = queryOne(sql.exec("SELECT v FROM meta WHERE k = 'schema_version'"));
  if (!schemaVer) {
    sql.exec("INSERT INTO meta (k, v) VALUES ('schema_version', ?)", String(CURRENT_SCHEMA_VERSION));
    sql.exec("INSERT INTO meta (k, v) VALUES ('session_epoch', '1')");
    sql.exec("INSERT INTO meta (k, v) VALUES ('settings_json', ?)", JSON.stringify(DEFAULT_ROOM_SETTINGS));
    sql.exec("INSERT INTO meta (k, v) VALUES ('room_name', ?)", DEFAULT_ROOM_SETTINGS.roomName);
  }

  // Ensure playback row exists
  const pbRow = queryOne(sql.exec('SELECT id FROM playback WHERE id = 1'));
  if (!pbRow) {
    sql.exec(
      'INSERT INTO playback (id, media_id, phase, want_play, position, start_at, version, no_hold_until, updated_at) VALUES (1, 1, ?, 0, 0, 0, 1, 0, ?)',
      'paused',
      Date.now()
    );
  }

  // Ensure seats 1 and 2 exist
  const s1 = queryOne(sql.exec('SELECT profile_id FROM seats WHERE profile_id = 1'));
  if (!s1) {
    sql.exec('INSERT INTO seats (profile_id, online, status, ready, ready_media, file_ok, buffering, rtt_ms, released) VALUES (1, 0, ?, 0, 0, 0, 0, 0, 1)', 'active');
  }
  const s2 = queryOne(sql.exec('SELECT profile_id FROM seats WHERE profile_id = 2'));
  if (!s2) {
    sql.exec('INSERT INTO seats (profile_id, online, status, ready, ready_media, file_ok, buffering, rtt_ms, released) VALUES (2, 0, ?, 0, 0, 0, 0, 0, 1)', 'active');
  }

  // Ensure default profiles 1 and 2 exist
  const p1 = queryOne(sql.exec('SELECT id FROM profiles WHERE id = 1'));
  if (!p1) {
    sql.exec(
      'INSERT INTO profiles (id, name, emoji, color, prefs_json, created_at) VALUES (1, ?, ?, ?, ?, ?)',
      'پروفایل ۱',
      '🎬',
      '#38BDF8',
      '{}',
      Date.now()
    );
  }
  const p2 = queryOne(sql.exec('SELECT id FROM profiles WHERE id = 2'));
  if (!p2) {
    sql.exec(
      'INSERT INTO profiles (id, name, emoji, color, prefs_json, created_at) VALUES (2, ?, ?, ?, ?, ?)',
      'پروفایل ۲',
      '🌸',
      '#FF5C7A',
      '{}',
      Date.now()
    );
  }

  // Ensure default "Watch later" playlist exists
  const defPl = queryOne(sql.exec("SELECT id FROM playlists WHERE id = 'default-watch-later'"));
  if (!defPl) {
    sql.exec(
      'INSERT INTO playlists (id, name, emoji, sort_key, created_by, created_at, rev) VALUES (?, ?, ?, ?, 1, ?, 1)',
      'default-watch-later',
      'برای بعد',
      '🍿',
      1000.0,
      Date.now()
    );
  }

  // Safe legacy column checks for early v1 databases
  try { sql.exec("ALTER TABLE history ADD COLUMN note1 TEXT"); } catch {}
  try { sql.exec("ALTER TABLE history ADD COLUMN note2 TEXT"); } catch {}
  try { sql.exec("ALTER TABLE playlists ADD COLUMN kind TEXT NOT NULL DEFAULT 'playlist'"); } catch {}
  try { sql.exec("ALTER TABLE items ADD COLUMN season INTEGER"); } catch {}
  try { sql.exec("ALTER TABLE items ADD COLUMN episode INTEGER"); } catch {}

  // Versioned migrations
  const verRowAfterInit = queryOne(sql.exec("SELECT v FROM meta WHERE k = 'schema_version'"));
  const currentVersion = verRowAfterInit ? parseInt(String(verRowAfterInit.v), 10) || 1 : 1;

  if (currentVersion < 2) {
    const historyCols = sql.exec('PRAGMA table_info(history)').toArray();
    const hasSessionKey = historyCols.some((c: any) => c.name === 'session_key');
    if (!hasSessionKey) {
      sql.exec('ALTER TABLE history ADD COLUMN session_key TEXT');
    }
    sql.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_history_session_key ON history(session_key) WHERE session_key IS NOT NULL'
    );
    sql.exec(
      "INSERT INTO meta (k, v) VALUES ('schema_version', '2') ON CONFLICT(k) DO UPDATE SET v = excluded.v"
    );
  }

  // Ensure index exists on fresh v2+ installs too
  sql.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_history_session_key ON history(session_key) WHERE session_key IS NOT NULL'
  );

  // Ensure lounge_read_state seed rows exist for both profiles
  const r1 = queryOne(sql.exec('SELECT profile_id FROM lounge_read_state WHERE profile_id = 1'));
  if (!r1) {
    sql.exec('INSERT INTO lounge_read_state (profile_id, last_read_message_id, last_read_at, updated_at) VALUES (1, NULL, 0, 0)');
  }
  const r2 = queryOne(sql.exec('SELECT profile_id FROM lounge_read_state WHERE profile_id = 2'));
  if (!r2) {
    sql.exec('INSERT INTO lounge_read_state (profile_id, last_read_message_id, last_read_at, updated_at) VALUES (2, NULL, 0, 0)');
  }

  // Version 3 migration: Phase 3 tables & indexes (additive & idempotent)
  const verAfterV2 = queryOne(sql.exec("SELECT v FROM meta WHERE k = 'schema_version'"));
  const vAfterV2 = verAfterV2 ? parseInt(String(verAfterV2.v), 10) || 2 : 2;
  if (vAfterV2 < 3) {
    sql.exec(
      "INSERT INTO meta (k, v) VALUES ('schema_version', '3') ON CONFLICT(k) DO UPDATE SET v = excluded.v"
    );
  }

  // Version 4 migration: Phase 4 tables & indexes (additive & idempotent)
  const verAfterV3 = queryOne(sql.exec("SELECT v FROM meta WHERE k = 'schema_version'"));
  const vAfterV3 = verAfterV3 ? parseInt(String(verAfterV3.v), 10) || 3 : 3;
  if (vAfterV3 < 4) {
    sql.exec(
      "INSERT INTO meta (k, v) VALUES ('schema_version', '4') ON CONFLICT(k) DO UPDATE SET v = excluded.v"
    );
  }

  // Version 5 migration: Phase 5 columns (profiles, plans), nudge type in notifications, & tables (push_subscriptions, tmdb_cache, profile_avatars)
  const verAfterV4 = queryOne(sql.exec("SELECT v FROM meta WHERE k = 'schema_version'"));
  const vAfterV4 = verAfterV4 ? parseInt(String(verAfterV4.v), 10) || 4 : 4;

  const profileCols = sql
    .exec('PRAGMA table_info(profiles)')
    .toArray()
    .map((c: any) => String(c.name));
  const profileMigrations: Array<[string, string]> = [
    ['bio', 'TEXT'],
    ['mood_key', 'TEXT'],
    ['mood_text', 'TEXT'],
    ['ready_to_watch', 'INTEGER NOT NULL DEFAULT 0'],
    ['status_text', 'TEXT'],
    ['favorite_theme', 'TEXT'],
    ['avatar_key', 'TEXT'],
    ['avatar_updated_at', 'INTEGER'],
  ];
  for (const [col, def] of profileMigrations) {
    if (!profileCols.includes(col)) {
      sql.exec(`ALTER TABLE profiles ADD COLUMN ${col} ${def}`);
    }
  }

  const planCols = sql
    .exec('PRAGMA table_info(plans)')
    .toArray()
    .map((c: any) => String(c.name));
  if (!planCols.includes('reminder_minutes')) {
    sql.exec('ALTER TABLE plans ADD COLUMN reminder_minutes INTEGER NOT NULL DEFAULT 60');
  }

  // Ensure notifications table CHECK constraint accepts 'nudge' even on upgraded v4 DBs
  const notifSchemaRow = queryOne(
    sql.exec("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notifications'")
  );
  if (notifSchemaRow?.sql && !String(notifSchemaRow.sql).includes("'nudge'")) {
    sql.exec(`CREATE TABLE IF NOT EXISTS notifications_v5 (
      id TEXT PRIMARY KEY,
      profile_id INTEGER NOT NULL CHECK (profile_id IN (1, 2)),
      type TEXT NOT NULL CHECK (type IN ('lounge_message', 'pitch_created', 'pitch_accepted', 'pitch_match', 'moment_created', 'plan_rsvp', 'plan_time_proposal', 'plan_upcoming', 'nudge')),
      title TEXT NOT NULL,
      body TEXT,
      ref_type TEXT,
      ref_id TEXT,
      actor_id INTEGER CHECK (actor_id IN (1, 2) OR actor_id IS NULL),
      dedupe_key TEXT,
      read_at INTEGER,
      created_at INTEGER NOT NULL
    )`);
    sql.exec(`INSERT INTO notifications_v5 (id, profile_id, type, title, body, ref_type, ref_id, actor_id, dedupe_key, read_at, created_at)
      SELECT id, profile_id, type, title, body, ref_type, ref_id, actor_id, dedupe_key, read_at, created_at FROM notifications`);
    sql.exec('DROP TABLE notifications');
    sql.exec('ALTER TABLE notifications_v5 RENAME TO notifications');
    sql.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications(profile_id, dedupe_key) WHERE dedupe_key IS NOT NULL'
    );
    sql.exec(
      'CREATE INDEX IF NOT EXISTS idx_notifications_profile_created ON notifications(profile_id, created_at DESC, id DESC)'
    );
  }

  if (vAfterV4 < 5) {
    sql.exec(
      "INSERT INTO meta (k, v) VALUES ('schema_version', '5') ON CONFLICT(k) DO UPDATE SET v = excluded.v"
    );
  }
}
