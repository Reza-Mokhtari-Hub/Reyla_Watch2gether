import React, { useState, useEffect } from 'react';
import { Search, Film, Tv, Star, X, Loader2, Sparkles, AlertTriangle, Check } from 'lucide-react';
import { useI18n, toPersianDigits } from '../../../i18n';
import {
  searchTmdb,
  fetchTmdbTvDetails,
  fetchTmdbSeasonEpisodes,
  type TmdbSearchResult,
  type TmdbSeasonEpisode,
} from '../../../net/phase5Api';

export interface TmdbPickSelection {
  title: string;
  year: string;
  overview: string;
  posterUrl: string | null;
  mediaType: 'movie' | 'tv';
  tmdbId: number;
  season?: number;
  episode?: number;
  durationSec?: number;
}

interface TmdbSearchModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (selection: TmdbPickSelection) => void;
  initialQuery?: string;
}

export function TmdbSearchModal({ open, onClose, onSelect, initialQuery = '' }: TmdbSearchModalProps) {
  const { t, lang, persianDigits } = useI18n();
  const [query, setQuery] = useState(initialQuery);
  const [mediaFilter, setMediaFilter] = useState<'multi' | 'movie' | 'tv'>('multi');
  const [searchLang, setSearchLang] = useState<'fa-IR' | 'en-US'>(lang === 'fa' ? 'fa-IR' : 'en-US');
  const [results, setResults] = useState<TmdbSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [cachedHit, setCachedHit] = useState(false);

  // TV Season/Episode drill-down
  const [selectedTv, setSelectedTv] = useState<TmdbSearchResult | null>(null);
  const [tvSeasons, setTvSeasons] = useState<Array<{ seasonNumber: number; name: string; episodeCount: number }>>([]);
  const [activeSeason, setActiveSeason] = useState<number>(1);
  const [episodes, setEpisodes] = useState<TmdbSeasonEpisode[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);

  useEffect(() => {
    if (open && initialQuery && !query) {
      setQuery(initialQuery);
    }
  }, [open, initialQuery]);

  if (!open) return null;

  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = query.trim();
    if (!q) return;
    setLoading(true);
    setFallbackNotice(null);
    setSelectedTv(null);
    try {
      const res = await searchTmdb(q, { type: mediaFilter, language: searchLang });
      if (res.manualRequired) {
        setResults([]);
        setFallbackNotice(t('tmdbNotConfiguredFallback'));
        return;
      }
      setResults(res.results || []);
      setCachedHit(Boolean(res.cached));
      if ((res.results || []).length === 0) {
        setFallbackNotice(t('tmdbNoResults'));
      }
    } catch {
      setFallbackNotice(t('tmdbFetchErrorFallback'));
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  const openTvDetails = async (item: TmdbSearchResult) => {
    setSelectedTv(item);
    setLoadingEpisodes(true);
    try {
      const details = await fetchTmdbTvDetails(item.tmdbId, searchLang);
      const seasonsList = Array.isArray(details?.details?.seasons) ? details.details.seasons : [];
      setTvSeasons(seasonsList);
      const firstSeason = seasonsList[0]?.seasonNumber ?? 1;
      setActiveSeason(firstSeason);
      const epRes = await fetchTmdbSeasonEpisodes(item.tmdbId, firstSeason, searchLang);
      setEpisodes(epRes.episodes || []);
    } catch {
      setTvSeasons([]);
      setEpisodes([]);
    } finally {
      setLoadingEpisodes(false);
    }
  };

  const switchSeason = async (seasonNum: number) => {
    if (!selectedTv) return;
    setActiveSeason(seasonNum);
    setLoadingEpisodes(true);
    try {
      const epRes = await fetchTmdbSeasonEpisodes(selectedTv.tmdbId, seasonNum, searchLang);
      setEpisodes(epRes.episodes || []);
    } catch {
      setEpisodes([]);
    } finally {
      setLoadingEpisodes(false);
    }
  };

  const pickItem = (item: TmdbSearchResult, ep?: TmdbSeasonEpisode) => {
    const title = ep
      ? `${item.title} — S${String(ep.seasonNumber).padStart(2, '0')}E${String(ep.episodeNumber).padStart(2, '0')} ${ep.title}`
      : item.year
      ? `${item.title} (${item.year})`
      : item.title;

    onSelect({
      title,
      year: item.year,
      overview: (ep?.overview || item.overview || '').slice(0, 350),
      posterUrl: item.posterUrl,
      mediaType: item.mediaType,
      tmdbId: item.tmdbId,
      season: ep?.seasonNumber,
      episode: ep?.episodeNumber,
      durationSec: ep?.runtimeMinutes ? ep.runtimeMinutes * 60 : undefined,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
      <div className="w-full max-w-2xl max-h-[88dvh] flex flex-col rounded-3xl bg-[#13131A] border border-white/10 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#01B4E4]/15 text-[#01B4E4] flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">{t('tmdbSearchTitle')}</h3>
              <p className="text-[11px] text-[#9B9BB0]">{t('tmdbSearchSubtitle')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-[#9B9BB0] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search Controls */}
        <form onSubmit={runSearch} className="p-4 border-b border-white/5 space-y-3 bg-[#0E0E15]">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#9B9BB0] absolute top-1/2 -translate-y-1/2 start-3.5" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('tmdbSearchPlaceholder')}
                className="w-full min-h-[44px] ps-10 pe-3 rounded-xl bg-black/40 border border-white/10 text-xs text-white focus:border-[#01B4E4] focus:outline-none"
                autoFocus
              />
            </div>
            <button
              type="submit"
              disabled={loading || !query.trim()}
              className="min-h-[44px] px-4 rounded-xl bg-[#01B4E4] hover:bg-[#01B4E4]/90 text-[#0A0A0F] font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              <span>{t('tmdbSearchButton')}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5">
              {(['multi', 'movie', 'tv'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setMediaFilter(k)}
                  className={`px-3 py-1.5 rounded-lg border transition-colors cursor-pointer ${
                    mediaFilter === k
                      ? 'bg-[#01B4E4]/20 border-[#01B4E4]/50 text-[#01B4E4] font-bold'
                      : 'bg-white/5 border-white/10 text-[#9B9BB0] hover:text-white'
                  }`}
                >
                  {k === 'multi' ? t('tmdbFilterAll') : k === 'movie' ? t('tmdbFilterMovie') : t('tmdbFilterTv')}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSearchLang('fa-IR')}
                className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                  searchLang === 'fa-IR'
                    ? 'bg-[#FF5C7A]/20 border-[#FF5C7A]/40 text-white font-bold'
                    : 'bg-white/5 border-white/10 text-[#9B9BB0]'
                }`}
              >
                فارسی
              </button>
              <button
                type="button"
                onClick={() => setSearchLang('en-US')}
                className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                  searchLang === 'en-US'
                    ? 'bg-[#FF5C7A]/20 border-[#FF5C7A]/40 text-white font-bold'
                    : 'bg-white/5 border-white/10 text-[#9B9BB0]'
                }`}
              >
                English
              </button>
              {cachedHit && (
                <span className="px-2 py-0.5 rounded bg-white/5 text-[#4ADE80] text-[10px]">Cached</span>
              )}
            </div>
          </div>
        </form>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {fallbackNotice && (
            <div className="p-3.5 rounded-2xl bg-[#F5B84B]/10 border border-[#F5B84B]/30 text-[#F5B84B] text-xs flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{fallbackNotice}</span>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg bg-[#F5B84B]/20 text-white text-[11px] font-bold shrink-0 cursor-pointer"
              >
                {t('tmdbManualContinue')}
              </button>
            </div>
          )}

          {selectedTv ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedTv(null)}
                  className="text-xs text-[#01B4E4] hover:underline cursor-pointer"
                >
                  ← {t('tmdbBackToResults')}
                </button>
                <button
                  type="button"
                  onClick={() => pickItem(selectedTv)}
                  className="px-3 py-1.5 rounded-xl bg-[#FF5C7A] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{t('tmdbUseSeriesTitle')}</span>
                </button>
              </div>

              <div className="flex gap-3 p-3 rounded-2xl bg-white/[0.03] border border-white/5">
                {selectedTv.posterUrl && (
                  <img
                    src={selectedTv.posterUrl}
                    alt={selectedTv.title}
                    loading="lazy"
                    className="w-16 h-24 rounded-xl object-cover shrink-0 bg-black/40"
                  />
                )}
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-white">{selectedTv.title}</h4>
                  <p className="text-[11px] text-[#9B9BB0] mt-1 line-clamp-3">{selectedTv.overview}</p>
                </div>
              </div>

              {tvSeasons.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {tvSeasons.map((s) => (
                    <button
                      key={s.seasonNumber}
                      type="button"
                      onClick={() => switchSeason(s.seasonNumber)}
                      className={`px-3 py-1.5 rounded-xl text-xs whitespace-nowrap border cursor-pointer ${
                        activeSeason === s.seasonNumber
                          ? 'bg-[#01B4E4] text-[#0A0A0F] border-[#01B4E4] font-bold'
                          : 'bg-white/5 border-white/10 text-[#9B9BB0] hover:text-white'
                      }`}
                    >
                      {t('season')} {lang === 'fa' && persianDigits ? toPersianDigits(s.seasonNumber) : s.seasonNumber}
                    </button>
                  ))}
                </div>
              )}

              {loadingEpisodes ? (
                <div className="py-8 flex justify-center">
                  <Loader2 className="w-5 h-5 text-[#01B4E4] animate-spin" />
                </div>
              ) : (
                <div className="space-y-2">
                  {episodes.map((ep) => (
                    <button
                      key={`${ep.seasonNumber}-${ep.episodeNumber}`}
                      type="button"
                      onClick={() => pickItem(selectedTv, ep)}
                      className="w-full p-3 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/5 text-start flex items-center justify-between gap-3 cursor-pointer transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white">
                          <span className="font-timecode text-[#01B4E4] me-2">
                            E{String(ep.episodeNumber).padStart(2, '0')}
                          </span>
                          {ep.title}
                        </div>
                        {ep.overview && (
                          <p className="text-[11px] text-[#9B9BB0] line-clamp-1 mt-0.5">{ep.overview}</p>
                        )}
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-[#FF5C7A]/20 text-[#FF5C7A] text-[10px] font-bold shrink-0">
                        {t('tmdbSelectBtn')}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {results.map((item) => (
                <div
                  key={`${item.mediaType}-${item.tmdbId}`}
                  className="p-3 rounded-2xl bg-white/[0.03] border border-white/10 flex gap-3 hover:border-[#01B4E4]/40 transition-colors"
                >
                  {item.posterUrl ? (
                    <img
                      src={item.posterUrl}
                      alt={item.title}
                      loading="lazy"
                      className="w-16 h-24 rounded-xl object-cover shrink-0 bg-black/40"
                    />
                  ) : (
                    <div className="w-16 h-24 rounded-xl bg-black/40 border border-white/5 flex items-center justify-center text-[#9B9BB0] shrink-0">
                      {item.mediaType === 'tv' ? <Tv className="w-6 h-6" /> : <Film className="w-6 h-6" />}
                    </div>
                  )}

                  <div className="flex-1 min-w-0 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center gap-1.5 text-[10px] text-[#9B9BB0]">
                        <span className="px-1.5 py-0.5 rounded bg-white/5 text-[#01B4E4] uppercase font-bold">
                          {item.mediaType === 'tv' ? 'TV' : 'Movie'}
                        </span>
                        {item.year && <span className="font-timecode">{item.year}</span>}
                        {item.rating !== null && (
                          <span className="flex items-center gap-0.5 text-[#F5B84B] ms-auto">
                            <Star className="w-3 h-3 fill-[#F5B84B]" />
                            {item.rating}
                          </span>
                        )}
                      </div>
                      <h4 className="text-xs font-bold text-white mt-1 line-clamp-1">{item.title}</h4>
                      {item.overview && (
                        <p className="text-[10px] text-[#9B9BB0] line-clamp-2 mt-1 leading-relaxed">
                          {item.overview}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 mt-2">
                      <button
                        type="button"
                        onClick={() => pickItem(item)}
                        className="flex-1 py-1.5 rounded-lg bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white text-[11px] font-bold cursor-pointer"
                      >
                        {t('tmdbSelectBtn')}
                      </button>
                      {item.mediaType === 'tv' && (
                        <button
                          type="button"
                          onClick={() => openTvDetails(item)}
                          className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[#01B4E4] text-[11px] font-medium cursor-pointer"
                        >
                          {t('tmdbEpisodesBtn')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Required TMDB Attribution Footer */}
        <div className="px-5 py-3 border-t border-white/10 bg-[#0A0A0F] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <svg width="56" height="14" viewBox="0 0 185 24" aria-label="TMDB Logo" className="shrink-0">
              <defs>
                <linearGradient id="tmdbGradModal" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#90CEA1" />
                  <stop offset="100%" stopColor="#01B4E4" />
                </linearGradient>
              </defs>
              <rect x="0" y="2" width="185" height="20" rx="10" fill="url(#tmdbGradModal)" fillOpacity="0.18" />
              <text x="12" y="16" fill="#01B4E4" fontSize="13" fontWeight="800" fontFamily="sans-serif">
                TMDB
              </text>
              <rect x="64" y="7" width="108" height="10" rx="5" fill="url(#tmdbGradModal)" />
            </svg>
            <span className="text-[10px] text-[#9B9BB0]">
              This product uses the TMDB API but is not endorsed or certified by TMDB.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
