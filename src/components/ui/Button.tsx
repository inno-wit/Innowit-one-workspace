import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'destructive'
  | 'outline'
  | 'ghost'
  | 'link'
  | 'brandOrange';

export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  fullWidth?: boolean;
  isSelected?: boolean;
}

const variantStyles: Record<ButtonVariant, string> = {
  primary: 'bg-[#E03616] text-white hover:bg-[#C72E14] active:bg-[#A52512] border border-transparent shadow-sm',
  secondary: 'bg-[#1B2436] text-white border border-[#2D3A52] hover:bg-[#27334D] active:bg-[#2E3E5C]',
  destructive: 'bg-[#EF4444] text-white hover:bg-[#DC2626] active:bg-[#B91C1C] border border-transparent shadow-sm',
  outline: 'bg-transparent border border-[#D8E2EC] text-[#334155] hover:bg-[#F0F4F8] hover:border-[#C4D2E0] active:bg-[#E8EEF5]',
  ghost: 'bg-transparent text-[#475569] hover:bg-[#F0F4F8] hover:text-[#0F172A] active:bg-[#E8EEF5] border border-transparent',
  link: 'bg-transparent text-[#E03616] hover:text-[#C72E14] hover:underline underline-offset-2 border border-transparent p-0',
  brandOrange: 'bg-[#E03616] text-white font-semibold border border-[#C92F12]/40 shadow-sm hover:bg-[#C92E11] hover:shadow-md active:bg-[#B8280E]',
};

const selectedStyles: Record<ButtonVariant, string> = {
  primary: 'ring-2 ring-[#E03616]/30 ring-offset-1 bg-[#C92E11]',
  secondary: 'ring-2 ring-[#1B2436]/25 ring-offset-1 bg-[#141D2E]',
  destructive: 'ring-2 ring-[#B91C1C]/30 ring-offset-1 bg-[#9F1717]',
  outline: 'bg-[#1B2436] text-white border-[#1B2436]',
  ghost: 'bg-[#1B2436]/[0.08] text-[#0F172A] border-[#D8E2EC] font-semibold',
  link: '',
  brandOrange: 'ring-2 ring-[#E03616]/30 ring-offset-1 bg-[#C92E11]',
};

const sizeStyles: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'h-9 px-4 text-[13px] gap-2',
  lg: 'h-11 px-6 text-sm gap-2',
  icon: 'h-9 w-9 p-0',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({
    className,
    variant = 'primary',
    size = 'md',
    isLoading = false,
    leftIcon,
    rightIcon,
    fullWidth = false,
    isSelected = false,
    children,
    disabled,
    ...props
  }, ref) => {
    const isDisabled = disabled || isLoading;

    return (
      <button
        ref={ref}
        disabled={isDisabled}
        aria-busy={isLoading}
        className={cn(
          'inline-flex items-center justify-center rounded-md font-semibold transition-all duration-150',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E03616] focus-visible:ring-offset-2',
          'disabled:pointer-events-none disabled:opacity-40',
          'active:scale-[0.98]',
          'cursor-pointer',
          'whitespace-nowrap',
          variantStyles[variant],
          isSelected && selectedStyles[variant],
          sizeStyles[size],
          fullWidth && 'w-full',
          className
        )}
        {...props}
      >
        {isLoading && (
          <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
        )}
        {!isLoading && leftIcon && <span className="shrink-0">{leftIcon}</span>}
        <span className="truncate">{children}</span>
        {!isLoading && rightIcon && <span className="shrink-0">{rightIcon}</span>}
      </button>
    );
  }
);
Button.displayName = 'Button';