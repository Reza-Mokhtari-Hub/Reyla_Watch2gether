import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  HeartHandshake,
  Lock,
  Search,
  Sparkles,
  Star,
  Ticket,
  Unlock,
} from 'lucide-react';
import { formatDateString, toPersianDigits, useI18n } from '../../i18n';
import {
  fetchBlindReviewByHistory,
  fetchBlindReviewsFeed,
  saveBlindReviewApi,
  type BlindReviewEntry,
  type BlindReviewsFeedResponse,
} from '../../net/phase4Api';
import { useAppStore } from '../../store';

type ReviewFilter = 'all' | 'pending' | 'waiting' | 'unlocked';

export const BlindReviewsScreen: React.FC = () => {
  const { t, lang, calendar, persianDigits } = useI18n();
  const {
    myProfile,
    profiles,
    selectedReviewHistoryId,
    setSelectedReviewHistoryId,
    setToastError,
  } = useAppStore();

  const fmt = (n: number | string) => (lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n));
  const viewerId: 1 | 2 = myProfile?.id === 2 ? 2 : 1;
  const partner = profiles.find((p) => p.id !== viewerId);
  const myName = myProfile?.name || (viewerId === 1 ? 'پروفایل ۱' : 'پروفایل ۲');
  const partnerName = partner?.name || (viewerId === 1 ? 'پروفایل ۲' : 'پروفایل ۱');

  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [q, setQ] = useState('');
  const [feed, setFeed] = useState<BlindReviewsFeedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [selectedEntry, setSelectedEntry] = useState<BlindReviewEntry | null>(null);
  const [ratingStory, setRatingStory] = useState<number | null>(null);
  const [ratingEnding, setRatingEnding] = useState<number | null>(null);
  const [ratingEmotion, setRatingEmotion] = useState<number | null>(null);
  const [reviewText, setReviewText] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  const syncFormFromEntry = useCallback((entry: BlindReviewEntry | null) => {
    setSelectedEntry(entry);
    setRatingStory(entry?.myReview?.ratingStory ?? null);
    setRatingEnding(entry?.myReview?.ratingEnding ?? null);
    setRatingEmotion(entry?.myReview?.ratingEmotion ?? null);
    setReviewText(entry?.myReview?.reviewText ?? '');
    setFormError(null);
  }, []);

  const loadFeed = useCallback(
    async (opts: { cursor?: number | null; append?: boolean; signal?: AbortSignal } = {}) => {
      if (opts.append) setLoadingMore(true);
      else setLoading(true);
      try {
        const res = await fetchBlindReviewsFeed({
          filter,
          q,
          cursor: opts.cursor,
          limit: 20,
          signal: opts.signal,
        });
        if (opts.append) {
          setFeed((prev) =>
            prev
              ? {
                  ...res,
                  items: [...prev.items, ...res.items],
                }
              : res
          );
        } else {
          setFeed(res);
          if (!selectedReviewHistoryId && res.items.length > 0) {
            setSelectedEntry((prev) => {
              const matched = prev ? res.items.find((x) => x.history.id === prev.history.id) : null;
              const target = matched || res.items[0];
              setRatingStory(target.myReview?.ratingStory ?? null);
              setRatingEnding(target.myReview?.ratingEnding ?? null);
              setRatingEmotion(target.myReview?.ratingEmotion ?? null);
              setReviewText(target.myReview?.reviewText ?? '');
              setFormError(null);
              return target;
            });
          }
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setToastError(err?.message || 'خطا در بارگذاری نقدهای مخفی');
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [filter, q, selectedReviewHistoryId, setToastError]
  );

  // Clean helper for initial feed selection
  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetchBlindReviewsFeed({ filter, q, limit: 20, signal: ctrl.signal });
        setFeed(res);
        if (selectedReviewHistoryId) {
          const match = res.items.find((x) => x.history.id === selectedReviewHistoryId);
          if (match) {
            syncFormFromEntry(match);
          } else {
            const direct = await fetchBlindReviewByHistory(selectedReviewHistoryId, ctrl.signal).catch(() => null);
            if (direct) syncFormFromEntry(direct);
          }
          setSelectedReviewHistoryId(null);
        } else if (res.items.length > 0) {
          setSelectedEntry((prev) => {
            const matched = prev ? res.items.find((x) => x.history.id === prev.history.id) : null;
            const target = matched || res.items[0];
            setRatingStory(target.myReview?.ratingStory ?? null);
            setRatingEnding(target.myReview?.ratingEnding ?? null);
            setRatingEmotion(target.myReview?.ratingEmotion ?? null);
            setReviewText(target.myReview?.reviewText ?? '');
            setFormError(null);
            return target;
          });
        } else {
          syncFormFromEntry(null);
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setToastError(err?.message || 'خطا در بارگذاری نقدهای مخفی');
        }
      } finally {
        setLoading(false);
      }
    }, q ? 200 : 0);

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [filter, q, selectedReviewHistoryId, setSelectedReviewHistoryId, syncFormFromEntry, setToastError]);

  const handleLoadMore = async () => {
    if (!feed?.hasMore || !feed.nextCursor || loadingMore) return;
    await loadFeed({ cursor: feed.nextCursor, append: true });
  };

  const handleSave = async (submit: boolean) => {
    if (!selectedEntry) return;
    setFormError(null);
    if (submit) {
      if (!ratingStory || !ratingEnding || !ratingEmotion) {
        setFormError(
          lang === 'fa'
            ? 'برای ثبت نهایی باید امتیاز هر سه بخش (داستان، پایان‌بندی، حس کلی) را انتخاب کنید.'
            : 'Please rate Story, Ending, and Emotion before submitting.'
        );
        return;
      }
      if (!reviewText.trim()) {
        setFormError(
          lang === 'fa'
            ? 'لطفاً قبل از ثبت نهایی نقد کوتاه خودتان را بنویسید.'
            : 'Please write a short review before submitting.'
        );
        return;
      }
    }

    setSaving(true);
    try {
      const updated = await saveBlindReviewApi({
        historyId: selectedEntry.history.id,
        ratingStory,
        ratingEnding,
        ratingEmotion,
        reviewText: reviewText.trim(),
        submit,
      });
      syncFormFromEntry(updated);
      setFeed((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) => (it.history.id === updated.history.id ? updated : it)),
            }
          : prev
      );
      setSavedToast(
        submit
          ? updated.unlocked
            ? lang === 'fa'
              ? 'نقد هردو نفر همزمان باز شد ✨'
              : 'Both reviews unlocked! ✨'
            : lang === 'fa'
            ? 'نقد شما ثبت و تا ثبت یار مهروموم شد 🔒'
            : 'Review locked! Waiting for partner.'
          : lang === 'fa'
          ? 'پیش‌نویس ذخیره شد'
          : 'Draft saved'
      );
      setTimeout(() => setSavedToast(null), 3000);
      // Refresh stats counts smoothly
      fetchBlindReviewsFeed({ filter, q, limit: 20 })
        .then((res) => setFeed(res))
        .catch(() => {});
    } catch (err: any) {
      setFormError(err?.message || 'ذخیره نقد انجام نشد.');
    } finally {
      setSaving(false);
    }
  };

  const renderCategoryAnalysis = (entry: BlindReviewEntry) => {
    if (!entry.unlocked || !entry.comparison || !entry.myReview || !entry.partnerReview) return null;
    const dims = [
      {
        label: t('reviewsStory'),
        mine: entry.myReview.ratingStory || 0,
        partner: entry.partnerReview.ratingStory || 0,
        diff: entry.comparison.storyDiff,
      },
      {
        label: t('reviewsEnding'),
        mine: entry.myReview.ratingEnding || 0,
        partner: entry.partnerReview.ratingEnding || 0,
        diff: entry.comparison.endingDiff,
      },
      {
        label: t('reviewsEmotion'),
        mine: entry.myReview.ratingEmotion || 0,
        partner: entry.partnerReview.ratingEmotion || 0,
        diff: entry.comparison.emotionDiff,
      },
    ];
    const closest = [...dims].sort((a, b) => a.diff - b.diff)[0];
    const widest = [...dims].sort((a, b) => b.diff - a.diff)[0];

    return { dims, closest, widest };
  };

  const renderStarPicker = (
    label: string,
    value: number | null,
    disabled: boolean,
    onChange: (n: number) => void
  ) => (
    <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-[#181822] border border-white/[0.06]">
      <span className="text-xs font-semibold text-[#F2F2F7]">{label}</span>
      <div className="flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            disabled={disabled}
            onClick={() => onChange(n)}
            aria-label={`${label} ${n}`}
            className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg hover:bg-white/5 cursor-pointer disabled:cursor-default"
          >
            <Star
              className={`w-4 h-4 transition-colors ${
                (value || 0) >= n ? 'text-[#F5B84B] fill-[#F5B84B]' : 'text-white/20'
              }`}
            />
          </button>
        ))}
      </div>
    </div>
  );

  const analysis = selectedEntry ? renderCategoryAnalysis(selectedEntry) : null;

  return (
    <div className="flex-1 w-full max-w-6xl mx-auto px-4 py-4 sm:p-8 flex flex-col gap-5 text-[#F2F2F7]">
      {savedToast && (
        <div className="fixed bottom-24 md:bottom-6 end-4 z-50 px-4 py-2.5 rounded-xl bg-[#181824] border border-[#3DD68C]/40 text-xs font-bold text-[#F2F2F7] shadow-2xl">
          {savedToast}
        </div>
      )}

      {/* Header */}
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#F2F2F7] flex items-center gap-2.5">
          <Lock className="w-6 h-6 text-[#FF5C7A]" />
          <span>{t('reviewsTitle')}</span>
        </h1>
        <p className="text-xs sm:text-sm text-[#9B9BB0] mt-1">{t('reviewsSubtitle')}</p>
      </div>

      {/* Stats Strip */}
      {feed && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.07]">
            <span className="text-[11px] text-[#9B9BB0] block">{t('reviewsFilterAll')}</span>
            <p className="text-xl font-bold text-[#F2F2F7] mt-1 tabular-nums">{fmt(feed.stats.totalHistory)}</p>
          </div>
          <div className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.07]">
            <span className="text-[11px] text-[#9B9BB0] block">{t('reviewsFilterUnlocked')}</span>
            <p className="text-xl font-bold text-[#3DD68C] mt-1 tabular-nums">{fmt(feed.stats.unlocked)}</p>
          </div>
          <div className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.07]">
            <span className="text-[11px] text-[#9B9BB0] block">
              {lang === 'fa' ? 'منتظر یار' : 'Waiting partner'}
            </span>
            <p className="text-xl font-bold text-[#38BDF8] mt-1 tabular-nums">{fmt(feed.stats.waitingPartner)}</p>
          </div>
          <div className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.07]">
            <span className="text-[11px] text-[#9B9BB0] block">
              {lang === 'fa' ? 'یار منتظر شما' : 'Partner waiting you'}
            </span>
            <p className="text-xl font-bold text-[#F5B84B] mt-1 tabular-nums">{fmt(feed.stats.partnerWaitingMe)}</p>
          </div>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            ['all', t('reviewsFilterAll')],
            ['pending', t('reviewsFilterNeedsMine')],
            ['waiting', t('reviewsFilterWaiting')],
            ['unlocked', t('reviewsFilterUnlocked')],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`min-h-[42px] px-3.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                filter === key
                  ? 'bg-[#FF5C7A] text-white'
                  : 'bg-[#13131A] border border-white/[0.08] text-[#9B9BB0] hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-[#9B9BB0] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={lang === 'fa' ? 'جستجوی عنوان فیلم…' : 'Search movie title…'}
            className="w-full h-11 ps-10 pe-3 rounded-xl bg-[#13131A] border border-white/[0.08] text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A]"
          />
        </div>
      </div>

      {/* Main Split Workspace */}
      {loading && !feed ? (
        <div className="p-8 rounded-2xl bg-[#13131A] border border-white/[0.08] text-center text-xs text-[#9B9BB0]">
          {lang === 'fa' ? 'در حال بارگذاری نقدهای مخفی…' : 'Loading blind reviews…'}
        </div>
      ) : !feed || feed.items.length === 0 ? (
        <div className="p-10 rounded-3xl bg-[#13131A] border border-white/[0.08] text-center flex flex-col items-center gap-3">
          <Ticket className="w-8 h-8 text-[#F5B84B]/60" />
          <p className="text-xs sm:text-sm text-[#9B9BB0]">{t('reviewsEmpty')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* History Sessions List */}
          <aside className="lg:col-span-5 flex flex-col gap-2.5">
            {feed.items.map((entry) => {
              const isSelected = selectedEntry?.history.id === entry.history.id;
              return (
                <button
                  key={entry.history.id}
                  type="button"
                  onClick={() => syncFormFromEntry(entry)}
                  className={`w-full p-4 rounded-2xl border text-start transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                    isSelected
                      ? 'bg-[#1B1B25] border-[#FF5C7A]'
                      : 'bg-[#13131A] border-white/[0.07] hover:border-white/20'
                  }`}
                >
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-[#F2F2F7] truncate">{entry.history.title}</h3>
                    <p className="text-[11px] text-[#9B9BB0] mt-1 tabular-nums">
                      {formatDateString(entry.history.startedAt, lang, calendar, persianDigits)}
                    </p>
                  </div>

                  <div className="shrink-0 flex items-center gap-1.5 text-[11px] font-bold">
                    {entry.unlocked ? (
                      <span className="inline-flex items-center gap-1 text-[#3DD68C]">
                        <Unlock className="w-3.5 h-3.5" />
                        {entry.comparison ? fmt(entry.comparison.combinedAvg) : '✓'}
                      </span>
                    ) : entry.mySubmitted ? (
                      <span className="inline-flex items-center gap-1 text-[#38BDF8]">
                        <Lock className="w-3.5 h-3.5" />
                        {lang === 'fa' ? 'قفل' : 'Sealed'}
                      </span>
                    ) : entry.partnerSubmitted ? (
                      <span className="inline-flex items-center gap-1 text-[#F5B84B]">
                        <Eye className="w-3.5 h-3.5" />
                        {lang === 'fa' ? 'آماده' : 'Ready'}
                      </span>
                    ) : (
                      <span className="text-[#9B9BB0]">{lang === 'fa' ? 'پیش‌نویس' : 'Draft'}</span>
                    )}
                  </div>
                </button>
              );
            })}

            {feed.hasMore && (
              <button
                type="button"
                disabled={loadingMore}
                onClick={handleLoadMore}
                className="min-h-[44px] rounded-xl bg-[#181822] hover:bg-white/10 border border-white/10 text-xs font-bold text-[#F2F2F7] cursor-pointer disabled:opacity-50"
              >
                {loadingMore ? (lang === 'fa' ? 'در حال بارگذاری…' : 'Loading…') : t('loadMore')}
              </button>
            )}
          </aside>

          {/* Active Blind Review Editor & Vault */}
          <section className="lg:col-span-7 flex flex-col gap-4">
            {selectedEntry && (
              <>
                <div className="p-5 sm:p-6 rounded-3xl bg-[#13131A] border border-white/[0.08] flex flex-col gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base sm:text-lg font-bold text-[#F2F2F7]">
                        {selectedEntry.history.title}
                      </h2>
                      <p className="text-xs text-[#9B9BB0] mt-0.5 tabular-nums">
                        {formatDateString(selectedEntry.history.startedAt, lang, calendar, persianDigits)} ·{' '}
                        {fmt(Math.max(1, Math.round(selectedEntry.history.watchedSec / 60)))}{' '}
                        {lang === 'fa' ? 'دقیقه' : 'min'}
                      </p>
                    </div>
                    {selectedEntry.unlocked ? (
                      <span className="px-3 py-1.5 rounded-xl bg-[#3DD68C]/15 border border-[#3DD68C]/30 text-xs font-bold text-[#3DD68C] inline-flex items-center gap-1.5 shrink-0">
                        <Sparkles className="w-3.5 h-3.5" />
                        {t('reviewsVaultRevealedBadge')}
                      </span>
                    ) : selectedEntry.mySubmitted ? (
                      <span className="px-3 py-1.5 rounded-xl bg-[#38BDF8]/15 border border-[#38BDF8]/30 text-xs font-bold text-[#38BDF8] inline-flex items-center gap-1.5 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {lang === 'fa' ? 'ثبت نهایی شد' : 'Submitted'}
                      </span>
                    ) : null}
                  </div>

                  {/* My 3 Category Star Ratings */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {renderStarPicker(t('reviewsStory'), ratingStory, selectedEntry.mySubmitted, setRatingStory)}
                    {renderStarPicker(t('reviewsEnding'), ratingEnding, selectedEntry.mySubmitted, setRatingEnding)}
                    {renderStarPicker(t('reviewsEmotion'), ratingEmotion, selectedEntry.mySubmitted, setRatingEmotion)}
                  </div>

                  {/* My Review Text */}
                  <div>
                    <label className="text-xs font-semibold text-[#9B9BB0] block mb-1.5">
                      {t('reviewsTextLabel')}
                    </label>
                    <textarea
                      value={reviewText}
                      onChange={(e) => setReviewText(e.target.value)}
                      disabled={selectedEntry.mySubmitted}
                      rows={4}
                      maxLength={1500}
                      placeholder={t('reviewsTextPlaceholder')}
                      className="w-full p-3.5 rounded-2xl bg-[#181822] border border-white/10 text-xs sm:text-sm text-[#F2F2F7] leading-relaxed focus:outline-none focus:border-[#FF5C7A] disabled:opacity-80"
                    />
                  </div>

                  {formError && <p className="text-xs font-semibold text-[#FF6B6B]">{formError}</p>}

                  {!selectedEntry.mySubmitted && (
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleSave(false)}
                        className="min-h-[46px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/10 border border-white/10 text-xs font-bold text-[#F2F2F7] cursor-pointer disabled:opacity-50"
                      >
                        {t('reviewsSaveDraft')}
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleSave(true)}
                        className="flex-1 min-h-[46px] px-5 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-xs sm:text-sm font-bold text-white cursor-pointer disabled:opacity-50"
                      >
                        {t('reviewsSubmitFinal')}
                      </button>
                    </div>
                  )}
                </div>

                {/* Partner Vault Panel (Strict Server Gate UI) */}
                {!selectedEntry.unlocked ? (
                  <div className="p-6 rounded-3xl bg-[#13131A] border border-dashed border-white/15 flex flex-col items-center text-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-white/[0.05] text-[#F5B84B] flex items-center justify-center">
                      <Lock className="w-6 h-6" />
                    </div>
                    <h3 className="text-sm sm:text-base font-bold text-[#F2F2F7]">
                      {t('reviewsVaultLockedTitle')}
                    </h3>
                    <p className="text-xs text-[#9B9BB0] max-w-md leading-relaxed">
                      {selectedEntry.mySubmitted
                        ? t('reviewsVaultLockedWaitingPartner')
                        : selectedEntry.partnerSubmitted
                        ? t('reviewsVaultLockedPartnerReady')
                        : t('reviewsVaultLockedBothDraft')}
                    </p>
                  </div>
                ) : (
                  <div className="p-5 sm:p-6 rounded-3xl bg-[#13131A] border border-[#3DD68C]/30 flex flex-col gap-5">
                    {/* Taste Agreement Meter */}
                    {selectedEntry.comparison && (
                      <div className="p-4 rounded-2xl bg-[#181822] border border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                          <div className="w-11 h-11 rounded-2xl bg-[#3DD68C]/15 text-[#3DD68C] flex items-center justify-center shrink-0">
                            <HeartHandshake className="w-5 h-5" />
                          </div>
                          <div>
                            <span className="text-xs text-[#9B9BB0] block">{t('reviewsTasteAgreement')}</span>
                            <p className="text-xl font-bold text-[#3DD68C] tabular-nums">
                              {fmt(selectedEntry.comparison.agreementPercent)}٪
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                          <div>
                            <span className="text-[#9B9BB0] block text-[11px]">{myName}</span>
                            <strong className="text-[#F2F2F7] text-sm">
                              ★ {fmt(selectedEntry.comparison.myAvg)}
                            </strong>
                          </div>
                          <div>
                            <span className="text-[#9B9BB0] block text-[11px]">{partnerName}</span>
                            <strong className="text-[#F5B84B] text-sm">
                              ★ {fmt(selectedEntry.comparison.partnerAvg)}
                            </strong>
                          </div>
                          <div>
                            <span className="text-[#9B9BB0] block text-[11px]">
                              {lang === 'fa' ? 'میانگین دونفره' : 'Combined'}
                            </span>
                            <strong className="text-[#3DD68C] text-sm">
                              ★ {fmt(selectedEntry.comparison.combinedAvg)}
                            </strong>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Category Delta Breakdown */}
                    {analysis && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                        {analysis.dims.map((d) => (
                          <div
                            key={d.label}
                            className="p-3 rounded-xl bg-[#181822] border border-white/[0.06] flex flex-col gap-1.5 tabular-nums"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-[#F2F2F7]">{d.label}</span>
                              <span className="text-[11px] text-[#9B9BB0]">
                                {lang === 'fa' ? `اختلاف ${fmt(d.diff)}` : `Δ ${d.diff}`}
                              </span>
                            </div>
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-[#FF8CA2]">
                                {myName}: {fmt(d.mine)}/5
                              </span>
                              <span className="text-[#38BDF8]">
                                {partnerName}: {fmt(d.partner)}/5
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {analysis && (
                      <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#9B9BB0]">
                        <span>
                          {t('reviewsStrongestMatch')}:{' '}
                          <strong className="text-[#3DD68C]">{analysis.closest.label}</strong>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {t('reviewsBiggestGap')}:{' '}
                          <strong className="text-[#F5B84B]">{analysis.widest.label}</strong>
                        </span>
                      </div>
                    )}

                    {/* Side-by-Side Written Reviews */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="p-4 rounded-2xl bg-[#181822] border border-white/[0.07]">
                        <h4 className="text-xs font-bold text-[#FF8CA2] mb-2">{myName}</h4>
                        <p className="text-xs sm:text-sm text-[#F2F2F7] leading-relaxed whitespace-pre-wrap">
                          {selectedEntry.myReview?.reviewText}
                        </p>
                      </div>
                      <div className="p-4 rounded-2xl bg-[#181822] border border-white/[0.07]">
                        <h4 className="text-xs font-bold text-[#38BDF8] mb-2">{partnerName}</h4>
                        <p className="text-xs sm:text-sm text-[#F2F2F7] leading-relaxed whitespace-pre-wrap">
                          {selectedEntry.partnerReview?.reviewText}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
