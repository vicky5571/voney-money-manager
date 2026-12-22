import type { ThemePresetId } from '@/lib/validations/theme';

export interface ResolvedThemeTokens {
  primary: string;
  primaryHover: string;
  primarySoft: string;
  primarySoftBorder: string;
  onPrimary: '#FFFFFF' | '#0F172A';
  gradFrom: string;
  gradVia: string;
  gradTo: string;
  glow1: string;
  glow2: string;
  glow3: string;
  glow4: string;
  glow5: string;
  glow6: string;
  metaColor: string;
  areaMid: string;
  ringRef: string;
  ringCursor: string;
}

export interface ThemePresetDefinition {
  id: ThemePresetId;
  label: string;
  tokens: ResolvedThemeTokens;
}

export const DEFAULT_THEME_PRESET_ID: ThemePresetId = 'emerald';

export const THEME_PRESETS: Record<ThemePresetId, ThemePresetDefinition> = {
  emerald: {
    id: 'emerald',
    label: 'Emerald Mint',
    tokens: {
      primary: '#00BC7D',
      primaryHover: '#00A877',
      primarySoft: '#ECFDF5',
      primarySoftBorder: '#D1FAE5',
      // Intentionally pinned white to preserve Voney's original Emerald hero card appearance.
      onPrimary: '#FFFFFF',
      gradFrom: '#00BC7D',
      gradVia: '#00D492',
      gradTo: '#46ECD5',
      glow1: '#6FF7CC',
      glow2: '#44EBCF',
      glow3: '#ADFA1F',
      glow4: '#C8FF5A',
      glow5: '#89F5A0',
      glow6: '#37D8C5',
      metaColor: '#059669',
      areaMid: '#059669',
      ringRef: '#6EE7B7',
      ringCursor: '#A7F3D0',
    },
  },
  ocean: {
    id: 'ocean',
    label: 'Ocean Cyan',
    tokens: {
      primary: '#0284C7',
      primaryHover: '#0369A1',
      primarySoft: '#F0F9FF',
      primarySoftBorder: '#BAE6FD',
      onPrimary: '#FFFFFF',
      gradFrom: '#0284C7',
      gradVia: '#0EA5E9',
      gradTo: '#22D3EE',
      glow1: '#67E8F9',
      glow2: '#38BDF8',
      glow3: '#A5F3FC',
      glow4: '#CFFAFE',
      glow5: '#7DD3FC',
      glow6: '#06B6D4',
      metaColor: '#0369A1',
      areaMid: '#0369A1',
      ringRef: '#7DD3FC',
      ringCursor: '#BAE6FD',
    },
  },
  indigo: {
    id: 'indigo',
    label: 'Royal Indigo',
    tokens: {
      primary: '#4F46E5',
      primaryHover: '#4338CA',
      primarySoft: '#EEF2FF',
      primarySoftBorder: '#C7D2FE',
      onPrimary: '#FFFFFF',
      gradFrom: '#4F46E5',
      gradVia: '#6366F1',
      gradTo: '#818CF8',
      glow1: '#A5B4FC',
      glow2: '#818CF8',
      glow3: '#38BDF8',
      glow4: '#BAE6FD',
      glow5: '#93C5FD',
      glow6: '#6366F1',
      metaColor: '#4338CA',
      areaMid: '#4338CA',
      ringRef: '#A5B4FC',
      ringCursor: '#C7D2FE',
    },
  },
  sunset: {
    id: 'sunset',
    label: 'Sunset Coral',
    tokens: {
      primary: '#EA580C',
      primaryHover: '#C2410C',
      primarySoft: '#FFF7ED',
      primarySoftBorder: '#FED7AA',
      onPrimary: '#FFFFFF',
      gradFrom: '#EA580C',
      gradVia: '#F97316',
      gradTo: '#FB923C',
      glow1: '#FDBA74',
      glow2: '#FB7185',
      glow3: '#FDE047',
      glow4: '#FEF08A',
      glow5: '#FCA5A5',
      glow6: '#F97316',
      metaColor: '#C2410C',
      areaMid: '#C2410C',
      ringRef: '#FDBA74',
      ringCursor: '#FED7AA',
    },
  },
  violet: {
    id: 'violet',
    label: 'Violet Pulse',
    tokens: {
      primary: '#7C3AED',
      primaryHover: '#6D28D9',
      primarySoft: '#F5F3FF',
      primarySoftBorder: '#DDD6FE',
      onPrimary: '#FFFFFF',
      gradFrom: '#7C3AED',
      gradVia: '#8B5CF6',
      gradTo: '#C084FC',
      glow1: '#D8B4FE',
      glow2: '#A78BFA',
      glow3: '#F472B6',
      glow4: '#FBCFE8',
      glow5: '#C4B5FD',
      glow6: '#8B5CF6',
      metaColor: '#6D28D9',
      areaMid: '#6D28D9',
      ringRef: '#C4B5FD',
      ringCursor: '#DDD6FE',
    },
  },
  graphite: {
    id: 'graphite',
    label: 'Graphite Slate',
    tokens: {
      primary: '#334155',
      primaryHover: '#1E293B',
      primarySoft: '#F1F5F9',
      primarySoftBorder: '#CBD5E1',
      onPrimary: '#FFFFFF',
      gradFrom: '#334155',
      gradVia: '#475569',
      gradTo: '#64748B',
      glow1: '#CBD5E1',
      glow2: '#94A3B8',
      glow3: '#38BDF8',
      glow4: '#BAE6FD',
      glow5: '#7DD3FC',
      glow6: '#64748B',
      metaColor: '#1E293B',
      areaMid: '#1E293B',
      ringRef: '#94A3B8',
      ringCursor: '#CBD5E1',
    },
  },
};

export const THEME_PRESET_LIST: ThemePresetDefinition[] = Object.values(THEME_PRESETS);
