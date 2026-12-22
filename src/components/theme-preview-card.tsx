'use client';

import { House } from 'lucide-react';
import type { ResolvedThemeTokens } from '@/lib/theme/presets';

interface ThemePreviewCardProps {
  tokens: ResolvedThemeTokens;
  label: string;
}

/** Live miniature preview of the balance hero card and active bottom-nav glow ring. */
export function ThemePreviewCard({ tokens, label }: ThemePreviewCardProps) {
  const ringGradient = `conic-gradient(from 220deg, ${tokens.glow1} 0%, ${tokens.glow2} 16%, ${tokens.glow3} 33%, ${tokens.glow4} 50%, ${tokens.glow5} 66%, ${tokens.glow6} 82%, ${tokens.glow1} 100%)`;

  return (
    <div className="flex items-center gap-3 rounded-2xl bg-gray-50 p-3 border border-gray-100">
      <div
        className="flex-1 min-w-0 rounded-2xl p-3.5 shadow-sm transition-all"
        style={{
          background: `linear-gradient(135deg, ${tokens.gradFrom}, ${tokens.gradVia}, ${tokens.gradTo})`,
          color: tokens.onPrimary,
        }}
      >
        <p className="text-[10px] font-semibold uppercase tracking-wider opacity-80">
          Preview • {label}
        </p>
        <p className="text-lg font-extrabold tracking-tight mt-0.5 truncate">
          Rp 12.500.000
        </p>
        <span
          className="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider"
          style={{
            backgroundColor:
              tokens.onPrimary === '#0F172A' ? 'rgb(15 23 42 / 0.12)' : 'rgb(255 255 255 / 0.22)',
          }}
        >
          Hero Card
        </span>
      </div>

      <div className="relative h-[58px] w-[58px] aspect-square shrink-0 rounded-[18px] p-[2px] overflow-hidden shadow-xs">
        <span
          aria-hidden="true"
          className="absolute inset-[-60%] origin-center animate-gold-spin"
          style={{ background: ringGradient }}
        />
        <span className="relative z-10 flex flex-col items-center justify-center w-full h-full rounded-[15px] bg-white">
          <House size={18} strokeWidth={2.5} style={{ color: tokens.primary }} />
          <span
            className="text-[8px] font-bold leading-none mt-0.5"
            style={{ color: tokens.primary }}
          >
            Home
          </span>
        </span>
      </div>
    </div>
  );
}
