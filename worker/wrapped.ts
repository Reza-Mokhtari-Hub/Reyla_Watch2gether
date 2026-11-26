/**
 * ReyLa Wrapped yearly analytics engine (Phase 4).
 * Aggregates STRICTLY real SQLite records by selected calendar (Jalali / Gregorian) and timezone.
 * Never fabricates missing posters, genres, watch durations, or unrevealed blind review scores.
 */

import {
  type CalendarSystem,
  getZonedYMD,
  isValidTimeZone,
} from '../shared/calendarMath';

export interface WrappedMonthlyBucket {
  month: number; // 1..12
  sessionsCount: number;
  watchedSec: number;
}

export interface WrappedTopMovie {
  historyId: number;
  title: string;
  avgRating: number;
  ratingsCount: number;
}

export interface WrappedPoster {
  title: string;
  posterUrl: string;
}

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
    topRatedMovie: WrappedTopMovie | null;
    busiestMonth: {
      month: number;
      sessionsCount: number;
      watchedSec: number;
    } | null;
    monthlyBreakdown: WrappedMonthlyBucket[];
    momentsCount: number;
    acceptedPitchesCount: number;
    matchesCount: number;
    mutualFavoritesCount: number;
    plansCount: number;
    agreedPlansCount: number;
    posters: WrappedPoster[];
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

