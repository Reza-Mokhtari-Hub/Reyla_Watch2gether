/**
 * Advanced Couple Profiles, Bio/Mood/Readiness Status, and Strict Avatar Upload/Serving
 * for ReyLa 2.0 (Phase 5). Strictly enforces 2-profile design (id 1 & 2 only).
 */

import { queryOne } from './db';
import { getSeatsState } from './presence';
import type { HttpRateLimiter } from './lounge';

export interface ProfileEnv {
  AVATARS?: R2Bucket;
}

export const MOOD_PRESETS = [
  { key: 'cozy', emoji: '☕', labelFa: 'حس فیلم دنج', labelEn: 'Cozy vibe' },
  { key: 'excited', emoji: '🍿', labelFa: 'آماده هیجان', labelEn: 'Hyped' },
  { key: 'romantic', emoji: '💗', labelFa: 'حس عاشقانه', labelEn: 'Romantic' },
  { key: 'sleepy', emoji: '🌙', labelFa: 'خواب‌آلود ولی پایه', labelEn: 'Sleepy but in' },
  { key: 'comedy', emoji: '😂', labelFa: 'پایه کمدی', labelEn: 'Need laughs' },
  { key: 'thriller', emoji: '🕵️', labelFa: 'مود معمایی', labelEn: 'Mystery mood' },
] as const;

export const MAX_AVATAR_BYTES = 1_572_864; // 1.5 MiB

export const ALLOWED_AVATAR_MIMES = new Map<string, 'jpg' | 'png' | 'webp'>([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

export interface ExtendedProfileDTO {
  id: 1 | 2;
  name: string;
  emoji: string;
  color: string;
  prefs: Record<string, any>;
  createdAt: number;
  taken: boolean;
  live: boolean;
  bio: string | null;
  moodKey: string | null;
  moodText: string | null;
  readyToWatch: boolean;
  statusText: string | null;
  favoriteTheme: string | null;
  avatarKey: string | null;
  avatarUrl: string | null;
  avatarUpdatedAt: number | null;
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

/**
 * Inspects binary magic headers strictly. Rejects SVG, HTML, scripts, PE/ELF executables, etc.
 */
export function detectSafeAvatarType(
  bytes: Uint8Array,
  declaredMime?: string | null
): { ok: true; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; ext: 'jpg' | 'png' | 'webp' } | { ok: false; error: string } {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 12) {
    return { ok: false, error: 'empty_or_invalid_image' };
  }
  if (bytes.byteLength > MAX_AVATAR_BYTES) {
    return { ok: false, error: 'avatar_too_large' };
  }

  let detectedMime: 'image/jpeg' | 'image/png' | 'image/webp' | null = null;
  let ext: 'jpg' | 'png' | 'webp' | null = null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    detectedMime = 'image/jpeg';
    ext = 'jpg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  else if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    detectedMime = 'image/png';
    ext = 'png';
  }
  // WebP: RIFF....WEBP
  else if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    detectedMime = 'image/webp';
    ext = 'webp';
  }

  if (!detectedMime || !ext) {
    return { ok: false, error: 'unsupported_image_format' };
  }

  if (declaredMime && declaredMime.trim()) {
    const cleanDeclared = declaredMime.split(';')[0].trim().toLowerCase();
    const mappedExt = ALLOWED_AVATAR_MIMES.get(cleanDeclared);
    if (!mappedExt) {
      return { ok: false, error: 'disallowed_mime_type' };
    }
    if (mappedExt !== ext) {
      return { ok: false, error: 'mime_magic_mismatch' };
    }
  }

  return { ok: true, mimeType: detectedMime, ext };
}

export function getExtendedProfiles(sql: any): ExtendedProfileDTO[] {
  const rows = sql.exec('SELECT * FROM profiles ORDER BY id ASC').toArray();
  const seats = getSeatsState(sql);
  const out: ExtendedProfileDTO[] = [];

  for (const id of [1, 2] as const) {
    const r = rows.find((row: any) => Number(row.id) === id);
    const avatarUpdatedAt = r?.avatar_updated_at ? Number(r.avatar_updated_at) : null;
    const avatarKey = r?.avatar_key ? String(r.avatar_key) : null;
    out.push({
      id,
      name: r?.name && String(r.name).trim() ? String(r.name) : id === 1 ? 'پروفایل ۱' : 'پروفایل ۲',
      emoji: r?.emoji ? String(r.emoji) : id === 1 ? '🎬' : '🌸',
      color: r?.color ? String(r.color) : id === 1 ? '#38BDF8' : '#FF5C7A',
      prefs: r?.prefs_json ? (() => { try { return JSON.parse(r.prefs_json); } catch { return {}; } })() : {},
      createdAt: Number(r?.created_at || Date.now()),
      taken: true,
      live: Boolean(seats[id]?.online),
      bio: r?.bio ? String(r.bio) : null,
      moodKey: r?.mood_key ? String(r.mood_key) : null,
      moodText: r?.mood_text ? String(r.mood_text) : null,
      readyToWatch: Boolean(r?.ready_to_watch),
      statusText: r?.status_text ? String(r.status_text) : null,
      favoriteTheme: r?.favorite_theme ? String(r.favorite_theme) : null,
      avatarKey,
      avatarUrl: avatarKey ? `/api/profiles/${id}/avatar?v=${avatarUpdatedAt || 1}` : null,
      avatarUpdatedAt,
    });
  }
  return out;
}

