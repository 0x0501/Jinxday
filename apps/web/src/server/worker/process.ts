import type { DayStatus, ISODate } from '@jinx/core'
import {
  approvalRequests,
  db,
  employees,
  jobs,
  policies,
  scheduleDays,
  swapRequests,
} from '@jinx/db'
import {
  buildApprovalForm,
  FeishuApiError,
  scheduleChangedCard,
  textCard,
  swapFinalCard,
  swapRequestCard,
  swapRequesterCard,
  type ShiftCell,
  type SwapCardInput,
} from '@jinx/feishu'
import { and, eq, inArray, lt, sql } from 'drizzle-orm'
import { appLink, env } from '../env'
import { enqueue } from '../services/jobs'
import { applyInstanceStatus } from '../services/approval'
import { feishu, feishuEnabled } from '../services/feishu'
import type { JobKind, JobPayloads } from '../services/jobs'
import { dateLabel, statusZh } from '../services/schedule'

type JobRow = typeof jobs.$inferSelect
const MAX_ATTEMPTS = 8
const log = (...a: unknown[]) => console.log('[worker]', ...a)

/** Claim up to `limit` due jobs atomically (multiple workers are safe). */
async function claim(limit = 100): Promise<JobRow[]> {
  // recover jobs stuck in running (crashed worker)
  await db
    .update(jobs)
    .set({ status: 'pending' })
    .where(and(eq(jobs.status, 'running'), lt(jobs.updatedAt, new Date(Date.now() - 5 * 60_000))))
  const rows = await db.execute<{ id: string }>(sql`
    update jobs set status = 'running', attempts = attempts + 1, updated_at = now()
    where id in (
      select id from jobs where status = 'pending' and run_at <= now()
      order by created_at limit ${limit} for update skip locked
    ) returning id`)
  const ids = rows.map((r) => r.id)
  if (ids.length === 0) return []
  return db.select().from(jobs).where(inArray(jobs.id, ids))
}

async function done(ids: string[], note?: string) {
  if (ids.length)
    await db
      .update(jobs)
      .set({ status: 'done', lastError: note ?? null })
      .where(inArray(jobs.id, ids))
}

async function fail(job: JobRow, err: unknown, retryable = true) {
  const msg = err instanceof Error ? err.message : String(err)
  const giveUp = !retryable || job.attempts >= MAX_ATTEMPTS
  const backoff = Math.min(60 * 60_000, 2 ** job.attempts * 5_000)
  await db
    .update(jobs)
    .set({
      status: giveUp ? 'failed' : 'pending',
      lastError: msg,
      runAt: new Date(Date.now() + backoff),
    })
    .where(eq(jobs.id, job.id))
  log(giveUp ? 'FAILED' : 'retry', job.kind, job.id, msg)
}

// ───────────── feishu.sync ─────────────

// notes on jobs that finished without reaching Feishu; the sync page reports them separately
export const SKIP_UNCONFIGURED = 'skipped: Feishu not configured'
export const SKIP_UNLINKED = 'skipped: attendance group or shift not linked'

async function syncShifts(batch: JobRow[]) {
  const items = new Map<string, { employeeId: string; date: ISODate }>()
  for (const j of batch)
    for (const it of (j.payload as JobPayloads['feishu.sync']).items)
      items.set(`${it.employeeId}:${it.date}`, it)
  if (!feishuEnabled())
    return done(
      batch.map((j) => j.id),
      SKIP_UNCONFIGURED,
    )

  const empIds = [...new Set([...items.values()].map((i) => i.employeeId))]
  const emps = await db
    .select({
      id: employees.id,
      userId: employees.feishuUserId,
      kind: policies.kind,
      groupId: policies.feishuGroupId,
      shiftId: policies.feishuShiftId,
    })
    .from(employees)
    .leftJoin(policies, eq(employees.policyId, policies.id))
    .where(inArray(employees.id, empIds))
  const empMap = new Map(emps.map((e) => [e.id, e]))
  const dates = [...items.values()].map((i) => i.date)
  const rows = await db
    .select({
      employeeId: scheduleDays.employeeId,
      date: scheduleDays.date,
      status: scheduleDays.status,
    })
    .from(scheduleDays)
    .where(
      and(
        inArray(scheduleDays.employeeId, empIds),
        inArray(scheduleDays.date, [...new Set(dates)]),
      ),
    )
  const current = new Map(rows.map((r) => [`${r.employeeId}:${r.date}`, r.status as DayStatus]))

  const cells: ShiftCell[] = []
  const skipped: string[] = []
  for (const [key, it] of items) {
    const e = empMap.get(it.employeeId)
    if (!e || e.kind !== 'flex_rest' || !e.groupId || !e.shiftId) {
      skipped.push(key)
      continue
    }
    const s = current.get(key)
    // Reads the latest state, so coalesced/out-of-order jobs are idempotent.
    cells.push({
      groupId: e.groupId,
      userId: e.userId,
      date: it.date,
      shiftId: s === undefined ? null : s === 'work' ? e.shiftId : '0',
    })
  }
  if (skipped.length)
    log(`sync: skipped ${skipped.length} cells (not flex or group/shift not configured)`)
  // nothing pushable (e.g. the rule has no attendance group/shift linked): don't report it as synced
  if (!cells.length)
    return done(
      batch.map((j) => j.id),
      SKIP_UNLINKED,
    )
  try {
    const res = await feishu.attendance.batchCreateShifts(cells)
    log(`sync: pushed ${res.ok.length} cells, rejected ${res.rejected.length}`)
    if (res.rejected.length) {
      const detail = res.rejected.map((c) => `${c.userId}@${c.date}`).join(', ')
      // Not retryable: user/group mismatch is a configuration problem.
      for (const j of batch)
        await fail(
          j,
          new Error(`Feishu rejected cells (user not in group on date?): ${detail}`),
          false,
        )
      return
    }
    await done(batch.map((j) => j.id))
  } catch (e) {
    const retryable = !(e instanceof FeishuApiError) || e.code >= 500 || e.code === 99991400
    for (const j of batch) await fail(j, e, retryable)
  }
}

