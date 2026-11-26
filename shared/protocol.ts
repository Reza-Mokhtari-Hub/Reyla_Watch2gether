/**
 * Shared WebSocket protocol for ReyLa («ریلا»).
 * Strict discriminated unions and lightweight runtime validators.
 */

import { LIMITS } from './limits';

export const PROTOCOL_VERSION = 1;

export type MediaKind = 'url' | 'youtube' | 'file' | 'stream' | 'screen';

export interface FileFingerprint {
  name: string;
  size: number;
  duration?: number;
  type?: string;
}

export interface MediaInfo {
  id: number;
  kind: MediaKind;
  title: string;
  url?: string;
  ytId?: string;
  fingerprint?: FileFingerprint;
  duration?: number;
  streamerId?: number; // for stream/screen mode
  itemId?: string; // if from library
}

export interface QueueInfo {
  playlistId: string;
  mode: 'in-order' | 'shuffle';
  repeat: 'off' | 'all' | 'one';
  currentIndex?: number;
}

export type PlaybackPhase = 'paused' | 'preparing' | 'playing';

export interface PlaybackState {
  mediaId: number;
  phase: PlaybackPhase;
  wantPlay: boolean;
  position: number;
  startAt: number;
  version: number;
  noHoldUntil: number;
  resumeOnReturn: number | null;
  breakBy: number | null;
  updatedAt: number;
}

export interface Profile {
  id: 1 | 2;
  name: string;
  emoji: string;
  color: string;
  prefs?: Record<string, any>;
  createdAt?: number;
  taken?: boolean;
  live?: boolean;
}

export interface SeatState {
  profileId: 1 | 2;
  connId: string | null;
  online: boolean;
  status: 'active' | 'away';
  ready: boolean;
  readyMedia: number;
  fileOk: boolean;
  buffering: boolean;
  rttMs: number;
  caps: {
    audio?: boolean;
    video?: boolean;
    screen?: boolean;
  };
  connectedAt: number;
  disconnectedAt: number;
  released: boolean;
  speaking?: boolean;
  muted?: boolean;
  cam?: boolean;
  sharing?: boolean;
}

export interface RoomSettings {
  pauseOnPartnerDrop: boolean;
  waitForPartner: boolean;
  countdownOnStart: boolean;
  autoDuckMovie: boolean;
  duckVolumePercent: number; // e.g. 35
  forceTurnRelay?: boolean;
  togetherSince?: string | null; // ISO YYYY-MM-DD
  roomName: string;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  pauseOnPartnerDrop: true,
  waitForPartner: true,
  countdownOnStart: true,
  autoDuckMovie: true,
  duckVolumePercent: 35,
  forceTurnRelay: true,
  togetherSince: null,
  roomName: 'ریلا',
};

export interface ChatMessage {
  id: number;
  cid?: string;
  profileId: 1 | 2;
  text: string;
  ts: number;
}

export interface PlaylistMeta {
  id: string;
  name: string;
  emoji: string;
  kind?: 'playlist' | 'series';
  sortKey: number;
  createdBy: 1 | 2;
  createdAt: number;
  rev: number;
  itemCount?: number;
}

export interface PlaylistItem {
  id: string;
  playlistId: string;
  sortKey: number;
  kind: 'url' | 'youtube' | 'file';
  url?: string;
  ytId?: string;
  title: string;
  note?: string;
  duration?: number;
  season?: number;
  episode?: number;
  fp?: FileFingerprint;
  addedBy: 1 | 2;
  addedAt: number;
  watchedAt?: number | null;
  resumePos?: number;
  heart1: boolean;
  heart2: boolean;
}

export interface PlaylistItemInput {
  id: string;
  playlistId: string;
  kind: 'url' | 'youtube' | 'file';
  url?: string;
  ytId?: string;
  title: string;
  note?: string;
  duration?: number;
  season?: number;
  episode?: number;
  fp?: FileFingerprint;
  sortKey?: number;
}

