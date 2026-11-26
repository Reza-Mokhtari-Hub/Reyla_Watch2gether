/**
 * Pure Web Crypto Web Push (VAPID RFC 8292 + Payload Encryption RFC 8291 aes128gcm)
 * and Multi-Device Subscription / DND Manager for ReyLa 2.0 (Phase 5).
 * Runs natively on Cloudflare Workers and Node WebCrypto with zero external dependencies.
 */

import { queryOne } from './db';
import { getZonedYMD, isValidTimeZone } from '../shared/calendarMath';
import {
  getNotificationPrefs,
  type NotificationDTO,
  type NotificationType,
} from './notifications';
import type { HttpRateLimiter } from './lounge';

export interface PushEnv {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

export interface PushSubscriptionRecord {
  id: string;
  profileId: 1 | 2;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
  createdAt: number;
  updatedAt: number;
  lastSuccessAt: number | null;
}

export interface PushDndSettings {
  enabled: boolean;
  startHour: number; // 0..23
  startMinute: number; // 0..59
  endHour: number; // 0..23
  endMinute: number; // 0..59
  tz: string;
  maskLockScreenContent: boolean;
}

export const DEFAULT_PUSH_DND: PushDndSettings = {
  enabled: false,
  startHour: 23,
  startMinute: 30,
  endHour: 8,
  endMinute: 0,
  tz: 'Asia/Tehran',
  maskLockScreenContent: true,
};

export interface PushDispatchResult {
  attempted: number;
  sent: number;
  removedExpired: number;
  skippedReason?: string;
}

const MAX_DEVICES_PER_PROFILE = 10;

function jsonRes(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// ---------------------------------------------------------------------------
// Base64URL & Binary Helpers
// ---------------------------------------------------------------------------

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(str: string): Uint8Array {
  const clean = str.trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  const binary = atob(clean + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.byteLength;
  }
  return out;
}

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, data);
  return new Uint8Array(sig);
}

async function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const input = concatBytes(info, new Uint8Array([1]));
  const okm = await hmacSha256(prk, input);
  return okm.slice(0, length);
}

// ---------------------------------------------------------------------------
// VAPID Key Generation, JWT Signing & RFC 8291 Payload Encryption
// ---------------------------------------------------------------------------

export async function generateVapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const kp = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
  const pubRaw = new Uint8Array((await crypto.subtle.exportKey('raw', kp.publicKey)) as ArrayBuffer);
  const jwk = (await crypto.subtle.exportKey('jwk', kp.privateKey)) as JsonWebKey;
  if (!jwk.d) throw new Error('failed_to_export_vapid_private');
  return {
    publicKey: toBase64Url(pubRaw),
    privateKey: jwk.d,
  };
}

export function isVapidConfigured(env?: PushEnv): boolean {
  if (!env?.VAPID_PUBLIC_KEY || !env?.VAPID_PRIVATE_KEY) return false;
  try {
    const pub = fromBase64Url(env.VAPID_PUBLIC_KEY);
    const priv = fromBase64Url(env.VAPID_PRIVATE_KEY);
    return pub.length === 65 && pub[0] === 4 && priv.length === 32;
  } catch {
    return false;
  }
}

export async function signVapidJwt(
  audience: string,
  subject: string,
  publicKeyB64Url: string,
  privateKeyB64Url: string,
  expirationSec: number = Math.floor(Date.now() / 1000) + 12 * 3600
): Promise<string> {
  const pubBytes = fromBase64Url(publicKeyB64Url);
  if (pubBytes.length !== 65 || pubBytes[0] !== 4) {
    throw new Error('invalid_vapid_public_key');
  }
  const x = toBase64Url(pubBytes.slice(1, 33));
  const y = toBase64Url(pubBytes.slice(33, 65));
  const privBytes = fromBase64Url(privateKeyB64Url);
  if (privBytes.length !== 32) {
    throw new Error('invalid_vapid_private_key');
  }

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d: toBase64Url(privBytes), ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const enc = new TextEncoder();
  const headerB64 = toBase64Url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = toBase64Url(
    enc.encode(JSON.stringify({ aud: audience, exp: expirationSec, sub: subject }))
  );
  const unsigned = `${headerB64}.${payloadB64}`;

  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signingKey, enc.encode(unsigned))
  );
  // WebCrypto ECDSA P-256 outputs IEEE P1363 raw 64-byte (r || s) natively
  return `${unsigned}.${toBase64Url(sig)}`;
}

