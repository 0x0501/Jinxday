import { diffDays, isoWeekday, type ISODate } from './date'

/**
 * China's public holiday calendar (法定节假日), as published by the State Council each year.
 * `holiday` days are off for everyone on a fixed schedule; `workday` days are 补班: weekend
 * days worked to make up for a long break.
 */
export interface CalendarDay {
  date: ISODate
  kind: 'holiday' | 'workday'
  /** e.g. 元旦, 春节 */
  name: string
  /** Statutory days off for this holiday by law (元旦 1, 春节 4, 劳动节 2, 国庆节 3, others 1). */
  statutoryDays: number
}

/** Holiday dates and 补班 dates, for working out who is on duty. */
export interface CompanyCalendar {
  holidays: ReadonlySet<ISODate>
  workdays: ReadonlySet<ISODate>
}

export const NO_HOLIDAYS: CompanyCalendar = { holidays: new Set(), workdays: new Set() }

export function companyCalendar(days: CalendarDay[]): CompanyCalendar {
  return {
    holidays: new Set(days.filter((d) => d.kind === 'holiday').map((d) => d.date)),
    workdays: new Set(days.filter((d) => d.kind === 'workday').map((d) => d.date)),
  }
}

/** Does someone on a fixed Mon–Fri schedule work on this date? */
export function isFixedWorkday(date: ISODate, cal: CompanyCalendar): boolean {
  if (cal.workdays.has(date)) return true
  if (cal.holidays.has(date)) return false
  return isoWeekday(date) <= 5
}

/**
 * One continuous break, e.g. 春节 2027-02-05 → 2027-02-13. Holidays that touch (国庆节 and 中秋)
 * form one break.
 */
export interface HolidayBreak {
  start: ISODate
  end: ISODate
  /** Holiday names in the break, e.g. 国庆节、中秋 */
  name: string
  dates: ISODate[]
  /**
   * Statutory days in the break. The rest of a break is weekend days moved around and paid back
   * by 补班, so this is the time off it really adds for someone on a fixed schedule.
   */
  statutoryDays: number
}

export function holidayBreaks(days: CalendarDay[]): HolidayBreak[] {
  const holidays = days
    .filter((d) => d.kind === 'holiday')
    .toSorted((a, b) => (a.date < b.date ? -1 : 1))
  const out: (HolidayBreak & { names: Map<string, number> })[] = []
  for (const h of holidays) {
    const last = out.at(-1)
    if (last && diffDays(h.date, last.end) === 1) {
      last.end = h.date
      last.dates.push(h.date)
      last.names.set(h.name, h.statutoryDays)
    } else {
      out.push({
        start: h.date,
        end: h.date,
        name: '',
        dates: [h.date],
        statutoryDays: 0,
        names: new Map([[h.name, h.statutoryDays]]),
      })
    }
  }
  return out.map(({ names, ...b }) => ({
    ...b,
    name: [...names.keys()].join('、'),
    statutoryDays: [...names.values()].reduce((a, n) => a + n, 0),
  }))
}

/**
 * China's public holidays with the most statutory days each has had (劳动节 had 3 until 2008).
 * One-off holidays (such as 2015's Victory Day) are allowed with 1 day.
 */
const KNOWN_HOLIDAYS: Record<string, number> = {
  元旦: 1,
  春节: 4,
  清明: 1,
  劳动节: 3,
  端午: 1,
  中秋: 1,
  国庆节: 3,
}

/**
 * Parse the calendar published by chinese-days (https://github.com/vsme/chinese-days):
 * `{ holidays: { "2027-01-01": "New Year's Day,元旦,1" }, workdays: {…} }`.
 */
export function parseChineseDays(json: unknown): CalendarDay[] {
  const data = json as { holidays?: Record<string, string>; workdays?: Record<string, string> }
  if (!data?.holidays || !data.workdays) throw new Error('unexpected holiday data')
  const out: CalendarDay[] = []
  for (const [kind, map] of [
    ['holiday', data.holidays],
    ['workday', data.workdays],
  ] as const) {
    for (const [date, value] of Object.entries(map)) {
      // the file comes from a CDN: reject it whole if anything looks wrong
      const [, name, n] = value.split(',')
      const days = Number(n)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`bad holiday date ${date}`)
      if (!name || name.length > 40) throw new Error(`bad holiday name ${name}`)
      if (!Number.isInteger(days) || days < 1 || days > (KNOWN_HOLIDAYS[name] ?? 1))
        throw new Error(`bad statutory days for ${name}: ${n}`)
      out.push({ date, kind, name, statutoryDays: days })
    }
  }
  return out
}
