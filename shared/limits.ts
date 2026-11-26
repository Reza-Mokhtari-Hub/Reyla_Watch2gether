/**
 * Core limits, durations, and rate limits for ReyLa.
 * All timer durations can be scaled via timeScale for testing.
 */

export const LIMITS = {
  // Timer durations (base in milliseconds)
  BARRIER_TIMEOUT_MS: 6_000,
  STALL_HOLD_TIMEOUT_MS: 20_000,
  DROP_PAUSE_MS: 6_000,
  SEAT_RELEASE_MS: 10 * 60 * 1_000, // 10 minutes
  SESSION_RESET_MS: 15 * 60 * 1_000, // 15 minutes
  NEXT_TIMER_MS: 10_000, // 10 seconds auto-advance
  NO_HOLD_COOLDOWN_MS: 10_000,

  // Client heartbeat
  CLIENT_PING_INTERVAL_MS: 25_000,
  CLIENT_PONG_TIMEOUT_MS: 8_000,

  // Rate limits per connection
  RATE_LIMITS: {
    CHAT: { count: 5, windowMs: 3_000 },
    REACTIONS: { count: 5, windowMs: 1_000 },
    COMMANDS: { count: 10, windowMs: 1_000 },
    SIGNALING: { count: 60, windowMs: 1_000 },
  },

  // Auth / Login throttle
  LOGIN_THROTTLE: {
    IP_WINDOW_MS: 10 * 60 * 1_000, // 10 minutes
    IP_MAX_FAILS: 5,
    IP_LOCK_MS: 15 * 60 * 1_000, // 15 minutes
    GLOBAL_WINDOW_MS: 60 * 60 * 1_000, // 1 hour
    GLOBAL_MAX_FAILS: 40,
    GLOBAL_LOCK_MS: 5 * 60 * 1_000, // 5 minutes
  },

  // Storage / entity caps
  MAX_CHAT_MESSAGES: 1_000,
  MAX_PLAYLISTS: 50,
  MAX_ITEMS_PER_PLAYLIST: 500,
  MAX_BULK_ITEMS: 100,
  MAX_FRAME_SIZE: 256 * 1024, // 256 KB
  MAX_SUBTITLE_FILE_SIZE: 1024 * 1024, // 1 MB
  MAX_SUBTITLE_CHUNK_SIZE: 128 * 1024, // 128 KB
  MAX_IMPORT_SIZE: 5 * 1024 * 1024, // 5 MB

  // Sessions
  SESSION_MAX_AGE_SEC: 90 * 24 * 60 * 60, // 90 days
  SESSION_REFRESH_AFTER_SEC: 24 * 60 * 60, // 1 day
} as const;

/**
 * Returns duration scaled by timeScale (e.g. timeScale=0.01 makes 10m into 6s)
 */
export function scaleDuration(baseMs: number, timeScale: number = 1): number {
  const scale = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;
  return Math.max(100, Math.round(baseMs * scale));
}
