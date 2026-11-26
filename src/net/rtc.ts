/**
 * WebRTC Voice, Camera, and Screen streaming for ReyLa.
 * Spec-compliant Perfect Negotiation, post-auth /api/ice fetching with TURN (UDP/TCP/TLS 443),
 * replaceTrack camera toggling, partner presence renegotiation, ICE restart recovery,
 * mobile audio autoplay unlock, audio ducking analysers, and live debug diagnostics.
 */

import { socketService } from './socket';

export type RtcConnectionQuality = 'good' | 'fair' | 'poor' | 'disconnected';

export interface CandidateCounts {
  host: number;
  srflx: number;
  relay: number;
  prflx: number;
  total: number;
}

export interface RtcDebugStats {
  iceGatheringState: RTCIceGatheringState | 'none';
  iceConnectionState: RTCIceConnectionState | 'none';
  connectionState: RTCPeerConnectionState | 'none';
  signalingState: RTCSignalingState | 'none';
  iceTransportPolicy: RTCIceTransportPolicy;
  turnConfigured: boolean;
  providers: string[];
  configured: {
    cloudflareTurn: boolean;
    meteredTurn: boolean;
    staticTurn: boolean;
  };
  serverErrors: string[];
  transports: { udp: boolean; tcp: boolean; tls443: boolean };
  localCandidates: CandidateCounts;
  remoteCandidates: CandidateCounts;
  selectedPair: {
    localType: string;
    remoteType: string;
    protocol: string;
    rttMs: number | null;
    state: string;
  } | null;
  localAudio: string;
  localVideo: string;
  remoteAudio: string;
  remoteVideo: string;
  bytesSent: number;
  bytesReceived: number;
  audioPlaybackBlocked: boolean;
  lastError: string | null;
}

export interface RtcStateListener {
  onPartnerSpeaking?: (speaking: boolean) => void;
  onMySpeaking?: (speaking: boolean) => void;
  onMutedTalking?: () => void;
  onRemoteStream?: (stream: MediaStream, kind: 'voice' | 'camera' | 'screen') => void;
  onLocalCameraChange?: (stream: MediaStream | null) => void;
  onRemoteCameraChange?: (stream: MediaStream | null) => void;
  onLocalScreenChange?: (stream: MediaStream | null) => void;
  onLocalScreenEnded?: () => void;
  onRemoteScreenChange?: (stream: MediaStream | null) => void;
  onCameraError?: (err: string) => void;
  onScreenError?: (err: string) => void;
  onQualityChange?: (quality: RtcConnectionQuality) => void;
  onDebugStats?: (stats: RtcDebugStats) => void;
  onAudioBlockedChange?: (blocked: boolean) => void;
}

function emptyCounts(): CandidateCounts {
  return { host: 0, srflx: 0, relay: 0, prflx: 0, total: 0 };
}

function parseCandidateType(candidateStr: string | undefined): keyof Omit<CandidateCounts, 'total'> | null {
  if (!candidateStr) return null;
  const match = candidateStr.match(/\btyp\s+(host|srflx|relay|prflx)\b/i);
  if (!match) return null;
  const t = match[1].toLowerCase();
  if (t === 'host' || t === 'srflx' || t === 'relay' || t === 'prflx') return t;
  return null;
}

export class ReyLaRTC {
  private pc: RTCPeerConnection | null = null;
  private myProfileId: 1 | 2 = 1;
  private isPolite = false;
  private makingOffer = false;
  private ignoreOffer = false;
  private isSettingRemoteAnswerPending = false;
  private iceCandidatesBuffer: RTCIceCandidateInit[] = [];

  // Media tracks & streams
  private localVoiceStream: MediaStream | null = null;
  private localCameraStream: MediaStream | null = null;
  private localScreenStream: MediaStream | null = null;
  private remoteVoiceStream: MediaStream | null = null;
  private remoteCameraStream: MediaStream | null = null;
  private preservedRemoteCameraStream: MediaStream | null = null;
  private remoteScreenStream: MediaStream | null = null;
  private preservedRemoteScreenStream: MediaStream | null = null;
  private remoteCameraVideoTrack: MediaStreamTrack | null = null;
  private remoteScreenVideoTrack: MediaStreamTrack | null = null;
  private remoteScreenAudioTrack: MediaStreamTrack | null = null;
  private remoteStreamKinds = new Map<string, 'voice' | 'camera' | 'screen'>();
  private remoteTrackKinds = new Map<string, 'voice' | 'camera' | 'screen'>();
  private remoteMidKinds = new Map<string, 'voice' | 'camera' | 'screen'>();
  private remoteStreamsById = new Map<string, MediaStream>();
  private remoteTrackStreams = new Map<string, MediaStream>();
  private remoteTracksById = new Map<string, MediaStreamTrack>();
  private remoteTrackByMid = new Map<string, MediaStreamTrack>();

  // Senders
  private voiceSender: RTCRtpSender | null = null;
  private cameraSender: RTCRtpSender | null = null;
  private screenVideoSender: RTCRtpSender | null = null;
  private screenAudioSender: RTCRtpSender | null = null;

  // Web Audio analysers & playback element
  private audioCtx: AudioContext | null = null;
  private myAnalyser: AnalyserNode | null = null;
  private partnerAnalyser: AnalyserNode | null = null;
  private partnerAudioElement: HTMLAudioElement | null = null;
  private audioAnalysisTimer: any = null;
  private statsTimer: any = null;
  private disconnectRecoveryTimer: any = null;
  private iceRestartAttempts = 0;
  private audioPlaybackBlocked = false;
  private partnerOnline = false;
  private inCall = false;
  private pendingNegotiation = false;
  private signalingQueue: Promise<void> = Promise.resolve();
  private startingCallPromise: Promise<void> | null = null;

  // Muted awareness state
  private mutedTalkingCounter = 0;
  private lastMutedWarnTime = 0;

  // Listeners & ICE configuration
  private listeners = new Set<RtcStateListener>();
  private iceServers: RTCIceServer[] = [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
  ];
  private turnConfigured = false;
  private iceProviders: string[] = ['stun'];
  private iceConfigured = { cloudflareTurn: false, meteredTurn: false, staticTurn: false };
  private iceServerErrors: string[] = [];
  private iceTransports = { udp: false, tcp: false, tls443: false };
  private relayPreference: 'relay' | 'all' = ReyLaRTC.readStoredRelayPref();
  private iceTransportPolicy: RTCIceTransportPolicy = 'all';
  private lastIceFetchAt = 0;
  private iceServersSignature = '';
  private iceFetchPromise: Promise<{ iceServers: RTCIceServer[]; hasTurn: boolean }> | null = null;

  private static readStoredRelayPref(): 'relay' | 'all' {
    try {
      if (typeof localStorage !== 'undefined') {
        return localStorage.getItem('reyla_turn_relay_v2') === 'false' ? 'all' : 'relay';
      }
    } catch {}
    return 'relay';
  }

  private resolveTransportPolicy(): RTCIceTransportPolicy {
    return this.turnConfigured && this.relayPreference === 'relay' ? 'relay' : 'all';
  }

