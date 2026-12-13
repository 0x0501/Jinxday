import {
  computeLedger,
  eachDate,
  isoWeekday,
  planSwap,
  swapActorAllowed,
  canTransition,
  todayIn,
  validateRestRequest,
  weekDates,
  weekStart,
  weekYear,
  addDays,
  type DayChange,
  type DayStatus,
  type ISODate,
  type MemberDay,
  type PolicyRules,
  type SwapStatus,
} from '@jinx/core'
import {
  approvalRequests,
  db,
  departments,
  employees,
  freeDays,
  ledgerAdjustments,
  policies,
  scheduleDays,
  scheduleEvents,
  swapRequests,
  type DbOrTx,
  type Tx,
} from '@jinx/db'
import { and, asc, eq, gte, inArray, isNull, lte, lt, sql } from 'drizzle-orm'
import { env } from '../env'
import { approvalCodeFor, pendingRests, submitApproval, withPending } from './approval'
import { calendarFor } from './holidays'
import { enqueue } from './jobs'

export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
  }
}

export const today = () => todayIn(env.timeZone)

export type Employee = typeof employees.$inferSelect
export type Policy = typeof policies.$inferSelect
type DaySource = (typeof scheduleDays.$inferSelect)['source']

const STATUS_ZH: Record<DayStatus, string> = { work: '上班', rest: '休息', free: '公司福利假' }
export const statusZh = (s: DayStatus | null | undefined) => (s ? STATUS_ZH[s] : '未排班')

export function dateLabel(d: ISODate) {
  const [, m, day] = d.split('-')
  return `${Number(m)}/${Number(day)} 周${'一二三四五六日'[isoWeekday(d) - 1]}`
}

export function rulesOf(p: Policy): PolicyRules {
  return {
    kind: p.kind,
    allowedRestWeekdays: p.allowedRestWeekdays,
    restDaysPerWeek: p.restDaysPerWeek,
  }
}

// ───────────────────────── reads ─────────────────────────

export async function getEmployee(tx: DbOrTx, id: string) {
  const [row] = await tx
    .select({ employee: employees, policy: policies })
    .from(employees)
    .leftJoin(policies, eq(employees.policyId, policies.id))
    .where(eq(employees.id, id))
  if (!row) throw new DomainError('not_found', '员工不存在')
  return row
}

export async function statusesFor(tx: DbOrTx, employeeIds: string[], from: ISODate, to: ISODate) {
  if (employeeIds.length === 0) return new Map<string, Map<ISODate, DayStatus>>()
  const rows = await tx
    .select({
      employeeId: scheduleDays.employeeId,
      date: scheduleDays.date,
      status: scheduleDays.status,
    })
    .from(scheduleDays)
    .where(
      and(
        inArray(scheduleDays.employeeId, employeeIds),
        gte(scheduleDays.date, from),
        lte(scheduleDays.date, to),
      ),
    )
  const out = new Map<string, Map<ISODate, DayStatus>>()
  for (const id of employeeIds) out.set(id, new Map())
  for (const r of rows) out.get(r.employeeId)!.set(r.date, r.status)
  return out
}

export async function weekOf(tx: DbOrTx, employeeId: string, date: ISODate) {
  const days = weekDates(date)
  return (await statusesFor(tx, [employeeId], days[0]!, days[6]!)).get(employeeId)!
}

export async function minOnDutyFor(tx: DbOrTx, departmentId: string | null, date: ISODate) {
  if (!departmentId) return 0
  const [d] = await tx.select().from(departments).where(eq(departments.id, departmentId))
  if (!d) return 0
  return d.minOnDutyByWeekday?.[isoWeekday(date) - 1] ?? d.minOnDuty
}

export async function departmentDay(tx: DbOrTx, departmentId: string | null, date: ISODate) {
  if (!departmentId) return [] as (MemberDay & { name: string })[]
  const members = await tx
    .select({ id: employees.id, name: employees.name, kind: policies.kind })
    .from(employees)
    .leftJoin(policies, eq(employees.policyId, policies.id))
    .where(and(eq(employees.departmentId, departmentId), eq(employees.active, true)))
  const statuses = await statusesFor(
    tx,
    members.map((m) => m.id),
    date,
    date,
  )
  return members
    .filter((m) => m.kind)
    .map((m) => ({
      employeeId: m.id,
      name: m.name,
      policyKind: m.kind!,
      status: statuses.get(m.id)?.get(date),
    }))
}

