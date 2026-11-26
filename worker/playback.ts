/**
 * Pure state reducer for ReyLa playback engine.
 * Fully deterministic, side-effect free, and unit-testable.
 */

import { LIMITS } from '../shared/limits';
import type { PlaybackState, MediaInfo, QueueInfo } from '../shared/protocol';
import { getExpectedPosition, computeStartLead } from '../shared/syncMath';

export type PlaybackEffect =
  | { type: 'add_timer'; kind: 'barrier' | 'next'; key: string; dueAt: number; payload?: any }
  | { type: 'cancel_timer'; kind: 'barrier' | 'next'; key: string }
  | { type: 'broadcast_start'; mediaId: number; version: number; pos: number; startAt: number; countdown: boolean }
  | { type: 'broadcast_pause'; mediaId: number; version: number; pos: number; breakBy?: number | null }
  | { type: 'broadcast_prepare'; mediaId: number; version: number; pos: number }
  | { type: 'broadcast_hold'; mediaId: number; version: number; by: number; canContinue: boolean }
  | { type: 'broadcast_media'; media: MediaInfo | null; playback: PlaybackState }
  | { type: 'clear_ready_flags' }
  | { type: 'save_resume'; mediaId: number; pos: number }
  | { type: 'accumulate_watched'; seconds: number }
  | { type: 'finalize_history'; mediaId: number; pos: number; watchedSeconds?: number }
  | { type: 'trigger_queue'; mediaId: number };

export type PlaybackEvent =
  | { type: 'cmd.play'; pos?: number; allRequiredReady?: boolean; maxRttMs?: number }
  | { type: 'cmd.pause'; pos?: number }
  | { type: 'cmd.seek'; pos: number; duration?: number }
  | { type: 'cmd.media'; media: MediaInfo | null; autoplay?: boolean; startPos?: number; queue?: QueueInfo }
  | { type: 'sync.ready'; mediaId: number; allRequiredReady: boolean; maxRttMs?: number }
  | { type: 'sync.stall'; mediaId: number; on: boolean; pid: 1 | 2; waitForPartner: boolean; allRequiredReady?: boolean; maxRttMs?: number }
  | { type: 'sync.continue'; maxRttMs?: number }
  | { type: 'sync.ended'; mediaId: number; duration?: number }
  | { type: 'barrier_timeout'; version: number; maxRttMs?: number }
  | { type: 'drop_pause'; pid: 1 | 2 }
  | { type: 'partner_return'; pid: 1 | 2 }
  | { type: 'cmd.break'; on: boolean; pid: 1 | 2; hasMedia?: boolean; allRequiredReady?: boolean; maxRttMs?: number }
  | { type: 'cmd.resync' };

export interface ReducerConfig {
  countdownOnStart?: boolean;
  timeScale?: number;
}

