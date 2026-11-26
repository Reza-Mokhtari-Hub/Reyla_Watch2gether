import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { initDatabase, createSafeSql, CURRENT_SCHEMA_VERSION, queryOne } from '../worker/db';
import { startWatchSession, clearWatchSession, saveHistorySession } from '../worker/history';
import { exportRoomData, importRoomData, BackupValidationError } from '../worker/backup';
import type { MediaInfo } from '../shared/protocol';

/**
 * Wraps node:sqlite DatabaseSync to match Cloudflare DO SqlStorage.exec(...).toArray() / .one()
 */
function createNodeSqlAdapter(db: DatabaseSync) {
  const rawSql = {
    exec(query: string, ...bindings: any[]) {
      const trimmed = query.trim();
      const stmt = db.prepare(trimmed);
      const isQuery = /^(SELECT|PRAGMA|WITH|EXPLAIN)\b/i.test(trimmed);

      if (isQuery) {
        const rows = stmt.all(...bindings) as any[];
        return {
          toArray: () => rows,
          next: () => (rows.length > 0 ? { done: false, value: rows[0] } : { done: true, value: undefined }),
        };
      }

      stmt.run(...bindings);
      return {
        toArray: () => [],
        next: () => ({ done: true, value: undefined }),
      };
    },
  };
  return createSafeSql(rawSql);
}

