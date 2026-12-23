import { getLocale, type Locale } from './locale';

type DateInput = string | number | Date;

function toDate(value: DateInput): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "Dec 22, 2026" / "2026年12月22日". An empty string for a date that does not parse. */
export function formatDate(value: DateInput, locale: Locale = getLocale()): string {
  const date = toDate(value);
  return date ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date) : '';
}

/** "Dec 22, 2026, 3:04 PM" / "2026年12月22日 15:04". */
export function formatDateTime(value: DateInput, locale: Locale = getLocale()): string {
  const date = toDate(value);
  return date ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date) : '';
}

/** "3:04 PM" / "15:04". */
export function formatTime(value: DateInput, locale: Locale = getLocale()): string {
  const date = toDate(value);
  return date ? new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(date) : '';
}

export function formatNumber(value: number, locale: Locale = getLocale(), options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(locale, options).format(value);
}

/**
 * "Ada, Grace and Alan" / "Ada、Grace和Alan". `unit` is the plain row of items
 * without a joining word — "Ada, Grace, Alan" / "Ada、Grace、Alan" — joined by
 * hand: ICU's Chinese unit pattern has no separator at all ("AdaGrace").
 */
export function formatList(items: ReadonlyArray<string>, locale: Locale = getLocale(), type: 'conjunction' | 'unit' = 'conjunction'): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0]!;
  if (type === 'unit') return items.join(locale.toLowerCase().startsWith('zh') ? '、' : ', ');
  return new Intl.ListFormat(locale, { style: 'long', type }).format(items);
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "5h", "2d 3h" — coarse enough to read at a glance on a badge: "5 小时", "2 天 3 小时" in Chinese. */
export function formatDuration(ms: number, locale: Locale = getLocale()): string {
  const abs = Math.abs(ms);
  const zh = locale.toLowerCase().startsWith('zh');
  const unit = (count: number, latin: string, chinese: string) => (zh ? `${count} ${chinese}` : `${count}${latin}`);
  if (abs < HOUR) return unit(Math.max(1, Math.round(abs / MINUTE)), 'm', '分钟');
  if (abs < 48 * HOUR) return unit(Math.floor(abs / HOUR), 'h', '小时');
  const days = Math.floor(abs / DAY);
  const hours = Math.floor((abs % DAY) / HOUR);
  return hours ? `${unit(days, 'd', '天')} ${unit(hours, 'h', '小时')}` : unit(days, 'd', '天');
}

/** "3 days ago", "yesterday", "in 2 hours" / "3 天前", "昨天", "2 小时后". */
export function formatRelativeTime(value: DateInput, now: number = Date.now(), locale: Locale = getLocale()): string {
  const date = toDate(value);
  if (!date) return '';
  const diff = date.getTime() - now;
  const abs = Math.abs(diff);
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (abs < MINUTE) return formatter.format(0, 'second');
  if (abs < HOUR) return formatter.format(Math.round(diff / MINUTE), 'minute');
  if (abs < DAY) return formatter.format(Math.round(diff / HOUR), 'hour');
  if (abs < 30 * DAY) return formatter.format(Math.round(diff / DAY), 'day');
  if (abs < 12 * 30 * DAY) return formatter.format(Math.round(diff / (30 * DAY)), 'month');
  return formatter.format(Math.round(diff / (365 * DAY)), 'year');
}

/** The short form for tight lists: "45m", "3h", "2d", "3w" / "45 分钟", "3 小时", "2 天", "3 周". */
export function formatCompactRelativeTime(value: DateInput, now: number = Date.now(), locale: Locale = getLocale()): string {
  const date = toDate(value);
  if (!date) return '';
  const diff = Math.max(0, now - date.getTime());
  const zh = locale.toLowerCase().startsWith('zh');
  const unit = (count: number, latin: string, chinese: string) => (zh ? `${count} ${chinese}` : `${count}${latin}`);
  if (diff < HOUR) return unit(Math.max(1, Math.round(diff / MINUTE)), 'm', '分钟');
  if (diff < DAY) return unit(Math.round(diff / HOUR), 'h', '小时');
  if (diff < 7 * DAY) return unit(Math.round(diff / DAY), 'd', '天');
  return unit(Math.round(diff / (7 * DAY)), 'w', '周');
}
