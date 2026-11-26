/**
 * Central Zustand Store for ReyLa client.
 * Manages session, active screen, room metadata, seats, chat, and library.
 */

import { create } from 'zustand';
import {
  type Profile,
  type SeatState,
  type RoomSettings,
  type ChatMessage,
  type PlaylistMeta,
  type PlaylistItem,
  type Plan,
  type HistoryItem,
  type Nudge,
  DEFAULT_ROOM_SETTINGS,
} from '../shared/protocol';
import {
  getPersistedLockedFlag,
  loadPrivacyPinRecord,
  setPersistedLockedFlag,
} from './features/privacy/pinCrypto';

export type ScreenType =
  | 'gate'
  | 'profiles'
  | 'home'
  | 'room'
  | 'library'
  | 'lounge'
  | 'moments'
  | 'pitches'
  | 'calendar'
  | 'reviews'
  | 'wrapped'
  | 'notifications'
  | 'settings';

export interface FloatingReaction {
  id: string;
  pid: 1 | 2;
  emoji: string;
  offsetPx: number;
}

export interface PendingLocalFile {
  file: File;
  name: string;
  size: number;
}

function detectInitialDebugMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('debug') === '1';
  } catch {
    return false;
  }
}

export type LibraryTab = 'all' | 'playlists' | 'series' | 'favorites' | 'history' | 'plans';

interface AppState {
  // Navigation & session
  currentScreen: ScreenType;
  isAuthenticated: boolean;
  myProfile: Profile | null;
  profiles: Profile[];
  seats: Record<number, SeatState>;

  // Room & Settings
  settings: RoomSettings;
  chat: ChatMessage[];
  unreadChatCount: number;
  isChatOpen: boolean;
  partnerTyping: boolean;

  // Realtime reactions & nudges
  reactions: FloatingReaction[];
  activeNudge: Nudge | null;

  // Library & Plans
  playlistsMeta: PlaylistMeta[];
  activePlaylistId: string;
  activePlaylistItems: PlaylistItem[];
  libraryTab: LibraryTab;
  libraryRevision: number;
  plans: Plan[];
  continueWatching: HistoryItem[];
  historyRevision: number;

  // Modals, Overlays & Local File / Debug State
  showWhatToWatch: boolean;
  showSubtitlesModal: boolean;
  isBreakActive: boolean;
  breakByProfileId: 1 | 2 | null;
  pendingLocalFile: PendingLocalFile | null;
  showRtcDebugPanel: boolean;
  toastError: string | null;

  // Phase 3 Lounge Summary State (kept tiny & incremental)
  loungeUnreadCount: number;
  loungeLastMessage: {
    id: string;
    senderId: 1 | 2;
    body: string;
    isSpoiler: boolean;
    deletedAt: number | null;
    createdAt: number;
  } | null;

  // Phase 4 Notification & Review Deep-Link State
  unreadNotificationCount: number;
  selectedReviewHistoryId: number | null;

  // Phase 5 Client Privacy Lock State (UI overlay only)
  isPrivacyLocked: boolean;

  // Setters
  setScreen: (screen: ScreenType) => void;
  setAuthenticated: (auth: boolean) => void;
  setMyProfile: (profile: Profile | null) => void;
  setProfiles: (profiles: Profile[]) => void;
  setSeats: (seats: Record<number, SeatState>) => void;
  setSettings: (settings: RoomSettings) => void;
  addChatMessage: (msg: ChatMessage) => void;
  setChat: (chat: ChatMessage[]) => void;
  setChatOpen: (open: boolean) => void;
  setPartnerTyping: (typing: boolean) => void;
  addReaction: (pid: 1 | 2, emoji: string) => void;
  removeReaction: (id: string) => void;
  setActiveNudge: (nudge: Nudge | null) => void;
  setPlaylistsMeta: (meta: PlaylistMeta[]) => void;
  setActivePlaylist: (id: string, items: PlaylistItem[]) => void;
  setLibraryTab: (tab: LibraryTab) => void;
  bumpLibraryRevision: () => void;
  setPlans: (plans: Plan[]) => void;
  setContinueWatching: (items: HistoryItem[]) => void;
  bumpHistoryRevision: () => void;
  setShowWhatToWatch: (show: boolean) => void;
  setShowSubtitlesModal: (show: boolean) => void;
  setBreakState: (active: boolean, by?: 1 | 2 | null) => void;
  setPendingLocalFile: (file: PendingLocalFile | null) => void;
  setShowRtcDebugPanel: (show: boolean) => void;
  setToastError: (err: string | null) => void;
  setLoungeSummaryState: (
    unreadCount: number,
    lastMessage: AppState['loungeLastMessage']
  ) => void;
  setUnreadNotificationCount: (count: number) => void;
  setSelectedReviewHistoryId: (historyId: number | null) => void;
  setPrivacyLocked: (locked: boolean) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  currentScreen: 'gate',
  isAuthenticated: false,
  myProfile: null,
  profiles: [],
  seats: {},

