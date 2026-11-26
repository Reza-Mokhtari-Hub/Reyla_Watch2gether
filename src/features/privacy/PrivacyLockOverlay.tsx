import React, { useEffect, useState } from 'react';
import { Lock, Delete, ShieldCheck, AlertCircle } from 'lucide-react';
import { useI18n, toPersianDigits } from '../../i18n';
import {
  loadPrivacyPinRecord,
  loadLockoutState,
  saveLockoutState,
  computeNextLockoutState,
  verifyPrivacyPin,
} from './pinCrypto';

interface PrivacyLockOverlayProps {
  onUnlock: () => void;
}

export function PrivacyLockOverlay({ onUnlock }: PrivacyLockOverlayProps) {
  const { t, lang, persianDigits } = useI18n();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lockout, setLockout] = useState(() => loadLockoutState());
  const [nowMs, setNowMs] = useState(() => Date.now());

  const remainingSec = Math.max(0, Math.ceil((lockout.lockedUntil - nowMs) / 1000));
  const isLockedOut = remainingSec > 0;

  useEffect(() => {
    if (!isLockedOut) return;
    const timer = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(timer);
  }, [isLockedOut]);

  const handleDigit = (d: string) => {
    if (isLockedOut || busy) return;
    setError(null);
    if (pin.length < 8) {
      setPin((p) => p + d);
    }
  };

  const handleBackspace = () => {
    if (busy) return;
    setError(null);
    setPin((p) => p.slice(0, -1));
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isLockedOut || busy) return;

    const record = loadPrivacyPinRecord();
    if (!record) {
      onUnlock();
      return;
    }

    setBusy(true);
    try {
      const ok = await verifyPrivacyPin(pin, record);
      const nextLock = computeNextLockoutState(lockout, ok, Date.now());
      saveLockoutState(nextLock);
      setLockout(nextLock);

      if (ok) {
        setPin('');
        setError(null);
        onUnlock();
      } else {
        setPin('');
        setError(
          nextLock.lockedUntil > Date.now()
            ? t('privacyPinTooManyAttempts')
            : t('privacyPinWrong')
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('privacyLockTitle')}
      className="fixed inset-0 z-[100] bg-[#0A0A0F] flex flex-col items-center justify-center p-6 select-none"
    >
      {/* Intentionally neutral obsidian cinema backdrop — reveals zero titles, notifications, or messages */}
      <div className="w-full max-w-xs p-6 rounded-3xl bg-[#13131A] border border-white/10 shadow-2xl flex flex-col items-center gap-5">
        <div className="w-14 h-14 rounded-2xl bg-[#FF5C7A]/12 border border-[#FF5C7A]/30 text-[#FF5C7A] flex items-center justify-center">
          <Lock className="w-6 h-6" />
        </div>

        <div className="text-center space-y-1">
          <h1 className="text-lg font-bold text-white">{t('privacyLockTitle')}</h1>
          <p className="text-xs text-[#9B9BB0] leading-relaxed">{t('privacyLockNeutralSubtitle')}</p>
        </div>

        {/* Masked PIN Dots */}
        <form onSubmit={handleSubmit} className="w-full flex flex-col items-center gap-4">
          <div className="flex items-center justify-center gap-2 min-h-[28px]" dir="ltr">
            {Array.from({ length: Math.max(4, pin.length) }).map((_, idx) => (
              <span
                key={idx}
                className={`w-3.5 h-3.5 rounded-full border transition-all ${
                  idx < pin.length
                    ? 'bg-[#FF5C7A] border-[#FF5C7A] scale-110'
                    : 'bg-white/5 border-white/20'
                }`}
              />
            ))}
          </div>

          {/* Numeric Keypad */}
          <div className="grid grid-cols-3 gap-2.5 w-full" dir="ltr">
            {digits.map((d) => (
              <button
                key={d}
                type="button"
                disabled={isLockedOut || busy}
                onClick={() => handleDigit(d)}
                className="min-h-[48px] rounded-2xl bg-white/[0.04] hover:bg-white/10 active:scale-95 border border-white/5 text-white font-semibold text-base transition-all cursor-pointer disabled:opacity-40"
              >
                {lang === 'fa' && persianDigits ? toPersianDigits(d) : d}
              </button>
            ))}
            <button
              type="button"
              onClick={handleBackspace}
              disabled={busy || pin.length === 0}
              className="min-h-[48px] rounded-2xl bg-white/[0.03] hover:bg-white/10 border border-white/5 text-[#9B9BB0] hover:text-white flex items-center justify-center transition-all cursor-pointer disabled:opacity-40"
              aria-label="Backspace"
            >
              <Delete className="w-5 h-5" />
            </button>
            <button
              type="button"
              disabled={isLockedOut || busy}
              onClick={() => handleDigit('0')}
              className="min-h-[48px] rounded-2xl bg-white/[0.04] hover:bg-white/10 active:scale-95 border border-white/5 text-white font-semibold text-base transition-all cursor-pointer disabled:opacity-40"
            >
              {lang === 'fa' && persianDigits ? toPersianDigits(0) : '0'}
            </button>
            <button
              type="submit"
              disabled={isLockedOut || busy || pin.length < 4}
              className="min-h-[48px] rounded-2xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white flex items-center justify-center transition-all cursor-pointer disabled:opacity-40 shadow-lg shadow-[#FF5C7A]/20"
              aria-label={t('privacyUnlockBtn')}
            >
              <ShieldCheck className="w-5 h-5" />
            </button>
          </div>
        </form>

        {isLockedOut && (
          <div className="w-full p-2.5 rounded-xl bg-[#F5B84B]/10 border border-[#F5B84B]/30 text-[#F5B84B] text-[11px] font-medium text-center">
            {t('privacyPinLockoutWait').replace(
              '{sec}',
              String(lang === 'fa' && persianDigits ? toPersianDigits(remainingSec) : remainingSec)
            )}
          </div>
        )}

        {error && !isLockedOut && (
          <div className="w-full p-2.5 rounded-xl bg-[#FF6B6B]/10 border border-[#FF6B6B]/30 text-[#FF6B6B] text-[11px] font-medium flex items-center justify-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>
    </div>
  );
}
