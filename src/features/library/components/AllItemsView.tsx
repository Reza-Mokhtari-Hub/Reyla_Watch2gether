import React from 'react';
import { Layers, Search } from 'lucide-react';
import { useI18n, toPersianDigits } from '../../../i18n';
import type { LibraryItemWithMeta } from '../../../net/librarySync';
import { LibraryItemCard } from './LibraryItemCard';
import { LibrarySkeleton } from './LibrarySkeleton';
import { EmptyState } from './EmptyState';

interface AllItemsViewProps {
  items: LibraryItemWithMeta[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  totalCount: number;
  q: string;
  onChangeQ: (v: string) => void;
  listKind: 'all' | 'playlist' | 'series';
  onChangeListKind: (v: 'all' | 'playlist' | 'series') => void;
  mediaKind: 'all' | 'url' | 'youtube' | 'file';
  onChangeMediaKind: (v: 'all' | 'url' | 'youtube' | 'file') => void;
  watched: 'all' | 'watched' | 'unwatched';
  onChangeWatched: (v: 'all' | 'watched' | 'unwatched') => void;
  sort: 'recent' | 'default' | 'title' | 'hearts';
  onChangeSort: (v: 'recent' | 'default' | 'title' | 'hearts') => void;
  onLoadMore: () => void;
  viewerProfileId: 1 | 2;
  partnerName: string;
  onPlayItem: (item: LibraryItemWithMeta) => void;
  onToggleHeart: (item: LibraryItemWithMeta) => void;
  onToggleWatched: (item: LibraryItemWithMeta) => void;
  onOpenDetail: (item: LibraryItemWithMeta) => void;
  onJumpToPlaylist: (item: LibraryItemWithMeta) => void;
}

export const AllItemsView: React.FC<AllItemsViewProps> = ({
  items,
  loading,
  loadingMore,
  hasMore,
  totalCount,
  q,
  onChangeQ,
  listKind,
  onChangeListKind,
  mediaKind,
  onChangeMediaKind,
  watched,
  onChangeWatched,
  sort,
  onChangeSort,
  onLoadMore,
  viewerProfileId,
  partnerName,
  onPlayItem,
  onToggleHeart,
  onToggleWatched,
  onOpenDetail,
  onJumpToPlaylist,
}) => {
  const { t, lang, persianDigits } = useI18n();
  const fmt = (n: number) => (lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n));

  return (
    <div className="flex flex-col gap-4">
      {/* Search + Filter Controls */}
      <div className="p-3.5 rounded-2xl bg-[#13131A] border border-white/[0.07] flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[#9B9BB0] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
          <input
            type="text"
            value={q}
            onChange={(e) => onChangeQ(e.target.value)}
            placeholder="جستجو در عنوان فیلم، یادداشت یا نام مجموعه…"
            className="w-full h-11 ps-10 pe-3 rounded-xl bg-[#1B1B25] border border-white/[0.07] text-xs sm:text-sm text-[#F2F2F7] placeholder:text-[#9B9BB0]/60 focus:outline-none focus:border-[#FF5C7A]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={listKind}
            onChange={(e) => onChangeListKind(e.target.value as any)}
            className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/[0.07] text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A] cursor-pointer"
          >
            <option value="all">همه مجموعه‌ها</option>
            <option value="playlist">فقط پلی‌لیست‌ها</option>
            <option value="series">فقط سریال‌ها</option>
          </select>

          <select
            value={mediaKind}
            onChange={(e) => onChangeMediaKind(e.target.value as any)}
            className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/[0.07] text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A] cursor-pointer"
          >
            <option value="all">همه منابع</option>
            <option value="url">لینک مستقیم / HLS</option>
            <option value="youtube">یوتیوب</option>
            <option value="file">فایل محلی</option>
          </select>

          <select
            value={watched}
            onChange={(e) => onChangeWatched(e.target.value as any)}
            className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/[0.07] text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A] cursor-pointer"
          >
            <option value="all">همه وضعیت‌ها</option>
            <option value="unwatched">{t('unwatched')}</option>
            <option value="watched">{t('watched')}</option>
          </select>

          <select
            value={sort}
            onChange={(e) => onChangeSort(e.target.value as any)}
            className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/[0.07] text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A] cursor-pointer"
          >
            <option value="recent">جدیدترین</option>
            <option value="hearts">محبوب‌ترین</option>
            <option value="title">الفبا</option>
            <option value="default">ترتیب لیست‌ها</option>
          </select>
        </div>
      </div>

      {/* Results Header */}
      <div className="flex items-center justify-between text-xs text-[#9B9BB0] px-1">
        <span className="tabular-nums">{fmt(totalCount)} مورد یافت شد</span>
      </div>

      {/* Content */}
      {loading ? (
        <LibrarySkeleton variant="grid" count={6} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Layers className="w-7 h-7" />}
          title="عنوانی با این مشخصات پیدا نشد"
          description="فیلترها را تغییر دهید یا از بخش لیست‌های پخش، فیلم یا سریال جدیدی اضافه کنید."
        />
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {items.map((item) => (
              <LibraryItemCard
                key={item.id}
                item={item}
                viewerProfileId={viewerProfileId}
                partnerName={partnerName}
                sourcePlaylist={{
                  id: item.playlistId,
                  name: item.playlistName,
                  emoji: item.playlistEmoji,
                  kind: item.playlistKind,
                }}
                onPlay={() => onPlayItem(item)}
                onToggleHeart={() => onToggleHeart(item)}
                onToggleWatched={() => onToggleWatched(item)}
                onOpenDetail={() => onOpenDetail(item)}
                onJumpToPlaylist={() => onJumpToPlaylist(item)}
              />
            ))}
          </div>

          {hasMore && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={onLoadMore}
                disabled={loadingMore}
                className="min-h-[44px] px-6 rounded-xl bg-[#181822] hover:bg-white/10 border border-white/10 text-xs font-bold text-[#F2F2F7] cursor-pointer disabled:opacity-50"
              >
                {loadingMore ? 'در حال بارگذاری…' : t('loadMore')}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
