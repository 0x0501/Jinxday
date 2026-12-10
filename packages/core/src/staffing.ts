import { isoWeekday, type ISODate } from './date'
import type { MemberDay } from './types'

/** Is this member working on `date`? Fixed-weekend members work Mon–Fri; flex members per schedule. */
export function isOnDuty(date: ISODate, m: MemberDay): boolean {
  if (m.policyKind === 'fixed_weekend') return isoWeekday(date) <= 5
  return m.status === 'work'
}

export function onDutyCount(date: ISODate, members: MemberDay[]): number {
  return members.filter((m) => isOnDuty(date, m)).length
}

export interface StaffingCheck {
  ok: boolean
  onDutyBefore: number
  onDutyAfter: number
  minOnDuty: number
}

/** Would taking `leavingIds` off duty on `date` keep the department at or above `minOnDuty`? */
export function checkStaffing(
  date: ISODate,
  members: MemberDay[],
  minOnDuty: number,
  leavingIds: string[],
): StaffingCheck {
  const before = onDutyCount(date, members)
  const leaving = members.filter(
    (m) => leavingIds.includes(m.employeeId) && isOnDuty(date, m),
  ).length
  const after = before - leaving
  return { ok: after >= minOnDuty, onDutyBefore: before, onDutyAfter: after, minOnDuty }
}