export interface HistoryItem {
  id: number;
  itemId?: string | null;
  kind: MediaKind;
  title: string;
  url?: string;
  fp?: FileFingerprint;
  startedAt: number;
  endedAt?: number;
  watchedSec: number;
  lastPos: number;
  duration?: number;
  rating1?: number | null;
  rating2?: number | null;
  note1?: string | null;
  note2?: string | null;
}

export interface Plan {
  id: string;
  title: string;
  startsAt: number;
  itemId?: string | null;
  note?: string;
  yearly?: boolean;
  createdBy: 1 | 2;
}

export interface PlanInput {
  id: string;
  title: string;
  startsAt: number;
  itemId?: string | null;
  note?: string;
  yearly?: boolean;
}

export interface Nudge {
  id: number;
  fromId: 1 | 2;
  toId: 1 | 2;
  ts: number;
  seen: boolean;
}

// -------------------------------------------------------------
// CLIENT TO SERVER MESSAGES
// -------------------------------------------------------------

export type ClientMessage =
  | { t: 'hello'; id?: number; v: number; cid: string; caps?: { audio?: boolean; video?: boolean; screen?: boolean } }
  | { t: 'time.ping'; id?: number; c: number }
  | { t: 'me.state'; id?: number; status?: 'active' | 'away'; muted?: boolean; cam?: boolean; sharing?: boolean; rttMs?: number }
  | { t: 'cmd.play'; id?: number; pos?: number }
  | { t: 'cmd.pause'; id?: number; pos?: number }
  | { t: 'cmd.seek'; id?: number; pos: number }
  | { t: 'cmd.media'; id?: number; media: MediaInfo | null; autoplay?: boolean; startPos?: number; queue?: QueueInfo }
  | { t: 'cmd.resync'; id?: number }
  | { t: 'cmd.break'; id?: number; on: boolean }
  | { t: 'cmd.cancelNext'; id?: number }
  | { t: 'cmd.playNext'; id?: number }
  | { t: 'sync.ready'; id?: number; mediaId: number; ready: boolean; fileOk?: boolean; dur?: number; rttMs?: number }
  | { t: 'sync.stall'; id?: number; mediaId: number; on: boolean }
  | { t: 'sync.continue'; id?: number }
  | { t: 'sync.ended'; id?: number; mediaId: number }
  | { t: 'chat.send'; id?: number; cid: string; text: string }
  | { t: 'chat.typing'; id?: number; on: boolean }
  | { t: 'react'; id?: number; emoji: string }
  | { t: 'nudge'; id?: number }
  | { t: 'rtc.signal'; id?: number; kind: 'offer' | 'answer' | 'candidate' | 'streams' | 'ready'; data: any }
  | { t: 'sub.chunk'; id?: number; chunkId: string; index: number; total: number; data: string; name?: string }
  | { t: 'lib.createPlaylist'; id?: number; listId: string; name: string; emoji: string; kind?: 'playlist' | 'series' }
  | { t: 'lib.renamePlaylist'; id?: number; listId: string; name: string; emoji?: string }
  | { t: 'lib.deletePlaylist'; id?: number; listId: string }
  | { t: 'lib.reorderPlaylists'; id?: number; ids: string[] }
  | { t: 'lib.getPlaylist'; id?: number; listId: string }
  | { t: 'lib.addItem'; id?: number; item: PlaylistItemInput }
  | { t: 'lib.bulkAddItems'; id?: number; listId: string; items: PlaylistItemInput[] }
  | { t: 'lib.updateItem'; id?: number; itemId: string; title?: string; note?: string }
  | { t: 'lib.deleteItem'; id?: number; itemId: string }
  | { t: 'lib.reorderItem'; id?: number; itemId: string; targetSortKey: number }
  | { t: 'lib.moveItem'; id?: number; itemId: string; targetPlaylistId: string }
  | { t: 'lib.heartItem'; id?: number; itemId: string; heart: boolean }
  | { t: 'lib.markWatched'; id?: number; itemId: string; watched: boolean }
  | { t: 'lib.saveResume'; id?: number; itemId: string; pos: number }
  | { t: 'hist.rate'; id?: number; histId: number; rating: number }
  | { t: 'hist.note'; id?: number; histId: number; note: string }
  | { t: 'plan.create'; id?: number; plan: PlanInput }
  | { t: 'plan.delete'; id?: number; planId: string }
  | { t: 'profile.update'; id?: number; name?: string; emoji?: string; color?: string; prefs?: Record<string, any> }
  | { t: 'settings.update'; id?: number; settings: Partial<RoomSettings> }
  | { t: 'session.list'; id?: number }
  | { t: 'session.revoke'; id?: number; sidHash: string }
  | { t: 'session.revokeAll'; id?: number };

