import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageSquareHeart,
  Search,
  Send,
  Reply,
  Pencil,
  Trash2,
  SmilePlus,
  Eye,
  EyeOff,
  Check,
  CheckCheck,
  X,
  ChevronUp,
  CornerDownLeft,
} from 'lucide-react';
import { useAppStore } from '../../store';
import { formatDateString, toPersianDigits, useI18n } from '../../i18n';
import type { LoungeMessage } from '../../net/phase3Api';
import { useLounge } from './useLounge';

const REACTION_CHOICES = ['❤️', '😂', '😮', '😢', '🔥', '👏', '🍿', '🥰'] as const;

function getCalendarDayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export const LoungeScreen: React.FC = () => {
  const { t, lang, calendar, persianDigits } = useI18n();
  const { myProfile, profiles } = useAppStore();
  const {
    messages,
    loading,
    loadingOlder,
    sending,
    hasMore,
    partnerLastReadAt,
    searchQuery,
    setSearchQuery,
    loadOlder,
    sendMessage,
    editMessage,
    deleteMessage,
    toggleReaction,
  } = useLounge();

  const [draft, setDraft] = useState('');
  const [isSpoiler, setIsSpoiler] = useState(false);
  const [replyTarget, setReplyTarget] = useState<LoungeMessage | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editSpoiler, setEditSpoiler] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [reactPickerMsgId, setReactPickerMsgId] = useState<string | null>(null);
  const [revealedSpoilers, setRevealedSpoilers] = useState<Set<string>>(() => new Set());
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [showSearchBar, setShowSearchBar] = useState(false);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const prevTailIdRef = useRef<string | null>(null);

  const profileMap = useMemo(() => {
    const m = new Map<1 | 2, { name: string; emoji: string; color: string }>();
    const p1 = profiles.find((p) => p.id === 1);
    const p2 = profiles.find((p) => p.id === 2);
    m.set(1, {
      name: p1?.name || 'پروفایل ۱',
      emoji: p1?.emoji || '🎬',
      color: p1?.color || '#38BDF8',
    });
    m.set(2, {
      name: p2?.name || 'پروفایل ۲',
      emoji: p2?.emoji || '🌸',
      color: p2?.color || '#FF5C7A',
    });
    return m;
  }, [profiles]);

  // Auto-scroll to bottom when initial messages load or a brand-new message arrives at tail
  useEffect(() => {
    const tailId = messages.length > 0 ? messages[messages.length - 1].id : null;
    if (tailId && tailId !== prevTailIdRef.current) {
      prevTailIdRef.current = tailId;
      const el = feedRef.current;
      if (el) {
        requestAnimationFrame(() => {
          el.scrollTop = el.scrollHeight;
        });
      }
    }
  }, [messages]);

  const formatMsgClock = (ts: number) => {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const str = `${hh}:${mm}`;
    return lang === 'fa' && persianDigits ? toPersianDigits(str) : str;
  };

  const formatDayLabel = (ts: number) => {
    const todayKey = getCalendarDayKey(Date.now());
    const yestKey = getCalendarDayKey(Date.now() - 86_400_000);
    const msgKey = getCalendarDayKey(ts);
    if (msgKey === todayKey) return t('loungeToday');
    if (msgKey === yestKey) return t('loungeYesterday');
    return formatDateString(ts, lang, calendar, persianDigits);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const clean = draft.trim();
    if (!clean || sending) return;

    const currentReplyId = replyTarget?.id || null;
    const spoilerVal = isSpoiler;
    setDraft('');
    setIsSpoiler(false);
    setReplyTarget(null);

    try {
      await sendMessage({ body: clean, replyToId: currentReplyId, isSpoiler: spoilerVal });
    } catch {
      setDraft(clean);
      setIsSpoiler(spoilerVal);
    }
  };

  const handleSaveEdit = async (id: string) => {
    const clean = editDraft.trim();
    if (!clean) return;
    try {
      await editMessage(id, { body: clean, isSpoiler: editSpoiler });
      setEditingMsgId(null);
    } catch {
      // Keep editor open on error
    }
  };

  const toggleRevealSpoiler = (id: string) => {
    setRevealedSpoilers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const scrollToParent = (parentId: string) => {
    const target = feedRef.current?.querySelector(`[data-msg-id="${parentId}"]`) as HTMLElement | null;
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedId(parentId);
      setTimeout(() => setHighlightedId((cur) => (cur === parentId ? null : cur)), 1600);
    }
  };

  const myId: 1 | 2 = myProfile?.id === 2 ? 2 : 1;

  return (
    <div className="flex-1 w-full max-w-4xl mx-auto px-3 py-3 sm:px-6 sm:py-6 flex flex-col h-[calc(100dvh-5.2rem)] md:h-dvh text-[#F2F2F7]">
      {/* Header */}
      <div className="shrink-0 flex flex-col gap-2.5 pb-3 border-b border-white/[0.08]">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#FF5C7A]/15 border border-[#FF5C7A]/30 text-[#FF5C7A] flex items-center justify-center shrink-0">
              <MessageSquareHeart className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-[#F2F2F7] truncate">{t('loungeTitle')}</h1>
              <p className="text-[11px] sm:text-xs text-[#9B9BB0] truncate">{t('loungeSubtitle')}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (showSearchBar && searchQuery) setSearchQuery('');
              setShowSearchBar((v) => !v);
            }}
            className={`min-w-[44px] min-h-[44px] px-3 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              showSearchBar || searchQuery
                ? 'bg-[#FF5C7A]/15 border-[#FF5C7A]/40 text-[#FF5C7A]'
                : 'bg-[#13131A] border-white/[0.08] text-[#9B9BB0] hover:text-white'
            }`}
            aria-label={t('loungeSearchPlaceholder')}
          >
            <Search className="w-4 h-4" />
          </button>
        </div>

        {(showSearchBar || searchQuery) && (
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-[#9B9BB0] absolute start-3.5 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('loungeSearchPlaceholder')}
              className="w-full h-11 ps-10 pe-10 rounded-xl bg-[#13131A] border border-white/[0.08] text-xs text-white placeholder-[#9B9BB0] focus:outline-none focus:border-[#FF5C7A]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-[#9B9BB0] hover:text-white absolute end-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Messages Feed */}
      <div
        ref={feedRef}
        className="flex-1 overflow-y-auto py-4 px-1 flex flex-col gap-3 scroll-smooth"
      >
        {hasMore && (
          <button
            type="button"
            onClick={loadOlder}
            disabled={loadingOlder}
            className="self-center min-h-[40px] px-4 py-1.5 rounded-xl bg-[#13131A] hover:bg-[#1B1B25] border border-white/[0.08] text-xs font-semibold text-[#9B9BB0] hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <ChevronUp className="w-4 h-4" />
            <span>{loadingOlder ? '...' : t('loungeLoadOlder')}</span>
          </button>
        )}

        {loading && messages.length === 0 ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="w-7 h-7 border-2 border-[#FF5C7A]/30 border-t-[#FF5C7A] rounded-full animate-spin" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 p-8 text-[#9B9BB0]">
            <div className="w-14 h-14 rounded-2xl bg-[#13131A] border border-white/[0.08] flex items-center justify-center">
              <MessageSquareHeart className="w-6 h-6 text-[#FF5C7A]/60" />
            </div>
            <p className="text-xs sm:text-sm max-w-xs leading-relaxed">
              {searchQuery.trim() ? t('loungeNoSearchMatch') : t('loungeEmpty')}
            </p>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const prev = idx > 0 ? messages[idx - 1] : null;
            const showDayDivider = !prev || getCalendarDayKey(prev.createdAt) !== getCalendarDayKey(msg.createdAt);
            const isMine = msg.senderId === myId;
            const senderInfo = profileMap.get(msg.senderId)!;
            const isDeleted = Boolean(msg.deletedAt);
            const isSpoilerBlurred = msg.isSpoiler && !revealedSpoilers.has(msg.id);
            const isReadByPartner = isMine && partnerLastReadAt >= msg.createdAt;
            const reactionEntries = Object.entries(msg.reactions || {}).filter(([, pids]) => pids.length > 0);
            const isHighlighted = highlightedId === msg.id;

            return (
              <React.Fragment key={msg.id}>
                {showDayDivider && (
                  <div className="flex items-center justify-center my-2">
                    <span className="px-3 py-1 rounded-lg bg-[#13131A] border border-white/[0.08] text-[11px] font-semibold text-[#9B9BB0]">
                      {formatDayLabel(msg.createdAt)}
                    </span>
                  </div>
                )}

                <div
                  data-msg-id={msg.id}
                  className={`flex flex-col max-w-[88%] sm:max-w-[75%] transition-all ${
                    isMine ? 'self-start' : 'self-end'
                  }`}
                >
                  <div
                    className={`rounded-2xl p-3 sm:p-3.5 border transition-all ${
                      isHighlighted ? 'ring-2 ring-[#F5B84B]' : ''
                    } ${
                      isDeleted
                        ? 'bg-[#13131A]/50 border-white/[0.05] text-[#9B9BB0]'
                        : isMine
                        ? 'bg-[#1A1624] border-[#FF5C7A]/25'
                        : 'bg-[#13131A] border-white/[0.08]'
                    }`}
                  >
                    {/* Sender Header */}
                    <div className="flex items-center justify-between gap-3 mb-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold">
                        <span>{senderInfo.emoji}</span>
                        <span style={{ color: senderInfo.color }}>{senderInfo.name}</span>
                        {msg.isSpoiler && !isDeleted && (
                          <span className="px-1.5 py-0.5 rounded bg-[#F5B84B]/15 text-[#F5B84B] text-[10px] font-bold">
                            {t('loungeSpoilerMark')}
                          </span>
                        )}
                      </div>
                      <span className="font-timecode text-[10px] text-[#9B9BB0]">{formatMsgClock(msg.createdAt)}</span>
                    </div>

                    {/* Quoted Reply Snippet */}
                    {msg.replyTo && !isDeleted && (
                      <button
                        type="button"
                        onClick={() => scrollToParent(msg.replyTo!.id)}
                        className="w-full text-start mb-2 px-2.5 py-1.5 rounded-xl bg-black/25 border-s-2 border-[#FF5C7A] hover:bg-black/40 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-1 text-[10px] font-bold text-[#FF5C7A]">
                          <CornerDownLeft className="w-3 h-3" />
                          <span>{profileMap.get(msg.replyTo.senderId)?.name}</span>
                        </div>
                        <p className="text-[11px] text-[#9B9BB0] truncate mt-0.5">
                          {msg.replyTo.deleted
                            ? t('loungeReplyDeleted')
                            : msg.replyTo.isSpoiler && !revealedSpoilers.has(msg.replyTo.id)
                            ? t('loungeSpoilerMark')
                            : msg.replyTo.body}
                        </p>
                      </button>
                    )}

                    {/* Message Content / Edit Form / Soft-delete */}
                    {isDeleted ? (
                      <p className="text-xs italic text-[#9B9BB0]/80 flex items-center gap-1.5">
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t('loungeDeletedMessage')}</span>
                      </p>
                    ) : editingMsgId === msg.id ? (
                      <div className="flex flex-col gap-2">
                        <textarea
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          rows={2}
                          maxLength={2000}
                          className="w-full p-2.5 rounded-xl bg-[#0A0A0F] border border-white/15 text-xs text-white focus:outline-none focus:border-[#FF5C7A]"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-1.5 text-[11px] text-[#9B9BB0] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editSpoiler}
                              onChange={(e) => setEditSpoiler(e.target.checked)}
                              className="accent-[#F5B84B]"
                            />
                            <span>{t('loungeSpoilerMark')}</span>
                          </label>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingMsgId(null)}
                              className="min-h-[36px] px-3 rounded-lg bg-white/5 text-[11px] text-[#9B9BB0] hover:text-white cursor-pointer"
                            >
                              {t('loungeCancel')}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEdit(msg.id)}
                              className="min-h-[36px] px-3 rounded-lg bg-[#FF5C7A] text-[11px] font-bold text-white cursor-pointer"
                            >
                              {t('loungeSaveEdit')}
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="relative">
                        <p
                          className={`text-xs sm:text-sm text-[#F2F2F7] whitespace-pre-wrap break-words leading-relaxed transition-all ${
                            isSpoilerBlurred ? 'blur-md select-none' : ''
                          }`}
                        >
                          {msg.body}
                        </p>

                        {isSpoilerBlurred && (
                          <button
                            type="button"
                            onClick={() => toggleRevealSpoiler(msg.id)}
                            className="mt-1 w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#F5B84B]/15 border border-[#F5B84B]/40 text-[#F5B84B] text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer hover:bg-[#F5B84B]/20"
                          >
                            <Eye className="w-4 h-4" />
                            <span>{t('loungeSpoilerBanner')}</span>
                          </button>
                        )}

                        {msg.isSpoiler && !isSpoilerBlurred && (
                          <button
                            type="button"
                            onClick={() => toggleRevealSpoiler(msg.id)}
                            className="mt-1.5 text-[10px] text-[#F5B84B]/80 hover:text-[#F5B84B] flex items-center gap-1 cursor-pointer"
                          >
                            <EyeOff className="w-3 h-3" />
                            <span>{t('loungeSpoilerHide')}</span>
                          </button>
                        )}
                      </div>
                    )}

                    {/* Reactions Strip */}
                    {reactionEntries.length > 0 && !isDeleted && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {reactionEntries.map(([emoji, pids]) => {
                          const iReacted = pids.includes(myId);
                          return (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => toggleReaction(msg.id, emoji)}
                              className={`min-h-[30px] px-2 py-0.5 rounded-lg text-xs flex items-center gap-1 border transition-colors cursor-pointer ${
                                iReacted
                                  ? 'bg-[#FF5C7A]/20 border-[#FF5C7A]/50 text-white'
                                  : 'bg-[#0A0A0F]/60 border-white/10 text-[#9B9BB0] hover:text-white'
                              }`}
                            >
                              <span>{emoji}</span>
                              <span className="font-timecode text-[10px] font-bold">
                                {lang === 'fa' && persianDigits ? toPersianDigits(pids.length) : pids.length}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Footer Meta & Actions */}
                    {!isDeleted && editingMsgId !== msg.id && (
                      <div className="flex items-center justify-between gap-2 mt-2 pt-1.5 border-t border-white/[0.05]">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setReplyTarget(msg)}
                            className="min-w-[34px] min-h-[34px] px-2 rounded-lg text-[#9B9BB0] hover:text-white hover:bg-white/5 flex items-center gap-1 text-[11px] cursor-pointer"
                            title={t('loungeReplyAction')}
                          >
                            <Reply className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setReactPickerMsgId((cur) => (cur === msg.id ? null : msg.id))
                            }
                            className="min-w-[34px] min-h-[34px] px-2 rounded-lg text-[#9B9BB0] hover:text-[#F5B84B] hover:bg-white/5 flex items-center gap-1 text-[11px] cursor-pointer"
                            title={t('loungeReactAction')}
                          >
                            <SmilePlus className="w-3.5 h-3.5" />
                          </button>

                          {isMine && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMsgId(msg.id);
                                  setEditDraft(msg.body);
                                  setEditSpoiler(msg.isSpoiler);
                                }}
                                className="min-w-[34px] min-h-[34px] px-2 rounded-lg text-[#9B9BB0] hover:text-[#38BDF8] hover:bg-white/5 flex items-center gap-1 text-[11px] cursor-pointer"
                                title={t('loungeEditAction')}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>

                              {confirmDeleteId === msg.id ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmDeleteId(null);
                                      void deleteMessage(msg.id);
                                    }}
                                    className="min-h-[32px] px-2.5 rounded-lg bg-[#FF6B6B] text-white text-[10px] font-bold cursor-pointer"
                                  >
                                    {t('loungeDeleteAction')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="min-h-[32px] px-2 rounded-lg bg-white/5 text-[#9B9BB0] text-[10px] cursor-pointer"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(msg.id)}
                                  className="min-w-[34px] min-h-[34px] px-2 rounded-lg text-[#9B9BB0] hover:text-[#FF6B6B] hover:bg-white/5 flex items-center gap-1 text-[11px] cursor-pointer"
                                  title={t('loungeDeleteAction')}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 text-[10px] text-[#9B9BB0]">
                          {msg.editedAt && <span>({t('loungeEdited')})</span>}
                          {isMine && (
                            <span
                              className={`flex items-center gap-0.5 ${
                                isReadByPartner ? 'text-[#3DD68C]' : 'text-[#9B9BB0]'
                              }`}
                              title={isReadByPartner ? t('loungeRead') : t('loungeSent')}
                            >
                              {isReadByPartner ? (
                                <CheckCheck className="w-3.5 h-3.5" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Quick Emoji Reaction Picker */}
                    {reactPickerMsgId === msg.id && !isDeleted && (
                      <div className="mt-2 p-1.5 rounded-xl bg-[#0A0A0F] border border-white/10 flex flex-wrap gap-1">
                        {REACTION_CHOICES.map((em) => (
                          <button
                            key={em}
                            type="button"
                            onClick={() => {
                              setReactPickerMsgId(null);
                              void toggleReaction(msg.id, em);
                            }}
                            className="min-w-[36px] min-h-[36px] rounded-lg hover:bg-white/10 text-base flex items-center justify-center cursor-pointer transition-transform active:scale-90"
                          >
                            {em}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </React.Fragment>
            );
          })
        )}
      </div>

      {/* Composer Dock */}
      <form
        onSubmit={handleSubmit}
        className="shrink-0 mt-1 p-2.5 sm:p-3 rounded-2xl bg-[#13131A] border border-white/[0.08] flex flex-col gap-2"
      >
        {replyTarget && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#0A0A0F] border-s-2 border-[#FF5C7A]">
            <div className="min-w-0">
              <span className="text-[10px] font-bold text-[#FF5C7A] block">
                {t('loungeReplyTo')} {profileMap.get(replyTarget.senderId)?.name}
              </span>
              <span className="text-[11px] text-[#9B9BB0] truncate block">
                {replyTarget.isSpoiler ? t('loungeSpoilerMark') : replyTarget.body}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-[#9B9BB0] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="flex items-end gap-2">
          <button
            type="button"
            onClick={() => setIsSpoiler((v) => !v)}
            className={`min-w-[44px] min-h-[44px] rounded-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              isSpoiler
                ? 'bg-[#F5B84B]/20 border-[#F5B84B]/50 text-[#F5B84B]'
                : 'bg-[#1B1B25] border-white/[0.08] text-[#9B9BB0] hover:text-white'
            }`}
            title={t('loungeSpoilerLabel')}
            aria-pressed={isSpoiler}
          >
            {isSpoiler ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>

          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            rows={1}
            maxLength={2000}
            placeholder={t('loungePlaceholder')}
            className="flex-1 min-h-[44px] max-h-28 px-3.5 py-2.5 rounded-xl bg-[#1B1B25] border border-white/[0.08] text-xs sm:text-sm text-white placeholder-[#9B9BB0] focus:outline-none focus:border-[#FF5C7A] resize-none"
          />

          <button
            type="submit"
            disabled={!draft.trim() || sending}
            className="min-w-[44px] min-h-[44px] px-4 rounded-xl bg-[#FF5C7A] hover:brightness-110 disabled:opacity-40 text-white flex items-center justify-center shrink-0 transition-all cursor-pointer"
            aria-label="Send"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
};
