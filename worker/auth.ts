/**
 * Authentication, constant-time password verification, HMAC session signing,
 * and rate-limiting throttle logic for ReyLa.
 */

import { LIMITS } from '../shared/limits';
import {
  isCrossSitePreviewCookieEnabled,
  isProductionEnv,
  isWeakOrDefaultPassword,
  type SecurityEnv,
} from './security';

const HMAC_CONTEXT = 'reyla-session-auth-v1';

/**
 * Resolves configured SITE_PASSWORD from runtime environment without any insecure fallback.
 * Returns null when missing, blank, or when using a known insecure default in production.
 */
export function getConfiguredSitePassword(env?: SecurityEnv): string | null {
  if (!env || typeof env.SITE_PASSWORD !== 'string') return null;
  if (env.SITE_PASSWORD.trim().length === 0) return null;
  if (isProductionEnv(env) && isWeakOrDefaultPassword(env.SITE_PASSWORD)) {
    return null;
  }
  return env.SITE_PASSWORD;
}

/**
 * Computes SHA-256 hash as hexadecimal string
 */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const hash = await crypto.subtle.digest('SHA-256', data);
  const arr = Array.from(new Uint8Array(hash));
  return arr.map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Computes SHA-256 hash as raw Uint8Array
 */
export async function sha256Bytes(input: string): Promise<Uint8Array> {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(hash);
}

/**
 * Compares two strings using constant-time timingSafeEqual over their SHA-256 hashes.
 */
export async function timingSafeCompare(a: string, b: string): Promise<boolean> {
  const hashA = await sha256Bytes(a);
  const hashB = await sha256Bytes(b);

  if (typeof (crypto.subtle as any)?.timingSafeEqual === 'function') {
    return (crypto.subtle as any).timingSafeEqual(hashA, hashB);
  }
  if (typeof (crypto as any)?.timingSafeEqual === 'function') {
    return (crypto as any).timingSafeEqual(hashA, hashB);
  }

  // Constant-time loop fallback
  if (hashA.byteLength !== hashB.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < hashA.byteLength; i++) {
    diff |= hashA[i] ^ hashB[i];
  }
  return diff === 0;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function generateRandomHexSecret(byteLength: number = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/**
 * Derives a salted PBKDF2-SHA256 hash string (`v1:<saltHex>:<hashHex>`) for room passwords.
 */
export async function hashSitePassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    baseKey,
    256
  );
  return `v1:${bytesToHex(salt)}:${bytesToHex(new Uint8Array(derived))}`;
}

/**
 * Verifies a plaintext password against a stored `v1:<saltHex>:<hashHex>` PBKDF2-SHA256 record.
 */
export async function verifySitePasswordHash(password: string, stored: string): Promise<boolean> {
  if (!password || !stored) return false;
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const salt = hexToBytes(parts[1]);
  const expected = hexToBytes(parts[2]);
  if (!salt || !expected || salt.byteLength !== 16 || expected.byteLength !== 32) return false;

  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derived = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
      baseKey,
      256
    )
  );
  if (derived.byteLength !== expected.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < derived.byteLength; i++) {
    diff |= derived[i] ^ expected[i];
  }
  return diff === 0;
}

/**
 * Derives a CryptoKey for HMAC-SHA256 from the site password
 */
