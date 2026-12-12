import type { ISODate } from './date'
import { isFixedWorkday, type CompanyCalendar } from './holiday'
import type { MemberDay } from './types'

/**
 * Is this member working on `date`? Fixed-schedule members follow the public calendar (Mon–Fri,
 * off on holidays, in on 补班 days); flexible members follow their schedule.
 */
export function isOnDuty(date: ISODate, m: MemberDay, cal: CompanyCalendar): boolean {
  if (m.policyKind === 'fixed_weekend') return isFixedWorkday(date, cal)
  return m.status === 'work'
}

export function onDutyCount(date: ISODate, members: MemberDay[], cal: CompanyCalendar): number {
  return members.filter((m) => isOnDuty(date, m, cal)).length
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
  cal: CompanyCalendar,
): StaffingCheck {
  const before = onDutyCount(date, members, cal)
  const leaving = members.filter(
    (m) => leavingIds.includes(m.employeeId) && isOnDuty(date, m, cal),
  ).length
  const after = before - leaving
  return { ok: after >= minOnDuty, onDutyBefore: before, onDutyAfter: after, minOnDuty }
}