export function getCoupleActivitySummary(sql: any) {
  const hist = queryOne(sql.exec('SELECT COUNT(*) AS cnt, COALESCE(SUM(watched_sec), 0) AS sec FROM history'));
  const moments = queryOne(sql.exec('SELECT COUNT(*) AS cnt FROM moments'));
  const matches = queryOne(
    sql.exec(
      `SELECT COUNT(*) AS cnt FROM pitches p
       INNER JOIN pitch_votes v1 ON v1.pitch_id = p.id AND v1.profile_id = 1 AND v1.vote = 1
       INNER JOIN pitch_votes v2 ON v2.pitch_id = p.id AND v2.profile_id = 2 AND v2.vote = 1`
    )
  );
  const reviews = queryOne(sql.exec('SELECT COUNT(*) AS cnt FROM blind_reviews WHERE submitted_at IS NOT NULL'));

  return {
    sessionsCount: Number(hist?.cnt || 0),
    totalWatchHours: Math.round((Number(hist?.sec || 0) / 3600) * 10) / 10,
    momentsCount: Number(moments?.cnt || 0),
    matchesCount: Number(matches?.cnt || 0),
    submittedReviewsCount: Number(reviews?.cnt || 0),
  };
}

export function updateExtendedProfile(
  sql: any,
  profileId: 1 | 2,
  input: Record<string, unknown>
): { ok: true; profile: ExtendedProfileDTO; profiles: ExtendedProfileDTO[] } | { ok: false; status: number; error: string } {
  if (
    (input.profileId !== undefined && Number(input.profileId) !== profileId) ||
    (input.id !== undefined && Number(input.id) !== profileId)
  ) {
    return { ok: false, status: 403, error: 'forbidden_profile_mismatch' };
  }

  const existing = queryOne(sql.exec('SELECT * FROM profiles WHERE id = ?', profileId));
  if (!existing) {
    return { ok: false, status: 404, error: 'profile_not_found' };
  }

  const nextName =
    typeof input.name === 'string' && sanitizeText(input.name)
      ? sanitizeText(input.name).slice(0, 24)
      : String(existing.name);
  const nextEmoji =
    typeof input.emoji === 'string' && input.emoji.trim()
      ? input.emoji.trim().slice(0, 8)
      : String(existing.emoji);
  const nextColor =
    typeof input.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(input.color.trim())
      ? input.color.trim()
      : String(existing.color);

  const nextBio =
    input.bio === undefined
      ? existing.bio
      : input.bio === null
      ? null
      : typeof input.bio === 'string'
      ? sanitizeText(input.bio).slice(0, 200) || null
      : String(existing.bio || '') || null;

  const validMoodKeys = new Set<string>(MOOD_PRESETS.map((m) => m.key));
  const nextMoodKey =
    input.moodKey === undefined
      ? existing.mood_key
      : input.moodKey === null || input.moodKey === ''
      ? null
      : typeof input.moodKey === 'string' && validMoodKeys.has(input.moodKey)
      ? input.moodKey
      : existing.mood_key;

  const nextMoodText =
    input.moodText === undefined
      ? existing.mood_text
      : input.moodText === null
      ? null
      : typeof input.moodText === 'string'
      ? sanitizeText(input.moodText).slice(0, 60) || null
      : existing.mood_text;

  const nextReadyToWatch =
    input.readyToWatch === undefined
      ? Number(existing.ready_to_watch || 0)
      : input.readyToWatch
      ? 1
      : 0;

  const nextStatusText =
    input.statusText === undefined
      ? existing.status_text
      : input.statusText === null
      ? null
      : typeof input.statusText === 'string'
      ? sanitizeText(input.statusText).slice(0, 80) || null
      : existing.status_text;

  const nextFavoriteTheme =
    input.favoriteTheme === undefined
      ? existing.favorite_theme
      : input.favoriteTheme === null
      ? null
      : typeof input.favoriteTheme === 'string'
      ? sanitizeText(input.favoriteTheme).slice(0, 40) || null
      : existing.favorite_theme;

  sql.exec(
    `UPDATE profiles SET
       name = ?,
       emoji = ?,
       color = ?,
       bio = ?,
       mood_key = ?,
       mood_text = ?,
       ready_to_watch = ?,
       status_text = ?,
       favorite_theme = ?
     WHERE id = ?`,
    nextName,
    nextEmoji,
    nextColor,
    nextBio,
    nextMoodKey,
    nextMoodText,
    nextReadyToWatch,
    nextStatusText,
    nextFavoriteTheme,
    profileId
  );

  const profiles = getExtendedProfiles(sql);
  const profile = profiles.find((p) => p.id === profileId)!;
  return { ok: true, profile, profiles };
}

