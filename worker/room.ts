/**
 * ReyLa Durable Object: Room
 * Extends DurableObject from "cloudflare:workers".
 * Owns all state, auth, SQLite storage, WebSocket hibernation, and alarms.
 */

import { DurableObject } from 'cloudflare:workers';
import { LIMITS } from '../shared/limits';
import {
  type ClientMessage,
  type ServerMessage,
  type RoomSettings,
  type PlaybackState,
  type MediaInfo,
  type QueueInfo,
  type Profile,
  type SeatState,
  isClientMessage,
} from '../shared/protocol';
import type { Env } from './env';
import {
  getConfiguredSitePassword,
  timingSafeCompare,
  sha256Hex,
  signSessionCookie,
  verifySessionCookie,
  buildSessionCookieHeader,
  buildClearCookieHeader,
  getSessionCookieFromHeaders,
  checkThrottle,
  updateThrottleOnFailure,
  hashSitePassword,
  verifySitePasswordHash,
  generateRandomHexSecret,
} from './auth';
import { initDatabase, DEFAULT_ROOM_SETTINGS, createSafeSql, queryOne } from './db';
import { startWatchSession, clearWatchSession, saveHistorySession } from './history';
import { exportRoomData, importRoomData, BackupValidationError } from './backup';
import { TimerManager } from './timers';
import { ConnectionRateLimiter, appendChatMessage, getRecentChat, clearAllChat } from './chat';
import {
  getSeatsState,
  getProfiles,
  handleSeatConnect,
  handleSeatDisconnect,
} from './presence';
import {
  getPlaylistsMeta,
  getPlaylistItems,
  addPlaylistItem,
  bulkAddPlaylistItems,
  updatePlaylistItem,
  reorderPlaylists,
  reorderPlaylistItem,
  movePlaylistItem,
  saveItemResume,
  getContinueWatching,
  getPlans,
  fetchYouTubeMeta,
} from './library';
import { handleLibraryReadRequest } from './libraryApi';
import { HttpRateLimiter, handleLoungeRequest } from './lounge';
import { handleMomentsRequest } from './moments';
import { handlePitchesRequest } from './pitches';
import { handleCalendarRequest } from './calendar';
import { handleReviewsRequest } from './reviews';
import { handleWrappedRequest } from './wrapped';
import {
  handleNotificationsRequest,
  registerNotificationPushHook,
  createNotification,
  getProfileName,
} from './notifications';
import { dispatchPushForNotification, handlePushRequest } from './push';
import { processScheduledPlanReminders } from './scheduled';
import { handleMetadataRequest } from './metadata';
import { handleAdvancedProfileRequest } from './profilesAdvanced';
import { getRuntimeIntegrationStatus } from './security';
import { getIceServersWithMeta } from './ice';
import {
  reducePlayback,
  createInitialPlaybackState,
  type PlaybackEffect,
} from './playback';
import { getSortKeyMidpoint } from '../shared/syncMath';
import { classifyMediaUrl } from '../shared/validate';

interface ConnectionAttachment {
  sid: string;
  pid: 1 | 2;
  cid: string;
}

export class Room extends DurableObject<Env> {
  private sql: any;
  private timers: TimerManager;
  private rateLimiters = new Map<string, ConnectionRateLimiter>();
  private httpLimiter = new HttpRateLimiter();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = createSafeSql((ctx.storage as any).sql);
    const timeScale = env.TIME_SCALE ? parseFloat(env.TIME_SCALE) : 1;
    this.timers = new TimerManager(this.sql, ctx.storage, timeScale);

    ctx.blockConcurrencyWhile(async () => {
      initDatabase(this.sql);
      // Auto-rearm alarm if timers were pending before hibernation
      await this.timers.rearmAlarm();
    });

    registerNotificationPushHook(this.sql, (notif) => {
      try {
        this.ctx.waitUntil(dispatchPushForNotification(this.sql, this.env, notif));
      } catch {
        // Ignore outside Cloudflare DO waitUntil contexts
      }
    });

    // Native WebSocket keep-alive so pings do not wake the DO from hibernation
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // -------------------------------------------------------------
  // ALARM HANDLER
  // -------------------------------------------------------------

  async alarm(): Promise<void> {
    const now = Date.now();
    const dueTimers = this.timers.popDueTimers(now);

    for (const t of dueTimers) {
      try {
        await this.handleDueTimer(t.kind, t.key, t.payload, now);
      } catch (err) {
        console.error(`Error handling timer ${t.kind}:${t.key}:`, err);
      }
    }

    await this.timers.rearmAlarm();
  }

  private async handleDueTimer(kind: string, key: string, payloadStr: string | null, now: number): Promise<void> {
    const payload = payloadStr ? JSON.parse(payloadStr) : {};

    if (kind === 'barrier') {
      const pb = this.getPlaybackState();
      if (pb.phase === 'preparing' && payload.version === pb.version) {
        const result = reducePlayback(pb, { type: 'barrier_timeout', version: payload.version }, now);
        this.applyPlaybackEffects(result.state, result.effects);
      }
    } else if (kind === 'drop_pause') {
      const pid = payload.pid as 1 | 2;
      const seats = getSeatsState(this.sql);
      if (!seats[pid]?.online) {
        const pb = this.getPlaybackState();
        if (pb.phase === 'playing') {
          const result = reducePlayback(pb, { type: 'drop_pause', pid }, now);
          this.applyPlaybackEffects(result.state, result.effects);
        }
      }
    } else if (kind === 'seat_release') {
      const pid = payload.pid as 1 | 2;
      const seats = getSeatsState(this.sql);
      if (!seats[pid]?.online) {
        this.sql.exec('UPDATE seats SET released = 1, ready = 0, buffering = 0 WHERE profile_id = ?', pid);
        this.broadcast({ t: 'presence', seats: getSeatsState(this.sql) });
      }
    } else if (kind === 'session_reset') {
      const seats = getSeatsState(this.sql);
      if (!seats[1]?.online && !seats[2]?.online) {
        // Reset live playback state (save last position first)
        const pb = this.getPlaybackState();
        const media = this.getCurrentMedia();
        if (media && pb.position > 30) {
          saveHistorySession(this.sql, media, pb.position, pb.position, false, 'snapshot', now);
        }

        const nextPb: PlaybackState = {
          ...pb,
          mediaId: pb.mediaId + 1,
          phase: 'paused',
          wantPlay: false,
          position: 0,
          breakBy: null,
          resumeOnReturn: null,
          updatedAt: now,
        };

        clearWatchSession(this.sql);
        this.savePlaybackState(nextPb, null, null);
        this.sql.exec('UPDATE seats SET ready = 0, buffering = 0, file_ok = 0');
        this.broadcast({ t: 'media', media: null, playback: nextPb });
        this.broadcast({ t: 'presence', seats: getSeatsState(this.sql) });
      }
    } else if (kind === 'next') {
      // Auto-advance playlist queue using scheduled itemId (supports shuffle & ordered queues)
      await this.advanceQueue(payload?.itemId);
    }
  }

  // -------------------------------------------------------------
  // HTTP ROUTING
  // -------------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);

      // 1. Health check & Internal Cron Trigger
      if (url.pathname === '/api/health') {
        const passwordConfigured = this.isPasswordConfigured();
        return new Response(
          JSON.stringify({
            ok: true,
            status: {
              ...getRuntimeIntegrationStatus(this.env),
              sitePasswordConfigured: passwordConfigured,
              needsSetup: !passwordConfigured,
            },
          }),
          {
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
          }
        );
      }

