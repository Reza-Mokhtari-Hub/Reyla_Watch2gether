import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  Home,
  Film,
  FolderHeart,
  Settings,
  AlertCircle,
  RefreshCw,
  MessageSquareHeart,
  Sparkles,
  Flame,
  Calendar,
  Lock,
  BarChart3,
  Bell,
} from 'lucide-react';
import { useI18n, toPersianDigits } from './i18n';
import { useAppStore, type ScreenType } from './store';
import { socketService } from './net/socket';
import { rtcService } from './net/rtc';
import { GateScreen } from './features/gate/GateScreen';
import { ProfilesScreen } from './features/profiles/ProfilesScreen';
import { HomeScreen } from './features/home/HomeScreen';
import { RoomScreen } from './features/room/RoomScreen';
import { WhatToWatchSheet } from './features/room/WhatToWatchSheet';
import { SubtitlesModal } from './features/room/SubtitlesModal';
import { PrivacyLockOverlay } from './features/privacy/PrivacyLockOverlay';
import { loadPrivacyPinRecord } from './features/privacy/pinCrypto';
import { registerReylaServiceWorker } from './pwa/usePWA';
import {
  fetchContinueWatching,
  fetchLibraryMeta,
  fetchPlansList,
} from './net/librarySync';
import { fetchLoungeSummaryOnly } from './net/phase3Api';
import { fetchNotificationsSummary } from './net/phase4Api';

// Route-level code splitting for secondary/heavy views (RoomScreen kept eager)
const LibraryScreen = lazy(() =>
  import('./features/library/LibraryScreen').then((m) => ({ default: m.LibraryScreen }))
);
const LoungeScreen = lazy(() =>
  import('./features/lounge/LoungeScreen').then((m) => ({ default: m.LoungeScreen }))
);
const MomentsScreen = lazy(() =>
  import('./features/moments/MomentsScreen').then((m) => ({ default: m.MomentsScreen }))
);
const PitchesScreen = lazy(() =>
  import('./features/pitches/PitchesScreen').then((m) => ({ default: m.PitchesScreen }))
);
const CalendarScreen = lazy(() =>
  import('./features/calendar/CalendarScreen').then((m) => ({ default: m.CalendarScreen }))
);
const BlindReviewsScreen = lazy(() =>
  import('./features/reviews/BlindReviewsScreen').then((m) => ({ default: m.BlindReviewsScreen }))
);
const WrappedScreen = lazy(() =>
  import('./features/wrapped/WrappedScreen').then((m) => ({ default: m.WrappedScreen }))
);
const NotificationsScreen = lazy(() =>
  import('./features/notifications/NotificationsScreen').then((m) => ({ default: m.NotificationsScreen }))
);
const SettingsSheet = lazy(() =>
  import('./features/settings/SettingsSheet').then((m) => ({ default: m.SettingsSheet }))
);

const PUSH_NAV_SCREENS: ReadonlySet<string> = new Set([
  'home',
  'lounge',
  'room',
  'library',
  'moments',
  'pitches',
  'calendar',
  'reviews',
  'wrapped',
  'notifications',
  'settings',
]);