/** 排班调休 balance for this year, or for `year` (next year: its credits less extra rest booked). */
export async function ledgerFor(tx: DbOrTx, emp: Employee, policy: Policy | null, year?: number) {
  if (!policy || policy.kind !== 'flex_rest') return null
  const since = emp.policySince ?? today()
  const rests = await tx
    .select({ date: scheduleDays.date })
    .from(scheduleDays)
    .where(
      and(
        eq(scheduleDays.employeeId, emp.id),
        eq(scheduleDays.status, 'rest'),
        gte(scheduleDays.date, since),
      ),
    )
  const adj = await tx
    .select({ days: ledgerAdjustments.days, date: ledgerAdjustments.effectiveOn })
    .from(ledgerAdjustments)
    .where(eq(ledgerAdjustments.employeeId, emp.id))
  // holidays decide where each year starts: read from before the policy to the year after next
  const calendar = await calendarFor(
    tx,
    `${Number(since.slice(0, 4)) - 1}-12-01`,
    `${Number(today().slice(0, 4)) + 2}-01-31`,
  )
  return computeLedger({
    policyStart: since,
    today: today(),
    restDaysPerWeek: policy.restDaysPerWeek,
    restDates: rests.map((r) => r.date),
    adjustments: adj,
    calendar,
    year,
  })
}

// ───────────────────────── writes ─────────────────────────

