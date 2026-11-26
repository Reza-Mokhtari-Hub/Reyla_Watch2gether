/**
 * Watch Moments ("لحظه‌های ما") backend module for ReyLa 2.0.
 * Manages saved cinema timestamps, moods, short notes, creator ownership,
 * read-only playback context lookup, and filtering.
 */

import { queryOne } from './db';
import { createNotification, getProfileName } from './notifications';
import type { HttpRateLimiter } from './lounge';

export const ALLOWED_MOMENT_MOODS = ['✨', '❤️', '😂', '😭', '🤯', '🔥', '🍿', '🥺'] as const;
const ALLOWED_MOOD_SET = new Set<string>(ALLOWED_MOMENT_MOODS);

export interface MomentDTO {
  id: string;
  title: string;
  itemId: string | null;
  timecodeSec: number;
  note: string;
  moodEmoji: string;
  createdBy: 1 | 2;
  createdAt: number;
  updatedAt: number;
  playlistName?: string | null;
  playlistEmoji?: string | null;
}

function jsonRes(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function sanitizeText(raw: string): string {
  return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
}

function mapMomentRow(r: any): MomentDTO {
  return {
    id: String(r.id),
    title: String(r.title),
    itemId: r.item_id ? String(r.item_id) : null,
    timecodeSec: Math.max(0, Math.floor(Number(r.timecode_sec || 0))),
    note: String(r.note),
    moodEmoji: String(r.mood_emoji || '✨'),
    createdBy: Number(r.created_by) === 2 ? 2 : 1,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    playlistName: r.playlist_name ? String(r.playlist_name) : null,
    playlistEmoji: r.playlist_emoji ? String(r.playlist_emoji) : null,
  };
}

/**
 * Read-only helper returning currently loaded playback media & estimated position from SQLite.
 * Used ONLY to pre-fill the Create Moment form without touching RoomScreen, SyncClient, or <video>.
 */
export function getReadOnlyPlaybackContext(sql: any, now: number = Date.now()) {
  const row = queryOne(
    sql.exec('SELECT media_json, phase, position, start_at FROM playback WHERE id = 1')
  );
  if (!row || !row.media_json) {
    return { active: false };
  }
  try {
    const media = JSON.parse(String(row.media_json));
    if (!media || !media.title) return { active: false };

    let pos = Math.max(0, Number(row.position || 0));
    if (row.phase === 'playing' && Number(row.start_at) > 0 && now > Number(row.start_at)) {
      pos += (now - Number(row.start_at)) / 1000;
    }

    return {
      active: true,
      title: String(media.title),
      itemId: media.itemId ? String(media.itemId) : null,
      timecodeSec: Math.max(0, Math.floor(pos)),
    };
  } catch {
    return { active: false };
  }
}

export function createMoment(
  sql: any,
  creatorId: 1 | 2,
  input: {
    id?: unknown;
    title?: unknown;
    itemId?: unknown;
    timecodeSec?: unknown;
    note?: unknown;
    moodEmoji?: unknown;
  },
  now: number = Date.now()
): { ok: true; moment: MomentDTO } | { ok: false; status: number; error: string } {
  if (typeof input.title !== 'string') {
    return { ok: false, status: 400, error: 'invalid_title' };
  }
  const cleanTitle = sanitizeText(input.title).slice(0, 150);
  if (!cleanTitle) {
    return { ok: false, status: 400, error: 'empty_title' };
  }

  if (typeof input.note !== 'string') {
    return { ok: false, status: 400, error: 'invalid_note' };
  }
  const cleanNote = sanitizeText(input.note);
  if (!cleanNote || cleanNote.length > 500) {
    return { ok: false, status: 400, error: cleanNote ? 'note_too_long' : 'empty_note' };
  }

  const timecodeNum = Number(input.timecodeSec ?? 0);
  if (!Number.isFinite(timecodeNum) || timecodeNum < 0 || timecodeNum > 86400) {
    return { ok: false, status: 400, error: 'invalid_timecode' };
  }
  const timecodeSec = Math.floor(timecodeNum);

  let moodEmoji = '✨';
  if (input.moodEmoji !== undefined && input.moodEmoji !== null && input.moodEmoji !== '') {
    if (typeof input.moodEmoji !== 'string' || !ALLOWED_MOOD_SET.has(input.moodEmoji)) {
      return { ok: false, status: 400, error: 'invalid_mood' };
    }
    moodEmoji = input.moodEmoji;
  }

  let itemId: string | null = null;
  if (input.itemId !== undefined && input.itemId !== null && input.itemId !== '') {
    if (typeof input.itemId !== 'string') {
      return { ok: false, status: 400, error: 'invalid_item_id' };
    }
    const itemRow = queryOne(sql.exec('SELECT id FROM items WHERE id = ?', input.itemId));
    if (!itemRow) {
      return { ok: false, status: 404, error: 'item_not_found' };
    }
    itemId = String(itemRow.id);
  }

  const momentId =
    typeof input.id === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(input.id)
      ? input.id
      : `mom_${now}_${Math.random().toString(36).slice(2, 8)}`;

  sql.exec(
    `INSERT INTO moments (id, title, item_id, timecode_sec, note, mood_emoji, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    momentId,
    cleanTitle,
    itemId,
    timecodeSec,
    cleanNote,
    moodEmoji,
    creatorId,
    now,
    now
  );

  const row = queryOne(
    sql.exec(
      `SELECT m.*, p.name AS playlist_name, p.emoji AS playlist_emoji
       FROM moments m
       LEFT JOIN items i ON m.item_id = i.id
       LEFT JOIN playlists p ON i.playlist_id = p.id
       WHERE m.id = ?`,
      momentId
    )
  );
  const moment = mapMomentRow(row);
  const partnerId: 1 | 2 = creatorId === 1 ? 2 : 1;
  const creatorName = getProfileName(sql, creatorId);
  createNotification(
    sql,
    {
      profileId: partnerId,
      type: 'moment_created',
      title: `${creatorName} یک لحظه جدید ثبت کرد: ${cleanTitle}`,
      body: `${moodEmoji} ${cleanNote.slice(0, 120)}`,
      refType: 'moment',
      refId: momentId,
      actorId: creatorId,
      dedupeKey: `moment:${momentId}`,
    },
    now
  );
  return { ok: true, moment };
}

export function updateMoment(
  sql: any,
  momentId: string,
  viewerId: 1 | 2,
  input: { note?: unknown; moodEmoji?: unknown; timecodeSec?: unknown; title?: unknown },
  now: number = Date.now()
): { ok: true; moment: MomentDTO } | { ok: false; status: number; error: string } {
  const existing = queryOne(sql.exec('SELECT * FROM moments WHERE id = ?', momentId));
  if (!existing) {
    return { ok: false, status: 404, error: 'moment_not_found' };
  }
  if (Number(existing.created_by) !== viewerId) {
    return { ok: false, status: 403, error: 'forbidden' };
  }

  let nextNote = String(existing.note);
  if (input.note !== undefined) {
    if (typeof input.note !== 'string') return { ok: false, status: 400, error: 'invalid_note' };
    const clean = sanitizeText(input.note);
    if (!clean || clean.length > 500) {
      return { ok: false, status: 400, error: clean ? 'note_too_long' : 'empty_note' };
    }
    nextNote = clean;
  }

  let nextTitle = String(existing.title);
  if (input.title !== undefined) {
    if (typeof input.title !== 'string') return { ok: false, status: 400, error: 'invalid_title' };
    const clean = sanitizeText(input.title).slice(0, 150);
    if (!clean) return { ok: false, status: 400, error: 'empty_title' };
    nextTitle = clean;
  }

  let nextMood = String(existing.mood_emoji || '✨');
  if (input.moodEmoji !== undefined) {
    if (typeof input.moodEmoji !== 'string' || !ALLOWED_MOOD_SET.has(input.moodEmoji)) {
      return { ok: false, status: 400, error: 'invalid_mood' };
    }
    nextMood = input.moodEmoji;
  }

  let nextTimecode = Number(existing.timecode_sec || 0);
  if (input.timecodeSec !== undefined) {
    const n = Number(input.timecodeSec);
    if (!Number.isFinite(n) || n < 0 || n > 86400) {
      return { ok: false, status: 400, error: 'invalid_timecode' };
    }
    nextTimecode = Math.floor(n);
  }

  sql.exec(
    'UPDATE moments SET title = ?, note = ?, mood_emoji = ?, timecode_sec = ?, updated_at = ? WHERE id = ?',
    nextTitle,
    nextNote,
    nextMood,
    nextTimecode,
    now,
    momentId
  );

  const row = queryOne(
    sql.exec(
      `SELECT m.*, p.name AS playlist_name, p.emoji AS playlist_emoji
       FROM moments m
       LEFT JOIN items i ON m.item_id = i.id
       LEFT JOIN playlists p ON i.playlist_id = p.id
       WHERE m.id = ?`,
      momentId
    )
  );
  return { ok: true, moment: mapMomentRow(row) };
}

export function deleteMoment(
  sql: any,
  momentId: string,
  viewerId: 1 | 2
): { ok: true } | { ok: false; status: number; error: string } {
  const existing = queryOne(sql.exec('SELECT created_by FROM moments WHERE id = ?', momentId));
  if (!existing) {
    return { ok: false, status: 404, error: 'moment_not_found' };
  }
  if (Number(existing.created_by) !== viewerId) {
    return { ok: false, status: 403, error: 'forbidden' };
  }
  sql.exec('DELETE FROM moments WHERE id = ?', momentId);
  return { ok: true };
}

export function queryMoments(
  sql: any,
  viewerId: 1 | 2,
  opts: {
    q?: string;
    title?: string;
    itemId?: string;
    createdBy?: 'all' | '1' | '2';
    sort?: 'newest' | 'oldest' | 'timecode';
    cursor?: number;
    limit?: number;
  } = {}
) {
  const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 30)));
  const offset = Math.max(0, Math.floor(opts.cursor ?? 0));

  const whereClauses: string[] = [];
  const params: any[] = [];

  if (opts.createdBy === '1' || opts.createdBy === '2') {
    whereClauses.push('m.created_by = ?');
    params.push(Number(opts.createdBy));
  }

  if (opts.itemId) {
    whereClauses.push('m.item_id = ?');
    params.push(opts.itemId);
  } else if (opts.title) {
    whereClauses.push('LOWER(m.title) = LOWER(?)');
    params.push(opts.title);
  }

  const cleanQ = opts.q?.trim();
  if (cleanQ) {
    const pattern = `%${cleanQ.replace(/[%_\\]/g, '\\$&')}%`;
    whereClauses.push("(m.title LIKE ? ESCAPE '\\' OR m.note LIKE ? ESCAPE '\\')");
    params.push(pattern, pattern);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  let orderSql = 'ORDER BY m.created_at DESC, m.id DESC';
  if (opts.sort === 'oldest') {
    orderSql = 'ORDER BY m.created_at ASC, m.id ASC';
  } else if (opts.sort === 'timecode') {
    orderSql = 'ORDER BY m.timecode_sec ASC, m.created_at DESC, m.id ASC';
  }

  const countRow = queryOne(
    sql.exec(`SELECT COUNT(*) AS total FROM moments m ${whereSql}`, ...params)
  );
  const totalCount = Number(countRow?.total || 0);

  const rows = sql
    .exec(
      `SELECT m.*, p.name AS playlist_name, p.emoji AS playlist_emoji
       FROM moments m
       LEFT JOIN items i ON m.item_id = i.id
       LEFT JOIN playlists p ON i.playlist_id = p.id
       ${whereSql}
       ${orderSql}
       LIMIT ? OFFSET ?`,
      ...params,
      limit + 1,
      offset
    )
    .toArray();

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore ? String(offset + pageRows.length) : null;

  const mediaRows = sql
    .exec('SELECT title, COUNT(*) AS cnt FROM moments GROUP BY LOWER(title) ORDER BY cnt DESC, title ASC LIMIT 50')
    .toArray();
  const mediaOptions = mediaRows.map((r: any) => ({
    title: String(r.title),
    count: Number(r.cnt || 0),
  }));

  const statsRow = queryOne(
    sql.exec(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN created_by = ? THEN 1 ELSE 0 END) AS mine,
        SUM(CASE WHEN created_by != ? THEN 1 ELSE 0 END) AS partner
       FROM moments`,
      viewerId,
      viewerId
    )
  );

  return {
    items: pageRows.map(mapMomentRow),
    nextCursor,
    hasMore,
    totalCount,
    mediaOptions,
    stats: {
      total: Number(statsRow?.total || 0),
      mine: Number(statsRow?.mine || 0),
      partner: Number(statsRow?.partner || 0),
    },
  };
}