// -------------------------------------------------------------
// SERVER TO CLIENT MESSAGES
// -------------------------------------------------------------

export type ServerMessage =
  | {
      t: 'welcome';
      v: number;
      serverNow: number;
      you: Profile;
      profiles: Profile[];
      seats: Record<number, SeatState>;
      playback: PlaybackState;
      media: MediaInfo | null;
      settings: RoomSettings;
      chat: ChatMessage[];
      playlistsMeta: PlaylistMeta[];
      plans: Plan[];
      continueWatching: HistoryItem[];
      nudges: Nudge[];
    }
  | { t: 'presence'; seats: Record<number, SeatState> }
  | { t: 'media'; media: MediaInfo | null; playback: PlaybackState }
  | { t: 'prepare'; mediaId: number; version: number; pos: number }
  | { t: 'start'; mediaId: number; version: number; pos: number; startAt: number; countdown?: boolean }
  | { t: 'pause'; mediaId: number; version: number; pos: number; breakBy?: number | null }
  | { t: 'hold'; mediaId: number; version: number; by: number; canContinue: boolean }
  | { t: 'state'; playback: PlaybackState }
  | { t: 'up_next'; itemId: string | null; at: number; title?: string; season?: number; episode?: number }
  | { t: 'time.pong'; c: number; s: number }
  | { t: 'chat'; message: ChatMessage }
  | { t: 'typing'; pid: 1 | 2; on: boolean }
  | { t: 'react'; pid: 1 | 2; emoji: string }
  | { t: 'nudge'; from: 1 | 2; ts: number }
  | { t: 'rtc.signal'; from: 1 | 2; kind: 'offer' | 'answer' | 'candidate' | 'streams' | 'ready'; data: any }
  | { t: 'sub.chunk'; chunkId: string; index: number; total: number; data: string; name?: string }
  | { t: 'lib.changed'; id?: string; rev: number }
  | { t: 'plan.changed' }
  | { t: 'hist.changed' }
  | { t: 'profiles.changed'; profiles: Profile[] }
  | { t: 'settings.changed'; settings: RoomSettings }
  | { t: 'taken_over' }
  | { t: 'error'; code: string; message?: string }
  | { t: 're'; id: number; ok: boolean; data?: any; err?: string };

/**
 * Validates whether an incoming object is a valid ClientMessage.
 */
