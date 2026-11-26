import { describe, it, expect } from 'vitest';
import {
  classifyMediaUrl,
  parseSubtitlesText,
  parseSubtitleTime,
  decodeSubtitleBuffer,
} from '../worker/validate';
import {
  parseBulkEpisodeLines,
  generatePatternEpisodeUrls,
} from '../shared/validate';

describe('validate & media classification', () => {
  it('classifies direct URLs and HLS files', () => {
    const direct = classifyMediaUrl('https://example.com/videos/movie.mp4');
    expect(direct.valid).toBe(true);
    expect(direct.kind).toBe('url');
    expect(direct.isHls).toBe(false);

    const hls = classifyMediaUrl('https://example.com/stream/index.m3u8?token=xyz');
    expect(hls.valid).toBe(true);
    expect(hls.kind).toBe('url');
    expect(hls.isHls).toBe(true);
  });

  it('classifies YouTube URLs (standard, short, and shorts)', () => {
    const std = classifyMediaUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(std.valid).toBe(true);
    expect(std.kind).toBe('youtube');
    expect(std.ytId).toBe('dQw4w9WgXcQ');

    const short = classifyMediaUrl('https://youtu.be/dQw4w9WgXcQ');
    expect(short.valid).toBe(true);
    expect(short.kind).toBe('youtube');
    expect(short.ytId).toBe('dQw4w9WgXcQ');

    const shorts = classifyMediaUrl('https://youtube.com/shorts/dQw4w9WgXcQ?feature=share');
    expect(shorts.valid).toBe(true);
    expect(shorts.kind).toBe('youtube');
    expect(shorts.ytId).toBe('dQw4w9WgXcQ');

    const live = classifyMediaUrl('youtube.com/live/dQw4w9WgXcQ');
    expect(live.valid).toBe(true);
    expect(live.kind).toBe('youtube');
    expect(live.ytId).toBe('dQw4w9WgXcQ');

    const embed = classifyMediaUrl('www.youtube.com/embed/dQw4w9WgXcQ');
    expect(embed.valid).toBe(true);
    expect(embed.kind).toBe('youtube');
    expect(embed.ytId).toBe('dQw4w9WgXcQ');
  });

  it('auto-prepends https:// when domain URL is pasted without scheme', () => {
    const res = classifyMediaUrl('cdn.example.com/movies/film.mp4');
    expect(res.valid).toBe(true);
    expect(res.kind).toBe('url');
    expect(res.cleanUrl).toBe('https://cdn.example.com/movies/film.mp4');
  });

  it('rejects unsafe and non-http URLs', () => {
    expect(classifyMediaUrl('javascript:alert(1)').valid).toBe(false);
    expect(classifyMediaUrl('data:text/html,hello').valid).toBe(false);
    expect(classifyMediaUrl('ftp://example.com/file.mp4').valid).toBe(false);
    expect(classifyMediaUrl('file:///etc/passwd').valid).toBe(false);
  });

  it('parses subtitle timestamps and SRT/VTT text', () => {
    expect(parseSubtitleTime('00:01:23,456')).toBeCloseTo(83.456);
    expect(parseSubtitleTime('01:23.500')).toBeCloseTo(83.5);

    const rawSrt = `1
00:00:01,000 --> 00:00:04,000
سلام عزیزم، فیلم رو شروع کنیم؟

2
00:00:05,000 --> 00:00:08,500
آره حتماً! پاپ‌کورن هم آماده‌ست.`;

    const cues = parseSubtitlesText(rawSrt);
    expect(cues.length).toBe(2);
    expect(cues[0].start).toBe(1.0);
    expect(cues[0].end).toBe(4.0);
    expect(cues[0].text).toContain('سلام عزیزم');
    expect(cues[1].start).toBe(5.0);
    expect(cues[1].end).toBe(8.5);
  });

  it('decodes subtitle buffers with UTF-8 and windows-1256 fallback', () => {
    const text = 'متن فارسی زیرنویس';
    const utf8Bytes = new TextEncoder().encode(text);
    const decodedUtf8 = decodeSubtitleBuffer(utf8Bytes);
    expect(decodedUtf8).toBe(text);
  });

  it('parses bulk multi-line episode URLs with sequential numbering and custom titles', () => {
    const input = [
      '# Season 2 links',
      '',
      'https://dl.example.com/show/S02E01.mp4',
      'قسمت دوم ویژه | https://dl.example.com/show/S02E02.mp4',
      '3. cdn.example.com/show/S02E03.m3u8',
      'javascript:alert(1)',
      'https://youtu.be/dQw4w9WgXcQ',
    ].join('\n');

    const parsed = parseBulkEpisodeLines(input, {
      defaultSeason: 2,
      startEpisode: 1,
      seriesName: 'شهرزاد',
    });

    expect(parsed.length).toBe(5);
    expect(parsed[0]).toMatchObject({
      valid: true,
      season: 2,
      episode: 1,
      kind: 'url',
      title: 'شهرزاد — فصل 2 • قسمت 1',
      cleanUrl: 'https://dl.example.com/show/S02E01.mp4',
    });
    expect(parsed[1]).toMatchObject({
      valid: true,
      season: 2,
      episode: 2,
      title: 'قسمت دوم ویژه',
    });
    expect(parsed[2]).toMatchObject({
      valid: true,
      season: 2,
      episode: 3,
      cleanUrl: 'https://cdn.example.com/show/S02E03.m3u8',
    });
    expect(parsed[3].valid).toBe(false);
    expect(parsed[4]).toMatchObject({
      valid: true,
      kind: 'youtube',
      ytId: 'dQw4w9WgXcQ',
      season: 2,
      episode: 5,
    });
  });

  it('generates padded and unpadded sequential episode URLs from a pattern', () => {
    const padded = generatePatternEpisodeUrls('https://dl.site.com/S01/E{01}.mkv', 1, 20);
    expect(padded.valid).toBe(true);
    expect(padded.urls.length).toBe(20);
    expect(padded.urls[0]).toBe('https://dl.site.com/S01/E01.mkv');
    expect(padded.urls[19]).toBe('https://dl.site.com/S01/E20.mkv');

    const unpadded = generatePatternEpisodeUrls('https://dl.site.com/ep-{1}.mp4', 8, 12);
    expect(unpadded.valid).toBe(true);
    expect(unpadded.urls).toEqual([
      'https://dl.site.com/ep-8.mp4',
      'https://dl.site.com/ep-9.mp4',
      'https://dl.site.com/ep-10.mp4',
      'https://dl.site.com/ep-11.mp4',
      'https://dl.site.com/ep-12.mp4',
    ]);

    expect(generatePatternEpisodeUrls('https://dl.site.com/no-token.mp4', 1, 10).valid).toBe(false);
    expect(generatePatternEpisodeUrls('https://dl.site.com/E{01}.mp4', 1, 150).valid).toBe(false);
  });
});