describe('Phase 1: Schema Migration, Watch History Deduplication & Backup/Restore', () => {
  let db: DatabaseSync;
  let sql: any;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    sql = createNodeSqlAdapter(db);
    initDatabase(sql);
  });

  afterEach(() => {
    db.close();
  });

  it('migrates an existing v1 database to schema v2 without losing existing data', () => {
    const legacyDb = new DatabaseSync(':memory:');
    const legacySql = createNodeSqlAdapter(legacyDb);

    // Build authentic v1 schema (without history.session_key, playlists.kind, etc.)
    legacyDb.exec(`
      CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE profiles (id INTEGER PRIMARY KEY CHECK (id IN (1, 2)), name TEXT NOT NULL, emoji TEXT NOT NULL, color TEXT NOT NULL, prefs_json TEXT, created_at INTEGER NOT NULL);
      CREATE TABLE sessions (sid_hash TEXT PRIMARY KEY, profile_id INTEGER, epoch INTEGER NOT NULL, label TEXT, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);
      CREATE TABLE seats (profile_id INTEGER PRIMARY KEY CHECK (profile_id IN (1, 2)), conn_id TEXT, online INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', ready INTEGER NOT NULL DEFAULT 0, ready_media INTEGER NOT NULL DEFAULT 0, file_ok INTEGER NOT NULL DEFAULT 0, buffering INTEGER NOT NULL DEFAULT 0, rtt_ms INTEGER NOT NULL DEFAULT 0, caps_json TEXT, connected_at INTEGER NOT NULL DEFAULT 0, disconnected_at INTEGER NOT NULL DEFAULT 0, released INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE playback (id INTEGER PRIMARY KEY CHECK (id = 1), media_id INTEGER NOT NULL DEFAULT 1, media_json TEXT, queue_json TEXT, phase TEXT NOT NULL DEFAULT 'paused', want_play INTEGER NOT NULL DEFAULT 0, position REAL NOT NULL DEFAULT 0.0, start_at INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, no_hold_until INTEGER NOT NULL DEFAULT 0, resume_on_return INTEGER, break_by INTEGER, updated_at INTEGER NOT NULL);
      CREATE TABLE timers (kind TEXT NOT NULL, key TEXT NOT NULL, due_at INTEGER NOT NULL, payload TEXT, PRIMARY KEY (kind, key));
      CREATE TABLE chat (id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL, text TEXT NOT NULL, ts INTEGER NOT NULL);
      CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT NOT NULL, emoji TEXT NOT NULL, sort_key REAL NOT NULL, created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, rev INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE items (id TEXT PRIMARY KEY, playlist_id TEXT NOT NULL, sort_key REAL NOT NULL, kind TEXT NOT NULL, url TEXT, yt_id TEXT, title TEXT NOT NULL, note TEXT, duration REAL, fp_json TEXT, added_by INTEGER NOT NULL, added_at INTEGER NOT NULL, watched_at INTEGER, resume_pos REAL DEFAULT 0.0, heart1 INTEGER NOT NULL DEFAULT 0, heart2 INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE item_subs (item_id TEXT PRIMARY KEY, name TEXT NOT NULL, data BLOB, added_by INTEGER NOT NULL);
      CREATE TABLE history (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id TEXT, kind TEXT NOT NULL, title TEXT NOT NULL, url TEXT, fp_json TEXT, started_at INTEGER NOT NULL, ended_at INTEGER, watched_sec REAL NOT NULL DEFAULT 0.0, last_pos REAL NOT NULL DEFAULT 0.0, duration REAL, rating1 INTEGER, rating2 INTEGER);
      CREATE TABLE plans (id TEXT PRIMARY KEY, title TEXT NOT NULL, starts_at INTEGER NOT NULL, item_id TEXT, note TEXT, yearly INTEGER NOT NULL DEFAULT 0, created_by INTEGER NOT NULL);
      CREATE TABLE nudges (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, ts INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE login_attempts (k TEXT PRIMARY KEY, fails INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL, locked_until INTEGER NOT NULL DEFAULT 0);
    `);

    legacySql.exec("INSERT INTO meta (k, v) VALUES ('schema_version', '1')");
    legacySql.exec("INSERT INTO meta (k, v) VALUES ('session_epoch', '3')");
    legacySql.exec(
      "INSERT INTO history (item_id, kind, title, url, started_at, ended_at, watched_sec, last_pos, duration, rating1, rating2) VALUES ('it_old', 'url', 'Legacy Film', 'https://cdn.example.com/old.mp4', 1700000000000, 1700005000000, 3200, 3200, 3200, 5, 4)"
    );

    // Run v2 initialization/migration
    initDatabase(legacySql);

    const verRow = queryOne(legacySql.exec("SELECT v FROM meta WHERE k = 'schema_version'"));
    expect(verRow?.v).toBe(String(CURRENT_SCHEMA_VERSION));

    const cols = legacySql.exec('PRAGMA table_info(history)').toArray().map((c: any) => c.name);
    expect(cols).toContain('session_key');
    expect(cols).toContain('note1');
    expect(cols).toContain('note2');

    const rows = legacySql.exec('SELECT * FROM history').toArray();
    expect(rows.length).toBe(1);
    expect(rows[0].title).toBe('Legacy Film');
    expect(rows[0].rating1).toBe(5);
    expect(rows[0].session_key).toBeNull();

    legacyDb.close();
  });

  it('prevents duplicate history rows on pause/resume, drop-recovery, and session_reset while preserving ratings & notes', () => {
    const media: MediaInfo = {
      id: 2,
      kind: 'url',
      title: 'Dune Part Two',
      url: 'https://cdn.example.com/dune2.mp4',
      duration: 6000,
      itemId: 'item_dune',
    };

    const t0 = 1_750_000_000_000;
    startWatchSession(sql, media.id, t0);

    // 1. Pause after 120s
    const histId1 = saveHistorySession(sql, media, 120, 120, false, 'segment', t0 + 120_000);
    // Partner rates & writes memory note while paused
    sql.exec('UPDATE history SET rating1 = ?, rating2 = ?, note1 = ?, note2 = ? WHERE id = ?', 5, 4, 'شاهکار بود!', 'موسیقی بی‌نظیر', histId1);

    // 2. Temporary drop & return (same loaded mediaId, no new startWatchSession), then another pause after +90s
    const histId2 = saveHistorySession(sql, media, 210, 90, false, 'segment', t0 + 250_000);
    expect(histId2).toBe(histId1);

    // 3. Offline snapshot reset triggered at position 210 -> must NOT duplicate or double-count watched_sec
    const histIdSnap = saveHistorySession(sql, media, 210, 210, false, 'snapshot', t0 + 500_000);
    expect(histIdSnap).toBe(histId1);

    // 4. Finalize on end (+150s)
    const histIdFinal = saveHistorySession(sql, media, 6000, 150, true, 'segment', t0 + 700_000);
    expect(histIdFinal).toBe(histId1);

    const rows = sql.exec('SELECT * FROM history').toArray();
    expect(rows.length).toBe(1);
    expect(rows[0].watched_sec).toBe(360); // 120 + 90 + 150
    expect(rows[0].last_pos).toBe(6000);
    expect(rows[0].ended_at).toBe(t0 + 700_000);
    expect(rows[0].rating1).toBe(5);
    expect(rows[0].rating2).toBe(4);
    expect(rows[0].note1).toBe('شاهکار بود!');
    expect(rows[0].note2).toBe('موسیقی بی‌نظیر');
  });

  it('creates a distinct history row when rewatching the same movie in a new session', () => {
    const mediaSession1: MediaInfo = {
      id: 2,
      kind: 'url',
      title: 'Interstellar',
      url: 'https://cdn.example.com/interstellar.mp4',
      duration: 5000,
    };

    const t1 = 1_750_000_000_000;
    startWatchSession(sql, mediaSession1.id, t1);
    const id1 = saveHistorySession(sql, mediaSession1, 5000, 4800, true, 'segment', t1 + 4_800_000);
    sql.exec('UPDATE history SET rating1 = 5, note1 = ? WHERE id = ?', 'دفعه اول', id1);
    clearWatchSession(sql);

    // Rewatch same movie next day (cmd.media increments mediaId -> 3)
    const mediaSession2: MediaInfo = { ...mediaSession1, id: 3 };
    const t2 = t1 + 86_400_000;
    startWatchSession(sql, mediaSession2.id, t2);
    const id2 = saveHistorySession(sql, mediaSession2, 1200, 1200, false, 'segment', t2 + 1_200_000);

    expect(id2).not.toBe(id1);
    const rows = sql.exec('SELECT * FROM history ORDER BY id ASC').toArray();
    expect(rows.length).toBe(2);
    expect(rows[0].note1).toBe('دفعه اول');
    expect(rows[0].watched_sec).toBe(4800);
    expect(rows[1].watched_sec).toBe(1200);
    expect(rows[1].ended_at).toBeNull();
  });

  it('exports and restores full room backup including history, ratings, notes, playlists, items, plans, and meta', () => {
    sql.exec("UPDATE profiles SET name = 'سارا' WHERE id = 2");
    sql.exec(
      'INSERT INTO playlists (id, name, emoji, kind, sort_key, created_by, created_at, rev) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      'pl_favs',
      'فیلم‌های خاص',
      '✨',
      'playlist',
      2000,
      1,
      1750000000,
      3
    );
    sql.exec(
      'INSERT INTO items (id, playlist_id, sort_key, kind, url, title, added_by, added_at, heart1, heart2) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1)',
      'it_1',
      'pl_favs',
      1000,
      'url',
      'https://cdn.example.com/movie.mp4',
      'Before Sunrise',
      1,
      1750000100
    );
    sql.exec(
      'INSERT INTO plans (id, title, starts_at, item_id, note, yearly, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      'plan_1',
      'شب فیلم جمعه',
      1760000000000,
      'it_1',
      'با پاپ‌کورن',
      1,
      2
    );

    const media: MediaInfo = { id: 5, kind: 'url', title: 'Before Sunrise', url: 'https://cdn.example.com/movie.mp4', itemId: 'it_1', duration: 6000 };
    startWatchSession(sql, 5, 1750001000000);
    const histId = saveHistorySession(sql, media, 6000, 5950, true, 'segment', 1750007000000);
    sql.exec('UPDATE history SET rating1 = 5, rating2 = 5, note1 = ?, note2 = ? WHERE id = ?', 'عالی', 'فراموش‌نشدنی', histId);

    const exported = exportRoomData(sql);
    expect(exported.version).toBe(5);
    expect(exported.history.length).toBe(1);
    expect(exported.history[0].rating1).toBe(5);
    expect(exported.history[0].note2).toBe('فراموش‌نشدنی');
    expect(exported.playlists.some((p: any) => p.id === 'pl_favs')).toBe(true);
    expect(exported.items.some((i: any) => i.id === 'it_1')).toBe(true);
    expect(exported.plans.some((pl: any) => pl.id === 'plan_1')).toBe(true);
    // Protected runtime meta must not leak into backup
    expect(exported.meta.some((m: any) => m.k === 'session_epoch' || m.k === 'active_watch_session')).toBe(false);

    // Import into a brand new empty DB
    const targetDb = new DatabaseSync(':memory:');
    const targetSql = createNodeSqlAdapter(targetDb);
    initDatabase(targetSql);

    const stats = importRoomData(targetSql, exported);
    expect(stats.history).toBe(1);
    expect(stats.playlists).toBeGreaterThanOrEqual(2);
    expect(stats.items).toBe(1);
    expect(stats.plans).toBe(1);

    const restoredHistory = targetSql.exec('SELECT * FROM history').toArray();
    expect(restoredHistory.length).toBe(1);
    expect(restoredHistory[0].title).toBe('Before Sunrise');
    expect(restoredHistory[0].rating1).toBe(5);
    expect(restoredHistory[0].rating2).toBe(5);
    expect(restoredHistory[0].note1).toBe('عالی');
    expect(restoredHistory[0].note2).toBe('فراموش‌نشدنی');
    expect(restoredHistory[0].watched_sec).toBe(5950);

    const restoredProfile2 = queryOne(targetSql.exec('SELECT name FROM profiles WHERE id = 2'));
    expect(restoredProfile2?.name).toBe('سارا');

    const restoredPlan = queryOne(targetSql.exec("SELECT * FROM plans WHERE id = 'plan_1'"));
    expect(restoredPlan?.item_id).toBe('it_1');
    expect(restoredPlan?.yearly).toBe(1);

    targetDb.close();
  });

  it('supports legacy v1 backup payloads and avoids duplicating history on repeated imports', () => {
    const legacyBackup = {
      version: 1,
      exportedAt: 1700000000000,
      playlists: [
        { id: 'pl_v1', name: 'لیست قدیمی', emoji: '🎞️', sort_key: 1500, created_by: 1, created_at: 1700000000 },
      ],
      items: [
        { id: 'it_v1', playlist_id: 'pl_v1', sort_key: 1000, kind: 'url', url: 'https://cdn.example.com/v1.mp4', title: 'Old Movie', added_by: 1, added_at: 1700000100 },
      ],
      history: [
        {
          id: 9,
          item_id: 'it_v1',
          kind: 'url',
          title: 'Old Movie',
          started_at: 1700001000000,
          ended_at: 1700004600000,
          watched_sec: 3600,
          last_pos: 3600,
          rating1: 4,
          rating2: 5,
        },
      ],
      plans: [
        { id: 'plan_v1', title: 'قرار قدیمی', starts_at: 1700100000000, created_by: 2 },
      ],
    };

    importRoomData(sql, legacyBackup);
    importRoomData(sql, legacyBackup); // Repeat import must remain idempotent

    const hist = sql.exec('SELECT * FROM history').toArray();
    expect(hist.length).toBe(1);
    expect(hist[0].title).toBe('Old Movie');
    expect(hist[0].rating1).toBe(4);
    expect(hist[0].rating2).toBe(5);
  });

  it('rejects invalid backup JSON structures and leaves existing data untouched atomically', () => {
    sql.exec(
      'INSERT INTO playlists (id, name, emoji, kind, sort_key, created_by, created_at, rev) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      'existing_pl',
      'لیست اصلی',
      '🎬',
      'playlist',
      1000,
      1,
      1750000000,
      1
    );

    // Unsupported version
    expect(() => importRoomData(sql, { version: 99, playlists: [] })).toThrow(BackupValidationError);

    // Broken section type
    expect(() => importRoomData(sql, { version: 2, history: 'not-an-array' })).toThrow(BackupValidationError);

    // Valid playlist + invalid item referencing missing playlist -> must NOT commit the playlist either
    expect(() =>
      importRoomData(sql, {
        version: 2,
        playlists: [
          { id: 'new_pl_should_not_commit', name: 'تست', emoji: '🎬', sort_key: 2000, created_by: 1, created_at: 1750000000 },
        ],
        items: [
          { id: 'broken_item', playlist_id: 'missing_playlist_id', sort_key: 1000, kind: 'url', title: 'Broken', added_by: 1, added_at: 1750000000 },
        ],
      })
    ).toThrow(BackupValidationError);

    const pls = sql.exec('SELECT id FROM playlists').toArray().map((p: any) => p.id);
    expect(pls).toContain('existing_pl');
    expect(pls).not.toContain('new_pl_should_not_commit');
  });
});
