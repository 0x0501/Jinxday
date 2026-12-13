import { createServerFn } from '@tanstack/react-start'
import { addDays, eachDate, todayIn, type DayStatus } from '@jinx/core'
import { z } from 'zod'
import { isoDate, range } from './schemas'
import { authed } from '#/server/middleware'

/** Session + profile for the shell. Never throws (returns null when signed out). */
export const getSessionInfo = createServerFn({ method: 'GET' }).handler(async () => {
  const { getViewer } = await import('#/server/session')
  const { env } = await import('#/server/env')
  const v = await getViewer()
  return {
    signedIn: Boolean(v),
    employee: v?.employee
      ? {
          id: v.employee.id,
          name: v.employee.name,
          // directory sync stores the Feishu avatar; the OAuth profile image is the fallback
          avatarUrl: v.employee.avatarUrl ?? v.user.image ?? null,
          role: v.employee.role,
        }
      : null,
    policy: v?.policy
      ? {
          id: v.policy.id,
          name: v.policy.name,
          kind: v.policy.kind,
          allowedRestWeekdays: v.policy.allowedRestWeekdays,
          restDaysPerWeek: v.policy.restDaysPerWeek,
        }
      : null,
    department: v?.department ? { id: v.department.id, name: v.department.name } : null,
    devLogin: env.devLogin,
    feishuAppId: env.feishu.appId || null,
    today: todayIn(env.timeZone),
  }
})

export const getMyCalendar = createServerFn({ method: 'GET' })
  .middleware([authed])
  .validator(range)
  .handler(async ({ data, context }) => {
    const { db, freeDays, swapRequests, employees } = await import('@jinx/db')
    const { and, eq, gte, lte, or, inArray } = await import('drizzle-orm')
    const s = await import('#/server/services/schedule')
    const { employee, policy } = context.viewer
    const mine = (await s.statusesFor(db, [employee.id], data.from, data.to)).get(employee.id)!
    const fds = policy
      ? await db
          .select({ date: freeDays.date, reason: freeDays.reason })
          .from(freeDays)
          .where(
            and(
              eq(freeDays.policyId, policy.id),
              gte(freeDays.date, data.from),
              lte(freeDays.date, data.to),
            ),
          )
      : []

    // department on-duty vs minimum per day (helps employees pick a day that will be accepted)
    const staffing: Record<string, { onDuty: number; min: number }> = {}
    const { calendarFor, calendarLabels } = await import('#/server/services/holidays')
    const calendar = await calendarFor(db, data.from, data.to)
    if (employee.departmentId) {
      for (const d of eachDate(data.from, data.to)) {
        const members = await s.departmentDay(db, employee.departmentId, d)
        const { onDutyCount } = await import('@jinx/core')
        staffing[d] = {
          onDuty: onDutyCount(d, members, calendar),
          min: await s.minOnDutyFor(db, employee.departmentId, d),
        }
      }
    }

    const swaps = await db
      .select()
      .from(swapRequests)
      .where(
        and(
          or(eq(swapRequests.requesterId, employee.id), eq(swapRequests.targetId, employee.id)),
          gte(swapRequests.createdAt, new Date(Date.now() - 30 * 86_400_000)),
        ),
      )
    const peopleIds = [...new Set(swaps.flatMap((x) => [x.requesterId, x.targetId]))]
    const people = peopleIds.length
      ? await db
          .select({ id: employees.id, name: employees.name, avatarUrl: employees.avatarUrl })
          .from(employees)
          .where(inArray(employees.id, peopleIds))
      : []
    const byId = new Map(people.map((p) => [p.id, p]))
    const ledger = await s.ledgerFor(db, employee, policy)
    const { holidayNotes } = await import('#/server/services/holidays')
    // breaks from the last month on, and next year's balance once something already counts in it
    const notes = policy ? await holidayNotes(db, employee.id, policy, addDays(s.today(), -30)) : []
    const { weekYear } = await import('@jinx/core')
    const now = s.today()
    const year = weekYear(now, await calendarFor(db, addDays(now, -14), addDays(now, 14)))
    const next = ledger && (await s.ledgerFor(db, employee, policy, year + 1))
    const nextYear =
      next && (next.adjustments !== 0 || next.committedExtra !== 0 || next.carried !== 0)
        ? { year: year + 1, available: next.available }
        : null
    const { pendingRests } = await import('#/server/services/approval')
    const pending = (await pendingRests(db, [employee.id], data.from, data.to)).get(employee.id)

    return {
      days: Object.fromEntries(mine) as Record<string, DayStatus>,
      freeDays: fds,
      /** rest days waiting for approval; still workdays until approved */
      pendingRest: [...(pending ?? [])],
      /** public holidays and 补班 days, by date */
      holidays: await calendarLabels(db, data.from, data.to),
      staffing,
      ledger: ledger && {
        available: ledger.available,
        settled: ledger.settled,
        adjustments: ledger.adjustments,
        committedExtra: ledger.committedExtra,
        carried: ledger.carried,
      },
      holidayNotes: notes,
      ledgerYear: year,
      nextYear,
      swaps: swaps
        .toSorted((a, b) => +b.createdAt - +a.createdAt)
        .map((x) => ({
          id: x.id,
          date: x.date,
          exchangedDate: x.exchangedDate,
          status: x.status,
          message: x.message,
          failureReason: x.failureReason,
          direction: x.requesterId === employee.id ? ('outgoing' as const) : ('incoming' as const),
          other: byId.get(x.requesterId === employee.id ? x.targetId : x.requesterId) ?? null,
          createdAt: x.createdAt.toISOString(),
        })),
    }
  })

