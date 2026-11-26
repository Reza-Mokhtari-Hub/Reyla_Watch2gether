import { useCallback, useEffect, useState } from 'react';
import { useAppStore } from '../../../store';
import { socketService } from '../../../net/socket';
import {
  fetchLibraryQuery,
  type FavoritesCounts,
  type LibraryItemWithMeta,
} from '../../../net/librarySync';

export type FavoritesCategory = 'all' | 'mine' | 'partner' | 'both';

export interface FavoriteClassification {
  isMine: boolean;
  isPartner: boolean;
  isBoth: boolean;
  isAny: boolean;
}

export function classifyFavoriteStatus(
  item: { heart1: boolean; heart2: boolean },
  viewerProfileId: 1 | 2
): FavoriteClassification {
  const isMine = viewerProfileId === 1 ? Boolean(item.heart1) : Boolean(item.heart2);
  const isPartner = viewerProfileId === 1 ? Boolean(item.heart2) : Boolean(item.heart1);
  return {
    isMine,
    isPartner,
    isBoth: isMine && isPartner,
    isAny: isMine || isPartner,
  };
}

export function useFavorites(enabled: boolean) {
  const { myProfile, libraryRevision, setToastError } = useAppStore();
  const viewerId: 1 | 2 = myProfile?.id === 2 ? 2 : 1;

  const [category, setCategory] = useState<FavoritesCategory>('all');
  const [mediaKind, setMediaKind] = useState<'all' | 'url' | 'youtube' | 'file'>('all');
  const [listKind, setListKind] = useState<'all' | 'playlist' | 'series'>('all');
  const [sort, setSort] = useState<'hearts' | 'recent' | 'title'>('hearts');
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');

  const [items, setItems] = useState<LibraryItemWithMeta[]>([]);
  const [counts, setCounts] = useState<FavoritesCounts>({ all: 0, mine: 0, partner: 0, both: 0 });
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 240);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setLoading(true);

    fetchLibraryQuery({
      scope: 'favorites',
      favGroup: category,
      mediaKind,
      listKind,
      sort,
      q: debouncedQ,
      limit: 30,
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted) return;
        setItems(res.items);
        setCounts(res.favoritesCounts);
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
        setTotalCount(res.totalCount);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setToastError('خطا در دریافت علاقه‌مندی‌ها');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [enabled, category, mediaKind, listKind, sort, debouncedQ, libraryRevision, setToastError]);

  const loadMore = useCallback(() => {
    if (!hasMore || !nextCursor || loadingMore) return;
    setLoadingMore(true);

    fetchLibraryQuery({
      scope: 'favorites',
      favGroup: category,
      mediaKind,
      listKind,
      sort,
      q: debouncedQ,
      cursor: nextCursor,
      limit: 30,
    })
      .then((res) => {
        setItems((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...res.items.filter((x) => !seen.has(x.id))];
        });
        setCounts(res.favoritesCounts);
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
        setTotalCount(res.totalCount);
      })
      .catch(() => {})
      .finally(() => setLoadingMore(false));
  }, [hasMore, nextCursor, loadingMore, category, mediaKind, listKind, sort, debouncedQ]);

  const toggleMyHeart = useCallback(
    (item: LibraryItemWithMeta) => {
      const status = classifyFavoriteStatus(item, viewerId);
      const nextHeart = !status.isMine;

      setItems((prev) => {
        const updated = prev.map((it) => {
          if (it.id !== item.id) return it;
          return {
            ...it,
            heart1: viewerId === 1 ? nextHeart : it.heart1,
            heart2: viewerId === 2 ? nextHeart : it.heart2,
          };
        });
        // Filter out immediately if user un-hearted inside "mine" or "both", or when no hearts remain
        return updated.filter((it) => {
          const st = classifyFavoriteStatus(it, viewerId);
          if (category === 'mine') return st.isMine;
          if (category === 'both') return st.isBoth;
          if (category === 'partner') return st.isPartner;
          return st.isAny;
        });
      });

      setCounts((c) => {
        const delta = nextHeart ? 1 : -1;
        const nextMine = Math.max(0, c.mine + delta);
        const partnerAlsoLiked = status.isPartner;
        const nextBoth = partnerAlsoLiked ? Math.max(0, c.both + delta) : c.both;
        const nextAll = !partnerAlsoLiked ? Math.max(0, c.all + delta) : c.all;
        return { ...c, mine: nextMine, both: nextBoth, all: nextAll };
      });

      socketService.send({ t: 'lib.heartItem', itemId: item.id, heart: nextHeart });
    },
    [viewerId, category]
  );

  return {
    viewerId,
    category,
    setCategory,
    mediaKind,
    setMediaKind,
    listKind,
    setListKind,
    sort,
    setSort,
    q,
    setQ,
    items,
    counts,
    totalCount,
    hasMore,
    loading,
    loadingMore,
    loadMore,
    toggleMyHeart,
  };
}
