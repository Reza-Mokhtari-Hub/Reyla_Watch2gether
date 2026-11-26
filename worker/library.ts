/**
 * Shared Library: Playlists, Items, History, Plans, and Data Export/Import for ReyLa.
 */

import { LIMITS } from '../shared/limits';
import type {
  PlaylistMeta,
  PlaylistItem,
  PlaylistItemInput,
  HistoryItem,
  Plan,
  PlanInput,
} from '../shared/protocol';
import { getSortKeyMidpoint } from '../shared/syncMath';
import { classifyMediaUrl } from '../shared/validate';
import { queryOne } from './db';

export function getPlaylistsMeta(sql: any): PlaylistMeta[] {
  const rows = sql
    .exec(
      `SELECT p.id, p.name, p.emoji, p.kind, p.sort_key, p.created_by, p.created_at, p.rev, COUNT(i.id) as item_count
       FROM playlists p
       LEFT JOIN items i ON p.id = i.playlist_id
       GROUP BY p.id
       ORDER BY p.sort_key ASC`
    )
    .toArray();

  return rows.map((r: any) => ({
    id: String(r.id),
    name: String(r.name),
    emoji: String(r.emoji),
    kind: r.kind === 'series' ? 'series' : 'playlist',
    sortKey: Number(r.sort_key),
    createdBy: Number(r.created_by) as 1 | 2,
    createdAt: Number(r.created_at),
    rev: Number(r.rev),
    itemCount: Number(r.item_count || 0),
  }));
}

export function getPlaylistItems(sql: any, playlistId: string): PlaylistItem[] {
  const rows = sql
    .exec(
      `SELECT * FROM items
       WHERE playlist_id = ?
       ORDER BY COALESCE(season, 999999) ASC, COALESCE(episode, 999999) ASC, sort_key ASC
       LIMIT ?`,
      playlistId,
      LIMITS.MAX_ITEMS_PER_PLAYLIST
    )
    .toArray();

  return rows.map((r: any) => ({
    id: String(r.id),
    playlistId: String(r.playlist_id),
    sortKey: Number(r.sort_key),
    kind: r.kind as 'url' | 'youtube' | 'file',
    url: r.url ? String(r.url) : undefined,
    ytId: r.yt_id ? String(r.yt_id) : undefined,
    title: String(r.title),
    note: r.note ? String(r.note) : undefined,
    duration: r.duration !== null && r.duration !== undefined ? Number(r.duration) : undefined,
    season: r.season !== null && r.season !== undefined ? Number(r.season) : undefined,
    episode: r.episode !== null && r.episode !== undefined ? Number(r.episode) : undefined,
    fp: r.fp_json ? JSON.parse(r.fp_json) : undefined,
    addedBy: Number(r.added_by) as 1 | 2,
    addedAt: Number(r.added_at),
    watchedAt: r.watched_at !== null ? Number(r.watched_at) : null,
    resumePos: Number(r.resume_pos || 0),
    heart1: Boolean(r.heart1),
    heart2: Boolean(r.heart2),
  }));
}

