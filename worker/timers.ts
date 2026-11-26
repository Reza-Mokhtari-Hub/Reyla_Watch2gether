/**
 * Durable Object Alarm and Timers coordinator for ReyLa.
 * Manages the SQLite `timers` table and schedules DO alarms.
 */

import { scaleDuration } from '../shared/limits';
import { queryOne } from './db';

export interface TimerRow {
  kind: string;
  key: string;
  due_at: number;
  payload: string | null;
}

export class TimerManager {
  constructor(
    private sql: any,
    private storage: DurableObjectStorage,
    private timeScale: number = 1
  ) {}

  public setTimeScale(scale: number) {
    this.timeScale = scale;
  }

  public getTimeScale(): number {
    return this.timeScale;
  }

  /**
   * Adds or replaces a timer. Calculates dueAt using timeScale if given base duration.
   */
  public async addTimer(kind: string, key: string, dueAt: number, payload?: any): Promise<void> {
    const payloadStr = payload !== undefined ? JSON.stringify(payload) : null;
    this.sql.exec(
      'INSERT INTO timers (kind, key, due_at, payload) VALUES (?, ?, ?, ?) ON CONFLICT(kind, key) DO UPDATE SET due_at = excluded.due_at, payload = excluded.payload',
      kind,
      key,
      dueAt,
      payloadStr
    );
    await this.rearmAlarm();
  }

  /**
   * Adds a timer using base milliseconds, automatically applying timeScale.
   */
  public async addTimerScaled(kind: string, key: string, baseDurationMs: number, payload?: any): Promise<void> {
    const scaledMs = scaleDuration(baseDurationMs, this.timeScale);
    const dueAt = Date.now() + scaledMs;
    await this.addTimer(kind, key, dueAt, payload);
  }

  /**
   * Cancels a specific timer.
   */
  public async cancelTimer(kind: string, key: string): Promise<void> {
    this.sql.exec('DELETE FROM timers WHERE kind = ? AND key = ?', kind, key);
    await this.rearmAlarm();
  }

  /**
   * Cancels all timers of a specific kind.
   */
  public async cancelTimersByKind(kind: string): Promise<void> {
    this.sql.exec('DELETE FROM timers WHERE kind = ?', kind);
    await this.rearmAlarm();
  }

  /**
   * Rearms the single DO alarm to MIN(due_at) or deletes the alarm if no timers remain.
   */
  public async rearmAlarm(): Promise<void> {
    const row = queryOne(this.sql.exec('SELECT MIN(due_at) as min_due FROM timers'));
    const minDue = row && row.min_due !== null ? Number(row.min_due) : null;

    const currentAlarm = await this.storage.getAlarm();

    if (minDue === null) {
      if (currentAlarm !== null) {
        await this.storage.deleteAlarm();
      }
      return;
    }

    // Only update alarm if changed or not set
    if (currentAlarm === null || currentAlarm !== minDue) {
      await this.storage.setAlarm(minDue);
    }
  }

  /**
   * Fetches all timers due at or before `now` and removes them from SQLite.
   */
  public popDueTimers(now: number): TimerRow[] {
    const rows = this.sql.exec('SELECT kind, key, due_at, payload FROM timers WHERE due_at <= ?', now).toArray();
    if (rows.length > 0) {
      this.sql.exec('DELETE FROM timers WHERE due_at <= ?', now);
    }
    return rows.map((r: any) => ({
      kind: r.kind,
      key: r.key,
      due_at: Number(r.due_at),
      payload: r.payload,
    }));
  }
}
