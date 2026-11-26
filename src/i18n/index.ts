import { create } from 'zustand';
import { fa, type TranslationKey } from './fa';
import { en } from './en';

export type Language = 'fa' | 'en';
export type CalendarType = 'jalali' | 'gregorian';

interface I18nState {
  lang: Language;
  calendar: CalendarType;
  persianDigits: boolean;
  setLang: (lang: Language) => void;
  setCalendar: (cal: CalendarType) => void;
  setPersianDigits: (enabled: boolean) => void;
  t: (key: TranslationKey) => string;
}

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(input: string | number): string {
  const str = String(input);
  return str.replace(/[0-9]/g, (d) => PERSIAN_DIGITS[parseInt(d, 10)]);
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const s = Math.floor(seconds % 60);
  const m = Math.floor((seconds / 60) % 60);
  const h = Math.floor(seconds / 3600);

  const pad = (n: number) => n.toString().padStart(2, '0');
  if (h > 0) {
    return `${h}:${pad(m)}:${pad(s)}`;
  }
  return `${pad(m)}:${pad(s)}`;
}

export function formatDateString(
  timestamp: number | string | Date,
  lang: Language = 'fa',
  calendar: CalendarType = 'jalali',
  usePersianDigits: boolean = true
): string {
  const date = new Date(timestamp);
  if (isNaN(date.getTime())) return '';

  const locale = lang === 'fa'
    ? (calendar === 'jalali' ? 'fa-IR-u-ca-persian' : 'fa-IR')
    : 'en-US';

  const formatted = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);

  if (lang === 'fa' && usePersianDigits) {
    return toPersianDigits(formatted);
  }
  return formatted;
}

export function formatRelativeTime(
  timestamp: number,
  lang: Language = 'fa',
  usePersianDigits: boolean = true
): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return lang === 'fa' ? 'چند لحظه پیش' : 'just now';

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    const text = lang === 'fa' ? `${diffMin} دقیقه پیش` : `${diffMin}m ago`;
    return lang === 'fa' && usePersianDigits ? toPersianDigits(text) : text;
  }

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    const text = lang === 'fa' ? `${diffHours} ساعت پیش` : `${diffHours}h ago`;
    return lang === 'fa' && usePersianDigits ? toPersianDigits(text) : text;
  }

  const diffDays = Math.floor(diffHours / 24);
  const text = lang === 'fa' ? `${diffDays} روز پیش` : `${diffDays}d ago`;
  return lang === 'fa' && usePersianDigits ? toPersianDigits(text) : text;
}

export const useI18n = create<I18nState>((set, get) => {
  // Load saved preferences from localStorage
  const savedLang = (localStorage.getItem('reyla_lang') as Language) || 'fa';
  const savedCal = (localStorage.getItem('reyla_cal') as CalendarType) || (savedLang === 'fa' ? 'jalali' : 'gregorian');
  const savedDigits = localStorage.getItem('reyla_pdigits') !== 'false';

  return {
    lang: savedLang,
    calendar: savedCal,
    persianDigits: savedDigits,

    setLang: (lang) => {
      localStorage.setItem('reyla_lang', lang);
      document.documentElement.lang = lang;
      document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
      set({ lang });
    },

    setCalendar: (calendar) => {
      localStorage.setItem('reyla_cal', calendar);
      set({ calendar });
    },

    setPersianDigits: (persianDigits) => {
      localStorage.setItem('reyla_pdigits', String(persianDigits));
      set({ persianDigits });
    },

    t: (key) => {
      const { lang } = get();
      const dict = lang === 'fa' ? fa : en;
      return dict[key] || fa[key] || (key as string);
    },
  };
});
