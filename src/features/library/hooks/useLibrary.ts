import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppStore } from '../../../store';
import { socketService } from '../../../net/socket';
import { rtcService } from '../../../net/rtc';
import { classifyMediaUrl } from '../../../../shared/validate';
import { getSortKeyMidpoint } from '../../../../shared/syncMath';
import type { HistoryItem, PlaylistItem } from '../../../../shared/protocol';
import {
  fetchHistoryPage,
  fetchLibraryQuery,
  type HistoryStats,
  type LibraryItemWithMeta,
} from '../../../net/librarySync';

export function usePlayMedia() {
  const { setScreen } = useAppStore();

  const playPlaylistItem = useCallback(
    (
      item: Pick<
        PlaylistItem,
        'id' | 'kind' | 'title' | 'url' | 'ytId' | 'duration' | 'fp' | 'resumePos'
      >,
      queueInfo?: { playlistId: string; isSeries?: boolean; index?: number }
    ) => {
      rtcService.stopScreenShare();
      const classified = item.url ? classifyMediaUrl(item.url) : null;
      const resolvedKind =
        item.kind === 'file'
          ? 'file'
          : classified?.valid && classified.kind === 'youtube'
          ? 'youtube'
          : item.kind;

      socketService.send({
        t: 'cmd.media',
        media: {
          id: 0,
          kind: resolvedKind,
          title: item.title,
          url: classified?.cleanUrl || item.url,
          ytId: classified?.ytId || item.ytId,
          duration: item.duration,
          fingerprint: item.fp,
          itemId: item.id,
        },
        autoplay: true,
        startPos: item.resumePos || 0,
        queue: queueInfo
          ? {
              playlistId: queueInfo.playlistId,
              mode: 'in-order',
              repeat: 'off',
              currentIndex: queueInfo.index || 0,
            }
          : undefined,
      });
      setScreen('room');
    },
    [setScreen]
  );

  const playHistoryItem = useCallback(
    (h: HistoryItem) => {
      rtcService.stopScreenShare();
      const classified = h.url ? classifyMediaUrl(h.url) : null;
      const resolvedKind =
        h.kind === 'file'
          ? 'file'
          : classified?.valid && classified.kind === 'youtube'
          ? 'youtube'
          : h.kind;

      socketService.send({
        t: 'cmd.media',
        media: {
          id: 0,
          kind: resolvedKind,
          title: h.title,
          url: classified?.cleanUrl || h.url,
          ytId: classified?.ytId,
          duration: h.duration,
          fingerprint: h.fp,
          itemId: h.itemId || undefined,
        },
        autoplay: true,
        startPos: h.endedAt ? 0 : h.lastPos,
      });
      setScreen('room');
    },
    [setScreen]
  );

  return { playPlaylistItem, playHistoryItem };
}

