/**
 * Movie Pitch & Movie Match ("پیشنهاد فیلم") backend module for ReyLa 2.0.
 * Allows either partner to propose movies/series, avoid duplicates, respond
 * (accept/snooze/decline), transfer accepted pitches to a watchlist, and play
 * Movie Match via 2-profile voting.
 */

import { queryOne } from './db';
import { addPlaylistItem } from './library';
import { createNotification, getProfileName } from './notifications';
import { classifyMediaUrl } from '../shared/validate';
import type { HttpRateLimiter } from './lounge';

export type PitchStatus = 'pending' | 'accepted' | 'snoozed' | 'declined';
const VALID_STATUSES = new Set<PitchStatus>(['pending', 'accepted', 'snoozed', 'declined']);

export interface PitchDTO {
  id: string;
  title: string;
  url: string | null;
  kind: 'url' | 'youtube' | 'file' | 'series';
  posterUrl: string | null;
  note: string | null;
  proposedBy: 1 | 2;
  status: PitchStatus;
  createdAt: number;
  resolvedAt: number | null;
  addedItemId: string | null;
  vote1: -1 | 0 | 1;
  vote2: -1 | 0 | 1;
  isMatch: boolean;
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

export function normalizePitchTitle(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function validateSafeHttpUrl(raw: string): { valid: boolean; cleanUrl?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false };
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { valid: false };
    }
    return { valid: true, cleanUrl: u.toString() };
  } catch {
    return { valid: false };
  }
}

function mapPitchRow(r: any): PitchDTO {
  const vote1 = (r.vote1 === 1 ? 1 : r.vote1 === -1 ? -1 : 0) as -1 | 0 | 1;
  const vote2 = (r.vote2 === 1 ? 1 : r.vote2 === -1 ? -1 : 0) as -1 | 0 | 1;
  return {
    id: String(r.id),
    title: String(r.title),
    url: r.url ? String(r.url) : null,
    kind: (r.kind === 'youtube' || r.kind === 'file' || r.kind === 'series' ? r.kind : 'url'),
    posterUrl: r.poster_url ? String(r.poster_url) : null,
    note: r.note ? String(r.note) : null,
    proposedBy: Number(r.proposed_by) === 2 ? 2 : 1,
    status: VALID_STATUSES.has(r.status) ? (r.status as PitchStatus) : 'pending',
    createdAt: Number(r.created_at),
    resolvedAt: r.resolved_at !== null && r.resolved_at !== undefined ? Number(r.resolved_at) : null,
    addedItemId: r.added_item_id ? String(r.added_item_id) : null,
    vote1,
    vote2,
    isMatch: vote1 === 1 && vote2 === 1,
  };
}

const SELECT_PITCH_WITH_VOTES = `
  SELECT
    p.*,
    v1.vote AS vote1,
    v2.vote AS vote2
  FROM pitches p
  LEFT JOIN pitch_votes v1 ON v1.pitch_id = p.id AND v1.profile_id = 1
  LEFT JOIN pitch_votes v2 ON v2.pitch_id = p.id AND v2.profile_id = 2
`;

export function getPitchById(sql: any, id: string): PitchDTO | null {
  const row = queryOne(sql.exec(`${SELECT_PITCH_WITH_VOTES} WHERE p.id = ? LIMIT 1`, id));
  return row ? mapPitchRow(row) : null;
}

