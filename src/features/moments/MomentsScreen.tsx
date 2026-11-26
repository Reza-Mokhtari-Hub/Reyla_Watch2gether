import React, { useEffect, useMemo, useState } from 'react';
import {
  Sparkles,
  Plus,
  Search,
  Clock,
  Film,
  Pencil,
  Trash2,
  X,
  ArrowUpDown,
} from 'lucide-react';
import { useAppStore } from '../../store';
import { formatDateString, formatTimecode, toPersianDigits, useI18n } from '../../i18n';
import type { MomentItem } from '../../net/phase3Api';
import { fetchLibraryQuery } from '../../net/librarySync';
import type { PlaylistItem } from '../../../shared/protocol';
import { useMoments } from './useMoments';

const MOOD_EMOJIS = ['✨', '❤️', '😂', '😭', '🤯', '🔥', '🍿', '🥺'] as const;

function parseTimecodeInput(raw: string): number {
  const clean = raw.trim();
  if (!clean) return 0;
  if (/^\d+$/.test(clean)) {
    return Math.max(0, Math.min(86400, Number(clean)));
  }
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) {
    return Math.max(0, Math.min(86400, Math.floor(parts[0] * 60 + parts[1])));
  }
  if (parts.length === 3) {
    return Math.max(0, Math.min(86400, Math.floor(parts[0] * 3600 + parts[1] * 60 + parts[2])));
  }
  return 0;
}

