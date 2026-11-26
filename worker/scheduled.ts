/**
 * Cloudflare Cron Trigger handler & Smart Plan Reminder processor for ReyLa 2.0 (Phase 5).
 * Strictly independent from worker/timers.ts (live playback / WebRTC timers).
 */

import { queryOne } from './db';
import {
  getZonedYMD,
  gregorianMonthLength,
  isValidTimeZone,
  jalaliMonthLength,
  zonedCalendarToUtcMs,
  type CalendarSystem,
} from '../shared/calendarMath';
import { createNotification, type NotificationDTO } from './notifications';
import { dispatchPushForNotification, type PushEnv } from './push';

export interface ScheduledReminderSummary {
  checkedPlans: number;
  notificationsCreated: number;
  pushesAttempted: number;
  pushesSent: number;
  removedExpired: number;
}

const VALID_REMINDER_MINUTES = new Set([5, 10, 15, 30, 60, 120, 180, 360, 720, 1440]);

export function normalizeReminderMinutes(val: unknown, fallback: number = 60): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n) || n < 5 || n > 1440) return fallback;
  if (VALID_REMINDER_MINUTES.has(n)) return n;
  return n;
}

/**
 * Resolves the next active occurrence timestamp (UTC ms) for a plan,
 * respecting yearly anniversaries and DST-aware timezones.
 */
export function resolveUpcomingPlanOccurrence(
  startsAt: number,
  yearly: boolean,
  nowMs: number,
  calendar: CalendarSystem = 'jalali',
  tz: string = 'Asia/Tehran'
): number | null {
  if (!yearly) {
    return startsAt >= nowMs ? startsAt : null;
  }

  const safeTz = isValidTimeZone(tz) ? tz : 'UTC';
  const orig = getZonedYMD(startsAt, calendar, safeTz);
  const nowZ = getZonedYMD(nowMs, calendar, safeTz);

  for (const year of [nowZ.year, nowZ.year + 1]) {
    if (year < orig.year) continue;
    const maxDay =
      calendar === 'jalali'
        ? jalaliMonthLength(year, orig.month)
        : gregorianMonthLength(year, orig.month);
    const day = Math.min(orig.day, maxDay);
    const occMs = zonedCalendarToUtcMs(
      year,
      orig.month,
      day,
      orig.hour,
      orig.minute,
      calendar,
      safeTz
    );
    if (occMs >= nowMs) {
      return occMs;
    }
  }
  return null;
}

function getRoomReminderConfig(sql: any): { calendar: CalendarSystem; tz: string } {
  const row = queryOne(sql.exec("SELECT v FROM meta WHERE k = 'settings_json'"));
  if (row && typeof row.v === 'string') {
    try {
      const parsed = JSON.parse(row.v);
      const calendar: CalendarSystem = parsed?.defaultCalendar === 'gregorian' ? 'gregorian' : 'jalali';
      const tz =
        typeof parsed?.defaultTz === 'string' && isValidTimeZone(parsed.defaultTz)
          ? parsed.defaultTz
          : calendar === 'jalali'
          ? 'Asia/Tehran'
          : 'UTC';
      return { calendar, tz };
    } catch {}
  }
  return { calendar: 'jalali', tz: 'Asia/Tehran' };
}

/**
 * Evaluates all scheduled plans & yearly anniversaries and creates deduplicated
 * reminder notifications + dispatches Web Push (respecting decline RSVPs & DND).
 */
export async function processScheduledPlanReminders(
  sql: any,
  env: PushEnv,
  opts: {
    now?: number;
    fetcher?: typeof fetch;
    calendar?: CalendarSystem;
    tz?: string;
  } = {}
): Promise<ScheduledReminderSummary> {
  const now = opts.now ?? Date.now();
  const roomCfg = getRoomReminderConfig(sql);
  const calendar = opts.calendar ?? roomCfg.calendar;
  const tz = opts.tz ?? roomCfg.tz;

  const plans = sql.exec('SELECT * FROM plans ORDER BY starts_at ASC').toArray();
  const rsvps = sql.exec('SELECT plan_id, profile_id, status FROM plan_rsvps').toArray();
  const rsvpMap = new Map<string, string>();
  for (const r of rsvps) {
    rsvpMap.set(`${String(r.plan_id)}:${Number(r.profile_id)}`, String(r.status));
  }

  let notificationsCreated = 0;
  let pushesAttempted = 0;
  let pushesSent = 0;
  let removedExpired = 0;

  for (const plan of plans) {
    const planId = String(plan.id);
    const startsAt = Number(plan.starts_at);
    const yearly = Boolean(plan.yearly);
    const reminderMin = normalizeReminderMinutes(plan.reminder_minutes, 60);

    const occMs = resolveUpcomingPlanOccurrence(startsAt, yearly, now, calendar, tz);
    if (occMs === null) continue;

    const deltaMs = occMs - now;
    const windowMs = reminderMin * 60_000;
    if (deltaMs <= 0 || deltaMs > windowMs) continue;

    const minsLeft = Math.max(1, Math.round(deltaMs / 60_000));

    for (const profileId of [1, 2] as const) {
      const rsvpStatus = rsvpMap.get(`${planId}:${profileId}`);
      if (rsvpStatus === 'decline') continue;

      const dedupeKey = `cron_plan:${planId}:${occMs}:${reminderMin}`;
      const notif: NotificationDTO | null = createNotification(
        sql,
        {
          profileId,
          type: 'plan_upcoming',
          title: `یادآور قرار نزدیک: ${String(plan.title)}`,
          body: `حدود ${minsLeft} دقیقه دیگر قرار تماشای شما شروع می‌شود.`,
          refType: 'calendar',
          refId: planId,
          actorId: null,
          dedupeKey,
          now,
        },
        now
      );

      if (notif) {
        notificationsCreated++;
        const pushRes = await dispatchPushForNotification(sql, env, notif, {
          now,
          fetcher: opts.fetcher,
        });
        pushesAttempted += pushRes.attempted;
        pushesSent += pushRes.sent;
        removedExpired += pushRes.removedExpired;
      }
    }
  }

  return {
    checkedPlans: plans.length,
    notificationsCreated,
    pushesAttempted,
    pushesSent,
    removedExpired,
  };
}
