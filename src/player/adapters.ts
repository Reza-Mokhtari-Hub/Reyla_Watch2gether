/**
 * Uniform Player Adapters for ReyLa.
 * HtmlVideoAdapter (direct MP4/WebM, HLS via dynamic hls.js, and Local File),
 * YouTubeAdapter (YouTube Iframe API with shielding).
 */

import type { MediaInfo } from '../../shared/protocol';

export interface PlayerAdapterEvents {
  onReady?: () => void;
  onBuffering?: (isBuffering: boolean) => void;
  onEnded?: () => void;
  onError?: (err: string) => void;
  onTimeUpdate?: (time: number) => void;
  onDurationChange?: (dur: number) => void;
  onLiveAudioBlocked?: (blocked: boolean) => void;
}

export interface PlayerAdapter {
  load(media: MediaInfo): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  seek(pos: number): void;
  getTime(): number;
  getDuration(): number;
  isReady(): boolean;
  isPaused(): boolean;
  setPlaybackRate(rate: number): void;
  setVolume(vol: number): void;
  getBufferedEnd(): number;
  destroy(): void;
}

// -------------------------------------------------------------
// HTML5 VIDEO ADAPTER (Direct URL / HLS / Local File / Screen)
// -------------------------------------------------------------

export class HtmlVideoAdapter implements PlayerAdapter {
  private hls: any = null;
  private currentObjectUrl: string | null = null;
  private ready = false;
  private destroyed = false;
  private isLiveMode = false;
  private pendingSeekPos: number | null = null;
  private hlsRecoveryCount = 0;

  constructor(
    private videoEl: HTMLVideoElement,
    private events: PlayerAdapterEvents = {}
  ) {
    this.videoEl.playsInline = true;
    this.videoEl.controls = false;
    this.videoEl.preload = 'auto';

    const markReadyIfBuffered = () => {
      if (this.destroyed || this.isLiveMode) return;
      if (!this.videoEl.seeking && this.videoEl.readyState >= 2) {
        this.ready = true;
        this.events.onReady?.();
      }
    };

    this.videoEl.onloadedmetadata = () => {
      if (this.destroyed) return;
      if (Number.isFinite(this.videoEl.duration) && this.videoEl.duration > 0) {
        this.events.onDurationChange?.(this.videoEl.duration);
      }
      if (this.pendingSeekPos !== null && !this.isLiveMode) {
        const target =
          Number.isFinite(this.videoEl.duration) && this.videoEl.duration > 0
            ? Math.min(this.videoEl.duration, Math.max(0, this.pendingSeekPos))
            : Math.max(0, this.pendingSeekPos);
        this.pendingSeekPos = null;
        try {
          this.videoEl.currentTime = target;
        } catch {}
      }
    };

    this.videoEl.onloadeddata = markReadyIfBuffered;
    this.videoEl.oncanplay = markReadyIfBuffered;
    this.videoEl.onseeked = () => {
      if (this.destroyed || this.isLiveMode) return;
      if (this.videoEl.readyState >= 2) {
        this.ready = true;
        this.events.onReady?.();
      }
    };

    this.videoEl.onwaiting = () => {
      if (!this.destroyed && !this.isLiveMode) this.events.onBuffering?.(true);
    };

    this.videoEl.onplaying = () => {
      if (!this.destroyed) {
        this.events.onBuffering?.(false);
        markReadyIfBuffered();
      }
    };

    this.videoEl.onended = () => {
      if (!this.destroyed && !this.isLiveMode) this.events.onEnded?.();
    };

    this.videoEl.onerror = () => {
      if (this.destroyed) return;
      const err = this.videoEl.error;
      // Ignore empty-src errors triggered when clearing src on unmount
      if (!this.videoEl.getAttribute('src') && !this.videoEl.srcObject) return;
      let msg = 'خطا در بارگذاری یا فرمت ویدیو';
      if (err?.code === 2) msg = 'خطای شبکه هنگام دریافت ویدیو';
      else if (err?.code === 3) msg = 'خطا در رمزگشایی ویدیو (کدک پشتیبانی نمی‌شود)';
      else if (err?.code === 4) msg = 'لینک ویدیو در دسترس نیست یا فرمت آن پشتیبانی نمی‌شود';
      this.events.onError?.(msg);
    };

    this.videoEl.ondurationchange = () => {
      if (!this.destroyed && Number.isFinite(this.videoEl.duration)) {
        this.events.onDurationChange?.(this.videoEl.duration);
      }
    };
  }

