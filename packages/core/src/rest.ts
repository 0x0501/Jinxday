import { isoWeekday, weekDates, weekStart, type ISODate } from './date'
import type { CompanyCalendar } from './holiday'
import { checkStaffing, type StaffingCheck } from './staffing'
import type { DayStatus, MemberDay, PolicyRules } from './types'

export type RestRejection =
  | { code: 'not_flex_policy' }
  | { code: 'past_date' }
  | { code: 'weekday_not_allowed'; allowed: number[] }
  | { code: 'already_off'; status: DayStatus }
  | { code: 'no_balance'; restsThisWeek: number; available: number }
  | { code: 'understaffed'; staffing: StaffingCheck; swapCandidateIds: string[] }

export type RestDecision =
  | { ok: true; staffing: StaffingCheck; usesBalance: boolean }
  | ({ ok: false } & RestRejection)

export interface RestRequestInput {
  employeeId: string
  date: ISODate
  today: ISODate
  policy: PolicyRules
  /** The requester's schedule for the week containing `date` (date → status). */
  ownWeek: Map<ISODate, DayStatus>
  /** Available 排班调休 balance (from the ledger). */
  availableBalance: number
  /** Everyone in the requester's department (incl. requester) with their status on `date`. */
  department: MemberDay[]
  minOnDuty: number
  calendar: CompanyCalendar
}

/** Candidates for a swap: same department, flex policy, already resting on `date`. */
export function swapCandidates(employeeId: string, department: MemberDay[]): string[] {
  return department
    .filter(
      (m) => m.employeeId !== employeeId && m.policyKind === 'flex_rest' && m.status === 'rest',
    )
    .map((m) => m.employeeId)
}

export function validateRestRequest(input: RestRequestInput): RestDecision {
  const { policy, date } = input
  if (policy.kind !== 'flex_rest') return { ok: false, code: 'not_flex_policy' }
  if (date < input.today) return { ok: false, code: 'past_date' }
  if (!policy.allowedRestWeekdays.includes(isoWeekday(date))) {
    return { ok: false, code: 'weekday_not_allowed', allowed: policy.allowedRestWeekdays }
  }
  const current = input.ownWeek.get(date)
  if (current === 'rest' || current === 'free')
    return { ok: false, code: 'already_off', status: current }

  const restsThisWeek = weekDates(date).filter((d) => input.ownWeek.get(d) === 'rest').length
  const usesBalance = restsThisWeek >= policy.restDaysPerWeek
  if (usesBalance && input.availableBalance < 1) {
    return { ok: false, code: 'no_balance', restsThisWeek, available: input.availableBalance }
  }

  const staffing = checkStaffing(
    date,
    input.department,
    input.minOnDuty,
    [input.employeeId],
    input.calendar,
  )
  if (!staffing.ok) {
    return {
      ok: false,
      code: 'understaffed',
      staffing,
      swapCandidateIds: swapCandidates(input.employeeId, input.department),
    }
  }
  return { ok: true, staffing, usesBalance }
}

export function weekKey(date: ISODate): ISODate {
  return weekStart(date)
}
