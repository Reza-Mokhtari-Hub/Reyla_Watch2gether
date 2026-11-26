/**
 * Independent Couple Lounge Chat API module for ReyLa 2.0.
 * Persistent 2-profile chat with replies, edits, soft-delete, reactions, spoilers,
 * incremental polling (since=), cursor pagination, and read receipts.
 */

import { queryOne } from './db';
import { createNotification, getProfileName } from './notifications';

export const ALLOWED_LOUNGE_REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👏', '🍿', '🥰'] as const;
const ALLOWED_REACTION_SET = new Set<string>(ALLOWED_LOUNGE_REACTIONS);

export interface LoungeReplySnippet {
  id: string;
  senderId: 1 | 2;
  body: string;
  isSpoiler: boolean;
  deleted: boolean;
}

export interface LoungeMessageDTO {
  id: string;
  senderId: 1 | 2;
  body: string;
  replyToId: string | null;
  replyTo: LoungeReplySnippet | null;
  isSpoiler: boolean;
  reactions: Record<string, Array<1 | 2>>;
  createdAt: number;
  editedAt: number | null;
  deletedAt: number | null;
  updatedAt: number;
}

export interface LoungeSummary {
  unreadCount: number;
  partnerLastReadAt: number;
  myLastReadAt: number;
  latestUpdatedAt: number;
  lastMessage: LoungeMessageDTO | null;
}

export class HttpRateLimiter {
  private windows = new Map<string, number[]>();

  public allow(key: string, max: number, windowMs: number, now: number = Date.now()): boolean {
    let arr = this.windows.get(key);
    if (!arr) {
      arr = [];
      this.windows.set(key, arr);
    }
    const threshold = now - windowMs;
    while (arr.length > 0 && arr[0] <= threshold) {
      arr.shift();
    }
    if (arr.length >= max) {
      return false;
    }
    arr.push(now);
    return true;
  }
}

function jsonRes(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function sanitizeText(raw: string): string {
  // Remove ASCII control characters except tab/newline
  return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
}

function parseReactionsJson(raw: unknown): Record<string, Array<1 | 2>> {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, Array<1 | 2>> = {};
    for (const [emoji, list] of Object.entries(parsed)) {
      if (Array.isArray(list)) {
        const clean = list.filter((p): p is 1 | 2 => p === 1 || p === 2);
        if (clean.length > 0) out[emoji] = Array.from(new Set(clean));
      }
    }
    return out;
  } catch {
    return {};
  }
}

function mapLoungeRow(r: any): LoungeMessageDTO {
  const deletedAt = r.deleted_at !== null && r.deleted_at !== undefined ? Number(r.deleted_at) : null;
  const replyTo: LoungeReplySnippet | null = r.reply_id
    ? {
        id: String(r.reply_id),
        senderId: Number(r.reply_sender_id) === 2 ? 2 : 1,
        body: r.reply_deleted_at ? '' : String(r.reply_body || ''),
        isSpoiler: Boolean(r.reply_is_spoiler) && !r.reply_deleted_at,
        deleted: Boolean(r.reply_deleted_at),
      }
    : null;

  return {
    id: String(r.id),
    senderId: Number(r.sender_id) === 2 ? 2 : 1,
    body: deletedAt ? '' : String(r.body || ''),
    replyToId: r.reply_to_id ? String(r.reply_to_id) : null,
    replyTo,
    isSpoiler: deletedAt ? false : Boolean(r.is_spoiler),
    reactions: deletedAt ? {} : parseReactionsJson(r.reactions_json),
    createdAt: Number(r.created_at),
    editedAt: r.edited_at !== null && r.edited_at !== undefined ? Number(r.edited_at) : null,
    deletedAt,
    updatedAt: Number(r.updated_at),
  };
}

const SELECT_LOUNGE_WITH_REPLY = `
  SELECT
    m.*,
    r.id AS reply_id,
    r.sender_id AS reply_sender_id,
    r.body AS reply_body,
    r.is_spoiler AS reply_is_spoiler,
    r.deleted_at AS reply_deleted_at
  FROM lounge_messages m
  LEFT JOIN lounge_messages r ON m.reply_to_id = r.id
`;

