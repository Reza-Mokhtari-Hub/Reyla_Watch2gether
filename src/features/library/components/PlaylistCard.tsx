import React from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { useDroppable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { Edit2, GripVertical, Trash2 } from 'lucide-react';
import type { PlaylistMeta } from '../../../../shared/protocol';
import { useI18n, toPersianDigits } from '../../../i18n';

interface PlaylistCardProps {
  playlist: PlaylistMeta;
  isSelected: boolean;
  isDragTargetHighlight?: boolean;
  onSelect: (id: string) => void;
  onRename: (pl: PlaylistMeta) => void;
  onDelete: (pl: PlaylistMeta) => void;
}

export const PlaylistCard: React.FC<PlaylistCardProps> = ({
  playlist,
  isSelected,
  isDragTargetHighlight,
  onSelect,
  onRename,
  onDelete,
}) => {
  const { lang, persianDigits } = useI18n();
  const fmt = (n: number) => (lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n));

  const {
    attributes,
    listeners,
    setNodeRef: setSortableRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `pl:${playlist.id}`,
    data: { type: 'playlist', playlistId: playlist.id },
  });

  // Also allow items to be dropped directly onto this playlist card to move between playlists
  const { setNodeRef: setDroppableRef, isOver } = useDroppable({
    id: `drop-pl:${playlist.id}`,
    data: { type: 'playlist-drop', playlistId: playlist.id },
  });

  const mergedRef = (node: HTMLElement | null) => {
    setSortableRef(node);
    setDroppableRef(node);
  };

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  const isSeries = playlist.kind === 'series';
  const accentBorder = isOver || isDragTargetHighlight
    ? 'border-[#3DD68C] bg-[#3DD68C]/10'
    : isSelected
    ? isSeries
      ? 'border-[#38BDF8]/50 bg-[#181C26]'
      : 'border-[#FF5C7A]/50 bg-[#1B1722]'
    : 'border-white/[0.07] bg-[#13131A] hover:bg-[#181822]';

  return (
    <div
      ref={mergedRef}
      style={style}
      className={`group rounded-2xl border p-2 flex items-center gap-2 transition-colors ${accentBorder}`}
    >
      {/* Dedicated Drag Handle for Playlists */}
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`جابه‌جایی ${playlist.name}`}
        className="min-h-[44px] w-8 flex items-center justify-center rounded-xl text-[#9B9BB0]/50 hover:text-white hover:bg-white/5 cursor-grab active:cursor-grabbing touch-none shrink-0"
      >
        <GripVertical className="w-4 h-4" />
      </button>

      {/* Main Clickable Area */}
      <button
        type="button"
        onClick={() => onSelect(playlist.id)}
        className="flex-1 min-w-0 min-h-[44px] flex items-center gap-2.5 text-start cursor-pointer"
      >
        <span className="text-xl shrink-0">{playlist.emoji}</span>
        <div className="min-w-0 flex-1">
          <p className="text-xs sm:text-sm font-bold text-[#F2F2F7] truncate">{playlist.name}</p>
          <p className="text-[11px] text-[#9B9BB0] tabular-nums">
            {fmt(playlist.itemCount || 0)} {isSeries ? 'قسمت' : 'ویدیو'}
          </p>
        </div>
      </button>

      {/* Quick Edit / Delete */}
      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={() => onRename(playlist)}
          aria-label={`تغییر نام ${playlist.name}`}
          className="min-h-[40px] min-w-[36px] flex items-center justify-center rounded-xl text-[#9B9BB0] hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
        >
          <Edit2 className="w-3.5 h-3.5" />
        </button>
        {playlist.id !== 'default-watch-later' && (
          <button
            type="button"
            onClick={() => onDelete(playlist)}
            aria-label={`حذف ${playlist.name}`}
            className="min-h-[40px] min-w-[36px] flex items-center justify-center rounded-xl text-[#9B9BB0] hover:text-[#FF6B6B] hover:bg-[#FF6B6B]/10 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
