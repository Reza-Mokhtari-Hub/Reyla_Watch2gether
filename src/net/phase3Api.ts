/**
 * Typed REST API client helpers for Phase 3 features:
 * Couple Lounge, Watch Moments, and Movie Pitch / Movie Match.
 * Zero WebSocket / RTC / Playback coupling.
 */

export interface LoungeReplySnippet {
  id: string;
  senderId: 1 | 2;
  body: string;
  isSpoiler: boolean;
  deleted: boolean;
}

export interface LoungeMessage {
  id: string;
  senderId: 1 | 2;
  body: string;
  replyToId: string | null;
  replyTo: LoungeReplySnippet | null;
  isSpoiler: boolean;
  reactions: Record<string, Array<1 | 2>>;
  createdAt: number;
  editedAt: number | null;
  deletedAt: number | null;
  updatedAt: number;
}

export interface LoungePageResponse {
  mode: 'page';
  messages: LoungeMessage[];
  nextCursor: string | null;
  hasMore: boolean;
  unreadCount: number;
  partnerLastReadAt: number;
  myLastReadAt: number;
  latestUpdatedAt: number;
  lastMessage: LoungeMessage | null;
  serverNow: number;
}

export interface LoungeDeltaResponse {
  mode: 'delta';
  deltaMessages: LoungeMessage[];
  unreadCount: number;
  partnerLastReadAt: number;
  myLastReadAt: number;
  latestUpdatedAt: number;
  lastMessage: LoungeMessage | null;
  serverNow: number;
}