  async load(media: MediaInfo): Promise<void> {
    if (this.destroyed) return;
    this.ready = false;
    this.pendingSeekPos = null;
    this.hlsRecoveryCount = 0;
    this.isLiveMode = media.kind === 'screen' || media.kind === 'stream';
    this.videoEl.muted = false;
    this.videoEl.srcObject = null;
    this.cleanupHls();

    if (this.currentObjectUrl) {
      URL.revokeObjectURL(this.currentObjectUrl);
      this.currentObjectUrl = null;
    }

    if (media.kind === 'file' || this.isLiveMode) {
      return;
    }

    const src = media.url || '';
    if (!src) {
      this.events.onError?.('آدرس ویدیو خالی است.');
      return;
    }

    const isHls = src.toLowerCase().includes('.m3u8');

    if (isHls) {
      if (this.videoEl.canPlayType('application/vnd.apple.mpegurl')) {
        this.videoEl.src = src;
        this.videoEl.load();
      } else {
        try {
          const HlsModule = (await import('hls.js')).default;
          if (this.destroyed) return;
          if (HlsModule.isSupported()) {
            this.hls = new HlsModule({
              enableWorker: true,
              lowLatencyMode: false,
            });
            this.hls.loadSource(src);
            this.hls.attachMedia(this.videoEl);
            this.hls.on(HlsModule.Events.MANIFEST_PARSED, () => {
              if (this.destroyed) return;
              if (this.pendingSeekPos !== null && this.videoEl.readyState >= 1) {
                try {
                  this.videoEl.currentTime = this.pendingSeekPos;
                  this.pendingSeekPos = null;
                } catch {}
              }
              if (this.videoEl.readyState >= 2 && !this.videoEl.seeking) {
                this.ready = true;
                this.events.onReady?.();
              }
            });
            this.hls.on(HlsModule.Events.ERROR, (_: any, data: any) => {
              if (this.destroyed || !data.fatal) return;
              if (this.hlsRecoveryCount < 2) {
                this.hlsRecoveryCount++;
                if (data.type === HlsModule.ErrorTypes.NETWORK_ERROR) {
                  this.hls.startLoad();
                  return;
                }
                if (data.type === HlsModule.ErrorTypes.MEDIA_ERROR) {
                  this.hls.recoverMediaError();
                  return;
                }
              }
              this.events.onError?.('خطا در پخش استریم HLS (ممکن است محدودیت CORS یا قطع بودن لینک باشد).');
            });
          } else {
            this.events.onError?.('پخش فرمت HLS در این مرورگر پشتیبانی نمی‌شود.');
          }
        } catch {
          this.events.onError?.('بارگذاری موتور پخش HLS با خطا مواجه شد.');
        }
      }
    } else {
      this.videoEl.src = src;
      this.videoEl.load();
    }
  }

  public setLiveStream(stream: MediaStream | null, mutedPreview: boolean): void {
    if (this.destroyed) return;
    this.isLiveMode = true;
    this.pendingSeekPos = null;
    this.cleanupHls();
    if (this.currentObjectUrl) {
      URL.revokeObjectURL(this.currentObjectUrl);
      this.currentObjectUrl = null;
    }

    this.videoEl.removeAttribute('src');
    if (this.videoEl.srcObject !== stream) {
      this.videoEl.srcObject = stream;
    }
    this.videoEl.muted = mutedPreview;
    this.events.onLiveAudioBlocked?.(false);

    if (stream) {
      this.ready = true;
      const attemptPlay = () => {
        if (this.destroyed || this.videoEl.srcObject !== stream) return;
        this.videoEl.play().catch((err: any) => {
          if (err?.name === 'NotAllowedError') {
            // Retry muted if autoplay unmuted was blocked before user gesture
            this.videoEl.muted = true;
            this.videoEl.play().catch(() => {});
            if (!mutedPreview) {
              this.events.onLiveAudioBlocked?.(true);
            }
          }
        });
      };

      attemptPlay();
      for (const track of stream.getVideoTracks()) {
        track.addEventListener('unmute', attemptPlay, { once: true });
      }
      stream.addEventListener('addtrack', attemptPlay, { once: true });
      this.events.onReady?.();
    } else {
      this.ready = false;
    }
  }

