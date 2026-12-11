import type { DayStatus, ISODate } from '@jinx/core'
import { db, employees, jobs, policies, scheduleDays, swapRequests } from '@jinx/db'
import {
  FeishuApiError,
  scheduleChangedCard,
  swapFinalCard,
  swapRequestCard,
  swapRequesterCard,
  type ShiftCell,
  type SwapCardInput,
} from '@jinx/feishu'
import { and, eq, inArray, lt, sql } from 'drizzle-orm'
import { appLink } from '../env'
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

const HANDLERS: Record<Exclude<JobKind, 'feishu.sync'>, (j: JobRow) => Promise<void>> = {
  'swap.created': swapCreated,
  'swap.final': swapFinal,
  'notify.schedule_changed': scheduleChanged,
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
