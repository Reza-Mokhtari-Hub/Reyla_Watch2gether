import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  Calendar,
  Check,
  CheckCheck,
  Flame,
  Heart,
  MessageSquareHeart,
  Moon,
  Send,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { formatRelativeTime, toPersianDigits, useI18n } from '../../i18n';
import {
  deleteNotificationApi,
  fetchNotificationsList,
  markAllNotificationsReadApi,
  markNotificationReadApi,
  updateNotificationPrefsApi,
  type NotificationItem,
  type NotificationPrefs,
  type NotificationType,
} from '../../net/phase4Api';
import {
  fetchPushConfig,
  patchPushDnd,
  sendTestPush,
  type PushConfigResponse,
} from '../../net/phase5Api';
import {
  getBrowserPushSubscription,
  subscribeBrowserPush,
  unsubscribeBrowserPush,
} from '../../pwa/usePWA';
import { useAppStore } from '../../store';

const ALL_PREF_KEYS: NotificationType[] = [
  'lounge_message',
  'pitch_created',
  'pitch_accepted',
  'pitch_match',
  'moment_created',
  'plan_rsvp',
  'plan_time_proposal',
  'plan_upcoming',
  'nudge',
];

export const NotificationsScreen: React.FC = () => {
  const { t, lang, persianDigits } = useI18n();
  const { setScreen, setUnreadNotificationCount, setToastError } = useAppStore();

  const [unreadOnly, setUnreadOnly] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [showPrefs, setShowPrefs] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  // Phase 5 Web Push & DND State
  const [pushConfig, setPushConfig] = useState<PushConfigResponse | null>(null);
  const [deviceSubscribed, setDeviceSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatusMsg, setPushStatusMsg] = useState<string | null>(null);
  const [permState, setPermState] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );

  const fmt = (n: number | string) => (lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n));

  const prefLabel = (type: NotificationType): string => {
    if (lang === 'fa') {
      switch (type) {
        case 'lounge_message':
          return 'پیام‌های جدید لانژ';
        case 'pitch_created':
          return 'پیشنهاد فیلم جدید';
        case 'pitch_accepted':
          return 'تایید پیشنهاد فیلم';
        case 'pitch_match':
          return 'توافق دونفره (Movie Match)';
        case 'moment_created':
          return 'لحظه‌های ماندگار جدید';
        case 'plan_rsvp':
          return 'وضعیت حضور در قرارها';
        case 'plan_time_proposal':
          return 'پیشنهاد ساعت جدید تقویم';
        case 'plan_upcoming':
          return 'یادآور قرارهای نزدیک';
        case 'nudge':
          return 'نشانه قلبی (Nudge)';
      }
    }
    switch (type) {
      case 'lounge_message':
        return 'New Lounge messages';
      case 'pitch_created':
        return 'New movie pitches';
      case 'pitch_accepted':
        return 'Pitch accepted';
      case 'pitch_match':
        return 'Movie matches ❤️';
      case 'moment_created':
        return 'New watch moments';
      case 'plan_rsvp':
        return 'Calendar RSVPs';
      case 'plan_time_proposal':
        return 'Calendar time proposals';
      case 'plan_upcoming':
        return 'Upcoming movie night reminders';
      case 'nudge':
        return 'Heart nudges 💗';
    }
  };

  const renderTypeIcon = (type: NotificationType) => {
    switch (type) {
      case 'lounge_message':
        return <MessageSquareHeart className="w-4 h-4 text-[#FF5C7A]" />;
      case 'moment_created':
        return <Sparkles className="w-4 h-4 text-[#F5B84B]" />;
      case 'pitch_created':
      case 'pitch_accepted':
      case 'pitch_match':
        return <Flame className="w-4 h-4 text-[#FF5C7A]" />;
      case 'plan_rsvp':
      case 'plan_time_proposal':
      case 'plan_upcoming':
        return <Calendar className="w-4 h-4 text-[#38BDF8]" />;
      case 'nudge':
        return <Heart className="w-4 h-4 text-[#FF5C7A] fill-[#FF5C7A]/40" />;
    }
  };

  const loadList = useCallback(
    async (opts: { cursor?: string | null; append?: boolean; signal?: AbortSignal } = {}) => {
      if (opts.append) setLoadingMore(true);
      else setLoading(true);
      try {
        const res = await fetchNotificationsList({
          cursor: opts.cursor,
          limit: 25,
          unreadOnly,
          checkUpcoming: !opts.append,
          signal: opts.signal,
        });
        setUnreadNotificationCount(res.unreadCount);
        setPrefs(res.prefs);
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
        if (opts.append) {
          setItems((prev) => [...prev, ...res.items]);
        } else {
          setItems(res.items);
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setToastError(err?.message || 'خطا در بارگذاری اعلان‌ها');
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [unreadOnly, setUnreadNotificationCount, setToastError]
  );

  const loadPushState = useCallback(async () => {
    try {
      const [cfg, sub] = await Promise.all([
        fetchPushConfig().catch(() => null),
        getBrowserPushSubscription().catch(() => null),
      ]);
      if (cfg) setPushConfig(cfg);
      setDeviceSubscribed(Boolean(sub));
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setPermState(Notification.permission);
      }
    } catch {}
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    loadList({ signal: ctrl.signal });
    void loadPushState();
    return () => ctrl.abort();
  }, [loadList, loadPushState]);

  const handleTogglePushDevice = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setPushStatusMsg(null);
    try {
      if (deviceSubscribed) {
        await unsubscribeBrowserPush();
        setDeviceSubscribed(false);
        setPushStatusMsg(lang === 'fa' ? 'پوش روی این دستگاه غیرفعال شد.' : 'Push disabled on this device.');
      } else {
        if (!pushConfig?.configured || !pushConfig.publicKey) {
          setPushStatusMsg(
            lang === 'fa'
              ? 'کلیدهای VAPID هنوز در سرور تنظیم نشده‌اند.'
              : 'VAPID keys are not configured on the server yet.'
          );
          return;
        }
        await subscribeBrowserPush(pushConfig.publicKey);
        if (typeof window !== 'undefined' && 'Notification' in window) {
          setPermState(Notification.permission);
        }
        setDeviceSubscribed(true);
        setPushStatusMsg(lang === 'fa' ? 'پوش نوتیفیکیشن فعال شد ✓' : 'Web Push enabled on this device ✓');
      }
      await loadPushState();
    } catch (err: any) {
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setPermState(Notification.permission);
      }
      const msg = String(err?.message || '');
      if (msg === 'notification_permission_denied') {
        setPushStatusMsg(
          lang === 'fa'
            ? 'دسترسی اعلان در مرورگر رد شده است؛ اعلان‌های درون‌برنامه همچنان فعال هستند.'
            : 'Notification permission was denied; in-app alerts remain active.'
        );
      } else if (msg === 'notification_api_unsupported' || msg === 'push_manager_unsupported') {
        setPushStatusMsg(
          lang === 'fa'
            ? 'مرورگر این دستگاه از Web Push پشتیبانی نمی‌کند.'
            : 'Web Push is not supported in this browser.'
        );
      } else {
        setPushStatusMsg(msg || 'Push error');
      }
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendTestPush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setPushStatusMsg(null);
    try {
      const res = await sendTestPush();
      setPushStatusMsg(
        lang === 'fa'
          ? `ارسال پوش آزمایشی: ${fmt(res.sent || 0)} از ${fmt(res.attempted || 0)} دستگاه`
          : `Test push sent to ${res.sent || 0}/${res.attempted || 0} device(s)`
      );
      await loadPushState();
    } catch (err: any) {
      setPushStatusMsg(err?.message || (lang === 'fa' ? 'خطا در ارسال پوش آزمایشی' : 'Failed to send test push'));
    } finally {
      setPushBusy(false);
    }
  };

  const handlePatchDnd = async (patch: Record<string, any>) => {
    if (!pushConfig) return;
    const prev = pushConfig.dnd;
    setPushConfig({ ...pushConfig, dnd: { ...prev, ...patch } });
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || prev.tz || 'UTC';
      const updated = await patchPushDnd({ ...patch, tz });
      setPushConfig((cur) => (cur ? { ...cur, dnd: updated } : cur));
    } catch {
      setPushConfig((cur) => (cur ? { ...cur, dnd: prev } : cur));
    }
  };

  const handleMarkRead = async (item: NotificationItem) => {
    if (item.readAt) return;
    try {
      const res = await markNotificationReadApi(item.id);
      setUnreadNotificationCount(res.unreadCount);
      setItems((prev) =>
        unreadOnly
          ? prev.filter((x) => x.id !== item.id)
          : prev.map((x) => (x.id === item.id ? { ...x, readAt: Date.now() } : x))
      );
    } catch {}
  };

  const handleOpenNotification = async (item: NotificationItem) => {
    if (!item.readAt) {
      await handleMarkRead(item);
    }
    if (item.refType === 'lounge') setScreen('lounge');
    else if (item.refType === 'moment') setScreen('moments');
    else if (item.refType === 'pitch') setScreen('pitches');
    else if (item.refType === 'calendar') setScreen('calendar');
  };

  const handleMarkAllRead = async () => {
    try {
      const res = await markAllNotificationsReadApi();
      setUnreadNotificationCount(res.unreadCount);
      const now = Date.now();
      setItems((prev) => (unreadOnly ? [] : prev.map((x) => ({ ...x, readAt: x.readAt || now }))));
    } catch {}
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await deleteNotificationApi(id);
      setUnreadNotificationCount(res.unreadCount);
      setItems((prev) => prev.filter((x) => x.id !== id));
    } catch {}
  };

  const handleTogglePref = async (key: NotificationType) => {
    if (!prefs) return;
    const nextVal = !prefs[key];
    setPrefs({ ...prefs, [key]: nextVal });
    try {
      const res = await updateNotificationPrefsApi({ [key]: nextVal });
      setPrefs(res.prefs);
    } catch {
      setPrefs(prefs);
    }
  };

  return (
    <div className="flex-1 w-full max-w-4xl mx-auto px-4 py-4 sm:p-8 flex flex-col gap-5 text-[#F2F2F7]">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#F2F2F7] flex items-center gap-2.5">
            <Bell className="w-6 h-6 text-[#FF5C7A]" />
            <span>{t('notificationsTitle')}</span>
          </h1>
          <p className="text-xs sm:text-sm text-[#9B9BB0] mt-1">{t('notificationsSubtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPrefs((s) => !s)}
            className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/10 border border-white/10 text-xs font-semibold text-[#F2F2F7] flex items-center gap-1.5 cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4 text-[#38BDF8]" />
            <span>{t('notificationsPrefsTitle')}</span>
          </button>

          <button
            type="button"
            onClick={handleMarkAllRead}
            className="min-h-[44px] px-3.5 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <CheckCheck className="w-4 h-4" />
            <span>{t('notificationsMarkAllRead')}</span>
          </button>
        </div>
      </div>

      {/* Collapsible Per-Type Notification Preferences + Web Push & DND */}
      {showPrefs && prefs && (
        <div className="flex flex-col gap-4">
          <div className="p-4 sm:p-5 rounded-2xl bg-[#13131A] border border-white/[0.08] flex flex-col gap-3">
            <h2 className="text-xs sm:text-sm font-bold text-[#F2F2F7]">{t('notificationsPrefsTitle')}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {ALL_PREF_KEYS.map((key) => (
                <label
                  key={key}
                  className="p-3 rounded-xl bg-[#181822] border border-white/[0.06] flex items-center justify-between gap-3 cursor-pointer"
                >
                  <span className="text-xs text-[#F2F2F7]">{prefLabel(key)}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(prefs[key])}
                    onChange={() => handleTogglePref(key)}
                    className="w-4 h-4 accent-[#FF5C7A]"
                  />
                </label>
              ))}
            </div>
          </div>

          {pushConfig && (
            <div className="p-4 sm:p-5 rounded-2xl bg-[#13131A] border border-white/[0.08] flex flex-col gap-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-xs sm:text-sm font-bold text-[#F2F2F7] flex items-center gap-2">
                    <BellRing className="w-4 h-4 text-[#FF5C7A]" />
                    <span>{lang === 'fa' ? 'پوش نوتیفیکیشن مرورگر (Web Push)' : 'Browser Web Push Notifications'}</span>
                  </h2>
                  <p className="text-[11px] text-[#9B9BB0] mt-1">
                    {!pushConfig.configured
                      ? lang === 'fa'
                        ? 'کلیدهای VAPID در سرور تنظیم نشده‌اند؛ اعلان‌های درون‌برنامه بدون اختلال فعال هستند.'
                        : 'VAPID keys are not configured yet; in-app notifications continue working normally.'
                      : permState === 'denied'
                      ? lang === 'fa'
                        ? 'دسترسی اعلان در تنظیمات مرورگر مسدود است.'
                        : 'Browser notification permission is blocked.'
                      : lang === 'fa'
                      ? `تعداد دستگاه‌های متصل به پروفایل شما: ${fmt(pushConfig.devicesCount)} (حداکثر ۱۰)`
                      : `Subscribed devices on your profile: ${pushConfig.devicesCount} (max 10)`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={pushBusy || (!pushConfig.configured && !deviceSubscribed)}
                    onClick={handleTogglePushDevice}
                    className={`min-h-[42px] px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-45 ${
                      deviceSubscribed
                        ? 'bg-[#3DD68C]/15 border border-[#3DD68C]/40 text-[#3DD68C]'
                        : 'bg-[#FF5C7A] text-white'
                    }`}
                  >
                    {deviceSubscribed ? <BellOff className="w-3.5 h-3.5" /> : <Smartphone className="w-3.5 h-3.5" />}
                    <span>
                      {deviceSubscribed
                        ? lang === 'fa'
                          ? 'غیرفعال‌سازی روی این دستگاه'
                          : 'Unsubscribe this device'
                        : lang === 'fa'
                        ? 'فعال‌سازی پوش این دستگاه'
                        : 'Enable on this device'}
                    </span>
                  </button>

                  {deviceSubscribed && pushConfig.configured && (
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={handleSendTestPush}
                      className="min-h-[42px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/10 border border-white/10 text-xs font-semibold text-[#F2F2F7] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5 text-[#38BDF8]" />
                      <span>{lang === 'fa' ? 'تست پوش' : 'Test Push'}</span>
                    </button>
                  )}
                </div>
              </div>

              {pushStatusMsg && (
                <div className="px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-[#F5B84B]">
                  {pushStatusMsg}
                </div>
              )}

              {/* DND & Lock Screen Privacy */}
              <div className="pt-3 border-t border-white/[0.06] flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Moon className="w-4 h-4 text-[#A78BFA]" />
                    <span className="text-xs font-bold text-[#F2F2F7]">
                      {lang === 'fa' ? 'ساعات سکوت (Do Not Disturb)' : 'Quiet Hours (Do Not Disturb)'}
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(pushConfig.dnd.enabled)}
                    onChange={(e) => handlePatchDnd({ enabled: e.target.checked })}
                    className="w-4 h-4 accent-[#A78BFA] cursor-pointer"
                  />
                </div>

                {pushConfig.dnd.enabled && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[11px] text-[#9B9BB0] block mb-1">
                        {lang === 'fa' ? 'از ساعت' : 'From hour'}
                      </label>
                      <select
                        value={pushConfig.dnd.startHour}
                        onChange={(e) => handlePatchDnd({ startHour: Number(e.target.value) })}
                        className="w-full h-10 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7] tabular-nums"
                      >
                        {Array.from({ length: 24 }, (_, h) => (
                          <option key={h} value={h}>
                            {fmt(String(h).padStart(2, '0'))}:00
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] text-[#9B9BB0] block mb-1">
                        {lang === 'fa' ? 'تا ساعت' : 'Until hour'}
                      </label>
                      <select
                        value={pushConfig.dnd.endHour}
                        onChange={(e) => handlePatchDnd({ endHour: Number(e.target.value) })}
                        className="w-full h-10 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-[#F2F2F7] tabular-nums"
                      >
                        {Array.from({ length: 24 }, (_, h) => (
                          <option key={h} value={h}>
                            {fmt(String(h).padStart(2, '0'))}:00
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <label className="p-3 rounded-xl bg-[#181822] border border-white/[0.06] flex items-center justify-between gap-3 cursor-pointer">
                  <span className="text-xs text-[#F2F2F7] flex items-center gap-2">
                    <Shield className="w-3.5 h-3.5 text-[#3DD68C]" />
                    <span>
                      {lang === 'fa'
                        ? 'مخفی‌سازی متن پیام و عنوان فیلم در اعلان صفحه قفل (حریم خصوصی)'
                        : 'Mask private message & title content on Lock Screen push alerts'}
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={Boolean(pushConfig.dnd.maskLockScreenContent)}
                    onChange={(e) => handlePatchDnd({ maskLockScreenContent: e.target.checked })}
                    className="w-4 h-4 accent-[#3DD68C]"
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setUnreadOnly(false)}
          className={`min-h-[42px] px-4 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
            !unreadOnly
              ? 'bg-[#38BDF8] text-[#0A0A0F]'
              : 'bg-[#13131A] border border-white/[0.08] text-[#9B9BB0] hover:text-white'
          }`}
        >
          {t('notificationsAll')}
        </button>
        <button
          type="button"
          onClick={() => setUnreadOnly(true)}
          className={`min-h-[42px] px-4 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
            unreadOnly
              ? 'bg-[#38BDF8] text-[#0A0A0F]'
              : 'bg-[#13131A] border border-white/[0.08] text-[#9B9BB0] hover:text-white'
          }`}
        >
          {t('notificationsUnreadOnly')}
        </button>
      </div>

      {/* Notifications List */}
      {loading ? (
        <div className="p-8 rounded-2xl bg-[#13131A] border border-white/[0.08] text-center text-xs text-[#9B9BB0]">
          {lang === 'fa' ? 'در حال بارگذاری اعلان‌ها…' : 'Loading notifications…'}
        </div>
      ) : items.length === 0 ? (
        <div className="p-10 rounded-3xl bg-[#13131A] border border-white/[0.08] text-center flex flex-col items-center gap-3">
          <Bell className="w-8 h-8 text-[#9B9BB0]/40" />
          <p className="text-xs sm:text-sm text-[#9B9BB0]">{t('notificationsEmpty')}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {items.map((item) => {
            const unread = !item.readAt;
            return (
              <div
                key={item.id}
                className={`p-4 rounded-2xl border flex items-start justify-between gap-3 transition-colors ${
                  unread
                    ? 'bg-[#181824] border-[#FF5C7A]/35'
                    : 'bg-[#13131A] border-white/[0.07] opacity-85'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleOpenNotification(item)}
                  className="flex items-start gap-3 text-start flex-1 min-w-0 cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-xl bg-white/[0.05] flex items-center justify-center shrink-0 mt-0.5">
                    {renderTypeIcon(item.type)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      {unread && <span className="w-2 h-2 rounded-full bg-[#FF5C7A] shrink-0" />}
                      <h3 className="text-xs sm:text-sm font-bold text-[#F2F2F7] truncate">{item.title}</h3>
                    </div>
                    {item.body && (
                      <p className="text-xs text-[#9B9BB0] mt-1 leading-relaxed">{item.body}</p>
                    )}
                    <span className="text-[10px] text-[#9B9BB0]/80 mt-1.5 block tabular-nums">
                      {formatRelativeTime(item.createdAt, lang, persianDigits)}
                    </span>
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  {unread && (
                    <button
                      type="button"
                      onClick={() => handleMarkRead(item)}
                      aria-label={t('notificationsMarkRead')}
                      title={t('notificationsMarkRead')}
                      className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.05] hover:bg-[#3DD68C]/15 text-[#9B9BB0] hover:text-[#3DD68C] flex items-center justify-center cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDelete(item.id)}
                    aria-label={t('notificationsDelete')}
                    title={t('notificationsDelete')}
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.05] hover:bg-[#FF6B6B]/15 text-[#9B9BB0] hover:text-[#FF6B6B] flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}

          {hasMore && nextCursor && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => loadList({ cursor: nextCursor, append: true })}
              className="min-h-[44px] rounded-xl bg-[#181822] hover:bg-white/10 border border-white/10 text-xs font-bold text-[#F2F2F7] cursor-pointer disabled:opacity-50"
            >
              {loadingMore
                ? lang === 'fa'
                  ? 'در حال بارگذاری…'
                  : 'Loading…'
                : `${t('loadMore')} (${fmt(items.length)})`}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
