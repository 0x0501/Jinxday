import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { adminOnly } from '#/server/middleware'
import { dayStatus, isoDate, range } from './schemas'

const uuid = z.string().uuid()

async function domain<T>(fn: () => Promise<T>) {
  const { DomainError } = await import('#/server/services/schedule')
  try {
    return await fn()
  } catch (e) {
    if (e instanceof DomainError) throw new Error(e.code, { cause: e })
    throw e
  }
}

/** Everything the admin calendar grid needs for a date range. */
export const adminCalendar = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .validator(range.extend({ policyId: uuid.optional(), departmentId: z.string().optional() }))
  .handler(async ({ data }) => {
    const { db, employees, policies, departments, freeDays, scheduleDays } =
      await import('@jinx/db')
    const { and, eq, gte, lte, asc, inArray } = await import('drizzle-orm')
    const { onDutyCount, eachDate, isoWeekday } = await import('@jinx/core')

    const conds = [eq(employees.active, true)]
    if (data.policyId) conds.push(eq(employees.policyId, data.policyId))
    if (data.departmentId) conds.push(eq(employees.departmentId, data.departmentId))
    const people = await db
      .select({
        id: employees.id,
        name: employees.name,
        avatarUrl: employees.avatarUrl,
        departmentId: employees.departmentId,
        policyId: employees.policyId,
        policyKind: policies.kind,
      })
      .from(employees)
      .leftJoin(policies, eq(employees.policyId, policies.id))
      .where(and(...conds))
      .orderBy(asc(employees.departmentId), asc(employees.name))
    const ids = people.map((p) => p.id)
    const rows = ids.length
      ? await db
          .select({
            employeeId: scheduleDays.employeeId,
            date: scheduleDays.date,
            status: scheduleDays.status,
            source: scheduleDays.source,
          })
          .from(scheduleDays)
          .where(
            and(
              inArray(scheduleDays.employeeId, ids),
              gte(scheduleDays.date, data.from),
              lte(scheduleDays.date, data.to),
            ),
          )
      : []
    const cells: Record<
      string,
      Record<string, { status: 'work' | 'rest' | 'free'; source: string }>
    > = {}
    for (const r of rows)
      (cells[r.employeeId] ??= {})[r.date] = { status: r.status, source: r.source }

    const depts = await db.select().from(departments).orderBy(asc(departments.name))
    const fds = await db
      .select()
      .from(freeDays)
      .where(and(gte(freeDays.date, data.from), lte(freeDays.date, data.to)))
    const { approvalRequests } = await import('@jinx/db')
    const pendingFree = await db
      .select({ date: approvalRequests.date, reason: approvalRequests.reason })
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.kind, 'free_day'),
          eq(approvalRequests.status, 'pending'),
          gte(approvalRequests.date, data.from),
          lte(approvalRequests.date, data.to),
        ),
      )

    // per-department per-day staffing (all active members, not just the filtered ones)
    const deptIds = [...new Set(people.map((p) => p.departmentId).filter(Boolean))] as string[]
    const staffing: Record<string, Record<string, { onDuty: number; min: number }>> = {}
    if (deptIds.length) {
      const members = await db
        .select({ id: employees.id, departmentId: employees.departmentId, kind: policies.kind })
        .from(employees)
        .leftJoin(policies, eq(employees.policyId, policies.id))
        .where(and(eq(employees.active, true), inArray(employees.departmentId, deptIds)))
      const mIds = members.map((m) => m.id)
      const mRows = await db
        .select({
          employeeId: scheduleDays.employeeId,
          date: scheduleDays.date,
          status: scheduleDays.status,
        })
        .from(scheduleDays)
        .where(
          and(
            inArray(scheduleDays.employeeId, mIds),
            gte(scheduleDays.date, data.from),
            lte(scheduleDays.date, data.to),
          ),
        )
      const st = new Map(mRows.map((r) => [`${r.employeeId}:${r.date}`, r.status]))
      const { calendarFor } = await import('#/server/services/holidays')
      const calendar = await calendarFor(db, data.from, data.to)
      for (const dId of deptIds) {
        const dept = depts.find((d) => d.id === dId)
        const dm = members.filter((m) => m.departmentId === dId && m.kind)
        staffing[dId] = {}
        for (const date of eachDate(data.from, data.to)) {
          staffing[dId][date] = {
            onDuty: onDutyCount(
              date,
              dm.map((m) => ({
                employeeId: m.id,
                policyKind: m.kind!,
                status: st.get(`${m.id}:${date}`),
              })),
              calendar,
            ),
            min: dept?.minOnDutyByWeekday?.[isoWeekday(date) - 1] ?? dept?.minOnDuty ?? 0,
          }
        }
      }
    }

    return {
      people,
      cells,
      departments: depts.map((d) => ({ id: d.id, name: d.name, minOnDuty: d.minOnDuty })),
      policies: await db.select().from(policies).orderBy(asc(policies.name)),
      freeDays: fds,
      /** Free Days waiting for approval */
      pendingFreeDays: pendingFree,
      holidays: await (
        await import('#/server/services/holidays')
      ).calendarLabels(db, data.from, data.to),
      staffing,
    }
  })

