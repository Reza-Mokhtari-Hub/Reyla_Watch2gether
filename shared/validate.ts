/**
 * Shared validation, URL classification, and subtitle parsing utilities.
 */

export interface ClassifiedUrl {
  valid: boolean;
  kind?: 'youtube' | 'url';
  ytId?: string;
  isHls?: boolean;
  cleanUrl?: string;
  error?: string;
}

/**
 * Classifies a user-supplied media URL.
 * Only http and https URLs are allowed; rejects javascript:, data:, file:, etc.
 */
export function classifyMediaUrl(rawInput: string): ClassifiedUrl {
  if (!rawInput || typeof rawInput !== 'string') {
    return { valid: false, error: 'آدرس وارد نشده است' };
  }

  let trimmed = rawInput.trim();
  if (!trimmed) {
    return { valid: false, error: 'آدرس وارد نشده است' };
  }

  // Auto-prepend https:// when a plain host/path is pasted without any protocol scheme
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && trimmed.includes('.')) {
    trimmed = `https://${trimmed}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'فرمت آدرس نامعتبر است' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'فقط لینک‌های http و https مجاز هستند' };
  }

  const host = parsed.hostname.toLowerCase();

  // YouTube checks
  if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
    const id = parsed.pathname.replace(/^\/+/, '').split('/')[0];
    if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) {
      return { valid: true, kind: 'youtube', ytId: id, cleanUrl: `https://www.youtube.com/watch?v=${id}` };
    }
  }

  if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com') {
    for (const prefix of ['/shorts/', '/embed/', '/live/']) {
      if (parsed.pathname.startsWith(prefix)) {
        const id = parsed.pathname.split(prefix)[1]?.split('/')[0]?.split('?')[0];
        if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) {
          return { valid: true, kind: 'youtube', ytId: id, cleanUrl: `https://www.youtube.com/watch?v=${id}` };
        }
      }
    }

    const v = parsed.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) {
      return { valid: true, kind: 'youtube', ytId: v, cleanUrl: `https://www.youtube.com/watch?v=${v}` };
    }
  }

  // Check for HLS (.m3u8)
  const pathname = parsed.pathname.toLowerCase();
  const isHls = pathname.endsWith('.m3u8');

  return {
    valid: true,
    kind: 'url',
    isHls,
    cleanUrl: parsed.toString(),
  };
}

export interface SubtitleCue {
  id?: string;
  start: number; // seconds
  end: number;   // seconds
  text: string;
}

/**
 * Parses timestamp string "00:01:23.456" or "00:01:23,456" or "01:23.456" into seconds.
 */
export function parseSubtitleTime(timeStr: string): number {
  const normalized = timeStr.trim().replace(',', '.');
  const parts = normalized.split(':');
  if (parts.length === 3) {
    const hours = parseFloat(parts[0]) || 0;
    const mins = parseFloat(parts[1]) || 0;
    const secs = parseFloat(parts[2]) || 0;
    return hours * 3600 + mins * 60 + secs;
  } else if (parts.length === 2) {
    const mins = parseFloat(parts[0]) || 0;
    const secs = parseFloat(parts[1]) || 0;
    return mins * 60 + secs;
  }
  return 0;
}

/**
 * Parses raw SRT or WebVTT text into an array of SubtitleCue objects.
 */
export function parseSubtitlesText(rawText: string): SubtitleCue[] {
  if (!rawText || typeof rawText !== 'string') return [];

  const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const cues: SubtitleCue[] = [];

  let i = 0;
  if (lines[0] && lines[0].trim().startsWith('WEBVTT')) {
    i = 1;
    while (i < lines.length && lines[i].trim() !== '') {
      i++;
    }
  }

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }

    let timeLine = '';
    let cueId = '';

    if (line.includes('-->')) {
      timeLine = line;
    } else if (i + 1 < lines.length && lines[i + 1].includes('-->')) {
      cueId = line;
      timeLine = lines[i + 1].trim();
      i++;
    }

    if (timeLine.includes('-->')) {
      const [startRaw, endWithSettings] = timeLine.split('-->');
      const endRaw = endWithSettings.trim().split(/\s+/)[0];

      const start = parseSubtitleTime(startRaw);
      const end = parseSubtitleTime(endRaw);

      i++;
      const textLines: string[] = [];
      while (i < lines.length && lines[i].trim() !== '') {
        textLines.push(lines[i]);
        i++;
      }

      const text = textLines.join('\n').trim();
      if (text && end > start) {
        cues.push({
          id: cueId || undefined,
          start,
          end,
          text,
        });
      }
    } else {
      i++;
    }
  }

  return cues;
}

/**
 * Decodes buffer into string with fallback to windows-1256 for Persian subtitles.
 */
export function decodeSubtitleBuffer(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

  try {
    const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false } as any);
    return utf8Decoder.decode(bytes);
  } catch {
    try {
      const farsiDecoder = new TextDecoder('windows-1256');
      return farsiDecoder.decode(bytes);
    } catch {
      const fallbackDecoder = new TextDecoder('utf-8');
      return fallbackDecoder.decode(bytes);
    }
  }
}

