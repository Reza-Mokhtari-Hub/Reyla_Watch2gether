/**
 * ReyLa Cloudflare Worker entry point.
 * Thin router forwarding authenticated /api/* and /ws requests to the single Room Durable Object.
 */

import type { Env } from './env';
import { Room } from './room';
import { getConfiguredSitePassword, getSessionCookieFromHeaders, verifySessionCookie } from './auth';
import { getRuntimeIntegrationStatus, withSecurityHeaders } from './security';

export { Room };

function getRoomStub(env: Env) {
  const doId = env.ROOM.idFromName('our-room');
  const locationHint = (env.DO_LOCATION_HINT?.trim() || undefined) as any;
  return env.ROOM.get(doId, locationHint ? { locationHint } : undefined);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // 1. Health check - answered immediately without exposing secrets
    if (url.pathname === '/api/health') {
      return withSecurityHeaders(
        new Response(
          JSON.stringify({
            ok: true,
            status: getRuntimeIntegrationStatus(env),
          }),
          {
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
          }
        ),
        env
      );
    }

    // Only /api/* and /ws reach this Worker (blocks any external attempt to reach /internal/*)
    if (!url.pathname.startsWith('/api/') && url.pathname !== '/ws') {
      return withSecurityHeaders(new Response('Not found', { status: 404 }), env);
    }

    const origin = request.headers.get('Origin');
    const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    const forwardedHost = request.headers.get('X-Forwarded-Host');

    // Verify Origin on mutating HTTP & WebSocket requests (prevent cross-site request forgery)
    if (request.method === 'POST' || request.method === 'PATCH' || request.method === 'DELETE' || url.pathname === '/ws') {
      if (origin && !isLocal) {
        try {
          const originUrl = new URL(origin);
          if (originUrl.host !== url.host && originUrl.host !== forwardedHost) {
            return withSecurityHeaders(
              new Response(JSON.stringify({ error: 'invalid_origin' }), {
                status: 403,
                headers: { 'Content-Type': 'application/json' },
              }),
              env
            );
          }
        } catch {
          return withSecurityHeaders(new Response(JSON.stringify({ error: 'invalid_origin' }), { status: 403 }), env);
        }
      }
    }

    // Never allow external callers to pass internal cron marker header
    const cleanHeaders = new Headers(request.headers);
    cleanHeaders.delete('X-Reyla-Cron');
    const cleanRequest = new Request(request, { headers: cleanHeaders });

    // Public auth endpoints (first-visit setup status, initial password setup, and login) go straight to DO
    if (
      (url.pathname === '/api/auth/status' && request.method === 'GET') ||
      (url.pathname === '/api/setup' && request.method === 'POST') ||
      (url.pathname === '/api/login' && request.method === 'POST')
    ) {
      const resp = await getRoomStub(env).fetch(cleanRequest);
      return withSecurityHeaders(resp, env);
    }

    // For /ws and all other /api/* endpoints, require session cookie
    const rawCookie = getSessionCookieFromHeaders(request.headers);
    if (!rawCookie) {
      return withSecurityHeaders(
        new Response(JSON.stringify({ error: 'unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        }),
        env
      );
    }

    // Fast edge HMAC verification when SITE_PASSWORD env var is set; otherwise DO verifies against SQLite secret
    const sitePassword = getConfiguredSitePassword(env);
    if (sitePassword) {
      const sid = await verifySessionCookie(rawCookie, sitePassword);
      if (!sid) {
        return withSecurityHeaders(
          new Response(JSON.stringify({ error: 'invalid_session' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
          }),
          env
        );
      }
    }

    const resp = await getRoomStub(env).fetch(cleanRequest);
    if (resp.status === 101 || (resp as any).webSocket) {
      return resp;
    }
    return withSecurityHeaders(resp, env);
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const roomStub = getRoomStub(env);
    ctx.waitUntil(
      roomStub.fetch(
        new Request('https://internal/internal/cron', {
          method: 'POST',
          headers: { 'X-Reyla-Cron': '1' },
        })
      )
    );
  },
};
