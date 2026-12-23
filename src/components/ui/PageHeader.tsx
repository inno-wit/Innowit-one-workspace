import * as React from 'react';
import { cn } from '@/lib/utils';

export interface PageHeaderProps {
  kicker?: string;
  title: string;
  description?: string;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export function PageHeader({
  kicker,
  title,
  description,
  meta,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <div
      className={cn(
        'flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between pb-1',
        className
      )}
    >
      <div className="min-w-0 max-w-3xl">
        {kicker && (
          <div className="text-[12px] font-medium text-[#64748B] mb-1.5 flex items-center gap-2">
            <span>{kicker}</span>
            {meta && (
              <>
                <span aria-hidden="true" className="text-[#CBD5E1]">
                  ·
                </span>
                <span className="text-[#475569]">{meta}</span>
              </>
            )}
          </div>
        )}
        <h1 className="text-[22px] sm:text-[26px] font-bold tracking-[-0.03em] text-[#0F172A] leading-tight heading-balance">
          {title}
        </h1>
        {description && (
          <p className="mt-1.5 text-[13px] sm:text-[14px] text-[#64748B] leading-relaxed">
            {description}
          </p>
        )}
      </div>

      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
}
