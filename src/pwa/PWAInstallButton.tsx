import React from 'react';
import { Download, CheckCircle2, Smartphone } from 'lucide-react';
import { useI18n } from '../i18n';
import { usePWAInstall } from './usePWA';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { t, lang } = useI18n();
  const { canInstall, isInstalled, isIosSafari, promptInstall } = usePWAInstall();

  if (isInstalled) {
    return (
      <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[#4ADE80]/10 border border-[#4ADE80]/25 text-[#4ADE80] text-xs font-medium">
        <CheckCircle2 className="w-4 h-4 shrink-0" />
        <span>{t('pwaInstalledBadge')}</span>
      </div>
    );
  }

  if (canInstall) {
    return (
      <button
        type="button"
        onClick={() => promptInstall()}
        className={`${
          compact ? 'px-3.5 py-2 text-xs' : 'w-full px-4 py-3 text-xs'
        } min-h-[44px] rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white font-bold flex items-center justify-center gap-2 transition-all cursor-pointer shadow-lg shadow-[#FF5C7A]/20`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>{t('pwaInstallAction')}</span>
      </button>
    );
  }

  if (isIosSafari && !compact) {
    return (
      <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 text-[11px] text-[#9B9BB0] flex items-start gap-2.5 leading-relaxed">
        <Smartphone className="w-4 h-4 text-[#FF5C7A] shrink-0 mt-0.5" />
        <span>
          {lang === 'fa'
            ? 'در آیفون/آیپد: در سافاری دکمه Share را بزنید و گزینه Add to Home Screen را انتخاب کنید تا ریلا به‌صورت اپ نصب شود.'
            : 'On iOS Safari: tap the Share button and choose "Add to Home Screen" to install ReyLa.'}
        </span>
      </div>
    );
  }

  return (
    <div className="text-[11px] text-[#9B9BB0]">
      {t('pwaBrowserHint')}
    </div>
  );
}
