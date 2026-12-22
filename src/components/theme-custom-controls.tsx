'use client';

import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { hexColorSchema } from '@/lib/validations/theme';
import type { OnPrimaryResolution } from '@/lib/theme/color-math';
import type { ResolvedThemeTokens } from '@/lib/theme/presets';

interface ThemeCustomControlsProps {
  primaryInput: string;
  gradEndInput: string;
  glowInput: string;
  tokens: ResolvedThemeTokens;
  isValid: boolean;
  contrast: OnPrimaryResolution | null;
  disabled: boolean;
  onChangePrimary: (val: string) => void;
  onChangeGradEnd: (val: string) => void;
  onChangeGlow: (val: string) => void;
  onApply: () => void;
}

/** Custom 3-color picker controls with hex validation and WCAG contrast guidance. */
export function ThemeCustomControls({
  primaryInput,
  gradEndInput,
  glowInput,
  tokens,
  isValid,
  contrast,
  disabled,
  onChangePrimary,
  onChangeGradEnd,
  onChangeGlow,
  onApply,
}: ThemeCustomControlsProps) {
  const fields = [
    {
      id: 'theme-primary',
      label: 'Primary',
      value: primaryInput,
      fallback: tokens.primary,
      onChange: onChangePrimary,
    },
    {
      id: 'theme-grad-end',
      label: 'Gradient End',
      value: gradEndInput,
      fallback: tokens.gradTo,
      onChange: onChangeGradEnd,
    },
    {
      id: 'theme-glow',
      label: 'Glow Accent',
      value: glowInput,
      fallback: tokens.glow2,
      onChange: onChangeGlow,
    },
  ];

  return (
    <div className="space-y-2.5">
      <h2 className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
        Custom Override
      </h2>
      <div className="space-y-2">
        {fields.map((field) => {
          const valid = hexColorSchema.safeParse(field.value);
          return (
            <div key={field.id} className="flex items-center gap-2.5">
              <label
                htmlFor={field.id}
                className="text-xs font-semibold text-gray-700 w-24 shrink-0"
              >
                {field.label}
              </label>
              <input
                type="color"
                aria-label={`${field.label} color picker`}
                value={valid.success ? valid.data : field.fallback}
                onChange={(e) => field.onChange(e.target.value.toUpperCase())}
                className="h-11 w-11 shrink-0 rounded-xl border border-gray-200 bg-white p-1 cursor-pointer"
              />
              <input
                id={field.id}
                type="text"
                maxLength={7}
                value={field.value}
                onChange={(e) => field.onChange(e.target.value.toUpperCase())}
                className={cn(
                  'flex-1 min-h-[44px] px-3 rounded-xl border bg-gray-50 font-mono text-xs font-semibold text-gray-900 focus:outline-none focus:ring-2',
                  valid.success
                    ? 'border-gray-200 focus:ring-brand-primary'
                    : 'border-red-400 focus:ring-red-400',
                )}
              />
            </div>
          );
        })}
      </div>
      {!isValid && (
        <p className="text-[11px] font-medium text-red-600">
          Enter valid 6-digit hex colors (e.g. #00BC7D).
        </p>
      )}
      {contrast?.isLowContrast && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] font-medium text-amber-900">
          <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
          <span>
            {contrast.color === '#0F172A'
              ? 'Low contrast with white text — dark text will be used automatically for readability.'
              : 'Low contrast on gradient — consider darkening Primary or Gradient End for readability.'}
          </span>
        </div>
      )}
      <button
        type="button"
        onClick={onApply}
        disabled={disabled}
        className="w-full min-h-[44px] rounded-xl bg-brand-primary hover:bg-brand-primary-hover text-brand-on-primary text-xs font-bold shadow-xs transition-all disabled:opacity-50 cursor-pointer"
      >
        Apply Custom Theme
      </button>
    </div>
  );
}
