/**
 * Client-Side Synchronization Engine for ReyLa.
 * Enforces server-authoritative playback, scheduled starts, 1Hz drift controller,
 * late-mount catch-up, and stall reporting.
 */

import { socketService } from '../net/socket';
import { clientClock } from '../net/clock';
import { getExpectedPosition, computeDriftAction } from '../../shared/syncMath';
import type { PlaybackState, MediaInfo, ServerMessage } from '../../shared/protocol';
import type { PlayerAdapter } from './adapters';

export interface UpNextInfo {
  itemId: string;
  at: number;
  title?: string;
  season?: number;
  episode?: number;
}

export interface SyncClientState {
  playback: PlaybackState;
  media: MediaInfo | null;
  driftMs: number;
  inSync: boolean;
  isStalled: boolean;
  countdown: number | null; // 3, 2, 1, or null
  waitingPartner: boolean;
  needsAutoplayClick: boolean;
  wakeLockActive: boolean;
  mediaError: string | null;
  upNext: UpNextInfo | null;
  upNextCountdown: number | null;
}

export type SyncStateCallback = (state: SyncClientState) => void;

export class SyncClient {
  private adapter: PlayerAdapter | null = null;
  private playback: PlaybackState = {
    mediaId: 1,
    phase: 'paused',
    wantPlay: false,
    position: 0,
    startAt: 0,
    version: 1,
    noHoldUntil: 0,
    resumeOnReturn: null,
    breakBy: null,
    updatedAt: Date.now(),
  };
  private media: MediaInfo | null = null;

  private isApplyingRemote = false;
  private driftTimer: any = null;
  private countdownTimer: any = null;
  private stallTimer: any = null;
  private scheduledStartTimer: any = null;
  private prepareReadyTimer: any = null;
  private upNextTimer: any = null;
  private wakeLock: any = null;

  // Tracks whether the currently active mediaId has completed its initial snapshot sync on the mounted adapter
  private pendingInitialSyncMediaId: number | null = null;
  private hardSeekCooldownUntil = 0;
  private lastClockSyncAt = 0;
  private preparedSeekVersion: number | null = null;

  private driftMs = 0;
  private inSync = true;
  private isStalled = false;
  private countdown: number | null = null;
  private waitingPartner = false;
  private needsAutoplayClick = false;
  private mediaError: string | null = null;
  private upNext: UpNextInfo | null = null;
  private upNextCountdown: number | null = null;

  private listeners = new Set<SyncStateCallback>();

