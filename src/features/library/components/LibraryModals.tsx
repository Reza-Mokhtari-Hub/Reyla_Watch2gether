import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Film,
  HardDrive,
  Heart,
  Layers,
  Play,
  Sparkles,
  Trash2,
  X,
  Youtube,
} from 'lucide-react';
import { TmdbSearchModal } from './TmdbSearchModal';
import { useI18n, toPersianDigits, formatDateString } from '../../../i18n';
import {
  classifyMediaUrl,
  generatePatternEpisodeUrls,
  parseBulkEpisodeLines,
} from '../../../../shared/validate';
import type { PlaylistItem, PlaylistMeta } from '../../../../shared/protocol';
import type { LibraryItemWithMeta } from '../../../net/librarySync';

export const PLAYLIST_EMOJIS = ['🎬', '🍿', '❤️', '🌙', '📺', '🎞️', '✨', '🔥', '🎭', '💫'];

interface CreateListModalProps {
  open: boolean;
  kind: 'playlist' | 'series';
  onClose: () => void;
  onSubmit: (name: string, emoji: string, kind: 'playlist' | 'series') => Promise<void>;
}

export const CreateListModal: React.FC<CreateListModalProps> = ({
  open,
  kind,
  onClose,
  onSubmit,
}) => {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState(kind === 'series' ? '📺' : '🎬');
  const [submitting, setSubmitting] = useState(false);

  React.useEffect(() => {
    if (open) {
      setName('');
      setEmoji(kind === 'series' ? '📺' : '🎬');
    }
  }, [open, kind]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onSubmit(name.trim(), emoji, kind);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#13131A] border border-white/10 p-5 sm:p-6 shadow-2xl pb-safe">
        <div className="flex items-center justify-between pb-3 border-b border-white/[0.06] mb-4">
          <h3 className="text-base font-bold text-[#F2F2F7]">
            {kind === 'series' ? t('createSeries') : t('createPlaylist')}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 text-[#9B9BB0] hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label className="text-xs text-[#9B9BB0] mb-1.5 block">
              {kind === 'series' ? t('seriesName') : t('playlistName')}
            </label>
            <input
              type="text"
              maxLength={50}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={kind === 'series' ? 'مثلاً: Breaking Bad' : 'مثلاً: فیلم‌های عاشقانه'}
              className="w-full h-12 px-4 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A]"
              autoFocus
            />
          </div>

          <div>
            <span className="text-xs text-[#9B9BB0] mb-2 block">نماد مجموعه</span>
            <div className="flex flex-wrap gap-1.5">
              {PLAYLIST_EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setEmoji(em)}
                  className={`w-10 h-10 rounded-xl text-lg flex items-center justify-center border transition-colors cursor-pointer ${
                    emoji === em
                      ? 'bg-[#FF5C7A]/20 border-[#FF5C7A]'
                      : 'bg-[#1B1B25] border-white/[0.06] hover:border-white/20'
                  }`}
                >
                  {em}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={!name.trim() || submitting}
            className="min-h-[48px] rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white text-xs sm:text-sm font-bold disabled:opacity-40 cursor-pointer"
          >
            {submitting ? 'در حال ساخت…' : 'ایجاد مجموعه'}
          </button>
        </form>
      </div>
    </div>
  );
};

interface RenameListModalProps {
  playlist: PlaylistMeta | null;
  onClose: () => void;
  onSubmit: (listId: string, name: string, emoji: string) => Promise<void>;
}

export const RenameListModal: React.FC<RenameListModalProps> = ({
  playlist,
  onClose,
  onSubmit,
}) => {
  const [name, setName] = useState(playlist?.name || '');
  const [emoji, setEmoji] = useState(playlist?.emoji || '🎬');
  const [saving, setSaving] = useState(false);

  React.useEffect(() => {
    if (playlist) {
      setName(playlist.name);
      setEmoji(playlist.emoji);
    }
  }, [playlist]);

  if (!playlist) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      await onSubmit(playlist.id, name.trim(), emoji);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#13131A] border border-white/10 p-5 sm:p-6 shadow-2xl pb-safe">
        <div className="flex items-center justify-between pb-3 border-b border-white/[0.06] mb-4">
          <h3 className="text-base font-bold text-[#F2F2F7]">ویرایش مجموعه</h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 text-[#9B9BB0] hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <input
            type="text"
            maxLength={50}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full h-12 px-4 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A]"
            autoFocus
          />

          <div className="flex flex-wrap gap-1.5">
            {PLAYLIST_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => setEmoji(em)}
                className={`w-10 h-10 rounded-xl text-lg flex items-center justify-center border transition-colors cursor-pointer ${
                  emoji === em
                    ? 'bg-[#FF5C7A]/20 border-[#FF5C7A]'
                    : 'bg-[#1B1B25] border-white/[0.06] hover:border-white/20'
                }`}
              >
                {em}
              </button>
            ))}
          </div>

          <button
            type="submit"
            disabled={!name.trim() || saving}
            className="min-h-[48px] rounded-xl bg-[#FF5C7A] text-white text-xs sm:text-sm font-bold disabled:opacity-40 cursor-pointer"
          >
            {saving ? 'در حال ذخیره…' : 'ذخیره تغییرات'}
          </button>
        </form>
      </div>
    </div>
  );
};

