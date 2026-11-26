/**
 * Typed REST API client helpers for Phase 4 features:
 * Shared Watch Calendar, Blind Reviews, ReyLa Wrapped, and Smart In-App Notifications.
 * Zero WebSocket / RTC / Playback coupling.
 */

import { ApiHttpError } from './phase3Api';
import type { CalendarSystem } from '../../shared/calendarMath';

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiHttpError(res.status, (data as any)?.error || `http_${res.status}`);
  }
  return data as T;
}

// -------------------------------------------------------------
// SHARED WATCH CALENDAR API
// -------------------------------------------------------------

export type RsvpStatus = 'accept' | 'maybe' | 'decline';
export type ProposalStatus = 'pending' | 'accepted' | 'declined';

export interface PlanRsvp {
  planId: string;
  profileId: 1 | 2;
  status: RsvpStatus;
  note: string | null;
  updatedAt: number;
}

export interface PlanTimeProposal {
  id: string;
  planId: string;
  proposedBy: 1 | 2;
  proposedStartsAt: number;
  note: string | null;
  status: ProposalStatus;
  respondedBy: 1 | 2 | null;
  respondedAt: number | null;
  createdAt: number;
}

export interface CalendarPlan {
  id: string;
  title: string;
  startsAt: number;
  itemId: string | null;
  itemTitle: string | null;
  playlistName: string | null;
  playlistEmoji: string | null;
  note: string | null;
  yearly: boolean;
  reminderMinutes?: number;
  createdBy: 1 | 2;
  rsvp1: PlanRsvp | null;
  rsvp2: PlanRsvp | null;
  agreed: boolean;
  proposals: PlanTimeProposal[];
}

export interface CalendarOccurrence {
  planId: string;
  startsAt: number;
  isRecurringInstance: boolean;
}

export interface CalendarHistoryEvent {
  id: number;
  itemId: string | null;
  title: string;
  kind: string;
  startedAt: number;
  endedAt: number | null;
  watchedSec: number;
  rating1: number | null;
  rating2: number | null;
}

export interface CalendarLibraryOption {
  id: string;
  title: string;
  kind: string;
  playlistName: string;
  playlistEmoji: string;
}

export interface CalendarResponse {
  plans: CalendarPlan[];
  occurrences: CalendarOccurrence[];
  historyEvents: CalendarHistoryEvent[];
  libraryItems: CalendarLibraryOption[];
  serverNow: number;
}

export async function fetchCalendarData(params: {
  year?: number;
  month?: number;
  startMs?: number;
  endMs?: number;
  calendar: CalendarSystem;
  tz: string;
  signal?: AbortSignal;
}): Promise<CalendarResponse> {
  const qs = new URLSearchParams({ calendar: params.calendar, tz: params.tz });
  if (params.startMs !== undefined && params.endMs !== undefined) {
    qs.set('startMs', String(Math.floor(params.startMs)));
    qs.set('endMs', String(Math.floor(params.endMs)));
  } else {
    if (params.year) qs.set('year', String(params.year));
    if (params.month) qs.set('month', String(params.month));
  }
  const res = await fetch(`/api/calendar?${qs.toString()}`, { signal: params.signal });
  return parseJsonOrThrow<CalendarResponse>(res);
}

export async function createCalendarPlanApi(input: {
  title: string;
  startsAt: number;
  itemId?: string | null;
  note?: string;
  yearly?: boolean;
  reminderMinutes?: number;
}): Promise<CalendarPlan> {
  const res = await fetch('/api/calendar/plans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ ok: true; plan: CalendarPlan }>(res);
  return data.plan;
}

export async function updateCalendarPlanApi(
  planId: string,
  input: {
    title?: string;
    startsAt?: number;
    itemId?: string | null;
    note?: string | null;
    yearly?: boolean;
    reminderMinutes?: number;
  }
): Promise<CalendarPlan> {
  const res = await fetch(`/api/calendar/plans/${encodeURIComponent(planId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ ok: true; plan: CalendarPlan }>(res);
  return data.plan;
}

export async function deleteCalendarPlanApi(planId: string): Promise<void> {
  const res = await fetch(`/api/calendar/plans/${encodeURIComponent(planId)}`, { method: 'DELETE' });
  await parseJsonOrThrow(res);
}

export async function setPlanRsvpApi(
  planId: string,
  status: RsvpStatus,
  note?: string
): Promise<CalendarPlan> {
  const res = await fetch(`/api/calendar/plans/${encodeURIComponent(planId)}/rsvp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, note: note?.trim() || undefined }),
  });
  const data = await parseJsonOrThrow<{ ok: true; plan: CalendarPlan }>(res);
  return data.plan;
}