      if (
        url.hostname === 'internal' &&
        url.pathname === '/internal/cron' &&
        request.method === 'POST' &&
        request.headers.get('X-Reyla-Cron') === '1'
      ) {
        const summary = await processScheduledPlanReminders(this.sql, this.env);
        return new Response(JSON.stringify({ ok: true, summary }), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
      }

      const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
      const isSecure = url.protocol === 'https:' || request.headers.get('X-Forwarded-Proto') === 'https' || !isLocal;

      // 2. First-visit setup status & initial password creation
      if (url.pathname === '/api/auth/status' && request.method === 'GET') {
        const configured = this.isPasswordConfigured();
        return new Response(JSON.stringify({ configured, needsSetup: !configured }), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
      }

      if (url.pathname === '/api/setup' && request.method === 'POST') {
        return await this.handleInitialSetup(request, isSecure);
      }

      // 3. Login endpoint (POST /api/login)
      if (url.pathname === '/api/login' && request.method === 'POST') {
        return await this.handleLogin(request, isSecure);
      }

      // 3. Authenticate session for all other endpoints
      const session = await this.authenticateRequest(request);
      if (!session) {
        return new Response(JSON.stringify({ error: 'unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
      }

      // 4. WebSocket upgrade (/ws)
      if (url.pathname === '/ws') {
        if (request.headers.get('Upgrade') !== 'websocket') {
          return new Response('Expected Upgrade: websocket', { status: 426 });
        }
        return this.handleWebSocketUpgrade(request, session);
      }

      // 5. REST API Routes
      if (url.pathname === '/api/logout' && request.method === 'POST') {
        this.sql.exec('DELETE FROM sessions WHERE sid_hash = ?', session.sidHash);
        return new Response(JSON.stringify({ ok: true }), {
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'Set-Cookie': buildClearCookieHeader(isSecure, this.env),
          },
        });
      }

      if (url.pathname === '/api/profiles' && request.method === 'GET') {
        const profiles = getProfiles(this.sql);
        return new Response(JSON.stringify(profiles), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
      }

      if (url.pathname === '/api/profiles/claim' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as any;
        const targetId = Number(body.id) as 1 | 2;
        if (targetId !== 1 && targetId !== 2) {
          return new Response(JSON.stringify({ error: 'invalid_profile_id' }), { status: 400 });
        }

        const existingProfile = queryOne(this.sql.exec('SELECT id, name, emoji, color FROM profiles WHERE id = ?', targetId));
        const fallbackName = targetId === 1 ? 'پروفایل ۱' : 'پروفایل ۲';
        const fallbackEmoji = targetId === 1 ? '🎬' : '🌸';
        const fallbackColor = targetId === 1 ? '#38BDF8' : '#FF5C7A';

        if (!existingProfile) {
          const name = (body.name || fallbackName).trim().slice(0, 24);
          const emoji = body.emoji || fallbackEmoji;
          const color = body.color || fallbackColor;
          this.sql.exec(
            'INSERT INTO profiles (id, name, emoji, color, prefs_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            targetId,
            name,
            emoji,
            color,
            JSON.stringify({}),
            Date.now()
          );
        } else if (body.update) {
          const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 24) : existingProfile.name;
          const emoji = typeof body.emoji === 'string' && body.emoji ? body.emoji : existingProfile.emoji;
          const color = typeof body.color === 'string' && body.color ? body.color : existingProfile.color;
          this.sql.exec(
            'UPDATE profiles SET name = ?, emoji = ?, color = ? WHERE id = ?',
            name,
            emoji,
            color,
            targetId
          );
        }

        // Bind session to profile
        this.sql.exec('UPDATE sessions SET profile_id = ? WHERE sid_hash = ?', targetId, session.sidHash);
        const allProfiles = getProfiles(this.sql);
        const claimedProfile = allProfiles.find((p) => p.id === targetId) || {
          id: targetId,
          name: fallbackName,
          emoji: fallbackEmoji,
          color: fallbackColor,
        };
        if (body.update || !existingProfile) {
          this.broadcast({ t: 'profiles.changed', profiles: allProfiles });
        }

        return new Response(JSON.stringify({ ok: true, profileId: targetId, profile: claimedProfile }), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
      }

      if (url.pathname === '/api/ice' && request.method === 'GET') {
        const { iceServers, meta } = await getIceServersWithMeta(this.env);
        return new Response(JSON.stringify({ iceServers, ...meta }), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
      }

      if (url.pathname === '/api/yt-meta' && request.method === 'GET') {
        const id = url.searchParams.get('id') || '';
        const meta = await fetchYouTubeMeta(id);
        return new Response(JSON.stringify(meta || { title: 'ویدیو یوتیوب' }), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
      }

      const readResp = handleLibraryReadRequest(request, url, this.sql, session.profileId);
      if (readResp) {
        return readResp;
      }

      const loungeResp = await handleLoungeRequest(request, url, this.sql, session.profileId, this.httpLimiter);
      if (loungeResp) {
        return loungeResp;
      }

      const momentsResp = await handleMomentsRequest(request, url, this.sql, session.profileId, this.httpLimiter);
      if (momentsResp) {
        return momentsResp;
      }

      const pitchesResp = await handlePitchesRequest(request, url, this.sql, session.profileId, this.httpLimiter);
      if (pitchesResp) {
        return pitchesResp;
      }

      const calendarResp = await handleCalendarRequest(request, url, this.sql, session.profileId, this.httpLimiter);
      if (calendarResp) {
        return calendarResp;
      }

      const reviewsResp = await handleReviewsRequest(request, url, this.sql, session.profileId, this.httpLimiter);
      if (reviewsResp) {
        return reviewsResp;
      }

      const wrappedResp = await handleWrappedRequest(request, url, this.sql, session.profileId);
      if (wrappedResp) {
        return wrappedResp;
      }

      const notificationsResp = await handleNotificationsRequest(request, url, this.sql, session.profileId, this.httpLimiter);
      if (notificationsResp) {
        return notificationsResp;
      }

      const pushResp = await handlePushRequest(request, url, this.sql, this.env, session.profileId, this.httpLimiter);
      if (pushResp) {
        return pushResp;
      }

      const metadataResp = await handleMetadataRequest(request, url, this.sql, this.env, session.profileId, this.httpLimiter);
      if (metadataResp) {
        return metadataResp;
      }

      const profRes = await handleAdvancedProfileRequest(request, url, this.sql, this.env, session.profileId, this.httpLimiter);
      if (profRes.handled) {
        if (profRes.updatedProfiles) {
          this.broadcast({ t: 'profiles.changed', profiles: profRes.updatedProfiles });
        }
        return profRes.response!;
      }

      if (url.pathname === '/api/export' && request.method === 'GET') {
        const backupData = this.exportRoomData();
        return new Response(JSON.stringify(backupData), {
          headers: {
            'Content-Type': 'application/json',
            'Content-Disposition': 'attachment; filename="reyla-backup.json"',
            'Cache-Control': 'no-store',
          },
        });
      }

      if (url.pathname === '/api/import' && request.method === 'POST') {
        const body = (await request.json().catch(() => null)) as any;
        if (!body) {
          return new Response(
            JSON.stringify({ error: 'invalid_json', message: 'فایل انتخاب‌شده JSON معتبر نیست.' }),
            { status: 400, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
          );
        }
        try {
          const stats = importRoomData(this.sql, body, this.ctx.storage);
          this.broadcast({ t: 'profiles.changed', profiles: getProfiles(this.sql) });
          this.broadcast({ t: 'settings.changed', settings: this.getRoomSettings() });
          this.broadcast({ t: 'lib.changed', rev: Date.now() });
          this.broadcast({ t: 'plan.changed' });
          this.broadcast({ t: 'hist.changed' });
          return new Response(JSON.stringify({ ok: true, stats }), {
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
          });
        } catch (err: any) {
          if (err instanceof BackupValidationError) {
            return new Response(JSON.stringify({ error: err.code, message: err.message }), {
              status: 400,
              headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
            });
          }
          throw err;
        }
      }

      return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
    } catch (err: any) {
      console.error('DO fetch error:', err);
      return new Response(JSON.stringify({ error: 'internal_error', message: err?.message || String(err) }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }
  }

  // -------------------------------------------------------------
  // LOGIN & AUTH
  // -------------------------------------------------------------

  private getStoredPasswordHash(): string | null {
    const row = queryOne(this.sql.exec("SELECT v FROM meta WHERE k = 'site_password_hash'"));
    return row?.v ? String(row.v) : null;
  }

  private getSigningSecret(): string | null {
    const envPw = getConfiguredSitePassword(this.env);
    if (envPw) return envPw;
    const row = queryOne(this.sql.exec("SELECT v FROM meta WHERE k = 'site_session_secret'"));
    return row?.v ? String(row.v) : null;
  }

  private isPasswordConfigured(): boolean {
    if (getConfiguredSitePassword(this.env)) return true;
    return Boolean(this.getStoredPasswordHash() && this.getSigningSecret());
  }

  private async issueSessionResponse(request: Request, isSecure: boolean, signingSecret: string): Promise<Response> {
    const now = Date.now();
    const randomBytes = new Uint8Array(16);
    crypto.getRandomValues(randomBytes);
    const sid = Array.from(randomBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const sidHash = await sha256Hex(sid);

    const epochRow = queryOne(this.sql.exec("SELECT v FROM meta WHERE k = 'session_epoch'"));
    const epoch = epochRow ? parseInt(epochRow.v, 10) : 1;
    const userAgent = request.headers.get('User-Agent') || 'Browser';
    const label = userAgent.slice(0, 80);

    this.sql.exec(
      'INSERT INTO sessions (sid_hash, profile_id, epoch, label, created_at, last_seen) VALUES (?, NULL, ?, ?, ?, ?)',
      sidHash,
      epoch,
      label,
      now,
      now
    );

    const signedCookie = await signSessionCookie(sid, signingSecret);
    const setCookie = buildSessionCookieHeader(signedCookie, isSecure, undefined, this.env);

    return new Response(JSON.stringify({ ok: true }), {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Set-Cookie': setCookie,
      },
    });
  }

  private async handleInitialSetup(request: Request, isSecure: boolean): Promise<Response> {
    if (this.isPasswordConfigured()) {
      return new Response(JSON.stringify({ error: 'already_configured' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }

    const body = (await request.json().catch(() => ({}))) as { password?: string };
    const rawPassword = typeof body.password === 'string' ? body.password : '';
    if (rawPassword.trim().length < 4 || rawPassword.length > 128) {
      return new Response(JSON.stringify({ error: 'invalid_setup_password' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }

    const passwordHash = await hashSitePassword(rawPassword);
    const sessionSecret = generateRandomHexSecret(32);

    // Re-check right before insert to prevent concurrent setup races
    if (this.isPasswordConfigured()) {
      return new Response(JSON.stringify({ error: 'already_configured' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }

    this.sql.exec(
      "INSERT INTO meta (k, v) VALUES ('site_password_hash', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
      passwordHash
    );
    this.sql.exec(
      "INSERT INTO meta (k, v) VALUES ('site_session_secret', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
      sessionSecret
    );

    return await this.issueSessionResponse(request, isSecure, sessionSecret);
  }

  private async handleLogin(request: Request, isSecure: boolean): Promise<Response> {
    const ip = request.headers.get('CF-Connecting-IP') || '127.0.0.1';
    const ipKey = await sha256Hex(ip);
    const globalKey = 'global';
    const now = Date.now();
    const envPassword = getConfiguredSitePassword(this.env);
    const storedHash = this.getStoredPasswordHash();
    const signingSecret = this.getSigningSecret();

    if (!envPassword && (!storedHash || !signingSecret)) {
      return new Response(JSON.stringify({ error: 'setup_required' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }

    // Check throttles
    const ipRecord = queryOne(this.sql.exec('SELECT fails, window_start, locked_until FROM login_attempts WHERE k = ?', ipKey));
    const globalRecord = queryOne(this.sql.exec('SELECT fails, window_start, locked_until FROM login_attempts WHERE k = ?', globalKey));

    const ipCheck = checkThrottle(now, ipRecord);
    if (ipCheck.locked) {
      return new Response(JSON.stringify({ error: 'too_many_attempts', retryAfter: ipCheck.retryAfterSec }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': String(ipCheck.retryAfterSec) },
      });
    }

    const globalCheck = checkThrottle(now, globalRecord);
    if (globalCheck.locked) {
      return new Response(JSON.stringify({ error: 'global_lock', retryAfter: globalCheck.retryAfterSec }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': String(globalCheck.retryAfterSec) },
      });
    }

    const body = (await request.json().catch(() => ({}))) as { password?: string };
    const inputPassword = typeof body.password === 'string' ? body.password : '';

    // Constant-time compare (env secret or PBKDF2-SHA256 stored hash)
    const match = envPassword
      ? await timingSafeCompare(inputPassword, envPassword)
      : await verifySitePasswordHash(inputPassword, storedHash!);

    if (!match) {
      // Update fail counts
      const newIp = updateThrottleOnFailure(now, false, ipRecord);
      this.sql.exec(
        'INSERT INTO login_attempts (k, fails, window_start, locked_until) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET fails = excluded.fails, window_start = excluded.window_start, locked_until = excluded.locked_until',
        ipKey,
        newIp.fails,
        newIp.window_start,
        newIp.locked_until
      );

      const newGlobal = updateThrottleOnFailure(now, true, globalRecord);
      this.sql.exec(
        'INSERT INTO login_attempts (k, fails, window_start, locked_until) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET fails = excluded.fails, window_start = excluded.window_start, locked_until = excluded.locked_until',
        globalKey,
        newGlobal.fails,
        newGlobal.window_start,
        newGlobal.locked_until
      );

      // Delay ~400ms to mitigate brute-force
      await new Promise((r) => setTimeout(r, 400));

      return new Response(JSON.stringify({ error: 'invalid_password' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return await this.issueSessionResponse(request, isSecure, signingSecret!);
  }

  private async authenticateRequest(request: Request): Promise<{ sid: string; sidHash: string; profileId: 1 | 2 | null } | null> {
    const rawCookie = getSessionCookieFromHeaders(request.headers);
    if (!rawCookie) return null;

    const signingSecret = this.getSigningSecret();
    if (!signingSecret) return null;

    const sid = await verifySessionCookie(rawCookie, signingSecret);
    if (!sid) return null;

    const sidHash = await sha256Hex(sid);
    const sessionRow = queryOne(this.sql.exec('SELECT profile_id, epoch FROM sessions WHERE sid_hash = ?', sidHash));
    if (!sessionRow) return null;

    const epochRow = queryOne(this.sql.exec("SELECT v FROM meta WHERE k = 'session_epoch'"));
    const currentEpoch = epochRow ? parseInt(epochRow.v, 10) : 1;

    if (Number(sessionRow.epoch) !== currentEpoch) {
      return null;
    }

    // Update last_seen if older than 1 day
    this.sql.exec('UPDATE sessions SET last_seen = ? WHERE sid_hash = ?', Date.now(), sidHash);

    return {
      sid,
      sidHash,
      profileId: sessionRow.profile_id ? (Number(sessionRow.profile_id) as 1 | 2) : null,
    };
  }

  // -------------------------------------------------------------
  // WEBSOCKET LIFECYCLE & HIBERNATION
  // -------------------------------------------------------------

  private async handleWebSocketUpgrade(
    request: Request,
    session: { sid: string; sidHash: string; profileId: 1 | 2 | null }
  ): Promise<Response> {
    if (!session.profileId) {
      return new Response('Profile required for room access', { status: 403 });
    }

    const pid = session.profileId;
    const cid = `c_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    // Takeover older sockets of this profile
    const existingSockets = this.ctx.getWebSockets(`p${pid}`);
    for (const s of existingSockets) {
      try {
        s.send(JSON.stringify({ t: 'taken_over' }));
        s.close(4001, 'Takeover by new connection');
      } catch {}
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.ctx.acceptWebSocket(server, [`p${pid}`]);
    const attachment: ConnectionAttachment = { sid: session.sid, pid, cid };
    server.serializeAttachment(attachment);

    // Register rate limiter
    this.rateLimiters.set(cid, new ConnectionRateLimiter());

    // Mark seat online in SQLite
    const now = Date.now();
    await handleSeatConnect(this.sql, this.timers, pid, cid, {}, now);

    // Check if resume_on_return was waiting for this profile
    const pb = this.getPlaybackState();
    if (pb.resumeOnReturn === pid) {
      const result = reducePlayback(pb, { type: 'partner_return', pid }, now);
      this.applyPlaybackEffects(result.state, result.effects);
    }

    // Send initial snapshot to joining client
    const welcome = this.buildWelcomeSnapshot(pid);
    try {
      server.send(JSON.stringify(welcome));
    } catch {}

    // Broadcast presence to all
    this.broadcast({ t: 'presence', seats: getSeatsState(this.sql) });

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') {
      return; // Reject binary frames
    }

    if (message.length > LIMITS.MAX_FRAME_SIZE) {
      return; // Reject oversized frames
    }

    let parsed: any;
    try {
      parsed = JSON.parse(message);
    } catch {
      return;
    }

    if (!isClientMessage(parsed)) {
      return;
    }

    const attachment = ws.deserializeAttachment() as ConnectionAttachment | null;
    if (!attachment) {
      return;
    }

    const { pid, cid } = attachment;
    let limiter = this.rateLimiters.get(cid);
    if (!limiter) {
      limiter = new ConnectionRateLimiter();
      this.rateLimiters.set(cid, limiter);
    }

    try {
      await this.dispatchClientMessage(ws, parsed, pid, cid, limiter);
    } catch (err: any) {
      console.error('Error handling WS message:', err);
      try {
        ws.send(JSON.stringify({ t: 'error', code: 'internal', message: err?.message }));
      } catch {}
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    const attachment = ws.deserializeAttachment() as ConnectionAttachment | null;
    if (!attachment) return;

    const { pid, cid } = attachment;
    this.rateLimiters.delete(cid);

    const result = await handleSeatDisconnect(this.sql, this.timers, pid, cid);
    if (result.wasOnline) {
      this.broadcast({ t: 'presence', seats: getSeatsState(this.sql) });
    }
  }

  async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    try {
      ws.close(1006, 'WebSocket error');
    } catch {}
    await this.webSocketClose(ws, 1006, 'Error');
  }

  // -------------------------------------------------------------
  // MESSAGE DISPATCHER
  // -------------------------------------------------------------

  private async dispatchClientMessage(
    ws: WebSocket,
    msg: ClientMessage,
    pid: 1 | 2,
    cid: string,
    limiter: ConnectionRateLimiter
  ): Promise<void> {
    const now = Date.now();

    // 1. Clock synchronization ping
    if (msg.t === 'time.ping') {
      ws.send(JSON.stringify({ t: 'time.pong', c: msg.c, s: now }));
      return;
    }

    // 2. Hello / capabilities
    if (msg.t === 'hello') {
      if (msg.caps) {
        const seat = getSeatsState(this.sql)[pid];
        const mergedCaps = {
          ...(seat?.caps || {}),
          ...msg.caps,
        };
        this.sql.exec('UPDATE seats SET caps_json = ? WHERE profile_id = ?', JSON.stringify(mergedCaps), pid);
      }
      return;
    }

    // 3. User presence / speaking / mute state
    if (msg.t === 'me.state') {
      const seat = getSeatsState(this.sql)[pid];
      if (seat) {
        const status = msg.status || seat.status;
        const mergedCaps = {
          ...(seat.caps || {}),
          ...(typeof msg.muted === 'boolean' ? { muted: msg.muted } : {}),
          ...(typeof msg.cam === 'boolean' ? { cam: msg.cam } : {}),
          ...(typeof msg.sharing === 'boolean' ? { sharing: msg.sharing } : {}),
        };
        if (typeof msg.rttMs === 'number' && Number.isFinite(msg.rttMs)) {
          const clampedRtt = Math.max(0, Math.min(5000, Math.round(msg.rttMs)));
          this.sql.exec(
            'UPDATE seats SET status = ?, rtt_ms = ?, caps_json = ? WHERE profile_id = ?',
            status,
            clampedRtt,
            JSON.stringify(mergedCaps),
            pid
          );
        } else {
          this.sql.exec(
            'UPDATE seats SET status = ?, caps_json = ? WHERE profile_id = ?',
            status,
            JSON.stringify(mergedCaps),
            pid
          );
        }
        // Broadcast presence update with preserved muted/cam/sharing state
        const updatedSeats = getSeatsState(this.sql);
        this.broadcast({ t: 'presence', seats: updatedSeats });
      }
      return;
    }

    // 4. Chat send
    if (msg.t === 'chat.send') {
      if (!limiter.allowChat(now)) {
        ws.send(JSON.stringify({ t: 'error', code: 'rate_limited' }));
        return;
      }
      const chatMsg = appendChatMessage(this.sql, pid, msg.text, now);
      this.broadcast({ t: 'chat', message: chatMsg });
      return;
    }

    // 5. Chat typing indicator
    if (msg.t === 'chat.typing') {
      const otherPid = pid === 1 ? 2 : 1;
      this.sendToProfile(otherPid, { t: 'typing', pid, on: msg.on });
      return;
    }

    // 6. Floating emoji reactions
    if (msg.t === 'react') {
      if (!limiter.allowReact(now)) return;
      this.broadcast({ t: 'react', pid, emoji: msg.emoji });
      return;
    }

    // 7. Couple Nudge
    if (msg.t === 'nudge') {
      const otherPid = pid === 1 ? 2 : 1;
      const otherSeat = getSeatsState(this.sql)[otherPid];
      if (otherSeat?.online) {
        this.sendToProfile(otherPid, { t: 'nudge', from: pid, ts: now });
      } else {
        this.sql.exec('INSERT INTO nudges (from_id, to_id, ts, seen) VALUES (?, ?, ?, 0)', pid, otherPid, now);
        createNotification(
          this.sql,
          {
            profileId: otherPid,
            type: 'nudge',
            title: `${getProfileName(this.sql, pid)} دلتنگت شده 💗`,
            body: 'با لمس قلب به یادت بود.',
            refType: 'home',
            refId: String(pid),
            actorId: pid,
            dedupeKey: `nudge:${pid}:${Math.floor(now / 15_000)}`,
            now,
          },
          now
        );
      }
      return;
    }

    // 8. WebRTC Signaling relay
    if (msg.t === 'rtc.signal') {
      if (!limiter.allowSignal(now)) return;
      const otherPid = pid === 1 ? 2 : 1;
      this.sendToProfile(otherPid, {
        t: 'rtc.signal',
        from: pid,
        kind: msg.kind,
        data: msg.data,
      });
      return;
    }

    // 9. Subtitle chunk relay
    if (msg.t === 'sub.chunk') {
      const otherPid = pid === 1 ? 2 : 1;
      this.sendToProfile(otherPid, msg);
      return;
    }

    // 10. Playback commands & sync
    if (msg.t.startsWith('cmd.') || msg.t.startsWith('sync.')) {
      if (!limiter.allowCommand(now)) return;
      await this.handlePlaybackMessage(msg, pid, now);
      return;
    }

    // 11. Library actions
    if (msg.t.startsWith('lib.')) {
      await this.handleLibraryMessage(ws, msg, pid, now);
      return;
    }

    // 12. Plans
    if (msg.t === 'plan.create') {
      this.sql.exec(
        'INSERT INTO plans (id, title, starts_at, item_id, note, yearly, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        msg.plan.id,
        msg.plan.title.trim().slice(0, 100),
        msg.plan.startsAt,
        msg.plan.itemId || null,
        msg.plan.note?.trim() || null,
        msg.plan.yearly ? 1 : 0,
        pid
      );
      this.broadcast({ t: 'plan.changed' });
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: true }));
      return;
    }

    if (msg.t === 'plan.delete') {
      this.sql.exec('DELETE FROM plans WHERE id = ?', msg.planId);
      this.broadcast({ t: 'plan.changed' });
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: true }));
      return;
    }

    // 13. History rating & notes (Cinema Tickets & Scrapbook)
    if (msg.t === 'hist.rate') {
      const col = pid === 1 ? 'rating1' : 'rating2';
      const rating = Math.max(1, Math.min(5, Math.round(msg.rating)));
      this.sql.exec(`UPDATE history SET ${col} = ? WHERE id = ?`, rating, msg.histId);
      this.broadcast({ t: 'hist.changed' });
      return;
    }

    if (msg.t === 'hist.note') {
      const col = pid === 1 ? 'note1' : 'note2';
      this.sql.exec(`UPDATE history SET ${col} = ? WHERE id = ?`, msg.note ? String(msg.note).slice(0, 500) : null, msg.histId);
      this.broadcast({ t: 'hist.changed' });
      return;
    }

    // 14. Profile update
    if (msg.t === 'profile.update') {
      if (msg.name && msg.name.trim()) this.sql.exec('UPDATE profiles SET name = ? WHERE id = ?', msg.name.trim().slice(0, 24), pid);
      if (msg.emoji) this.sql.exec('UPDATE profiles SET emoji = ? WHERE id = ?', msg.emoji, pid);
      if (msg.color) this.sql.exec('UPDATE profiles SET color = ? WHERE id = ?', msg.color, pid);
      if (msg.prefs) this.sql.exec('UPDATE profiles SET prefs_json = ? WHERE id = ?', JSON.stringify(msg.prefs), pid);
      this.broadcast({ t: 'profiles.changed', profiles: getProfiles(this.sql) });
      this.broadcast({ t: 'presence', seats: getSeatsState(this.sql) });
      return;
    }

    // 15. Settings update
    if (msg.t === 'settings.update') {
      const current = this.getRoomSettings();
      const sanitized = { ...msg.settings };
      if (typeof sanitized.duckVolumePercent === 'number' && Number.isFinite(sanitized.duckVolumePercent)) {
        sanitized.duckVolumePercent = Math.max(10, Math.min(75, Math.round(sanitized.duckVolumePercent)));
      }
      if (typeof sanitized.roomName === 'string') {
        sanitized.roomName = sanitized.roomName.trim().slice(0, 40) || current.roomName;
      }
      const nextSettings = { ...current, ...sanitized };
      this.sql.exec("UPDATE meta SET v = ? WHERE k = 'settings_json'", JSON.stringify(nextSettings));
      if (sanitized.roomName) {
        this.sql.exec("UPDATE meta SET v = ? WHERE k = 'room_name'", sanitized.roomName);
      }
      this.broadcast({ t: 'settings.changed', settings: nextSettings });
      return;
    }

    // 16. Sessions management
    if (msg.t === 'session.list') {
      const rows = this.sql.exec('SELECT sid_hash, profile_id, label, created_at, last_seen FROM sessions ORDER BY last_seen DESC').toArray();
      const list = rows.map((r: any) => ({
        sidHash: String(r.sid_hash),
        profileId: r.profile_id ? Number(r.profile_id) : null,
        label: String(r.label || ''),
        createdAt: Number(r.created_at),
        lastSeen: Number(r.last_seen),
      }));
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: true, data: list }));
      return;
    }

    if (msg.t === 'session.revoke') {
      this.sql.exec('DELETE FROM sessions WHERE sid_hash = ?', msg.sidHash);
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: true }));
      return;
    }

    if (msg.t === 'session.revokeAll') {
      // Bump session_epoch signs out all sessions
      this.sql.exec("UPDATE meta SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT) WHERE k = 'session_epoch'");
      this.broadcast({ t: 'taken_over' });
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: true }));
      return;
    }
  }

  // -------------------------------------------------------------
  // PLAYBACK DISPATCHER & EFFECTS
  // -------------------------------------------------------------

  private async handlePlaybackMessage(msg: ClientMessage, pid: 1 | 2, now: number): Promise<void> {
    const pb = this.getPlaybackState();
    const media = this.getCurrentMedia();
    const settings = this.getRoomSettings();

    // Check readiness requirements using FRESH SQL state so recent ready/stall updates are always seen
    const isStreamMode = media?.kind === 'stream' || media?.kind === 'screen';
    const isFileMode = media?.kind === 'file';

    const getMaxRttMs = (): number => {
      const freshSeats = getSeatsState(this.sql);
      return Math.max(freshSeats[1]?.rttMs || 0, freshSeats[2]?.rttMs || 0);
    };

    const checkAllRequiredReady = (targetMediaId: number): boolean => {
      const freshSeats = getSeatsState(this.sql);
      for (const p of [1, 2] as const) {
        const s = freshSeats[p];
        if (!s || !s.online || s.released) continue;
        if (isStreamMode) {
          if (media?.streamerId === p && (!s.ready || s.readyMedia !== targetMediaId || s.buffering)) return false;
        } else if (isFileMode) {
          if (!s.ready || s.readyMedia !== targetMediaId || !s.fileOk || s.buffering) return false;
        } else {
          if (!s.ready || s.readyMedia !== targetMediaId || s.buffering) return false;
        }
      }
      return true;
    };

    let event: any = null;

    if (msg.t === 'cmd.play') {
      event = {
        type: 'cmd.play',
        pos: msg.pos,
        allRequiredReady: checkAllRequiredReady(pb.mediaId),
        maxRttMs: getMaxRttMs(),
      };
    } else if (msg.t === 'cmd.pause') {
      event = { type: 'cmd.pause', pos: msg.pos };
    } else if (msg.t === 'cmd.seek') {
      event = { type: 'cmd.seek', pos: msg.pos, duration: media?.duration };
    } else if (msg.t === 'cmd.media') {
      let nextMedia = msg.media;
      if (nextMedia && (nextMedia.kind === 'url' || nextMedia.kind === 'youtube') && nextMedia.url) {
        const classified = classifyMediaUrl(nextMedia.url);
        if (!classified.valid || !classified.cleanUrl) {
          this.sendToProfile(pid, { t: 'error', code: 'invalid_url', message: classified.error || 'لینک ویدیو معتبر نیست' });
          return;
        }
        nextMedia = {
          ...nextMedia,
          kind: classified.kind === 'youtube' ? 'youtube' : 'url',
          url: classified.cleanUrl,
          ytId: classified.ytId || nextMedia.ytId,
        };
      }
      const mediaWithId = nextMedia ? { ...nextMedia, id: pb.mediaId + 1 } : null;
      if (mediaWithId) {
        startWatchSession(this.sql, mediaWithId.id, now);
      } else {
        clearWatchSession(this.sql);
      }
      this.savePlaybackState(pb, mediaWithId, msg.queue || null);
      event = {
        type: 'cmd.media',
        media: mediaWithId,
        autoplay: msg.autoplay,
        startPos: msg.startPos,
        queue: msg.queue,
      };
    } else if (msg.t === 'sync.ready') {
      if (typeof msg.rttMs === 'number' && Number.isFinite(msg.rttMs)) {
        const clampedRtt = Math.max(0, Math.min(5000, Math.round(msg.rttMs)));
        this.sql.exec(
          'UPDATE seats SET ready = ?, ready_media = ?, file_ok = ?, buffering = 0, rtt_ms = ? WHERE profile_id = ?',
          msg.ready ? 1 : 0,
          msg.mediaId,
          msg.fileOk ? 1 : 0,
          clampedRtt,
          pid
        );
      } else {
        this.sql.exec(
          'UPDATE seats SET ready = ?, ready_media = ?, file_ok = ?, buffering = 0 WHERE profile_id = ?',
          msg.ready ? 1 : 0,
          msg.mediaId,
          msg.fileOk ? 1 : 0,
          pid
        );
      }
      event = {
        type: 'sync.ready',
        mediaId: msg.mediaId,
        allRequiredReady: checkAllRequiredReady(msg.mediaId),
        maxRttMs: getMaxRttMs(),
      };
    } else if (msg.t === 'sync.stall') {
      this.sql.exec('UPDATE seats SET buffering = ? WHERE profile_id = ?', msg.on ? 1 : 0, pid);
      event = {
        type: 'sync.stall',
        mediaId: msg.mediaId,
        on: msg.on,
        pid,
        waitForPartner: settings.waitForPartner,
        allRequiredReady: checkAllRequiredReady(msg.mediaId),
        maxRttMs: getMaxRttMs(),
      };
    } else if (msg.t === 'sync.continue') {
      this.sql.exec('UPDATE seats SET buffering = 0');
      event = { type: 'sync.continue', maxRttMs: getMaxRttMs() };
    } else if (msg.t === 'sync.ended') {
      event = { type: 'sync.ended', mediaId: msg.mediaId, duration: media?.duration };
    } else if (msg.t === 'cmd.break') {
      event = {
        type: 'cmd.break',
        on: msg.on,
        pid,
        hasMedia: Boolean(media),
        allRequiredReady: checkAllRequiredReady(pb.mediaId),
        maxRttMs: getMaxRttMs(),
      };
    } else if (msg.t === 'cmd.resync') {
      event = { type: 'cmd.resync' };
    } else if (msg.t === 'cmd.cancelNext') {
      await this.timers.cancelTimer('next', 'room');
      this.broadcast({ t: 'up_next', itemId: null, at: 0 });
      return;
    } else if (msg.t === 'cmd.playNext') {
      await this.timers.cancelTimer('next', 'room');
      this.broadcast({ t: 'up_next', itemId: null, at: 0 });
      await this.advanceQueue();
      return;
    }

    if (!event) return;

    const result = reducePlayback(pb, event, now, {
      countdownOnStart: settings.countdownOnStart,
      timeScale: this.timers.getTimeScale(),
    });

    this.applyPlaybackEffects(result.state, result.effects);
  }

  private applyPlaybackEffects(nextState: PlaybackState, effects: PlaybackEffect[]): void {
    // Persist new playback state
    this.savePlaybackState(nextState);

    for (const eff of effects) {
      if (eff.type === 'add_timer') {
        this.timers.addTimerScaled(eff.kind, eff.key, eff.dueAt - Date.now(), eff.payload);
      } else if (eff.type === 'cancel_timer') {
        this.timers.cancelTimer(eff.kind, eff.key);
      } else if (eff.type === 'broadcast_start') {
        this.broadcast({
          t: 'start',
          mediaId: eff.mediaId,
          version: eff.version,
          pos: eff.pos,
          startAt: eff.startAt,
          countdown: eff.countdown,
        });
      } else if (eff.type === 'broadcast_pause') {
        this.broadcast({
          t: 'pause',
          mediaId: eff.mediaId,
          version: eff.version,
          pos: eff.pos,
          breakBy: eff.breakBy,
        });
      } else if (eff.type === 'broadcast_prepare') {
        this.broadcast({
          t: 'prepare',
          mediaId: eff.mediaId,
          version: eff.version,
          pos: eff.pos,
        });
      } else if (eff.type === 'broadcast_hold') {
        this.broadcast({
          t: 'hold',
          mediaId: eff.mediaId,
          version: eff.version,
          by: eff.by,
          canContinue: eff.canContinue,
        });
      } else if (eff.type === 'broadcast_media') {
        this.broadcast({
          t: 'media',
          media: eff.media,
          playback: eff.playback,
        });
      } else if (eff.type === 'clear_ready_flags') {
        this.sql.exec('UPDATE seats SET ready = 0, buffering = 0, file_ok = 0');
        this.broadcast({ t: 'presence', seats: getSeatsState(this.sql) });
      } else if (eff.type === 'save_resume') {
        const media = this.getCurrentMedia();
        if (media?.itemId) {
          this.sql.exec('UPDATE items SET resume_pos = ? WHERE id = ?', eff.pos, media.itemId);
          this.broadcast({ t: 'lib.changed', rev: Date.now() });
        }
      } else if (eff.type === 'accumulate_watched') {
        const media = this.getCurrentMedia();
        if (media && eff.seconds > 1) {
          saveHistorySession(this.sql, media, nextState.position, eff.seconds, false, 'segment');
          this.broadcast({ t: 'hist.changed' });
        }
      } else if (eff.type === 'finalize_history') {
        const media = this.getCurrentMedia();
        if (media) {
          saveHistorySession(this.sql, media, eff.pos, eff.watchedSeconds || 0, true, 'segment');
          if (media.itemId) {
            this.sql.exec('UPDATE items SET watched_at = ?, resume_pos = 0 WHERE id = ?', Date.now(), media.itemId);
            this.broadcast({ t: 'lib.changed', rev: Date.now() });
          }
          this.broadcast({ t: 'hist.changed' });
        }
      } else if (eff.type === 'trigger_queue') {
        this.scheduleNextQueueItem();
      }
    }
  }

  // -------------------------------------------------------------
  // LIBRARY & QUEUE HANDLERS
  // -------------------------------------------------------------

  private async handleLibraryMessage(ws: WebSocket, msg: ClientMessage, pid: 1 | 2, now: number): Promise<void> {
    if (msg.t === 'lib.getPlaylist') {
      const items = getPlaylistItems(this.sql, msg.listId);
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: true, data: items }));
      return;
    }

    if (msg.t === 'lib.createPlaylist') {
      const countRow = queryOne(this.sql.exec('SELECT COUNT(*) as c FROM playlists'));
      if (countRow && countRow.c >= LIMITS.MAX_PLAYLISTS) {
        if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: false, err: 'max_playlists_reached' }));
        return;
      }
      const maxSortRow = queryOne(this.sql.exec('SELECT MAX(sort_key) as s FROM playlists'));
      const sortKey = (maxSortRow?.s ? Number(maxSortRow.s) : 0) + 1000.0;
      const listKind = msg.kind === 'series' ? 'series' : 'playlist';
      this.sql.exec(
        'INSERT INTO playlists (id, name, emoji, kind, sort_key, created_by, created_at, rev) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
        msg.listId,
        msg.name.trim().slice(0, 50),
        msg.emoji,
        listKind,
        sortKey,
        pid,
        now
      );
      this.broadcast({ t: 'lib.changed', rev: 1 });
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: true }));
      return;
    }

    if (msg.t === 'lib.renamePlaylist') {
      const cleanName = msg.name.trim().slice(0, 50);
      if (cleanName) {
        if (msg.emoji) {
          this.sql.exec('UPDATE playlists SET name = ?, emoji = ?, rev = rev + 1 WHERE id = ?', cleanName, msg.emoji, msg.listId);
        } else {
          this.sql.exec('UPDATE playlists SET name = ?, rev = rev + 1 WHERE id = ?', cleanName, msg.listId);
        }
        this.broadcast({ t: 'lib.changed', id: msg.listId, rev: Date.now() });
      }
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: true }));
      return;
    }

    if (msg.t === 'lib.deletePlaylist') {
      if (msg.listId === 'default-watch-later') {
        if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: false, err: 'cannot_delete_default_playlist' }));
        return;
      }
      this.sql.exec('DELETE FROM items WHERE playlist_id = ?', msg.listId);
      this.sql.exec('DELETE FROM playlists WHERE id = ?', msg.listId);
      this.broadcast({ t: 'lib.changed', rev: Date.now() });
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: true }));
      return;
    }

    if (msg.t === 'lib.addItem') {
      try {
        const item = addPlaylistItem(this.sql, msg.item, pid);
        this.broadcast({ t: 'lib.changed', id: msg.item.playlistId, rev: Date.now() });
        if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: true, data: item }));
      } catch (err: any) {
        if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: false, err: err?.message }));
      }
      return;
    }

    if (msg.t === 'lib.bulkAddItems') {
      try {
        const items = bulkAddPlaylistItems(this.sql, msg.listId, msg.items, pid);
        this.broadcast({ t: 'lib.changed', id: msg.listId, rev: Date.now() });
        if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: true, data: items }));
      } catch (err: any) {
        if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: false, err: err?.message }));
      }
      return;
    }

    if (msg.t === 'lib.deleteItem') {
      const itemRow = queryOne(this.sql.exec('SELECT playlist_id FROM items WHERE id = ?', msg.itemId));
      if (itemRow) {
        this.sql.exec('DELETE FROM items WHERE id = ?', msg.itemId);
        this.sql.exec('UPDATE playlists SET rev = rev + 1 WHERE id = ?', itemRow.playlist_id);
        this.broadcast({ t: 'lib.changed', id: itemRow.playlist_id, rev: Date.now() });
      }
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: true }));
      return;
    }

    if (msg.t === 'lib.heartItem') {
      const col = pid === 1 ? 'heart1' : 'heart2';
      this.sql.exec(`UPDATE items SET ${col} = ? WHERE id = ?`, msg.heart ? 1 : 0, msg.itemId);
      const itemRow = queryOne(this.sql.exec('SELECT playlist_id FROM items WHERE id = ?', msg.itemId));
      if (itemRow) {
        this.broadcast({ t: 'lib.changed', id: itemRow.playlist_id, rev: Date.now() });
      }
      return;
    }

    if (msg.t === 'lib.markWatched') {
      this.sql.exec('UPDATE items SET watched_at = ? WHERE id = ?', msg.watched ? now : null, msg.itemId);
      const itemRow = queryOne(this.sql.exec('SELECT playlist_id FROM items WHERE id = ?', msg.itemId));
      if (itemRow) {
        this.broadcast({ t: 'lib.changed', id: itemRow.playlist_id, rev: Date.now() });
      }
      return;
    }

    if (msg.t === 'lib.reorderItem') {
      const playlistId = reorderPlaylistItem(this.sql, msg.itemId, msg.targetSortKey);
      if (playlistId) {
        this.broadcast({ t: 'lib.changed', id: playlistId, rev: Date.now() });
      }
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: Boolean(playlistId) }));
      return;
    }

    if (msg.t === 'lib.moveItem') {
      const moved = movePlaylistItem(this.sql, msg.itemId, msg.targetPlaylistId);
      if (moved.ok) {
        this.broadcast({ t: 'lib.changed', rev: Date.now() });
      }
      if (msg.id) {
        ws.send(JSON.stringify({ t: 're', id: msg.id, ok: moved.ok, err: moved.error }));
      }
      return;
    }

    if (msg.t === 'lib.updateItem') {
      const playlistId = updatePlaylistItem(this.sql, msg.itemId, { title: msg.title, note: msg.note });
      if (playlistId) {
        this.broadcast({ t: 'lib.changed', id: playlistId, rev: Date.now() });
      }
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: Boolean(playlistId) }));
      return;
    }

    if (msg.t === 'lib.reorderPlaylists') {
      reorderPlaylists(this.sql, msg.ids);
      this.broadcast({ t: 'lib.changed', rev: Date.now() });
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: true }));
      return;
    }

    if (msg.t === 'lib.saveResume') {
      const playlistId = saveItemResume(this.sql, msg.itemId, msg.pos);
      if (playlistId) {
        this.broadcast({ t: 'lib.changed', id: playlistId, rev: Date.now() });
      }
      if (msg.id) ws.send(JSON.stringify({ t: 're', id: msg.id, ok: Boolean(playlistId) }));
      return;
    }
  }

  private async scheduleNextQueueItem(): Promise<void> {
    const queue = this.getCurrentQueue();
    if (!queue || !queue.playlistId) return;

    const items = getPlaylistItems(this.sql, queue.playlistId);
    if (items.length === 0) return;

    const currentMedia = this.getCurrentMedia();
    const currentIndex = items.findIndex((i) => i.id === currentMedia?.itemId);

    let nextIndex = -1;
    if (queue.mode === 'shuffle') {
      nextIndex = Math.floor(Math.random() * items.length);
    } else {
      nextIndex = currentIndex + 1;
      if (nextIndex >= items.length) {
        if (queue.repeat === 'all') nextIndex = 0;
        else return; // queue finished
      }
    }

    const nextItem = items[nextIndex];
    if (!nextItem) return;

    const now = Date.now();
    const at = now + LIMITS.NEXT_TIMER_MS;

    this.broadcast({
      t: 'up_next',
      itemId: nextItem.id,
      at,
      title: nextItem.title,
      season: nextItem.season,
      episode: nextItem.episode,
    });
    await this.timers.addTimerScaled('next', 'room', LIMITS.NEXT_TIMER_MS, { itemId: nextItem.id });
  }

  private async advanceQueue(targetItemId?: string): Promise<void> {
    const queue = this.getCurrentQueue();
    if (!queue) return;

    const items = getPlaylistItems(this.sql, queue.playlistId);
    if (items.length === 0) return;

    let nextItem = targetItemId ? items.find((i) => i.id === targetItemId) : undefined;
    if (!nextItem) {
      const currentMedia = this.getCurrentMedia();
      const currentIndex = items.findIndex((i) => i.id === currentMedia?.itemId);
      let nextIndex = -1;
      if (queue.mode === 'shuffle') {
        nextIndex = Math.floor(Math.random() * items.length);
      } else {
        nextIndex = currentIndex + 1;
        if (nextIndex >= items.length) {
          if (queue.repeat === 'all') nextIndex = 0;
          else return;
        }
      }
      nextItem = items[nextIndex];
    }

    if (!nextItem) return;

    const nextMedia: MediaInfo = {
      id: 0,
      kind: nextItem.kind,
      title: nextItem.title,
      url: nextItem.url,
      ytId: nextItem.ytId,
      fingerprint: nextItem.fp,
      duration: nextItem.duration,
      itemId: nextItem.id,
    };

    const pb = this.getPlaybackState();
    const mediaWithId = { ...nextMedia, id: pb.mediaId + 1 };
    const now = Date.now();
    startWatchSession(this.sql, mediaWithId.id, now);
    this.savePlaybackState(pb, mediaWithId, queue);
    const result = reducePlayback(
      pb,
      {
        type: 'cmd.media',
        media: mediaWithId,
        autoplay: true,
        startPos: nextItem.resumePos || 0,
        queue,
      },
      now,
      { countdownOnStart: true, timeScale: this.timers.getTimeScale() }
    );

    this.applyPlaybackEffects(result.state, result.effects);
  }

  // -------------------------------------------------------------
  // STATE HELPERS & STORAGE
  // -------------------------------------------------------------

  private getPlaybackState(): PlaybackState {
    const r = this.sql.exec('SELECT * FROM playback WHERE id = 1').one();
    if (!r) return createInitialPlaybackState();

    return {
      mediaId: Number(r.media_id),
      phase: r.phase as any,
      wantPlay: Boolean(r.want_play),
      position: Number(r.position),
      startAt: Number(r.start_at),
      version: Number(r.version),
      noHoldUntil: Number(r.no_hold_until),
      resumeOnReturn: r.resume_on_return ? (Number(r.resume_on_return) as 1 | 2) : null,
      breakBy: r.break_by ? (Number(r.break_by) as 1 | 2) : null,
      updatedAt: Number(r.updated_at),
    };
  }

  private getCurrentMedia(): MediaInfo | null {
    const r = this.sql.exec('SELECT media_json FROM playback WHERE id = 1').one();
    return r && r.media_json ? JSON.parse(r.media_json) : null;
  }

  private getCurrentQueue(): QueueInfo | null {
    const r = this.sql.exec('SELECT queue_json FROM playback WHERE id = 1').one();
    return r && r.queue_json ? JSON.parse(r.queue_json) : null;
  }

  private savePlaybackState(pb: PlaybackState, media?: MediaInfo | null, queue?: QueueInfo | null): void {
    if (media !== undefined) {
      const mediaJson = media ? JSON.stringify(media) : null;
      const queueJson = queue ? JSON.stringify(queue) : null;
      this.sql.exec(
        `UPDATE playback SET
          media_id = ?,
          media_json = ?,
          queue_json = ?,
          phase = ?,
          want_play = ?,
          position = ?,
          start_at = ?,
          version = ?,
          no_hold_until = ?,
          resume_on_return = ?,
          break_by = ?,
          updated_at = ?
        WHERE id = 1`,
        pb.mediaId,
        mediaJson,
        queueJson,
        pb.phase,
        pb.wantPlay ? 1 : 0,
        pb.position,
        pb.startAt,
        pb.version,
        pb.noHoldUntil,
        pb.resumeOnReturn,
        pb.breakBy,
        pb.updatedAt
      );
    } else {
      this.sql.exec(
        `UPDATE playback SET
          media_id = ?,
          phase = ?,
          want_play = ?,
          position = ?,
          start_at = ?,
          version = ?,
          no_hold_until = ?,
          resume_on_return = ?,
          break_by = ?,
          updated_at = ?
        WHERE id = 1`,
        pb.mediaId,
        pb.phase,
        pb.wantPlay ? 1 : 0,
        pb.position,
        pb.startAt,
        pb.version,
        pb.noHoldUntil,
        pb.resumeOnReturn,
        pb.breakBy,
        pb.updatedAt
      );
    }
  }

  private saveHistorySession(media: MediaInfo, pos: number, watchedSec: number, ended: boolean = false): void {
    saveHistorySession(this.sql, media, pos, watchedSec, ended, 'segment');
  }

  private getRoomSettings(): RoomSettings {
    const r = this.sql.exec("SELECT v FROM meta WHERE k = 'settings_json'").one();
    if (!r) return { ...DEFAULT_ROOM_SETTINGS, forceTurnRelay: true };
    try {
      const parsed = JSON.parse(String(r.v));
      return {
        ...DEFAULT_ROOM_SETTINGS,
        ...parsed,
        forceTurnRelay: typeof parsed?.forceTurnRelay === 'boolean' ? parsed.forceTurnRelay : true,
      };
    } catch {
      return { ...DEFAULT_ROOM_SETTINGS, forceTurnRelay: true };
    }
  }

  private buildWelcomeSnapshot(youPid: 1 | 2): ServerMessage {
    const profiles = getProfiles(this.sql);
    const you = profiles.find((p) => p.id === youPid) || profiles[0];
    const seats = getSeatsState(this.sql);
    const playback = this.getPlaybackState();
    const media = this.getCurrentMedia();
    const settings = this.getRoomSettings();
    const chat = getRecentChat(this.sql, 100);
    const playlistsMeta = getPlaylistsMeta(this.sql);
    const plans = getPlans(this.sql);
    const continueWatching = getContinueWatching(this.sql, 10);
    const nudgeRows = this.sql.exec('SELECT * FROM nudges WHERE to_id = ? AND seen = 0', youPid).toArray();
    const nudges = nudgeRows.map((r: any) => ({
      id: Number(r.id),
      fromId: Number(r.from_id) as 1 | 2,
      toId: Number(r.to_id) as 1 | 2,
      ts: Number(r.ts),
      seen: false,
    }));
    if (nudges.length > 0) {
      this.sql.exec('UPDATE nudges SET seen = 1 WHERE to_id = ?', youPid);
    }

    return {
      t: 'welcome',
      v: 1,
      serverNow: Date.now(),
      you,
      profiles,
      seats,
      playback,
      media,
      settings,
      chat,
      playlistsMeta,
      plans,
      continueWatching,
      nudges,
    };
  }

  // -------------------------------------------------------------
  // BROADCAST & SEND HELPERS
  // -------------------------------------------------------------

  private broadcast(msg: ServerMessage): void {
    const str = JSON.stringify(msg);
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      try {
        ws.send(str);
      } catch {}
    }
  }

  private sendToProfile(pid: 1 | 2, msg: ServerMessage): void {
    const str = JSON.stringify(msg);
    const sockets = this.ctx.getWebSockets(`p${pid}`);
    for (const ws of sockets) {
      try {
        ws.send(str);
      } catch {}
    }
  }

  // -------------------------------------------------------------
  // BACKUP EXPORT & IMPORT
  // -------------------------------------------------------------

  private exportRoomData(): any {
    return exportRoomData(this.sql);
  }

  private importRoomData(data: any): void {
    importRoomData(this.sql, data, this.ctx.storage);
  }
}