  public unmuteLiveStream(): void {
    if (this.destroyed) return;
    this.videoEl.muted = false;
    this.videoEl.play().catch(() => {});
    this.events.onLiveAudioBlocked?.(false);
  }

  public attachLocalFile(file: File): void {
    if (this.destroyed) return;
    this.ready = false;
    this.isLiveMode = false;
    this.pendingSeekPos = null;
    this.videoEl.muted = false;
    this.videoEl.srcObject = null;
    this.cleanupHls();
    if (this.currentObjectUrl) {
      URL.revokeObjectURL(this.currentObjectUrl);
    }
    this.currentObjectUrl = URL.createObjectURL(file);
    this.videoEl.src = this.currentObjectUrl;
    this.videoEl.load();
  }

  async play(): Promise<void> {
    if (this.destroyed) return;
    try {
      await this.videoEl.play();
    } catch (err: any) {
      if (err?.name === 'NotAllowedError') {
        throw err;
      }
      // AbortError happens when play() is interrupted by load()/pause(); ignore safely
    }
  }

  pause(): void {
    if (!this.destroyed && !this.isLiveMode) {
      this.videoEl.pause();
    }
  }

  seek(pos: number): void {
    if (this.destroyed || this.isLiveMode || !Number.isFinite(pos) || pos < 0) return;
    if (this.videoEl.readyState < 1) {
      this.pendingSeekPos = pos;
      return;
    }
    this.pendingSeekPos = null;
    try {
      this.videoEl.currentTime = pos;
    } catch {}
  }

  getTime(): number {
    if (this.isLiveMode) return 0;
    return this.videoEl.currentTime || 0;
  }

  getDuration(): number {
    if (this.isLiveMode) return 0;
    return Number.isFinite(this.videoEl.duration) ? this.videoEl.duration : 0;
  }

  isReady(): boolean {
    if (this.isLiveMode) {
      return Boolean(this.videoEl.srcObject);
    }
    return this.ready && !this.videoEl.seeking && this.videoEl.readyState >= 2;
  }

  isPaused(): boolean {
    if (this.isLiveMode) return false;
    return this.videoEl.paused;
  }

  setPlaybackRate(rate: number): void {
    if (!this.destroyed && !this.isLiveMode && Number.isFinite(rate) && rate > 0) {
      try {
        if (Math.abs(this.videoEl.playbackRate - rate) > 0.002) {
          this.videoEl.playbackRate = rate;
        }
      } catch {}
    }
  }

  setVolume(vol: number): void {
    if (!this.destroyed && Number.isFinite(vol)) {
      try {
        this.videoEl.volume = Math.max(0, Math.min(1, vol));
      } catch {}
    }
  }

  getBufferedEnd(): number {
    if (this.isLiveMode) return 0;
    const b = this.videoEl.buffered;
    if (b && b.length > 0) {
      return b.end(b.length - 1);
    }
    return 0;
  }

  private cleanupHls(): void {
    if (this.hls) {
      try {
        this.hls.destroy();
      } catch {}
      this.hls = null;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.pendingSeekPos = null;
    this.cleanupHls();
    this.videoEl.onloadeddata = null;
    this.videoEl.oncanplay = null;
    this.videoEl.onloadedmetadata = null;
    this.videoEl.onseeked = null;
    this.videoEl.onwaiting = null;
    this.videoEl.onplaying = null;
    this.videoEl.onended = null;
    this.videoEl.onerror = null;
    this.videoEl.ondurationchange = null;
    if (this.currentObjectUrl) {
      URL.revokeObjectURL(this.currentObjectUrl);
      this.currentObjectUrl = null;
    }
    this.videoEl.pause();
    this.videoEl.muted = false;
    this.videoEl.removeAttribute('src');
    this.videoEl.srcObject = null;
    try {
      this.videoEl.load();
    } catch {}
  }
}

// -------------------------------------------------------------
// YOUTUBE ADAPTER (IFrame API)
// -------------------------------------------------------------

declare global {
  interface Window {
    YT: any;
    onYouTubeIframeAPIReady: () => void;
  }
}

let ytApiLoadingPromise: Promise<void> | null = null;

function loadYouTubeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApiLoadingPromise) return ytApiLoadingPromise;

  ytApiLoadingPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (prev) prev();
      resolve();
    };

    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(tag);
  });

  return ytApiLoadingPromise;
}

