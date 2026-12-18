import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/** Merge Tailwind classes with clsx */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Parse decimal(12,2) string safely to integer cents — no float drift */
export function toCents(amount: string | number): number {
  const s = typeof amount === "number" ? amount.toFixed(2) : amount.trim();
  const sign = s.startsWith("-") ? -1 : 1;
  const abs = sign === -1 ? s.slice(1) : s;
  const [i, d = ""] = abs.split(".");
  return sign * (Number(i) * 100 + Number((d + "00").slice(0, 2)));
}

export function fromCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Generate standard RFC 4122 v4 UUID with fallback */
export function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** Format as currency. Accepts number or decimal string. Example: formatCurrency("12450.50") => 'Rp 12.451' */
export function formatCurrency(amount: number | string): string {
  const n = typeof amount === "string" ? Number(amount) : amount;
  if (Number.isNaN(n)) return "Rp 0";
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    minimumFractionDigits: 0,
  }).format(n);
}

/** Sum decimal strings without float drift via cents */
export function sumAmounts(amounts: (string | number)[]): number {
  return amounts.reduce<number>((acc, a) => acc + toCents(a), 0) / 100;
}

export const APP_TIMEZONE = "Asia/Jakarta";

const CALENDAR_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse a "YYYY-MM-DD" calendar date string into numeric parts without timezone conversion. */
export function parseCalendarDateParts(dateStr: string): {
  year: number;
  month: number;
  day: number;
} | null {
  const match = CALENDAR_DATE_RE.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

/** Get current calendar date parts (year, month 1-12, day 1-31) in Asia/Jakarta. */
export function getJakartaDateParts(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);
  return { year, month, day };
}

