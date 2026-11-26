/**
 * Targeted API clients for ReyLa Library, History, Favorites, and Plans.
 * Replaces legacy full-database /api/export polling on realtime sync events.
 */

import type { PlaylistMeta, HistoryItem, Plan, PlaylistItem } from '../../shared/protocol';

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

export interface LibraryResponse {
  playlistsMeta: PlaylistMeta[];
  playlist?: PlaylistMeta | null;
  items: LibraryItemWithMeta[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number;
  favoritesCounts: FavoritesCounts;
}

export interface HistoryStats {
  totalCount: number;
  completedCount: number;
  totalWatchedSec: number;
  avgRating: number | null;
}

export interface HistoryResponse {
  items: HistoryItem[];
  nextCursor: number | null;
  hasMore: boolean;
  stats: HistoryStats;
}

export interface PlansResponse {
  items: Plan[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number;
}

export async function fetchLibraryMeta(): Promise<PlaylistMeta[] | null> {
  const resp = await fetch('/api/library?scope=meta', { cache: 'no-store' });
  if (!resp.ok) return null;
  const data = (await resp.json()) as LibraryResponse;
  return Array.isArray(data.playlistsMeta) ? data.playlistsMeta : null;
}

export async function fetchLibraryQuery(params: {
  scope: 'meta' | 'items' | 'all' | 'favorites';
  listId?: string;
  listKind?: 'all' | 'playlist' | 'series';
  mediaKind?: 'all' | 'url' | 'youtube' | 'file';
  favGroup?: 'all' | 'mine' | 'partner' | 'both';
  watched?: 'all' | 'watched' | 'unwatched';
  sort?: 'default' | 'recent' | 'title' | 'hearts';
  q?: string;
  cursor?: string | null;
  limit?: number;
  signal?: AbortSignal;
}): Promise<LibraryResponse> {
  const sp = new URLSearchParams();
  sp.set('scope', params.scope);
  if (params.listId) sp.set('listId', params.listId);
  if (params.listKind && params.listKind !== 'all') sp.set('listKind', params.listKind);
  if (params.mediaKind && params.mediaKind !== 'all') sp.set('mediaKind', params.mediaKind);
  if (params.favGroup) sp.set('favGroup', params.favGroup);
  if (params.watched && params.watched !== 'all') sp.set('watched', params.watched);
  if (params.sort) sp.set('sort', params.sort);
  if (params.q && params.q.trim()) sp.set('q', params.q.trim());
  if (params.cursor) sp.set('cursor', params.cursor);
  if (params.limit) sp.set('limit', String(params.limit));

  const resp = await fetch(`/api/library?${sp.toString()}`, {
    cache: 'no-store',
    signal: params.signal,
  });
  if (!resp.ok) {
    throw new Error(`library_fetch_failed_${resp.status}`);
  }
  return (await resp.json()) as LibraryResponse;
}

export async function fetchContinueWatching(): Promise<HistoryItem[] | null> {
  const resp = await fetch('/api/history?activeOnly=1&limit=10', { cache: 'no-store' });
  if (!resp.ok) return null;
  const data = (await resp.json()) as HistoryResponse;
  return Array.isArray(data.items) ? data.items : null;
}

export async function fetchHistoryPage(params: {
  cursor?: number | null;
  limit?: number;
  q?: string;
  signal?: AbortSignal;
} = {}): Promise<HistoryResponse> {
  const sp = new URLSearchParams();
  sp.set('limit', String(params.limit ?? 20));
  if (params.cursor) sp.set('cursor', String(params.cursor));
  if (params.q && params.q.trim()) sp.set('q', params.q.trim());

  const resp = await fetch(`/api/history?${sp.toString()}`, {
    cache: 'no-store',
    signal: params.signal,
  });
  if (!resp.ok) {
    throw new Error(`history_fetch_failed_${resp.status}`);
  }
  return (await resp.json()) as HistoryResponse;
}

export async function fetchPlansList(limit: number = 100): Promise<Plan[] | null> {
  const resp = await fetch(`/api/plans?limit=${limit}`, { cache: 'no-store' });
  if (!resp.ok) return null;
  const data = (await resp.json()) as PlansResponse;
  return Array.isArray(data.items) ? data.items : null;
}
