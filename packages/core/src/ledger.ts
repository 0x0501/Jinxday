import { addDays, weekStart, type ISODate } from './date'
import { NO_HOLIDAYS, type CompanyCalendar } from './holiday'

/**
 * Rest-day comp-time (排班调休) ledger, derived from the schedule.
 *
 * For every *settled* week (fully before the current week) the employee is owed
 * `restDaysPerWeek − restDaysTaken` (can be negative when they used comp rest).
 * Free Days are a company perk and do NOT count as rest taken.
 *
 * Each year starts from 0 days owed, but days taken early (a negative balance) carry over: a
 * debt is only cleared by weeks worked without rest. The year starts with the week of the 元旦
 * break (or of 1 January), so a 元旦 break, its credit and any rest it takes beyond the weekly
 * entitlement always fall in the same year, whichever holiday mode the rule uses.
 *
 * Overtime comp leave (加班调休) is intentionally NOT part of this ledger — it lives in Feishu.
 */
export interface LedgerInput {
  /** First date the employee is on a flexible (弹性打卡) policy. Partial first weeks are not counted. */
  policyStart: ISODate
  today: ISODate
  restDaysPerWeek: number
  /** All dates with status `rest` (any week). */
  restDates: ISODate[]
  /** Adjustments in days (+ grants, − deductions), with the date each takes effect. */
  adjustments: { days: number; date: ISODate }[]
  /** Public holidays, used to find where each year starts. */
  calendar?: CompanyCalendar
  /**
   * The year to work out (default: this one). For next year nothing is settled yet, so the
   * balance is its credits minus the extra rest already booked in its weeks.
   */
  year?: number
}

export interface WeekLedger {
  weekStart: ISODate
  rests: number
  delta: number
}

export interface LedgerResult {
  /** Days taken early in earlier years and not yet made up (0 or negative). */
  carried: number
  /** Σ over settled weeks of (entitlement − rests). */
  settled: number
  adjustments: number
  /** Extra rests already booked in the current or future weeks beyond their entitlement. */
  committedExtra: number
  /** Days of 排班调休 still available to book. */
  available: number
  weeks: WeekLedger[]
}

export function firstCountedWeek(policyStart: ISODate): ISODate {
  const ws = weekStart(policyStart)
  return ws === policyStart ? ws : addDays(ws, 7)
}

/**
 * Monday of the first week of `year`: the week the 元旦 break starts in, or the week of 1 January.
 * A break can start on 30 or 31 December; its week then already belongs to the new year.
 */
export function firstWeekOfYear(year: number, cal: CompanyCalendar = NO_HOLIDAYS): ISODate {
  let start: ISODate = `${year}-01-01`
  while (cal.holidays.has(start) && cal.holidays.has(addDays(start, -1))) start = addDays(start, -1)
  return weekStart(start)
}

/** The ledger year a week belongs to (see `firstWeekOfYear`). */
export function weekYear(date: ISODate, cal: CompanyCalendar = NO_HOLIDAYS): number {
  const ws = weekStart(date)
  const year = Number(addDays(ws, 6).slice(0, 4))
  return ws >= firstWeekOfYear(year + 1, cal) ? year + 1 : year
}

export function computeLedger(input: LedgerInput): LedgerResult {
  const cal = input.calendar ?? NO_HOLIDAYS
  const year = input.year ?? weekYear(input.today, cal)
  const firstYear = weekYear(firstCountedWeek(input.policyStart), cal)
  let carried = 0
  for (let y = firstYear; y < year; y++)
    carried = Math.min(0, ledgerYear(input, cal, y, carried).available)
  return ledgerYear(input, cal, year, carried)
}

function ledgerYear(
  input: LedgerInput,
  cal: CompanyCalendar,
  year: number,
  carried: number,
): LedgerResult {
  const currentWeek = weekStart(input.today)
  const policyWeek = firstCountedWeek(input.policyStart)
  const yearWeek = firstWeekOfYear(year, cal)
  const nextYearWeek = firstWeekOfYear(year + 1, cal)
  const firstWeek = policyWeek > yearWeek ? policyWeek : yearWeek
  const restsByWeek = new Map<ISODate, number>()
  for (const d of input.restDates) {
    const ws = weekStart(d)
    restsByWeek.set(ws, (restsByWeek.get(ws) ?? 0) + 1)
  }

  const weeks: WeekLedger[] = []
  let settled = 0
  for (let ws = firstWeek; ws < currentWeek && ws < nextYearWeek; ws = addDays(ws, 7)) {
    const rests = restsByWeek.get(ws) ?? 0
    const delta = input.restDaysPerWeek - rests
    settled += delta
    weeks.push({ weekStart: ws, rests, delta })
  }

  let committedExtra = 0
  for (const [ws, rests] of restsByWeek) {
    if (ws >= currentWeek && ws >= yearWeek && ws < nextYearWeek)
      committedExtra += Math.max(0, rests - input.restDaysPerWeek)
  }

  const adjustments = input.adjustments
    .filter((a) => weekYear(a.date, cal) === year)
    .reduce((sum, a) => sum + a.days, 0)
  return {
    carried,
    settled,
    adjustments,
    committedExtra,
    available: carried + settled + adjustments - committedExtra,
    weeks,
  }
}