// ───────────── swaps ─────────────

async function swapCardInput(swapId: string) {
  const [s] = await db.select().from(swapRequests).where(eq(swapRequests.id, swapId))
  if (!s) return null
  const people = await db
    .select({ id: employees.id, name: employees.name, userId: employees.feishuUserId })
    .from(employees)
    .where(inArray(employees.id, [s.requesterId, s.targetId]))
  const req = people.find((p) => p.id === s.requesterId)!
  const tgt = people.find((p) => p.id === s.targetId)!
  const input: SwapCardInput = {
    swapId: s.id,
    requesterName: req.name,
    targetName: tgt.name,
    dateLabel: dateLabel(s.date),
    exchangedDateLabel: s.exchangedDate ? dateLabel(s.exchangedDate) : null,
    message: s.message,
    appUrl: appLink('/me'),
  }
  return { swap: s, req, tgt, input }
}

async function swapCreated(job: JobRow) {
  const { swapId } = job.payload as JobPayloads['swap.created']
  const ctx = await swapCardInput(swapId)
  if (!ctx || ctx.swap.status !== 'pending') return done([job.id], 'swap no longer pending')
  if (!feishuEnabled()) return done([job.id], SKIP_UNCONFIGURED)
  const targetMessageId =
    ctx.swap.targetMessageId ??
    (await feishu.im.sendCard(
      ctx.tgt.userId,
      swapRequestCard(ctx.input),
      'user_id',
      `swap-t-${swapId}`,
    ))
  await db.update(swapRequests).set({ targetMessageId }).where(eq(swapRequests.id, swapId))
  const requesterMessageId =
    ctx.swap.requesterMessageId ??
    (await feishu.im.sendCard(
      ctx.req.userId,
      swapRequesterCard(ctx.input),
      'user_id',
      `swap-r-${swapId}`,
    ))
  await db.update(swapRequests).set({ requesterMessageId }).where(eq(swapRequests.id, swapId))
  await done([job.id])
}

async function swapFinal(job: JobRow) {
  const { swapId, detail } = job.payload as JobPayloads['swap.final']
  const ctx = await swapCardInput(swapId)
  if (!ctx) return done([job.id], 'swap missing')
  if (!feishuEnabled()) return done([job.id], SKIP_UNCONFIGURED)
  const reason = swapFailZh(detail ?? ctx.swap.failureReason ?? undefined)
  for (const [messageId, userId, viewer] of [
    [ctx.swap.targetMessageId, ctx.tgt.userId, 'target'],
    [ctx.swap.requesterMessageId, ctx.req.userId, 'requester'],
  ] as const) {
    // each side reads it from their own point of view ("you declined" vs "they declined")
    const card = swapFinalCard(ctx.input, ctx.swap.status, viewer, reason)
    if (messageId) await feishu.im.updateCard(messageId, card)
    else await feishu.im.sendCard(userId, card, 'user_id', `swap-f-${swapId}-${userId}`)
  }
  await done([job.id])
}

