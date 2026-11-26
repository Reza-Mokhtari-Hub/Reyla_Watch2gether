/**
 * Pure synchronization mathematics, clock estimators, drift controllers,
 * and sort key helpers for ReyLa.
 */

import type { PlaybackState } from './protocol';

export interface ClockSample {
  c1: number; // client send time
  s: number;  // server time
  c2: number; // client receive time
  rtt: number;
  offset: number; // server - client
}

/**
 * Computes a clock sample from a ping roundtrip
 */
export function computeClockSample(c1: number, s: number, c2: number): ClockSample {
  const rtt = Math.max(0, c2 - c1);
  const oneWay = rtt / 2;
  const offset = s - (c1 + oneWay);
  return { c1, s, c2, rtt, offset };
}

/**
 * Estimates clock offset from up to 10 recent samples.
 * Picks the samples with the lowest RTT and computes the median of the best 5 (or fewer).
 */
export function estimateClockOffset(samples: ClockSample[]): { offset: number; minRtt: number } {
  if (samples.length === 0) {
    return { offset: 0, minRtt: 0 };
  }

  // Sort ascending by RTT
  const sortedByRtt = [...samples].sort((a, b) => a.rtt - b.rtt);
  const bestSubset = sortedByRtt.slice(0, Math.min(5, sortedByRtt.length));

  // Compute median offset of best subset
  const offsets = bestSubset.map((s) => s.offset).sort((a, b) => a - b);
  const mid = Math.floor(offsets.length / 2);
  const medianOffset = offsets.length % 2 === 0
    ? (offsets[mid - 1] + offsets[mid]) / 2
    : offsets[mid];

  return {
    offset: Math.round(medianOffset),
    minRtt: bestSubset[0].rtt,
  };
}

/**
 * Computes the server's expected playback position in seconds at the given timestamp `now`.
 */
export function getExpectedPosition(playback: PlaybackState, now: number): number {
  if (playback.phase !== 'playing') {
    return Math.max(0, playback.position);
  }

  if (now <= playback.startAt) {
    return Math.max(0, playback.position);
  }

  const elapsedSec = (now - playback.startAt) / 1000;
  return Math.max(0, playback.position + elapsedSec);
}

/**
 * Computes start lead time in milliseconds for synchronous playback start.
 * lead = clamp(maxRTT/2 + 150, 250, 800) ms (+ 3000 ms with countdown)
 */
export function computeStartLead(maxRttMs: number, withCountdown: boolean = false): number {
  const halfRtt = Math.max(0, maxRttMs / 2);
  const baseLead = Math.min(800, Math.max(250, Math.round(halfRtt + 150)));
  return baseLead + (withCountdown ? 3000 : 0);
}

export type DriftAction =
  | { type: 'in_sync'; diff: number; rate: 1 }
  | { type: 'nudge'; diff: number; rate: number }
  | { type: 'hard_seek'; diff: number; target: number };

/**
 * Determines drift correction action based on actual vs expected playback time.
 * diff = actual - expected.
 * |diff| < 0.15s: in sync (rate 1.0)
 * 0.15s <= |diff| <= 1.5s: nudge rate by up to 6%
 * |diff| > 1.5s (or > 0.8s on YouTube): hard seek
 */
export function computeDriftAction(
  actual: number,
  expected: number,
  isYouTube: boolean = false
): DriftAction {
  const diff = actual - expected;
  const absDiff = Math.abs(diff);

  if (isYouTube) {
    if (absDiff <= 0.8) {
      return { type: 'in_sync', diff, rate: 1 };
    }
    return { type: 'hard_seek', diff, target: expected };
  }

  if (absDiff < 0.15) {
    return { type: 'in_sync', diff, rate: 1 };
  }

  if (absDiff <= 1.5) {
    // If actual > expected, actual is ahead, slow down (rate < 1).
    // If actual < expected, actual is behind, speed up (rate > 1).
    const maxNudge = 0.06;
    const nudgeMagnitude = Math.min(maxNudge, absDiff * 0.04);
    const rate = diff > 0 ? 1 - nudgeMagnitude : 1 + nudgeMagnitude;
    return { type: 'nudge', diff, rate: Number(rate.toFixed(3)) };
  }

  return { type: 'hard_seek', diff, target: expected };
}

/**
 * Calculates a new sort key midpoint between two existing keys.
 */
export function getSortKeyMidpoint(before?: number, after?: number): number {
  if (before === undefined && after === undefined) {
    return 1000.0;
  }
  if (before === undefined) {
    return after! - 1000.0;
  }
  if (after === undefined) {
    return before + 1000.0;
  }
  return (before + after) / 2;
}

/**
 * Checks if a gap between two sort keys is too small and requires rebalancing.
 */
export function needsRebalance(before: number, after: number): boolean {
  return Math.abs(after - before) < 1e-6;
}

/**
 * Rebalances a list of items by assigning evenly spaced sort keys (1000, 2000, 3000, ...).
 */
export function rebalanceSortKeys<T extends { sortKey: number }>(items: T[]): { id: any; sortKey: number }[] {
  const sorted = [...items].sort((a, b) => a.sortKey - b.sortKey);
  return sorted.map((item, idx) => ({
    id: (item as any).id,
    sortKey: (idx + 1) * 1000,
  }));
}