export function getLoungeSummary(sql: any, viewerId: 1 | 2): LoungeSummary {
  const partnerId: 1 | 2 = viewerId === 1 ? 2 : 1;

  const myReadRow = queryOne(
    sql.exec('SELECT last_read_at FROM lounge_read_state WHERE profile_id = ?', viewerId)
  );
  const partnerReadRow = queryOne(
    sql.exec('SELECT last_read_at FROM lounge_read_state WHERE profile_id = ?', partnerId)
  );

  const myLastReadAt = Number(myReadRow?.last_read_at || 0);
  const partnerLastReadAt = Number(partnerReadRow?.last_read_at || 0);

  const unreadRow = queryOne(
    sql.exec(
      `SELECT COUNT(*) AS cnt FROM lounge_messages
       WHERE sender_id = ? AND deleted_at IS NULL AND created_at > ?`,
      partnerId,
      myLastReadAt
    )
  );

  const maxUpdatedRow = queryOne(sql.exec('SELECT MAX(updated_at) AS max_u FROM lounge_messages'));
  const latestUpdatedAt = Number(maxUpdatedRow?.max_u || 0);

  const lastRow = queryOne(
    sql.exec(`${SELECT_LOUNGE_WITH_REPLY} ORDER BY m.created_at DESC, m.id DESC LIMIT 1`)
  );

  return {
    unreadCount: Number(unreadRow?.cnt || 0),
    partnerLastReadAt,
    myLastReadAt,
    latestUpdatedAt,
    lastMessage: lastRow ? mapLoungeRow(lastRow) : null,
  };
}

export function getLoungeMessageById(sql: any, id: string): LoungeMessageDTO | null {
  const row = queryOne(sql.exec(`${SELECT_LOUNGE_WITH_REPLY} WHERE m.id = ? LIMIT 1`, id));
  return row ? mapLoungeRow(row) : null;
}

export function createLoungeMessage(
  sql: any,
  senderId: 1 | 2,
  input: { id?: string; body: unknown; replyToId?: unknown; isSpoiler?: unknown },
  now: number = Date.now()
): { ok: true; message: LoungeMessageDTO } | { ok: false; status: number; error: string } {
  if (typeof input.body !== 'string') {
    return { ok: false, status: 400, error: 'invalid_body' };
  }
  const cleanBody = sanitizeText(input.body);
  if (!cleanBody || cleanBody.length > 2000) {
    return { ok: false, status: 400, error: cleanBody ? 'body_too_long' : 'empty_body' };
  }

  if (input.isSpoiler !== undefined && typeof input.isSpoiler !== 'boolean') {
    return { ok: false, status: 400, error: 'invalid_spoiler' };
  }
  const isSpoiler = Boolean(input.isSpoiler);

  let replyToId: string | null = null;
  if (input.replyToId !== undefined && input.replyToId !== null && input.replyToId !== '') {
    if (typeof input.replyToId !== 'string') {
      return { ok: false, status: 400, error: 'invalid_reply_to' };
    }
    const parent = queryOne(sql.exec('SELECT id FROM lounge_messages WHERE id = ?', input.replyToId));
    if (!parent) {
      return { ok: false, status: 404, error: 'reply_target_not_found' };
    }
    replyToId = String(parent.id);
  }

  const msgId =
    typeof input.id === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(input.id)
      ? input.id
      : `lm_${now}_${Math.random().toString(36).slice(2, 8)}`;

  sql.exec(
    `INSERT INTO lounge_messages (
      id, sender_id, body, reply_to_id, is_spoiler, reactions_json, created_at, edited_at, deleted_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, '{}', ?, NULL, NULL, ?)`,
    msgId,
    senderId,
    cleanBody,
    replyToId,
    isSpoiler ? 1 : 0,
    now,
    now
  );

  // Sending advances sender's read marker cleanly
  sql.exec(
    `INSERT INTO lounge_read_state (profile_id, last_read_message_id, last_read_at, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(profile_id) DO UPDATE SET
       last_read_message_id = CASE WHEN excluded.last_read_at >= lounge_read_state.last_read_at THEN excluded.last_read_message_id ELSE lounge_read_state.last_read_message_id END,
       last_read_at = MAX(lounge_read_state.last_read_at, excluded.last_read_at),
       updated_at = ?`,
    senderId,
    msgId,
    now,
    now,
    now
  );

  const created = getLoungeMessageById(sql, msgId)!;
  const partnerId: 1 | 2 = senderId === 1 ? 2 : 1;
  const senderName = getProfileName(sql, senderId);
  createNotification(
    sql,
    {
      profileId: partnerId,
      type: 'lounge_message',
      title: `پیام جدید از ${senderName} در لانژ`,
      body: isSpoiler ? 'حاوی اسپویل فیلم' : cleanBody.slice(0, 120),
      refType: 'lounge',
      refId: msgId,
      actorId: senderId,
      dedupeKey: `lounge:${msgId}`,
    },
    now
  );
  return { ok: true, message: created };
}

