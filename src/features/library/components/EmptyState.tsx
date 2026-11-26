import React from 'react';
import { Plus } from 'lucide-react';

interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  actionLabel,
  onAction,
}) => {
  return (
    <div className="w-full py-12 px-5 rounded-3xl bg-[#12121A] border border-white/[0.07] flex flex-col items-center justify-center text-center gap-3">
      <div className="w-14 h-14 rounded-2xl bg-white/[0.04] border border-white/[0.07] flex items-center justify-center text-[#9B9BB0]">
        {icon}
      </div>
      <div className="max-w-sm space-y-1">
        <h3 className="text-sm font-bold text-[#F2F2F7]">{title}</h3>
        <p className="text-xs text-[#9B9BB0] leading-relaxed">{description}</p>
      </div>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-1 min-h-[44px] px-5 rounded-xl bg-[#FF5C7A] hover:bg-[#FF5C7A]/90 text-white text-xs font-bold flex items-center gap-1.5 transition-transform active:scale-95 cursor-pointer shadow-lg shadow-[#FF5C7A]/20"
        >
          <Plus className="w-4 h-4" />
          <span>{actionLabel}</span>
        </button>
      )}
    </div>
  );
};