/** Get today's "YYYY-MM-DD" calendar date string in Asia/Jakarta. */
export function getJakartaToday(date: Date = new Date()): string {
  const { year, month, day } = getJakartaDateParts(date);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Return the number of days in a Gregorian calendar month (1-12) without local-TZ drift. */
export function getDaysInCalendarMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Compute start/end "YYYY-MM-DD" boundaries for a month in Asia/Jakarta. */
export function getJakartaMonthRange(
  month?: number,
  year?: number,
  referenceDate: Date = new Date(),
): {
  month: number;
  year: number;
  startDate: string;
  endDate: string;
  daysInMonth: number;
} {
  const current = getJakartaDateParts(referenceDate);
  const targetYear = year ?? current.year;
  const targetMonth = month ?? current.month;
  const daysInMonth = getDaysInCalendarMonth(targetYear, targetMonth);
  const paddedMonth = String(targetMonth).padStart(2, "0");
  return {
    month: targetMonth,
    year: targetYear,
    startDate: `${targetYear}-${paddedMonth}-01`,
    endDate: `${targetYear}-${paddedMonth}-${String(daysInMonth).padStart(2, "0")}`,
    daysInMonth,
  };
}

/** Add or subtract days on a "YYYY-MM-DD" calendar date without DST/timezone drift. */
export function addDaysToDateString(dateStr: string, days: number): string {
  const parts = parseCalendarDateParts(dateStr);
  if (!parts) return getJakartaToday();
  const utc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, "0")}-${String(utc.getUTCDate()).padStart(2, "0")}`;
}

/** Return exact calendar day difference (endDate - startDate) between two "YYYY-MM-DD" strings. */
export function diffCalendarDays(startDateStr: string, endDateStr: string): number {
  const start = parseCalendarDateParts(startDateStr);
  const end = parseCalendarDateParts(endDateStr);
  if (!start || !end) return 0;
  const startMs = Date.UTC(start.year, start.month - 1, start.day);
  const endMs = Date.UTC(end.year, end.month - 1, end.day);
  return Math.round((endMs - startMs) / 86_400_000);
}

/** Format a "YYYY-MM-DD" calendar date without viewer/server timezone shifts. */
export function formatCalendarDate(
  dateStr: string,
  options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    year: "numeric",
  },
  locale = "en-US",
): string {
  const parts = parseCalendarDateParts(dateStr);
  if (!parts) return dateStr;
  const utcDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  return new Intl.DateTimeFormat(locale, {
    ...options,
    timeZone: "UTC",
  }).format(utcDate);
}

/** Extract month-year key ("M-YYYY") directly from "YYYY-MM-DD" string without UTC/local timezone shifts */
export function getMonthKeyFromDateString(dateStr: string): string {
  const parts = parseCalendarDateParts(dateStr);
  if (parts) {
    return `${parts.month}-${parts.year}`;
  }
  const splitParts = dateStr.split("-");
  if (splitParts.length >= 2) {
    const year = parseInt(splitParts[0], 10);
    const month = parseInt(splitParts[1], 10);
    if (!isNaN(year) && !isNaN(month)) {
      return `${month}-${year}`;
    }
  }
  const { month, year } = getJakartaDateParts(new Date(dateStr));
  return `${month}-${year}`;
}

/** Get time-based greeting based on location/timezone */
export function getGreeting(
  date: Date = new Date(),
  timeZone: string = APP_TIMEZONE,
): string {
  let hour: number;
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      hourCycle: "h23",
      timeZone,
    });
    hour = Number(formatter.format(date));
  } catch {
    hour = date.getHours();
  }

  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 17) return "Good afternoon";
  if (hour >= 17 && hour < 21) return "Good evening";
  return "Good night";
}

/** Format date relative to today in Asia/Jakarta */
export function formatDate(
  date: Date | string,
  referenceDate: Date = new Date(),
): string {
  const todayStr = getJakartaToday(referenceDate);
  const yesterdayStr = addDaysToDateString(todayStr, -1);

  if (typeof date === "string" && CALENDAR_DATE_RE.test(date.trim())) {
    const normalized = date.trim();
    if (normalized === todayStr) return "Today";
    if (normalized === yesterdayStr) return "Yesterday";
    return formatCalendarDate(normalized);
  }

  const d = typeof date === "string" ? new Date(date) : date;
  const dateStr = getJakartaToday(d);
  if (dateStr === todayStr) return "Today";
  if (dateStr === yesterdayStr) return "Yesterday";

  return new Intl.DateTimeFormat("en-US", {
    timeZone: APP_TIMEZONE,
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(d);
}

const CATEGORY_ORDER_KEY = "voney_category_order";
const ACCOUNT_ORDER_KEY = "voney_account_order";

let cachedCategoryOrder: string[] | null = null;
let cachedAccountOrder: string[] | null = null;
let listenersAttached = false;

function attachOrderStorageListener() {
  if (listenersAttached || typeof window === "undefined") return;
  listenersAttached = true;
  window.addEventListener("storage", (e) => {
    if (e.key === CATEGORY_ORDER_KEY) cachedCategoryOrder = null;
    if (e.key === ACCOUNT_ORDER_KEY) cachedAccountOrder = null;
  });
  window.addEventListener("voney:category_order_updated", () => {
    // keep cache in sync — save already set it, but external tab may have changed
  });
  window.addEventListener("voney:account_order_updated", () => {});
}

/** Retrieve user-customized category ID ordering from localStorage (cached) */
export function getSavedCategoryOrder(): string[] {
  if (cachedCategoryOrder !== null) return cachedCategoryOrder;
  if (typeof window === "undefined") return [];
  attachOrderStorageListener();
  try {
    const raw = localStorage.getItem(CATEGORY_ORDER_KEY);
    const parsed: string[] = raw ? JSON.parse(raw) : [];
    cachedCategoryOrder = Array.isArray(parsed) ? parsed : [];
    return cachedCategoryOrder;
  } catch {
    cachedCategoryOrder = [];
    return cachedCategoryOrder;
  }
}

/** Save user-customized category ID ordering to localStorage */
export function saveCategoryOrder(orderedIds: string[]): void {
  cachedCategoryOrder = [...orderedIds];
  if (typeof window === "undefined") return;
  attachOrderStorageListener();
  try {
    localStorage.setItem(CATEGORY_ORDER_KEY, JSON.stringify(orderedIds));
    window.dispatchEvent(
      new CustomEvent("voney:category_order_updated", { detail: orderedIds }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

/** Sort an array of categories by user-customized ID order */
export function sortCategoriesByOrder<T extends { id: string }>(
  categories: T[],
  orderIds?: string[],
): T[] {
  const ids =
    orderIds && orderIds.length > 0 ? orderIds : getSavedCategoryOrder();
  if (!ids.length) return categories;

  const orderMap = new Map<string, number>();
  ids.forEach((id, index) => {
    orderMap.set(id, index);
  });

  return [...categories].sort((a, b) => {
    const aIndex = orderMap.has(a.id) ? orderMap.get(a.id)! : 9999;
    const bIndex = orderMap.has(b.id) ? orderMap.get(b.id)! : 9999;
    return aIndex - bIndex;
  });
}

/** Retrieve user-customized account ID ordering from localStorage (cached) */
export function getSavedAccountOrder(): string[] {
  if (cachedAccountOrder !== null) return cachedAccountOrder;
  if (typeof window === "undefined") return [];
  attachOrderStorageListener();
  try {
    const raw = localStorage.getItem(ACCOUNT_ORDER_KEY);
    const parsed: string[] = raw ? JSON.parse(raw) : [];
    cachedAccountOrder = Array.isArray(parsed) ? parsed : [];
    return cachedAccountOrder;
  } catch {
    cachedAccountOrder = [];
    return cachedAccountOrder;
  }
}

/** Save user-customized account ID ordering to localStorage */
export function saveAccountOrder(orderedIds: string[]): void {
  cachedAccountOrder = [...orderedIds];
  if (typeof window === "undefined") return;
  attachOrderStorageListener();
  try {
    localStorage.setItem(ACCOUNT_ORDER_KEY, JSON.stringify(orderedIds));
    window.dispatchEvent(
      new CustomEvent("voney:account_order_updated", { detail: orderedIds }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

/** Sort an array of accounts by user-customized ID order */
export function sortAccountsByOrder<T extends { id: string }>(
  accounts: T[],
  orderIds?: string[],
): T[] {
  const ids =
    orderIds && orderIds.length > 0 ? orderIds : getSavedAccountOrder();
  if (!ids.length) return accounts;

  const orderMap = new Map<string, number>();
  ids.forEach((id, index) => {
    orderMap.set(id, index);
  });

  return [...accounts].sort((a, b) => {
    const aIndex = orderMap.has(a.id) ? orderMap.get(a.id)! : 9999;
    const bIndex = orderMap.has(b.id) ? orderMap.get(b.id)! : 9999;
    return aIndex - bIndex;
  });
}