export function editLoungeMessage(
  sql: any,
  messageId: string,
  viewerId: 1 | 2,
  input: { body?: unknown; isSpoiler?: unknown },
  now: number = Date.now()
): { ok: true; message: LoungeMessageDTO } | { ok: false; status: number; error: string } {
  const existing = queryOne(sql.exec('SELECT * FROM lounge_messages WHERE id = ?', messageId));
  if (!existing) {
    return { ok: false, status: 404, error: 'message_not_found' };
  }
  if (Number(existing.sender_id) !== viewerId) {
    return { ok: false, status: 403, error: 'forbidden' };
  }
  if (existing.deleted_at !== null && existing.deleted_at !== undefined) {
    return { ok: false, status: 400, error: 'message_deleted' };
  }

  let nextBody = String(existing.body);
  if (input.body !== undefined) {
    if (typeof input.body !== 'string') {
      return { ok: false, status: 400, error: 'invalid_body' };
    }
    const clean = sanitizeText(input.body);
    if (!clean || clean.length > 2000) {
      return { ok: false, status: 400, error: clean ? 'body_too_long' : 'empty_body' };
    }
    nextBody = clean;
  }

  let nextSpoiler = Boolean(existing.is_spoiler);
  if (input.isSpoiler !== undefined) {
    if (typeof input.isSpoiler !== 'boolean') {
      return { ok: false, status: 400, error: 'invalid_spoiler' };
    }
    nextSpoiler = input.isSpoiler;
  }

  sql.exec(
    'UPDATE lounge_messages SET body = ?, is_spoiler = ?, edited_at = ?, updated_at = ? WHERE id = ?',
    nextBody,
    nextSpoiler ? 1 : 0,
    now,
    now,
    messageId
  );

  return { ok: true, message: getLoungeMessageById(sql, messageId)! };
}

export function softDeleteLoungeMessage(
  sql: any,
  messageId: string,
  viewerId: 1 | 2,
  now: number = Date.now()
): { ok: true; message: LoungeMessageDTO } | { ok: false; status: number; error: string } {
  const existing = queryOne(sql.exec('SELECT * FROM lounge_messages WHERE id = ?', messageId));
  if (!existing) {
    return { ok: false, status: 404, error: 'message_not_found' };
  }
  if (Number(existing.sender_id) !== viewerId) {
    return { ok: false, status: 403, error: 'forbidden' };
  }
  if (existing.deleted_at !== null && existing.deleted_at !== undefined) {
    return { ok: true, message: getLoungeMessageById(sql, messageId)! };
  }

  sql.exec(
    "UPDATE lounge_messages SET body = '', is_spoiler = 0, reactions_json = '{}', deleted_at = ?, updated_at = ? WHERE id = ?",
    now,
    now,
    messageId
  );

  return { ok: true, message: getLoungeMessageById(sql, messageId)! };
}

export function toggleLoungeReaction(
  sql: any,
  messageId: string,
  viewerId: 1 | 2,
  emoji: unknown,
  now: number = Date.now()
): { ok: true; message: LoungeMessageDTO } | { ok: false; status: number; error: string } {
  if (typeof emoji !== 'string' || !ALLOWED_REACTION_SET.has(emoji)) {
    return { ok: false, status: 400, error: 'invalid_emoji' };
  }

  const existing = queryOne(sql.exec('SELECT * FROM lounge_messages WHERE id = ?', messageId));
  if (!existing) {
    return { ok: false, status: 404, error: 'message_not_found' };
  }
  if (existing.deleted_at !== null && existing.deleted_at !== undefined) {
    return { ok: false, status: 400, error: 'message_deleted' };
  }

  const reactions = parseReactionsJson(existing.reactions_json);
  const current = reactions[emoji] || [];
  if (current.includes(viewerId)) {
    const filtered = current.filter((p) => p !== viewerId);
    if (filtered.length > 0) reactions[emoji] = filtered;
    else delete reactions[emoji];
  } else {
    reactions[emoji] = [...current, viewerId];
  }

  sql.exec(
    'UPDATE lounge_messages SET reactions_json = ?, updated_at = ? WHERE id = ?',
    JSON.stringify(reactions),
    now,
    messageId
  );

  return { ok: true, message: getLoungeMessageById(sql, messageId)! };
}

