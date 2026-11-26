import { describe, it, expect } from 'vitest';
import {
  computeClockSample,
  estimateClockOffset,
  getExpectedPosition,
  computeStartLead,
  computeDriftAction,
  getSortKeyMidpoint,
  needsRebalance,
  rebalanceSortKeys,
} from '../shared/syncMath';
import type { PlaybackState } from '../shared/protocol';

describe('syncMath', () => {
  it('computes clock samples and estimates median offset accurately', () => {
    // Client sends at 1000, server sees at 1050, client receives at 1100 -> RTT 100, oneWay 50, offset 0
    const sample1 = computeClockSample(1000, 1050, 1100);
    expect(sample1.rtt).toBe(100);
    expect(sample1.offset).toBe(0);

    // Client at 2000, server at 2150, client receives at 2100 -> RTT 100, oneWay 50, offset +100
    const sample2 = computeClockSample(2000, 2150, 2100);
    expect(sample2.offset).toBe(100);

    const samples = [
      computeClockSample(1000, 1100, 1100), // RTT 100, offset 50
      computeClockSample(1000, 1105, 1110), // RTT 110, offset 50
      computeClockSample(1000, 1102, 1104), // RTT 104, offset 50
    ];
    const estimate = estimateClockOffset(samples);
    expect(estimate.offset).toBe(50);
    expect(estimate.minRtt).toBe(100);
  });

  it('computes expected playback position correctly in all phases', () => {
    const pausedState: PlaybackState = {
      mediaId: 1,
      phase: 'paused',
      wantPlay: false,
      position: 45.5,
      startAt: 0,
      version: 1,
      noHoldUntil: 0,
      resumeOnReturn: null,
      breakBy: null,
      updatedAt: 1000,
    };
    expect(getExpectedPosition(pausedState, 5000)).toBe(45.5);

    const playingState: PlaybackState = {
      mediaId: 1,
      phase: 'playing',
      wantPlay: true,
      position: 10.0,
      startAt: 2000,
      version: 2,
      noHoldUntil: 0,
      resumeOnReturn: null,
      breakBy: null,
      updatedAt: 2000,
    };

    // Before startAt
    expect(getExpectedPosition(playingState, 1500)).toBe(10.0);
    // 3 seconds after startAt (at 5000 ms)
    expect(getExpectedPosition(playingState, 5000)).toBe(13.0);
  });

  it('computes start lead with and without countdown', () => {
    // maxRtt 100 -> lead = clamp(50 + 150, 250, 800) = 250
    expect(computeStartLead(100, false)).toBe(250);
    // with countdown (+3000)
    expect(computeStartLead(100, true)).toBe(3250);

    // maxRtt 1000 -> 500 + 150 = 650
    expect(computeStartLead(1000, false)).toBe(650);
  });

  it('computes drift actions: in_sync, nudge, and hard_seek', () => {
    // Within 0.15s: in sync
    const syncAction = computeDriftAction(10.05, 10.0);
    expect(syncAction.type).toBe('in_sync');
    expect(syncAction.rate).toBe(1);

    // Between 0.15s and 1.5s: nudge
    const nudgeAhead = computeDriftAction(10.5, 10.0);
    expect(nudgeAhead.type).toBe('nudge');
    expect(nudgeAhead.rate).toBeLessThan(1); // slow down

    const nudgeBehind = computeDriftAction(9.5, 10.0);
    expect(nudgeBehind.type).toBe('nudge');
    expect(nudgeBehind.rate).toBeGreaterThan(1); // speed up

    // Greater than 1.5s: hard seek
    const hardSeek = computeDriftAction(15.0, 10.0);
    expect(hardSeek.type).toBe('hard_seek');
    if (hardSeek.type === 'hard_seek') {
      expect(hardSeek.target).toBe(10.0);
    }

    // YouTube: hard seek when > 0.8s
    const ytHardSeek = computeDriftAction(11.0, 10.0, true);
    expect(ytHardSeek.type).toBe('hard_seek');
  });

  it('computes sort key midpoints and rebalancing', () => {
    expect(getSortKeyMidpoint(undefined, undefined)).toBe(1000.0);
    expect(getSortKeyMidpoint(1000, undefined)).toBe(2000.0);
    expect(getSortKeyMidpoint(undefined, 2000)).toBe(1000.0);
    expect(getSortKeyMidpoint(1000, 2000)).toBe(1500.0);

    expect(needsRebalance(1.0000001, 1.0000002)).toBe(true);
    expect(needsRebalance(1000, 2000)).toBe(false);

    const items = [
      { id: 'a', sortKey: 1.0000001 },
      { id: 'b', sortKey: 1.0000002 },
      { id: 'c', sortKey: 1.0000003 },
    ];
    const rebalanced = rebalanceSortKeys(items);
    expect(rebalanced[0].sortKey).toBe(1000);
    expect(rebalanced[1].sortKey).toBe(2000);
    expect(rebalanced[2].sortKey).toBe(3000);
  });
});
