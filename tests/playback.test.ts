import { describe, it, expect } from 'vitest';
import { reducePlayback, createInitialPlaybackState } from '../worker/playback';

describe('playback reducer', () => {
  it('handles cmd.play: fast path when ready, barrier path when not', () => {
    const initial = createInitialPlaybackState();
    const now = 10000;

    // Fast path: all required ready
    const fastResult = reducePlayback(
      initial,
      { type: 'cmd.play', pos: 0, allRequiredReady: true, maxRttMs: 100 },
      now
    );
    expect(fastResult.state.phase).toBe('playing');
    expect(fastResult.state.startAt).toBeGreaterThan(now);
    expect(fastResult.effects.some((e) => e.type === 'broadcast_start')).toBe(true);

    // Barrier path: not ready
    const barrierResult = reducePlayback(
      initial,
      { type: 'cmd.play', pos: 10, allRequiredReady: false },
      now
    );
    expect(barrierResult.state.phase).toBe('preparing');
    expect(barrierResult.state.wantPlay).toBe(true);
    expect(barrierResult.state.position).toBe(10);
    expect(barrierResult.effects.some((e) => e.type === 'add_timer' && e.kind === 'barrier')).toBe(true);
  });

  it('handles sync.ready transition to playing when all required become ready', () => {
    let state = createInitialPlaybackState();
    const now = 20000;

    // Enter preparing
    const prep = reducePlayback(state, { type: 'cmd.play', pos: 0, allRequiredReady: false }, now);
    state = prep.state;

    // Receive sync.ready with allRequiredReady = true
    const readyResult = reducePlayback(
      state,
      { type: 'sync.ready', mediaId: state.mediaId, allRequiredReady: true, maxRttMs: 120 },
      now + 200
    );
    expect(readyResult.state.phase).toBe('playing');
    expect(readyResult.effects.some((e) => e.type === 'broadcast_start')).toBe(true);
  });

  it('handles barrier timeout starting anyway', () => {
    let state = createInitialPlaybackState();
    const now = 30000;
    const prep = reducePlayback(state, { type: 'cmd.play', pos: 5, allRequiredReady: false }, now);
    state = prep.state;

    const timeoutResult = reducePlayback(
      state,
      { type: 'barrier_timeout', version: state.version, maxRttMs: 200 },
      now + 6000
    );
    expect(timeoutResult.state.phase).toBe('playing');
    expect(timeoutResult.state.position).toBe(5);
  });

  it('handles cmd.pause and accumulates watched seconds', () => {
    let state = createInitialPlaybackState();
    const now = 40000;
    // Set to playing at startAt 40000
    state = {
      ...state,
      phase: 'playing',
      wantPlay: true,
      position: 10,
      startAt: now,
      version: 2,
    };

    // Pause 5 seconds later
    const pauseResult = reducePlayback(state, { type: 'cmd.pause', pos: 15 }, now + 5000);
    expect(pauseResult.state.phase).toBe('paused');
    expect(pauseResult.state.position).toBe(15);
    expect(pauseResult.effects.some((e) => e.type === 'accumulate_watched')).toBe(true);
    expect(pauseResult.effects.some((e) => e.type === 'broadcast_pause')).toBe(true);
  });

  it('handles stall hold and sync.continue', () => {
    let state = createInitialPlaybackState();
    const now = 50000;
    state = {
      ...state,
      phase: 'playing',
      wantPlay: true,
      position: 20,
      startAt: now,
      version: 2,
    };

    const stallResult = reducePlayback(
      state,
      { type: 'sync.stall', mediaId: state.mediaId, on: true, pid: 2, waitForPartner: true },
      now + 2000
    );
    expect(stallResult.state.phase).toBe('preparing');
    expect(stallResult.effects.some((e) => e.type === 'broadcast_hold')).toBe(true);

    // sync.continue resumes
    const continueResult = reducePlayback(stallResult.state, { type: 'sync.continue' }, now + 3000);
    expect(continueResult.state.phase).toBe('playing');
    expect(continueResult.state.noHoldUntil).toBeGreaterThan(now + 3000);
  });

  it('handles drop_pause and partner_return recovery', () => {
    let state = createInitialPlaybackState();
    const now = 60000;
    state = {
      ...state,
      phase: 'playing',
      wantPlay: true,
      position: 30,
      startAt: now,
      version: 2,
    };

    // Partner 2 drops
    const dropResult = reducePlayback(state, { type: 'drop_pause', pid: 2 }, now + 4000);
    expect(dropResult.state.phase).toBe('paused');
    expect(dropResult.state.resumeOnReturn).toBe(2);

    // Partner 2 returns
    const returnResult = reducePlayback(dropResult.state, { type: 'partner_return', pid: 2 }, now + 10000);
    expect(returnResult.state.phase).toBe('preparing');
    expect(returnResult.state.resumeOnReturn).toBeNull();
    expect(returnResult.effects.some((e) => e.type === 'broadcast_prepare')).toBe(true);
  });

  it('handles coffee break (cmd.break)', () => {
    let state = createInitialPlaybackState();
    const now = 70000;
    state = {
      ...state,
      phase: 'playing',
      wantPlay: true,
      position: 50,
      startAt: now,
      version: 2,
    };

    const breakOn = reducePlayback(state, { type: 'cmd.break', on: true, pid: 1 }, now + 1000);
    expect(breakOn.state.phase).toBe('paused');
    expect(breakOn.state.breakBy).toBe(1);

    const breakOff = reducePlayback(breakOn.state, { type: 'cmd.break', on: false, pid: 1 }, now + 5000);
    expect(breakOff.state.phase).toBe('preparing');
    expect(breakOff.state.breakBy).toBeNull();
  });

  it('handles cmd.media by emitting broadcast_media and resetting state', () => {
    const initial = createInitialPlaybackState();
    const now = 80000;
    const media = {
      id: 2,
      kind: 'url' as const,
      title: 'Interstellar',
      url: 'https://cdn.example.com/movie.mp4',
      duration: 0,
    };

    const res = reducePlayback(initial, { type: 'cmd.media', media }, now);
    expect(res.state.mediaId).toBe(initial.mediaId + 1);
    expect(res.state.phase).toBe('paused');
    expect(res.state.position).toBe(0);

    const mediaEffect = res.effects.find((e) => e.type === 'broadcast_media');
    expect(mediaEffect).toBeDefined();
    if (mediaEffect && mediaEffect.type === 'broadcast_media') {
      expect(mediaEffect.media.title).toBe('Interstellar');
      expect(mediaEffect.playback.mediaId).toBe(initial.mediaId + 1);
    }
  });

  it('handles cmd.resync by emitting broadcast_start when playing and broadcast_pause when paused', () => {
    const base = createInitialPlaybackState();
    const now = 90000;

    const playingState = {
      ...base,
      mediaId: 1,
      phase: 'playing' as const,
      wantPlay: true,
      position: 40,
      startAt: now - 5000,
      version: 3,
    };
    const resPlaying = reducePlayback(playingState, { type: 'cmd.resync' }, now);
    expect(resPlaying.effects.some((e) => e.type === 'broadcast_start')).toBe(true);
    expect(resPlaying.effects.some((e) => e.type === 'broadcast_pause')).toBe(false);

    const pausedState = {
      ...base,
      mediaId: 1,
      phase: 'paused' as const,
      wantPlay: false,
      position: 45,
      startAt: 0,
      version: 4,
    };
    const resPaused = reducePlayback(pausedState, { type: 'cmd.resync' }, now);
    expect(resPaused.effects.some((e) => e.type === 'broadcast_pause')).toBe(true);
    expect(resPaused.effects.some((e) => e.type === 'broadcast_start')).toBe(false);
  });

  it('handles cmd.break fast resume when ready and clean exit when no media is loaded', () => {
    const base = createInitialPlaybackState();
    const now = 100000;

    const pausedOnBreak = {
      ...base,
      phase: 'paused' as const,
      wantPlay: false,
      position: 120,
      breakBy: 1,
      version: 5,
    };

    // Returning from break when all seats are ready starts playing immediately and clears breakBy
    const fastResume = reducePlayback(
      pausedOnBreak,
      { type: 'cmd.break', on: false, pid: 1, hasMedia: true, allRequiredReady: true, maxRttMs: 80 },
      now
    );
    expect(fastResume.state.phase).toBe('playing');
    expect(fastResume.state.breakBy).toBeNull();
    expect(fastResume.effects.some((e) => e.type === 'broadcast_start')).toBe(true);

    // Returning from break when no media is loaded simply clears breakBy and stays paused
    const emptyClear = reducePlayback(
      pausedOnBreak,
      { type: 'cmd.break', on: false, pid: 2, hasMedia: false, allRequiredReady: true },
      now
    );
    expect(emptyClear.state.phase).toBe('paused');
    expect(emptyClear.state.breakBy).toBeNull();
    expect(emptyClear.effects.some((e) => e.type === 'broadcast_pause')).toBe(true);
  });

  it('handles stall recovery when buffering clears and clears ready flags on live seek', () => {
    const base = createInitialPlaybackState();
    const now = 110000;

    const playing = {
      ...base,
      phase: 'playing' as const,
      wantPlay: true,
      position: 50,
      startAt: now - 10000,
      version: 3,
    };

    // Live seek enters preparing and resets ready flags so peers wait for target keyframe
    const seekRes = reducePlayback(playing, { type: 'cmd.seek', pos: 240, duration: 600 }, now);
    expect(seekRes.state.phase).toBe('preparing');
    expect(seekRes.state.position).toBe(240);
    expect(seekRes.effects.some((e) => e.type === 'clear_ready_flags')).toBe(true);

    // Stall hold -> buffering clears -> resumes playing with cooldown
    const stalled = reducePlayback(
      playing,
      { type: 'sync.stall', mediaId: playing.mediaId, on: true, pid: 2, waitForPartner: true },
      now + 1000
    );
    expect(stalled.state.phase).toBe('preparing');

    const cleared = reducePlayback(
      stalled.state,
      { type: 'sync.stall', mediaId: stalled.state.mediaId, on: false, pid: 2, waitForPartner: true, allRequiredReady: true, maxRttMs: 90 },
      now + 3000
    );
    expect(cleared.state.phase).toBe('playing');
    expect(cleared.state.noHoldUntil).toBeGreaterThan(now + 3000);
    expect(cleared.effects.some((e) => e.type === 'broadcast_start')).toBe(true);

    // Clearing media (e.g. stopping screen share) broadcasts null media
    const stoppedShare = reducePlayback(playing, { type: 'cmd.media', media: null }, now + 4000);
    expect(stoppedShare.state.phase).toBe('paused');
    const nullBroadcast = stoppedShare.effects.find((e) => e.type === 'broadcast_media');
    expect(nullBroadcast && nullBroadcast.type === 'broadcast_media' ? nullBroadcast.media : 'wrong').toBeNull();
  });

  it('handles sync.ended by computing capped watchedSeconds, finalizing history, and triggering queue', () => {
    const base = createInitialPlaybackState();
    const now = 200000;
    const playing = {
      ...base,
      mediaId: 9,
      phase: 'playing' as const,
      wantPlay: true,
      position: 0,
      startAt: now - 125_000, // 125s elapsed
      version: 6,
    };

    const endedRes = reducePlayback(
      playing,
      { type: 'sync.ended', mediaId: 9, duration: 100 },
      now
    );

    expect(endedRes.state.phase).toBe('paused');
    expect(endedRes.state.wantPlay).toBe(false);
    expect(endedRes.state.position).toBe(100);
    expect(endedRes.effects.some((e) => e.type === 'broadcast_pause')).toBe(true);
    expect(endedRes.effects.some((e) => e.type === 'trigger_queue')).toBe(true);

    const finEffect = endedRes.effects.find((e) => e.type === 'finalize_history');
    expect(finEffect).toBeDefined();
    if (finEffect && finEffect.type === 'finalize_history') {
      expect(finEffect.watchedSeconds).toBeGreaterThan(0);
      expect(finEffect.watchedSeconds).toBeLessThanOrEqual(110); // capped at duration * 1.1
    }
  });
});

