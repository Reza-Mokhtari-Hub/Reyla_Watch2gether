/**
 * Shared Watch Calendar ("تقویم دونفره ما") backend module for ReyLa 2.0 (Phase 4).
 * Supports plan CRUD, dual RSVP agreement, partner time proposals, yearly anniversary
 * projection in Jalali & Gregorian calendars, library item linking, and past watch history overlay.
 */

import { queryOne } from './db';
import { createNotification } from './notifications';
import { normalizeReminderMinutes } from './scheduled';
import type { HttpRateLimiter } from './lounge';
import {
  type CalendarSystem,
  getZonedYMD,
  zonedCalendarToUtcMs,
  jalaliMonthLength,
  gregorianMonthLength,
  isValidTimeZone,
} from '../shared/calendarMath';

export type RsvpStatus = 'accept' | 'maybe' | 'decline';
export type ProposalStatus = 'pending' | 'accepted' | 'declined';

const VALID_RSVP_SET = new Set<RsvpStatus>(['accept', 'maybe', 'decline']);

export interface PlanRsvpDTO {
  planId: string;
  profileId: 1 | 2;
  status: RsvpStatus;
  note: string | null;
  updatedAt: number;
}

export interface PlanTimeProposalDTO {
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

export interface CalendarPlanDTO {
  id: string;
  title: string;
  startsAt: number;
  itemId: string | null;
  itemTitle: string | null;
  playlistName: string | null;
  playlistEmoji: string | null;
  note: string | null;
  yearly: boolean;
  reminderMinutes: number;
  createdBy: 1 | 2;
  rsvp1: PlanRsvpDTO | null;
  rsvp2: PlanRsvpDTO | null;
  agreed: boolean;
  proposals: PlanTimeProposalDTO[];
}

export interface CalendarOccurrenceDTO {
  planId: string;
  startsAt: number;
  isRecurringInstance: boolean;
}

export interface CalendarHistoryEventDTO {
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

function jsonRes(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function sanitizeText(raw: string): string {
  return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
}

function mapRsvpRow(r: any): PlanRsvpDTO {
  return {
    planId: String(r.plan_id),
    profileId: Number(r.profile_id) === 2 ? 2 : 1,
    status: VALID_RSVP_SET.has(r.status) ? (r.status as RsvpStatus) : 'maybe',
    note: r.note ? String(r.note) : null,
    updatedAt: Number(r.updated_at),
  };
}

function mapProposalRow(r: any): PlanTimeProposalDTO {
  return {
    id: String(r.id),
    planId: String(r.plan_id),
    proposedBy: Number(r.proposed_by) === 2 ? 2 : 1,
    proposedStartsAt: Number(r.proposed_starts_at),
    note: r.note ? String(r.note) : null,
    status: (r.status === 'accepted' || r.status === 'declined' ? r.status : 'pending') as ProposalStatus,
    respondedBy: r.responded_by === 1 || r.responded_by === 2 ? (Number(r.responded_by) as 1 | 2) : null,
    respondedAt: r.responded_at !== null && r.responded_at !== undefined ? Number(r.responded_at) : null,
    createdAt: Number(r.created_at),
  };
}

export function getCalendarPlanById(sql: any, planId: string): CalendarPlanDTO | null {
  const row = queryOne(
    sql.exec(
      `SELECT p.*, i.title AS item_title, pl.name AS playlist_name, pl.emoji AS playlist_emoji
       FROM plans p
       LEFT JOIN items i ON p.item_id = i.id
       LEFT JOIN playlists pl ON i.playlist_id = pl.id
       WHERE p.id = ? LIMIT 1`,
      planId
    )
  );
  if (!row) return null;

  const rsvps = sql
    .exec('SELECT * FROM plan_rsvps WHERE plan_id = ?', planId)
    .toArray()
    .map(mapRsvpRow);
  const proposals = sql
    .exec('SELECT * FROM plan_time_proposals WHERE plan_id = ? ORDER BY created_at DESC', planId)
    .toArray()
    .map(mapProposalRow);

  const rsvp1 = rsvps.find((x: PlanRsvpDTO) => x.profileId === 1) || null;
  const rsvp2 = rsvps.find((x: PlanRsvpDTO) => x.profileId === 2) || null;

  return {
    id: String(row.id),
    title: String(row.title),
    startsAt: Number(row.starts_at),
    itemId: row.item_id ? String(row.item_id) : null,
    itemTitle: row.item_title ? String(row.item_title) : null,
    playlistName: row.playlist_name ? String(row.playlist_name) : null,
    playlistEmoji: row.playlist_emoji ? String(row.playlist_emoji) : null,
    note: row.note ? String(row.note) : null,
    yearly: Boolean(row.yearly),
    reminderMinutes: normalizeReminderMinutes(row.reminder_minutes, 60),
    createdBy: Number(row.created_by) === 2 ? 2 : 1,
    rsvp1,
    rsvp2,
    agreed: rsvp1?.status === 'accept' && rsvp2?.status === 'accept',
    proposals,
  };
}

export function queryCalendarData(
  sql: any,
  opts: {
    startMs: number;
    endMs: number;
    calendar: CalendarSystem;
    tz: string;
  }
) {
  const tz = isValidTimeZone(opts.tz) ? opts.tz : 'UTC';
  const startMs = opts.startMs;
  const endMs = opts.endMs;

  const planRows = sql
    .exec(
      `SELECT p.*, i.title AS item_title, pl.name AS playlist_name, pl.emoji AS playlist_emoji
       FROM plans p
       LEFT JOIN items i ON p.item_id = i.id
       LEFT JOIN playlists pl ON i.playlist_id = pl.id
       ORDER BY p.starts_at ASC, p.id ASC`
    )
    .toArray();

  const allRsvps = sql.exec('SELECT * FROM plan_rsvps').toArray().map(mapRsvpRow);
  const allProposals = sql
    .exec('SELECT * FROM plan_time_proposals ORDER BY created_at DESC')
    .toArray()
    .map(mapProposalRow);

  const rsvpMap = new Map<string, { r1: PlanRsvpDTO | null; r2: PlanRsvpDTO | null }>();
  for (const r of allRsvps) {
    const entry = rsvpMap.get(r.planId) || { r1: null, r2: null };
    if (r.profileId === 1) entry.r1 = r;
    else entry.r2 = r;
    rsvpMap.set(r.planId, entry);
  }

  const propMap = new Map<string, PlanTimeProposalDTO[]>();
  for (const pr of allProposals) {
    const arr = propMap.get(pr.planId) || [];
    arr.push(pr);
    propMap.set(pr.planId, arr);
  }

  const plans: CalendarPlanDTO[] = planRows.map((row: any) => {
    const id = String(row.id);
    const rv = rsvpMap.get(id) || { r1: null, r2: null };
    return {
      id,
      title: String(row.title),
      startsAt: Number(row.starts_at),
      itemId: row.item_id ? String(row.item_id) : null,
      itemTitle: row.item_title ? String(row.item_title) : null,
      playlistName: row.playlist_name ? String(row.playlist_name) : null,
      playlistEmoji: row.playlist_emoji ? String(row.playlist_emoji) : null,
      note: row.note ? String(row.note) : null,
      yearly: Boolean(row.yearly),
      reminderMinutes: normalizeReminderMinutes(row.reminder_minutes, 60),
      createdBy: Number(row.created_by) === 2 ? 2 : 1,
      rsvp1: rv.r1,
      rsvp2: rv.r2,
      agreed: rv.r1?.status === 'accept' && rv.r2?.status === 'accept',
      proposals: propMap.get(id) || [],
    };
  });

  // Project occurrences within [startMs, endMs] including yearly anniversaries
  const occurrences: CalendarOccurrenceDTO[] = [];
  const startY = getZonedYMD(startMs, opts.calendar, tz).year;
  const endY = getZonedYMD(endMs, opts.calendar, tz).year;

  for (const plan of plans) {
    if (!plan.yearly) {
      if (plan.startsAt >= startMs && plan.startsAt <= endMs) {
        occurrences.push({
          planId: plan.id,
          startsAt: plan.startsAt,
          isRecurringInstance: false,
        });
      }
    } else {
      const orig = getZonedYMD(plan.startsAt, opts.calendar, tz);
      for (let y = startY; y <= endY; y++) {
        if (y < orig.year) continue;
        const maxDay =
          opts.calendar === 'jalali'
            ? jalaliMonthLength(y, orig.month)
            : gregorianMonthLength(y, orig.month);
        const targetDay = Math.min(orig.day, maxDay);
        const occMs = zonedCalendarToUtcMs(
          y,
          orig.month,
          targetDay,
          orig.hour,
          orig.minute,
          opts.calendar,
          tz
        );
        if (occMs >= startMs && occMs <= endMs) {
          occurrences.push({
            planId: plan.id,
            startsAt: occMs,
            isRecurringInstance: y !== orig.year,
          });
        }
      }
    }
  }

  occurrences.sort((a, b) => a.startsAt - b.startsAt);

  const histRows = sql
    .exec(
      `SELECT id, item_id, title, kind, started_at, ended_at, watched_sec, rating1, rating2
       FROM history
       WHERE started_at >= ? AND started_at <= ?
       ORDER BY started_at ASC
       LIMIT 250`,
      startMs,
      endMs
    )
    .toArray();

  const historyEvents: CalendarHistoryEventDTO[] = histRows.map((h: any) => ({
    id: Number(h.id),
    itemId: h.item_id ? String(h.item_id) : null,
    title: String(h.title),
    kind: String(h.kind),
    startedAt: Number(h.started_at),
    endedAt: h.ended_at !== null && h.ended_at !== undefined ? Number(h.ended_at) : null,
    watchedSec: Number(h.watched_sec || 0),
    rating1: h.rating1 !== null && h.rating1 !== undefined ? Number(h.rating1) : null,
    rating2: h.rating2 !== null && h.rating2 !== undefined ? Number(h.rating2) : null,
  }));

  const libRows = sql
    .exec(
      `SELECT i.id, i.title, i.kind, p.name AS playlist_name, p.emoji AS playlist_emoji
       FROM items i
       INNER JOIN playlists p ON i.playlist_id = p.id
       ORDER BY i.added_at DESC
       LIMIT 150`
    )
    .toArray();

  const libraryItems: CalendarLibraryOption[] = libRows.map((it: any) => ({
    id: String(it.id),
    title: String(it.title),
    kind: String(it.kind),
    playlistName: String(it.playlist_name),
    playlistEmoji: String(it.playlist_emoji || '🎬'),
  }));

  return {
    plans,
    occurrences,
    historyEvents,
    libraryItems,
    serverNow: Date.now(),
  };
}

export function createCalendarPlan(
  sql: any,
  creatorId: 1 | 2,
  input: {
    id?: unknown;
    title?: unknown;
    startsAt?: unknown;
    itemId?: unknown;
    note?: unknown;
    yearly?: unknown;
    reminderMinutes?: unknown;
  },
  now: number = Date.now()
): { ok: true; plan: CalendarPlanDTO } | { ok: false; status: number; error: string } {
  if (typeof input.title !== 'string') {
    return { ok: false, status: 400, error: 'invalid_title' };
  }
  const cleanTitle = sanitizeText(input.title).slice(0, 100);
  if (!cleanTitle) {
    return { ok: false, status: 400, error: 'empty_title' };
  }

  const startsAt = Number(input.startsAt);
  if (!Number.isFinite(startsAt) || startsAt <= 0) {
    return { ok: false, status: 400, error: 'invalid_starts_at' };
  }

  let itemId: string | null = null;
  if (input.itemId !== undefined && input.itemId !== null && input.itemId !== '') {
    if (typeof input.itemId !== 'string') {
      return { ok: false, status: 400, error: 'invalid_item_id' };
    }
    const itemRow = queryOne(sql.exec('SELECT id FROM items WHERE id = ?', input.itemId));
    if (!itemRow) {
      return { ok: false, status: 404, error: 'item_not_found' };
    }
    itemId = String(itemRow.id);
  }

  let cleanNote: string | null = null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== 'string') return { ok: false, status: 400, error: 'invalid_note' };
    cleanNote = sanitizeText(input.note).slice(0, 500) || null;
  }

