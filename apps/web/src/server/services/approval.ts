import type { DayStatus, ISODate } from '@jinx/core'
import { approvalRequests, db, settings, type DbOrTx, type Tx } from '@jinx/db'
import type { InstanceStatus } from '@jinx/feishu'
import { and, eq, gte, inArray, isNotNull, lt, lte } from 'drizzle-orm'
import { enqueue } from './jobs'
import { applyApproved, dateLabel, today } from './schedule'

export type ApprovalKind = 'rest' | 'swap' | 'free_day'

/**
 * Feishu approval settings: one workflow for every action, told apart by its 申请类型 field.
 * An action goes through approval when the integration is enabled and the action is ticked.
 */
export interface ApprovalConfig {
  enabled: boolean
  code: string | null
  /** Workflow name, shown in the admin settings. */
  name: string | null
  actions: Record<ApprovalKind, boolean>
}

const KEY = 'approval'
export const EMPTY_APPROVAL: ApprovalConfig = {
  enabled: false,
  code: null,
  name: null,
  actions: { rest: false, swap: false, free_day: false },
}

export async function approvalConfig(tx: DbOrTx = db): Promise<ApprovalConfig> {
  const [row] = await tx.select().from(settings).where(eq(settings.key, KEY))
  return row ? { ...EMPTY_APPROVAL, ...(row.value as ApprovalConfig) } : EMPTY_APPROVAL
}

export async function saveApprovalConfig(cfg: ApprovalConfig) {
  await db
    .insert(settings)
    .values({ key: KEY, value: cfg })
    .onConflictDoUpdate({ target: settings.key, set: { value: cfg } })
}

/** The definition code this action goes through, or null when it applies directly. */
export async function approvalCodeFor(tx: DbOrTx, kind: ApprovalKind) {
  const cfg = await approvalConfig(tx)
  return cfg.enabled && cfg.actions[kind] ? cfg.code : null
}

/** Record a request and queue its submission to Feishu (the worker creates the instance). */
export async function submitApproval(
  tx: Tx,
  input: {
    kind: ApprovalKind
    approvalCode: string
    employeeId: string
    date: ISODate
    policyId?: string
    swapId?: string
    reason?: string | null
  },
) {
  const [row] = await tx
    .insert(approvalRequests)
    .values({ ...input, reason: input.reason ?? null })
    .returning()
  await enqueue(tx, 'approval.submit', { requestId: row!.id })
  return row!
}

/** Pending rest requests, by employee, between two dates: they hold the day while waiting. */
export async function pendingRests(tx: DbOrTx, employeeIds: string[], from: ISODate, to: ISODate) {
  const out = new Map<string, Set<ISODate>>()
  if (employeeIds.length === 0) return out
  const rows = await tx
    .select({ employeeId: approvalRequests.employeeId, date: approvalRequests.date })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.kind, 'rest'),
        eq(approvalRequests.status, 'pending'),
        inArray(approvalRequests.employeeId, employeeIds),
        gte(approvalRequests.date, from),
        lte(approvalRequests.date, to),
      ),
    )
  for (const r of rows) {
    if (!out.has(r.employeeId)) out.set(r.employeeId, new Set())
    out.get(r.employeeId)!.add(r.date)
  }
  return out
}

/** Treat pending rest days as rest, so quotas and headcount account for them. */
export function withPending(week: Map<ISODate, DayStatus>, pending: Set<ISODate> | undefined) {
  if (!pending?.size) return week
  const out = new Map(week)
  for (const d of pending) out.set(d, 'rest')
  return out
}

/** Employee withdraws a pending rest request; Feishu's instance is withdrawn by the worker. */
export async function withdrawRestRequest(employeeId: string, date: ISODate) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(approvalRequests)
      .set({ status: 'canceled', decidedAt: new Date() })
      .where(
        and(
          eq(approvalRequests.kind, 'rest'),
          eq(approvalRequests.status, 'pending'),
          eq(approvalRequests.employeeId, employeeId),
          eq(approvalRequests.date, date),
        ),
      )
      .returning()
    if (row?.instanceCode) await enqueue(tx, 'approval.cancel', { requestId: row.id })
    return Boolean(row)
  })
}

