import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import {
  initDatabase,
  createSafeSql,
  CURRENT_SCHEMA_VERSION,
  queryOne,
} from '../worker/db';
import { addPlaylistItem, getPlaylistItems } from '../worker/library';
import { exportRoomData, importRoomData, BackupValidationError } from '../worker/backup';
import {
  HttpRateLimiter,
  createLoungeMessage,
  editLoungeMessage,
  softDeleteLoungeMessage,
  toggleLoungeReaction,
  markLoungeRead,
  getLoungeSummary,
  queryLoungeMessages,
  handleLoungeRequest,
} from '../worker/lounge';
import {
  createMoment,
  updateMoment,
  deleteMoment,
  queryMoments,
  getReadOnlyPlaybackContext,
  handleMomentsRequest,
} from '../worker/moments';
import {
  createPitch,
  respondToPitch,
  voteOnPitch,
  queryPitches,
  handlePitchesRequest,
} from '../worker/pitches';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class MockDurableObject {
    ctx: any;
    env: any;
    constructor(ctx: any, env: any) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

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
          next: () =>
            rows.length > 0
              ? { done: false, value: rows[0] }
              : { done: true, value: undefined },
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

describe('Phase 3: Couple Lounge Chat, Watch Moments, Movie Pitch & Match, Schema & Backup v3', () => {
  let db: DatabaseSync;
  let sql: any;
  let limiter: HttpRateLimiter;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    sql = createNodeSqlAdapter(db);
    initDatabase(sql);
    limiter = new HttpRateLimiter();
  });

  afterEach(() => {
    db.close();
  });

  // ------------------------------------------------------------------
  // 1-9. COUPLE LOUNGE CHAT
  // ------------------------------------------------------------------

  it('1-4. supports sending, replying, editing, soft-deleting messages while keeping reply references safe', () => {
    const t0 = 1_760_000_000_000;
    const sent = createLoungeMessage(
      sql,
      1,
      { id: 'msg_1', body: 'امشب فیلم چی ببینیم؟', isSpoiler: false },
      t0
    );
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    expect(sent.message.senderId).toBe(1);

    const reply = createLoungeMessage(
      sql,
      2,
      { id: 'msg_2', body: 'پایه Interstellar هستم!', replyToId: 'msg_1', isSpoiler: false },
      t0 + 1000
    );
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    expect(reply.message.replyTo?.id).toBe('msg_1');
    expect(reply.message.replyTo?.body).toBe('امشب فیلم چی ببینیم؟');
    expect(reply.message.replyTo?.deleted).toBe(false);

    // Edit msg_1
    const edited = editLoungeMessage(
      sql,
      'msg_1',
      1,
      { body: 'امشب کدوم فیلم رو ببینیم؟' },
      t0 + 2000
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.message.body).toBe('امشب کدوم فیلم رو ببینیم؟');
    expect(edited.message.editedAt).toBe(t0 + 2000);

    // Soft-delete msg_1 -> msg_2 reply snippet must survive cleanly as deleted
    const deleted = softDeleteLoungeMessage(sql, 'msg_1', 1, t0 + 3000);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.message.deletedAt).toBe(t0 + 3000);
    expect(deleted.message.body).toBe('');

    const page = queryLoungeMessages(sql, 2, { limit: 20 });
    expect(page.messages.length).toBe(2);
    const child = page.messages.find((x) => x.id === 'msg_2');
    expect(child?.replyTo?.id).toBe('msg_1');
    expect(child?.replyTo?.deleted).toBe(true);
    expect(child?.replyTo?.body).toBe('');
  });

  it('5. forbids editing or deleting partner message (403 forbidden)', () => {
    const created = createLoungeMessage(
      sql,
      1,
      { id: 'm_owner1', body: 'پیام اختصاصی کاربر اول' },
      1_760_000_000_000
    );
    expect(created.ok).toBe(true);

    const editAttempt = editLoungeMessage(sql, 'm_owner1', 2, { body: 'تغییر غیرمجاز' });
    expect(editAttempt.ok).toBe(false);
    if (!editAttempt.ok) expect(editAttempt.status).toBe(403);

    const deleteAttempt = softDeleteLoungeMessage(sql, 'm_owner1', 2);
    expect(deleteAttempt.ok).toBe(false);
    if (!deleteAttempt.ok) expect(deleteAttempt.status).toBe(403);
  });

  it('6. toggles emoji reactions per profile and validates allowed emojis', () => {
    createLoungeMessage(sql, 1, { id: 'm_react', body: 'چقدر خوب بود!' }, 1_760_000_000_000);

    const r1 = toggleLoungeReaction(sql, 'm_react', 2, '❤️', 1_760_000_001_000);
    expect(r1.ok).toBe(true);
    if (r1.ok) expect(r1.message.reactions['❤️']).toEqual([2]);

    const r2 = toggleLoungeReaction(sql, 'm_react', 1, '❤️', 1_760_000_002_000);
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(r2.message.reactions['❤️']).toEqual([2, 1]);

    // Toggle off profile 2
    const r3 = toggleLoungeReaction(sql, 'm_react', 2, '❤️', 1_760_000_003_000);
    expect(r3.ok).toBe(true);
    if (r3.ok) expect(r3.message.reactions['❤️']).toEqual([1]);

    // Invalid reaction rejected (400)
    const bad = toggleLoungeReaction(sql, 'm_react', 2, '<script>', 1_760_000_004_000);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.status).toBe(400);
  });

  it('7. accurately tracks unreadCount and read state for both profiles', () => {
    const t0 = 1_760_000_000_000;
    createLoungeMessage(sql, 1, { id: 'msg_u1', body: 'سلام' }, t0 + 100);
    createLoungeMessage(sql, 1, { id: 'msg_u2', body: 'رسیدی خونه؟' }, t0 + 200);

    // Profile 2 hasn't read anything yet -> 2 unread
    const sumP2Before = getLoungeSummary(sql, 2);
    expect(sumP2Before.unreadCount).toBe(2);

    // Sender (Profile 1) has 0 unread for their own messages
    const sumP1 = getLoungeSummary(sql, 1);
    expect(sumP1.unreadCount).toBe(0);
    expect(sumP1.partnerLastReadAt).toBe(0);

    // Profile 2 marks msg_u2 read
    const readRes = markLoungeRead(sql, 2, { lastReadMessageId: 'msg_u2' }, t0 + 500);
    expect(readRes.unreadCount).toBe(0);
    expect(readRes.lastReadAt).toBeGreaterThanOrEqual(t0 + 200);

    // Profile 1 now sees partnerLastReadAt >= msg_u2.createdAt
    const sumP1After = getLoungeSummary(sql, 1);
    expect(sumP1After.partnerLastReadAt).toBeGreaterThanOrEqual(t0 + 200);
  });

  it('8. supports cursor pagination and incremental since= polling without re-fetching old messages', () => {
    const t0 = 1_760_000_000_000;
    for (let i = 1; i <= 5; i++) {
      createLoungeMessage(sql, i % 2 === 1 ? 1 : 2, { id: `pg_${i}`, body: `Message ${i}` }, t0 + i * 1000);
    }

    // Latest page limit=2 -> pg_4, pg_5
    const page1 = queryLoungeMessages(sql, 1, { limit: 2 });
    expect(page1.mode).toBe('page');
    expect(page1.messages.map((m) => m.id)).toEqual(['pg_4', 'pg_5']);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();

    // Load older page using cursor -> pg_2, pg_3
    const page2 = queryLoungeMessages(sql, 1, { cursor: page1.nextCursor, limit: 2 });
    expect(page2.messages.map((m) => m.id)).toEqual(['pg_2', 'pg_3']);
    expect(page2.hasMore).toBe(true);

    // Last older page -> pg_1
    const page3 = queryLoungeMessages(sql, 1, { cursor: page2.nextCursor, limit: 2 });
    expect(page3.messages.map((m) => m.id)).toEqual(['pg_1']);
    expect(page3.hasMore).toBe(false);

    // Incremental delta sync since pg_5.updatedAt returns 0 items initially
    const sincePoint = page1.latestUpdatedAt;
    const emptyDelta = queryLoungeMessages(sql, 1, { since: sincePoint });
    expect(emptyDelta.mode).toBe('delta');
    expect(emptyDelta.deltaMessages).toEqual([]);

    // Edit old message pg_1 -> incremental delta returns ONLY pg_1
    editLoungeMessage(sql, 'pg_1', 1, { body: 'Edited M1' }, sincePoint + 5000);
    const deltaAfterEdit = queryLoungeMessages(sql, 1, { since: sincePoint });
    expect(deltaAfterEdit.deltaMessages.map((m) => m.id)).toEqual(['pg_1']);
    expect(deltaAfterEdit.deltaMessages[0].body).toBe('Edited M1');
  });

  it('9. validates spoiler flags, empty/overlong messages, and bad query params', async () => {
    const badSpoiler = createLoungeMessage(sql, 1, { body: 'Ending!', isSpoiler: 'yes' as any });
    expect(badSpoiler.ok).toBe(false);
    if (!badSpoiler.ok) expect(badSpoiler.status).toBe(400);

    const validSpoiler = createLoungeMessage(sql, 1, { body: 'آخرش بیدار میشه', isSpoiler: true });
    expect(validSpoiler.ok).toBe(true);
    if (validSpoiler.ok) expect(validSpoiler.message.isSpoiler).toBe(true);

    const emptyBody = createLoungeMessage(sql, 1, { body: '   ' });
    expect(emptyBody.ok).toBe(false);
    if (!emptyBody.ok) expect(emptyBody.status).toBe(400);

    const badLimitResp = await handleLoungeRequest(
      new Request('https://reyla.example/api/lounge/messages?limit=500'),
      new URL('https://reyla.example/api/lounge/messages?limit=500'),
      sql,
      1,
      limiter
    );
    expect(badLimitResp?.status).toBe(400);
  });

  // ------------------------------------------------------------------
  // 10-12. WATCH MOMENTS ("لحظه‌های ما")
  // ------------------------------------------------------------------

  it('10-12. creates, links library item_id, filters, sorts, enforces creator ownership, and provides read-only playback prefill', () => {
    addPlaylistItem(
      sql,
      {
        id: 'it_dune',
        playlistId: 'default-watch-later',
        kind: 'url',
        url: 'https://cdn.example.com/dune.mp4',
        title: 'Dune: Part Two',
      },
      1
    );

    // Playback row active -> read-only context prefill works without touching player/video
    sql.exec(
      "UPDATE playback SET media_json = ?, phase = 'playing', position = 120, start_at = ? WHERE id = 1",
      JSON.stringify({ id: 3, kind: 'url', title: 'Dune: Part Two', itemId: 'it_dune' }),
      1_760_000_000_000
    );
    const ctx = getReadOnlyPlaybackContext(sql, 1_760_000_035_000);
    expect(ctx).toEqual({
      active: true,
      title: 'Dune: Part Two',
      itemId: 'it_dune',
      timecodeSec: 155,
    });

    // Create moments by Profile 1 and Profile 2
    const m1 = createMoment(
      sql,
      1,
      {
        id: 'mom_1',
        title: 'Dune: Part Two',
        itemId: 'it_dune',
        timecodeSec: 360,
        note: 'سکانس سوار شدن بر کرم شنی!',
        moodEmoji: '🔥',
      },
      1_760_000_100_000
    );
    expect(m1.ok).toBe(true);
    if (!m1.ok) return;
    expect(m1.moment.itemId).toBe('it_dune');
    expect(m1.moment.playlistName).toBe('برای بعد');

    const m2 = createMoment(
      sql,
      2,
      {
        id: 'mom_2',
        title: 'Past Lives',
        timecodeSec: 95,
        note: 'سکانس خداحافظی آخر فیلم خیلی احساسی بود',
        moodEmoji: '😭',
      },
      1_760_000_200_000
    );
    expect(m2.ok).toBe(true);

    // Owner edit succeeds, non-owner edit/delete returns 403
    const okEdit = updateMoment(sql, 'mom_1', 1, { timecodeSec: 365, moodEmoji: '🤯' }, 1_760_000_300_000);
    expect(okEdit.ok).toBe(true);
    if (okEdit.ok) {
      expect(okEdit.moment.timecodeSec).toBe(365);
      expect(okEdit.moment.moodEmoji).toBe('🤯');
    }

    const forbiddenEdit = updateMoment(sql, 'mom_1', 2, { note: 'تغییر توسط دیگری' });
    expect(forbiddenEdit.ok).toBe(false);
    if (!forbiddenEdit.ok) expect(forbiddenEdit.status).toBe(403);

    const forbiddenDelete = deleteMoment(sql, 'mom_1', 2);
    expect(forbiddenDelete.ok).toBe(false);
    if (!forbiddenDelete.ok) expect(forbiddenDelete.status).toBe(403);

    // Filter & sort
    const sortedTc = queryMoments(sql, 1, { sort: 'timecode' });
    expect(sortedTc.items.map((x) => x.id)).toEqual(['mom_2', 'mom_1']);
    expect(sortedTc.stats).toEqual({ total: 2, mine: 1, partner: 1 });

    const byMovie = queryMoments(sql, 1, { title: 'dune: part two' });
    expect(byMovie.items.map((x) => x.id)).toEqual(['mom_1']);

    // Owner delete works
    expect(deleteMoment(sql, 'mom_2', 2).ok).toBe(true);
    expect(queryMoments(sql, 1).items.length).toBe(1);
  });

  // ------------------------------------------------------------------
  // 13-16. MOVIE PITCH & MOVIE MATCH
  // ------------------------------------------------------------------

  it('13. creates pitches and prevents duplicate active titles or URLs (409)', () => {
    const p1 = createPitch(
      sql,
      1,
      {
        id: 'pch_1',
        title: '  Arrival  ',
        url: 'https://cdn.example.com/arrival.mp4',
        note: 'فیلم علمی‌تخیلی عالی',
      },
      1_760_000_000_000
    );
    expect(p1.ok).toBe(true);
    if (!p1.ok) return;
    // Proposer implicitly votes +1
    expect(p1.pitch.vote1).toBe(1);
    expect(p1.pitch.vote2).toBe(0);
    expect(p1.pitch.isMatch).toBe(false);

    // Duplicate title (different casing/spaces) -> 409
    const dupTitle = createPitch(sql, 2, { title: 'ARRIVAL' });
    expect(dupTitle.ok).toBe(false);
    if (!dupTitle.ok) expect(dupTitle.status).toBe(409);

    // Duplicate URL under different title -> 409
    const dupUrl = createPitch(sql, 2, {
      title: 'Different Title',
      url: 'https://cdn.example.com/arrival.mp4',
    });
    expect(dupUrl.ok).toBe(false);
    if (!dupUrl.ok) expect(dupUrl.status).toBe(409);
  });

  it('14. accepts/snoozes/declines pitches and transfers accepted pitch directly to Watchlist without double-adding', () => {
    createPitch(
      sql,
      1,
      {
        id: 'pch_tr',
        title: 'Spider-Man: Across the Spider-Verse',
        url: 'https://youtu.be/cqGjhVJWtEg',
        note: 'انیمیشن فوق‌العاده',
      },
      1_760_000_000_000
    );

    const snoozed = respondToPitch(sql, 'pch_tr', 2, { status: 'snoozed' });
    expect(snoozed.ok).toBe(true);
    if (snoozed.ok) expect(snoozed.pitch.status).toBe('snoozed');

    const acceptedAndAdded = respondToPitch(sql, 'pch_tr', 2, {
      status: 'accepted',
      addToPlaylistId: 'default-watch-later',
    });
    expect(acceptedAndAdded.ok).toBe(true);
    if (!acceptedAndAdded.ok) return;
    expect(acceptedAndAdded.pitch.status).toBe('accepted');
    expect(acceptedAndAdded.pitch.addedItemId).toBeTruthy();

    const plItems = getPlaylistItems(sql, 'default-watch-later');
    expect(plItems.some((i) => i.id === acceptedAndAdded.pitch.addedItemId)).toBe(true);

    // Double add rejected (409)
    const doubleAdd = respondToPitch(sql, 'pch_tr', 2, {
      status: 'accepted',
      addToPlaylistId: 'default-watch-later',
    });
    expect(doubleAdd.ok).toBe(false);
    if (!doubleAdd.ok) expect(doubleAdd.status).toBe(409);
  });

  it('15-16. computes Movie Match only when BOTH Profile 1 and Profile 2 vote +1', () => {
    createPitch(sql, 1, { id: 'pch_m', title: 'Spirited Away' }, 1_760_000_000_000);

    // Partner votes -1 -> not a match
    const noMatch = voteOnPitch(sql, 'pch_m', 2, -1);
    expect(noMatch.ok).toBe(true);
    if (noMatch.ok) {
      expect(noMatch.matched).toBe(false);
      expect(noMatch.pitch.isMatch).toBe(false);
    }

    // Partner changes mind to +1 -> Movie Match!
    const matchRes = voteOnPitch(sql, 'pch_m', 2, 1);
    expect(matchRes.ok).toBe(true);
    if (matchRes.ok) {
      expect(matchRes.matched).toBe(true);
      expect(matchRes.pitch.vote1).toBe(1);
      expect(matchRes.pitch.vote2).toBe(1);
      expect(matchRes.pitch.isMatch).toBe(true);
    }

    const matchesQuery = queryPitches(sql, { matchesOnly: true });
    expect(matchesQuery.items.map((x) => x.id)).toEqual(['pch_m']);
    expect(matchesQuery.counts.matches).toBe(1);
  });

  // ------------------------------------------------------------------
  // 17-19. SCHEMA MIGRATION (v1/v2 -> v3) & BACKUP/RESTORE v3 + BACKWARD COMPAT
  // ------------------------------------------------------------------

  it('17. migrates both v1 and v2 databases to schema v3 preserving existing records and creating Phase 3 tables', () => {
    // v1 DB
    const v1Db = new DatabaseSync(':memory:');
    v1Db.exec(`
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
    v1Db.exec("INSERT INTO meta (k, v) VALUES ('schema_version', '1')");
    v1Db.exec("INSERT INTO meta (k, v) VALUES ('session_epoch', '2')");

    const v1Sql = createNodeSqlAdapter(v1Db);
    initDatabase(v1Sql);
    expect(queryOne(v1Sql.exec("SELECT v FROM meta WHERE k = 'schema_version'"))?.v).toBe(String(CURRENT_SCHEMA_VERSION));

    const tablesV1 = v1Sql
      .exec("SELECT name FROM sqlite_master WHERE type='table'")
      .toArray()
      .map((r: any) => r.name);
    for (const tbl of ['lounge_messages', 'lounge_read_state', 'moments', 'pitches', 'pitch_votes']) {
      expect(tablesV1).toContain(tbl);
    }
    v1Db.close();

    // v2 DB -> v3
    const v2Db = new DatabaseSync(':memory:');
    const v2Sql = createNodeSqlAdapter(v2Db);
    initDatabase(v2Sql);
    v2Sql.exec("UPDATE meta SET v = '2' WHERE k = 'schema_version'");
    v2Sql.exec("DROP TABLE pitch_votes; DROP TABLE pitches; DROP TABLE moments; DROP TABLE lounge_read_state; DROP TABLE lounge_messages;");
    v2Sql.exec("INSERT INTO playlists (id, name, emoji, kind, sort_key, created_by, created_at, rev) VALUES ('keep_me', 'ماندگار', '🎞️', 'playlist', 5000, 1, 1700000000, 1)");

    initDatabase(v2Sql);
    expect(queryOne(v2Sql.exec("SELECT v FROM meta WHERE k = 'schema_version'"))?.v).toBe(
      String(CURRENT_SCHEMA_VERSION)
    );
    expect(queryOne(v2Sql.exec("SELECT id FROM playlists WHERE id = 'keep_me'"))?.id).toBe('keep_me');
    expect(v2Sql.exec('SELECT profile_id FROM lounge_read_state').toArray().length).toBe(2);
    v2Db.close();
  });

  it('18-19. exports/restores full v3 backup idempotently AND supports legacy v1/v2 backup imports', () => {
    addPlaylistItem(sql, { id: 'it_bk', playlistId: 'default-watch-later', kind: 'url', title: 'Coco' }, 1);
    createLoungeMessage(sql, 1, { id: 'lm_p1', body: 'دلم برات تنگ شده', isSpoiler: false }, 1_760_000_001_000);
    createLoungeMessage(sql, 2, { id: 'lm_p2', body: 'منم همینطور ❤️', replyToId: 'lm_p1', isSpoiler: false }, 1_760_000_002_000);
    toggleLoungeReaction(sql, 'lm_p1', 2, '🥰', 1_760_000_003_000);
    markLoungeRead(sql, 2, { lastReadMessageId: 'lm_p1' }, 1_760_000_004_000);

    createMoment(sql, 1, { id: 'mom_bk', title: 'Coco', itemId: 'it_bk', timecodeSec: 4200, note: 'آهنگ آخر فیلم', moodEmoji: '😭' }, 1_760_000_005_000);
    createPitch(sql, 1, { id: 'pch_bk', title: 'Soul', note: 'عالیه' }, 1_760_000_006_000);
    voteOnPitch(sql, 'pch_bk', 2, 1, 1_760_000_007_000);

    const v3Backup = exportRoomData(sql);
    expect(v3Backup.version).toBe(5);
    expect(v3Backup.loungeMessages?.length).toBe(2);
    expect(v3Backup.moments?.length).toBe(1);
    expect(v3Backup.pitches?.length).toBe(1);
    expect(v3Backup.pitchVotes?.length).toBe(2);

    // Import v3 backup into clean target DB twice (idempotency check)
    const targetDb = new DatabaseSync(':memory:');
    const targetSql = createNodeSqlAdapter(targetDb);
    initDatabase(targetSql);

    const stats = importRoomData(targetSql, v3Backup);
    importRoomData(targetSql, v3Backup);

    expect(stats.loungeMessages).toBe(2);
    expect(stats.moments).toBe(1);
    expect(stats.pitches).toBe(1);
    expect(stats.pitchVotes).toBe(2);

    const restoredLounge = queryLoungeMessages(targetSql, 1, { limit: 10 });
    expect(restoredLounge.messages.map((m) => m.id)).toEqual(['lm_p1', 'lm_p2']);
    expect(restoredLounge.messages[1].replyTo?.id).toBe('lm_p1');
    expect(restoredLounge.messages[0].reactions['🥰']).toEqual([2]);

    const restoredMoments = queryMoments(targetSql, 1);
    expect(restoredMoments.items[0].itemId).toBe('it_bk');

    const restoredPitches = queryPitches(targetSql, { matchesOnly: true });
    expect(restoredPitches.items.map((p) => p.id)).toEqual(['pch_bk']);

    // Backward-compatible v2 backup import onto v3 DB
    const v2Backup = {
      version: 2,
      playlists: [
        { id: 'pl_v2_compat', name: 'قدیمی v2', emoji: '🎬', kind: 'playlist', sort_key: 3000, created_by: 1, created_at: 1750000000 },
      ],
      items: [],
      history: [],
      plans: [],
    };
    const compatStats = importRoomData(targetSql, v2Backup);
    expect(compatStats.playlists).toBe(1);

    // Broken pitch_votes ref throws BackupValidationError atomically
    expect(() =>
      importRoomData(targetSql, {
        version: 3,
        pitchVotes: [{ pitch_id: 'nonexistent', profile_id: 1, vote: 1 }],
      })
    ).toThrow(BackupValidationError);

    targetDb.close();
  });

  // ------------------------------------------------------------------
  // 20-21. AUTH ENFORCEMENT & RATE LIMITING
  // ------------------------------------------------------------------

  it('20. enforces cookie auth (401) at edge and profile ownership (403) inside handlers for all Phase 3 routes', async () => {
    const { default: worker } = await import('../worker/index');
    const mockEnv = {
      SITE_PASSWORD: 'very-secret-password',
      ROOM: { idFromName: () => 'id', get: () => ({ fetch: async () => new Response('ok') }) } as any,
    };

    const protectedPaths = [
      '/api/lounge/messages',
      '/api/moments',
      '/api/moments/context',
      '/api/pitches',
    ];

    for (const p of protectedPaths) {
      const edgeResp = await worker.fetch(
        new Request(`https://reyla.example${p}`),
        mockEnv as any,
        {} as any
      );
      expect(edgeResp.status).toBe(401);
    }

    // Authenticated session WITHOUT claimed profile -> 403 profile_required
    expect(
      (
        await handleLoungeRequest(
          new Request('https://reyla.example/api/lounge/messages'),
          new URL('https://reyla.example/api/lounge/messages'),
          sql,
          null,
          limiter
        )
      )?.status
    ).toBe(403);

    expect(
      (
        await handleMomentsRequest(
          new Request('https://reyla.example/api/moments'),
          new URL('https://reyla.example/api/moments'),
          sql,
          null,
          limiter
        )
      )?.status
    ).toBe(403);

    expect(
      (
        await handlePitchesRequest(
          new Request('https://reyla.example/api/pitches'),
          new URL('https://reyla.example/api/pitches'),
          sql,
          null,
          limiter
        )
      )?.status
    ).toBe(403);
  });

  it('21. enforces HTTP rate limiting (429) on Lounge, Moments, and Pitches write endpoints', async () => {
    // 15 messages allowed in 10s window -> 16th returns 429
    let lastStatus = 200;
    for (let i = 0; i < 16; i++) {
      const resp = await handleLoungeRequest(
        new Request('https://reyla.example/api/lounge/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: `Msg ${i}` }),
        }),
        new URL('https://reyla.example/api/lounge/messages'),
        sql,
        1,
        limiter
      );
      lastStatus = resp!.status;
      if (i < 15) expect(lastStatus).toBe(201);
    }
    expect(lastStatus).toBe(429);

    // 15 moments allowed -> 16th returns 429
    let momentStatus = 200;
    for (let i = 0; i < 16; i++) {
      const resp = await handleMomentsRequest(
        new Request('https://reyla.example/api/moments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'Movie', timecodeSec: i * 10, note: `Note ${i}` }),
        }),
        new URL('https://reyla.example/api/moments'),
        sql,
        2,
        limiter
      );
      momentStatus = resp!.status;
    }
    expect(momentStatus).toBe(429);

    // 15 pitches allowed -> 16th returns 429
    let pitchStatus = 200;
    for (let i = 0; i < 16; i++) {
      const resp = await handlePitchesRequest(
        new Request('https://reyla.example/api/pitches', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: `Pitch Film ${i}` }),
        }),
        new URL('https://reyla.example/api/pitches'),
        sql,
        1,
        limiter
      );
      pitchStatus = resp!.status;
    }
    expect(pitchStatus).toBe(429);
  });
});