  settings: DEFAULT_ROOM_SETTINGS,
  chat: [],
  unreadChatCount: 0,
  isChatOpen: false,
  partnerTyping: false,

  reactions: [],
  activeNudge: null,

  playlistsMeta: [],
  activePlaylistId: 'default-watch-later',
  activePlaylistItems: [],
  libraryTab: 'playlists',
  libraryRevision: 0,
  plans: [],
  continueWatching: [],
  historyRevision: 0,

  showWhatToWatch: false,
  showSubtitlesModal: false,
  isBreakActive: false,
  breakByProfileId: null,
  pendingLocalFile: null,
  showRtcDebugPanel: detectInitialDebugMode(),
  toastError: null,
  loungeUnreadCount: 0,
  loungeLastMessage: null,
  unreadNotificationCount: 0,
  selectedReviewHistoryId: null,
  isPrivacyLocked: Boolean(loadPrivacyPinRecord() && getPersistedLockedFlag()),

  setScreen: (currentScreen) => set({ currentScreen }),
  setAuthenticated: (isAuthenticated) => set({ isAuthenticated }),
  setMyProfile: (myProfile) => set({ myProfile }),
  setProfiles: (profiles) => set({ profiles }),
  setSeats: (seats) => set({ seats }),
  setSettings: (settings) => set({ settings }),

  addChatMessage: (msg) => {
    const { isChatOpen, chat, unreadChatCount } = get();
    if (chat.some((m) => m.id === msg.id)) return;
    set({
      chat: [...chat, msg],
      unreadChatCount: isChatOpen ? 0 : unreadChatCount + 1,
    });
  },

  setChat: (chat) => set({ chat }),
  setChatOpen: (isChatOpen) => set({ isChatOpen, unreadChatCount: 0 }),
  setPartnerTyping: (partnerTyping) => set({ partnerTyping }),

  addReaction: (pid, emoji) => {
    const id = `react_${Date.now()}_${Math.random()}`;
    const offsetPx = 20 + Math.floor(Math.random() * 44);
    const { reactions } = get();
    set({ reactions: [...reactions.slice(-10), { id, pid, emoji, offsetPx }] });
    setTimeout(() => {
      get().removeReaction(id);
    }, 2500);
  },

  removeReaction: (id) => {
    const { reactions } = get();
    set({ reactions: reactions.filter((r) => r.id !== id) });
  },

  setActiveNudge: (activeNudge) => set({ activeNudge }),
  setPlaylistsMeta: (playlistsMeta) => set({ playlistsMeta }),
  setActivePlaylist: (activePlaylistId, activePlaylistItems) => set({ activePlaylistId, activePlaylistItems }),
  setLibraryTab: (libraryTab) => set({ libraryTab }),
  bumpLibraryRevision: () => set((s) => ({ libraryRevision: s.libraryRevision + 1 })),
  setPlans: (plans) => set({ plans }),
  setContinueWatching: (continueWatching) => set({ continueWatching }),
  bumpHistoryRevision: () => set((s) => ({ historyRevision: s.historyRevision + 1 })),

  setShowWhatToWatch: (showWhatToWatch) => set({ showWhatToWatch }),
  setShowSubtitlesModal: (showSubtitlesModal) => set({ showSubtitlesModal }),
  setBreakState: (isBreakActive, breakByProfileId = null) => set({ isBreakActive, breakByProfileId }),
  setPendingLocalFile: (pendingLocalFile) => set({ pendingLocalFile }),
  setShowRtcDebugPanel: (showRtcDebugPanel) => set({ showRtcDebugPanel }),
  setToastError: (toastError) => set({ toastError }),
  setLoungeSummaryState: (loungeUnreadCount, loungeLastMessage) => set({ loungeUnreadCount, loungeLastMessage }),
  setUnreadNotificationCount: (unreadNotificationCount) => set({ unreadNotificationCount }),
  setSelectedReviewHistoryId: (selectedReviewHistoryId) => set({ selectedReviewHistoryId }),
  setPrivacyLocked: (locked) => {
    const hasPin = Boolean(loadPrivacyPinRecord());
    const nextLocked = Boolean(locked && hasPin);
    setPersistedLockedFlag(nextLocked);
    set({ isPrivacyLocked: nextLocked });
  },
}));