async function scheduleChanged(job: JobRow) {
  const p = job.payload as JobPayloads['notify.schedule_changed']
  if (!feishuEnabled()) return done([job.id], SKIP_UNCONFIGURED)
  const [emp] = await db.select().from(employees).where(eq(employees.id, p.employeeId))
  if (!emp) return done([job.id], 'employee missing')
  const lines = p.lines.map((l) => ({
    dateLabel: dateLabel(l.date),
    from: statusZh(l.from as DayStatus | null),
    to: statusZh(l.to as DayStatus | null),
  }))
  await feishu.im.sendCard(
    emp.feishuUserId,
    scheduleChangedCard({ title: p.title, reason: p.reason, lines, appUrl: appLink('/me') }),
    'user_id',
    `job-${job.id}`,
  )
  await done([job.id])
}

// ───────────── approvals ─────────────

/**
 * Worth retrying: network failures, rate limiting (99991400), Feishu server errors (1395001)
 * and HTTP 5xx bodies. Any other Feishu code means the request itself is wrong.
 */
function transient(e: unknown) {
  if (!(e instanceof FeishuApiError)) return true
  return e.code === 99991400 || e.code === 1395001 || (e.code >= 500 && e.code < 600)
}

const APPROVAL_TEXT = {
  rest: (name: string, day: string, reason: string | null) =>
    `${name} 申请 ${day} 休息${reason ? `（${reason}）` : ''}。由 Jinx Day 提交，通过后排班自动改为休息。`,
  free_day: (name: string, day: string, reason: string | null, policy?: string) =>
    `${name} 申请为「${policy ?? ''}」设置 ${day} 公司福利假${reason ? `：${reason}` : ''}。由 Jinx Day 提交，通过后全组当天休息。`,
  swap: (name: string, day: string, reason: string | null) =>
    `${name} 已与同事换休：${day}${reason ? `，${reason}` : ''}。双方已确认，排班已更新，此审批仅作知会。`,
}

/** The request can't be submitted (bad form, unknown definition): close it and tell the person. */
async function failApproval(req: typeof approvalRequests.$inferSelect, why: string) {
  await db
    .update(approvalRequests)
    .set({ status: 'failed', failureReason: why, decidedAt: new Date() })
    .where(eq(approvalRequests.id, req.id))
  if (req.kind !== 'swap') {
    const [emp] = await db.select().from(employees).where(eq(employees.id, req.employeeId))
    if (emp && feishuEnabled())
      await feishu.im.sendCard(
        emp.feishuUserId,
        textCard(
          `${dateLabel(req.date)} 的申请未能提交审批`,
          req.kind === 'free_day'
            ? `${why}\n\n福利假没有生效，请检查飞书审批设置。`
            : `${why}\n\n这一天的排班没有改动，请联系管理员。`,
          appLink('/me'),
          'red',
        ),
        'user_id',
        `approval-fail-${req.id}`,
      )
  }
}

async function approvalSubmit(job: JobRow) {
  const { requestId } = job.payload as JobPayloads['approval.submit']
  const [req] = await db.select().from(approvalRequests).where(eq(approvalRequests.id, requestId))
  // withdrawn before it reached Feishu, or already submitted by an earlier attempt
  if (!req || req.status !== 'pending' || req.instanceCode)
    return done([job.id], 'nothing to submit')
  if (!feishuEnabled()) return done([job.id], SKIP_UNCONFIGURED)
  const [emp] = await db.select().from(employees).where(eq(employees.id, req.employeeId))
  if (!emp) return done([job.id], 'employee missing')
  const [pol] = req.policyId
    ? await db.select({ name: policies.name }).from(policies).where(eq(policies.id, req.policyId))
    : []
  let def
  try {
    def = await feishu.approval.getDefinition(req.approvalCode)
  } catch (e) {
    if (!transient(e)) {
      await failApproval(
        req,
        `找不到审批流程（${(e as FeishuApiError).code}），可能已被删除或停用。`,
      )
      return done([job.id], (e as Error).message)
    }
    throw e
  }
  const built = buildApprovalForm(def.widgets, {
    action: req.kind,
    date: req.date,
    text: APPROVAL_TEXT[req.kind](emp.name, dateLabel(req.date), req.reason, pol?.name),
    timeZone: env.timeZone,
  })
  if (!built.ok) {
    await failApproval(
      req,
      `审批表单中有 Jinx Day 无法填写的必填项：${built.unfillable.join('、')}。`,
    )
    return done([job.id], 'unfillable form')
  }
  try {
    const instanceCode = await feishu.approval.createInstance({
      approvalCode: req.approvalCode,
      userId: emp.feishuUserId,
      form: built.form,
      uuid: req.id,
    })
    const [saved] = await db
      .update(approvalRequests)
      .set({ instanceCode })
      .where(eq(approvalRequests.id, req.id))
      .returning()
    // withdrawn while the instance was being created: withdraw the new instance too
    if (saved && saved.status !== 'pending')
      await enqueue(db, 'approval.cancel', { requestId: req.id })
    log('approval submitted', req.kind, req.id, instanceCode)
    await done([job.id])
  } catch (e) {
    // 60012: this uuid already created an instance (an earlier attempt whose reply was lost);
    // its code can't be recovered, so close the request rather than create a second one
    if (e instanceof FeishuApiError && e.code === 60012) {
      await failApproval(req, '审批可能已提交过但未能确认，请在飞书审批中查看。')
      return done([job.id], e.message)
    }
    if (!transient(e)) {
      await failApproval(req, `飞书拒绝了这次审批提交（${(e as FeishuApiError).code}）。`)
      return done([job.id], (e as Error).message)
    }
    throw e
  }
}