export function addPlaylistItem(sql: any, input: PlaylistItemInput, addedBy: 1 | 2): PlaylistItem {
  // Check playlist item cap
  const countRow = queryOne(sql.exec('SELECT COUNT(*) as count FROM items WHERE playlist_id = ?', input.playlistId));
  if (countRow && countRow.count >= LIMITS.MAX_ITEMS_PER_PLAYLIST) {
    throw new Error(`Playlist is full (max ${LIMITS.MAX_ITEMS_PER_PLAYLIST} items)`);
  }

  // Calculate sort_key: if not provided, place at end
  let sortKey = input.sortKey;
  if (sortKey === undefined) {
    const lastRow = queryOne(sql.exec('SELECT MAX(sort_key) as max_sort FROM items WHERE playlist_id = ?', input.playlistId));
    const maxSort = lastRow && lastRow.max_sort !== null ? Number(lastRow.max_sort) : undefined;
    sortKey = getSortKeyMidpoint(maxSort, undefined);
  }

  const season = typeof input.season === 'number' && Number.isFinite(input.season) ? Math.max(1, Math.floor(input.season)) : null;
  const episode = typeof input.episode === 'number' && Number.isFinite(input.episode) ? Math.max(1, Math.floor(input.episode)) : null;

  let kind: 'url' | 'youtube' | 'file' = input.kind === 'youtube' || input.kind === 'file' ? input.kind : 'url';
  let cleanUrl = input.url ? input.url.trim() : undefined;
  let ytId = input.ytId ? input.ytId.trim() : undefined;

  if (kind !== 'file' && cleanUrl) {
    const classified = classifyMediaUrl(cleanUrl);
    if (!classified.valid || !classified.cleanUrl) {
      throw new Error(classified.error || 'آدرس لینک نامعتبر است');
    }
    kind = classified.kind === 'youtube' ? 'youtube' : 'url';
    cleanUrl = classified.cleanUrl;
    if (classified.ytId) ytId = classified.ytId;
  }

  const now = Date.now();
  sql.exec(
    `INSERT INTO items (
      id, playlist_id, sort_key, kind, url, yt_id, title, note, duration, season, episode, fp_json, added_by, added_at, resume_pos, heart1, heart2
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
    input.id,
    input.playlistId,
    sortKey,
    kind,
    cleanUrl || null,
    ytId || null,
    input.title.trim().slice(0, 150),
    input.note ? input.note.trim().slice(0, 500) : null,
    input.duration || null,
    season,
    episode,
    input.fp ? JSON.stringify(input.fp) : null,
    addedBy,
    now,
    0.0
  );

  // Bump playlist revision
  sql.exec('UPDATE playlists SET rev = rev + 1 WHERE id = ?', input.playlistId);

  return {
    id: input.id,
    playlistId: input.playlistId,
    sortKey,
    kind,
    url: cleanUrl,
    ytId,
    title: input.title.trim().slice(0, 150),
    note: input.note?.trim(),
    duration: input.duration,
    season: season ?? undefined,
    episode: episode ?? undefined,
    fp: input.fp,
    addedBy,
    addedAt: now,
    watchedAt: null,
    resumePos: 0,
    heart1: false,
    heart2: false,
  };
}

export function bulkAddPlaylistItems(
  sql: any,
  listId: string,
  inputs: PlaylistItemInput[],
  addedBy: 1 | 2
): PlaylistItem[] {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new Error('No items provided');
  }
  if (inputs.length > LIMITS.MAX_BULK_ITEMS) {
    throw new Error(`Too many items in one batch (max ${LIMITS.MAX_BULK_ITEMS})`);
  }

  const plRow = queryOne(sql.exec('SELECT id FROM playlists WHERE id = ?', listId));
  if (!plRow) {
    throw new Error('Playlist or series not found');
  }

  const countRow = queryOne(sql.exec('SELECT COUNT(*) as count FROM items WHERE playlist_id = ?', listId));
  const currentCount = countRow ? Number(countRow.count || 0) : 0;
  if (currentCount + inputs.length > LIMITS.MAX_ITEMS_PER_PLAYLIST) {
    throw new Error(`Playlist capacity exceeded (max ${LIMITS.MAX_ITEMS_PER_PLAYLIST} items)`);
  }

  const lastRow = queryOne(sql.exec('SELECT MAX(sort_key) as max_sort FROM items WHERE playlist_id = ?', listId));
  let sortCursor = lastRow && lastRow.max_sort !== null ? Number(lastRow.max_sort) : 0;

  const now = Date.now();
  const created: PlaylistItem[] = [];

  for (let i = 0; i < inputs.length; i++) {
    const raw = inputs[i];
    if (!raw || typeof raw.id !== 'string' || typeof raw.title !== 'string') continue;

    sortCursor = typeof raw.sortKey === 'number' && Number.isFinite(raw.sortKey) ? raw.sortKey : sortCursor + 1000.0;
    const season = typeof raw.season === 'number' && Number.isFinite(raw.season) ? Math.max(1, Math.floor(raw.season)) : null;
    const episode = typeof raw.episode === 'number' && Number.isFinite(raw.episode) ? Math.max(1, Math.floor(raw.episode)) : null;
    let kind: 'url' | 'youtube' | 'file' = raw.kind === 'youtube' || raw.kind === 'file' ? raw.kind : 'url';
    let cleanUrl = raw.url ? raw.url.trim() : undefined;
    let ytId = raw.ytId ? raw.ytId.trim() : undefined;

    if (kind !== 'file') {
      if (!cleanUrl && !ytId) continue;
      if (cleanUrl) {
        const classified = classifyMediaUrl(cleanUrl);
        if (!classified.valid || !classified.cleanUrl) continue;
        kind = classified.kind === 'youtube' ? 'youtube' : 'url';
        cleanUrl = classified.cleanUrl;
        if (classified.ytId) ytId = classified.ytId;
      }
    }

    const title = raw.title.trim().slice(0, 150) || `قسمت ${episode || i + 1}`;
    const note = raw.note ? raw.note.trim().slice(0, 500) : null;

    sql.exec(
      `INSERT INTO items (
        id, playlist_id, sort_key, kind, url, yt_id, title, note, duration, season, episode, fp_json, added_by, added_at, resume_pos, heart1, heart2
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
      raw.id,
      listId,
      sortCursor,
      kind,
      cleanUrl || null,
      ytId || null,
      title,
      note,
      raw.duration || null,
      season,
      episode,
      raw.fp ? JSON.stringify(raw.fp) : null,
      addedBy,
      now,
      0.0
    );

    created.push({
      id: raw.id,
      playlistId: listId,
      sortKey: sortCursor,
      kind,
      url: cleanUrl,
      ytId,
      title,
      note: note || undefined,
      duration: raw.duration,
      season: season ?? undefined,
      episode: episode ?? undefined,
      fp: raw.fp,
      addedBy,
      addedAt: now,
      watchedAt: null,
      resumePos: 0,
      heart1: false,
      heart2: false,
    });
  }

  if (created.length === 0) {
    throw new Error('No valid URLs provided');
  }

  sql.exec('UPDATE playlists SET rev = rev + 1 WHERE id = ?', listId);
  return created;
}

