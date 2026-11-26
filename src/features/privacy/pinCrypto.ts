/**
 * Client-Side UI Privacy PIN Crypto & Lockout Manager (Phase 5).
 * Strictly protects visual UI access on shared/unlocked devices using PBKDF2-SHA256 + salt.
 * Does NOT alter or bypass server HTTPOnly cookie authentication or WebSocket security.
 */

export interface PrivacyPinRecord {
  enabled: boolean;
  saltB64: string;
  hashB64: string;
  iterations: number;
  inactivityMinutes: number; // 0 = manual only, 1, 5, 15
  updatedAt: number;
}

export interface LockoutState {
  failedAttempts: number;
  lockedUntil: number;
}

const STORAGE_PIN_KEY = 'reyla_ui_privacy_pin_v1';
const STORAGE_LOCKOUT_KEY = 'reyla_ui_privacy_lockout_v1';
const STORAGE_LOCKED_FLAG_KEY = 'reyla_ui_privacy_locked_flag_v1';
const PBKDF2_ITERATIONS = 100_000;

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,8}$/.test(pin.trim());
}

export async function derivePinHash(
  pin: string,
  salt: Uint8Array,
  iterations: number = PBKDF2_ITERATIONS
): Promise<string> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(pin.trim()),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return toB64(new Uint8Array(bits));
}

export async function createPrivacyPinRecord(
  pin: string,
  inactivityMinutes: number = 5
): Promise<PrivacyPinRecord> {
  if (!isValidPinFormat(pin)) {
    throw new Error('invalid_pin_format');
  }
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hashB64 = await derivePinHash(pin, salt, PBKDF2_ITERATIONS);
  return {
    enabled: true,
    saltB64: toB64(salt),
    hashB64,
    iterations: PBKDF2_ITERATIONS,
    inactivityMinutes: Math.max(0, Math.min(60, Math.floor(inactivityMinutes))),
    updatedAt: Date.now(),
  };
}

export async function verifyPrivacyPin(pin: string, record: PrivacyPinRecord): Promise<boolean> {
  if (!record.enabled || !record.saltB64 || !record.hashB64) return true;
  if (!pin || !pin.trim()) return false;
  try {
    const salt = fromB64(record.saltB64);
    const derived = await derivePinHash(pin, salt, record.iterations || PBKDF2_ITERATIONS);
    if (derived.length !== record.hashB64.length) return false;
    let diff = 0;
    for (let i = 0; i < derived.length; i++) {
      diff |= derived.charCodeAt(i) ^ record.hashB64.charCodeAt(i);
    }
    return diff === 0;
  } catch {
    return false;
  }
}

export function loadPrivacyPinRecord(): PrivacyPinRecord | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_PIN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PrivacyPinRecord;
    if (!parsed || !parsed.enabled || !parsed.saltB64 || !parsed.hashB64) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function savePrivacyPinRecord(record: PrivacyPinRecord | null): void {
  if (typeof localStorage === 'undefined') return;
  if (!record || !record.enabled) {
    localStorage.removeItem(STORAGE_PIN_KEY);
    localStorage.removeItem(STORAGE_LOCKOUT_KEY);
    localStorage.removeItem(STORAGE_LOCKED_FLAG_KEY);
    return;
  }
  localStorage.setItem(STORAGE_PIN_KEY, JSON.stringify(record));
}

export function loadLockoutState(): LockoutState {
  if (typeof localStorage === 'undefined') return { failedAttempts: 0, lockedUntil: 0 };
  try {
    const raw = localStorage.getItem(STORAGE_LOCKOUT_KEY);
    if (!raw) return { failedAttempts: 0, lockedUntil: 0 };
    const parsed = JSON.parse(raw);
    return {
      failedAttempts: Number(parsed?.failedAttempts || 0),
      lockedUntil: Number(parsed?.lockedUntil || 0),
    };
  } catch {
    return { failedAttempts: 0, lockedUntil: 0 };
  }
}

export function computeNextLockoutState(
  prev: LockoutState,
  success: boolean,
  now: number = Date.now()
): LockoutState {
  if (success) {
    return { failedAttempts: 0, lockedUntil: 0 };
  }
  const fails = prev.failedAttempts + 1;
  let lockMs = 0;
  if (fails >= 8) lockMs = 120_000;
  else if (fails >= 5) lockMs = 30_000;
  return {
    failedAttempts: fails,
    lockedUntil: lockMs > 0 ? now + lockMs : prev.lockedUntil,
  };
}

export function saveLockoutState(state: LockoutState): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(STORAGE_LOCKOUT_KEY, JSON.stringify(state));
}

export function getPersistedLockedFlag(): boolean {
  if (typeof localStorage === 'undefined') return false;
  return localStorage.getItem(STORAGE_LOCKED_FLAG_KEY) === '1';
}

export function setPersistedLockedFlag(locked: boolean): void {
  if (typeof localStorage === 'undefined') return;
  if (locked) localStorage.setItem(STORAGE_LOCKED_FLAG_KEY, '1');
  else localStorage.removeItem(STORAGE_LOCKED_FLAG_KEY);
}
