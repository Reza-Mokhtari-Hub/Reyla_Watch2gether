/**
 * Smart In-App Notification Center backend module for ReyLa 2.0 (Phase 4).
 * Purely SQLite-backed, per-profile isolated, deduplicated via dedupe_key,
 * supports per-type user preferences and visibility-gated upcoming plan reminders.
 * Zero Web Push, zero background worker timers, zero WebSocket/RTC coupling.
 */

import { queryOne } from './db';
import type { HttpRateLimiter } from './lounge';

export const NOTIFICATION_TYPES = [
  'lounge_message',
  'pitch_created',
  'pitch_accepted',
  'pitch_match',
  'moment_created',
  'plan_rsvp',
  'plan_time_proposal',
  'plan_upcoming',
  'nudge',
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
const VALID_NOTIFICATION_TYPE_SET = new Set<string>(NOTIFICATION_TYPES);

export type NotificationPrefs = Record<NotificationType, boolean>;

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  lounge_message: true,
  pitch_created: true,
  pitch_accepted: true,
  pitch_match: true,
  moment_created: true,
  plan_rsvp: true,
  plan_time_proposal: true,
  plan_upcoming: true,
  nudge: true,
};

export interface NotificationDTO {
  id: string;
  profileId: 1 | 2;
  type: NotificationType;
  title: string;
  body: string | null;
  refType: string | null;
  refId: string | null;
  actorId: 1 | 2 | null;
  readAt: number | null;
  createdAt: number;
}

function jsonRes(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function prefsMetaKey(profileId: 1 | 2): string {
  return `notification_prefs_${profileId}`;
}

export function getNotificationPrefs(sql: any, profileId: 1 | 2): NotificationPrefs {
  const row = queryOne(sql.exec('SELECT v FROM meta WHERE k = ?', prefsMetaKey(profileId)));
  if (!row || typeof row.v !== 'string') {
    return { ...DEFAULT_NOTIFICATION_PREFS };
  }
  try {
    const parsed = JSON.parse(row.v);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_NOTIFICATION_PREFS };
    }
    const merged: NotificationPrefs = { ...DEFAULT_NOTIFICATION_PREFS };
    for (const key of NOTIFICATION_TYPES) {
      if (typeof parsed[key] === 'boolean') {
        merged[key] = parsed[key];
      }
    }
    return merged;
  } catch {
    return { ...DEFAULT_NOTIFICATION_PREFS };
  }
}

export function updateNotificationPrefs(
  sql: any,
  profileId: 1 | 2,
  patch: Record<string, unknown>
): NotificationPrefs {
  const current = getNotificationPrefs(sql, profileId);
  const next: NotificationPrefs = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (VALID_NOTIFICATION_TYPE_SET.has(k) && typeof v === 'boolean') {
      next[k as NotificationType] = v;
    }
  }
  sql.exec(
    'INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v',
    prefsMetaKey(profileId),
    JSON.stringify(next)
  );
  return next;
}

export function getProfileName(sql: any, profileId: 1 | 2): string {
  const row = queryOne(sql.exec('SELECT name FROM profiles WHERE id = ?', profileId));
  if (row && typeof row.name === 'string' && row.name.trim()) {
    return row.name.trim();
  }
  return profileId === 1 ? 'پروفایل ۱' : 'پروفایل ۲';
}

function mapNotificationRow(r: any): NotificationDTO {
  return {
    id: String(r.id),
    profileId: Number(r.profile_id) === 2 ? 2 : 1,
    type: VALID_NOTIFICATION_TYPE_SET.has(String(r.type))
      ? (String(r.type) as NotificationType)
      : 'lounge_message',
    title: String(r.title),
    body: r.body ? String(r.body) : null,
    refType: r.ref_type ? String(r.ref_type) : null,
    refId: r.ref_id ? String(r.ref_id) : null,
    actorId: r.actor_id === 1 || r.actor_id === 2 ? (Number(r.actor_id) as 1 | 2) : null,
    readAt: r.read_at !== null && r.read_at !== undefined ? Number(r.read_at) : null,
    createdAt: Number(r.created_at),
  };
}

