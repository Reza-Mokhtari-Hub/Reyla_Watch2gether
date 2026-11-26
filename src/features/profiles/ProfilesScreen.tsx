import React, { useState, useEffect } from 'react';
import { User, Sparkles, AlertCircle } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store';
import { socketService } from '../../net/socket';
import { rtcService } from '../../net/rtc';
import type { Profile } from '../../../shared/protocol';

const PALETTE = [
  '#FF5C7A', // Rose accent
  '#3DD68C', // Mint green
  '#38BDF8', // Sky blue
  '#F5B84B', // Amber
  '#A78BFA', // Lavender
  '#F472B6', // Pink
  '#FB923C', // Orange
  '#2DD4BF', // Teal
];

const EMOJIS = ['🎬', '🍿', '🦊', '🐱', '🌙', '⭐', '☕', '🍓', '🧸', '✨', '🥑', '🎈'];

export const ProfilesScreen: React.FC = () => {
  const { t } = useI18n();
  const { setScreen, setMyProfile, setProfiles } = useAppStore();

  const [profilesList, setProfilesList] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingSlot, setEditingSlot] = useState<1 | 2 | null>(null);

  // Form fields for setup
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState('🎬');
  const [color, setColor] = useState('#FF5C7A');
  const [takeoverSlot, setTakeoverSlot] = useState<1 | 2 | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchProfiles = async () => {
    try {
      const resp = await fetch('/api/profiles');
      if (resp.ok) {
        const data = (await resp.json()) as Profile[];
        setProfilesList(data);
        setProfiles(data);
      }
    } catch {}
    setLoading(false);
  };

  useEffect(() => {
    fetchProfiles();
  }, []);

  const handleClaim = async (
    slotId: 1 | 2,
    customName?: string,
    customEmoji?: string,
    customColor?: string,
    isUpdate = false
  ) => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/profiles/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: slotId,
          name: customName || undefined,
          emoji: customEmoji || undefined,
          color: customColor || undefined,
          update: isUpdate,
        }),
      });

      if (resp.ok) {
        const data = await resp.json().catch(() => ({}));
        const defaultName = slotId === 1 ? 'پروفایل ۱' : 'پروفایل ۲';
        const defaultEmoji = slotId === 1 ? '🎬' : '🌸';
        const defaultColor = slotId === 1 ? '#38BDF8' : '#FF5C7A';
        const myP: Profile = data?.profile || {
          id: slotId,
          name: customName || defaultName,
          emoji: customEmoji || defaultEmoji,
          color: customColor || defaultColor,
        };

        setMyProfile(myP);
        rtcService.setMyProfile(slotId);

        // Connect WebSocket
        socketService.connect();

        // Navigate to home
        setScreen('home');
      } else {
        setErrorMsg('خطا در ورود به پروفایل. دوباره تلاش کنید.');
      }
    } catch {
      setErrorMsg('خطا در برقراری ارتباط با سرور.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#0A0A0F]">
        <div className="w-8 h-8 border-2 border-[#FF5C7A]/30 border-t-[#FF5C7A] rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center p-4 bg-[#0A0A0F] text-[#F2F2F7]">
      <div className="w-full max-w-md flex flex-col items-center">
        <h1 className="text-3xl font-bold mb-2 text-center text-[#F2F2F7]">
          {t('profilesTitle')}
        </h1>
        <p className="text-sm text-[#9B9BB0] mb-8 text-center">
          {t('profilesSubtitle')}
        </p>

        {/* Profile cards (two exclusive slots: 1 & 2) */}
        {errorMsg && (
          <div className="w-full mb-4 p-3 rounded-xl bg-[#FF6B6B]/10 border border-[#FF6B6B]/20 text-xs text-[#FF6B6B] text-center">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full mb-6">
          {[1, 2].map((slot) => {
            const defaultName = slot === 1 ? 'پروفایل ۱' : 'پروفایل ۲';
            const defaultEmoji = slot === 1 ? '🎬' : '🌸';
            const defaultColor = slot === 1 ? '#38BDF8' : '#FF5C7A';
            const p = profilesList.find((item) => item.id === slot);
            const profileName = p?.name && p.name.trim() !== '' ? p.name : defaultName;
            const profileEmoji = p?.emoji || defaultEmoji;
            const profileColor = p?.color || defaultColor;
            const isLive = Boolean(p && p.live);

            return (
              <div
                key={slot}
                className="relative flex flex-col items-center p-6 rounded-2xl bg-[#13131A] border border-white/10 hover:border-white/20 transition-all shadow-lg group"
              >
                {/* Online indicator */}
                <div className="absolute top-4 end-4 flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${isLive ? 'bg-[#3DD68C]' : 'bg-white/20'}`}
                  />
                  <span className="text-[11px] text-[#9B9BB0]">{isLive ? 'آنلاین' : 'آفلاین'}</span>
                </div>

                {/* Edit profile button */}
                <button
                  type="button"
                  onClick={() => {
                    setEditingSlot(slot as 1 | 2);
                    setName(profileName);
                    setEmoji(profileEmoji);
                    setColor(profileColor);
                  }}
                  className="absolute top-3 start-3 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/15 text-[#9B9BB0] hover:text-white transition-colors cursor-pointer"
                  title={`ویرایش پروفایل ${profileName}`}
                >
                  <Sparkles className="w-4 h-4" />
                </button>

                {/* Avatar with customized image/color and emoji */}
                <div
                  className="w-20 h-20 rounded-2xl overflow-hidden flex items-center justify-center text-4xl mb-3 shadow-md transition-transform group-hover:scale-105"
                  style={{ backgroundColor: `${profileColor}22`, border: `2px solid ${profileColor}` }}
                >
                  {(p as any)?.avatarUrl ? (
                    <img
                      src={(p as any).avatarUrl}
                      alt={profileName}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    profileEmoji
                  )}
                </div>

                <h3 className="text-lg font-bold text-[#F2F2F7] mb-0.5">{profileName}</h3>
                <span className="text-[11px] text-[#9B9BB0] mb-2">
                  {slot === 1 ? 'جایگاه اول' : 'جایگاه دوم'}
                </span>
                {((p as any)?.readyToWatch || (p as any)?.moodText) && (
                  <div className="flex flex-wrap items-center justify-center gap-1 mb-2.5 text-[10px]">
                    {(p as any)?.readyToWatch && (
                      <span className="px-2 py-0.5 rounded-full bg-[#3DD68C]/15 border border-[#3DD68C]/35 text-[#3DD68C] font-bold">
                        🍿 آماده تماشا
                      </span>
                    )}
                    {(p as any)?.moodText && (
                      <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-[#D1D1E0] max-w-[160px] truncate">
                        {(p as any).moodText}
                      </span>
                    )}
                  </div>
                )}

                {isLive ? (
                  <button
                    onClick={() => setTakeoverSlot(slot as 1 | 2)}
                    className="mt-1 w-full min-h-[44px] py-2.5 px-3 rounded-xl bg-white/10 hover:bg-[#FF5C7A] text-xs font-semibold text-[#F2F2F7] transition-colors cursor-pointer"
                  >
                    {t('useHere')}
                  </button>
                ) : (
                  <button
                    onClick={() => handleClaim(slot as 1 | 2, profileName, profileEmoji, profileColor)}
                    disabled={submitting}
                    className="mt-1 w-full min-h-[44px] py-2.5 px-3 rounded-xl text-xs font-semibold text-white transition-all shadow-md flex items-center justify-center gap-1.5 cursor-pointer hover:opacity-90"
                    style={{ backgroundColor: profileColor }}
                  >
                    ورود به عنوان {profileName}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Modal: Setup/Edit profile slot */}
        {editingSlot && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-2xl bg-[#13131A] border border-white/10 p-6 flex flex-col gap-4 shadow-2xl">
              <div className="flex items-center gap-2 text-sm font-bold text-[#F2F2F7]">
                <Sparkles className="w-4 h-4 text-[#FF5C7A]" />
                {`ویرایش پروفایل (${editingSlot === 1 ? 'جایگاه ۱' : 'جایگاه ۲'})`}
              </div>

              <div>
                <label className="text-xs text-[#9B9BB0] mb-1.5 block">نام شما:</label>
                <input
                  type="text"
                  maxLength={24}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('namePlaceholder')}
                  className="w-full h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A]"
                  autoFocus
                />
              </div>

              <div>
                <label className="text-xs text-[#9B9BB0] mb-1.5 block">انتخاب اموجی:</label>
                <div className="grid grid-cols-6 gap-2">
                  {EMOJIS.map((e) => (
                    <button
                      key={e}
                      type="button"
                      onClick={() => setEmoji(e)}
                      className={`min-h-[44px] text-xl rounded-xl flex items-center justify-center border transition-all cursor-pointer ${
                        emoji === e
                          ? 'border-[#FF5C7A] bg-[#FF5C7A]/20 scale-105'
                          : 'border-white/5 bg-[#1B1B25] hover:bg-white/10'
                      }`}
                    >
                      {e}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs text-[#9B9BB0] mb-1.5 block">رنگ تم اختصاصی:</label>
                <div className="flex flex-wrap items-center gap-2">
                  {PALETTE.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setColor(c)}
                      className={`w-8 h-8 rounded-full border-2 transition-transform cursor-pointer ${
                        color === c ? 'scale-110 border-white' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>

              <div className="flex gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => setEditingSlot(null)}
                  className="flex-1 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-xs text-[#9B9BB0] cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  onClick={() => handleClaim(editingSlot, name, emoji, color, true)}
                  disabled={!name.trim() || submitting}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-xs font-bold text-white shadow-md shadow-[#FF5C7A]/20 cursor-pointer disabled:opacity-40"
                >
                  تایید و ذخیره
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal: Confirm Takeover */}
        {takeoverSlot && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-2xl bg-[#13131A] border border-white/10 p-6 flex flex-col gap-4 shadow-2xl">
              <div className="flex items-center gap-2 text-sm font-bold text-[#F5B84B]">
                <AlertCircle className="w-5 h-5" />
                تایید انتقال نشست (Takeover)
              </div>
              <p className="text-xs text-[#F2F2F7]/80 leading-relaxed">
                این پروفایل در حال حاضر در تب یا دستگاه دیگری فعال است. با ورود در این دستگاه، ارتباط دستگاه قبلی قطع خواهد شد.
              </p>
              <div className="flex gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => setTakeoverSlot(null)}
                  className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-[#9B9BB0]"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  onClick={() => handleClaim(takeoverSlot)}
                  className="flex-1 py-2.5 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-xs font-bold text-white"
                >
                  {t('useThisDeviceButton')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
