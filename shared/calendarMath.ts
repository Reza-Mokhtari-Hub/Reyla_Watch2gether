/**
 * Lightweight, zero-dependency Jalali (Solar Hijri) & Gregorian calendar conversions
 * and DST-aware timezone wall-clock helpers shared between Worker and Client.
 */

export type CalendarSystem = 'jalali' | 'gregorian';

export interface CalendarYMD {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

export interface ZonedDateTime extends CalendarYMD {
  hour: number; // 0-23
  minute: number; // 0-59
  weekday: number; // 0=Sunday .. 6=Saturday
}

const JALALI_BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192,
  2262, 2324, 2394, 2456, 3178,
];

function div(a: number, b: number): number {
  return Math.trunc(a / b);
}

function mod(a: number, b: number): number {
  return a - div(a, b) * b;
}

function jalCal(jy: number): { leap: number; gy: number; march: number } {
  const bl = JALALI_BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = JALALI_BREAKS[0];
  let jump = 0;

  for (let i = 1; i < bl; i += 1) {
    const jm = JALALI_BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }

  let n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) {
    leapJ += 1;
  }

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;

  if (jump - n < 6) {
    n = n - jump + div(jump + 4, 33) * 33;
  }
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;

  return { leap, gy, march };
}

function g2d(gy: number, gm: number, gd: number): number {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
    div(153 * mod(gm + 9, 12) + 2, 5) +
    gd -
    34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn: number): CalendarYMD {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { year: gy, month: gm, day: gd };
}

function j2d(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

function d2j(jdn: number): CalendarYMD {
  const gy = d2g(jdn).year;
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = g2d(gy, 3, r.march);
  let k = jdn - jdn1f;
  let jm = 0;
  let jd = 0;
  if (k >= 0) {
    if (k <= 185) {
      jm = 1 + div(k, 31);
      jd = mod(k, 31) + 1;
      return { year: jy, month: jm, day: jd };
    } else {
      k -= 186;
    }
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  jm = 7 + div(k, 30);
  jd = mod(k, 30) + 1;
  return { year: jy, month: jm, day: jd };
}

export function isValidGregorianDate(gy: number, gm: number, gd: number): boolean {
  if (!Number.isInteger(gy) || !Number.isInteger(gm) || !Number.isInteger(gd)) return false;
  if (gy < 1900 || gy > 2200 || gm < 1 || gm > 12 || gd < 1) return false;
  const maxDay = new Date(Date.UTC(gy, gm, 0)).getUTCDate();
  return gd <= maxDay;
}

export function isJalaliLeapYear(jy: number): boolean {
  return jalCal(jy).leap === 0;
}

export function jalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isJalaliLeapYear(jy) ? 30 : 29;
}

export function gregorianMonthLength(gy: number, gm: number): number {
  return new Date(Date.UTC(gy, gm, 0)).getUTCDate();
}

export function isValidJalaliDate(jy: number, jm: number, jd: number): boolean {
  if (!Number.isInteger(jy) || !Number.isInteger(jm) || !Number.isInteger(jd)) return false;
  if (jy < 1300 || jy > 1550 || jm < 1 || jm > 12 || jd < 1) return false;
  return jd <= jalaliMonthLength(jy, jm);
}

export function gregorianToJalali(gy: number, gm: number, gd: number): CalendarYMD {
  return d2j(g2d(gy, gm, gd));
}

export function jalaliToGregorian(jy: number, jm: number, jd: number): CalendarYMD {
  return d2g(j2d(jy, jm, jd));
}

export function isValidTimeZone(tz?: string | null): tz is string {
  if (!tz || typeof tz !== 'string') return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Extracts exact local wall-clock year/month/day/hour/minute/weekday from UTC ms
 * in the specified IANA timezone (DST-safe).
 */
export function getZonedGregorianDateTime(utcMs: number, timeZone?: string | null): ZonedDateTime {
  const tz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const d = new Date(utcMs);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
    hour12: false,
  }).formatToParts(d);

  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }

  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  let hour = parseInt(map.hour || '0', 10);
  if (hour === 24) hour = 0;

  return {
    year: parseInt(map.year, 10),
    month: parseInt(map.month, 10),
    day: parseInt(map.day, 10),
    hour,
    minute: parseInt(map.minute || '0', 10),
    weekday: weekdayMap[map.weekday] ?? d.getUTCDay(),
  };
}

/**
 * Converts a local wall-clock Gregorian date+time in an IANA timezone to exact UTC Unix ms.
 */
export function zonedGregorianToUtcMs(
  gy: number,
  gm: number,
  gd: number,
  hour: number = 21,
  minute: number = 0,
  timeZone?: string | null
): number {
  const tz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  let guess = Date.UTC(gy, gm - 1, gd, hour, minute, 0, 0);
  if (tz === 'UTC') return guess;

  const targetAsUtc = Date.UTC(gy, gm - 1, gd, hour, minute, 0, 0);
  for (let i = 0; i < 3; i++) {
    const z = getZonedGregorianDateTime(guess, tz);
    const zAsUtc = Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, 0, 0);
    const delta = targetAsUtc - zAsUtc;
    if (delta === 0) break;
    guess += delta;
  }
  return guess;
}

export function getZonedYMD(
  utcMs: number,
  cal: CalendarSystem,
  timeZone?: string | null
): CalendarYMD & { hour: number; minute: number; weekday: number } {
  const g = getZonedGregorianDateTime(utcMs, timeZone);
  if (cal === 'gregorian') return g;
  const j = gregorianToJalali(g.year, g.month, g.day);
  return {
    year: j.year,
    month: j.month,
    day: j.day,
    hour: g.hour,
    minute: g.minute,
    weekday: g.weekday,
  };
}

export function zonedCalendarToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  cal: CalendarSystem,
  timeZone?: string | null
): number {
  const g = cal === 'jalali' ? jalaliToGregorian(year, month, day) : { year, month, day };
  return zonedGregorianToUtcMs(g.year, g.month, g.day, hour, minute, timeZone);
}

/**
 * Returns YYYY-MM-DD key in the chosen calendar system & timezone.
 */
export function formatYMDKey(ymd: CalendarYMD): string {
  const y = String(ymd.year).padStart(4, '0');
  const m = String(ymd.month).padStart(2, '0');
  const d = String(ymd.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const JALALI_MONTH_NAMES_FA = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
] as const;

export const JALALI_MONTH_NAMES_EN = [
  'Farvardin',
  'Ordibehesht',
  'Khordad',
  'Tir',
  'Mordad',
  'Shahrivar',
  'Mehr',
  'Aban',
  'Azar',
  'Dey',
  'Bahman',
  'Esfand',
] as const;

export const GREGORIAN_MONTH_NAMES_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const GREGORIAN_MONTH_NAMES_FA = [
  'ژانویه',
  'فوریه',
  'مارس',
  'آوریل',
  'مه',
  'ژوئن',
  'ژوئیه',
  'اوت',
  'سپتامبر',
  'اکتبر',
  'نوامبر',
  'دسامبر',
] as const;