export function updatePlaylistItem(
  sql: any,
  itemId: string,
  fields: { title?: string; note?: string }
): string | null {
  const row = queryOne(sql.exec('SELECT playlist_id, title, note FROM items WHERE id = ?', itemId));
  if (!row) return null;

  const nextTitle =
    typeof fields.title === 'string' && fields.title.trim()
      ? fields.title.trim().slice(0, 150)
      : String(row.title);
  const nextNote =
    fields.note !== undefined
      ? fields.note.trim()
        ? fields.note.trim().slice(0, 500)
        : null
      : row.note;

  sql.exec('UPDATE items SET title = ?, note = ? WHERE id = ?', nextTitle, nextNote, itemId);
  sql.exec('UPDATE playlists SET rev = rev + 1 WHERE id = ?', row.playlist_id);
  return String(row.playlist_id);
}

export function reorderPlaylists(sql: any, ids: string[]): void {
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (typeof id === 'string' && id) {
      sql.exec('UPDATE playlists SET sort_key = ? WHERE id = ?', (i + 1) * 1000.0, id);
    }
  }
}

export function saveItemResume(sql: any, itemId: string, pos: number): string | null {
  const row = queryOne(sql.exec('SELECT playlist_id FROM items WHERE id = ?', itemId));
  if (!row) return null;
  const clampedPos = Number.isFinite(pos) ? Math.max(0, pos) : 0;
  sql.exec('UPDATE items SET resume_pos = ? WHERE id = ?', clampedPos, itemId);
  return String(row.playlist_id);
}

