import React, { useState, useEffect } from 'react';
import { Eye, EyeOff, Lock, Heart, ShieldAlert, KeyRound } from 'lucide-react';
import { useI18n, toPersianDigits } from '../../i18n';
import { useAppStore } from '../../store';

export const GateScreen: React.FC = () => {
  const { t, lang, persianDigits } = useI18n();
  const { setAuthenticated, setScreen } = useAppStore();

  const [checkingStatus, setCheckingStatus] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntilSec, setLockedUntilSec] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/status', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { needsSetup?: boolean } | null) => {
        if (!cancelled && data && typeof data.needsSetup === 'boolean') {
          setNeedsSetup(data.needsSetup);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setCheckingStatus(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Countdown timer if throttled
  useEffect(() => {
    if (!lockedUntilSec || lockedUntilSec <= 0) return;
    const interval = setInterval(() => {
      setLockedUntilSec((prev) => (prev && prev > 1 ? prev - 1 : null));
    }, 1000);
    return () => clearInterval(interval);
  }, [lockedUntilSec]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || lockedUntilSec) return;

    setError(null);

    if (needsSetup) {
      if (password.trim().length < 4) {
        setError(t('setupPasswordTooShort'));
        return;
      }
      if (password !== confirmPassword) {
        setError(t('setupPasswordMismatch'));
        return;
      }
    }

    setLoading(true);

    try {
      const endpoint = needsSetup ? '/api/setup' : '/api/login';
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });

      if (needsSetup) {
        if (resp.status === 409) {
          setNeedsSetup(false);
          setConfirmPassword('');
          setError(t('setupAlreadyConfigured'));
          return;
        }
        if (resp.status === 400) {
          setError(t('setupPasswordTooShort'));
          return;
        }
        if (!resp.ok) {
          setError(t('serverNotConfigured'));
          return;
        }
        setAuthenticated(true);
        setScreen('profiles');
        return;
      }

      if (resp.status === 429) {
        const data = await resp.json().catch(() => ({}));
        const retryAfter = data.retryAfter || 900;
        setLockedUntilSec(retryAfter);
        setError(t('lockedMessage'));
      } else if (resp.status === 503) {
        const data = await resp.json().catch(() => ({}));
        if (data.error === 'setup_required') {
          setNeedsSetup(true);
          setPassword('');
          setConfirmPassword('');
        } else {
          setError(t('serverNotConfigured'));
        }
      } else if (!resp.ok) {
        setError(t('invalidPassword'));
      } else {
        setAuthenticated(true);
        setScreen('profiles');
      }
    } catch {
      setError('خطا در برقراری ارتباط با سرور. دوباره تلاش کنید.');
    } finally {
      setLoading(false);
    }
  };

  const renderSeconds = (sec: number) => {
    const text = `${sec} ${t('seconds')}`;
    return lang === 'fa' && persianDigits ? toPersianDigits(text) : text;
  };

  if (checkingStatus) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#0A0A0F]">
        <div className="w-8 h-8 border-2 border-[#FF5C7A]/30 border-t-[#FF5C7A] rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center p-4 bg-[#0A0A0F] text-[#F2F2F7]">
      <div className="w-full max-w-sm flex flex-col items-center">
        {/* Logo and title */}
        <div className="w-16 h-16 rounded-2xl bg-[#13131A] border border-[#FF5C7A]/30 flex items-center justify-center mb-6 shadow-lg shadow-[#FF5C7A]/10">
          {needsSetup ? (
            <KeyRound className="w-8 h-8 text-[#FF5C7A]" />
          ) : (
            <Heart className="w-8 h-8 text-[#FF5C7A] fill-[#FF5C7A]/20" />
          )}
        </div>

        <h1 className="text-3xl font-bold tracking-tight mb-2 text-center text-[#F2F2F7]">
          {needsSetup ? t('setupTitle') : t('gateTitle')}
        </h1>
        <p className="text-sm text-[#9B9BB0] mb-8 text-center max-w-[290px] leading-relaxed">
          {needsSetup ? t('setupSubtitle') : t('gateSubtitle')}
        </p>

        {/* Lock warning if throttled */}
        {!needsSetup && lockedUntilSec && (
          <div className="w-full mb-6 p-4 rounded-xl bg-[#FF6B6B]/10 border border-[#FF6B6B]/30 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-[#FF6B6B] shrink-0 mt-0.5" />
            <div className="text-xs">
              <p className="font-semibold text-[#FF6B6B] mb-1">{t('lockedTitle')}</p>
              <p className="text-[#F2F2F7]/80">
                {t('lockedMessage')}{' '}
                <span className="font-bold text-[#FF6B6B]">{renderSeconds(lockedUntilSec)}</span>
              </p>
            </div>
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="w-full flex flex-col gap-4">
          <div className="relative w-full">
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={needsSetup ? t('setupPasswordPlaceholder') : t('passwordPlaceholder')}
              disabled={(!needsSetup && Boolean(lockedUntilSec)) || loading}
              className="w-full h-12 px-4 ps-11 pe-12 rounded-xl bg-[#13131A] border border-white/10 text-[#F2F2F7] placeholder-[#9B9BB0]/60 text-sm focus:outline-none focus:border-[#FF5C7A] focus:ring-1 focus:ring-[#FF5C7A] transition-all disabled:opacity-50"
              autoFocus
            />
            <Lock className="w-4 h-4 text-[#9B9BB0] absolute start-4 top-4 pointer-events-none" />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute end-4 top-3 text-[#9B9BB0] hover:text-[#F2F2F7] p-1 rounded transition-colors"
              tabIndex={-1}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          {needsSetup && (
            <div className="relative w-full">
              <input
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={t('setupConfirmPlaceholder')}
                disabled={loading}
                className="w-full h-12 px-4 ps-11 pe-4 rounded-xl bg-[#13131A] border border-white/10 text-[#F2F2F7] placeholder-[#9B9BB0]/60 text-sm focus:outline-none focus:border-[#FF5C7A] focus:ring-1 focus:ring-[#FF5C7A] transition-all disabled:opacity-50"
              />
              <Lock className="w-4 h-4 text-[#9B9BB0] absolute start-4 top-4 pointer-events-none" />
            </div>
          )}

          {error && !lockedUntilSec && (
            <div className="p-3 rounded-lg bg-[#FF6B6B]/10 border border-[#FF6B6B]/20 text-xs text-[#FF6B6B] text-center">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={
              !password ||
              (needsSetup && !confirmPassword) ||
              (!needsSetup && Boolean(lockedUntilSec)) ||
              loading
            }
            className="w-full h-12 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 active:scale-[0.99] text-white font-medium text-sm flex items-center justify-center transition-all disabled:opacity-40 disabled:pointer-events-none shadow-md shadow-[#FF5C7A]/20"
          >
            {loading ? (
              <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : needsSetup ? (
              t('setupButton')
            ) : (
              t('enterButton')
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
