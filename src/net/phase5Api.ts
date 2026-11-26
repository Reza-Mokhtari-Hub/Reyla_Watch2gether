/**
 * Phase 5 Frontend API Clients:
 * - Web Push Subscriptions & DND Config
 * - TMDB Metadata Proxy Search & TV Episodes
 * - Advanced Couple Profiles & Strict Avatar Upload
 */

export interface PushDndSettings {
  enabled: boolean;
  startHour: number;
  startMinute: number;
  endHour: number;
  endMinute: number;
  tz: string;
  maskLockScreenContent: boolean;
}

export interface PushConfigResponse {
  configured: boolean;
  publicKey: string | null;
  devicesCount: number;
  devices: Array<{
    id: string;
    userAgent: string | null;
    updatedAt: number;
    lastSuccessAt: number | null;
  }>;
  dnd: PushDndSettings;
}

export interface TmdbSearchResult {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  title: string;
  originalTitle: string;
  year: string;
  overview: string;
  posterUrl: string | null;
  backdropUrl: string | null;
  rating: number | null;
  voteCount: number;
  popularity: number;
}

export interface TmdbSeasonEpisode {
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  overview: string;
  runtimeMinutes: number | null;
  airDate: string | null;
  stillUrl: string | null;
}

export interface MoodPreset {
  key: string;
  emoji: string;
  labelFa: string;
  labelEn: string;
}

export interface ExtendedProfile {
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

export interface CoupleActivitySummary {
  sessionsCount: number;
  totalWatchHours: number;
  momentsCount: number;
  matchesCount: number;
  submittedReviewsCount: number;
}

export async function fetchPushConfig(): Promise<PushConfigResponse> {
  const res = await fetch('/api/push/config', { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function subscribePushOnServer(sub: PushSubscriptionJSON): Promise<{ ok: true; subscriptionId: string }> {
  const res = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: sub.endpoint,
      keys: sub.keys,
    }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function unsubscribePushOnServer(endpoint: string): Promise<void> {
  const res = await fetch('/api/push/unsubscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
}

export async function patchPushDnd(patch: Partial<PushDndSettings>): Promise<PushDndSettings> {
  const res = await fetch('/api/push/dnd', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data.dnd;
}

export async function sendTestPush(): Promise<{ ok: boolean; attempted?: number; sent?: number; error?: string }> {
  const res = await fetch('/api/push/test', { method: 'POST' });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function fetchTmdbStatus(): Promise<{ configured: boolean }> {
  const res = await fetch('/api/metadata/tmdb/status', { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok) return { configured: false };
  return { configured: Boolean(data?.configured) };
}

export async function searchTmdb(
  query: string,
  opts: { type?: 'multi' | 'movie' | 'tv'; language?: 'fa-IR' | 'en-US' } = {}
): Promise<{ configured: boolean; cached: boolean; results: TmdbSearchResult[]; error?: string; manualRequired?: boolean }> {
  const params = new URLSearchParams({ q: query });
  if (opts.type) params.set('type', opts.type);
  if (opts.language) params.set('language', opts.language);
  const res = await fetch(`/api/metadata/tmdb/search?${params.toString()}`, { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (res.status === 503 && data?.manualRequired) {
    return { configured: Boolean(data.configured), cached: false, results: [], error: data.error, manualRequired: true };
  }
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function fetchTmdbTvDetails(tmdbId: number, language: 'fa-IR' | 'en-US' = 'fa-IR') {
  const res = await fetch(`/api/metadata/tmdb/tv/${tmdbId}?language=${encodeURIComponent(language)}`, { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function fetchTmdbSeasonEpisodes(
  tmdbId: number,
  seasonNumber: number,
  language: 'fa-IR' | 'en-US' = 'fa-IR'
): Promise<{ episodes: TmdbSeasonEpisode[]; cached: boolean }> {
  const res = await fetch(
    `/api/metadata/tmdb/tv/${tmdbId}/season/${seasonNumber}?language=${encodeURIComponent(language)}`,
    { cache: 'no-store' }
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function fetchAdvancedProfiles(): Promise<{
  profiles: ExtendedProfile[];
  activity: CoupleActivitySummary;
  moodPresets: MoodPreset[];
}> {
  const res = await fetch('/api/profiles/advanced', { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function patchAdvancedProfile(patch: Partial<{
  name: string;
  emoji: string;
  color: string;
  bio: string | null;
  moodKey: string | null;
  moodText: string | null;
  readyToWatch: boolean;
  statusText: string | null;
  favoriteTheme: string | null;
}>): Promise<{ profile: ExtendedProfile; profiles: ExtendedProfile[] }> {
  const res = await fetch('/api/profiles/advanced', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function uploadProfileAvatar(file: File): Promise<{
  avatarUrl: string;
  profiles: ExtendedProfile[];
  storage: 'r2' | 'sqlite';
}> {
  const form = new FormData();
  form.append('avatar', file);
  const res = await fetch('/api/profiles/avatar', {
    method: 'POST',
    body: form,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function deleteProfileAvatar(): Promise<{ profiles: ExtendedProfile[] }> {
  const res = await fetch('/api/profiles/avatar', { method: 'DELETE' });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}
