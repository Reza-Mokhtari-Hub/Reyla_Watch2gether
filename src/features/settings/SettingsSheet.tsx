import React, { useState, useEffect } from 'react';
import {
  Settings as SettingsIcon,
  Globe,
  Volume2,
  Activity,
  Download,
  Upload,
  Info,
  LogOut,
  Smartphone,
  Trash2,
  Check,
  AlertCircle,
  UserCheck,
  ArrowLeftRight,
  Camera,
  Lock,
  Shield,
  Sparkles,
} from 'lucide-react';
import { useI18n, toPersianDigits, formatRelativeTime } from '../../i18n';
import { useAppStore } from '../../store';
import { socketService } from '../../net/socket';
import { clientClock } from '../../net/clock';
import { rtcService } from '../../net/rtc';
import {
  fetchAdvancedProfiles,
  patchAdvancedProfile,
  uploadProfileAvatar,
  deleteProfileAvatar,
  type MoodPreset,
  type CoupleActivitySummary,
} from '../../net/phase5Api';
import { PWAInstallButton } from '../../pwa/PWAInstallButton';
import {
  createPrivacyPinRecord,
  isValidPinFormat,
  loadPrivacyPinRecord,
  savePrivacyPinRecord,
} from '../privacy/pinCrypto';

const PROFILE_EMOJIS = ['🎬', '🌸', '🌙', '☕', '🎧', '❤️', '🦁', '🦋'];
const PROFILE_COLORS = ['#FF5C7A', '#38BDF8', '#A78BFA', '#3DD68C', '#F5B84B', '#FB923C'];

