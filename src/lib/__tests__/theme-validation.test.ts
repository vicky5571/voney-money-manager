import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  THEME_PRESET_IDS,
  hexColorSchema,
  themeConfigSchema,
  parseThemeCookieValue,
  serializeThemeCookieValue,
} from '@/lib/validations/theme';

describe('theme validation schemas & cookie helpers', () => {
  it('accepts all 6 curated preset IDs', () => {
    assert.deepEqual(THEME_PRESET_IDS, [
      'emerald',
      'ocean',
      'indigo',
      'sunset',
      'violet',
      'graphite',
    ]);

    for (const presetId of THEME_PRESET_IDS) {
      const parsed = themeConfigSchema.safeParse({
        mode: 'preset',
        presetId,
        updatedAt: 1700000000000,
      });
      assert.equal(parsed.success, true, `Expected preset ${presetId} to pass`);
    }
  });

  it('normalizes lowercase hex codes and rejects malformed hex inputs', () => {
    const valid = hexColorSchema.safeParse('  #00bc7d  ');
    assert.equal(valid.success, true);
    if (valid.success) {
      assert.equal(valid.data, '#00BC7D');
    }

    for (const bad of ['#fff', '00BC7D', '#ZZZZZZ', '#00BC7DAA', 'red', '']) {
      assert.equal(hexColorSchema.safeParse(bad).success, false, `Expected ${bad} to fail`);
    }
  });

  it('validates custom mode configs and defaults presetId to emerald', () => {
    const parsed = themeConfigSchema.safeParse({
      mode: 'custom',
      custom: {
        primary: '#0284c7',
        gradientEnd: '#22d3ee',
        glowAccent: '#38bdf8',
      },
      updatedAt: 42,
    });
    assert.equal(parsed.success, true);
    if (parsed.success && parsed.data.mode === 'custom') {
      assert.equal(parsed.data.presetId, 'emerald');
      assert.equal(parsed.data.custom.primary, '#0284C7');
      assert.equal(parsed.data.custom.gradientEnd, '#22D3EE');
      assert.equal(parsed.data.custom.glowAccent, '#38BDF8');
    }
  });

  it('rejects unknown preset IDs and negative/non-integer timestamps', () => {
    assert.equal(
      themeConfigSchema.safeParse({ mode: 'preset', presetId: 'neon', updatedAt: 10 }).success,
      false,
    );
    assert.equal(
      themeConfigSchema.safeParse({ mode: 'preset', presetId: 'ocean', updatedAt: -1 }).success,
      false,
    );
    assert.equal(
      themeConfigSchema.safeParse({ mode: 'preset', presetId: 'ocean', updatedAt: 1.5 }).success,
      false,
    );
  });

  it('round-trips cookie serialization and safely rejects corrupt or oversized values', () => {
    const sample = {
      mode: 'custom' as const,
      presetId: 'ocean' as const,
      custom: {
        primary: '#0284C7',
        gradientEnd: '#22D3EE',
        glowAccent: '#38BDF8',
      },
      updatedAt: 1700000000123,
    };

    const serialized = serializeThemeCookieValue(sample);
    assert.ok(serialized.length <= 512);
    assert.deepEqual(parseThemeCookieValue(serialized), sample);

    assert.equal(parseThemeCookieValue(undefined), null);
    assert.equal(parseThemeCookieValue(''), null);
    assert.equal(parseThemeCookieValue('%E0%A4%A'), null);
    assert.equal(parseThemeCookieValue('{bad-json'), null);
    assert.equal(
      parseThemeCookieValue(
        encodeURIComponent(JSON.stringify({ mode: 'preset', presetId: 'nope', updatedAt: 1 })),
      ),
      null,
    );
    assert.equal(parseThemeCookieValue('x'.repeat(513)), null);
  });
});