export async function handleMomentsRequest(
  request: Request,
  url: URL,
  sql: any,
  profileId: 1 | 2 | null,
  limiter: HttpRateLimiter
): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/moments')) return null;

  if (profileId !== 1 && profileId !== 2) {
    return jsonRes({ error: 'profile_required' }, 403);
  }

  if (url.pathname === '/api/moments/context' && request.method === 'GET') {
    return jsonRes(getReadOnlyPlaybackContext(sql), 200);
  }

  if (url.pathname === '/api/moments' && request.method === 'GET') {
    const createdByRaw = url.searchParams.get('createdBy') || 'all';
    if (createdByRaw !== 'all' && createdByRaw !== '1' && createdByRaw !== '2') {
      return jsonRes({ error: 'invalid_created_by' }, 400);
    }

    const sortRaw = url.searchParams.get('sort') || 'newest';
    if (sortRaw !== 'newest' && sortRaw !== 'oldest' && sortRaw !== 'timecode') {
      return jsonRes({ error: 'invalid_sort' }, 400);
    }

    const limitRaw = url.searchParams.get('limit');
    let limit: number | undefined;
    if (limitRaw !== null && limitRaw !== '') {
      if (!/^\d+$/.test(limitRaw)) return jsonRes({ error: 'invalid_limit' }, 400);
      limit = Number(limitRaw);
      if (limit < 1 || limit > 100) return jsonRes({ error: 'invalid_limit' }, 400);
    }

    const cursorRaw = url.searchParams.get('cursor');
    let cursor: number | undefined;
    if (cursorRaw !== null && cursorRaw !== '') {
      if (!/^\d+$/.test(cursorRaw)) return jsonRes({ error: 'invalid_cursor' }, 400);
      cursor = Number(cursorRaw);
    }

    const data = queryMoments(sql, profileId, {
      q: (url.searchParams.get('q') || '').slice(0, 100),
      title: url.searchParams.get('title')?.trim() || undefined,
      itemId: url.searchParams.get('itemId')?.trim() || undefined,
      createdBy: createdByRaw as any,
      sort: sortRaw as any,
      cursor,
      limit,
    });
    return jsonRes(data, 200);
  }

  if (url.pathname === '/api/moments' && request.method === 'POST') {
    if (!limiter.allow(`moment_create:${profileId}`, 15, 10_000)) {
      return jsonRes({ error: 'rate_limited' }, 429);
    }
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object') return jsonRes({ error: 'invalid_json' }, 400);
    const res = createMoment(sql, profileId, body);
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes({ ok: true, moment: res.moment }, 201);
  }

  const momentMatch = url.pathname.match(/^\/api\/moments\/([^/]+)$/);
  if (momentMatch) {
    const momentId = decodeURIComponent(momentMatch[1]);
    if (request.method === 'PATCH') {
      const body = (await request.json().catch(() => null)) as any;
      if (!body || typeof body !== 'object') return jsonRes({ error: 'invalid_json' }, 400);
      const res = updateMoment(sql, momentId, profileId, body);
      if (!res.ok) return jsonRes({ error: res.error }, res.status);
      return jsonRes({ ok: true, moment: res.moment }, 200);
    }
    if (request.method === 'DELETE') {
      const res = deleteMoment(sql, momentId, profileId);
      if (!res.ok) return jsonRes({ error: res.error }, res.status);
      return jsonRes({ ok: true }, 200);
    }
  }

  return jsonRes({ error: 'not_found' }, 404);
}
