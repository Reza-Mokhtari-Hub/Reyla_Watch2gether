import { useCallback, useEffect, useState } from 'react';
import {
  ApiHttpError,
  createMomentApi,
  deleteMomentApi,
  fetchMomentsList,
  fetchMomentsPlaybackContext,
  updateMomentApi,
  type MomentItem,
  type PlaybackContextPrefill,
} from '../../net/phase3Api';
import { useAppStore } from '../../store';
import { useI18n } from '../../i18n';

export function useMoments() {
  const { t } = useI18n();
  const { setToastError } = useAppStore();

  const [items, setItems] = useState<MomentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [mediaOptions, setMediaOptions] = useState<Array<{ title: string; count: number }>>([]);
  const [stats, setStats] = useState({ total: 0, mine: 0, partner: 0 });

  const [q, setQ] = useState('');
  const [titleFilter, setTitleFilter] = useState('');
  const [createdBy, setCreatedBy] = useState<'all' | '1' | '2'>('all');
  const [sort, setSort] = useState<'newest' | 'oldest' | 'timecode'>('newest');

  const loadList = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const res = await fetchMomentsList({
          q,
          title: titleFilter,
          createdBy,
          sort,
          limit: 24,
          signal,
        });
        setItems(res.items);
        setHasMore(res.hasMore);
        setNextCursor(res.nextCursor);
        setMediaOptions(res.mediaOptions);
        setStats(res.stats);
      } catch (err: any) {
        if (err?.name !== 'AbortError' && err instanceof ApiHttpError && err.status === 429) {
          setToastError(t('loungeRateLimitError'));
        }
      } finally {
        setLoading(false);
      }
    },
    [q, titleFilter, createdBy, sort, setToastError, t]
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
      const res = await fetchMomentsList({
        q,
        title: titleFilter,
        createdBy,
        sort,
        cursor: nextCursor,
        limit: 24,
      });
      setItems((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...res.items.filter((m) => !seen.has(m.id))];
      });
      setHasMore(res.hasMore);
      setNextCursor(res.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, q, titleFilter, createdBy, sort]);

  const createMoment = useCallback(
    async (input: {
      title: string;
      itemId?: string | null;
      timecodeSec: number;
      note: string;
      moodEmoji: string;
    }) => {
      try {
        const created = await createMomentApi(input);
        await loadList();
        return created;
      } catch (err: any) {
        if (err instanceof ApiHttpError && err.status === 429) {
          setToastError(t('loungeRateLimitError'));
        }
        throw err;
      }
    },
    [loadList, setToastError, t]
  );

  const updateMoment = useCallback(
    async (
      id: string,
      input: { title?: string; timecodeSec?: number; note?: string; moodEmoji?: string }
    ) => {
      const updated = await updateMomentApi(id, input);
      setItems((prev) => prev.map((m) => (m.id === id ? updated : m)));
      return updated;
    },
    []
  );

  const deleteMoment = useCallback(
    async (id: string) => {
      await deleteMomentApi(id);
      await loadList();
    },
    [loadList]
  );

  const getPlaybackPrefill = useCallback(async (): Promise<PlaybackContextPrefill> => {
    try {
      return await fetchMomentsPlaybackContext();
    } catch {
      return { active: false };
    }
  }, []);

  return {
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
  };
}