interface AddItemModalProps {
  open: boolean;
  playlist: PlaylistMeta | null;
  onClose: () => void;
  onSubmit: (payload: {
    title: string;
    url: string;
    note?: string;
    season?: number;
    episode?: number;
  }) => Promise<string | null>;
}

export const AddItemModal: React.FC<AddItemModalProps> = ({
  open,
  playlist,
  onClose,
  onSubmit,
}) => {
  const { t } = useI18n();
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [season, setSeason] = useState('1');
  const [episode, setEpisode] = useState('1');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showTmdbModal, setShowTmdbModal] = useState(false);

  React.useEffect(() => {
    if (open) {
      setUrl('');
      setTitle('');
      setNote('');
      setSeason('1');
      setEpisode('1');
      setError(null);
      setShowTmdbModal(false);
    }
  }, [open]);

  if (!open || !playlist) return null;

  const isSeries = playlist.kind === 'series';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const classified = classifyMediaUrl(url);
    if (!classified.valid || !classified.cleanUrl) {
      setError(classified.error || 'آدرس لینک نامعتبر است');
      return;
    }

    setSubmitting(true);
    try {
      let resolvedTitle = title.trim();
      if (!resolvedTitle && classified.kind === 'youtube' && classified.ytId) {
        try {
          const resp = await fetch(`/api/yt-meta?id=${encodeURIComponent(classified.ytId)}`);
          if (resp.ok) {
            const meta = await resp.json();
            if (meta?.title) resolvedTitle = meta.title;
          }
        } catch {}
      }

      if (!resolvedTitle) {
        resolvedTitle = isSeries
          ? `${playlist.name} — فصل ${season} قسمت ${episode}`
          : classified.kind === 'youtube'
          ? 'ویدیو یوتیوب'
          : 'فیلم جدید';
      }

      const err = await onSubmit({
        title: resolvedTitle,
        url: classified.cleanUrl,
        note: note.trim() || undefined,
        season: isSeries ? Math.max(1, parseInt(season, 10) || 1) : undefined,
        episode: isSeries ? Math.max(1, parseInt(episode, 10) || 1) : undefined,
      });

      if (err) {
        setError(err);
      } else {
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-[#13131A] border border-white/10 p-5 sm:p-6 shadow-2xl pb-safe max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-white/[0.06] mb-4">
          <h3 className="text-base font-bold text-[#F2F2F7]">{t('addMediaToPlaylist')}</h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 text-[#9B9BB0] hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          <div>
            <label className="text-xs text-[#9B9BB0] mb-1.5 block">لینک ویدیو (MP4 / HLS / یوتیوب)</label>
            <input
              type="text"
              dir="ltr"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A]"
              autoFocus
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs text-[#9B9BB0]">عنوان (اختیاری)</label>
              <button
                type="button"
                onClick={() => setShowTmdbModal(true)}
                className="px-2.5 py-1 rounded-lg bg-[#01B4E4]/15 hover:bg-[#01B4E4]/25 border border-[#01B4E4]/35 text-[#01B4E4] text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>TMDB</span>
              </button>
            </div>
            <input
              type="text"
              maxLength={150}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="نام فیلم یا قسمت…"
              className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A]"
            />
          </div>

          {isSeries && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-[#9B9BB0] mb-1.5 block">{t('season')}</label>
                <input
                  type="number"
                  min={1}
                  value={season}
                  onChange={(e) => setSeason(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7] tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs text-[#9B9BB0] mb-1.5 block">{t('episode')}</label>
                <input
                  type="number"
                  min={1}
                  value={episode}
                  onChange={(e) => setEpisode(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7] tabular-nums"
                />
              </div>
            </div>
          )}

          <div>
            <label className="text-xs text-[#9B9BB0] mb-1.5 block">یادداشت کوتاه (اختیاری)</label>
            <input
              type="text"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="مثلاً: کیفیت 1080p زیرنویس‌دار"
              className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7]"
            />
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-[#FF6B6B]/10 border border-[#FF6B6B]/20 text-xs text-[#FF6B6B] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={!url.trim() || submitting}
            className="min-h-[48px] rounded-xl bg-[#FF5C7A] text-white text-xs sm:text-sm font-bold disabled:opacity-40 cursor-pointer"
          >
            {submitting ? 'در حال افزودن…' : 'افزودن به مجموعه'}
          </button>
        </form>
      </div>

      <TmdbSearchModal
        open={showTmdbModal}
        onClose={() => setShowTmdbModal(false)}
        initialQuery={title}
        onSelect={(picked) => {
          setTitle(picked.title);
          if (picked.overview && !note.trim()) {
            setNote(picked.overview.slice(0, 350));
          }
          if (isSeries) {
            if (picked.season) setSeason(String(picked.season));
            if (picked.episode) setEpisode(String(picked.episode));
          }
        }}
      />
    </div>
  );
};

interface BulkAddModalProps {
  open: boolean;
  playlist: PlaylistMeta | null;
  onClose: () => void;
  onSubmit: (entries: Array<{ title: string; cleanUrl: string; season: number; episode: number; kind: 'url' | 'youtube'; ytId?: string }>) => Promise<string | null>;
}

export const BulkAddModal: React.FC<BulkAddModalProps> = ({
  open,
  playlist,
  onClose,
  onSubmit,
}) => {
  const { t } = useI18n();
  const [season, setSeason] = useState('1');
  const [startEp, setStartEp] = useState('1');
  const [rawText, setRawText] = useState('');
  const [patternUrl, setPatternUrl] = useState('');
  const [patternFrom, setPatternFrom] = useState('1');
  const [patternTo, setPatternTo] = useState('10');
  const [patternError, setPatternError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  React.useEffect(() => {
    if (open) {
      setRawText('');
      setPatternUrl('');
      setPatternError(null);
    }
  }, [open]);

  const parsedLines = useMemo(() => {
    if (!rawText.trim() || !playlist) return [];
    return parseBulkEpisodeLines(rawText, {
      defaultSeason: Math.max(1, parseInt(season, 10) || 1),
      startEpisode: Math.max(1, parseInt(startEp, 10) || 1),
      seriesName: playlist.name,
    });
  }, [rawText, season, startEp, playlist]);

  if (!open || !playlist) return null;

  const validEntries = parsedLines.filter((l) => l.valid && l.cleanUrl && l.kind);

  const handleGeneratePattern = () => {
    setPatternError(null);
    const res = generatePatternEpisodeUrls(
      patternUrl,
      parseInt(patternFrom, 10) || 1,
      parseInt(patternTo, 10) || 1
    );
    if (!res.valid) {
      setPatternError(res.error || 'الگوی لینک نامعتبر است');
      return;
    }
    setStartEp(patternFrom);
    setRawText(res.urls.join('\n'));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validEntries.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const err = await onSubmit(
        validEntries.map((l) => ({
          title: l.title,
          cleanUrl: l.cleanUrl!,
          season: l.season,
          episode: l.episode,
          kind: l.kind!,
          ytId: l.ytId,
        }))
      );
      if (!err) onClose();
      else setPatternError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-2xl rounded-t-3xl sm:rounded-3xl bg-[#13131A] border border-white/10 p-5 sm:p-6 shadow-2xl pb-safe max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-white/[0.06] mb-4">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-[#38BDF8]" />
            <h3 className="text-base font-bold text-[#F2F2F7]">{t('bulkAddEpisodes')}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 text-[#9B9BB0] hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-[#9B9BB0] mb-1 block">{t('season')}</label>
              <input
                type="number"
                min={1}
                value={season}
                onChange={(e) => setSeason(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7] tabular-nums"
              />
            </div>
            <div>
              <label className="text-xs text-[#9B9BB0] mb-1 block">شروع از قسمت</label>
              <input
                type="number"
                min={1}
                value={startEp}
                onChange={(e) => setStartEp(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7] tabular-nums"
              />
            </div>
          </div>

          {/* URL Pattern Generator */}
          <div className="p-3.5 rounded-2xl bg-[#181822] border border-white/[0.07] flex flex-col gap-2.5">
            <span className="text-[11px] font-bold text-[#38BDF8]">
              ساخت خودکار با الگوی {'{01}'}
            </span>
            <input
              type="text"
              dir="ltr"
              value={patternUrl}
              onChange={(e) => setPatternUrl(e.target.value)}
              placeholder="https://cdn.example.com/Show/S01E{01}.mp4"
              className="w-full h-10 px-3 rounded-xl bg-[#12121A] border border-white/10 text-xs text-[#F2F2F7]"
            />
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                value={patternFrom}
                onChange={(e) => setPatternFrom(e.target.value)}
                className="w-20 h-9 px-2.5 rounded-lg bg-[#12121A] border border-white/10 text-xs text-[#F2F2F7] tabular-nums"
              />
              <span className="text-xs text-[#9B9BB0]">تا</span>
              <input
                type="number"
                min={1}
                value={patternTo}
                onChange={(e) => setPatternTo(e.target.value)}
                className="w-20 h-9 px-2.5 rounded-lg bg-[#12121A] border border-white/10 text-xs text-[#F2F2F7] tabular-nums"
              />
              <button
                type="button"
                onClick={handleGeneratePattern}
                className="ms-auto px-3.5 h-9 rounded-lg bg-[#38BDF8]/15 text-[#38BDF8] hover:bg-[#38BDF8]/25 text-xs font-bold cursor-pointer"
              >
                ساخت لینک‌ها
              </button>
            </div>
          </div>

          <div>
            <label className="text-xs text-[#9B9BB0] mb-1.5 block">
              فهرست لینک‌ها (هر خط یک لینک، یا «عنوان | لینک»):
            </label>
            <textarea
              dir="ltr"
              rows={6}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="https://cdn.example.com/S01E01.mp4&#10;https://cdn.example.com/S01E02.mp4"
              className="w-full p-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7] font-mono focus:outline-none focus:border-[#38BDF8]"
            />
          </div>

          {parsedLines.length > 0 && (
            <div className="text-xs text-[#9B9BB0] flex items-center justify-between px-1 tabular-nums">
              <span className="text-[#3DD68C] font-bold">
                {validEntries.length} لینک معتبر آماده ثبت
              </span>
              {parsedLines.length - validEntries.length > 0 && (
                <span className="text-[#FF6B6B]">
                  {parsedLines.length - validEntries.length} خط نامعتبر نادیده گرفته می‌شود
                </span>
              )}
            </div>
          )}

          {patternError && (
            <p className="text-xs text-[#FF6B6B]">{patternError}</p>
          )}

          <button
            type="submit"
            disabled={validEntries.length === 0 || submitting}
            className="min-h-[48px] rounded-xl bg-[#38BDF8] text-[#0A0A0F] font-bold text-xs sm:text-sm disabled:opacity-40 cursor-pointer"
          >
            {submitting ? 'در حال ثبت قسمت‌ها…' : `افزودن ${validEntries.length} قسمت`}
          </button>
        </form>
      </div>
    </div>
  );
};

interface EditItemModalProps {
  item: PlaylistItem | null;
  onClose: () => void;
  onSubmit: (itemId: string, title: string, note: string) => void;
}

export const EditItemModal: React.FC<EditItemModalProps> = ({
  item,
  onClose,
  onSubmit,
}) => {
  const [title, setTitle] = useState(item?.title || '');
  const [note, setNote] = useState(item?.note || '');

  React.useEffect(() => {
    if (item) {
      setTitle(item.title);
      setNote(item.note || '');
    }
  }, [item]);

  if (!item) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#13131A] border border-white/10 p-5 sm:p-6 shadow-2xl pb-safe">
        <div className="flex items-center justify-between pb-3 border-b border-white/[0.06] mb-4">
          <h3 className="text-base font-bold text-[#F2F2F7]">ویرایش اطلاعات</h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 text-[#9B9BB0] hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            onSubmit(item.id, title.trim(), note.trim());
            onClose();
          }}
          className="flex flex-col gap-3.5"
        >
          <div>
            <label className="text-xs text-[#9B9BB0] mb-1.5 block">عنوان</label>
            <input
              type="text"
              maxLength={150}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs sm:text-sm text-[#F2F2F7]"
              autoFocus
            />
          </div>
          <div>
            <label className="text-xs text-[#9B9BB0] mb-1.5 block">یادداشت</label>
            <textarea
              rows={3}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full p-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7]"
            />
          </div>
          <button
            type="submit"
            disabled={!title.trim()}
            className="min-h-[48px] rounded-xl bg-[#FF5C7A] text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-40"
          >
            ذخیره
          </button>
        </form>
      </div>
    </div>
  );
};

interface ItemDetailModalProps {
  item: (PlaylistItem & Partial<LibraryItemWithMeta>) | null;
  playlistsMeta: PlaylistMeta[];
  viewerProfileId: 1 | 2;
  myName: string;
  partnerName: string;
  onClose: () => void;
  onPlay: () => void;
  onToggleHeart: () => void;
  onToggleWatched: () => void;
  onJumpToPlaylist: () => void;
  onMoveToPlaylist: (targetPlaylistId: string) => void;
}

export const ItemDetailModal: React.FC<ItemDetailModalProps> = ({
  item,
  playlistsMeta,
  viewerProfileId,
  myName,
  partnerName,
  onClose,
  onPlay,
  onToggleHeart,
  onToggleWatched,
  onJumpToPlaylist,
  onMoveToPlaylist,
}) => {
  const { t, lang, calendar, persianDigits } = useI18n();
  const fmt = (n: number) => (lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n));

  if (!item) return null;

  const myLiked = viewerProfileId === 1 ? item.heart1 : item.heart2;
  const partnerLiked = viewerProfileId === 1 ? item.heart2 : item.heart1;
  const sourcePlaylist = playlistsMeta.find((p) => p.id === item.playlistId);
  const movablePlaylists = playlistsMeta.filter(
    (p) => p.id !== item.playlistId && p.kind === 'playlist'
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-[#13131A] border border-white/10 p-5 sm:p-6 shadow-2xl pb-safe max-h-[90dvh] overflow-y-auto flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/[0.06]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[#1B1B25] border border-white/10 flex items-center justify-center shrink-0">
              {item.kind === 'youtube' ? (
                <Youtube className="w-5 h-5 text-[#FF6B6B]" />
              ) : item.kind === 'file' ? (
                <HardDrive className="w-5 h-5 text-[#38BDF8]" />
              ) : (
                <Film className="w-5 h-5 text-[#FF5C7A]" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-[#F2F2F7] break-words">{item.title}</h3>
              <p className="text-xs text-[#9B9BB0] mt-0.5">
                {sourcePlaylist ? `${sourcePlaylist.emoji} ${sourcePlaylist.name}` : item.playlistName}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 text-[#9B9BB0] hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Metadata Chips */}
        <div className="flex flex-wrap gap-2 text-xs">
          {item.season && item.episode && (
            <span className="px-2.5 py-1 rounded-lg bg-[#38BDF8]/15 text-[#38BDF8] font-timecode font-bold">
              S{String(item.season).padStart(2, '0')}E{String(item.episode).padStart(2, '0')}
            </span>
          )}
          <span
            className={`px-2.5 py-1 rounded-lg font-bold ${
              item.watchedAt
                ? 'bg-[#3DD68C]/15 text-[#3DD68C]'
                : 'bg-white/[0.06] text-[#9B9BB0]'
            }`}
          >
            {item.watchedAt ? t('watched') : t('unwatched')}
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] text-[#9B9BB0] tabular-nums">
            ثبت‌شده در {formatDateString(item.addedAt, lang, calendar, persianDigits)}
          </span>
        </div>

        {/* Hearts Attribution */}
        <div className="grid grid-cols-2 gap-2.5">
          <div
            className={`p-3 rounded-2xl border flex items-center justify-between ${
              myLiked
                ? 'bg-[#FF5C7A]/10 border-[#FF5C7A]/40 text-[#F2F2F7]'
                : 'bg-[#1B1B25] border-white/[0.06] text-[#9B9BB0]'
            }`}
          >
            <span className="text-xs font-bold">{myName} (شما)</span>
            <Heart className={`w-4 h-4 ${myLiked ? 'fill-[#FF5C7A] text-[#FF5C7A]' : ''}`} />
          </div>
          <div
            className={`p-3 rounded-2xl border flex items-center justify-between ${
              partnerLiked
                ? 'bg-[#FF5C7A]/10 border-[#FF5C7A]/40 text-[#F2F2F7]'
                : 'bg-[#1B1B25] border-white/[0.06] text-[#9B9BB0]'
            }`}
          >
            <span className="text-xs font-bold">{partnerName}</span>
            <Heart className={`w-4 h-4 ${partnerLiked ? 'fill-[#FF5C7A] text-[#FF5C7A]' : ''}`} />
          </div>
        </div>

        {item.note && (
          <div className="p-3.5 rounded-2xl bg-[#1B1B25] border border-white/[0.06] text-xs text-[#D1D1E0] leading-relaxed">
            {item.note}
          </div>
        )}

        {(item.resumePos || 0) > 15 && !item.watchedAt && (
          <p className="text-xs text-[#F5B84B] tabular-nums">
            ادامه از دقیقه {fmt(Math.floor((item.resumePos || 0) / 60))}
          </p>
        )}

        {/* Quick Move */}
        {movablePlaylists.length > 0 && item.playlistKind !== 'series' && (
          <div>
            <label className="text-[11px] text-[#9B9BB0] mb-1.5 block">
              {t('moveToPlaylist')}:
            </label>
            <div className="flex flex-wrap gap-1.5">
              {movablePlaylists.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => {
                    onMoveToPlaylist(pl.id);
                    onClose();
                  }}
                  className="px-3 py-2 rounded-xl bg-[#1B1B25] hover:bg-white/10 border border-white/[0.07] text-xs text-[#F2F2F7] flex items-center gap-1.5 cursor-pointer"
                >
                  <span>{pl.emoji}</span>
                  <span>{pl.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Primary Actions */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-white/[0.06]">
          <button
            type="button"
            onClick={onToggleHeart}
            className="min-h-[44px] rounded-xl bg-white/[0.06] hover:bg-[#FF5C7A]/15 text-xs font-bold text-[#F2F2F7] flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Heart className={`w-4 h-4 ${myLiked ? 'fill-[#FF5C7A] text-[#FF5C7A]' : ''}`} />
            <span>{myLiked ? 'برداشتن قلب' : 'پسندیدم'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleWatched}
            className="min-h-[44px] rounded-xl bg-white/[0.06] hover:bg-[#3DD68C]/15 text-xs font-bold text-[#F2F2F7] flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Check className="w-4 h-4 text-[#3DD68C]" />
            <span>{item.watchedAt ? 'ندیده‌ام' : 'دیده شد'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onJumpToPlaylist();
              onClose();
            }}
            className="min-h-[44px] rounded-xl bg-white/[0.06] hover:bg-white/10 text-xs font-bold text-[#F2F2F7] flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <ExternalLink className="w-4 h-4 text-[#38BDF8]" />
            <span>رفتن به لیست</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onPlay();
              onClose();
            }}
            className="min-h-[44px] rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Play className="w-4 h-4 fill-white" />
            <span>{t('playNow')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

interface CreatePlanModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (title: string, startsAt: number, note: string, yearly: boolean) => void;
}

export const CreatePlanModal: React.FC<CreatePlanModalProps> = ({
  open,
  onClose,
  onSubmit,
}) => {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [dateTime, setDateTime] = useState('');
  const [note, setNote] = useState('');
  const [yearly, setYearly] = useState(false);

  React.useEffect(() => {
    if (open) {
      const def = new Date(Date.now() + 24 * 3600 * 1000);
      def.setHours(21, 0, 0, 0);
      const localIso = new Date(def.getTime() - def.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16);
      setTitle('');
      setDateTime(localIso);
      setNote('');
      setYearly(false);
    }
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#13131A] border border-white/10 p-5 sm:p-6 shadow-2xl pb-safe">
        <div className="flex items-center justify-between pb-3 border-b border-white/[0.06] mb-4">
          <h3 className="text-base font-bold text-[#F2F2F7]">{t('newPlanTitle')}</h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 text-[#9B9BB0] hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const ts = new Date(dateTime).getTime();
            if (!title.trim() || Number.isNaN(ts)) return;
            onSubmit(title.trim(), ts, note.trim(), yearly);
            onClose();
          }}
          className="flex flex-col gap-3.5"
        >
          <div>
            <label className="text-xs text-[#9B9BB0] mb-1.5 block">عنوان شب فیلم یا مناسبت</label>
            <input
              type="text"
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثلاً: تماشای Inception"
              className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs sm:text-sm text-[#F2F2F7]"
              autoFocus
            />
          </div>

          <div>
            <label className="text-xs text-[#9B9BB0] mb-1.5 block">{t('date')}</label>
            <input
              type="datetime-local"
              dir="ltr"
              value={dateTime}
              onChange={(e) => setDateTime(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7]"
            />
          </div>

          <div>
            <label className="text-xs text-[#9B9BB0] mb-1.5 block">یادداشت</label>
            <input
              type="text"
              maxLength={250}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="با ذرت بوداده!"
              className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7]"
            />
          </div>

          <label className="flex items-center gap-2.5 text-xs text-[#F2F2F7] cursor-pointer py-1">
            <input
              type="checkbox"
              checked={yearly}
              onChange={(e) => setYearly(e.target.checked)}
              className="w-4 h-4 accent-[#FF5C7A]"
            />
            <span>{t('yearlyOccasion')}</span>
          </label>

          <button
            type="submit"
            disabled={!title.trim() || !dateTime}
            className="min-h-[48px] rounded-xl bg-[#FF5C7A] text-white text-xs sm:text-sm font-bold disabled:opacity-40 cursor-pointer"
          >
            ثبت برنامه
          </button>
        </form>
      </div>
    </div>
  );
};

interface ConfirmDeleteModalProps {
  playlist: PlaylistMeta | null;
  onClose: () => void;
  onConfirm: (listId: string) => void;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  playlist,
  onClose,
  onConfirm,
}) => {
  if (!playlist) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-sm rounded-3xl bg-[#13131A] border border-white/10 p-5 sm:p-6 shadow-2xl flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#FF6B6B]/15 text-[#FF6B6B] flex items-center justify-center shrink-0">
            <Trash2 className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#F2F2F7]">حذف مجموعه «{playlist.name}»؟</h3>
            <p className="text-xs text-[#9B9BB0] mt-0.5">
              تمام موارد داخل این مجموعه نیز حذف خواهند شد.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-[#F2F2F7] cursor-pointer"
          >
            انصراف
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm(playlist.id);
              onClose();
            }}
            className="min-h-[44px] rounded-xl bg-[#FF6B6B] hover:bg-[#FF6B6B]/90 text-xs font-bold text-white cursor-pointer"
          >
            حذف قطعی
          </button>
        </div>
      </div>
    </div>
  );
};