type PushHookFn = (notif: NotificationDTO) => void;
const pushHooksBySql = new WeakMap<object, PushHookFn>();

export function registerNotificationPushHook(sql: object, fn: PushHookFn): void {
  if (sql && typeof sql === 'object') {
    pushHooksBySql.set(sql, fn);
  }
}

export function createNotification(
  sql: any,
  input: {
    id?: string;
    profileId: 1 | 2;
    type: NotificationType;
    title: string;
    body?: string | null;
    refType?: string | null;
    refId?: string | null;
    actorId?: 1 | 2 | null;
    dedupeKey?: string | null;
    now?: number;
  },
  nowOverride?: number
): NotificationDTO | null {
  if (!VALID_NOTIFICATION_TYPE_SET.has(input.type)) return null;
  if (input.profileId !== 1 && input.profileId !== 2) return null;

  // Never notify actor about their own action
  if (input.actorId === input.profileId) return null;

  // Respect user's per-type enable/disable settings
  const prefs = getNotificationPrefs(sql, input.profileId);
  if (!prefs[input.type]) {
    return null;
  }

  const now = nowOverride ?? input.now ?? Date.now();
  const cleanTitle = input.title.trim().slice(0, 150);
  if (!cleanTitle) return null;

  const cleanBody = input.body ? input.body.trim().slice(0, 300) : null;
  const dedupeKey = input.dedupeKey ? input.dedupeKey.trim().slice(0, 160) : null;

  if (dedupeKey) {
    const existing = queryOne(
      sql.exec(
        'SELECT * FROM notifications WHERE profile_id = ? AND dedupe_key = ? LIMIT 1',
        input.profileId,
        dedupeKey
      )
    );
    if (existing) {
      return null;
    }
  }

  const id =
    typeof input.id === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(input.id)
      ? input.id
      : `ntf_${now}_${Math.random().toString(36).slice(2, 8)}`;

  sql.exec(
    `INSERT OR IGNORE INTO notifications (
      id, profile_id, type, title, body, ref_type, ref_id, actor_id, dedupe_key, read_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    id,
    input.profileId,
    input.type,
    cleanTitle,
    cleanBody,
    input.refType || null,
    input.refId || null,
    input.actorId === 1 || input.actorId === 2 ? input.actorId : null,
    dedupeKey,
    now
  );

  const row = queryOne(sql.exec('SELECT * FROM notifications WHERE id = ?', id));
  if (!row) return null;
  const dto = mapNotificationRow(row);
  const hook = sql && typeof sql === 'object' ? pushHooksBySql.get(sql) : undefined;
  if (hook) {
    try {
      hook(dto);
    } catch {}
  }
  return dto;
}

/**
 * Checks upcoming plans starting within the next 60 minutes for active-user reminders.
 * Strictly triggered in-app while the user is active & visible — never uses timers/alarms.
 */
export function checkUpcomingPlanReminders(
  sql: any,
  profileId: 1 | 2,
  now: number = Date.now(),
  windowMs: number = 60 * 60 * 1000
): number {
  const horizon = now + Math.max(60_000, Math.min(24 * 3600_000, windowMs));
  const rows = sql
    .exec(
      `SELECT p.id, p.title, p.starts_at, r.status AS my_rsvp
       FROM plans p
       LEFT JOIN plan_rsvps r ON r.plan_id = p.id AND r.profile_id = ?
       WHERE p.starts_at >= ? AND p.starts_at <= ?`,
      profileId,
      now,
      horizon
    )
    .toArray();

  let created = 0;
  for (const r of rows) {
    if (r.my_rsvp === 'decline') continue;
    const mins = Math.max(1, Math.round((Number(r.starts_at) - now) / 60_000));
    const inserted = createNotification(sql, {
      profileId,
      type: 'plan_upcoming',
      title: `یادآور قرار نزدیک: ${String(r.title)}`,
      body: `حدود ${mins} دقیقه دیگر قرار تماشای شما شروع می‌شود.`,
      refType: 'calendar',
      refId: String(r.id),
      actorId: null,
      dedupeKey: `plan_up:${String(r.id)}:${Number(r.starts_at)}`,
      now,
    });
    if (inserted) created++;
  }
  return created;
}

export function getNotificationUnreadCount(sql: any, profileId: 1 | 2): number {
  const row = queryOne(
    sql.exec('SELECT COUNT(*) AS cnt FROM notifications WHERE profile_id = ? AND read_at IS NULL', profileId)
  );
  return Number(row?.cnt || 0);
}

export function queryNotifications(
  sql: any,
  profileId: 1 | 2,
  opts: { cursor?: string | null; limit?: number; unreadOnly?: boolean } = {}
) {
  const limit = Math.max(1, Math.min(50, Math.floor(opts.limit ?? 25)));
  const whereClauses = ['profile_id = ?'];
  const params: any[] = [profileId];

  if (opts.unreadOnly) {
    whereClauses.push('read_at IS NULL');
  }

  if (opts.cursor) {
    const sep = opts.cursor.indexOf(':');
    if (sep <= 0) throw new Error('invalid_cursor');
    const cTime = Number(opts.cursor.slice(0, sep));
    const cId = opts.cursor.slice(sep + 1);
    if (!Number.isFinite(cTime) || !cId) throw new Error('invalid_cursor');
    whereClauses.push('(created_at < ? OR (created_at = ? AND id < ?))');
    params.push(cTime, cTime, cId);
  }

  const rows = sql
    .exec(
      `SELECT * FROM notifications
       WHERE ${whereClauses.join(' AND ')}
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      ...params,
      limit + 1
    )
    .toArray();

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && last ? `${Number(last.created_at)}:${String(last.id)}` : null;

  return {
    items: pageRows.map(mapNotificationRow),
    unreadCount: getNotificationUnreadCount(sql, profileId),
    nextCursor,
    hasMore,
    prefs: getNotificationPrefs(sql, profileId),
  };
}

