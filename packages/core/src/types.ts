import type { ISODate } from './date'

/** `work` = on duty, `rest` = the employee's (or admin-assigned) rest day, `free` = company Free Day. */
export type DayStatus = 'work' | 'rest' | 'free'

/**
 * `flex_rest`     — 弹性打卡: Feishu 排班制 group; `restDaysPerWeek` sets the cycle (1 → 做六休一, 2 → 做五休二, 3 → 做四休三), employees pick the days.
 * `fixed_weekend` — 双休: Feishu 固定班制 group, Mon–Fri work. Read-only for jinx-day.
 */
export type PolicyKind = 'flex_rest' | 'fixed_weekend'

export interface PolicyRules {
  kind: PolicyKind
  /** ISO weekdays (1–7) employees may pick as rest days. */
  allowedRestWeekdays: number[]
  /** Rest days per week (1–3); work days = 7 − this. */
  restDaysPerWeek: number
}

export interface MemberDay {
  employeeId: string
  policyKind: PolicyKind
  /** Schedule status for flex members; undefined = not scheduled. Ignored for fixed_weekend. */
  status?: DayStatus
}

export type SwapStatus = 'pending' | 'accepted' | 'declined' | 'withdrawn' | 'expired' | 'failed'

export interface DayChange {
  employeeId: string
  date: ISODate
  from: DayStatus | undefined
  to: DayStatus
}
