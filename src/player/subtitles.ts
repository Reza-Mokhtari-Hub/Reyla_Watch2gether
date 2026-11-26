/**
 * Subtitles manager: SRT/VTT parser, encoding fallback, RTL overlay,
 * time offset adjustment, and P2P chunk sharing over WebSocket.
 */

import { parseSubtitlesText, decodeSubtitleBuffer, type SubtitleCue } from '../../shared/validate';
import { socketService } from '../net/socket';
import { LIMITS } from '../../shared/limits';

export interface SubtitleStyle {
  size: 'small' | 'medium' | 'large';
  color: string;
  bgOpacity: number;
  offsetSec: number;
}

export interface SubtitleMeta {
  cueCount: number;
  fileName: string | null;
  style: SubtitleStyle;
  sharedVersion: number;
}

export class SubtitleManager {
  private cues: SubtitleCue[] = [];
  private currentCue: SubtitleCue | null = null;
  private fileName: string | null = null;
  private sharedVersion = 0;
  private incomingChunks = new Map<string, { total: number; chunks: string[]; name?: string }>();
  private style: SubtitleStyle = {
    size: 'medium',
    color: '#FFFFFF',
    bgOpacity: 0.75,
    offsetSec: 0,
  };
  private listeners = new Set<(cue: SubtitleCue | null) => void>();
  private metaListeners = new Set<(meta: SubtitleMeta) => void>();

  constructor() {
    socketService.subscribe((msg) => {
      if (msg.t === 'sub.chunk') {
        this.handleIncomingChunk(msg.chunkId, msg.index, msg.total, msg.data, msg.name);
      }
    });
  }

  public subscribe(cb: (cue: SubtitleCue | null) => void): () => void {
    this.listeners.add(cb);
    cb(this.currentCue);
    return () => this.listeners.delete(cb);
  }

  public subscribeMeta(cb: (meta: SubtitleMeta) => void): () => void {
    this.metaListeners.add(cb);
    cb(this.getMeta());
    return () => this.metaListeners.delete(cb);
  }

  public getMeta(): SubtitleMeta {
    return {
      cueCount: this.cues.length,
      fileName: this.fileName,
      style: { ...this.style },
      sharedVersion: this.sharedVersion,
    };
  }

  private notifyMeta(): void {
    const meta = this.getMeta();
    for (const l of this.metaListeners) l(meta);
  }

  public async loadFromFile(file: File): Promise<number> {
    if (file.size > LIMITS.MAX_SUBTITLE_FILE_SIZE) {
      throw new Error('Subtitle file exceeds 1 MB limit');
    }

    const buffer = await file.arrayBuffer();
    const text = decodeSubtitleBuffer(buffer);
    this.cues = parseSubtitlesText(text);
    this.fileName = file.name;
    this.notifyMeta();
    return this.cues.length;
  }

  public shareWithPartner(filename?: string): void {
    if (this.cues.length === 0) return;

    const json = JSON.stringify(this.cues);
    const chunkId = `sub_${Date.now()}`;
    const chunkSize = 64 * 1024; // 64 KB chunks
    const total = Math.ceil(json.length / chunkSize);

    for (let i = 0; i < total; i++) {
      const slice = json.slice(i * chunkSize, (i + 1) * chunkSize);
      socketService.send({
        t: 'sub.chunk',
        chunkId,
        index: i,
        total,
        data: slice,
        name: filename || this.fileName || undefined,
      });
    }
  }

  private handleIncomingChunk(
    chunkId: string,
    index: number,
    total: number,
    data: string,
    name?: string
  ): void {
    if (total <= 0 || index < 0 || index >= total) return;
    let entry = this.incomingChunks.get(chunkId);
    if (!entry) {
      entry = { total, chunks: new Array(total), name };
      this.incomingChunks.set(chunkId, entry);
    }

    entry.chunks[index] = data;

    // Check if all chunks received
    let receivedCount = 0;
    for (let i = 0; i < total; i++) {
      if (typeof entry.chunks[i] === 'string') receivedCount++;
    }
    if (receivedCount === total) {
      const fullJson = entry.chunks.join('');
      try {
        const parsed = JSON.parse(fullJson);
        if (Array.isArray(parsed)) {
          this.cues = parsed;
          this.fileName = entry.name || 'subtitles-shared.srt';
          this.sharedVersion += 1;
          this.notifyMeta();
        }
      } catch (err) {
        console.error('Failed to parse shared subtitles:', err);
      }
      this.incomingChunks.delete(chunkId);
    }
  }

  public updateTime(currentTime: number): void {
    const adjustedTime = currentTime + this.style.offsetSec;
    const match = this.cues.find((c) => adjustedTime >= c.start && adjustedTime <= c.end) || null;

    if (match !== this.currentCue) {
      this.currentCue = match;
      for (const l of this.listeners) l(this.currentCue);
    }
  }

  public setOffset(offsetSec: number): void {
    this.style = { ...this.style, offsetSec };
    this.notifyMeta();
  }

  public adjustOffset(deltaSec: number): void {
    this.style = {
      ...this.style,
      offsetSec: Number((this.style.offsetSec + deltaSec).toFixed(2)),
    };
    this.notifyMeta();
  }

  public setStyle(partial: Partial<SubtitleStyle>): void {
    this.style = { ...this.style, ...partial };
    this.notifyMeta();
  }

  public getStyle(): SubtitleStyle {
    return this.style;
  }

  public clear(): void {
    this.cues = [];
    this.currentCue = null;
    this.fileName = null;
    for (const l of this.listeners) l(null);
    this.notifyMeta();
  }
}

export const subtitleManager = new SubtitleManager();
