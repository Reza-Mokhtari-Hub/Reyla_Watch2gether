import React, { useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Film,
  HelpCircle,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatYMDKey,
  getZonedYMD,
  GREGORIAN_MONTH_NAMES_EN,
  GREGORIAN_MONTH_NAMES_FA,
  gregorianMonthLength,
  JALALI_MONTH_NAMES_EN,
  JALALI_MONTH_NAMES_FA,
  jalaliMonthLength,
  zonedCalendarToUtcMs,
} from '../../../shared/calendarMath';
import { toPersianDigits, useI18n } from '../../i18n';
import { useAppStore } from '../../store';
import type { CalendarHistoryEvent, CalendarPlan, RsvpStatus } from '../../net/phase4Api';
import { useCalendar } from './useCalendar';

type CalendarViewMode = 'month' | 'week' | 'upcoming';

interface OccurredPlanEntry {
  plan: CalendarPlan;
  occurrenceStartsAt: number;
  isRecurringInstance: boolean;
}

export const CalendarScreen: React.FC = () => {
  const { t, lang, calendar, setCalendar, persianDigits } = useI18n();
  const { myProfile, profiles } = useAppStore();
  const calState = useCalendar(calendar);

  const [viewMode, setViewMode] = useState<CalendarViewMode>('month');
  const [modalPlan, setModalPlan] = useState<CalendarPlan | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Proposal form modal state
  const [proposalTargetPlan, setProposalTargetPlan] = useState<CalendarPlan | null>(null);
  const [propYear, setPropYear] = useState(calState.year);
  const [propMonth, setPropMonth] = useState(calState.month);
  const [propDay, setPropDay] = useState(1);
  const [propHour, setPropHour] = useState(21);
  const [propMinute, setPropMinute] = useState(0);
  const [propNote, setPropNote] = useState('');
  const [propError, setPropError] = useState<string | null>(null);

  // Create/Edit modal fields
  const [formTitle, setFormTitle] = useState('');
  const [formYear, setFormYear] = useState(calState.year);
  const [formMonth, setFormMonth] = useState(calState.month);
  const [formDay, setFormDay] = useState(1);
  const [formHour, setFormHour] = useState(21);
  const [formMinute, setFormMinute] = useState(0);
  const [formItemId, setFormItemId] = useState<string>('');
  const [formNote, setFormNote] = useState('');
  const [formYearly, setFormYearly] = useState(false);
  const [formReminderMinutes, setFormReminderMinutes] = useState(60);
  const [formError, setFormError] = useState<string | null>(null);
  const [savingForm, setSavingForm] = useState(false);

  const fmt = (n: number | string) => (lang === 'fa' && persianDigits ? toPersianDigits(n) : String(n));
  const viewerId: 1 | 2 = myProfile?.id === 2 ? 2 : 1;
  const p1 = profiles.find((p) => p.id === 1);
  const p2 = profiles.find((p) => p.id === 2);
  const getName = (pid: 1 | 2) => (pid === 1 ? p1?.name || 'پروفایل ۱' : p2?.name || 'پروفایل ۲');
  const getEmoji = (pid: 1 | 2) => (pid === 1 ? p1?.emoji || '🎬' : p2?.emoji || '🌸');

  const todayYMD = useMemo(
    () => getZonedYMD(calState.data?.serverNow ?? Date.now(), calendar, calState.timeZone),
    [calState.data?.serverNow, calendar, calState.timeZone]
  );

  const monthNames =
    calendar === 'jalali'
      ? lang === 'fa'
        ? JALALI_MONTH_NAMES_FA
        : JALALI_MONTH_NAMES_EN
      : lang === 'fa'
      ? GREGORIAN_MONTH_NAMES_FA
      : GREGORIAN_MONTH_NAMES_EN;

  const weekdayHeaders =
    calendar === 'jalali'
      ? lang === 'fa'
        ? ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج']
        : ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri']
      : lang === 'fa'
      ? ['ی', 'د', 'س', 'چ', 'پ', 'ج', 'ش']
      : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const daysInMonth =
    calendar === 'jalali'
      ? jalaliMonthLength(calState.year, calState.month)
      : gregorianMonthLength(calState.year, calState.month);

  const firstDayOffset = useMemo(() => {
    const firstUtc = zonedCalendarToUtcMs(calState.year, calState.month, 1, 12, 0, calendar, calState.timeZone);
    const wd = getZonedYMD(firstUtc, calendar, calState.timeZone).weekday;
    return calendar === 'jalali' ? (wd + 1) % 7 : wd;
  }, [calState.year, calState.month, calendar, calState.timeZone]);

  const { plansByDay, historyByDay, monthEntries, upcomingEntries } = useMemo(() => {
    const pMap = new Map<number, OccurredPlanEntry[]>();
    const hMap = new Map<number, CalendarHistoryEvent[]>();
    const monthList: OccurredPlanEntry[] = [];

    const plans = calState.data?.plans || [];
    const planById = new Map<string, CalendarPlan>(plans.map((p) => [p.id, p]));

    for (const occ of calState.data?.occurrences || []) {
      const plan = planById.get(occ.planId);
      if (!plan) continue;
      const entry: OccurredPlanEntry = {
        plan,
        occurrenceStartsAt: occ.startsAt,
        isRecurringInstance: occ.isRecurringInstance,
      };
      monthList.push(entry);
      const z = getZonedYMD(occ.startsAt, calendar, calState.timeZone);
      if (z.year === calState.year && z.month === calState.month) {
        const arr = pMap.get(z.day) || [];
        arr.push(entry);
        pMap.set(z.day, arr);
      }
    }

    for (const h of calState.data?.historyEvents || []) {
      const z = getZonedYMD(h.startedAt, calendar, calState.timeZone);
      if (z.year === calState.year && z.month === calState.month) {
        const arr = hMap.get(z.day) || [];
        arr.push(h);
        hMap.set(z.day, arr);
      }
    }

    const nowMs = calState.data?.serverNow ?? Date.now();
    const upcomingList: OccurredPlanEntry[] = plans
      .filter((p) => p.startsAt >= nowMs - 3600_000)
      .sort((a, b) => a.startsAt - b.startsAt)
      .map((plan) => ({
        plan,
        occurrenceStartsAt: plan.startsAt,
        isRecurringInstance: false,
      }));

    return {
      plansByDay: pMap,
      historyByDay: hMap,
      monthEntries: monthList,
      upcomingEntries: upcomingList,
    };
  }, [calState.data, calendar, calState.timeZone, calState.year, calState.month]);

  const weekDays = useMemo(() => {
    const anchorDay =
      calState.selectedDay ??
      (todayYMD.year === calState.year && todayYMD.month === calState.month ? todayYMD.day : 1);
    const cellPos = firstDayOffset + (anchorDay - 1);
    const rowStart = Math.floor(cellPos / 7) * 7;
    const out: number[] = [];
    for (let i = 0; i < 7; i++) {
      const d = rowStart + i - firstDayOffset + 1;
      if (d >= 1 && d <= daysInMonth) out.push(d);
    }
    return out;
  }, [calState.selectedDay, todayYMD, calState.year, calState.month, firstDayOffset, daysInMonth]);

  const openCreateModal = (dayOverride?: number) => {
    const fallbackDay =
      dayOverride ??
      calState.selectedDay ??
      (todayYMD.year === calState.year && todayYMD.month === calState.month ? todayYMD.day : 1);
    setModalPlan(null);
    setFormTitle('');
    setFormYear(calState.year);
    setFormMonth(calState.month);
    setFormDay(Math.min(fallbackDay, daysInMonth));
    setFormHour(21);
    setFormMinute(0);
    setFormItemId('');
    setFormNote('');
    setFormYearly(false);
    setFormReminderMinutes(60);
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (plan: CalendarPlan) => {
    const z = getZonedYMD(plan.startsAt, calendar, calState.timeZone);
    setModalPlan(plan);
    setFormTitle(plan.title);
    setFormYear(z.year);
    setFormMonth(z.month);
    setFormDay(z.day);
    setFormHour(z.hour);
    setFormMinute(z.minute);
    setFormItemId(plan.itemId || '');
    setFormNote(plan.note || '');
    setFormYearly(plan.yearly);
    setFormReminderMinutes(plan.reminderMinutes ?? 60);
    setFormError(null);
    setIsModalOpen(true);
  };

  const openProposalModal = (plan: CalendarPlan) => {
    const z = getZonedYMD(plan.startsAt, calendar, calState.timeZone);
    setProposalTargetPlan(plan);
    setPropYear(z.year);
    setPropMonth(z.month);
    setPropDay(z.day);
    setPropHour(z.hour);
    setPropMinute(z.minute);
    setPropNote('');
    setPropError(null);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim()) {
      setFormError(lang === 'fa' ? 'عنوان قرار نمی‌تواند خالی باشد.' : 'Plan title cannot be empty.');
      return;
    }
    setSavingForm(true);
    setFormError(null);
    try {
      const payload = {
        title: formTitle.trim(),
        year: formYear,
        month: formMonth,
        day: formDay,
        hour: formHour,
        minute: formMinute,
        itemId: formItemId || null,
        note: formNote.trim() || undefined,
        yearly: formYearly,
        reminderMinutes: formReminderMinutes,
      };
      if (modalPlan) {
        await calState.editPlan(modalPlan.id, { ...payload, note: formNote.trim() || null });
      } else {
        await calState.createPlan(payload);
      }
      setIsModalOpen(false);
    } catch (err: any) {
      setFormError(err?.message || (lang === 'fa' ? 'ذخیره قرار با خطا مواجه شد.' : 'Failed to save plan.'));
    } finally {
      setSavingForm(false);
    }
  };

  const handleSubmitProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proposalTargetPlan) return;
    setPropError(null);
    try {
      await calState.proposeTime(proposalTargetPlan.id, {
        year: propYear,
        month: propMonth,
        day: propDay,
        hour: propHour,
        minute: propMinute,
        note: propNote.trim() || undefined,
      });
      setProposalTargetPlan(null);
    } catch (err: any) {
      setPropError(err?.message || (lang === 'fa' ? 'ارسال پیشنهاد زمان انجام نشد.' : 'Failed to propose time.'));
    }
  };

  const formatFullCalendarDate = (ts: number) => {
    const z = getZonedYMD(ts, calendar, calState.timeZone);
    const mName = monthNames[z.month - 1] || String(z.month);
    const hh = String(z.hour).padStart(2, '0');
    const mm = String(z.minute).padStart(2, '0');
    return `${fmt(z.day)} ${mName} ${fmt(z.year)} · ${fmt(`${hh}:${mm}`)}`;
  };

  const getConsensusState = (plan: CalendarPlan): 'confirmed' | 'declined' | 'pending' => {
    if (plan.agreed) return 'confirmed';
    if (plan.rsvp1?.status === 'decline' || plan.rsvp2?.status === 'decline') return 'declined';
    return 'pending';
  };

  const renderPlanCard = ({ plan, occurrenceStartsAt }: OccurredPlanEntry) => {
    const myRsvp = viewerId === 1 ? plan.rsvp1 : plan.rsvp2;
    const partnerId: 1 | 2 = viewerId === 1 ? 2 : 1;
    const partnerRsvp = partnerId === 1 ? plan.rsvp1 : plan.rsvp2;
    const isBusy = calState.busyPlanId === plan.id;
    const consensus = getConsensusState(plan);

    const rsvpText = (status?: RsvpStatus | null) => {
      if (status === 'accept') return t('calendarRsvpAccept');
      if (status === 'maybe') return t('calendarRsvpMaybe');
      if (status === 'decline') return t('calendarRsvpDecline');
      return lang === 'fa' ? 'بی‌پاسخ' : 'Pending';
    };

    return (
      <article
        key={`${plan.id}-${occurrenceStartsAt}`}
        className="p-4 sm:p-5 rounded-2xl bg-[#13131A] border border-white/[0.08] flex flex-col gap-3.5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              {plan.yearly ? (
                <Sparkles className="w-4 h-4 text-[#F5B84B] shrink-0" />
              ) : (
                <CalendarIcon className="w-4 h-4 text-[#38BDF8] shrink-0" />
              )}
              <h3 className="text-sm sm:text-base font-bold text-[#F2F2F7] truncate">{plan.title}</h3>
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9B9BB0] tabular-nums">
              <span className="inline-flex items-center gap-1 text-[#F2F2F7]">
                <Clock className="w-3.5 h-3.5 text-[#38BDF8]" />
                {formatFullCalendarDate(occurrenceStartsAt)}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {t('calendarCreatorLabel')}: {getEmoji(plan.createdBy)} {getName(plan.createdBy)}
              </span>
              {plan.yearly && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#F5B84B] font-semibold">{t('calendarAnniversaryBadge')}</span>
                </>
              )}
              {plan.itemTitle && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-[#FF8CA2]">
                    <Film className="w-3.5 h-3.5" />
                    {plan.itemTitle}
                  </span>
                </>
              )}
              {typeof plan.reminderMinutes === 'number' && plan.reminderMinutes > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[11px] text-[#3DD68C]">
                    🔔{' '}
                    {plan.reminderMinutes >= 1440
                      ? lang === 'fa'
                        ? '۱ روز قبل'
                        : '1d before'
                      : plan.reminderMinutes >= 60
                      ? lang === 'fa'
                        ? `${fmt(Math.round(plan.reminderMinutes / 60))} ساعت قبل`
                        : `${Math.round(plan.reminderMinutes / 60)}h before`
                      : lang === 'fa'
                      ? `${fmt(plan.reminderMinutes)} دقیقه قبل`
                      : `${plan.reminderMinutes}m before`}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => openEditModal(plan)}
              disabled={isBusy}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.05] hover:bg-white/10 text-[#9B9BB0] hover:text-white flex items-center justify-center cursor-pointer"
              aria-label={t('calendarEditPlan')}
            >
              <Edit3 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => calState.removePlan(plan.id)}
              disabled={isBusy}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.05] hover:bg-[#FF6B6B]/15 text-[#9B9BB0] hover:text-[#FF6B6B] flex items-center justify-center cursor-pointer"
              aria-label={lang === 'fa' ? `حذف ${plan.title}` : `Delete ${plan.title}`}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {plan.note && (
          <p className="text-xs text-[#D1D1E0] leading-relaxed bg-white/[0.03] border border-white/[0.05] rounded-xl px-3 py-2.5">
            {plan.note}
          </p>
        )}

        {/* Consensus & Dual RSVP Status Line */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-xs">
          <span
            className={`font-bold ${
              consensus === 'confirmed'
                ? 'text-[#3DD68C]'
                : consensus === 'declined'
                ? 'text-[#FF6B6B]'
                : 'text-[#F5B84B]'
            }`}
          >
            {consensus === 'confirmed'
              ? t('calendarStatusConfirmed')
              : consensus === 'declined'
              ? t('calendarStatusDeclined')
              : t('calendarStatusPending')}
          </span>

          <div className="flex items-center gap-3 text-[11px] text-[#9B9BB0]">
            <span>
              {getEmoji(viewerId)} {getName(viewerId)}: <strong className="text-[#F2F2F7]">{rsvpText(myRsvp?.status)}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {getEmoji(partnerId)} {getName(partnerId)}: <strong className="text-[#F2F2F7]">{rsvpText(partnerRsvp?.status)}</strong>
            </span>
          </div>
        </div>

        {/* My RSVP Actions + Propose New Time */}
        <div className="flex flex-wrap items-center gap-2">
          {(['accept', 'maybe', 'decline'] as const).map((st) => {
            const active = myRsvp?.status === st;
            const activeClass =
              st === 'accept'
                ? 'bg-[#3DD68C]/20 border-[#3DD68C] text-[#3DD68C]'
                : st === 'maybe'
                ? 'bg-[#F5B84B]/20 border-[#F5B84B] text-[#F5B84B]'
                : 'bg-[#FF6B6B]/20 border-[#FF6B6B] text-[#FF6B6B]';
            return (
              <button
                key={st}
                type="button"
                disabled={isBusy}
                onClick={() => calState.submitRsvp(plan.id, st)}
                className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? activeClass
                    : 'bg-white/[0.04] border-white/[0.08] text-[#9B9BB0] hover:text-white'
                }`}
              >
                {st === 'accept' && <Check className="w-3.5 h-3.5" />}
                {st === 'maybe' && <HelpCircle className="w-3.5 h-3.5" />}
                {st === 'decline' && <X className="w-3.5 h-3.5" />}
                <span>
                  {st === 'accept'
                    ? t('calendarRsvpAccept')
                    : st === 'maybe'
                    ? t('calendarRsvpMaybe')
                    : t('calendarRsvpDecline')}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            disabled={isBusy}
            onClick={() => openProposalModal(plan)}
            className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/10 border border-white/[0.08] text-xs font-semibold text-[#38BDF8] flex items-center gap-1.5 ms-auto cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>{t('calendarProposeTime')}</span>
          </button>
        </div>

        {/* Time Proposals (accept/decline strictly shown only to partner) */}
        {plan.proposals.length > 0 && (
          <div className="flex flex-col gap-2 pt-2 border-t border-white/[0.06]">
            {plan.proposals.slice(0, 3).map((prop) => {
              const isFromPartner = prop.proposedBy !== viewerId;
              return (
                <div
                  key={prop.id}
                  className="p-3 rounded-xl bg-[#181822] border border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="text-[#F2F2F7] font-semibold tabular-nums">
                      {getEmoji(prop.proposedBy)} {getName(prop.proposedBy)}{' '}
                      {lang === 'fa' ? 'ساعت جدید پیشنهاد داد:' : 'proposed a new time:'}{' '}
                      <span className="text-[#38BDF8]">{formatFullCalendarDate(prop.proposedStartsAt)}</span>
                    </p>
                    {prop.note && <p className="text-[#9B9BB0] text-[11px] mt-0.5">{prop.note}</p>}
                  </div>

                  {prop.status === 'pending' && isFromPartner ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => calState.respondProposal(plan.id, prop.id, 'accept')}
                        className="min-h-[44px] px-3.5 rounded-xl bg-[#3DD68C] text-[#0A0A0F] font-bold text-xs cursor-pointer"
                      >
                        {t('calendarProposalAccept')}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => calState.respondProposal(plan.id, prop.id, 'decline')}
                        className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] text-[#F2F2F7] font-semibold text-xs cursor-pointer"
                      >
                        {t('calendarProposalDecline')}
                      </button>
                    </div>
                  ) : (
                    <span
                      className={`text-[11px] font-bold shrink-0 ${
                        prop.status === 'accepted'
                          ? 'text-[#3DD68C]'
                          : prop.status === 'declined'
                          ? 'text-[#FF6B6B]'
                          : 'text-[#F5B84B]'
                      }`}
                    >
                      {prop.status === 'accepted'
                        ? lang === 'fa'
                          ? 'تایید و اعمال شد ✓'
                          : 'Accepted ✓'
                        : prop.status === 'declined'
                        ? lang === 'fa'
                          ? 'رد شد'
                          : 'Declined'
                        : lang === 'fa'
                        ? 'در انتظار پاسخ یار…'
                        : 'Waiting for partner…'}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </article>
    );
  };

  const displayedPlans: OccurredPlanEntry[] = useMemo(() => {
    if (viewMode === 'upcoming') return upcomingEntries;
    if (calState.selectedDay !== null) return plansByDay.get(calState.selectedDay) || [];
    return monthEntries;
  }, [viewMode, upcomingEntries, calState.selectedDay, plansByDay, monthEntries]);

  const displayedHistory: CalendarHistoryEvent[] = useMemo(() => {
    if (viewMode === 'upcoming') return [];
    if (calState.selectedDay !== null) return historyByDay.get(calState.selectedDay) || [];
    return calState.data?.historyEvents || [];
  }, [viewMode, calState.data, calState.selectedDay, historyByDay]);

  const maxDayForForm =
    calendar === 'jalali' ? jalaliMonthLength(formYear, formMonth) : gregorianMonthLength(formYear, formMonth);
  const maxDayForProp =
    calendar === 'jalali' ? jalaliMonthLength(propYear, propMonth) : gregorianMonthLength(propYear, propMonth);

  return (
    <div className="flex-1 w-full max-w-6xl mx-auto px-4 py-4 sm:p-8 flex flex-col gap-5 text-[#F2F2F7]">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#F2F2F7] flex items-center gap-2.5">
            <CalendarIcon className="w-6 h-6 text-[#38BDF8]" />
            <span>{t('calendarTitle')}</span>
          </h1>
          <p className="text-xs sm:text-sm text-[#9B9BB0] mt-1">{t('calendarSubtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-[#13131A] border border-white/10 p-1">
            {(['jalali', 'gregorian'] as const).map((calSys) => (
              <button
                key={calSys}
                type="button"
                onClick={() => setCalendar(calSys)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  calendar === calSys ? 'bg-[#38BDF8] text-[#0A0A0F]' : 'text-[#9B9BB0] hover:text-white'
                }`}
              >
                {calSys === 'jalali' ? t('calendarJalali') : t('calendarGregorian')}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={calState.jumpToToday}
            className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/10 border border-white/10 text-xs font-semibold text-[#F2F2F7] cursor-pointer"
          >
            {t('calendarTodayButton')}
          </button>

          <button
            type="button"
            onClick={() => openCreateModal()}
            className="min-h-[44px] px-4 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t('calendarNewPlan')}</span>
          </button>
        </div>
      </div>

      {/* View Mode Switcher & Month Navigator */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-2xl bg-[#13131A] border border-white/[0.08]">
        <div className="flex items-center gap-1.5">
          {(['month', 'week', 'upcoming'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              className={`min-h-[44px] px-3.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                viewMode === mode
                  ? 'bg-[#38BDF8] text-[#0A0A0F]'
                  : 'text-[#9B9BB0] hover:text-white hover:bg-white/[0.05]'
              }`}
            >
              {mode === 'month'
                ? t('calendarViewMonth')
                : mode === 'week'
                ? t('calendarViewWeek')
                : t('calendarViewUpcoming')}
            </button>
          ))}
        </div>

        {viewMode !== 'upcoming' && (
          <div className="flex items-center justify-between sm:justify-end gap-2">
            <button
              type="button"
              onClick={lang === 'fa' ? calState.goNextMonth : calState.goPrevMonth}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.05] hover:bg-white/10 flex items-center justify-center cursor-pointer"
              aria-label={lang === 'fa' ? 'ماه قبل' : 'Previous month'}
            >
              {lang === 'fa' ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
            <div className="min-w-[140px] text-center text-sm font-bold tabular-nums">
              {monthNames[calState.month - 1]} {fmt(calState.year)}
            </div>
            <button
              type="button"
              onClick={lang === 'fa' ? calState.goPrevMonth : calState.goNextMonth}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.05] hover:bg-white/10 flex items-center justify-center cursor-pointer"
              aria-label={lang === 'fa' ? 'ماه بعد' : 'Next month'}
            >
              {lang === 'fa' ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>
          </div>
        )}
      </div>

      {/* Month or Week Grid */}
      {viewMode !== 'upcoming' && (
        <div className="rounded-3xl bg-[#13131A] border border-white/[0.08] p-3 sm:p-5">
          {viewMode === 'month' && (
            <div className="grid grid-cols-7 gap-1 sm:gap-2 mb-2 text-center">
              {weekdayHeaders.map((wd) => (
                <div key={wd} className="py-1.5 text-[11px] font-bold text-[#9B9BB0]">
                  {wd}
                </div>
              ))}
            </div>
          )}

          {viewMode === 'month' ? (
            <div className="grid grid-cols-7 gap-1 sm:gap-2">
              {Array.from({ length: firstDayOffset }).map((_, idx) => (
                <div key={`empty-${idx}`} className="min-h-[58px] sm:min-h-[80px] rounded-xl bg-white/[0.015]" />
              ))}

              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((dayNum) => {
                const dayPlans = plansByDay.get(dayNum) || [];
                const dayHist = historyByDay.get(dayNum) || [];
                const isToday =
                  todayYMD.year === calState.year &&
                  todayYMD.month === calState.month &&
                  todayYMD.day === dayNum;
                const isSelected = calState.selectedDay === dayNum;

                return (
                  <button
                    key={dayNum}
                    type="button"
                    onClick={() =>
                      calState.setSelectedDay(calState.selectedDay === dayNum ? null : dayNum)
                    }
                    className={`min-h-[58px] sm:min-h-[82px] p-1.5 sm:p-2 rounded-xl border text-start flex flex-col justify-between transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#38BDF8]/15 border-[#38BDF8]'
                        : isToday
                        ? 'bg-[#FF5C7A]/12 border-[#FF5C7A]/60'
                        : 'bg-[#181822]/70 border-white/[0.06] hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span
                        className={`text-xs font-bold tabular-nums ${
                          isToday ? 'text-[#FF5C7A]' : isSelected ? 'text-[#38BDF8]' : 'text-[#F2F2F7]'
                        }`}
                      >
                        {fmt(dayNum)}
                      </span>
                      {dayPlans.some((entry) => entry.plan.agreed) && (
                        <span className="w-2 h-2 rounded-full bg-[#3DD68C]" title={t('calendarStatusConfirmed')} />
                      )}
                    </div>

                    <div className="flex flex-col gap-0.5 w-full overflow-hidden">
                      {dayPlans.slice(0, 2).map((entry) => (
                        <span
                          key={`${entry.plan.id}-${entry.occurrenceStartsAt}`}
                          className="text-[9px] sm:text-[10px] font-semibold truncate px-1 py-0.5 rounded bg-[#38BDF8]/15 text-[#BAE6FD]"
                        >
                          {entry.plan.yearly ? '✨ ' : ''}
                          {entry.plan.title}
                        </span>
                      ))}
                      {dayHist.length > 0 && (
                        <span className="text-[9px] sm:text-[10px] font-semibold truncate px-1 py-0.5 rounded bg-[#F5B84B]/15 text-[#FDE68A]">
                          🎬 {fmt(dayHist.length)}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-7 gap-2">
              {weekDays.map((dayNum) => {
                const dayPlans = plansByDay.get(dayNum) || [];
                const dayHist = historyByDay.get(dayNum) || [];
                const isToday =
                  todayYMD.year === calState.year &&
                  todayYMD.month === calState.month &&
                  todayYMD.day === dayNum;
                const isSelected = calState.selectedDay === dayNum;

                return (
                  <button
                    key={dayNum}
                    type="button"
                    onClick={() => calState.setSelectedDay(dayNum)}
                    className={`min-h-[96px] p-3 rounded-2xl border text-start flex flex-col justify-between cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#38BDF8]/15 border-[#38BDF8]'
                        : isToday
                        ? 'bg-[#FF5C7A]/12 border-[#FF5C7A]/60'
                        : 'bg-[#181822]/70 border-white/[0.06] hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span className="text-sm font-bold tabular-nums">{fmt(dayNum)}</span>
                      <span className="text-[10px] text-[#9B9BB0]">{monthNames[calState.month - 1]}</span>
                    </div>
                    <div className="text-[11px] text-[#9B9BB0] tabular-nums space-y-1">
                      {dayPlans.length > 0 && (
                        <div className="text-[#38BDF8] font-semibold">
                          {fmt(dayPlans.length)} {lang === 'fa' ? 'قرار' : 'plans'}
                        </div>
                      )}
                      {dayHist.length > 0 && (
                        <div className="text-[#F5B84B] font-semibold">
                          {fmt(dayHist.length)} {lang === 'fa' ? 'تماشا' : 'watched'}
                        </div>
                      )}
                      {dayPlans.length === 0 && dayHist.length === 0 && <div className="opacity-50">—</div>}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Selected Day Header */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm sm:text-base font-bold text-[#F2F2F7]">
          {viewMode === 'upcoming'
            ? t('calendarViewUpcoming')
            : calState.selectedDay !== null
            ? `${fmt(calState.selectedDay)} ${monthNames[calState.month - 1]} ${fmt(calState.year)}`
            : `${monthNames[calState.month - 1]} ${fmt(calState.year)}`}
        </h2>
        {viewMode !== 'upcoming' && calState.selectedDay !== null && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openCreateModal(calState.selectedDay!)}
              className="min-h-[40px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/10 text-xs font-bold text-[#F2F2F7] cursor-pointer"
            >
              {lang === 'fa' ? '+ قرار در این روز' : '+ Plan this day'}
            </button>
            <button
              type="button"
              onClick={() => calState.setSelectedDay(null)}
              className="min-h-[40px] px-3 rounded-xl text-xs text-[#9B9BB0] hover:text-white cursor-pointer"
            >
              {lang === 'fa' ? 'نمایش کل ماه' : 'Full month'}
            </button>
          </div>
        )}
      </div>

      {/* Plans + Past Watched Movies List */}
      {calState.loading && !calState.data ? (
        <div className="p-8 rounded-2xl bg-[#13131A] border border-white/[0.07] text-center text-xs text-[#9B9BB0]">
          {lang === 'fa' ? 'در حال بارگذاری تقویم…' : 'Loading calendar…'}
        </div>
      ) : displayedPlans.length === 0 && displayedHistory.length === 0 ? (
        <div className="p-8 rounded-2xl bg-[#13131A] border border-white/[0.07] text-center flex flex-col items-center gap-3">
          <CalendarIcon className="w-7 h-7 text-[#38BDF8]/60" />
          <p className="text-xs sm:text-sm text-[#9B9BB0]">{t('calendarEmptyMonth')}</p>
          <button
            type="button"
            onClick={() => openCreateModal()}
            className="min-h-[44px] px-4 rounded-xl bg-[#FF5C7A] text-white text-xs font-bold cursor-pointer"
          >
            {t('calendarNewPlan')}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {displayedPlans.map(renderPlanCard)}

          {displayedHistory.length > 0 && (
            <div className="flex flex-col gap-2 pt-2">
              <h3 className="text-xs font-bold text-[#F5B84B]">{t('calendarHistoryBadge')}</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {displayedHistory.map((h) => (
                  <div
                    key={`hist-${h.id}`}
                    className="p-3.5 rounded-2xl bg-[#13131A] border border-white/[0.07] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold text-[#F2F2F7] truncate">🎬 {h.title}</p>
                      <p className="text-[11px] text-[#9B9BB0] mt-0.5 tabular-nums">
                        {formatFullCalendarDate(h.startedAt)} · {fmt(Math.max(1, Math.round(h.watchedSec / 60)))}{' '}
                        {lang === 'fa' ? 'دقیقه' : 'min'}
                      </p>
                    </div>
                    {(h.rating1 || h.rating2) && (
                      <span className="text-xs font-bold text-[#F5B84B] shrink-0 tabular-nums">
                        ★{' '}
                        {fmt(
                          h.rating1 && h.rating2
                            ? ((h.rating1 + h.rating2) / 2).toFixed(1)
                            : h.rating1 ?? h.rating2 ?? 0
                        )}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Plan Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSubmitForm}
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-[#13131A] border border-white/10 p-5 sm:p-6 flex flex-col gap-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#F2F2F7]">
                {modalPlan ? t('calendarEditPlan') : t('calendarNewPlan')}
              </h2>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="text-xs text-[#9B9BB0] block mb-1.5">
                {lang === 'fa' ? 'عنوان قرار یا فیلم' : 'Plan or movie title'}
              </label>
              <input
                type="text"
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder={lang === 'fa' ? 'مثلاً: شب فیلم جمعه — Interstellar' : 'e.g. Friday Night — Interstellar'}
                maxLength={100}
                className="w-full h-11 px-3.5 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A]"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-[11px] text-[#9B9BB0] block mb-1">
                  {lang === 'fa' ? `سال (${calendar === 'jalali' ? 'شمسی' : 'میلادی'})` : 'Year'}
                </label>
                <input
                  type="number"
                  value={formYear}
                  onChange={(e) => setFormYear(Number(e.target.value))}
                  min={calendar === 'jalali' ? 1400 : 2020}
                  max={calendar === 'jalali' ? 1450 : 2060}
                  className="w-full h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7] tabular-nums"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#9B9BB0] block mb-1">{lang === 'fa' ? 'ماه' : 'Month'}</label>
                <select
                  value={formMonth}
                  onChange={(e) => setFormMonth(Number(e.target.value))}
                  className="w-full h-11 px-2.5 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7]"
                >
                  {monthNames.map((mName, idx) => (
                    <option key={mName} value={idx + 1}>
                      {fmt(idx + 1)} - {mName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-[#9B9BB0] block mb-1">{lang === 'fa' ? 'روز' : 'Day'}</label>
                <input
                  type="number"
                  value={Math.min(formDay, maxDayForForm)}
                  onChange={(e) => setFormDay(Math.max(1, Math.min(maxDayForForm, Number(e.target.value) || 1)))}
                  min={1}
                  max={maxDayForForm}
                  className="w-full h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7] tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-[#9B9BB0] block mb-1">{lang === 'fa' ? 'ساعت' : 'Hour'}</label>
                <input
                  type="number"
                  value={formHour}
                  onChange={(e) => setFormHour(Math.max(0, Math.min(23, Number(e.target.value) || 0)))}
                  min={0}
                  max={23}
                  className="w-full h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7] tabular-nums"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#9B9BB0] block mb-1">{lang === 'fa' ? 'دقیقه' : 'Minute'}</label>
                <input
                  type="number"
                  value={formMinute}
                  onChange={(e) => setFormMinute(Math.max(0, Math.min(59, Number(e.target.value) || 0)))}
                  min={0}
                  max={59}
                  className="w-full h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7] tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="text-xs text-[#9B9BB0] block mb-1.5">{t('calendarLinkedItem')}</label>
              <select
                value={formItemId}
                onChange={(e) => setFormItemId(e.target.value)}
                className="w-full h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs sm:text-sm text-[#F2F2F7]"
              >
                <option value="">{t('calendarNoLinkedItem')}</option>
                {(calState.data?.libraryItems || []).map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.playlistEmoji || '🎬'} {it.title} {it.playlistName ? `(${it.playlistName})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs text-[#9B9BB0] block mb-1.5">
                {lang === 'fa' ? 'یادداشت کوتاه (اختیاری)' : 'Short note (optional)'}
              </label>
              <textarea
                value={formNote}
                onChange={(e) => setFormNote(e.target.value)}
                rows={2}
                maxLength={300}
                className="w-full p-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs sm:text-sm text-[#F2F2F7] focus:outline-none focus:border-[#FF5C7A]"
              />
            </div>

            <div>
              <label className="text-xs text-[#9B9BB0] block mb-1.5">{t('calendarReminderLabel')}</label>
              <select
                value={formReminderMinutes}
                onChange={(e) => setFormReminderMinutes(Number(e.target.value))}
                className="w-full h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs sm:text-sm text-[#F2F2F7]"
              >
                <option value={15}>{lang === 'fa' ? '۱۵ دقیقه قبل' : '15 minutes before'}</option>
                <option value={30}>{lang === 'fa' ? '۳۰ دقیقه قبل' : '30 minutes before'}</option>
                <option value={60}>{lang === 'fa' ? '۱ ساعت قبل' : '1 hour before'}</option>
                <option value={120}>{lang === 'fa' ? '۲ ساعت قبل' : '2 hours before'}</option>
                <option value={1440}>{lang === 'fa' ? '۱ روز قبل (۲۴ ساعت)' : '1 day before (24h)'}</option>
              </select>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-[#F2F2F7] cursor-pointer">
              <input
                type="checkbox"
                checked={formYearly}
                onChange={(e) => setFormYearly(e.target.checked)}
                className="w-4 h-4 accent-[#F5B84B]"
              />
              <span>{t('yearlyOccasion')}</span>
            </label>

            {formError && <p className="text-xs text-[#FF6B6B] font-semibold">{formError}</p>}

            <div className="flex items-center gap-2 pt-2">
              <button
                type="submit"
                disabled={savingForm}
                className="flex-1 min-h-[48px] rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white text-sm font-bold cursor-pointer disabled:opacity-50"
              >
                {savingForm
                  ? lang === 'fa'
                    ? 'در حال ذخیره…'
                    : 'Saving…'
                  : modalPlan
                  ? lang === 'fa'
                    ? 'ذخیره تغییرات'
                    : 'Save Changes'
                  : lang === 'fa'
                  ? 'ثبت قرار'
                  : 'Save Plan'}
              </button>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="min-h-[48px] px-4 rounded-xl bg-white/5 text-xs font-semibold text-[#9B9BB0] cursor-pointer"
              >
                {lang === 'fa' ? 'انصراف' : 'Cancel'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Propose New Time Modal */}
      {proposalTargetPlan && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSubmitProposal}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-[#13131A] border border-white/10 p-5 sm:p-6 flex flex-col gap-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#F2F2F7]">{t('calendarProposeTime')}</h2>
              <button
                type="button"
                onClick={() => setProposalTargetPlan(null)}
                className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#9B9BB0]">
              {lang === 'fa' ? 'پیشنهاد زمان جدید برای ' : 'Propose a new time for '}
              <strong className="text-[#F2F2F7]">{proposalTargetPlan.title}</strong> (
              {formatYMDKey({ year: propYear, month: propMonth, day: propDay })})
            </p>

            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                value={propYear}
                onChange={(e) => setPropYear(Number(e.target.value))}
                className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7] tabular-nums"
              />
              <select
                value={propMonth}
                onChange={(e) => setPropMonth(Number(e.target.value))}
                className="h-11 px-2 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7]"
              >
                {monthNames.map((mName, idx) => (
                  <option key={mName} value={idx + 1}>
                    {mName}
                  </option>
                ))}
              </select>
              <input
                type="number"
                value={Math.min(propDay, maxDayForProp)}
                onChange={(e) => setPropDay(Math.max(1, Math.min(maxDayForProp, Number(e.target.value) || 1)))}
                min={1}
                max={maxDayForProp}
                className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7] tabular-nums"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                value={propHour}
                onChange={(e) => setPropHour(Math.max(0, Math.min(23, Number(e.target.value) || 0)))}
                min={0}
                max={23}
                placeholder={lang === 'fa' ? 'ساعت' : 'Hour'}
                className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7] tabular-nums"
              />
              <input
                type="number"
                value={propMinute}
                onChange={(e) => setPropMinute(Math.max(0, Math.min(59, Number(e.target.value) || 0)))}
                min={0}
                max={59}
                placeholder={lang === 'fa' ? 'دقیقه' : 'Minute'}
                className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-sm text-[#F2F2F7] tabular-nums"
              />
            </div>

            <input
              type="text"
              value={propNote}
              onChange={(e) => setPropNote(e.target.value)}
              placeholder={lang === 'fa' ? 'توضیح کوتاه برای یار (اختیاری)…' : 'Short note for partner (optional)…'}
              maxLength={250}
              className="h-11 px-3 rounded-xl bg-[#1B1B25] border border-white/10 text-xs sm:text-sm text-[#F2F2F7]"
            />

            {propError && <p className="text-xs text-[#FF6B6B] font-semibold">{propError}</p>}

            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="flex-1 min-h-[48px] rounded-xl bg-[#38BDF8] text-[#0A0A0F] font-bold text-sm cursor-pointer"
              >
                {t('calendarProposeTime')}
              </button>
              <button
                type="button"
                onClick={() => setProposalTargetPlan(null)}
                className="min-h-[48px] px-4 rounded-xl bg-white/5 text-xs text-[#9B9BB0] cursor-pointer"
              >
                {lang === 'fa' ? 'انصراف' : 'Cancel'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