function jsonRes(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export function computeReyLaWrapped(
  sql: any,
  opts: {
    year?: number | null;
    calendar?: CalendarSystem;
    tz?: string;
    now?: number;
  } = {}
): WrappedData {
  const calendar: CalendarSystem = opts.calendar === 'gregorian' ? 'gregorian' : 'jalali';
  const tzRaw = opts.tz || (calendar === 'jalali' ? 'Asia/Tehran' : 'UTC');
  const tz = isValidTimeZone(tzRaw) ? tzRaw : 'UTC';
  const now = opts.now ?? Date.now();
  const currentYear = getZonedYMD(now, calendar, tz).year;

  // Fetch lightweight rows from real SQLite tables
  const historyRows = sql
    .exec(
      `SELECT h.id, h.item_id, h.title, h.kind, h.started_at, h.ended_at, h.watched_sec, h.rating1, h.rating2,
              i.season AS item_season, i.episode AS item_episode, pl.kind AS playlist_kind
       FROM history h
       LEFT JOIN items i ON h.item_id = i.id
       LEFT JOIN playlists pl ON i.playlist_id = pl.id`
    )
    .toArray();

  // Only unlocked blind reviews (where BOTH profiles 1 and 2 have submitted) may contribute to Wrapped averages!
  const unlockedReviews = sql
    .exec(
      `SELECT br1.history_id,
              br1.rating_story AS s1, br1.rating_ending AS e1, br1.rating_emotion AS m1,
              br2.rating_story AS s2, br2.rating_ending AS e2, br2.rating_emotion AS m2
       FROM blind_reviews br1
       INNER JOIN blind_reviews br2 ON br1.history_id = br2.history_id
       WHERE br1.profile_id = 1 AND br2.profile_id = 2
         AND br1.submitted_at IS NOT NULL AND br2.submitted_at IS NOT NULL`
    )
    .toArray();

  const unlockedReviewMap = new Map<number, number[]>();
  for (const r of unlockedReviews) {
    const scores = [r.s1, r.e1, r.m1, r.s2, r.e2, r.m2]
      .map((x) => Number(x))
      .filter((x) => Number.isFinite(x) && x >= 1 && x <= 5);
    if (scores.length > 0) {
      unlockedReviewMap.set(Number(r.history_id), scores);
    }
  }

  const momentRows = sql.exec('SELECT id, created_at FROM moments').toArray();
  const pitchRows = sql
    .exec(
      `SELECT p.id, p.title, p.poster_url, p.status, p.created_at, p.resolved_at,
              v1.vote AS vote1, v2.vote AS vote2
       FROM pitches p
       LEFT JOIN pitch_votes v1 ON v1.pitch_id = p.id AND v1.profile_id = 1
       LEFT JOIN pitch_votes v2 ON v2.pitch_id = p.id AND v2.profile_id = 2`
    )
    .toArray();
  const mutualFavRows = sql
    .exec('SELECT id, added_at, watched_at FROM items WHERE heart1 = 1 AND heart2 = 1')
    .toArray();
  const planRows = sql
    .exec(
      `SELECT p.id, p.starts_at, r1.status AS r1, r2.status AS r2
       FROM plans p
       LEFT JOIN plan_rsvps r1 ON r1.plan_id = p.id AND r1.profile_id = 1
       LEFT JOIN plan_rsvps r2 ON r2.plan_id = p.id AND r2.profile_id = 2`
    )
    .toArray();

  // Discover all real available years across records
  const yearSet = new Set<number>();
  yearSet.add(currentYear);

  const recordYear = (ts: unknown) => {
    const n = Number(ts);
    if (Number.isFinite(n) && n > 0) {
      yearSet.add(getZonedYMD(n, calendar, tz).year);
    }
  };

  for (const h of historyRows) recordYear(h.started_at);
  for (const m of momentRows) recordYear(m.created_at);
  for (const p of pitchRows) recordYear(p.resolved_at || p.created_at);
  for (const pl of planRows) recordYear(pl.starts_at);
  for (const fv of mutualFavRows) recordYear(fv.watched_at || fv.added_at);

  const availableYears = Array.from(yearSet).sort((a, b) => b - a);
  const targetYear =
    typeof opts.year === 'number' && Number.isInteger(opts.year) && opts.year > 1300
      ? opts.year
      : availableYears[0] ?? currentYear;
  if (!yearSet.has(targetYear)) {
    availableYears.unshift(targetYear);
    availableYears.sort((a, b) => b - a);
  }

  // Monthly breakdown initialized to 0
  const monthlyBreakdown: WrappedMonthlyBucket[] = Array.from({ length: 12 }, (_, idx) => ({
    month: idx + 1,
    sessionsCount: 0,
    watchedSec: 0,
  }));

  let sessionsCount = 0;
  let completedSessionsCount = 0;
  let seriesEpisodesCount = 0;
  let totalWatchedSec = 0;
  const uniqueMovies = new Set<string>();
  const allRatingValues: number[] = [];
  let ratedItemsCount = 0;
  let topRatedMovie: WrappedTopMovie | null = null;

  for (const h of historyRows) {
    const startedAt = Number(h.started_at);
    if (!Number.isFinite(startedAt) || startedAt <= 0) continue;
    const ymd = getZonedYMD(startedAt, calendar, tz);
    if (ymd.year !== targetYear) continue;

    sessionsCount++;
    if (h.ended_at !== null && h.ended_at !== undefined) {
      completedSessionsCount++;
    }

    const watchedSec = Math.max(0, Number(h.watched_sec || 0));
    totalWatchedSec += watchedSec;

    const bucket = monthlyBreakdown[Math.max(0, Math.min(11, ymd.month - 1))];
    bucket.sessionsCount += 1;
    bucket.watchedSec += watchedSec;

    const isSeries =
      h.playlist_kind === 'series' ||
      (h.item_season !== null && h.item_season !== undefined) ||
      (h.item_episode !== null && h.item_episode !== undefined);

    if (isSeries) {
      seriesEpisodesCount++;
    } else {
      const normalized = String(h.title || '').trim().toLowerCase();
      if (normalized) uniqueMovies.add(normalized);
    }

    const histId = Number(h.id);
    const itemScores: number[] = [];
    if (h.rating1 !== null && h.rating1 !== undefined) {
      const r1 = Number(h.rating1);
      if (r1 >= 1 && r1 <= 5) itemScores.push(r1);
    }
    if (h.rating2 !== null && h.rating2 !== undefined) {
      const r2 = Number(h.rating2);
      if (r2 >= 1 && r2 <= 5) itemScores.push(r2);
    }
    const blindScores = unlockedReviewMap.get(histId);
    if (blindScores) {
      itemScores.push(...blindScores);
    }

    if (itemScores.length > 0) {
      ratedItemsCount++;
      allRatingValues.push(...itemScores);
      const itemAvg = Number(
        (itemScores.reduce((acc, v) => acc + v, 0) / itemScores.length).toFixed(2)
      );
      if (
        !topRatedMovie ||
        itemAvg > topRatedMovie.avgRating ||
        (itemAvg === topRatedMovie.avgRating && itemScores.length > topRatedMovie.ratingsCount)
      ) {
        topRatedMovie = {
          historyId: histId,
          title: String(h.title),
          avgRating: itemAvg,
          ratingsCount: itemScores.length,
        };
      }
    }
  }

  let busiestMonth: WrappedData['stats']['busiestMonth'] = null;
  for (const m of monthlyBreakdown) {
    if (m.sessionsCount === 0 && m.watchedSec === 0) continue;
    if (
      !busiestMonth ||
      m.sessionsCount > busiestMonth.sessionsCount ||
      (m.sessionsCount === busiestMonth.sessionsCount && m.watchedSec > busiestMonth.watchedSec)
    ) {
      busiestMonth = {
        month: m.month,
        sessionsCount: m.sessionsCount,
        watchedSec: m.watchedSec,
      };
    }
  }

  let momentsCount = 0;
  for (const mm of momentRows) {
    const ts = Number(mm.created_at);
    if (Number.isFinite(ts) && ts > 0 && getZonedYMD(ts, calendar, tz).year === targetYear) {
      momentsCount++;
    }
  }

  let acceptedPitchesCount = 0;
  let matchesCount = 0;
  const posterSeen = new Set<string>();
  const posters: WrappedPoster[] = [];

  for (const p of pitchRows) {
    const ts = Number(p.resolved_at || p.created_at);
    if (!Number.isFinite(ts) || ts <= 0) continue;
    if (getZonedYMD(ts, calendar, tz).year !== targetYear) continue;

    if (p.status === 'accepted') acceptedPitchesCount++;
    if (p.vote1 === 1 && p.vote2 === 1) matchesCount++;
    if (typeof p.poster_url === 'string' && p.poster_url.trim() && posters.length < 6) {
      const cleanUrl = p.poster_url.trim();
      if (!posterSeen.has(cleanUrl)) {
        posterSeen.add(cleanUrl);
        posters.push({ title: String(p.title), posterUrl: cleanUrl });
      }
    }
  }

  let mutualFavoritesCount = 0;
  for (const fv of mutualFavRows) {
    const ts = Number(fv.watched_at || fv.added_at);
    if (Number.isFinite(ts) && ts > 0 && getZonedYMD(ts, calendar, tz).year === targetYear) {
      mutualFavoritesCount++;
    }
  }

  let plansCount = 0;
  let agreedPlansCount = 0;
  for (const pl of planRows) {
    const ts = Number(pl.starts_at);
    if (Number.isFinite(ts) && ts > 0 && getZonedYMD(ts, calendar, tz).year === targetYear) {
      plansCount++;
      if (pl.r1 === 'accept' && pl.r2 === 'accept') agreedPlansCount++;
    }
  }

  const sharedAvgRating =
    allRatingValues.length > 0
      ? Number((allRatingValues.reduce((acc, v) => acc + v, 0) / allRatingValues.length).toFixed(2))
      : null;
  const totalHours = Number((totalWatchedSec / 3600).toFixed(1));

  const hasHistory = sessionsCount > 0;
  const hasWatchDuration = totalWatchedSec > 0;
  const hasRatings = sharedAvgRating !== null;
  const hasMoments = momentsCount > 0;
  const hasPitches = acceptedPitchesCount > 0 || matchesCount > 0;
  const hasPosters = posters.length > 0;
  const isEmpty =
    !hasHistory && !hasMoments && !hasPitches && plansCount === 0 && mutualFavoritesCount === 0;

  const missingHints: string[] = [];
  if (!hasHistory) missingHints.push('history');
  if (hasHistory && !hasWatchDuration) missingHints.push('duration');
  if (hasHistory && !hasRatings) missingHints.push('ratings');
  if (!hasMoments) missingHints.push('moments');
  if (!hasPosters) missingHints.push('posters');

  const isIncomplete = !isEmpty && missingHints.length > 0;

  return {
    year: targetYear,
    calendar,
    availableYears,
    stats: {
      sessionsCount,
      completedSessionsCount,
      uniqueMoviesCount: uniqueMovies.size,
      seriesEpisodesCount,
      totalWatchedSec,
      totalHours,
      sharedAvgRating,
      ratedItemsCount,
      topRatedMovie,
      busiestMonth,
      monthlyBreakdown,
      momentsCount,
      acceptedPitchesCount,
      matchesCount,
      mutualFavoritesCount,
      plansCount,
      agreedPlansCount,
      posters,
    },
    completeness: {
      isEmpty,
      isIncomplete,
      hasHistory,
      hasWatchDuration,
      hasRatings,
      hasMoments,
      hasPitches,
      hasPosters,
      missingHints,
    },
  };
}

export async function handleWrappedRequest(
  request: Request,
  url: URL,
  sql: any,
  profileId: 1 | 2 | null
): Promise<Response | null> {
  if (url.pathname !== '/api/wrapped' || request.method !== 'GET') return null;

  if (profileId !== 1 && profileId !== 2) {
    return jsonRes({ error: 'profile_required' }, 403);
  }

  const calRaw = url.searchParams.get('calendar') || 'jalali';
  const calendar: CalendarSystem = calRaw === 'gregorian' ? 'gregorian' : 'jalali';
  const tz = url.searchParams.get('tz') || (calendar === 'jalali' ? 'Asia/Tehran' : 'UTC');

  const yearRaw = url.searchParams.get('year');
  let year: number | null = null;
  if (yearRaw !== null && yearRaw !== '') {
    if (!/^\d{4}$/.test(yearRaw)) {
      return jsonRes({ error: 'invalid_year' }, 400);
    }
    year = Number(yearRaw);
  }

  const data = computeReyLaWrapped(sql, { year, calendar, tz });
  return jsonRes(data, 200);
}