/**
 * Encrypts a UTF-8 Web Push payload according to RFC 8291 (aes128gcm).
 */
export async function encryptWebPushPayload(
  plaintext: string,
  uaPublicB64Url: string,
  authSecretB64Url: string
): Promise<Uint8Array> {
  const uaPubBytes = fromBase64Url(uaPublicB64Url);
  const authSecret = fromBase64Url(authSecretB64Url);
  if (uaPubBytes.length !== 65 || uaPubBytes[0] !== 4) {
    throw new Error('invalid_p256dh_key');
  }
  if (authSecret.length !== 16) {
    throw new Error('invalid_auth_secret');
  }

  const uaPubKey = await crypto.subtle.importKey(
    'raw',
    uaPubBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );

  const asKeyPair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )) as CryptoKeyPair;

  const asPubBytes = new Uint8Array((await crypto.subtle.exportKey('raw', asKeyPair.publicKey)) as ArrayBuffer);
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPubKey } as any, asKeyPair.privateKey, 256)
  );

  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);

  const enc = new TextEncoder();
  const keyInfoPrefix = enc.encode('WebPush: info\0');
  const keyInfo = concatBytes(keyInfoPrefix, uaPubBytes, asPubBytes);

  // IKM = HKDF-SHA-256(salt=authSecret, ikm=ecdhSecret, info="WebPush: info\0" || ua_pub || as_pub, 32)
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  // CEK & NONCE
  const prkPayload = await hmacSha256(salt, ikm);
  const cek = await hkdfExpand(prkPayload, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdfExpand(prkPayload, enc.encode('Content-Encoding: nonce\0'), 12);

  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const paddedPlaintext = concatBytes(enc.encode(plaintext), new Uint8Array([2]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, paddedPlaintext)
  );

  // Header: salt(16) || rs(4 BE, 4096) || idlen(1, 65) || as_pub(65)
  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  const view = new DataView(header.buffer);
  view.setUint32(16, 4096, false);
  header[20] = 65;
  header.set(asPubBytes, 21);

  return concatBytes(header, ciphertext);
}

// ---------------------------------------------------------------------------
// DND & Privacy-Preserving Payload Helpers
// ---------------------------------------------------------------------------

function dndMetaKey(profileId: 1 | 2): string {
  return `push_dnd_${profileId}`;
}

export function getPushDndSettings(sql: any, profileId: 1 | 2): PushDndSettings {
  const row = queryOne(sql.exec('SELECT v FROM meta WHERE k = ?', dndMetaKey(profileId)));
  if (!row || typeof row.v !== 'string') return { ...DEFAULT_PUSH_DND };
  try {
    const p = JSON.parse(row.v);
    return {
      enabled: Boolean(p.enabled),
      startHour: clampInt(p.startHour, 0, 23, DEFAULT_PUSH_DND.startHour),
      startMinute: clampInt(p.startMinute, 0, 59, DEFAULT_PUSH_DND.startMinute),
      endHour: clampInt(p.endHour, 0, 23, DEFAULT_PUSH_DND.endHour),
      endMinute: clampInt(p.endMinute, 0, 59, DEFAULT_PUSH_DND.endMinute),
      tz: typeof p.tz === 'string' && isValidTimeZone(p.tz) ? p.tz : DEFAULT_PUSH_DND.tz,
      maskLockScreenContent:
        typeof p.maskLockScreenContent === 'boolean'
          ? p.maskLockScreenContent
          : DEFAULT_PUSH_DND.maskLockScreenContent,
    };
  } catch {
    return { ...DEFAULT_PUSH_DND };
  }
}

