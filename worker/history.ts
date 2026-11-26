/**
 * Watch history session tracking and deduplication for ReyLa.
 * Ensures pause/resume, temporary drops, and session resets update a single
 * active watch session row while preserving user ratings and notes.
 */

import type { MediaInfo } from '../shared/protocol';
import { queryOne } from './db';

const ACTIVE_WATCH_SESSION_META_KEY = 'active_watch_session';

export interface ActiveWatchSession {
  mediaId: number;
  sessionKey: string;
  startedAt: number;
}

export type HistorySaveMode = 'segment' | 'snapshot';

function generateSessionKey(mediaId: number, now: number): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const suffix = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `ws_${mediaId}_${now}_${suffix}`;
}

export function getActiveWatchSession(sql: any): ActiveWatchSession | null {
  const row = queryOne(sql.exec('SELECT v FROM meta WHERE k = ?', ACTIVE_WATCH_SESSION_META_KEY));
  if (!row || !row.v) return null;
  try {
    const parsed = JSON.parse(String(row.v));
    if (
      parsed &&
      typeof parsed.mediaId === 'number' &&
      typeof parsed.sessionKey === 'string' &&
      parsed.sessionKey.length > 0
    ) {
      return {
        mediaId: parsed.mediaId,
        sessionKey: parsed.sessionKey,
        startedAt: Number(parsed.startedAt) || Date.now(),
      };
    }
  } catch {
    // Ignore malformed metadata
  }
  return null;
}

/**
 * Starts a fresh watch history session whenever new media is loaded via cmd.media or advanceQueue.
 */
export function startWatchSession(sql: any, mediaId: number, now: number = Date.now()): ActiveWatchSession {
  const session: ActiveWatchSession = {
    mediaId,
    sessionKey: generateSessionKey(mediaId, now),
    startedAt: now,
  };
  sql.exec(
    'INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v',
    ACTIVE_WATCH_SESSION_META_KEY,
    JSON.stringify(session)
  );
  return session;
}

/**
 * Clears the active watch history session when media is unloaded or the room resets.
 */
export function clearWatchSession(sql: any): void {
  sql.exec('DELETE FROM meta WHERE k = ?', ACTIVE_WATCH_SESSION_META_KEY);
}

/**
 * Resolves the active session key for the given mediaId, lazily creating one if missing.
 */
export function getOrCreateSessionKey(sql: any, mediaId: number, now: number = Date.now()): string {
  const active = getActiveWatchSession(sql);
  if (active && active.mediaId === mediaId) {
    return active.sessionKey;
  }
  return startWatchSession(sql, mediaId, now).sessionKey;
}

/**
 * Inserts or updates the current watch session row in `history`.
 * Never overwrites rating1, rating2, note1, note2, or started_at on existing session rows.
 */
export function saveHistorySession(
  sql: any,
  media: MediaInfo,
  pos: number,
  watchedSec: number,
  ended: boolean = false,
  mode: HistorySaveMode = 'segment',
  now: number = Date.now()
): number {
  const safePos = Number.isFinite(pos) ? Math.max(0, pos) : 0;
  const safeWatched = Number.isFinite(watchedSec) ? Math.max(0, Math.round(watchedSec * 100) / 100) : 0;
  const sessionKey = getOrCreateSessionKey(sql, media.id, now);

  const existing = queryOne(
    sql.exec('SELECT id, watched_sec, ended_at FROM history WHERE session_key = ? LIMIT 1', sessionKey)
  );

  if (existing) {
    const existingWatched = Number(existing.watched_sec || 0);
    const nextWatched =
      mode === 'snapshot'
        ? existingWatched > 0
          ? existingWatched
          : safeWatched
        : Math.round((existingWatched + safeWatched) * 100) / 100;

    const nextEndedAt = ended ? now : existing.ended_at ?? null;

    sql.exec(
      `UPDATE history SET
        item_id = COALESCE(?, item_id),
        url = COALESCE(?, url),
        fp_json = COALESCE(?, fp_json),
        ended_at = ?,
        watched_sec = ?,
        last_pos = ?,
        duration = COALESCE(?, duration)
      WHERE id = ?`,
      media.itemId || null,
      media.url || null,
      media.fingerprint ? JSON.stringify(media.fingerprint) : null,
      nextEndedAt,
      nextWatched,
      safePos,
      media.duration || null,
      existing.id
    );

    return Number(existing.id);
  }

  const startedAt = Math.max(0, now - Math.round(safeWatched * 1000));
  sql.exec(
    `INSERT INTO history (
      item_id, kind, title, url, fp_json, started_at, ended_at, watched_sec, last_pos, duration, session_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    media.itemId || null,
    media.kind,
    media.title,
    media.url || null,
    media.fingerprint ? JSON.stringify(media.fingerprint) : null,
    startedAt,
    ended ? now : null,
    safeWatched,
    safePos,
    media.duration || null,
    sessionKey
  );

  const inserted = queryOne(sql.exec('SELECT last_insert_rowid() as id'));
  return Number(inserted?.id || 0);
}
