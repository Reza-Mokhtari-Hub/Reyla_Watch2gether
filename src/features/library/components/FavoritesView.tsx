import React from 'react';
import { Heart, Search, Sparkles } from 'lucide-react';
import { useI18n, toPersianDigits } from '../../../i18n';
import type { FavoritesCounts, LibraryItemWithMeta } from '../../../net/librarySync';
import type { FavoritesCategory } from '../hooks/useFavorites';
import { LibraryItemCard } from './LibraryItemCard';
import { LibrarySkeleton } from './LibrarySkeleton';
import { EmptyState } from './EmptyState';

interface FavoritesViewProps {
  items: LibraryItemWithMeta[];
  counts: FavoritesCounts;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  category: FavoritesCategory;
  onChangeCategory: (c: FavoritesCategory) => void;
  mediaKind: 'all' | 'url' | 'youtube' | 'file';
  onChangeMediaKind: (v: 'all' | 'url' | 'youtube' | 'file') => void;
  listKind: 'all' | 'playlist' | 'series';
  onChangeListKind: (v: 'all' | 'playlist' | 'series') => void;
  sort: 'hearts' | 'recent' | 'title';
  onChangeSort: (v: 'hearts' | 'recent' | 'title') => void;
  q: string;
  onChangeQ: (v: string) => void;
  onLoadMore: () => void;
  viewerProfileId: 1 | 2;
  myName: string;
  partnerName: string;
  onToggleMyHeart: (item: LibraryItemWithMeta) => void;
  onPlayItem: (item: LibraryItemWithMeta) => void;
  onOpenDetail: (item: LibraryItemWithMeta) => void;
  onJumpToPlaylist: (item: LibraryItemWithMeta) => void;
}

export const FavoritesView: React.FC<FavoritesViewProps> = ({
  items,
  counts,
  loading,
  loadingMore,
  hasMore,
  category,
  onChangeCategory,
  mediaKind,
  onChangeMediaKind,
  listKind,
  onChangeListKind,
  sort,
  onChangeSort,
  q,
  onChangeQ,
  onLoadMore,
  viewerProfileId,
  myName,
  partnerName,
  onToggleMyHeart,
  onPlayItem,
  onOpenDetail,
  onJumpToPlaylist,
}) => {
  const { t, lang, persianDigits } = useI18n();
  const fmt = (n: number) => (lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n));

  const categories: Array<{ id: FavoritesCategory; label: string; count: number }> = [
    { id: 'all', label: 'همه علاقه‌مندی‌ها', count: counts.all },
    { id: 'mine', label: `${t('myFavorites')} (${myName})`, count: counts.mine },
    { id: 'partner', label: `موردعلاقه ${partnerName}`, count: counts.partner },
    { id: 'both', label: t('bothFavorites'), count: counts.both },
  ];

  return (
    <div className="flex flex-col gap-4">
      {/* Category Switcher */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {categories.map((cat) => {
          const active = category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => onChangeCategory(cat.id)}
              className={`min-h-[54px] px-4 py-2.5 rounded-2xl border flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                active
                  ? cat.id === 'both'
                    ? 'bg-[#FF5C7A] border-[#FF5C7A] text-white shadow-lg shadow-[#FF5C7A]/20'
                    : 'bg-[#1D1624] border-[#FF5C7A]/50 text-[#F2F2F7]'
                  : 'bg-[#13131A] border-white/[0.07] text-[#9B9BB0] hover:text-white hover:bg-[#181822]'
              }`}
            >
              <span className="text-xs font-bold flex items-center gap-1.5 truncate">
                {cat.id === 'both' ? (
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Heart
                    className={`w-3.5 h-3.5 shrink-0 ${
                      active ? 'fill-current' : 'text-[#FF5C7A]'
                    }`}
                  />
                )}
                <span className="truncate">{cat.label}</span>
              </span>
              <span
                className={`text-xs font-mono tabular-nums px-2 py-0.5 rounded-lg shrink-0 ${
                  active && cat.id === 'both' ? 'bg-black/20' : 'bg-white/[0.06]'
                }`}
              >
                {fmt(cat.count)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Filter & Search Bar */}
      <div className="p-3.5 rounded-2xl bg-[#13131A] border border-white/[0.07] flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[#9B9BB0] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
          <input
            type="text"
            value={q}
            onChange={(e) => onChangeQ(e.target.value)}
            placeholder="جستجو در علاقه‌مندی‌ها…"
            className="w-full h-11 ps-10 pe-3 rounded-xl bg-[#1B1B25] border border-white/[0.07] text-xs sm:text-sm text-[#F2F2F7] placeholder:text-[#9B9BB0]/60 focus:outline-none focus:border-[#FF5C7A]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={listKind}
            onChange={(e) => onChangeListKind(e.target.value as any)}
            className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/[0.07] text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A] cursor-pointer"
          >
            <option value="all">فیلم و سریال</option>
            <option value="playlist">پلی‌لیست‌ها</option>
            <option value="series">سریال‌ها</option>
          </select>

          <select
            value={mediaKind}
            onChange={(e) => onChangeMediaKind(e.target.value as any)}
            className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/[0.07] text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A] cursor-pointer"
          >
            <option value="all">همه منابع</option>
            <option value="url">لینک وب / HLS</option>
            <option value="youtube">یوتیوب</option>
            <option value="file">فایل محلی</option>
          </select>

          <select
            value={sort}
            onChange={(e) => onChangeSort(e.target.value as any)}
            className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/[0.07] text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A] cursor-pointer"
          >
            <option value="hearts">قلب مشترک اول</option>
            <option value="recent">جدیدترین</option>
            <option value="title">الفبا</option>
          </select>
        </div>
      </div>

      {/* Items */}
      {loading ? (
        <LibrarySkeleton variant="grid" count={6} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Heart className="w-7 h-7 text-[#FF5C7A]" />}
          title={
            category === 'both'
              ? 'هنوز فیلم مشترک قلب‌دار ندارید'
              : category === 'partner'
              ? `${partnerName} هنوز موردی را نپسندیده است`
              : 'لیست علاقه‌مندی‌ها خالی است'
          }
          description="با زدن دکمه قلب روی هر فیلم یا قسمت سریال، اینجا فهرست علاقه‌مندی‌های خودتان و انتخاب‌های مشترک دو نفر را ببینید."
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
                onToggleHeart={() => onToggleMyHeart(item)}
                onToggleWatched={() => onOpenDetail(item)}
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
