/**
 * Production security policy helpers for ReyLa.
 * Separates strict HTTPS Production security from optional development preview iframe settings.
 */

export interface SecurityEnv {
  APP_ENV?: string;
  ALLOW_CROSS_SITE_COOKIE?: string;
  SITE_PASSWORD?: string;
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  CF_TURN_KEY_ID?: string;
  CF_TURN_API_TOKEN?: string;
  CF_TURN_KEY_API_TOKEN?: string;
  CLOUDFLARE_TURN_KEY_ID?: string;
  CLOUDFLARE_TURN_API_TOKEN?: string;
  TURN_API_TOKEN?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  TMDB_API_KEY?: string;
}

export const INSECURE_DEFAULT_PASSWORDS = new Set([
  'change-me',
  'changeme',
  'password',
  '123456',
  '12345678',
  'reyla',
]);

/**
 * Returns true unless explicitly running in local development / preview mode.
 */
export function isProductionEnv(env?: SecurityEnv): boolean {
  const appEnv = typeof env?.APP_ENV === 'string' ? env.APP_ENV.trim().toLowerCase() : '';
  if (appEnv === 'development' || appEnv === 'dev' || appEnv === 'preview') {
    return false;
  }
  return true;
}

export function isCrossSitePreviewCookieEnabled(env?: SecurityEnv): boolean {
  return String(env?.ALLOW_CROSS_SITE_COOKIE || '').trim().toLowerCase() === 'true';
}

export function isWeakOrDefaultPassword(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return true;
  if (INSECURE_DEFAULT_PASSWORDS.has(normalized)) return true;
  return false;
}

export function getProductionSecurityHeaders(env?: SecurityEnv): Record<string, string> {
  const isProd = isProductionEnv(env);
  const frameAncestors =
    !isProd && isCrossSitePreviewCookieEnabled(env)
      ? "frame-ancestors 'self' https:"
      : "frame-ancestors 'self'";

  const connectSrc = isProd
    ? "connect-src 'self' https: wss:"
    : "connect-src 'self' https: http: wss: ws:";

  const imgSrc = isProd
    ? "img-src 'self' data: blob: https:"
    : "img-src 'self' data: blob: https: http:";

  const mediaSrc = isProd
    ? "media-src 'self' blob: https:"
    : "media-src 'self' blob: https: http:";

  const csp = [
    "default-src 'self'",
    "script-src 'self' https://www.youtube.com https://s.ytimg.com",
    'frame-src https://www.youtube.com https://www.youtube-nocookie.com',
    imgSrc,
    mediaSrc,
    connectSrc,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    frameAncestors,
  ].join('; ');

  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Robots-Tag': 'noindex, nofollow',
    'Permissions-Policy': 'microphone=(self), camera=(self), display-capture=(self), fullscreen=(self)',
    'Content-Security-Policy': csp,
  };
}

export function withSecurityHeaders(response: Response, env?: SecurityEnv): Response {
  const headers = new Headers(response.headers);
  const secHeaders = getProductionSecurityHeaders(env);
  for (const [k, v] of Object.entries(secHeaders)) {
    if (!headers.has(k)) {
      headers.set(k, v);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Strips any accidental secret fields before returning status/diagnostics payloads.
 */
export function getRuntimeIntegrationStatus(env?: SecurityEnv) {
  const pw = typeof env?.SITE_PASSWORD === 'string' ? env.SITE_PASSWORD.trim() : '';
  const cfKeyId = (env?.TURN_KEY_ID || env?.CF_TURN_KEY_ID || env?.CLOUDFLARE_TURN_KEY_ID || '').trim();
  const cfToken = (
    env?.TURN_KEY_API_TOKEN ||
    env?.CF_TURN_API_TOKEN ||
    env?.CF_TURN_KEY_API_TOKEN ||
    env?.CLOUDFLARE_TURN_API_TOKEN ||
    env?.TURN_API_TOKEN ||
    ''
  ).trim();
  return {
    mode: isProductionEnv(env) ? 'production' : 'development',
    sitePasswordConfigured: Boolean(pw) && !(isProductionEnv(env) && isWeakOrDefaultPassword(pw)),
    turnConfigured: Boolean(cfKeyId && cfToken),
    tmdbConfigured: Boolean(env?.TMDB_API_KEY?.trim()),
    webPushConfigured: Boolean(env?.VAPID_PUBLIC_KEY?.trim() && env?.VAPID_PRIVATE_KEY?.trim()),
    crossSitePreviewCookie: isCrossSitePreviewCookieEnabled(env),
  };
}