export async function saveProfileAvatar(
  sql: any,
  env: ProfileEnv,
  profileId: 1 | 2,
  bytes: Uint8Array,
  declaredMime?: string | null,
  now: number = Date.now()
): Promise<
  | { ok: true; avatarKey: string; avatarUrl: string; avatarUpdatedAt: number; storage: 'r2' | 'sqlite' }
  | { ok: false; status: number; error: string }
> {
  const checked = detectSafeAvatarType(bytes, declaredMime);
  if (!checked.ok) {
    const status = checked.error === 'avatar_too_large' ? 413 : 400;
    return { ok: false, status, error: checked.error };
  }

  const avatarKey = `avatars/p${profileId}_${now}.${checked.ext}`;
  let storage: 'r2' | 'sqlite' = 'sqlite';

  // Use Cloudflare R2 bucket if configured, otherwise store safely inside DO SQLite profile_avatars table
  if (env.AVATARS && typeof env.AVATARS.put === 'function') {
    await env.AVATARS.put(avatarKey, bytes, {
      httpMetadata: { contentType: checked.mimeType },
    });
    sql.exec('DELETE FROM profile_avatars WHERE profile_id = ?', profileId);
    storage = 'r2';
  } else {
    sql.exec(
      `INSERT INTO profile_avatars (profile_id, mime_type, data, size_bytes, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(profile_id) DO UPDATE SET
         mime_type = excluded.mime_type,
         data = excluded.data,
         size_bytes = excluded.size_bytes,
         updated_at = excluded.updated_at`,
      profileId,
      checked.mimeType,
      bytes,
      bytes.byteLength,
      now
    );
  }

  sql.exec(
    'UPDATE profiles SET avatar_key = ?, avatar_updated_at = ? WHERE id = ?',
    avatarKey,
    now,
    profileId
  );

  return {
    ok: true,
    avatarKey,
    avatarUrl: `/api/profiles/${profileId}/avatar?v=${now}`,
    avatarUpdatedAt: now,
    storage,
  };
}

export async function clearProfileAvatar(
  sql: any,
  env: ProfileEnv,
  profileId: 1 | 2
): Promise<void> {
  const row = queryOne(sql.exec('SELECT avatar_key FROM profiles WHERE id = ?', profileId));
  if (row?.avatar_key && env.AVATARS && typeof env.AVATARS.delete === 'function') {
    try {
      await env.AVATARS.delete(String(row.avatar_key));
    } catch {}
  }
  sql.exec('DELETE FROM profile_avatars WHERE profile_id = ?', profileId);
  sql.exec('UPDATE profiles SET avatar_key = NULL, avatar_updated_at = NULL WHERE id = ?', profileId);
}

export async function readProfileAvatarResponse(
  sql: any,
  env: ProfileEnv,
  targetProfileId: 1 | 2
): Promise<Response> {
  const pRow = queryOne(sql.exec('SELECT avatar_key, avatar_updated_at FROM profiles WHERE id = ?', targetProfileId));
  if (pRow?.avatar_key && env.AVATARS && typeof env.AVATARS.get === 'function') {
    try {
      const obj = await env.AVATARS.get(String(pRow.avatar_key));
      if (obj) {
        return new Response(obj.body, {
          status: 200,
          headers: {
            'Content-Type': obj.httpMetadata?.contentType || 'image/webp',
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, max-age=300',
          },
        });
      }
    } catch {}
  }

  const row = queryOne(
    sql.exec('SELECT mime_type, data FROM profile_avatars WHERE profile_id = ? LIMIT 1', targetProfileId)
  );
  if (!row || !row.data) {
    return jsonRes({ error: 'avatar_not_found' }, 404);
  }

  return new Response(row.data, {
    status: 200,
    headers: {
      'Content-Type': String(row.mime_type || 'image/png'),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=300',
    },
  });
}

