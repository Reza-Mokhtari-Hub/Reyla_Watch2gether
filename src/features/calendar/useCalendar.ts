import { useCallback, useEffect, useState } from 'react';
import {
  getZonedYMD,
  zonedCalendarToUtcMs,
  type CalendarSystem,
} from '../../../shared/calendarMath';
import {
  createCalendarPlanApi,
  deleteCalendarPlanApi,
  fetchCalendarData,
  proposePlanTimeApi,
  respondTimeProposalApi,
  setPlanRsvpApi,
  updateCalendarPlanApi,
  type CalendarResponse,
  type RsvpStatus,
} from '../../net/phase4Api';
import { useAppStore } from '../../store';
import { fetchPlansList } from '../../net/librarySync';

export function getBrowserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function useCalendar(calendar: CalendarSystem) {
  const { setPlans, setToastError } = useAppStore();
  const timeZone = getBrowserTimeZone();
  const initialToday = getZonedYMD(Date.now(), calendar, timeZone);

  const [year, setYear] = useState(initialToday.year);
  const [month, setMonth] = useState(initialToday.month);
  const [selectedDay, setSelectedDay] = useState<number | null>(initialToday.day);
  const [data, setData] = useState<CalendarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);

  useEffect(() => {
    const nowZ = getZonedYMD(Date.now(), calendar, timeZone);
    setYear(nowZ.year);
    setMonth(nowZ.month);
    setSelectedDay(nowZ.day);
  }, [calendar, timeZone]);

  const load = useCallback(
    async (y: number = year, m: number = month, signal?: AbortSignal) => {
      setLoading(true);
      try {
        const res = await fetchCalendarData({
          calendar,
          year: y,
          month: m,
          tz: timeZone,
          signal,
        });
        setData(res);
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setToastError(err?.message || 'خطا در بارگذاری تقویم');
        }
      } finally {
        setLoading(false);
      }
    },
    [calendar, year, month, timeZone, setToastError]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    load(year, month, ctrl.signal);
    return () => ctrl.abort();
  }, [load, year, month]);

  const syncStorePlans = useCallback(() => {
    fetchPlansList()
      .then((pl) => pl && setPlans(pl))
      .catch(() => {});
  }, [setPlans]);

  const goPrevMonth = () => {
    setSelectedDay(null);
    if (month === 1) {
      setYear((y) => y - 1);
      setMonth(12);
    } else {
      setMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    setSelectedDay(null);
    if (month === 12) {
      setYear((y) => y + 1);
      setMonth(1);
    } else {
      setMonth((m) => m + 1);
    }
  };

  const jumpToToday = () => {
    const nowZ = getZonedYMD(Date.now(), calendar, timeZone);
    setYear(nowZ.year);
    setMonth(nowZ.month);
    setSelectedDay(nowZ.day);
  };

  const createPlan = async (payload: {
    title: string;
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    itemId?: string | null;
    note?: string;
    yearly?: boolean;
    reminderMinutes?: number;
  }) => {
    const startsAt = zonedCalendarToUtcMs(
      payload.year,
      payload.month,
      payload.day,
      payload.hour,
      payload.minute,
      calendar,
      timeZone
    );
    await createCalendarPlanApi({
      title: payload.title,
      startsAt,
      itemId: payload.itemId || null,
      note: payload.note || undefined,
      yearly: payload.yearly,
      reminderMinutes: payload.reminderMinutes,
    });
    await load(year, month);
    syncStorePlans();
  };

  const editPlan = async (
    planId: string,
    payload: {
      title: string;
      year: number;
      month: number;
      day: number;
      hour: number;
      minute: number;
      itemId?: string | null;
      note?: string | null;
      yearly?: boolean;
      reminderMinutes?: number;
    }
  ) => {
    setBusyPlanId(planId);
    try {
      const startsAt = zonedCalendarToUtcMs(
        payload.year,
        payload.month,
        payload.day,
        payload.hour,
        payload.minute,
        calendar,
        timeZone
      );
      await updateCalendarPlanApi(planId, {
        title: payload.title,
        startsAt,
        itemId: payload.itemId || null,
        note: payload.note,
        yearly: payload.yearly,
        reminderMinutes: payload.reminderMinutes,
      });
      await load(year, month);
      syncStorePlans();
    } finally {
      setBusyPlanId(null);
    }
  };

  const removePlan = async (planId: string) => {
    setBusyPlanId(planId);
    try {
      await deleteCalendarPlanApi(planId);
      await load(year, month);
      syncStorePlans();
    } finally {
      setBusyPlanId(null);
    }
  };

  const submitRsvp = async (planId: string, status: RsvpStatus, note?: string) => {
    setBusyPlanId(planId);
    try {
      await setPlanRsvpApi(planId, status, note);
      await load(year, month);
    } catch (err: any) {
      setToastError(err?.message || 'ثبت وضعیت حضور انجام نشد');
    } finally {
      setBusyPlanId(null);
    }
  };

  const proposeTime = async (
    planId: string,
    payload: {
      year: number;
      month: number;
      day: number;
      hour: number;
      minute: number;
      note?: string;
    }
  ) => {
    setBusyPlanId(planId);
    try {
      const proposedStartsAt = zonedCalendarToUtcMs(
        payload.year,
        payload.month,
        payload.day,
        payload.hour,
        payload.minute,
        calendar,
        timeZone
      );
      await proposePlanTimeApi(planId, proposedStartsAt, payload.note);
      await load(year, month);
    } finally {
      setBusyPlanId(null);
    }
  };

  const respondProposal = async (planId: string, proposalId: string, decision: 'accept' | 'decline') => {
    setBusyPlanId(planId);
    try {
      await respondTimeProposalApi(proposalId, decision);
      await load(year, month);
      syncStorePlans();
    } catch (err: any) {
      setToastError(err?.message || 'پاسخ به پیشنهاد ساعت انجام نشد');
    } finally {
      setBusyPlanId(null);
    }
  };

  return {
    year,
    month,
    selectedDay,
    setSelectedDay,
    timeZone,
    data,
    loading,
    busyPlanId,
    reload: () => load(year, month),
    goPrevMonth,
    goNextMonth,
    jumpToToday,
    createPlan,
    editPlan,
    removePlan,
    submitRsvp,
    proposeTime,
    respondProposal,
  };
}
