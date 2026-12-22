import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  hexToRgb,
  rgbToHex,
  mixHex,
  getRelativeLuminance,
  getContrastRatio,
  resolveOnPrimary,
  resolveThemeTokens,
  tokensToCssVars,
} from '@/lib/theme/color-math';
import { DEFAULT_THEME_PRESET_ID, THEME_PRESETS } from '@/lib/theme/presets';

const EXPECTED_CSS_VAR_KEYS = [
  '--brand-primary',
  '--brand-primary-hover',
  '--brand-primary-soft',
  '--brand-primary-soft-border',
  '--brand-on-primary',
  '--brand-grad-from',
  '--brand-grad-via',
  '--brand-grad-to',
  '--brand-glow-1',
  '--brand-glow-2',
  '--brand-glow-3',
  '--brand-glow-4',
  '--brand-glow-5',
  '--brand-glow-6',
  '--brand-meta-color',
  '--brand-area-mid',
  '--brand-ring-ref',
  '--brand-ring-cursor',
];

describe('theme presets & pure color math', () => {
  it('returns exact default Voney hexes for null and emerald preset', () => {
    assert.equal(DEFAULT_THEME_PRESET_ID, 'emerald');
    const nullTokens = resolveThemeTokens(null);
    const emeraldTokens = resolveThemeTokens({
      mode: 'preset',
      presetId: 'emerald',
      updatedAt: 0,
    });

    assert.deepEqual(nullTokens, emeraldTokens);
    assert.equal(nullTokens.primary, '#00BC7D');
    assert.equal(nullTokens.gradFrom, '#00BC7D');
    assert.equal(nullTokens.gradVia, '#00D492');
    assert.equal(nullTokens.gradTo, '#46ECD5');
    assert.equal(nullTokens.glow1, '#6FF7CC');
    assert.equal(nullTokens.glow2, '#44EBCF');
    assert.equal(nullTokens.glow3, '#ADFA1F');
    assert.equal(nullTokens.glow4, '#C8FF5A');
    assert.equal(nullTokens.glow5, '#89F5A0');
    assert.equal(nullTokens.glow6, '#37D8C5');
    assert.equal(nullTokens.metaColor, '#059669');
    assert.equal(nullTokens.areaMid, '#059669');
    assert.equal(nullTokens.ringRef, '#6EE7B7');
    assert.equal(nullTokens.ringCursor, '#A7F3D0');
    assert.equal(nullTokens.onPrimary, '#0F172A');
  });

  it('defines all 6 curated presets with onPrimary matching resolveOnPrimary', () => {
    assert.deepEqual(Object.keys(THEME_PRESETS), [
      'emerald',
      'ocean',
      'indigo',
      'sunset',
      'violet',
      'graphite',
    ]);
    assert.equal(THEME_PRESETS.emerald.tokens.onPrimary, '#0F172A');
    assert.equal(THEME_PRESETS.ocean.tokens.onPrimary, '#0F172A');
    assert.equal(THEME_PRESETS.indigo.tokens.onPrimary, '#FFFFFF');
    assert.equal(THEME_PRESETS.sunset.tokens.onPrimary, '#0F172A');
    assert.equal(THEME_PRESETS.violet.tokens.onPrimary, '#0F172A');
    assert.equal(THEME_PRESETS.graphite.tokens.onPrimary, '#FFFFFF');
    for (const preset of Object.values(THEME_PRESETS)) {
      const resolved = resolveOnPrimary(preset.tokens.primary, preset.tokens.gradTo);
      assert.equal(preset.tokens.onPrimary, resolved.color, `Mismatch on preset ${preset.id}`);
    }
  });

  it('computes hex conversions, linear mix, WCAG luminance, and contrast accurately', () => {
    assert.deepEqual(hexToRgb('#00BC7D'), { r: 0, g: 188, b: 125 });
    assert.equal(rgbToHex({ r: 0, g: 188, b: 125 }), '#00BC7D');
    assert.equal(mixHex('#000000', '#FFFFFF', 0.5), '#808080');
    assert.equal(mixHex('#000000', '#FFFFFF', -1), '#000000');
    assert.equal(mixHex('#000000', '#FFFFFF', 2), '#FFFFFF');
    assert.ok(Math.abs(getRelativeLuminance('#FFFFFF') - 1) < 0.001);
    assert.ok(Math.abs(getRelativeLuminance('#000000') - 0) < 0.001);
    assert.ok(Math.abs(getContrastRatio('#FFFFFF', '#000000') - 21) < 0.01);
  });

  it('flips onPrimary to #0F172A with isLowContrast for bright custom themes', () => {
    const bright = resolveOnPrimary('#FDE047', '#FEF08A');
    assert.equal(bright.color, '#0F172A');
    assert.equal(bright.isLowContrast, true);
    assert.ok(bright.minWhiteContrast < 4.5);

    const dark = resolveOnPrimary('#4F46E5', '#4338CA');
    assert.equal(dark.color, '#FFFFFF');
    assert.equal(dark.isLowContrast, false);
  });

  it('derives custom tokens deterministically and emits only allowlisted CSS vars', () => {
    const tokens = resolveThemeTokens({
      mode: 'custom',
      presetId: 'emerald',
      custom: {
        primary: '#FDE047',
        gradientEnd: '#FEF08A',
        glowAccent: '#F97316',
      },
      updatedAt: 100,
    });

    assert.equal(tokens.primary, '#FDE047');
    assert.equal(tokens.gradFrom, '#FDE047');
    assert.equal(tokens.gradVia, mixHex('#FDE047', '#FEF08A', 0.5));
    assert.equal(tokens.gradTo, '#FEF08A');
    assert.equal(tokens.glow2, '#F97316');
    assert.equal(tokens.onPrimary, '#0F172A');
    assert.equal(tokens.metaColor, mixHex('#FDE047', '#000000', 0.12));

    const vars = tokensToCssVars(tokens);
    assert.deepEqual(Object.keys(vars).sort(), [...EXPECTED_CSS_VAR_KEYS].sort());
    assert.equal(vars['--brand-on-primary'], '#0F172A');
    assert.equal(vars['--brand-glow-2'], '#F97316');
  });
});