export function usePlaylistWorkspace(enabled: boolean, activeListKind: 'playlist' | 'series') {
  const {
    playlistsMeta,
    setPlaylistsMeta,
    activePlaylistId,
    activePlaylistItems,
    setActivePlaylist,
    libraryRevision,
    myProfile,
    setToastError,
  } = useAppStore();

  const [loadingItems, setLoadingItems] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const listsOfKind = playlistsMeta.filter((p) => p.kind === activeListKind);
  const currentPlaylist =
    playlistsMeta.find((p) => p.id === activePlaylistId && p.kind === activeListKind) ||
    listsOfKind[0] ||
    null;

  // Ensure activePlaylistId stays aligned with the visible tab kind
  useEffect(() => {
    if (!enabled) return;
    if (currentPlaylist && currentPlaylist.id !== activePlaylistId) {
      setActivePlaylist(currentPlaylist.id, []);
    }
  }, [enabled, currentPlaylist?.id, activePlaylistId, setActivePlaylist]);

  // Load items via targeted GET /api/library?scope=items
  useEffect(() => {
    if (!enabled || !currentPlaylist?.id) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadingItems(true);

    fetchLibraryQuery({
      scope: 'items',
      listId: currentPlaylist.id,
      sort: 'default',
      limit: 250,
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted) return;
        setActivePlaylist(currentPlaylist.id, res.items);
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingItems(false);
        }
      });

    return () => controller.abort();
  }, [enabled, currentPlaylist?.id, libraryRevision, setActivePlaylist]);

  const selectPlaylist = useCallback(
    (id: string) => {
      if (id !== activePlaylistId) {
        setActivePlaylist(id, []);
      }
    },
    [activePlaylistId, setActivePlaylist]
  );

  // Optimistic + single-commit reorder of playlists
  const commitReorderPlaylists = useCallback(
    (newOrderedIdsOfKind: string[]) => {
      const otherKind = playlistsMeta.filter((p) => p.kind !== activeListKind);
      const byId = new Map(playlistsMeta.map((p) => [p.id, p]));
      const reorderedSubset = newOrderedIdsOfKind
        .map((id) => byId.get(id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p));

      const combined =
        activeListKind === 'playlist'
          ? [...reorderedSubset, ...otherKind]
          : [...otherKind, ...reorderedSubset];

      setPlaylistsMeta(
        combined.map((p, idx) => ({ ...p, sortKey: (idx + 1) * 1000 }))
      );

      socketService
        .request({ t: 'lib.reorderPlaylists', ids: combined.map((p) => p.id) })
        .catch(() => {
          setToastError('خطا در ذخیره ترتیب لیست‌ها');
        });
    },
    [playlistsMeta, activeListKind, setPlaylistsMeta, setToastError]
  );

  // Optimistic + single-commit reorder of items inside current playlist
  const commitReorderItems = useCallback(
    (reorderedItems: PlaylistItem[], movedItemId: string, newIndex: number) => {
      const prev = newIndex > 0 ? reorderedItems[newIndex - 1] : undefined;
      const next = newIndex < reorderedItems.length - 1 ? reorderedItems[newIndex + 1] : undefined;
      const targetSortKey = getSortKeyMidpoint(prev?.sortKey, next?.sortKey);

      const updatedList = reorderedItems.map((it) =>
        it.id === movedItemId ? { ...it, sortKey: targetSortKey } : it
      );
      if (currentPlaylist) {
        setActivePlaylist(currentPlaylist.id, updatedList);
      }

      socketService.send({
        t: 'lib.reorderItem',
        itemId: movedItemId,
        targetSortKey,
      });
    },
    [currentPlaylist, setActivePlaylist]
  );

  // Move item across playlists cleanly
  const moveItemToPlaylist = useCallback(
    (itemId: string, targetPlaylistId: string) => {
      if (!currentPlaylist || targetPlaylistId === currentPlaylist.id) return;
      // Optimistically remove from current list
      setActivePlaylist(
        currentPlaylist.id,
        activePlaylistItems.filter((it) => it.id !== itemId)
      );
      socketService
        .request({ t: 'lib.moveItem', itemId, targetPlaylistId })
        .catch(() => {
          setToastError('انتقال ویدیو انجام نشد.');
        });
    },
    [currentPlaylist, activePlaylistItems, setActivePlaylist, setToastError]
  );

  const toggleItemHeart = useCallback(
    (item: PlaylistItem) => {
      const isProfile1 = myProfile?.id === 1;
      const currentlyLiked = isProfile1 ? item.heart1 : item.heart2;
      const nextHeart = !currentlyLiked;

      if (currentPlaylist) {
        setActivePlaylist(
          currentPlaylist.id,
          activePlaylistItems.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  heart1: isProfile1 ? nextHeart : it.heart1,
                  heart2: !isProfile1 ? nextHeart : it.heart2,
                }
              : it
          )
        );
      }

      socketService.send({ t: 'lib.heartItem', itemId: item.id, heart: nextHeart });
    },
    [myProfile?.id, currentPlaylist, activePlaylistItems, setActivePlaylist]
  );

  const toggleItemWatched = useCallback(
    (item: PlaylistItem) => {
      const nextWatched = !item.watchedAt;
      if (currentPlaylist) {
        setActivePlaylist(
          currentPlaylist.id,
          activePlaylistItems.map((it) =>
            it.id === item.id ? { ...it, watchedAt: nextWatched ? Date.now() : null } : it
          )
        );
      }
      socketService.send({ t: 'lib.markWatched', itemId: item.id, watched: nextWatched });
    },
    [currentPlaylist, activePlaylistItems, setActivePlaylist]
  );

  return {
    listsOfKind,
    currentPlaylist,
    items: activePlaylistItems,
    loadingItems,
    selectPlaylist,
    commitReorderPlaylists,
    commitReorderItems,
    moveItemToPlaylist,
    toggleItemHeart,
    toggleItemWatched,
  };
}