export function getContinueWatching(sql: any, limit: number = 10): HistoryItem[] {
  const rows = sql
    .exec(
      `SELECT * FROM history
       WHERE last_pos > 30 AND watched_sec > 10 AND ended_at IS NULL
       ORDER BY started_at DESC LIMIT ?`,
      limit
    )
    .toArray();

  return rows.map((r: any) => ({
    id: Number(r.id),
    itemId: r.item_id ? String(r.item_id) : null,
    kind: r.kind as any,
    title: String(r.title),
    url: r.url ? String(r.url) : undefined,
    fp: r.fp_json ? JSON.parse(r.fp_json) : undefined,
    startedAt: Number(r.started_at),
    endedAt: r.ended_at ? Number(r.ended_at) : undefined,
    watchedSec: Number(r.watched_sec || 0),
    lastPos: Number(r.last_pos || 0),
    duration: r.duration ? Number(r.duration) : undefined,
    rating1: r.rating1 !== null ? Number(r.rating1) : null,
    rating2: r.rating2 !== null ? Number(r.rating2) : null,
    note1: r.note1 ? String(r.note1) : null,
    note2: r.note2 ? String(r.note2) : null,
  }));
}

export function getPlans(sql: any): Plan[] {
  const rows = sql.exec('SELECT * FROM plans ORDER BY starts_at ASC, id ASC').toArray();
  return rows.map((r: any) => ({
    id: String(r.id),
    title: String(r.title),
    startsAt: Number(r.starts_at),
    itemId: r.item_id ? String(r.item_id) : null,
    note: r.note ? String(r.note) : undefined,
    yearly: Boolean(r.yearly),
    createdBy: Number(r.created_by) as 1 | 2,
  }));
}

export interface LibraryItemWithMeta extends PlaylistItem {
  playlistName: string;
  playlistEmoji: string;
  playlistKind: 'playlist' | 'series';
}

export interface FavoritesCounts {
  all: number;
  mine: number;
  partner: number;
  both: number;
}

export interface LibraryQueryOptions {
  scope: 'meta' | 'items' | 'all' | 'favorites';
  listId?: string;
  listKind?: 'all' | 'playlist' | 'series';
  mediaKind?: 'all' | 'url' | 'youtube' | 'file';
  favGroup?: 'all' | 'mine' | 'partner' | 'both';
  watched?: 'all' | 'watched' | 'unwatched';
  sort?: 'default' | 'recent' | 'title' | 'hearts';
  q?: string;
  cursor?: number;
  limit?: number;
  viewerProfileId: 1 | 2;
}

