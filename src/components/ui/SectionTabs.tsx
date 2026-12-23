import * as React from 'react';
import { cn } from '@/lib/utils';

export interface SectionTabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number;
  icon?: React.ReactNode;
}

export interface SectionTabsProps<T extends string = string> {
  items: SectionTabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  variant?: 'underline' | 'segmented';
  className?: string;
}

export function SectionTabs<T extends string = string>({
  items,
  activeId,
  onChange,
  variant = 'segmented',
  className,
}: SectionTabsProps<T>) {
  if (variant === 'underline') {
    return (
      <div
        role="tablist"
        className={cn(
          'flex items-center gap-1 border-b border-[#E6ECF2] overflow-x-auto no-scrollbar',
          className
        )}
      >
        {items.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(item.id)}
              className={cn(
                'relative inline-flex items-center gap-2 px-3.5 py-2.5 text-[13px] font-medium whitespace-nowrap shrink-0 transition-[color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer rounded-t-lg active:scale-[0.98]',
                active
                  ? 'text-[#0F172A] font-semibold'
                  : 'text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC]'
              )}
            >
              {item.icon && (
                <span
                  className={cn(
                    'shrink-0 transition-colors duration-150',
                    active ? 'text-[#E03616]' : 'text-[#94A3B8]'
                  )}
                >
                  {item.icon}
                </span>
              )}
              <span>{item.label}</span>
              {typeof item.count === 'number' && (
                <span
                  className={cn(
                    'text-[11px] font-mono tabular-nums transition-colors duration-150',
                    active ? 'text-[#E03616] font-semibold' : 'text-[#94A3B8]'
                  )}
                >
                  {item.count}
                </span>
              )}
              <span
                aria-hidden="true"
                className={cn(
                  'absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-[#E03616] transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] origin-center',
                  active ? 'opacity-100 scale-x-100' : 'opacity-0 scale-x-50'
                )}
              />
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="tablist"
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded-xl bg-[#EDF2F7] p-1 border border-[#E2E8F0]/80 overflow-x-auto no-scrollbar',
        className
      )}
    >
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] whitespace-nowrap shrink-0 transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] cursor-pointer',
              active
                ? 'bg-white text-[#0F172A] font-semibold shadow-[0_1px_3px_rgba(15,23,42,0.1),0_0_0_1px_rgba(15,23,42,0.03)]'
                : 'text-[#54657E] font-medium hover:text-[#0F172A] hover:bg-white/50'
            )}
          >
            {item.icon && (
              <span
                className={cn(
                  'shrink-0 transition-colors duration-150',
                  active ? 'text-[#E03616]' : 'text-[#8393A7]'
                )}
              >
                {item.icon}
              </span>
            )}
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span
                className={cn(
                  'text-[11px] font-mono tabular-nums transition-colors duration-150',
                  active ? 'text-[#E03616]' : 'text-[#8393A7]'
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