export function useAllLibraryItems(enabled: boolean) {
  const { libraryRevision, myProfile, setToastError } = useAppStore();
  const [items, setItems] = useState<LibraryItemWithMeta[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [totalCount, setTotalCount] = useState(0);

  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [listKind, setListKind] = useState<'all' | 'playlist' | 'series'>('all');
  const [mediaKind, setMediaKind] = useState<'all' | 'url' | 'youtube' | 'file'>('all');
  const [watched, setWatched] = useState<'all' | 'watched' | 'unwatched'>('all');
  const [sort, setSort] = useState<'recent' | 'default' | 'title' | 'hearts'>('recent');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 240);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setLoading(true);

    fetchLibraryQuery({
      scope: 'all',
      listKind,
      mediaKind,
      watched,
      sort,
      q: debouncedQ,
      limit: 30,
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted) return;
        setItems(res.items);
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
        setTotalCount(res.totalCount);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setToastError('خطا در دریافت لیست موارد');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [enabled, debouncedQ, listKind, mediaKind, watched, sort, libraryRevision, setToastError]);

  const loadMore = useCallback(() => {
    if (!hasMore || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    fetchLibraryQuery({
      scope: 'all',
      listKind,
      mediaKind,
      watched,
      sort,
      q: debouncedQ,
      cursor: nextCursor,
      limit: 30,
    })
      .then((res) => {
        setItems((prev) => {
          const existingIds = new Set(prev.map((x) => x.id));
          return [...prev, ...res.items.filter((x) => !existingIds.has(x.id))];
        });
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
        setTotalCount(res.totalCount);
      })
      .catch(() => {})
      .finally(() => setLoadingMore(false));
  }, [hasMore, nextCursor, loadingMore, listKind, mediaKind, watched, sort, debouncedQ]);

  const toggleHeartLocal = useCallback(
    (item: LibraryItemWithMeta) => {
      const isP1 = myProfile?.id === 1;
      const next = !(isP1 ? item.heart1 : item.heart2);
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? { ...it, heart1: isP1 ? next : it.heart1, heart2: !isP1 ? next : it.heart2 }
            : it
        )
      );
      socketService.send({ t: 'lib.heartItem', itemId: item.id, heart: next });
    },
    [myProfile?.id]
  );

  const toggleWatchedLocal = useCallback((item: LibraryItemWithMeta) => {
    const nextWatched = !item.watchedAt;
    setItems((prev) =>
      prev.map((it) =>
        it.id === item.id ? { ...it, watchedAt: nextWatched ? Date.now() : null } : it
      )
    );
    socketService.send({ t: 'lib.markWatched', itemId: item.id, watched: nextWatched });
  }, []);

  return {
    items,
    loading,
    loadingMore,
    hasMore,
    totalCount,
    loadMore,
    q,
    setQ,
    listKind,
    setListKind,
    mediaKind,
    setMediaKind,
    watched,
    setWatched,
    sort,
    setSort,
    toggleHeartLocal,
    toggleWatchedLocal,
  };
}

export function useHistoryLog(enabled: boolean) {
  const { historyRevision, setToastError } = useAppStore();
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [stats, setStats] = useState<HistoryStats>({
    totalCount: 0,
    completedCount: 0,
    totalWatchedSec: 0,
    avgRating: null,
  });
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 240);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setLoading(true);

    fetchHistoryPage({ limit: 20, q: debouncedQ, signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setItems(res.items);
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
        setStats(res.stats);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setToastError('خطا در دریافت تاریخچه تماشا');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [enabled, debouncedQ, historyRevision, setToastError]);

  const loadMore = useCallback(() => {
    if (!hasMore || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    fetchHistoryPage({ limit: 20, cursor: nextCursor, q: debouncedQ })
      .then((res) => {
        setItems((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...res.items.filter((x) => !seen.has(x.id))];
        });
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
        setStats(res.stats);
      })
      .catch(() => {})
      .finally(() => setLoadingMore(false));
  }, [hasMore, nextCursor, loadingMore, debouncedQ]);

  const rateHistory = useCallback((histId: number, rating: number) => {
    socketService.send({ t: 'hist.rate', histId, rating });
  }, []);

  const saveHistoryNote = useCallback((histId: number, note: string) => {
    socketService.send({ t: 'hist.note', histId, note });
  }, []);

  return {
    items,
    stats,
    hasMore,
    loading,
    loadingMore,
    q,
    setQ,
    loadMore,
    rateHistory,
    saveHistoryNote,
  };
}
