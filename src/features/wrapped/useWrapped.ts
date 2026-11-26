import { useCallback, useEffect, useState } from 'react';
import type { CalendarSystem } from '../../../shared/calendarMath';
import { fetchWrappedApi, type WrappedData } from '../../net/phase4Api';
import { useAppStore } from '../../store';
import { getBrowserTimeZone } from '../calendar/useCalendar';

export function useWrapped(calendar: CalendarSystem) {
  const { setToastError } = useAppStore();
  const timeZone = getBrowserTimeZone();

  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [data, setData] = useState<WrappedData | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeSlide, setActiveSlide] = useState(0);

  // Reset selectedYear cleanly when calendar mode flips (Jalali <-> Gregorian)
  useEffect(() => {
    setSelectedYear(null);
    setActiveSlide(0);
  }, [calendar]);

  const loadWrapped = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const res = await fetchWrappedApi({
          year: selectedYear,
          calendar,
          tz: timeZone,
          signal,
        });
        setData(res);
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setToastError('بارگذاری کارنامه سالانه انجام نشد');
        }
      } finally {
        setLoading(false);
      }
    },
    [selectedYear, calendar, timeZone, setToastError]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadWrapped(controller.signal);
    return () => controller.abort();
  }, [loadWrapped]);

  return {
    data,
    loading,
    selectedYear: selectedYear ?? data?.year ?? null,
    setSelectedYear,
    activeSlide,
    setActiveSlide,
    reload: () => loadWrapped(),
  };
}