export function updatePushDndSettings(
  sql: any,
  profileId: 1 | 2,
  patch: Partial<PushDndSettings>
): PushDndSettings {
  const cur = getPushDndSettings(sql, profileId);
  const next: PushDndSettings = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled,
    startHour: patch.startHour !== undefined ? clampInt(patch.startHour, 0, 23, cur.startHour) : cur.startHour,
    startMinute:
      patch.startMinute !== undefined ? clampInt(patch.startMinute, 0, 59, cur.startMinute) : cur.startMinute,
    endHour: patch.endHour !== undefined ? clampInt(patch.endHour, 0, 23, cur.endHour) : cur.endHour,
    endMinute: patch.endMinute !== undefined ? clampInt(patch.endMinute, 0, 59, cur.endMinute) : cur.endMinute,
    tz: typeof patch.tz === 'string' && isValidTimeZone(patch.tz) ? patch.tz : cur.tz,
    maskLockScreenContent:
      typeof patch.maskLockScreenContent === 'boolean'
        ? patch.maskLockScreenContent
        : cur.maskLockScreenContent,
  };
  sql.exec(
    'INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v',
    dndMetaKey(profileId),
    JSON.stringify(next)
  );
  return next;
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export function isInDndQuietHours(dnd: PushDndSettings, nowMs: number = Date.now()): boolean {
  if (!dnd.enabled) return false;
  const tz = isValidTimeZone(dnd.tz) ? dnd.tz : 'UTC';
  const z = getZonedYMD(nowMs, 'gregorian', tz);
  const currentMin = z.hour * 60 + z.minute;
  const startMin = dnd.startHour * 60 + dnd.startMinute;
  const endMin = dnd.endHour * 60 + dnd.endMinute;

  if (startMin === endMin) return false;
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Spans midnight (e.g. 23:30 .. 08:00)
  return currentMin >= startMin || currentMin < endMin;
}

export function buildPrivacySafePushPayload(
  notif: NotificationDTO,
  maskLockScreenContent: boolean = true
): {
  title: string;
  body: string;
  tag: string;
  url: string;
  type: NotificationType;
  ts: number;
} {
  const targetScreen =
    notif.refType === 'lounge'
      ? 'lounge'
      : notif.refType === 'moment'
      ? 'moments'
      : notif.refType === 'pitch'
      ? 'pitches'
      : notif.refType === 'calendar'
      ? 'calendar'
      : notif.refType === 'home'
      ? 'home'
      : 'notifications';

  if (maskLockScreenContent) {
    const genericTitles: Record<NotificationType, string> = {
      lounge_message: 'ReyLa • پیام جدید در لانژ',
      pitch_created: 'ReyLa • پیشنهاد فیلم جدید',
      pitch_accepted: 'ReyLa • تایید پیشنهاد فیلم',
      pitch_match: 'ReyLa • توافق فیلم جدید ❤️',
      moment_created: 'ReyLa • لحظه ماندگار جدید',
      plan_rsvp: 'ReyLa • بروزرسانی تقویم ما',
      plan_time_proposal: 'ReyLa • پیشنهاد ساعت جدید',
      plan_upcoming: 'ReyLa • یادآور قرار تماشا',
      nudge: 'ReyLa • تلنگر عاشقانه 💗',
    };
    const genericBodies: Record<NotificationType, string> = {
      lounge_message: 'یک پیام خصوصی در لانژ دونفره منتظر شماست.',
      pitch_created: 'یک فیلم جدید برای تماشای دونفره پیشنهاد شد.',
      pitch_accepted: 'وضعیت یکی از پیشنهادهای فیلم بروزرسانی شد.',
      pitch_match: 'هردوی شما به یک فیلم رأی مثبت دادید!',
      moment_created: 'یک یادداشت و تایم‌کد جدید ثبت شد.',
      plan_rsvp: 'وضعیت حضور در قرار تماشا تغییر کرد.',
      plan_time_proposal: 'زمان جایگزینی برای قرار تماشا پیشنهاد شد.',
      plan_upcoming: 'قرار تماشای دونفره شما نزدیک است.',
      nudge: 'یارت با لمس قلب به یادت بود.',
    };
    return {
      title: genericTitles[notif.type] || 'ReyLa',
      body: genericBodies[notif.type] || 'اعلان جدید در ریلا',
      tag: `reyla-${notif.type}-${notif.refId || notif.id}`,
      url: `/?screen=${targetScreen}`,
      type: notif.type,
      ts: notif.createdAt,
    };
  }

  return {
    title: notif.title.slice(0, 120),
    body: (notif.body || 'اعلان جدید در ریلا').slice(0, 180),
    tag: `reyla-${notif.type}-${notif.refId || notif.id}`,
    url: `/?screen=${targetScreen}`,
    type: notif.type,
    ts: notif.createdAt,
  };
}