export const MomentsScreen: React.FC = () => {
  const { t, lang, calendar, persianDigits } = useI18n();
  const { myProfile, profiles, playlistsMeta } = useAppStore();
  const {
    items,
    loading,
    loadingMore,
    hasMore,
    mediaOptions,
    stats,
    q,
    setQ,
    titleFilter,
    setTitleFilter,
    createdBy,
    setCreatedBy,
    sort,
    setSort,
    loadMore,
    createMoment,
    updateMoment,
    deleteMoment,
    getPlaybackPrefill,
  } = useMoments();

  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingMoment, setEditingMoment] = useState<MomentItem | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formItemId, setFormItemId] = useState<string>('');
  const [formTimecode, setFormTimecode] = useState('00:00');
  const [formMood, setFormMood] = useState<string>('✨');
  const [formNote, setFormNote] = useState('');
  const [prefilledFromPlayback, setPrefilledFromPlayback] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Optional library item picker state inside modal
  const [selectedPlaylistForPick, setSelectedPlaylistForPick] = useState<string>('default-watch-later');
  const [pickableItems, setPickableItems] = useState<PlaylistItem[]>([]);

  useEffect(() => {
    if (!modalMode || modalMode !== 'create' || !selectedPlaylistForPick) return;
    fetchLibraryQuery({ scope: 'items', listId: selectedPlaylistForPick, limit: 40 })
      .then((res) => setPickableItems(res.items || []))
      .catch(() => setPickableItems([]));
  }, [modalMode, selectedPlaylistForPick]);

  const profileMap = useMemo(() => {
    const m = new Map<1 | 2, { name: string; emoji: string; color: string }>();
    const p1 = profiles.find((p) => p.id === 1);
    const p2 = profiles.find((p) => p.id === 2);
    m.set(1, { name: p1?.name || 'پروفایل ۱', emoji: p1?.emoji || '🎬', color: p1?.color || '#38BDF8' });
    m.set(2, { name: p2?.name || 'پروفایل ۲', emoji: p2?.emoji || '🌸', color: p2?.color || '#FF5C7A' });
    return m;
  }, [profiles]);

  const renderNum = (n: number | string) =>
    lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n);

  const openCreateModal = async () => {
    setEditingMoment(null);
    setFormTitle('');
    setFormItemId('');
    setFormTimecode('00:00');
    setFormMood('✨');
    setFormNote('');
    setFormError(null);
    setPrefilledFromPlayback(false);
    setModalMode('create');

    const ctx = await getPlaybackPrefill();
    if (ctx.active && ctx.title) {
      setFormTitle(ctx.title);
      setFormItemId(ctx.itemId || '');
      setFormTimecode(formatTimecode(ctx.timecodeSec || 0));
      setPrefilledFromPlayback(true);
    }
  };

  const openEditModal = (moment: MomentItem) => {
    setEditingMoment(moment);
    setFormTitle(moment.title);
    setFormItemId(moment.itemId || '');
    setFormTimecode(formatTimecode(moment.timecodeSec));
    setFormMood(moment.moodEmoji || '✨');
    setFormNote(moment.note);
    setFormError(null);
    setPrefilledFromPlayback(false);
    setModalMode('edit');
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = formTitle.trim();
    const cleanNote = formNote.trim();
    if (!cleanTitle || !cleanNote) return;

    setSubmitting(true);
    setFormError(null);
    try {
      const timecodeSec = parseTimecodeInput(formTimecode);
      if (modalMode === 'edit' && editingMoment) {
        await updateMoment(editingMoment.id, {
          title: cleanTitle,
          timecodeSec,
          moodEmoji: formMood,
          note: cleanNote,
        });
      } else {
        await createMoment({
          title: cleanTitle,
          itemId: formItemId || null,
          timecodeSec,
          moodEmoji: formMood,
          note: cleanNote,
        });
      }
      setModalMode(null);
    } catch (err: any) {
      setFormError(err?.message || 'Error');
    } finally {
      setSubmitting(false);
    }
  };

  const myId: 1 | 2 = myProfile?.id === 2 ? 2 : 1;

  return (
    <div className="flex-1 w-full max-w-5xl mx-auto px-4 py-4 sm:p-8 flex flex-col gap-5 text-[#F2F2F7]">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#F5B84B]/15 border border-[#F5B84B]/30 text-[#F5B84B] flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-bold text-[#F2F2F7]">{t('momentsTitle')}</h1>
              <span className="px-2 py-0.5 rounded-lg bg-[#13131A] border border-white/[0.08] text-[11px] font-bold text-[#9B9BB0] tabular-nums">
                {renderNum(stats.total)} {t('momentsCountLabel')}
              </span>
            </div>
            <p className="text-xs text-[#9B9BB0] mt-0.5">{t('momentsSubtitle')}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="min-h-[44px] px-4 rounded-2xl bg-[#FF5C7A] hover:brightness-110 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-lg shadow-[#FF5C7A]/20 transition-all cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{t('momentsNew')}</span>
        </button>
      </div>

      {/* Filters & Search Toolbar */}
      <div className="p-3.5 rounded-2xl bg-[#13131A] border border-white/[0.08] flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1 flex items-center">
            <Search className="w-4 h-4 text-[#9B9BB0] absolute start-3.5 pointer-events-none" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('momentsSearchPlaceholder')}
              className="w-full h-11 ps-10 pe-9 rounded-xl bg-[#1B1B25] border border-white/[0.08] text-xs text-white placeholder-[#9B9BB0] focus:outline-none focus:border-[#FF5C7A]"
            />
            {q && (
              <button
                type="button"
                onClick={() => setQ('')}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#9B9BB0] hover:text-white absolute end-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <select
            value={titleFilter}
            onChange={(e) => setTitleFilter(e.target.value)}
            className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-[#FF5C7A] sm:w-52"
          >
            <option value="">{t('momentsFilterAllMovies')}</option>
            {mediaOptions.map((opt) => (
              <option key={opt.title} value={opt.title}>
                {opt.title} ({renderNum(opt.count)})
              </option>
            ))}
          </select>

          <div className="relative flex items-center sm:w-44">
            <ArrowUpDown className="w-3.5 h-3.5 text-[#9B9BB0] absolute start-3 pointer-events-none" />
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as any)}
              className="w-full h-11 ps-9 pe-3 rounded-xl bg-[#1B1B25] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-[#FF5C7A]"
            >
              <option value="newest">{t('momentsSortNewest')}</option>
              <option value="oldest">{t('momentsSortOldest')}</option>
              <option value="timecode">{t('momentsSortTimecode')}</option>
            </select>
          </div>
        </div>

        {/* Creator Filter Chips */}
        <div className="flex items-center gap-2 flex-wrap">
          {[
            { id: 'all', label: t('momentsFilterAllCreators'), count: stats.total },
            { id: String(myId), label: t('momentsFilterMine'), count: stats.mine },
            { id: String(myId === 1 ? 2 : 1), label: t('momentsFilterPartner'), count: stats.partner },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCreatedBy(tab.id as any)}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                createdBy === tab.id
                  ? 'bg-[#FF5C7A] text-white'
                  : 'bg-[#1B1B25] border border-white/[0.06] text-[#9B9BB0] hover:text-white'
              }`}
            >
              <span>{tab.label}</span>
              <span className="font-timecode text-[11px] opacity-80">({renderNum(tab.count)})</span>
            </button>
          ))}
        </div>
      </div>

      {/* Gallery Grid */}
      {loading && items.length === 0 ? (
        <div className="flex-1 flex items-center justify-center py-16">
          <div className="w-8 h-8 border-2 border-[#FF5C7A]/30 border-t-[#FF5C7A] rounded-full animate-spin" />
        </div>
      ) : items.length === 0 ? (
        <div className="p-10 rounded-3xl bg-[#13131A] border border-white/[0.08] text-center flex flex-col items-center gap-3 text-[#9B9BB0]">
          <Sparkles className="w-8 h-8 text-[#F5B84B]/50" />
          <p className="text-xs sm:text-sm max-w-sm leading-relaxed">{t('momentsEmpty')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {items.map((moment) => {
            const creator = profileMap.get(moment.createdBy)!;
            const isOwner = moment.createdBy === myId;
            return (
              <div
                key={moment.id}
                className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.08] flex flex-col justify-between gap-3 hover:border-white/20 transition-colors"
              >
                <div className="flex flex-col gap-2.5">
                  {/* Top Bar: Mood + Timecode Badge */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="w-9 h-9 rounded-xl bg-[#1B1B25] border border-white/[0.08] flex items-center justify-center text-lg">
                        {moment.moodEmoji}
                      </span>
                      <span
                        className="px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1"
                        style={{
                          backgroundColor: `${creator.color}18`,
                          color: creator.color,
                        }}
                      >
                        <span>{creator.emoji}</span>
                        <span>{creator.name}</span>
                      </span>
                    </div>

                    <span className="font-timecode px-2.5 py-1 rounded-lg bg-[#0A0A0F] border border-white/[0.08] text-xs font-bold text-[#F5B84B] flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {formatTimecode(moment.timecodeSec)}
                    </span>
                  </div>

                  {/* Movie Title + Linked Playlist Chip */}
                  <div>
                    <h3 className="text-sm font-bold text-[#F2F2F7] leading-snug flex items-center gap-1.5">
                      <Film className="w-4 h-4 text-[#FF5C7A] shrink-0" />
                      <span className="truncate">{moment.title}</span>
                    </h3>
                    {moment.playlistName && (
                      <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded bg-[#1B1B25] text-[10px] text-[#9B9BB0]">
                        <span>{moment.playlistEmoji || '🎬'}</span>
                        <span>{moment.playlistName}</span>
                      </span>
                    )}
                  </div>

                  {/* Memory Note */}
                  <p className="text-xs text-[#D6D6E2] leading-relaxed whitespace-pre-wrap break-words">
                    {moment.note}
                  </p>
                </div>

                {/* Footer Date & Owner Actions */}
                <div className="flex items-center justify-between pt-2.5 border-t border-white/[0.06]">
                  <span className="text-[11px] text-[#9B9BB0]">
                    {formatDateString(moment.createdAt, lang, calendar, persianDigits)}
                  </span>

                  {isOwner && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(moment)}
                        className="min-w-[38px] min-h-[38px] rounded-xl text-[#9B9BB0] hover:text-[#38BDF8] hover:bg-white/5 flex items-center justify-center cursor-pointer"
                        title={t('loungeEditAction')}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>

                      {confirmDeleteId === moment.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              void deleteMoment(moment.id);
                            }}
                            className="min-h-[34px] px-2.5 rounded-lg bg-[#FF6B6B] text-white text-[11px] font-bold cursor-pointer"
                          >
                            {t('momentsDeleteConfirm')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[34px] px-2 rounded-lg bg-white/5 text-[#9B9BB0] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(moment.id)}
                          className="min-w-[38px] min-h-[38px] rounded-xl text-[#9B9BB0] hover:text-[#FF6B6B] hover:bg-white/5 flex items-center justify-center cursor-pointer"
                          title={t('momentsDeleteConfirm')}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {hasMore && (
        <button
          type="button"
          onClick={loadMore}
          disabled={loadingMore}
          className="self-center min-h-[44px] px-5 rounded-2xl bg-[#13131A] hover:bg-[#1B1B25] border border-white/[0.08] text-xs font-bold text-[#F2F2F7] cursor-pointer disabled:opacity-50"
        >
          {loadingMore ? '...' : t('loadMore')}
        </button>
      )}

      {/* Create / Edit Moment Modal */}
      {modalMode && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSaveForm}
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-[#13131A] border border-white/10 p-5 sm:p-6 flex flex-col gap-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-[#F5B84B]" />
                <span>{modalMode === 'edit' ? t('momentsEditTitle') : t('momentsNew')}</span>
              </h2>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="min-w-[40px] min-h-[40px] rounded-xl bg-white/5 text-[#9B9BB0] hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {prefilledFromPlayback && (
              <div className="px-3 py-2 rounded-xl bg-[#3DD68C]/10 border border-[#3DD68C]/30 text-[11px] text-[#3DD68C] font-semibold">
                ✓ {t('momentsPrefillActive')}
              </div>
            )}

            {/* Optional quick link to Library item */}
            {modalMode === 'create' && playlistsMeta.length > 0 && (
              <div className="p-3 rounded-2xl bg-[#1B1B25]/70 border border-white/[0.06] flex flex-col gap-2">
                <span className="text-[11px] font-bold text-[#9B9BB0]">{t('momentsMovieSelect')}</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    value={selectedPlaylistForPick}
                    onChange={(e) => setSelectedPlaylistForPick(e.target.value)}
                    className="h-10 px-2.5 rounded-xl bg-[#0A0A0F] border border-white/10 text-xs text-white"
                  >
                    {playlistsMeta.map((pl) => (
                      <option key={pl.id} value={pl.id}>
                        {pl.emoji} {pl.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={formItemId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setFormItemId(id);
                      const found = pickableItems.find((it) => it.id === id);
                      if (found) setFormTitle(found.title);
                    }}
                    className="h-10 px-2.5 rounded-xl bg-[#0A0A0F] border border-white/10 text-xs text-white"
                  >
                    <option value="">—</option>
                    {pickableItems.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-[#9B9BB0] block mb-1.5">
                {t('momentsMovieTitle')}
              </label>
              <input
                type="text"
                required
                maxLength={150}
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder={t('momentsCustomTitlePlaceholder')}
                className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs sm:text-sm text-white focus:outline-none focus:border-[#FF5C7A]"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-[#9B9BB0] block mb-1.5">
                {t('momentsTimecode')}
              </label>
              <input
                type="text"
                dir="ltr"
                value={formTimecode}
                onChange={(e) => setFormTimecode(e.target.value)}
                placeholder="00:42:15"
                className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 font-timecode text-sm text-[#F5B84B] focus:outline-none focus:border-[#FF5C7A]"
              />
              <span className="text-[10px] text-[#9B9BB0] mt-1 block">
                {t('momentsTimecodeHint')}: {formatTimecode(parseTimecodeInput(formTimecode))}
              </span>
            </div>

            <div>
              <label className="text-xs font-bold text-[#9B9BB0] block mb-1.5">{t('momentsMood')}</label>
              <div className="flex flex-wrap gap-1.5">
                {MOOD_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setFormMood(em)}
                    className={`min-w-[44px] min-h-[44px] rounded-xl text-xl flex items-center justify-center border transition-all cursor-pointer ${
                      formMood === em
                        ? 'bg-[#FF5C7A]/20 border-[#FF5C7A]'
                        : 'bg-[#1B1B25] border-white/[0.06] hover:border-white/20'
                    }`}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-[#9B9BB0] block mb-1.5">{t('momentsNote')}</label>
              <textarea
                required
                rows={3}
                maxLength={500}
                value={formNote}
                onChange={(e) => setFormNote(e.target.value)}
                placeholder={t('momentsNotePlaceholder')}
                className="w-full p-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs sm:text-sm text-white focus:outline-none focus:border-[#FF5C7A]"
              />
            </div>

            {formError && (
              <div className="p-2.5 rounded-xl bg-[#FF6B6B]/15 border border-[#FF6B6B]/30 text-xs text-[#FF6B6B]">
                {formError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="min-h-[44px] px-4 rounded-xl bg-white/5 text-xs font-bold text-[#9B9BB0] hover:text-white cursor-pointer"
              >
                {t('loungeCancel')}
              </button>
              <button
                type="submit"
                disabled={submitting || !formTitle.trim() || !formNote.trim()}
                className="min-h-[44px] px-5 rounded-xl bg-[#FF5C7A] hover:brightness-110 disabled:opacity-40 text-xs font-bold text-white cursor-pointer"
              >
                {submitting ? '...' : t('momentsSave')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
