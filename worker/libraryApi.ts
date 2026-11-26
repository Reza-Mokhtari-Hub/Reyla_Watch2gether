/**
 * Validated, targeted read REST API handlers for /api/library, /api/history, and /api/plans.
 */

import {
  queryLibraryItems,
  queryHistoryPage,
  queryPlansPage,
} from './library';

const VALID_SCOPES = new Set(['meta', 'items', 'all', 'favorites']);
const VALID_LIST_KINDS = new Set(['all', 'playlist', 'series']);
const VALID_MEDIA_KINDS = new Set(['all', 'url', 'youtube', 'file']);
const VALID_FAV_GROUPS = new Set(['all', 'mine', 'partner', 'both']);
const VALID_WATCHED = new Set(['all', 'watched', 'unwatched']);
const VALID_SORTS = new Set(['default', 'recent', 'title', 'hearts']);

function jsonResponse(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

function parseOptionalInt(
  raw: string | null,
  field: string,
  min: number,
  max: number
): { ok: true; value: number | undefined } | { ok: false; error: string } {
  if (raw === null || raw === '') return { ok: true, value: undefined };
  if (!/^-?\d+$/.test(raw.trim())) {
    return { ok: false, error: `invalid_${field}` };
  }
  const n = Number(raw.trim());
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    return { ok: false, error: `invalid_${field}` };
  }
  return { ok: true, value: n };
}

export function handleLibraryReadRequest(
  request: Request,
  url: URL,
  sql: any,
  sessionProfileId: 1 | 2 | null
): Response | null {
  if (url.pathname === '/api/library' && request.method === 'GET') {
    const scopeRaw = url.searchParams.get('scope') || 'meta';
    if (!VALID_SCOPES.has(scopeRaw)) {
      return jsonResponse({ error: 'invalid_scope' }, 400);
    }
    const scope = scopeRaw as 'meta' | 'items' | 'all' | 'favorites';

    const listId = url.searchParams.get('listId')?.trim() || undefined;
    if (scope === 'items' && !listId) {
      return jsonResponse({ error: 'missing_list_id' }, 400);
    }
    if (listId && listId.length > 100) {
      return jsonResponse({ error: 'invalid_list_id' }, 400);
    }

    const listKindRaw = url.searchParams.get('listKind') || 'all';
    if (!VALID_LIST_KINDS.has(listKindRaw)) {
      return jsonResponse({ error: 'invalid_list_kind' }, 400);
    }

    const mediaKindRaw = url.searchParams.get('mediaKind') || 'all';
    if (!VALID_MEDIA_KINDS.has(mediaKindRaw)) {
      return jsonResponse({ error: 'invalid_media_kind' }, 400);
    }

    const favGroupRaw = url.searchParams.get('favGroup') || 'all';
    if (!VALID_FAV_GROUPS.has(favGroupRaw)) {
      return jsonResponse({ error: 'invalid_fav_group' }, 400);
    }

    const watchedRaw = url.searchParams.get('watched') || 'all';
    if (!VALID_WATCHED.has(watchedRaw)) {
      return jsonResponse({ error: 'invalid_watched_filter' }, 400);
    }

    const sortRaw =
      url.searchParams.get('sort') ||
      (scope === 'items' ? 'default' : 'recent');
    if (!VALID_SORTS.has(sortRaw)) {
      return jsonResponse({ error: 'invalid_sort' }, 400);
    }

    const limitParsed = parseOptionalInt(url.searchParams.get('limit'), 'limit', 1, 250);
    if (!limitParsed.ok) {
      return jsonResponse({ error: limitParsed.error }, 400);
    }

    const cursorParsed = parseOptionalInt(url.searchParams.get('cursor'), 'cursor', 0, 1_000_000);
    if (!cursorParsed.ok) {
      return jsonResponse({ error: cursorParsed.error }, 400);
    }

    const profileOverrideRaw = url.searchParams.get('profileId');
    let viewerProfileId: 1 | 2 = sessionProfileId || 1;
    if (profileOverrideRaw !== null && profileOverrideRaw !== '') {
      if (profileOverrideRaw !== '1' && profileOverrideRaw !== '2') {
        return jsonResponse({ error: 'invalid_profile_id' }, 400);
      }
      if (!sessionProfileId) {
        viewerProfileId = Number(profileOverrideRaw) as 1 | 2;
      }
    }

    const q = (url.searchParams.get('q') || '').slice(0, 100);

    const data = queryLibraryItems(sql, {
      scope,
      listId,
      listKind: listKindRaw as any,
      mediaKind: mediaKindRaw as any,
      favGroup: favGroupRaw as any,
      watched: watchedRaw as any,
      sort: sortRaw as any,
      q,
      cursor: cursorParsed.value,
      limit: limitParsed.value,
      viewerProfileId,
    });

    return jsonResponse(data, 200);
  }

  if (url.pathname === '/api/history' && request.method === 'GET') {
    const limitParsed = parseOptionalInt(url.searchParams.get('limit'), 'limit', 1, 100);
    if (!limitParsed.ok) {
      return jsonResponse({ error: limitParsed.error }, 400);
    }

    const cursorParsed = parseOptionalInt(url.searchParams.get('cursor'), 'cursor', 1, Number.MAX_SAFE_INTEGER);
    if (!cursorParsed.ok) {
      return jsonResponse({ error: cursorParsed.error }, 400);
    }

    const activeOnlyRaw = url.searchParams.get('activeOnly');
    if (activeOnlyRaw !== null && activeOnlyRaw !== '' && activeOnlyRaw !== '0' && activeOnlyRaw !== '1') {
      return jsonResponse({ error: 'invalid_active_only' }, 400);
    }

    const q = (url.searchParams.get('q') || '').slice(0, 100);

    const data = queryHistoryPage(sql, {
      cursor: cursorParsed.value ?? null,
      limit: limitParsed.value,
      activeOnly: activeOnlyRaw === '1',
      q,
    });

    return jsonResponse(data, 200);
  }

  if (url.pathname === '/api/plans' && request.method === 'GET') {
    const limitParsed = parseOptionalInt(url.searchParams.get('limit'), 'limit', 1, 100);
    if (!limitParsed.ok) {
      return jsonResponse({ error: limitParsed.error }, 400);
    }

    const cursor = url.searchParams.get('cursor');
    try {
      const data = queryPlansPage(sql, {
        cursor,
        limit: limitParsed.value,
      });
      return jsonResponse(data, 200);
    } catch (err: any) {
      if (err?.message === 'invalid_cursor') {
        return jsonResponse({ error: 'invalid_cursor' }, 400);
      }
      throw err;
    }
  }

  return null;
}