  const yearly = Boolean(input.yearly);
  const reminderMinutes = normalizeReminderMinutes(input.reminderMinutes, 60);
  const planId =
    typeof input.id === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(input.id)
      ? input.id
      : `plan_${now}_${Math.random().toString(36).slice(2, 7)}`;

  sql.exec(
    `INSERT INTO plans (id, title, starts_at, item_id, note, yearly, reminder_minutes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    planId,
    cleanTitle,
    Math.floor(startsAt),
    itemId,
    cleanNote,
    yearly ? 1 : 0,
    reminderMinutes,
    creatorId
  );

  // Creator implicitly accepts their own scheduled plan
  sql.exec(
    `INSERT INTO plan_rsvps (plan_id, profile_id, status, note, updated_at)
     VALUES (?, ?, 'accept', NULL, ?)
     ON CONFLICT(plan_id, profile_id) DO UPDATE SET status = 'accept', updated_at = excluded.updated_at`,
    planId,
    creatorId,
    now
  );

  const partnerId: 1 | 2 = creatorId === 1 ? 2 : 1;
  createNotification(sql, {
    profileId: partnerId,
    type: 'plan_rsvp',
    title: `قرار تماشای جدید: ${cleanTitle}`,
    body: 'در تقویم منتظر تایید شماست.',
    refType: 'calendar',
    refId: planId,
    actorId: creatorId,
    dedupeKey: `plan_invite:${planId}`,
    now,
  });

  return { ok: true, plan: getCalendarPlanById(sql, planId)! };
}

export function updateCalendarPlan(
  sql: any,
  planId: string,
  input: {
    title?: unknown;
    startsAt?: unknown;
    itemId?: unknown;
    note?: unknown;
    yearly?: unknown;
    reminderMinutes?: unknown;
  }
): { ok: true; plan: CalendarPlanDTO } | { ok: false; status: number; error: string } {
  const existing = queryOne(sql.exec('SELECT * FROM plans WHERE id = ?', planId));
  if (!existing) {
    return { ok: false, status: 404, error: 'plan_not_found' };
  }

  let nextTitle = String(existing.title);
  if (input.title !== undefined) {
    if (typeof input.title !== 'string') return { ok: false, status: 400, error: 'invalid_title' };
    const clean = sanitizeText(input.title).slice(0, 100);
    if (!clean) return { ok: false, status: 400, error: 'empty_title' };
    nextTitle = clean;
  }

  let nextStartsAt = Number(existing.starts_at);
  if (input.startsAt !== undefined) {
    const n = Number(input.startsAt);
    if (!Number.isFinite(n) || n <= 0) return { ok: false, status: 400, error: 'invalid_starts_at' };
    nextStartsAt = Math.floor(n);
  }

  let nextItemId: string | null = existing.item_id ? String(existing.item_id) : null;
  if (input.itemId !== undefined) {
    if (input.itemId === null || input.itemId === '') {
      nextItemId = null;
    } else if (typeof input.itemId === 'string') {
      const itemRow = queryOne(sql.exec('SELECT id FROM items WHERE id = ?', input.itemId));
      if (!itemRow) return { ok: false, status: 404, error: 'item_not_found' };
      nextItemId = String(itemRow.id);
    } else {
      return { ok: false, status: 400, error: 'invalid_item_id' };
    }
  }

  let nextNote: string | null = existing.note ? String(existing.note) : null;
  if (input.note !== undefined) {
    if (input.note === null) {
      nextNote = null;
    } else if (typeof input.note === 'string') {
      nextNote = sanitizeText(input.note).slice(0, 500) || null;
    } else {
      return { ok: false, status: 400, error: 'invalid_note' };
    }
  }

  const nextYearly = input.yearly !== undefined ? Boolean(input.yearly) : Boolean(existing.yearly);
  const nextReminderMinutes =
    input.reminderMinutes !== undefined
      ? normalizeReminderMinutes(input.reminderMinutes, normalizeReminderMinutes(existing.reminder_minutes, 60))
      : normalizeReminderMinutes(existing.reminder_minutes, 60);

  sql.exec(
    `UPDATE plans
     SET title = ?, starts_at = ?, item_id = ?, note = ?, yearly = ?, reminder_minutes = ?
     WHERE id = ?`,
    nextTitle,
    nextStartsAt,
    nextItemId,
    nextNote,
    nextYearly ? 1 : 0,
    nextReminderMinutes,
    planId
  );

  return { ok: true, plan: getCalendarPlanById(sql, planId)! };
}

export function deleteCalendarPlan(
  sql: any,
  planId: string
): { ok: true } | { ok: false; status: number; error: string } {
  const existing = queryOne(sql.exec('SELECT id FROM plans WHERE id = ?', planId));
  if (!existing) {
    return { ok: false, status: 404, error: 'plan_not_found' };
  }
  sql.exec('DELETE FROM plans WHERE id = ?', planId);
  return { ok: true };
}

export function setPlanRsvp(
  sql: any,
  planId: string,
  profileId: 1 | 2,
  input: { status?: unknown; note?: unknown; profileId?: unknown; profile_id?: unknown },
  now: number = Date.now()
): { ok: true; plan: CalendarPlanDTO } | { ok: false; status: number; error: string } {
  if (
    (input.profileId !== undefined && Number(input.profileId) !== profileId) ||
    (input.profile_id !== undefined && Number(input.profile_id) !== profileId)
  ) {
    return { ok: false, status: 403, error: 'forbidden' };
  }

  if (typeof input.status !== 'string' || !VALID_RSVP_SET.has(input.status as RsvpStatus)) {
    return { ok: false, status: 400, error: 'invalid_rsvp_status' };
  }
  const status = input.status as RsvpStatus;

  const plan = queryOne(sql.exec('SELECT id, title FROM plans WHERE id = ?', planId));
  if (!plan) {
    return { ok: false, status: 404, error: 'plan_not_found' };
  }

  let cleanNote: string | null = null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== 'string') return { ok: false, status: 400, error: 'invalid_note' };
    cleanNote = sanitizeText(input.note).slice(0, 300) || null;
  }

  sql.exec(
    `INSERT INTO plan_rsvps (plan_id, profile_id, status, note, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(plan_id, profile_id) DO UPDATE SET
       status = excluded.status,
       note = excluded.note,
       updated_at = excluded.updated_at`,
    planId,
    profileId,
    status,
    cleanNote,
    now
  );

  const partnerId: 1 | 2 = profileId === 1 ? 2 : 1;
  const label = status === 'accept' ? 'پایه‌ام / تایید کرد' : status === 'maybe' ? 'شاید بتونم' : 'فعلاً نه';
  createNotification(sql, {
    profileId: partnerId,
    type: 'plan_rsvp',
    title: `وضعیت حضور برای «${String(plan.title)}»`,
    body: cleanNote ? `${label} — ${cleanNote}` : label,
    refType: 'calendar',
    refId: planId,
    actorId: profileId,
    dedupeKey: `plan_rsvp:${planId}:${profileId}:${status}:${now}`,
    now,
  });

  return { ok: true, plan: getCalendarPlanById(sql, planId)! };
}

export function proposePlanTime(
  sql: any,
  planId: string,
  profileId: 1 | 2,
  input: { proposedStartsAt?: unknown; note?: unknown },
  now: number = Date.now()
): { ok: true; plan: CalendarPlanDTO; proposal: PlanTimeProposalDTO } | { ok: false; status: number; error: string } {
  const plan = queryOne(sql.exec('SELECT id, title FROM plans WHERE id = ?', planId));
  if (!plan) {
    return { ok: false, status: 404, error: 'plan_not_found' };
  }

  const proposedStartsAt = Number(input.proposedStartsAt);
  if (!Number.isFinite(proposedStartsAt) || proposedStartsAt <= 0) {
    return { ok: false, status: 400, error: 'invalid_starts_at' };
  }

  let cleanNote: string | null = null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== 'string') return { ok: false, status: 400, error: 'invalid_note' };
    cleanNote = sanitizeText(input.note).slice(0, 300) || null;
  }

  const proposalId = `ptp_${now}_${Math.random().toString(36).slice(2, 8)}`;
  sql.exec(
    `INSERT INTO plan_time_proposals (
       id, plan_id, proposed_by, proposed_starts_at, note, status, responded_by, responded_at, created_at
     ) VALUES (?, ?, ?, ?, ?, 'pending', NULL, NULL, ?)`,
    proposalId,
    planId,
    profileId,
    Math.floor(proposedStartsAt),
    cleanNote,
    now
  );

  const partnerId: 1 | 2 = profileId === 1 ? 2 : 1;
  createNotification(sql, {
    profileId: partnerId,
    type: 'plan_time_proposal',
    title: `پیشنهاد ساعت جدید برای «${String(plan.title)}»`,
    body: cleanNote || 'یارت یک زمان جایگزین پیشنهاد داده است.',
    refType: 'calendar',
    refId: planId,
    actorId: profileId,
    dedupeKey: `plan_prop:${proposalId}`,
    now,
  });

  const propRow = queryOne(sql.exec('SELECT * FROM plan_time_proposals WHERE id = ?', proposalId));
  return {
    ok: true,
    plan: getCalendarPlanById(sql, planId)!,
    proposal: mapProposalRow(propRow),
  };
}

export function respondToTimeProposal(
  sql: any,
  proposalId: string,
  profileId: 1 | 2,
  decisionRaw: unknown,
  now: number = Date.now()
): { ok: true; plan: CalendarPlanDTO; proposal: PlanTimeProposalDTO } | { ok: false; status: number; error: string } {
  const decision = decisionRaw === 'reject' ? 'decline' : decisionRaw;
  if (decision !== 'accept' && decision !== 'decline') {
    return { ok: false, status: 400, error: 'invalid_decision' };
  }

  const prop = queryOne(sql.exec('SELECT * FROM plan_time_proposals WHERE id = ?', proposalId));
  if (!prop) {
    return { ok: false, status: 404, error: 'proposal_not_found' };
  }

  if (Number(prop.proposed_by) === profileId) {
    return { ok: false, status: 403, error: 'cannot_respond_own_proposal' };
  }

  if (prop.status !== 'pending') {
    return { ok: false, status: 409, error: 'proposal_already_resolved' };
  }

  const planId = String(prop.plan_id);
  const plan = queryOne(sql.exec('SELECT id, title FROM plans WHERE id = ?', planId));
  if (!plan) {
    return { ok: false, status: 404, error: 'plan_not_found' };
  }

  const nextStatus: ProposalStatus = decision === 'accept' ? 'accepted' : 'declined';
  sql.exec(
    `UPDATE plan_time_proposals
     SET status = ?, responded_by = ?, responded_at = ?
     WHERE id = ?`,
    nextStatus,
    profileId,
    now,
    proposalId
  );

  if (decision === 'accept') {
    sql.exec('UPDATE plans SET starts_at = ? WHERE id = ?', Number(prop.proposed_starts_at), planId);
    // Close any older pending proposals on the same plan
    sql.exec(
      `UPDATE plan_time_proposals
       SET status = 'declined', responded_by = ?, responded_at = ?
       WHERE plan_id = ? AND id != ? AND status = 'pending'`,
      profileId,
      now,
      planId,
      proposalId
    );
    // Both partner and proposer confirm the agreed new time
    for (const pid of [1, 2] as const) {
      sql.exec(
        `INSERT INTO plan_rsvps (plan_id, profile_id, status, note, updated_at)
         VALUES (?, ?, 'accept', NULL, ?)
         ON CONFLICT(plan_id, profile_id) DO UPDATE SET status = 'accept', updated_at = excluded.updated_at`,
        planId,
        pid,
        now
      );
    }
  }

  const proposerId: 1 | 2 = Number(prop.proposed_by) === 2 ? 2 : 1;
  createNotification(sql, {
    profileId: proposerId,
    type: 'plan_time_proposal',
    title:
      decision === 'accept'
        ? `ساعت پیشنهادی «${String(plan.title)}» تایید شد`
        : `ساعت پیشنهادی «${String(plan.title)}» رد شد`,
    body: decision === 'accept' ? 'تغییر زمان در تقویم دونفره ثبت شد.' : 'می‌توانید زمان دیگری پیشنهاد دهید.',
    refType: 'calendar',
    refId: planId,
    actorId: profileId,
    dedupeKey: `plan_prop_res:${proposalId}`,
    now,
  });

  const updatedProp = queryOne(sql.exec('SELECT * FROM plan_time_proposals WHERE id = ?', proposalId));
  return {
    ok: true,
    plan: getCalendarPlanById(sql, planId)!,
    proposal: mapProposalRow(updatedProp),
  };
}

export async function handleCalendarRequest(
  request: Request,
  url: URL,
  sql: any,
  profileId: 1 | 2 | null,
  limiter: HttpRateLimiter
): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/calendar')) return null;

  if (profileId !== 1 && profileId !== 2) {
    return jsonRes({ error: 'profile_required' }, 403);
  }

  // GET /api/calendar
  if (url.pathname === '/api/calendar' && request.method === 'GET') {
    const calRaw = url.searchParams.get('calendar') || 'jalali';
    const calendar: CalendarSystem = calRaw === 'gregorian' ? 'gregorian' : 'jalali';
    const tzRaw = url.searchParams.get('tz') || (calendar === 'jalali' ? 'Asia/Tehran' : 'UTC');
    const tz = isValidTimeZone(tzRaw) ? tzRaw : 'UTC';

    const startRaw = url.searchParams.get('startMs');
    const endRaw = url.searchParams.get('endMs');

    let startMs: number;
    let endMs: number;

    if (startRaw && endRaw) {
      startMs = Number(startRaw);
      endMs = Number(endRaw);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        return jsonRes({ error: 'invalid_range' }, 400);
      }
      if (endMs - startMs > 400 * 86_400_000) {
        return jsonRes({ error: 'range_too_large' }, 400);
      }
    } else {
      const now = Date.now();
      const nowYMD = getZonedYMD(now, calendar, tz);
      const year = Number(url.searchParams.get('year') || nowYMD.year);
      const month = Number(url.searchParams.get('month') || nowYMD.month);
      if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
        return jsonRes({ error: 'invalid_month' }, 400);
      }
      const mLen = calendar === 'jalali' ? jalaliMonthLength(year, month) : gregorianMonthLength(year, month);
      startMs = zonedCalendarToUtcMs(year, month, 1, 0, 0, calendar, tz);
      endMs = zonedCalendarToUtcMs(year, month, mLen, 23, 59, calendar, tz) + 59_999;
    }

    const data = queryCalendarData(sql, { startMs, endMs, calendar, tz });
    return jsonRes(data, 200);
  }

  // POST /api/calendar/plans
  if (url.pathname === '/api/calendar/plans' && request.method === 'POST') {
    if (!limiter.allow(`cal_create:${profileId}`, 20, 10_000)) {
      return jsonRes({ error: 'rate_limited' }, 429);
    }
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object') return jsonRes({ error: 'invalid_json' }, 400);
    const res = createCalendarPlan(sql, profileId, body);
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes({ ok: true, plan: res.plan }, 201);
  }

  // PATCH & DELETE /api/calendar/plans/:id
  const planMatch = url.pathname.match(/^\/api\/calendar\/plans\/([^/]+)$/);
  if (planMatch) {
    const planId = decodeURIComponent(planMatch[1]);
    if (request.method === 'PATCH') {
      const body = (await request.json().catch(() => null)) as any;
      if (!body || typeof body !== 'object') return jsonRes({ error: 'invalid_json' }, 400);
      const res = updateCalendarPlan(sql, planId, body);
      if (!res.ok) return jsonRes({ error: res.error }, res.status);
      return jsonRes({ ok: true, plan: res.plan }, 200);
    }
    if (request.method === 'DELETE') {
      const res = deleteCalendarPlan(sql, planId);
      if (!res.ok) return jsonRes({ error: res.error }, res.status);
      return jsonRes({ ok: true }, 200);
    }
  }

  // POST /api/calendar/plans/:id/rsvp
  const rsvpMatch = url.pathname.match(/^\/api\/calendar\/plans\/([^/]+)\/rsvp$/);
  if (rsvpMatch && request.method === 'POST') {
    const planId = decodeURIComponent(rsvpMatch[1]);
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object') return jsonRes({ error: 'invalid_json' }, 400);
    const res = setPlanRsvp(sql, planId, profileId, body);
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes({ ok: true, plan: res.plan }, 200);
  }

  // POST /api/calendar/plans/:id/propose-time
  const proposeMatch = url.pathname.match(/^\/api\/calendar\/plans\/([^/]+)\/propose-time$/);
  if (proposeMatch && request.method === 'POST') {
    const planId = decodeURIComponent(proposeMatch[1]);
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object') return jsonRes({ error: 'invalid_json' }, 400);
    const res = proposePlanTime(sql, planId, profileId, body);
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes({ ok: true, plan: res.plan, proposal: res.proposal }, 201);
  }

  // POST /api/calendar/proposals/:proposalId/respond
  const propRespondMatch = url.pathname.match(/^\/api\/calendar\/proposals\/([^/]+)\/respond$/);
  if (propRespondMatch && request.method === 'POST') {
    const proposalId = decodeURIComponent(propRespondMatch[1]);
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object') return jsonRes({ error: 'invalid_json' }, 400);
    const res = respondToTimeProposal(sql, proposalId, profileId, body.decision);
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes({ ok: true, plan: res.plan, proposal: res.proposal }, 200);
  }

  return jsonRes({ error: 'not_found' }, 404);
}
