import React from 'react';

export const LibrarySkeleton: React.FC<{ count?: number; variant?: 'list' | 'grid' | 'ticket' }> = ({
  count = 4,
  variant = 'list',
}) => {
  if (variant === 'grid') {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {Array.from({ length: count }).map((_, idx) => (
          <div
            key={idx}
            className="h-36 rounded-2xl bg-[#13131A] border border-white/[0.06] p-4 flex flex-col justify-between animate-pulse"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 flex-1">
                <div className="w-11 h-11 rounded-xl bg-white/[0.06] shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-3/4 rounded bg-white/[0.08]" />
                  <div className="h-2.5 w-1/2 rounded bg-white/[0.05]" />
                </div>
              </div>
              <div className="w-9 h-9 rounded-xl bg-white/[0.05]" />
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-white/[0.04]">
              <div className="h-3 w-20 rounded bg-white/[0.05]" />
              <div className="h-8 w-20 rounded-xl bg-white/[0.07]" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'ticket') {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {Array.from({ length: count }).map((_, idx) => (
          <div
            key={idx}
            className="h-44 rounded-2xl bg-[#13131A] border border-white/[0.06] p-5 flex flex-col justify-between animate-pulse"
          >
            <div className="flex justify-between gap-3">
              <div className="space-y-2 flex-1">
                <div className="h-4 w-2/3 rounded bg-white/[0.08]" />
                <div className="h-3 w-1/3 rounded bg-white/[0.05]" />
              </div>
              <div className="h-10 w-20 rounded-xl bg-white/[0.07]" />
            </div>
            <div className="h-12 rounded-xl bg-white/[0.04]" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="h-[76px] rounded-2xl bg-[#13131A] border border-white/[0.06] px-4 flex items-center justify-between gap-3 animate-pulse"
        >
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/[0.06] shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-2/3 rounded bg-white/[0.08]" />
              <div className="h-2.5 w-1/3 rounded bg-white/[0.05]" />
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-9 h-9 rounded-xl bg-white/[0.05]" />
            <div className="w-20 h-9 rounded-xl bg-white/[0.08]" />
          </div>
        </div>
      ))}
    </div>
  );
};