export default function App() {
  const { t, lang } = useI18n();
  const {
    currentScreen,
    isAuthenticated,
    myProfile,
    setAuthenticated,
    setScreen,
    setProfiles,
    setSeats,
    setSettings,
    setChat,
    addChatMessage,
    setPartnerTyping,
    addReaction,
    setActiveNudge,
    setPlaylistsMeta,
    setPlans,
    setContinueWatching,
    bumpHistoryRevision,
    bumpLibraryRevision,
    setMyProfile,
    toastError,
    setToastError,
    loungeUnreadCount,
    setLoungeSummaryState,
    unreadNotificationCount,
    setUnreadNotificationCount,
    isPrivacyLocked,
    setPrivacyLocked,
  } = useAppStore();
  const { persianDigits } = useI18n();

  const [isTakenOver, setIsTakenOver] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const pendingPushScreenRef = useRef<ScreenType | null>(null);

  // Register unified Service Worker once & capture initial push deep-link param
  useEffect(() => {
    void registerReylaServiceWorker();
    try {
      const sp = new URLSearchParams(window.location.search);
      const targetScreen = sp.get('screen');
      if (targetScreen && PUSH_NAV_SCREENS.has(targetScreen)) {
        pendingPushScreenRef.current = targetScreen as ScreenType;
        sp.delete('screen');
        const nextUrl = `${window.location.pathname}${sp.toString() ? `?${sp.toString()}` : ''}${window.location.hash}`;
        window.history.replaceState(null, '', nextUrl);
      }
    } catch {}

    const onSwMessage = (ev: MessageEvent) => {
      if (ev.data?.type === 'REYLA_PUSH_NAV' && typeof ev.data.url === 'string') {
        try {
          const parsed = new URL(ev.data.url, window.location.origin);
          const sc = parsed.searchParams.get('screen');
          if (sc && PUSH_NAV_SCREENS.has(sc)) {
            const st = useAppStore.getState();
            if (st.isAuthenticated && st.myProfile) {
              st.setScreen(sc as ScreenType);
            } else {
              pendingPushScreenRef.current = sc as ScreenType;
            }
          }
        } catch {}
      }
    };
    navigator.serviceWorker?.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker?.removeEventListener('message', onSwMessage);
    };
  }, []);

  // Apply deferred push navigation once user reaches home/profile session
  useEffect(() => {
    if (isAuthenticated && myProfile && pendingPushScreenRef.current) {
      const target = pendingPushScreenRef.current;
      pendingPushScreenRef.current = null;
      setScreen(target);
    }
  }, [isAuthenticated, myProfile?.id, setScreen]);

  // Set document direction and language based on store
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
  }, [lang]);

  // Refresh ICE / TURN servers whenever user becomes authenticated
  useEffect(() => {
    if (isAuthenticated) {
      rtcService.refreshIceServers().catch(() => {});
    }
  }, [isAuthenticated]);

  // Lightweight visibility-aware Lounge unread & preview poller (paused when hidden, inside Lounge, inside Room, or privacy-locked)
  useEffect(() => {
    if (!isAuthenticated || !myProfile || currentScreen === 'lounge' || currentScreen === 'room' || isPrivacyLocked) {
      return;
    }

    let cancelled = false;
    const syncSummary = () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      fetchLoungeSummaryOnly()
        .then((res) => {
          if (!cancelled) {
            setLoungeSummaryState(res.unreadCount, res.lastMessage);
          }
        })
        .catch(() => {});
    };

    syncSummary();
    const timer = setInterval(syncSummary, 15_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncSummary();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isAuthenticated, myProfile?.id, currentScreen, isPrivacyLocked, setLoungeSummaryState]);

  // Lightweight visibility-aware Notifications summary poller (paused when hidden, inside Notifications, Room, or locked)
  useEffect(() => {
    if (!isAuthenticated || !myProfile || currentScreen === 'notifications' || currentScreen === 'room' || isPrivacyLocked) {
      return;
    }

    let cancelled = false;
    const syncNotifs = () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      fetchNotificationsSummary(true)
        .then((res) => {
          if (!cancelled) {
            setUnreadNotificationCount(res.unreadCount);
          }
        })
        .catch(() => {});
    };

    syncNotifs();
    const timer = setInterval(syncNotifs, 20_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncNotifs();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isAuthenticated, myProfile?.id, currentScreen, isPrivacyLocked, setUnreadNotificationCount]);

  // Client-side UI Privacy Lock inactivity auto-lock timer (never interrupts active room playback/calls)
  useEffect(() => {
    if (!isAuthenticated || !myProfile || isPrivacyLocked || currentScreen === 'room') return;
    const rec = loadPrivacyPinRecord();
    if (!rec?.enabled || !rec.inactivityMinutes || rec.inactivityMinutes <= 0) return;

    const timeoutMs = rec.inactivityMinutes * 60_000;
    let timer = window.setTimeout(() => setPrivacyLocked(true), timeoutMs);
    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setPrivacyLocked(true), timeoutMs);
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [isAuthenticated, myProfile?.id, isPrivacyLocked, currentScreen, setPrivacyLocked]);

  // Auto-dismiss global toast errors
  useEffect(() => {
    if (!toastError) return;
    const timer = setTimeout(() => setToastError(null), 3500);
    return () => clearTimeout(timer);
  }, [toastError, setToastError]);

  // Check initial session & profiles on load
  useEffect(() => {
    fetch('/api/profiles')
      .then((r) => {
        if (r.ok) {
          setAuthenticated(true);
          return r.json();
        } else {
          setAuthenticated(false);
          setScreen('gate');
          return null;
        }
      })
      .then((profiles) => {
        if (profiles) {
          setProfiles(profiles);
        }
      })
      .catch(() => {})
      .finally(() => setCheckingAuth(false));
  }, []);

  // Targeted partial refreshers on realtime sync events (no full /api/export)
  const refreshLibraryMetaOnly = () => {
    fetchLibraryMeta()
      .then((meta) => {
        if (meta) setPlaylistsMeta(meta);
      })
      .catch(() => {});
  };

  const refreshPlansOnly = () => {
    fetchPlansList()
      .then((plans) => {
        if (plans) setPlans(plans);
      })
      .catch(() => {});
  };

  const refreshContinueWatchingOnly = () => {
    fetchContinueWatching()
      .then((items) => {
        if (items) setContinueWatching(items);
      })
      .catch(() => {});
  };

  // Listen to WebSocket messages
  useEffect(() => {
    const unsub = socketService.subscribe((msg) => {
      if (msg.t === 'welcome') {
        if (msg.you?.id) {
          rtcService.setMyProfile(msg.you.id);
          setMyProfile(msg.you);
        }
        setProfiles(msg.profiles);
        setSeats(msg.seats);
        setSettings(msg.settings);
        setChat(msg.chat || []);
        setPlaylistsMeta(msg.playlistsMeta || []);
        setPlans(msg.plans || []);
        setContinueWatching(msg.continueWatching || []);
        if (Array.isArray(msg.nudges) && msg.nudges.length > 0) {
          setActiveNudge(msg.nudges[msg.nudges.length - 1]);
        }
        setIsTakenOver(false);
        rtcService.refreshIceServers().catch(() => {});
      } else if (msg.t === 'presence') {
        setSeats(msg.seats);
      } else if (msg.t === 'profiles.changed') {
        setProfiles(msg.profiles);
        const curId = useAppStore.getState().myProfile?.id;
        if (curId) {
          const updatedMe = msg.profiles.find((p) => p.id === curId);
          if (updatedMe) setMyProfile(updatedMe);
        }
      } else if (msg.t === 'settings.changed') {
        setSettings(msg.settings);
      } else if (msg.t === 'chat') {
        addChatMessage(msg.message);
      } else if (msg.t === 'typing') {
        setPartnerTyping(msg.on);
      } else if (msg.t === 'react') {
        addReaction(msg.pid, msg.emoji);
      } else if (msg.t === 'nudge') {
        setActiveNudge({
          id: Date.now(),
          fromId: msg.from,
          toId: (msg.from === 1 ? 2 : 1) as 1 | 2,
          ts: msg.ts,
          seen: false,
        });
      } else if (msg.t === 'hist.changed') {
        bumpHistoryRevision();
        refreshContinueWatchingOnly();
      } else if (msg.t === 'plan.changed') {
        refreshPlansOnly();
      } else if (msg.t === 'lib.changed') {
        bumpLibraryRevision();
        refreshLibraryMetaOnly();
      } else if (msg.t === 'error') {
        if (msg.code === 'rate_limited') {
          setToastError('تعداد پیام‌ها زیاد است؛ لطفاً چند لحظه صبر کنید.');
        } else if (msg.message) {
          setToastError(msg.message);
        }
      } else if (msg.t === 'taken_over') {
        setIsTakenOver(true);
      }
    });

    const unsubStatus = socketService.subscribeStatus((status) => {
      if (status === 'taken_over') {
        setIsTakenOver(true);
      }
    });

    return () => {
      unsub();
      unsubStatus();
    };
  }, []);

  if (checkingAuth) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#0A0A0F]">
        <div className="w-8 h-8 border-2 border-[#FF5C7A]/30 border-t-[#FF5C7A] rounded-full animate-spin" />
      </div>
    );
  }

  // Taken Over Screen
  if (isTakenOver) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center p-4 bg-[#0A0A0F] text-[#F2F2F7]">
        <div className="w-full max-w-sm p-6 rounded-3xl bg-[#13131A] border border-white/10 flex flex-col items-center text-center gap-4 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-[#F5B84B]/10 text-[#F5B84B] flex items-center justify-center">
            <AlertCircle className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold text-white">{t('takenOverMessage')}</h2>
          <p className="text-xs text-[#9B9BB0] leading-relaxed">
            این پروفایل در مرورگر یا دستگاه دیگری باز شده است. اگر می‌خواهید مجدداً در این دستگاه تماشا کنید، دکمه زیر را بزنید.
          </p>
          <button
            onClick={() => {
              setIsTakenOver(false);
              socketService.connect();
            }}
            className="w-full py-3 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-xs font-bold text-white flex items-center justify-center gap-2"
          >
            <RefreshCw className="w-4 h-4" />
            {t('useThisDeviceButton')}
          </button>
        </div>
      </div>
    );
  }

  // Not authenticated -> Gate screen
  if (!isAuthenticated) {
    return <GateScreen />;
  }

  // Authenticated but no profile chosen -> Profiles selection
  if (!myProfile) {
    return <ProfilesScreen />;
  }

  const isImmersiveRoom = currentScreen === 'room';

  return (
    <div className="min-h-dvh flex flex-col md:flex-row bg-[#0A0A0F] text-[#F2F2F7]">
      {/* Desktop Side Rail (Hidden in Immersive Room) */}
      {!isImmersiveRoom && (
        <aside className="hidden md:flex flex-col items-center justify-between w-20 py-6 border-e border-white/5 bg-[#13131A] shrink-0">
          <div className="flex flex-col items-center gap-6">
            <div className="w-12 h-12 rounded-2xl overflow-hidden bg-[#FF5C7A]/10 border border-[#FF5C7A]/30 flex items-center justify-center text-xl shadow-lg">
              {(myProfile as any).avatarUrl ? (
                <img
                  src={(myProfile as any).avatarUrl}
                  alt={myProfile.name}
                  loading="lazy"
                  className="w-full h-full object-cover"
                />
              ) : (
                myProfile.emoji || '🎬'
              )}
            </div>

            <nav className="flex flex-col gap-2">
              <button
                onClick={() => setScreen('home')}
                className={`p-3 rounded-2xl transition-all ${
                  currentScreen === 'home'
                    ? 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20'
                    : 'text-[#9B9BB0] hover:text-white hover:bg-white/5'
                }`}
                title={t('navHome')}
              >
                <Home className="w-5 h-5" />
              </button>

              <button
                onClick={() => setScreen('lounge')}
                className={`relative p-3 rounded-2xl transition-all cursor-pointer ${
                  currentScreen === 'lounge'
                    ? 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20'
                    : 'text-[#9B9BB0] hover:text-white hover:bg-white/5'
                }`}
                title={t('navLounge')}
              >
                <MessageSquareHeart className="w-5 h-5" />
                {loungeUnreadCount > 0 && currentScreen !== 'lounge' && (
                  <span className="font-timecode absolute -top-1 -end-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF5C7A] text-white text-[10px] font-bold flex items-center justify-center border-2 border-[#13131A]">
                    {lang === 'fa' && persianDigits ? toPersianDigits(loungeUnreadCount) : loungeUnreadCount}
                  </span>
                )}
              </button>

              <button
                onClick={() => setScreen('room')}
                className="p-3 rounded-2xl text-[#9B9BB0] hover:text-white hover:bg-white/5 transition-all cursor-pointer"
                title={t('navRoom')}
              >
                <Film className="w-5 h-5" />
              </button>

              <button
                onClick={() => setScreen('library')}
                className={`p-3 rounded-2xl transition-all cursor-pointer ${
                  currentScreen === 'library'
                    ? 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20'
                    : 'text-[#9B9BB0] hover:text-white hover:bg-white/5'
                }`}
                title={t('navLibrary')}
              >
                <FolderHeart className="w-5 h-5" />
              </button>

              <button
                onClick={() => setScreen('moments')}
                className={`p-3 rounded-2xl transition-all cursor-pointer ${
                  currentScreen === 'moments'
                    ? 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20'
                    : 'text-[#9B9BB0] hover:text-white hover:bg-white/5'
                }`}
                title={t('navMoments')}
              >
                <Sparkles className="w-5 h-5" />
              </button>

              <button
                onClick={() => setScreen('pitches')}
                className={`p-3 rounded-2xl transition-all cursor-pointer ${
                  currentScreen === 'pitches'
                    ? 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20'
                    : 'text-[#9B9BB0] hover:text-white hover:bg-white/5'
                }`}
                title={t('navPitches')}
              >
                <Flame className="w-5 h-5" />
              </button>

              <button
                onClick={() => setScreen('calendar')}
                className={`p-3 rounded-2xl transition-all cursor-pointer ${
                  currentScreen === 'calendar'
                    ? 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20'
                    : 'text-[#9B9BB0] hover:text-white hover:bg-white/5'
                }`}
                title={t('navCalendar')}
              >
                <Calendar className="w-5 h-5" />
              </button>

              <button
                onClick={() => setScreen('reviews')}
                className={`p-3 rounded-2xl transition-all cursor-pointer ${
                  currentScreen === 'reviews'
                    ? 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20'
                    : 'text-[#9B9BB0] hover:text-white hover:bg-white/5'
                }`}
                title={t('navReviews')}
              >
                <Lock className="w-5 h-5" />
              </button>

              <button
                onClick={() => setScreen('wrapped')}
                className={`p-3 rounded-2xl transition-all cursor-pointer ${
                  currentScreen === 'wrapped'
                    ? 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20'
                    : 'text-[#9B9BB0] hover:text-white hover:bg-white/5'
                }`}
                title={t('navWrapped')}
              >
                <BarChart3 className="w-5 h-5" />
              </button>

              <button
                onClick={() => setScreen('notifications')}
                className={`relative p-3 rounded-2xl transition-all cursor-pointer ${
                  currentScreen === 'notifications'
                    ? 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20'
                    : 'text-[#9B9BB0] hover:text-white hover:bg-white/5'
                }`}
                title={t('navNotifications')}
              >
                <Bell className="w-5 h-5" />
                {unreadNotificationCount > 0 && currentScreen !== 'notifications' && (
                  <span className="font-timecode absolute -top-1 -end-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF5C7A] text-white text-[10px] font-bold flex items-center justify-center border-2 border-[#13131A]">
                    {lang === 'fa' && persianDigits ? toPersianDigits(unreadNotificationCount) : unreadNotificationCount}
                  </span>
                )}
              </button>
            </nav>
          </div>

          <button
            onClick={() => setScreen('settings')}
            className={`p-3 rounded-2xl transition-all cursor-pointer ${
              currentScreen === 'settings'
                ? 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20'
                : 'text-[#9B9BB0] hover:text-white hover:bg-white/5'
            }`}
            title={t('navSettings')}
          >
            <Settings className="w-5 h-5" />
          </button>
        </aside>
      )}

      {/* Main View Area */}
      <main className="flex-1 flex flex-col overflow-y-auto pb-24 md:pb-0">
        {currentScreen === 'home' && <HomeScreen />}
        {currentScreen === 'room' && <RoomScreen />}
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center py-20">
              <div className="w-8 h-8 border-2 border-[#FF5C7A]/30 border-t-[#FF5C7A] rounded-full animate-spin" />
            </div>
          }
        >
          {currentScreen === 'lounge' && <LoungeScreen />}
          {currentScreen === 'library' && <LibraryScreen />}
          {currentScreen === 'moments' && <MomentsScreen />}
          {currentScreen === 'pitches' && <PitchesScreen />}
          {currentScreen === 'calendar' && <CalendarScreen />}
          {currentScreen === 'reviews' && <BlindReviewsScreen />}
          {currentScreen === 'wrapped' && <WrappedScreen />}
          {currentScreen === 'notifications' && <NotificationsScreen />}
          {currentScreen === 'settings' && <SettingsSheet />}
        </Suspense>
      </main>

      {/* Mobile Bottom Tab Bar (Hidden in Immersive Room) */}
      {!isImmersiveRoom && (
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 pb-safe bg-[#0D0D14]/92 backdrop-blur-xl border-t border-white/10 px-2 pt-1.5 flex items-center justify-around shadow-2xl">
          <button
            onClick={() => setScreen('home')}
            className={`flex flex-col items-center justify-center gap-1 py-1 px-2.5 rounded-2xl min-w-[52px] transition-all cursor-pointer ${
              currentScreen === 'home' ? 'text-[#FF5C7A] font-bold scale-105' : 'text-[#9B9BB0] hover:text-white'
            }`}
          >
            <Home className="w-5 h-5" />
            <span className="text-[10px] tracking-tight">{t('navHome')}</span>
          </button>

          <button
            onClick={() => setScreen('lounge')}
            className={`relative flex flex-col items-center justify-center gap-1 py-1 px-2.5 rounded-2xl min-w-[52px] transition-all cursor-pointer ${
              currentScreen === 'lounge' ? 'text-[#FF5C7A] font-bold scale-105' : 'text-[#9B9BB0] hover:text-white'
            }`}
          >
            <div className="relative">
              <MessageSquareHeart className="w-5 h-5" />
              {loungeUnreadCount > 0 && currentScreen !== 'lounge' && (
                <span className="font-timecode absolute -top-1.5 -end-2 min-w-[16px] h-4 px-1 rounded-full bg-[#FF5C7A] text-white text-[9px] font-bold flex items-center justify-center">
                  {loungeUnreadCount > 9 ? '9+' : loungeUnreadCount}
                </span>
              )}
            </div>
            <span className="text-[10px] tracking-tight">{t('navLounge')}</span>
          </button>

          {/* Elevated Centerpiece for Movie Room */}
          <button
            onClick={() => setScreen('room')}
            className="flex flex-col items-center justify-center -mt-5 group cursor-pointer focus:outline-none"
            aria-label={t('navRoom')}
          >
            <div className="w-[52px] h-[52px] rounded-2xl bg-gradient-to-tr from-[#FF5C7A] to-[#FFA3B5] text-white flex items-center justify-center shadow-lg shadow-[#FF5C7A]/35 border-[3px] border-[#0A0A0F] group-active:scale-90 transition-transform">
              <Film className="w-6 h-6 fill-white/20" />
            </div>
            <span className="text-[10px] font-bold text-[#FF5C7A] mt-0.5">{t('navRoom')}</span>
          </button>

          <button
            onClick={() => setScreen('library')}
            className={`flex flex-col items-center justify-center gap-1 py-1 px-2.5 rounded-2xl min-w-[52px] transition-all cursor-pointer ${
              currentScreen === 'library' ? 'text-[#FF5C7A] font-bold scale-105' : 'text-[#9B9BB0] hover:text-white'
            }`}
          >
            <FolderHeart className="w-5 h-5" />
            <span className="text-[10px] tracking-tight">{t('navLibrary')}</span>
          </button>

          <button
            onClick={() => setScreen('settings')}
            className={`flex flex-col items-center justify-center gap-1 py-1 px-2.5 rounded-2xl min-w-[52px] transition-all cursor-pointer ${
              currentScreen === 'settings' ? 'text-[#FF5C7A] font-bold scale-105' : 'text-[#9B9BB0] hover:text-white'
            }`}
          >
            <Settings className="w-5 h-5" />
            <span className="text-[10px] tracking-tight">{t('navSettings')}</span>
          </button>
        </nav>
      )}

      {/* Global Toast Error */}
      {toastError && (
        <div className="fixed top-4 start-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded-2xl bg-[#FF6B6B] text-white text-xs font-bold shadow-2xl flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{toastError}</span>
        </div>
      )}

      {/* Global Modals */}
      <WhatToWatchSheet />
      <SubtitlesModal />

      {/* Client-Side Privacy Lock Neutral Overlay */}
      {isPrivacyLocked && loadPrivacyPinRecord() && (
        <PrivacyLockOverlay onUnlock={() => setPrivacyLocked(false)} />
      )}
    </div>
  );
}
