import React from 'react';
import {
  Calendar,
  Film,
  Heart,
  Layers,
  ListVideo,
  Plus,
  Ticket,
  Tv,
} from 'lucide-react';
import { useI18n, toPersianDigits } from '../../../i18n';
import type { LibraryTab } from '../../../store';

interface LibraryToolbarProps {
  libraryTab: LibraryTab;
  onSelectTab: (tab: LibraryTab) => void;
  totalPlaylistsCount: number;
  totalSeriesCount: number;
  totalItemsCount: number;
  favoritesCount: number;
  plansCount: number;
  onOpenNewPlaylist: (kind: 'playlist' | 'series') => void;
  onOpenNewPlan: () => void;
}

export const LibraryToolbar: React.FC<LibraryToolbarProps> = ({
  libraryTab,
  onSelectTab,
  totalPlaylistsCount,
  totalSeriesCount,
  totalItemsCount,
  favoritesCount,
  plansCount,
  onOpenNewPlaylist,
  onOpenNewPlan,
}) => {
  const { t, lang, persianDigits } = useI18n();
  const fmt = (n: number) => (lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n));

  const tabs: Array<{
    id: LibraryTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    activeClass: string;
  }> = [
    {
      id: 'all',
      label: t('allItems'),
      icon: <Layers className="w-4 h-4 shrink-0" />,
      badge: totalItemsCount,
      activeClass: 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20',
    },
    {
      id: 'playlists',
      label: t('playlists'),
      icon: <ListVideo className="w-4 h-4 shrink-0" />,
      badge: totalPlaylistsCount,
      activeClass: 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20',
    },
    {
      id: 'series',
      label: t('series'),
      icon: <Tv className="w-4 h-4 shrink-0" />,
      badge: totalSeriesCount,
      activeClass: 'bg-[#38BDF8] text-[#0A0A0F] shadow-md shadow-[#38BDF8]/20',
    },
    {
      id: 'favorites',
      label: t('favorites'),
      icon: <Heart className="w-4 h-4 shrink-0" />,
      badge: favoritesCount,
      activeClass: 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20',
    },
    {
      id: 'history',
      label: t('history'),
      icon: <Ticket className="w-4 h-4 shrink-0" />,
      activeClass: 'bg-[#F5B84B] text-[#0A0A0F] shadow-md shadow-[#F5B84B]/20',
    },
    {
      id: 'plans',
      label: t('plans'),
      icon: <Calendar className="w-4 h-4 shrink-0" />,
      badge: plansCount,
      activeClass: 'bg-[#3DD68C] text-[#0A0A0F] shadow-md shadow-[#3DD68C]/20',
    },
  ];

  return (
    <header className="flex flex-col gap-3.5 pb-4 border-b border-white/[0.08]">
      {/* Top Cinema Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#161621] border border-white/10 flex items-center justify-center text-[#FF5C7A]">
            <Film className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-[#F2F2F7] tracking-tight">
              کتابخانه سینمای ما
            </h1>
            <p className="text-xs text-[#9B9BB0] tabular-nums">
              {fmt(totalItemsCount)} عنوان در {fmt(totalPlaylistsCount + totalSeriesCount)} مجموعه
            </p>
          </div>
        </div>

        {/* Primary Contextual Action */}
        <div className="flex items-center gap-2">
          {libraryTab === 'plans' ? (
            <button
              type="button"
              onClick={onOpenNewPlan}
              className="min-h-[44px] px-4 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-[#FF5C7A]/20 transition-transform active:scale-95 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{t('newPlanTitle')}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onOpenNewPlaylist('playlist')}
                className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-[#F2F2F7] text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4 text-[#FF5C7A]" />
                <span>{t('createPlaylist')}</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenNewPlaylist('series')}
                className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-[#F2F2F7] text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4 text-[#38BDF8]" />
                <span>{t('createSeries')}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Navigation Tabs (Horizontal Snap Scroll on Mobile, Inline on Desktop) */}
      <nav
        aria-label="بخش‌های کتابخانه"
        className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
      >
        {tabs.map((tab) => {
          const isActive = libraryTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              className={`min-h-[44px] px-3.5 rounded-xl text-xs font-bold flex items-center gap-2 shrink-0 transition-colors cursor-pointer whitespace-nowrap ${
                isActive
                  ? tab.activeClass
                  : 'bg-[#13131A] hover:bg-[#1B1B25] text-[#9B9BB0] hover:text-white border border-white/[0.06]'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {typeof tab.badge === 'number' && tab.badge > 0 && (
                <span
                  className={`text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md ${
                    isActive ? 'bg-black/20' : 'bg-white/[0.06] text-[#9B9BB0]'
                  }`}
                >
                  {fmt(tab.badge)}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
