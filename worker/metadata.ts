/**
 * Server-side TMDB Integration with SQLite Caching, Rate-Limiting & Graceful Manual Fallback.
 * Keeps TMDB_API_KEY strictly on the Cloudflare Worker / DO side (never exposed to clients).
 */

import { queryOne } from './db';
import type { HttpRateLimiter } from './lounge';

export interface TmdbEnv {
  TMDB_API_KEY?: string;
}

export interface TmdbSearchResultItem {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  title: string;
  originalTitle: string | null;
  year: string | null;
  overview: string | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  voteAverage: number | null;
}

export interface TmdbDetailsResult {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  title: string;
  originalTitle: string | null;
  year: string | null;
  overview: string | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  runtimeMin: number | null;
  genres: string[];
  voteAverage: number | null;
  seasonsCount: number | null;
  seasons: Array<{ seasonNumber: number; name: string; episodeCount: number }>;
}

export interface TmdbSeasonResult {
  tmdbId: number;
  seasonNumber: number;
  name: string;
  episodes: Array<{
    episodeNumber: number;
    name: string;
    overview: string | null;
    runtimeMin: number | null;
    stillUrl: string | null;
  }>;
}

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMG_BASE = 'https://image.tmdb.org/t/p/w500';
const SEARCH_TTL_MS = 6 * 3600_000;
const DETAIL_TTL_MS = 24 * 3600_000;