export function createPitch(
  sql: any,
  proposedBy: 1 | 2,
  input: {
    id?: unknown;
    title?: unknown;
    url?: unknown;
    kind?: unknown;
    posterUrl?: unknown;
    note?: unknown;
  },
  now: number = Date.now()
): { ok: true; pitch: PitchDTO } | { ok: false; status: number; error: string } {
  if (typeof input.title !== 'string') {
    return { ok: false, status: 400, error: 'invalid_title' };
  }
  const cleanTitle = sanitizeText(input.title).slice(0, 150);
  if (!cleanTitle) {
    return { ok: false, status: 400, error: 'empty_title' };
  }
  const normalizedTitle = normalizePitchTitle(cleanTitle);

  let cleanUrl: string | null = null;
  let resolvedKind: 'url' | 'youtube' | 'file' | 'series' =
    input.kind === 'series' ? 'series' : input.kind === 'file' ? 'file' : 'url';

  if (typeof input.url === 'string' && input.url.trim()) {
    const classified = classifyMediaUrl(input.url);
    if (!classified.valid || !classified.cleanUrl) {
      return { ok: false, status: 400, error: 'invalid_url' };
    }
    cleanUrl = classified.cleanUrl;
    if (resolvedKind !== 'series') {
      resolvedKind = classified.kind === 'youtube' ? 'youtube' : 'url';
    }
  }

  let cleanPosterUrl: string | null = null;
  if (typeof input.posterUrl === 'string' && input.posterUrl.trim()) {
    const validPoster = validateSafeHttpUrl(input.posterUrl);
    if (!validPoster.valid || !validPoster.cleanUrl) {
      return { ok: false, status: 400, error: 'invalid_poster_url' };
    }
    cleanPosterUrl = validPoster.cleanUrl;
  }

  let cleanNote: string | null = null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== 'string') {
      return { ok: false, status: 400, error: 'invalid_note' };
    }
    const n = sanitizeText(input.note).slice(0, 500);
    cleanNote = n || null;
  }

  // Prevent unnecessary duplicates among active pitches (pending/accepted/snoozed)
  const dupTitle = queryOne(
    sql.exec(
      "SELECT id FROM pitches WHERE normalized_title = ? AND status IN ('pending', 'accepted', 'snoozed') LIMIT 1",
      normalizedTitle
    )
  );
  if (dupTitle) {
    return { ok: false, status: 409, error: 'duplicate_pitch' };
  }

  if (cleanUrl) {
    const dupUrl = queryOne(
      sql.exec(
        "SELECT id FROM pitches WHERE url = ? AND status IN ('pending', 'accepted', 'snoozed') LIMIT 1",
        cleanUrl
      )
    );
    if (dupUrl) {
      return { ok: false, status: 409, error: 'duplicate_pitch' };
    }
  }

  const pitchId =
    typeof input.id === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(input.id)
      ? input.id
      : `pch_${now}_${Math.random().toString(36).slice(2, 8)}`;

  sql.exec(
    `INSERT INTO pitches (
      id, title, normalized_title, url, kind, poster_url, note, proposed_by, status, created_at, resolved_at, added_item_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL, NULL)`,
    pitchId,
    cleanTitle,
    normalizedTitle,
    cleanUrl,
    resolvedKind,
    cleanPosterUrl,
    cleanNote,
    proposedBy,
    now
  );

  // Proposer implicitly votes +1 in Movie Match
  sql.exec(
    `INSERT INTO pitch_votes (pitch_id, profile_id, vote, updated_at)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(pitch_id, profile_id) DO UPDATE SET vote = 1, updated_at = excluded.updated_at`,
    pitchId,
    proposedBy,
    now
  );

  const created = getPitchById(sql, pitchId)!;
  const partnerId: 1 | 2 = proposedBy === 1 ? 2 : 1;
  const proposerName = getProfileName(sql, proposedBy);
  createNotification(
    sql,
    {
      profileId: partnerId,
      type: 'pitch_created',
      title: `${proposerName} فیلم جدیدی پیشنهاد داد: ${cleanTitle}`,
      body: cleanNote || 'برای امشب چطوره؟',
      refType: 'pitch',
      refId: pitchId,
      actorId: proposedBy,
      dedupeKey: `pitch:${pitchId}`,
    },
    now
  );

  return { ok: true, pitch: created };
}

export function respondToPitch(
  sql: any,
  pitchId: string,
  responderId: 1 | 2,
  input: { status?: unknown; addToPlaylistId?: unknown },
  now: number = Date.now()
): { ok: true; pitch: PitchDTO; addedItem?: any } | { ok: false; status: number; error: string } {
  const existing = getPitchById(sql, pitchId);
  if (!existing) {
    return { ok: false, status: 404, error: 'pitch_not_found' };
  }

  let nextStatus = existing.status;
  if (input.status !== undefined) {
    if (typeof input.status !== 'string' || !VALID_STATUSES.has(input.status as PitchStatus)) {
      return { ok: false, status: 400, error: 'invalid_status' };
    }
    nextStatus = input.status as PitchStatus;
  }

  const resolvedAt = nextStatus === 'pending' ? null : now;
  sql.exec(
    'UPDATE pitches SET status = ?, resolved_at = ? WHERE id = ?',
    nextStatus,
    resolvedAt,
    pitchId
  );

  let addedItem: any = undefined;
  if (typeof input.addToPlaylistId === 'string' && input.addToPlaylistId.trim()) {
    if (nextStatus !== 'accepted') {
      return { ok: false, status: 400, error: 'must_accept_to_add_watchlist' };
    }
    if (existing.addedItemId) {
      return { ok: false, status: 409, error: 'already_in_watchlist' };
    }

    const targetPlaylistId = input.addToPlaylistId.trim();
    const plRow = queryOne(sql.exec('SELECT id FROM playlists WHERE id = ?', targetPlaylistId));
    if (!plRow) {
      return { ok: false, status: 404, error: 'playlist_not_found' };
    }

    const newItemId = `it_pch_${now}_${Math.random().toString(36).slice(2, 6)}`;
    addedItem = addPlaylistItem(
      sql,
      {
        id: newItemId,
        playlistId: targetPlaylistId,
        kind: existing.kind === 'youtube' ? 'youtube' : existing.kind === 'file' ? 'file' : 'url',
        url: existing.url || undefined,
        title: existing.title,
        note: existing.note || undefined,
      },
      responderId
    );
    sql.exec('UPDATE pitches SET added_item_id = ? WHERE id = ?', newItemId, pitchId);
  }

  const updatedPitch = getPitchById(sql, pitchId)!;
  if (nextStatus === 'accepted' && existing.status !== 'accepted') {
    const targetPid: 1 | 2 = existing.proposedBy === responderId ? (responderId === 1 ? 2 : 1) : existing.proposedBy;
    const responderName = getProfileName(sql, responderId);
    createNotification(
      sql,
      {
        profileId: targetPid,
        type: 'pitch_accepted',
        title: `${responderName} پیشنهاد «${existing.title}» را تایید کرد ✓`,
        body: addedItem ? 'به لیست تماشا نیز اضافه شد!' : 'آماده تماشا شد!',
        refType: 'pitch',
        refId: pitchId,
        actorId: responderId,
        dedupeKey: `pitch_acc:${pitchId}:${resolvedAt ?? now}`,
      },
      now
    );
  }

  return {
    ok: true,
    pitch: updatedPitch,
    ...(addedItem ? { addedItem } : {}),
  };
}