export interface LibraryQueryResult {
  playlistsMeta: PlaylistMeta[];
  playlist?: PlaylistMeta | null;
  items: LibraryItemWithMeta[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number;
  favoritesCounts: FavoritesCounts;
}

function mapItemRowWithMeta(r: any): LibraryItemWithMeta {
  return {
    id: String(r.id),
    playlistId: String(r.playlist_id),
    sortKey: Number(r.sort_key),
    kind: r.kind as 'url' | 'youtube' | 'file',
    url: r.url ? String(r.url) : undefined,
    ytId: r.yt_id ? String(r.yt_id) : undefined,
    title: String(r.title),
    note: r.note ? String(r.note) : undefined,
    duration: r.duration !== null && r.duration !== undefined ? Number(r.duration) : undefined,
    season: r.season !== null && r.season !== undefined ? Number(r.season) : undefined,
    episode: r.episode !== null && r.episode !== undefined ? Number(r.episode) : undefined,
    fp: r.fp_json ? JSON.parse(r.fp_json) : undefined,
    addedBy: Number(r.added_by) as 1 | 2,
    addedAt: Number(r.added_at),
    watchedAt: r.watched_at !== null && r.watched_at !== undefined ? Number(r.watched_at) : null,
    resumePos: Number(r.resume_pos || 0),
    heart1: Boolean(r.heart1),
    heart2: Boolean(r.heart2),
    playlistName: String(r.playlist_name || ''),
    playlistEmoji: String(r.playlist_emoji || '🎬'),
    playlistKind: r.playlist_kind === 'series' ? 'series' : 'playlist',
  };
}

export function reorderPlaylistItem(
  sql: any,
  itemId: string,
  targetSortKey: number
): string | null {
  if (!Number.isFinite(targetSortKey)) {
    return null;
  }
  const row = queryOne(sql.exec('SELECT playlist_id FROM items WHERE id = ?', itemId));
  if (!row) return null;

  sql.exec('UPDATE items SET sort_key = ? WHERE id = ?', targetSortKey, itemId);
  sql.exec('UPDATE playlists SET rev = rev + 1 WHERE id = ?', row.playlist_id);
  return String(row.playlist_id);
}

export function movePlaylistItem(
  sql: any,
  itemId: string,
  targetPlaylistId: string
): { ok: boolean; sourcePlaylistId?: string; targetPlaylistId?: string; error?: string } {
  const row = queryOne(sql.exec('SELECT playlist_id FROM items WHERE id = ?', itemId));
  if (!row) {
    return { ok: false, error: 'item_not_found' };
  }
  const sourcePlaylistId = String(row.playlist_id);

  const targetRow = queryOne(sql.exec('SELECT id FROM playlists WHERE id = ?', targetPlaylistId));
  if (!targetRow) {
    return { ok: false, error: 'target_playlist_not_found' };
  }

  if (sourcePlaylistId === targetPlaylistId) {
    return { ok: true, sourcePlaylistId, targetPlaylistId };
  }

  const countRow = queryOne(sql.exec('SELECT COUNT(*) as count FROM items WHERE playlist_id = ?', targetPlaylistId));
  if (countRow && Number(countRow.count || 0) >= LIMITS.MAX_ITEMS_PER_PLAYLIST) {
    return { ok: false, error: 'target_playlist_full' };
  }

  const lastRow = queryOne(sql.exec('SELECT MAX(sort_key) as max_sort FROM items WHERE playlist_id = ?', targetPlaylistId));
  const maxSort = lastRow && lastRow.max_sort !== null ? Number(lastRow.max_sort) : undefined;
  const newSortKey = getSortKeyMidpoint(maxSort, undefined);

  sql.exec(
    'UPDATE items SET playlist_id = ?, sort_key = ? WHERE id = ?',
    targetPlaylistId,
    newSortKey,
    itemId
  );
  sql.exec('UPDATE playlists SET rev = rev + 1 WHERE id = ?', sourcePlaylistId);
  sql.exec('UPDATE playlists SET rev = rev + 1 WHERE id = ?', targetPlaylistId);

  return { ok: true, sourcePlaylistId, targetPlaylistId };
}

export function getFavoritesCounts(sql: any, viewerProfileId: 1 | 2): FavoritesCounts {
  const myCol = viewerProfileId === 1 ? 'heart1' : 'heart2';
  const partnerCol = viewerProfileId === 1 ? 'heart2' : 'heart1';

  const row = queryOne(
    sql.exec(
      `SELECT
        SUM(CASE WHEN heart1 = 1 OR heart2 = 1 THEN 1 ELSE 0 END) as c_all,
        SUM(CASE WHEN ${myCol} = 1 THEN 1 ELSE 0 END) as c_mine,
        SUM(CASE WHEN ${partnerCol} = 1 THEN 1 ELSE 0 END) as c_partner,
        SUM(CASE WHEN heart1 = 1 AND heart2 = 1 THEN 1 ELSE 0 END) as c_both
       FROM items`
    )
  );

  return {
    all: Number(row?.c_all || 0),
    mine: Number(row?.c_mine || 0),
    partner: Number(row?.c_partner || 0),
    both: Number(row?.c_both || 0),
  };
}

export function queryLibraryItems(sql: any, opts: LibraryQueryOptions): LibraryQueryResult {
  const playlistsMeta = getPlaylistsMeta(sql);
  const favoritesCounts = getFavoritesCounts(sql, opts.viewerProfileId);

  if (opts.scope === 'meta') {
    const totalItems = playlistsMeta.reduce((acc, p) => acc + (p.itemCount || 0), 0);
    return {
      playlistsMeta,
      items: [],
      nextCursor: null,
      hasMore: false,
      totalCount: totalItems,
      favoritesCounts,
    };
  }

  const limit = Math.max(1, Math.min(250, Math.floor(opts.limit ?? (opts.scope === 'items' ? 250 : 40))));
  const offset = Math.max(0, Math.floor(opts.cursor ?? 0));
  const whereClauses: string[] = [];
  const params: any[] = [];

  let selectedPlaylist: PlaylistMeta | null = null;
  if (opts.scope === 'items') {
    if (!opts.listId) {
      throw new Error('listId is required when scope=items');
    }
    selectedPlaylist = playlistsMeta.find((p) => p.id === opts.listId) || null;
    whereClauses.push('i.playlist_id = ?');
    params.push(opts.listId);
  }

  if (opts.listKind && opts.listKind !== 'all') {
    whereClauses.push('p.kind = ?');
    params.push(opts.listKind);
  }

  if (opts.mediaKind && opts.mediaKind !== 'all') {
    whereClauses.push('i.kind = ?');
    params.push(opts.mediaKind);
  }

  if (opts.watched === 'watched') {
    whereClauses.push('i.watched_at IS NOT NULL');
  } else if (opts.watched === 'unwatched') {
    whereClauses.push('i.watched_at IS NULL');
  }

  const myCol = opts.viewerProfileId === 1 ? 'i.heart1' : 'i.heart2';
  const partnerCol = opts.viewerProfileId === 1 ? 'i.heart2' : 'i.heart1';

  if (opts.scope === 'favorites') {
    const group = opts.favGroup || 'all';
    if (group === 'mine') {
      whereClauses.push(`${myCol} = 1`);
    } else if (group === 'partner') {
      whereClauses.push(`${partnerCol} = 1`);
    } else if (group === 'both') {
      whereClauses.push('(i.heart1 = 1 AND i.heart2 = 1)');
    } else {
      whereClauses.push('(i.heart1 = 1 OR i.heart2 = 1)');
    }
  } else if (opts.favGroup && opts.favGroup !== 'all') {
    if (opts.favGroup === 'mine') whereClauses.push(`${myCol} = 1`);
    else if (opts.favGroup === 'partner') whereClauses.push(`${partnerCol} = 1`);
    else if (opts.favGroup === 'both') whereClauses.push('(i.heart1 = 1 AND i.heart2 = 1)');
  }

  const cleanQ = opts.q?.trim();
  if (cleanQ) {
    const likePattern = `%${cleanQ.replace(/[%_\\]/g, '\\$&')}%`;
    whereClauses.push("(i.title LIKE ? ESCAPE '\\' OR COALESCE(i.note, '') LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\')");
    params.push(likePattern, likePattern, likePattern);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  let orderSql = 'ORDER BY i.added_at DESC, i.id ASC';
  if (opts.scope === 'items') {
    if (opts.sort === 'recent') {
      orderSql = 'ORDER BY i.added_at DESC, i.id ASC';
    } else if (opts.sort === 'title') {
      orderSql = 'ORDER BY LOWER(i.title) ASC, i.sort_key ASC, i.id ASC';
    } else if (opts.sort === 'hearts') {
      orderSql = 'ORDER BY (i.heart1 + i.heart2) DESC, i.sort_key ASC, i.id ASC';
    } else {
      orderSql = 'ORDER BY COALESCE(i.season, 999999) ASC, COALESCE(i.episode, 999999) ASC, i.sort_key ASC, i.id ASC';
    }
  } else {
    if (opts.sort === 'title') {
      orderSql = 'ORDER BY LOWER(i.title) ASC, i.added_at DESC, i.id ASC';
    } else if (opts.sort === 'hearts') {
      orderSql = 'ORDER BY (i.heart1 + i.heart2) DESC, i.added_at DESC, i.id ASC';
    } else if (opts.sort === 'default') {
      orderSql = 'ORDER BY p.sort_key ASC, COALESCE(i.season, 999999) ASC, COALESCE(i.episode, 999999) ASC, i.sort_key ASC, i.id ASC';
    } else {
      orderSql = 'ORDER BY i.added_at DESC, i.id ASC';
    }
  }

  const countRow = queryOne(
    sql.exec(
      `SELECT COUNT(*) as total
       FROM items i
       INNER JOIN playlists p ON i.playlist_id = p.id
       ${whereSql}`,
      ...params
    )
  );
  const totalCount = Number(countRow?.total || 0);

  const rows = sql
    .exec(
      `SELECT i.*, p.name as playlist_name, p.emoji as playlist_emoji, p.kind as playlist_kind
       FROM items i
       INNER JOIN playlists p ON i.playlist_id = p.id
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

  return {
    playlistsMeta,
    ...(opts.scope === 'items' ? { playlist: selectedPlaylist } : {}),
    items: pageRows.map(mapItemRowWithMeta),
    nextCursor,
    hasMore,
    totalCount,
    favoritesCounts,
  };
}

export interface HistoryStats {
  totalCount: number;
  completedCount: number;
  totalWatchedSec: number;
  avgRating: number | null;
}

export interface HistoryPageResult {
  items: HistoryItem[];
  nextCursor: number | null;
  hasMore: boolean;
  stats: HistoryStats;
}

function mapHistoryRow(r: any): HistoryItem {
  return {
    id: Number(r.id),
    itemId: r.item_id ? String(r.item_id) : null,
    kind: r.kind as any,
    title: String(r.title),
    url: r.url ? String(r.url) : undefined,
    fp: r.fp_json ? JSON.parse(r.fp_json) : undefined,
    startedAt: Number(r.started_at),
    endedAt: r.ended_at !== null && r.ended_at !== undefined ? Number(r.ended_at) : undefined,
    watchedSec: Number(r.watched_sec || 0),
    lastPos: Number(r.last_pos || 0),
    duration: r.duration !== null && r.duration !== undefined ? Number(r.duration) : undefined,
    rating1: r.rating1 !== null && r.rating1 !== undefined ? Number(r.rating1) : null,
    rating2: r.rating2 !== null && r.rating2 !== undefined ? Number(r.rating2) : null,
    note1: r.note1 ? String(r.note1) : null,
    note2: r.note2 ? String(r.note2) : null,
  };
}

export function queryHistoryPage(
  sql: any,
  opts: { cursor?: number | null; limit?: number; activeOnly?: boolean; q?: string } = {}
): HistoryPageResult {
  const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 20)));

  const statsRow = queryOne(
    sql.exec(
      `SELECT
        COUNT(*) as total_count,
        SUM(CASE WHEN ended_at IS NOT NULL THEN 1 ELSE 0 END) as completed_count,
        COALESCE(SUM(watched_sec), 0) as total_watched_sec,
        AVG(CASE
          WHEN rating1 IS NOT NULL AND rating2 IS NOT NULL THEN (rating1 + rating2) / 2.0
          WHEN rating1 IS NOT NULL THEN rating1 * 1.0
          WHEN rating2 IS NOT NULL THEN rating2 * 1.0
          ELSE NULL
        END) as avg_rating
       FROM history`
    )
  );

  const stats: HistoryStats = {
    totalCount: Number(statsRow?.total_count || 0),
    completedCount: Number(statsRow?.completed_count || 0),
    totalWatchedSec: Number(statsRow?.total_watched_sec || 0),
    avgRating:
      statsRow?.avg_rating !== null && statsRow?.avg_rating !== undefined
        ? Number(Number(statsRow.avg_rating).toFixed(2))
        : null,
  };

  if (opts.activeOnly) {
    const activeItems = getContinueWatching(sql, limit);
    return {
      items: activeItems,
      nextCursor: null,
      hasMore: false,
      stats,
    };
  }

  const whereClauses: string[] = [];
  const params: any[] = [];

  if (typeof opts.cursor === 'number' && Number.isFinite(opts.cursor) && opts.cursor > 0) {
    whereClauses.push('id < ?');
    params.push(Math.floor(opts.cursor));
  }

  const cleanQ = opts.q?.trim();
  if (cleanQ) {
    const likePattern = `%${cleanQ.replace(/[%_\\]/g, '\\$&')}%`;
    whereClauses.push("(title LIKE ? ESCAPE '\\' OR COALESCE(note1, '') LIKE ? ESCAPE '\\' OR COALESCE(note2, '') LIKE ? ESCAPE '\\')");
    params.push(likePattern, likePattern, likePattern);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  const rows = sql
    .exec(
      `SELECT * FROM history
       ${whereSql}
       ORDER BY id DESC
       LIMIT ?`,
      ...params,
      limit + 1
    )
    .toArray();

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items = pageRows.map(mapHistoryRow);
  const nextCursor = hasMore && items.length > 0 ? items[items.length - 1].id : null;

  return {
    items,
    nextCursor,
    hasMore,
    stats,
  };
}

export interface PlansPageResult {
  items: Plan[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number;
}

export function queryPlansPage(
  sql: any,
  opts: { cursor?: string | null; limit?: number } = {}
): PlansPageResult {
  const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 50)));

  const countRow = queryOne(sql.exec('SELECT COUNT(*) as total FROM plans'));
  const totalCount = Number(countRow?.total || 0);

  let whereSql = '';
  const params: any[] = [];

  if (opts.cursor) {
    const sepIdx = opts.cursor.indexOf(':');
    if (sepIdx <= 0) {
      throw new Error('invalid_cursor');
    }
    const cursorStartsAt = Number(opts.cursor.slice(0, sepIdx));
    const cursorId = opts.cursor.slice(sepIdx + 1);
    if (!Number.isFinite(cursorStartsAt) || !cursorId) {
      throw new Error('invalid_cursor');
    }
    whereSql = 'WHERE (starts_at > ? OR (starts_at = ? AND id > ?))';
    params.push(cursorStartsAt, cursorStartsAt, cursorId);
  }

  const rows = sql
    .exec(
      `SELECT * FROM plans
       ${whereSql}
       ORDER BY starts_at ASC, id ASC
       LIMIT ?`,
      ...params,
      limit + 1
    )
    .toArray();

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items: Plan[] = pageRows.map((r: any) => ({
    id: String(r.id),
    title: String(r.title),
    startsAt: Number(r.starts_at),
    itemId: r.item_id ? String(r.item_id) : null,
    note: r.note ? String(r.note) : undefined,
    yearly: Boolean(r.yearly),
    createdBy: Number(r.created_by) as 1 | 2,
  }));

  const last = items[items.length - 1];
  const nextCursor = hasMore && last ? `${last.startsAt}:${last.id}` : null;

  return {
    items,
    nextCursor,
    hasMore,
    totalCount,
  };
}

/**
 * YouTube metadata fetcher using YouTube oEmbed endpoint (Section 11).
 */
export async function fetchYouTubeMeta(ytId: string): Promise<{ title: string; author?: string } | null> {
  if (!ytId || !/^[a-zA-Z0-9_-]{11}$/.test(ytId)) {
    return null;
  }

  const targetUrl = `https://www.youtube.com/watch?v=${ytId}`;
  const oEmbedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl)}&format=json`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000); // 3-second timeout

    const resp = await fetch(oEmbedUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'ReyLa/1.0',
      },
    });
    clearTimeout(timer);

    if (resp.ok) {
      const data = (await resp.json()) as { title?: string; author_name?: string };
      if (data.title) {
        return {
          title: data.title,
          author: data.author_name,
        };
      }
    }
  } catch {
    // Timeout or network error
  }

  return null;
}