async function approvalCancel(job: JobRow) {
  const { requestId } = job.payload as JobPayloads['approval.cancel']
  const [req] = await db.select().from(approvalRequests).where(eq(approvalRequests.id, requestId))
  if (!req?.instanceCode) return done([job.id], 'no instance')
  if (!feishuEnabled()) return done([job.id], SKIP_UNCONFIGURED)
  const [emp] = await db.select().from(employees).where(eq(employees.id, req.employeeId))
  if (!emp) return done([job.id], 'employee missing')
  try {
    await feishu.approval.cancelInstance(req.approvalCode, req.instanceCode, emp.feishuUserId)
    await done([job.id])
  } catch (e) {
    // e.g. the definition doesn't allow withdrawing: Jinx Day already ignores the request
    if (!transient(e)) return done([job.id], (e as Error).message)
    throw e
  }
}

async function approvalSync(job: JobRow) {
  const { instanceCode } = job.payload as JobPayloads['approval.sync']
  if (!feishuEnabled()) return done([job.id], SKIP_UNCONFIGURED)
  const status = await feishu.approval.getInstanceStatus(instanceCode)
  await applyInstanceStatus(instanceCode, status)
  await done([job.id])
}

async function notifyText(job: JobRow) {
  const p = job.payload as JobPayloads['notify.text']
  if (!feishuEnabled()) return done([job.id], SKIP_UNCONFIGURED)
  const [emp] = await db.select().from(employees).where(eq(employees.id, p.employeeId))
  if (!emp) return done([job.id], 'employee missing')
  await feishu.im.sendCard(
    emp.feishuUserId,
    textCard(p.title, p.content, appLink('/me'), p.template),
    'user_id',
    `job-${job.id}`,
  )
  await done([job.id])
}

const HANDLERS: Record<Exclude<JobKind, 'feishu.sync'>, (j: JobRow) => Promise<void>> = {
  'swap.created': swapCreated,
  'swap.final': swapFinal,
  'notify.schedule_changed': scheduleChanged,
  'notify.text': notifyText,
  'approval.submit': approvalSubmit,
  'approval.cancel': approvalCancel,
  'approval.sync': approvalSync,
}

/** Process one round of due jobs. Returns how many were claimed. */
const KEEP_DONE_DAYS = 30

/**
 * Delete finished jobs older than 30 days so the table doesn't grow forever. Failed jobs stay
 * until someone retries them; recent skipped ones stay because the sync page reports them.
 */
export async function pruneJobs(): Promise<number> {
  const rows = await db
    .delete(jobs)
    .where(
      and(
        eq(jobs.status, 'done'),
        lt(jobs.updatedAt, new Date(Date.now() - KEEP_DONE_DAYS * 86_400_000)),
      ),
    )
    .returning({ id: jobs.id })
  return rows.length
}

export async function tick(): Promise<number> {
  const claimed = await claim()
  if (claimed.length === 0) return 0
  const sync = claimed.filter((j) => j.kind === 'feishu.sync')
  if (sync.length) await syncShifts(sync)
  for (const j of claimed) {
    if (j.kind === 'feishu.sync') continue
    const h = HANDLERS[j.kind as keyof typeof HANDLERS]
    if (!h) {
      await fail(j, new Error(`unknown job kind ${j.kind}`), false)
      continue
    }
    try {
      await h(j)
    } catch (e) {
      await fail(j, e)
    }
  }
  return claimed.length
}

/** Bot cards are Chinese; swap failures are stored as codes. */
const SWAP_FAIL_ZH: Record<string, string> = {
  target_not_resting: '对方这一天已不再是休息日',
  requester_not_working: '申请人这一天已经休息',
}
function swapFailZh(code: string | undefined) {
  return code ? (SWAP_FAIL_ZH[code] ?? code) : undefined
}
