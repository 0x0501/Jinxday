import { createFileRoute } from '@tanstack/react-router'

/** CSV export of the schedule + 排班调休 ledger for a date range: /api/admin/export?from=&to= */
export const Route = createFileRoute('/api/admin/export')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { getViewer } = await import('#/server/session')
        const viewer = await getViewer(request.headers)
        if (viewer?.employee?.role !== 'admin') return new Response('Forbidden', { status: 403 })
        const url = new URL(request.url)
        const from = url.searchParams.get('from') ?? ''
        const to = url.searchParams.get('to') ?? ''
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
          return new Response('from/to required (YYYY-MM-DD)', { status: 400 })
        }
        const { db, employees, policies, departments, scheduleDays } = await import('@jinx/db')
        const { and, eq, gte, lte, asc } = await import('drizzle-orm')
        const { eachDate } = await import('@jinx/core')
        const { m } = await import('#/paraglide/messages')
        const W = m.status_short_work()
        const R = m.status_short_rest()
        const F = m.status_short_free()
        const s = await import('#/server/services/schedule')
        const people = await db
          .select({ employee: employees, policy: policies, dept: departments.name })
          .from(employees)
          .leftJoin(policies, eq(employees.policyId, policies.id))
          .leftJoin(departments, eq(employees.departmentId, departments.id))
          .where(eq(employees.active, true))
          .orderBy(asc(departments.name), asc(employees.name))
        const rows = await db
          .select()
          .from(scheduleDays)
          .where(and(gte(scheduleDays.date, from), lte(scheduleDays.date, to)))
        const cell = new Map(rows.map((r) => [`${r.employeeId}:${r.date}`, r.status]))
        const { calendarFor } = await import('#/server/services/holidays')
        const { isFixedWorkday } = await import('@jinx/core')
        const calendar = await calendarFor(db, from, to)
        const dates = eachDate(from, to)
        // names come from Feishu: a leading = + - @ would run as a formula in Excel, so defuse it
        const esc = (v: unknown) => {
          const t = String(v ?? '')
          const safe = /^[=+\-@\t\r]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t) ? `'${t}` : t
          return `"${safe.replace(/"/g, '""')}"`
        }
        const lines = [
          [
            m.ppl_col_person(),
            'Feishu user_id',
            m.ppl_col_dept(),
            m.ppl_col_group(),
            m.status_work(),
            m.status_rest(),
            m.status_free(),
            m.ppl_col_owed(),
            ...dates,
          ]
            .map(esc)
            .join(','),
        ]
        for (const p of people) {
          const statuses = dates.map((d) => cell.get(`${p.employee.id}:${d}`))
          const ledger = await s.ledgerFor(db, p.employee, p.policy)
          const isFixed = p.policy?.kind === 'fixed_weekend'
          const shown = statuses.map((st, i) =>
            isFixed
              ? isFixedWorkday(dates[i]!, calendar)
                ? W
                : R
              : st === 'work'
                ? W
                : st === 'rest'
                  ? R
                  : st === 'free'
                    ? F
                    : '',
          )
          lines.push(
            [
              p.employee.name,
              p.employee.feishuUserId,
              p.dept,
              p.policy?.name,
              shown.filter((x) => x === W).length,
              shown.filter((x) => x === R).length,
              shown.filter((x) => x === F).length,
              ledger?.available ?? '',
              ...shown,
            ]
              .map(esc)
              .join(','),
          )
        }
        return new Response('﻿' + lines.join('\n'), {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="jinx-day-${from}_${to}.csv"`,
          },
        })
      },
    },
  },
})