function jsonRes(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export function isTmdbConfigured(env?: TmdbEnv): boolean {
  return Boolean(env?.TMDB_API_KEY && env.TMDB_API_KEY.trim().length >= 8);
}

function imgUrl(path: unknown, size: 'w500' | 'w780' = 'w500'): string | null {
  if (typeof path !== 'string' || !path.startsWith('/')) return null;
  return `https://image.tmdb.org/t/p/${size}${path}`;
}

function normalizeLang(raw: string | null): 'fa-IR' | 'en-US' {
  return raw === 'en' || raw === 'en-US' ? 'en-US' : 'fa-IR';
}

function getCachedTmdb<T>(sql: any, cacheKey: string, now: number): T | null {
  const row = queryOne(
    sql.exec('SELECT payload_json, expires_at FROM tmdb_cache WHERE cache_key = ? LIMIT 1', cacheKey)
  );
  if (!row) return null;
  if (Number(row.expires_at) <= now) {
    sql.exec('DELETE FROM tmdb_cache WHERE cache_key = ?', cacheKey);
    return null;
  }
  try {
    return JSON.parse(String(row.payload_json)) as T;
  } catch {
    return null;
  }
}

function setCachedTmdb(sql: any, cacheKey: string, payload: unknown, ttlMs: number, now: number): void {
  sql.exec(
    `INSERT INTO tmdb_cache (cache_key, payload_json, expires_at, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       payload_json = excluded.payload_json,
       expires_at = excluded.expires_at,
       updated_at = excluded.updated_at`,
    cacheKey,
    JSON.stringify(payload),
    now + ttlMs,
    now
  );
}

async function fetchTmdbUpstream(
  path: string,
  params: Record<string, string>,
  apiKey: string,
  fetcher: typeof fetch
): Promise<{ ok: true; data: any } | { ok: false; status: number; reason: string }> {
  const url = new URL(`${TMDB_BASE}${path}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  url.searchParams.set('include_adult', 'false');

  const trimmedKey = apiKey.trim();
  const isV4Bearer = trimmedKey.includes('.') || trimmedKey.length > 48;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (isV4Bearer) {
    headers['Authorization'] = `Bearer ${trimmedKey}`;
  } else {
    url.searchParams.set('api_key', trimmedKey);
  }

  try {
    const resp = await fetcher(url.toString(), { method: 'GET', headers });
    if (!resp.ok) {
      return { ok: false, status: resp.status, reason: `tmdb_http_${resp.status}` };
    }
    const data = await resp.json();
    return { ok: true, data };
  } catch {
    return { ok: false, status: 502, reason: 'tmdb_network_error' };
  }
}

export async function searchTmdbMetadata(
  sql: any,
  env: TmdbEnv,
  opts: {
    query: string;
    type?: 'multi' | 'movie' | 'tv';
    lang?: string | null;
    now?: number;
    fetcher?: typeof fetch;
  }
): Promise<{
  available: boolean;
  manualRequired: boolean;
  cached?: boolean;
  reason?: string;
  results: TmdbSearchResultItem[];
}> {
  const q = opts.query.trim().slice(0, 100);
  if (!q) {
    return { available: true, manualRequired: false, results: [] };
  }
  if (!isTmdbConfigured(env)) {
    return { available: false, manualRequired: true, reason: 'tmdb_not_configured', results: [] };
  }

  const now = opts.now ?? Date.now();
  const lang = normalizeLang(opts.lang ?? null);
  const type = opts.type === 'movie' || opts.type === 'tv' ? opts.type : 'multi';
  const cacheKey = `search:${type}:${lang}:${q.toLowerCase()}`;

  const cached = getCachedTmdb<TmdbSearchResultItem[]>(sql, cacheKey, now);
  if (cached) {
    return { available: true, manualRequired: false, cached: true, results: cached };
  }

  const fetcher = opts.fetcher ?? fetch;
  const endpoint = type === 'movie' ? '/search/movie' : type === 'tv' ? '/search/tv' : '/search/multi';
  const up = await fetchTmdbUpstream(endpoint, { query: q, language: lang, page: '1' }, env.TMDB_API_KEY!, fetcher);

  if (!up.ok) {
    return { available: false, manualRequired: true, reason: up.reason, results: [] };
  }

  const rawResults = Array.isArray(up.data?.results) ? up.data.results : [];
  const mapped: TmdbSearchResultItem[] = [];

  for (const r of rawResults) {
    const mediaType: 'movie' | 'tv' | null =
      type === 'movie'
        ? 'movie'
        : type === 'tv'
        ? 'tv'
        : r.media_type === 'movie' || r.media_type === 'tv'
        ? r.media_type
        : null;
    if (!mediaType || !r.id) continue;

    const dateStr = String(r.release_date || r.first_air_date || '');
    const title = String(r.title || r.name || r.original_title || r.original_name || '').trim();
    if (!title) continue;

    mapped.push({
      tmdbId: Number(r.id),
      mediaType,
      title,
      originalTitle: r.original_title || r.original_name ? String(r.original_title || r.original_name) : null,
      year: dateStr.length >= 4 ? dateStr.slice(0, 4) : null,
      overview: typeof r.overview === 'string' && r.overview.trim() ? r.overview.trim().slice(0, 500) : null,
      posterUrl: imgUrl(r.poster_path, 'w500'),
      backdropUrl: imgUrl(r.backdrop_path, 'w780'),
      voteAverage:
        typeof r.vote_average === 'number' && Number.isFinite(r.vote_average)
          ? Math.round(r.vote_average * 10) / 10
          : null,
    });
    if (mapped.length >= 16) break;
  }

  setCachedTmdb(sql, cacheKey, mapped, SEARCH_TTL_MS, now);
  return { available: true, manualRequired: false, cached: false, results: mapped };
}

export async function getTmdbItemDetails(
  sql: any,
  env: TmdbEnv,
  opts: {
    mediaType: 'movie' | 'tv';
    tmdbId: number;
    lang?: string | null;
    now?: number;
    fetcher?: typeof fetch;
  }
): Promise<{
  available: boolean;
  manualRequired: boolean;
  cached?: boolean;
  reason?: string;
  item: TmdbDetailsResult | null;
}> {
  if (!Number.isInteger(opts.tmdbId) || opts.tmdbId <= 0) {
    return { available: false, manualRequired: true, reason: 'invalid_tmdb_id', item: null };
  }
  if (!isTmdbConfigured(env)) {
    return { available: false, manualRequired: true, reason: 'tmdb_not_configured', item: null };
  }

  const now = opts.now ?? Date.now();
  const lang = normalizeLang(opts.lang ?? null);
  const cacheKey = `detail:${opts.mediaType}:${opts.tmdbId}:${lang}`;

  const cached = getCachedTmdb<TmdbDetailsResult>(sql, cacheKey, now);
  if (cached) {
    return { available: true, manualRequired: false, cached: true, item: cached };
  }

  const fetcher = opts.fetcher ?? fetch;
  const up = await fetchTmdbUpstream(`/${opts.mediaType}/${opts.tmdbId}`, { language: lang }, env.TMDB_API_KEY!, fetcher);

  if (!up.ok || !up.data?.id) {
    return {
      available: false,
      manualRequired: true,
      reason: up.ok ? 'tmdb_not_found' : up.reason,
      item: null,
    };
  }

  const d = up.data;
  const dateStr = String(d.release_date || d.first_air_date || '');
  const runtimeRaw =
    typeof d.runtime === 'number'
      ? d.runtime
      : Array.isArray(d.episode_run_time) && typeof d.episode_run_time[0] === 'number'
      ? d.episode_run_time[0]
      : null;

  const seasons = Array.isArray(d.seasons)
    ? d.seasons
        .filter((s: any) => Number(s.season_number) > 0)
        .map((s: any) => ({
          seasonNumber: Number(s.season_number),
          name: String(s.name || `Season ${s.season_number}`),
          episodeCount: Number(s.episode_count || 0),
        }))
    : [];

  const detail: TmdbDetailsResult = {
    tmdbId: Number(d.id),
    mediaType: opts.mediaType,
    title: String(d.title || d.name || d.original_title || d.original_name || ''),
    originalTitle: d.original_title || d.original_name ? String(d.original_title || d.original_name) : null,
    year: dateStr.length >= 4 ? dateStr.slice(0, 4) : null,
    overview: typeof d.overview === 'string' && d.overview.trim() ? d.overview.trim().slice(0, 1000) : null,
    posterUrl: imgUrl(d.poster_path, 'w500'),
    backdropUrl: imgUrl(d.backdrop_path, 'w780'),
    runtimeMin: runtimeRaw && runtimeRaw > 0 ? Math.round(runtimeRaw) : null,
    genres: Array.isArray(d.genres) ? d.genres.map((g: any) => String(g.name)).slice(0, 5) : [],
    voteAverage:
      typeof d.vote_average === 'number' && Number.isFinite(d.vote_average)
        ? Math.round(d.vote_average * 10) / 10
        : null,
    seasonsCount: typeof d.number_of_seasons === 'number' ? Number(d.number_of_seasons) : null,
    seasons,
  };

  setCachedTmdb(sql, cacheKey, detail, DETAIL_TTL_MS, now);
  return { available: true, manualRequired: false, cached: false, item: detail };
}

export async function getTmdbSeasonEpisodes(
  sql: any,
  env: TmdbEnv,
  opts: {
    tmdbId: number;
    seasonNumber: number;
    lang?: string | null;
    now?: number;
    fetcher?: typeof fetch;
  }
): Promise<{
  available: boolean;
  manualRequired: boolean;
  cached?: boolean;
  reason?: string;
  season: TmdbSeasonResult | null;
}> {
  if (!Number.isInteger(opts.tmdbId) || opts.tmdbId <= 0 || !Number.isInteger(opts.seasonNumber) || opts.seasonNumber < 0) {
    return { available: false, manualRequired: true, reason: 'invalid_season_params', season: null };
  }
  if (!isTmdbConfigured(env)) {
    return { available: false, manualRequired: true, reason: 'tmdb_not_configured', season: null };
  }

  const now = opts.now ?? Date.now();
  const lang = normalizeLang(opts.lang ?? null);
  const cacheKey = `season:${opts.tmdbId}:${opts.seasonNumber}:${lang}`;

  const cached = getCachedTmdb<TmdbSeasonResult>(sql, cacheKey, now);
  if (cached) {
    return { available: true, manualRequired: false, cached: true, season: cached };
  }

  const fetcher = opts.fetcher ?? fetch;
  const up = await fetchTmdbUpstream(
    `/tv/${opts.tmdbId}/season/${opts.seasonNumber}`,
    { language: lang },
    env.TMDB_API_KEY!,
    fetcher
  );

  if (!up.ok || !Array.isArray(up.data?.episodes)) {
    return {
      available: false,
      manualRequired: true,
      reason: up.ok ? 'tmdb_season_not_found' : up.reason,
      season: null,
    };
  }

  const season: TmdbSeasonResult = {
    tmdbId: opts.tmdbId,
    seasonNumber: opts.seasonNumber,
    name: String(up.data.name || `فصل ${opts.seasonNumber}`),
    episodes: up.data.episodes.map((ep: any) => ({
      episodeNumber: Number(ep.episode_number || 0),
      name: String(ep.name || `قسمت ${ep.episode_number}`),
      overview: typeof ep.overview === 'string' && ep.overview.trim() ? ep.overview.trim().slice(0, 300) : null,
      runtimeMin: typeof ep.runtime === 'number' && ep.runtime > 0 ? Math.round(ep.runtime) : null,
      stillUrl: imgUrl(ep.still_path, 'w500'),
    })),
  };

  setCachedTmdb(sql, cacheKey, season, DETAIL_TTL_MS, now);
  return { available: true, manualRequired: false, cached: false, season };
}

export async function handleMetadataRequest(
  request: Request,
  url: URL,
  sql: any,
  env: TmdbEnv,
  profileId: 1 | 2 | null,
  limiter: HttpRateLimiter
): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/metadata/tmdb')) return null;

  if (profileId !== 1 && profileId !== 2) {
    return jsonRes({ error: 'profile_required' }, 403);
  }

  if (url.pathname === '/api/metadata/tmdb/status' && request.method === 'GET') {
    return jsonRes(
      {
        configured: isTmdbConfigured(env),
        attributionText: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
        imageBase: TMDB_IMG_BASE,
      },
      200
    );
  }

  if (!limiter.allow(`tmdb:${profileId}`, 30, 60_000)) {
    return jsonRes({ error: 'rate_limited' }, 429);
  }

  if (url.pathname === '/api/metadata/tmdb/search' && request.method === 'GET') {
    const query = url.searchParams.get('q') || '';
    const type = (url.searchParams.get('type') as any) || 'multi';
    const lang = url.searchParams.get('language') || url.searchParams.get('lang');
    const data = await searchTmdbMetadata(sql, env, { query, type, lang });
    const configured = isTmdbConfigured(env);
    return jsonRes(
      {
        configured,
        ...data,
        results: data.results.map((r) => ({
          ...r,
          rating: r.voteAverage,
        })),
      },
      200
    );
  }

  const seasonMatch = url.pathname.match(/^\/api\/metadata\/tmdb\/tv\/(\d+)\/season\/(\d+)$/);
  if (seasonMatch && request.method === 'GET') {
    const tmdbId = Number(seasonMatch[1]);
    const seasonNumber = Number(seasonMatch[2]);
    const lang = url.searchParams.get('language') || url.searchParams.get('lang');
    const data = await getTmdbSeasonEpisodes(sql, env, { tmdbId, seasonNumber, lang });
    return jsonRes(
      {
        configured: isTmdbConfigured(env),
        ...data,
        episodes: (data.season?.episodes || []).map((ep) => ({
          seasonNumber,
          episodeNumber: ep.episodeNumber,
          title: ep.name,
          overview: ep.overview || '',
          runtimeMinutes: ep.runtimeMin,
          airDate: null,
          stillUrl: ep.stillUrl,
        })),
      },
      200
    );
  }

  const detailMatch = url.pathname.match(/^\/api\/metadata\/tmdb\/(movie|tv)\/(\d+)$/);
  if (detailMatch && request.method === 'GET') {
    const mediaType = detailMatch[1] as 'movie' | 'tv';
    const tmdbId = Number(detailMatch[2]);
    const lang = url.searchParams.get('language') || url.searchParams.get('lang');
    const data = await getTmdbItemDetails(sql, env, { mediaType, tmdbId, lang });
    return jsonRes(
      {
        configured: isTmdbConfigured(env),
        ...data,
        details: data.item,
      },
      200
    );
  }

  return jsonRes({ error: 'not_found' }, 404);
}
