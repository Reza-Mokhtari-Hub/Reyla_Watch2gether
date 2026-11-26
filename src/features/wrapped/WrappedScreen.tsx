import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Film,
  Flame,
  Heart,
  Sparkles,
  Star,
  Tv,
} from 'lucide-react';
import {
  GREGORIAN_MONTH_NAMES_EN,
  GREGORIAN_MONTH_NAMES_FA,
  JALALI_MONTH_NAMES_FA,
} from '../../../shared/calendarMath';
import { toPersianDigits, useI18n } from '../../i18n';
import { useAppStore } from '../../store';
import { useWrapped } from './useWrapped';

export const WrappedScreen: React.FC = () => {
  const { t, lang, calendar, persianDigits } = useI18n();
  const { setScreen } = useAppStore();
  const fmt = (n: number | string) => (lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n));

  const wr = useWrapped(calendar);
  const data = wr.data;
  const [hiddenPosters, setHiddenPosters] = useState<Record<string, boolean>>({});

  const totalSlides = 5;

  const nextSlide = () => wr.setActiveSlide((s) => Math.min(totalSlides - 1, s + 1));
  const prevSlide = () => wr.setActiveSlide((s) => Math.max(0, s - 1));

  // Keyboard navigation between Wrapped story slides
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        if (lang === 'fa') prevSlide();
        else nextSlide();
      } else if (e.key === 'ArrowLeft') {
        if (lang === 'fa') nextSlide();
        else prevSlide();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lang]);

  const monthNames =
    calendar === 'jalali'
      ? JALALI_MONTH_NAMES_FA
      : lang === 'fa'
      ? GREGORIAN_MONTH_NAMES_FA
      : GREGORIAN_MONTH_NAMES_EN;

  const getMonthLabel = (m: number) => monthNames[m - 1] || String(m);

  const visiblePosters = (data?.stats.posters || []).filter((p) => !hiddenPosters[p.posterUrl]);

  return (
    <div className="flex-1 w-full max-w-5xl mx-auto px-4 py-4 sm:p-8 flex flex-col gap-5 text-[#F2F2F7]">
      {/* Header + Year Switcher */}
      <header className="p-5 sm:p-6 rounded-3xl bg-gradient-to-br from-[#231426] via-[#13131A] to-[#0E1929] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-[#F5B84B]/15 border border-[#F5B84B]/30 text-[#F5B84B] flex items-center justify-center shrink-0">
            <Award className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg sm:text-2xl font-bold text-[#F2F2F7]">{t('wrappedTitle')}</h1>
            <p className="text-xs sm:text-sm text-[#9B9BB0] mt-1">
              {t('wrappedSubtitle')} {data ? fmt(data.year) : ''}
            </p>
          </div>
        </div>

        {data && data.availableYears.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 bg-white/[0.04] p-1 rounded-2xl border border-white/[0.08]">
            {data.availableYears.map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => {
                  wr.setSelectedYear(y);
                  wr.setActiveSlide(0);
                }}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold tabular-nums transition-colors cursor-pointer ${
                  data.year === y
                    ? 'bg-[#F5B84B] text-[#0A0A0F]'
                    : 'text-[#9B9BB0] hover:text-white'
                }`}
              >
                {fmt(y)}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Honest Data Completeness Notice */}
      {data && !data.completeness.isEmpty && data.completeness.isIncomplete && (
        <div className="p-4 rounded-2xl bg-[#1A1621] border border-[#F5B84B]/25 flex items-start gap-3 text-xs text-[#E8DEFA]">
          <AlertTriangle className="w-4 h-4 text-[#F5B84B] shrink-0 mt-0.5" />
          <p className="leading-relaxed">{t('wrappedIncompleteNotice')}</p>
        </div>
      )}

      {wr.loading ? (
        <div className="h-[380px] rounded-3xl bg-[#13131A] border border-white/[0.08] animate-pulse" />
      ) : !data || data.completeness.isEmpty ? (
        <div className="p-10 rounded-3xl bg-[#13131A] border border-white/[0.08] flex flex-col items-center text-center gap-3">
          <Film className="w-9 h-9 text-[#9B9BB0]/40" />
          <p className="text-sm text-[#9B9BB0] max-w-md">{t('wrappedNoDataYear')}</p>
          <button
            type="button"
            onClick={() => setScreen('room')}
            className="min-h-[44px] px-5 rounded-xl bg-[#FF5C7A] text-white text-xs font-bold cursor-pointer"
          >
            {t('navRoom')}
          </button>
        </div>
      ) : (
        /* Interactive Wrapped Story Deck */
        <div className="rounded-3xl bg-[#13131A] border border-white/10 p-5 sm:p-7 flex flex-col gap-6 shadow-2xl">
          {/* Progress Segment Bars */}
          <div className="grid grid-cols-5 gap-2">
            {Array.from({ length: totalSlides }, (_, idx) => (
              <button
                key={idx}
                type="button"
                aria-label={`Slide ${idx + 1}`}
                onClick={() => wr.setActiveSlide(idx)}
                className="py-2 cursor-pointer group"
              >
                <div
                  className={`h-1.5 rounded-full transition-all ${
                    idx === wr.activeSlide
                      ? 'bg-[#FF5C7A]'
                      : idx < wr.activeSlide
                      ? 'bg-[#F5B84B]/80'
                      : 'bg-white/15 group-hover:bg-white/30'
                  }`}
                />
              </button>
            ))}
          </div>

          {/* Slide Canvas */}
          <div className="min-h-[300px] flex flex-col justify-between gap-6">
            {/* SLIDE 0: Year Overview */}
            {wr.activeSlide === 0 && (
              <div className="flex flex-col gap-5">
                <div>
                  <span className="text-xs font-bold text-[#FF5C7A]">
                    {t('wrappedSlideIntro')} {fmt(data.year)}
                  </span>
                  <h2 className="text-xl sm:text-3xl font-extrabold text-white mt-1 tabular-nums">
                    {fmt(data.stats.sessionsCount)}{' '}
                    {lang === 'fa' ? 'نشست تماشای دونفره' : 'shared watch sessions'}
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 tabular-nums">
                  <div className="p-5 rounded-2xl bg-gradient-to-br from-[#FF5C7A]/15 to-transparent border border-[#FF5C7A]/25">
                    <Film className="w-5 h-5 text-[#FF5C7A] mb-2" />
                    <span className="text-xs text-[#9B9BB0] block">
                      {lang === 'fa' ? 'فیلم‌های یکتای تماشاشده' : 'Unique Movies'}
                    </span>
                    <strong className="text-2xl font-extrabold text-white mt-1 block">
                      {fmt(data.stats.uniqueMoviesCount)}
                    </strong>
                  </div>

                  <div className="p-5 rounded-2xl bg-gradient-to-br from-[#38BDF8]/15 to-transparent border border-[#38BDF8]/25">
                    <Tv className="w-5 h-5 text-[#38BDF8] mb-2" />
                    <span className="text-xs text-[#9B9BB0] block">
                      {lang === 'fa' ? 'قسمت‌های سریال' : 'Series Episodes'}
                    </span>
                    <strong className="text-2xl font-extrabold text-white mt-1 block">
                      {fmt(data.stats.seriesEpisodesCount)}
                    </strong>
                  </div>

                  <div className="p-5 rounded-2xl bg-gradient-to-br from-[#3DD68C]/15 to-transparent border border-[#3DD68C]/25">
                    <Sparkles className="w-5 h-5 text-[#3DD68C] mb-2" />
                    <span className="text-xs text-[#9B9BB0] block">
                      {lang === 'fa' ? 'تماشای کامل تا پایان' : 'Completed Watches'}
                    </span>
                    <strong className="text-2xl font-extrabold text-white mt-1 block">
                      {fmt(data.stats.completedSessionsCount)}
                    </strong>
                  </div>
                </div>
              </div>
            )}

            {/* SLIDE 1: Hours & Busiest Month */}
            {wr.activeSlide === 1 && (
              <div className="flex flex-col gap-5">
                <div>
                  <span className="text-xs font-bold text-[#38BDF8]">{t('wrappedSlideHours')}</span>
                  <h2 className="text-xl sm:text-3xl font-extrabold text-white mt-1 tabular-nums">
                    {fmt(data.stats.totalHours)} {lang === 'fa' ? 'ساعت کنار هم' : 'hours together'}
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 tabular-nums">
                  <div className="p-5 rounded-2xl bg-[#181823] border border-white/[0.07] flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-[#38BDF8]/15 text-[#38BDF8] flex items-center justify-center shrink-0">
                      <Clock className="w-6 h-6" />
                    </div>
                    <div>
                      <span className="text-xs text-[#9B9BB0] block">
                        {lang === 'fa' ? 'دقیقه ثبت‌شده واقعی' : 'Recorded Watch Minutes'}
                      </span>
                      <strong className="text-xl font-bold text-white">
                        {fmt(Math.round(data.stats.totalWatchedSec / 60))}{' '}
                        {lang === 'fa' ? 'دقیقه' : 'min'}
                      </strong>
                    </div>
                  </div>

                  <div className="p-5 rounded-2xl bg-[#181823] border border-white/[0.07] flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-[#F5B84B]/15 text-[#F5B84B] flex items-center justify-center shrink-0">
                      <Calendar className="w-6 h-6" />
                    </div>
                    <div>
                      <span className="text-xs text-[#9B9BB0] block">
                        {lang === 'fa' ? 'پرتماشاترین ماه' : 'Busiest Month'}
                      </span>
                      <strong className="text-xl font-bold text-white">
                        {data.stats.busiestMonth
                          ? `${getMonthLabel(data.stats.busiestMonth.month)} (${fmt(
                              data.stats.busiestMonth.sessionsCount
                            )} بار)`
                          : '—'}
                      </strong>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* SLIDE 2: Highest Rated & Shared Avg */}
            {wr.activeSlide === 2 && (
              <div className="flex flex-col gap-5">
                <div>
                  <span className="text-xs font-bold text-[#F5B84B]">{t('wrappedSlideTopFilm')}</span>
                  <h2 className="text-xl sm:text-3xl font-extrabold text-white mt-1">
                    {data.stats.topRatedMovie
                      ? data.stats.topRatedMovie.title
                      : lang === 'fa'
                      ? 'هنوز امتیازی ثبت نشده'
                      : 'No ratings recorded yet'}
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 tabular-nums">
                  <div className="p-5 rounded-2xl bg-gradient-to-br from-[#F5B84B]/15 to-transparent border border-[#F5B84B]/25">
                    <div className="flex items-center gap-2 text-xs text-[#F5B84B] font-bold mb-2">
                      <Star className="w-4 h-4 fill-[#F5B84B]" />
                      <span>{lang === 'fa' ? 'بالاترین امتیاز مشترک' : 'Top Shared Score'}</span>
                    </div>
                    <strong className="text-3xl font-extrabold text-white">
                      {data.stats.topRatedMovie
                        ? `${fmt(data.stats.topRatedMovie.avgRating)} / ${fmt(5)}`
                        : '—'}
                    </strong>
                    {data.stats.topRatedMovie && (
                      <p className="text-[11px] text-[#9B9BB0] mt-1">
                        بر اساس {fmt(data.stats.topRatedMovie.ratingsCount)} امتیاز واقعی (بلیت + نقدهای بازشده)
                      </p>
                    )}
                  </div>

                  <div className="p-5 rounded-2xl bg-[#181823] border border-white/[0.07]">
                    <span className="text-xs text-[#9B9BB0] block mb-2">
                      {lang === 'fa' ? 'میانگین کل امتیازهای سال' : 'Overall Year Average'}
                    </span>
                    <strong className="text-3xl font-extrabold text-[#3DD68C]">
                      {data.stats.sharedAvgRating !== null
                        ? `${fmt(data.stats.sharedAvgRating)} / ${fmt(5)}`
                        : '—'}
                    </strong>
                    <p className="text-[11px] text-[#9B9BB0] mt-1">
                      در {fmt(data.stats.ratedItemsCount)} اثر امتیازدهی‌شده
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* SLIDE 3: Real Monthly Bar Chart */}
            {wr.activeSlide === 3 && (
              <div className="flex flex-col gap-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-[#3DD68C]">{t('wrappedSlideRhythm')}</span>
                    <h2 className="text-lg sm:text-2xl font-extrabold text-white mt-1">
                      {lang === 'fa' ? 'توزیع واقعی تماشا در ۱۲ ماه سال' : 'Monthly Watch Distribution'}
                    </h2>
                  </div>
                  <BarChart3 className="w-6 h-6 text-[#3DD68C]" />
                </div>

                {(() => {
                  const maxSessions = Math.max(
                    1,
                    ...data.stats.monthlyBreakdown.map((b) => b.sessionsCount)
                  );
                  return (
                    <div className="p-4 sm:p-5 rounded-2xl bg-[#0E0E15] border border-white/[0.06] flex flex-col gap-3">
                      <div className="grid grid-cols-12 gap-1.5 sm:gap-2 items-end h-44 pt-4">
                        {data.stats.monthlyBreakdown.map((b) => {
                          const pct =
                            b.sessionsCount > 0
                              ? Math.max(12, Math.round((b.sessionsCount / maxSessions) * 100))
                              : 4;
                          const isPeak = data.stats.busiestMonth?.month === b.month;
                          return (
                            <div
                              key={b.month}
                              className="h-full flex flex-col items-center justify-end gap-1.5"
                              title={`${getMonthLabel(b.month)}: ${b.sessionsCount}`}
                            >
                              <span className="text-[10px] font-bold text-[#D1D1E0] tabular-nums">
                                {b.sessionsCount > 0 ? fmt(b.sessionsCount) : ''}
                              </span>
                              <div className="w-full flex-1 flex items-end justify-center">
                                <div
                                  className={`w-full max-w-[26px] rounded-t-lg transition-all ${
                                    isPeak
                                      ? 'bg-gradient-to-t from-[#FF5C7A] to-[#F5B84B]'
                                      : b.sessionsCount > 0
                                      ? 'bg-[#38BDF8]/80'
                                      : 'bg-white/10'
                                  }`}
                                  style={{ height: `${pct}%` }}
                                />
                              </div>
                              <span className="text-[9px] sm:text-[10px] text-[#9B9BB0] truncate max-w-full">
                                {getMonthLabel(b.month).slice(0, 4)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* SLIDE 4: Couple Highlights & Real Posters */}
            {wr.activeSlide === 4 && (
              <div className="flex flex-col gap-5">
                <div>
                  <span className="text-xs font-bold text-[#FF5C7A]">{t('wrappedSlideMoments')}</span>
                  <h2 className="text-lg sm:text-2xl font-extrabold text-white mt-1">
                    {lang === 'fa' ? 'خاطره‌ها، توافق‌ها و برنامه‌های ما' : 'Our Couple Highlights'}
                  </h2>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                  <div className="p-4 rounded-2xl bg-[#181823] border border-white/[0.07]">
                    <Sparkles className="w-4 h-4 text-[#F5B84B] mb-1.5" />
                    <span className="text-[11px] text-[#9B9BB0] block">لحظه‌های ثبت‌شده</span>
                    <strong className="text-xl font-bold text-white">{fmt(data.stats.momentsCount)}</strong>
                  </div>
                  <div className="p-4 rounded-2xl bg-[#181823] border border-white/[0.07]">
                    <Flame className="w-4 h-4 text-[#FF5C7A] mb-1.5" />
                    <span className="text-[11px] text-[#9B9BB0] block">توافق Movie Match</span>
                    <strong className="text-xl font-bold text-white">{fmt(data.stats.matchesCount)}</strong>
                  </div>
                  <div className="p-4 rounded-2xl bg-[#181823] border border-white/[0.07]">
                    <Heart className="w-4 h-4 text-[#FF5C7A] fill-[#FF5C7A] mb-1.5" />
                    <span className="text-[11px] text-[#9B9BB0] block">علاقه‌مندی مشترک</span>
                    <strong className="text-xl font-bold text-white">
                      {fmt(data.stats.mutualFavoritesCount)}
                    </strong>
                  </div>
                  <div className="p-4 rounded-2xl bg-[#181823] border border-white/[0.07]">
                    <Calendar className="w-4 h-4 text-[#3DD68C] mb-1.5" />
                    <span className="text-[11px] text-[#9B9BB0] block">قرارهای قطعی‌شده</span>
                    <strong className="text-xl font-bold text-white">
                      {fmt(data.stats.agreedPlansCount)} / {fmt(data.stats.plansCount)}
                    </strong>
                  </div>
                </div>

                {visiblePosters.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-bold text-[#9B9BB0]">
                      {lang === 'fa' ? 'پوسترهای واقعی ثبت‌شده' : 'Saved Posters'}
                    </span>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                      {visiblePosters.map((p) => (
                        <div
                          key={p.posterUrl}
                          className="aspect-[2/3] rounded-xl overflow-hidden bg-[#0E0E15] border border-white/10 relative"
                        >
                          <img
                            src={p.posterUrl}
                            alt={p.title}
                            onError={() =>
                              setHiddenPosters((prev) => ({ ...prev, [p.posterUrl]: true }))
                            }
                            className="w-full h-full object-cover"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Slide Navigation Controls */}
          <div className="flex items-center justify-between pt-4 border-t border-white/[0.08]">
            <button
              type="button"
              disabled={wr.activeSlide === 0}
              onClick={prevSlide}
              className="min-h-[44px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/10 text-xs font-bold text-[#F2F2F7] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              {lang === 'fa' ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
              {t('wrappedPrev')}
            </button>

            <span className="text-xs font-bold text-[#9B9BB0] tabular-nums">
              {fmt(wr.activeSlide + 1)} / {fmt(totalSlides)}
            </span>

            <button
              type="button"
              disabled={wr.activeSlide === totalSlides - 1}
              onClick={nextSlide}
              className="min-h-[44px] px-4 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              {t('wrappedNext')}
              {lang === 'fa' ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
