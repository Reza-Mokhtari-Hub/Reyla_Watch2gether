import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Mic,
  MicOff,
  Video,
  VideoOff,
  MessageSquare,
  Smile,
  Subtitles,
  Tv,
  Coffee,
  Maximize,
  Minimize,
  RefreshCw,
  Home,
  Settings,
  Send,
  X,
  Sparkles,
  Film,
  Camera,
  CornerDownRight,
  Eye,
  EyeOff,
  Bug,
  AlertTriangle,
  HardDrive,
  WifiOff,
} from 'lucide-react';
import { useI18n, formatTimecode } from '../../i18n';
import { useAppStore } from '../../store';
import { socketService, type SocketStatus } from '../../net/socket';
import { clientClock } from '../../net/clock';
import { rtcService, type RtcConnectionQuality, type RtcDebugStats } from '../../net/rtc';
import { syncClient, type SyncClientState } from '../../player/syncClient';
import { HtmlVideoAdapter, YouTubeAdapter, type PlayerAdapter } from '../../player/adapters';
import { subtitleManager, type SubtitleMeta } from '../../player/subtitles';
import type { SubtitleCue } from '../../../shared/validate';

const REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '👏', '🔥'];

// Sample high-quality non-DRM demo movies for instant 1-click playback
const SAMPLE_MOVIES = [
  {
    title: 'انیمیشن خرگوش بزرگ (Big Buck Bunny)',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
    kind: 'url' as const,
    duration: 596,
  },
  {
    title: 'انیمیشن سینتل (Sintel Open Movie)',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
    kind: 'url' as const,
    duration: 888,
  },
  {
    title: 'اشک‌های پولادین (Tears of Steel)',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
    kind: 'url' as const,
    duration: 734,
  },
];

