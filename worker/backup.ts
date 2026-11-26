/**
 * Transactional, version-validated Room Backup Export & Import for ReyLa.
 */

import { CURRENT_SCHEMA_VERSION, queryOne } from './db';
import { normalizeReminderMinutes } from './scheduled';

const VALID_PLAYLIST_KINDS = new Set(['playlist', 'series']);
const VALID_ITEM_KINDS = new Set(['url', 'youtube', 'file']);
const VALID_MEDIA_KINDS = new Set(['url', 'youtube', 'file', 'stream', 'screen']);
const VALID_PITCH_STATUSES = new Set(['pending', 'accepted', 'snoozed', 'declined']);
const VALID_RSVP_STATUSES = new Set(['accept', 'maybe', 'decline']);
const VALID_PROPOSAL_STATUSES = new Set(['pending', 'accepted', 'declined']);
const VALID_NOTIFICATION_TYPES = new Set([
  'lounge_message',
  'pitch_created',
  'pitch_accepted',
  'pitch_match',
  'moment_created',
  'plan_rsvp',
  'plan_time_proposal',
  'plan_upcoming',
  'nudge',
]);
const PROTECTED_META_KEYS = new Set(['session_epoch', 'schema_version', 'active_watch_session']);

function isSecretOrProtectedMetaKey(key: string): boolean {
  if (PROTECTED_META_KEYS.has(key)) return true;
  if (/^(vapid_|tmdb_|site_password|turn_)/i.test(key)) return true;
  if (/(secret|private_key|pin_hash|token)/i.test(key)) return true;
  return false;
}

export class BackupValidationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'BackupValidationError';
    this.code = code;
  }
}

export interface StorageTransactionRunner {
  transactionSync?: <T>(fn: () => T) => T;
}

export interface BackupImportStats {
  meta: number;
  profiles: number;
  playlists: number;
  items: number;
  history: number;
  plans: number;
  itemSubs: number;
  loungeMessages: number;
  loungeReadState: number;
  moments: number;
  pitches: number;
  pitchVotes: number;
  planRsvps: number;
  planTimeProposals: number;
  blindReviews: number;
  notifications: number;
}

export interface RoomBackupPayload {
  version: number;
  schemaVersion: number;
  exportedAt: number;
  meta: Array<{ k: string; v: string | null }>;
  profiles: any[];
  playlists: any[];
  items: any[];
  history: any[];
  plans: any[];
  itemSubs?: any[];
  loungeMessages?: any[];
  loungeReadState?: any[];
  moments?: any[];
  pitches?: any[];
  pitchVotes?: any[];
  planRsvps?: any[];
  planTimeProposals?: any[];
  blindReviews?: any[];
  notifications?: any[];
}

function encodeBlobBase64(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val;
  if (val instanceof ArrayBuffer || ArrayBuffer.isView(val)) {
    const bytes = val instanceof ArrayBuffer ? new Uint8Array(val) : new Uint8Array(val.buffer, val.byteOffset, val.byteLength);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }
  return null;
}