export interface MomentItem {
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

export interface MomentsListResponse {
  items: MomentItem[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number;
  mediaOptions: Array<{ title: string; count: number }>;
  stats: {
    total: number;
    mine: number;
    partner: number;
  };
}

export interface PlaybackContextPrefill {
  active: boolean;
  title?: string;
  itemId?: string | null;
  timecodeSec?: number;
}

export type PitchStatus = 'pending' | 'accepted' | 'snoozed' | 'declined';

export interface PitchItem {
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

export interface PitchesListResponse {
  items: PitchItem[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number;
  counts: {
    pending: number;
    accepted: number;
    snoozed: number;
    declined: number;
    matches: number;
  };
}

export class ApiHttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiHttpError(res.status, (data as any)?.error || `http_${res.status}`);
  }
  return data as T;
}

// -------------------------------------------------------------
// COUPLE LOUNGE API
// -------------------------------------------------------------

export async function fetchLoungeMessagesPage(params: {
  cursor?: string | null;
  limit?: number;
  q?: string;
  signal?: AbortSignal;
}): Promise<LoungePageResponse> {
  const qs = new URLSearchParams();
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.cursor) qs.set('cursor', params.cursor);
  if (params.q && params.q.trim()) qs.set('q', params.q.trim());
  const res = await fetch(`/api/lounge/messages?${qs.toString()}`, { signal: params.signal });
  return parseJsonOrThrow<LoungePageResponse>(res);
}

export async function fetchLoungeDelta(since: number, signal?: AbortSignal): Promise<LoungeDeltaResponse> {
  const qs = new URLSearchParams({ since: String(Math.max(0, Math.floor(since))) });
  const res = await fetch(`/api/lounge/messages?${qs.toString()}`, { signal });
  return parseJsonOrThrow<LoungeDeltaResponse>(res);
}

export async function fetchLoungeSummaryOnly(signal?: AbortSignal): Promise<LoungeDeltaResponse> {
  const qs = new URLSearchParams({ since: String(Date.now() + 60_000) });
  const res = await fetch(`/api/lounge/messages?${qs.toString()}`, { signal });
  return parseJsonOrThrow<LoungeDeltaResponse>(res);
}

export async function postLoungeMessage(input: {
  body: string;
  replyToId?: string | null;
  isSpoiler?: boolean;
}): Promise<LoungeMessage> {
  const res = await fetch('/api/lounge/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ ok: true; message: LoungeMessage }>(res);
  return data.message;
}

export async function patchLoungeMessage(
  id: string,
  input: { body?: string; isSpoiler?: boolean }
): Promise<LoungeMessage> {
  const res = await fetch(`/api/lounge/messages/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ ok: true; message: LoungeMessage }>(res);
  return data.message;
}

export async function deleteLoungeMessageApi(id: string): Promise<LoungeMessage> {
  const res = await fetch(`/api/lounge/messages/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = await parseJsonOrThrow<{ ok: true; message: LoungeMessage }>(res);
  return data.message;
}

export async function toggleLoungeReactionApi(id: string, emoji: string): Promise<LoungeMessage> {
  const res = await fetch(`/api/lounge/messages/${encodeURIComponent(id)}/reactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ emoji }),
  });
  const data = await parseJsonOrThrow<{ ok: true; message: LoungeMessage }>(res);
  return data.message;
}

export async function postLoungeRead(lastReadMessageId?: string | null): Promise<{
  ok: true;
  unreadCount: number;
  lastReadAt: number;
}> {
  const res = await fetch('/api/lounge/read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lastReadMessageId: lastReadMessageId || undefined }),
  });
  return parseJsonOrThrow(res);
}

// -------------------------------------------------------------
// WATCH MOMENTS API
// -------------------------------------------------------------

export async function fetchMomentsList(params: {
  q?: string;
  title?: string;
  createdBy?: 'all' | '1' | '2';
  sort?: 'newest' | 'oldest' | 'timecode';
  cursor?: string | null;
  limit?: number;
  signal?: AbortSignal;
}): Promise<MomentsListResponse> {
  const qs = new URLSearchParams();
  if (params.q?.trim()) qs.set('q', params.q.trim());
  if (params.title?.trim()) qs.set('title', params.title.trim());
  if (params.createdBy && params.createdBy !== 'all') qs.set('createdBy', params.createdBy);
  if (params.sort) qs.set('sort', params.sort);
  if (params.cursor) qs.set('cursor', params.cursor);
  if (params.limit) qs.set('limit', String(params.limit));
  const res = await fetch(`/api/moments?${qs.toString()}`, { signal: params.signal });
  return parseJsonOrThrow<MomentsListResponse>(res);
}

export async function fetchMomentsPlaybackContext(signal?: AbortSignal): Promise<PlaybackContextPrefill> {
  const res = await fetch('/api/moments/context', { signal });
  return parseJsonOrThrow<PlaybackContextPrefill>(res);
}

export async function createMomentApi(input: {
  title: string;
  itemId?: string | null;
  timecodeSec: number;
  note: string;
  moodEmoji: string;
}): Promise<MomentItem> {
  const res = await fetch('/api/moments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ ok: true; moment: MomentItem }>(res);
  return data.moment;
}

export async function updateMomentApi(
  id: string,
  input: { title?: string; timecodeSec?: number; note?: string; moodEmoji?: string }
): Promise<MomentItem> {
  const res = await fetch(`/api/moments/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ ok: true; moment: MomentItem }>(res);
  return data.moment;
}

export async function deleteMomentApi(id: string): Promise<void> {
  const res = await fetch(`/api/moments/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await parseJsonOrThrow(res);
}

// -------------------------------------------------------------
// MOVIE PITCH & MOVIE MATCH API
// -------------------------------------------------------------

export async function fetchPitchesList(params: {
  status?: 'all' | PitchStatus;
  proposedBy?: 'all' | '1' | '2';
  matchesOnly?: boolean;
  q?: string;
  cursor?: string | null;
  limit?: number;
  signal?: AbortSignal;
}): Promise<PitchesListResponse> {
  const qs = new URLSearchParams();
  if (params.status && params.status !== 'all') qs.set('status', params.status);
  if (params.proposedBy && params.proposedBy !== 'all') qs.set('proposedBy', params.proposedBy);
  if (params.matchesOnly) qs.set('matchesOnly', '1');
  if (params.q?.trim()) qs.set('q', params.q.trim());
  if (params.cursor) qs.set('cursor', params.cursor);
  if (params.limit) qs.set('limit', String(params.limit));
  const res = await fetch(`/api/pitches?${qs.toString()}`, { signal: params.signal });
  return parseJsonOrThrow<PitchesListResponse>(res);
}

export async function createPitchApi(input: {
  title: string;
  url?: string;
  kind?: 'url' | 'youtube' | 'file' | 'series';
  posterUrl?: string;
  note?: string;
}): Promise<PitchItem> {
  const res = await fetch('/api/pitches', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ ok: true; pitch: PitchItem }>(res);
  return data.pitch;
}

export async function respondToPitchApi(
  id: string,
  input: { status?: PitchStatus; addToPlaylistId?: string }
): Promise<{ pitch: PitchItem; addedItem?: any }> {
  const res = await fetch(`/api/pitches/${encodeURIComponent(id)}/respond`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ ok: true; pitch: PitchItem; addedItem?: any }>(res);
  return { pitch: data.pitch, addedItem: data.addedItem };
}

export async function voteOnPitchApi(
  id: string,
  vote: 1 | -1
): Promise<{ pitch: PitchItem; matched: boolean }> {
  const res = await fetch(`/api/pitches/${encodeURIComponent(id)}/vote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vote }),
  });
  const data = await parseJsonOrThrow<{ ok: true; pitch: PitchItem; matched: boolean }>(res);
  return { pitch: data.pitch, matched: data.matched };
}
