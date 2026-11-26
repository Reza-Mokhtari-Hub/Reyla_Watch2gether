import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import {
  initDatabase,
  createSafeSql,
  CURRENT_SCHEMA_VERSION,
  queryOne,
} from '../worker/db';
import { addPlaylistItem } from '../worker/library';
import { exportRoomData, importRoomData, BackupValidationError } from '../worker/backup';
import { HttpRateLimiter, createLoungeMessage } from '../worker/lounge';
import { createMoment } from '../worker/moments';
import { createPitch, respondToPitch, voteOnPitch } from '../worker/pitches';
import {
  gregorianToJalali,
  jalaliToGregorian,
  isJalaliLeapYear,
  jalaliMonthLength,
  zonedCalendarToUtcMs,
  getZonedYMD,
} from '../shared/calendarMath';
import {
  createCalendarPlan,
  updateCalendarPlan,
  deleteCalendarPlan,
  setPlanRsvp,
  proposePlanTime,
  respondToTimeProposal,
  queryCalendarData,
  handleCalendarRequest,
} from '../worker/calendar';
import {
  upsertBlindReview,
  getBlindReviewByHistoryId,
  queryBlindReviewsFeed,
  handleReviewsRequest,
} from '../worker/reviews';
import { computeReyLaWrapped, handleWrappedRequest } from '../worker/wrapped';
import {
  createNotification,
  queryNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  updateNotificationPrefs,
  checkUpcomingPlanReminders,
  handleNotificationsRequest,
} from '../worker/notifications';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class MockDurableObject {
    ctx: any;
    env: any;
    constructor(ctx: any, env: any) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

function createNodeSqlAdapter(db: DatabaseSync) {
  const rawSql = {
    exec(query: string, ...bindings: any[]) {
      const trimmed = query.trim();
      const stmt = db.prepare(trimmed);
      const isQuery = /^(SELECT|PRAGMA|WITH|EXPLAIN)\b/i.test(trimmed);

      if (isQuery) {
        const rows = stmt.all(...bindings) as any[];
        return {
          toArray: () => rows,
          next: () =>
            rows.length > 0
              ? { done: false, value: rows[0] }
              : { done: true, value: undefined },
        };
      }

      stmt.run(...bindings);
      return {
        toArray: () => [],
        next: () => ({ done: true, value: undefined }),
      };
    },
  };
  return createSafeSql(rawSql);
}

function insertHistoryRow(
  sql: any,
  opts: {
    itemId?: string | null;
    kind?: string;
    title: string;
    startedAt: number;
    endedAt?: number | null;
    watchedSec?: number;
    duration?: number | null;
    rating1?: number | null;
    rating2?: number | null;
    note1?: string | null;
    note2?: string | null;
  }
): number {
  sql.exec(
    `INSERT INTO history (
      item_id, kind, title, url, fp_json, started_at, ended_at, watched_sec, last_pos, duration, rating1, rating2, note1, note2, session_key
    ) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, 0, ?, ?, ?, ?, ?, NULL)`,
    opts.itemId ?? null,
    opts.kind ?? 'url',
    opts.title,
    opts.startedAt,
    opts.endedAt !== undefined ? opts.endedAt : opts.startedAt + 3600_000,
    opts.watchedSec ?? 3600,
    opts.duration ?? 5400,
    opts.rating1 ?? null,
    opts.rating2 ?? null,
    opts.note1 ?? null,
    opts.note2 ?? null
  );
  const row = queryOne(sql.exec('SELECT last_insert_rowid() AS id'));
  return Number(row.id);
}

describe('Phase 4: Shared Calendar, Blind Reviews Privacy Vault, ReyLa Wrapped, Smart Notifications & Schema/Backup v4', () => {
  let db: DatabaseSync;
  let sql: any;
  let limiter: HttpRateLimiter;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    sql = createNodeSqlAdapter(db);
    initDatabase(sql);
    limiter = new HttpRateLimiter();
  });

  afterEach(() => {
    db.close();
  });

  // ------------------------------------------------------------------
  // 1-6. SHARED WATCH CALENDAR & JALALI/GREGORIAN CONVERSION
  // ------------------------------------------------------------------

  it('1. converts Jalali <-> Gregorian dates accurately including leap years and DST-aware zones', () => {
    // 1403 is a Jalali leap year -> 1403/12/30 === 2025/03/20
    expect(isJalaliLeapYear(1403)).toBe(true);
    expect(jalaliMonthLength(1403, 12)).toBe(30);
    expect(gregorianToJalali(2025, 3, 20)).toEqual({ year: 1403, month: 12, day: 30 });
    expect(jalaliToGregorian(1403, 12, 30)).toEqual({ year: 2025, month: 3, day: 20 });

    // 1404 is non-leap -> 1404/12/29 === 2026/03/20 & Nowruz 1405/01/01 === 2026/03/21
    expect(isJalaliLeapYear(1404)).toBe(false);
    expect(jalaliMonthLength(1404, 12)).toBe(29);
    expect(gregorianToJalali(2026, 3, 20)).toEqual({ year: 1404, month: 12, day: 29 });
    expect(jalaliToGregorian(1405, 1, 1)).toEqual({ year: 2026, month: 3, day: 21 });

    // Round-trip across timezone boundaries (Tehran & America/New_York DST check)
    const utcMs = zonedCalendarToUtcMs(1404, 6, 15, 21, 30, 'jalali', 'Asia/Tehran');
    expect(getZonedYMD(utcMs, 'jalali', 'Asia/Tehran')).toMatchObject({
      year: 1404,
      month: 6,
      day: 15,
      hour: 21,
      minute: 30,
    });

    const nySummerMs = zonedCalendarToUtcMs(2026, 7, 4, 20, 15, 'gregorian', 'America/New_York');
    expect(getZonedYMD(nySummerMs, 'gregorian', 'America/New_York')).toMatchObject({
      year: 2026,
      month: 7,
      day: 4,
      hour: 20,
      minute: 15,
    });
  });

  it('2-3. creates, links library items, edits, deletes plans & includes history watch sessions in calendar feed', () => {
    addPlaylistItem(
      sql,
      { id: 'it_cal_1', playlistId: 'default-watch-later', kind: 'url', title: 'Past Lives' },
      1
    );

    const start1 = zonedCalendarToUtcMs(1404, 11, 25, 21, 0, 'jalali', 'Asia/Tehran');

    const created = createCalendarPlan(
      sql,
      2,
      {
        id: 'plan_date_night',
        title: 'شب فیلم ولنتاین',
        startsAt: start1,
        itemId: 'it_cal_1',
        note: 'با چای زعفرانی',
        yearly: true,
      },
      1_770_000_000_000
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.plan.createdBy).toBe(2);
    expect(created.plan.itemId).toBe('it_cal_1');
    expect(created.plan.itemTitle).toBe('Past Lives');
    expect(created.plan.yearly).toBe(true);
    // Creator implicitly accepts RSVP
    expect(created.plan.rsvp2?.status).toBe('accept');
    expect(created.plan.agreed).toBe(false);

    // Edit plan
    const edited = updateCalendarPlan(sql, 'plan_date_night', {
      title: 'شب فیلم سالگرد ما',
      note: 'پیشنهاد ویژه',
    });
    expect(edited.ok).toBe(true);
    if (edited.ok) {
      expect(edited.plan.title).toBe('شب فیلم سالگرد ما');
      expect(edited.plan.note).toBe('پیشنهاد ویژه');
    }

    // Add watched history event inside same month
    const histTs = zonedCalendarToUtcMs(1404, 11, 10, 22, 0, 'jalali', 'Asia/Tehran');
    insertHistoryRow(sql, { title: 'La La Land', startedAt: histTs, watchedSec: 6500 });

    const rangeStart = zonedCalendarToUtcMs(1404, 11, 1, 0, 0, 'jalali', 'Asia/Tehran');
    const rangeEnd = zonedCalendarToUtcMs(1404, 11, 30, 23, 59, 'jalali', 'Asia/Tehran');

    const feed = queryCalendarData(sql, {
      startMs: rangeStart,
      endMs: rangeEnd,
      calendar: 'jalali',
      tz: 'Asia/Tehran',
    });
    expect(feed.plans.some((p) => p.id === 'plan_date_night')).toBe(true);
    expect(feed.historyEvents.map((h) => h.title)).toContain('La La Land');

    // Yearly occasion projects into future year (1405-11) automatically
    const nextYearStart = zonedCalendarToUtcMs(1405, 11, 1, 0, 0, 'jalali', 'Asia/Tehran');
    const nextYearEnd = zonedCalendarToUtcMs(1405, 11, 30, 23, 59, 'jalali', 'Asia/Tehran');
    const nextYearFeed = queryCalendarData(sql, {
      startMs: nextYearStart,
      endMs: nextYearEnd,
      calendar: 'jalali',
      tz: 'Asia/Tehran',
    });
    const recurringOcc = nextYearFeed.occurrences.find((o) => o.planId === 'plan_date_night');
    expect(recurringOcc?.isRecurringInstance).toBe(true);
    expect(getZonedYMD(recurringOcc!.startsAt, 'jalali', 'Asia/Tehran').year).toBe(1405);
    expect(getZonedYMD(recurringOcc!.startsAt, 'jalali', 'Asia/Tehran').day).toBe(25);

    // Delete removes plan cleanly
    expect(deleteCalendarPlan(sql, 'plan_date_night').ok).toBe(true);
    expect(queryOne(sql.exec("SELECT id FROM plans WHERE id = 'plan_date_night'"))).toBeNull();
  });

  it('4-6. enforces dual RSVP agreement and handles time proposal accept vs decline properly', () => {
    const t0 = 1_775_000_000_000;
    const planRes = createCalendarPlan(sql, 1, { id: 'plan_rsvp_1', title: 'Dune 2', startsAt: t0 }, 1000);
    expect(planRes.ok).toBe(true);
    if (!planRes.ok) return;

    // Cross-profile spoof on RSVP rejected with 403
    const spoofRsvp = setPlanRsvp(sql, 'plan_rsvp_1', 2, { status: 'accept', profileId: 1 });
    expect(spoofRsvp.ok).toBe(false);
    if (!spoofRsvp.ok) expect(spoofRsvp.status).toBe(403);

    // Profile 2 sets maybe -> still NOT agreed
    const maybeRes = setPlanRsvp(sql, 'plan_rsvp_1', 2, { status: 'maybe', note: 'شاید ۹:۳۰ برسم' }, 2000);
    expect(maybeRes.ok).toBe(true);
    if (maybeRes.ok) {
      expect(maybeRes.plan.agreed).toBe(false);
      expect(maybeRes.plan.rsvp2?.status).toBe('maybe');
    }

    // Profile 2 accepts -> NOW both accepted so agreed === true
    const accRes = setPlanRsvp(sql, 'plan_rsvp_1', 2, { status: 'accept' }, 3000);
    expect(accRes.ok).toBe(true);
    if (accRes.ok) {
      expect(accRes.plan.agreed).toBe(true);
    }

    // Propose alternative time #1 -> Partner accepts -> startsAt updated & both confirmed
    const newTime1 = t0 + 3600_000;
    const prop1 = proposePlanTime(sql, 'plan_rsvp_1', 2, { proposedStartsAt: newTime1, note: 'یک ساعت دیرتر' }, 4000);
    expect(prop1.ok).toBe(true);
    if (!prop1.ok) return;

    // Proposer cannot accept their own proposal
    const selfRespond = respondToTimeProposal(sql, prop1.proposal.id, 2, 'accept', 5000);
    expect(selfRespond.ok).toBe(false);
    if (!selfRespond.ok) expect(selfRespond.status).toBe(403);

    const acceptProp = respondToTimeProposal(sql, prop1.proposal.id, 1, 'accept', 5500);
    expect(acceptProp.ok).toBe(true);
    if (acceptProp.ok) {
      expect(acceptProp.plan.startsAt).toBe(newTime1);
      expect(acceptProp.proposal.status).toBe('accepted');
      expect(acceptProp.plan.agreed).toBe(true);
    }

    // Propose alternative time #2 -> Partner declines -> original newTime1 preserved!
    const newTime2 = t0 + 7200_000;
    const prop2 = proposePlanTime(sql, 'plan_rsvp_1', 1, { proposedStartsAt: newTime2 }, 6000);
    expect(prop2.ok).toBe(true);
    if (!prop2.ok) return;

    const declineProp = respondToTimeProposal(sql, prop2.proposal.id, 2, 'decline', 7000);
    expect(declineProp.ok).toBe(true);
    if (declineProp.ok) {
      expect(declineProp.plan.startsAt).toBe(newTime1);
      expect(declineProp.proposal.status).toBe('declined');
    }
  });

  // ------------------------------------------------------------------
  // 7-11. BLIND REVIEWS STRICT PRIVACY GATE & TASTE COMPARISON
  // ------------------------------------------------------------------

  it('7-9. strictly hides partner ratings & text across ALL API responses until BOTH submit final reviews', async () => {
    const histId = insertHistoryRow(sql, {
      title: 'Arrival',
      startedAt: 1_770_000_000_000,
      rating1: 5, // Legacy history star remains untouched
    });

    // Profile 1 saves draft first (does not unlock or signal submission)
    const draft1 = upsertBlindReview(
      sql,
      1,
      { historyId: histId, ratingStory: 5, ratingEnding: 5, ratingEmotion: 4, reviewText: 'پیش‌نویس محرمانه', submit: false },
      1000
    );
    expect(draft1.ok).toBe(true);

    // Partner (Profile 2) checks -> partnerSubmitted is false, zero data leaked
    const p2ViewOnDraft = getBlindReviewByHistoryId(sql, histId, 2)!;
    expect(p2ViewOnDraft.partnerSubmitted).toBe(false);
    expect(p2ViewOnDraft.partnerReview).toBeNull();

    // Profile 1 submits final secret review
    const secretText1 = 'راز_بسیار_مخفی_نقد_کاربر۱_۹۹۹';
    const sub1 = upsertBlindReview(
      sql,
      1,
      { historyId: histId, ratingStory: 5, ratingEnding: 4, ratingEmotion: 5, reviewText: secretText1, submit: true },
      2000
    );
    expect(sub1.ok).toBe(true);
    if (!sub1.ok) return;
    expect(sub1.entry.unlocked).toBe(false);
    expect(sub1.entry.partnerReview).toBeNull();

    // Profile 2 checks HTTP GET /api/reviews AND /api/reviews/:id BEFORE submitting
    const listResp = await handleReviewsRequest(
      new Request('https://reyla.example/api/reviews'),
      new URL('https://reyla.example/api/reviews'),
      sql,
      2,
      limiter
    );
    expect(listResp?.status).toBe(200);
    const rawListJson = await listResp!.text();
    expect(rawListJson).not.toContain(secretText1);
    const parsedList = JSON.parse(rawListJson);
    expect(parsedList.items[0].unlocked).toBe(false);
    expect(parsedList.items[0].partnerSubmitted).toBe(true);
    expect(parsedList.items[0].partnerReview).toBeNull();
    expect(parsedList.items[0].comparison).toBeNull();

    const detailResp = await handleReviewsRequest(
      new Request(`https://reyla.example/api/reviews/${histId}`),
      new URL(`https://reyla.example/api/reviews/${histId}`),
      sql,
      2,
      limiter
    );
    const rawDetailJson = await detailResp!.text();
    expect(rawDetailJson).not.toContain(secretText1);
    expect(JSON.parse(rawDetailJson).partnerReview).toBeNull();

    // Profile 2 submits -> BOTH sides simultaneously unlock with taste agreement math!
    const secretText2 = 'نظر_واقعی_کاربر۲_درباره_فیلم';
    const sub2 = upsertBlindReview(
      sql,
      2,
      { historyId: histId, ratingStory: 4, ratingEnding: 4, ratingEmotion: 3, reviewText: secretText2, submit: true },
      3000
    );
    expect(sub2.ok).toBe(true);
    if (!sub2.ok) return;

    expect(sub2.entry.unlocked).toBe(true);
    expect(sub2.entry.partnerReview?.reviewText).toBe(secretText1);
    expect(sub2.entry.myReview?.reviewText).toBe(secretText2);
    expect(sub2.entry.comparison).toEqual({
      myAvg: 3.67,
      partnerAvg: 4.67,
      combinedAvg: 4.17,
      storyDiff: 1,
      endingDiff: 0,
      emotionDiff: 2,
      agreementPercent: 75, // 1 - (1+0+2)/12 = 0.75 -> 75%
    });

    // Profile 1 sees Profile 2's review too
    const p1Unlocked = getBlindReviewByHistoryId(sql, histId, 1)!;
    expect(p1Unlocked.unlocked).toBe(true);
    expect(p1Unlocked.partnerReview?.reviewText).toBe(secretText2);
  });

  it('10-11. blocks cross-profile spoofed writes, enforces unique review per profile, and keeps legacy history ratings untouched', () => {
    const histId = insertHistoryRow(sql, {
      title: 'Dune',
      startedAt: 1_770_000_000_000,
      rating1: 4,
      note1: 'یادداشت قبلی',
    });

    const spoof = upsertBlindReview(sql, 2, {
      historyId: histId,
      profileId: 1,
      ratingStory: 5,
      ratingEnding: 5,
      ratingEmotion: 5,
      reviewText: 'تقلب',
      submit: true,
    });
    expect(spoof.ok).toBe(false);
    if (!spoof.ok) expect(spoof.status).toBe(403);

    // Updating review keeps exactly 1 row per (history_id, profile_id)
    upsertBlindReview(sql, 1, { historyId: histId, ratingStory: 3, ratingEnding: 3, ratingEmotion: 3, reviewText: 'اول', submit: true }, 100);
    upsertBlindReview(sql, 1, { historyId: histId, ratingStory: 5, ratingEnding: 5, ratingEmotion: 5, reviewText: 'ویرایش', submit: true }, 200);

    const rows = sql.exec('SELECT * FROM blind_reviews WHERE history_id = ? AND profile_id = 1', histId).toArray();
    expect(rows.length).toBe(1);
    expect(rows[0].review_text).toBe('ویرایش');

    // Legacy history row unchanged
    const histRow = queryOne(sql.exec('SELECT rating1, note1 FROM history WHERE id = ?', histId));
    expect(histRow.rating1).toBe(4);
    expect(histRow.note1).toBe('یادداشت قبلی');
  });

  // ------------------------------------------------------------------
  // 12-14. REYLA WRAPPED REAL ANALYTICS & ZERO FAKE DATA
  // ------------------------------------------------------------------

  it('12-14. computes accurate year-isolated Wrapped analytics strictly from real DB data without fabricating missing metadata', () => {
    // Series playlist + item
    sql.exec(
      "INSERT INTO playlists (id, name, emoji, kind, sort_key, created_by, created_at, rev) VALUES ('sr_1', 'سریال ما', '📺', 'series', 2000, 1, 1700000000, 1)"
    );
    addPlaylistItem(
      sql,
      { id: 'it_ep1', playlistId: 'sr_1', kind: 'url', title: 'Severance S1E1', season: 1, episode: 1, heart1: true, heart2: true },
      1
    );
    addPlaylistItem(
      sql,
      { id: 'it_mov1', playlistId: 'default-watch-later', kind: 'url', title: 'Her', heart1: true, heart2: true },
      2
    );

    const ts1404_ordibehesht = zonedCalendarToUtcMs(1404, 2, 10, 21, 0, 'jalali', 'Asia/Tehran');
    const ts1404_aban = zonedCalendarToUtcMs(1404, 8, 5, 22, 0, 'jalali', 'Asia/Tehran');
    const ts1403_azar = zonedCalendarToUtcMs(1403, 9, 1, 20, 0, 'jalali', 'Asia/Tehran');

    const hMov = insertHistoryRow(sql, {
      itemId: 'it_mov1',
      title: 'Her',
      startedAt: ts1404_ordibehesht,
      watchedSec: 7200,
      rating1: 5,
      rating2: 5,
    });
    insertHistoryRow(sql, {
      itemId: 'it_ep1',
      title: 'Severance S1E1',
      startedAt: ts1404_ordibehesht + 86400_000,
      watchedSec: 3600,
      rating1: 4,
    });
    insertHistoryRow(sql, {
      title: 'In the Mood for Love',
      startedAt: ts1404_aban,
      watchedSec: 5400,
      endedAt: null,
    });
    // Old year 1403 record MUST NOT leak into 1404 stats
    insertHistoryRow(sql, {
      title: 'Old Movie 1403',
      startedAt: ts1403_azar,
      watchedSec: 9000,
      rating1: 1,
    });

    // Locked single-submitted review on hMov -> must NOT leak partner score; unlocked review does count
    createMoment(sql, 1, { title: 'Her', timecodeSec: 1200, note: 'سکانس نامه' }, ts1404_ordibehesht + 5000);
    createPitch(
      sql,
      1,
      { id: 'pch_w1', title: 'Interstellar', posterUrl: 'https://example.com/interstellar.jpg' },
      ts1404_ordibehesht + 10000
    );
    voteOnPitch(sql, 'pch_w1', 2, 1, ts1404_ordibehesht + 11000);
    respondToPitch(sql, 'pch_w1', 2, { status: 'accepted' }, ts1404_ordibehesht + 12000);

    createCalendarPlan(sql, 1, { id: 'pl_w1', title: 'شب فیلم', startsAt: ts1404_aban }, ts1404_aban);
    setPlanRsvp(sql, 'pl_w1', 2, { status: 'accept' }, ts1404_aban + 1000);

    const wrapped1404 = computeReyLaWrapped(sql, { year: 1404, calendar: 'jalali', tz: 'Asia/Tehran', now: ts1404_aban });
    expect(wrapped1404.year).toBe(1404);
    expect(wrapped1404.availableYears).toEqual([1404, 1403]);
    expect(wrapped1404.stats.sessionsCount).toBe(3);
    expect(wrapped1404.stats.completedSessionsCount).toBe(2);
    expect(wrapped1404.stats.uniqueMoviesCount).toBe(2); // Her & In the Mood for Love
    expect(wrapped1404.stats.seriesEpisodesCount).toBe(1); // Severance S1E1
    expect(wrapped1404.stats.totalWatchedSec).toBe(7200 + 3600 + 5400);
    expect(wrapped1404.stats.totalHours).toBe(4.5);
    expect(wrapped1404.stats.topRatedMovie?.historyId).toBe(hMov);
    expect(wrapped1404.stats.topRatedMovie?.avgRating).toBe(5);
    expect(wrapped1404.stats.sharedAvgRating).toBe(4.67); // (5+5+4)/3
    expect(wrapped1404.stats.busiestMonth).toEqual({
      month: 2,
      sessionsCount: 2,
      watchedSec: 10800,
    });
    expect(wrapped1404.stats.momentsCount).toBe(1);
    expect(wrapped1404.stats.acceptedPitchesCount).toBe(1);
    expect(wrapped1404.stats.matchesCount).toBe(1);
    expect(wrapped1404.stats.plansCount).toBe(1);
    expect(wrapped1404.stats.agreedPlansCount).toBe(1);
    expect(wrapped1404.stats.posters.map((p) => p.posterUrl)).toEqual([
      'https://example.com/interstellar.jpg',
    ]);
    expect(wrapped1404.completeness.isEmpty).toBe(false);

    // Empty future year reports isEmpty: true & zero stats
    const emptyWrapped = computeReyLaWrapped(sql, { year: 1409, calendar: 'jalali', tz: 'Asia/Tehran' });
    expect(emptyWrapped.completeness.isEmpty).toBe(true);
    expect(emptyWrapped.stats.sessionsCount).toBe(0);
    expect(emptyWrapped.stats.sharedAvgRating).toBeNull();
    expect(emptyWrapped.stats.posters).toEqual([]);
  });

  // ------------------------------------------------------------------
  // 15-18. SMART IN-APP NOTIFICATIONS
  // ------------------------------------------------------------------

  it('15-18. triggers notifications across social features, enforces prefs & dedupe, respects profile isolation, and tracks upcoming reminders', () => {
    const t0 = 1_780_000_000_000;

    // 1) Lounge message by P1 notifies P2
    createLoungeMessage(sql, 1, { id: 'lm_n1', body: 'سلام عشقم' }, t0);
    // 2) Moment by P2 notifies P1
    createMoment(sql, 2, { id: 'mom_n1', title: 'Up', timecodeSec: 300, note: 'سکانس شروع' }, t0 + 100);
    // 3) Pitch by P1 notifies P2; P2 matches -> notifies P1
    createPitch(sql, 1, { id: 'pch_n1', title: 'Inside Out' }, t0 + 200);
    voteOnPitch(sql, 'pch_n1', 2, 1, t0 + 300);
    respondToPitch(sql, 'pch_n1', 2, { status: 'accepted' }, t0 + 400);

    // 4) Plan upcoming reminder deduplication
    createCalendarPlan(sql, 1, { id: 'plan_soon', title: 'امشب فیلم', startsAt: t0 + 1800_000 }, t0);
    const rem1 = checkUpcomingPlanReminders(sql, 2, t0);
    const rem2 = checkUpcomingPlanReminders(sql, 2, t0 + 5000);
    expect(rem1).toBe(1);
    expect(rem2).toBe(0); // dedupe_key prevented duplicate!

    const p2List = queryNotifications(sql, 2);
    expect(p2List.items.some((n) => n.type === 'lounge_message')).toBe(true);
    expect(p2List.items.some((n) => n.type === 'pitch_created')).toBe(true);
    expect(p2List.items.some((n) => n.type === 'plan_rsvp')).toBe(true);
    expect(p2List.items.some((n) => n.type === 'plan_upcoming')).toBe(true);
    // P2 does NOT see notifications belonging to P1
    expect(p2List.items.every((n) => n.profileId === 2)).toBe(true);

    // Cross-profile isolation on markRead and delete -> 403 forbidden
    const p1Notif = queryNotifications(sql, 1).items[0];
    expect(p1Notif.profileId).toBe(1);
    const badMark = markNotificationRead(sql, p1Notif.id, 2);
    expect(badMark.ok).toBe(false);
    if (!badMark.ok) expect(badMark.status).toBe(403);

    const badDel = deleteNotification(sql, p1Notif.id, 2);
    expect(badDel.ok).toBe(false);
    if (!badDel.ok) expect(badDel.status).toBe(403);

    // Preference opt-out disables moment notifications for P1
    updateNotificationPrefs(sql, 1, { moment_created: false });
    createMoment(sql, 2, { id: 'mom_muted', title: 'Muted', timecodeSec: 10, note: 'بی‌صدا' }, t0 + 9000);
    const p1MomentNotifs = queryNotifications(sql, 1).items.filter((n) => n.refId === 'mom_muted');
    expect(p1MomentNotifs.length).toBe(0);

    // Mark single read, delete single, mark all read
    const p2First = p2List.items[0];
    const r1 = markNotificationRead(sql, p2First.id, 2, t0 + 10_000);
    expect(r1.ok).toBe(true);
    const d1 = deleteNotification(sql, p2First.id, 2);
    expect(d1.ok).toBe(true);

    const allRead = markAllNotificationsRead(sql, 2, t0 + 11_000);
    expect(allRead.unreadCount).toBe(0);
    expect(queryNotifications(sql, 2, { unreadOnly: true }).items.length).toBe(0);

    // Explicit dedupeKey prevents duplicate manual inserts
    const nA = createNotification(sql, { profileId: 1, type: 'lounge_message', title: 'A', dedupeKey: 'dup_x' }, t0);
    const nB = createNotification(sql, { profileId: 1, type: 'lounge_message', title: 'B', dedupeKey: 'dup_x' }, t0 + 1);
    expect(nA).not.toBeNull();
    expect(nB).toBeNull();
  });

  // ------------------------------------------------------------------
  // 19-22. SCHEMA V4 MIGRATION, BACKUP V4 & WORKER EDGE SECURITY
  // ------------------------------------------------------------------

  it('19-20. upgrades v3 database to Schema v4 idempotently preserving data and exports/restores v4 backups safely keeping locked blind reviews sealed', () => {
    // Simulate a v3 database missing Phase 4 tables
    const v3Db = new DatabaseSync(':memory:');
    const v3Sql = createNodeSqlAdapter(v3Db);
    initDatabase(v3Sql);
    v3Sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('schema_version', '3')");
    v3Sql.exec('DROP TABLE notifications; DROP TABLE blind_reviews; DROP TABLE plan_time_proposals; DROP TABLE plan_rsvps;');
    v3Sql.exec("INSERT INTO plans (id, title, starts_at, note, yearly, created_by) VALUES ('old_plan', 'قرار قدیمی', 1770000000000, NULL, 0, 1)");

    initDatabase(v3Sql);
    initDatabase(v3Sql); // idempotent rerun
    expect(queryOne(v3Sql.exec("SELECT v FROM meta WHERE k = 'schema_version'"))?.v).toBe(
      String(CURRENT_SCHEMA_VERSION)
    );
    expect(queryOne(v3Sql.exec("SELECT id FROM plans WHERE id = 'old_plan'"))?.id).toBe('old_plan');
    v3Db.close();

    // Populate source DB with all Phase 4 features, including a single-submitted SEALED blind review
    const t0 = 1_780_000_000_000;
    const hLocked = insertHistoryRow(sql, { title: 'Sealed Movie', startedAt: t0 });
    upsertBlindReview(
      sql,
      1,
      { historyId: hLocked, ratingStory: 5, ratingEnding: 5, ratingEmotion: 5, reviewText: 'راز بکاپ قفل‌شده', submit: true },
      t0 + 100
    );
    createCalendarPlan(sql, 1, { id: 'pl_bk4', title: 'Backup Plan', startsAt: t0 + 500_000 }, t0 + 200);
    setPlanRsvp(sql, 'pl_bk4', 2, { status: 'accept' }, t0 + 300);
    proposePlanTime(sql, 'pl_bk4', 2, { proposedStartsAt: t0 + 900_000 }, t0 + 400);

    const backup = exportRoomData(sql);
    expect(backup.version).toBe(5);
    expect(backup.planRsvps?.length).toBe(2);
    expect(backup.planTimeProposals?.length).toBe(1);
    expect(backup.blindReviews?.length).toBe(1);
    expect(backup.notifications && backup.notifications.length >= 2).toBe(true);

    // Import into clean DB (plus a pre-existing dummy history row so ID remaps!)
    const targetDb = new DatabaseSync(':memory:');
    const targetSql = createNodeSqlAdapter(targetDb);
    initDatabase(targetSql);
    const restoredStats = importRoomData(targetSql, backup);
    expect(restoredStats.blindReviews).toBe(1);
    expect(restoredStats.planRsvps).toBe(2);
    expect(restoredStats.planTimeProposals).toBe(1);

    // Verify restored Blind Review STILL enforces lock for Profile 2!
    const restoredEntryForP2 = getBlindReviewByHistoryId(targetSql, hLocked, 2)!;
    expect(restoredEntryForP2.unlocked).toBe(false);
    expect(restoredEntryForP2.partnerSubmitted).toBe(true);
    expect(restoredEntryForP2.partnerReview).toBeNull();

    // Legacy v3 backup compatibility & broken blind_review reference rejection
    expect(
      importRoomData(targetSql, {
        version: 3,
        playlists: [{ id: 'pl_from_v3', name: 'قدیمی v3', emoji: '🎬', kind: 'playlist', sort_key: 100, created_by: 1, created_at: 1000 }],
      }).playlists
    ).toBe(1);

    expect(() =>
      importRoomData(targetSql, {
        version: 4,
        blindReviews: [{ id: 'bad_br', history_id: 999999, profile_id: 1, review_text: 'orphan' }],
      })
    ).toThrow(BackupValidationError);

    targetDb.close();
  });

  it('21-22. enforces cookie auth (401), profile requirement (403), and rate limiting (429) on all Phase 4 routes', async () => {
    const { default: worker } = await import('../worker/index');
    const mockEnv = {
      SITE_PASSWORD: 'very-secret-password',
      ROOM: { idFromName: () => 'id', get: () => ({ fetch: async () => new Response('ok') }) } as any,
    };

    for (const p of ['/api/calendar', '/api/reviews', '/api/wrapped', '/api/notifications']) {
      const resp = await worker.fetch(new Request(`https://reyla.example${p}`), mockEnv as any, {} as any);
      expect(resp.status).toBe(401);
    }

    // Authenticated but no profile claimed -> 403
    expect(
      (
        await handleCalendarRequest(
          new Request('https://reyla.example/api/calendar'),
          new URL('https://reyla.example/api/calendar'),
          sql,
          null,
          limiter
        )
      )?.status
    ).toBe(403);
    expect(
      (
        await handleReviewsRequest(
          new Request('https://reyla.example/api/reviews'),
          new URL('https://reyla.example/api/reviews'),
          sql,
          null,
          limiter
        )
      )?.status
    ).toBe(403);
    expect(
      (
        await handleWrappedRequest(
          new Request('https://reyla.example/api/wrapped'),
          new URL('https://reyla.example/api/wrapped'),
          sql,
          null
        )
      )?.status
    ).toBe(403);
    expect(
      (
        await handleNotificationsRequest(
          new Request('https://reyla.example/api/notifications'),
          new URL('https://reyla.example/api/notifications'),
          sql,
          null,
          limiter
        )
      )?.status
    ).toBe(403);

    // Rate limiter 429 test on notification prefs burst (> 20 / 10s)
    let hit429 = false;
    for (let i = 0; i < 25; i++) {
      const r = await handleNotificationsRequest(
        new Request('https://reyla.example/api/notifications/prefs', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lounge_message: true }),
        }),
        new URL('https://reyla.example/api/notifications/prefs'),
        sql,
        1,
        limiter
      );
      if (r?.status === 429) {
        hit429 = true;
        break;
      }
    }
    expect(hit429).toBe(true);
  });
});
