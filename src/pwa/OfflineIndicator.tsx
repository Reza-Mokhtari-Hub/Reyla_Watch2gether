import React from 'react';
import { WifiOff } from 'lucide-react';
import { useI18n } from '../i18n';
import { useOnlineStatus } from './usePWA';

export function OfflineIndicator() {
  const online = useOnlineStatus();
  const { lang } = useI18n();

  if (online) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="px-4 py-2 rounded-2xl bg-[#F5B84B]/12 border border-[#F5B84B]/30 text-[#F5B84B] text-xs font-medium flex items-center gap-2.5"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>
        {lang === 'fa'
          ? 'اتصال اینترنت قطع است — در حال نمایش پوسته آفلاین؛ پخش و همگام‌سازی پس از اتصال فعال می‌شوند.'
          : 'You are offline — showing offline shell. Playback & realtime sync will resume when connected.'}
      </span>
    </div>
  );
}
