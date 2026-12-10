/**
 * Calendar dates are plain `YYYY-MM-DD` strings interpreted in the company time zone.
 * Arithmetic is done in UTC so it never drifts with the host's local zone.
 */
export type ISODate = string

const DAY_MS = 86_400_000

export function parseISODate(date: ISODate): number {
  const ms = Date.parse(`${date}T00:00:00Z`)
  if (Number.isNaN(ms) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`Invalid ISO date: ${date}`)
  }
  return ms
}

export function formatISODate(ms: number): ISODate {
  return new Date(ms).toISOString().slice(0, 10)
}

export function addDays(date: ISODate, days: number): ISODate {
  return formatISODate(parseISODate(date) + days * DAY_MS)
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: ISODate): number {
  const d = new Date(parseISODate(date)).getUTCDay()
  return d === 0 ? 7 : d
}

/** Monday of the week containing `date`. */
export function weekStart(date: ISODate): ISODate {
  return addDays(date, 1 - isoWeekday(date))
}

export function weekDates(date: ISODate): ISODate[] {
  const start = weekStart(date)
  return Array.from({ length: 7 }, (_, i) => addDays(start, i))
}

/** Inclusive range of dates. */
export function eachDate(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((parseISODate(a) - parseISODate(b)) / DAY_MS)
}

/** Today's date in an IANA time zone (default Asia/Shanghai). */
export function todayIn(timeZone = 'Asia/Shanghai', now: Date = new Date()): ISODate {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

/** Feishu attendance month (yyyyMM) and day number for a date. */
export function toFeishuMonthDay(date: ISODate): { month: number; dayNo: number } {
  const [y, m, d] = date.split('-')
  return { month: Number(`${y}${m}`), dayNo: Number(d) }
}

export const WEEKDAY_LABELS_ZH = ['一', '二', '三', '四', '五', '六', '日'] as const

export function weekdayLabelZh(date: ISODate): string {
  return `周${WEEKDAY_LABELS_ZH[isoWeekday(date) - 1]}`
}
