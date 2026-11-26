import React, { useState } from 'react';
import { Clock, Lock, Play, Search, Star, Ticket } from 'lucide-react';
import { useI18n, toPersianDigits, formatDateString } from '../../../i18n';
import type { HistoryItem, Profile } from '../../../../shared/protocol';
import type { HistoryStats } from '../../../net/librarySync';
import { LibrarySkeleton } from './LibrarySkeleton';
import { EmptyState } from './EmptyState';

interface HistoryViewProps {
  items: HistoryItem[];
  stats: HistoryStats;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  q: string;
  onChangeQ: (v: string) => void;
  onLoadMore: () => void;
  myProfile: Profile | null;
  partnerProfile: Profile | undefined;
  onRate: (histId: number, rating: number) => void;
  onSaveNote: (histId: number, note: string) => void;
  onRewatch: (item: HistoryItem) => void;
  onOpenBlindReview?: (histId: number) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  items,
  stats,
  loading,
  loadingMore,
  hasMore,
  q,
  onChangeQ,
  onLoadMore,
  myProfile,
  partnerProfile,
  onRate,
  onSaveNote,
  onRewatch,
  onOpenBlindReview,
}) => {
  const { t, lang, calendar, persianDigits } = useI18n();
  const fmt = (n: number | string) => (lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n));

  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  const totalHours = (stats.totalWatchedSec / 3600).toFixed(1);
  const partnerName = partnerProfile?.name || (myProfile?.id === 1 ? 'پروفایل ۲' : 'پروفایل ۱');

  return (
    <div className="flex flex-col gap-4">
      {/* Stats Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.07]">
          <span className="text-[11px] text-[#9B9BB0] block">{t('moviesCount')}</span>
          <p className="text-xl font-bold text-[#F2F2F7] mt-1 tabular-nums">{fmt(stats.totalCount)}</p>
        </div>
        <div className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.07]">
          <span className="text-[11px] text-[#9B9BB0] block">{t('totalHoursWatched')}</span>
          <p className="text-xl font-bold text-[#FF5C7A] mt-1 tabular-nums">
            {fmt(totalHours)} ساعت
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.07]">
          <span className="text-[11px] text-[#9B9BB0] block">تماشای کامل</span>
          <p className="text-xl font-bold text-[#3DD68C] mt-1 tabular-nums">
            {fmt(stats.completedCount)}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.07]">
          <span className="text-[11px] text-[#9B9BB0] block">میانگین امتیاز</span>
          <p className="text-xl font-bold text-[#F5B84B] mt-1 tabular-nums">
            {stats.avgRating !== null ? fmt(stats.avgRating) : '—'}
          </p>
        </div>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="w-4 h-4 text-[#9B9BB0] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
        <input
          type="text"
          value={q}
          onChange={(e) => onChangeQ(e.target.value)}
          placeholder="جستجو در دفترچه بلیت‌ها و یادداشت‌ها…"
          className="w-full h-11 ps-10 pe-3 rounded-xl bg-[#13131A] border border-white/[0.08] text-xs sm:text-sm text-[#F2F2F7] placeholder:text-[#9B9BB0]/60 focus:outline-none focus:border-[#F5B84B]"
        />
      </div>

      {/* Tickets Grid */}
      {loading ? (
        <LibrarySkeleton variant="ticket" count={4} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Ticket className="w-7 h-7 text-[#F5B84B]" />}
          title="دفترچه بلیت‌ها هنوز خالی است"
          description="پس از اولین تماشای فیلم یا سریال در اتاق، بلیت یادگاری، امتیاز و خاطره‌هایتان اینجا ثبت می‌شود."
        />
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {items.map((h) => {
              const myRating = myProfile?.id === 1 ? h.rating1 : h.rating2;
              const partnerRating = myProfile?.id === 1 ? h.rating2 : h.rating1;
              const myNote = myProfile?.id === 1 ? h.note1 : h.note2;
              const partnerNote = myProfile?.id === 1 ? h.note2 : h.note1;

              return (
                <article
                  key={h.id}
                  className="p-4 sm:p-5 rounded-2xl bg-[#13131A] border border-white/[0.08] flex flex-col gap-3.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <Ticket className="w-4 h-4 text-[#F5B84B] shrink-0" />
                        <h3 className="text-sm font-bold text-[#F2F2F7] truncate">{h.title}</h3>
                      </div>
                      <p className="text-[11px] text-[#9B9BB0] mt-1 flex items-center flex-wrap gap-2 tabular-nums">
                        <span>{formatDateString(h.startedAt, lang, calendar, persianDigits)}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {fmt(Math.max(1, Math.round(h.watchedSec / 60)))} دقیقه
                        </span>
                        {!h.endedAt && (
                          <span className="px-1.5 py-0.5 rounded bg-[#F5B84B]/15 text-[#F5B84B] text-[10px] font-bold">
                            ناتمام
                          </span>
                        )}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {onOpenBlindReview && (
                        <button
                          type="button"
                          onClick={() => onOpenBlindReview(h.id)}
                          className="min-h-[44px] px-3 rounded-xl bg-white/[0.05] hover:bg-[#3DD68C]/20 text-[#9B9BB0] hover:text-[#3DD68C] text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          <span>{t('reviewsOpenFromHistory')}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRewatch(h)}
                        className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-[#FF5C7A] text-[#F2F2F7] hover:text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>{h.endedAt ? 'تماشای مجدد' : 'ادامه'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Dual Ratings */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.06]">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-[#9B9BB0]">امتیاز شما:</span>
                      <div className="flex items-center gap-0.5">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <button
                            key={star}
                            type="button"
                            onClick={() => onRate(h.id, star)}
                            aria-label={`امتیاز ${star}`}
                            className="p-1 cursor-pointer transition-transform hover:scale-110"
                          >
                            <Star
                              className={`w-4 h-4 ${
                                (myRating || 0) >= star
                                  ? 'text-[#F5B84B] fill-[#F5B84B]'
                                  : 'text-white/20'
                              }`}
                            />
                          </button>
                        ))}
                      </div>
                    </div>

                    {partnerRating ? (
                      <div className="flex items-center gap-1.5 text-[11px] text-[#9B9BB0] tabular-nums">
                        <span>امتیاز {partnerName}:</span>
                        <span className="font-bold text-[#F5B84B] flex items-center gap-0.5">
                          <Star className="w-3.5 h-3.5 fill-[#F5B84B]" />
                          {fmt(partnerRating)}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {/* Couple Notes / Scrapbook */}
                  <div className="flex flex-col gap-2 text-xs">
                    {partnerNote && (
                      <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.05] text-[#D1D1E0]">
                        <span className="text-[10px] font-bold text-[#FF8CA2] block mb-0.5">
                          یادداشت {partnerName}:
                        </span>
                        {partnerNote}
                      </div>
                    )}

                    {editingNoteId === h.id ? (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          placeholder="یک خاطره یا نظر کوتاه بنویسید…"
                          maxLength={500}
                          className="flex-1 h-10 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7] focus:outline-none focus:border-[#F5B84B]"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => {
                            onSaveNote(h.id, noteDraft);
                            setEditingNoteId(null);
                          }}
                          className="px-3.5 h-10 rounded-xl bg-[#F5B84B] text-[#0A0A0F] font-bold text-xs cursor-pointer"
                        >
                          ثبت
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingNoteId(null)}
                          className="px-3 h-10 rounded-xl bg-white/5 text-[#9B9BB0] text-xs cursor-pointer"
                        >
                          لغو
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNoteId(h.id);
                          setNoteDraft(myNote || '');
                        }}
                        className="text-start p-2.5 rounded-xl bg-[#1B1B25]/70 hover:bg-[#1B1B25] border border-dashed border-white/10 text-[#9B9BB0] hover:text-[#F2F2F7] transition-colors cursor-pointer"
                      >
                        {myNote ? (
                          <span>
                            <strong className="text-[10px] text-[#38BDF8] block mb-0.5">
                              یادداشت شما:
                            </strong>
                            <span className="text-[#F2F2F7]">{myNote}</span>
                          </span>
                        ) : (
                          '+ افزودن یادداشت یا خاطره کوتاه…'
                        )}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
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