// ---------------------------------------------------------------------------
// Subscription CRUD
// ---------------------------------------------------------------------------

function mapSubscriptionRow(r: any): PushSubscriptionRecord {
  return {
    id: String(r.id),
    profileId: Number(r.profile_id) === 2 ? 2 : 1,
    endpoint: String(r.endpoint),
    p256dh: String(r.p256dh),
    auth: String(r.auth),
    userAgent: r.user_agent ? String(r.user_agent) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    lastSuccessAt: r.last_success_at ? Number(r.last_success_at) : null,
  };
}

export function listPushSubscriptions(sql: any, profileId: 1 | 2): PushSubscriptionRecord[] {
  const rows = sql
    .exec('SELECT * FROM push_subscriptions WHERE profile_id = ? ORDER BY updated_at DESC', profileId)
    .toArray();
  return rows.map(mapSubscriptionRow);
}

export function upsertPushSubscription(
  sql: any,
  profileId: 1 | 2,
  input: {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown } | unknown;
    userAgent?: unknown;
  },
  now: number = Date.now()
): { ok: true; subscription: PushSubscriptionRecord } | { ok: false; status: number; error: string } {
  if (typeof input.endpoint !== 'string' || !input.endpoint.trim()) {
    return { ok: false, status: 400, error: 'invalid_endpoint' };
  }
  const endpoint = input.endpoint.trim();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(endpoint);
  } catch {
    return { ok: false, status: 400, error: 'invalid_endpoint' };
  }
  if (parsedUrl.protocol !== 'https:' || endpoint.length > 2048) {
    return { ok: false, status: 400, error: 'invalid_endpoint_protocol' };
  }

  const keys = input.keys as any;
  if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') {
    return { ok: false, status: 400, error: 'invalid_push_keys' };
  }

  try {
    const p256dhBytes = fromBase64Url(keys.p256dh);
    const authBytes = fromBase64Url(keys.auth);
    if (p256dhBytes.length !== 65 || p256dhBytes[0] !== 4 || authBytes.length !== 16) {
      return { ok: false, status: 400, error: 'invalid_push_key_length' };
    }
  } catch {
    return { ok: false, status: 400, error: 'invalid_push_keys' };
  }

  const userAgent =
    typeof input.userAgent === 'string' && input.userAgent.trim()
      ? input.userAgent.trim().slice(0, 160)
      : null;

  const id = `ps_${now}_${Math.random().toString(36).slice(2, 8)}`;

  sql.exec(
    `INSERT INTO push_subscriptions (
      id, profile_id, endpoint, p256dh, auth, user_agent, created_at, updated_at, last_success_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
    ON CONFLICT(endpoint) DO UPDATE SET
      profile_id = excluded.profile_id,
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      user_agent = COALESCE(excluded.user_agent, push_subscriptions.user_agent),
      updated_at = excluded.updated_at`,
    id,
    profileId,
    endpoint,
    keys.p256dh.trim(),
    keys.auth.trim(),
    userAgent,
    now,
    now
  );

  // Enforce bounded multi-device cap per profile
  const current = listPushSubscriptions(sql, profileId);
  if (current.length > MAX_DEVICES_PER_PROFILE) {
    const toRemove = current.slice(MAX_DEVICES_PER_PROFILE);
    for (const old of toRemove) {
      sql.exec('DELETE FROM push_subscriptions WHERE id = ?', old.id);
    }
  }

  const saved = queryOne(sql.exec('SELECT * FROM push_subscriptions WHERE endpoint = ? LIMIT 1', endpoint));
  return { ok: true, subscription: mapSubscriptionRow(saved) };
}

