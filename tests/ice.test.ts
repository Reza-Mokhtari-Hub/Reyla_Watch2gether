import { describe, it, expect } from 'vitest';
import { analyzeIceServers, getIceServersWithMeta, DEFAULT_STUN_SERVERS } from '../worker/ice';
import type { Env } from '../worker/env';

describe('ICE / TURN configuration', () => {
  it('detects STUN-only fallback accurately', () => {
    const summary = analyzeIceServers(DEFAULT_STUN_SERVERS);
    expect(summary.hasStun).toBe(true);
    expect(summary.hasTurn).toBe(false);
    expect(summary.transports.udp).toBe(false);
    expect(summary.transports.tcp).toBe(false);
    expect(summary.transports.tls443).toBe(false);
  });

  it('detects TURN UDP, TCP, and TLS 443 transports', () => {
    const summary = analyzeIceServers([
      ...DEFAULT_STUN_SERVERS,
      {
        urls: [
          'turn:relay.example.com:3478?transport=udp',
          'turn:relay.example.com:3478?transport=tcp',
          'turns:relay.example.com:443?transport=tcp',
        ],
        username: 'u',
        credential: 'p',
      },
    ]);

    expect(summary.hasStun).toBe(true);
    expect(summary.hasTurn).toBe(true);
    expect(summary.transports.udp).toBe(true);
    expect(summary.transports.tcp).toBe(true);
    expect(summary.transports.tls443).toBe(true);
  });

  it('builds static TURN servers from env while filtering invalid schemes', async () => {
    const env = {
      ROOM: {} as DurableObjectNamespace,
      TURN_URLS: ' "turn:1.2.3.4:3478?transport=udp, turns:1.2.3.4:443?transport=tcp\nhttp://ignored.invalid" ',
      TURN_USERNAME: 'reyla-user',
      TURN_CREDENTIAL: 'reyla-secret',
    } as Env;

    const { iceServers, meta } = await getIceServersWithMeta(env);
    expect(meta.hasTurn).toBe(true);
    expect(meta.transports.udp).toBe(true);
    expect(meta.transports.tls443).toBe(true);
    expect(meta.configured.staticTurn).toBe(true);
    expect(meta.configured.cloudflareTurn).toBe(false);
    expect(meta.providers).toContain('static-turn');
    expect(iceServers.some((s) => Array.isArray(s.urls) && s.urls.includes('turns:1.2.3.4:443?transport=tcp'))).toBe(true);
  });

  it('reports incomplete Cloudflare TURN configuration clearly without crashing', async () => {
    const env = {
      ROOM: {} as DurableObjectNamespace,
      TURN_KEY_ID: 'only-key-id-no-token',
    } as Env;

    const { meta } = await getIceServersWithMeta(env);
    expect(meta.hasTurn).toBe(false);
    expect(meta.configured.cloudflareTurn).toBe(false);
    expect(meta.errors.length).toBe(1);
    expect(meta.errors[0]).toContain('TURN_KEY_API_TOKEN');
  });

  it('recognizes CF_TURN_KEY_ID and CF_TURN_API_TOKEN aliases', async () => {
    const env = {
      ROOM: {} as DurableObjectNamespace,
      CF_TURN_KEY_ID: 'cf-alias-key-id',
    } as Env;

    const { meta } = await getIceServersWithMeta(env);
    expect(meta.configured.cloudflareTurn).toBe(false);
    expect(meta.errors.length).toBe(1);
    expect(meta.errors[0]).toContain('CF_TURN_API_TOKEN');
  });

  it('validates minimal 3-secret production setup (SITE_PASSWORD + TURN_KEY_ID + TURN_KEY_API_TOKEN)', async () => {
    const { getRuntimeIntegrationStatus } = await import('../worker/security');
    const status = getRuntimeIntegrationStatus({
      APP_ENV: 'production',
      SITE_PASSWORD: 'strong-secret-password-2026',
      TURN_KEY_ID: 'cf-turn-key-id-123',
      TURN_KEY_API_TOKEN: 'cf-turn-api-token-456',
    });

    expect(status.mode).toBe('production');
    expect(status.sitePasswordConfigured).toBe(true);
    expect(status.turnConfigured).toBe(true);
    expect(status.tmdbConfigured).toBe(false);
    expect(status.webPushConfigured).toBe(false);
  });

  it('persists muted, cam, and sharing flags in seats across presence reads and resets cam/sharing on disconnect', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const { initDatabase, createSafeSql } = await import('../worker/db');
    const { getSeatsState, handleSeatConnect, handleSeatDisconnect } = await import('../worker/presence');
    const { TimerManager } = await import('../worker/timers');

    const db = new DatabaseSync(':memory:');
    const sql = createSafeSql({
      exec(query: string, ...bindings: any[]) {
        const trimmed = query.trim();
        const stmt = db.prepare(trimmed);
        if (/^(SELECT|PRAGMA|WITH|EXPLAIN)\b/i.test(trimmed)) {
          const rows = stmt.all(...bindings) as any[];
          return {
            toArray: () => rows,
            next: () => (rows.length > 0 ? { done: false, value: rows[0] } : { done: true, value: undefined }),
          };
        }
        stmt.run(...bindings);
        return { toArray: () => [], next: () => ({ done: true, value: undefined }) };
      },
    });
    initDatabase(sql);
    const timers = new TimerManager(
      sql,
      { getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} } as any,
      1
    );

    await handleSeatConnect(sql, timers, 1, 'conn_1', { audio: true, video: true }, 1000);
    sql.exec('UPDATE seats SET caps_json = ? WHERE profile_id = 1', JSON.stringify({ audio: true, video: true, muted: false, cam: true, sharing: false }));

    const seatsOnline = getSeatsState(sql);
    expect(seatsOnline[1].online).toBe(true);
    expect(seatsOnline[1].muted).toBe(false);
    expect(seatsOnline[1].cam).toBe(true);
    expect(seatsOnline[1].sharing).toBe(false);

    await handleSeatDisconnect(sql, timers, 1, 'conn_1', 2000);
    const seatsOffline = getSeatsState(sql);
    expect(seatsOffline[1].online).toBe(false);
    expect(seatsOffline[1].cam).toBe(false);
    expect(seatsOffline[1].sharing).toBe(false);
    db.close();
  });
});

