/**
 * Chat persistence and per-connection rate-limiting for ReyLa.
 */

import { LIMITS } from '../shared/limits';
import type { ChatMessage } from '../shared/protocol';
import { queryOne } from './db';

export class ConnectionRateLimiter {
  private chatWindow: number[] = [];
  private reactWindow: number[] = [];
  private cmdWindow: number[] = [];
  private signalWindow: number[] = [];

  private checkAndRecord(window: number[], max: number, windowMs: number, now: number): boolean {
    const threshold = now - windowMs;
    // purge expired
    while (window.length > 0 && window[0] <= threshold) {
      window.shift();
    }
    if (window.length >= max) {
      return false; // exceeded
    }
    window.push(now);
    return true;
  }

  public allowChat(now: number = Date.now()): boolean {
    return this.checkAndRecord(
      this.chatWindow,
      LIMITS.RATE_LIMITS.CHAT.count,
      LIMITS.RATE_LIMITS.CHAT.windowMs,
      now
    );
  }

  public allowReact(now: number = Date.now()): boolean {
    return this.checkAndRecord(
      this.reactWindow,
      LIMITS.RATE_LIMITS.REACTIONS.count,
      LIMITS.RATE_LIMITS.REACTIONS.windowMs,
      now
    );
  }

  public allowCommand(now: number = Date.now()): boolean {
    return this.checkAndRecord(
      this.cmdWindow,
      LIMITS.RATE_LIMITS.COMMANDS.count,
      LIMITS.RATE_LIMITS.COMMANDS.windowMs,
      now
    );
  }

  public allowSignal(now: number = Date.now()): boolean {
    return this.checkAndRecord(
      this.signalWindow,
      LIMITS.RATE_LIMITS.SIGNALING.count,
      LIMITS.RATE_LIMITS.SIGNALING.windowMs,
      now
    );
  }
}

/**
 * Appends a chat message to SQLite and trims to the last 1,000 messages.
 */
export function appendChatMessage(
  sql: any,
  profileId: 1 | 2,
  text: string,
  ts: number = Date.now()
): ChatMessage {
  const cleanText = text.trim().slice(0, 500);
  sql.exec('INSERT INTO chat (profile_id, text, ts) VALUES (?, ?, ?)', profileId, cleanText, ts);
  const row = queryOne(sql.exec('SELECT last_insert_rowid() as id'));
  const id = Number(row?.id || 1);

  // Trim to last 1,000
  sql.exec(
    `DELETE FROM chat WHERE id NOT IN (
      SELECT id FROM chat ORDER BY id DESC LIMIT ${LIMITS.MAX_CHAT_MESSAGES}
    )`
  );

  return {
    id,
    profileId,
    text: cleanText,
    ts,
  };
}

/**
 * Retrieves the most recent chat messages (up to limit) in chronological order.
 */
export function getRecentChat(sql: any, limit: number = 100): ChatMessage[] {
  const rows = sql
    .exec(
      `SELECT id, profile_id, text, ts FROM (
        SELECT id, profile_id, text, ts FROM chat ORDER BY id DESC LIMIT ?
      ) ORDER BY id ASC`,
      limit
    )
    .toArray();

  return rows.map((r: any) => ({
    id: Number(r.id),
    profileId: Number(r.profile_id) as 1 | 2,
    text: String(r.text),
    ts: Number(r.ts),
  }));
}

/**
 * Clears all chat messages.
 */
export function clearAllChat(sql: any): void {
  sql.exec('DELETE FROM chat');
}
