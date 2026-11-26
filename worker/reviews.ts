/**
 * Blind Reviews ("نقد مخفی دونفره") backend module for ReyLa 2.0 (Phase 4).
 * Enforces strict server-side blind gate: until BOTH profiles finalize (submitted_at IS NOT NULL),
 * partner scores and review_text are completely stripped/omitted from ALL JSON API responses.
 */

import { queryOne } from './db';
import type { HttpRateLimiter } from './lounge';

export interface BlindReviewDTO {
  id: string;
  historyId: number;
  profileId: 1 | 2;
  ratingStory: number | null;
  ratingEnding: number | null;
  ratingEmotion: number | null;
  reviewText: string;
  createdAt: number;
  updatedAt: number;
  submittedAt: number | null;
}

export interface BlindReviewComparison {
  myAvg: number;
  partnerAvg: number;
  combinedAvg: number;
  storyDiff: number;
  endingDiff: number;
  emotionDiff: number;
  agreementPercent: number;
}

export interface BlindReviewHistoryMeta {
  id: number;
  itemId: string | null;
  title: string;
  kind: string;
  startedAt: number;
  endedAt: number | null;
  watchedSec: number;
}

export interface BlindReviewEntryDTO {
  history: BlindReviewHistoryMeta;
  unlocked: boolean;
  mySubmitted: boolean;
  partnerSubmitted: boolean;
  myReview: BlindReviewDTO | null;
  partnerReview: BlindReviewDTO | null;
  comparison: BlindReviewComparison | null;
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

function mapBlindReviewRow(r: any): BlindReviewDTO {
  return {
    id: String(r.id),
    historyId: Number(r.history_id),
    profileId: Number(r.profile_id) === 2 ? 2 : 1,
    ratingStory: r.rating_story !== null && r.rating_story !== undefined ? Number(r.rating_story) : null,
    ratingEnding: r.rating_ending !== null && r.rating_ending !== undefined ? Number(r.rating_ending) : null,
    ratingEmotion: r.rating_emotion !== null && r.rating_emotion !== undefined ? Number(r.rating_emotion) : null,
    reviewText: r.review_text ? String(r.review_text) : '',
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    submittedAt: r.submitted_at !== null && r.submitted_at !== undefined ? Number(r.submitted_at) : null,
  };
}

function mapHistoryMeta(h: any): BlindReviewHistoryMeta {
  return {
    id: Number(h.id),
    itemId: h.item_id ? String(h.item_id) : null,
    title: String(h.title),
    kind: String(h.kind),
    startedAt: Number(h.started_at),
    endedAt: h.ended_at !== null && h.ended_at !== undefined ? Number(h.ended_at) : null,
    watchedSec: Number(h.watched_sec || 0),
  };
}

function computeComparison(mine: BlindReviewDTO, partner: BlindReviewDTO): BlindReviewComparison | null {
  if (
    mine.ratingStory === null ||
    mine.ratingEnding === null ||
    mine.ratingEmotion === null ||
    partner.ratingStory === null ||
    partner.ratingEnding === null ||
    partner.ratingEmotion === null
  ) {
    return null;
  }
  const myAvg = Number(((mine.ratingStory + mine.ratingEnding + mine.ratingEmotion) / 3).toFixed(2));
  const partnerAvg = Number(((partner.ratingStory + partner.ratingEnding + partner.ratingEmotion) / 3).toFixed(2));
  const combinedAvg = Number(((myAvg + partnerAvg) / 2).toFixed(2));
  const storyDiff = Math.abs(mine.ratingStory - partner.ratingStory);
  const endingDiff = Math.abs(mine.ratingEnding - partner.ratingEnding);
  const emotionDiff = Math.abs(mine.ratingEmotion - partner.ratingEmotion);
  const totalDiff = storyDiff + endingDiff + emotionDiff; // max possible = 12 (3 * 4)
  const agreementPercent = Math.max(0, Math.round((1 - totalDiff / 12) * 100));

  return {
    myAvg,
    partnerAvg,
    combinedAvg,
    storyDiff,
    endingDiff,
    emotionDiff,
    agreementPercent,
  };
}

function buildEntryFromRows(
  histRow: any,
  myRow: any | null,
  partnerRow: any | null
): BlindReviewEntryDTO {
  const myReview = myRow ? mapBlindReviewRow(myRow) : null;
  const mySubmitted = Boolean(myReview && myReview.submittedAt !== null);
  const partnerSubmitted = Boolean(
    partnerRow && partnerRow.submitted_at !== null && partnerRow.submitted_at !== undefined
  );
  const unlocked = mySubmitted && partnerSubmitted;

  // STRICT BLIND GATE: Do NOT serialize ANY partner review data unless unlocked === true
  const partnerReview = unlocked && partnerRow ? mapBlindReviewRow(partnerRow) : null;
  const comparison =
    unlocked && myReview && partnerReview ? computeComparison(myReview, partnerReview) : null;

  return {
    history: mapHistoryMeta(histRow),
    unlocked,
    mySubmitted,
    partnerSubmitted,
    myReview,
    partnerReview,
    comparison,
  };
}

export function getBlindReviewByHistoryId(
  sql: any,
  historyId: number,
  viewerId: 1 | 2
): BlindReviewEntryDTO | null {
  const histRow = queryOne(
    sql.exec(
      'SELECT id, item_id, title, kind, started_at, ended_at, watched_sec FROM history WHERE id = ? LIMIT 1',
      historyId
    )
  );
  if (!histRow) return null;

  const reviews = sql.exec('SELECT * FROM blind_reviews WHERE history_id = ?', historyId).toArray();
  const myRow = reviews.find((r: any) => Number(r.profile_id) === viewerId) || null;
  const partnerRow = reviews.find((r: any) => Number(r.profile_id) !== viewerId) || null;

  return buildEntryFromRows(histRow, myRow, partnerRow);
}

export function queryBlindReviewsFeed(
  sql: any,
  viewerId: 1 | 2,
  opts: { filter?: 'all' | 'pending' | 'waiting' | 'unlocked'; q?: string; cursor?: number | null; limit?: number } = {}
) {
  const limit = Math.max(1, Math.min(50, Math.floor(opts.limit ?? 25)));
  const partnerId: 1 | 2 = viewerId === 1 ? 2 : 1;

  const whereClauses: string[] = [];
  const params: any[] = [viewerId, partnerId];

  if (typeof opts.cursor === 'number' && Number.isFinite(opts.cursor) && opts.cursor > 0) {
    whereClauses.push('h.id < ?');
    params.push(Math.floor(opts.cursor));
  }

  const cleanQ = opts.q?.trim();
  if (cleanQ) {
    const pattern = `%${cleanQ.replace(/[%_\\]/g, '\\$&')}%`;
    whereClauses.push("h.title LIKE ? ESCAPE '\\'");
    params.push(pattern);
  }

  if (opts.filter === 'pending') {
    whereClauses.push('mr.submitted_at IS NULL');
  } else if (opts.filter === 'waiting') {
    whereClauses.push('((mr.submitted_at IS NOT NULL AND pr.submitted_at IS NULL) OR (mr.submitted_at IS NULL AND pr.submitted_at IS NOT NULL))');
  } else if (opts.filter === 'unlocked') {
    whereClauses.push('(mr.submitted_at IS NOT NULL AND pr.submitted_at IS NOT NULL)');
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  const rows = sql
    .exec(
      `SELECT
         h.id, h.item_id, h.title, h.kind, h.started_at, h.ended_at, h.watched_sec,
         mr.id AS m_id, mr.rating_story AS m_story, mr.rating_ending AS m_ending, mr.rating_emotion AS m_emotion,
         mr.review_text AS m_text, mr.created_at AS m_created, mr.updated_at AS m_updated, mr.submitted_at AS m_submitted,
         pr.id AS p_id, pr.rating_story AS p_story, pr.rating_ending AS p_ending, pr.rating_emotion AS p_emotion,
         pr.review_text AS p_text, pr.created_at AS p_created, pr.updated_at AS p_updated, pr.submitted_at AS p_submitted
       FROM history h
       LEFT JOIN blind_reviews mr ON mr.history_id = h.id AND mr.profile_id = ?
       LEFT JOIN blind_reviews pr ON pr.history_id = h.id AND pr.profile_id = ?
       ${whereSql}
       ORDER BY h.id DESC
       LIMIT ?`,
      ...params,
      limit + 1
    )
    .toArray();

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items: BlindReviewEntryDTO[] = pageRows.map((r: any) => {
    const myRow = r.m_id
      ? {
          id: r.m_id,
          history_id: r.id,
          profile_id: viewerId,
          rating_story: r.m_story,
          rating_ending: r.m_ending,
          rating_emotion: r.m_emotion,
          review_text: r.m_text,
          created_at: r.m_created,
          updated_at: r.m_updated,
          submitted_at: r.m_submitted,
        }
      : null;

    const partnerRow = r.p_id
      ? {
          id: r.p_id,
          history_id: r.id,
          profile_id: partnerId,
          rating_story: r.p_story,
          rating_ending: r.p_ending,
          rating_emotion: r.p_emotion,
          review_text: r.p_text,
          created_at: r.p_created,
          updated_at: r.p_updated,
          submitted_at: r.p_submitted,
        }
      : null;

    return buildEntryFromRows(r, myRow, partnerRow);
  });

  const last = items[items.length - 1];
  const nextCursor = hasMore && last ? last.history.id : null;

  const statsRow = queryOne(
    sql.exec(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN mr.submitted_at IS NOT NULL AND pr.submitted_at IS NOT NULL THEN 1 ELSE 0 END) AS unlocked,
         SUM(CASE WHEN mr.submitted_at IS NOT NULL AND pr.submitted_at IS NULL THEN 1 ELSE 0 END) AS waiting_partner,
         SUM(CASE WHEN mr.submitted_at IS NULL AND pr.submitted_at IS NOT NULL THEN 1 ELSE 0 END) AS partner_waiting_me
       FROM history h
       LEFT JOIN blind_reviews mr ON mr.history_id = h.id AND mr.profile_id = ?
       LEFT JOIN blind_reviews pr ON pr.history_id = h.id AND pr.profile_id = ?`,
      viewerId,
      partnerId
    )
  );

  return {
    items,
    nextCursor,
    hasMore,
    stats: {
      totalHistory: Number(statsRow?.total || 0),
      unlocked: Number(statsRow?.unlocked || 0),
      waitingPartner: Number(statsRow?.waiting_partner || 0),
      partnerWaitingMe: Number(statsRow?.partner_waiting_me || 0),
    },
  };
}

function parseOptionalRating(val: unknown): { ok: true; value: number | null } | { ok: false } {
  if (val === undefined || val === null || val === '') return { ok: true, value: null };
  const n = Number(val);
  if (!Number.isInteger(n) || n < 1 || n > 5) return { ok: false };
  return { ok: true, value: n };
}

export function upsertBlindReview(
  sql: any,
  viewerId: 1 | 2,
  input: {
    historyId?: unknown;
    ratingStory?: unknown;
    ratingEnding?: unknown;
    ratingEmotion?: unknown;
    reviewText?: unknown;
    submit?: unknown;
    profileId?: unknown;
    profile_id?: unknown;
  },
  now: number = Date.now()
): { ok: true; entry: BlindReviewEntryDTO } | { ok: false; status: number; error: string } {
  // Strict per-profile ownership enforcement
  if (
    (input.profileId !== undefined && Number(input.profileId) !== viewerId) ||
    (input.profile_id !== undefined && Number(input.profile_id) !== viewerId)
  ) {
    return { ok: false, status: 403, error: 'forbidden' };
  }

  const historyId = Number(input.historyId);
  if (!Number.isInteger(historyId) || historyId <= 0) {
    return { ok: false, status: 400, error: 'invalid_history_id' };
  }

  const histRow = queryOne(sql.exec('SELECT id FROM history WHERE id = ?', historyId));
  if (!histRow) {
    return { ok: false, status: 404, error: 'history_not_found' };
  }

  const rStory = parseOptionalRating(input.ratingStory);
  const rEnding = parseOptionalRating(input.ratingEnding);
  const rEmotion = parseOptionalRating(input.ratingEmotion);
  if (!rStory.ok || !rEnding.ok || !rEmotion.ok) {
    return { ok: false, status: 400, error: 'invalid_rating' };
  }

  if (input.reviewText !== undefined && input.reviewText !== null && typeof input.reviewText !== 'string') {
    return { ok: false, status: 400, error: 'invalid_review_text' };
  }
  const cleanText =
    typeof input.reviewText === 'string' ? sanitizeText(input.reviewText).slice(0, 1500) : '';

  const submit = Boolean(input.submit);
  const existing = queryOne(
    sql.exec('SELECT * FROM blind_reviews WHERE history_id = ? AND profile_id = ?', historyId, viewerId)
  );

  // Once submitted, cannot un-submit back to draft
  if (existing && existing.submitted_at !== null && input.submit === false) {
    return { ok: false, status: 400, error: 'already_submitted' };
  }

  const willBeSubmitted = submit || Boolean(existing?.submitted_at);
  if (willBeSubmitted) {
    if (rStory.value === null || rEnding.value === null || rEmotion.value === null) {
      return { ok: false, status: 400, error: 'ratings_required_to_submit' };
    }
    if (!cleanText) {
      return { ok: false, status: 400, error: 'review_text_required_to_submit' };
    }
  }

  const submittedAt = existing?.submitted_at
    ? Number(existing.submitted_at)
    : submit
    ? now
    : null;

  const reviewId = existing?.id
    ? String(existing.id)
    : `br_${historyId}_p${viewerId}_${now}`;

  sql.exec(
    `INSERT INTO blind_reviews (
       id, history_id, profile_id, rating_story, rating_ending, rating_emotion, review_text, created_at, updated_at, submitted_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(history_id, profile_id) DO UPDATE SET
       rating_story = excluded.rating_story,
       rating_ending = excluded.rating_ending,
       rating_emotion = excluded.rating_emotion,
       review_text = excluded.review_text,
       updated_at = excluded.updated_at,
       submitted_at = COALESCE(blind_reviews.submitted_at, excluded.submitted_at)`,
    reviewId,
    historyId,
    viewerId,
    rStory.value,
    rEnding.value,
    rEmotion.value,
    cleanText || null,
    existing?.created_at ? Number(existing.created_at) : now,
    now,
    submittedAt
  );

  const entry = getBlindReviewByHistoryId(sql, historyId, viewerId)!;
  return { ok: true, entry };
}

export async function handleReviewsRequest(
  request: Request,
  url: URL,
  sql: any,
  profileId: 1 | 2 | null,
  limiter: HttpRateLimiter
): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/reviews')) return null;

  if (profileId !== 1 && profileId !== 2) {
    return jsonRes({ error: 'profile_required' }, 403);
  }

  // GET /api/reviews
  if (url.pathname === '/api/reviews' && request.method === 'GET') {
    const historyIdRaw = url.searchParams.get('historyId');
    if (historyIdRaw) {
      if (!/^\d+$/.test(historyIdRaw)) return jsonRes({ error: 'invalid_history_id' }, 400);
      const entry = getBlindReviewByHistoryId(sql, Number(historyIdRaw), profileId);
      if (!entry) return jsonRes({ error: 'history_not_found' }, 404);
      return jsonRes(entry, 200);
    }

    const filterRaw = url.searchParams.get('filter') || 'all';
    if (filterRaw !== 'all' && filterRaw !== 'pending' && filterRaw !== 'waiting' && filterRaw !== 'unlocked') {
      return jsonRes({ error: 'invalid_filter' }, 400);
    }

    const limitRaw = url.searchParams.get('limit');
    let limit: number | undefined;
    if (limitRaw !== null && limitRaw !== '') {
      if (!/^\d+$/.test(limitRaw)) return jsonRes({ error: 'invalid_limit' }, 400);
      limit = Number(limitRaw);
      if (limit < 1 || limit > 50) return jsonRes({ error: 'invalid_limit' }, 400);
    }

    const cursorRaw = url.searchParams.get('cursor');
    let cursor: number | undefined;
    if (cursorRaw !== null && cursorRaw !== '') {
      if (!/^\d+$/.test(cursorRaw)) return jsonRes({ error: 'invalid_cursor' }, 400);
      cursor = Number(cursorRaw);
    }

    const data = queryBlindReviewsFeed(sql, profileId, {
      filter: filterRaw as any,
      q: (url.searchParams.get('q') || '').slice(0, 100),
      cursor,
      limit,
    });
    return jsonRes(data, 200);
  }

  // POST /api/reviews
  if (url.pathname === '/api/reviews' && request.method === 'POST') {
    if (!limiter.allow(`review_save:${profileId}`, 30, 10_000)) {
      return jsonRes({ error: 'rate_limited' }, 429);
    }
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object') return jsonRes({ error: 'invalid_json' }, 400);
    const res = upsertBlindReview(sql, profileId, body);
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes({ ok: true, entry: res.entry }, 200);
  }

  // GET /api/reviews/:historyId
  const detailMatch = url.pathname.match(/^\/api\/reviews\/(\d+)$/);
  if (detailMatch && request.method === 'GET') {
    const entry = getBlindReviewByHistoryId(sql, Number(detailMatch[1]), profileId);
    if (!entry) return jsonRes({ error: 'history_not_found' }, 404);
    return jsonRes(entry, 200);
  }

  return jsonRes({ error: 'not_found' }, 404);
}