/** Serialize concurrent writers per (department, date) so headcount checks can't race. */
async function lockDeptDate(tx: Tx, departmentId: string | null, date: ISODate) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`${departmentId ?? 'none'}:${date}`}))`,
  )
}

interface ApplyOpts {
  source: DaySource
  actorId?: string | null
  reason?: string | null
  swapId?: string
  freeDayId?: string
}

/** Persist day changes, write audit events, and enqueue a Feishu sync for every touched cell. */
export async function applyChanges(
  tx: Tx,
  changes: (Omit<DayChange, 'to'> & { to: DayStatus | null })[],
  opts: ApplyOpts,
) {
  if (changes.length === 0) return
  for (const c of changes) {
    if (c.to === null) {
      await tx
        .delete(scheduleDays)
        .where(and(eq(scheduleDays.employeeId, c.employeeId), eq(scheduleDays.date, c.date)))
    } else {
      await tx
        .insert(scheduleDays)
        .values({ employeeId: c.employeeId, date: c.date, status: c.to, source: opts.source })
        .onConflictDoUpdate({
          target: [scheduleDays.employeeId, scheduleDays.date],
          set: {
            status: c.to,
            source: opts.source,
            ...(c.to !== 'free' ? { statusBeforeFree: null } : {}),
          },
        })
    }
  }
  await tx.insert(scheduleEvents).values(
    changes.map((c) => ({
      employeeId: c.employeeId,
      date: c.date,
      fromStatus: c.from ?? null,
      toStatus: c.to,
      source: opts.source,
      actorEmployeeId: opts.actorId ?? null,
      reason: opts.reason ?? null,
      swapId: opts.swapId,
      freeDayId: opts.freeDayId,
    })),
  )
  await enqueue(tx, 'feishu.sync', {
    items: changes.map((c) => ({ employeeId: c.employeeId, date: c.date })),
  })
  await settleExtraRestCredits(tx, changes, opts.source)
}

/**
 * An extra rest day an admin gave carries a +1 credit. When the day stops being a rest day the
 * credit goes too; when a swap moves it, the credit moves to the day the employee got instead.
 * Becoming a Free Day keeps it: the rest comes back when the Free Day is removed.
 */
async function settleExtraRestCredits(
  tx: Tx,
  changes: {
    employeeId: string
    date: ISODate
    from: DayStatus | undefined
    to: DayStatus | null
  }[],
  source: DaySource,
) {
  const left = changes.filter((c) => c.from === 'rest' && c.to !== 'rest' && c.to !== 'free')
  if (!left.length) return
  const credits = await tx
    .select()
    .from(ledgerAdjustments)
    .where(
      and(
        inArray(ledgerAdjustments.employeeId, [...new Set(left.map((c) => c.employeeId))]),
        inArray(ledgerAdjustments.restDate, [...new Set(left.map((c) => c.date))]),
      ),
    )
  for (const credit of credits) {
    if (!left.some((c) => c.employeeId === credit.employeeId && c.date === credit.restDate))
      continue
    const movedTo =
      source === 'swap'
        ? changes.find(
            (c) => c.employeeId === credit.employeeId && c.to === 'rest' && c.from !== 'rest',
          )?.date
        : undefined
    if (movedTo)
      await tx
        .update(ledgerAdjustments)
        .set({ restDate: movedTo, effectiveOn: movedTo })
        .where(eq(ledgerAdjustments.id, credit.id))
    else await tx.delete(ledgerAdjustments).where(eq(ledgerAdjustments.id, credit.id))
  }
}

export type RestResult =
  /** pending: sent for approval; the day stays a workday until it is approved */
  | { ok: true; usesBalance: boolean; pending: boolean }
  | {
      ok: false
      code: string
      message: string
      candidates?: { id: string; name: string }[]
      staffing?: { onDutyAfter: number; minOnDuty: number }
    }

const REJECT_MSG: Record<string, string> = {
  not_flex_policy: '你所在的考勤组不是弹性打卡，无需选择休息日',
  past_date: '不能选择过去的日期',
  weekday_not_allowed: '管理员未允许在这一天休息',
  already_off: '这一天已经是休息日',
  no_balance: '本周已休息，且没有可用的排班调休余额',
  understaffed: '本周未达到最低在岗人数，你可以选择与已排休的同事换休',
  already_pending: '这一天的休息申请正在审批中',
}

export async function requestRest(employeeId: string, date: ISODate): Promise<RestResult> {
  return db.transaction(async (tx) => {
    const { employee, policy } = await getEmployee(tx, employeeId)
    if (!policy) return { ok: false, code: 'not_flex_policy', message: REJECT_MSG.not_flex_policy! }
    await lockDeptDate(tx, employee.departmentId, date)
    const days = weekDates(date)
    // the holidays around the date are enough to tell which year its week belongs to
    const year = weekYear(date, await calendarFor(tx, addDays(date, -14), addDays(date, 14)))
    const [savedWeek, dept, minOnDuty, ledger, calendar] = await Promise.all([
      weekOf(tx, employeeId, date),
      departmentDay(tx, employee.departmentId, date),
      minOnDutyFor(tx, employee.departmentId, date),
      // a rest in a week of next year draws on next year's balance
      ledgerFor(tx, employee, policy, year),
      calendarFor(tx, date, date),
    ])
    // rest days waiting for approval hold their slot: count them in the quota and the headcount
    const pending = await pendingRests(
      tx,
      [employeeId, ...dept.map((m) => m.employeeId)],
      days[0]!,
      days[6]!,
    )
    if (pending.get(employeeId)?.has(date))
      return { ok: false, code: 'already_pending', message: REJECT_MSG.already_pending! }
    const ownWeek = withPending(savedWeek, pending.get(employeeId))
    // pending colleagues aren't really off yet, so they can't be offered as swap partners
    const pendingOff = new Set<string>()
    for (const m of dept)
      if (pending.get(m.employeeId)?.has(date)) {
        m.status = 'rest'
        pendingOff.add(m.employeeId)
      }
    // the requester counts even if they have no department row
    if (!dept.some((m) => m.employeeId === employeeId)) {
      dept.push({
        employeeId,
        name: employee.name,
        policyKind: policy.kind,
        status: ownWeek.get(date),
      })
    }
    const decision = validateRestRequest({
      employeeId,
      date,
      today: today(),
      policy: rulesOf(policy),
      ownWeek,
      availableBalance: ledger?.available ?? 0,
      department: dept,
      minOnDuty,
      calendar,
    })
    if (!decision.ok) {
      const base = {
        ok: false as const,
        code: decision.code,
        message: REJECT_MSG[decision.code] ?? decision.code,
      }
      if (decision.code === 'understaffed') {
        const names = new Map(dept.map((m) => [m.employeeId, m.name]))
        return {
          ...base,
          candidates: decision.swapCandidateIds
            .filter((id) => !pendingOff.has(id))
            .map((id) => ({ id, name: names.get(id) ?? '' })),
          staffing: {
            onDutyAfter: decision.staffing.onDutyAfter,
            minOnDuty: decision.staffing.minOnDuty,
          },
        }
      }
      // already rested this week: a swap with someone off that day still works (they get the other rest day)
      if (decision.code === 'no_balance') {
        const candidates = dept
          .filter(
            (m) =>
              m.employeeId !== employeeId &&
              m.policyKind === 'flex_rest' &&
              m.status === 'rest' &&
              !pendingOff.has(m.employeeId),
          )
          .map((m) => ({ id: m.employeeId, name: m.name }))
        if (candidates.length) return { ...base, candidates }
      }
      return base
    }
    const approvalCode = await approvalCodeFor(tx, 'rest')
    if (approvalCode) {
      await submitApproval(tx, {
        kind: 'rest',
        approvalCode,
        employeeId,
        date,
        reason: decision.usesBalance ? '使用排班调休' : null,
      })
      return { ok: true, usesBalance: decision.usesBalance, pending: true }
    }
    await applyChanges(tx, [{ employeeId, date, from: ownWeek.get(date), to: 'rest' }], {
      source: 'employee',
      actorId: employeeId,
      reason: decision.usesBalance ? '使用排班调休' : null,
    })
    return { ok: true, usesBalance: decision.usesBalance, pending: false }
  })
}

type ApprovalRow = typeof approvalRequests.$inferSelect

/** Carry out (or, for a revoked approval, undo) an approved request. Runs in the caller's tx. */
export async function applyApproved(tx: Tx, req: ApprovalRow, mode: 'apply' | 'undo') {
  if (req.kind === 'free_day') {
    if (!req.policyId) return
    if (mode === 'apply') {
      await applyFreeDay(tx, req.employeeId, req.policyId, req.date, req.reason ?? '')
      return
    }
    const [fd] = await tx
      .select({ id: freeDays.id })
      .from(freeDays)
      .where(and(eq(freeDays.policyId, req.policyId), eq(freeDays.date, req.date)))
    if (fd) await clearFreeDay(tx, req.employeeId, fd.id)
    return
  }
  if (req.kind !== 'rest') return
  const { employee } = await getEmployee(tx, req.employeeId)
  await lockDeptDate(tx, employee.departmentId, req.date)
  const current = (await weekOf(tx, req.employeeId, req.date)).get(req.date)
  const [from, to] = mode === 'apply' ? ([current, 'rest'] as const) : (['rest', 'work'] as const)
  // already rest (or a Free Day) when approved, or no longer rest when revoked: nothing to do
  if (mode === 'apply' ? current === 'rest' || current === 'free' : current !== 'rest') return
  await applyChanges(tx, [{ employeeId: req.employeeId, date: req.date, from, to }], {
    source: 'employee',
    actorId: req.employeeId,
    reason: mode === 'apply' ? '审批通过' : '审批已撤销',
  })
  await enqueue(tx, 'notify.schedule_changed', {
    employeeId: req.employeeId,
    title: mode === 'apply' ? '你的休息申请已通过' : '你的休息申请已撤销',
    reason: null,
    lines: [{ date: req.date, from: from ?? null, to }],
  })
}

/** Employee cancels a future rest day (back to work). Always safe for headcount. */
export async function cancelRest(employeeId: string, date: ISODate) {
  return db.transaction(async (tx) => {
    if (date < today()) throw new DomainError('past_date', '不能修改过去的排班')
    const week = await weekOf(tx, employeeId, date)
    if (week.get(date) !== 'rest') throw new DomainError('not_rest', '这一天不是休息日')
    const pending = await tx
      .select({ id: swapRequests.id })
      .from(swapRequests)
      .where(
        and(
          eq(swapRequests.targetId, employeeId),
          eq(swapRequests.date, date),
          eq(swapRequests.status, 'pending'),
        ),
      )
    await applyChanges(tx, [{ employeeId, date, from: 'rest', to: 'work' }], {
      source: 'employee',
      actorId: employeeId,
    })
    // swaps targeting this rest day are now impossible
    for (const p of pending) await finalizeSwap(tx, p.id, 'failed', '对方已取消该休息日')
  })
}

// ───────────────────────── swaps ─────────────────────────

export async function createSwap(
  requesterId: string,
  targetId: string,
  date: ISODate,
  message?: string,
) {
  return db.transaction(async (tx) => {
    if (date < today()) throw new DomainError('past_date', '不能选择过去的日期')
    const [req, tgt] = await Promise.all([getEmployee(tx, requesterId), getEmployee(tx, targetId)])
    if (req.policy?.kind !== 'flex_rest' || tgt.policy?.kind !== 'flex_rest') {
      throw new DomainError('not_flex_policy', '仅弹性打卡的同事之间可以换休')
    }
    if (req.employee.departmentId !== tgt.employee.departmentId) {
      throw new DomainError('different_department', '只能与同部门同事换休')
    }
    const [rw, tw] = await Promise.all([weekOf(tx, requesterId, date), weekOf(tx, targetId, date)])
    const plan = planSwap({
      requesterId,
      targetId,
      date,
      requesterWeek: rw,
      targetWeek: tw,
      targetAllowedWeekdays: tgt.policy.allowedRestWeekdays,
    })
    if (!plan.ok) {
      throw new DomainError(
        plan.reason,
        plan.reason === 'target_not_resting' ? '对方这一天没有排休' : '你这一天已经休息',
      )
    }
    const [row] = await tx
      .insert(swapRequests)
      .values({
        requesterId,
        targetId,
        date,
        message: message || null,
        exchangedDate: plan.exchangedDate,
      })
      .onConflictDoNothing()
      .returning()
    if (!row) throw new DomainError('duplicate', '已向该同事发起过这一天的换休申请')
    await enqueue(tx, 'swap.created', { swapId: row.id })
    return row
  })
}

/** Move a pending swap to a terminal state, enqueueing card updates for both parties. */
async function finalizeSwap(tx: Tx, swapId: string, status: SwapStatus, detail?: string) {
  await tx
    .update(swapRequests)
    .set({
      status,
      respondedAt: new Date(),
      failureReason: status === 'failed' ? (detail ?? null) : null,
    })
    .where(and(eq(swapRequests.id, swapId), eq(swapRequests.status, 'pending')))
  await enqueue(tx, 'swap.final', { swapId, detail })
}

export type SwapResponse = 'accept' | 'decline' | 'withdraw'

export async function respondSwap(swapId: string, actorEmployeeId: string, response: SwapResponse) {
  return db.transaction(async (tx) => {
    const [swap] = await tx
      .select()
      .from(swapRequests)
      .where(eq(swapRequests.id, swapId))
      .for('update')
    if (!swap) throw new DomainError('not_found', '换休申请不存在')
    const to: SwapStatus =
      response === 'accept' ? 'accepted' : response === 'decline' ? 'declined' : 'withdrawn'
    const actor =
      actorEmployeeId === swap.requesterId
        ? 'requester'
        : actorEmployeeId === swap.targetId
          ? 'target'
          : null
    if (!actor || !swapActorAllowed(to, actor))
      throw new DomainError('forbidden', '你无权进行此操作')
    if (!canTransition(swap.status, to)) {
      return { swap, status: swap.status, changed: false as const }
    }
    if (to !== 'accepted') {
      await finalizeSwap(tx, swap.id, to)
      return { swap, status: to, changed: true as const }
    }

    // Accept: re-validate against the *current* schedule.
    if (swap.date < today()) {
      await finalizeSwap(tx, swap.id, 'expired')
      return { swap, status: 'expired' as const, changed: true as const }
    }
    const tgt = await getEmployee(tx, swap.targetId)
    await lockDeptDate(tx, tgt.employee.departmentId, swap.date)
    const [rw, tw] = await Promise.all([
      weekOf(tx, swap.requesterId, swap.date),
      weekOf(tx, swap.targetId, swap.date),
    ])
    const plan = planSwap({
      requesterId: swap.requesterId,
      targetId: swap.targetId,
      date: swap.date,
      requesterWeek: rw,
      targetWeek: tw,
      targetAllowedWeekdays: tgt.policy?.allowedRestWeekdays ?? [],
    })
    if (!plan.ok) {
      // stored as a code; the web UI and the bot card each render it in their own language
      const detail = plan.reason
      await finalizeSwap(tx, swap.id, 'failed', detail)
      return { swap, status: 'failed' as const, changed: true as const, detail }
    }
    await applyChanges(tx, plan.changes, {
      source: 'swap',
      actorId: actorEmployeeId,
      swapId: swap.id,
      reason: '换休',
    })
    await tx
      .update(swapRequests)
      .set({ exchangedDate: plan.exchangedDate })
      .where(eq(swapRequests.id, swap.id))
    // other pending swaps for the same target/date can no longer succeed
    const others = await tx
      .select({ id: swapRequests.id })
      .from(swapRequests)
      .where(
        and(
          eq(swapRequests.targetId, swap.targetId),
          eq(swapRequests.date, swap.date),
          eq(swapRequests.status, 'pending'),
        ),
      )
    await finalizeSwap(tx, swap.id, 'accepted')
    // with swap approval on, file an auto-approved notice for the officers; the swap is already
    // done, so nothing about that submission can block or undo it
    const swapCode = await approvalCodeFor(tx, 'swap')
    if (swapCode) {
      const back = plan.exchangedDate
        ? `，${dateLabel(plan.exchangedDate)} 由${tgt.employee.name}休息`
        : ''
      await submitApproval(tx, {
        kind: 'swap',
        approvalCode: swapCode,
        employeeId: swap.requesterId,
        date: swap.date,
        swapId: swap.id,
        reason: `${tgt.employee.name}当天改为上班${back}`,
      })
    }
    for (const o of others)
      if (o.id !== swap.id) await finalizeSwap(tx, o.id, 'failed', '对方已与其他同事换休')
    return {
      swap: { ...swap, exchangedDate: plan.exchangedDate },
      status: 'accepted' as const,
      changed: true as const,
    }
  })
}

export async function expireStaleSwaps() {
  return db.transaction(async (tx) => {
    const stale = await tx
      .select({ id: swapRequests.id })
      .from(swapRequests)
      .where(and(eq(swapRequests.status, 'pending'), lt(swapRequests.date, today())))
    for (const s of stale) await finalizeSwap(tx, s.id, 'expired')
    return stale.length
  })
}

// ───────────────────────── admin ─────────────────────────

export interface AdminCell {
  employeeId: string
  date: ISODate
  status: DayStatus | null
}

/** A rest day an admin is about to give on top of the employee's full rest for that week. */
export interface ExtraRest {
  employeeId: string
  name: string
  date: ISODate
  /** the employee's other rest days that week */
  restDays: ISODate[]
}

/**
 * Admin bulk edit (drag & drop / anchors). Notifies each affected employee once.
 *
 * A rest day given on top of a flexible employee's full rest for the week is an extra rest: it
 * doesn't come out of their balance (it gets a matching +1 credit). Unless `confirmExtra`, nothing
 * is saved when there are extra rests; they are returned for the admin to confirm.
 */
export async function adminSetDays(
  actorId: string,
  cells: AdminCell[],
  reason?: string | null,
  confirmExtra = false,
) {
  return db.transaction(async (tx) => {
    const ids = [...new Set(cells.map((c) => c.employeeId))]
    const dates = cells.map((c) => c.date).toSorted()
    if (dates.length === 0) return { changed: 0, extra: [] as ExtraRest[] }
    // whole weeks, to count each employee's rest days
    const from = weekStart(dates[0]!)
    const to = addDays(weekStart(dates[dates.length - 1]!), 6)
    const current = await statusesFor(tx, ids, from, to)
    const changes = cells
      .map((c) => ({
        employeeId: c.employeeId,
        date: c.date,
        from: current.get(c.employeeId)?.get(c.date),
        to: c.status,
      }))
      .filter((c) => (c.from ?? null) !== c.to)

    const extra = await extraRests(tx, changes, current)
    if (extra.length && !confirmExtra) return { changed: 0, extra }

    await applyChanges(tx, changes, {
      source: 'admin',
      actorId,
      reason: reason ?? '管理员调整排班',
    })
    if (extra.length)
      await tx
        .insert(ledgerAdjustments)
        .values(
          extra.map((x) => ({
            employeeId: x.employeeId,
            days: 1,
            reason: `${dateLabel(x.date)} 管理员额外安排休息`,
            effectiveOn: x.date,
            restDate: x.date,
            createdBy: actorId,
          })),
        )
        .onConflictDoNothing()
    const byEmp = Map.groupBy(changes, (c) => c.employeeId)
    for (const [employeeId, list] of byEmp) {
      const mine = extra.filter((x) => x.employeeId === employeeId)
      const note = mine.length
        ? `${mine.map((x) => dateLabel(x.date)).join('、')} 是额外安排的休息，不占用你的排班调休。`
        : null
      await enqueue(tx, 'notify.schedule_changed', {
        employeeId,
        title: '你的排班已被管理员调整',
        reason: [reason, note].filter(Boolean).join('\n') || null,
        lines: list.map((c) => ({ date: c.date, from: c.from ?? null, to: c.to })),
      })
    }
    return { changed: changes.length, extra: [] as ExtraRest[] }
  })
}

/**
 * Rest days in `changes` that would take a flexible employee past their weekly rest. In a week
 * with too many, the latest new rest days are the extra ones.
 */
async function extraRests(
  tx: DbOrTx,
  changes: {
    employeeId: string
    date: ISODate
    from: DayStatus | undefined
    to: DayStatus | null
  }[],
  current: Map<string, Map<ISODate, DayStatus>>,
): Promise<ExtraRest[]> {
  const added = changes.filter((c) => c.to === 'rest' && c.from !== 'rest')
  if (!added.length) return []
  const people = await tx
    .select({ id: employees.id, name: employees.name, policy: policies })
    .from(employees)
    .innerJoin(policies, eq(employees.policyId, policies.id))
    .where(
      and(
        inArray(employees.id, [...new Set(added.map((c) => c.employeeId))]),
        eq(policies.kind, 'flex_rest'),
      ),
    )
  const out: ExtraRest[] = []
  for (const p of people) {
    // the week as it will be after this save
    const after = new Map(current.get(p.id))
    for (const c of changes)
      if (c.employeeId === p.id) {
        if (c.to === null) after.delete(c.date)
        else after.set(c.date, c.to)
      }
    const weeks = Map.groupBy(
      added.filter((c) => c.employeeId === p.id),
      (c) => weekStart(c.date),
    )
    for (const [ws, mine] of weeks) {
      const rests = weekDates(ws).filter((d) => after.get(d) === 'rest')
      const over = rests.length - p.policy.restDaysPerWeek
      if (over <= 0) continue
      const extraDates = mine
        .map((c) => c.date)
        .toSorted()
        .slice(-over)
      for (const date of extraDates)
        out.push({
          employeeId: p.id,
          name: p.name,
          date,
          restDays: rests.filter((d) => !extraDates.includes(d)),
        })
    }
  }
  return out.toSorted((a, b) => a.name.localeCompare(b.name) || (a.date < b.date ? -1 : 1))
}

/**
 * Set a company Free Day for every member of a flex policy (e.g. 12/5 福利假). With Free Day
 * approval on, this only submits the request; the day is set once it's approved.
 */
export async function setFreeDay(actorId: string, policyId: string, date: ISODate, reason: string) {
  return db.transaction(async (tx) => {
    const approvalCode = await approvalCodeFor(tx, 'free_day')
    if (approvalCode) {
      const [dup] = await tx
        .select({ id: approvalRequests.id })
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.kind, 'free_day'),
            eq(approvalRequests.status, 'pending'),
            eq(approvalRequests.policyId, policyId),
            eq(approvalRequests.date, date),
          ),
        )
      if (dup) throw new DomainError('already_pending', '这一天的福利假正在审批中')
      await submitApproval(tx, {
        kind: 'free_day',
        approvalCode,
        employeeId: actorId,
        date,
        policyId,
        reason,
      })
      return { pending: true as const, affected: 0 }
    }
    return { pending: false as const, ...(await applyFreeDay(tx, actorId, policyId, date, reason)) }
  })
}

async function applyFreeDay(
  tx: Tx,
  actorId: string,
  policyId: string,
  date: ISODate,
  reason: string,
) {
  {
    const [fd] = await tx
      .insert(freeDays)
      .values({ policyId, date, reason, createdBy: actorId })
      .onConflictDoUpdate({ target: [freeDays.policyId, freeDays.date], set: { reason } })
      .returning()
    const members = await tx
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.policyId, policyId), eq(employees.active, true)))
    const ids = members.map((m) => m.id)
    const current = await statusesFor(tx, ids, date, date)
    const changes = ids
      .map((id) => ({
        employeeId: id,
        date,
        from: current.get(id)?.get(date),
        to: 'free' as const,
      }))
      .filter((c) => c.from !== 'free')
    await applyChanges(tx, changes, { source: 'free_day', actorId, reason, freeDayId: fd!.id })
    for (const c of changes) {
      await tx
        .update(scheduleDays)
        .set({ statusBeforeFree: c.from ?? null })
        .where(and(eq(scheduleDays.employeeId, c.employeeId), eq(scheduleDays.date, date)))
      await enqueue(tx, 'notify.schedule_changed', {
        employeeId: c.employeeId,
        title: `🎉 ${dateLabel(date)} 公司福利假`,
        reason,
        lines: [{ date, from: c.from ?? null, to: 'free' }],
      })
    }
    return { freeDay: fd!, affected: changes.length }
  }
}

export async function removeFreeDay(actorId: string, freeDayId: string) {
  return db.transaction((tx) => clearFreeDay(tx, actorId, freeDayId))
}

async function clearFreeDay(tx: Tx, actorId: string, freeDayId: string) {
  {
    const [fd] = await tx.delete(freeDays).where(eq(freeDays.id, freeDayId)).returning()
    if (!fd) throw new DomainError('not_found', '福利假不存在')
    const rows = await tx
      .select({ employeeId: scheduleDays.employeeId, prev: scheduleDays.statusBeforeFree })
      .from(scheduleDays)
      .innerJoin(employees, eq(employees.id, scheduleDays.employeeId))
      .where(
        and(
          eq(scheduleDays.date, fd.date),
          eq(scheduleDays.status, 'free'),
          eq(employees.policyId, fd.policyId),
        ),
      )
    const changes = rows.map((r) => ({
      employeeId: r.employeeId,
      date: fd.date,
      from: 'free' as const,
      to: r.prev ?? ('work' as const),
    }))
    await applyChanges(tx, changes, {
      source: 'admin',
      actorId,
      reason: `取消福利假：${fd.reason}`,
    })
    for (const c of changes) {
      await enqueue(tx, 'notify.schedule_changed', {
        employeeId: c.employeeId,
        title: `${dateLabel(fd.date)} 福利假已取消`,
        reason: fd.reason,
        lines: [{ date: c.date, from: 'free', to: c.to }],
      })
    }
    return { restored: changes.length }
  }
}

/**
 * Pre-fill workdays for flex employees up to each policy's horizon, so Feishu reminds them on
 * workdays even if they never open the app. Never overwrites existing cells.
 */
export async function generateHorizon(): Promise<number> {
  const start = today()
  const pols = await db.select().from(policies).where(eq(policies.kind, 'flex_rest'))
  let created = 0
  for (const p of pols) {
    const end = addDays(weekStart(start), p.horizonWeeks * 7 - 1)
    const members = await db
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.policyId, p.id), eq(employees.active, true)))
    if (members.length === 0) continue
    await db.transaction(async (tx) => {
      const ids = members.map((m) => m.id)
      const existing = await statusesFor(tx, ids, start, end)
      const changes: { employeeId: string; date: ISODate; from: undefined; to: DayStatus }[] = []
      for (const id of ids) {
        for (const d of eachDate(start, end))
          if (!existing.get(id)!.has(d))
            changes.push({ employeeId: id, date: d, from: undefined, to: 'work' })
      }
      created += changes.length
      await applyChanges(tx, changes, { source: 'generated', reason: '自动排班' })
    })
  }
  return created
}

/**
 * Re-send every upcoming scheduled day of flexible staff to Feishu. Cells created while a rule
 * had no attendance group/shift linked were skipped by the worker and would otherwise never sync.
 * Idempotent: the worker always pushes the current state.
 */
export async function resyncUpcoming(policyId?: string): Promise<number> {
  const start = today()
  const rows = await db
    .select({ employeeId: scheduleDays.employeeId, date: scheduleDays.date })
    .from(scheduleDays)
    .innerJoin(employees, eq(employees.id, scheduleDays.employeeId))
    .innerJoin(policies, eq(policies.id, employees.policyId))
    .where(
      and(
        gte(scheduleDays.date, start),
        eq(policies.kind, 'flex_rest'),
        eq(employees.active, true),
        policyId ? eq(policies.id, policyId) : undefined,
      ),
    )
  if (rows.length) await db.transaction((tx) => enqueue(tx, 'feishu.sync', { items: rows }))
  return rows.length
}

export async function unlinkedEmployees() {
  return db.select().from(employees).where(isNull(employees.userId)).orderBy(asc(employees.name))
}