export function markNotificationRead(
  sql: any,
  notifId: string,
  profileId: 1 | 2,
  now: number = Date.now()
): { ok: true; unreadCount: number } | { ok: false; status: number; error: string } {
  const existing = queryOne(sql.exec('SELECT id, profile_id, read_at FROM notifications WHERE id = ?', notifId));
  if (!existing) {
    return { ok: false, status: 404, error: 'notification_not_found' };
  }
  if (Number(existing.profile_id) !== profileId) {
    return { ok: false, status: 403, error: 'forbidden' };
  }
  if (existing.read_at === null || existing.read_at === undefined) {
    sql.exec('UPDATE notifications SET read_at = ? WHERE id = ? AND profile_id = ?', now, notifId, profileId);
  }
  return { ok: true, unreadCount: getNotificationUnreadCount(sql, profileId) };
}

export function markAllNotificationsRead(
  sql: any,
  profileId: 1 | 2,
  now: number = Date.now()
): { ok: true; unreadCount: number } {
  sql.exec('UPDATE notifications SET read_at = ? WHERE profile_id = ? AND read_at IS NULL', now, profileId);
  return { ok: true, unreadCount: 0 };
}

export function deleteNotification(
  sql: any,
  notifId: string,
  profileId: 1 | 2
): { ok: true; unreadCount: number } | { ok: false; status: number; error: string } {
  const existing = queryOne(sql.exec('SELECT id, profile_id FROM notifications WHERE id = ?', notifId));
  if (!existing) {
    return { ok: false, status: 404, error: 'notification_not_found' };
  }
  if (Number(existing.profile_id) !== profileId) {
    return { ok: false, status: 403, error: 'forbidden' };
  }
  sql.exec('DELETE FROM notifications WHERE id = ? AND profile_id = ?', notifId, profileId);
  return { ok: true, unreadCount: getNotificationUnreadCount(sql, profileId) };
}