export async function handleAdvancedProfileRequest(
  request: Request,
  url: URL,
  sql: any,
  env: ProfileEnv,
  profileId: 1 | 2 | null,
  limiter: HttpRateLimiter
): Promise<{ handled: boolean; response?: Response; updatedProfiles?: ExtendedProfileDTO[] }> {
  // Serve avatar image for authenticated sessions (both partners can see each other's avatar)
  const avatarServeMatch = url.pathname.match(/^\/api\/profiles\/([12])\/avatar$/);
  if (avatarServeMatch && request.method === 'GET') {
    const targetId = Number(avatarServeMatch[1]) as 1 | 2;
    const response = await readProfileAvatarResponse(sql, env, targetId);
    return { handled: true, response };
  }

  if (url.pathname === '/api/profiles/advanced' && request.method === 'GET') {
    const profiles = getExtendedProfiles(sql);
    const activity = getCoupleActivitySummary(sql);
    return {
      handled: true,
      response: jsonRes({ profiles, activity, moodPresets: MOOD_PRESETS }, 200),
    };
  }

  if (!url.pathname.startsWith('/api/profiles/advanced') && url.pathname !== '/api/profiles/avatar') {
    return { handled: false };
  }

  if (profileId !== 1 && profileId !== 2) {
    return { handled: true, response: jsonRes({ error: 'profile_required' }, 403) };
  }

  if (url.pathname === '/api/profiles/advanced' && request.method === 'PATCH') {
    if (!limiter.allow(`prof_adv:${profileId}`, 30, 15_000)) {
      return { handled: true, response: jsonRes({ error: 'rate_limited' }, 429) };
    }
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { handled: true, response: jsonRes({ error: 'invalid_json' }, 400) };
    }
    const res = updateExtendedProfile(sql, profileId, body);
    if (!res.ok) return { handled: true, response: jsonRes({ error: res.error }, res.status) };
    return {
      handled: true,
      response: jsonRes({ ok: true, profile: res.profile, profiles: res.profiles }, 200),
      updatedProfiles: res.profiles,
    };
  }

  if (url.pathname === '/api/profiles/avatar' && request.method === 'POST') {
    if (!limiter.allow(`prof_avatar:${profileId}`, 10, 60_000)) {
      return { handled: true, response: jsonRes({ error: 'rate_limited' }, 429) };
    }
    const contentType = (request.headers.get('Content-Type') || '').toLowerCase();
    let bytes: Uint8Array;
    let declaredMime: string | null = null;

    if (contentType.startsWith('multipart/form-data')) {
      const form = await request.formData().catch(() => null);
      const file = form?.get('avatar') || form?.get('file');
      if (!file || typeof (file as any).arrayBuffer !== 'function') {
        return { handled: true, response: jsonRes({ error: 'missing_avatar_file' }, 400) };
      }
      const f = file as File;
      if (f.size > MAX_AVATAR_BYTES) {
        return { handled: true, response: jsonRes({ error: 'avatar_too_large' }, 413) };
      }
      declaredMime = f.type || null;
      bytes = new Uint8Array(await f.arrayBuffer());
    } else {
      const contentLen = Number(request.headers.get('Content-Length') || '0');
      if (contentLen > MAX_AVATAR_BYTES) {
        return { handled: true, response: jsonRes({ error: 'avatar_too_large' }, 413) };
      }
      declaredMime = contentType ? contentType.split(';')[0] : null;
      bytes = new Uint8Array(await request.arrayBuffer());
    }

    const res = await saveProfileAvatar(sql, env, profileId, bytes, declaredMime);
    if (!res.ok) return { handled: true, response: jsonRes({ error: res.error }, res.status) };
    const profiles = getExtendedProfiles(sql);
    return {
      handled: true,
      response: jsonRes({ ...res, profiles }, 200),
      updatedProfiles: profiles,
    };
  }

  if (url.pathname === '/api/profiles/avatar' && request.method === 'DELETE') {
    await clearProfileAvatar(sql, env, profileId);
    const profiles = getExtendedProfiles(sql);
    return {
      handled: true,
      response: jsonRes({ ok: true, profiles }, 200),
      updatedProfiles: profiles,
    };
  }

  return { handled: true, response: jsonRes({ error: 'not_found' }, 404) };
}