  constructor() {
    socketService.subscribe((msg) => this.handleServerMessage(msg));

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.playback.phase === 'playing') {
          this.hardSeekCooldownUntil = 0;
          this.checkDrift();
        }
      });
    }
  }

  private isLiveMedia(): boolean {
    return this.media?.kind === 'screen' || this.media?.kind === 'stream';
  }

  public setAdapter(adapter: PlayerAdapter | null): void {
    this.adapter = adapter;
    if (!adapter) {
      this.stopDriftController();
      this.needsAutoplayClick = false;
      this.notify();
    } else if (this.media) {
      this.pendingInitialSyncMediaId = this.playback.mediaId;
    }
  }

  public setMediaError(err: string | null): void {
    this.mediaError = err;
    this.notify();
  }

  public subscribe(cb: SyncStateCallback): () => void {
    this.listeners.add(cb);
    cb(this.getState());
    return () => this.listeners.delete(cb);
  }

  public getState(): SyncClientState {
    return {
      playback: this.playback,
      media: this.media,
      driftMs: this.driftMs,
      inSync: this.inSync,
      isStalled: this.isStalled,
      countdown: this.countdown,
      waitingPartner: this.waitingPartner,
      needsAutoplayClick: this.needsAutoplayClick,
      wakeLockActive: Boolean(this.wakeLock),
      mediaError: this.mediaError,
      upNext: this.upNext,
      upNextCountdown: this.upNextCountdown,
    };
  }

  // -------------------------------------------------------------
  // USER COMMAND INVOCATIONS
  // -------------------------------------------------------------

  public userPlay(): void {
    if (this.isApplyingRemote) return;
    const pos = this.adapter && !this.isLiveMedia() ? this.adapter.getTime() : this.playback.position;
    socketService.send({ t: 'cmd.play', pos });
  }

  public userPause(): void {
    if (this.isApplyingRemote) return;
    const pos = this.adapter && !this.isLiveMedia() ? this.adapter.getTime() : this.playback.position;
    socketService.send({ t: 'cmd.pause', pos });
  }

  public userSeek(pos: number): void {
    if (this.isApplyingRemote || this.isLiveMedia()) return;
    socketService.send({ t: 'cmd.seek', pos });
  }

  public userResync(): void {
    socketService.syncClockNow();
    socketService.send({ t: 'cmd.resync' });
  }

  public userContinue(): void {
    socketService.send({ t: 'sync.continue' });
  }

  public userCancelNext(): void {
    this.clearUpNext();
    socketService.send({ t: 'cmd.cancelNext' });
    this.notify();
  }

  public userPlayNext(): void {
    this.clearUpNext();
    socketService.send({ t: 'cmd.playNext' });
    this.notify();
  }

  public unlockAutoplay(): void {
    this.needsAutoplayClick = false;
    if (this.playback.phase === 'playing' && this.adapter) {
      if (!this.isLiveMedia()) {
        const expected = getExpectedPosition(this.playback, clientClock.serverNow());
        this.adapter.seek(expected);
      }
      this.adapter.play().catch(() => {});
    }
    this.notify();
  }

  // -------------------------------------------------------------
  // SERVER MESSAGE APPLICATION
  // -------------------------------------------------------------

  private handleServerMessage(msg: ServerMessage): void {
    if (msg.t === 'welcome') {
      clientClock.seedOffset(msg.serverNow);
      this.clearTimers();
      this.clearUpNext();
      this.playback = msg.playback;
      this.media = msg.media;
      this.mediaError = null;
      this.waitingPartner = false;
      this.isStalled = false;
      this.driftMs = 0;
      this.inSync = true;
      this.preparedSeekVersion = null;
      this.pendingInitialSyncMediaId = msg.media ? msg.playback.mediaId : null;
      if (this.adapter) {
        this.applySnapshot();
      }
      this.notify();
      return;
    }

    if (msg.t === 'media') {
      this.clearTimers();
      this.clearUpNext();
      this.media = msg.media;
      this.playback = msg.playback;
      this.mediaError = null;
      this.waitingPartner = false;
      this.isStalled = false;
      this.needsAutoplayClick = false;
      this.driftMs = 0;
      this.inSync = true;
      this.hardSeekCooldownUntil = 0;
      this.preparedSeekVersion = null;
      // RoomScreen's useEffect owns loading the adapter cleanly per media.id;
      // mark pendingInitialSyncMediaId so reportReady() applies current playback state once loaded.
      this.pendingInitialSyncMediaId = msg.media ? msg.playback.mediaId : null;
      this.notify();
      return;
    }

    if (msg.t === 'prepare') {
      this.clearUpNext();
      this.waitingPartner = false;
      this.isStalled = false;
      this.countdown = null;
      this.preparedSeekVersion = null;
      this.playback = {
        ...this.playback,
        mediaId: msg.mediaId,
        phase: 'preparing',
        wantPlay: true,
        version: msg.version,
        position: msg.pos,
        startAt: 0,
        breakBy: null,
      };
      this.isApplyingRemote = true;
      if (this.prepareReadyTimer) {
        clearTimeout(this.prepareReadyTimer);
        this.prepareReadyTimer = null;
      }

      if (this.adapter) {
        if (this.isLiveMedia()) {
          if (this.adapter.isReady()) {
            this.reportReady(true);
          }
        } else {
          this.adapter.pause();
          this.stopDriftController();
          const cur = this.adapter.getTime();
          const needSeek = Math.abs(cur - msg.pos) > 0.2;
          if (needSeek) {
            this.preparedSeekVersion = msg.version;
            this.adapter.seek(msg.pos);
            // Fallback timer for YouTube / fast cached seeks that don't emit a fresh onReady
            this.prepareReadyTimer = setTimeout(() => {
              this.prepareReadyTimer = null;
              if (this.playback.phase === 'preparing' && this.playback.version === msg.version && this.adapter?.isReady()) {
                this.reportReady(true);
              }
            }, this.media?.kind === 'youtube' ? 350 : 600);
          } else if (this.adapter.isReady()) {
            this.reportReady(true);
          }
        }
      }
      setTimeout(() => (this.isApplyingRemote = false), 300);
      this.notify();
      return;
    }

    if (msg.t === 'start') {
      this.clearUpNext();
      this.waitingPartner = false;
      this.isStalled = false;
      if (this.prepareReadyTimer) {
        clearTimeout(this.prepareReadyTimer);
        this.prepareReadyTimer = null;
      }
      this.playback = {
        ...this.playback,
        mediaId: msg.mediaId,
        phase: 'playing',
        wantPlay: true,
        version: msg.version,
        position: msg.pos,
        startAt: msg.startAt,
        breakBy: null,
      };
      this.pendingInitialSyncMediaId = null;
      this.driftMs = 0;
      this.inSync = true;

      if (msg.countdown) {
        this.runCountdown(msg.startAt, () => {
          this.executeScheduledStart(msg.pos, msg.startAt);
        });
      } else {
        this.executeScheduledStart(msg.pos, msg.startAt);
      }
      this.notify();
      return;
    }

    if (msg.t === 'pause') {
      this.waitingPartner = false;
      this.isStalled = false;
      this.playback = {
        ...this.playback,
        mediaId: msg.mediaId,
        phase: 'paused',
        wantPlay: false,
        version: msg.version,
        position: msg.pos,
        startAt: 0,
        breakBy: msg.breakBy ?? null,
      };
      this.pendingInitialSyncMediaId = null;
      this.driftMs = 0;
      this.inSync = true;

      this.clearTimers();
      this.releaseWakeLock();

      this.isApplyingRemote = true;
      if (this.adapter && !this.isLiveMedia()) {
        this.adapter.pause();
        const cur = this.adapter.getTime();
        if (Math.abs(cur - msg.pos) > 0.1) {
          this.adapter.seek(msg.pos);
        }
      }
      setTimeout(() => (this.isApplyingRemote = false), 300);
      this.notify();
      return;
    }

    if (msg.t === 'hold') {
      this.waitingPartner = true;
      this.playback = {
        ...this.playback,
        phase: 'preparing',
        wantPlay: true,
        version: msg.version,
        breakBy: null,
      };
      this.stopDriftController();
      if (this.adapter && !this.isLiveMedia()) {
        this.adapter.pause();
      }
      this.notify();
      return;
    }

    if (msg.t === 'state') {
      this.waitingPartner = false;
      this.playback = msg.playback;
      this.applySnapshot();
      this.notify();
      return;
    }

    if (msg.t === 'up_next') {
      if (!msg.itemId) {
        this.clearUpNext();
        this.notify();
        return;
      }
      this.startUpNextCountdown({
        itemId: msg.itemId,
        at: msg.at,
        title: msg.title,
        season: msg.season,
        episode: msg.episode,
      });
      this.notify();
      return;
    }
  }

  private applySnapshot(): void {
    if (!this.adapter) return;

    if (this.isLiveMedia()) {
      this.driftMs = 0;
      this.inSync = true;
      this.stopDriftController();
      return;
    }

    const now = clientClock.serverNow();
    const expected = getExpectedPosition(this.playback, now);

    this.isApplyingRemote = true;
    if (this.playback.phase === 'playing') {
      if (Math.abs(this.adapter.getTime() - expected) > 0.25) {
        this.hardSeekCooldownUntil = Date.now() + 1800;
        this.adapter.seek(expected);
      }
      this.adapter.play().catch((err) => {
        if (err?.name === 'NotAllowedError') {
          this.needsAutoplayClick = true;
          this.notify();
        }
      });
      this.startDriftController();
      this.acquireWakeLock();
    } else {
      if (Math.abs(this.adapter.getTime() - this.playback.position) > 0.15) {
        this.adapter.seek(this.playback.position);
      }
      this.adapter.pause();
      this.stopDriftController();
      this.releaseWakeLock();
    }
    setTimeout(() => (this.isApplyingRemote = false), 300);
  }

  private executeScheduledStart(pos: number, startAt: number): void {
    if (this.scheduledStartTimer) clearTimeout(this.scheduledStartTimer);

    if (this.isLiveMedia()) {
      this.driftMs = 0;
      this.inSync = true;
      return;
    }

    const now = clientClock.serverNow();
    const delay = startAt - now;

    if (this.adapter) {
      this.isApplyingRemote = true;
      if (Math.abs(this.adapter.getTime() - pos) > 0.15) {
        this.adapter.seek(pos);
      }
      setTimeout(() => (this.isApplyingRemote = false), 200);
    }

    const startPlayback = () => {
      if (!this.adapter) return;
      const expectedNow = getExpectedPosition(this.playback, clientClock.serverNow());
      if (Math.abs(this.adapter.getTime() - expectedNow) > 0.25) {
        this.adapter.seek(expectedNow);
      }

      this.hardSeekCooldownUntil = Date.now() + (this.media?.kind === 'youtube' ? 2500 : 1500);

      this.adapter
        .play()
        .then(() => {
          this.driftMs = 0;
          this.inSync = true;
          this.startDriftController();
          this.acquireWakeLock();
        })
        .catch((err) => {
          if (err?.name === 'NotAllowedError') {
            this.needsAutoplayClick = true;
            this.notify();
          }
        });
    };

    if (delay <= 15) {
      startPlayback();
    } else {
      this.scheduledStartTimer = setTimeout(startPlayback, delay);
    }
  }

  private runCountdown(startAt: number, onComplete: () => void): void {
    if (this.countdownTimer) clearInterval(this.countdownTimer);

    const update = () => {
      const remainingMs = startAt - clientClock.serverNow();
      const remainingSec = Math.ceil(remainingMs / 1000);
      if (remainingMs <= 120 || remainingSec <= 0) {
        clearInterval(this.countdownTimer);
        this.countdownTimer = null;
        this.countdown = null;
        onComplete();
        this.notify();
      } else {
        if (this.countdown !== remainingSec) {
          this.countdown = remainingSec;
          this.notify();
        }
      }
    };

    update();
    this.countdownTimer = setInterval(update, 100);
  }

  // -------------------------------------------------------------
  // 2HZ DRIFT CONTROLLER
  // -------------------------------------------------------------

  private startDriftController(): void {
    if (this.isLiveMedia()) return;
    this.stopDriftController();
    this.lastClockSyncAt = Date.now();
    this.driftTimer = setInterval(() => {
      this.checkDrift();
    }, 500);
  }

  private stopDriftController(): void {
    if (this.driftTimer) {
      clearInterval(this.driftTimer);
      this.driftTimer = null;
    }
    if (this.adapter) {
      this.adapter.setPlaybackRate(1);
    }
  }

  private checkDrift(): void {
    if (!this.adapter || this.playback.phase !== 'playing' || this.isStalled || this.isLiveMedia()) return;

    // Keep client-server clock offset sharp during long movies
    const nowWall = Date.now();
    if (nowWall - this.lastClockSyncAt >= 10000) {
      this.lastClockSyncAt = nowWall;
      socketService.syncClockNow();
    }

    // Recover gracefully if HTML video element paused unexpectedly
    if (!this.needsAutoplayClick && this.adapter.isReady() && this.adapter.isPaused()) {
      this.adapter.play().catch((err) => {
        if (err?.name === 'NotAllowedError') {
          this.needsAutoplayClick = true;
          this.notify();
        }
      });
    }

    const now = clientClock.serverNow();
    const expected = getExpectedPosition(this.playback, now);
    const actual = this.adapter.getTime();
    const isYt = this.media?.kind === 'youtube';

    const action = computeDriftAction(actual, expected, isYt);
    this.driftMs = Math.round(action.diff * 1000);
    this.inSync = action.type === 'in_sync';

    if (action.type === 'in_sync') {
      this.adapter.setPlaybackRate(1);
    } else if (action.type === 'nudge') {
      this.adapter.setPlaybackRate(action.rate);
    } else if (action.type === 'hard_seek') {
      if (nowWall >= this.hardSeekCooldownUntil) {
        this.hardSeekCooldownUntil = nowWall + (isYt ? 3000 : 1800);
        this.isApplyingRemote = true;
        this.adapter.seek(action.target);
        this.adapter.setPlaybackRate(1);
        setTimeout(() => (this.isApplyingRemote = false), 300);
      }
    }

    this.notify();
  }

  // -------------------------------------------------------------
  // STALL & READY HANDLERS
  // -------------------------------------------------------------

  public reportReady(fileOk: boolean = true): void {
    if (!this.adapter) return;
    this.mediaError = null;
    if (this.prepareReadyTimer) {
      clearTimeout(this.prepareReadyTimer);
      this.prepareReadyTimer = null;
    }

    const dur = this.adapter.getDuration();

    // Ensure initial or prepared seek target has actually reached its frame before signaling sync.ready
    if (!this.isLiveMedia() && this.playback.phase === 'preparing') {
      const targetPos =
        dur > 0 ? Math.min(dur, Math.max(0, this.playback.position)) : Math.max(0, this.playback.position);
      if (
        Math.abs(this.adapter.getTime() - targetPos) > 0.25 &&
        this.preparedSeekVersion !== this.playback.version
      ) {
        this.preparedSeekVersion = this.playback.version;
        this.pendingInitialSyncMediaId = null;
        this.isApplyingRemote = true;
        this.adapter.seek(targetPos);
        setTimeout(() => (this.isApplyingRemote = false), 250);
        this.prepareReadyTimer = setTimeout(() => {
          this.prepareReadyTimer = null;
          if (this.playback.phase === 'preparing' && this.adapter?.isReady()) {
            this.reportReady(fileOk);
          }
        }, this.media?.kind === 'youtube' ? 350 : 700);
        return;
      }
    }

    if (this.pendingInitialSyncMediaId === this.playback.mediaId) {
      this.pendingInitialSyncMediaId = null;
      this.applySnapshot();
    } else if (this.playback.phase === 'playing' && !this.driftTimer && !this.isLiveMedia()) {
      // Late mount catch-up if media loaded after server already transitioned to playing
      this.applySnapshot();
    }

    const rtt = clientClock.getMinRtt();
    socketService.send({
      t: 'sync.ready',
      mediaId: this.playback.mediaId,
      ready: true,
      fileOk,
      dur: dur > 0 ? dur : undefined,
      rttMs: rtt > 0 ? Math.round(rtt) : undefined,
    });
    this.notify();
  }

  public onBufferingEvent(isBuffering: boolean): void {
    if (this.isLiveMedia()) return;
    if (this.stallTimer) clearTimeout(this.stallTimer);

    if (isBuffering) {
      this.stallTimer = setTimeout(() => {
        this.isStalled = true;
        socketService.send({
          t: 'sync.stall',
          mediaId: this.playback.mediaId,
          on: true,
        });
        this.notify();
      }, 1200);
    } else {
      if (this.isStalled) {
        this.isStalled = false;
        socketService.send({
          t: 'sync.stall',
          mediaId: this.playback.mediaId,
          on: false,
        });
        this.notify();
      }
    }
  }

  // -------------------------------------------------------------
  // WAKE LOCK & CLEANUP
  // -------------------------------------------------------------

  private async acquireWakeLock(): Promise<void> {
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        this.wakeLock = await (navigator as any).wakeLock.request('screen');
      } catch {}
    }
  }

  private releaseWakeLock(): void {
    if (this.wakeLock) {
      try {
        this.wakeLock.release();
      } catch {}
      this.wakeLock = null;
    }
  }

  private clearUpNext(): void {
    if (this.upNextTimer) {
      clearInterval(this.upNextTimer);
      this.upNextTimer = null;
    }
    this.upNext = null;
    this.upNextCountdown = null;
  }

  private startUpNextCountdown(info: UpNextInfo): void {
    this.clearUpNext();
    this.upNext = info;
    const tick = () => {
      const remMs = info.at - clientClock.serverNow();
      const remSec = Math.max(0, Math.ceil(remMs / 1000));
      if (this.upNextCountdown !== remSec) {
        this.upNextCountdown = remSec;
        this.notify();
      }
    };
    tick();
    this.upNextTimer = setInterval(tick, 250);
  }

  private clearTimers(): void {
    if (this.scheduledStartTimer) {
      clearTimeout(this.scheduledStartTimer);
      this.scheduledStartTimer = null;
    }
    if (this.prepareReadyTimer) {
      clearTimeout(this.prepareReadyTimer);
      this.prepareReadyTimer = null;
    }
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    this.stopDriftController();
    this.countdown = null;
    this.waitingPartner = false;
  }

  private notify(): void {
    const state = this.getState();
    for (const l of this.listeners) {
      l(state);
    }
  }

  public destroy(): void {
    this.clearTimers();
    this.clearUpNext();
    this.releaseWakeLock();
    this.adapter = null;
    this.listeners.clear();
  }
}

export const syncClient = new SyncClient();
