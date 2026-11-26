import React, { useState } from 'react';
import {
  Film,
  FolderHeart,
  Calendar,
  Heart,
  Play,
  Clock,
  ChevronLeft,
  ChevronRight,
  Ticket,
  PlusCircle,
  MessageSquareHeart,
  Sparkles,
  Flame,
  Bell,
  Lock,
  BarChart3,
} from 'lucide-react';
import { useI18n, toPersianDigits, formatRelativeTime, formatDateString, formatTimecode } from '../../i18n';
import { useAppStore } from '../../store';
import { socketService } from '../../net/socket';
import { rtcService } from '../../net/rtc';
import { classifyMediaUrl } from '../../../shared/validate';
import { OfflineIndicator } from '../../pwa/OfflineIndicator';
import { loadPrivacyPinRecord } from '../privacy/pinCrypto';

export const HomeScreen: React.FC = () => {
  const { t, lang, persianDigits, calendar } = useI18n();
  const {
    myProfile,
    profiles,
    seats,
    settings,
    continueWatching,
    plans,
    activeNudge,
    setActiveNudge,
    setScreen,
    setLibraryTab,
    setShowWhatToWatch,
    loungeUnreadCount,
    loungeLastMessage,
    unreadNotificationCount,
    setPrivacyLocked,
  } = useAppStore();
  const hasPrivacyPin = Boolean(loadPrivacyPinRecord());

  const [nudgeSentToast, setNudgeSentToast] = useState(false);

  const partnerFallbackName = myProfile?.id === 1 ? 'پروفایل ۲' : 'پروفایل ۱';
  const partnerFallbackEmoji = myProfile?.id === 1 ? '🌸' : '🎬';
  const partnerFallbackColor = myProfile?.id === 1 ? '#FF5C7A' : '#38BDF8';
  const partnerProfile = profiles.find((p) => p.id !== myProfile?.id);
  const partnerName = partnerProfile?.name || partnerFallbackName;
  const partnerEmoji = partnerProfile?.emoji || partnerFallbackEmoji;
  const partnerColor = partnerProfile?.color || partnerFallbackColor;
  const partnerSeat = partnerProfile ? seats[partnerProfile.id] : null;
  const partnerOnline = Boolean(partnerSeat?.online);

  // Compute "Together since" days
  const computeTogetherDays = (): number | null => {
    if (!settings.togetherSince) return null;
    const start = new Date(settings.togetherSince).getTime();
    if (isNaN(start)) return null;
    const diff = Date.now() - start;
    return Math.max(0, Math.floor(diff / (1000 * 60 * 60 * 24)));
  };

  const togetherDays = computeTogetherDays();

  // Send couple Nudge 💗
  const handleSendNudge = () => {
    socketService.send({ t: 'nudge' });
    setNudgeSentToast(true);
    setTimeout(() => setNudgeSentToast(false), 2500);
  };

  // Next upcoming plan (prefer future plans; fallback to latest)
  const now = Date.now();
  const upcomingPlan = plans.find((p) => p.startsAt >= now - 3600 * 1000) || (plans.length > 0 ? plans[0] : null);

  const renderNum = (n: number | string) => {
    return lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n);
  };

  const formatPlanDelta = (ts: number) => {
    const diffHours = Math.round((ts - now) / (1000 * 60 * 60));
    if (diffHours < -1) return lang === 'fa' ? 'زمانش گذشته' : 'Past due';
    if (diffHours <= 1) return lang === 'fa' ? 'هم‌اکنون' : 'Right now';
    if (diffHours < 24) return lang === 'fa' ? `${renderNum(diffHours)} ساعت دیگر` : `In ${diffHours}h`;
    const diffDays = Math.ceil(diffHours / 24);
    return lang === 'fa' ? `${renderNum(diffDays)} روز دیگر` : `In ${diffDays}d`;
  };

  return (
    <div className="flex-1 w-full max-w-5xl mx-auto px-4 py-4 sm:p-8 flex flex-col gap-5 sm:gap-6 text-[#F2F2F7]">
      <OfflineIndicator />
      {/* Toast: Nudge Sent */}
      {nudgeSentToast && (
        <div className="fixed bottom-24 sm:bottom-20 start-1/2 -translate-x-1/2 z-50 px-5 py-3 rounded-full bg-gradient-to-r from-[#FF5C7A] to-[#FF7597] text-white text-xs sm:text-sm font-bold shadow-xl shadow-[#FF5C7A]/30 flex items-center gap-2">
          <Heart className="w-4 h-4 fill-white" />
          {t('nudgeSent')}
        </div>
      )}

      {/* Unseen Nudge Banner from partner */}
      {activeNudge && (
        <div className="w-full p-4 rounded-2xl bg-gradient-to-r from-[#FF5C7A]/25 via-[#FF5C7A]/15 to-transparent border border-[#FF5C7A]/40 flex items-center justify-between gap-3 shadow-lg backdrop-blur-md">
          <div className="flex items-center gap-3">
            <span className="text-2xl shrink-0">💗</span>
            <div>
              <span className="text-xs sm:text-sm font-bold text-[#F2F2F7] block">{t('nudgeReceived')}</span>
              <span className="text-[11px] text-[#FF9BB0]">
                {partnerName} با لمس قلب به یادت بود
              </span>
            </div>
          </div>
          <button
            onClick={() => setActiveNudge(null)}
            className="text-xs px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-[#F2F2F7] font-semibold transition-colors min-h-[44px] flex items-center shrink-0 cursor-pointer"
          >
            دیدم عزیزم
          </button>
        </div>
      )}

      {/* Welcome & Couple Aura Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#1C1322] via-[#13131A] to-[#0E1524] border border-white/10 p-5 sm:p-7 shadow-xl">
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5 mb-1.5">
              <span className="text-2xl sm:text-3xl">{myProfile?.emoji || (myProfile?.id === 2 ? '🌸' : '🎬')}</span>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F2F2F7]">
                {t('greeting')}، {myProfile?.name || (myProfile?.id === 2 ? 'پروفایل ۲' : 'پروفایل ۱')}
              </h1>
            </div>
            <p className="text-xs sm:text-sm text-[#9B9BB0] font-normal leading-relaxed">
              فضای آرام، خصوصی و همگامِ ما دو نفر در {settings.roomName || 'ریلا'}
            </p>
          </div>

          {/* Notification Bell & Together Since Metric */}
          <div className="flex items-center gap-2.5 self-start sm:self-auto">
            {togetherDays !== null && (
              <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-white/5 border border-white/10">
                <Heart className="w-4 h-4 text-[#FF5C7A] fill-[#FF5C7A]" />
                <span className="text-xs font-bold text-[#F2F2F7] tabular-nums">
                  {renderNum(togetherDays)} {t('togetherSince')}
                </span>
              </div>
            )}

            {hasPrivacyPin && (
              <button
                type="button"
                onClick={() => setPrivacyLocked(true)}
                aria-label={t('privacyLockAction')}
                title={t('privacyLockAction')}
                className="min-w-[44px] min-h-[44px] rounded-2xl bg-white/5 hover:bg-[#FF5C7A]/20 border border-white/10 flex items-center justify-center text-[#F2F2F7] hover:text-[#FF5C7A] cursor-pointer transition-colors"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setScreen('notifications')}
              aria-label={t('navNotifications')}
              className="relative min-w-[44px] min-h-[44px] rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center text-[#F2F2F7] cursor-pointer transition-colors"
            >
              <Bell className="w-5 h-5" />
              {unreadNotificationCount > 0 && (
                <span className="font-timecode absolute -top-1.5 -end-1.5 min-w-[20px] h-5 px-1.5 rounded-full bg-[#FF5C7A] text-white text-[10px] font-bold flex items-center justify-center border-2 border-[#13131A]">
                  {renderNum(unreadNotificationCount > 99 ? '99+' : unreadNotificationCount)}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Partner Presence Card (Touch-first mobile optimized) */}
      <div className="w-full p-4 sm:p-6 rounded-3xl bg-[#13131A] border border-white/10 flex flex-col gap-4 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3.5">
            <div
              className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl flex items-center justify-center text-2xl sm:text-3xl shadow-inner relative shrink-0"
              style={{ backgroundColor: `${partnerColor}20`, border: `2px solid ${partnerColor}` }}
            >
              {(partnerProfile as any)?.avatarUrl ? (
                <img
                  src={(partnerProfile as any).avatarUrl}
                  alt={partnerName}
                  loading="lazy"
                  className="w-full h-full object-cover rounded-[14px]"
                />
              ) : (
                partnerEmoji
              )}
              <span
                className={`absolute -bottom-1 -end-1 w-4 h-4 rounded-full border-2 border-[#13131A] ${
                  partnerOnline ? 'bg-[#3DD68C]' : 'bg-white/25'
                }`}
              />
            </div>

            <div className="min-w-0">
              <div className="flex items-center flex-wrap gap-2 text-xs text-[#9B9BB0]">
                <h2 className="text-base sm:text-lg font-bold text-[#F2F2F7]">{partnerName}</h2>
                <span aria-hidden="true">·</span>
                <span className={partnerOnline ? 'text-[#3DD68C] font-semibold' : 'text-[#9B9BB0]'}>
                  {partnerOnline ? 'آنلاین' : 'آفلاین'}
                </span>
                {(partnerProfile as any)?.readyToWatch && (
                  <span className="px-2 py-0.5 rounded-full bg-[#3DD68C]/15 border border-[#3DD68C]/35 text-[#3DD68C] text-[10px] font-bold">
                    🍿 {lang === 'fa' ? 'آماده تماشا' : 'Ready to watch'}
                  </span>
                )}
                {(partnerProfile as any)?.moodText && (
                  <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-[#F2F2F7] text-[10px]">
                    {(partnerProfile as any).moodText}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#9B9BB0] mt-1">
                {(partnerProfile as any)?.statusText
                  ? (partnerProfile as any).statusText
                  : partnerOnline
                  ? `${partnerName} ${t('partnerOnline')}`
                  : partnerSeat?.disconnectedAt
                  ? `${t('partnerLastSeen')} ${formatRelativeTime(partnerSeat.disconnectedAt, lang, persianDigits)}`
                  : `${partnerName} فعلاً آفلاین است`}
              </p>
              {(partnerProfile as any)?.bio && (
                <p className="text-[11px] text-[#9B9BB0]/85 mt-0.5 truncate max-w-md">
                  {(partnerProfile as any).bio}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Action Buttons for Mobile Thumb Zone */}
        <div className="grid grid-cols-4 gap-2 pt-3 border-t border-white/5">
          <button
            onClick={handleSendNudge}
            className="col-span-1 min-h-[48px] rounded-2xl bg-white/5 hover:bg-[#FF5C7A]/20 hover:text-[#FF5C7A] text-[#9B9BB0] border border-white/5 transition-colors flex items-center justify-center gap-1.5 text-xs font-semibold active:scale-95 cursor-pointer"
            title={t('nudgeButton')}
          >
            <Heart className="w-4 h-4 fill-current text-[#FF5C7A]" />
            <span className="hidden sm:inline">{t('nudgeButton')}</span>
          </button>

          <button
            onClick={() => setScreen('room')}
            className="col-span-3 min-h-[48px] rounded-2xl bg-gradient-to-r from-[#FF5C7A] to-[#FF7597] hover:brightness-110 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-[#FF5C7A]/25 transition-all active:scale-[0.98] cursor-pointer"
          >
            <Play className="w-4 h-4 fill-white" />
            <span>{partnerOnline ? 'پیوستن به تماشای زنده' : 'ورود به اتاق تماشا'}</span>
          </button>
        </div>
      </div>

      {/* Couple Lounge Entry Card (Unread Badge + Last Message Preview) */}
      <button
        type="button"
        onClick={() => setScreen('lounge')}
        className="w-full p-4 sm:p-5 rounded-3xl bg-[#13131A] border border-white/[0.08] hover:border-[#FF5C7A]/40 flex items-center justify-between gap-3 text-start transition-colors cursor-pointer active:scale-[0.99]"
      >
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-2xl bg-[#FF5C7A]/15 border border-[#FF5C7A]/30 text-[#FF5C7A] flex items-center justify-center relative shrink-0">
            <MessageSquareHeart className="w-5 h-5" />
            {loungeUnreadCount > 0 && (
              <span className="font-timecode absolute -top-1.5 -end-1.5 min-w-[20px] h-5 px-1.5 rounded-full bg-[#FF5C7A] text-white text-[10px] font-bold flex items-center justify-center border-2 border-[#0A0A0F]">
                {renderNum(loungeUnreadCount > 99 ? '99+' : loungeUnreadCount)}
              </span>
            )}
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm sm:text-base font-bold text-[#F2F2F7]">{t('homeLoungeTitle')}</h2>
              {loungeUnreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-lg bg-[#FF5C7A]/20 text-[#FF5C7A] text-[10px] font-bold">
                  {renderNum(loungeUnreadCount)} {t('homeLoungeUnread')}
                </span>
              )}
            </div>

            {loungeLastMessage ? (
              <p className="text-xs text-[#9B9BB0] truncate mt-1">
                <span className="text-[#F2F2F7] font-semibold">
                  {loungeLastMessage.senderId === myProfile?.id ? myProfile?.name : partnerName}:{' '}
                </span>
                {loungeLastMessage.deletedAt
                  ? t('loungeDeletedMessage')
                  : loungeLastMessage.isSpoiler
                  ? `🫣 ${t('loungeSpoilerMark')}`
                  : loungeLastMessage.body}
                <span className="ms-2 text-[10px] opacity-70">
                  · {formatRelativeTime(loungeLastMessage.createdAt, lang, persianDigits)}
                </span>
              </p>
            ) : (
              <p className="text-xs text-[#9B9BB0] truncate mt-1">{t('homeLoungeNoMessages')}</p>
            )}
          </div>
        </div>

        {lang === 'fa' ? (
          <ChevronLeft className="w-5 h-5 text-[#9B9BB0] shrink-0" />
        ) : (
          <ChevronRight className="w-5 h-5 text-[#9B9BB0] shrink-0" />
        )}
      </button>

      {/* Quick Launch Cards (2x2 on mobile, 4 columns on desktop) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
        <button
          onClick={() => setShowWhatToWatch(true)}
          className="min-h-[84px] p-4 rounded-2xl bg-[#13131A] border border-white/5 hover:border-[#FF5C7A]/30 hover:bg-[#1B1B25] transition-colors flex flex-col items-center justify-center text-center group cursor-pointer active:scale-95"
        >
          <div className="w-10 h-10 rounded-xl bg-[#FF5C7A]/10 text-[#FF5C7A] flex items-center justify-center mb-1.5">
            <PlusCircle className="w-5 h-5" />
          </div>
          <span className="text-xs font-bold text-[#F2F2F7]">{t('whatToWatch')}</span>
        </button>

        <button
          onClick={() => {
            setLibraryTab('playlists');
            setScreen('library');
          }}
          className="min-h-[84px] p-4 rounded-2xl bg-[#13131A] border border-white/5 hover:border-[#3DD68C]/30 hover:bg-[#1B1B25] transition-colors flex flex-col items-center justify-center text-center group cursor-pointer active:scale-95"
        >
          <div className="w-10 h-10 rounded-xl bg-[#3DD68C]/10 text-[#3DD68C] flex items-center justify-center mb-1.5">
            <FolderHeart className="w-5 h-5" />
          </div>
          <span className="text-xs font-bold text-[#F2F2F7]">{t('quickLibrary')}</span>
        </button>

        <button
          onClick={() => {
            setLibraryTab('history');
            setScreen('library');
          }}
          className="min-h-[84px] p-4 rounded-2xl bg-[#13131A] border border-white/5 hover:border-[#F5B84B]/30 hover:bg-[#1B1B25] transition-colors flex flex-col items-center justify-center text-center group cursor-pointer active:scale-95"
        >
          <div className="w-10 h-10 rounded-xl bg-[#F5B84B]/10 text-[#F5B84B] flex items-center justify-center mb-1.5">
            <Ticket className="w-5 h-5" />
          </div>
          <span className="text-xs font-bold text-[#F2F2F7]">دفترچه بلیت‌ها</span>
        </button>

        <button
          onClick={() => setScreen('calendar')}
          className="min-h-[84px] p-4 rounded-2xl bg-[#13131A] border border-white/5 hover:border-[#38BDF8]/30 hover:bg-[#1B1B25] transition-colors flex flex-col items-center justify-center text-center group cursor-pointer active:scale-95"
        >
          <div className="w-10 h-10 rounded-xl bg-[#38BDF8]/10 text-[#38BDF8] flex items-center justify-center mb-1.5">
            <Calendar className="w-5 h-5" />
          </div>
          <span className="text-xs font-bold text-[#F2F2F7]">{t('quickPlan')}</span>
        </button>
      </div>

      {/* Watch Moments & Movie Pitch Feature Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setScreen('moments')}
          className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.08] hover:border-[#F5B84B]/40 flex items-center justify-between gap-3 text-start transition-colors cursor-pointer active:scale-[0.99]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#F5B84B]/15 border border-[#F5B84B]/30 text-[#F5B84B] flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-[#F2F2F7]">{t('homeMomentsTitle')}</h3>
              <p className="text-[11px] text-[#9B9BB0] truncate mt-0.5">{t('homeMomentsDesc')}</p>
            </div>
          </div>
          {lang === 'fa' ? (
            <ChevronLeft className="w-4 h-4 text-[#9B9BB0] shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[#9B9BB0] shrink-0" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setScreen('pitches')}
          className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.08] hover:border-[#FF5C7A]/40 flex items-center justify-between gap-3 text-start transition-colors cursor-pointer active:scale-[0.99]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#FF5C7A]/15 border border-[#FF5C7A]/30 text-[#FF5C7A] flex items-center justify-center shrink-0">
              <Flame className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-[#F2F2F7]">{t('homePitchesTitle')}</h3>
              <p className="text-[11px] text-[#9B9BB0] truncate mt-0.5">{t('homePitchesDesc')}</p>
            </div>
          </div>
          {lang === 'fa' ? (
            <ChevronLeft className="w-4 h-4 text-[#9B9BB0] shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[#9B9BB0] shrink-0" />
          )}
        </button>
      </div>

      {/* Phase 4 Entry Cards: Shared Calendar, Blind Reviews & ReyLa Wrapped */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setScreen('calendar')}
          className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.08] hover:border-[#38BDF8]/40 flex items-center justify-between gap-3 text-start transition-colors cursor-pointer active:scale-[0.99]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#38BDF8]/15 border border-[#38BDF8]/30 text-[#38BDF8] flex items-center justify-center shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-[#F2F2F7] truncate">{t('homeCalendarTitle')}</h3>
              <p className="text-[11px] text-[#9B9BB0] truncate mt-0.5">{t('homeCalendarDesc')}</p>
            </div>
          </div>
          {lang === 'fa' ? (
            <ChevronLeft className="w-4 h-4 text-[#9B9BB0] shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[#9B9BB0] shrink-0" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setScreen('reviews')}
          className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.08] hover:border-[#3DD68C]/40 flex items-center justify-between gap-3 text-start transition-colors cursor-pointer active:scale-[0.99]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#3DD68C]/15 border border-[#3DD68C]/30 text-[#3DD68C] flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-[#F2F2F7] truncate">{t('homeReviewsTitle')}</h3>
              <p className="text-[11px] text-[#9B9BB0] truncate mt-0.5">{t('homeReviewsDesc')}</p>
            </div>
          </div>
          {lang === 'fa' ? (
            <ChevronLeft className="w-4 h-4 text-[#9B9BB0] shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[#9B9BB0] shrink-0" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setScreen('wrapped')}
          className="p-4 rounded-2xl bg-[#13131A] border border-white/[0.08] hover:border-[#FF5C7A]/40 flex items-center justify-between gap-3 text-start transition-colors cursor-pointer active:scale-[0.99]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#FF5C7A]/15 border border-[#FF5C7A]/30 text-[#FF5C7A] flex items-center justify-center shrink-0">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-[#F2F2F7] truncate">{t('homeWrappedTitle')}</h3>
              <p className="text-[11px] text-[#9B9BB0] truncate mt-0.5">{t('homeWrappedDesc')}</p>
            </div>
          </div>
          {lang === 'fa' ? (
            <ChevronLeft className="w-4 h-4 text-[#9B9BB0] shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[#9B9BB0] shrink-0" />
          )}
        </button>
      </div>

      {/* Continue Watching Shelf (Horizontal Snap Carousel) */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm sm:text-base font-bold text-[#F2F2F7] flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#FF5C7A]" />
            {t('continueWatching')}
          </h2>
          {continueWatching.length > 0 && (
            <span className="text-[11px] text-[#9B9BB0] tabular-nums">
              {renderNum(continueWatching.length)} مورد
            </span>
          )}
        </div>

        {continueWatching.length === 0 ? (
          <div className="p-8 rounded-2xl bg-[#13131A]/60 border border-white/5 text-center text-xs text-[#9B9BB0] flex flex-col items-center justify-center gap-2">
            <Film className="w-6 h-6 text-[#9B9BB0]/40" />
            <span>{t('noContinueWatching')}</span>
          </div>
        ) : (
          <div className="flex gap-3 overflow-x-auto pb-2 no-scrollbar snap-x snap-mandatory -mx-4 px-4 sm:mx-0 sm:px-0">
            {continueWatching.map((item) => {
              const progress =
                item.duration && item.duration > 0
                  ? Math.min(100, Math.round((item.lastPos / item.duration) * 100))
                  : 50;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    rtcService.stopScreenShare();
                    const classified = item.url ? classifyMediaUrl(item.url) : null;
                    const resolvedKind =
                      item.kind === 'file'
                        ? 'file'
                        : classified?.valid && classified.kind === 'youtube'
                        ? 'youtube'
                        : item.kind;
                    socketService.send({
                      t: 'cmd.media',
                      media: {
                        id: 0,
                        kind: resolvedKind,
                        title: item.title,
                        url: classified?.cleanUrl || item.url,
                        ytId: classified?.ytId,
                        duration: item.duration,
                        fingerprint: item.fp,
                        itemId: item.itemId || undefined,
                      },
                      autoplay: true,
                      startPos: item.lastPos,
                    });
                    setScreen('room');
                  }}
                  className="w-60 sm:w-64 shrink-0 p-3 rounded-2xl bg-[#13131A] border border-white/5 hover:border-[#FF5C7A]/40 transition-colors cursor-pointer group flex flex-col gap-2.5 snap-start shadow-md active:scale-[0.98] text-start"
                >
                  <div className="w-full h-32 rounded-xl bg-gradient-to-br from-[#1C1C28] to-[#12121A] relative overflow-hidden flex items-center justify-center border border-white/5">
                    <Film className="w-8 h-8 text-[#9B9BB0]/40 group-hover:text-[#FF5C7A] transition-colors" />

                    {/* Centered Play Trigger */}
                    <div className="absolute inset-0 bg-black/35 flex items-center justify-center opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                      <div className="w-11 h-11 rounded-full bg-[#FF5C7A] text-white flex items-center justify-center shadow-lg shadow-[#FF5C7A]/40">
                        <Play className="w-5 h-5 fill-white ms-0.5" />
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="absolute bottom-0 inset-x-0 h-1.5 bg-black/50">
                      <div className="h-full bg-[#FF5C7A]" style={{ width: `${progress}%` }} />
                    </div>
                  </div>

                  <div className="w-full">
                    <h3 className="text-xs font-bold text-[#F2F2F7] truncate">{item.title}</h3>
                    <p className="text-[11px] text-[#9B9BB0] mt-1 flex items-center justify-between tabular-nums">
                      <span>{formatRelativeTime(item.startedAt, lang, persianDigits)}</span>
                      <span className="font-mono text-[10px] text-[#FF5C7A]">
                        {formatTimecode(item.lastPos)}
                      </span>
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Next Movie Night Plan Card */}
      {upcomingPlan && (
        <div className="w-full p-4 rounded-2xl bg-[#13131A] border border-white/5 flex items-center justify-between gap-3 shadow-md">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#38BDF8]/10 text-[#38BDF8] flex items-center justify-center shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px]">
                <span className="font-bold text-[#38BDF8]">{t('nextPlan')}</span>
                <span aria-hidden="true" className="text-[#9B9BB0]">·</span>
                <span className="text-[#9B9BB0]">{formatPlanDelta(upcomingPlan.startsAt)}</span>
              </div>
              <h3 className="text-xs sm:text-sm font-bold text-[#F2F2F7] truncate">{upcomingPlan.title}</h3>
              <p className="text-[11px] text-[#9B9BB0] mt-0.5">
                {formatDateString(upcomingPlan.startsAt, lang, calendar, persianDigits)}
              </p>
            </div>
          </div>
          <button
            onClick={() => setScreen('calendar')}
            className="min-h-[44px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-semibold text-[#F2F2F7] flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
          >
            مشاهده
            {lang === 'fa' ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
        </div>
      )}
    </div>
  );
};