export function isClientMessage(data: unknown): data is ClientMessage {
  if (typeof data !== 'object' || data === null) return false;
  const msg = data as Record<string, unknown>;
  if (typeof msg.t !== 'string') return false;

  switch (msg.t) {
    case 'hello':
      return typeof msg.v === 'number' && typeof msg.cid === 'string';
    case 'time.ping':
      return typeof msg.c === 'number';
    case 'me.state':
      return true;
    case 'cmd.play':
    case 'cmd.pause':
      return msg.pos === undefined || typeof msg.pos === 'number';
    case 'cmd.seek':
      return typeof msg.pos === 'number';
    case 'cmd.media':
      return msg.media === null || (typeof msg.media === 'object' && msg.media !== null);
    case 'cmd.resync':
      return true;
    case 'cmd.break':
      return typeof msg.on === 'boolean';
    case 'cmd.cancelNext':
    case 'cmd.playNext':
      return true;
    case 'sync.ready':
      return typeof msg.mediaId === 'number' && typeof msg.ready === 'boolean';
    case 'sync.stall':
      return typeof msg.mediaId === 'number' && typeof msg.on === 'boolean';
    case 'sync.continue':
      return true;
    case 'sync.ended':
      return typeof msg.mediaId === 'number';
    case 'chat.send':
      return (
        typeof msg.cid === 'string' &&
        typeof msg.text === 'string' &&
        msg.text.trim().length > 0 &&
        msg.text.length <= 500
      );
    case 'chat.typing':
      return typeof msg.on === 'boolean';
    case 'react':
      return typeof msg.emoji === 'string' && msg.emoji.length <= 16;
    case 'nudge':
      return true;
    case 'rtc.signal':
      return (
        (msg.kind === 'offer' ||
          msg.kind === 'answer' ||
          msg.kind === 'candidate' ||
          msg.kind === 'streams' ||
          msg.kind === 'ready') &&
        msg.data !== undefined
      );
    case 'sub.chunk':
      return (
        typeof msg.chunkId === 'string' &&
        typeof msg.index === 'number' &&
        typeof msg.total === 'number' &&
        typeof msg.data === 'string'
      );
    case 'lib.createPlaylist':
      return typeof msg.listId === 'string' && typeof msg.name === 'string' && typeof msg.emoji === 'string';
    case 'lib.renamePlaylist':
      return typeof msg.listId === 'string' && typeof msg.name === 'string';
    case 'lib.deletePlaylist':
      return typeof msg.listId === 'string';
    case 'lib.reorderPlaylists':
      return Array.isArray(msg.ids);
    case 'lib.getPlaylist':
      return typeof msg.listId === 'string';
    case 'lib.addItem':
      return typeof msg.item === 'object' && msg.item !== null;
    case 'lib.bulkAddItems':
      return (
        typeof msg.listId === 'string' &&
        Array.isArray(msg.items) &&
        msg.items.length > 0 &&
        msg.items.length <= LIMITS.MAX_BULK_ITEMS
      );
    case 'lib.updateItem':
      return (
        typeof msg.itemId === 'string' &&
        msg.itemId.length > 0 &&
        (msg.title === undefined || (typeof msg.title === 'string' && msg.title.trim().length > 0)) &&
        (msg.note === undefined || typeof msg.note === 'string')
      );
    case 'lib.deleteItem':
      return typeof msg.itemId === 'string';
    case 'lib.reorderItem':
      return typeof msg.itemId === 'string' && typeof msg.targetSortKey === 'number';
    case 'lib.moveItem':
      return typeof msg.itemId === 'string' && typeof msg.targetPlaylistId === 'string';
    case 'lib.heartItem':
      return typeof msg.itemId === 'string' && typeof msg.heart === 'boolean';
    case 'lib.markWatched':
      return typeof msg.itemId === 'string' && typeof msg.watched === 'boolean';
    case 'lib.saveResume':
      return typeof msg.itemId === 'string' && typeof msg.pos === 'number' && Number.isFinite(msg.pos) && msg.pos >= 0;
    case 'hist.rate':
      return typeof msg.histId === 'number' && typeof msg.rating === 'number';
    case 'hist.note':
      return typeof msg.histId === 'number' && typeof msg.note === 'string';
    case 'plan.create':
      return typeof msg.plan === 'object' && msg.plan !== null;
    case 'plan.delete':
      return typeof msg.planId === 'string';
    case 'profile.update':
      return true;
    case 'settings.update':
      return typeof msg.settings === 'object' && msg.settings !== null;
    case 'session.list':
    case 'session.revoke':
    case 'session.revokeAll':
      return true;
    default:
      return false;
  }
}
