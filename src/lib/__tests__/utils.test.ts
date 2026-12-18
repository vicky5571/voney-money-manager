import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  toCents,
  fromCents,
  sumAmounts,
  formatCurrency,
  getMonthKeyFromDateString,
  getJakartaDateParts,
  getJakartaToday,
  getDaysInCalendarMonth,
  getJakartaMonthRange,
  addDaysToDateString,
  diffCalendarDays,
  formatCalendarDate,
  formatDate,
  getGreeting,
  generateUuid,
  cn,
} from '../utils';

describe('Core Utility Functions Smoke Test', () => {
  it('toCents converts decimal strings and numbers to integer cents without floating drift', () => {
    assert.equal(toCents('12450.50'), 1245050);
    assert.equal(toCents(12450.5), 1245050);
    assert.equal(toCents('-350.25'), -35025);
    assert.equal(toCents('0'), 0);
  });

  it('fromCents converts integer cents back to two-decimal string format', () => {
    assert.equal(fromCents(1245050), '12450.50');
    assert.equal(fromCents(-35025), '-350.25');
    assert.equal(fromCents(0), '0.00');
  });

  it('sumAmounts accurately sums mixed numbers and decimal strings via cents', () => {
    const total = sumAmounts(['100.10', '200.20', 300.30, '-50.10']);
    assert.equal(total, 550.5);
  });

  it('formatCurrency formats Indonesian Rupiah correctly with fallback for NaN', () => {
    const formatted = formatCurrency(50000);
    assert.ok(formatted.includes('50.000'));
    assert.equal(formatCurrency(NaN), 'Rp 0');
  });

  it('getMonthKeyFromDateString extracts M-YYYY without timezone distortion', () => {
    assert.equal(getMonthKeyFromDateString('2026-10-06'), '10-2026');
    assert.equal(getMonthKeyFromDateString('2025-01-01'), '1-2025');
  });

  it('generateUuid creates valid RFC 4122 v4 UUID strings', () => {
    const id = generateUuid();
    assert.match(
      id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
  });

  it('cn properly merges and resolves conflicting Tailwind utility classes', () => {
    assert.equal(cn('px-2 py-1', 'px-4'), 'py-1 px-4');
    assert.equal(cn('text-red-500', undefined, null, false && 'hidden', 'text-green-500'), 'text-green-500');
  });

  it('computes Asia/Jakarta date parts and today string across UTC midnight boundary', () => {
    // 2026-12-31 18:00:00 UTC == 2027-01-01 01:00:00 Asia/Jakarta (UTC+7)
    const utcNewYearsEve = new Date('2026-12-31T18:00:00.000Z');
    assert.deepEqual(getJakartaDateParts(utcNewYearsEve), {
      year: 2027,
      month: 1,
      day: 1,
    });
    assert.equal(getJakartaToday(utcNewYearsEve), '2027-01-01');
  });

  it('computes Jakarta month ranges and calendar day counts accurately including leap years', () => {
    const utcBoundary = new Date('2026-02-28T17:30:00.000Z'); // 2026-03-01 00:30 WIB
    assert.deepEqual(getJakartaMonthRange(undefined, undefined, utcBoundary), {
      month: 3,
      year: 2026,
      startDate: '2026-03-01',
      endDate: '2026-03-31',
      daysInMonth: 31,
    });
    assert.equal(getDaysInCalendarMonth(2024, 2), 29);
    assert.equal(getDaysInCalendarMonth(2026, 2), 28);
  });

  it('performs calendar date arithmetic and diffs without timezone/DST drift', () => {
    assert.equal(addDaysToDateString('2026-12-31', 1), '2027-01-01');
    assert.equal(addDaysToDateString('2027-01-01', -1), '2026-12-31');
    assert.equal(diffCalendarDays('2026-12-18', '2026-12-25'), 7);
    assert.equal(diffCalendarDays('2026-12-25', '2026-12-18'), -7);
    assert.equal(formatCalendarDate('2026-12-18', { month: 'short', day: 'numeric', year: 'numeric' }), 'Dec 18, 2026');
  });

  it('formats Today/Yesterday relative to Asia/Jakarta and resolves midnight greeting cleanly', () => {
    const ref = new Date('2026-12-18T18:00:00.000Z'); // 2026-12-19 01:00 WIB
    assert.equal(formatDate('2026-12-19', ref), 'Today');
    assert.equal(formatDate('2026-12-18', ref), 'Yesterday');
    assert.equal(formatDate('2026-12-15', ref), 'Dec 15, 2026');
    assert.equal(getGreeting(new Date('2026-12-18T17:15:00.000Z')), 'Good night'); // 00:15 WIB
  });
});