async function wrap<T>(fn: () => Promise<T>) {
  const { DomainError } = await import('#/server/services/schedule')
  try {
    return await fn()
  } catch (e) {
    if (e instanceof DomainError) throw new Error(e.code, { cause: e })
    throw e
  }
}

export const requestRestFn = createServerFn({ method: 'POST' })
  .middleware([authed])
  .validator(z.object({ date: isoDate }))
  .handler(async ({ data, context }) => {
    const s = await import('#/server/services/schedule')
    return wrap(() => s.requestRest(context.viewer.employee.id, data.date))
  })

export const cancelRestFn = createServerFn({ method: 'POST' })
  .middleware([authed])
  .validator(z.object({ date: isoDate }))
  .handler(async ({ data, context }) => {
    const s = await import('#/server/services/schedule')
    await wrap(() => s.cancelRest(context.viewer.employee.id, data.date))
    return { ok: true }
  })

export const withdrawRestRequestFn = createServerFn({ method: 'POST' })
  .middleware([authed])
  .validator(z.object({ date: isoDate }))
  .handler(async ({ data, context }) => {
    const { withdrawRestRequest } = await import('#/server/services/approval')
    return { ok: await withdrawRestRequest(context.viewer.employee.id, data.date) }
  })

export const createSwapFn = createServerFn({ method: 'POST' })
  .middleware([authed])
  .validator(
    z.object({
      date: isoDate,
      targetId: z.string().uuid(),
      message: z.string().max(200).optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const s = await import('#/server/services/schedule')
    const row = await wrap(() =>
      s.createSwap(context.viewer.employee.id, data.targetId, data.date, data.message),
    )
    return { id: row.id }
  })

export const respondSwapFn = createServerFn({ method: 'POST' })
  .middleware([authed])
  .validator(
    z.object({ swapId: z.string().uuid(), response: z.enum(['accept', 'decline', 'withdraw']) }),
  )
  .handler(async ({ data, context }) => {
    const s = await import('#/server/services/schedule')
    const r = await wrap(() =>
      s.respondSwap(data.swapId, context.viewer.employee.id, data.response),
    )
    return { status: r.status, changed: r.changed, detail: 'detail' in r ? r.detail : undefined }
  })

/** Dept colleagues resting on a date — lets employees propose a swap proactively. */
export const swapCandidatesFn = createServerFn({ method: 'GET' })
  .middleware([authed])
  .validator(z.object({ date: isoDate }))
  .handler(async ({ data, context }) => {
    const s = await import('#/server/services/schedule')
    const { db } = await import('@jinx/db')
    const members = await s.departmentDay(db, context.viewer.employee.departmentId, data.date)
    return members
      .filter(
        (m) =>
          m.employeeId !== context.viewer.employee.id &&
          m.policyKind === 'flex_rest' &&
          m.status === 'rest',
      )
      .map((m) => ({ id: m.employeeId, name: m.name }))
  })

/** Read-only overtime from Feishu (加班调休 lives in Feishu, separate from 排班调休). */
export const myOvertimeFn = createServerFn({ method: 'GET' })
  .middleware([authed])
  .handler(async ({ context }) => {
    const { feishu, feishuEnabled } = await import('#/server/services/feishu')
    const { env } = await import('#/server/env')
    if (!feishuEnabled()) return { enabled: false as const, items: [] }
    const to = todayIn(env.timeZone)
    const from = addDays(to, -29)
    try {
      const rows = await feishu.attendance.queryApprovals(
        [context.viewer.employee.feishuUserId],
        from,
        to,
      )
      const items = rows.flatMap((r) =>
        (r.overtime_works ?? []).map((o) => ({
          date: r.date,
          start: o.start_time,
          end: o.end_time,
          duration: o.duration,
          unit: o.unit,
        })),
      )
      return { enabled: true as const, items }
    } catch (e) {
      return { enabled: true as const, items: [], error: (e as Error).message }
    }
  })

/** Client-side login failures (e.g. inside the Feishu webview) → server log. */
export const reportLoginIssueFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({ stage: z.string().max(40), message: z.string().max(500), ua: z.string().max(300) }),
  )
  .handler(async ({ data }) => {
    console.warn(`[login] ${data.stage}: ${data.message} | ${data.ua}`)
    return { ok: true }
  })
