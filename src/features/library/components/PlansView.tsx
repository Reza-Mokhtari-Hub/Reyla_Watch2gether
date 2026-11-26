import React from 'react';
import { Calendar, Download, Sparkles, Trash2 } from 'lucide-react';
import { useI18n, formatDateString } from '../../../i18n';
import type { Plan } from '../../../../shared/protocol';
import { EmptyState } from './EmptyState';

interface PlansViewProps {
  plans: Plan[];
  onCreateNew: () => void;
  onDeletePlan: (planId: string) => void;
}

export const PlansView: React.FC<PlansViewProps> = ({
  plans,
  onCreateNew,
  onDeletePlan,
}) => {
  const { t, lang, calendar, persianDigits } = useI18n();

  const exportPlanToIcs = (plan: Plan) => {
    const dt = new Date(plan.startsAt);
    const pad = (n: number) => String(n).padStart(2, '0');
    const formatIcsDate = (d: Date) =>
      `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(
        d.getUTCMinutes()
      )}00Z`;
    const endDt = new Date(plan.startsAt + 2 * 3600 * 1000);

    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//ReyLa//Movie Night//FA',
      'BEGIN:VEVENT',
      `UID:${plan.id}@reyla`,
      `DTSTAMP:${formatIcsDate(new Date())}`,
      `DTSTART:${formatIcsDate(dt)}`,
      `DTEND:${formatIcsDate(endDt)}`,
      `SUMMARY:${plan.title}`,
      `DESCRIPTION:${plan.note || 'قرار شب فیلم دونفره در ریلا'}`,
      ...(plan.yearly ? ['RRULE:FREQ=YEARLY'] : []),
      'END:VEVENT',
      'END:VCALENDAR',
    ];

    const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${plan.title.replace(/[^\w\u0600-\u06FF-]+/g, '_')}.ics`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (plans.length === 0) {
    return (
      <EmptyState
        icon={<Calendar className="w-7 h-7 text-[#3DD68C]" />}
        title="هنوز قرار فیلمی ثبت نشده است"
        description="تاریخ شب فیلم یا مناسبت دونفره بعدی را تنظیم کنید تا هر دو در تقویم یادآوری دریافت کنید."
        actionLabel={t('newPlanTitle')}
        onAction={onCreateNew}
      />
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
      {plans.map((plan) => (
        <div
          key={plan.id}
          className="p-4 sm:p-5 rounded-2xl bg-[#13131A] border border-white/[0.08] flex flex-col justify-between gap-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-[#38BDF8]/10 text-[#38BDF8] flex items-center justify-center shrink-0">
                {plan.yearly ? <Sparkles className="w-5 h-5" /> : <Calendar className="w-5 h-5" />}
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-[#F2F2F7] truncate">{plan.title}</h3>
                <p className="text-xs text-[#9B9BB0] mt-1 tabular-nums">
                  {formatDateString(plan.startsAt, lang, calendar, persianDigits)}
                </p>
                {plan.yearly && (
                  <span className="inline-block mt-1.5 text-[10px] px-2 py-0.5 rounded-md bg-[#F5B84B]/15 text-[#F5B84B] font-bold">
                    {t('yearlyOccasion')}
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onDeletePlan(plan.id)}
              aria-label={`حذف قرار ${plan.title}`}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.04] hover:bg-[#FF6B6B]/15 text-[#9B9BB0] hover:text-[#FF6B6B] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>

          {plan.note && (
            <p className="text-xs text-[#D1D1E0] p-3 rounded-xl bg-white/[0.03] border border-white/[0.05]">
              {plan.note}
            </p>
          )}

          <button
            type="button"
            onClick={() => exportPlanToIcs(plan)}
            className="min-h-[44px] w-full rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.07] text-xs font-bold text-[#F2F2F7] flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#3DD68C]" />
            <span>{t('downloadCalendar')}</span>
          </button>
        </div>
      ))}
    </div>
  );
};