async function getHmacKey(sitePassword: string): Promise<CryptoKey> {
  const rawKeyData = new TextEncoder().encode(`${sitePassword}:${HMAC_CONTEXT}`);
  return crypto.subtle.importKey(
    'raw',
    rawKeyData,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/**
 * Creates signed session cookie value: sid.hmacHex
 */
export async function signSessionCookie(sid: string, sitePassword: string): Promise<string> {
  const key = await getHmacKey(sitePassword);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(sid));
  const sigHex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${sid}.${sigHex}`;
}

/**
 * Verifies signed session cookie. Returns sid if valid, or null if invalid.
 */
export async function verifySessionCookie(cookieValue: string, sitePassword: string): Promise<string | null> {
  if (!cookieValue || !cookieValue.includes('.')) return null;
  const parts = cookieValue.split('.');
  if (parts.length !== 2) return null;

  const [sid, sigHex] = parts;
  if (!sid || !sigHex || sigHex.length !== 64) return null;

  try {
    const key = await getHmacKey(sitePassword);
    const sigBytes = new Uint8Array(
      sigHex.match(/.{1,2}/g)!.map((byte) => parseInt(byte, 16))
    );
    const valid = await crypto.subtle.verify('HMAC', key, sigBytes, new TextEncoder().encode(sid));
    return valid ? sid : null;
  } catch {
    return null;
  }
}

/**
 * Formats Set-Cookie header for session.
 * Uses strict SameSite=Lax on production HTTPS; SameSite=None only if ALLOW_CROSS_SITE_COOKIE=true (dev iframe).
 */
export function buildSessionCookieHeader(
  cookieVal: string,
  isSecure: boolean,
  maxAgeSec: number = LIMITS.SESSION_MAX_AGE_SEC,
  env?: SecurityEnv
): string {
  const cookieName = isSecure ? '__Host-tg_session' : 'tg_session';
  const sameSite = isSecure && isCrossSitePreviewCookieEnabled(env) ? 'SameSite=None' : 'SameSite=Lax';
  const parts = [
    `${cookieName}=${cookieVal}`,
    `Path=/`,
    `Max-Age=${maxAgeSec}`,
    sameSite,
    `HttpOnly`,
  ];
  if (isSecure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/**
 * Formats expired Set-Cookie header to clear session
 */
export function buildClearCookieHeader(isSecure: boolean, env?: SecurityEnv): string {
  const cookieName = isSecure ? '__Host-tg_session' : 'tg_session';
  const sameSite = isSecure && isCrossSitePreviewCookieEnabled(env) ? 'SameSite=None' : 'SameSite=Lax';
  const parts = [
    `${cookieName}=`,
    `Path=/`,
    `Max-Age=0`,
    sameSite,
    `HttpOnly`,
  ];
  if (isSecure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/**
 * Parses session cookie from incoming request Headers
 */
export function getSessionCookieFromHeaders(headers: Headers): string | null {
  const cookieHeader = headers.get('Cookie');
  if (!cookieHeader) return null;

  const cookies = cookieHeader.split(';');
  for (const c of cookies) {
    const [name, ...val] = c.trim().split('=');
    if (name === '__Host-tg_session' || name === 'tg_session') {
      return val.join('=');
    }
  }
  return null;
}

export interface ThrottleCheckResult {
  locked: boolean;
  retryAfterSec?: number;
}

/**
 * Pure login throttle check function:
 * Checks whether an IP or Global record is currently locked.
 */
export function checkThrottle(
  now: number,
  record?: { fails: number; window_start: number; locked_until: number }
): ThrottleCheckResult {
  if (!record) return { locked: false };
  if (record.locked_until > now) {
    const retryAfterSec = Math.max(1, Math.ceil((record.locked_until - now) / 1000));
    return { locked: true, retryAfterSec };
  }
  return { locked: false };
}

/**
 * Pure login failure updater: calculates new fail count, window, and locked_until
 */
export function updateThrottleOnFailure(
  now: number,
  isGlobal: boolean,
  record?: { fails: number; window_start: number; locked_until: number }
): { fails: number; window_start: number; locked_until: number } {
  const maxFails = isGlobal ? LIMITS.LOGIN_THROTTLE.GLOBAL_MAX_FAILS : LIMITS.LOGIN_THROTTLE.IP_MAX_FAILS;
  const windowMs = isGlobal ? LIMITS.LOGIN_THROTTLE.GLOBAL_WINDOW_MS : LIMITS.LOGIN_THROTTLE.IP_WINDOW_MS;
  const lockMs = isGlobal ? LIMITS.LOGIN_THROTTLE.GLOBAL_LOCK_MS : LIMITS.LOGIN_THROTTLE.IP_LOCK_MS;

  if (!record || now - record.window_start > windowMs) {
    return {
      fails: 1,
      window_start: now,
      locked_until: 0,
    };
  }

  const newFails = record.fails + 1;
  let lockedUntil = record.locked_until;
  if (newFails >= maxFails) {
    lockedUntil = Math.max(lockedUntil, now + lockMs);
  }

  return {
    fails: newFails,
    window_start: record.window_start,
    locked_until: lockedUntil,
  };
}