export function voteOnPitch(
  sql: any,
  pitchId: string,
  voterId: 1 | 2,
  vote: unknown,
  now: number = Date.now()
): { ok: true; pitch: PitchDTO; matched: boolean } | { ok: false; status: number; error: string } {
  if (vote !== 1 && vote !== -1) {
    return { ok: false, status: 400, error: 'invalid_vote' };
  }

  const existing = queryOne(sql.exec('SELECT id, status FROM pitches WHERE id = ?', pitchId));
  if (!existing) {
    return { ok: false, status: 404, error: 'pitch_not_found' };
  }

  const beforeRow = getPitchById(sql, pitchId);
  const wasMatch = Boolean(beforeRow?.isMatch);

  sql.exec(
    `INSERT INTO pitch_votes (pitch_id, profile_id, vote, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(pitch_id, profile_id) DO UPDATE SET vote = excluded.vote, updated_at = excluded.updated_at`,
    pitchId,
    voterId,
    vote,
    now
  );

  const updated = getPitchById(sql, pitchId)!;
  if (!wasMatch && updated.isMatch) {
    const partnerId: 1 | 2 = voterId === 1 ? 2 : 1;
    const voterName = getProfileName(sql, voterId);
    createNotification(
      sql,
      {
        profileId: partnerId,
        type: 'pitch_match',
        title: `توافق دونفره ❤️: ${updated.title}`,
        body: `${voterName} هم پایه تماشای این فیلم شد!`,
        refType: 'pitch',
        refId: pitchId,
        actorId: voterId,
        dedupeKey: `pitch_match:${pitchId}`,
      },
      now
    );
  }

  return {
    ok: true,
    pitch: updated,
    matched: updated.isMatch,
  };
}

