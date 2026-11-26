import React, { useEffect, useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {
  ChevronDown,
  ChevronLeft,
  Layers,
  ListVideo,
  Play,
  Plus,
  RotateCcw,
  Search,
  Tv,
} from 'lucide-react';
import { useI18n, toPersianDigits } from '../../i18n';
import { useAppStore } from '../../store';
import { socketService } from '../../net/socket';
import type { PlaylistItem, PlaylistMeta } from '../../../shared/protocol';
import { fetchLibraryMeta, type LibraryItemWithMeta } from '../../net/librarySync';
import {
  useAllLibraryItems,
  useHistoryLog,
  usePlayMedia,
  usePlaylistWorkspace,
} from './hooks/useLibrary';
import { useFavorites } from './hooks/useFavorites';
import { LibraryToolbar } from './components/LibraryToolbar';
import { PlaylistCard } from './components/PlaylistCard';
import { LibraryItemCard } from './components/LibraryItemCard';
import { AllItemsView } from './components/AllItemsView';
import { FavoritesView } from './components/FavoritesView';
import { HistoryView } from './components/HistoryView';
import { PlansView } from './components/PlansView';
import { LibrarySkeleton } from './components/LibrarySkeleton';
import { EmptyState } from './components/EmptyState';
import {
  AddItemModal,
  BulkAddModal,
  ConfirmDeleteModal,
  CreateListModal,
  CreatePlanModal,
  EditItemModal,
  ItemDetailModal,
  RenameListModal,
} from './components/LibraryModals';

export const LibraryScreen: React.FC = () => {
  const { t, lang, persianDigits } = useI18n();
  const fmt = (n: number) => (lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n));

  const {
    playlistsMeta,
    setPlaylistsMeta,
    libraryTab,
    setLibraryTab,
    plans,
    myProfile,
    profiles,
    setToastError,
    setScreen,
  } = useAppStore();

  const viewerProfileId: 1 | 2 = myProfile?.id === 2 ? 2 : 1;
  const partnerProfile = profiles.find((p) => p.id !== viewerProfileId);
  const myName = myProfile?.name || (viewerProfileId === 1 ? 'پروفایل ۱' : 'پروفایل ۲');
  const partnerName = partnerProfile?.name || (viewerProfileId === 1 ? 'پروفایل ۲' : 'پروفایل ۱');

  // Keep fresh counts on screen entry without hitting /api/export
  const [favoritesTotalCount, setFavoritesTotalCount] = useState(0);
  useEffect(() => {
    let active = true;
    fetch('/api/library?scope=meta', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (Array.isArray(data.playlistsMeta)) setPlaylistsMeta(data.playlistsMeta);
        if (typeof data.favoritesCounts?.all === 'number') {
          setFavoritesTotalCount(data.favoritesCounts.all);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [setPlaylistsMeta]);

  const { playPlaylistItem, playHistoryItem } = usePlayMedia();

  const activeListKind: 'playlist' | 'series' = libraryTab === 'series' ? 'series' : 'playlist';
  const isWorkspaceTab = libraryTab === 'playlists' || libraryTab === 'series';

  const workspace = usePlaylistWorkspace(isWorkspaceTab, activeListKind);
  const allItemsState = useAllLibraryItems(libraryTab === 'all');
  const favoritesState = useFavorites(libraryTab === 'favorites');
  const historyState = useHistoryLog(libraryTab === 'history');

  // Sync favorites count badge whenever FavoritesView refreshes
  useEffect(() => {
    if (libraryTab === 'favorites') {
      setFavoritesTotalCount(favoritesState.counts.all);
    }
  }, [libraryTab, favoritesState.counts.all]);

  // Local workspace search & accordion state
  const [listSearch, setListSearch] = useState('');
  const [collapsedSeasons, setCollapsedSeasons] = useState<Record<number, boolean>>({});
  const [undoDeletedItem, setUndoDeletedItem] = useState<PlaylistItem | null>(null);
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setFeedbackToast(msg);
    setTimeout(() => setFeedbackToast(null), 2600);
  };

  // Modals state
  const [createListKind, setCreateListKind] = useState<'playlist' | 'series' | null>(null);
  const [renamingPlaylist, setRenamingPlaylist] = useState<PlaylistMeta | null>(null);
  const [deletingPlaylist, setDeletingPlaylist] = useState<PlaylistMeta | null>(null);
  const [showAddItemModal, setShowAddItemModal] = useState(false);
  const [showBulkAddModal, setShowBulkAddModal] = useState(false);
  const [editingItem, setEditingItem] = useState<PlaylistItem | null>(null);
  const [detailItem, setDetailItem] = useState<(PlaylistItem & Partial<LibraryItemWithMeta>) | null>(
    null
  );
  const [showCreatePlanModal, setShowCreatePlanModal] = useState(false);

  // Drag & Drop sensors (Mouse, Touch with 180ms hold, Keyboard)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const [activeDrag, setActiveDrag] = useState<{
    type: 'playlist' | 'item';
    label: string;
  } | null>(null);

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current as any;
    if (data?.type === 'playlist') {
      const pl = workspace.listsOfKind.find((p) => p.id === data.playlistId);
      setActiveDrag({ type: 'playlist', label: pl ? `${pl.emoji} ${pl.name}` : 'مجموعه' });
    } else if (data?.type === 'item') {
      const it = workspace.items.find((i) => i.id === data.itemId);
      setActiveDrag({ type: 'item', label: it?.title || 'ویدیو' });
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveDrag(null);
    if (!over) return;

    const activeData = active.data.current as any;
    const overData = over.data.current as any;

    // 1. Reorder Playlists
    if (activeData?.type === 'playlist') {
      const targetId =
        overData?.playlistId ||
        String(over.id).replace(/^pl:/, '').replace(/^drop-pl:/, '');
      const oldIndex = workspace.listsOfKind.findIndex((p) => p.id === activeData.playlistId);
      const newIndex = workspace.listsOfKind.findIndex((p) => p.id === targetId);
      if (oldIndex !== -1 && newIndex !== -1 && oldIndex !== newIndex) {
        const moved = arrayMove(workspace.listsOfKind, oldIndex, newIndex);
        workspace.commitReorderPlaylists(moved.map((p) => p.id));
        showToast('ترتیب مجموعه‌ها ذخیره شد');
      }
      return;
    }

    // 2. Move or Reorder Item
    if (activeData?.type === 'item') {
      const itemId = activeData.itemId as string;

      // Cross-playlist drop onto a playlist card
      if (overData?.type === 'playlist-drop' || overData?.type === 'playlist') {
        const targetPlaylistId = overData.playlistId as string;
        if (targetPlaylistId && targetPlaylistId !== workspace.currentPlaylist?.id) {
          const targetPl = playlistsMeta.find((p) => p.id === targetPlaylistId);
          workspace.moveItemToPlaylist(itemId, targetPlaylistId);
          showToast(`منتقل شد به ${targetPl?.name || 'لیست مقصد'}`);
        }
        return;
      }

      // Intra-playlist item reorder
      if (overData?.type === 'item' && active.id !== over.id) {
        const overItemId = overData.itemId as string;
        const oldIndex = workspace.items.findIndex((i) => i.id === itemId);
        const newIndex = workspace.items.findIndex((i) => i.id === overItemId);
        if (oldIndex !== -1 && newIndex !== -1 && oldIndex !== newIndex) {
          const reordered = arrayMove(workspace.items, oldIndex, newIndex);
          workspace.commitReorderItems(reordered, itemId, newIndex);
          showToast('ترتیب جدید ذخیره شد');
        }
      }
    }
  };

  // Filtered items inside current playlist/series
  const visibleWorkspaceItems = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    if (!q) return workspace.items;
    return workspace.items.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        (i.note && i.note.toLowerCase().includes(q))
    );
  }, [workspace.items, listSearch]);

  // Series grouping by season
  const groupedSeasons = useMemo(() => {
    if (workspace.currentPlaylist?.kind !== 'series') return [];
    const map = new Map<number, PlaylistItem[]>();
    for (const item of visibleWorkspaceItems) {
      const s = item.season || 1;
      const arr = map.get(s) || [];
      arr.push(item);
      map.set(s, arr);
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [workspace.currentPlaylist?.kind, visibleWorkspaceItems]);

  const nextUnwatchedEpisode = useMemo(() => {
    if (workspace.currentPlaylist?.kind !== 'series') return null;
    const idx = workspace.items.findIndex((it) => !it.watchedAt);
    if (idx === -1) return null;
    return { item: workspace.items[idx], index: idx };
  }, [workspace.currentPlaylist?.kind, workspace.items]);

  // Jump from All Items or Favorites directly to the source playlist/series
  const handleJumpToPlaylist = (item: PlaylistItem) => {
    const pl = playlistsMeta.find((p) => p.id === item.playlistId);
    setLibraryTab(pl?.kind === 'series' ? 'series' : 'playlists');
    workspace.selectPlaylist(item.playlistId);
  };

  // Workspace mutations via WS
  const handleCreateList = async (name: string, emoji: string, kind: 'playlist' | 'series') => {
    const listId = `${kind === 'series' ? 'sr' : 'pl'}_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    try {
      await socketService.request({
        t: 'lib.createPlaylist',
        listId,
        name,
        emoji,
        kind,
      });
      setLibraryTab(kind === 'series' ? 'series' : 'playlists');
      workspace.selectPlaylist(listId);
      fetchLibraryMeta().then((m) => m && setPlaylistsMeta(m)).catch(() => {});
    } catch {
      setToastError('ایجاد مجموعه انجام نشد');
    }
  };

  const handleRenameList = async (listId: string, name: string, emoji: string) => {
    try {
      await socketService.request({ t: 'lib.renamePlaylist', listId, name, emoji });
      showToast('نام مجموعه به‌روزرسانی شد');
    } catch {
      setToastError('خطا در تغییر نام مجموعه');
    }
  };

  const handleDeleteList = (listId: string) => {
    socketService
      .request({ t: 'lib.deletePlaylist', listId })
      .then(() => showToast('مجموعه حذف شد'))
      .catch(() => setToastError('حذف مجموعه انجام نشد'));
  };

  const handleAddItem = async (payload: {
    title: string;
    url: string;
    note?: string;
    season?: number;
    episode?: number;
  }): Promise<string | null> => {
    if (!workspace.currentPlaylist) return 'هیچ مجموعه‌ای انتخاب نشده است';
    const itemId = `it_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      await socketService.request({
        t: 'lib.addItem',
        item: {
          id: itemId,
          playlistId: workspace.currentPlaylist.id,
          kind: 'url',
          url: payload.url,
          title: payload.title,
          note: payload.note,
          season: payload.season,
          episode: payload.episode,
        },
      });
      showToast('ویدیو با موفقیت اضافه شد');
      return null;
    } catch (err: any) {
      return err?.message || 'خطا در افزودن ویدیو';
    }
  };

  const handleBulkAdd = async (
    entries: Array<{
      title: string;
      cleanUrl: string;
      season: number;
      episode: number;
      kind: 'url' | 'youtube';
      ytId?: string;
    }>
  ): Promise<string | null> => {
    if (!workspace.currentPlaylist) return 'سریالی انتخاب نشده است';
    try {
      await socketService.request({
        t: 'lib.bulkAddItems',
        listId: workspace.currentPlaylist.id,
        items: entries.map((e, idx) => ({
          id: `it_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
          playlistId: workspace.currentPlaylist!.id,
          kind: e.kind,
          url: e.cleanUrl,
          ytId: e.ytId,
          title: e.title,
          season: e.season,
          episode: e.episode,
        })),
      });
      showToast(`${fmt(entries.length)} قسمت به سریال اضافه شد`);
      return null;
    } catch (err: any) {
      return err?.message || 'خطا در ثبت قسمت‌ها';
    }
  };

  const handleDeleteItem = (item: PlaylistItem) => {
    setUndoDeletedItem(item);
    socketService.send({ t: 'lib.deleteItem', itemId: item.id });
    setTimeout(() => {
      setUndoDeletedItem((curr) => (curr?.id === item.id ? null : curr));
    }, 6000);
  };

  const handleUndoDelete = () => {
    if (!undoDeletedItem) return;
    const restore = undoDeletedItem;
    setUndoDeletedItem(null);
    socketService.send({
      t: 'lib.addItem',
      item: {
        id: restore.id,
        playlistId: restore.playlistId,
        sortKey: restore.sortKey,
        kind: restore.kind,
        url: restore.url,
        ytId: restore.ytId,
        title: restore.title,
        note: restore.note,
        duration: restore.duration,
        season: restore.season,
        episode: restore.episode,
        fp: restore.fp,
      },
    });
    showToast('آیتم بازگردانده شد');
  };

  const handleEditItem = (itemId: string, title: string, note: string) => {
    socketService.send({ t: 'lib.updateItem', itemId, title, note });
    showToast('ویرایش ذخیره شد');
  };

  const handleCreatePlan = (title: string, startsAt: number, note: string, yearly: boolean) => {
    socketService.send({
      t: 'plan.create',
      plan: {
        id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        title,
        startsAt,
        note: note || undefined,
        yearly,
      },
    });
    showToast('برنامه تماشا ثبت شد');
  };

  const playlistsCount = playlistsMeta.filter((p) => p.kind === 'playlist').length;
  const seriesCount = playlistsMeta.filter((p) => p.kind === 'series').length;
  const totalItemsCount = playlistsMeta.reduce((acc, p) => acc + (p.itemCount || 0), 0);

  const canDragItems =
    workspace.currentPlaylist?.kind === 'playlist' && !listSearch.trim();

  return (
    <div className="flex-1 w-full max-w-7xl mx-auto px-4 py-4 sm:p-8 flex flex-col gap-5 text-[#F2F2F7]">
      {/* Top Cinema Header & Tabs */}
      <LibraryToolbar
        libraryTab={libraryTab}
        onSelectTab={setLibraryTab}
        totalPlaylistsCount={playlistsCount}
        totalSeriesCount={seriesCount}
        totalItemsCount={totalItemsCount}
        favoritesCount={favoritesTotalCount}
        plansCount={plans.length}
        onOpenNewPlaylist={(kind) => setCreateListKind(kind)}
        onOpenNewPlan={() => setShowCreatePlanModal(true)}
      />

      {/* Feedback Toast */}
      {feedbackToast && (
        <div className="fixed bottom-24 md:bottom-6 end-4 z-50 px-4 py-2.5 rounded-xl bg-[#181824] border border-[#3DD68C]/40 text-xs font-bold text-[#F2F2F7] shadow-2xl">
          {feedbackToast}
        </div>
      )}

      {/* Undo Delete Bar */}
      {undoDeletedItem && (
        <div className="p-3 rounded-2xl bg-[#1B1B25] border border-[#F5B84B]/30 flex items-center justify-between gap-3 text-xs">
          <span className="text-[#F2F2F7] truncate">
            «{undoDeletedItem.title}» حذف شد.
          </span>
          <button
            type="button"
            onClick={handleUndoDelete}
            className="min-h-[36px] px-3 rounded-xl bg-[#F5B84B] text-[#0A0A0F] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t('undoDelete')}</span>
          </button>
        </div>
      )}

      {/* VIEW 1: ALL ITEMS */}
      {libraryTab === 'all' && (
        <AllItemsView
          items={allItemsState.items}
          loading={allItemsState.loading}
          loadingMore={allItemsState.loadingMore}
          hasMore={allItemsState.hasMore}
          totalCount={allItemsState.totalCount}
          q={allItemsState.q}
          onChangeQ={allItemsState.setQ}
          listKind={allItemsState.listKind}
          onChangeListKind={allItemsState.setListKind}
          mediaKind={allItemsState.mediaKind}
          onChangeMediaKind={allItemsState.setMediaKind}
          watched={allItemsState.watched}
          onChangeWatched={allItemsState.setWatched}
          sort={allItemsState.sort}
          onChangeSort={allItemsState.setSort}
          onLoadMore={allItemsState.loadMore}
          viewerProfileId={viewerProfileId}
          partnerName={partnerName}
          onPlayItem={(it) => playPlaylistItem(it)}
          onToggleHeart={allItemsState.toggleHeartLocal}
          onToggleWatched={allItemsState.toggleWatchedLocal}
          onOpenDetail={(it) => setDetailItem(it)}
          onJumpToPlaylist={handleJumpToPlaylist}
        />
      )}

      {/* VIEW 2 & 3: PLAYLISTS & SERIES WORKSPACE WITH REAL DRAG & DROP */}
      {isWorkspaceTab && (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Sidebar: Playlists or Series Shelf */}
            <aside className="lg:col-span-4 xl:col-span-3 flex flex-col gap-2.5">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-bold text-[#9B9BB0]">
                  {activeListKind === 'series' ? 'فهرست سریال‌ها' : 'لیست‌های پخش'}
                </h2>
                <span className="text-[11px] text-[#9B9BB0]/70">
                  برای جابه‌جایی بکشید
                </span>
              </div>

              {workspace.listsOfKind.length === 0 ? (
                <EmptyState
                  icon={
                    activeListKind === 'series' ? (
                      <Tv className="w-6 h-6 text-[#38BDF8]" />
                    ) : (
                      <ListVideo className="w-6 h-6 text-[#FF5C7A]" />
                    )
                  }
                  title={
                    activeListKind === 'series'
                      ? 'هنوز سریالی نساخته‌اید'
                      : 'لیست پخشی وجود ندارد'
                  }
                  description="اولین مجموعه را بسازید و فیلم‌ها یا قسمت‌های موردعلاقه‌تان را منظم نگه دارید."
                  actionLabel={activeListKind === 'series' ? t('createSeries') : t('createPlaylist')}
                  onAction={() => setCreateListKind(activeListKind)}
                />
              ) : (
                <SortableContext
                  items={workspace.listsOfKind.map((p) => `pl:${p.id}`)}
                  strategy={verticalListSortingStrategy}
                >
                  <div className="flex flex-col gap-2">
                    {workspace.listsOfKind.map((pl) => (
                      <PlaylistCard
                        key={pl.id}
                        playlist={pl}
                        isSelected={workspace.currentPlaylist?.id === pl.id}
                        isDragTargetHighlight={
                          activeDrag?.type === 'item' &&
                          workspace.currentPlaylist?.id !== pl.id &&
                          pl.kind === 'playlist'
                        }
                        onSelect={workspace.selectPlaylist}
                        onRename={setRenamingPlaylist}
                        onDelete={setDeletingPlaylist}
                      />
                    ))}
                  </div>
                </SortableContext>
              )}
            </aside>

            {/* Main Panel: Items Inside Active Playlist / Series */}
            <section className="lg:col-span-8 xl:col-span-9 flex flex-col gap-3.5">
              {workspace.currentPlaylist ? (
                <>
                  {/* Active Playlist Header Card */}
                  <div className="p-4 sm:p-5 rounded-2xl bg-[#13131A] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-3xl shrink-0">{workspace.currentPlaylist.emoji}</span>
                      <div className="min-w-0">
                        <h2 className="text-base sm:text-lg font-bold text-[#F2F2F7] truncate">
                          {workspace.currentPlaylist.name}
                        </h2>
                        <p className="text-xs text-[#9B9BB0] tabular-nums">
                          {fmt(workspace.items.length)}{' '}
                          {workspace.currentPlaylist.kind === 'series' ? 'قسمت' : 'عنوان'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {nextUnwatchedEpisode && (
                        <button
                          type="button"
                          onClick={() =>
                            playPlaylistItem(nextUnwatchedEpisode.item, {
                              playlistId: workspace.currentPlaylist!.id,
                              isSeries: true,
                              index: nextUnwatchedEpisode.index,
                            })
                          }
                          className="min-h-[44px] px-3.5 rounded-xl bg-[#38BDF8] text-[#0A0A0F] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>{t('playNextEpisode')}</span>
                        </button>
                      )}

                      {workspace.currentPlaylist.kind === 'series' && (
                        <button
                          type="button"
                          onClick={() => setShowBulkAddModal(true)}
                          className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/10 border border-white/10 text-xs font-bold text-[#F2F2F7] flex items-center gap-1.5 cursor-pointer"
                        >
                          <Layers className="w-4 h-4 text-[#38BDF8]" />
                          <span>{t('bulkAddEpisodes')}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setShowAddItemModal(true)}
                        className="min-h-[44px] px-4 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>{t('addMediaToPlaylist')}</span>
                      </button>
                    </div>
                  </div>

                  {/* Quick Search inside current list */}
                  {workspace.items.length > 0 && (
                    <div className="relative">
                      <Search className="w-4 h-4 text-[#9B9BB0] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                      <input
                        type="text"
                        value={listSearch}
                        onChange={(e) => setListSearch(e.target.value)}
                        placeholder={`جستجو در ${workspace.currentPlaylist.name}…`}
                        className="w-full h-11 ps-10 pe-3 rounded-xl bg-[#13131A] border border-white/[0.08] text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A]"
                      />
                    </div>
                  )}

                  {/* Items List */}
                  {workspace.loadingItems ? (
                    <LibrarySkeleton variant="list" count={5} />
                  ) : visibleWorkspaceItems.length === 0 ? (
                    <EmptyState
                      icon={<ListVideo className="w-7 h-7" />}
                      title="این مجموعه هنوز خالی است"
                      description="اولین فیلم، لینک مستقیم یا ویدیوی یوتیوب خودتان را به این مجموعه اضافه کنید."
                      actionLabel={t('addMediaToPlaylist')}
                      onAction={() => setShowAddItemModal(true)}
                    />
                  ) : workspace.currentPlaylist.kind === 'series' ? (
                    /* Season Accordion for Series */
                    <div className="flex flex-col gap-3">
                      {groupedSeasons.map(([seasonNum, epItems]) => {
                        const collapsed = Boolean(collapsedSeasons[seasonNum]);
                        const watchedCount = epItems.filter((e) => e.watchedAt).length;
                        return (
                          <div
                            key={seasonNum}
                            className="rounded-2xl bg-[#111118] border border-white/[0.07] overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setCollapsedSeasons((prev) => ({
                                  ...prev,
                                  [seasonNum]: !prev[seasonNum],
                                }))
                              }
                              className="w-full min-h-[48px] px-4 flex items-center justify-between bg-[#151520] hover:bg-[#191926] transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-2.5">
                                <span className="text-xs font-bold text-[#38BDF8]">
                                  {t('season')} {fmt(seasonNum)}
                                </span>
                                <span className="text-[11px] text-[#9B9BB0] tabular-nums">
                                  {fmt(watchedCount)} / {fmt(epItems.length)} دیده شده
                                </span>
                              </div>
                              {collapsed ? (
                                <ChevronLeft className="w-4 h-4 text-[#9B9BB0]" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-[#9B9BB0]" />
                              )}
                            </button>

                            {!collapsed && (
                              <div className="p-3 flex flex-col gap-2">
                                {epItems.map((item) => {
                                  const globalIdx = workspace.items.findIndex(
                                    (x) => x.id === item.id
                                  );
                                  return (
                                    <LibraryItemCard
                                      key={item.id}
                                      item={item}
                                      viewerProfileId={viewerProfileId}
                                      partnerName={partnerName}
                                      draggable={false}
                                      onPlay={() =>
                                        playPlaylistItem(item, {
                                          playlistId: workspace.currentPlaylist!.id,
                                          isSeries: true,
                                          index: globalIdx >= 0 ? globalIdx : 0,
                                        })
                                      }
                                      onToggleHeart={() => workspace.toggleItemHeart(item)}
                                      onToggleWatched={() => workspace.toggleItemWatched(item)}
                                      onEdit={() => setEditingItem(item)}
                                      onDelete={() => handleDeleteItem(item)}
                                      onOpenDetail={() => setDetailItem(item)}
                                    />
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    /* Sortable Items inside Playlist */
                    <SortableContext
                      items={visibleWorkspaceItems.map((i) => `item:${i.id}`)}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="flex flex-col gap-2.5">
                        {visibleWorkspaceItems.map((item, idx) => (
                          <LibraryItemCard
                            key={item.id}
                            item={item}
                            viewerProfileId={viewerProfileId}
                            partnerName={partnerName}
                            draggable={canDragItems}
                            playlistsMeta={playlistsMeta}
                            onPlay={() =>
                              playPlaylistItem(item, {
                                playlistId: workspace.currentPlaylist!.id,
                                index: idx,
                              })
                            }
                            onToggleHeart={() => workspace.toggleItemHeart(item)}
                            onToggleWatched={() => workspace.toggleItemWatched(item)}
                            onEdit={() => setEditingItem(item)}
                            onDelete={() => handleDeleteItem(item)}
                            onMoveToPlaylist={(targetId) => {
                              const targetPl = playlistsMeta.find((p) => p.id === targetId);
                              workspace.moveItemToPlaylist(item.id, targetId);
                              showToast(`منتقل شد به ${targetPl?.name || 'لیست مقصد'}`);
                            }}
                            onOpenDetail={() => setDetailItem(item)}
                          />
                        ))}
                      </div>
                    </SortableContext>
                  )}
                </>
              ) : null}
            </section>
          </div>

          <DragOverlay>
            {activeDrag && (
              <div className="px-4 py-3 rounded-2xl bg-[#1D1D2B] border border-[#FF5C7A] text-xs font-bold text-white shadow-2xl">
                {activeDrag.label}
              </div>
            )}
          </DragOverlay>
        </DndContext>
      )}

      {/* VIEW 4: FAVORITES HUB */}
      {libraryTab === 'favorites' && (
        <FavoritesView
          items={favoritesState.items}
          counts={favoritesState.counts}
          loading={favoritesState.loading}
          loadingMore={favoritesState.loadingMore}
          hasMore={favoritesState.hasMore}
          category={favoritesState.category}
          onChangeCategory={favoritesState.setCategory}
          mediaKind={favoritesState.mediaKind}
          onChangeMediaKind={favoritesState.setMediaKind}
          listKind={favoritesState.listKind}
          onChangeListKind={favoritesState.setListKind}
          sort={favoritesState.sort}
          onChangeSort={favoritesState.setSort}
          q={favoritesState.q}
          onChangeQ={favoritesState.setQ}
          onLoadMore={favoritesState.loadMore}
          viewerProfileId={viewerProfileId}
          myName={myName}
          partnerName={partnerName}
          onToggleMyHeart={favoritesState.toggleMyHeart}
          onPlayItem={(it) => playPlaylistItem(it)}
          onOpenDetail={(it) => setDetailItem(it)}
          onJumpToPlaylist={handleJumpToPlaylist}
        />
      )}

      {/* VIEW 5: HISTORY */}
      {libraryTab === 'history' && (
        <HistoryView
          items={historyState.items}
          stats={historyState.stats}
          loading={historyState.loading}
          loadingMore={historyState.loadingMore}
          hasMore={historyState.hasMore}
          q={historyState.q}
          onChangeQ={historyState.setQ}
          onLoadMore={historyState.loadMore}
          myProfile={myProfile}
          partnerProfile={partnerProfile}
          onRate={historyState.rateHistory}
          onSaveNote={historyState.saveHistoryNote}
          onRewatch={playHistoryItem}
          onOpenBlindReview={(histId) => {
            useAppStore.getState().setSelectedReviewHistoryId(histId);
            setScreen('reviews');
          }}
        />
      )}

      {/* VIEW 6: PLANS */}
      {libraryTab === 'plans' && (
        <PlansView
          plans={plans}
          onCreateNew={() => setShowCreatePlanModal(true)}
          onDeletePlan={(planId) => {
            socketService.send({ t: 'plan.delete', planId });
            showToast('برنامه حذف شد');
          }}
        />
      )}

      {/* Modals */}
      <CreateListModal
        open={createListKind !== null}
        kind={createListKind || 'playlist'}
        onClose={() => setCreateListKind(null)}
        onSubmit={handleCreateList}
      />
      <RenameListModal
        playlist={renamingPlaylist}
        onClose={() => setRenamingPlaylist(null)}
        onSubmit={handleRenameList}
      />
      <ConfirmDeleteModal
        playlist={deletingPlaylist}
        onClose={() => setDeletingPlaylist(null)}
        onConfirm={handleDeleteList}
      />
      <AddItemModal
        open={showAddItemModal}
        playlist={workspace.currentPlaylist}
        onClose={() => setShowAddItemModal(false)}
        onSubmit={handleAddItem}
      />
      <BulkAddModal
        open={showBulkAddModal}
        playlist={workspace.currentPlaylist}
        onClose={() => setShowBulkAddModal(false)}
        onSubmit={handleBulkAdd}
      />
      <EditItemModal
        item={editingItem}
        onClose={() => setEditingItem(null)}
        onSubmit={handleEditItem}
      />
      <ItemDetailModal
        item={detailItem}
        playlistsMeta={playlistsMeta}
        viewerProfileId={viewerProfileId}
        myName={myName}
        partnerName={partnerName}
        onClose={() => setDetailItem(null)}
        onPlay={() => detailItem && playPlaylistItem(detailItem)}
        onToggleHeart={() => {
          if (!detailItem) return;
          const next = !(viewerProfileId === 1 ? detailItem.heart1 : detailItem.heart2);
          socketService.send({ t: 'lib.heartItem', itemId: detailItem.id, heart: next });
          setDetailItem({
            ...detailItem,
            heart1: viewerProfileId === 1 ? next : detailItem.heart1,
            heart2: viewerProfileId === 2 ? next : detailItem.heart2,
          });
        }}
        onToggleWatched={() => {
          if (!detailItem) return;
          const next = !detailItem.watchedAt;
          socketService.send({ t: 'lib.markWatched', itemId: detailItem.id, watched: next });
          setDetailItem({
            ...detailItem,
            watchedAt: next ? Date.now() : null,
          });
        }}
        onJumpToPlaylist={() => detailItem && handleJumpToPlaylist(detailItem)}
        onMoveToPlaylist={(targetPlaylistId) => {
          if (!detailItem) return;
          const targetPl = playlistsMeta.find((p) => p.id === targetPlaylistId);
          socketService.send({ t: 'lib.moveItem', itemId: detailItem.id, targetPlaylistId });
          showToast(`منتقل شد به ${targetPl?.name || 'لیست مقصد'}`);
        }}
      />
      <CreatePlanModal
        open={showCreatePlanModal}
        onClose={() => setShowCreatePlanModal(false)}
        onSubmit={handleCreatePlan}
      />
    </div>
  );
};
