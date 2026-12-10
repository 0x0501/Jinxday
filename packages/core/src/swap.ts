import { isoWeekday, weekDates, type ISODate } from './date'
import type { DayChange, DayStatus, SwapStatus } from './types'

/**
 * Swap semantics (A = requester, C = target, d = date A wants off, C already rests on d):
 *  1. A rests on d, C works on d.
 *  2. If A already had exactly one rest day `e` in that week, and C may rest on e's weekday and works on e,
 *     C takes e as their rest and A works e — a true exchange of rest days.
 *  3. Otherwise C's rest for the week is "returned": C can pick another day, or the ledger credits it.
 * Headcount is preserved because candidates are always in A's department.
 */
export interface SwapPlanInput {
  requesterId: string
  targetId: string
  date: ISODate
  requesterWeek: Map<ISODate, DayStatus>
  targetWeek: Map<ISODate, DayStatus>
  targetAllowedWeekdays: number[]
}

export type SwapPlan =
  | { ok: true; changes: DayChange[]; exchangedDate: ISODate | null }
  | { ok: false; reason: 'target_not_resting' | 'requester_not_working' }

export function planSwap(input: SwapPlanInput): SwapPlan {
  const { date, requesterWeek, targetWeek } = input
  if (targetWeek.get(date) !== 'rest') return { ok: false, reason: 'target_not_resting' }
  const reqStatus = requesterWeek.get(date)
  if (reqStatus === 'rest' || reqStatus === 'free')
    return { ok: false, reason: 'requester_not_working' }

  const changes: DayChange[] = [
    { employeeId: input.requesterId, date, from: reqStatus, to: 'rest' },
    { employeeId: input.targetId, date, from: 'rest', to: 'work' },
  ]

  const requesterRests = weekDates(date).filter(
    (d) => d !== date && requesterWeek.get(d) === 'rest',
  )
  let exchangedDate: ISODate | null = null
  const e = requesterRests[0]
  if (
    requesterRests.length === 1 &&
    e !== undefined &&
    input.targetAllowedWeekdays.includes(isoWeekday(e)) &&
    targetWeek.get(e) === 'work'
  ) {
    exchangedDate = e
    changes.push(
      { employeeId: input.requesterId, date: e, from: 'rest', to: 'work' },
      { employeeId: input.targetId, date: e, from: 'work', to: 'rest' },
    )
  }
  return { ok: true, changes, exchangedDate }
}

const TRANSITIONS: Record<SwapStatus, SwapStatus[]> = {
  pending: ['accepted', 'declined', 'withdrawn', 'expired', 'failed'],
  accepted: [],
  declined: [],
  withdrawn: [],
  expired: [],
  failed: [],
}

export function canTransition(from: SwapStatus, to: SwapStatus): boolean {
  return TRANSITIONS[from].includes(to)
}

/** Who may move a swap into `to`. */
export function swapActorAllowed(
  to: SwapStatus,
  actor: 'requester' | 'target' | 'system',
): boolean {
  if (to === 'withdrawn') return actor === 'requester'
  if (to === 'accepted' || to === 'declined') return actor === 'target'
  return actor === 'system'
}
