import { addDays, weekStart, type ISODate } from './date'

/**
 * Rest-day comp-time (排班调休) ledger, derived from the schedule.
 *
 * For every *settled* week (fully before the current week) the employee is owed
 * `restDaysPerWeek − restDaysTaken` (can be negative when they used comp rest).
 * Free Days are a company perk and do NOT count as rest taken.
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
  /** Manual admin adjustments in days (+ grants, − deductions). */
  adjustments: number[]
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

export function computeLedger(input: LedgerInput): LedgerResult {
  const currentWeek = weekStart(input.today)
  const firstWeek = firstCountedWeek(input.policyStart)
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
    if (ws >= currentWeek) committedExtra += Math.max(0, rests - input.restDaysPerWeek)
  }

  const adjustments = input.adjustments.reduce((a, b) => a + b, 0)
  return {
    settled,
    adjustments,
    committedExtra,
    available: settled + adjustments - committedExtra,
    weeks,
  }
}
