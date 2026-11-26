/**
 * Client clock synchronization service for ReyLa.
 * Estimates clock offset using low-RTT ping/pong samples.
 */

import { computeClockSample, estimateClockOffset, type ClockSample } from '../../shared/syncMath';

export class ClockSync {
  private samples: ClockSample[] = [];
  private offset: number = 0;
  private minRtt: number = 0;

  /**
   * Seeds an approximate clock offset from welcome.serverNow before the first ping/pong completes.
   */
  public seedOffset(serverNow: number): void {
    if (this.samples.length === 0 && Number.isFinite(serverNow)) {
      this.offset = Math.round(serverNow - Date.now());
    }
  }

  public recordSample(c1: number, serverTime: number, c2: number): void {
    const sample = computeClockSample(c1, serverTime, c2);

    // Reject extreme RTT spikes caused by mobile tab suspension once we have calibrated baseline samples
    if (this.samples.length >= 2 && sample.rtt > 2500) {
      return;
    }

    this.samples.push(sample);

    // Keep up to 15 recent valid samples
    if (this.samples.length > 15) {
      this.samples.shift();
    }

    const estimate = estimateClockOffset(this.samples);
    this.offset = estimate.offset;
    this.minRtt = estimate.minRtt;
  }

  public serverNow(): number {
    return Date.now() + this.offset;
  }

  public getOffset(): number {
    return this.offset;
  }

  public getMinRtt(): number {
    return this.minRtt;
  }

  public getSampleCount(): number {
    return this.samples.length;
  }

  public reset(): void {
    this.samples = [];
    this.offset = 0;
    this.minRtt = 0;
  }
}

export const clientClock = new ClockSync();