export function markLoungeRead(
  sql: any,
  viewerId: 1 | 2,
  input: { lastReadMessageId?: unknown; readAt?: unknown },
  now: number = Date.now()
): { ok: true; unreadCount: number; lastReadAt: number } {
  let targetAt = now;
  let targetId: string | null = null;

  if (typeof input.lastReadMessageId === 'string' && input.lastReadMessageId) {
    const msgRow = queryOne(
      sql.exec('SELECT id, created_at FROM lounge_messages WHERE id = ?', input.lastReadMessageId)
    );
    if (msgRow) {
      targetId = String(msgRow.id);
      targetAt = Math.max(Number(msgRow.created_at), typeof input.readAt === 'number' && Number.isFinite(input.readAt) ? input.readAt : 0);
    }
  } else if (typeof input.readAt === 'number' && Number.isFinite(input.readAt) && input.readAt > 0) {
    targetAt = Math.min(now, Math.floor(input.readAt));
  }

  sql.exec(
    `INSERT INTO lounge_read_state (profile_id, last_read_message_id, last_read_at, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(profile_id) DO UPDATE SET
       last_read_message_id = COALESCE(excluded.last_read_message_id, lounge_read_state.last_read_message_id),
       last_read_at = MAX(lounge_read_state.last_read_at, excluded.last_read_at),
       updated_at = ?`,
    viewerId,
    targetId,
    targetAt,
    now,
    now
  );

  const summary = getLoungeSummary(sql, viewerId);
  return {
    ok: true,
    unreadCount: summary.unreadCount,
    lastReadAt: summary.myLastReadAt,
  };
}

export function queryLoungeMessages(
  sql: any,
  viewerId: 1 | 2,
  opts: { since?: number; cursor?: string | null; limit?: number; q?: string }
) {
  const summary = getLoungeSummary(sql, viewerId);
  const now = Date.now();

  // Incremental delta mode (never re-downloads older messages)
  if (opts.since !== undefined) {
    const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 100)));
    const rows = sql
      .exec(
        `${SELECT_LOUNGE_WITH_REPLY}
         WHERE m.updated_at > ?
         ORDER BY m.updated_at ASC, m.id ASC
         LIMIT ?`,
        opts.since,
        limit
      )
      .toArray();

    const deltaMessages = rows.map(mapLoungeRow);
    return {
      mode: 'delta' as const,
      deltaMessages,
      ...summary,
      serverNow: now,
    };
  }

  // Page / search mode (returns chronological slice newest-end)
  const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 40)));
  const whereClauses: string[] = [];
  const params: any[] = [];

  if (opts.cursor) {
    const sep = opts.cursor.indexOf(':');
    if (sep <= 0) {
      throw new Error('invalid_cursor');
    }
    const cTime = Number(opts.cursor.slice(0, sep));
    const cId = opts.cursor.slice(sep + 1);
    if (!Number.isFinite(cTime) || !cId) {
      throw new Error('invalid_cursor');
    }
    whereClauses.push('(m.created_at < ? OR (m.created_at = ? AND m.id < ?))');
    params.push(cTime, cTime, cId);
  }

  const cleanQ = opts.q?.trim();
  if (cleanQ) {
    const pattern = `%${cleanQ.replace(/[%_\\]/g, '\\$&')}%`;
    whereClauses.push("m.deleted_at IS NULL AND m.body LIKE ? ESCAPE '\\'");
    params.push(pattern);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
  const rows = sql
    .exec(
      `${SELECT_LOUNGE_WITH_REPLY}
       ${whereSql}
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT ?`,
      ...params,
      limit + 1
    )
    .toArray();

  const hasMore = rows.length > limit;
  const sliced = hasMore ? rows.slice(0, limit) : rows;
  const oldest = sliced[sliced.length - 1];
  const nextCursor = hasMore && oldest ? `${Number(oldest.created_at)}:${String(oldest.id)}` : null;

  // Chronological order for display
  const messages = sliced.reverse().map(mapLoungeRow);

  return {
    mode: 'page' as const,
    messages,
    nextCursor,
    hasMore,
    ...summary,
    serverNow: now,
  };
}