export const adminSetDaysFn = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .validator(
    z.object({
      cells: z
        .array(z.object({ employeeId: uuid, date: isoDate, status: dayStatus.nullable() }))
        .min(1)
        .max(2000),
      reason: z.string().max(200).optional(),
      /** the admin confirmed giving extra rest days */
      confirmExtra: z.boolean().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const s = await import('#/server/services/schedule')
    return domain(() =>
      s.adminSetDays(context.viewer.employee.id, data.cells, data.reason, data.confirmExtra),
    )
  })

export const setFreeDayFn = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .validator(z.object({ policyId: uuid, date: isoDate, reason: z.string().min(1).max(200) }))
  .handler(async ({ data, context }) => {
    const s = await import('#/server/services/schedule')
    const r = await domain(() =>
      s.setFreeDay(context.viewer.employee.id, data.policyId, data.date, data.reason),
    )
    return { affected: r.affected, pending: r.pending }
  })

export const removeFreeDayFn = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .validator(z.object({ freeDayId: uuid }))
  .handler(async ({ data, context }) => {
    const s = await import('#/server/services/schedule')
    return domain(() => s.removeFreeDay(context.viewer.employee.id, data.freeDayId))
  })

// ───────── settings: policies & departments ─────────

export const listSettings = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .handler(async () => {
    const { db, policies, departments, employees } = await import('@jinx/db')
    const { asc, eq, count } = await import('drizzle-orm')
    const { feishuEnabled } = await import('#/server/services/feishu')
    const { env } = await import('#/server/env')
    const counts = await db
      .select({ departmentId: employees.departmentId, n: count() })
      .from(employees)
      .where(eq(employees.active, true))
      .groupBy(employees.departmentId)
    const perPolicy = await db
      .select({ policyId: employees.policyId, n: count() })
      .from(employees)
      .where(eq(employees.active, true))
      .groupBy(employees.policyId)
    return {
      policies: (await db.select().from(policies).orderBy(asc(policies.name))).map((p) => ({
        ...p,
        members: perPolicy.find((c) => c.policyId === p.id)?.n ?? 0,
      })),
      departments: (await db.select().from(departments).orderBy(asc(departments.name))).map(
        (d) => ({
          ...d,
          members: counts.find((c) => c.departmentId === d.id)?.n ?? 0,
        }),
      ),
      feishu: {
        enabled: feishuEnabled(),
        appUrl: env.appUrl,
        operatorConfigured: Boolean(env.feishu.attendanceOperatorId),
      },
    }
  })

export const upsertPolicyFn = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .validator(
    z.object({
      id: uuid.optional(),
      name: z.string().min(1),
      kind: z.enum(['flex_rest', 'fixed_weekend']),
      feishuGroupId: z.string().nullable().optional(),
      feishuShiftId: z.string().nullable().optional(),
      allowedRestWeekdays: z.array(z.number().int().min(1).max(7)).min(1),
      restDaysPerWeek: z.number().int().min(1).max(3),
      horizonWeeks: z.number().int().min(1).max(12),
      holidayMode: z.enum(['off', 'default', 'banked']),
    }),
  )
  .handler(async ({ data }) => {
    const { db, policies } = await import('@jinx/db')
    const { eq } = await import('drizzle-orm')
    const { id, ...values } = data
    const [before] = id ? await db.select().from(policies).where(eq(policies.id, id)) : []
    const holidayMode = values.kind === 'flex_rest' ? values.holidayMode : 'off'
    const [saved] = id
      ? await db
          .update(policies)
          .set({ ...values, holidayMode })
          .where(eq(policies.id, id))
          .returning()
      : await db
          .insert(policies)
          .values({ ...values, holidayMode })
          .returning()
    if (saved && before?.holidayMode !== holidayMode && saved.kind === 'flex_rest') {
      const { applyHolidays } = await import('#/server/services/holidays')
      await applyHolidays(saved.id)
    }
    // newly linked (or re-linked) to a Feishu group/shift: push the existing schedule there
    const linkChanged =
      before &&
      (before.feishuGroupId !== values.feishuGroupId ||
        before.feishuShiftId !== values.feishuShiftId)
    if (
      id &&
      values.kind === 'flex_rest' &&
      values.feishuGroupId &&
      values.feishuShiftId &&
      linkChanged
    ) {
      const { resyncUpcoming } = await import('#/server/services/schedule')
      await resyncUpcoming(id)
    }
    return { ok: true }
  })

export const updateDepartmentFn = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .validator(
    z.object({
      id: z.string(),
      minOnDuty: z.number().int().min(0).max(999),
      minOnDutyByWeekday: z.array(z.number().int().min(0).nullable()).length(7).nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { db, departments } = await import('@jinx/db')
    const { eq } = await import('drizzle-orm')
    await db
      .update(departments)
      .set({ minOnDuty: data.minOnDuty, minOnDutyByWeekday: data.minOnDutyByWeekday })
      .where(eq(departments.id, data.id))
    return { ok: true }
  })

/** Feishu discovery for setup: attendance groups + shifts, to pick ids without copy-pasting. */
export const feishuDiscoveryFn = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .handler(async () => {
    const { feishu, feishuEnabled } = await import('#/server/services/feishu')
    if (!feishuEnabled()) return { enabled: false as const, groups: [], shifts: [] }
    try {
      const [groups, shifts] = await Promise.all([
        feishu.attendance.listGroups(),
        feishu.attendance.listShifts(),
      ])
      return { enabled: true as const, groups, shifts }
    } catch (e) {
      return { enabled: true as const, groups: [], shifts: [], error: (e as Error).message }
    }
  })

export const syncDirectoryFn = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .handler(async () => {
    const { syncDirectory } = await import('#/server/services/directory')
    const { generateHorizon } = await import('#/server/services/schedule')
    try {
      const r = await syncDirectory()
      const generated = await generateHorizon()
      return { ...r, generated }
    } catch (e) {
      console.error('[sync] directory sync failed', e)
      // DB errors carry the full SQL; Feishu errors carry a useful code and message
      const msg =
        e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e)
      throw new Error(msg.slice(0, 300))
    }
  })

export const generateHorizonFn = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .handler(async () => {
    const { generateHorizon, resyncUpcoming } = await import('#/server/services/schedule')
    const { applyHolidays } = await import('#/server/services/holidays')
    const generated = await generateHorizon()
    await applyHolidays()
    // also re-send what already exists, so Feishu catches up after a rule was linked late
    return { generated, synced: await resyncUpcoming() }
  })

// ───────── people & ledger ─────────

export const listPeopleFn = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .handler(async () => {
    const { db, employees, policies, departments } = await import('@jinx/db')
    const { asc, eq } = await import('drizzle-orm')
    const s = await import('#/server/services/schedule')
    const rows = await db
      .select({ employee: employees, policy: policies, department: departments })
      .from(employees)
      .leftJoin(policies, eq(employees.policyId, policies.id))
      .leftJoin(departments, eq(employees.departmentId, departments.id))
      .orderBy(asc(employees.name))
    const out = []
    for (const r of rows) {
      const l = await s.ledgerFor(db, r.employee, r.policy)
      out.push({
        id: r.employee.id,
        name: r.employee.name,
        avatarUrl: r.employee.avatarUrl,
        feishuUserId: r.employee.feishuUserId,
        role: r.employee.role,
        active: r.employee.active,
        policyId: r.policy?.id ?? null,
        policyName: r.policy?.name ?? null,
        policyKind: r.policy?.kind ?? null,
        policySince: r.employee.policySince,
        departmentName: r.department?.name ?? null,
        linked: Boolean(r.employee.userId),
        ledger: l && {
          available: l.available,
          settled: l.settled,
          adjustments: l.adjustments,
          committedExtra: l.committedExtra,
          weeks: l.weeks.slice(-8),
        },
      })
    }
    return out
  })

export const updateEmployeeFn = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .validator(
    z.object({
      id: uuid,
      policyId: uuid.nullable().optional(),
      policySince: isoDate.nullable().optional(),
      role: z.enum(['employee', 'admin']).optional(),
      active: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { db, employees } = await import('@jinx/db')
    const { eq } = await import('drizzle-orm')
    const { id, ...set } = data
    await db.update(employees).set(set).where(eq(employees.id, id))
    return { ok: true }
  })

export const addLedgerAdjustmentFn = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .validator(
    z.object({
      employeeId: uuid,
      days: z
        .number()
        .int()
        .min(-30)
        .max(30)
        .refine((n) => n !== 0),
      reason: z.string().min(1).max(200),
    }),
  )
  .handler(async ({ data, context }) => {
    const { db, ledgerAdjustments } = await import('@jinx/db')
    const { today } = await import('#/server/services/schedule')
    await db
      .insert(ledgerAdjustments)
      .values({ ...data, effectiveOn: today(), createdBy: context.viewer.employee.id })
    return { ok: true }
  })

// ───────── sync health ─────────

export const jobsStatusFn = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .handler(async () => {
    const { db, jobs } = await import('@jinx/db')
    const { desc, eq, count, sql } = await import('drizzle-orm')
    // jobs the worker finished without doing anything (e.g. Feishu not configured) are 'skipped'
    const bucket = sql<string>`case when ${jobs.status} = 'done' and ${jobs.lastError} like 'skipped:%' then 'skipped' else ${jobs.status}::text end`
    const byStatus = await db.select({ status: bucket, n: count() }).from(jobs).groupBy(bucket)
    const failed = await db
      .select()
      .from(jobs)
      .where(eq(jobs.status, 'failed'))
      .orderBy(desc(jobs.updatedAt))
      .limit(50)
    const skippedBy = await db
      .select({ reason: jobs.lastError, n: count() })
      .from(jobs)
      .where(
        // a later successful push means the problem was fixed; older skips are history
        sql`${jobs.status} = 'done' and ${jobs.lastError} like 'skipped:%' and ${jobs.createdAt} > coalesce((select max(j2.created_at) from jobs j2 where j2.kind = ${jobs.kind} and j2.status = 'done' and j2.last_error is null), '-infinity')`,
      )
      .groupBy(jobs.lastError)
    return {
      counts: Object.fromEntries(byStatus.map((b) => [b.status, b.n])) as Record<string, number>,
      /** 'unconfigured' = no Feishu credentials; 'unlinked' = rule without group/shift */
      skipped: {
        unconfigured: skippedBy.find((r) => r.reason?.includes('not configured'))?.n ?? 0,
        unlinked: skippedBy.find((r) => r.reason?.includes('not linked'))?.n ?? 0,
      },
      failed: failed.map((j) => ({
        id: j.id,
        kind: j.kind,
        attempts: j.attempts,
        lastError: j.lastError,
        updatedAt: j.updatedAt.toISOString(),
      })),
    }
  })

export const retryJobFn = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .validator(z.object({ id: uuid.optional() }))
  .handler(async ({ data }) => {
    const { db, jobs } = await import('@jinx/db')
    const { and, eq } = await import('drizzle-orm')
    await db
      .update(jobs)
      .set({ status: 'pending', runAt: new Date(), attempts: 0 })
      .where(
        data.id ? and(eq(jobs.id, data.id), eq(jobs.status, 'failed')) : eq(jobs.status, 'failed'),
      )
    return { ok: true }
  })

export const devEmployeesFn = createServerFn({ method: 'GET' }).handler(async () => {
  const { env } = await import('#/server/env')
  if (!env.devLogin) return []
  const { db, employees, departments } = await import('@jinx/db')
  const { asc, eq } = await import('drizzle-orm')
  return db
    .select({
      id: employees.id,
      name: employees.name,
      role: employees.role,
      department: departments.name,
    })
    .from(employees)
    .leftJoin(departments, eq(employees.departmentId, departments.id))
    .orderBy(asc(employees.role), asc(employees.name))
})

export const approvalSettingsFn = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .handler(async () => {
    const { approvalConfig } = await import('#/server/services/approval')
    return approvalConfig()
  })

/**
 * Save the approval settings. The workflow is checked against Feishu first: it must exist, and
 * Jinx Day must be able to fill its form for every ticked action (including a 申请类型 option
 * for each, when more than one action shares it); its events are then subscribed.
 */
export const saveApprovalSettingsFn = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .validator(
    z.object({
      enabled: z.boolean(),
      code: z.string().trim().max(100).nullable(),
      actions: z.object({ rest: z.boolean(), swap: z.boolean(), free_day: z.boolean() }),
    }),
  )
  .handler(async ({ data }) => {
    const { saveApprovalConfig } = await import('#/server/services/approval')
    const { feishu, feishuEnabled } = await import('#/server/services/feishu')
    const { buildApprovalForm, hasTypeField } = await import('@jinx/feishu')
    const { env } = await import('#/server/env')
    const code = data.code || null
    const ticked = (Object.keys(data.actions) as (keyof typeof data.actions)[]).filter(
      (k) => data.actions[k],
    )
    let name: string | null = null
    if (data.enabled) {
      if (!code) return { ok: false as const, error: 'no_code' }
      if (!ticked.length) return { ok: false as const, error: 'no_actions' }
      if (!feishuEnabled()) return { ok: false as const, error: 'feishu_not_configured' }
      try {
        const def = await feishu.approval.getDefinition(code)
        // several actions in one workflow: approvers (and branches) need to tell them apart
        if (ticked.length > 1 && !hasTypeField(def.widgets))
          return { ok: false as const, error: 'no_type_field' }
        const unfillable = new Set<string>()
        for (const action of ticked) {
          const built = buildApprovalForm(def.widgets, {
            action,
            date: '2026-01-01',
            text: 'check',
            timeZone: env.timeZone,
          })
          if (!built.ok) for (const f of built.unfillable) unfillable.add(f)
        }
        if (unfillable.size)
          return { ok: false as const, error: `unfillable:${[...unfillable].join('、')}` }
        await feishu.approval.subscribe(code)
        name = def.name
      } catch (e) {
        return { ok: false as const, error: `feishu:${(e as Error).message.slice(0, 300)}` }
      }
    }
    const cfg = { enabled: data.enabled, code, name, actions: data.actions }
    await saveApprovalConfig(cfg)
    return { ok: true as const, config: cfg }
  })
