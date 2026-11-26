import React, { useState, useEffect } from 'react';
import { X, Subtitles, Upload, Share2, Plus, Minus, Check, Trash2, AlertTriangle } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store';
import { subtitleManager, type SubtitleMeta } from '../../player/subtitles';

export const SubtitlesModal: React.FC = () => {
  const { t } = useI18n();
  const { showSubtitlesModal, setShowSubtitlesModal } = useAppStore();

  const [meta, setMeta] = useState<SubtitleMeta>(subtitleManager.getMeta());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sharedToast, setSharedToast] = useState(false);

  useEffect(() => {
    return subtitleManager.subscribeMeta(setMeta);
  }, []);

  if (!showSubtitlesModal) return null;

  const cueCount = meta.cueCount > 0 ? meta.cueCount : null;
  const loadedFileName = meta.fileName || 'subtitles.srt';
  const offset = meta.style.offsetSec;
  const size = meta.style.size;
  const color = meta.style.color;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);

    try {
      await subtitleManager.loadFromFile(file);
    } catch (err: any) {
      setErrorMsg(err?.message || 'خطا در خواندن فایل زیرنویس');
    }
  };

  const handleShare = () => {
    if (!cueCount) return;
    subtitleManager.shareWithPartner(loadedFileName);
    setSharedToast(true);
    setTimeout(() => setSharedToast(false), 2000);
  };

  const handleClear = () => {
    subtitleManager.clear();
    setErrorMsg(null);
  };

  const handleAdjustOffset = (delta: number) => {
    subtitleManager.adjustOffset(delta);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md">
      <div className="w-full max-w-sm rounded-t-3xl sm:rounded-2xl bg-[#13131A] border-t sm:border border-white/10 p-5 flex flex-col gap-4 shadow-2xl max-h-[88dvh] overflow-y-auto pb-safe">
        {/* Mobile Drag Handle */}
        <div className="w-12 h-1.5 bg-white/20 rounded-full mx-auto -mt-1 mb-1 sm:hidden shrink-0" />

        <div className="flex items-center justify-between pb-2 border-b border-white/5">
          <div className="flex items-center gap-2">
            <Subtitles className="w-4 h-4 text-[#FF5C7A]" />
            <h3 className="text-sm font-bold text-[#F2F2F7]">{t('subtitles')}</h3>
          </div>
          <button
            onClick={() => setShowSubtitlesModal(false)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-white/5 text-[#9B9BB0] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* File picker */}
        <label className="w-full p-4 rounded-xl bg-[#1B1B25] border border-dashed border-white/10 hover:border-[#FF5C7A]/40 flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-colors text-center">
          <Upload className="w-5 h-5 text-[#FF5C7A]" />
          <span className="text-xs font-bold text-[#F2F2F7]">{t('loadSubtitles')}</span>
          <span className="text-[11px] text-[#9B9BB0]">پشتیبانی خودکار از فرمت‌های SRT و VTT با انکودینگ ویندوز ۱۲۵۶ فارسی</span>
          <input type="file" accept=".srt,.vtt" onChange={handleFileUpload} className="hidden" />
        </label>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-[#FF6B6B]/10 border border-[#FF6B6B]/20 text-xs text-[#FF6B6B] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {cueCount !== null && (
          <div className="text-xs text-[#3DD68C] text-center font-medium">
            ✓ {cueCount} خط زیرنویس ({loadedFileName}) با موفقیت بارگذاری شد.
          </div>
        )}

        {/* Share with partner & Clear */}
        <div className="flex gap-2">
          <button
            onClick={handleShare}
            disabled={!cueCount}
            className="flex-1 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-[#F2F2F7] flex items-center justify-center gap-2 transition-colors disabled:opacity-40 cursor-pointer"
          >
            {sharedToast ? <Check className="w-4 h-4 text-[#3DD68C]" /> : <Share2 className="w-4 h-4" />}
            {sharedToast ? 'ارسال شد!' : t('shareSubtitlesWithPartner')}
          </button>

          {cueCount !== null && (
            <button
              onClick={handleClear}
              className="min-h-[44px] px-3 rounded-xl bg-white/5 hover:bg-[#FF6B6B]/20 text-[#9B9BB0] hover:text-[#FF6B6B] flex items-center justify-center cursor-pointer"
              title="حذف زیرنویس"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Time offset adjustment */}
        <div>
          <label className="text-xs text-[#9B9BB0] mb-2 block">{t('subOffset')} (ثانیه):</label>
          <div className="flex items-center justify-between p-2 rounded-xl bg-[#1B1B25]">
            <button
              onClick={() => handleAdjustOffset(-0.5)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white/5 hover:bg-white/10 text-white cursor-pointer"
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="font-timecode text-xs font-bold text-white tabular-nums">
              {offset > 0 ? `+${offset}s` : `${offset}s`}
            </span>
            <button
              onClick={() => handleAdjustOffset(+0.5)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white/5 hover:bg-white/10 text-white cursor-pointer"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Text size */}
        <div>
          <label className="text-xs text-[#9B9BB0] mb-2 block">{t('subSize')}:</label>
          <div className="grid grid-cols-3 gap-2">
            {(['small', 'medium', 'large'] as const).map((s) => (
              <button
                key={s}
                onClick={() => subtitleManager.setStyle({ size: s })}
                className={`min-h-[40px] text-xs rounded-lg transition-colors cursor-pointer ${
                  size === s ? 'bg-[#FF5C7A] text-white font-bold' : 'bg-[#1B1B25] text-[#9B9BB0]'
                }`}
              >
                {s === 'small' ? 'کوچک' : s === 'medium' ? 'متوسط' : 'بزرگ'}
              </button>
            ))}
          </div>
        </div>

        {/* Text color */}
        <div>
          <label className="text-xs text-[#9B9BB0] mb-2 block">{t('subColor')}:</label>
          <div className="flex gap-2.5">
            {['#FFFFFF', '#FDE047', '#38BDF8'].map((c) => (
              <button
                key={c}
                onClick={() => subtitleManager.setStyle({ color: c })}
                className={`w-8 h-8 rounded-full border-2 cursor-pointer ${
                  color === c ? 'border-white scale-110' : 'border-transparent'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
