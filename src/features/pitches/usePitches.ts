import { useCallback, useEffect, useState } from 'react';
import {
  ApiHttpError,
  createPitchApi,
  fetchPitchesList,
  respondToPitchApi,
  voteOnPitchApi,
  type PitchItem,
  type PitchStatus,
} from '../../net/phase3Api';
import { fetchLibraryMeta } from '../../net/librarySync';
import { useAppStore } from '../../store';
import { useI18n } from '../../i18n';

export function usePitches() {
  const { t } = useI18n();
  const { bumpLibraryRevision, setPlaylistsMeta, setToastError } = useAppStore();

  const [items, setItems] = useState<PitchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [counts, setCounts] = useState({
    pending: 0,
    accepted: 0,
    snoozed: 0,
    declined: 0,
    matches: 0,
  });

  const [statusFilter, setStatusFilter] = useState<'all' | PitchStatus>('all');
  const [proposedBy, setProposedBy] = useState<'all' | '1' | '2'>('all');
  const [matchesOnly, setMatchesOnly] = useState(false);
  const [q, setQ] = useState('');
  const [celebratedMatch, setCelebratedMatch] = useState<PitchItem | null>(null);

  const loadList = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const res = await fetchPitchesList({
          status: statusFilter,
          proposedBy,
          matchesOnly,
          q,
          limit: 40,
          signal,
        });
        setItems(res.items);
        setHasMore(res.hasMore);
        setNextCursor(res.nextCursor);
        setCounts(res.counts);
      } catch (err: any) {
        if (err?.name !== 'AbortError' && err instanceof ApiHttpError && err.status === 429) {
          setToastError(t('loungeRateLimitError'));
        }
      } finally {
        setLoading(false);
      }
    },
    [statusFilter, proposedBy, matchesOnly, q, setToastError, t]
  );

  useEffect(() => {
    const controller = new AbortController();
    const delay = q.trim() ? 220 : 0;
    const timer = setTimeout(() => {
      void loadList(controller.signal);
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, loadList]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchPitchesList({
        status: statusFilter,
        proposedBy,
        matchesOnly,
        q,
        cursor: nextCursor,
        limit: 40,
      });
      setItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...res.items.filter((p) => !seen.has(p.id))];
      });
      setHasMore(res.hasMore);
      setNextCursor(res.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, statusFilter, proposedBy, matchesOnly, q]);

  const createPitch = useCallback(
    async (input: {
      title: string;
      url?: string;
      kind?: 'url' | 'youtube' | 'file' | 'series';
      posterUrl?: string;
      note?: string;
    }) => {
      const created = await createPitchApi(input);
      await loadList();
      return created;
    },
    [loadList]
  );

  const respondToPitch = useCallback(
    async (id: string, input: { status?: PitchStatus; addToPlaylistId?: string }) => {
      const res = await respondToPitchApi(id, input);
      await loadList();
      if (res.addedItem) {
        bumpLibraryRevision();
        fetchLibraryMeta()
          .then((meta) => {
            if (meta) setPlaylistsMeta(meta);
          })
          .catch(() => {});
      }
      return res;
    },
    [loadList, bumpLibraryRevision, setPlaylistsMeta]
  );

  const voteOnPitch = useCallback(
    async (id: string, vote: 1 | -1) => {
      try {
        const res = await voteOnPitchApi(id, vote);
        setItems((prev) => prev.map((p) => (p.id === id ? res.pitch : p)));
        if (res.matched) {
          setCelebratedMatch(res.pitch);
        }
        await loadList();
        return res;
      } catch (err: any) {
        if (err instanceof ApiHttpError && err.status === 429) {
          setToastError(t('loungeRateLimitError'));
        }
        throw err;
      }
    },
    [loadList, setToastError, t]
  );

  return {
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
  };
}