export interface ParsedEpisodeLine {
  lineNumber: number;
  raw: string;
  valid: boolean;
  kind?: 'url' | 'youtube';
  cleanUrl?: string;
  ytId?: string;
  title: string;
  season: number;
  episode: number;
  error?: string;
}

/**
 * Parses multi-line episode URLs (10-50+ links pasted at once) into validated episode entries.
 * Supports:
 *   - Plain URL per line: https://cdn.example.com/S01E01.mp4
 *   - Pipe-separated title + URL: قسمت اول | https://cdn.example.com/S01E01.mp4
 *   - Numbered prefix + URL: 1. https://cdn.example.com/S01E01.mp4
 */
export function parseBulkEpisodeLines(
  rawText: string,
  options: {
    defaultSeason: number;
    startEpisode: number;
    seriesName?: string;
  }
): ParsedEpisodeLine[] {
  if (!rawText || typeof rawText !== 'string') return [];

  const season = Math.max(1, Math.floor(options.defaultSeason || 1));
  let nextEpisode = Math.max(1, Math.floor(options.startEpisode || 1));
  const seriesPrefix = options.seriesName?.trim() ? `${options.seriesName.trim()} — ` : '';

  const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const results: ParsedEpisodeLine[] = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const trimmed = lines[idx].trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      continue;
    }

    let customTitle = '';
    let urlCandidate = trimmed;

    // Check "Title | URL" format
    const pipeIdx = trimmed.indexOf('|');
    if (pipeIdx > 0) {
      const left = trimmed.slice(0, pipeIdx).trim();
      const right = trimmed.slice(pipeIdx + 1).trim();
      if (right) {
        customTitle = left;
        urlCandidate = right;
      }
    } else {
      // Check if a URL exists inside a prefixed line like "1. https://..." or "E05 - https://..."
      const httpMatch = trimmed.match(/(https?:\/\/\S+)/i);
      if (httpMatch && httpMatch.index !== undefined && httpMatch.index > 0) {
        const prefix = trimmed
          .slice(0, httpMatch.index)
          .replace(/[-–—:|•.\s]+$/g, '')
          .trim();
        urlCandidate = httpMatch[1];
        // Only treat non-trivial prefix (not just "1" or "01") as custom title
        if (prefix && !/^\d{1,3}$/.test(prefix)) {
          customTitle = prefix;
        }
      } else {
        // Strip leading list numbering like "3. cdn.example.com/..." or "03) ..."
        urlCandidate = trimmed.replace(/^\d{1,3}\s*[.)]\s+/, '').trim();
      }
    }

    const epNumber = nextEpisode++;
    const classified = classifyMediaUrl(urlCandidate);
    const title = customTitle || `${seriesPrefix}فصل ${season} • قسمت ${epNumber}`;

    if (!classified.valid || !classified.cleanUrl || !classified.kind) {
      results.push({
        lineNumber: idx + 1,
        raw: trimmed,
        valid: false,
        title,
        season,
        episode: epNumber,
        error: classified.error || 'آدرس نامعتبر است',
      });
    } else {
      results.push({
        lineNumber: idx + 1,
        raw: trimmed,
        valid: true,
        kind: classified.kind,
        cleanUrl: classified.cleanUrl,
        ytId: classified.ytId,
        title,
        season,
        episode: epNumber,
      });
    }
  }

  return results;
}

/**
 * Generates sequential episode URLs from a template containing {01}, {001}, {00}, {1}, {ep}, or {n}.
 * Example: https://dl.site.com/Show/S01/E{01}.mp4 (1..20)
 */
export function generatePatternEpisodeUrls(
  pattern: string,
  fromEp: number,
  toEp: number
): { valid: boolean; urls: string[]; error?: string } {
  const trimmed = (pattern || '').trim();
  if (!trimmed) {
    return { valid: false, urls: [], error: 'الگوی لینک را وارد کنید' };
  }

  const start = Math.max(1, Math.floor(fromEp));
  const end = Math.max(start, Math.floor(toEp));
  if (end - start + 1 > 100) {
    return { valid: false, urls: [], error: 'حداکثر ۱۰۰ قسمت در هر مرحله قابل ساخت است' };
  }

  const tokenRegex = /\{(0+1|0+|1|ep|n)\}/i;
  if (!tokenRegex.test(trimmed)) {
    return {
      valid: false,
      urls: [],
      error: 'در لینک الگو از {01} یا {1} برای شماره قسمت استفاده کنید',
    };
  }

  const urls: string[] = [];
  for (let ep = start; ep <= end; ep++) {
    const generated = trimmed.replace(/\{(0+1|0+|1|ep|n)\}/gi, (_match, token: string) => {
      if (/^0+1$/i.test(token)) {
        return String(ep).padStart(token.length, '0');
      }
      if (/^0+$/.test(token)) {
        const width = Math.max(2, token.length);
        return String(ep).padStart(width, '0');
      }
      return String(ep);
    });
    urls.push(generated);
  }

  return { valid: true, urls };
}

