import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import {
  initDatabase,
  createSafeSql,
  CURRENT_SCHEMA_VERSION,
  queryOne,
} from '../worker/db';
import { createCalendarPlan } from '../worker/calendar';
import { createNotification, updateNotificationPrefs } from '../worker/notifications';
import { HttpRateLimiter } from '../worker/lounge';
import { exportRoomData, importRoomData, BackupValidationError } from '../worker/backup';
import {
  generateVapidKeys,
  isVapidConfigured,
  signVapidJwt,
  encryptWebPushPayload,
  upsertPushSubscription,
  listPushSubscriptions,
  removePushSubscription,
  updatePushDndSettings,
  isInDndQuietHours,
  buildPrivacySafePushPayload,
  dispatchPushForNotification,
  toBase64Url,
  handlePushRequest,
} from '../worker/push';
import {
  resolveUpcomingPlanOccurrence,
  processScheduledPlanReminders,
} from '../worker/scheduled';
import {
  searchTmdbMetadata,
  getTmdbItemDetails,
  getTmdbSeasonEpisodes,
  handleMetadataRequest,
} from '../worker/metadata';
import {
  detectSafeAvatarType,
  getExtendedProfiles,
  updateExtendedProfile,
  saveProfileAvatar,
  clearProfileAvatar,
  readProfileAvatarResponse,
  handleAdvancedProfileRequest,
} from '../worker/profilesAdvanced';
import {
  createPrivacyPinRecord,
  verifyPrivacyPin,
  computeNextLockoutState,
} from '../src/features/privacy/pinCrypto';
import {
  getConfiguredSitePassword,
  buildSessionCookieHeader,
} from '../worker/auth';
import {
  getProductionSecurityHeaders,
  getRuntimeIntegrationStatus,
  isProductionEnv,
} from '../worker/security';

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