export function removePushSubscription(
  sql: any,
  profileId: 1 | 2,
  endpoint: string
): { ok: true; deleted: boolean } {
  const existing = queryOne(
    sql.exec('SELECT id FROM push_subscriptions WHERE profile_id = ? AND endpoint = ?', profileId, endpoint)
  );
  if (!existing) return { ok: true, deleted: false };
  sql.exec('DELETE FROM push_subscriptions WHERE id = ? AND profile_id = ?', existing.id, profileId);
  return { ok: true, deleted: true };
}

// ---------------------------------------------------------------------------
// Dispatch Push Delivery
// ---------------------------------------------------------------------------

export async function dispatchPushForNotification(
  sql: any,
  env: PushEnv,
  notif: NotificationDTO,
  opts: {
    now?: number;
    fetcher?: typeof fetch;
    bypassDnd?: boolean;
  } = {}
): Promise<PushDispatchResult> {
  const now = opts.now ?? Date.now();
  const fetcher = opts.fetcher ?? fetch;

  // Never self-notify
  if (notif.actorId !== null && notif.actorId === notif.profileId) {
    return { attempted: 0, sent: 0, removedExpired: 0, skippedReason: 'self_actor' };
  }

  if (!isVapidConfigured(env)) {
    return { attempted: 0, sent: 0, removedExpired: 0, skippedReason: 'vapid_not_configured' };
  }

  // Per-type notification preferences
  const prefs = getNotificationPrefs(sql, notif.profileId);
  if (!prefs[notif.type]) {
    return { attempted: 0, sent: 0, removedExpired: 0, skippedReason: 'disabled_by_pref' };
  }

  // DND schedule check
  const dnd = getPushDndSettings(sql, notif.profileId);
  if (!opts.bypassDnd && isInDndQuietHours(dnd, now)) {
    return { attempted: 0, sent: 0, removedExpired: 0, skippedReason: 'dnd_active' };
  }

  const subs = listPushSubscriptions(sql, notif.profileId);
  if (subs.length === 0) {
    return { attempted: 0, sent: 0, removedExpired: 0, skippedReason: 'no_subscriptions' };
  }

  const payloadJson = JSON.stringify(
    buildPrivacySafePushPayload(notif, dnd.maskLockScreenContent)
  );
  const subject = env.VAPID_SUBJECT?.trim() || 'mailto:reyla@localhost.invalid';

  let sent = 0;
  let removedExpired = 0;

  for (const sub of subs) {
    try {
      const endpointUrl = new URL(sub.endpoint);
      const jwt = await signVapidJwt(
        endpointUrl.origin,
        subject,
        env.VAPID_PUBLIC_KEY!,
        env.VAPID_PRIVATE_KEY!,
        Math.floor(now / 1000) + 12 * 3600
      );
      const encryptedBody = await encryptWebPushPayload(payloadJson, sub.p256dh, sub.auth);

      const resp = await fetcher(sub.endpoint, {
        method: 'POST',
        headers: {
          TTL: '3600',
          Urgency: notif.type === 'plan_upcoming' || notif.type === 'nudge' ? 'high' : 'normal',
          'Content-Type': 'application/octet-stream',
          'Content-Encoding': 'aes128gcm',
          Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY!}`,
        },
        body: encryptedBody,
      });

      if (resp.status >= 200 && resp.status < 300) {
        sent++;
        sql.exec('UPDATE push_subscriptions SET last_success_at = ? WHERE id = ?', now, sub.id);
      } else if (resp.status === 404 || resp.status === 410) {
        // Subscription expired / unregistered in browser -> remove automatically
        sql.exec('DELETE FROM push_subscriptions WHERE id = ?', sub.id);
        removedExpired++;
      }
    } catch {
      // Network or transient error for this device should not fail other devices or caller
    }
  }

  return {
    attempted: subs.length,
    sent,
    removedExpired,
  };
}

// ---------------------------------------------------------------------------
// HTTP Request Handler (/api/push/*)
// ---------------------------------------------------------------------------

export async function handlePushRequest(
  request: Request,
  url: URL,
  sql: any,
  env: PushEnv,
  profileId: 1 | 2 | null,
  limiter: HttpRateLimiter
): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/push')) return null;

  if (profileId !== 1 && profileId !== 2) {
    return jsonRes({ error: 'profile_required' }, 403);
  }

  if (url.pathname === '/api/push/config' && request.method === 'GET') {
    const configured = isVapidConfigured(env);
    const subs = listPushSubscriptions(sql, profileId);
    const dnd = getPushDndSettings(sql, profileId);
    return jsonRes(
      {
        configured,
        publicKey: configured ? env.VAPID_PUBLIC_KEY : null,
        devicesCount: subs.length,
        devices: subs.map((s) => ({
          id: s.id,
          userAgent: s.userAgent,
          updatedAt: s.updatedAt,
          lastSuccessAt: s.lastSuccessAt,
        })),
        dnd,
      },
      200
    );
  }

  if (url.pathname === '/api/push/subscribe' && request.method === 'POST') {
    if (!limiter.allow(`push_sub:${profileId}`, 15, 10_000)) {
      return jsonRes({ error: 'rate_limited' }, 429);
    }
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object') {
      return jsonRes({ error: 'invalid_json' }, 400);
    }
    const ua = request.headers.get('User-Agent') || body.userAgent;
    const res = upsertPushSubscription(sql, profileId, { ...body, userAgent: ua });
    if (!res.ok) return jsonRes({ error: res.error }, res.status);
    return jsonRes({ ok: true, subscriptionId: res.subscription.id }, 201);
  }

  if (url.pathname === '/api/push/unsubscribe' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body.endpoint !== 'string') {
      return jsonRes({ error: 'invalid_endpoint' }, 400);
    }
    const res = removePushSubscription(sql, profileId, body.endpoint);
    return jsonRes(res, 200);
  }

  if (url.pathname === '/api/push/dnd' && request.method === 'PATCH') {
    if (!limiter.allow(`push_dnd:${profileId}`, 20, 10_000)) {
      return jsonRes({ error: 'rate_limited' }, 429);
    }
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return jsonRes({ error: 'invalid_json' }, 400);
    }
    const dnd = updatePushDndSettings(sql, profileId, body);
    return jsonRes({ ok: true, dnd }, 200);
  }

  if (url.pathname === '/api/push/test' && request.method === 'POST') {
    if (!limiter.allow(`push_test:${profileId}`, 5, 30_000)) {
      return jsonRes({ error: 'rate_limited' }, 429);
    }
    if (!isVapidConfigured(env)) {
      return jsonRes({ ok: false, error: 'vapid_not_configured' }, 503);
    }
    const testNotif: NotificationDTO = {
      id: `test_${Date.now()}`,
      profileId,
      type: 'nudge',
      title: 'تست اعلان زنده ریلا 💗',
      body: 'اعلان‌های مرورگر روی این دستگاه با موفقیت فعال هستند.',
      refType: 'home',
      refId: null,
      actorId: null,
      readAt: null,
      createdAt: Date.now(),
    };
    const res = await dispatchPushForNotification(sql, env, testNotif, { bypassDnd: true });
    return jsonRes({ ok: true, ...res }, 200);
  }

  return jsonRes({ error: 'not_found' }, 404);
}