export async function handleLoungeRequest(
  request: Request,
  url: URL,
  sql: any,
  profileId: 1 | 2 | null,
  limiter: HttpRateLimiter
): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/lounge')) return null;

  if (profileId !== 1 && profileId !== 2) {
    return jsonRes({ error: 'profile_required' }, 403);
  }

  // GET /api/lounge/messages
  if (url.pathname === '/api/lounge/messages' && request.method === 'GET') {
    const limitRaw = url.searchParams.get('limit');
    let limit: number | undefined;
    if (limitRaw !== null && limitRaw !== '') {
      if (!/^\d+$/.test(limitRaw)) return jsonRes({ error: 'invalid_limit' }, 400);
      limit = Number(limitRaw);
      if (limit < 1 || limit > 100) return jsonRes({ error: 'invalid_limit' }, 400);
    }

    const sinceRaw = url.searchParams.get('since');
    let since: number | undefined;
    if (sinceRaw !== null && sinceRaw !== '') {
      if (!/^\d+$/.test(sinceRaw)) return jsonRes({ error: 'invalid_since' }, 400);
      since = Number(sinceRaw);
    }

    const cursor = url.searchParams.get('cursor');
    const q = (url.searchParams.get('q') || '').slice(0, 100);

    try {
      const data = queryLoungeMessages(sql, profileId, { since, cursor, limit, q });
      return jsonRes(data, 200);
    } catch (err: any) {
      if (err?.message === 'invalid_cursor') {
        return jsonRes({ error: 'invalid_cursor' }, 400);
      }
      throw err;
    }
  }

  // POST /api/lounge/messages
  if (url.pathname === '/api/lounge/messages' && request.method === 'POST') {
    if (!limiter.allow(`lounge_send:${profileId}`, 15, 10_000)) {
      return jsonRes({ error: 'rate_limited' }, 429);
    }
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object') {
      return jsonRes({ error: 'invalid_json' }, 400);
    }
    const res = createLoungeMessage(sql, profileId, body);
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes({ ok: true, message: res.message }, 201);
  }

  // POST /api/lounge/read
  if (url.pathname === '/api/lounge/read' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as any;
    const res = markLoungeRead(sql, profileId, body || {});
    return jsonRes(res, 200);
  }

  // POST /api/lounge/messages/:id/reactions
  const reactMatch = url.pathname.match(/^\/api\/lounge\/messages\/([^/]+)\/reactions$/);
  if (reactMatch && request.method === 'POST') {
    if (!limiter.allow(`lounge_react:${profileId}`, 30, 10_000)) {
      return jsonRes({ error: 'rate_limited' }, 429);
    }
    const msgId = decodeURIComponent(reactMatch[1]);
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object') return jsonRes({ error: 'invalid_json' }, 400);
    const res = toggleLoungeReaction(sql, msgId, profileId, body.emoji);
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes({ ok: true, message: res.message }, 200);
  }

  // PATCH & DELETE /api/lounge/messages/:id
  const msgMatch = url.pathname.match(/^\/api\/lounge\/messages\/([^/]+)$/);
  if (msgMatch) {
    const msgId = decodeURIComponent(msgMatch[1]);
    if (request.method === 'PATCH') {
      if (!limiter.allow(`lounge_edit:${profileId}`, 20, 10_000)) {
        return jsonRes({ error: 'rate_limited' }, 429);
      }
      const body = (await request.json().catch(() => null)) as any;
      if (!body || typeof body !== 'object') return jsonRes({ error: 'invalid_json' }, 400);
      const res = editLoungeMessage(sql, msgId, profileId, body);
      if (!res.ok) return jsonRes({ error: res.error }, res.status);
      return jsonRes({ ok: true, message: res.message }, 200);
    }
    if (request.method === 'DELETE') {
      const res = softDeleteLoungeMessage(sql, msgId, profileId);
      if (!res.ok) return jsonRes({ error: res.error }, res.status);
      return jsonRes({ ok: true, message: res.message }, 200);
    }
  }

  return jsonRes({ error: 'not_found' }, 404);
}