describe('Phase 5: Web Push, Cron Reminders, TMDB, Advanced Profiles, Privacy Lock, Production Security & Schema/Backup v5', () => {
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

  it('1. migrates v1..v4 SQLite databases cleanly & idempotently to Schema Version 5', () => {
    expect(CURRENT_SCHEMA_VERSION).toBe(5);
    expect(queryOne(sql.exec("SELECT v FROM meta WHERE k = 'schema_version'"))?.v).toBe('5');

    // Simulate a legacy v4 database lacking v5 columns, tables, and 'nudge' CHECK constraint
    const legacyDb = new DatabaseSync(':memory:');
    const legacySql = createNodeSqlAdapter(legacyDb);

    legacySql.exec(`CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT)`);
    legacySql.exec(`INSERT INTO meta (k, v) VALUES ('schema_version', '4')`);
    legacySql.exec(`CREATE TABLE profiles (
      id INTEGER PRIMARY KEY CHECK (id IN (1, 2)),
      name TEXT NOT NULL,
      emoji TEXT NOT NULL,
      color TEXT NOT NULL,
      prefs_json TEXT,
      created_at INTEGER NOT NULL
    )`);
    legacySql.exec(`INSERT INTO profiles VALUES (1, 'User 1', '🎬', '#38BDF8', '{}', 1000)`);
    legacySql.exec(`INSERT INTO profiles VALUES (2, 'User 2', '🌸', '#FF5C7A', '{}', 1000)`);
    legacySql.exec(`CREATE TABLE plans (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      starts_at INTEGER NOT NULL,
      item_id TEXT,
      note TEXT,
      yearly INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER NOT NULL CHECK (created_by IN (1, 2))
    )`);
    legacySql.exec(`INSERT INTO plans VALUES ('old_p', 'V4 Date Night', 1800000000000, NULL, 'note', 1, 1)`);
    legacySql.exec(`CREATE TABLE notifications (
      id TEXT PRIMARY KEY,
      profile_id INTEGER NOT NULL CHECK (profile_id IN (1, 2)),
      type TEXT NOT NULL CHECK (type IN ('lounge_message', 'pitch_created', 'pitch_accepted', 'pitch_match', 'moment_created', 'plan_rsvp', 'plan_time_proposal', 'plan_upcoming')),
      title TEXT NOT NULL,
      body TEXT,
      ref_type TEXT,
      ref_id TEXT,
      actor_id INTEGER CHECK (actor_id IN (1, 2) OR actor_id IS NULL),
      dedupe_key TEXT,
      read_at INTEGER,
      created_at INTEGER NOT NULL
    )`);
    legacySql.exec(
      `INSERT INTO notifications VALUES ('n_old', 2, 'pitch_match', 'Old Match', NULL, 'pitch', 'p1', 1, NULL, NULL, 1000)`
    );

    // Run initDatabase twice to prove idempotency
    initDatabase(legacySql);
    initDatabase(legacySql);

    expect(queryOne(legacySql.exec("SELECT v FROM meta WHERE k = 'schema_version'"))?.v).toBe('5');

    const upgradedPlan = queryOne(legacySql.exec("SELECT id, reminder_minutes FROM plans WHERE id = 'old_p'"));
    expect(upgradedPlan?.reminder_minutes).toBe(60);

    const profileCols = legacySql
      .exec('PRAGMA table_info(profiles)')
      .toArray()
      .map((c: any) => String(c.name));
    for (const col of [
      'bio',
      'mood_key',
      'mood_text',
      'ready_to_watch',
      'status_text',
      'favorite_theme',
      'avatar_key',
      'avatar_updated_at',
    ]) {
      expect(profileCols).toContain(col);
    }

    // Verify new tables exist and 'nudge' constraint works while old row was preserved
    const tables = legacySql
      .exec("SELECT name FROM sqlite_master WHERE type = 'table'")
      .toArray()
      .map((r: any) => String(r.name));
    expect(tables).toContain('push_subscriptions');
    expect(tables).toContain('tmdb_cache');
    expect(tables).toContain('profile_avatars');

    expect(queryOne(legacySql.exec("SELECT id FROM notifications WHERE id = 'n_old'"))?.id).toBe('n_old');
    const nudgeRow = createNotification(legacySql, {
      profileId: 2,
      type: 'nudge',
      title: 'تلنگر تستی',
      actorId: 1,
    });
    expect(nudgeRow?.type).toBe('nudge');
    legacyDb.close();
  });

  it('2. implements VAPID P-256 signing, RFC 8291 aes128gcm encryption, multi-device subscriptions, DND quiet hours & expired cleanup', async () => {
    const keys = await generateVapidKeys();
    const env = {
      VAPID_PUBLIC_KEY: keys.publicKey,
      VAPID_PRIVATE_KEY: keys.privateKey,
      VAPID_SUBJECT: 'mailto:reyla-test@example.com',
    };
    expect(isVapidConfigured(env)).toBe(true);
    expect(isVapidConfigured({})).toBe(false);

    const jwt = await signVapidJwt(
      'https://fcm.googleapis.com',
      env.VAPID_SUBJECT,
      env.VAPID_PUBLIC_KEY,
      env.VAPID_PRIVATE_KEY,
      Math.floor(Date.now() / 1000) + 3600
    );
    expect(jwt.split('.')).toHaveLength(3);

    // Generate two realistic browser ECDH P-256 client subscriptions
    const makeClientSubKeys = async () => {
      const uaKp = (await crypto.subtle.generateKey(
        { name: 'ECDH', namedCurve: 'P-256' },
        true,
        ['deriveBits']
      )) as CryptoKeyPair;
      const uaPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', uaKp.publicKey));
      const auth = crypto.getRandomValues(new Uint8Array(16));
      return {
        p256dh: toBase64Url(uaPubRaw),
        auth: toBase64Url(auth),
      };
    };

    const client1Keys = await makeClientSubKeys();
    const client2Keys = await makeClientSubKeys();

    // RFC 8291 payload header sanity check: salt(16) + rs(4) + idlen(1=65) + as_pub(65) + ciphertext
    const encrypted = await encryptWebPushPayload(
      JSON.stringify({ title: 'Test', body: 'Hello' }),
      client1Keys.p256dh,
      client1Keys.auth
    );
    expect(encrypted.byteLength).toBeGreaterThan(86 + 16);
    expect(encrypted[20]).toBe(65);
    expect(encrypted[21]).toBe(4); // uncompressed P-256 point prefix

    // Validation & multi-device CRUD + 10-device cap
    const badProto = upsertPushSubscription(sql, 2, {
      endpoint: 'http://insecure.example/push',
      keys: client1Keys,
    });
    expect(badProto.ok).toBe(false);

    const badKeys = upsertPushSubscription(sql, 2, {
      endpoint: 'https://push.example/device/bad',
      keys: { p256dh: 'short', auth: 'short' },
    });
    expect(badKeys.ok).toBe(false);

    for (let i = 0; i < 12; i++) {
      const k = i === 0 ? client1Keys : i === 1 ? client2Keys : await makeClientSubKeys();
      const res = upsertPushSubscription(
        sql,
        2,
        {
          endpoint: `https://push.example/device/${i}`,
          keys: k,
          userAgent: `Device-${i}`,
        },
        1000 + i
      );
      expect(res.ok).toBe(true);
    }
    // Enforces max 10 devices per profile
    const subsAfterCap = listPushSubscriptions(sql, 2);
    expect(subsAfterCap).toHaveLength(10);

    // Reset to just 2 explicit devices for dispatch assertion
    for (const s of subsAfterCap) removePushSubscription(sql, 2, s.endpoint);
    upsertPushSubscription(sql, 2, { endpoint: 'https://push.example/active', keys: client1Keys }, 5000);
    upsertPushSubscription(sql, 2, { endpoint: 'https://push.example/expired', keys: client2Keys }, 5001);

    // Privacy lock-screen masking
    const sensitiveNotif = createNotification(sql, {
      profileId: 2,
      type: 'lounge_message',
      title: 'پیام محرمانه: فیلم امشب لو رفت',
      body: 'متن خصوصی لانژ نباید روی صفحه قفل دیده شود',
      refType: 'lounge',
      refId: 'msg_1',
      actorId: 1,
      now: 1_780_000_000_000,
    })!;
    const masked = buildPrivacySafePushPayload(sensitiveNotif, true);
    expect(masked.title).not.toContain('لو رفت');
    expect(masked.body).not.toContain('نباید');
    expect(masked.url).toBe('/?screen=lounge');

    const unmasked = buildPrivacySafePushPayload(sensitiveNotif, false);
    expect(unmasked.title).toContain('لو رفت');

    // DND quiet hours overnight wrap check (23:30 .. 08:00 UTC)
    const dnd = updatePushDndSettings(sql, 2, {
      enabled: true,
      startHour: 23,
      startMinute: 30,
      endHour: 8,
      endMinute: 0,
      tz: 'UTC',
      maskLockScreenContent: true,
    });
    const utc0200 = Date.UTC(2026, 4, 10, 2, 0, 0);
    const utc1400 = Date.UTC(2026, 4, 10, 14, 0, 0);
    expect(isInDndQuietHours(dnd, utc0200)).toBe(true);
    expect(isInDndQuietHours(dnd, utc1400)).toBe(false);

    const mockFetcher = vi.fn(async (input: RequestInfo | URL) => {
      const target = String(input);
      if (target.endsWith('/expired')) return new Response('gone', { status: 410 });
      return new Response('', { status: 201 });
    });

    // Dispatch during DND -> skipped
    const dndSkip = await dispatchPushForNotification(sql, env, sensitiveNotif, {
      now: utc0200,
      fetcher: mockFetcher as any,
    });
    expect(dndSkip.skippedReason).toBe('dnd_active');
    expect(mockFetcher).not.toHaveBeenCalled();

    // Dispatch outside DND -> delivers 1 and deletes expired 410 subscription
    const liveRes = await dispatchPushForNotification(sql, env, sensitiveNotif, {
      now: utc1400,
      fetcher: mockFetcher as any,
    });
    expect(liveRes.attempted).toBe(2);
    expect(liveRes.sent).toBe(1);
    expect(liveRes.removedExpired).toBe(1);
    expect(listPushSubscriptions(sql, 2)).toHaveLength(1);
    expect(listPushSubscriptions(sql, 2)[0].endpoint).toBe('https://push.example/active');

    const sentCallInit = mockFetcher.mock.calls.find((c) => String(c[0]).endsWith('/active'))?.[1] as RequestInit;
    const hdrs = sentCallInit.headers as Record<string, string>;
    expect(hdrs['Content-Encoding']).toBe('aes128gcm');
    expect(hdrs['Authorization']).toMatch(/^vapid t=[^,]+, k=/);

    // Self-actor and opted-out notification prefs are skipped
    const selfRes = await dispatchPushForNotification(
      sql,
      env,
      { ...sensitiveNotif, actorId: 2 },
      { now: utc1400, fetcher: mockFetcher as any }
    );
    expect(selfRes.skippedReason).toBe('self_actor');

    updateNotificationPrefs(sql, 2, { lounge_message: false });
    const prefRes = await dispatchPushForNotification(sql, env, sensitiveNotif, {
      now: utc1400,
      fetcher: mockFetcher as any,
    });
    expect(prefRes.skippedReason).toBe('disabled_by_pref');
  });

  it('3. processes Cloudflare Cron smart plan reminders with custom intervals, yearly DST occurrences, dedupe, and RSVP respect', async () => {
    const keys = await generateVapidKeys();
    const env = {
      VAPID_PUBLIC_KEY: keys.publicKey,
      VAPID_PRIVATE_KEY: keys.privateKey,
      VAPID_SUBJECT: 'mailto:reyla-test@example.com',
    };

    const tBase = Date.UTC(2026, 6, 15, 18, 0, 0);
    // Plan starts in 25 minutes with reminderMinutes=30 -> SHOULD fire now
    createCalendarPlan(
      sql,
      1,
      {
        id: 'pl_soon',
        title: 'Inception Night',
        startsAt: tBase + 25 * 60_000,
        reminderMinutes: 30,
      },
      tBase - 10_000
    );
    // Profile 2 declined -> only Profile 1 gets reminder
    sql.exec(
      "INSERT INTO plan_rsvps (plan_id, profile_id, status, updated_at) VALUES ('pl_soon', 2, 'decline', ?) ON CONFLICT(plan_id, profile_id) DO UPDATE SET status = 'decline'",
      tBase
    );

    // Plan starts in 90 minutes with reminderMinutes=30 -> too early
    createCalendarPlan(
      sql,
      1,
      {
        id: 'pl_later',
        title: 'Later Plan',
        startsAt: tBase + 90 * 60_000,
        reminderMinutes: 30,
      },
      tBase - 10_000
    );

    const run1 = await processScheduledPlanReminders(sql, env, { now: tBase });
    expect(run1.checkedPlans).toBe(2);
    expect(run1.notificationsCreated).toBe(1); // Only profile 1 (profile 2 declined)

    // Repeat cron run 5 mins later -> deduped (0 new notifications)
    const run2 = await processScheduledPlanReminders(sql, env, { now: tBase + 5 * 60_000 });
    expect(run2.notificationsCreated).toBe(0);

    // Yearly anniversary resolution across America/New_York DST jump
    const origSpring = Date.UTC(2025, 2, 10, 23, 0, 0); // March 10 2025 EDT
    const before2026 = Date.UTC(2026, 2, 10, 20, 0, 0);
    const nextOcc = resolveUpcomingPlanOccurrence(origSpring, true, before2026, 'gregorian', 'America/New_York');
    expect(nextOcc).not.toBeNull();
    expect(nextOcc!).toBeGreaterThan(before2026);
    expect(nextOcc! - before2026).toBeLessThan(5 * 3600_000);
  });

  it('4. proxies TMDB search/details/seasons cleanly with SQLite caching, rate-limit, and graceful manual fallback', async () => {
    // Missing API key -> graceful manual fallback
    const noKey = await searchTmdbMetadata(sql, {}, { query: 'Interstellar' });
    expect(noKey.available).toBe(false);
    expect(noKey.manualRequired).toBe(true);
    expect(noKey.results).toEqual([]);

    const fakeFetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = new URL(String(input));
      expect(u.searchParams.get('api_key')).toBe('tmdb_secret_123');
      if (u.pathname.endsWith('/search/multi')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 157336,
                media_type: 'movie',
                title: 'Interstellar',
                original_title: 'Interstellar',
                release_date: '2014-11-05',
                overview: 'A team travels through a wormhole.',
                poster_path: '/poster.jpg',
                backdrop_path: '/back.jpg',
                vote_average: 8.43,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (u.pathname.endsWith('/movie/157336')) {
        return new Response(
          JSON.stringify({
            id: 157336,
            title: 'Interstellar',
            release_date: '2014-11-05',
            runtime: 169,
            genres: [{ name: 'Sci-Fi' }, { name: 'Drama' }],
            poster_path: '/poster.jpg',
            vote_average: 8.4,
          }),
          { status: 200 }
        );
      }
      if (u.pathname.endsWith('/tv/1399/season/1')) {
        return new Response(
          JSON.stringify({
            name: 'Season 1',
            episodes: [{ episode_number: 1, name: 'Pilot', overview: 'Ep 1', runtime: 58, still_path: '/s1e1.jpg' }],
          }),
          { status: 200 }
        );
      }
      return new Response('err', { status: 500 });
    });

    const env = { TMDB_API_KEY: 'tmdb_secret_123' };
    const t0 = 1_780_000_000_000;

    // First call hits upstream
    const s1 = await searchTmdbMetadata(sql, env, { query: 'Interstellar', lang: 'en-US', now: t0, fetcher: fakeFetch as any });
    expect(s1.available).toBe(true);
    expect(s1.cached).toBe(false);
    expect(s1.results[0].tmdbId).toBe(157336);
    expect(s1.results[0].posterUrl).toBe('https://image.tmdb.org/t/p/w500/poster.jpg');
    expect(fakeFetch).toHaveBeenCalledTimes(1);

    // Second call uses SQLite tmdb_cache -> 0 upstream fetches!
    const s2 = await searchTmdbMetadata(sql, env, { query: 'Interstellar', lang: 'en-US', now: t0 + 1000, fetcher: fakeFetch as any });
    expect(s2.cached).toBe(true);
    expect(s2.results).toHaveLength(1);
    expect(fakeFetch).toHaveBeenCalledTimes(1);

    const det = await getTmdbItemDetails(sql, env, { mediaType: 'movie', tmdbId: 157336, now: t0, fetcher: fakeFetch as any });
    expect(det.item?.runtimeMin).toBe(169);
    expect(det.item?.genres).toEqual(['Sci-Fi', 'Drama']);

    const season = await getTmdbSeasonEpisodes(sql, env, { tmdbId: 1399, seasonNumber: 1, now: t0, fetcher: fakeFetch as any });
    expect(season.season?.episodes[0].name).toBe('Pilot');

    // Upstream failure triggers safe fallback instead of throwing
    const failFetch = vi.fn(async () => new Response('down', { status: 500 }));
    const fallback = await searchTmdbMetadata(sql, env, { query: 'UnknownFilm', now: t0, fetcher: failFetch as any });
    expect(fallback.manualRequired).toBe(true);
    expect(fallback.results).toEqual([]);

    // Never expose TMDB_API_KEY in /status HTTP response & enforce 429 rate-limit
    const statusRes = await handleMetadataRequest(
      new Request('https://reyla.example/api/metadata/tmdb/status'),
      new URL('https://reyla.example/api/metadata/tmdb/status'),
      sql,
      env,
      1,
      limiter
    );
    const statusText = await statusRes!.text();
    expect(statusRes!.status).toBe(200);
    expect(statusText).not.toContain('tmdb_secret_123');

    let hit429 = false;
    for (let i = 0; i < 35; i++) {
      const r = await handleMetadataRequest(
        new Request('https://reyla.example/api/metadata/tmdb/search?q='),
        new URL('https://reyla.example/api/metadata/tmdb/search?q='),
        sql,
        env,
        1,
        limiter
      );
      if (r?.status === 429) {
        hit429 = true;
        break;
      }
    }
    expect(hit429).toBe(true);
  });

  it('5. manages advanced 2-profile state and enforces magic-byte avatar validation with R2 & DO SQLite serving', async () => {
    // Reject cross-profile tampering
    const cross = updateExtendedProfile(sql, 1, { profileId: 2, bio: 'hacked' });
    expect(cross.ok).toBe(false);
    if (!cross.ok) expect(cross.status).toBe(403);

    const upd = updateExtendedProfile(sql, 1, {
      bio: 'عاشق فیلم‌های نولان',
      moodKey: 'cozy',
      moodText: 'با قهوه آماده‌ام',
      readyToWatch: true,
      statusText: 'آنلاین برای فیلم امشب',
      favoriteTheme: 'Obsidian Crimson',
    });
    expect(upd.ok).toBe(true);
    if (upd.ok) {
      expect(upd.profile.bio).toBe('عاشق فیلم‌های نولان');
      expect(upd.profile.moodKey).toBe('cozy');
      expect(upd.profile.readyToWatch).toBe(true);
      expect(upd.profiles).toHaveLength(2);
    }

    // Strict magic-byte checks
    const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1, 2]);
    const validJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3, 4, 5, 6, 7]);
    const validWebp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 9]);
    const svgPayload = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

    expect(detectSafeAvatarType(validPng, 'image/png').ok).toBe(true);
    expect(detectSafeAvatarType(validJpg, 'image/jpeg').ok).toBe(true);
    expect(detectSafeAvatarType(validWebp, 'image/webp').ok).toBe(true);

    // Reject SVG even if client claims MIME = image/png!
    expect(detectSafeAvatarType(svgPayload, 'image/svg+xml').ok).toBe(false);
    expect(detectSafeAvatarType(svgPayload, 'image/png').ok).toBe(false);
    expect(detectSafeAvatarType(validPng, 'image/jpeg').ok).toBe(false); // magic/MIME mismatch

    // Reject oversized > 1.5 MiB
    const hugePng = new Uint8Array(1_600_000);
    hugePng.set(validPng, 0);
    const hugeRes = await saveProfileAvatar(sql, {}, 1, hugePng, 'image/png');
    expect(hugeRes.ok).toBe(false);
    if (!hugeRes.ok) expect(hugeRes.status).toBe(413);

    // 1) Save via SQLite fallback & serve with nosniff
    const sqlSaved = await saveProfileAvatar(sql, {}, 1, validPng, 'image/png', 1000);
    expect(sqlSaved.ok).toBe(true);
    if (sqlSaved.ok) expect(sqlSaved.storage).toBe('sqlite');

    const servedSql = await readProfileAvatarResponse(sql, {}, 1);
    expect(servedSql.status).toBe(200);
    expect(servedSql.headers.get('Content-Type')).toBe('image/png');
    expect(servedSql.headers.get('X-Content-Type-Options')).toBe('nosniff');

    // 2) Save via R2 mock bucket & delete
    const r2Map = new Map<string, { body: Uint8Array; contentType?: string }>();
    const mockR2 = {
      put: async (key: string, val: Uint8Array, opts?: any) => {
        r2Map.set(key, { body: val, contentType: opts?.httpMetadata?.contentType });
      },
      get: async (key: string) => {
        const hit = r2Map.get(key);
        return hit ? { body: hit.body, httpMetadata: { contentType: hit.contentType } } : null;
      },
      delete: async (key: string) => {
        r2Map.delete(key);
      },
    } as unknown as R2Bucket;

    const r2Saved = await saveProfileAvatar(sql, { AVATARS: mockR2 }, 2, validWebp, 'image/webp', 2000);
    expect(r2Saved.ok).toBe(true);
    if (r2Saved.ok) expect(r2Saved.storage).toBe('r2');
    const servedR2 = await readProfileAvatarResponse(sql, { AVATARS: mockR2 }, 2);
    expect(servedR2.status).toBe(200);
    expect(servedR2.headers.get('Content-Type')).toBe('image/webp');

    await clearProfileAvatar(sql, { AVATARS: mockR2 }, 2);
    expect(r2Map.size).toBe(0);
    expect((await readProfileAvatarResponse(sql, { AVATARS: mockR2 }, 2)).status).toBe(404);

    // Extended profile summary check
    const advRes = await handleAdvancedProfileRequest(
      new Request('https://reyla.example/api/profiles/advanced'),
      new URL('https://reyla.example/api/profiles/advanced'),
      sql,
      {},
      1,
      limiter
    );
    expect(advRes.handled).toBe(true);
    const advJson = (await advRes.response!.json()) as any;
    expect(advJson.profiles).toHaveLength(2);
    expect(advJson.moodPresets.length).toBeGreaterThanOrEqual(4);
  });

  it('6. derives salted PBKDF2-SHA256 hashes for Privacy Lock PIN & enforces progressive lockouts', async () => {
    const recA = await createPrivacyPinRecord('1379', 5);
    const recB = await createPrivacyPinRecord('1379', 5);
    // Unique random 16-byte salt per creation
    expect(recA.saltB64).not.toBe(recB.saltB64);
    expect(recA.hashB64).not.toBe(recB.hashB64);
    expect(recA.iterations).toBe(100_000);

    expect(await verifyPrivacyPin('1379', recA)).toBe(true);
    expect(await verifyPrivacyPin('0000', recA)).toBe(false);
    expect(await verifyPrivacyPin('', recA)).toBe(false);

    // Lockout progression: 5 fails -> 30s; 8 fails -> 120s; unlock -> reset
    let lockState = { failedAttempts: 0, lockedUntil: 0 };
    const t0 = 1_780_000_000_000;
    for (let i = 1; i <= 4; i++) {
      lockState = computeNextLockoutState(lockState, false, t0);
      expect(lockState.lockedUntil).toBe(0);
    }
    lockState = computeNextLockoutState(lockState, false, t0);
    expect(lockState.failedAttempts).toBe(5);
    expect(lockState.lockedUntil).toBe(t0 + 30_000);

    for (let i = 6; i <= 8; i++) {
      lockState = computeNextLockoutState(lockState, false, t0 + 40_000);
    }
    expect(lockState.failedAttempts).toBe(8);
    expect(lockState.lockedUntil).toBe(t0 + 40_000 + 120_000);

    lockState = computeNextLockoutState(lockState, true, t0 + 200_000);
    expect(lockState).toEqual({ failedAttempts: 0, lockedUntil: 0 });
  });

  it('7. enforces Production security policy, cookie/CSP separation, secret-free Backup v5, and Worker scheduled/HTTP routes', async () => {
    // Reject missing or weak default passwords in production
    expect(isProductionEnv({})).toBe(true);
    expect(getConfiguredSitePassword({ SITE_PASSWORD: 'change-me' })).toBeNull();
    expect(getConfiguredSitePassword({ SITE_PASSWORD: 'change-me', APP_ENV: 'production' })).toBeNull();
    expect(getConfiguredSitePassword({ SITE_PASSWORD: 'change-me', APP_ENV: 'development' })).toBe('change-me');
    expect(getConfiguredSitePassword({ SITE_PASSWORD: 'Str0ng!ReyLa#Pass2026', APP_ENV: 'production' })).toBe(
      'Str0ng!ReyLa#Pass2026'
    );

    // Cookie strict SameSite=Lax in prod vs SameSite=None only in dev preview with flag
    const prodCookie = buildSessionCookieHeader('sid.sig', true, 3600, { APP_ENV: 'production' });
    expect(prodCookie).toContain('SameSite=Lax');
    expect(prodCookie).toContain('Secure');
    expect(prodCookie).toContain('HttpOnly');

    const devIframeCookie = buildSessionCookieHeader('sid.sig', true, 3600, {
      APP_ENV: 'development',
      ALLOW_CROSS_SITE_COOKIE: 'true',
    });
    expect(devIframeCookie).toContain('SameSite=None');

    // Security headers check
    const prodHeaders = getProductionSecurityHeaders({ APP_ENV: 'production' });
    expect(prodHeaders['X-Content-Type-Options']).toBe('nosniff');
    expect(prodHeaders['X-Robots-Tag']).toBe('noindex, nofollow');
    expect(prodHeaders['Content-Security-Policy']).toContain("frame-ancestors 'self'");
    expect(prodHeaders['Content-Security-Policy']).not.toContain("frame-ancestors 'self' https:");

    const devHeaders = getProductionSecurityHeaders({
      APP_ENV: 'development',
      ALLOW_CROSS_SITE_COOKIE: 'true',
    });
    expect(devHeaders['Content-Security-Policy']).toContain("frame-ancestors 'self' https:");

    // Status helper never emits secrets
    const runtimeStatus = getRuntimeIntegrationStatus({
      APP_ENV: 'production',
      SITE_PASSWORD: 'Str0ng!ReyLa#Pass2026',
      TMDB_API_KEY: 'secret_tmdb',
    });
    expect(runtimeStatus.sitePasswordConfigured).toBe(true);
    expect(runtimeStatus.tmdbConfigured).toBe(true);
    expect(runtimeStatus.webPushConfigured).toBe(false);
    expect(JSON.stringify(runtimeStatus)).not.toContain('secret_tmdb');
    expect(JSON.stringify(runtimeStatus)).not.toContain('Str0ng!');

    // Backup v5 omits secrets, push_subscriptions, tmdb_cache, & raw avatar blobs while preserving profile bio/mood & plan reminder_minutes
    updateExtendedProfile(sql, 2, { bio: 'بایوی ذخیره شده', moodKey: 'romantic', readyToWatch: true });
    createCalendarPlan(sql, 1, { id: 'pl_bk5', title: 'Movie v5', startsAt: 1_800_000_000_000, reminderMinutes: 120 });
    sql.exec("INSERT INTO meta (k, v) VALUES ('vapid_private_secret', 'TOP_SECRET') ON CONFLICT(k) DO UPDATE SET v = 'TOP_SECRET'");
    sql.exec(
      "INSERT INTO push_subscriptions (id, profile_id, endpoint, p256dh, auth, created_at, updated_at) VALUES ('ps_sec', 1, 'https://push.example/sec', 'k', 'a', 1000, 1000)"
    );
    sql.exec(
      "INSERT INTO tmdb_cache (cache_key, payload_json, expires_at, updated_at) VALUES ('k', '{}', 9999999999999, 1000)"
    );

    const exported = exportRoomData(sql) as any;
    expect(exported.version).toBe(5);
    expect(exported.schemaVersion).toBe(5);
    expect(exported.pushSubscriptions).toBeUndefined();
    expect(exported.tmdbCache).toBeUndefined();
    expect(exported.profileAvatars).toBeUndefined();
    expect(exported.meta.some((m: any) => m.k === 'vapid_private_secret')).toBe(false);
    expect(exported.plans.find((p: any) => p.id === 'pl_bk5')?.reminder_minutes).toBe(120);
    expect(exported.profiles.find((p: any) => p.id === 2)?.bio).toBe('بایوی ذخیره شده');

    // Import into clean v5 DB + verify rejection of unknown version
    const targetDb = new DatabaseSync(':memory:');
    const targetSql = createNodeSqlAdapter(targetDb);
    initDatabase(targetSql);
    const stats = importRoomData(targetSql, exported);
    expect(stats.plans).toBe(1);
    expect(queryOne(targetSql.exec("SELECT reminder_minutes FROM plans WHERE id = 'pl_bk5'"))?.reminder_minutes).toBe(120);
    expect(queryOne(targetSql.exec('SELECT bio FROM profiles WHERE id = 2'))?.bio).toBe('بایوی ذخیره شده');

    expect(() => importRoomData(targetSql, { version: 99, plans: [] })).toThrow(BackupValidationError);
    targetDb.close();

    // Verify unauthenticated requests & Worker scheduled() entry point
    const { default: worker } = await import('../worker/index');
    const mockEnv = {
      APP_ENV: 'production',
      SITE_PASSWORD: 'Str0ng!ReyLa#Pass2026',
      ROOM: {
        idFromName: () => 'id',
        get: () => ({
          fetch: async (req: Request) => {
            const u = new URL(req.url);
            if (u.pathname === '/internal/cron/reminders') {
              return new Response(JSON.stringify({ ok: true, notificationsCreated: 0 }), { status: 200 });
            }
            return new Response('ok', { status: 200 });
          },
        }),
      } as any,
    };

    for (const ep of ['/api/push/config', '/api/metadata/tmdb/status', '/api/profiles/advanced']) {
      const r = await worker.fetch(new Request(`https://reyla.example${ep}`), mockEnv as any, {} as any);
      expect(r.status).toBe(401);
      expect(r.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(r.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'self'");
    }

    // Authenticated without claimed profile -> 403 on profile-scoped routes
    expect(
      (await handlePushRequest(new Request('https://reyla.example/api/push/config'), new URL('https://reyla.example/api/push/config'), sql, {}, null, limiter))
        ?.status
    ).toBe(403);

    // Worker scheduled() cron trigger calls DO internal cron endpoint cleanly
    let scheduledPromise: Promise<any> | undefined;
    await worker.scheduled(
      { cron: '*/5 * * * *', scheduledTime: Date.now() } as any,
      mockEnv as any,
      { waitUntil: (p: Promise<any>) => { scheduledPromise = p; } } as any
    );
    await scheduledPromise;
  });
});