export class YouTubeAdapter implements PlayerAdapter {
  private player: any = null;
  private ready = false;
  private destroyed = false;
  private targetYtId = '';
  private pendingVolume: number | null = null;
  private reloadTimer: any = null;

  constructor(
    private containerId: string,
    private events: PlayerAdapterEvents = {}
  ) {}

  async load(media: MediaInfo): Promise<void> {
    if (this.destroyed) return;
    this.ready = false;
    this.targetYtId = media.ytId || '';
    if (this.reloadTimer) {
      clearTimeout(this.reloadTimer);
      this.reloadTimer = null;
    }

    await loadYouTubeApi();
    if (this.destroyed) return;

    return new Promise((resolve) => {
      if (this.player && this.player.cueVideoById) {
        this.player.cueVideoById(this.targetYtId);
        // Wait briefly for cue state change before reporting ready
        this.reloadTimer = setTimeout(() => {
          this.reloadTimer = null;
          if (!this.destroyed && !this.ready) {
            this.ready = true;
            this.events.onReady?.();
          }
          resolve();
        }, 450);
        return;
      }

      this.player = new window.YT.Player(this.containerId, {
        videoId: this.targetYtId,
        playerVars: {
          controls: 0,
          disablekb: 1,
          fs: 0,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          iv_load_policy: 3,
          enablejsapi: 1,
        },
        events: {
          onReady: () => {
            if (this.destroyed) return;
            this.ready = true;
            if (this.pendingVolume !== null && this.player?.setVolume) {
              this.player.setVolume(this.pendingVolume);
            }
            this.events.onReady?.();
            resolve();
          },
          onStateChange: (event: any) => {
            if (this.destroyed) return;
            if (event.data === 5 || event.data === 1 || event.data === 2) {
              if (!this.ready) {
                this.ready = true;
                this.events.onReady?.();
              }
            }
            if (event.data === 3) {
              this.events.onBuffering?.(true);
            } else if (event.data === 1) {
              this.events.onBuffering?.(false);
            } else if (event.data === 0) {
              this.events.onEnded?.();
            }
          },
          onError: (event: any) => {
            if (this.destroyed) return;
            let msg = 'خطا در بارگذاری ویدیوی یوتیوب';
            if (event.data === 101 || event.data === 150) {
              msg = 'صاحب این ویدیو امکان پخش در سایت‌های دیگر (Embed) را غیرفعال کرده است.';
            } else if (event.data === 100) {
              msg = 'ویدیوی یوتیوب یافت نشد یا خصوصی است.';
            }
            this.events.onError?.(msg);
            resolve();
          },
        },
      });
    });
  }

  async play(): Promise<void> {
    if (!this.destroyed && this.player && this.player.playVideo) {
      this.player.playVideo();
    }
  }

  pause(): void {
    if (!this.destroyed && this.player && this.player.pauseVideo) {
      this.player.pauseVideo();
    }
  }

  seek(pos: number): void {
    if (!this.destroyed && this.player && this.player.seekTo && Number.isFinite(pos)) {
      try {
        this.player.seekTo(Math.max(0, pos), true);
      } catch {}
    }
  }

  getTime(): number {
    return this.player && this.player.getCurrentTime ? this.player.getCurrentTime() : 0;
  }

  getDuration(): number {
    return this.player && this.player.getDuration ? this.player.getDuration() : 0;
  }

  isReady(): boolean {
    return this.ready;
  }

  isPaused(): boolean {
    if (!this.player || !this.player.getPlayerState) return false;
    const s = this.player.getPlayerState();
    return s === 2 || s === 5 || s === -1;
  }

  setPlaybackRate(_rate: number): void {}

  setVolume(vol: number): void {
    const pct = Math.round(Math.max(0, Math.min(1, vol)) * 100);
    this.pendingVolume = pct;
    if (!this.destroyed && this.player && this.player.setVolume) {
      this.player.setVolume(pct);
    }
  }

  getBufferedEnd(): number {
    if (this.player && this.player.getVideoLoadedFraction && this.player.getDuration) {
      return this.player.getVideoLoadedFraction() * this.player.getDuration();
    }
    return 0;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.reloadTimer) {
      clearTimeout(this.reloadTimer);
      this.reloadTimer = null;
    }
    if (this.player && this.player.destroy) {
      try {
        this.player.destroy();
      } catch {}
      this.player = null;
    }
  }
}
