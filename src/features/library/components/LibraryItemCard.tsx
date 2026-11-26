import React from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowLeftRight,
  Check,
  Edit2,
  ExternalLink,
  Film,
  GripVertical,
  HardDrive,
  Heart,
  Info,
  Play,
  Trash2,
  Youtube,
} from 'lucide-react';
import type { PlaylistItem, PlaylistMeta } from '../../../../shared/protocol';
import { useI18n, toPersianDigits } from '../../../i18n';

interface LibraryItemCardProps {
  item: PlaylistItem;
  viewerProfileId: 1 | 2;
  partnerName: string;
  draggable?: boolean;
  sourcePlaylist?: {
    id: string;
    name: string;
    emoji: string;
    kind: 'playlist' | 'series';
  };
  playlistsMeta?: PlaylistMeta[];
  onPlay: () => void;
  onToggleHeart: () => void;
  onToggleWatched: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onMoveToPlaylist?: (targetPlaylistId: string) => void;
  onOpenDetail?: () => void;
  onJumpToPlaylist?: () => void;
}

export const LibraryItemCard: React.FC<LibraryItemCardProps> = ({
  item,
  viewerProfileId,
  partnerName,
  draggable = false,
  sourcePlaylist,
  playlistsMeta,
  onPlay,
  onToggleHeart,
  onToggleWatched,
  onEdit,
  onDelete,
  onMoveToPlaylist,
  onOpenDetail,
  onJumpToPlaylist,
}) => {
  const { t, lang, persianDigits } = useI18n();
  const fmt = (n: number) => (lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n));

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `item:${item.id}`,
    disabled: !draggable,
    data: { type: 'item', itemId: item.id, playlistId: item.playlistId },
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.45 : 1,
  };

  const myLiked = viewerProfileId === 1 ? item.heart1 : item.heart2;
  const partnerLiked = viewerProfileId === 1 ? item.heart2 : item.heart1;
  const bothLiked = item.heart1 && item.heart2;

  const [showMoveMenu, setShowMoveMenu] = React.useState(false);

  const kindIcon =
    item.kind === 'youtube' ? (
      <Youtube className="w-4 h-4 text-[#FF6B6B]" />
    ) : item.kind === 'file' ? (
      <HardDrive className="w-4 h-4 text-[#38BDF8]" />
    ) : (
      <Film className="w-4 h-4 text-[#FF5C7A]" />
    );

  const otherPlaylists = (playlistsMeta || []).filter(
    (p) => p.id !== item.playlistId && p.kind === 'playlist'
  );

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`relative rounded-2xl border p-3.5 transition-colors flex flex-col gap-2.5 ${
        bothLiked
          ? 'bg-[#17131E] border-[#FF5C7A]/30'
          : 'bg-[#13131A] border-white/[0.07] hover:border-white/[0.14]'
      }`}
    >
      <div className="flex items-start justify-between gap-2.5">
        {/* Start cluster: Drag Handle + Watched Toggle + Title/Metadata */}
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          {draggable && (
            <button
              type="button"
              {...attributes}
              {...listeners}
              aria-label={`مرتب‌سازی ${item.title}`}
              className="min-h-[44px] w-8 flex items-center justify-center rounded-xl text-[#9B9BB0]/55 hover:text-white hover:bg-white/5 cursor-grab active:cursor-grabbing touch-none shrink-0"
            >
              <GripVertical className="w-4 h-4" />
            </button>
          )}

          {/* Watched Toggle */}
          <button
            type="button"
            onClick={onToggleWatched}
            title={item.watchedAt ? t('watched') : t('unwatched')}
            className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center border transition-colors shrink-0 cursor-pointer ${
              item.watchedAt
                ? 'bg-[#3DD68C]/15 border-[#3DD68C]/40 text-[#3DD68C]'
                : 'bg-[#1B1B25] border-white/[0.08] text-[#9B9BB0] hover:text-white'
            }`}
          >
            {item.watchedAt ? <Check className="w-4 h-4" /> : kindIcon}
          </button>

          {/* Title & Inline Badges */}
          <div className="min-w-0 flex-1 pt-0.5">
            <div className="flex items-center flex-wrap gap-1.5">
              {item.season && item.episode && (
                <span className="text-[11px] font-timecode px-2 py-0.5 rounded-md bg-[#38BDF8]/15 text-[#38BDF8] font-bold shrink-0">
                  S{String(item.season).padStart(2, '0')}E{String(item.episode).padStart(2, '0')}
                </span>
              )}
              <h4
                className={`text-xs sm:text-sm font-bold truncate ${
                  item.watchedAt ? 'text-[#9B9BB0] line-through' : 'text-[#F2F2F7]'
                }`}
              >
                {item.title}
              </h4>
            </div>

            {item.note && (
              <p className="text-[11px] text-[#9B9BB0] line-clamp-1 mt-0.5">{item.note}</p>
            )}

            <div className="flex items-center flex-wrap gap-2 mt-1.5 text-[11px] text-[#9B9BB0]">
              {sourcePlaylist && (
                <button
                  type="button"
                  onClick={onJumpToPlaylist}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[#D1D1E0] transition-colors cursor-pointer"
                >
                  <span>{sourcePlaylist.emoji}</span>
                  <span className="truncate max-w-[130px]">{sourcePlaylist.name}</span>
                  {onJumpToPlaylist && <ExternalLink className="w-3 h-3 text-[#9B9BB0]" />}
                </button>
              )}

              {bothLiked ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#FF5C7A]/15 text-[#FF8CA2] font-bold">
                  <Heart className="w-3 h-3 fill-[#FF5C7A] text-[#FF5C7A]" />
                  <span>{t('weBothWantThis')}</span>
                </span>
              ) : partnerLiked ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#FF5C7A]/10 text-[#FF8CA2]">
                  <Heart className="w-3 h-3 fill-[#FF5C7A] text-[#FF5C7A]" />
                  <span>موردعلاقه {partnerName}</span>
                </span>
              ) : null}

              {(item.resumePos || 0) > 15 && !item.watchedAt && (
                <span className="font-timecode text-[10px] text-[#F5B84B] tabular-nums">
                  {fmt(Math.floor((item.resumePos || 0) / 60))}m
                </span>
              )}
            </div>
          </div>
        </div>

        {/* End cluster: Heart + Play CTA */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleHeart}
            aria-label="پسندیدن"
            title={myLiked ? 'حذف از علاقه‌مندی من' : 'افزودن به علاقه‌مندی من'}
            className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
              myLiked
                ? 'bg-[#FF5C7A]/15 text-[#FF5C7A]'
                : 'bg-white/[0.04] text-[#9B9BB0] hover:text-[#FF5C7A] hover:bg-[#FF5C7A]/10'
            }`}
          >
            <Heart className={`w-4 h-4 ${myLiked ? 'fill-[#FF5C7A]' : ''}`} />
          </button>

          <button
            type="button"
            onClick={onPlay}
            className="min-h-[44px] px-3.5 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-[#FF5C7A]/20 transition-transform active:scale-95 cursor-pointer shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-white" />
            <span className="hidden sm:inline">{t('playNow')}</span>
          </button>
        </div>
      </div>

      {/* Subtle Secondary Action Row */}
      {(onEdit || onDelete || onOpenDetail || (onMoveToPlaylist && otherPlaylists.length > 0)) && (
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.05] text-[11px] text-[#9B9BB0]">
          <div className="flex items-center gap-1">
            {onOpenDetail && (
              <button
                type="button"
                onClick={onOpenDetail}
                className="min-h-[36px] px-2.5 rounded-lg hover:bg-white/[0.06] hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Info className="w-3.5 h-3.5" />
                <span>جزئیات</span>
              </button>
            )}
            {onEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="min-h-[36px] px-2.5 rounded-lg hover:bg-white/[0.06] hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>ویرایش</span>
              </button>
            )}
            {onMoveToPlaylist && otherPlaylists.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowMoveMenu((v) => !v)}
                  className="min-h-[36px] px-2.5 rounded-lg hover:bg-white/[0.06] hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>انتقال</span>
                </button>
                {showMoveMenu && (
                  <div className="absolute bottom-full start-0 mb-1.5 w-48 rounded-2xl bg-[#1A1A26] border border-white/10 shadow-2xl p-1.5 z-30 flex flex-col gap-0.5">
                    <span className="px-2.5 py-1 text-[10px] font-bold text-[#9B9BB0]">
                      {t('moveToPlaylist')}
                    </span>
                    {otherPlaylists.map((pl) => (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => {
                          setShowMoveMenu(false);
                          onMoveToPlaylist(pl.id);
                        }}
                        className="w-full px-2.5 py-2 rounded-xl hover:bg-white/10 text-xs text-[#F2F2F7] flex items-center gap-2 text-start cursor-pointer"
                      >
                        <span>{pl.emoji}</span>
                        <span className="truncate">{pl.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="min-h-[36px] px-2.5 rounded-lg hover:bg-[#FF6B6B]/10 hover:text-[#FF6B6B] flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>حذف</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
