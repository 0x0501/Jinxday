import { isoWeekday, type DayStatus, type ISODate } from '@jinx/core'
import { m } from '#/paraglide/messages'
import { getLocale } from '#/paraglide/runtime'

const WD = [m.wd_1, m.wd_2, m.wd_3, m.wd_4, m.wd_5, m.wd_6, m.wd_7]
const WDN = [m.wdn_1, m.wdn_2, m.wdn_3, m.wdn_4, m.wdn_5, m.wdn_6, m.wdn_7]

export const weekdayShort = (d: ISODate) => WD[isoWeekday(d) - 1]!()
export const weekdayNarrow = (i: number) => WDN[i]!()

/** "Fri, Dec 11" / "12月11日 周五" */
export function dayLabel(d: ISODate) {
  const date = new Date(`${d}T00:00:00Z`)
  if (getLocale() === 'zh')
    return `${date.getUTCMonth() + 1}月${date.getUTCDate()}日 ${weekdayShort(d)}`
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

/** "Dec 11" / "12/11" */
export function shortDate(d: ISODate) {
  const date = new Date(`${d}T00:00:00Z`)
  if (getLocale() === 'zh') return `${date.getUTCMonth() + 1}/${date.getUTCDate()}`
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

/** "December 2026" / "2026年12月" */
export function monthLabel(month: string) {
  const date = new Date(`${month}-01T00:00:00Z`)
  return new Intl.DateTimeFormat(getLocale() === 'zh' ? 'zh-CN' : 'en-US', {
    year: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(date)
}

export const statusName = (s: DayStatus | null | undefined) =>
  s === 'work'
    ? m.status_work()
    : s === 'rest'
      ? m.status_rest()
      : s === 'free'
        ? m.status_free()
        : m.status_none()
export const statusShort = (s: DayStatus) =>
  s === 'work'
    ? m.status_short_work()
    : s === 'rest'
      ? m.status_short_rest()
      : m.status_short_free()

/** Server functions throw stable error codes; turn them into the user's language. */
export function errorText(e: unknown): string {
  const code = e instanceof Error ? e.message : String(e)
  const fn = (m as unknown as Record<string, (() => string) | undefined>)[`err_${code}`]
  if (fn) return fn()
  // unknown codes stay generic; real messages (e.g. from Feishu) are worth showing as-is
  if (!code || /^[A-Z_]+$/.test(code) || code.startsWith('Failed query')) return m.err_unknown()
  return code.slice(0, 300)
}

/** "1 day" / "3 days" / "3 天" */
export const daysText = (n: number) =>
  Math.abs(n) === 1 ? m.days_one({ n: String(n) }) : m.days_n({ n: String(n) })

/** Swap failures are stored as codes by the server. */
export function swapFailText(code: string | null | undefined): string {
  if (!code) return ''
  const fn = (m as unknown as Record<string, (() => string) | undefined>)[`swap_fail_${code}`]
  return fn ? fn() : code
}
