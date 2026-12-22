'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, RotateCcw, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTheme } from '@/lib/hooks/use-theme';
import { hexColorSchema, type ThemePresetId } from '@/lib/validations/theme';
import { DEFAULT_THEME_PRESET_ID, THEME_PRESET_LIST } from '@/lib/theme/presets';
import {
  getThemeDisplayLabel,
  resolveOnPrimary,
  resolveThemeTokens,
} from '@/lib/theme/color-math';
import { ThemePreviewCard } from '@/components/theme-preview-card';
import { ThemeCustomControls } from '@/components/theme-custom-controls';

interface ThemeEditorSheetProps {
  isOpen: boolean;
  onClose: () => void;
}

const OFFLINE_NOTICE = 'Saved on this device — will sync when online.';

function isOutsideDialog(e: React.PointerEvent<HTMLDialogElement>, el: HTMLDialogElement): boolean {
  const r = el.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
}

function ThemeEditorBody({ titleId, onClose }: { titleId: string; onClose: () => void }) {
  const { config, tokens, applyPreset, applyCustom, resetTheme } = useTheme();
  const [primaryInput, setPrimaryInput] = useState(() => tokens.primary);
  const [gradEndInput, setGradEndInput] = useState(() => tokens.gradTo);
  const [glowInput, setGlowInput] = useState(() => tokens.glow2);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const parsedCustom = useMemo(() => {
    const p = hexColorSchema.safeParse(primaryInput);
    const g = hexColorSchema.safeParse(gradEndInput);
    const a = hexColorSchema.safeParse(glowInput);
    if (!p.success || !g.success || !a.success) return null;
    return { primary: p.data, gradientEnd: g.data, glowAccent: a.data };
  }, [primaryInput, gradEndInput, glowInput]);

  const isDraftChangedFromTokens =
    parsedCustom !== null &&
    (parsedCustom.primary !== tokens.primary ||
      parsedCustom.gradientEnd !== tokens.gradTo ||
      parsedCustom.glowAccent !== tokens.glow2);

  const previewTokens = useMemo(
    () =>
      isDraftChangedFromTokens && parsedCustom
        ? resolveThemeTokens({ mode: 'custom', presetId: config?.presetId ?? DEFAULT_THEME_PRESET_ID, custom: parsedCustom, updatedAt: 0 })
        : tokens,
    [isDraftChangedFromTokens, parsedCustom, config?.presetId, tokens],
  );

  const contrast = useMemo(
    () => (isDraftChangedFromTokens && parsedCustom ? resolveOnPrimary(parsedCustom.primary, parsedCustom.gradientEnd) : null),
    [isDraftChangedFromTokens, parsedCustom],
  );

  const isDefaultActive =
    config === null || (config.mode === 'preset' && config.presetId === DEFAULT_THEME_PRESET_ID);
  const matchesSavedCustom =
    config?.mode === 'custom' &&
    parsedCustom !== null &&
    config.custom.primary === parsedCustom.primary &&
    config.custom.gradientEnd === parsedCustom.gradientEnd &&
    config.custom.glowAccent === parsedCustom.glowAccent;

  const handlePresetTap = async (presetId: ThemePresetId) => {
    const preset = THEME_PRESET_LIST.find((p) => p.id === presetId);
    if (preset) {
      setPrimaryInput(preset.tokens.primary);
      setGradEndInput(preset.tokens.gradTo);
      setGlowInput(preset.tokens.glow2);
    }
    setIsBusy(true);
    const res = await applyPreset(presetId);
    setStatusMsg(res.synced ? `${preset?.label ?? 'Theme'} applied` : OFFLINE_NOTICE);
    setIsBusy(false);
  };

  const handleApplyCustom = async () => {
    if (!parsedCustom) return;
    setIsBusy(true);
    const res = await applyCustom(parsedCustom, config?.presetId ?? DEFAULT_THEME_PRESET_ID);
    setStatusMsg(res.synced ? 'Custom theme saved' : OFFLINE_NOTICE);
    setIsBusy(false);
    if (res.synced) onClose();
  };

  const handleReset = async () => {
    const def = THEME_PRESET_LIST.find((p) => p.id === DEFAULT_THEME_PRESET_ID);
    if (def) {
      setPrimaryInput(def.tokens.primary);
      setGradEndInput(def.tokens.gradTo);
      setGlowInput(def.tokens.glow2);
    }
    setIsBusy(true);
    const res = await resetTheme();
    setStatusMsg(res.synced ? 'Theme reset to default' : OFFLINE_NOTICE);
    setIsBusy(false);
  };

  const previewLabel = isDraftChangedFromTokens ? 'Draft' : getThemeDisplayLabel(config);

  return (
    <div className="max-h-[88dvh] overflow-y-auto p-5 space-y-5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 id={titleId} className="text-base font-bold text-gray-900">Color Theme</h1>
          <p className="text-xs text-gray-500">Brand cards, nav ring, charts & primary buttons</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] min-w-[44px] -mr-2 rounded-xl text-gray-500 hover:bg-gray-100 flex items-center justify-center cursor-pointer"
          aria-label="Close color theme editor"
        >
          <X size={20} />
        </button>
      </div>

      <ThemePreviewCard tokens={previewTokens} label={previewLabel} />

      <div className="space-y-2">
        <h2 className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
          Curated Presets
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {THEME_PRESET_LIST.map((preset) => {
            const isActive =
              (config === null && preset.id === DEFAULT_THEME_PRESET_ID) ||
              (config?.mode === 'preset' && config.presetId === preset.id);
            return (
              <button
                key={preset.id}
                type="button"
                disabled={isBusy}
                onClick={() => void handlePresetTap(preset.id)}
                className={cn(
                  'relative min-h-[44px] rounded-2xl border p-2.5 text-left transition-all cursor-pointer disabled:opacity-60',
                  isActive
                    ? 'border-brand-primary ring-2 ring-brand-primary/25 bg-brand-soft/60'
                    : 'border-gray-200 hover:border-gray-300 bg-white',
                )}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex -space-x-1">
                    {[preset.tokens.gradFrom, preset.tokens.gradTo, preset.tokens.glow2].map(
                      (hex, i) => (
                        <span
                          key={i}
                          className="w-4 h-4 rounded-full border border-white shadow-xs"
                          style={{ backgroundColor: hex }}
                        />
                      ),
                    )}
                  </div>
                  {isActive && (
                    <span className="w-4 h-4 rounded-full bg-brand-primary text-brand-on-primary flex items-center justify-center">
                      <Check size={10} strokeWidth={3} />
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-bold text-gray-900 block leading-tight">
                  {preset.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <ThemeCustomControls
        primaryInput={primaryInput}
        gradEndInput={gradEndInput}
        glowInput={glowInput}
        tokens={tokens}
        isValid={parsedCustom !== null}
        contrast={contrast}
        disabled={isBusy || !parsedCustom || matchesSavedCustom || !isDraftChangedFromTokens}
        onChangePrimary={setPrimaryInput}
        onChangeGradEnd={setGradEndInput}
        onChangeGlow={setGlowInput}
        onApply={() => void handleApplyCustom()}
      />

      {statusMsg && (
        <p className="text-center text-[11px] font-semibold text-gray-600" role="status">
          {statusMsg}
        </p>
      )}

      <button
        type="button"
        onClick={() => void handleReset()}
        disabled={isBusy || isDefaultActive}
        className="w-full min-h-[44px] rounded-xl border border-gray-200 bg-gray-50 hover:bg-gray-100 text-gray-700 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-45 cursor-pointer"
      >
        <RotateCcw size={14} /> Reset to Default
      </button>
    </div>
  );
}

/** Modal bottom-sheet for selecting curated brand presets or custom hex colors. */
export function ThemeEditorSheet({ isOpen, onClose }: ThemeEditorSheetProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) dialog.showModal();
    if (!isOpen && dialog.open) dialog.close();
  }, [isOpen]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      onPointerDown={(e) => {
        const el = dialogRef.current;
        if (!el || 'closedBy' in HTMLDialogElement.prototype) return;
        pressedOutsideRef.current = isOutsideDialog(e, el);
      }}
      onPointerUp={(e) => {
        const el = dialogRef.current;
        if (!el || 'closedBy' in HTMLDialogElement.prototype) return;
        if (pressedOutsideRef.current && isOutsideDialog(e, el)) el.close();
        pressedOutsideRef.current = false;
      }}
      className="mt-auto mb-0 sm:my-auto mx-auto w-full max-w-[430px] max-h-[90dvh] rounded-t-3xl sm:rounded-3xl bg-white p-0 shadow-2xl border border-gray-100 overflow-hidden"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {isOpen && <ThemeEditorBody titleId={titleId} onClose={onClose} />}
    </dialog>
  );
}