export function createInitialPlaybackState(): PlaybackState {
  return {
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
}

export function reducePlayback(
  state: PlaybackState,
  event: PlaybackEvent,
  now: number,
  config: ReducerConfig = {}
): { state: PlaybackState; effects: PlaybackEffect[] } {
  const effects: PlaybackEffect[] = [];
  const countdown = Boolean(config.countdownOnStart);

  function startNow(pos: number, maxRtt: number = 100, isCountdown: boolean = false): PlaybackState {
    const lead = computeStartLead(maxRtt, isCountdown);
    const startAt = now + lead;
    const nextVersion = state.version + 1;

    effects.push({ type: 'cancel_timer', kind: 'barrier', key: 'room' });
    effects.push({
      type: 'broadcast_start',
      mediaId: state.mediaId,
      version: nextVersion,
      pos,
      startAt,
      countdown: isCountdown,
    });

    return {
      ...state,
      phase: 'playing',
      wantPlay: true,
      position: pos,
      startAt,
      version: nextVersion,
      breakBy: null,
      updatedAt: now,
    };
  }

  switch (event.type) {
    case 'cmd.play': {
      if (state.phase === 'playing') {
        return { state, effects };
      }

      const rawTargetPos = event.pos !== undefined ? event.pos : state.position;
      // Preserve authoritative server pause position if client is within 0.5s so both stay aligned on unpause
      const closeToServer = Math.abs(rawTargetPos - state.position) < 0.5;
      const targetPos = closeToServer ? state.position : rawTargetPos;

      // Fast path: if all required seats are ready and position matches
      if (event.allRequiredReady && closeToServer) {
        return {
          state: startNow(targetPos, event.maxRttMs, countdown),
          effects,
        };
      }

      // Enter preparing phase
      const nextVersion = state.version + 1;
      effects.push({
        type: 'add_timer',
        kind: 'barrier',
        key: 'room',
        dueAt: now + LIMITS.BARRIER_TIMEOUT_MS,
        payload: { version: nextVersion },
      });
      effects.push({
        type: 'broadcast_prepare',
        mediaId: state.mediaId,
        version: nextVersion,
        pos: targetPos,
      });

      return {
        state: {
          ...state,
          phase: 'preparing',
          wantPlay: true,
          position: targetPos,
          version: nextVersion,
          breakBy: null,
          updatedAt: now,
        },
        effects,
      };
    }

    case 'cmd.pause': {
      const expected = getExpectedPosition(state, now);
      const senderPos = event.pos !== undefined ? event.pos : expected;
      const finalPos = Math.abs(senderPos - expected) <= 1.5 ? senderPos : expected;

      if (state.phase === 'playing') {
        const watched = Math.max(0, (now - state.startAt) / 1000);
        effects.push({ type: 'accumulate_watched', seconds: watched });
      }

      effects.push({ type: 'cancel_timer', kind: 'barrier', key: 'room' });
      effects.push({ type: 'cancel_timer', kind: 'next', key: 'room' });
      effects.push({ type: 'save_resume', mediaId: state.mediaId, pos: finalPos });

      const nextVersion = state.version + 1;
      effects.push({
        type: 'broadcast_pause',
        mediaId: state.mediaId,
        version: nextVersion,
        pos: finalPos,
        breakBy: state.breakBy,
      });

      return {
        state: {
          ...state,
          phase: 'paused',
          wantPlay: false,
          position: finalPos,
          version: nextVersion,
          updatedAt: now,
        },
        effects,
      };
    }

    case 'cmd.seek': {
      let targetPos = Math.max(0, event.pos);
      if (event.duration && event.duration > 0) {
        targetPos = Math.min(event.duration, targetPos);
      }

      if (state.phase === 'playing' || (state.phase === 'preparing' && state.wantPlay)) {
        // Require fresh sync.ready after seek so both peers buffer the target keyframe before resuming
        effects.push({ type: 'clear_ready_flags' });
        const nextVersion = state.version + 1;
        effects.push({
          type: 'add_timer',
          kind: 'barrier',
          key: 'room',
          dueAt: now + LIMITS.BARRIER_TIMEOUT_MS,
          payload: { version: nextVersion },
        });
        effects.push({
          type: 'broadcast_prepare',
          mediaId: state.mediaId,
          version: nextVersion,
          pos: targetPos,
        });

        return {
          state: {
            ...state,
            phase: 'preparing',
            wantPlay: true,
            position: targetPos,
            version: nextVersion,
            updatedAt: now,
          },
          effects,
        };
      }

      // If paused, snap immediately without barrier
      const nextVersion = state.version + 1;
      effects.push({ type: 'save_resume', mediaId: state.mediaId, pos: targetPos });
      effects.push({
        type: 'broadcast_pause',
        mediaId: state.mediaId,
        version: nextVersion,
        pos: targetPos,
        breakBy: state.breakBy,
      });

      return {
        state: {
          ...state,
          phase: 'paused',
          position: targetPos,
          version: nextVersion,
          updatedAt: now,
        },
        effects,
      };
    }

    case 'cmd.media': {
      const nextMediaId = state.mediaId + 1;
      const nextVersion = state.version + 1;
      const startPos = Math.max(0, event.startPos || 0);

      effects.push({ type: 'clear_ready_flags' });
      effects.push({ type: 'cancel_timer', kind: 'barrier', key: 'room' });
      effects.push({ type: 'cancel_timer', kind: 'next', key: 'room' });

      if (!event.media) {
        const nextState: PlaybackState = {
          ...state,
          mediaId: nextMediaId,
          phase: 'paused',
          wantPlay: false,
          position: 0,
          startAt: 0,
          version: nextVersion,
          breakBy: null,
          resumeOnReturn: null,
          updatedAt: now,
        };
        effects.push({ type: 'broadcast_media', media: null, playback: nextState });
        return { state: nextState, effects };
      }

      if (event.autoplay) {
        const nextState: PlaybackState = {
          ...state,
          mediaId: nextMediaId,
          phase: 'preparing',
          wantPlay: true,
          position: startPos,
          startAt: 0,
          version: nextVersion,
          breakBy: null,
          resumeOnReturn: null,
          updatedAt: now,
        };

        effects.push({ type: 'broadcast_media', media: event.media, playback: nextState });
        effects.push({
          type: 'add_timer',
          kind: 'barrier',
          key: 'room',
          dueAt: now + LIMITS.BARRIER_TIMEOUT_MS,
          payload: { version: nextVersion },
        });
        effects.push({
          type: 'broadcast_prepare',
          mediaId: nextMediaId,
          version: nextVersion,
          pos: startPos,
        });

        return { state: nextState, effects };
      }

      const nextState: PlaybackState = {
        ...state,
        mediaId: nextMediaId,
        phase: 'paused',
        wantPlay: false,
        position: startPos,
        startAt: 0,
        version: nextVersion,
        breakBy: null,
        resumeOnReturn: null,
        updatedAt: now,
      };

      effects.push({ type: 'broadcast_media', media: event.media, playback: nextState });
      effects.push({
        type: 'broadcast_pause',
        mediaId: nextMediaId,
        version: nextVersion,
        pos: startPos,
        breakBy: null,
      });

      return { state: nextState, effects };
    }

    case 'sync.ready': {
      if (event.mediaId !== state.mediaId) {
        return { state, effects };
      }

      if (state.phase === 'preparing' && event.allRequiredReady) {
        if (state.wantPlay) {
          return {
            state: startNow(state.position, event.maxRttMs, countdown),
            effects,
          };
        } else {
          const nextVersion = state.version + 1;
          effects.push({
            type: 'broadcast_pause',
            mediaId: state.mediaId,
            version: nextVersion,
            pos: state.position,
            breakBy: state.breakBy,
          });
          return {
            state: {
              ...state,
              phase: 'paused',
              version: nextVersion,
              updatedAt: now,
            },
            effects,
          };
        }
      }

      return { state, effects };
    }

    case 'barrier_timeout': {
      if (state.phase === 'preparing' && event.version === state.version) {
        return {
          state: startNow(state.position, event.maxRttMs, false),
          effects,
        };
      }
      return { state, effects };
    }

    case 'sync.stall': {
      if (event.mediaId !== state.mediaId) {
        return { state, effects };
      }

      // Recover from stall hold once buffering clears
      if (!event.on) {
        if (state.phase === 'preparing' && state.wantPlay && event.allRequiredReady) {
          const nextState = startNow(state.position, event.maxRttMs, false);
          return {
            state: {
              ...nextState,
              noHoldUntil: now + LIMITS.NO_HOLD_COOLDOWN_MS,
            },
            effects,
          };
        }
        return { state, effects };
      }

      if (state.phase !== 'playing') {
        return { state, effects };
      }

      if (now >= state.noHoldUntil && event.waitForPartner) {
        const expected = getExpectedPosition(state, now);
        const nextVersion = state.version + 1;

        effects.push({
          type: 'broadcast_hold',
          mediaId: state.mediaId,
          version: nextVersion,
          by: event.pid,
          canContinue: true,
        });
        effects.push({
          type: 'add_timer',
          kind: 'barrier',
          key: 'room',
          dueAt: now + LIMITS.STALL_HOLD_TIMEOUT_MS,
          payload: { version: nextVersion },
        });

        return {
          state: {
            ...state,
            phase: 'preparing',
            wantPlay: true,
            position: expected,
            version: nextVersion,
            updatedAt: now,
          },
          effects,
        };
      }

      return { state, effects };
    }

    case 'sync.continue': {
      if (state.phase === 'preparing' && state.wantPlay) {
        const nextState = startNow(state.position, event.maxRttMs, false);
        return {
          state: {
            ...nextState,
            noHoldUntil: now + LIMITS.NO_HOLD_COOLDOWN_MS,
          },
          effects,
        };
      }
      return { state, effects };
    }

    case 'sync.ended': {
      if (event.mediaId !== state.mediaId || state.phase !== 'playing') {
        return { state, effects };
      }

      const rawElapsed = Math.max(0, (now - state.startAt) / 1000);
      const maxSensible = event.duration && event.duration > 0 ? event.duration * 1.1 : rawElapsed;
      const watched = Math.round(Math.min(rawElapsed, maxSensible) * 100) / 100;
      const finalPos = event.duration !== undefined ? event.duration : state.position + rawElapsed;
      const nextVersion = state.version + 1;

      effects.push({
        type: 'finalize_history',
        mediaId: state.mediaId,
        pos: finalPos,
        watchedSeconds: watched > 1 ? watched : 0,
      });
      effects.push({
        type: 'broadcast_pause',
        mediaId: state.mediaId,
        version: nextVersion,
        pos: finalPos,
        breakBy: null,
      });
      effects.push({ type: 'trigger_queue', mediaId: state.mediaId });

      return {
        state: {
          ...state,
          phase: 'paused',
          wantPlay: false,
          position: finalPos,
          version: nextVersion,
          updatedAt: now,
        },
        effects,
      };
    }

    case 'drop_pause': {
      if (state.phase !== 'playing') {
        return { state, effects };
      }

      const expected = getExpectedPosition(state, now);
      const nextVersion = state.version + 1;

      effects.push({
        type: 'broadcast_pause',
        mediaId: state.mediaId,
        version: nextVersion,
        pos: expected,
        breakBy: null,
      });

      return {
        state: {
          ...state,
          phase: 'paused',
          wantPlay: false,
          position: expected,
          version: nextVersion,
          resumeOnReturn: event.pid,
          updatedAt: now,
        },
        effects,
      };
    }

    case 'partner_return': {
      if (state.resumeOnReturn === event.pid) {
        const nextVersion = state.version + 1;
        effects.push({
          type: 'add_timer',
          kind: 'barrier',
          key: 'room',
          dueAt: now + LIMITS.BARRIER_TIMEOUT_MS,
          payload: { version: nextVersion },
        });
        effects.push({
          type: 'broadcast_prepare',
          mediaId: state.mediaId,
          version: nextVersion,
          pos: state.position,
        });

        return {
          state: {
            ...state,
            phase: 'preparing',
            wantPlay: true,
            version: nextVersion,
            resumeOnReturn: null,
            updatedAt: now,
          },
          effects,
        };
      }
      return { state, effects };
    }

    case 'cmd.break': {
      if (event.on) {
        const expected = state.phase === 'playing' ? getExpectedPosition(state, now) : state.position;
        const nextVersion = state.version + 1;

        effects.push({ type: 'cancel_timer', kind: 'barrier', key: 'room' });
        effects.push({
          type: 'broadcast_pause',
          mediaId: state.mediaId,
          version: nextVersion,
          pos: expected,
          breakBy: event.pid,
        });

        return {
          state: {
            ...state,
            phase: 'paused',
            wantPlay: false,
            position: expected,
            version: nextVersion,
            breakBy: event.pid,
            updatedAt: now,
          },
          effects,
        };
      } else {
        // Break ends ("I'm back")
        const nextVersion = state.version + 1;

        if (event.hasMedia === false) {
          effects.push({ type: 'cancel_timer', kind: 'barrier', key: 'room' });
          effects.push({
            type: 'broadcast_pause',
            mediaId: state.mediaId,
            version: nextVersion,
            pos: state.position,
            breakBy: null,
          });
          return {
            state: {
              ...state,
              phase: 'paused',
              wantPlay: false,
              version: nextVersion,
              breakBy: null,
              updatedAt: now,
            },
            effects,
          };
        }

        if (event.allRequiredReady) {
          return {
            state: startNow(state.position, event.maxRttMs, countdown),
            effects,
          };
        }

        effects.push({
          type: 'add_timer',
          kind: 'barrier',
          key: 'room',
          dueAt: now + LIMITS.BARRIER_TIMEOUT_MS,
          payload: { version: nextVersion },
        });
        effects.push({
          type: 'broadcast_prepare',
          mediaId: state.mediaId,
          version: nextVersion,
          pos: state.position,
        });

        return {
          state: {
            ...state,
            phase: 'preparing',
            wantPlay: true,
            version: nextVersion,
            breakBy: null,
            updatedAt: now,
          },
          effects,
        };
      }
    }

    case 'cmd.resync': {
      const expected = getExpectedPosition(state, now);
      if (state.phase === 'playing') {
        effects.push({
          type: 'broadcast_start',
          mediaId: state.mediaId,
          version: state.version,
          pos: expected,
          startAt: now,
          countdown: false,
        });
      } else {
        effects.push({
          type: 'broadcast_pause',
          mediaId: state.mediaId,
          version: state.version,
          pos: expected,
          breakBy: state.breakBy,
        });
      }
      return { state, effects };
    }

    default:
      return { state, effects };
  }
}