export async function handleNotificationsRequest(
  request: Request,
  url: URL,
  sql: any,
  profileId: 1 | 2 | null,
  limiter: HttpRateLimiter
): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/notifications')) return null;

  if (profileId !== 1 && profileId !== 2) {
    return jsonRes({ error: 'profile_required' }, 403);
  }

  // GET /api/notifications/summary
  if (url.pathname === '/api/notifications/summary' && request.method === 'GET') {
    if (url.searchParams.get('checkUpcoming') === '1') {
      checkUpcomingPlanReminders(sql, profileId);
    }
    return jsonRes({ unreadCount: getNotificationUnreadCount(sql, profileId) }, 200);
  }

  // GET /api/notifications/prefs
  if (url.pathname === '/api/notifications/prefs' && request.method === 'GET') {
    return jsonRes({ prefs: getNotificationPrefs(sql, profileId) }, 200);
  }

  // PATCH /api/notifications/prefs
  if (url.pathname === '/api/notifications/prefs' && request.method === 'PATCH') {
    if (!limiter.allow(`notif_prefs:${profileId}`, 20, 10_000)) {
      return jsonRes({ error: 'rate_limited' }, 429);
    }
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return jsonRes({ error: 'invalid_json' }, 400);
    }
    const targetPatch =
      body.prefs && typeof body.prefs === 'object' && !Array.isArray(body.prefs) ? body.prefs : body;
    const prefs = updateNotificationPrefs(sql, profileId, targetPatch);
    return jsonRes({ ok: true, prefs }, 200);
  }

  // POST /api/notifications/read-all
  if (url.pathname === '/api/notifications/read-all' && request.method === 'POST') {
    const res = markAllNotificationsRead(sql, profileId);
    return jsonRes(res, 200);
  }

  // GET /api/notifications
  if (url.pathname === '/api/notifications' && request.method === 'GET') {
    if (url.searchParams.get('checkUpcoming') === '1') {
      checkUpcomingPlanReminders(sql, profileId);
    }

    const limitRaw = url.searchParams.get('limit');
    let limit: number | undefined;
    if (limitRaw !== null && limitRaw !== '') {
      if (!/^\d+$/.test(limitRaw)) return jsonRes({ error: 'invalid_limit' }, 400);
      limit = Number(limitRaw);
      if (limit < 1 || limit > 50) return jsonRes({ error: 'invalid_limit' }, 400);
    }

    const unreadOnly = url.searchParams.get('unreadOnly') === '1';
    const cursor = url.searchParams.get('cursor');

    try {
      const data = queryNotifications(sql, profileId, { cursor, limit, unreadOnly });
      return jsonRes(data, 200);
    } catch (err: any) {
      if (err?.message === 'invalid_cursor') {
        return jsonRes({ error: 'invalid_cursor' }, 400);
      }
      throw err;
    }
  }

  // POST /api/notifications/:id/read
  const readMatch = url.pathname.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (readMatch && request.method === 'POST') {
    const notifId = decodeURIComponent(readMatch[1]);
    const res = markNotificationRead(sql, notifId, profileId);
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes(res, 200);
  }

  // DELETE /api/notifications/:id
  const itemMatch = url.pathname.match(/^\/api\/notifications\/([^/]+)$/);
  if (itemMatch && request.method === 'DELETE') {
    const notifId = decodeURIComponent(itemMatch[1]);
    const res = deleteNotification(sql, notifId, profileId);
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes(res, 200);
  }

  return jsonRes({ error: 'not_found' }, 404);
}