function decodeBlobBase64(val: unknown): Uint8Array | null {
  if (typeof val !== 'string' || val.length === 0) return null;
  try {
    const binary = atob(val);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function isPlainObject(v: unknown): v is Record<string, any> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function normalizePid(val: unknown, fallback: 1 | 2 = 1): 1 | 2 {
  const n = Number(val);
  return n === 2 ? 2 : n === 1 ? 1 : fallback;
}

function toFiniteOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function runAtomicTransaction<T>(sql: any, storage: StorageTransactionRunner | undefined, fn: () => T): T {
  if (storage && typeof storage.transactionSync === 'function') {
    return storage.transactionSync(fn);
  }

  // Fallback for standard SQLite drivers (e.g., node:sqlite in tests)
  let started = false;
  try {
    sql.exec('BEGIN IMMEDIATE');
    started = true;
    const result = fn();
    sql.exec('COMMIT');
    return result;
  } catch (err) {
    if (started) {
      try {
        sql.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
    }
    throw err;
  }
}

export function exportRoomData(sql: any): RoomBackupPayload {
  const itemSubsRows = sql.exec('SELECT item_id, name, data, added_by FROM item_subs').toArray();
  const rawProfiles = sql.exec('SELECT * FROM profiles ORDER BY id ASC').toArray();
  const safeProfiles = rawProfiles.map((p: any) => ({
    id: Number(p.id),
    name: p.name,
    emoji: p.emoji,
    color: p.color,
    prefs_json: p.prefs_json ?? '{}',
    created_at: p.created_at,
    bio: p.bio ?? null,
    mood_key: p.mood_key ?? null,
    mood_text: p.mood_text ?? null,
    ready_to_watch: p.ready_to_watch ? 1 : 0,
    status_text: p.status_text ?? null,
    favorite_theme: p.favorite_theme ?? null,
  }));
  return {
    version: 5,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: Date.now(),
    meta: sql
      .exec('SELECT k, v FROM meta')
      .toArray()
      .filter((m: any) => !isSecretOrProtectedMetaKey(String(m.k))),
    profiles: safeProfiles,
    playlists: sql.exec('SELECT * FROM playlists ORDER BY sort_key ASC').toArray(),
    items: sql.exec('SELECT * FROM items ORDER BY playlist_id ASC, sort_key ASC').toArray(),
    history: sql.exec('SELECT * FROM history ORDER BY id ASC').toArray(),
    plans: sql.exec('SELECT * FROM plans ORDER BY starts_at ASC').toArray(),
    itemSubs: itemSubsRows.map((s: any) => ({
      item_id: String(s.item_id),
      name: String(s.name),
      data_b64: encodeBlobBase64(s.data),
      added_by: Number(s.added_by),
    })),
    loungeMessages: sql.exec('SELECT * FROM lounge_messages ORDER BY created_at ASC, id ASC').toArray(),
    loungeReadState: sql.exec('SELECT * FROM lounge_read_state ORDER BY profile_id ASC').toArray(),
    moments: sql.exec('SELECT * FROM moments ORDER BY created_at ASC, id ASC').toArray(),
    pitches: sql.exec('SELECT * FROM pitches ORDER BY created_at ASC, id ASC').toArray(),
    pitchVotes: sql.exec('SELECT * FROM pitch_votes ORDER BY pitch_id ASC, profile_id ASC').toArray(),
    planRsvps: sql.exec('SELECT * FROM plan_rsvps ORDER BY plan_id ASC, profile_id ASC').toArray(),
    planTimeProposals: sql.exec('SELECT * FROM plan_time_proposals ORDER BY created_at ASC, id ASC').toArray(),
    blindReviews: sql.exec('SELECT * FROM blind_reviews ORDER BY history_id ASC, profile_id ASC').toArray(),
    notifications: sql.exec('SELECT * FROM notifications ORDER BY created_at ASC, id ASC').toArray(),
  };
}

export function validateBackupPayload(sql: any, data: unknown): void {
  if (!isPlainObject(data)) {
    throw new BackupValidationError('invalid_format', 'ساختار فایل پشتیبان باید یک آبجکت JSON معتبر باشد.');
  }

  if (data.version !== undefined) {
    if (typeof data.version !== 'number' || !Number.isInteger(data.version) || data.version < 1 || data.version > 5) {
      throw new BackupValidationError('unsupported_version', `نسخه پشتیبان (${String(data.version)}) پشتیبانی نمی‌شود.`);
    }
  }

  const sectionKeys = [
    'meta',
    'profiles',
    'playlists',
    'items',
    'history',
    'plans',
    'itemSubs',
    'loungeMessages',
    'loungeReadState',
    'moments',
    'pitches',
    'pitchVotes',
    'planRsvps',
    'planTimeProposals',
    'blindReviews',
    'notifications',
  ] as const;
  let presentSections = 0;

  for (const key of sectionKeys) {
    if (data[key] !== undefined) {
      if (!Array.isArray(data[key])) {
        throw new BackupValidationError('invalid_section', `بخش ${key} در فایل پشتیبان باید آرایه باشد.`);
      }
      if (key !== 'itemSubs') presentSections++;
    }
  }

  if (presentSections === 0) {
    throw new BackupValidationError('empty_backup', 'فایل پشتیبان فاقد داده‌های معتبر است.');
  }

  // Validate meta
  if (Array.isArray(data.meta)) {
    for (let i = 0; i < data.meta.length; i++) {
      const m = data.meta[i];
      if (!isPlainObject(m) || typeof m.k !== 'string' || !m.k.trim()) {
        throw new BackupValidationError('invalid_meta', `رکورد meta در ردیف ${i} نامعتبر است.`);
      }
      if (m.k === 'settings_json' && typeof m.v === 'string' && m.v.trim()) {
        try {
          const parsed = JSON.parse(m.v);
          if (!isPlainObject(parsed)) throw new Error('settings_json not object');
        } catch {
          throw new BackupValidationError('invalid_settings_json', 'تنظیمات settings_json در فایل پشتیبان خراب است.');
        }
      }
    }
  }

  // Validate profiles
  if (Array.isArray(data.profiles)) {
    for (let i = 0; i < data.profiles.length; i++) {
      const p = data.profiles[i];
      if (!isPlainObject(p) || (p.id !== 1 && p.id !== 2)) {
        throw new BackupValidationError('invalid_profile', `پروفایل در ردیف ${i} باید دارای شناسه ۱ یا ۲ باشد.`);
      }
      if (typeof p.name !== 'string' || !p.name.trim()) {
        throw new BackupValidationError('invalid_profile', `نام پروفایل در ردیف ${i} نامعتبر است.`);
      }
    }
  }

  // Track playlists available after import (existing + incoming) for dependency checks
  const knownPlaylistIds = new Set<string>(
    sql
      .exec('SELECT id FROM playlists')
      .toArray()
      .map((r: any) => String(r.id))
  );

  if (Array.isArray(data.playlists)) {
    for (let i = 0; i < data.playlists.length; i++) {
      const pl = data.playlists[i];
      if (!isPlainObject(pl) || typeof pl.id !== 'string' || !pl.id.trim()) {
        throw new BackupValidationError('invalid_playlist', `شناسه لیست پخش در ردیف ${i} نامعتبر است.`);
      }
      if (typeof pl.name !== 'string' || !pl.name.trim()) {
        throw new BackupValidationError('invalid_playlist', `نام لیست پخش در ردیف ${i} نامعتبر است.`);
      }
      if (pl.kind !== undefined && !VALID_PLAYLIST_KINDS.has(String(pl.kind))) {
        throw new BackupValidationError('invalid_playlist', `نوع لیست پخش (${String(pl.kind)}) نامعتبر است.`);
      }
      knownPlaylistIds.add(pl.id);
    }
  }

  // Validate items & playlist foreign references
  const knownItemIds = new Set<string>(
    sql
      .exec('SELECT id FROM items')
      .toArray()
      .map((r: any) => String(r.id))
  );

  if (Array.isArray(data.items)) {
    for (let i = 0; i < data.items.length; i++) {
      const it = data.items[i];
      if (!isPlainObject(it) || typeof it.id !== 'string' || !it.id.trim()) {
        throw new BackupValidationError('invalid_item', `شناسه آیتم در ردیف ${i} نامعتبر است.`);
      }
      if (typeof it.playlist_id !== 'string' || !knownPlaylistIds.has(it.playlist_id)) {
        throw new BackupValidationError(
          'missing_playlist_ref',
          `آیتم «${String(it.title || it.id)}» به لیست پخشی ارجاع می‌دهد که وجود ندارد.`
        );
      }
      if (typeof it.title !== 'string' || !it.title.trim()) {
        throw new BackupValidationError('invalid_item', `عنوان آیتم در ردیف ${i} نامعتبر است.`);
      }
      if (!VALID_ITEM_KINDS.has(String(it.kind))) {
        throw new BackupValidationError('invalid_item', `نوع آیتم (${String(it.kind)}) نامعتبر است.`);
      }
      knownItemIds.add(it.id);
    }
  }

  // Validate history rows
  if (Array.isArray(data.history)) {
    for (let i = 0; i < data.history.length; i++) {
      const h = data.history[i];
      if (!isPlainObject(h)) {
        throw new BackupValidationError('invalid_history', `رکورد تاریخچه در ردیف ${i} نامعتبر است.`);
      }
      if (!VALID_MEDIA_KINDS.has(String(h.kind))) {
        throw new BackupValidationError('invalid_history', `نوع رسانه تاریخچه (${String(h.kind)}) نامعتبر است.`);
      }
      if (typeof h.title !== 'string' || !h.title.trim()) {
        throw new BackupValidationError('invalid_history', `عنوان تاریخچه در ردیف ${i} نامعتبر است.`);
      }
      const startedAt = Number(h.started_at ?? h.startedAt);
      if (!Number.isFinite(startedAt) || startedAt < 0) {
        throw new BackupValidationError('invalid_history', `زمان شروع تاریخچه در ردیف ${i} نامعتبر است.`);
      }
    }
  }

  // Validate plans rows and track known plan IDs
  const knownPlanIds = new Set<string>(
    sql
      .exec('SELECT id FROM plans')
      .toArray()
      .map((r: any) => String(r.id))
  );

  if (Array.isArray(data.plans)) {
    for (let i = 0; i < data.plans.length; i++) {
      const pl = data.plans[i];
      if (!isPlainObject(pl) || typeof pl.id !== 'string' || !pl.id.trim()) {
        throw new BackupValidationError('invalid_plan', `شناسه قرار در ردیف ${i} نامعتبر است.`);
      }
      if (typeof pl.title !== 'string' || !pl.title.trim()) {
        throw new BackupValidationError('invalid_plan', `عنوان قرار در ردیف ${i} نامعتبر است.`);
      }
      const startsAt = Number(pl.starts_at ?? pl.startsAt);
      if (!Number.isFinite(startsAt) || startsAt < 0) {
        throw new BackupValidationError('invalid_plan', `زمان قرار در ردیف ${i} نامعتبر است.`);
      }
      knownPlanIds.add(pl.id);
    }
  }

  // Validate itemSubs if present
  if (Array.isArray(data.itemSubs)) {
    for (let i = 0; i < data.itemSubs.length; i++) {
      const s = data.itemSubs[i];
      if (!isPlainObject(s) || typeof s.item_id !== 'string' || typeof s.name !== 'string') {
        throw new BackupValidationError('invalid_sub', `زیرنویس در ردیف ${i} نامعتبر است.`);
      }
      if (!knownItemIds.has(s.item_id)) {
        throw new BackupValidationError('missing_item_ref', `زیرنویس به آیتم ناموجود (${s.item_id}) ارجاع می‌دهد.`);
      }
    }
  }

  // Validate Phase 3: loungeMessages
  if (Array.isArray(data.loungeMessages)) {
    for (let i = 0; i < data.loungeMessages.length; i++) {
      const m = data.loungeMessages[i];
      if (!isPlainObject(m) || typeof m.id !== 'string' || !m.id.trim()) {
        throw new BackupValidationError('invalid_lounge_message', `شناسه پیام لانژ در ردیف ${i} نامعتبر است.`);
      }
      const sid = Number(m.sender_id ?? m.senderId);
      if (sid !== 1 && sid !== 2) {
        throw new BackupValidationError('invalid_lounge_message', `فرستنده پیام لانژ در ردیف ${i} باید ۱ یا ۲ باشد.`);
      }
      if (typeof m.body !== 'string') {
        throw new BackupValidationError('invalid_lounge_message', `متن پیام لانژ در ردیف ${i} نامعتبر است.`);
      }
      const createdAt = Number(m.created_at ?? m.createdAt);
      if (!Number.isFinite(createdAt) || createdAt < 0) {
        throw new BackupValidationError('invalid_lounge_message', `زمان پیام لانژ در ردیف ${i} نامعتبر است.`);
      }
    }
  }

  // Validate Phase 3: loungeReadState
  if (Array.isArray(data.loungeReadState)) {
    for (let i = 0; i < data.loungeReadState.length; i++) {
      const rs = data.loungeReadState[i];
      const pid = Number(rs?.profile_id ?? rs?.profileId);
      if (!isPlainObject(rs) || (pid !== 1 && pid !== 2)) {
        throw new BackupValidationError('invalid_lounge_read_state', `وضعیت خواندن لانژ در ردیف ${i} نامعتبر است.`);
      }
      const lastReadAt = Number(rs.last_read_at ?? rs.lastReadAt ?? 0);
      if (!Number.isFinite(lastReadAt) || lastReadAt < 0) {
        throw new BackupValidationError('invalid_lounge_read_state', `زمان خواندن لانژ در ردیف ${i} نامعتبر است.`);
      }
    }
  }

  // Validate Phase 3: moments
  if (Array.isArray(data.moments)) {
    for (let i = 0; i < data.moments.length; i++) {
      const mm = data.moments[i];
      if (!isPlainObject(mm) || typeof mm.id !== 'string' || !mm.id.trim()) {
        throw new BackupValidationError('invalid_moment', `شناسه لحظه در ردیف ${i} نامعتبر است.`);
      }
      if (typeof mm.title !== 'string' || !mm.title.trim()) {
        throw new BackupValidationError('invalid_moment', `عنوان لحظه در ردیف ${i} نامعتبر است.`);
      }
      if (typeof mm.note !== 'string') {
        throw new BackupValidationError('invalid_moment', `یادداشت لحظه در ردیف ${i} نامعتبر است.`);
      }
      const tc = Number(mm.timecode_sec ?? mm.timecodeSec ?? 0);
      if (!Number.isFinite(tc) || tc < 0) {
        throw new BackupValidationError('invalid_moment', `تایم‌کد لحظه در ردیف ${i} نامعتبر است.`);
      }
      const creator = Number(mm.created_by ?? mm.createdBy ?? 1);
      if (creator !== 1 && creator !== 2) {
        throw new BackupValidationError('invalid_moment', `ثبت‌کننده لحظه در ردیف ${i} نامعتبر است.`);
      }
    }
  }

  // Validate Phase 3: pitches & pitchVotes
  const knownPitchIds = new Set<string>(
    sql
      .exec('SELECT id FROM pitches')
      .toArray()
      .map((r: any) => String(r.id))
  );

  if (Array.isArray(data.pitches)) {
    for (let i = 0; i < data.pitches.length; i++) {
      const p = data.pitches[i];
      if (!isPlainObject(p) || typeof p.id !== 'string' || !p.id.trim()) {
        throw new BackupValidationError('invalid_pitch', `شناسه پیشنهاد فیلم در ردیف ${i} نامعتبر است.`);
      }
      if (typeof p.title !== 'string' || !p.title.trim()) {
        throw new BackupValidationError('invalid_pitch', `عنوان پیشنهاد فیلم در ردیف ${i} نامعتبر است.`);
      }
      const status = String(p.status ?? 'pending');
      if (!VALID_PITCH_STATUSES.has(status)) {
        throw new BackupValidationError('invalid_pitch', `وضعیت پیشنهاد فیلم (${status}) نامعتبر است.`);
      }
      const proposer = Number(p.proposed_by ?? p.proposedBy ?? 1);
      if (proposer !== 1 && proposer !== 2) {
        throw new BackupValidationError('invalid_pitch', `پیشنهاددهنده در ردیف ${i} نامعتبر است.`);
      }
      knownPitchIds.add(p.id);
    }
  }

  if (Array.isArray(data.pitchVotes)) {
    for (let i = 0; i < data.pitchVotes.length; i++) {
      const v = data.pitchVotes[i];
      if (!isPlainObject(v) || typeof v.pitch_id !== 'string' && typeof v.pitchId !== 'string') {
        throw new BackupValidationError('invalid_pitch_vote', `رأی پیشنهاد در ردیف ${i} نامعتبر است.`);
      }
      const pitchId = String(v.pitch_id ?? v.pitchId);
      if (!knownPitchIds.has(pitchId)) {
        throw new BackupValidationError('missing_pitch_ref', `رأی به پیشنهاد ناموجود (${pitchId}) ارجاع می‌دهد.`);
      }
      const pid = Number(v.profile_id ?? v.profileId);
      const vote = Number(v.vote);
      if ((pid !== 1 && pid !== 2) || (vote !== 1 && vote !== -1)) {
        throw new BackupValidationError('invalid_pitch_vote', `مقدار رأی پیشنهاد در ردیف ${i} نامعتبر است.`);
      }
    }
  }

  // Validate Phase 4: planRsvps
  if (Array.isArray(data.planRsvps)) {
    for (let i = 0; i < data.planRsvps.length; i++) {
      const r = data.planRsvps[i];
      const planId = r?.plan_id ?? r?.planId;
      if (!isPlainObject(r) || typeof planId !== 'string' || !knownPlanIds.has(planId)) {
        throw new BackupValidationError('missing_plan_ref', `وضعیت حضور به قرار ناموجود (${String(planId)}) ارجاع می‌دهد.`);
      }
      const pid = Number(r.profile_id ?? r.profileId);
      if (pid !== 1 && pid !== 2) {
        throw new BackupValidationError('invalid_plan_rsvp', `پروفایل وضعیت حضور در ردیف ${i} نامعتبر است.`);
      }
      if (!VALID_RSVP_STATUSES.has(String(r.status))) {
        throw new BackupValidationError('invalid_plan_rsvp', `وضعیت حضور (${String(r.status)}) نامعتبر است.`);
      }
    }
  }

  // Validate Phase 4: planTimeProposals
  if (Array.isArray(data.planTimeProposals)) {
    for (let i = 0; i < data.planTimeProposals.length; i++) {
      const pr = data.planTimeProposals[i];
      if (!isPlainObject(pr) || typeof pr.id !== 'string' || !pr.id.trim()) {
        throw new BackupValidationError('invalid_plan_proposal', `شناسه پیشنهاد زمان در ردیف ${i} نامعتبر است.`);
      }
      const planId = pr.plan_id ?? pr.planId;
      if (typeof planId !== 'string' || !knownPlanIds.has(planId)) {
        throw new BackupValidationError('missing_plan_ref', `پیشنهاد زمان به قرار ناموجود (${String(planId)}) ارجاع می‌دهد.`);
      }
      const proposedBy = Number(pr.proposed_by ?? pr.proposedBy);
      const proposedStartsAt = Number(pr.proposed_starts_at ?? pr.proposedStartsAt);
      if ((proposedBy !== 1 && proposedBy !== 2) || !Number.isFinite(proposedStartsAt) || proposedStartsAt < 0) {
        throw new BackupValidationError('invalid_plan_proposal', `اطلاعات پیشنهاد زمان در ردیف ${i} نامعتبر است.`);
      }
      const status = String(pr.status ?? 'pending');
      if (!VALID_PROPOSAL_STATUSES.has(status)) {
        throw new BackupValidationError('invalid_plan_proposal', `وضعیت پیشنهاد زمان (${status}) نامعتبر است.`);
      }
    }
  }

  // Validate Phase 4: blindReviews
  if (Array.isArray(data.blindReviews)) {
    const knownHistoryIds = new Set<number>(
      sql
        .exec('SELECT id FROM history')
        .toArray()
        .map((r: any) => Number(r.id))
    );
    if (Array.isArray(data.history)) {
      for (const h of data.history) {
        const hid = toFiniteOrNull(h?.id);
        if (hid !== null && Number.isInteger(hid) && hid > 0) knownHistoryIds.add(hid);
      }
    }
    for (let i = 0; i < data.blindReviews.length; i++) {
      const br = data.blindReviews[i];
      if (!isPlainObject(br) || typeof br.id !== 'string' || !br.id.trim()) {
        throw new BackupValidationError('invalid_blind_review', `شناسه نقد مخفی در ردیف ${i} نامعتبر است.`);
      }
      const histId = Number(br.history_id ?? br.historyId);
      if (!Number.isInteger(histId) || histId <= 0 || !knownHistoryIds.has(histId)) {
        throw new BackupValidationError('missing_history_ref', `نقد مخفی به تاریخچه ناموجود (${String(br.history_id)}) ارجاع می‌دهد.`);
      }
      const pid = Number(br.profile_id ?? br.profileId);
      if (pid !== 1 && pid !== 2) {
        throw new BackupValidationError('invalid_blind_review', `پروفایل نقد مخفی در ردیف ${i} نامعتبر است.`);
      }
      for (const col of ['rating_story', 'rating_ending', 'rating_emotion', 'ratingStory', 'ratingEnding', 'ratingEmotion']) {
        if (br[col] !== undefined && br[col] !== null) {
          const val = Number(br[col]);
          if (!Number.isInteger(val) || val < 1 || val > 5) {
            throw new BackupValidationError('invalid_blind_review', `امتیاز نقد مخفی در ردیف ${i} باید بین ۱ تا ۵ باشد.`);
          }
        }
      }
    }
  }

  // Validate Phase 4: notifications
  if (Array.isArray(data.notifications)) {
    for (let i = 0; i < data.notifications.length; i++) {
      const n = data.notifications[i];
      if (!isPlainObject(n) || typeof n.id !== 'string' || !n.id.trim()) {
        throw new BackupValidationError('invalid_notification', `شناسه اعلان در ردیف ${i} نامعتبر است.`);
      }
      const pid = Number(n.profile_id ?? n.profileId);
      if (pid !== 1 && pid !== 2) {
        throw new BackupValidationError('invalid_notification', `پروفایل اعلان در ردیف ${i} نامعتبر است.`);
      }
      if (!VALID_NOTIFICATION_TYPES.has(String(n.type))) {
        throw new BackupValidationError('invalid_notification', `نوع اعلان (${String(n.type)}) نامعتبر است.`);
      }
      if (typeof n.title !== 'string' || !n.title.trim()) {
        throw new BackupValidationError('invalid_notification', `عنوان اعلان در ردیف ${i} نامعتبر است.`);
      }
    }
  }
}

export function importRoomData(
  sql: any,
  data: unknown,
  storage?: StorageTransactionRunner
): BackupImportStats {
  validateBackupPayload(sql, data);
  const payload = data as Record<string, any>;

  const stats: BackupImportStats = {
    meta: 0,
    profiles: 0,
    playlists: 0,
    items: 0,
    history: 0,
    plans: 0,
    itemSubs: 0,
    loungeMessages: 0,
    loungeReadState: 0,
    moments: 0,
    pitches: 0,
    pitchVotes: 0,
    planRsvps: 0,
    planTimeProposals: 0,
    blindReviews: 0,
    notifications: 0,
  };

  runAtomicTransaction(sql, storage, () => {
    const historyIdMap = new Map<number, number>();
    // 1. Meta
    if (Array.isArray(payload.meta)) {
      for (const m of payload.meta) {
        const k = String(m.k).trim();
        if (isSecretOrProtectedMetaKey(k)) continue;
        const v = m.v === null || m.v === undefined ? null : String(m.v);
        sql.exec('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, v);
        stats.meta++;
      }
    }

    // 2. Profiles (preserves extended profile bio/mood/theme; ignores any device-bound blobs)
    if (Array.isArray(payload.profiles)) {
      for (const p of payload.profiles) {
        const bioRaw = p.bio;
        const moodKeyRaw = p.mood_key ?? p.moodKey;
        const moodTextRaw = p.mood_text ?? p.moodText;
        const readyRaw = p.ready_to_watch ?? p.readyToWatch;
        const statusTextRaw = p.status_text ?? p.statusText;
        const favThemeRaw = p.favorite_theme ?? p.favoriteTheme;

        sql.exec(
          `INSERT INTO profiles (
             id, name, emoji, color, prefs_json, created_at, bio, mood_key, mood_text, ready_to_watch, status_text, favorite_theme
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             emoji = excluded.emoji,
             color = excluded.color,
             prefs_json = excluded.prefs_json,
             bio = COALESCE(excluded.bio, profiles.bio),
             mood_key = COALESCE(excluded.mood_key, profiles.mood_key),
             mood_text = COALESCE(excluded.mood_text, profiles.mood_text),
             ready_to_watch = excluded.ready_to_watch,
             status_text = COALESCE(excluded.status_text, profiles.status_text),
             favorite_theme = COALESCE(excluded.favorite_theme, profiles.favorite_theme)`,
          p.id,
          String(p.name).trim().slice(0, 24),
          typeof p.emoji === 'string' && p.emoji ? p.emoji : p.id === 2 ? '🌸' : '🎬',
          typeof p.color === 'string' && p.color ? p.color : p.id === 2 ? '#FF5C7A' : '#38BDF8',
          typeof p.prefs_json === 'string' ? p.prefs_json : '{}',
          toFiniteOrNull(p.created_at) ?? Date.now(),
          typeof bioRaw === 'string' ? bioRaw.slice(0, 200) : null,
          typeof moodKeyRaw === 'string' ? moodKeyRaw.slice(0, 32) : null,
          typeof moodTextRaw === 'string' ? moodTextRaw.slice(0, 60) : null,
          readyRaw ? 1 : 0,
          typeof statusTextRaw === 'string' ? statusTextRaw.slice(0, 80) : null,
          typeof favThemeRaw === 'string' ? favThemeRaw.slice(0, 40) : null
        );
        stats.profiles++;
      }
    }

    // 3. Playlists (parent table before items)
    if (Array.isArray(payload.playlists)) {
      for (let i = 0; i < payload.playlists.length; i++) {
        const pl = payload.playlists[i];
        sql.exec(
          `INSERT INTO playlists (id, name, emoji, kind, sort_key, created_by, created_at, rev)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             emoji = excluded.emoji,
             kind = excluded.kind,
             sort_key = excluded.sort_key,
             rev = excluded.rev`,
          pl.id,
          String(pl.name).trim().slice(0, 50),
          typeof pl.emoji === 'string' && pl.emoji ? pl.emoji : '🎬',
          pl.kind === 'series' ? 'series' : 'playlist',
          toFiniteOrNull(pl.sort_key) ?? (i + 1) * 1000.0,
          normalizePid(pl.created_by, 1),
          toFiniteOrNull(pl.created_at) ?? Date.now(),
          Math.max(1, Math.round(toFiniteOrNull(pl.rev) ?? 1))
        );
        stats.playlists++;
      }
    }

    // 4. Items (depends on playlists)
    if (Array.isArray(payload.items)) {
      for (let i = 0; i < payload.items.length; i++) {
        const it = payload.items[i];
        sql.exec(
          `INSERT INTO items (
            id, playlist_id, sort_key, kind, url, yt_id, title, note, duration, season, episode, fp_json, added_by, added_at, watched_at, resume_pos, heart1, heart2
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            playlist_id = excluded.playlist_id,
            sort_key = excluded.sort_key,
            kind = excluded.kind,
            url = excluded.url,
            yt_id = excluded.yt_id,
            title = excluded.title,
            note = excluded.note,
            duration = excluded.duration,
            season = excluded.season,
            episode = excluded.episode,
            fp_json = excluded.fp_json,
            watched_at = excluded.watched_at,
            resume_pos = excluded.resume_pos,
            heart1 = excluded.heart1,
            heart2 = excluded.heart2`,
          it.id,
          it.playlist_id,
          toFiniteOrNull(it.sort_key) ?? (i + 1) * 1000.0,
          it.kind,
          it.url ? String(it.url) : null,
          it.yt_id ? String(it.yt_id) : null,
          String(it.title).trim().slice(0, 150),
          it.note ? String(it.note) : null,
          toFiniteOrNull(it.duration),
          toFiniteOrNull(it.season),
          toFiniteOrNull(it.episode),
          typeof it.fp_json === 'string' ? it.fp_json : it.fp ? JSON.stringify(it.fp) : null,
          normalizePid(it.added_by, 1),
          toFiniteOrNull(it.added_at) ?? Date.now(),
          toFiniteOrNull(it.watched_at),
          toFiniteOrNull(it.resume_pos) ?? 0,
          it.heart1 ? 1 : 0,
          it.heart2 ? 1 : 0
        );
        stats.items++;
      }
    }

    // 5. History (restores ratings, notes, watch progress; supports v1 & v2 idempotently)
    if (Array.isArray(payload.history)) {
      for (const h of payload.history) {
        const startedAt = Number(h.started_at ?? h.startedAt);
        const endedAt = toFiniteOrNull(h.ended_at ?? h.endedAt);
        const watchedSec = toFiniteOrNull(h.watched_sec ?? h.watchedSec) ?? 0;
        const lastPos = toFiniteOrNull(h.last_pos ?? h.lastPos) ?? 0;
        const duration = toFiniteOrNull(h.duration);
        const itemId = h.item_id ?? h.itemId ?? null;
        const fpJson = typeof h.fp_json === 'string' ? h.fp_json : h.fp ? JSON.stringify(h.fp) : null;
        const rating1 = toFiniteOrNull(h.rating1);
        const rating2 = toFiniteOrNull(h.rating2);
        const note1 = typeof h.note1 === 'string' ? h.note1 : null;
        const note2 = typeof h.note2 === 'string' ? h.note2 : null;
        const sessionKey = typeof h.session_key === 'string' && h.session_key.trim() ? h.session_key.trim() : null;

        let existingRow: { id: number } | null = null;
        if (sessionKey) {
          existingRow = queryOne(sql.exec('SELECT id FROM history WHERE session_key = ? LIMIT 1', sessionKey));
        } else {
          existingRow = queryOne(
            sql.exec(
              'SELECT id FROM history WHERE started_at = ? AND kind = ? AND title = ? LIMIT 1',
              startedAt,
              String(h.kind),
              String(h.title)
            )
          );
        }

        if (existingRow) {
          sql.exec(
            `UPDATE history SET
              item_id = COALESCE(?, item_id),
              url = COALESCE(?, url),
              fp_json = COALESCE(?, fp_json),
              ended_at = COALESCE(?, ended_at),
              watched_sec = MAX(watched_sec, ?),
              last_pos = ?,
              duration = COALESCE(?, duration),
              rating1 = COALESCE(?, rating1),
              rating2 = COALESCE(?, rating2),
              note1 = COALESCE(?, note1),
              note2 = COALESCE(?, note2),
              session_key = COALESCE(session_key, ?)
            WHERE id = ?`,
            itemId ? String(itemId) : null,
            h.url ? String(h.url) : null,
            fpJson,
            endedAt,
            watchedSec,
            lastPos,
            duration,
            rating1,
            rating2,
            note1,
            note2,
            sessionKey,
            existingRow.id
          );
          const reqId = toFiniteOrNull(h.id);
          if (reqId !== null) historyIdMap.set(reqId, existingRow.id);
        } else {
          const requestedId = toFiniteOrNull(h.id);
          const idTaken =
            requestedId !== null && Number.isInteger(requestedId) && requestedId > 0
              ? Boolean(queryOne(sql.exec('SELECT id FROM history WHERE id = ?', requestedId)))
              : true;

          if (!idTaken && requestedId !== null) {
            sql.exec(
              `INSERT INTO history (
                id, item_id, kind, title, url, fp_json, started_at, ended_at, watched_sec, last_pos, duration, rating1, rating2, note1, note2, session_key
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              requestedId,
              itemId ? String(itemId) : null,
              String(h.kind),
              String(h.title).trim().slice(0, 150),
              h.url ? String(h.url) : null,
              fpJson,
              startedAt,
              endedAt,
              watchedSec,
              lastPos,
              duration,
              rating1,
              rating2,
              note1,
              note2,
              sessionKey
            );
            historyIdMap.set(requestedId, requestedId);
          } else {
            const cur = sql.exec(
              `INSERT INTO history (
                item_id, kind, title, url, fp_json, started_at, ended_at, watched_sec, last_pos, duration, rating1, rating2, note1, note2, session_key
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              itemId ? String(itemId) : null,
              String(h.kind),
              String(h.title).trim().slice(0, 150),
              h.url ? String(h.url) : null,
              fpJson,
              startedAt,
              endedAt,
              watchedSec,
              lastPos,
              duration,
              rating1,
              rating2,
              note1,
              note2,
              sessionKey
            );
            const insertedId = Number(cur?.lastInsertRowid || queryOne(sql.exec('SELECT last_insert_rowid() AS id'))?.id || 0);
            if (requestedId !== null && insertedId > 0) {
              historyIdMap.set(requestedId, insertedId);
            }
          }
        }
        stats.history++;
      }
    }

    // 6. Plans (depends optionally on items)
    if (Array.isArray(payload.plans)) {
      for (const pl of payload.plans) {
        const reminderMinutes = normalizeReminderMinutes(pl.reminder_minutes ?? pl.reminderMinutes, 60);
        sql.exec(
          `INSERT INTO plans (id, title, starts_at, item_id, note, yearly, reminder_minutes, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             title = excluded.title,
             starts_at = excluded.starts_at,
             item_id = excluded.item_id,
             note = excluded.note,
             yearly = excluded.yearly,
             reminder_minutes = excluded.reminder_minutes,
             created_by = excluded.created_by`,
          pl.id,
          String(pl.title).trim().slice(0, 100),
          Number(pl.starts_at ?? pl.startsAt),
          pl.item_id ?? pl.itemId ?? null,
          pl.note ? String(pl.note) : null,
          pl.yearly ? 1 : 0,
          reminderMinutes,
          normalizePid(pl.created_by ?? pl.createdBy, 1)
        );
        stats.plans++;
      }
    }

    // 7. Item Subtitles (optional, depends on items)
    if (Array.isArray(payload.itemSubs)) {
      for (const s of payload.itemSubs) {
        sql.exec(
          `INSERT INTO item_subs (item_id, name, data, added_by)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(item_id) DO UPDATE SET
             name = excluded.name,
             data = excluded.data,
             added_by = excluded.added_by`,
          s.item_id,
          String(s.name),
          decodeBlobBase64(s.data_b64),
          normalizePid(s.added_by, 1)
        );
        stats.itemSubs++;
      }
    }

    // Track current item IDs for optional FK references in Phase 3 tables
    const existingItemIds = new Set<string>(
      sql
        .exec('SELECT id FROM items')
        .toArray()
        .map((r: any) => String(r.id))
    );

    // 8. Phase 3: Couple Lounge Messages (2-pass reply_to_id safety)
    if (Array.isArray(payload.loungeMessages)) {
      const sortedMsgs = [...payload.loungeMessages].sort(
        (a, b) => Number(a.created_at ?? a.createdAt ?? 0) - Number(b.created_at ?? b.createdAt ?? 0)
      );

      for (const m of sortedMsgs) {
        const createdAt = Number(m.created_at ?? m.createdAt ?? Date.now());
        const editedAt = toFiniteOrNull(m.edited_at ?? m.editedAt);
        const deletedAt = toFiniteOrNull(m.deleted_at ?? m.deletedAt);
        const updatedAt = toFiniteOrNull(m.updated_at ?? m.updatedAt) ?? deletedAt ?? editedAt ?? createdAt;
        const reactionsJson =
          typeof m.reactions_json === 'string'
            ? m.reactions_json
            : isPlainObject(m.reactions)
            ? JSON.stringify(m.reactions)
            : '{}';

        sql.exec(
          `INSERT INTO lounge_messages (
            id, sender_id, body, reply_to_id, is_spoiler, reactions_json, created_at, edited_at, deleted_at, updated_at
          ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            sender_id = excluded.sender_id,
            body = excluded.body,
            is_spoiler = excluded.is_spoiler,
            reactions_json = excluded.reactions_json,
            edited_at = excluded.edited_at,
            deleted_at = excluded.deleted_at,
            updated_at = excluded.updated_at`,
          String(m.id),
          normalizePid(m.sender_id ?? m.senderId, 1),
          deletedAt ? '' : String(m.body ?? ''),
          deletedAt ? 0 : m.is_spoiler ?? m.isSpoiler ? 1 : 0,
          deletedAt ? '{}' : reactionsJson,
          createdAt,
          editedAt,
          deletedAt,
          updatedAt
        );
        stats.loungeMessages++;
      }

      // Pass 2: link reply_to_id safely if target message exists
      const knownMsgIds = new Set<string>(
        sql
          .exec('SELECT id FROM lounge_messages')
          .toArray()
          .map((r: any) => String(r.id))
      );
      for (const m of sortedMsgs) {
        const replyId = m.reply_to_id ?? m.replyToId;
        if (typeof replyId === 'string' && knownMsgIds.has(replyId)) {
          sql.exec('UPDATE lounge_messages SET reply_to_id = ? WHERE id = ?', replyId, String(m.id));
        }
      }
    }

    // 9. Phase 3: Lounge Read State
    if (Array.isArray(payload.loungeReadState)) {
      for (const rs of payload.loungeReadState) {
        const pid = normalizePid(rs.profile_id ?? rs.profileId, 1);
        const lastMsgIdRaw = rs.last_read_message_id ?? rs.lastReadMessageId ?? null;
        let lastMsgId: string | null = null;
        if (typeof lastMsgIdRaw === 'string' && lastMsgIdRaw) {
          const exists = queryOne(sql.exec('SELECT id FROM lounge_messages WHERE id = ?', lastMsgIdRaw));
          if (exists) lastMsgId = String(exists.id);
        }
        const lastReadAt = Math.max(0, Math.floor(Number(rs.last_read_at ?? rs.lastReadAt ?? 0)));
        const updatedAt = Math.max(lastReadAt, Math.floor(Number(rs.updated_at ?? rs.updatedAt ?? lastReadAt)));
        sql.exec(
          `INSERT INTO lounge_read_state (profile_id, last_read_message_id, last_read_at, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(profile_id) DO UPDATE SET
             last_read_message_id = CASE
               WHEN excluded.last_read_at >= lounge_read_state.last_read_at THEN excluded.last_read_message_id
               ELSE lounge_read_state.last_read_message_id
             END,
             last_read_at = MAX(lounge_read_state.last_read_at, excluded.last_read_at),
             updated_at = MAX(lounge_read_state.updated_at, excluded.updated_at)`,
          pid,
          lastMsgId,
          lastReadAt,
          updatedAt
        );
        stats.loungeReadState++;
      }
    }

    // 10. Phase 3: Watch Moments
    if (Array.isArray(payload.moments)) {
      for (const mm of payload.moments) {
        const rawItemId = mm.item_id ?? mm.itemId;
        const itemId = typeof rawItemId === 'string' && existingItemIds.has(rawItemId) ? rawItemId : null;
        const createdAt = toFiniteOrNull(mm.created_at ?? mm.createdAt) ?? Date.now();
        const updatedAt = toFiniteOrNull(mm.updated_at ?? mm.updatedAt) ?? createdAt;

        sql.exec(
          `INSERT INTO moments (
            id, title, item_id, timecode_sec, note, mood_emoji, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            item_id = excluded.item_id,
            timecode_sec = excluded.timecode_sec,
            note = excluded.note,
            mood_emoji = excluded.mood_emoji,
            updated_at = excluded.updated_at`,
          String(mm.id),
          String(mm.title).trim().slice(0, 150),
          itemId,
          Math.max(0, Math.floor(Number(mm.timecode_sec ?? mm.timecodeSec ?? 0))),
          String(mm.note).slice(0, 500),
          typeof (mm.mood_emoji ?? mm.moodEmoji) === 'string' && (mm.mood_emoji ?? mm.moodEmoji)
            ? String(mm.mood_emoji ?? mm.moodEmoji)
            : '✨',
          normalizePid(mm.created_by ?? mm.createdBy, 1),
          createdAt,
          updatedAt
        );
        stats.moments++;
      }
    }

    // 11. Phase 3: Movie Pitches
    if (Array.isArray(payload.pitches)) {
      for (const p of payload.pitches) {
        const title = String(p.title).trim().slice(0, 150);
        const normalizedTitle =
          typeof p.normalized_title === 'string' && p.normalized_title.trim()
            ? p.normalized_title.trim().toLowerCase()
            : title.toLowerCase().replace(/\s+/g, ' ');
        const rawAddedId = p.added_item_id ?? p.addedItemId;
        const addedItemId = typeof rawAddedId === 'string' && existingItemIds.has(rawAddedId) ? rawAddedId : null;
        const status = VALID_PITCH_STATUSES.has(String(p.status ?? 'pending')) ? String(p.status ?? 'pending') : 'pending';
        const createdAt = toFiniteOrNull(p.created_at ?? p.createdAt) ?? Date.now();
        const resolvedAt = toFiniteOrNull(p.resolved_at ?? p.resolvedAt);

        sql.exec(
          `INSERT INTO pitches (
            id, title, normalized_title, url, kind, poster_url, note, proposed_by, status, created_at, resolved_at, added_item_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            normalized_title = excluded.normalized_title,
            url = excluded.url,
            kind = excluded.kind,
            poster_url = excluded.poster_url,
            note = excluded.note,
            status = excluded.status,
            resolved_at = excluded.resolved_at,
            added_item_id = excluded.added_item_id`,
          String(p.id),
          title,
          normalizedTitle,
          p.url ? String(p.url) : null,
          typeof p.kind === 'string' && p.kind ? p.kind : 'url',
          p.poster_url ?? p.posterUrl ? String(p.poster_url ?? p.posterUrl) : null,
          p.note ? String(p.note).slice(0, 500) : null,
          normalizePid(p.proposed_by ?? p.proposedBy, 1),
          status,
          createdAt,
          resolvedAt,
          addedItemId
        );
        stats.pitches++;
      }
    }

    // 12. Phase 3: Pitch Votes (depends on pitches)
    if (Array.isArray(payload.pitchVotes)) {
      for (const v of payload.pitchVotes) {
        const pitchId = String(v.pitch_id ?? v.pitchId);
        const pid = normalizePid(v.profile_id ?? v.profileId, 1);
        const vote = Number(v.vote) === -1 ? -1 : 1;
        const updatedAt = toFiniteOrNull(v.updated_at ?? v.updatedAt) ?? Date.now();
        sql.exec(
          `INSERT INTO pitch_votes (pitch_id, profile_id, vote, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(pitch_id, profile_id) DO UPDATE SET
             vote = excluded.vote,
             updated_at = excluded.updated_at`,
          pitchId,
          pid,
          vote,
          updatedAt
        );
        stats.pitchVotes++;
      }
    }

    // 13. Phase 4: Plan RSVPs (depends on plans)
    if (Array.isArray(payload.planRsvps)) {
      for (const r of payload.planRsvps) {
        const planId = String(r.plan_id ?? r.planId);
        const pid = normalizePid(r.profile_id ?? r.profileId, 1);
        const status = VALID_RSVP_STATUSES.has(String(r.status)) ? String(r.status) : 'maybe';
        const note = r.note ? String(r.note).slice(0, 300) : null;
        const updatedAt = toFiniteOrNull(r.updated_at ?? r.updatedAt) ?? Date.now();
        sql.exec(
          `INSERT INTO plan_rsvps (plan_id, profile_id, status, note, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(plan_id, profile_id) DO UPDATE SET
             status = excluded.status,
             note = excluded.note,
             updated_at = excluded.updated_at`,
          planId,
          pid,
          status,
          note,
          updatedAt
        );
        stats.planRsvps++;
      }
    }

    // 14. Phase 4: Plan Time Proposals (depends on plans)
    if (Array.isArray(payload.planTimeProposals)) {
      for (const pr of payload.planTimeProposals) {
        const planId = String(pr.plan_id ?? pr.planId);
        const proposedBy = normalizePid(pr.proposed_by ?? pr.proposedBy, 1);
        const proposedStartsAt = Number(pr.proposed_starts_at ?? pr.proposedStartsAt);
        const note = pr.note ? String(pr.note).slice(0, 300) : null;
        const status = VALID_PROPOSAL_STATUSES.has(String(pr.status ?? 'pending'))
          ? String(pr.status ?? 'pending')
          : 'pending';
        const respondedByRaw = pr.responded_by ?? pr.respondedBy;
        const respondedBy = respondedByRaw === 1 || respondedByRaw === 2 ? respondedByRaw : null;
        const respondedAt = toFiniteOrNull(pr.responded_at ?? pr.respondedAt);
        const createdAt = toFiniteOrNull(pr.created_at ?? pr.createdAt) ?? Date.now();
        sql.exec(
          `INSERT INTO plan_time_proposals (
             id, plan_id, proposed_by, proposed_starts_at, note, status, responded_by, responded_at, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             proposed_starts_at = excluded.proposed_starts_at,
             note = excluded.note,
             status = excluded.status,
             responded_by = excluded.responded_by,
             responded_at = excluded.responded_at`,
          String(pr.id),
          planId,
          proposedBy,
          proposedStartsAt,
          note,
          status,
          respondedBy,
          respondedAt,
          createdAt
        );
        stats.planTimeProposals++;
      }
    }

    // 15. Phase 4: Blind Reviews (depends on history; uses mapped historyId if shifted)
    if (Array.isArray(payload.blindReviews)) {
      for (const br of payload.blindReviews) {
        const origHistId = Number(br.history_id ?? br.historyId);
        const targetHistId = historyIdMap.get(origHistId) ?? origHistId;
        const pid = normalizePid(br.profile_id ?? br.profileId, 1);
        const rStory = toFiniteOrNull(br.rating_story ?? br.ratingStory);
        const rEnding = toFiniteOrNull(br.rating_ending ?? br.ratingEnding);
        const rEmotion = toFiniteOrNull(br.rating_emotion ?? br.ratingEmotion);
        const reviewText = typeof (br.review_text ?? br.reviewText) === 'string'
          ? String(br.review_text ?? br.reviewText).slice(0, 1500)
          : null;
        const createdAt = toFiniteOrNull(br.created_at ?? br.createdAt) ?? Date.now();
        const updatedAt = toFiniteOrNull(br.updated_at ?? br.updatedAt) ?? createdAt;
        const submittedAt = toFiniteOrNull(br.submitted_at ?? br.submittedAt);

        sql.exec(
          `INSERT INTO blind_reviews (
             id, history_id, profile_id, rating_story, rating_ending, rating_emotion, review_text, created_at, updated_at, submitted_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(history_id, profile_id) DO UPDATE SET
             rating_story = excluded.rating_story,
             rating_ending = excluded.rating_ending,
             rating_emotion = excluded.rating_emotion,
             review_text = excluded.review_text,
             updated_at = excluded.updated_at,
             submitted_at = excluded.submitted_at`,
          String(br.id),
          targetHistId,
          pid,
          rStory,
          rEnding,
          rEmotion,
          reviewText,
          createdAt,
          updatedAt,
          submittedAt
        );
        stats.blindReviews++;
      }
    }

    // 16. Phase 4: Notifications
    if (Array.isArray(payload.notifications)) {
      for (const n of payload.notifications) {
        const pid = normalizePid(n.profile_id ?? n.profileId, 1);
        const nType = String(n.type);
        const title = String(n.title).trim().slice(0, 150);
        const body = n.body ? String(n.body).slice(0, 300) : null;
        const refType = n.ref_type ?? n.refType ? String(n.ref_type ?? n.refType) : null;
        const refId = n.ref_id ?? n.refId ? String(n.ref_id ?? n.refId) : null;
        const actorRaw = n.actor_id ?? n.actorId;
        const actorId = actorRaw === 1 || actorRaw === 2 ? actorRaw : null;
        const dedupeKey = typeof (n.dedupe_key ?? n.dedupeKey) === 'string' && (n.dedupe_key ?? n.dedupeKey)
          ? String(n.dedupe_key ?? n.dedupeKey)
          : null;
        const readAt = toFiniteOrNull(n.read_at ?? n.readAt);
        const createdAt = toFiniteOrNull(n.created_at ?? n.createdAt) ?? Date.now();

        sql.exec(
          `INSERT INTO notifications (
             id, profile_id, type, title, body, ref_type, ref_id, actor_id, dedupe_key, read_at, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             read_at = COALESCE(notifications.read_at, excluded.read_at)`,
          String(n.id),
          pid,
          nType,
          title,
          body,
          refType,
          refId,
          actorId,
          dedupeKey,
          readAt,
          createdAt
        );
        stats.notifications++;
      }
    }
  });

  return stats;
}
