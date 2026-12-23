import * as React from 'react';
import { cn } from '@/lib/utils';

export interface SurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  padded?: boolean;
  subtle?: boolean;
}

export function Surface({
  className,
  padded = false,
  subtle = false,
  children,
  ...props
}: SurfaceProps) {
  return (
    <div
      className={cn(
        'rounded-2xl border overflow-hidden min-w-0',
        subtle
          ? 'bg-[#F8FAFC] border-[#E6ECF2]'
          : 'bg-white border-[#E6ECF2] shadow-[0_1px_3px_rgba(15,23,42,0.04),0_1px_2px_-1px_rgba(15,23,42,0.03)]',
        padded && 'p-5 sm:p-6',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface SurfaceHeaderProps {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}

export function SurfaceHeader({
  title,
  description,
  actions,
  className,
}: SurfaceHeaderProps) {
  return (
    <div
      className={cn(
        'flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between px-5 py-4 border-b border-[#EEF2F6] bg-white',
        className
      )}
    >
      <div className="min-w-0">
        <h3 className="text-[14px] font-semibold text-[#0F172A] tracking-[-0.01em]">
          {title}
        </h3>
        {description && (
          <p className="mt-0.5 text-[12px] text-[#64748B] leading-snug">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
}