export const SettingsSheet: React.FC = () => {
  const { t, lang, setLang, calendar, setCalendar, persianDigits, setPersianDigits } = useI18n();
  const {
    myProfile,
    setMyProfile,
    setProfiles,
    settings,
    setSettings,
    setScreen,
    setAuthenticated,
    showRtcDebugPanel,
    setShowRtcDebugPanel,
    setPrivacyLocked,
  } = useAppStore();

  const [activeTab, setActiveTab] = useState<'general' | 'audio' | 'devices' | 'network' | 'backup' | 'about'>('general');
  const [sessionsList, setSessionsList] = useState<any[]>([]);

  // My Profile quick-edit & Phase 5 extended metadata state
  const [profileName, setProfileName] = useState(myProfile?.name || '');
  const [profileEmoji, setProfileEmoji] = useState(myProfile?.emoji || '🎬');
  const [profileColor, setProfileColor] = useState(myProfile?.color || '#FF5C7A');
  const [profileBio, setProfileBio] = useState('');
  const [moodKey, setMoodKey] = useState('');
  const [moodText, setMoodText] = useState('');
  const [readyToWatch, setReadyToWatch] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [favoriteTheme, setFavoriteTheme] = useState('obsidian-rose');
  const [avatarUrl, setAvatarUrl] = useState<string | null>((myProfile as any)?.avatarUrl || null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [moodPresets, setMoodPresets] = useState<MoodPreset[]>([]);
  const [activitySummary, setActivitySummary] = useState<CoupleActivitySummary | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);

  // Client-side UI Privacy Lock PIN setup state
  const [pinRecord, setPinRecord] = useState(() => loadPrivacyPinRecord());
  const [newPin, setNewPin] = useState('');
  const [inactivityMin, setInactivityMin] = useState<number>(() => loadPrivacyPinRecord()?.inactivityMinutes ?? 5);
  const [pinMsg, setPinMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Together since date input
  const [togetherDate, setTogetherDate] = useState(settings.togetherSince || '');
  const [dateSaved, setDateSaved] = useState(false);

  // Backup status feedback (replaces window.alert)
  const [backupStatus, setBackupStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Connection tester state
  const [testingConnection, setTestingConnection] = useState(false);
  const [testResults, setTestResults] = useState<{
    micOk: boolean;
    wsRtt: number;
    clockOffset: number;
    hasTurn: boolean;
    providers: string[];
    configured: { cloudflareTurn: boolean; meteredTurn: boolean; staticTurn: boolean };
    serverErrors: string[];
    iceErrors: string[];
    gatheredTypes: { host: number; srflx: number; relay: number };
    transports: { udp: boolean; tcp: boolean; tls443: boolean };
    iceType: string;
    advice: string;
  } | null>(null);

  useEffect(() => {
    setTogetherDate(settings.togetherSince || '');
  }, [settings.togetherSince]);

  useEffect(() => {
    if (myProfile) {
      setProfileName(myProfile.name);
      setProfileEmoji(myProfile.emoji || '🎬');
      setProfileColor(myProfile.color || '#FF5C7A');
      setAvatarUrl((myProfile as any).avatarUrl || null);
    }
  }, [myProfile]);

  useEffect(() => {
    if (activeTab !== 'general') return;
    fetchAdvancedProfiles()
      .then((res) => {
        setMoodPresets(res.moodPresets || []);
        setActivitySummary(res.activity || null);
        if (res.profiles) {
          setProfiles(res.profiles as any);
          const me = res.profiles.find((p) => p.id === myProfile?.id);
          if (me) {
            setProfileBio(me.bio || '');
            setMoodKey(me.moodKey || '');
            setMoodText(me.moodText || '');
            setReadyToWatch(Boolean(me.readyToWatch));
            setStatusText(me.statusText || '');
            setFavoriteTheme(me.favoriteTheme || 'obsidian-rose');
            setAvatarUrl(me.avatarUrl || null);
          }
        }
      })
      .catch(() => {});
  }, [activeTab, myProfile?.id, setProfiles]);

  // Fetch active sessions
  useEffect(() => {
    if (activeTab !== 'devices') return;
    socketService
      .request({ t: 'session.list' })
      .then((data) => {
        if (Array.isArray(data)) setSessionsList(data);
      })
      .catch(() => {});
  }, [activeTab]);

  const handleUpdateSettings = (partial: any) => {
    const updated = { ...settings, ...partial };
    setSettings(updated);
    socketService.send({ t: 'settings.update', settings: partial });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!myProfile || !profileName.trim()) return;
    const cleanName = profileName.trim().slice(0, 24);
    socketService.send({
      t: 'profile.update',
      name: cleanName,
      emoji: profileEmoji,
      color: profileColor,
    });
    setMyProfile({
      ...myProfile,
      name: cleanName,
      emoji: profileEmoji,
      color: profileColor,
      ...(avatarUrl ? { avatarUrl } : {}),
    } as any);
    try {
      const updated = await patchAdvancedProfile({
        name: cleanName,
        emoji: profileEmoji,
        color: profileColor,
        bio: profileBio.trim() || null,
        moodKey: moodKey || null,
        moodText: moodText.trim() || null,
        readyToWatch,
        statusText: statusText.trim() || null,
        favoriteTheme: favoriteTheme || null,
      });
      if (updated?.profile) setMyProfile(updated.profile as any);
      if (updated?.profiles) setProfiles(updated.profiles as any);
    } catch {}
    setProfileSaved(true);
    setTimeout(() => setProfileSaved(false), 2200);
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      const res = await uploadProfileAvatar(file);
      setAvatarUrl(res.avatarUrl);
      if (res.profiles) {
        setProfiles(res.profiles as any);
        const me = res.profiles.find((p) => p.id === myProfile?.id);
        if (me) setMyProfile(me as any);
      }
    } catch (err: any) {
      setAvatarError(
        err?.message ||
          (lang === 'fa'
            ? 'آپلود ناموفق بود؛ فقط فرمت‌های JPEG / PNG / WebP تا ۱.۵ مگابایت مجاز است.'
            : 'Upload failed; only JPEG, PNG, or WebP images up to 1.5 MiB are allowed.')
      );
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleDeleteAvatar = async () => {
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      const res = await deleteProfileAvatar();
      setAvatarUrl(null);
      if (res.profiles) {
        setProfiles(res.profiles as any);
        const me = res.profiles.find((p) => p.id === myProfile?.id);
        if (me) setMyProfile(me as any);
      }
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleSavePrivacyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinMsg(null);
    if (!isValidPinFormat(newPin)) {
      setPinMsg({
        type: 'err',
        text: lang === 'fa' ? 'پین باید بین ۴ تا ۸ رقم عددی باشد.' : 'PIN must be 4 to 8 digits.',
      });
      return;
    }
    const rec = await createPrivacyPinRecord(newPin, inactivityMin);
    savePrivacyPinRecord(rec);
    setPinRecord(rec);
    setNewPin('');
    setPinMsg({
      type: 'ok',
      text: lang === 'fa' ? 'پین حریم خصوصی ذخیره شد ✓' : 'Privacy PIN saved ✓',
    });
  };

  const handleUpdateInactivity = (mins: number) => {
    setInactivityMin(mins);
    if (pinRecord) {
      const next = { ...pinRecord, inactivityMinutes: mins, updatedAt: Date.now() };
      savePrivacyPinRecord(next);
      setPinRecord(next);
    }
  };

  const handleDisablePrivacyPin = () => {
    savePrivacyPinRecord(null);
    setPinRecord(null);
    setPrivacyLocked(false);
    setPinMsg({
      type: 'ok',
      text: lang === 'fa' ? 'قفل حریم خصوصی غیرفعال شد.' : 'Privacy lock disabled.',
    });
  };

  const handleSwitchProfile = () => {
    rtcService.destroy();
    socketService.close();
    setMyProfile(null);
    setScreen('profiles');
  };

  const handleSaveTogetherDate = () => {
    handleUpdateSettings({ togetherSince: togetherDate || null });
    setDateSaved(true);
    setTimeout(() => setDateSaved(false), 2200);
  };

  const handleRevokeSession = async (sidHash: string) => {
    try {
      await socketService.request({ t: 'session.revoke', sidHash });
      setSessionsList((prev) => prev.filter((s) => s.sidHash !== sidHash));
    } catch {}
  };

  const handleSignOut = async () => {
    rtcService.destroy();
    try {
      await fetch('/api/logout', { method: 'POST' });
    } catch {}
    socketService.close();
    setAuthenticated(false);
    setScreen('gate');
  };

  const handleSignOutEverywhere = () => {
    socketService.send({ t: 'session.revokeAll' });
    handleSignOut();
  };

  const handleExportBackup = () => {
    window.location.href = '/api/export';
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBackupStatus(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const resp = await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });

      if (resp.ok) {
        setBackupStatus({
          type: 'success',
          text: 'اطلاعات با موفقیت بازیابی شد. صفحه تا چند لحظه دیگر بروزرسانی می‌شود…',
        });
        setTimeout(() => window.location.reload(), 1200);
      } else {
        const errData = (await resp.json().catch(() => null)) as { message?: string } | null;
        setBackupStatus({
          type: 'error',
          text: errData?.message || 'خطا در بازیابی فایل پشتیبان؛ ساختار فایل معتبر نیست.',
        });
      }
    } catch {
      setBackupStatus({
        type: 'error',
        text: 'فایل انتخاب‌شده JSON معتبر نیست.',
      });
    }
  };

  // Run real ICE / STUN / TURN + Mic + WebSocket diagnostics
  const runDiagnostics = async () => {
    setTestingConnection(true);

    let micOk = false;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      micOk = true;
      s.getTracks().forEach((tr) => tr.stop());
    } catch {}

    const { iceServers, hasTurn } = await rtcService.refreshIceServers(true);
    const iceMeta = rtcService.getIceMetadata();

    const gatheredTypes = { host: 0, srflx: 0, relay: 0 };
    const iceErrors: string[] = [];
    try {
      const probePc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 2 });
      probePc.createDataChannel('probe');
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => resolve(), 7000);
        probePc.onicecandidate = (e) => {
          if (!e.candidate) {
            clearTimeout(timeout);
            resolve();
            return;
          }
          const c = e.candidate.candidate || '';
          if (c.includes('typ host')) gatheredTypes.host++;
          else if (c.includes('typ srflx')) gatheredTypes.srflx++;
          else if (c.includes('typ relay')) gatheredTypes.relay++;
        };
        probePc.onicecandidateerror = (ev: any) => {
          if (ev?.errorCode && ev.errorCode !== 701) {
            const msg = `ICE ${ev.errorCode} (${ev.url || ''}): ${ev.errorText || ''}`;
            if (!iceErrors.includes(msg)) iceErrors.push(msg);
          }
        };
        probePc
          .createOffer()
          .then((o) => probePc.setLocalDescription(o))
          .catch(() => {
            clearTimeout(timeout);
            resolve();
          });
      });
      probePc.close();
    } catch {}

    const wsRtt = clientClock.getMinRtt();
    const clockOffset = clientClock.getOffset();

    let iceType = 'نامشخص';
    let advice = '';
    const serverErrors = iceMeta.errors || [];
    const configured = iceMeta.configured || { cloudflareTurn: false, meteredTurn: false, staticTurn: false };
    const anyConfigured = configured.cloudflareTurn || configured.meteredTurn || configured.staticTurn;

    if (gatheredTypes.relay > 0) {
      iceType = rtcService.getForceRelay()
        ? 'مسیر اختصاصی Cloudflare TURN Relay فعال ✓ (Relay-Only)'
        : 'STUN + TURN Relay فعال ✓';
      advice =
        'سرور رله Cloudflare TURN با موفقیت کاندید relay داد! تمام ترافیک صدا، وبکم و اشتراک صفحه از مسیر امن TURN عبور می‌کند.';
    } else if (serverErrors.length > 0) {
      iceType = 'خطا در دریافت اعتبار TURN از کلودفلر ✕';
      advice = 'کلیدهای TURN در کلودفلر ثبت شده‌اند اما درخواست ساخت توکن خطا خورد (متن خطای دقیق در کادر زیر آمده است).';
    } else if (!anyConfigured) {
      iceType = 'تنظیمات TURN در سرور کلودفلر یافت نشد ✕';
      advice =
        'سرور Worker متغیرهای TURN را نمی‌بیند. متغیرهای TURN_KEY_ID (یا CF_TURN_KEY_ID) و TURN_KEY_API_TOKEN (یا CF_TURN_API_TOKEN) را در بخش Variables and Secrets کلودفلر ثبت کنید.';
    } else if (hasTurn && gatheredTypes.relay === 0) {
      iceType = 'سرور TURN پاسخ نداد (relay: 0) ⚠';
      advice = 'سرور اطلاعات TURN را به مرورگر داد، اما اینترنت فعلی نتوانست با سرور TURN رله بسازد.';
    } else if (gatheredTypes.srflx > 0) {
      iceType = 'فقط STUN (P2P مستقیم — بدون TURN)';
      advice = 'سرور TURN فعال نیست. روی یک وای‌فای کار می‌کند، اما بین دو اپراتور مختلف تماس ممکن است برقرار نشود.';
    } else {
      iceType = 'محدود (فقط شبکه محلی)';
      advice = 'حتی STUN پاسخ نداد. اتصال اینترنت یا محدودیت شبکه/VPN خود را بررسی کنید.';
    }

    setTestResults({
      micOk,
      wsRtt,
      clockOffset,
      hasTurn,
      providers: iceMeta.providers || ['stun'],
      configured,
      serverErrors,
      iceErrors,
      gatheredTypes,
      transports: iceMeta.transports,
      iceType,
      advice,
    });
    setTestingConnection(false);
  };

  const duckPct = settings.duckVolumePercent ?? 30;
  const renderNum = (n: number | string) => (lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n));

  return (
    <div className="flex-1 w-full max-w-4xl mx-auto px-4 py-4 sm:p-8 flex flex-col gap-5 sm:gap-6 text-[#F2F2F7]">
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-white/5">
        <h1 className="text-xl sm:text-2xl font-bold text-[#F2F2F7] flex items-center gap-2">
          <SettingsIcon className="w-5 h-5 text-[#FF5C7A]" />
          {t('settingsTitle')}
        </h1>
        <button
          onClick={handleSignOut}
          className="min-h-[44px] text-xs px-3.5 py-2 rounded-xl bg-white/5 hover:bg-[#FF6B6B]/20 text-[#FF6B6B] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          {t('signOut')}
        </button>
      </div>

      {/* Settings Navigation Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
        {[
          { id: 'general', label: 'عمومی و پروفایل', icon: Globe },
          { id: 'audio', label: 'صدا و سینک', icon: Volume2 },
          { id: 'devices', label: 'دستگاه‌های متصل', icon: Smartphone },
          { id: 'network', label: 'تست شبکه', icon: Activity },
          { id: 'backup', label: 'پشتیبان‌گیری', icon: Download },
          { id: 'about', label: 'درباره و سقف مصرف', icon: Info },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold shrink-0 flex items-center gap-2 transition-all cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-[#FF5C7A] text-white shadow-md shadow-[#FF5C7A]/20'
                  : 'bg-[#13131A] border border-white/5 text-[#9B9BB0] hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* --------------------------------------------------------- */}
      {/* TAB 1: GENERAL & MY PROFILE */}
      {/* --------------------------------------------------------- */}
      {activeTab === 'general' && (
        <div className="flex flex-col gap-4">
          {/* My Profile Editor Card */}
          {myProfile && (
            <form
              onSubmit={handleSaveProfile}
              className="p-4 sm:p-5 rounded-2xl bg-[#13131A] border border-white/10 flex flex-col gap-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className="w-14 h-14 rounded-2xl overflow-hidden flex items-center justify-center text-2xl border border-white/10 shrink-0"
                    style={{ backgroundColor: `${profileColor}22`, borderColor: `${profileColor}66` }}
                  >
                    {avatarUrl ? (
                      <img src={avatarUrl} alt={profileName} loading="lazy" className="w-full h-full object-cover" />
                    ) : (
                      profileEmoji
                    )}
                  </div>
                  <div>
                    <span className="text-xs font-bold text-[#F2F2F7] flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5 text-[#3DD68C]" />
                      پروفایل من
                    </span>
                    <span className="text-[11px] text-[#9B9BB0] block">
                      آواتار، بیوگرافی، حال‌وهوا و آمادگی تماشا
                    </span>
                    <div className="flex items-center gap-2 mt-1.5">
                      <label className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/10 text-[11px] font-semibold text-white flex items-center gap-1 cursor-pointer">
                        <Camera className="w-3 h-3 text-[#38BDF8]" />
                        <span>{avatarBusy ? 'در حال آپلود…' : 'آپلود عکس'}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={handleAvatarUpload}
                          className="hidden"
                          disabled={avatarBusy}
                        />
                      </label>
                      {avatarUrl && (
                        <button
                          type="button"
                          onClick={handleDeleteAvatar}
                          disabled={avatarBusy}
                          className="px-2 py-1 rounded-lg bg-[#FF6B6B]/10 hover:bg-[#FF6B6B]/20 text-[11px] text-[#FF6B6B] cursor-pointer"
                        >
                          حذف عکس
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSwitchProfile}
                  className="min-h-[44px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-[#9B9BB0] hover:text-white flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  تغییر پروفایل
                </button>
              </div>

              {avatarError && (
                <div className="px-3 py-2 rounded-xl bg-[#FF6B6B]/10 border border-[#FF6B6B]/30 text-[11px] text-[#FF6B6B]">
                  {avatarError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-[#9B9BB0] mb-1.5 block">نام نمایشی:</label>
                  <input
                    type="text"
                    maxLength={24}
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-white focus:outline-none focus:border-[#FF5C7A]"
                  />
                </div>

                <div>
                  <label className="text-[11px] text-[#9B9BB0] mb-1.5 block">رنگ پروفایل:</label>
                  <div className="flex items-center gap-2 h-11">
                    {PROFILE_COLORS.map((col) => (
                      <button
                        key={col}
                        type="button"
                        onClick={() => setProfileColor(col)}
                        className={`w-8 h-8 rounded-full transition-transform cursor-pointer ${
                          profileColor === col ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: col }}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* Phase 5 Mood Presets & Ready to Watch */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] text-[#9B9BB0]">حال‌وهوای الان من:</label>
                  <label className="flex items-center gap-2 text-xs text-[#3DD68C] font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={readyToWatch}
                      onChange={(e) => setReadyToWatch(e.target.checked)}
                      className="w-4 h-4 accent-[#3DD68C]"
                    />
                    <span>🍿 آماده تماشا هستم</span>
                  </label>
                </div>
                {moodPresets.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {moodPresets.map((mp) => (
                      <button
                        key={mp.key}
                        type="button"
                        onClick={() => {
                          setMoodKey(mp.key);
                          setMoodText(`${mp.emoji} ${lang === 'fa' ? mp.labelFa : mp.labelEn}`);
                        }}
                        className={`px-2.5 py-1.5 rounded-xl text-[11px] border transition-colors cursor-pointer ${
                          moodKey === mp.key
                            ? 'bg-[#FF5C7A]/20 border-[#FF5C7A] text-white font-bold'
                            : 'bg-[#1B1B25] border-white/[0.06] text-[#9B9BB0] hover:text-white'
                        }`}
                      >
                        {mp.emoji} {lang === 'fa' ? mp.labelFa : mp.labelEn}
                      </button>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    maxLength={60}
                    value={moodText}
                    onChange={(e) => setMoodText(e.target.value)}
                    placeholder="حس‌وحال دلخواه (مثلاً: هوس کمدی کردم)"
                    className="w-full h-10 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-white focus:outline-none focus:border-[#FF5C7A]"
                  />
                  <input
                    type="text"
                    maxLength={80}
                    value={statusText}
                    onChange={(e) => setStatusText(e.target.value)}
                    placeholder="وضعیت کوتاه (مثلاً: تا ۹ شب میرسم خونه)"
                    className="w-full h-10 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-white focus:outline-none focus:border-[#FF5C7A]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-[#9B9BB0] mb-1 block">بیوگرافی کوتاه:</label>
                  <input
                    type="text"
                    maxLength={160}
                    value={profileBio}
                    onChange={(e) => setProfileBio(e.target.value)}
                    placeholder="یک جمله ماندگار درباره ما…"
                    className="w-full h-10 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-white focus:outline-none focus:border-[#FF5C7A]"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-[#9B9BB0] mb-1 block">تم موردعلاقه:</label>
                  <select
                    value={favoriteTheme}
                    onChange={(e) => setFavoriteTheme(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-white"
                  >
                    <option value="obsidian-rose">Obsidian Rose (پیش‌فرض)</option>
                    <option value="midnight-sky">Midnight Sky</option>
                    <option value="amber-noir">Amber Noir</option>
                    <option value="emerald-velvet">Emerald Velvet</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {PROFILE_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setProfileEmoji(em)}
                      className={`min-w-[40px] min-h-[40px] rounded-xl text-lg flex items-center justify-center transition-all cursor-pointer ${
                        profileEmoji === em
                          ? 'bg-[#FF5C7A]/20 border border-[#FF5C7A]'
                          : 'bg-[#1B1B25] border border-transparent'
                      }`}
                    >
                      {em}
                    </button>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={!profileName.trim()}
                  className="min-h-[44px] px-4 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-xs font-bold text-white flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer shrink-0"
                >
                  {profileSaved ? (
                    <>
                      <Check className="w-4 h-4" />
                      ذخیره شد
                    </>
                  ) : (
                    'ذخیره پروفایل'
                  )}
                </button>
              </div>

              {activitySummary && (
                <div className="pt-3 border-t border-white/[0.06] grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                  <div className="p-2 rounded-xl bg-[#181822]">
                    <span className="text-sm font-bold text-[#FF5C7A] block tabular-nums">{renderNum(activitySummary.sessionsCount)}</span>
                    <span className="text-[10px] text-[#9B9BB0]">تماشای مشترک</span>
                  </div>
                  <div className="p-2 rounded-xl bg-[#181822]">
                    <span className="text-sm font-bold text-[#38BDF8] block tabular-nums">{renderNum(activitySummary.totalWatchHours)}</span>
                    <span className="text-[10px] text-[#9B9BB0]">ساعت تماشا</span>
                  </div>
                  <div className="p-2 rounded-xl bg-[#181822]">
                    <span className="text-sm font-bold text-[#F5B84B] block tabular-nums">{renderNum(activitySummary.momentsCount)}</span>
                    <span className="text-[10px] text-[#9B9BB0]">لحظه‌های ما</span>
                  </div>
                  <div className="p-2 rounded-xl bg-[#181822]">
                    <span className="text-sm font-bold text-[#3DD68C] block tabular-nums">{renderNum(activitySummary.matchesCount)}</span>
                    <span className="text-[10px] text-[#9B9BB0]">توافق فیلم</span>
                  </div>
                  <div className="p-2 rounded-xl bg-[#181822]">
                    <span className="text-sm font-bold text-[#A78BFA] block tabular-nums">{renderNum(activitySummary.submittedReviewsCount)}</span>
                    <span className="text-[10px] text-[#9B9BB0]">نقد مخفی</span>
                  </div>
                </div>
              )}
            </form>
          )}

          {/* Language selection */}
          <div className="p-4 rounded-2xl bg-[#13131A] border border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span className="text-xs font-bold text-[#F2F2F7] block">زبان برنامه</span>
              <span className="text-[11px] text-[#9B9BB0]">زبان پیش‌فرض فارسی با متون محاوره‌ای و گرم</span>
            </div>
            <div className="flex gap-1 bg-[#1B1B25] p-1 rounded-xl self-start sm:self-auto">
              <button
                onClick={() => setLang('fa')}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold cursor-pointer ${
                  lang === 'fa' ? 'bg-[#FF5C7A] text-white' : 'text-[#9B9BB0]'
                }`}
              >
                فارسی
              </button>
              <button
                onClick={() => setLang('en')}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold cursor-pointer ${
                  lang === 'en' ? 'bg-[#FF5C7A] text-white' : 'text-[#9B9BB0]'
                }`}
              >
                English
              </button>
            </div>
          </div>

          {/* Calendar selection */}
          <div className="p-4 rounded-2xl bg-[#13131A] border border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span className="text-xs font-bold text-[#F2F2F7] block">نوع تقویم</span>
              <span className="text-[11px] text-[#9B9BB0]">نمایش تاریخ‌ها بر اساس تقویم شمسی جلالی یا میلادی</span>
            </div>
            <div className="flex gap-1 bg-[#1B1B25] p-1 rounded-xl self-start sm:self-auto">
              <button
                onClick={() => setCalendar('jalali')}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold cursor-pointer ${
                  calendar === 'jalali' ? 'bg-[#FF5C7A] text-white' : 'text-[#9B9BB0]'
                }`}
              >
                جلالی (شمسی)
              </button>
              <button
                onClick={() => setCalendar('gregorian')}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold cursor-pointer ${
                  calendar === 'gregorian' ? 'bg-[#FF5C7A] text-white' : 'text-[#9B9BB0]'
                }`}
              >
                میلادی
              </button>
            </div>
          </div>

          {/* Persian digits toggle */}
          <label className="p-4 rounded-2xl bg-[#13131A] border border-white/5 flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <span className="text-xs font-bold text-[#F2F2F7] block">{t('persianDigits')}</span>
              <span className="text-[11px] text-[#9B9BB0]">اعداد متن‌ها به صورت فارسی (۱۲۳) نمایش داده شوند</span>
            </div>
            <input
              type="checkbox"
              checked={persianDigits}
              onChange={(e) => setPersianDigits(e.target.checked)}
              className="w-5 h-5 accent-[#FF5C7A] cursor-pointer shrink-0"
            />
          </label>

          {/* Together since date */}
          <div className="p-4 rounded-2xl bg-[#13131A] border border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span className="text-xs font-bold text-[#F2F2F7] block">تاریخ شروع با هم بودن</span>
              <span className="text-[11px] text-[#9B9BB0]">نمایش تعداد روزهای با هم بودن روی صفحه اصلی</span>
            </div>
            <div className="flex gap-2">
              <input
                type="date"
                value={togetherDate}
                onChange={(e) => setTogetherDate(e.target.value)}
                className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-white flex-1 sm:flex-initial"
              />
              <button
                onClick={handleSaveTogetherDate}
                className="min-h-[44px] px-4 rounded-xl bg-[#FF5C7A] text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
              >
                {dateSaved ? (
                  <>
                    <Check className="w-4 h-4" />
                    ثبت شد
                  </>
                ) : (
                  'ذخیره'
                )}
              </button>
            </div>
          </div>

          {/* Client-Side UI Privacy Lock PIN Card */}
          <div className="p-4 sm:p-5 rounded-2xl bg-[#13131A] border border-white/10 flex flex-col gap-3.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-xs font-bold text-[#F2F2F7] flex items-center gap-2">
                  <Lock className="w-4 h-4 text-[#FF5C7A]" />
                  <span>قفل حریم خصوصی صفحه (روی این مرورگر)</span>
                </h3>
                <p className="text-[11px] text-[#9B9BB0] mt-1 leading-relaxed">
                  برای محافظت ظاهری از پیام‌ها و عناوین روی دستگاه اشتراکی؛ پین با الگوریتم PBKDF2-SHA256 روی مرورگر ذخیره می‌شود و جایگزین احراز هویت سرور نیست.
                </p>
              </div>
              {pinRecord && (
                <button
                  type="button"
                  onClick={() => setPrivacyLocked(true)}
                  className="min-h-[40px] px-3 rounded-xl bg-[#FF5C7A]/15 hover:bg-[#FF5C7A]/25 border border-[#FF5C7A]/35 text-[#FF5C7A] text-xs font-bold shrink-0 cursor-pointer"
                >
                  قفل فوری صفحه
                </button>
              )}
            </div>

            <form onSubmit={handleSavePrivacyPin} className="flex flex-col sm:flex-row gap-2">
              <input
                type="password"
                inputMode="numeric"
                pattern="\d*"
                maxLength={8}
                dir="ltr"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder={pinRecord ? 'تغییر پین (۴ تا ۸ رقم)…' : 'تنظیم پین ۴ تا ۸ رقمی…'}
                className="flex-1 h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-white focus:outline-none focus:border-[#FF5C7A]"
              />
              <select
                value={inactivityMin}
                onChange={(e) => handleUpdateInactivity(Number(e.target.value))}
                className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs text-white"
              >
                <option value={0}>فقط قفل دستی</option>
                <option value={1}>قفل خودکار: ۱ دقیقه</option>
                <option value={5}>قفل خودکار: ۵ دقیقه</option>
                <option value={15}>قفل خودکار: ۱۵ دقیقه</option>
              </select>
              <button
                type="submit"
                disabled={newPin.length < 4}
                className="min-h-[44px] px-4 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-xs font-bold text-white disabled:opacity-40 cursor-pointer"
              >
                {pinRecord ? 'تغییر پین' : 'فعال‌سازی قفل'}
              </button>
              {pinRecord && (
                <button
                  type="button"
                  onClick={handleDisablePrivacyPin}
                  className="min-h-[44px] px-3 rounded-xl bg-white/5 hover:bg-[#FF6B6B]/15 text-xs text-[#9B9BB0] hover:text-[#FF6B6B] cursor-pointer"
                >
                  حذف پین
                </button>
              )}
            </form>

            {pinMsg && (
              <p className={`text-[11px] font-medium ${pinMsg.type === 'ok' ? 'text-[#3DD68C]' : 'text-[#FF6B6B]'}`}>
                {pinMsg.text}
              </p>
            )}
          </div>

          {/* PWA Install Card */}
          <div className="p-4 sm:p-5 rounded-2xl bg-[#13131A] border border-white/10 flex flex-col gap-3">
            <div>
              <h3 className="text-xs font-bold text-[#F2F2F7] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#38BDF8]" />
                <span>نصب اپلیکیشن (PWA)</span>
              </h3>
              <p className="text-[11px] text-[#9B9BB0] mt-1">
                ریلا را با آیکون اختصاصی روی موبایل یا دسکتاپ نصب کنید تا سریع‌تر و با پوش نوتیفیکیشن باز شود.
              </p>
            </div>
            <PWAInstallButton />
          </div>
        </div>
      )}

      {/* --------------------------------------------------------- */}
      {/* TAB 2: AUDIO & SYNC */}
      {/* --------------------------------------------------------- */}
      {activeTab === 'audio' && (
        <div className="flex flex-col gap-3">
          {/* Auto ducking + volume slider */}
          <div className="p-4 rounded-2xl bg-[#13131A] border border-white/5 flex flex-col gap-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <span className="text-xs font-bold text-[#F2F2F7] block">کاهش خودکار صدای فیلم (Auto-ducking)</span>
                <span className="text-[11px] text-[#9B9BB0]">{t('autoDuckDesc')}</span>
              </div>
              <input
                type="checkbox"
                checked={settings.autoDuckMovie}
                onChange={(e) => handleUpdateSettings({ autoDuckMovie: e.target.checked })}
                className="w-5 h-5 accent-[#FF5C7A] cursor-pointer shrink-0"
              />
            </label>

            {settings.autoDuckMovie && (
              <div className="pt-2 border-t border-white/5 flex items-center justify-between gap-4">
                <span className="text-[11px] text-[#9B9BB0]">میزان صدای فیلم هنگام صحبت:</span>
                <div className="flex items-center gap-3 flex-1 max-w-[220px]">
                  <input
                    type="range"
                    min={10}
                    max={75}
                    step={5}
                    value={duckPct}
                    onChange={(e) => handleUpdateSettings({ duckVolumePercent: Number(e.target.value) })}
                    className="flex-1 accent-[#FF5C7A] cursor-pointer"
                  />
                  <span className="text-xs font-bold text-[#F2F2F7] tabular-nums w-10 text-end">
                    {renderNum(duckPct)}٪
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Pause on partner drop */}
          <label className="p-4 rounded-2xl bg-[#13131A] border border-white/5 flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <span className="text-xs font-bold text-[#F2F2F7] block">توقف خودکار هنگام قطعی اینترنت یار</span>
              <span className="text-[11px] text-[#9B9BB0]">{t('pauseOnDropDesc')}</span>
            </div>
            <input
              type="checkbox"
              checked={settings.pauseOnPartnerDrop}
              onChange={(e) => handleUpdateSettings({ pauseOnPartnerDrop: e.target.checked })}
              className="w-5 h-5 accent-[#FF5C7A] cursor-pointer shrink-0"
            />
          </label>

          {/* Wait for partner buffering */}
          <label className="p-4 rounded-2xl bg-[#13131A] border border-white/5 flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <span className="text-xs font-bold text-[#F2F2F7] block">صبر خودکار هنگام بافر ویدیو</span>
              <span className="text-[11px] text-[#9B9BB0]">{t('waitForPartnerDesc')}</span>
            </div>
            <input
              type="checkbox"
              checked={settings.waitForPartner}
              onChange={(e) => handleUpdateSettings({ waitForPartner: e.target.checked })}
              className="w-5 h-5 accent-[#FF5C7A] cursor-pointer shrink-0"
            />
          </label>

          {/* Countdown before start */}
          <label className="p-4 rounded-2xl bg-[#13131A] border border-white/5 flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <span className="text-xs font-bold text-[#F2F2F7] block">شمارش معکوس ۳-۲-۱ شروع هماهنگ</span>
              <span className="text-[11px] text-[#9B9BB0]">{t('countdownDesc')}</span>
            </div>
            <input
              type="checkbox"
              checked={settings.countdownOnStart}
              onChange={(e) => handleUpdateSettings({ countdownOnStart: e.target.checked })}
              className="w-5 h-5 accent-[#FF5C7A] cursor-pointer shrink-0"
            />
          </label>
        </div>
      )}

      {/* --------------------------------------------------------- */}
      {/* TAB 3: DEVICES */}
      {/* --------------------------------------------------------- */}
      {activeTab === 'devices' && (
        <div className="flex flex-col gap-3">
          <div className="flex justify-between items-center mb-1">
            <span className="text-xs text-[#9B9BB0]">لیست دستگاه‌های متصل به فضای ریلا:</span>
            <button
              onClick={handleSignOutEverywhere}
              className="min-h-[44px] px-2 text-xs text-[#FF6B6B] hover:underline cursor-pointer"
            >
              {t('signOutEverywhere')}
            </button>
          </div>

          {sessionsList.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#13131A] border border-white/5 text-center text-xs text-[#9B9BB0]">
              نشست فعال دیگری ثبت نشده است.
            </div>
          ) : (
            sessionsList.map((s) => (
              <div
                key={s.sidHash}
                className="p-3.5 rounded-2xl bg-[#13131A] border border-white/5 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Smartphone className="w-5 h-5 text-[#9B9BB0] shrink-0" />
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-[#F2F2F7] block truncate">{s.label || 'مرورگر'}</span>
                    <span className="text-[11px] text-[#9B9BB0]">
                      پروفایل {s.profileId === 1 ? '۱' : s.profileId === 2 ? '۲' : 'انتخاب نشده'}
                      {s.lastSeen ? ` • ${formatRelativeTime(s.lastSeen, lang, persianDigits)}` : ''}
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => handleRevokeSession(s.sidHash)}
                  className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[#9B9BB0] hover:text-[#FF6B6B] hover:bg-[#FF6B6B]/10 cursor-pointer shrink-0"
                  title="لغو نشست"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {/* --------------------------------------------------------- */}
      {/* TAB 4: NETWORK TEST */}
      {/* --------------------------------------------------------- */}
      {activeTab === 'network' && (
        <div className="flex flex-col gap-4">
          <p className="text-xs text-[#9B9BB0] leading-relaxed">
            بررسی واقعی دسترسی به میکروفون، پینگ وب‌سوکت با سرور کلودفلر، و آزمایش زنده جمع‌آوری کاندیدهای STUN و TURN برای تماس صوتی و تصویری بین اپراتورهای مختلف.
          </p>

          <button
            onClick={runDiagnostics}
            disabled={testingConnection}
            className="w-full min-h-[44px] py-3 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
          >
            <Activity className="w-4 h-4" />
            {testingConnection ? 'در حال آزمایش STUN / TURN…' : 'شروع تست واقعی شبکه و WebRTC'}
          </button>

          {testResults && (
            <div className="p-4 rounded-2xl bg-[#13131A] border border-white/10 flex flex-col gap-2.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-[#9B9BB0]">دسترسی به میکروفون:</span>
                <span className={testResults.micOk ? 'text-[#3DD68C] font-bold' : 'text-[#FF6B6B] font-bold'}>
                  {testResults.micOk ? 'تایید شد ✓' : 'دسترسی داده نشد ✕'}
                </span>
              </div>

              <div className="flex justify-between gap-2">
                <span className="text-[#9B9BB0]">پینگ وب‌سوکت (RTT):</span>
                <span className="font-timecode text-white font-bold tabular-nums">{testResults.wsRtt} ms</span>
              </div>

              <div className="flex justify-between gap-2">
                <span className="text-[#9B9BB0]">اختلاف ساعت با سرور:</span>
                <span className="font-timecode text-white font-bold tabular-nums">{testResults.clockOffset} ms</span>
              </div>

              <div className="flex justify-between gap-2">
                <span className="text-[#9B9BB0]">وضعیت مسیر WebRTC:</span>
                <span className={testResults.gatheredTypes.relay > 0 ? 'text-[#3DD68C] font-bold' : 'text-[#F5B84B] font-bold'}>
                  {testResults.iceType}
                </span>
              </div>

              <div className="flex justify-between gap-2">
                <span className="text-[#9B9BB0]">کاندیدهای کشف‌شده:</span>
                <span className="font-mono text-[11px] text-white tabular-nums" dir="ltr">
                  host:{testResults.gatheredTypes.host} • srflx:{testResults.gatheredTypes.srflx} • relay:{testResults.gatheredTypes.relay}
                </span>
              </div>

              <div className="flex justify-between gap-2">
                <span className="text-[#9B9BB0]">کلیدهای TURN در کلودفلر:</span>
                <span className="font-mono text-[11px] text-white" dir="ltr">
                  CF:{testResults.configured.cloudflareTurn ? '✓' : '✕'} | Metered:{testResults.configured.meteredTurn ? '✓' : '✕'} | Static:{testResults.configured.staticTurn ? '✓' : '✕'}
                </span>
              </div>

              <div className="flex justify-between gap-2">
                <span className="text-[#9B9BB0]">پروتکل‌های TURN سرور:</span>
                <span className="font-mono text-[11px] text-[#9B9BB0]" dir="ltr">
                  UDP:{testResults.transports.udp ? '✓' : '✕'} | TCP:{testResults.transports.tcp ? '✓' : '✕'} | TLS443:{testResults.transports.tls443 ? '✓' : '✕'}
                </span>
              </div>

              {testResults.serverErrors.length > 0 && (
                <div className="p-2.5 rounded-xl bg-[#FF6B6B]/15 border border-[#FF6B6B]/30 text-[11px] text-[#FF6B6B] font-mono break-words" dir="ltr">
                  {testResults.serverErrors.join('\n')}
                </div>
              )}

              {testResults.iceErrors.length > 0 && (
                <div className="p-2.5 rounded-xl bg-[#F5B84B]/15 border border-[#F5B84B]/30 text-[11px] text-[#F5B84B] font-mono break-words" dir="ltr">
                  {testResults.iceErrors.slice(0, 3).join('\n')}
                </div>
              )}

              <div className="mt-2 p-3 rounded-xl bg-white/5 text-[11px] text-[#F2F2F7] leading-relaxed">
                {testResults.advice}
              </div>
            </div>
          )}

          {/* Force TURN Relay Mode for Cross-Carrier Stability */}
          <label className="p-4 rounded-2xl bg-[#13131A] border border-white/5 flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <span className="text-xs font-bold text-[#F2F2F7] block">مسیر بهینه بین اپراتورها (Relay Only روی TURN)</span>
              <span className="text-[11px] text-[#9B9BB0]">
                عبور مستقیم صدا و تصویر از سرور Cloudflare TURN برای پایداری حداکثری بین اینترنت‌های مختلف (مثل سامانتل و همراه اول)
              </span>
            </div>
            <input
              type="checkbox"
              checked={settings.forceTurnRelay ?? true}
              onChange={(e) => {
                const enabled = e.target.checked;
                handleUpdateSettings({ forceTurnRelay: enabled });
                void rtcService.setForceRelay(enabled);
              }}
              className="w-5 h-5 accent-[#3DD68C] cursor-pointer shrink-0"
            />
          </label>

          {/* Opt-in WebRTC Debug Panel Switch */}
          <label className="p-4 rounded-2xl bg-[#13131A] border border-white/5 flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <span className="text-xs font-bold text-[#F2F2F7] block">پنل دیباگ زنده WebRTC در اتاق پخش</span>
              <span className="text-[11px] text-[#9B9BB0]">
                نمایش وضعیت دقیق ICE، نوع کاندید، تست اجباری TURN Relay و دکمه راه‌اندازی مجدد تماس
              </span>
            </div>
            <input
              type="checkbox"
              checked={showRtcDebugPanel}
              onChange={(e) => setShowRtcDebugPanel(e.target.checked)}
              className="w-5 h-5 accent-[#FF5C7A] cursor-pointer shrink-0"
            />
          </label>
        </div>
      )}

      {/* --------------------------------------------------------- */}
      {/* TAB 5: BACKUP */}
      {/* --------------------------------------------------------- */}
      {activeTab === 'backup' && (
        <div className="flex flex-col gap-4 text-xs">
          <p className="text-[#9B9BB0] leading-relaxed">
            تمام لیست‌های پخش، تاریخچه فیلم‌ها، امتیازها و برنامه‌های دو نفره شما در پایگاه‌داده SQLite کلودفلر ذخیره می‌شود. می‌توانید در هر زمان نسخه پشتیبان فایل JSON دریافت کنید یا آن را بازیابی کنید.
          </p>

          {backupStatus && (
            <div
              className={`p-3 rounded-xl border flex items-center gap-2 text-xs ${
                backupStatus.type === 'success'
                  ? 'bg-[#3DD68C]/10 border-[#3DD68C]/30 text-[#3DD68C]'
                  : 'bg-[#FF6B6B]/10 border-[#FF6B6B]/30 text-[#FF6B6B]'
              }`}
            >
              {backupStatus.type === 'success' ? (
                <Check className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{backupStatus.text}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              onClick={handleExportBackup}
              className="min-h-[110px] p-4 rounded-2xl bg-[#13131A] border border-white/5 hover:border-[#FF5C7A]/30 text-white flex flex-col items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-6 h-6 text-[#FF5C7A]" />
              <span className="font-bold">{t('backupExport')}</span>
              <span className="text-[11px] text-[#9B9BB0]">دانلود فایل reyla-backup.json</span>
            </button>

            <label className="min-h-[110px] p-4 rounded-2xl bg-[#13131A] border border-white/5 hover:border-[#3DD68C]/30 text-white flex flex-col items-center justify-center gap-2 cursor-pointer">
              <Upload className="w-6 h-6 text-[#3DD68C]" />
              <span className="font-bold">{t('backupImport')}</span>
              <span className="text-[11px] text-[#9B9BB0]">انتخاب فایل JSON پشتیبان</span>
              <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
            </label>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------- */}
      {/* TAB 6: ABOUT & LIMITS */}
      {/* --------------------------------------------------------- */}
      {activeTab === 'about' && (
        <div className="flex flex-col gap-3 text-xs text-[#9B9BB0] leading-relaxed">
          <div className="p-4 rounded-2xl bg-[#13131A] border border-white/5 flex flex-col gap-2">
            <h3 className="font-bold text-[#F2F2F7] text-sm">ReyLa («ریلا») چیست؟</h3>
            <p>
              فضای اختصاصی تماشای فیلم که دقیقاً و منحصراً متعلق به شما دو نفر است. هیچ اتاق عمومی، لینک دعوت، یا تبلیغات و ترکری وجود ندارد. این پروژه ۱۰۰٪ روی پلن رایگان کلودفلر (Workers + Durable Object SQLite) بدون هیچ هزینه جانبی اجرا می‌شود.
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-[#13131A] border border-white/5 flex flex-col gap-2">
            <h3 className="font-bold text-[#F2F2F7] text-sm">سقف پلن رایگان کلودفلر (Free Budget)</h3>
            <ul className="list-disc ps-5 space-y-1">
              <li>۱۰۰،۰۰۰ درخواست در روز برای ورکر و دوریبل آبجکت (هر پیام وب‌سوکت معادل ۱/۲۰ درخواست محاسبه می‌شود).</li>
              <li>۵ میلیون سطر خواندن روزانه و ۱۰۰،۰۰۰ سطر نوشتن در SQLite.</li>
              <li>ارتباط صوتی و تصویری مستقیماً (یا در صورت نیاز از طریق TURN رله) بین دو مرورگر شما منتقل می‌شود و هیچ ترافیکی روی ورکر مصرف نمی‌کند.</li>
            </ul>
          </div>

          {/* Required TMDB API Attribution */}
          <div className="p-4 rounded-2xl bg-[#13131A] border border-white/10 flex flex-col gap-2.5">
            <div className="flex items-center gap-2.5">
              <svg width="72" height="18" viewBox="0 0 185 24" aria-label="TMDB Logo" className="shrink-0">
                <defs>
                  <linearGradient id="tmdbGradAbout" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#90CEA1" />
                    <stop offset="100%" stopColor="#01B4E4" />
                  </linearGradient>
                </defs>
                <rect x="0" y="2" width="185" height="20" rx="10" fill="url(#tmdbGradAbout)" fillOpacity="0.18" />
                <text x="12" y="16" fill="#01B4E4" fontSize="13" fontWeight="800" fontFamily="sans-serif">
                  TMDB
                </text>
                <rect x="64" y="7" width="108" height="10" rx="5" fill="url(#tmdbGradAbout)" />
              </svg>
              <span className="text-xs font-bold text-[#F2F2F7]">TMDB API Attribution</span>
            </div>
            <p className="text-xs text-[#9B9BB0]">
              This product uses the TMDB API but is not endorsed or certified by TMDB.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