export function queryPitches(
  sql: any,
  opts: {
    status?: 'all' | PitchStatus;
    proposedBy?: 'all' | '1' | '2';
    matchesOnly?: boolean;
    q?: string;
    cursor?: number;
    limit?: number;
  } = {}
) {
  const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 40)));
  const offset = Math.max(0, Math.floor(opts.cursor ?? 0));

  const whereClauses: string[] = [];
  const params: any[] = [];

  if (opts.status && opts.status !== 'all') {
    whereClauses.push('p.status = ?');
    params.push(opts.status);
  }

  if (opts.proposedBy === '1' || opts.proposedBy === '2') {
    whereClauses.push('p.proposed_by = ?');
    params.push(Number(opts.proposedBy));
  }

  if (opts.matchesOnly) {
    whereClauses.push('(v1.vote = 1 AND v2.vote = 1)');
  }

  const cleanQ = opts.q?.trim();
  if (cleanQ) {
    const pattern = `%${cleanQ.replace(/[%_\\]/g, '\\$&')}%`;
    whereClauses.push("(p.title LIKE ? ESCAPE '\\' OR COALESCE(p.note, '') LIKE ? ESCAPE '\\')");
    params.push(pattern, pattern);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  const countRow = queryOne(
    sql.exec(
      `SELECT COUNT(*) AS total
       FROM pitches p
       LEFT JOIN pitch_votes v1 ON v1.pitch_id = p.id AND v1.profile_id = 1
       LEFT JOIN pitch_votes v2 ON v2.pitch_id = p.id AND v2.profile_id = 2
       ${whereSql}`,
      ...params
    )
  );
  const totalCount = Number(countRow?.total || 0);

  const rows = sql
    .exec(
      `${SELECT_PITCH_WITH_VOTES}
       ${whereSql}
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT ? OFFSET ?`,
      ...params,
      limit + 1,
      offset
    )
    .toArray();

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore ? String(offset + pageRows.length) : null;

  const summaryRow = queryOne(
    sql.exec(
      `SELECT
        SUM(CASE WHEN p.status = 'pending' THEN 1 ELSE 0 END) AS c_pending,
        SUM(CASE WHEN p.status = 'accepted' THEN 1 ELSE 0 END) AS c_accepted,
        SUM(CASE WHEN p.status = 'snoozed' THEN 1 ELSE 0 END) AS c_snoozed,
        SUM(CASE WHEN p.status = 'declined' THEN 1 ELSE 0 END) AS c_declined,
        SUM(CASE WHEN v1.vote = 1 AND v2.vote = 1 THEN 1 ELSE 0 END) AS c_matches
       FROM pitches p
       LEFT JOIN pitch_votes v1 ON v1.pitch_id = p.id AND v1.profile_id = 1
       LEFT JOIN pitch_votes v2 ON v2.pitch_id = p.id AND v2.profile_id = 2`
    )
  );

  return {
    items: pageRows.map(mapPitchRow),
    nextCursor,
    hasMore,
    totalCount,
    counts: {
      pending: Number(summaryRow?.c_pending || 0),
      accepted: Number(summaryRow?.c_accepted || 0),
      snoozed: Number(summaryRow?.c_snoozed || 0),
      declined: Number(summaryRow?.c_declined || 0),
      matches: Number(summaryRow?.c_matches || 0),
    },
  };
}

export async function handlePitchesRequest(
  request: Request,
  url: URL,
  sql: any,
  profileId: 1 | 2 | null,
  limiter: HttpRateLimiter
): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/pitches')) return null;

  if (profileId !== 1 && profileId !== 2) {
    return jsonRes({ error: 'profile_required' }, 403);
  }

  if (url.pathname === '/api/pitches' && request.method === 'GET') {
    const statusRaw = url.searchParams.get('status') || 'all';
    if (statusRaw !== 'all' && !VALID_STATUSES.has(statusRaw as PitchStatus)) {
      return jsonRes({ error: 'invalid_status' }, 400);
    }

    const proposedByRaw = url.searchParams.get('proposedBy') || 'all';
    if (proposedByRaw !== 'all' && proposedByRaw !== '1' && proposedByRaw !== '2') {
      return jsonRes({ error: 'invalid_proposed_by' }, 400);
    }

    const matchesOnlyRaw = url.searchParams.get('matchesOnly');
    if (matchesOnlyRaw !== null && matchesOnlyRaw !== '' && matchesOnlyRaw !== '0' && matchesOnlyRaw !== '1') {
      return jsonRes({ error: 'invalid_matches_only' }, 400);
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

    const data = queryPitches(sql, {
      status: statusRaw as any,
      proposedBy: proposedByRaw as any,
      matchesOnly: matchesOnlyRaw === '1',
      q: (url.searchParams.get('q') || '').slice(0, 100),
      cursor,
      limit,
    });
    return jsonRes(data, 200);
  }

  if (url.pathname === '/api/pitches' && request.method === 'POST') {
    if (!limiter.allow(`pitch_create:${profileId}`, 15, 10_000)) {
      return jsonRes({ error: 'rate_limited' }, 429);
    }
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object') return jsonRes({ error: 'invalid_json' }, 400);
    const res = createPitch(sql, profileId, body);
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes({ ok: true, pitch: res.pitch }, 201);
  }

  const respondMatch = url.pathname.match(/^\/api\/pitches\/([^/]+)\/respond$/);
  if (respondMatch && request.method === 'POST') {
    const pitchId = decodeURIComponent(respondMatch[1]);
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object') return jsonRes({ error: 'invalid_json' }, 400);
    const res = respondToPitch(sql, pitchId, profileId, body);
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes({ ok: true, pitch: res.pitch, addedItem: res.addedItem }, 200);
  }

  const voteMatch = url.pathname.match(/^\/api\/pitches\/([^/]+)\/vote$/);
  if (voteMatch && request.method === 'POST') {
    if (!limiter.allow(`pitch_vote:${profileId}`, 30, 10_000)) {
      return jsonRes({ error: 'rate_limited' }, 429);
    }
    const pitchId = decodeURIComponent(voteMatch[1]);
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object') return jsonRes({ error: 'invalid_json' }, 400);
    const res = voteOnPitch(sql, pitchId, profileId, body.vote);
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes({ ok: true, pitch: res.pitch, matched: res.matched }, 200);
  }

  return jsonRes({ error: 'not_found' }, 404);
}