export const RoomScreen: React.FC = () => {
  const { t, lang } = useI18n();
  const {
    myProfile,
    profiles,
    seats,
    settings,
    chat,
    unreadChatCount,
    isChatOpen,
    partnerTyping,
    reactions,
    setScreen,
    setChatOpen,
    setShowWhatToWatch,
    setShowSubtitlesModal,
    pendingLocalFile,
    setPendingLocalFile,
    showRtcDebugPanel,
    setShowRtcDebugPanel,
  } = useAppStore();

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const ytContainerRef = useRef<HTMLDivElement>(null);
  const localCamVideoRef = useRef<HTMLVideoElement>(null);
  const remoteCamVideoRef = useRef<HTMLVideoElement>(null);
  const adapterRef = useRef<PlayerAdapter | null>(null);

  const [adapter, setAdapter] = useState<PlayerAdapter | null>(null);
  const [syncState, setSyncState] = useState<SyncClientState>(syncClient.getState());
  const [socketStatus, setSocketStatus] = useState<SocketStatus>(socketService.getStatus());

  // UI Autohide state
  const [controlsVisible, setControlsVisible] = useState(true);
  const autohideTimerRef = useRef<any>(null);

  // Audio / Mic / Speaking state
  const [micLive, setMicLive] = useState(false);
  const [micMuted, setMicMuted] = useState(true);
  const [mySpeaking, setMySpeaking] = useState(false);
  const [partnerSpeaking, setPartnerSpeaking] = useState(false);
  const [isDucking, setIsDucking] = useState(false);
  const duckReleaseTimerRef = useRef<any>(null);
  const [mutedWarningToast, setMutedWarningToast] = useState(false);
  const [cameraErrorToast, setCameraErrorToast] = useState<string | null>(null);
  const [rtcQuality, setRtcQuality] = useState<RtcConnectionQuality>('good');
  const [rtcDebug, setRtcDebug] = useState<RtcDebugStats>(rtcService.getDebugStats());
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const [liveScreenAudioBlocked, setLiveScreenAudioBlocked] = useState(false);
  const [attachedFileForMediaId, setAttachedFileForMediaId] = useState<number | null>(null);

  // Camera & Screen share state
  const [camActive, setCamActive] = useState(Boolean(rtcService.getLocalCameraStream()));
  const [localCamStream, setLocalCamStream] = useState<MediaStream | null>(rtcService.getLocalCameraStream());
  const [remoteCamStream, setRemoteCamStream] = useState<MediaStream | null>(rtcService.getRemoteCameraStream());
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(rtcService.getLocalScreenStream());
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(rtcService.getRemoteScreenStream());
  const [camBubbleSize, setCamBubbleSize] = useState<'sm' | 'md' | 'lg'>('md');
  const [camCorner, setCamCorner] = useState<'top-start' | 'top-end' | 'bottom-start' | 'bottom-end'>('top-end');
  const [hidePartnerCamLocally, setHidePartnerCamLocally] = useState(false);

  // Video element volume & seeking
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [isDraggingSeek, setIsDraggingSeek] = useState(false);
  const [dragSeekPos, setDragSeekPos] = useState(0);

  // Fullscreen
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Subtitles
  const [currentCue, setCurrentCue] = useState<SubtitleCue | null>(null);
  const [subtitleMeta, setSubtitleMeta] = useState<SubtitleMeta>(subtitleManager.getMeta());
  const [sharedSubToast, setSharedSubToast] = useState<string | null>(null);
  const lastSharedSubVerRef = useRef<number>(subtitleManager.getMeta().sharedVersion);

  // Chat input
  const [chatInput, setChatInput] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const chatMessagesEndRef = useRef<HTMLDivElement>(null);

  // Partner profile
  const partnerFallbackName = myProfile?.id === 1 ? 'پروفایل ۲' : 'پروفایل ۱';
  const partnerFallbackEmoji = myProfile?.id === 1 ? '🌸' : '🎬';
  const partnerProfile = profiles.find((p) => p.id !== myProfile?.id);
  const partnerName = partnerProfile?.name || partnerFallbackName;
  const partnerEmoji = partnerProfile?.emoji || partnerFallbackEmoji;
  const partnerSeat = partnerProfile ? seats[partnerProfile.id] : null;

  // Track WebSocket connectivity
  useEffect(() => {
    return socketService.subscribeStatus(setSocketStatus);
  }, []);

  // Initialize WebRTC Voice & Camera listeners (initAudio MUST finish before startCall to avoid recvonly race)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const success = await rtcService.initAudio(true);
      if (cancelled) return;
      setMicLive(success);
      setMicMuted(!rtcService.isMicEnabled());
      await rtcService.startCall();
    })();

    const unsubRtc = rtcService.addListener({
      onMySpeaking: (speaking) => setMySpeaking(speaking),
      onPartnerSpeaking: (speaking) => setPartnerSpeaking(speaking),
      onMutedTalking: () => {
        setMutedWarningToast(true);
        setTimeout(() => setMutedWarningToast(false), 3500);
      },
      onCameraError: (err) => {
        setCameraErrorToast(err);
        setTimeout(() => setCameraErrorToast(null), 4000);
      },
      onLocalCameraChange: (stream) => {
        setLocalCamStream(stream);
        setCamActive(Boolean(stream));
      },
      onRemoteCameraChange: (stream) => {
        setRemoteCamStream(stream);
      },
      onLocalScreenChange: (stream) => {
        setLocalScreenStream(stream);
      },
      onLocalScreenEnded: () => {
        const curMedia = syncClient.getState().media;
        if (curMedia?.kind === 'screen' && curMedia.streamerId === useAppStore.getState().myProfile?.id) {
          socketService.send({ t: 'cmd.media', media: null });
        }
      },
      onRemoteScreenChange: (stream) => {
        setRemoteScreenStream(stream);
      },
      onScreenError: (err) => {
        setCameraErrorToast(err);
        setTimeout(() => setCameraErrorToast(null), 4000);
      },
      onQualityChange: (q) => setRtcQuality(q),
      onDebugStats: (stats) => setRtcDebug(stats),
      onAudioBlockedChange: (blocked) => setAudioPlaybackBlocked(blocked),
    });

    return () => {
      cancelled = true;
      unsubRtc();
    };
  }, []);

  // Professional Smooth Audio Ducking Engine
  useEffect(() => {
    const duckEnabled = settings.autoDuckMovie ?? true;
    if (!duckEnabled) {
      setIsDucking(false);
      return;
    }

    const someoneSpeaking = mySpeaking || partnerSpeaking;

    if (someoneSpeaking) {
      if (duckReleaseTimerRef.current) {
        clearTimeout(duckReleaseTimerRef.current);
        duckReleaseTimerRef.current = null;
      }
      setIsDucking(true);
    } else if (isDucking) {
      // Hold ducking for 700ms after speech stops to avoid volume bouncing between words
      if (!duckReleaseTimerRef.current) {
        duckReleaseTimerRef.current = setTimeout(() => {
          setIsDucking(false);
          duckReleaseTimerRef.current = null;
        }, 700);
      }
    }
  }, [mySpeaking, partnerSpeaking, settings.autoDuckMovie, isDucking]);

  // Smooth Volume Ramping loop (Interpolates audio volume smoothly over ~250ms)
  useEffect(() => {
    const duckFactor = (settings.duckVolumePercent ?? 30) / 100;
    const baseVolume = isMuted ? 0 : volume;
    const targetVolume = isDucking ? baseVolume * duckFactor : baseVolume;

    let animId: number;
    const ramp = () => {
      let needsRamp = false;
      if (videoRef.current) {
        const cur = videoRef.current.volume;
        const diff = targetVolume - cur;
        if (Math.abs(diff) > 0.02) {
          videoRef.current.volume = Math.max(0, Math.min(1, cur + diff * 0.25));
          needsRamp = true;
        } else {
          videoRef.current.volume = targetVolume;
        }
      }

      if (adapter) {
        adapter.setVolume(targetVolume);
      }

      if (needsRamp) {
        animId = requestAnimationFrame(ramp);
      }
    };

    animId = requestAnimationFrame(ramp);
    return () => cancelAnimationFrame(animId);
  }, [isDucking, volume, isMuted, settings.duckVolumePercent, adapter]);

  // Sync client subscription
  useEffect(() => {
    const unsubSync = syncClient.subscribe((state) => {
      setSyncState(state);
    });
    return () => unsubSync();
  }, []);

  // Subtitle cue & style/meta subscription
  useEffect(() => {
    const unsubSub = subtitleManager.subscribe((cue) => {
      setCurrentCue(cue);
    });
    const unsubMeta = subtitleManager.subscribeMeta((meta) => {
      setSubtitleMeta(meta);
      if (meta.sharedVersion > lastSharedSubVerRef.current) {
        lastSharedSubVerRef.current = meta.sharedVersion;
        setSharedSubToast(meta.fileName || 'زیرنویس مشترک');
        setTimeout(() => setSharedSubToast(null), 3500);
      }
    });
    return () => {
      unsubSub();
      unsubMeta();
    };
  }, []);

  // Attach local camera stream to local preview video element
  useEffect(() => {
    const el = localCamVideoRef.current;
    if (el && localCamStream) {
      if (el.srcObject !== localCamStream) {
        el.srcObject = localCamStream;
      }
      el.play().catch(() => {});
    }
  }, [localCamStream]);

  // Attach remote camera stream to remote video element and re-play on track unmute
  useEffect(() => {
    const el = remoteCamVideoRef.current;
    if (!el || !remoteCamStream || hidePartnerCamLocally) return;
    if (el.srcObject !== remoteCamStream) {
      el.srcObject = remoteCamStream;
    }
    el.play().catch(() => {});

    const vTrack = remoteCamStream.getVideoTracks()[0];
    if (!vTrack) return;
    const handleUnmute = () => {
      if (remoteCamVideoRef.current) {
        remoteCamVideoRef.current.play().catch(() => {});
      }
    };
    vTrack.addEventListener('unmute', handleUnmute);
    return () => {
      vTrack.removeEventListener('unmute', handleUnmute);
    };
  }, [remoteCamStream, hidePartnerCamLocally]);

  // Attach local or remote screen share stream cleanly whenever active media is screen/stream
  useEffect(() => {
    const media = syncState.media;
    if (!media || (media.kind !== 'screen' && media.kind !== 'stream')) return;
    if (!(adapter instanceof HtmlVideoAdapter)) return;

    if (media.streamerId === myProfile?.id) {
      adapter.setLiveStream(localScreenStream, true);
    } else {
      adapter.setLiveStream(remoteScreenStream, false);
    }
  }, [adapter, localScreenStream, remoteScreenStream, syncState.media?.id, syncState.media?.kind, syncState.media?.streamerId, myProfile?.id]);

  // Ensure local screen capture stops ONLY when room transitions AWAY from screen share
  const prevMediaKindRef = useRef<string | undefined>(syncState.media?.kind);
  useEffect(() => {
    const prevKind = prevMediaKindRef.current;
    const nextKind = syncState.media?.kind;
    prevMediaKindRef.current = nextKind;
    if (prevKind === 'screen' && nextKind !== 'screen' && localScreenStream) {
      rtcService.stopScreenShare();
    }
  }, [syncState.media?.kind, localScreenStream]);

  // Auto-scroll chat drawer when messages arrive or drawer opens
  useEffect(() => {
    if (isChatOpen) {
      chatMessagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chat.length, isChatOpen]);

  // Initialize or swap PlayerAdapter cleanly when media changes
  useEffect(() => {
    const media = syncState.media;
    if (!media) {
      syncClient.setAdapter(null);
      adapterRef.current = null;
      setAdapter(null);
      setCurrentTime(0);
      setDuration(0);
      setBufferedEnd(0);
      if (videoRef.current) {
        videoRef.current.pause();
        videoRef.current.removeAttribute('src');
        videoRef.current.srcObject = null;
      }
      return;
    }

    let created: PlayerAdapter | null = null;
    syncClient.setMediaError(null);
    setCurrentTime(0);
    setDuration(media.duration || 0);
    setBufferedEnd(0);

    if (media.kind === 'youtube') {
      const yt = new YouTubeAdapter('yt-player-container', {
        onBuffering: (b) => syncClient.onBufferingEvent(b),
        onEnded: () => socketService.send({ t: 'sync.ended', mediaId: syncClient.getState().playback.mediaId }),
        onReady: () => syncClient.reportReady(true),
        onError: (err) => syncClient.setMediaError(err),
      });
      created = yt;
      adapterRef.current = yt;
      setAdapter(yt);
      syncClient.setAdapter(yt);
      yt.load(media);
    } else if (videoRef.current) {
      const htmlAdapter = new HtmlVideoAdapter(videoRef.current, {
        onBuffering: (b) => syncClient.onBufferingEvent(b),
        onEnded: () => socketService.send({ t: 'sync.ended', mediaId: syncClient.getState().playback.mediaId }),
        onReady: () => syncClient.reportReady(true),
        onDurationChange: (d) => setDuration(d),
        onError: (err) => syncClient.setMediaError(err),
        onLiveAudioBlocked: (blocked) => setLiveScreenAudioBlocked(blocked),
      });
      created = htmlAdapter;
      adapterRef.current = htmlAdapter;
      setAdapter(htmlAdapter);
      syncClient.setAdapter(htmlAdapter);

      if (media.kind === 'file') {
        const pending = useAppStore.getState().pendingLocalFile;
        if (pending) {
          htmlAdapter.attachLocalFile(pending.file);
          setAttachedFileForMediaId(media.id);
          setPendingLocalFile(null);
        } else {
          setAttachedFileForMediaId(null);
        }
      } else {
        htmlAdapter.load(media);
      }
    }

    return () => {
      syncClient.setAdapter(null);
      if (created) {
        created.destroy();
      }
      if (adapterRef.current === created) {
        adapterRef.current = null;
      }
    };
  }, [syncState.media?.id, syncState.media?.kind, syncState.media?.url, syncState.media?.ytId]);

  // Animation frame loop for smooth seekbar updates (<= 10Hz)
  useEffect(() => {
    let animId: number;
    let lastUpdate = 0;

    const tick = (now: number) => {
      if (now - lastUpdate >= 100) {
        lastUpdate = now;
        if (adapter && !isDraggingSeek) {
          const t = adapter.getTime();
          const d = adapter.getDuration();
          const b = adapter.getBufferedEnd();
          setCurrentTime(t);
          if (d > 0) setDuration(d);
          setBufferedEnd(b);
          subtitleManager.updateTime(t);
        }
      }
      animId = requestAnimationFrame(tick);
    };

    animId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animId);
  }, [adapter, isDraggingSeek]);

  // Autohide controls after 3 seconds of inactivity while playing
  const resetAutohideTimer = useCallback(() => {
    setControlsVisible(true);
    if (autohideTimerRef.current) clearTimeout(autohideTimerRef.current);

    if (syncState.playback.phase === 'playing' && !isChatOpen) {
      autohideTimerRef.current = setTimeout(() => {
        setControlsVisible(false);
      }, 3000);
    }
  }, [syncState.playback.phase, isChatOpen]);

  useEffect(() => {
    if (syncState.playback.phase !== 'playing') {
      setControlsVisible(true);
      if (autohideTimerRef.current) clearTimeout(autohideTimerRef.current);
    } else {
      resetAutohideTimer();
    }
  }, [syncState.playback.phase, resetAutohideTimer]);

  const isLiveMedia = syncState.media?.kind === 'screen' || syncState.media?.kind === 'stream';

  const seekByDelta = useCallback(
    (delta: number) => {
      if (isLiveMedia) return;
      const raw = currentTime + delta;
      const clamped = duration > 0 ? Math.min(duration, Math.max(0, raw)) : Math.max(0, raw);
      syncClient.userSeek(clamped);
    },
    [isLiveMedia, currentTime, duration]
  );

  // Keyboard shortcuts (disabled when typing)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        if (showEmojiPicker) setShowEmojiPicker(false);
        if (isChatOpen) setChatOpen(false);
        return;
      }

      const activeTag = document.activeElement?.tagName.toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea') return;

      if (e.code === 'Space' || e.code === 'KeyK') {
        e.preventDefault();
        if (syncState.playback.phase === 'playing') syncClient.userPause();
        else syncClient.userPlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        seekByDelta(-10);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        seekByDelta(10);
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        toggleMic();
      } else if (e.code === 'KeyC') {
        e.preventDefault();
        setChatOpen(!isChatOpen);
      } else if (e.code === 'KeyF') {
        e.preventDefault();
        toggleFullscreen();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [syncState.playback.phase, seekByDelta, isChatOpen, showEmojiPicker, micMuted]);

  // Bulletproof Microphone Toggle
  const toggleMic = async () => {
    const res = await rtcService.toggleMic();
    setMicLive(res.active);
    setMicMuted(res.muted);
  };

  // Bulletproof Camera Toggle
  const toggleCamera = async () => {
    const active = await rtcService.toggleCamera();
    setCamActive(active);
  };

  const toggleFullscreen = () => {
    if (!containerRef.current) return;

    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => {
        setIsFullscreen(true);
      }).catch(() => {
        setIsFullscreen(true);
      });
    } else {
      document.exitFullscreen().then(() => {
        setIsFullscreen(false);
      }).catch(() => {
        setIsFullscreen(false);
      });
    }
  };

  const sendReaction = (emoji: string) => {
    socketService.send({ t: 'react', emoji });
  };

  const handleSendChat = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!chatInput.trim()) return;

    socketService.send({
      t: 'chat.send',
      cid: `c_${Date.now()}`,
      text: chatInput.trim(),
    });

    setChatInput('');
    socketService.send({ t: 'chat.typing', on: false });
  };

  const handleSeekCommit = (pos: number) => {
    setIsDraggingSeek(false);
    syncClient.userSeek(pos);
  };

  const loadSampleMovie = (sample: typeof SAMPLE_MOVIES[0]) => {
    socketService.send({
      t: 'cmd.media',
      media: {
        id: 0,
        kind: sample.kind,
        title: sample.title,
        url: sample.url,
        duration: sample.duration,
      },
      autoplay: true,
      startPos: 0,
    });
  };

  const subtitleStyle = subtitleMeta.style;

  // Corner positioning for camera bubble
  const getCornerClass = () => {
    switch (camCorner) {
      case 'top-start':
        return 'top-14 sm:top-16 start-3 sm:start-4';
      case 'bottom-start':
        return 'bottom-44 sm:bottom-24 start-3 sm:start-4';
      case 'bottom-end':
        return 'bottom-44 sm:bottom-24 end-3 sm:end-4';
      case 'top-end':
      default:
        return 'top-14 sm:top-16 end-3 sm:end-4';
    }
  };

  const getBubbleWidth = () => {
    switch (camBubbleSize) {
      case 'sm':
        return 'w-24 sm:w-28';
      case 'lg':
        return 'w-48 sm:w-60';
      case 'md':
      default:
        return 'w-36 sm:w-44';
    }
  };

  return (
    <div
      ref={containerRef}
      onMouseMove={resetAutohideTimer}
      onTouchStart={resetAutohideTimer}
      className={`relative w-full h-full bg-[#0A0A0F] text-[#F2F2F7] flex flex-col overflow-hidden select-none ${
        isFullscreen ? 'fixed inset-0 z-50' : 'min-h-[calc(100dvh-4rem)] md:min-h-dvh'
      }`}
    >
      {/* Autoplay blocker overlay ("Tap to join") */}
      {syncState.needsAutoplayClick && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm">
          <button
            onClick={() => syncClient.unlockAutoplay()}
            className="px-6 py-3.5 rounded-2xl bg-[#FF5C7A] text-white text-base font-bold shadow-2xl shadow-[#FF5C7A]/50 flex items-center gap-3 animate-pulse"
          >
            <Play className="w-5 h-5 fill-white" />
            برای شروع هماهنگ ضربه بزنید (Tap to join)
          </button>
        </div>
      )}

      {/* Synced 3-2-1 Countdown Overlay */}
      {syncState.countdown !== null && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-black/60 backdrop-blur-md pointer-events-none">
          <span className="text-8xl font-black text-[#FF5C7A] animate-ping">
            {syncState.countdown}
          </span>
          <span className="text-sm font-bold text-white/80 mt-4">{t('startingTogether')}</span>
        </div>
      )}

      {/* Coffee Break Banner */}
      {syncState.playback.breakBy && (
        <div className="absolute top-16 inset-x-4 z-40 max-w-md mx-auto p-3.5 sm:p-4 rounded-2xl bg-[#1B1B25]/95 border border-[#F5B84B]/40 backdrop-blur-md flex items-center justify-between gap-3 shadow-2xl">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-2xl shrink-0">☕</span>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#F5B84B]">{t('coffeeBreak')}</p>
              <p className="text-xs text-[#F2F2F7]/90 truncate">
                {syncState.playback.breakBy === myProfile?.id
                  ? 'شما استراحت زدید'
                  : `${partnerName} ${t('coffeeBreakBy')}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => socketService.send({ t: 'cmd.break', on: false })}
            className="min-h-[44px] px-4 rounded-xl bg-[#3DD68C] hover:bg-[#3DD68C]/90 active:scale-95 text-xs font-bold text-black shrink-0 cursor-pointer transition-transform"
          >
            {t('imBack')}
          </button>
        </div>
      )}

      {/* Buffer/Stall Hold Banner */}
      {syncState.waitingPartner && (
        <div className="absolute top-16 inset-x-4 z-40 max-w-sm mx-auto p-3.5 rounded-2xl bg-[#13131A]/95 border border-white/10 backdrop-blur-md flex items-center justify-between shadow-xl">
          <div className="flex items-center gap-2.5">
            <div className="w-4 h-4 border-2 border-[#FF5C7A]/30 border-t-[#FF5C7A] rounded-full animate-spin" />
            <span className="text-xs text-[#F2F2F7]">{t('waitingForLoad')}</span>
          </div>
          <button
            onClick={() => syncClient.userContinue()}
            className="text-[11px] font-bold text-[#FF5C7A] hover:underline"
          >
            {t('continueWithoutWaiting')}
          </button>
        </div>
      )}

      {/* Audio Playback Blocked Pill (Mobile Safari/Chrome autoplay guard) */}
      {audioPlaybackBlocked && (
        <div className="absolute top-16 start-1/2 -translate-x-1/2 z-50">
          <button
            onClick={() => rtcService.unlockAudio()}
            className="px-4 py-2 rounded-full bg-[#3DD68C] text-black text-xs font-bold shadow-xl flex items-center gap-2 animate-bounce cursor-pointer"
          >
            <Volume2 className="w-4 h-4" />
            برای شنیدن صدای {partnerName} ضربه بزنید
          </button>
        </div>
      )}

      {/* Screen-share Live Audio Autoplay Blocked Pill */}
      {liveScreenAudioBlocked && isLiveMedia && (
        <div className="absolute top-28 start-1/2 -translate-x-1/2 z-50">
          <button
            onClick={() => {
              if (adapterRef.current instanceof HtmlVideoAdapter) {
                adapterRef.current.unmuteLiveStream();
              }
            }}
            className="px-4 py-2 rounded-full bg-[#38BDF8] text-black text-xs font-bold shadow-xl flex items-center gap-2 animate-bounce cursor-pointer"
          >
            <Volume2 className="w-4 h-4" />
            باز کردن صدای اشتراک صفحه
          </button>
        </div>
      )}

      {/* Partner Shared Subtitles Toast */}
      {sharedSubToast && (
        <div className="absolute top-20 start-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#3DD68C] text-black text-xs font-bold shadow-xl flex items-center gap-2">
          <Subtitles className="w-4 h-4" />
          <span>زیرنویس «{sharedSubToast}» از طرف {partnerName} فعال شد ✓</span>
        </div>
      )}

      {/* Up Next Auto-Advance Banner */}
      {syncState.upNext && (
        <div className="absolute bottom-28 sm:bottom-24 end-4 start-4 sm:start-auto sm:w-80 z-40 p-4 rounded-2xl bg-[#13131A]/95 border border-[#FF5C7A]/40 backdrop-blur-xl shadow-2xl flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-[#FF5C7A]">قسمت / ویدیوی بعدی</span>
            {syncState.upNextCountdown !== null && (
              <span className="text-[11px] font-timecode px-2 py-0.5 rounded-full bg-[#FF5C7A]/20 text-[#FF5C7A] font-bold tabular-nums">
                {syncState.upNextCountdown}s
              </span>
            )}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-white truncate">
              {syncState.upNext.title || 'ویدیوی بعدی صف'}
            </p>
            {syncState.upNext.season && syncState.upNext.episode && (
              <span className="text-[10px] text-[#38BDF8] font-mono">
                S{String(syncState.upNext.season).padStart(2, '0')}E{String(syncState.upNext.episode).padStart(2, '0')}
              </span>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => syncClient.userCancelNext()}
              className="flex-1 min-h-[40px] rounded-xl bg-white/10 hover:bg-white/15 text-xs text-[#9B9BB0] hover:text-white font-semibold cursor-pointer"
            >
              لغو
            </button>
            <button
              type="button"
              onClick={() => syncClient.userPlayNext()}
              className="flex-1 min-h-[40px] rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-xs text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-white" />
              پخش الان
            </button>
          </div>
        </div>
      )}

      {/* WebSocket Reconnecting Pill */}
      {socketStatus !== 'connected' && (
        <div className="absolute top-16 end-4 z-40 px-3 py-1.5 rounded-full bg-[#F5B84B]/20 border border-[#F5B84B]/40 text-[#F5B84B] text-[11px] font-bold flex items-center gap-1.5 backdrop-blur-md">
          <WifiOff className="w-3.5 h-3.5" />
          <span>در حال اتصال مجدد…</span>
        </div>
      )}

      {/* WebRTC ICE Failed Pill (shown ONLY when partner is online and ICE fails) */}
      {partnerSeat?.online && rtcDebug.iceConnectionState === 'failed' && (
        <div className="absolute top-28 start-1/2 -translate-x-1/2 z-40">
          <button
            onClick={() => rtcService.rebuildPeerConnection()}
            className="px-4 py-1.5 rounded-full bg-[#FF6B6B]/90 hover:bg-[#FF6B6B] text-white text-[11px] font-bold shadow-xl flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>
              {rtcDebug.turnConfigured
                ? 'اتصال تماس قطع شد — تلاش مجدد'
                : 'تماس با اینترنت متفاوت مسدود شد (تنظیم TURN لازم است)'}
            </span>
          </button>
        </div>
      )}

      {/* Muted Warning Toast */}
      {mutedWarningToast && (
        <div className="absolute top-20 start-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#FF6B6B] text-white text-xs font-bold shadow-xl flex items-center gap-2">
          <MicOff className="w-4 h-4" />
          {t('micMutedWarning')}
        </div>
      )}

      {/* Camera Error Toast */}
      {cameraErrorToast && (
        <div className="absolute top-20 start-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#FF6B6B] text-white text-xs font-bold shadow-xl flex items-center gap-2">
          <VideoOff className="w-4 h-4" />
          {cameraErrorToast}
        </div>
      )}

      {/* Floating Emoji Reactions Layer */}
      <div className="absolute inset-0 pointer-events-none z-30 overflow-hidden">
        {reactions.map((r) => (
          <div
            key={r.id}
            className="absolute bottom-20 end-8 text-4xl animate-[floatUp_2.5s_ease-out_forwards]"
            style={{
              right: `${r.offsetPx}px`,
            }}
          >
            {r.emoji}
          </div>
        ))}
      </div>

      {/* --------------------------------------------------------- */}
      {/* CAMERA BUBBLE (Section 14.7) */}
      {/* --------------------------------------------------------- */}
      {(localCamStream || (remoteCamStream && !hidePartnerCamLocally)) && (
        <div
          className={`absolute z-30 ${getCornerClass()} ${getBubbleWidth()} flex flex-col gap-2 rounded-2xl p-2 glass-panel shadow-2xl transition-all border border-white/10`}
        >
          {/* Header controls for bubble */}
          <div className="flex items-center justify-between text-[11px] text-[#9B9BB0] px-1">
            <span className="flex items-center gap-1 font-bold text-white">
              <Camera className="w-3 h-3 text-[#FF5C7A]" />
              دوربین
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => {
                  const sizes: ('sm' | 'md' | 'lg')[] = ['sm', 'md', 'lg'];
                  const next = sizes[(sizes.indexOf(camBubbleSize) + 1) % sizes.length];
                  setCamBubbleSize(next);
                }}
                className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/10 uppercase font-mono text-[9px]"
              >
                {camBubbleSize}
              </button>
              <button
                onClick={() => {
                  const corners: ('top-start' | 'top-end' | 'bottom-start' | 'bottom-end')[] = [
                    'top-end',
                    'bottom-end',
                    'bottom-start',
                    'top-start',
                  ];
                  const next = corners[(corners.indexOf(camCorner) + 1) % corners.length];
                  setCamCorner(next);
                }}
                className="p-1 rounded hover:bg-white/10"
                title="تغییر موقعیت حباب"
              >
                <CornerDownRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Remote Partner Camera Video */}
          {remoteCamStream && !hidePartnerCamLocally && (
            <div className="relative aspect-video rounded-xl overflow-hidden bg-black border border-white/5 shadow-inner">
              <video
                ref={remoteCamVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              <span className="absolute bottom-1 start-1.5 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-sm text-[10px] text-white font-medium">
                {partnerName}
              </span>
            </div>
          )}

          {/* Local Camera Video (Mirrored) */}
          {localCamStream && (
            <div className="relative aspect-video rounded-xl overflow-hidden bg-black border border-white/5 shadow-inner">
              <video
                ref={localCamVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover scale-x-[-1]"
              />
              <span className="absolute bottom-1 start-1.5 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-sm text-[10px] text-white font-medium">
                من (پیش‌نمایش)
              </span>
            </div>
          )}
        </div>
      )}

      {/* --------------------------------------------------------- */}
      {/* HEADER OVERLAY */}
      {/* --------------------------------------------------------- */}
      <div
        className={`absolute top-0 inset-x-0 z-20 pt-safe px-3 sm:px-6 py-3 flex items-center justify-between bg-gradient-to-b from-black/85 via-black/40 to-transparent transition-opacity duration-300 ${
          controlsVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            onClick={() => setScreen('home')}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/15 text-[#F2F2F7] border border-white/10 transition-colors cursor-pointer active:scale-95"
            title="بازگشت به خانه"
          >
            <Home className="w-4 h-4" />
          </button>

          <span className="text-xs sm:text-sm font-bold text-[#F2F2F7] tracking-tight">
            {settings.roomName || 'ریلا'}
          </span>
        </div>

        {/* Participant chips */}
        <div className="flex items-center gap-2">
          {/* Audio Ducking Active Badge */}
          {isDucking && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#38BDF8]/15 border border-[#38BDF8]/30 text-[10px] text-[#38BDF8] font-bold animate-pulse">
              <Volume2 className="w-3 h-3" />
              <span className="hidden sm:inline">کاهش هوشمند صدای فیلم</span>
              <span className="sm:hidden">صدا ملایم</span>
            </div>
          )}

          {/* Mobile consolidated couple capsule */}
          <div className="flex sm:hidden items-center gap-2 px-2.5 py-1 rounded-full glass-panel text-xs">
            <div className="flex items-center gap-1">
              <span>{myProfile?.emoji || (myProfile?.id === 2 ? '🌸' : '🎬')}</span>
              {micMuted ? <MicOff className="w-3 h-3 text-[#FF6B6B]" /> : <Mic className="w-3 h-3 text-[#3DD68C]" />}
            </div>
            <span className="w-1 h-1 rounded-full bg-white/20" />
            <div className="flex items-center gap-1">
              <span>{partnerEmoji}</span>
              <span className={`w-2 h-2 rounded-full ${partnerSeat?.online ? 'bg-[#3DD68C]' : 'bg-white/20'}`} />
            </div>
            <button
              onClick={() => syncClient.userResync()}
              className="p-0.5 text-[#9B9BB0] hover:text-white ms-0.5"
              title={t('resync')}
            >
              <RefreshCw className="w-3 h-3" />
            </button>
          </div>

          {/* Desktop full chips */}
          <div className="hidden sm:flex items-center gap-2">
            {/* My chip */}
            <div
              className={`flex items-center gap-2 px-3 py-1.5 rounded-full glass-panel text-xs ${
                mySpeaking ? 'ring-2 ring-[#FF5C7A]' : ''
              }`}
            >
              <span>{myProfile?.emoji || (myProfile?.id === 2 ? '🌸' : '🎬')}</span>
              <span className="font-semibold">{myProfile?.name || (myProfile?.id === 2 ? 'پروفایل ۲' : 'پروفایل ۱')}</span>
              {micMuted ? <MicOff className="w-3.5 h-3.5 text-[#FF6B6B]" /> : <Mic className="w-3.5 h-3.5 text-[#3DD68C]" />}
            </div>

            {/* Partner chip */}
            <div
              className={`flex items-center gap-2 px-3 py-1.5 rounded-full glass-panel text-xs ${
                partnerSpeaking ? 'ring-2 ring-[#3DD68C]' : ''
              }`}
            >
              <span>{partnerEmoji}</span>
              <span className="font-semibold">{partnerName}</span>
              <span
                className={`w-2 h-2 rounded-full ${
                  partnerSeat?.online ? 'bg-[#3DD68C]' : 'bg-white/20'
                }`}
              />
            </div>

            {/* Sync indicator */}
            <div
              onClick={() => syncClient.userResync()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full glass-panel text-xs cursor-pointer hover:bg-white/10"
              title={`${t('resync')} (اختلاف: ${syncState.driftMs > 0 ? `+${syncState.driftMs}` : syncState.driftMs}ms)`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  syncState.inSync ? 'bg-[#3DD68C]' : 'bg-[#F5B84B] animate-pulse'
                }`}
              />
              <span className="text-[11px] text-[#9B9BB0]">
                {syncState.inSync ? t('inSync') : t('syncing')}
              </span>
              {syncState.playback.phase === 'playing' && syncState.media?.kind !== 'screen' && (
                <span className="text-[10px] font-mono text-[#6E6E85]" dir="ltr">
                  {syncState.driftMs >= 0 ? `+${syncState.driftMs}` : syncState.driftMs}ms
                </span>
              )}
              <RefreshCw className="w-3 h-3 text-[#9B9BB0]" />
            </div>
          </div>

          <button
            onClick={() => setScreen('settings')}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/15 text-[#F2F2F7] border border-white/10 transition-colors cursor-pointer active:scale-95"
            title={t('navSettings')}
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* --------------------------------------------------------- */}
      {/* VIDEO PLAYER VIEWPORT & EMPTY STATE */}
      {/* --------------------------------------------------------- */}
      <div className="relative flex-1 w-full bg-black flex items-center justify-center overflow-hidden">
        {/* If no movie is loaded: Show inviting Cinema Billboard with 1-click test movies */}
        {!syncState.media ? (
          <div className="z-10 flex flex-col items-center justify-center p-6 text-center max-w-lg mx-auto">
            <div className="w-20 h-20 rounded-3xl bg-[#13131A] border border-[#FF5C7A]/30 flex items-center justify-center mb-5 shadow-2xl shadow-[#FF5C7A]/20">
              <Film className="w-10 h-10 text-[#FF5C7A] animate-pulse" />
            </div>

            <h2 className="text-xl font-bold text-[#F2F2F7] mb-2">
              هنوز فیلمی برای تماشا انتخاب نشده است
            </h2>
            <p className="text-xs text-[#9B9BB0] mb-6 max-w-xs leading-relaxed">
              لینک ویدیوی اینترنتی، فایل مشترک، یا صفحه نمایش خود را انتخاب کنید تا با هم تماشا کنیم.
            </p>

            <button
              onClick={() => setShowWhatToWatch(true)}
              className="px-6 py-3 rounded-2xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white font-bold text-xs flex items-center gap-2 shadow-lg shadow-[#FF5C7A]/30 transition-transform active:scale-95 mb-6"
            >
              <Tv className="w-4 h-4" />
              {t('whatToWatch')}
            </button>

            {/* Quick 1-click sample movies */}
            <div className="w-full flex flex-col gap-2 p-4 rounded-2xl bg-[#13131A]/80 border border-white/5">
              <span className="text-[11px] font-bold text-[#9B9BB0] flex items-center justify-center gap-1.5 mb-1">
                <Sparkles className="w-3.5 h-3.5 text-[#F5B84B]" />
                پخش فوری نمونه فیلم‌های تست (تست تصویر و سینک):
              </span>
              <div className="flex flex-col gap-1.5">
                {SAMPLE_MOVIES.map((sample, idx) => (
                  <button
                    key={idx}
                    onClick={() => loadSampleMovie(sample)}
                    className="w-full py-2 px-3 rounded-xl bg-white/5 hover:bg-[#FF5C7A]/20 hover:text-[#FF5C7A] text-white text-xs font-medium flex items-center justify-between transition-colors text-start"
                  >
                    <span className="truncate">{sample.title}</span>
                    <Play className="w-3.5 h-3.5 shrink-0 fill-current" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Native video element */}
            <video
              ref={videoRef}
              className={`w-full h-full object-contain ${
                syncState.media?.kind === 'youtube' ? 'hidden' : 'block'
              }`}
              playsInline
            />

            {/* YouTube IFrame container */}
            <div
              id="yt-player-container"
              ref={ytContainerRef}
              className={`w-full h-full ${syncState.media?.kind === 'youtube' ? 'block' : 'hidden'}`}
            />

            {/* Transparent Shield over video for touch & gestures: ONLY toggles controls, NEVER pauses/plays */}
            <div
              onClick={() => {
                setControlsVisible((prev) => !prev);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                toggleFullscreen();
              }}
              className="absolute inset-0 z-10 cursor-pointer"
              title="لمس برای نمایش/مخفی‌سازی کنترل‌ها (دوبار ضربه برای تمام‌صفحه)"
            />

            {/* Audio-only / Unsupported Video Codec Warning (e.g. HEVC/x265 MKV where audio plays but videoWidth is 0) */}
            {(syncState.media.kind === 'url' || syncState.media.kind === 'file') &&
              syncState.playback.phase === 'playing' &&
              currentTime > 2 &&
              duration > 0 &&
              videoRef.current &&
              videoRef.current.readyState >= 2 &&
              videoRef.current.videoWidth === 0 &&
              videoRef.current.videoHeight === 0 && (
                <div className="absolute top-16 inset-x-4 z-30 max-w-md mx-auto p-3.5 rounded-2xl bg-[#13131A]/95 border border-[#F5B84B]/40 backdrop-blur-md flex items-center justify-between gap-3 shadow-2xl">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <AlertTriangle className="w-5 h-5 text-[#F5B84B] shrink-0" />
                    <p className="text-[11px] text-[#F2F2F7] leading-relaxed">
                      صدای ویدیو پخش می‌شود اما کدک تصویر آن (احتمالاً HEVC / x265) توسط مرورگر پشتیبانی نمی‌شود. نسخه x264 (MP4) یا اشتراک صفحه را امتحان کنید.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowWhatToWatch(true)}
                    className="px-3 py-1.5 rounded-xl bg-[#F5B84B] text-black text-[11px] font-bold shrink-0 cursor-pointer"
                  >
                    تغییر منبع
                  </button>
                </div>
              )}

            {/* Screen Share Controls / Waiting Overlay */}
            {syncState.media.kind === 'screen' && syncState.media.streamerId === myProfile?.id && (
              <div className="absolute top-16 start-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-4 py-2 rounded-2xl bg-[#13131A]/90 border border-[#FF5C7A]/40 backdrop-blur-md shadow-2xl">
                <span className="w-2.5 h-2.5 rounded-full bg-[#FF5C7A] animate-pulse" />
                <span className="text-xs font-bold text-white">
                  {localScreenStream ? 'در حال اشتراک‌گذاری صفحه شما' : 'اشتراک صفحه متوقف شده است'}
                </span>
                {!localScreenStream && (
                  <button
                    type="button"
                    onClick={() => void rtcService.startScreenShare()}
                    className="px-3 py-1.5 rounded-xl bg-[#3DD68C] hover:bg-[#3DD68C]/90 text-black text-xs font-bold cursor-pointer"
                  >
                    شروع مجدد تصویر
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (localScreenStream) {
                      rtcService.stopScreenShare(true);
                    } else {
                      socketService.send({ t: 'cmd.media', media: null });
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-[#FF6B6B] hover:bg-[#FF6B6B]/90 text-white text-xs font-bold cursor-pointer"
                >
                  توقف اشتراک
                </button>
              </div>
            )}

            {syncState.media.kind === 'screen' && syncState.media.streamerId !== myProfile?.id && !remoteScreenStream && (
              <div className="absolute inset-0 z-25 flex items-center justify-center bg-black/80 backdrop-blur-sm p-6 pointer-events-auto">
                <div className="max-w-xs w-full p-5 rounded-3xl bg-[#13131A] border border-white/10 text-center flex flex-col items-center gap-3 shadow-2xl">
                  <div className="w-8 h-8 border-2 border-[#FF5C7A]/30 border-t-[#FF5C7A] rounded-full animate-spin" />
                  <p className="text-xs font-bold text-[#F2F2F7]">
                    در حال دریافت تصویر صفحه نمایش {partnerName}…
                  </p>
                  <button
                    type="button"
                    onClick={() => rtcService.rebuildPeerConnection()}
                    className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    تلاش مجدد برای دریافت تصویر
                  </button>
                </div>
              </div>
            )}

            {/* Partner Local File Prompt Overlay (when mode is 'file' and not yet attached on this device) */}
            {syncState.media.kind === 'file' && attachedFileForMediaId !== syncState.media.id && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 backdrop-blur-md p-6">
                <div className="w-full max-w-sm p-6 rounded-3xl bg-[#13131A] border border-white/10 text-center flex flex-col items-center gap-4 shadow-2xl">
                  <div className="w-14 h-14 rounded-2xl bg-[#FF5C7A]/15 text-[#FF5C7A] flex items-center justify-center">
                    <HardDrive className="w-7 h-7" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white mb-1">انتخاب فایل یکسان روی دستگاه شما</h3>
                    <p className="text-xs text-[#9B9BB0] leading-relaxed">
                      فایل «{syncState.media.title}» انتخاب شده است. برای تماشای همگام، همین فایل ویدیو را از دستگاه خود انتخاب کنید:
                    </p>
                    {syncState.media.fingerprint?.size && (
                      <span className="inline-block mt-2 text-[11px] font-mono text-[#38BDF8] bg-[#38BDF8]/10 px-2.5 py-0.5 rounded-full">
                        حجم مرجع: {Math.round(syncState.media.fingerprint.size / (1024 * 1024))} MB
                      </span>
                    )}
                  </div>
                  <label className="w-full py-3 px-4 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-2">
                    <HardDrive className="w-4 h-4" />
                    انتخاب فایل ویدیویی
                    <input
                      type="file"
                      accept="video/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        if (adapterRef.current instanceof HtmlVideoAdapter) {
                          adapterRef.current.attachLocalFile(file);
                          setAttachedFileForMediaId(syncState.media!.id);
                        }
                      }}
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Media Error Overlay */}
            {syncState.mediaError && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/85 backdrop-blur-md p-6">
                <div className="w-full max-w-sm p-6 rounded-3xl bg-[#13131A] border border-[#FF6B6B]/30 text-center flex flex-col items-center gap-4 shadow-2xl">
                  <div className="w-12 h-12 rounded-2xl bg-[#FF6B6B]/15 text-[#FF6B6B] flex items-center justify-center">
                    <AlertTriangle className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white mb-1">مشکل در پخش ویدیو</h3>
                    <p className="text-xs text-[#9B9BB0] leading-relaxed">{syncState.mediaError}</p>
                  </div>
                  <div className="flex gap-2 w-full">
                    <button
                      onClick={() => setShowWhatToWatch(true)}
                      className="flex-1 py-2.5 rounded-xl bg-[#FF5C7A] text-white text-xs font-bold cursor-pointer"
                    >
                      تغییر لینک / منبع
                    </button>
                    <button
                      onClick={() => syncClient.userResync()}
                      className="flex-1 py-2.5 rounded-xl bg-white/10 text-white text-xs font-bold cursor-pointer"
                    >
                      تلاش مجدد
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* Custom Subtitles Overlay */}
        {currentCue && syncState.media && (
          <div className="absolute bottom-20 inset-x-6 z-20 flex justify-center pointer-events-none">
            <div
              className={`px-4 py-2 rounded-xl text-center leading-relaxed max-w-2xl font-medium ${
                subtitleStyle.size === 'small'
                  ? 'text-sm'
                  : subtitleStyle.size === 'large'
                  ? 'text-xl'
                  : 'text-base'
              }`}
              style={{
                color: subtitleStyle.color,
                backgroundColor: `rgba(0, 0, 0, ${subtitleStyle.bgOpacity})`,
              }}
            >
              {currentCue.text}
            </div>
          </div>
        )}

        {/* Floating Mini Chat Bubbles (when chat panel is closed) */}
        {!isChatOpen && chat.length > 0 && (
          <div className="absolute bottom-20 start-6 z-20 flex flex-col gap-2 max-w-xs pointer-events-none">
            {chat.slice(-3).map((msg) => (
              <div
                key={msg.id}
                className="px-3.5 py-2 rounded-2xl glass-panel text-xs text-white/95 animate-fade-in shadow-lg"
              >
                <span className="font-bold text-[#FF5C7A] me-1">
                  {msg.profileId === myProfile?.id
                    ? `${myProfile?.name || (myProfile?.id === 2 ? 'پروفایل ۲' : 'پروفایل ۱')}:`
                    : `${partnerName}:`}
                </span>
                {msg.text}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* --------------------------------------------------------- */}
      {/* CONTROL BAR OVERLAY */}
      {/* --------------------------------------------------------- */}
      <div
        className={`absolute bottom-0 inset-x-0 z-20 p-3 md:p-4 bg-gradient-to-t from-black/90 via-black/60 to-transparent flex flex-col gap-2 transition-opacity duration-300 ${
          controlsVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Seek bar with buffered ranges and partner marker */}
        <div className="relative w-full flex items-center h-6 group">
          {/* Buffered track */}
          <div className="absolute inset-x-0 h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full bg-white/20 transition-all"
              style={{
                width: `${duration > 0 ? (bufferedEnd / duration) * 100 : 0}%`,
              }}
            />
          </div>

          {/* Played track */}
          <div className="absolute inset-x-0 h-1.5 rounded-full overflow-hidden pointer-events-none">
            <div
              className="h-full bg-[#FF5C7A]"
              style={{
                width: `${
                  duration > 0
                    ? ((isDraggingSeek ? dragSeekPos : currentTime) / duration) * 100
                    : 0
                }%`,
              }}
            />
          </div>

          {/* Native range slider for seeking */}
          <input
            type="range"
            min={0}
            max={duration || 100}
            step={0.1}
            disabled={syncState.media?.kind === 'screen' || syncState.media?.kind === 'stream'}
            value={isDraggingSeek ? dragSeekPos : currentTime}
            onPointerDown={() => {
              setDragSeekPos(currentTime);
              setIsDraggingSeek(true);
            }}
            onChange={(e) => setDragSeekPos(parseFloat(e.target.value))}
            onPointerUp={(e) => handleSeekCommit(parseFloat((e.target as HTMLInputElement).value))}
            onPointerCancel={() => setIsDraggingSeek(false)}
            className="w-full h-full opacity-0 cursor-pointer z-10 disabled:cursor-default"
          />
        </div>

        {/* Buttons and controls */}
        {/* ======================================================== */}
        {/* MOBILE CONTROLS DECK (sm:hidden) */}
        {/* ======================================================== */}
        <div className="flex sm:hidden flex-col gap-2 pt-1 pb-safe">
          {/* Mobile Timecodes row */}
          <div className="flex items-center justify-between font-timecode text-[11px] text-[#9B9BB0] px-1 -mt-1">
            <span>{formatTimecode(isDraggingSeek ? dragSeekPos : currentTime)}</span>
            <span>{formatTimecode(duration)}</span>
          </div>

          {/* Mobile Main Controls Row */}
          <div className="flex items-center justify-between gap-2">
            {/* Left: Mic & Camera */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={toggleMic}
                className={`h-11 px-3 rounded-xl flex items-center gap-1.5 font-bold text-xs transition-all active:scale-95 cursor-pointer ${
                  micMuted
                    ? 'bg-[#FF6B6B]/20 text-[#FF6B6B] border border-[#FF6B6B]/40'
                    : 'bg-[#3DD68C] text-black shadow-md shadow-[#3DD68C]/25'
                }`}
                title={micMuted ? t('micMuted') : t('micOn')}
              >
                {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 fill-current" />}
                <span className="text-[11px]">{micMuted ? 'بی‌صدا' : 'وصل'}</span>
              </button>

              <button
                onClick={toggleCamera}
                className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors cursor-pointer active:scale-95 ${
                  camActive ? 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/25' : 'bg-white/10 text-white/80'
                }`}
                title={t('cameraToggle')}
              >
                {camActive ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
              </button>
            </div>

            {/* Center: BIG PLAY / PAUSE BUTTON */}
            <div className="flex items-center justify-center">
              <button
                onClick={() => {
                  if (syncState.playback.phase === 'playing') syncClient.userPause();
                  else syncClient.userPlay();
                }}
                className="w-[52px] h-[52px] rounded-full bg-gradient-to-tr from-[#FF5C7A] to-[#FF8FA3] text-white flex items-center justify-center shadow-lg shadow-[#FF5C7A]/35 active:scale-90 transition-transform cursor-pointer"
                aria-label={syncState.playback.phase === 'playing' ? 'توقف' : 'پخش'}
              >
                {syncState.playback.phase === 'playing' ? (
                  <Pause className="w-6 h-6 fill-current" />
                ) : (
                  <Play className="w-6 h-6 fill-current ms-0.5" />
                )}
              </button>
            </div>

            {/* Right: What to Watch & Fullscreen */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setShowWhatToWatch(true)}
                className="h-11 px-3 rounded-xl bg-[#FF5C7A]/20 hover:bg-[#FF5C7A]/30 border border-[#FF5C7A]/40 text-[#FF5C7A] text-xs font-bold flex items-center gap-1.5 transition-colors active:scale-95 cursor-pointer"
              >
                <Tv className="w-4 h-4" />
                <span className="text-[11px]">فیلم‌ها</span>
              </button>

              <button
                onClick={toggleFullscreen}
                className="w-11 h-11 rounded-xl bg-white/10 hover:bg-white/15 text-white flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
                title={t('fullscreen')}
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Mobile Secondary Utility Row */}
          <div className="flex items-center justify-around pt-1 border-t border-white/5 text-[#9B9BB0]">
            <button
              onClick={() => seekByDelta(-10)}
              disabled={isLiveMedia}
              className="p-2 rounded-lg active:bg-white/10 hover:text-white flex items-center gap-1 text-[11px] cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              title="-10s"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>-۱۰</span>
            </button>

            <button
              onClick={() => seekByDelta(10)}
              disabled={isLiveMedia}
              className="p-2 rounded-lg active:bg-white/10 hover:text-white flex items-center gap-1 text-[11px] cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              title="+10s"
            >
              <span>+۱۰</span>
              <RotateCw className="w-3.5 h-3.5" />
            </button>

            {/* Reactions popup */}
            <div className="relative">
              <button
                onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                className="p-2 rounded-lg active:bg-white/10 hover:text-white transition-colors cursor-pointer"
                title={t('reactions')}
              >
                <Smile className="w-4 h-4" />
              </button>

              {showEmojiPicker && (
                <div className="absolute bottom-12 start-1/2 -translate-x-1/2 p-2 rounded-2xl glass-panel flex gap-2 shadow-2xl z-50">
                  {REACTION_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      onClick={() => {
                        sendReaction(emoji);
                        setShowEmojiPicker(false);
                      }}
                      className="p-2 text-2xl active:scale-125 transition-transform"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Subtitles modal trigger */}
            <button
              onClick={() => setShowSubtitlesModal(true)}
              className="p-2 rounded-lg active:bg-white/10 hover:text-white transition-colors cursor-pointer"
              title={t('subtitles')}
            >
              <Subtitles className="w-4 h-4" />
            </button>

            {/* Coffee break button */}
            <button
              onClick={() => socketService.send({ t: 'cmd.break', on: !syncState.playback.breakBy })}
              className={`p-2 rounded-lg transition-colors cursor-pointer ${
                syncState.playback.breakBy
                  ? 'bg-[#F5B84B]/25 text-[#F5B84B]'
                  : 'active:bg-white/10 hover:text-white'
              }`}
              title={t('coffeeBreak')}
            >
              <Coffee className="w-4 h-4" />
            </button>

            {/* Chat toggle button with unread dot */}
            <button
              onClick={() => setChatOpen(!isChatOpen)}
              className="relative p-2 rounded-lg active:bg-white/10 hover:text-white transition-colors cursor-pointer"
              title={t('chatToggle')}
            >
              <MessageSquare className="w-4 h-4" />
              {unreadChatCount > 0 && (
                <span className="absolute top-1 end-1 w-2 h-2 rounded-full bg-[#FF5C7A] animate-pulse" />
              )}
            </button>
          </div>
        </div>

        {/* ======================================================== */}
        {/* DESKTOP CONTROLS DECK (hidden sm:flex) */}
        {/* ======================================================== */}
        <div className="hidden sm:flex items-center justify-between gap-3">
          {/* Left controls: Play/Pause, -10s, +10s, Volume, Timecode */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                if (syncState.playback.phase === 'playing') syncClient.userPause();
                else syncClient.userPlay();
              }}
              className="p-2.5 rounded-xl bg-white/10 hover:bg-[#FF5C7A] text-white transition-colors cursor-pointer active:scale-95"
            >
              {syncState.playback.phase === 'playing' ? (
                <Pause className="w-5 h-5 fill-current" />
              ) : (
                <Play className="w-5 h-5 fill-current ms-0.5" />
              )}
            </button>

            <button
              onClick={() => seekByDelta(-10)}
              disabled={isLiveMedia}
              className="p-2 rounded-lg hover:bg-white/10 text-white/80 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              title="-10s"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              onClick={() => seekByDelta(10)}
              disabled={isLiveMedia}
              className="p-2 rounded-lg hover:bg-white/10 text-white/80 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              title="+10s"
            >
              <RotateCw className="w-4 h-4" />
            </button>

            {/* Timecode */}
            <div className="font-timecode text-xs text-[#9B9BB0] ms-2">
              <span>{formatTimecode(isDraggingSeek ? dragSeekPos : currentTime)}</span>
              <span className="mx-1">/</span>
              <span>{formatTimecode(duration)}</span>
            </div>

            {/* Volume slider */}
            <div className="hidden md:flex items-center gap-2 ms-3">
              <button
                onClick={() => {
                  const nextMuted = !isMuted;
                  setIsMuted(nextMuted);
                  adapter?.setVolume(nextMuted ? 0 : volume);
                }}
                className="text-[#9B9BB0] hover:text-white"
              >
                {isMuted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  setVolume(val);
                  setIsMuted(false);
                  adapter?.setVolume(val);
                }}
                className="w-16 h-1 accent-[#FF5C7A] cursor-pointer"
              />
            </div>
          </div>

          {/* Center: THE BIG DISTINCT MIC BUTTON */}
          <div className="flex items-center">
            <button
              onClick={toggleMic}
              className={`px-5 py-3 rounded-2xl flex items-center gap-2 font-bold text-xs transition-all shadow-lg active:scale-95 cursor-pointer ${
                micMuted
                  ? 'bg-[#FF6B6B]/20 text-[#FF6B6B] border border-[#FF6B6B]/40 hover:bg-[#FF6B6B]/30'
                  : 'bg-[#3DD68C] text-black shadow-[#3DD68C]/30 hover:bg-[#3DD68C]/90'
              }`}
            >
              {micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5 fill-current" />}
              <span>{micMuted ? t('micMuted') : t('micOn')}</span>
            </button>
          </div>

          {/* Right controls: Camera, Chat, Reactions, Subtitles, What to Watch, Fullscreen */}
          <div className="flex items-center gap-1.5">
            <button
              onClick={toggleCamera}
              className={`p-2 rounded-xl transition-colors cursor-pointer ${
                camActive ? 'bg-[#FF5C7A] text-white shadow-md' : 'hover:bg-white/10 text-white/80'
              }`}
              title={t('cameraToggle')}
            >
              {camActive ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
            </button>

            {/* Reactions popup */}
            <div className="relative">
              <button
                onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                className="p-2 rounded-xl hover:bg-white/10 text-white/80 transition-colors"
                title={t('reactions')}
              >
                <Smile className="w-4 h-4" />
              </button>

              {showEmojiPicker && (
                <div className="absolute bottom-12 end-0 p-2 rounded-2xl glass-panel flex gap-2 shadow-2xl">
                  {REACTION_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      onClick={() => {
                        sendReaction(emoji);
                        setShowEmojiPicker(false);
                      }}
                      className="p-2 text-xl hover:scale-125 transition-transform"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Chat toggle button with unread dot */}
            <button
              onClick={() => setChatOpen(!isChatOpen)}
              className="relative p-2 rounded-xl hover:bg-white/10 text-white/80 transition-colors"
              title={t('chatToggle')}
            >
              <MessageSquare className="w-4 h-4" />
              {unreadChatCount > 0 && (
                <span className="absolute top-1 end-1 w-2 h-2 rounded-full bg-[#FF5C7A] animate-pulse" />
              )}
            </button>

            {/* Subtitles modal trigger */}
            <button
              onClick={() => setShowSubtitlesModal(true)}
              className="p-2 rounded-xl hover:bg-white/10 text-white/80 transition-colors"
              title={t('subtitles')}
            >
              <Subtitles className="w-4 h-4" />
            </button>

            {/* Coffee break button */}
            <button
              onClick={() => socketService.send({ t: 'cmd.break', on: !syncState.playback.breakBy })}
              className={`p-2 rounded-xl transition-colors cursor-pointer ${
                syncState.playback.breakBy
                  ? 'bg-[#F5B84B]/25 text-[#F5B84B]'
                  : 'hover:bg-white/10 text-white/80'
              }`}
              title={t('coffeeBreak')}
            >
              <Coffee className="w-4 h-4" />
            </button>

            {/* What to Watch sheet trigger */}
            <button
              onClick={() => setShowWhatToWatch(true)}
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Tv className="w-4 h-4 text-[#FF5C7A]" />
              <span>{t('whatToWatch')}</span>
            </button>

            {/* Fullscreen toggle */}
            <button
              onClick={toggleFullscreen}
              className="p-2 rounded-xl hover:bg-white/10 text-white/80 transition-colors cursor-pointer"
              title={t('fullscreen')}
            >
              {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>

      {/* --------------------------------------------------------- */}
      {/* CHAT PANEL: NATIVE MOBILE DRAWER & DESKTOP OVERLAY */}
      {/* --------------------------------------------------------- */}
      {isChatOpen && (
        <div className="fixed inset-x-0 bottom-0 z-50 rounded-t-3xl bg-[#111119]/96 backdrop-blur-2xl border-t border-white/10 max-h-[72vh] flex flex-col shadow-2xl pb-safe sm:fixed sm:inset-x-auto sm:bottom-24 sm:start-6 sm:w-80 sm:max-h-[45%] sm:rounded-2xl sm:border sm:border-white/10 sm:pb-0">
          {/* Mobile Drag Handle */}
          <div className="w-10 h-1 bg-white/20 rounded-full mx-auto my-2 sm:hidden" />

          {/* Chat Header */}
          <div className="p-3.5 border-b border-white/5 flex items-center justify-between">
            <span className="text-xs font-bold text-[#F2F2F7] flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-[#FF5C7A]" />
              گفتگوی دونفره ریلا
            </span>
            <button
              onClick={() => setChatOpen(false)}
              className="p-1 rounded-lg text-[#9B9BB0] hover:text-white hover:bg-white/5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Chat Messages */}
          <div className="flex-1 p-3 overflow-y-auto flex flex-col gap-2 text-xs">
            {chat.map((msg) => (
              <div
                key={msg.id}
                className={`p-2.5 rounded-xl max-w-[85%] ${
                  msg.profileId === myProfile?.id
                    ? 'ms-auto bg-[#FF5C7A]/20 text-[#F2F2F7] border border-[#FF5C7A]/30'
                    : 'me-auto bg-[#1B1B25] text-[#F2F2F7] border border-white/5'
                }`}
              >
                <p className="leading-relaxed">{msg.text}</p>
              </div>
            ))}
            {partnerTyping && (
              <span className="text-[11px] text-[#9B9BB0] italic">
                {partnerName} {t('partnerTyping')}
              </span>
            )}
            <div ref={chatMessagesEndRef} />
          </div>

          {/* Chat Input */}
          <form onSubmit={handleSendChat} className="p-2 border-t border-white/5 flex gap-2">
            <input
              type="text"
              maxLength={500}
              value={chatInput}
              onChange={(e) => {
                setChatInput(e.target.value);
                socketService.send({ t: 'chat.typing', on: e.target.value.length > 0 });
              }}
              placeholder={t('chatPlaceholder')}
              className="flex-1 h-9 px-3 rounded-xl bg-black/40 border border-white/10 text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A]"
            />
            <button
              type="submit"
              disabled={!chatInput.trim()}
              className="p-2 rounded-xl bg-[#FF5C7A] text-white disabled:opacity-40 cursor-pointer"
            >
              <Send className="w-4 h-4 rtl:rotate-180" />
            </button>
          </form>
        </div>
      )}

      {/* --------------------------------------------------------- */}
      {/* OPT-IN NON-INTRUSIVE WEBRTC DEBUG PANEL (?debug=1 or Settings) */}
      {/* --------------------------------------------------------- */}
      {showRtcDebugPanel && (
        <div
          dir="ltr"
          className="fixed bottom-28 sm:bottom-24 end-3 z-50 w-72 sm:w-80 rounded-2xl bg-[#0D0D14]/95 border border-white/15 p-3.5 text-[11px] font-mono text-[#E2E2EC] shadow-2xl backdrop-blur-xl flex flex-col gap-2"
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-2">
            <span className="font-bold text-[#38BDF8] flex items-center gap-1.5">
              <Bug className="w-3.5 h-3.5" />
              WebRTC Diagnostics
            </span>
            <button
              onClick={() => setShowRtcDebugPanel(false)}
              className="p-1 rounded hover:bg-white/10 text-[#9B9BB0] hover:text-white cursor-pointer"
              title="Close Debug Panel"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px]">
            <span className="text-[#9B9BB0]">ICE Gathering:</span>
            <span className="text-end text-white">{rtcDebug.iceGatheringState}</span>

            <span className="text-[#9B9BB0]">ICE Conn:</span>
            <span
              className={`text-end font-bold ${
                rtcDebug.iceConnectionState === 'connected' || rtcDebug.iceConnectionState === 'completed'
                  ? 'text-[#3DD68C]'
                  : rtcDebug.iceConnectionState === 'failed'
                  ? 'text-[#FF6B6B]'
                  : 'text-[#F5B84B]'
              }`}
            >
              {rtcDebug.iceConnectionState}
            </span>

            <span className="text-[#9B9BB0]">Peer Conn:</span>
            <span className="text-end text-white">{rtcDebug.connectionState}</span>

            <span className="text-[#9B9BB0]">Signaling:</span>
            <span className="text-end text-white">{rtcDebug.signalingState}</span>

            <span className="text-[#9B9BB0]">TURN Server:</span>
            <span className={`text-end font-bold ${rtcDebug.turnConfigured ? 'text-[#3DD68C]' : 'text-[#FF6B6B]'}`}>
              {rtcDebug.turnConfigured
                ? `${rtcDebug.providers.filter((p) => p !== 'stun').join(', ') || 'Active'} ✓`
                : 'None (STUN only)'}
            </span>

            <span className="text-[#9B9BB0]">Env Keys Seen:</span>
            <span className="text-end text-white">
              CF:{rtcDebug.configured.cloudflareTurn ? '✓' : '✕'} M:{rtcDebug.configured.meteredTurn ? '✓' : '✕'} S:{rtcDebug.configured.staticTurn ? '✓' : '✕'}
            </span>

            <span className="text-[#9B9BB0]">Transport Policy:</span>
            <span className="text-end text-[#38BDF8]">{rtcDebug.iceTransportPolicy}</span>

            <span className="text-[#9B9BB0]">Local Cands:</span>
            <span className="text-end text-white">
              H:{rtcDebug.localCandidates.host} S:{rtcDebug.localCandidates.srflx} R:{rtcDebug.localCandidates.relay}
            </span>

            <span className="text-[#9B9BB0]">Remote Cands:</span>
            <span className="text-end text-white">
              H:{rtcDebug.remoteCandidates.host} S:{rtcDebug.remoteCandidates.srflx} R:{rtcDebug.remoteCandidates.relay}
            </span>

            <span className="text-[#9B9BB0]">Selected Pair:</span>
            <span className="text-end text-[#3DD68C] truncate">
              {rtcDebug.selectedPair
                ? `${rtcDebug.selectedPair.localType}→${rtcDebug.selectedPair.remoteType} (${rtcDebug.selectedPair.protocol}${
                    rtcDebug.selectedPair.rttMs !== null ? ` ${rtcDebug.selectedPair.rttMs}ms` : ''
                  })`
                : '—'}
            </span>

            <span className="text-[#9B9BB0]">Local A/V:</span>
            <span className="text-end text-white truncate">{rtcDebug.localAudio} / {rtcDebug.localVideo}</span>

            <span className="text-[#9B9BB0]">Remote A/V:</span>
            <span className="text-end text-white truncate">{rtcDebug.remoteAudio} / {rtcDebug.remoteVideo}</span>

            <span className="text-[#9B9BB0]">Bytes TX/RX:</span>
            <span className="text-end text-white">
              {Math.round(rtcDebug.bytesSent / 1024)}KB / {Math.round(rtcDebug.bytesReceived / 1024)}KB
            </span>

            <span className="text-[#9B9BB0]">Sync / Drift:</span>
            <span className="text-end text-white">
              {syncState.playback.phase} ({syncState.driftMs >= 0 ? `+${syncState.driftMs}` : syncState.driftMs}ms)
            </span>

            <span className="text-[#9B9BB0]">Clock Offset/RTT:</span>
            <span className="text-end text-white">
              {clientClock.getOffset()}ms / {clientClock.getMinRtt()}ms
            </span>
          </div>

          {rtcDebug.serverErrors.length > 0 && (
            <div className="p-1.5 rounded bg-[#F5B84B]/15 text-[#F5B84B] text-[10px] break-words">
              {rtcDebug.serverErrors.join(' | ')}
            </div>
          )}

          {rtcDebug.lastError && (
            <div className="p-1.5 rounded bg-[#FF6B6B]/15 text-[#FF6B6B] text-[10px] break-words">
              {rtcDebug.lastError}
            </div>
          )}

          <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/10">
            <button
              onClick={() => rtcService.setForceRelay(!rtcService.getForceRelay())}
              disabled={!rtcDebug.turnConfigured && rtcDebug.iceTransportPolicy !== 'relay'}
              className={`flex-1 py-1.5 px-2 rounded-lg text-[10px] font-bold ${
                rtcDebug.iceTransportPolicy === 'relay'
                  ? 'bg-[#F5B84B] text-black cursor-pointer'
                  : !rtcDebug.turnConfigured
                  ? 'bg-white/5 text-[#6E6E85] opacity-60 cursor-not-allowed'
                  : 'bg-white/10 text-white hover:bg-white/20 cursor-pointer'
              }`}
            >
              {rtcDebug.iceTransportPolicy === 'relay'
                ? 'Relay Only: ON'
                : rtcDebug.turnConfigured
                ? 'Force Relay'
                : 'Force Relay (No TURN)'}
            </button>
            <button
              onClick={() => rtcService.triggerOffer(true)}
              className="py-1.5 px-2 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-bold text-white cursor-pointer"
            >
              Restart ICE
            </button>
            <button
              onClick={() => rtcService.rebuildPeerConnection()}
              className="py-1.5 px-2 rounded-lg bg-[#FF5C7A]/20 hover:bg-[#FF5C7A]/40 text-[10px] font-bold text-[#FF5C7A] cursor-pointer"
            >
              Rebuild
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