  private applyRelayPreference(pref: 'relay' | 'all', rebuildIfChanged: boolean): void {
    this.relayPreference = pref;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('reyla_turn_relay_v2', pref === 'relay' ? 'true' : 'false');
      }
    } catch {}
    const nextPolicy = this.resolveTransportPolicy();
    if (nextPolicy !== this.iceTransportPolicy) {
      this.iceTransportPolicy = nextPolicy;
      this.emitDebugStats();
      if (rebuildIfChanged && this.inCall && this.pc) {
        void this.rebuildPeerConnection();
      }
    }
  }

  // Debug telemetry counters
  private localCandidates = emptyCounts();
  private remoteCandidates = emptyCounts();
  private lastSelectedPair: RtcDebugStats['selectedPair'] = null;
  private lastBytesSent = 0;
  private lastBytesReceived = 0;
  private lastError: string | null = null;

  constructor() {
    socketService.subscribe((msg) => {
      if (msg.t === 'rtc.signal') {
        this.handleSignal(msg.kind, msg.data);
      } else if (msg.t === 'welcome') {
        if (msg.you?.id) {
          this.setMyProfile(msg.you.id);
        }
        if (typeof msg.settings?.forceTurnRelay === 'boolean') {
          this.applyRelayPreference(msg.settings.forceTurnRelay ? 'relay' : 'all', false);
        }
        const partnerSeat = msg.seats[this.myProfileId === 1 ? 2 : 1];
        this.partnerOnline = Boolean(partnerSeat?.online);
        if (this.partnerOnline && this.inCall && this.pendingNegotiation) {
          this.pendingNegotiation = false;
          this.triggerOffer(false);
        }
      } else if (msg.t === 'settings.changed') {
        if (typeof msg.settings?.forceTurnRelay === 'boolean') {
          this.applyRelayPreference(msg.settings.forceTurnRelay ? 'relay' : 'all', true);
        }
      } else if (msg.t === 'presence') {
        const partnerId = this.myProfileId === 1 ? 2 : 1;
        const nowOnline = Boolean(msg.seats[partnerId]?.online);
        const cameOnline = !this.partnerOnline && nowOnline;
        this.partnerOnline = nowOnline;

        if (cameOnline && this.inCall) {
          // Partner just connected / reconnected: re-announce ready & streams, and clear any orphaned offer deadlock
          this.handlePartnerCameOnline();
        }
      }
    });

    if (typeof document !== 'undefined') {
      const unlockHandler = () => this.unlockAudio();
      document.addEventListener('pointerdown', unlockHandler, { passive: true });
      document.addEventListener('keydown', unlockHandler, { passive: true });
    }
  }

  public setMyProfile(pid: 1 | 2): void {
    this.myProfileId = pid;
    // Perfect negotiation: Profile 2 is polite, Profile 1 is impolite
    this.isPolite = pid === 2;
  }

  public async refreshIceServers(force = false): Promise<{ iceServers: RTCIceServer[]; hasTurn: boolean }> {
    if (typeof fetch === 'undefined') {
      return { iceServers: this.iceServers, hasTurn: this.turnConfigured };
    }

    const age = Date.now() - this.lastIceFetchAt;
    const cacheTtl = this.turnConfigured && this.iceServerErrors.length === 0 ? 15 * 60 * 1000 : 15 * 1000;
    if (!force && this.lastIceFetchAt > 0 && age < cacheTtl) {
      return { iceServers: this.iceServers, hasTurn: this.turnConfigured };
    }

    if (this.iceFetchPromise && !force) {
      return this.iceFetchPromise;
    }

    this.iceFetchPromise = fetch('/api/ice', { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) {
          throw new Error(`ICE fetch HTTP ${r.status}`);
        }
        return r.json();
      })
      .then((data: any) => {
        if (data && Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          this.turnConfigured = Boolean(data.hasTurn);
          this.iceProviders = Array.isArray(data.providers) ? data.providers : ['stun'];
          if (data.configured) this.iceConfigured = data.configured;
          this.iceServerErrors = Array.isArray(data.errors) ? data.errors : [];
          if (data.transports) this.iceTransports = data.transports;

          const nextSig = JSON.stringify(data.iceServers);
          const changed = Boolean(this.iceServersSignature && this.iceServersSignature !== nextSig);
          this.iceServersSignature = nextSig;

          const prevPolicy = this.iceTransportPolicy;
          this.iceTransportPolicy = this.resolveTransportPolicy();
          const policyChanged = prevPolicy !== this.iceTransportPolicy;

          this.setIceServers(data.iceServers);
          this.lastIceFetchAt = Date.now();

          if (policyChanged && this.inCall && this.pc && this.pc.signalingState !== 'closed') {
            void this.rebuildPeerConnection();
          } else if (changed && this.inCall && this.pc && this.pc.signalingState !== 'closed') {
            this.triggerOffer(true);
          }
        }
        return { iceServers: this.iceServers, hasTurn: this.turnConfigured };
      })
      .catch((err) => {
        this.lastError = err?.message || 'ICE fetch failed';
        return { iceServers: this.iceServers, hasTurn: this.turnConfigured };
      })
      .finally(() => {
        this.iceFetchPromise = null;
        this.emitDebugStats();
      });

    return this.iceFetchPromise;
  }

  public setIceServers(servers: RTCIceServer[]): void {
    this.iceServers = servers;
    if (this.pc && this.pc.signalingState !== 'closed') {
      try {
        this.pc.setConfiguration({
          iceServers: servers,
          iceTransportPolicy: this.iceTransportPolicy,
        });
      } catch {
        if (this.inCall) {
          void this.rebuildPeerConnection();
        }
      }
    }
  }

  public async setForceRelay(forceRelay: boolean): Promise<void> {
    this.relayPreference = forceRelay ? 'relay' : 'all';
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('reyla_turn_relay_v2', forceRelay ? 'true' : 'false');
      }
    } catch {}
    socketService.send({ t: 'settings.update', settings: { forceTurnRelay: forceRelay } });

    if (forceRelay && !this.turnConfigured) {
      this.iceTransportPolicy = 'all';
      this.lastError = 'TURN server is not active; Relay Only cannot be enabled.';
      this.emitDebugStats();
      return;
    }
    const nextPolicy = this.resolveTransportPolicy();
    if (this.iceTransportPolicy === nextPolicy) return;
    this.iceTransportPolicy = nextPolicy;
    this.emitDebugStats();
    if (this.inCall) {
      await this.rebuildPeerConnection();
    }
  }

  public getForceRelay(): boolean {
    return this.iceTransportPolicy === 'relay';
  }

  public getIceMetadata() {
    return {
      iceServers: this.iceServers,
      hasTurn: this.turnConfigured,
      providers: this.iceProviders,
      configured: this.iceConfigured,
      errors: this.iceServerErrors,
      transports: this.iceTransports,
    };
  }

  public addListener(l: RtcStateListener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  public unlockAudio(): void {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    if (this.partnerAudioElement && this.partnerAudioElement.srcObject) {
      this.partnerAudioElement
        .play()
        .then(() => {
          if (this.audioPlaybackBlocked) {
            this.audioPlaybackBlocked = false;
            for (const l of this.listeners) l.onAudioBlockedChange?.(false);
            this.emitDebugStats();
          }
        })
        .catch(() => {});
    }
  }

  public async initAudio(startMuted: boolean = true): Promise<boolean> {
    if (this.localVoiceStream) return true;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });

      this.localVoiceStream = stream;

      const track = stream.getAudioTracks()[0];
      if (track) {
        track.enabled = !startMuted;
        if (this.pc && this.pc.signalingState !== 'closed') {
          await this.attachVoiceTrackToPc(track, stream);
        }
      }

      this.setupLocalAnalyser(stream);
      this.startAudioAnalysis();
      socketService.send({ t: 'me.state', muted: startMuted });
      this.emitDebugStats();
      return true;
    } catch (err: any) {
      this.lastError = err?.message || 'Microphone access denied';
      console.warn('Microphone permission denied or unavailable:', err);
      this.emitDebugStats();
      return false;
    }
  }

  private async attachVoiceTrackToPc(track: MediaStreamTrack, stream: MediaStream): Promise<void> {
    if (!this.pc || this.pc.signalingState === 'closed') return;
    if (this.voiceSender) {
      await this.voiceSender.replaceTrack(track);
      const trans = this.pc.getTransceivers?.().find((t) => t.sender === this.voiceSender);
      if (trans && trans.direction !== 'sendrecv') {
        trans.direction = 'sendrecv';
      }
    } else {
      this.voiceSender = this.pc.addTrack(track, stream);
    }
    this.announceStream('voice', stream, true);
    void this.triggerOffer(false);
  }

  private async attachCameraTrackToPc(videoTrack: MediaStreamTrack, stream: MediaStream): Promise<void> {
    if (!this.pc || this.pc.signalingState === 'closed') return;

    if (this.cameraSender) {
      await this.cameraSender.replaceTrack(videoTrack);
      const trans = this.pc.getTransceivers?.().find((t) => t.sender === this.cameraSender);
      if (trans && trans.direction !== 'sendrecv') {
        trans.direction = 'sendrecv';
      }
    } else {
      const transceivers = this.pc.getTransceivers?.() || [];
      const reusable = transceivers.find(
        (t) =>
          t.sender &&
          !t.sender.track &&
          t.sender !== this.screenVideoSender &&
          t.sender !== this.voiceSender &&
          t.sender !== this.screenAudioSender &&
          t.receiver?.track?.kind === 'video' &&
          t.receiver?.track !== this.remoteScreenVideoTrack &&
          (!t.mid || this.remoteMidKinds.get(t.mid) !== 'screen')
      );

      if (reusable) {
        this.cameraSender = reusable.sender;
        await this.cameraSender.replaceTrack(videoTrack);
        if (reusable.direction !== 'sendrecv') {
          reusable.direction = 'sendrecv';
        }
      } else if (
        typeof this.pc.addTransceiver === 'function' &&
        (this.screenVideoSender || this.remoteScreenVideoTrack)
      ) {
        const trans = this.pc.addTransceiver(videoTrack, {
          direction: 'sendrecv',
          streams: [stream],
        });
        this.cameraSender = trans.sender;
      } else {
        this.cameraSender = this.pc.addTrack(videoTrack, stream);
      }
    }

    this.announceStream('camera', stream, true);
    void this.triggerOffer(false);
  }

  private async attachScreenTracksToPc(stream: MediaStream): Promise<void> {
    if (!this.pc || this.pc.signalingState === 'closed') return;
    const vTrack = stream.getVideoTracks()[0];
    const aTrack = stream.getAudioTracks()[0];

    this.announceStream('screen', stream, true);

    if (vTrack) {
      try {
        (vTrack as any).contentHint = 'motion';
      } catch {}

      if (this.screenVideoSender) {
        await this.screenVideoSender.replaceTrack(vTrack);
        const trans = this.pc.getTransceivers?.().find((t) => t.sender === this.screenVideoSender);
        if (trans && trans.direction !== 'sendrecv') {
          trans.direction = 'sendrecv';
        }
      } else {
        const transceivers = this.pc.getTransceivers?.() || [];
        const reusable = transceivers.find(
          (t) =>
            t.sender &&
            !t.sender.track &&
            t.sender !== this.cameraSender &&
            t.sender !== this.voiceSender &&
            t.sender !== this.screenAudioSender &&
            t.receiver?.track?.kind === 'video' &&
            t.receiver?.track !== this.remoteCameraVideoTrack &&
            (!t.mid || this.remoteMidKinds.get(t.mid) !== 'camera')
        );

        if (reusable) {
          this.screenVideoSender = reusable.sender;
          await this.screenVideoSender.replaceTrack(vTrack);
          if (reusable.direction !== 'sendrecv') {
            reusable.direction = 'sendrecv';
          }
        } else if (
          typeof this.pc.addTransceiver === 'function' &&
          (this.cameraSender || this.remoteCameraVideoTrack)
        ) {
          const trans = this.pc.addTransceiver(vTrack, {
            direction: 'sendrecv',
            streams: [stream],
          });
          this.screenVideoSender = trans.sender;
        } else {
          this.screenVideoSender = this.pc.addTrack(vTrack, stream);
        }
      }
    }

    if (aTrack) {
      if (this.screenAudioSender) {
        await this.screenAudioSender.replaceTrack(aTrack);
        const trans = this.pc.getTransceivers?.().find((t) => t.sender === this.screenAudioSender);
        if (trans && trans.direction !== 'sendrecv') {
          trans.direction = 'sendrecv';
        }
      } else if (typeof this.pc.addTransceiver === 'function' && this.voiceSender) {
        const trans = this.pc.addTransceiver(aTrack, {
          direction: 'sendrecv',
          streams: [stream],
        });
        this.screenAudioSender = trans.sender;
      } else {
        this.screenAudioSender = this.pc.addTrack(aTrack, stream);
      }
    }

    this.announceStream('screen', stream, true);
    void this.triggerOffer(false);
  }

  public async toggleMic(): Promise<{ active: boolean; muted: boolean }> {
    this.unlockAudio();

    if (!this.localVoiceStream) {
      const ok = await this.initAudio(false);
      if (!ok || !this.localVoiceStream) {
        return { active: false, muted: true };
      }
      if (!this.pc) {
        await this.startCall();
      }
      return { active: true, muted: false };
    }

    const track = this.localVoiceStream.getAudioTracks()[0];
    if (!track) return { active: false, muted: true };

    track.enabled = !track.enabled;
    const isNowMuted = !track.enabled;
    socketService.send({ t: 'me.state', muted: isNowMuted });
    this.emitDebugStats();
    return { active: true, muted: isNowMuted };
  }

  public isMicEnabled(): boolean {
    if (!this.localVoiceStream) return false;
    const track = this.localVoiceStream.getAudioTracks()[0];
    return track ? track.enabled : false;
  }

  public async toggleCamera(): Promise<boolean> {
    this.unlockAudio();

    if (this.localCameraStream) {
      for (const t of this.localCameraStream.getTracks()) {
        t.stop();
      }
      if (this.cameraSender && this.pc && this.pc.signalingState !== 'closed') {
        try {
          await this.cameraSender.replaceTrack(null);
          const trans = this.pc.getTransceivers?.().find((t) => t.sender === this.cameraSender);
          if (trans) {
            if (trans.direction === 'sendrecv') trans.direction = 'recvonly';
            else if (trans.direction === 'sendonly') trans.direction = 'inactive';
          }
        } catch {}
      }
      this.localCameraStream = null;
      this.announceStream('camera', null, false);
      if (this.pc && this.pc.signalingState !== 'closed') {
        void this.triggerOffer(false);
      }
      for (const l of this.listeners) l.onLocalCameraChange?.(null);
      socketService.send({ t: 'me.state', cam: false });
      this.emitDebugStats();
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } },
      });

      this.localCameraStream = stream;
      if (!this.pc || this.pc.signalingState === 'closed') {
        await this.startCall();
      }

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack && this.pc && this.pc.signalingState !== 'closed') {
        await this.attachCameraTrackToPc(videoTrack, stream);
      }

      for (const l of this.listeners) l.onLocalCameraChange?.(stream);
      socketService.send({ t: 'me.state', cam: true });
      this.emitDebugStats();
      return true;
    } catch (err: any) {
      this.lastError = err?.message || 'Camera permission denied';
      console.warn('Camera permission denied or unavailable:', err);
      for (const l of this.listeners) l.onCameraError?.('دسترسی به دوربین توسط مرورگر رد شد یا در دسترس نیست.');
      this.emitDebugStats();
      return false;
    }
  }

  public getLocalCameraStream(): MediaStream | null {
    return this.localCameraStream;
  }

  public getRemoteCameraStream(): MediaStream | null {
    return this.remoteCameraStream;
  }

  public getLocalScreenStream(): MediaStream | null {
    return this.localScreenStream;
  }

  public getRemoteScreenStream(): MediaStream | null {
    return this.remoteScreenStream;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public async startScreenShare(): Promise<MediaStream | null> {
    if (this.localScreenStream) return this.localScreenStream;

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      const msg = 'مرورگر این دستگاه از اشتراک‌گذاری صفحه نمایش پشتیبانی نمی‌کند.';
      this.lastError = msg;
      for (const l of this.listeners) l.onScreenError?.(msg);
      this.emitDebugStats();
      return null;
    }

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 30, max: 30 },
          width: { ideal: 1920, max: 1920 },
          height: { ideal: 1080, max: 1080 },
        },
        audio: true,
      });
    } catch (firstErr: any) {
      if (firstErr?.name === 'NotAllowedError' || firstErr?.name === 'AbortError') {
        const msg = 'اشتراک‌گذاری صفحه لغو شد یا مجوز داده نشد.';
        this.lastError = msg;
        for (const l of this.listeners) l.onScreenError?.(msg);
        this.emitDebugStats();
        return null;
      }
      // Retry without audio/heavy constraints for browsers/OSes where system audio capture fails
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
        });
      } catch (err: any) {
        const msg =
          err?.name === 'NotAllowedError' || err?.name === 'AbortError'
            ? 'اشتراک‌گذاری صفحه لغو شد یا مجوز داده نشد.'
            : err?.message || 'شروع اشتراک‌گذاری صفحه ناموفق بود.';
        this.lastError = msg;
        for (const l of this.listeners) l.onScreenError?.(msg);
        this.emitDebugStats();
        return null;
      }
    }

    if (!stream) return null;

    this.lastError = null;
    this.localScreenStream = stream;

    if (!this.pc || this.pc.signalingState === 'closed') {
      await this.startCall();
    }

    if (this.pc && this.pc.signalingState !== 'closed') {
      await this.attachScreenTracksToPc(stream);
    }

    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      this.stopScreenShare(true);
    });

    for (const l of this.listeners) l.onLocalScreenChange?.(stream);
    socketService.send({ t: 'me.state', sharing: true });
    this.emitDebugStats();
    return stream;
  }

  public stopScreenShare(clearRoomMedia = false): void {
    if (!this.localScreenStream) return;
    for (const t of this.localScreenStream.getTracks()) {
      t.stop();
    }
    if (this.pc && this.pc.signalingState !== 'closed') {
      if (this.screenVideoSender) {
        try {
          void this.screenVideoSender.replaceTrack(null);
          const trans = this.pc.getTransceivers?.().find((t) => t.sender === this.screenVideoSender);
          if (trans) {
            if (trans.direction === 'sendrecv') trans.direction = 'recvonly';
            else if (trans.direction === 'sendonly') trans.direction = 'inactive';
          }
        } catch {}
      }
      if (this.screenAudioSender) {
        try {
          void this.screenAudioSender.replaceTrack(null);
          const trans = this.pc.getTransceivers?.().find((t) => t.sender === this.screenAudioSender);
          if (trans) {
            if (trans.direction === 'sendrecv') trans.direction = 'recvonly';
            else if (trans.direction === 'sendonly') trans.direction = 'inactive';
          }
        } catch {}
      }
    }
    this.localScreenStream = null;
    this.announceStream('screen', null, false);
    if (this.pc && this.pc.signalingState !== 'closed') {
      void this.triggerOffer(false);
    }
    for (const l of this.listeners) {
      l.onLocalScreenChange?.(null);
      if (clearRoomMedia) l.onLocalScreenEnded?.();
    }
    socketService.send({ t: 'me.state', sharing: false });
    this.emitDebugStats();
  }

  // -------------------------------------------------------------
  // PEER CONNECTION & PERFECT NEGOTIATION
  // -------------------------------------------------------------

  private enqueueSignaling(fn: () => Promise<void>): Promise<void> {
    const next = this.signalingQueue.then(fn, fn);
    this.signalingQueue = next.catch(() => {});
    return next;
  }

  public async startCall(): Promise<void> {
    this.inCall = true;
    await this.startCallInternal(true);
  }

  private emitRemoteCameraStream(fallbackStream?: MediaStream | null): void {
    const vTrack =
      (this.remoteCameraVideoTrack && this.remoteCameraVideoTrack.readyState !== 'ended'
        ? this.remoteCameraVideoTrack
        : null) ||
      fallbackStream?.getVideoTracks().find((t) => t.readyState !== 'ended') ||
      null;

    if (!vTrack && !fallbackStream) return;
    const fresh = vTrack ? new MediaStream([vTrack]) : new MediaStream(fallbackStream!.getTracks());
    this.preservedRemoteCameraStream = fresh;
    this.remoteCameraStream = fresh;
    for (const l of this.listeners) {
      l.onRemoteStream?.(fresh, 'camera');
      l.onRemoteCameraChange?.(fresh);
    }
  }

  private emitRemoteScreenStream(fallbackStream?: MediaStream | null): void {
    const tracks: MediaStreamTrack[] = [];
    const vTrack =
      (this.remoteScreenVideoTrack && this.remoteScreenVideoTrack.readyState !== 'ended'
        ? this.remoteScreenVideoTrack
        : null) ||
      fallbackStream?.getVideoTracks().find((t) => t.readyState !== 'ended') ||
      null;
    const aTrack =
      (this.remoteScreenAudioTrack && this.remoteScreenAudioTrack.readyState !== 'ended'
        ? this.remoteScreenAudioTrack
        : null) ||
      fallbackStream?.getAudioTracks().find((t) => t.readyState !== 'ended') ||
      null;

    if (vTrack) tracks.push(vTrack);
    if (aTrack) tracks.push(aTrack);

    if (tracks.length === 0 && !fallbackStream) return;
    const fresh = tracks.length > 0 ? new MediaStream(tracks) : new MediaStream(fallbackStream!.getTracks());
    this.preservedRemoteScreenStream = fresh;
    this.remoteScreenStream = fresh;
    for (const l of this.listeners) {
      l.onRemoteStream?.(fresh, 'screen');
      l.onRemoteScreenChange?.(fresh);
    }
  }

  private async startCallInternal(announceReady: boolean): Promise<void> {
    this.inCall = true;

    if (this.pc && this.pc.signalingState !== 'closed') {
      if (announceReady) {
        this.sendReadyAndSync();
      }
      return;
    }

    if (this.startingCallPromise) {
      await this.startingCallPromise;
      if (announceReady && this.pc && this.pc.signalingState !== 'closed') {
        this.sendReadyAndSync();
      }
      return;
    }

    this.startingCallPromise = (async () => {
      // Always ensure authenticated /api/ice (with TURN servers!) is loaded before creating RTCPeerConnection
      await this.refreshIceServers();

      if (this.pc && this.pc.signalingState !== 'closed') {
        return;
      }

      this.iceTransportPolicy = this.resolveTransportPolicy();

      this.localCandidates = emptyCounts();
      this.remoteCandidates = emptyCounts();
      this.lastSelectedPair = null;
      this.iceCandidatesBuffer = [];
      this.makingOffer = false;
      this.ignoreOffer = false;
      this.isSettingRemoteAnswerPending = false;
      this.pendingNegotiation = false;
      this.iceRestartAttempts = 0;

      const pc = new RTCPeerConnection({
        iceServers: this.iceServers,
        iceTransportPolicy: this.iceTransportPolicy,
        iceCandidatePoolSize: 4,
      });
      this.pc = pc;
      this.voiceSender = null;
      this.cameraSender = null;
      this.screenVideoSender = null;
      this.screenAudioSender = null;

      // Register event handlers BEFORE adding tracks/transceivers so negotiationneeded is never missed
      pc.onnegotiationneeded = () => {
        void this.enqueueSignaling(async () => {
          if (this.pc !== pc || pc.signalingState === 'closed') return;
          if (!this.partnerOnline || pc.signalingState !== 'stable' || this.makingOffer) {
            this.pendingNegotiation = true;
            return;
          }
          await this.runOffer(pc, false);
        });
      };

      pc.onicecandidate = ({ candidate }) => {
        if (this.pc !== pc) return;
        if (candidate) {
          const typ = parseCandidateType(candidate.candidate);
          this.localCandidates.total++;
          if (typ) this.localCandidates[typ]++;
          socketService.send({
            t: 'rtc.signal',
            kind: 'candidate',
            data: candidate.toJSON ? candidate.toJSON() : candidate,
          });
          this.emitDebugStats();
        }
      };

      pc.onicecandidateerror = (event: any) => {
        if (this.pc !== pc) return;
        if (event?.errorText && event?.errorCode !== 701) {
          this.lastError = `ICE ${event.errorCode}: ${event.errorText}`;
        }
        this.emitDebugStats();
      };

      pc.onicegatheringstatechange = () => {
        if (this.pc !== pc) return;
        this.emitDebugStats();
      };

      pc.onsignalingstatechange = () => {
        if (this.pc !== pc) return;
        this.emitDebugStats();
        if (pc.signalingState === 'stable' && this.pendingNegotiation && this.partnerOnline && !this.makingOffer) {
          this.pendingNegotiation = false;
          void this.triggerOffer(false);
        }
      };

      pc.ontrack = (event) => {
        if (this.pc !== pc) return;
        const rawStream = event.streams[0] || new MediaStream([event.track]);
        const mid = event.transceiver?.mid ? String(event.transceiver.mid) : null;

        this.remoteStreamsById.set(rawStream.id, rawStream);
        this.remoteTrackStreams.set(event.track.id, rawStream);
        this.remoteTracksById.set(event.track.id, event.track);
        if (mid) {
          this.remoteTrackByMid.set(mid, event.track);
        }

        const resolveKind = (): 'voice' | 'camera' | 'screen' | undefined => {
          return (
            this.remoteTrackKinds.get(event.track.id) ||
            (mid ? this.remoteMidKinds.get(mid) : undefined) ||
            this.remoteStreamKinds.get(rawStream.id) ||
            (event.transceiver?.sender === this.screenVideoSender ||
            event.transceiver?.sender === this.screenAudioSender
              ? 'screen'
              : event.transceiver?.sender === this.cameraSender
              ? 'camera'
              : event.transceiver?.sender === this.voiceSender
              ? 'voice'
              : undefined)
          );
        };

        const streamKind = resolveKind();

        if (event.track.kind === 'audio') {
          if (streamKind === 'screen') {
            this.remoteScreenAudioTrack = event.track;
            this.emitRemoteScreenStream(rawStream);
          } else {
            const voiceStream = new MediaStream([event.track]);
            this.remoteVoiceStream = voiceStream;
            this.attachPartnerAudio(voiceStream);
            this.setupPartnerAnalyser(voiceStream);
            for (const l of this.listeners) l.onRemoteStream?.(voiceStream, 'voice');
          }

          event.track.onunmute = () => {
            if (this.pc !== pc) return;
            const latestKind = resolveKind();
            if (latestKind === 'screen' || this.remoteScreenAudioTrack === event.track) {
              this.remoteScreenAudioTrack = event.track;
              this.emitRemoteScreenStream(rawStream);
            } else {
              const voiceStream = new MediaStream([event.track]);
              this.remoteVoiceStream = voiceStream;
              this.attachPartnerAudio(voiceStream);
              this.setupPartnerAnalyser(voiceStream);
              for (const l of this.listeners) l.onRemoteStream?.(voiceStream, 'voice');
            }
          };
        } else if (event.track.kind === 'video') {
          const resolvedKind: 'camera' | 'screen' = streamKind === 'screen' ? 'screen' : 'camera';
          if (resolvedKind === 'screen') {
            this.remoteScreenVideoTrack = event.track;
            this.emitRemoteScreenStream(rawStream);
          } else {
            this.remoteCameraVideoTrack = event.track;
            this.emitRemoteCameraStream(rawStream);
          }

          event.track.onunmute = () => {
            if (this.pc !== pc) return;
            const latestKind = resolveKind();
            if (latestKind === 'screen' || this.remoteScreenVideoTrack === event.track) {
              this.remoteScreenVideoTrack = event.track;
              this.emitRemoteScreenStream(rawStream);
            } else {
              this.remoteCameraVideoTrack = event.track;
              this.emitRemoteCameraStream(rawStream);
            }
          };

          event.track.onended = () => {
            if (this.pc !== pc) return;
            if (this.remoteScreenVideoTrack === event.track) {
              this.remoteScreenVideoTrack = null;
              this.remoteScreenStream = null;
              for (const l of this.listeners) l.onRemoteScreenChange?.(null);
            }
            if (this.remoteCameraVideoTrack === event.track) {
              this.remoteCameraVideoTrack = null;
              this.remoteCameraStream = null;
              for (const l of this.listeners) l.onRemoteCameraChange?.(null);
            }
          };
        }
        this.emitDebugStats();
      };

      pc.oniceconnectionstatechange = () => {
        if (this.pc !== pc) return;
        this.handleConnectionStateTransition();
      };

      pc.onconnectionstatechange = () => {
        if (this.pc !== pc) return;
        this.handleConnectionStateTransition();
      };

      // Attach local audio or ensure recvonly audio transceiver so voice always works even if mic is denied
      if (this.localVoiceStream && this.localVoiceStream.getAudioTracks()[0]) {
        const track = this.localVoiceStream.getAudioTracks()[0];
        this.voiceSender = pc.addTrack(track, this.localVoiceStream);
        this.announceStream('voice', this.localVoiceStream, true);
      } else {
        const trans = pc.addTransceiver('audio', { direction: 'recvonly' });
        this.voiceSender = trans.sender;
      }

      if (this.localCameraStream && this.localCameraStream.getVideoTracks()[0]) {
        const track = this.localCameraStream.getVideoTracks()[0];
        this.cameraSender = pc.addTrack(track, this.localCameraStream);
        this.announceStream('camera', this.localCameraStream, true);
      }

      if (this.localScreenStream) {
        const vTrack = this.localScreenStream.getVideoTracks()[0];
        const aTrack = this.localScreenStream.getAudioTracks()[0];
        this.announceStream('screen', this.localScreenStream, true);
        if (vTrack) this.screenVideoSender = pc.addTrack(vTrack, this.localScreenStream);
        if (aTrack) this.screenAudioSender = pc.addTrack(aTrack, this.localScreenStream);
      }

      this.startStatsMonitoring();
      this.emitDebugStats();
    })();

    try {
      await this.startingCallPromise;
      if (announceReady && this.pc && this.pc.signalingState !== 'closed') {
        this.sendReadyAndSync();
        if (this.partnerOnline) {
          if (!this.isPolite) {
            void this.triggerOffer(false);
          } else {
            const createdPc = this.pc;
            this.pendingNegotiation = true;
            setTimeout(() => {
              if (
                this.pc === createdPc &&
                createdPc.signalingState === 'stable' &&
                !createdPc.remoteDescription &&
                !this.makingOffer &&
                this.partnerOnline
              ) {
                this.pendingNegotiation = false;
                void this.triggerOffer(false);
              }
            }, 300);
          }
        }
      }
    } finally {
      this.startingCallPromise = null;
    }
  }

  private handleConnectionStateTransition(): void {
    const pc = this.pc;
    if (!pc) return;

    const iceState = pc.iceConnectionState;
    const connState = pc.connectionState;

    if (iceState === 'connected' || iceState === 'completed' || connState === 'connected') {
      this.iceRestartAttempts = 0;
      this.lastError = null;
      if (this.disconnectRecoveryTimer) {
        clearTimeout(this.disconnectRecoveryTimer);
        this.disconnectRecoveryTimer = null;
      }
    } else if (iceState === 'failed' || connState === 'failed') {
      this.lastError = `اتصال WebRTC ناموفق شد (${iceState})`;
      for (const l of this.listeners) l.onQualityChange?.('disconnected');
      this.scheduleIceRestart(900);
    } else if (iceState === 'disconnected' || connState === 'disconnected') {
      for (const l of this.listeners) l.onQualityChange?.('disconnected');
      this.scheduleIceRestart(2500);
    }

    this.emitDebugStats();
  }

  private scheduleIceRestart(delayMs: number): void {
    if (this.disconnectRecoveryTimer) clearTimeout(this.disconnectRecoveryTimer);
    this.disconnectRecoveryTimer = setTimeout(() => {
      this.disconnectRecoveryTimer = null;
      const pc = this.pc;
      if (!pc || pc.signalingState === 'closed') return;
      const bad =
        pc.iceConnectionState === 'failed' ||
        pc.iceConnectionState === 'disconnected' ||
        pc.connectionState === 'failed' ||
        pc.connectionState === 'disconnected';

      if (bad && this.iceRestartAttempts < 5) {
        this.iceRestartAttempts++;
        const isHardFail = pc.iceConnectionState === 'failed' || pc.connectionState === 'failed';
        if (
          isHardFail &&
          this.iceTransportPolicy === 'relay' &&
          (this.localCandidates.relay === 0 || this.iceRestartAttempts >= 2)
        ) {
          this.iceTransportPolicy = 'all';
          void this.rebuildPeerConnection();
          return;
        }
        if (
          isHardFail &&
          this.iceTransportPolicy === 'all' &&
          this.turnConfigured &&
          this.iceRestartAttempts >= 2
        ) {
          this.iceTransportPolicy = 'relay';
          void this.rebuildPeerConnection();
          return;
        }
        void this.triggerOffer(true);
      }
    }, delayMs);
  }

  private handlePartnerCameOnline(): void {
    void this.enqueueSignaling(async () => {
      this.sendReadyAndSync();
      const pc = this.pc;
      if (!pc || pc.signalingState === 'closed') return;

      if (pc.signalingState === 'have-local-offer') {
        try {
          await pc.setLocalDescription({ type: 'rollback' });
          this.pendingNegotiation = true;
        } catch {}
      }

      if (!this.isPolite && pc.signalingState === 'stable') {
        const needsRestart =
          Boolean(pc.remoteDescription) ||
          pc.iceConnectionState === 'failed' ||
          pc.iceConnectionState === 'disconnected';
        this.pendingNegotiation = false;
        await this.runOffer(pc, needsRestart);
      } else if (this.isPolite) {
        this.pendingNegotiation = true;
        setTimeout(() => {
          if (
            this.pc === pc &&
            pc.signalingState === 'stable' &&
            !this.makingOffer &&
            this.pendingNegotiation &&
            this.partnerOnline
          ) {
            this.pendingNegotiation = false;
            void this.triggerOffer(Boolean(pc.remoteDescription));
          }
        }, 350);
      }
    });
  }

  public async triggerOffer(iceRestart = false): Promise<void> {
    await this.enqueueSignaling(async () => {
      const pc = this.pc;
      if (!pc || pc.signalingState === 'closed') return;
      await this.runOffer(pc, iceRestart);
    });
  }

  private async runOffer(pc: RTCPeerConnection, iceRestart: boolean): Promise<void> {
    if (this.pc !== pc || pc.signalingState === 'closed') return;
    if (!this.partnerOnline || this.makingOffer || pc.signalingState !== 'stable') {
      this.pendingNegotiation = true;
      return;
    }

    this.pendingNegotiation = false;
    try {
      this.makingOffer = true;
      if (iceRestart && typeof pc.restartIce === 'function') {
        try { pc.restartIce(); } catch {}
      }
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      if (this.pc !== pc || pc.signalingState !== 'stable') {
        this.pendingNegotiation = true;
        return;
      }
      await pc.setLocalDescription(offer);
      // Re-announce active streams after setLocalDescription so transceiver.mid values are populated
      this.announceAllActiveStreams();
      socketService.send({
        t: 'rtc.signal',
        kind: 'offer',
        data: pc.localDescription,
      });
    } catch (err: any) {
      this.lastError = err?.message || 'Offer creation failed';
    } finally {
      this.makingOffer = false;
      this.emitDebugStats();
    }
  }

  public async rebuildPeerConnection(): Promise<void> {
    if (this.disconnectRecoveryTimer) {
      clearTimeout(this.disconnectRecoveryTimer);
      this.disconnectRecoveryTimer = null;
    }
    if (this.pc) {
      try { this.pc.close(); } catch {}
      this.pc = null;
    }
    this.remoteCameraStream = null;
    this.remoteScreenStream = null;
    this.remoteCameraVideoTrack = null;
    this.remoteScreenVideoTrack = null;
    this.remoteScreenAudioTrack = null;
    this.remoteStreamsById.clear();
    this.remoteTrackStreams.clear();
    this.remoteTracksById.clear();
    this.remoteTrackByMid.clear();
    for (const l of this.listeners) {
      l.onRemoteCameraChange?.(null);
      l.onRemoteScreenChange?.(null);
    }
    await this.startCallInternal(true);
  }

  private announceAllActiveStreams(): void {
    if (this.localVoiceStream) {
      this.announceStream('voice', this.localVoiceStream, true);
    }
    if (this.localCameraStream) {
      this.announceStream('camera', this.localCameraStream, true);
    }
    if (this.localScreenStream) {
      this.announceStream('screen', this.localScreenStream, true);
    }
  }

  private sendReadyAndSync(): void {
    this.announceAllActiveStreams();
    socketService.send({
      t: 'rtc.signal',
      kind: 'ready',
      data: { ts: Date.now(), hasTurn: this.turnConfigured },
    });
  }

  private findRemoteTrackForSignal(
    trackId: string | null | undefined,
    mid: string | null | undefined,
    streamId: string | null | undefined,
    mediaKind: 'video' | 'audio'
  ): MediaStreamTrack | null {
    if (trackId && this.remoteTracksById.has(trackId)) {
      const t = this.remoteTracksById.get(trackId)!;
      if (t.readyState !== 'ended') return t;
    }
    if (mid) {
      const midStr = String(mid);
      const byMid = this.remoteTrackByMid.get(midStr);
      if (byMid && byMid.kind === mediaKind && byMid.readyState !== 'ended') {
        return byMid;
      }
      const trans = this.pc?.getTransceivers?.().find((tr) => tr.mid && String(tr.mid) === midStr);
      if (trans?.receiver?.track && trans.receiver.track.kind === mediaKind && trans.receiver.track.readyState !== 'ended') {
        return trans.receiver.track;
      }
    }
    if (streamId && this.remoteStreamsById.has(streamId)) {
      const s = this.remoteStreamsById.get(streamId)!;
      const tracks = mediaKind === 'video' ? s.getVideoTracks() : s.getAudioTracks();
      const live = tracks.find((t) => t.readyState !== 'ended');
      if (live) return live;
    }
    return null;
  }

  public handleSignal(kind: 'offer' | 'answer' | 'candidate' | 'streams' | 'ready', data: any): Promise<void> {
    this.partnerOnline = true;

    if (kind === 'streams') {
      if (data && data.kind) {
        if (data.streamId) {
          this.remoteStreamKinds.set(data.streamId, data.kind);
        }
        if (data.videoTrackId) {
          this.remoteTrackKinds.set(data.videoTrackId, data.kind);
        }
        if (data.audioTrackId) {
          this.remoteTrackKinds.set(data.audioTrackId, data.kind);
        }
        if (data.videoMid) {
          this.remoteMidKinds.set(String(data.videoMid), data.kind);
        }
        if (data.audioMid) {
          this.remoteMidKinds.set(String(data.audioMid), data.kind);
        }

        const matchedStream: MediaStream | null =
          (data.streamId && this.remoteStreamsById.get(data.streamId)) ||
          (data.videoTrackId && this.remoteTrackStreams.get(data.videoTrackId)) ||
          (data.audioTrackId && this.remoteTrackStreams.get(data.audioTrackId)) ||
          null;

        if (data.kind === 'voice' && data.active === true) {
          const aTrack = this.findRemoteTrackForSignal(data.audioTrackId, data.audioMid, data.streamId, 'audio');
          if (aTrack && aTrack !== this.remoteScreenAudioTrack) {
            const voiceStream = new MediaStream([aTrack]);
            this.remoteVoiceStream = voiceStream;
            this.attachPartnerAudio(voiceStream);
            this.setupPartnerAnalyser(voiceStream);
            for (const l of this.listeners) l.onRemoteStream?.(voiceStream, 'voice');
          }
        } else if (data.kind === 'camera') {
          if (data.active === false) {
            this.remoteCameraStream = null;
            for (const l of this.listeners) l.onRemoteCameraChange?.(null);
          } else if (data.active === true) {
            const vTrack = this.findRemoteTrackForSignal(data.videoTrackId, data.videoMid, data.streamId, 'video');
            if (vTrack) {
              this.remoteCameraVideoTrack = vTrack;
            }
            const camFallback = matchedStream || this.remoteCameraStream || this.preservedRemoteCameraStream;
            if (this.remoteCameraVideoTrack || camFallback) {
              this.emitRemoteCameraStream(camFallback);
            }
          }
        } else if (data.kind === 'screen') {
          if (data.active === false) {
            this.remoteScreenStream = null;
            for (const l of this.listeners) l.onRemoteScreenChange?.(null);
          } else if (data.active === true) {
            let vTrack = this.findRemoteTrackForSignal(data.videoTrackId, data.videoMid, data.streamId, 'video');
            const aTrack = this.findRemoteTrackForSignal(data.audioTrackId, data.audioMid, data.streamId, 'audio');

            // If pc.ontrack ran before 'streams' metadata arrived, it may have placed the screen track in remoteCameraVideoTrack
            if (!vTrack && this.remoteCameraVideoTrack) {
              const camTrackId = this.remoteCameraVideoTrack.id;
              if (
                camTrackId === data.videoTrackId ||
                this.remoteTrackKinds.get(camTrackId) === 'screen' ||
                (matchedStream && matchedStream.getVideoTracks().some((t: MediaStreamTrack) => t.id === camTrackId))
              ) {
                vTrack = this.remoteCameraVideoTrack;
              }
            }

            if (vTrack) {
              if (this.remoteCameraVideoTrack === vTrack) {
                this.remoteCameraVideoTrack = null;
                this.remoteCameraStream = null;
                this.preservedRemoteCameraStream = null;
                for (const l of this.listeners) l.onRemoteCameraChange?.(null);
              }
              this.remoteScreenVideoTrack = vTrack;
            }
            if (aTrack) {
              this.remoteScreenAudioTrack = aTrack;
              if (
                this.remoteVoiceStream &&
                this.remoteVoiceStream.getAudioTracks().some((t: MediaStreamTrack) => t.id === aTrack.id)
              ) {
                this.remoteVoiceStream = null;
                if (this.partnerAudioElement) {
                  this.partnerAudioElement.srcObject = null;
                }
              }
            }

            const scrFallback = matchedStream || this.remoteScreenStream || this.preservedRemoteScreenStream;
            if (scrFallback && this.remoteCameraStream && this.remoteCameraStream.id === scrFallback.id) {
              this.remoteCameraStream = null;
              if (this.preservedRemoteCameraStream?.id === scrFallback.id) {
                this.preservedRemoteCameraStream = null;
              }
              for (const l of this.listeners) l.onRemoteCameraChange?.(null);
            }
            if (this.partnerAudioElement && scrFallback && this.partnerAudioElement.srcObject === scrFallback && data.audioTrackId) {
              this.partnerAudioElement.srcObject = null;
            }
            if (this.remoteScreenVideoTrack || this.remoteScreenAudioTrack || scrFallback) {
              this.emitRemoteScreenStream(scrFallback);
            }
          }
        }
      }
      return Promise.resolve();
    }

    return this.enqueueSignaling(async () => {
      this.partnerOnline = true;

      if (!this.pc || this.pc.signalingState === 'closed') {
        await this.startCallInternal(false);
      }
      const pc = this.pc;
      if (!pc || pc.signalingState === 'closed') return;

      if (kind === 'ready') {
        // Partner entered room or rebuilt connection: rollback any orphaned local offer and negotiate cleanly
        this.announceAllActiveStreams();

        if (pc.signalingState === 'have-local-offer') {
          try {
            await pc.setLocalDescription({ type: 'rollback' });
            this.pendingNegotiation = true;
          } catch {}
        }

        if (!this.isPolite) {
          const needsRestart =
            Boolean(pc.remoteDescription) ||
            pc.iceConnectionState === 'failed' ||
            pc.iceConnectionState === 'disconnected';
          this.pendingNegotiation = false;
          await this.runOffer(pc, needsRestart);
        } else {
          this.pendingNegotiation = true;
          setTimeout(() => {
            if (
              this.pc === pc &&
              pc.signalingState === 'stable' &&
              !this.makingOffer &&
              this.pendingNegotiation &&
              this.partnerOnline
            ) {
              this.pendingNegotiation = false;
              void this.triggerOffer(Boolean(pc.remoteDescription));
            }
          }, 350);
        }
        return;
      }

      try {
        if (kind === 'offer') {
          const readyForOffer =
            !this.makingOffer &&
            (pc.signalingState === 'stable' || this.isSettingRemoteAnswerPending);
          const offerCollision = !readyForOffer;

          this.ignoreOffer = !this.isPolite && offerCollision;
          if (this.ignoreOffer) return;

          if (offerCollision && this.isPolite) {
            try {
              await pc.setLocalDescription({ type: 'rollback' });
              this.pendingNegotiation = true;
            } catch {}
          }

          await pc.setRemoteDescription(new RTCSessionDescription(data));
          await this.flushIceCandidates();

          if (this.pc !== pc || (pc.signalingState as string) === 'closed') return;
          await pc.setLocalDescription();
          this.announceAllActiveStreams();
          socketService.send({
            t: 'rtc.signal',
            kind: 'answer',
            data: pc.localDescription,
          });
        } else if (kind === 'answer') {
          if (pc.signalingState === 'have-local-offer') {
            this.isSettingRemoteAnswerPending = true;
            try {
              await pc.setRemoteDescription(new RTCSessionDescription(data));
              await this.flushIceCandidates();
            } finally {
              this.isSettingRemoteAnswerPending = false;
            }
          }
        } else if (kind === 'candidate') {
          if (data && data.candidate) {
            const typ = parseCandidateType(data.candidate);
            this.remoteCandidates.total++;
            if (typ) this.remoteCandidates[typ]++;

            try {
              if (pc.remoteDescription && pc.remoteDescription.type) {
                await pc.addIceCandidate(new RTCIceCandidate(data));
              } else {
                this.iceCandidatesBuffer.push(data);
              }
            } catch (err) {
              if (!this.ignoreOffer) throw err;
            }
          }
        }
      } catch (err: any) {
        this.lastError = err?.message || 'Signaling error';
        console.warn('RTC Signal handling error:', err);
      } finally {
        this.emitDebugStats();
      }
    });
  }

  private async flushIceCandidates(): Promise<void> {
    if (!this.pc || !this.pc.remoteDescription) return;
    const queued = [...this.iceCandidatesBuffer];
    this.iceCandidatesBuffer = [];
    for (const c of queued) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {}
    }
  }

  private getSenderMid(sender: RTCRtpSender | null): string | null {
    if (!sender || !this.pc || typeof this.pc.getTransceivers !== 'function') return null;
    const trans = this.pc.getTransceivers().find((t) => t.sender === sender);
    return trans?.mid ? String(trans.mid) : null;
  }

  private announceStream(
    kind: 'voice' | 'camera' | 'screen',
    stream: MediaStream | null,
    active: boolean
  ): void {
    const videoMid =
      kind === 'camera'
        ? this.getSenderMid(this.cameraSender)
        : kind === 'screen'
        ? this.getSenderMid(this.screenVideoSender)
        : null;
    const audioMid =
      kind === 'voice'
        ? this.getSenderMid(this.voiceSender)
        : kind === 'screen'
        ? this.getSenderMid(this.screenAudioSender)
        : null;

    socketService.send({
      t: 'rtc.signal',
      kind: 'streams',
      data: {
        kind,
        streamId: stream?.id || '',
        videoTrackId: stream?.getVideoTracks()[0]?.id || null,
        audioTrackId: stream?.getAudioTracks()[0]?.id || null,
        videoMid,
        audioMid,
        active,
      },
    });
  }

  // -------------------------------------------------------------
  // AUDIO ANALYSIS & AUTO-DUCKING
  // -------------------------------------------------------------

  private setupLocalAnalyser(stream: MediaStream): void {
    try {
      if (!this.audioCtx) {
        this.audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      }
      const source = this.audioCtx.createMediaStreamSource(stream);
      this.myAnalyser = this.audioCtx.createAnalyser();
      this.myAnalyser.fftSize = 256;
      source.connect(this.myAnalyser);
    } catch {}
  }

  private setupPartnerAnalyser(stream: MediaStream): void {
    try {
      if (!this.audioCtx) {
        this.audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      }
      const source = this.audioCtx.createMediaStreamSource(stream);
      this.partnerAnalyser = this.audioCtx.createAnalyser();
      this.partnerAnalyser.fftSize = 256;
      source.connect(this.partnerAnalyser);
    } catch {}
  }

  private attachPartnerAudio(stream: MediaStream): void {
    if (!this.partnerAudioElement) {
      this.partnerAudioElement = document.createElement('audio');
      this.partnerAudioElement.autoplay = true;
      (this.partnerAudioElement as any).playsInline = true;
      document.body.appendChild(this.partnerAudioElement);
    }
    this.partnerAudioElement.srcObject = stream;
    this.partnerAudioElement
      .play()
      .then(() => {
        if (this.audioPlaybackBlocked) {
          this.audioPlaybackBlocked = false;
          for (const l of this.listeners) l.onAudioBlockedChange?.(false);
        }
      })
      .catch(() => {
        this.audioPlaybackBlocked = true;
        for (const l of this.listeners) l.onAudioBlockedChange?.(true);
      });
  }

  private startAudioAnalysis(): void {
    if (this.audioAnalysisTimer) return;

    const myBuf = new Uint8Array(128);
    const partnerBuf = new Uint8Array(128);

    this.audioAnalysisTimer = setInterval(() => {
      if (this.myAnalyser) {
        this.myAnalyser.getByteFrequencyData(myBuf);
        let mySum = 0;
        for (let i = 0; i < myBuf.length; i++) mySum += myBuf[i];
        const myAvg = mySum / myBuf.length;
        const mySpeaking = this.isMicEnabled() && myAvg > 20;

        for (const l of this.listeners) l.onMySpeaking?.(mySpeaking);

        if (!this.isMicEnabled() && myAvg > 25) {
          this.mutedTalkingCounter++;
          if (this.mutedTalkingCounter >= 6) {
            const now = Date.now();
            if (now - this.lastMutedWarnTime > 30000) {
              this.lastMutedWarnTime = now;
              for (const l of this.listeners) l.onMutedTalking?.();
            }
          }
        } else {
          this.mutedTalkingCounter = 0;
        }
      }

      if (this.partnerAnalyser) {
        this.partnerAnalyser.getByteFrequencyData(partnerBuf);
        let partnerSum = 0;
        for (let i = 0; i < partnerBuf.length; i++) partnerSum += partnerBuf[i];
        const partnerAvg = partnerSum / partnerBuf.length;
        const partnerSpeaking = partnerAvg > 20;

        for (const l of this.listeners) l.onPartnerSpeaking?.(partnerSpeaking);
      }
    }, 100);
  }

  private startStatsMonitoring(): void {
    if (this.statsTimer) clearInterval(this.statsTimer);

    this.statsTimer = setInterval(async () => {
      if (!this.pc || this.pc.signalingState === 'closed') return;
      try {
        const stats = await this.pc.getStats();
        let quality: RtcConnectionQuality =
          this.pc.iceConnectionState === 'connected' || this.pc.iceConnectionState === 'completed'
            ? 'good'
            : 'disconnected';

        const localCandMap = new Map<string, any>();
        const remoteCandMap = new Map<string, any>();
        let activePair: any = null;
        let bytesSent = 0;
        let bytesReceived = 0;

        stats.forEach((report) => {
          if (report.type === 'local-candidate') localCandMap.set(report.id, report);
          if (report.type === 'remote-candidate') remoteCandMap.set(report.id, report);
          if (report.type === 'outbound-rtp' && typeof report.bytesSent === 'number') {
            bytesSent += report.bytesSent;
          }
          if (report.type === 'inbound-rtp' && typeof report.bytesReceived === 'number') {
            bytesReceived += report.bytesReceived;
          }
          if (
            report.type === 'candidate-pair' &&
            (report.selected || report.nominated || report.state === 'succeeded')
          ) {
            if (!activePair || report.selected || report.nominated) {
              activePair = report;
            }
          }
        });

        this.lastBytesSent = bytesSent;
        this.lastBytesReceived = bytesReceived;

        if (activePair) {
          const lc = localCandMap.get(activePair.localCandidateId);
          const rc = remoteCandMap.get(activePair.remoteCandidateId);
          const rttMs =
            typeof activePair.currentRoundTripTime === 'number'
              ? Math.round(activePair.currentRoundTripTime * 1000)
              : null;

          this.lastSelectedPair = {
            localType: lc?.candidateType || 'unknown',
            remoteType: rc?.candidateType || 'unknown',
            protocol: (lc?.protocol || activePair.protocol || 'udp').toUpperCase(),
            rttMs,
            state: activePair.state || 'unknown',
          };

          if (activePair.state === 'succeeded') {
            if (rttMs !== null && rttMs > 300) quality = 'poor';
            else if (rttMs !== null && rttMs > 150) quality = 'fair';
            else quality = 'good';
          }
        } else {
          this.lastSelectedPair = null;
        }

        for (const l of this.listeners) l.onQualityChange?.(quality);
        this.emitDebugStats();
      } catch {}
    }, 1500);
  }

  public getDebugStats(): RtcDebugStats {
    const localAudioTrack =
      this.localVoiceStream?.getAudioTracks()[0] || this.localScreenStream?.getAudioTracks()[0];
    const localVideoTrack =
      this.localCameraStream?.getVideoTracks()[0] || this.localScreenStream?.getVideoTracks()[0];
    const remoteAudioTrack =
      this.remoteVoiceStream?.getAudioTracks()[0] ||
      this.remoteScreenAudioTrack ||
      this.remoteScreenStream?.getAudioTracks()[0];
    const remoteVideoTrack =
      this.remoteCameraVideoTrack ||
      this.remoteScreenVideoTrack ||
      this.remoteCameraStream?.getVideoTracks()[0] ||
      this.remoteScreenStream?.getVideoTracks()[0];

    const describeTrack = (t?: MediaStreamTrack | null, isAudio = false): string => {
      if (!t) return 'off';
      if (t.readyState === 'ended') return 'ended';
      if (t.muted) return 'remote-muted';
      if (isAudio && !t.enabled) return 'muted';
      return 'live';
    };

    return {
      iceGatheringState: this.pc ? this.pc.iceGatheringState : 'none',
      iceConnectionState: this.pc ? this.pc.iceConnectionState : 'none',
      connectionState: this.pc ? this.pc.connectionState : 'none',
      signalingState: this.pc ? this.pc.signalingState : 'none',
      iceTransportPolicy: this.iceTransportPolicy,
      turnConfigured: this.turnConfigured,
      providers: this.iceProviders,
      configured: this.iceConfigured,
      serverErrors: this.iceServerErrors,
      transports: this.iceTransports,
      localCandidates: { ...this.localCandidates },
      remoteCandidates: { ...this.remoteCandidates },
      selectedPair: this.lastSelectedPair,
      localAudio: describeTrack(localAudioTrack, true),
      localVideo: describeTrack(localVideoTrack, false),
      remoteAudio: describeTrack(remoteAudioTrack, true),
      remoteVideo: describeTrack(remoteVideoTrack, false),
      bytesSent: this.lastBytesSent,
      bytesReceived: this.lastBytesReceived,
      audioPlaybackBlocked: this.audioPlaybackBlocked,
      lastError: this.lastError,
    };
  }

  private emitDebugStats(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getDebugStats();
    for (const l of this.listeners) {
      l.onDebugStats?.(snap);
    }
  }

  public leaveCall(): void {
    this.inCall = false;
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.disconnectRecoveryTimer) {
      clearTimeout(this.disconnectRecoveryTimer);
      this.disconnectRecoveryTimer = null;
    }
    if (this.pc) {
      try { this.pc.close(); } catch {}
      this.pc = null;
    }
    this.voiceSender = null;
    this.cameraSender = null;
    this.screenVideoSender = null;
    this.screenAudioSender = null;
    this.remoteVoiceStream = null;
    this.remoteCameraStream = null;
    this.preservedRemoteCameraStream = null;
    this.remoteScreenStream = null;
    this.preservedRemoteScreenStream = null;
    this.remoteCameraVideoTrack = null;
    this.remoteScreenVideoTrack = null;
    this.remoteScreenAudioTrack = null;
    this.remoteStreamsById.clear();
    this.remoteTrackStreams.clear();
    this.remoteTracksById.clear();
    this.remoteTrackByMid.clear();
    this.emitDebugStats();
  }

  public destroy(): void {
    this.leaveCall();
    if (this.audioAnalysisTimer) {
      clearInterval(this.audioAnalysisTimer);
      this.audioAnalysisTimer = null;
    }

    if (this.localVoiceStream) {
      for (const t of this.localVoiceStream.getTracks()) t.stop();
      this.localVoiceStream = null;
    }
    if (this.localCameraStream) {
      for (const t of this.localCameraStream.getTracks()) t.stop();
      this.localCameraStream = null;
    }
    if (this.localScreenStream) {
      for (const t of this.localScreenStream.getTracks()) t.stop();
      this.localScreenStream = null;
    }

    if (this.partnerAudioElement) {
      this.partnerAudioElement.remove();
      this.partnerAudioElement = null;
    }
  }
}

export const rtcService = new ReyLaRTC();