const KIND_ZH: Record<ApprovalKind, string> = { rest: '休息申请', swap: '换休', free_day: '福利假' }

/**
 * Act on an instance's status, read from Feishu (never from the event body).
 * - APPROVED: apply the change, unless the date has passed.
 * - REJECTED / CANCELED / DELETED / OVERTIME_CLOSE: close the request; the day stays as it was.
 * - REVERTED (an approved request withdrawn later): undo what was applied.
 */
export async function applyInstanceStatus(instanceCode: string, status: InstanceStatus) {
  return db.transaction(async (tx) => {
    const [req] = await tx
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.instanceCode, instanceCode))
      .for('update')
    if (!req) return
    const label = `${dateLabel(req.date)} ${KIND_ZH[req.kind]}`
    const close = async (s: 'rejected' | 'canceled' | 'expired', content: string) => {
      await tx
        .update(approvalRequests)
        .set({ status: s, decidedAt: new Date() })
        .where(eq(approvalRequests.id, req.id))
      if (req.kind !== 'swap')
        await enqueue(tx, 'notify.text', {
          employeeId: req.employeeId,
          title: s === 'rejected' ? `${label}未通过` : `${label}已关闭`,
          content,
          template: 'grey',
        })
    }

    if (status === 'APPROVED' && req.status === 'pending') {
      if (req.kind !== 'swap' && req.date < today())
        return close('expired', '审批通过时这一天已经过去，排班未作改动。')
      await tx
        .update(approvalRequests)
        .set({ status: 'approved', decidedAt: new Date() })
        .where(eq(approvalRequests.id, req.id))
      await applyApproved(tx, req, 'apply')
      return
    }
    if (req.status === 'pending') {
      if (status === 'REJECTED') return close('rejected', '审批未通过，这一天照常上班。')
      if (status === 'CANCELED' || status === 'DELETED' || status === 'OVERTIME_CLOSE')
        return close('canceled', '审批已撤回或关闭，这一天照常上班。')
      return
    }
    if (status === 'REVERTED' && req.status === 'approved' && req.date >= today()) {
      await tx
        .update(approvalRequests)
        .set({ status: 'canceled', decidedAt: new Date() })
        .where(eq(approvalRequests.id, req.id))
      await applyApproved(tx, req, 'undo')
    }
  })
}

/** Requests waiting on Feishu, for the polling fallback. Past dates are expired instead. */
export async function pendingInstanceCodes() {
  const rows = await db
    .select({ code: approvalRequests.instanceCode })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.status, 'pending'),
        isNotNull(approvalRequests.instanceCode),
        gte(approvalRequests.date, today()),
      ),
    )
  return rows.map((r) => r.code!)
}

/**
 * Close requests still pending after their date: approving them now would change nothing.
 * Their Feishu requests are withdrawn so approvers aren't left with stale items.
 */
export async function expireStaleApprovals() {
  return db.transaction(async (tx) => {
    const stale = await tx
      .update(approvalRequests)
      .set({ status: 'expired', decidedAt: new Date() })
      .where(and(eq(approvalRequests.status, 'pending'), lt(approvalRequests.date, today())))
      .returning()
    for (const req of stale) {
      if (req.instanceCode) await enqueue(tx, 'approval.cancel', { requestId: req.id })
      if (req.kind !== 'swap')
        await enqueue(tx, 'notify.text', {
          employeeId: req.employeeId,
          title: `${dateLabel(req.date)} ${KIND_ZH[req.kind]}已过期`,
          content: '这一天之前没有完成审批，申请已关闭，排班未作改动。',
          template: 'grey',
        })
    }
    return stale.length
  })
}