export async function proposePlanTimeApi(
  planId: string,
  proposedStartsAt: number,
  note?: string
): Promise<CalendarPlan> {
  const res = await fetch(`/api/calendar/plans/${encodeURIComponent(planId)}/propose-time`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ proposedStartsAt, note: note?.trim() || undefined }),
  });
  const data = await parseJsonOrThrow<{ ok: true; plan: CalendarPlan }>(res);
  return data.plan;
}

export async function respondTimeProposalApi(
  proposalId: string,
  decision: 'accept' | 'decline'
): Promise<CalendarPlan> {
  const res = await fetch(`/api/calendar/proposals/${encodeURIComponent(proposalId)}/respond`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision }),
  });
  const data = await parseJsonOrThrow<{ ok: true; plan: CalendarPlan }>(res);
  return data.plan;
}

// -------------------------------------------------------------
// BLIND REVIEWS API
// -------------------------------------------------------------

export interface BlindReview {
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

export interface BlindReviewEntry {
  history: {
    id: number;
    itemId: string | null;
    title: string;
    kind: string;
    startedAt: number;
    endedAt: number | null;
    watchedSec: number;
  };
  unlocked: boolean;
  mySubmitted: boolean;
  partnerSubmitted: boolean;
  myReview: BlindReview | null;
  partnerReview: BlindReview | null;
  comparison: BlindReviewComparison | null;
}

export interface BlindReviewsFeedResponse {
  items: BlindReviewEntry[];
  nextCursor: number | null;
  hasMore: boolean;
  stats: {
    totalHistory: number;
    unlocked: number;
    waitingPartner: number;
    partnerWaitingMe: number;
  };
}

export async function fetchBlindReviewsFeed(params: {
  filter?: 'all' | 'pending' | 'waiting' | 'unlocked';
  q?: string;
  cursor?: number | null;
  limit?: number;
  signal?: AbortSignal;
}): Promise<BlindReviewsFeedResponse> {
  const qs = new URLSearchParams();
  if (params.filter && params.filter !== 'all') qs.set('filter', params.filter);
  if (params.q?.trim()) qs.set('q', params.q.trim());
  if (params.cursor) qs.set('cursor', String(params.cursor));
  if (params.limit) qs.set('limit', String(params.limit));
  const res = await fetch(`/api/reviews?${qs.toString()}`, { signal: params.signal });
  return parseJsonOrThrow<BlindReviewsFeedResponse>(res);
}

export async function fetchBlindReviewByHistory(
  historyId: number,
  signal?: AbortSignal
): Promise<BlindReviewEntry> {
  const res = await fetch(`/api/reviews?historyId=${historyId}`, { signal });
  return parseJsonOrThrow<BlindReviewEntry>(res);
}

export async function saveBlindReviewApi(input: {
  historyId: number;
  ratingStory: number | null;
  ratingEnding: number | null;
  ratingEmotion: number | null;
  reviewText: string;
  submit: boolean;
}): Promise<BlindReviewEntry> {
  const res = await fetch('/api/reviews', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ ok: true; entry: BlindReviewEntry }>(res);
  return data.entry;
}

// -------------------------------------------------------------
// REYLA WRAPPED API
// -------------------------------------------------------------

export interface WrappedData {
  year: number;
  calendar: CalendarSystem;
  availableYears: number[];
  stats: {
    sessionsCount: number;
    completedSessionsCount: number;
    uniqueMoviesCount: number;
    seriesEpisodesCount: number;
    totalWatchedSec: number;
    totalHours: number;
    sharedAvgRating: number | null;
    ratedItemsCount: number;
    topRatedMovie: {
      historyId: number;
      title: string;
      avgRating: number;
      ratingsCount: number;
    } | null;
    busiestMonth: {
      month: number;
      sessionsCount: number;
      watchedSec: number;
    } | null;
    monthlyBreakdown: Array<{
      month: number;
      sessionsCount: number;
      watchedSec: number;
    }>;
    momentsCount: number;
    acceptedPitchesCount: number;
    matchesCount: number;
    mutualFavoritesCount: number;
    plansCount: number;
    agreedPlansCount: number;
    posters: Array<{ title: string; posterUrl: string }>;
  };
  completeness: {
    isEmpty: boolean;
    isIncomplete: boolean;
    hasHistory: boolean;
    hasWatchDuration: boolean;
    hasRatings: boolean;
    hasMoments: boolean;
    hasPitches: boolean;
    hasPosters: boolean;
    missingHints: string[];
  };
}

export async function fetchWrappedApi(params: {
  year?: number | null;
  calendar: CalendarSystem;
  tz: string;
  signal?: AbortSignal;
}): Promise<WrappedData> {
  const qs = new URLSearchParams({ calendar: params.calendar, tz: params.tz });
  if (params.year) qs.set('year', String(params.year));
  const res = await fetch(`/api/wrapped?${qs.toString()}`, { signal: params.signal });
  return parseJsonOrThrow<WrappedData>(res);
}

// -------------------------------------------------------------
// IN-APP NOTIFICATIONS API
// -------------------------------------------------------------

export type NotificationType =
  | 'lounge_message'
  | 'pitch_created'
  | 'pitch_accepted'
  | 'pitch_match'
  | 'moment_created'
  | 'plan_rsvp'
  | 'plan_time_proposal'
  | 'plan_upcoming'
  | 'nudge';

export type NotificationPrefs = Record<NotificationType, boolean>;

export interface NotificationItem {
  id: string;
  profileId: 1 | 2;
  type: NotificationType;
  title: string;
  body: string | null;
  refType: string | null;
  refId: string | null;
  actorId: 1 | 2 | null;
  readAt: number | null;
  createdAt: number;
}

export interface NotificationsListResponse {
  items: NotificationItem[];
  unreadCount: number;
  nextCursor: string | null;
  hasMore: boolean;
  prefs: NotificationPrefs;
}

export async function fetchNotificationsSummary(
  checkUpcoming: boolean = false,
  signal?: AbortSignal
): Promise<{ unreadCount: number }> {
  const qs = checkUpcoming ? '?checkUpcoming=1' : '';
  const res = await fetch(`/api/notifications/summary${qs}`, { signal });
  return parseJsonOrThrow<{ unreadCount: number }>(res);
}

export async function fetchNotificationsList(params: {
  cursor?: string | null;
  limit?: number;
  unreadOnly?: boolean;
  checkUpcoming?: boolean;
  signal?: AbortSignal;
}): Promise<NotificationsListResponse> {
  const qs = new URLSearchParams();
  if (params.cursor) qs.set('cursor', params.cursor);
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.unreadOnly) qs.set('unreadOnly', '1');
  if (params.checkUpcoming) qs.set('checkUpcoming', '1');
  const res = await fetch(`/api/notifications?${qs.toString()}`, { signal: params.signal });
  return parseJsonOrThrow<NotificationsListResponse>(res);
}

export async function markNotificationReadApi(id: string): Promise<{ unreadCount: number }> {
  const res = await fetch(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
  return parseJsonOrThrow<{ unreadCount: number }>(res);
}

export async function markAllNotificationsReadApi(): Promise<{ unreadCount: number }> {
  const res = await fetch('/api/notifications/read-all', { method: 'POST' });
  return parseJsonOrThrow<{ unreadCount: number }>(res);
}

export async function deleteNotificationApi(id: string): Promise<{ unreadCount: number }> {
  const res = await fetch(`/api/notifications/${encodeURIComponent(id)}`, { method: 'DELETE' });
  return parseJsonOrThrow<{ unreadCount: number }>(res);
}

export async function updateNotificationPrefsApi(
  patch: Partial<NotificationPrefs>
): Promise<{ prefs: NotificationPrefs }> {
  const res = await fetch('/api/notifications/prefs', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return parseJsonOrThrow<{ prefs: NotificationPrefs }>(res);
}
