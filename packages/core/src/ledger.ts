import { addDays, weekStart, type ISODate } from './date'

/**
 * Rest-day comp-time (排班调休) ledger, derived from the schedule.
 *
 * For every *settled* week (fully before the current week) the employee is owed
 * `restDaysPerWeek − restDaysTaken` (can be negative when they used comp rest).
 * Free Days are a company perk and do NOT count as rest taken.
 *
 * The balance starts at 0 each year: only weeks and adjustments of the current year count. A
 * week belongs to the year its Thursday falls in (ISO weeks), so a week across New Year is
 * counted once, whole.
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

/** The year a week belongs to: the year of its Thursday. */
export function weekYear(date: ISODate): number {
  return Number(addDays(weekStart(date), 3).slice(0, 4))
}

/** Monday of the first week of `year` (the week containing 4 January). */
export function firstWeekOfYear(year: number): ISODate {
  return weekStart(`${year}-01-04`)
}

export function computeLedger(input: LedgerInput): LedgerResult {
  const currentWeek = weekStart(input.today)
  const year = input.year ?? weekYear(input.today)
  const policyWeek = firstCountedWeek(input.policyStart)
  const yearWeek = firstWeekOfYear(year)
  const firstWeek = policyWeek > yearWeek ? policyWeek : yearWeek
  const restsByWeek = new Map<ISODate, number>()
  for (const d of input.restDates) {
    const ws = weekStart(d)
    restsByWeek.set(ws, (restsByWeek.get(ws) ?? 0) + 1)
  }

  const weeks: WeekLedger[] = []
  let settled = 0
  for (let ws = firstWeek; ws < currentWeek; ws = addDays(ws, 7)) {
    const rests = restsByWeek.get(ws) ?? 0
    const delta = input.restDaysPerWeek - rests
    settled += delta
    weeks.push({ weekStart: ws, rests, delta })
  }

  let committedExtra = 0
  for (const [ws, rests] of restsByWeek) {
    if (ws >= currentWeek && weekYear(ws) === year)
      committedExtra += Math.max(0, rests - input.restDaysPerWeek)
  }

  const adjustments = input.adjustments
    .filter((a) => weekYear(a.date) === year)
    .reduce((sum, a) => sum + a.days, 0)
  return {
    settled,
    adjustments,
    committedExtra,
    available: settled + adjustments - committedExtra,
    weeks,
  }
}
