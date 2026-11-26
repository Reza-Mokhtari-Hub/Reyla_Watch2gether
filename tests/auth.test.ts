import { vi, describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import {
  getConfiguredSitePassword,
  timingSafeCompare,
  signSessionCookie,
  verifySessionCookie,
  checkThrottle,
  updateThrottleOnFailure,
  hashSitePassword,
  verifySitePasswordHash,
} from '../worker/auth';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class MockDurableObject {
    ctx: any;
    env: any;
    constructor(ctx: any, env: any) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

if (typeof (globalThis as any).WebSocketRequestResponsePair === 'undefined') {
  (globalThis as any).WebSocketRequestResponsePair = class {
    constructor(public request: string, public response: string) {}
  };
}

function createMockRoomStub(db: DatabaseSync, env: any, RoomClass: any) {
  const sqlAdapter = {
    exec(query: string, ...bindings: any[]) {
      const trimmed = query.trim();
      const stmt = db.prepare(trimmed);
      const isQuery = /^(SELECT|PRAGMA|WITH|EXPLAIN)\b/i.test(trimmed);
      if (isQuery) {
        const rows = stmt.all(...bindings) as any[];
        return {
          toArray: () => rows,
          next: () => (rows.length > 0 ? { done: false, value: rows[0] } : { done: true, value: undefined }),
        };
      }
      stmt.run(...bindings);
      return {
        toArray: () => [],
        next: () => ({ done: true, value: undefined }),
      };
    },
  };

  let alarm: number | null = null;
  const mockCtx = {
    storage: {
      sql: sqlAdapter,
      getAlarm: async () => alarm,
      setAlarm: async (ts: number) => {
        alarm = ts;
      },
      deleteAlarm: async () => {
        alarm = null;
      },
    },
    blockConcurrencyWhile: async (fn: () => Promise<void>) => {
      await fn();
    },
    waitUntil: () => {},
    setWebSocketAutoResponse: () => {},
    getWebSockets: () => [],
  };

  return new RoomClass(mockCtx, env);
}

describe('auth & throttle', () => {
  it('performs constant-time timingSafeCompare correctly', async () => {
    expect(await timingSafeCompare('secret-pass', 'secret-pass')).toBe(true);
    expect(await timingSafeCompare('secret-pass', 'wrong-pass')).toBe(false);
    expect(await timingSafeCompare('', 'secret-pass')).toBe(false);
  });

  it('hashes and verifies room passwords with salted PBKDF2-SHA256', async () => {
    const hashA = await hashSitePassword('my-room-pass-2026');
    const hashB = await hashSitePassword('my-room-pass-2026');
    expect(hashA).not.toBe(hashB);
    expect(await verifySitePasswordHash('my-room-pass-2026', hashA)).toBe(true);
    expect(await verifySitePasswordHash('wrong-pass', hashA)).toBe(false);
  });

  it('signs and verifies HMAC session cookies correctly', async () => {
    const password = 'my-super-secret-password-123';
    const sid = '1234567890abcdef1234567890abcdef';

    const cookie = await signSessionCookie(sid, password);
    expect(cookie.startsWith(`${sid}.`)).toBe(true);

    // Verify valid cookie
    const verifiedSid = await verifySessionCookie(cookie, password);
    expect(verifiedSid).toBe(sid);

    // Tampered cookie fails
    const tampered = cookie.slice(0, -2) + 'aa';
    const badSid = await verifySessionCookie(tampered, password);
    expect(badSid).toBeNull();

    // Wrong password fails
    const wrongPassSid = await verifySessionCookie(cookie, 'another-password');
    expect(wrongPassSid).toBeNull();
  });

  it('handles IP and global login throttles', () => {
    const now = 1000000;

    // Initially not locked
    expect(checkThrottle(now, undefined).locked).toBe(false);

    // 4 fails does not lock IP (threshold is 5)
    let record: any = undefined;
    for (let i = 0; i < 4; i++) {
      record = updateThrottleOnFailure(now, false, record);
      expect(checkThrottle(now, record).locked).toBe(false);
    }

    // 5th fail locks IP
    record = updateThrottleOnFailure(now, false, record);
    const lockCheck = checkThrottle(now, record);
    expect(lockCheck.locked).toBe(true);
    expect(lockCheck.retryAfterSec).toBeGreaterThan(0);

    // After lock expiration, unlock
    expect(checkThrottle(now + 20 * 60 * 1000, record).locked).toBe(false);
  });

  it('requires first-visit setup when SITE_PASSWORD is missing, never falls back to change-me, and blocks duplicate setup', async () => {
    expect(getConfiguredSitePassword(undefined)).toBeNull();
    expect(getConfiguredSitePassword({})).toBeNull();
    expect(getConfiguredSitePassword({ SITE_PASSWORD: '' })).toBeNull();
    expect(getConfiguredSitePassword({ SITE_PASSWORD: '   ' })).toBeNull();
    expect(getConfiguredSitePassword({ SITE_PASSWORD: 'real-secret' })).toBe('real-secret');

    const { default: worker, Room } = await import('../worker/index');
    const db = new DatabaseSync(':memory:');
    const baseEnv: any = {};
    const room = createMockRoomStub(db, baseEnv, Room);
    const mockEnv = {
      ROOM: {
        idFromName: () => 'our-room',
        get: () => room,
      } as any,
    };

    // /api/health & /api/auth/status indicate setup is needed
    const healthResp = await worker.fetch(new Request('https://reyla.example/api/health'), mockEnv, {} as any);
    expect(healthResp.status).toBe(200);

    const statusBefore = await worker.fetch(new Request('https://reyla.example/api/auth/status'), mockEnv, {} as any);
    expect(statusBefore.status).toBe(200);
    expect(await statusBefore.json()).toEqual({ configured: false, needsSetup: true });

    // /api/login fails closed with 503 instead of accepting "change-me"
    const loginBeforeSetup = await worker.fetch(
      new Request('https://reyla.example/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'change-me' }),
      }),
      mockEnv,
      {} as any
    );
    expect(loginBeforeSetup.status).toBe(503);
    expect(((await loginBeforeSetup.json()) as any).error).toBe('setup_required');

    // Forged cookie signed with 'change-me' is rejected
    const forgedCookie = await signSessionCookie('deadbeefdeadbeefdeadbeefdeadbeef', 'change-me');
    const apiBeforeSetup = await worker.fetch(
      new Request('https://reyla.example/api/profiles', {
        headers: { Cookie: `__Host-tg_session=${forgedCookie}` },
      }),
      mockEnv,
      {} as any
    );
    expect(apiBeforeSetup.status).toBe(401);

    // First-visit setup sets the password and issues an authenticated session cookie
    const setupResp = await worker.fetch(
      new Request('https://reyla.example/api/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'OurFirstPassword!99' }),
      }),
      mockEnv,
      {} as any
    );
    expect(setupResp.status).toBe(200);
    const cookieHeader = setupResp.headers.get('Set-Cookie') || '';
    const sessionCookie = cookieHeader.split(';')[0];
    expect(sessionCookie).toContain('__Host-tg_session=');

    // Duplicate /api/setup is rejected with 409
    const secondSetup = await worker.fetch(
      new Request('https://reyla.example/api/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'HijackPassword!99' }),
      }),
      mockEnv,
      {} as any
    );
    expect(secondSetup.status).toBe(409);

    // Authenticated /api/profiles succeeds with the issued cookie
    const profilesResp = await worker.fetch(
      new Request('https://reyla.example/api/profiles', {
        headers: { Cookie: sessionCookie },
      }),
      mockEnv,
      {} as any
    );
    expect(profilesResp.status).toBe(200);

    // Login works with the newly configured password
    const loginAfter = await worker.fetch(
      new Request('https://reyla.example/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'OurFirstPassword!99' }),
      }),
      mockEnv,
      {} as any
    );
    expect(loginAfter.status).toBe(200);

    db.close();
  });
});
