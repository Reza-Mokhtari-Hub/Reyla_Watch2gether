import React, { useState, useEffect } from 'react';
import { X, HardDrive, Monitor, AlertTriangle, Play, ChevronRight, Film } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store';
import { socketService } from '../../net/socket';
import { classifyMediaUrl } from '../../../shared/validate';
import { rtcService } from '../../net/rtc';
import type { PlaylistItem } from '../../../shared/protocol';

export const WhatToWatchSheet: React.FC = () => {
  const { t } = useI18n();
  const {
    showWhatToWatch,
    setShowWhatToWatch,
    playlistsMeta,
    myProfile,
    setPendingLocalFile,
    setScreen,
    setLibraryTab,
  } = useAppStore();

  const [activeTab, setActiveTab] = useState<'link' | 'local' | 'screen' | 'playlists'>('link');

  // Mode 1: Link
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(false);

  // Mode 3: Screen share feedback
  const [screenError, setScreenError] = useState<string | null>(null);
  const [startingScreen, setStartingScreen] = useState(false);

  // Mode 4: Inline Archive browser
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [listItems, setListItems] = useState<PlaylistItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  useEffect(() => {
    if (!showWhatToWatch) {
      setSelectedListId(null);
      setListItems([]);
      setScreenError(null);
      setStartingScreen(false);
    }
  }, [showWhatToWatch]);

  if (!showWhatToWatch) return null;

  const handleLoadLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setUrlError(null);

    const classified = classifyMediaUrl(urlInput);
    if (!classified.valid) {
      setUrlError(classified.error || 'آدرس نامعتبر است');
      return;
    }

    let resolvedTitle = titleInput.trim();
    if (!resolvedTitle && classified.kind === 'youtube' && classified.ytId) {
      setLoadingMeta(true);
      try {
        const resp = await fetch(`/api/yt-meta?id=${encodeURIComponent(classified.ytId)}`);
        if (resp.ok) {
          const meta = await resp.json();
          if (meta?.title) resolvedTitle = meta.title;
        }
      } catch {}
      setLoadingMeta(false);
    }

    if (!resolvedTitle) {
      resolvedTitle = classified.kind === 'youtube' ? 'ویدیو یوتیوب' : 'ویدیوی اینترنتی';
    }

    rtcService.stopScreenShare();
    socketService.send({
      t: 'cmd.media',
      media: {
        id: 0,
        kind: classified.kind || 'url',
        title: resolvedTitle,
        url: classified.cleanUrl,
        ytId: classified.ytId,
      },
      autoplay: true,
      startPos: 0,
    });

    setUrlInput('');
    setTitleInput('');
    setShowWhatToWatch(false);
    setScreen('room');
  };

  const handleSelectLocalFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    rtcService.stopScreenShare();
    setPendingLocalFile({ file, name: file.name, size: file.size });

    // Notify room of selected file fingerprint
    socketService.send({
      t: 'cmd.media',
      media: {
        id: 0,
        kind: 'file',
        title: file.name,
        fingerprint: {
          name: file.name,
          size: file.size,
          type: file.type,
        },
      },
      autoplay: false,
    });

    setShowWhatToWatch(false);
    setScreen('room');
  };

  const handleStartScreenShare = async () => {
    if (startingScreen) return;
    setScreenError(null);
    setStartingScreen(true);
    try {
      const stream = await rtcService.startScreenShare();
      if (stream) {
        socketService.send({
          t: 'cmd.media',
          media: {
            id: 0,
            kind: 'screen',
            title: 'اشتراک صفحه نمایش',
            streamerId: myProfile?.id,
          },
          autoplay: true,
        });
        setShowWhatToWatch(false);
        setScreen('room');
      } else {
        setScreenError(rtcService.getLastError() || 'اشتراک‌گذاری صفحه لغو یا مسدود شد.');
      }
    } finally {
      setStartingScreen(false);
    }
  };

  const handleOpenPlaylist = async (listId: string) => {
    setSelectedListId(listId);
    setLoadingList(true);
    try {
      const items = await socketService.request<PlaylistItem[]>({ t: 'lib.getPlaylist', listId });
      setListItems(Array.isArray(items) ? items : []);
    } catch {
      setListItems([]);
    } finally {
      setLoadingList(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md">
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-[#13131A] border-t sm:border border-white/10 p-5 sm:p-6 flex flex-col gap-5 shadow-2xl max-h-[88dvh] overflow-y-auto pb-safe">
        {/* Mobile Drag Handle */}
        <div className="w-12 h-1.5 bg-white/20 rounded-full mx-auto -mt-1 sm:hidden shrink-0" />

        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-white/5">
          <div className="flex items-center gap-2">
            <span className="text-xl">🎬</span>
            <h2 className="text-base font-bold text-[#F2F2F7]">{t('whatToWatch')}</h2>
          </div>
          <button
            onClick={() => setShowWhatToWatch(false)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-white/5 text-[#9B9BB0] hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab navigation */}
        <div className="grid grid-cols-4 gap-1.5 p-1 rounded-2xl bg-[#1B1B25]">
          <button
            onClick={() => setActiveTab('link')}
            className={`min-h-[44px] text-xs font-bold rounded-xl transition-colors flex items-center justify-center cursor-pointer ${
              activeTab === 'link' ? 'bg-[#FF5C7A] text-white shadow-md' : 'text-[#9B9BB0] hover:text-white'
            }`}
          >
            لینک وب
          </button>
          <button
            onClick={() => setActiveTab('local')}
            className={`min-h-[44px] text-xs font-bold rounded-xl transition-colors flex items-center justify-center cursor-pointer ${
              activeTab === 'local' ? 'bg-[#FF5C7A] text-white shadow-md' : 'text-[#9B9BB0] hover:text-white'
            }`}
          >
            فایل یکسان
          </button>
          <button
            onClick={() => setActiveTab('screen')}
            className={`min-h-[44px] text-xs font-bold rounded-xl transition-colors flex items-center justify-center cursor-pointer ${
              activeTab === 'screen' ? 'bg-[#FF5C7A] text-white shadow-md' : 'text-[#9B9BB0] hover:text-white'
            }`}
          >
            اشتراک تب
          </button>
          <button
            onClick={() => setActiveTab('playlists')}
            className={`min-h-[44px] text-xs font-bold rounded-xl transition-colors flex items-center justify-center cursor-pointer ${
              activeTab === 'playlists' ? 'bg-[#FF5C7A] text-white shadow-md' : 'text-[#9B9BB0] hover:text-white'
            }`}
          >
            آرشیو
          </button>
        </div>

        {/* Tab 1: Web Link */}
        {activeTab === 'link' && (
          <form onSubmit={handleLoadLink} className="flex flex-col gap-3.5">
            <div>
              <label className="text-xs text-[#9B9BB0] mb-1.5 block">{t('sourceLink')}:</label>
              <input
                type="text"
                inputMode="url"
                dir="ltr"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder={t('enterUrlPlaceholder')}
                className="w-full h-12 px-4 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A]"
                autoFocus
              />
            </div>

            <div>
              <label className="text-xs text-[#9B9BB0] mb-1.5 block">عنوان فیلم (اختیاری — برای یوتیوب خودکار پیدا می‌شود):</label>
              <input
                type="text"
                maxLength={120}
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                placeholder="مثلاً: قسمت ۵ سریال…"
                className="w-full h-11 px-4 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A]"
              />
            </div>

            {urlError && (
              <div className="p-3 rounded-xl bg-[#FF6B6B]/10 border border-[#FF6B6B]/20 text-xs text-[#FF6B6B] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{urlError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={!urlInput.trim() || loadingMeta}
              className="w-full min-h-[48px] rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white font-bold text-xs sm:text-sm disabled:opacity-40 transition-all active:scale-[0.98] shadow-lg shadow-[#FF5C7A]/25 cursor-pointer"
            >
              {loadingMeta ? 'در حال دریافت عنوان…' : t('loadButton')}
            </button>
          </form>
        )}

        {/* Tab 2: Same Local File */}
        {activeTab === 'local' && (
          <div className="flex flex-col gap-4 text-xs">
            <p className="text-[#9B9BB0] leading-relaxed">
              هر دو نفر یک فایل ویدیویی مشابه (مثلاً دانلودی با یک کیفیت) را از روی کامپیوتر یا گوشی خود انتخاب کنید. حجم فایل آپلود نمی‌شود و روی دستگاه شما پخش خواهد شد.
            </p>

            <label className="w-full p-6 rounded-2xl bg-[#1B1B25] border-2 border-dashed border-white/10 hover:border-[#FF5C7A]/40 flex flex-col items-center justify-center gap-2 cursor-pointer transition-colors">
              <HardDrive className="w-8 h-8 text-[#FF5C7A]" />
              <span className="font-bold text-[#F2F2F7]">{t('pickLocalFile')}</span>
              <span className="text-[11px] text-[#9B9BB0]">فرمت‌های پیشنهادی: MP4 (H.264 / AAC)</span>
              <input
                type="file"
                accept="video/*"
                onChange={handleSelectLocalFile}
                className="hidden"
              />
            </label>
          </div>
        )}

        {/* Tab 3: Screen / Tab share */}
        {activeTab === 'screen' && (
          <div className="flex flex-col gap-4 text-xs">
            <p className="text-[#9B9BB0] leading-relaxed">
              تصویر و صدای تب یا صفحه نمایش خود را به صورت زنده برای یار استریم کنید.
            </p>

            {screenError && (
              <div className="p-3 rounded-xl bg-[#FF6B6B]/10 border border-[#FF6B6B]/20 text-xs text-[#FF6B6B] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{screenError}</span>
              </div>
            )}

            <button
              onClick={handleStartScreenShare}
              disabled={startingScreen}
              className="w-full min-h-[48px] rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Monitor className="w-4 h-4" />
              {startingScreen ? 'در حال آماده‌سازی اشتراک صفحه…' : 'شروع اشتراک‌گذاری صفحه'}
            </button>

            <p className="text-[11px] text-[#9B9BB0]/80">
              نکته: برای اشتراک‌گذاری همراه با صدا، در پنجره مرورگر گزینه «تب کروم» (Chrome Tab) و «اشتراک صدای تب» را انتخاب کنید.
            </p>
          </div>
        )}

        {/* Tab 4: Playlists & Series (Browse & Play Directly) */}
        {activeTab === 'playlists' && (
          <div className="flex flex-col gap-2.5 max-h-72 overflow-y-auto">
            {selectedListId ? (
              <>
                <div className="flex items-center justify-between pb-2 border-b border-white/5">
                  <button
                    type="button"
                    onClick={() => setSelectedListId(null)}
                    className="min-h-[36px] px-2.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-[#F2F2F7] flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4 rtl:rotate-0 ltr:rotate-180" />
                    بازگشت به آرشیو
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const selMeta = playlistsMeta.find((p) => p.id === selectedListId);
                      useAppStore.getState().setActivePlaylist(selectedListId, listItems);
                      setLibraryTab(selMeta?.kind === 'series' ? 'series' : 'playlists');
                      setShowWhatToWatch(false);
                      setScreen('library');
                    }}
                    className="text-[11px] text-[#FF5C7A] hover:underline cursor-pointer"
                  >
                    مدیریت در کتابخانه
                  </button>
                </div>

                {loadingList ? (
                  <div className="py-8 flex justify-center">
                    <div className="w-6 h-6 border-2 border-[#FF5C7A]/30 border-t-[#FF5C7A] rounded-full animate-spin" />
                  </div>
                ) : listItems.length === 0 ? (
                  <p className="text-xs text-[#9B9BB0] text-center py-6">این لیست هنوز فیلم یا قسمتی ندارد.</p>
                ) : (
                  listItems.map((item, idx) => {
                    const selMeta = playlistsMeta.find((p) => p.id === selectedListId);
                    const isSeries = selMeta?.kind === 'series';
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          rtcService.stopScreenShare();
                          socketService.send({
                            t: 'cmd.media',
                            media: {
                              id: 0,
                              kind: item.kind,
                              title: item.title,
                              url: item.url,
                              ytId: item.ytId,
                              duration: item.duration,
                              itemId: item.id,
                            },
                            autoplay: true,
                            startPos: item.resumePos || 0,
                            queue: isSeries
                              ? {
                                  playlistId: selectedListId,
                                  mode: 'in-order',
                                  repeat: 'off',
                                  currentIndex: idx,
                                }
                              : undefined,
                          });
                          setShowWhatToWatch(false);
                          setScreen('room');
                        }}
                        className="w-full min-h-[52px] p-3 rounded-xl bg-[#1B1B25] hover:bg-white/10 flex items-center justify-between gap-2 cursor-pointer text-start transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Film className="w-4 h-4 text-[#FF5C7A] shrink-0" />
                          <span className="text-xs font-bold text-[#F2F2F7] truncate">{item.title}</span>
                          {item.season && item.episode && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-[#38BDF8] font-mono shrink-0">
                              S{String(item.season).padStart(2, '0')}E{String(item.episode).padStart(2, '0')}
                            </span>
                          )}
                        </div>
                        <span className="px-2.5 py-1 rounded-lg bg-[#FF5C7A] text-white text-[11px] font-bold flex items-center gap-1 shrink-0">
                          <Play className="w-3 h-3 fill-white" />
                          پخش
                        </span>
                      </button>
                    );
                  })
                )}
              </>
            ) : playlistsMeta.length === 0 ? (
              <p className="text-xs text-[#9B9BB0] text-center py-4">لیست پخشی موجود نیست.</p>
            ) : (
              playlistsMeta.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => handleOpenPlaylist(pl.id)}
                  className="w-full min-h-[52px] p-3 rounded-xl bg-[#1B1B25] hover:bg-white/10 flex items-center justify-between cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="text-xl">{pl.emoji}</span>
                    <span className="text-xs font-bold text-[#F2F2F7]">{pl.name}</span>
                    {pl.kind === 'series' && (
                      <span className="text-[10px] px-2 py-0.5 rounded-md bg-[#38BDF8]/15 text-[#38BDF8] font-bold">
                        سریال
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-[#9B9BB0] tabular-nums">
                    {pl.itemCount || 0} {pl.kind === 'series' ? 'قسمت' : 'ویدیو'}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
