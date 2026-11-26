/**
 * Seats, presence state, takeover handling, and disconnect timers for ReyLa.
 */

import { LIMITS } from '../shared/limits';
import type { SeatState, Profile } from '../shared/protocol';
import type { TimerManager } from './timers';
import { queryOne } from './db';

export function getSeatsState(sql: any): Record<number, SeatState> {
  const rows = sql.exec('SELECT * FROM seats ORDER BY profile_id ASC').toArray();
  const seats: Record<number, SeatState> = {};

  for (const r of rows) {
    const pid = Number(r.profile_id) as 1 | 2;
    let parsedCaps: any = {};
    try {
      parsedCaps = r.caps_json ? JSON.parse(r.caps_json) : {};
    } catch {
      parsedCaps = {};
    }
    const online = Boolean(r.online);
    seats[pid] = {
      profileId: pid,
      connId: r.conn_id ? String(r.conn_id) : null,
      online,
      status: (r.status as 'active' | 'away') || 'active',
      ready: Boolean(r.ready),
      readyMedia: Number(r.ready_media || 0),
      fileOk: Boolean(r.file_ok),
      buffering: Boolean(r.buffering),
      rttMs: Number(r.rtt_ms || 0),
      caps: parsedCaps,
      connectedAt: Number(r.connected_at || 0),
      disconnectedAt: Number(r.disconnected_at || 0),
      released: Boolean(r.released),
      muted: typeof parsedCaps.muted === 'boolean' ? parsedCaps.muted : undefined,
      cam: online && typeof parsedCaps.cam === 'boolean' ? parsedCaps.cam : false,
      sharing: online && typeof parsedCaps.sharing === 'boolean' ? parsedCaps.sharing : false,
    };
  }

  return seats;
}

export function getProfiles(sql: any): Profile[] {
  const rows = sql.exec('SELECT * FROM profiles ORDER BY id ASC').toArray();
  const seats = getSeatsState(sql);

  const profiles: any[] = [];
  for (let id = 1; id <= 2; id++) {
    const r = rows.find((row: any) => Number(row.id) === id);
    if (r && r.name && String(r.name).trim() !== '') {
      const avatarKey = r.avatar_key ? String(r.avatar_key) : null;
      const avatarUpdatedAt = r.avatar_updated_at ? Number(r.avatar_updated_at) : null;
      profiles.push({
        id: id as 1 | 2,
        name: String(r.name),
        emoji: String(r.emoji || (id === 1 ? '🎬' : '🌸')),
        color: String(r.color || (id === 1 ? '#38BDF8' : '#FF5C7A')),
        prefs: r.prefs_json ? JSON.parse(r.prefs_json) : {},
        createdAt: Number(r.created_at || Date.now()),
        taken: true,
        live: Boolean(seats[id]?.online),
        bio: r.bio ? String(r.bio) : null,
        moodKey: r.mood_key ? String(r.mood_key) : null,
        moodText: r.mood_text ? String(r.mood_text) : null,
        readyToWatch: Boolean(r.ready_to_watch),
        statusText: r.status_text ? String(r.status_text) : null,
        favoriteTheme: r.favorite_theme ? String(r.favorite_theme) : null,
        avatarKey,
        avatarUrl: avatarKey ? `/api/profiles/${id}/avatar?v=${avatarUpdatedAt || 1}` : null,
        avatarUpdatedAt,
      });
    } else {
      profiles.push({
        id: id as 1 | 2,
        name: id === 1 ? 'پروفایل ۱' : 'پروفایل ۲',
        emoji: id === 1 ? '🎬' : '🌸',
        color: id === 1 ? '#38BDF8' : '#FF5C7A',
        prefs: {},
        createdAt: Date.now(),
        taken: true,
        live: Boolean(seats[id]?.online),
        bio: null,
        moodKey: null,
        moodText: null,
        readyToWatch: false,
        statusText: null,
        favoriteTheme: null,
        avatarKey: null,
        avatarUrl: null,
        avatarUpdatedAt: null,
      });
    }
  }

  return profiles;
}

/**
 * Handles seat connection event: marks online, clears release timers
 */
export async function handleSeatConnect(
  sql: any,
  timers: TimerManager,
  pid: 1 | 2,
  cid: string,
  caps: any,
  now: number = Date.now()
): Promise<void> {
  sql.exec(
    `UPDATE seats SET
      conn_id = ?,
      online = 1,
      status = 'active',
      released = 0,
      connected_at = ?,
      caps_json = ?
    WHERE profile_id = ?`,
    cid,
    now,
    JSON.stringify({ ...(caps || {}), cam: false, sharing: false }),
    pid
  );

  // Cancel drop_pause and seat_release timers for this seat
  await timers.cancelTimer('drop_pause', `p${pid}`);
  await timers.cancelTimer('seat_release', `p${pid}`);
  // Cancel global session_reset if active
  await timers.cancelTimer('session_reset', 'room');
}

/**
 * Handles seat disconnect: marks offline, registers drop_pause and seat_release
 */
export async function handleSeatDisconnect(
  sql: any,
  timers: TimerManager,
  pid: 1 | 2,
  cid: string,
  now: number = Date.now()
): Promise<{ wasOnline: boolean; otherOnline: boolean; phase: string; pauseOnPartnerDrop: boolean }> {
  const seatRow = queryOne(sql.exec('SELECT conn_id, online, caps_json FROM seats WHERE profile_id = ?', pid));
  if (!seatRow || seatRow.conn_id !== cid) {
    // Stale or already replaced connection
    return { wasOnline: false, otherOnline: false, phase: 'paused', pauseOnPartnerDrop: false };
  }

  let nextCaps: any = {};
  try {
    nextCaps = seatRow.caps_json ? JSON.parse(seatRow.caps_json) : {};
  } catch {
    nextCaps = {};
  }
  nextCaps.cam = false;
  nextCaps.sharing = false;

  sql.exec(
    `UPDATE seats SET
      online = 0,
      disconnected_at = ?,
      caps_json = ?
    WHERE profile_id = ?`,
    now,
    JSON.stringify(nextCaps),
    pid
  );

  const otherPid = pid === 1 ? 2 : 1;
  const otherSeat = queryOne(sql.exec('SELECT online FROM seats WHERE profile_id = ?', otherPid));
  const otherOnline = Boolean(otherSeat && otherSeat.online);

  const pbRow = queryOne(sql.exec('SELECT phase FROM playback WHERE id = 1'));
  const phase = pbRow ? String(pbRow.phase) : 'paused';

  const settingsRow = queryOne(sql.exec("SELECT v FROM meta WHERE k = 'settings_json'"));
  const settings = settingsRow ? JSON.parse(settingsRow.v) : {};
  const pauseOnPartnerDrop = Boolean(settings.pauseOnPartnerDrop ?? true);

  // If playing and pauseOnPartnerDrop setting is true, add drop_pause timer (+6s)
  if (phase === 'playing' && pauseOnPartnerDrop) {
    await timers.addTimerScaled('drop_pause', `p${pid}`, LIMITS.DROP_PAUSE_MS, { pid });
  }

  // Add seat_release timer (+10 min)
  await timers.addTimerScaled('seat_release', `p${pid}`, LIMITS.SEAT_RELEASE_MS, { pid });

  // If both seats are now offline, add session_reset:room timer (+15 min)
  if (!otherOnline) {
    await timers.addTimerScaled('session_reset', 'room', LIMITS.SESSION_RESET_MS);
  }

  return { wasOnline: true, otherOnline, phase, pauseOnPartnerDrop };
}
