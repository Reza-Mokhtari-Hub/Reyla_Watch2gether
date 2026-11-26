import React, { useMemo, useState } from 'react';
import {
  Flame,
  Plus,
  Search,
  ThumbsUp,
  ThumbsDown,
  Check,
  Clock,
  X,
  Heart,
  FolderPlus,
  Film,
  ExternalLink,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { useAppStore } from '../../store';
import { formatDateString, toPersianDigits, useI18n } from '../../i18n';
import { ApiHttpError, type PitchItem, type PitchStatus } from '../../net/phase3Api';
import { usePitches } from './usePitches';
import { TmdbSearchModal } from '../library/components/TmdbSearchModal';

export const PitchesScreen: React.FC = () => {
  const { t, lang, calendar, persianDigits } = useI18n();
  const { myProfile, profiles, playlistsMeta } = useAppStore();
  const {
    items,
    loading,
    loadingMore,
    hasMore,
    counts,
    statusFilter,
    setStatusFilter,
    proposedBy,
    setProposedBy,
    matchesOnly,
    setMatchesOnly,
    q,
    setQ,
    celebratedMatch,
    setCelebratedMatch,
    loadMore,
    createPitch,
    respondToPitch,
    voteOnPitch,
  } = usePitches();

  const [mode, setMode] = useState<'list' | 'match'>('list');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [posterUrl, setPosterUrl] = useState('');
  const [kind, setKind] = useState<'url' | 'series'>('url');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [watchlistPitch, setWatchlistPitch] = useState<PitchItem | null>(null);
  const [targetPlaylistId, setTargetPlaylistId] = useState('default-watch-later');
  const [transferring, setTransferring] = useState(false);
  const [showTmdbModal, setShowTmdbModal] = useState(false);

  const myId: 1 | 2 = myProfile?.id === 2 ? 2 : 1;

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

  // Unvoted items for Movie Match interactive deck (exclude declined items)
  const deckItems = useMemo(() => {
    return items.filter((p) => {
      if (p.status === 'declined') return false;
      const myVote = myId === 1 ? p.vote1 : p.vote2;
      return myVote === 0;
    });
  }, [items, myId]);

  const activeDeckCard = deckItems[0] || null;

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSubmitting(true);
    setFormError(null);
    try {
      await createPitch({
        title: title.trim(),
        url: url.trim() || undefined,
        kind,
        posterUrl: posterUrl.trim() || undefined,
        note: note.trim() || undefined,
      });
      setShowCreateModal(false);
      setTitle('');
      setUrl('');
      setPosterUrl('');
      setNote('');
      setKind('url');
    } catch (err: any) {
      if (err instanceof ApiHttpError && err.code === 'duplicate_pitch') {
        setFormError(t('pitchesDuplicateError'));
      } else {
        setFormError(err?.message || 'Error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransferToWatchlist = async () => {
    if (!watchlistPitch) return;
    setTransferring(true);
    try {
      await respondToPitch(watchlistPitch.id, {
        status: 'accepted',
        addToPlaylistId: targetPlaylistId || 'default-watch-later',
      });
      setWatchlistPitch(null);
    } finally {
      setTransferring(false);
    }
  };

  const getStatusBadgeClass = (status: PitchStatus) => {
    if (status === 'accepted') return 'bg-[#3DD68C]/15 text-[#3DD68C] border-[#3DD68C]/30';
    if (status === 'snoozed') return 'bg-[#F5B84B]/15 text-[#F5B84B] border-[#F5B84B]/30';
    if (status === 'declined') return 'bg-[#FF6B6B]/15 text-[#FF6B6B] border-[#FF6B6B]/30';
    return 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30';
  };

  const getStatusLabel = (status: PitchStatus) => {
    if (status === 'accepted') return t('pitchesStatusAccepted');
    if (status === 'snoozed') return t('pitchesStatusSnoozed');
    if (status === 'declined') return t('pitchesStatusDeclined');
    return t('pitchesStatusPending');
  };

  const renderVoteIcon = (v: -1 | 0 | 1) => {
    if (v === 1) return '👍';
    if (v === -1) return '👎';
    return '—';
  };

  return (
    <div className="flex-1 w-full max-w-5xl mx-auto px-4 py-4 sm:p-8 flex flex-col gap-5 text-[#F2F2F7]">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#FF5C7A]/15 border border-[#FF5C7A]/30 text-[#FF5C7A] flex items-center justify-center shrink-0">
            <Flame className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#F2F2F7]">{t('pitchesTitle')}</h1>
            <p className="text-xs text-[#9B9BB0] mt-0.5">{t('pitchesSubtitle')}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setFormError(null);
            setShowCreateModal(true);
          }}
          className="min-h-[44px] px-4 rounded-2xl bg-[#FF5C7A] hover:brightness-110 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-lg shadow-[#FF5C7A]/20 transition-all cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{t('pitchesNew')}</span>
        </button>
      </div>

      {/* Movie Match Celebratory Banner */}
      {celebratedMatch && (
        <div className="p-4 rounded-2xl bg-gradient-to-r from-[#FF5C7A]/25 via-[#3DD68C]/15 to-transparent border border-[#FF5C7A]/40 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Heart className="w-6 h-6 text-[#FF5C7A] fill-[#FF5C7A] shrink-0" />
            <div className="min-w-0">
              <span className="text-xs sm:text-sm font-bold text-white block">
                {t('pitchesMatchCelebrate')}
              </span>
              <span className="text-xs text-[#FF9BB0] truncate block">{celebratedMatch.title}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCelebratedMatch(null)}
            className="min-w-[40px] min-h-[40px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Mode Switcher */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="inline-flex p-1 rounded-2xl bg-[#13131A] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setMode('list')}
            className={`min-h-[42px] px-4 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
              mode === 'list' ? 'bg-[#FF5C7A] text-white' : 'text-[#9B9BB0] hover:text-white'
            }`}
          >
            {t('pitchesModeList')}
          </button>
          <button
            type="button"
            onClick={() => {
              setStatusFilter('all');
              setMatchesOnly(false);
              setMode('match');
            }}
            className={`min-h-[42px] px-4 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer ${
              mode === 'match' ? 'bg-[#FF5C7A] text-white' : 'text-[#9B9BB0] hover:text-white'
            }`}
          >
            <Heart className="w-3.5 h-3.5" />
            <span>{t('pitchesModeMatch')}</span>
            {deckItems.length > 0 && (
              <span className="font-timecode px-1.5 py-0.5 rounded bg-black/25 text-[10px]">
                {renderNum(deckItems.length)}
              </span>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setMode('list');
            setMatchesOnly((v) => !v);
          }}
          className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
            matchesOnly
              ? 'bg-[#FF5C7A]/20 border-[#FF5C7A]/50 text-[#FF5C7A]'
              : 'bg-[#13131A] border-white/[0.08] text-[#9B9BB0] hover:text-white'
          }`}
        >
          <Heart className={`w-3.5 h-3.5 ${matchesOnly ? 'fill-[#FF5C7A]' : ''}`} />
          <span>{t('pitchesMatchesOnly')}</span>
          <span className="font-timecode text-[11px]">({renderNum(counts.matches)})</span>
        </button>
      </div>

      {/* MODE: MOVIE MATCH DECK */}
      {mode === 'match' ? (
        <div className="flex-1 flex flex-col items-center justify-center py-4">
          {activeDeckCard ? (
            <div className="w-full max-w-md rounded-3xl bg-[#13131A] border border-white/[0.08] overflow-hidden shadow-2xl flex flex-col">
              {/* Poster / Header Artwork */}
              <div className="h-52 bg-gradient-to-br from-[#1F1529] via-[#151520] to-[#0D1624] relative flex items-center justify-center border-b border-white/[0.06]">
                {activeDeckCard.posterUrl ? (
                  <img
                    src={activeDeckCard.posterUrl}
                    alt={activeDeckCard.title}
                    loading="lazy"
                    className="w-full h-full object-cover"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                  />
                ) : (
                  <Film className="w-12 h-12 text-[#FF5C7A]/40" />
                )}

                <div className="absolute top-3 start-3 px-2.5 py-1 rounded-lg bg-black/65 backdrop-blur-md border border-white/10 text-[11px] font-bold flex items-center gap-1.5">
                  <span>{profileMap.get(activeDeckCard.proposedBy)?.emoji}</span>
                  <span>{profileMap.get(activeDeckCard.proposedBy)?.name}</span>
                </div>
              </div>

              <div className="p-5 flex flex-col gap-3">
                <h2 className="text-lg font-bold text-white leading-snug">{activeDeckCard.title}</h2>
                {activeDeckCard.note && (
                  <p className="text-xs sm:text-sm text-[#D6D6E2] leading-relaxed">
                    {activeDeckCard.note}
                  </p>
                )}

                {activeDeckCard.url && (
                  <a
                    href={activeDeckCard.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-[#38BDF8] hover:underline flex items-center gap-1 self-start"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span className="truncate max-w-[260px]" dir="ltr">
                      {activeDeckCard.url}
                    </span>
                  </a>
                )}

                <div className="grid grid-cols-2 gap-3 pt-3">
                  <button
                    type="button"
                    onClick={() => void voteOnPitch(activeDeckCard.id, -1)}
                    className="min-h-[52px] rounded-2xl bg-[#1B1B25] hover:bg-[#FF6B6B]/15 border border-white/[0.08] hover:border-[#FF6B6B]/40 text-[#9B9BB0] hover:text-[#FF6B6B] font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer active:scale-95"
                  >
                    <ThumbsDown className="w-4 h-4" />
                    <span>{t('pitchesVoteNo')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void voteOnPitch(activeDeckCard.id, 1)}
                    className="min-h-[52px] rounded-2xl bg-[#3DD68C] hover:brightness-110 text-[#0A0A0F] font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-95"
                  >
                    <ThumbsUp className="w-4 h-4" />
                    <span>{t('pitchesVoteYes')}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="w-full max-w-md p-8 rounded-3xl bg-[#13131A] border border-white/[0.08] text-center flex flex-col items-center gap-4">
              <Heart className="w-10 h-10 text-[#FF5C7A]/60" />
              <p className="text-xs sm:text-sm text-[#9B9BB0] leading-relaxed">{t('pitchesDeckDone')}</p>
              <button
                type="button"
                onClick={() => setMode('list')}
                className="min-h-[44px] px-4 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-white cursor-pointer"
              >
                {t('pitchesModeList')}
              </button>
            </div>
          )}
        </div>
      ) : (
        /* MODE: PITCH BOARD */
        <>
          {/* Filters */}
          <div className="p-3.5 rounded-2xl bg-[#13131A] border border-white/[0.08] flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1 flex items-center">
                <Search className="w-4 h-4 text-[#9B9BB0] absolute start-3.5 pointer-events-none" />
                <input
                  type="text"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t('pitchesSearchPlaceholder')}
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
                value={proposedBy}
                onChange={(e) => setProposedBy(e.target.value as any)}
                className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-[#FF5C7A] sm:w-44"
              >
                <option value="all">{t('pitchesProposedByAll')}</option>
                <option value={String(myId)}>{t('pitchesProposedByMe')}</option>
                <option value={String(myId === 1 ? 2 : 1)}>{t('pitchesProposedByPartner')}</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {[
                { id: 'all', label: t('pitchesStatusAll'), count: counts.pending + counts.accepted + counts.snoozed + counts.declined },
                { id: 'pending', label: t('pitchesStatusPending'), count: counts.pending },
                { id: 'accepted', label: t('pitchesStatusAccepted'), count: counts.accepted },
                { id: 'snoozed', label: t('pitchesStatusSnoozed'), count: counts.snoozed },
                { id: 'declined', label: t('pitchesStatusDeclined'), count: counts.declined },
              ].map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id as any)}
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-bold shrink-0 flex items-center gap-1.5 transition-colors cursor-pointer ${
                    statusFilter === st.id
                      ? 'bg-[#FF5C7A] text-white'
                      : 'bg-[#1B1B25] border border-white/[0.06] text-[#9B9BB0] hover:text-white'
                  }`}
                >
                  <span>{st.label}</span>
                  <span className="font-timecode text-[10px] opacity-80">({renderNum(st.count)})</span>
                </button>
              ))}
            </div>
          </div>

          {loading && items.length === 0 ? (
            <div className="flex-1 flex items-center justify-center py-16">
              <div className="w-8 h-8 border-2 border-[#FF5C7A]/30 border-t-[#FF5C7A] rounded-full animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <div className="p-10 rounded-3xl bg-[#13131A] border border-white/[0.08] text-center flex flex-col items-center gap-3 text-[#9B9BB0]">
              <Flame className="w-8 h-8 text-[#FF5C7A]/50" />
              <p className="text-xs sm:text-sm max-w-sm leading-relaxed">{t('pitchesEmpty')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {items.map((pitch) => {
                const proposer = profileMap.get(pitch.proposedBy)!;
                const p1 = profileMap.get(1)!;
                const p2 = profileMap.get(2)!;
                const myVote = myId === 1 ? pitch.vote1 : pitch.vote2;

                return (
                  <div
                    key={pitch.id}
                    className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.08] flex flex-col justify-between gap-3.5"
                  >
                    <div className="flex gap-3">
                      {pitch.posterUrl ? (
                        <img
                          src={pitch.posterUrl}
                          alt={pitch.title}
                          loading="lazy"
                          className="w-16 h-24 rounded-xl object-cover bg-[#1B1B25] border border-white/[0.08] shrink-0"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).style.display = 'none';
                          }}
                        />
                      ) : (
                        <div className="w-16 h-24 rounded-xl bg-[#1B1B25] border border-white/[0.08] flex items-center justify-center shrink-0">
                          <Film className="w-6 h-6 text-[#9B9BB0]/40" />
                        </div>
                      )}

                      <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-bold text-[#F2F2F7] leading-snug break-words">
                            {pitch.title}
                          </h3>
                          <span
                            className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold shrink-0 ${getStatusBadgeClass(
                              pitch.status
                            )}`}
                          >
                            {getStatusLabel(pitch.status)}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap text-[11px]">
                          <span
                            className="px-2 py-0.5 rounded-md font-semibold flex items-center gap-1"
                            style={{ backgroundColor: `${proposer.color}18`, color: proposer.color }}
                          >
                            <span>{proposer.emoji}</span>
                            <span>{proposer.name}</span>
                          </span>

                          {pitch.isMatch && (
                            <span className="px-2 py-0.5 rounded-md bg-[#FF5C7A]/20 border border-[#FF5C7A]/40 text-[#FF5C7A] font-bold">
                              {t('pitchesMatchBadge')}
                            </span>
                          )}

                          <span className="text-[#9B9BB0]">
                            {formatDateString(pitch.createdAt, lang, calendar, persianDigits)}
                          </span>
                        </div>

                        {pitch.note && (
                          <p className="text-xs text-[#D6D6E2] leading-relaxed line-clamp-3 mt-0.5">
                            {pitch.note}
                          </p>
                        )}

                        {pitch.url && (
                          <a
                            href={pitch.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11px] text-[#38BDF8] hover:underline flex items-center gap-1 mt-0.5"
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" />
                            <span className="truncate" dir="ltr">
                              {pitch.url}
                            </span>
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Votes Strip + Actions */}
                    <div className="flex flex-col gap-2.5 pt-2.5 border-t border-white/[0.06]">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-3 text-[#9B9BB0]">
                          <span>
                            {p1.emoji} {p1.name}: <strong className="text-white">{renderVoteIcon(pitch.vote1)}</strong>
                          </span>
                          <span>
                            {p2.emoji} {p2.name}: <strong className="text-white">{renderVoteIcon(pitch.vote2)}</strong>
                          </span>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void voteOnPitch(pitch.id, 1)}
                            className={`min-w-[38px] min-h-[36px] px-2.5 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                              myVote === 1
                                ? 'bg-[#3DD68C]/20 border-[#3DD68C]/50 text-[#3DD68C]'
                                : 'bg-[#1B1B25] border-white/[0.06] text-[#9B9BB0] hover:text-white'
                            }`}
                            title={t('pitchesVoteYes')}
                          >
                            <ThumbsUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void voteOnPitch(pitch.id, -1)}
                            className={`min-w-[38px] min-h-[36px] px-2.5 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                              myVote === -1
                                ? 'bg-[#FF6B6B]/20 border-[#FF6B6B]/50 text-[#FF6B6B]'
                                : 'bg-[#1B1B25] border-white/[0.06] text-[#9B9BB0] hover:text-white'
                            }`}
                            title={t('pitchesVoteNo')}
                          >
                            <ThumbsDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        {pitch.status !== 'accepted' && (
                          <button
                            type="button"
                            onClick={() => void respondToPitch(pitch.id, { status: 'accepted' })}
                            className="min-h-[38px] px-3 rounded-xl bg-[#3DD68C]/15 hover:bg-[#3DD68C]/25 text-[#3DD68C] text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>{t('pitchesAccept')}</span>
                          </button>
                        )}
                        {pitch.status !== 'snoozed' && (
                          <button
                            type="button"
                            onClick={() => void respondToPitch(pitch.id, { status: 'snoozed' })}
                            className="min-h-[38px] px-3 rounded-xl bg-[#F5B84B]/15 hover:bg-[#F5B84B]/25 text-[#F5B84B] text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Clock className="w-3.5 h-3.5" />
                            <span>{t('pitchesSnooze')}</span>
                          </button>
                        )}
                        {pitch.status !== 'declined' && (
                          <button
                            type="button"
                            onClick={() => void respondToPitch(pitch.id, { status: 'declined' })}
                            className="min-h-[38px] px-3 rounded-xl bg-[#FF6B6B]/15 hover:bg-[#FF6B6B]/25 text-[#FF6B6B] text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>{t('pitchesDecline')}</span>
                          </button>
                        )}
                        {pitch.status !== 'pending' && (
                          <button
                            type="button"
                            onClick={() => void respondToPitch(pitch.id, { status: 'pending' })}
                            className="min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 text-[#9B9BB0] hover:text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{t('pitchesReopen')}</span>
                          </button>
                        )}

                        {pitch.status === 'accepted' && (
                          pitch.addedItemId ? (
                            <span className="ms-auto px-3 py-1.5 rounded-xl bg-[#3DD68C]/10 border border-[#3DD68C]/30 text-[#3DD68C] text-[11px] font-bold">
                              {t('pitchesAddedToWatchlist')}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setTargetPlaylistId(playlistsMeta[0]?.id || 'default-watch-later');
                                setWatchlistPitch(pitch);
                              }}
                              className="ms-auto min-h-[38px] px-3 rounded-xl bg-[#FF5C7A] hover:brightness-110 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <FolderPlus className="w-3.5 h-3.5" />
                              <span>{t('pitchesAddToWatchlist')}</span>
                            </button>
                          )
                        )}
                      </div>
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
        </>
      )}

      {/* New Pitch Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-[#13131A] border border-white/10 p-5 sm:p-6 flex flex-col gap-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <Flame className="w-5 h-5 text-[#FF5C7A]" />
                <span>{t('pitchesNew')}</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="min-w-[40px] min-h-[40px] rounded-xl bg-white/5 text-[#9B9BB0] hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="text-xs font-bold text-[#9B9BB0]">
                  {t('pitchesTitleLabel')}
                </label>
                <button
                  type="button"
                  onClick={() => setShowTmdbModal(true)}
                  className="px-2.5 py-1 rounded-lg bg-[#01B4E4]/15 hover:bg-[#01B4E4]/25 border border-[#01B4E4]/35 text-[#01B4E4] text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>TMDB</span>
                </button>
              </div>
              <input
                type="text"
                required
                maxLength={150}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('pitchesTitlePlaceholder')}
                className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs sm:text-sm text-white focus:outline-none focus:border-[#FF5C7A]"
              />
            </div>

            <div className="flex gap-2">
              {[
                { id: 'url', label: t('playlists') },
                { id: 'series', label: t('series') },
              ].map((kOpt) => (
                <button
                  key={kOpt.id}
                  type="button"
                  onClick={() => setKind(kOpt.id as any)}
                  className={`flex-1 min-h-[40px] rounded-xl text-xs font-bold border cursor-pointer ${
                    kind === kOpt.id
                      ? 'bg-[#FF5C7A]/20 border-[#FF5C7A] text-white'
                      : 'bg-[#1B1B25] border-white/[0.06] text-[#9B9BB0]'
                  }`}
                >
                  {kOpt.label}
                </button>
              ))}
            </div>

            <div>
              <label className="text-xs font-bold text-[#9B9BB0] block mb-1.5">
                {t('pitchesUrlLabel')}
              </label>
              <input
                type="url"
                dir="ltr"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://..."
                className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-white focus:outline-none focus:border-[#FF5C7A]"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-[#9B9BB0] block mb-1.5">
                {t('pitchesPosterLabel')}
              </label>
              <input
                type="url"
                dir="ltr"
                value={posterUrl}
                onChange={(e) => setPosterUrl(e.target.value)}
                placeholder="https://..."
                className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-white focus:outline-none focus:border-[#FF5C7A]"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-[#9B9BB0] block mb-1.5">
                {t('pitchesNoteLabel')}
              </label>
              <textarea
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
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
                onClick={() => setShowCreateModal(false)}
                className="min-h-[44px] px-4 rounded-xl bg-white/5 text-xs font-bold text-[#9B9BB0] hover:text-white cursor-pointer"
              >
                {t('loungeCancel')}
              </button>
              <button
                type="submit"
                disabled={submitting || !title.trim()}
                className="min-h-[44px] px-5 rounded-xl bg-[#FF5C7A] hover:brightness-110 disabled:opacity-40 text-xs font-bold text-white cursor-pointer"
              >
                {submitting ? '...' : t('pitchesSubmit')}
              </button>
            </div>
          </form>

          <TmdbSearchModal
            open={showTmdbModal}
            onClose={() => setShowTmdbModal(false)}
            initialQuery={title}
            onSelect={(picked) => {
              setTitle(picked.title);
              if (picked.posterUrl) setPosterUrl(picked.posterUrl);
              setKind(picked.mediaType === 'tv' ? 'series' : 'url');
              if (picked.overview && !note.trim()) {
                setNote(picked.overview.slice(0, 350));
              }
            }}
          />
        </div>
      )}

      {/* Add to Watchlist Modal */}
      {watchlistPitch && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-3xl bg-[#13131A] border border-white/10 p-5 flex flex-col gap-4">
            <h3 className="text-sm font-bold text-white">{t('pitchesAddToWatchlist')}</h3>
            <p className="text-xs text-[#9B9BB0] truncate">{watchlistPitch.title}</p>
            <select
              value={targetPlaylistId}
              onChange={(e) => setTargetPlaylistId(e.target.value)}
              className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-white"
            >
              {playlistsMeta.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  {pl.emoji} {pl.name}
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWatchlistPitch(null)}
                className="min-h-[42px] px-4 rounded-xl bg-white/5 text-xs font-bold text-[#9B9BB0] cursor-pointer"
              >
                {t('loungeCancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleTransferToWatchlist()}
                disabled={transferring}
                className="min-h-[42px] px-4 rounded-xl bg-[#FF5C7A] text-xs font-bold text-white cursor-pointer"
              >
                {transferring ? '...' : t('pitchesAddToWatchlist')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
