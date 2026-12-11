/**
 * Dev seed: two policies, two departments, a handful of employees, 4 weeks of generated workdays,
 * and the spec scenario — in 市场部 (min 2 on duty) C and D already rest on Friday, leaving A and B.
 * Safe to re-run: wipes app tables first. Never run against production.
 */
import { addDays, eachDate, todayIn, weekStart } from '@jinx/core'
import { sql } from 'drizzle-orm'
import { db, departments, employees, policies, scheduleDays, sqlClient } from './index'

if (process.env.NODE_ENV === 'production') throw new Error('refusing to seed in production')

await db.execute(
  sql`truncate approval_requests, settings, schedule_events, schedule_days, swap_requests, free_days, ledger_adjustments, jobs, employees, departments, policies restart identity cascade`,
)

const [flex] = await db
  .insert(policies)
  .values({
    name: '做六休一',
    kind: 'flex_rest',
    allowedRestWeekdays: [1, 2, 3, 4, 5, 6, 7],
    restDaysPerWeek: 1,
    horizonWeeks: 4,
  })
  .returning()
const [fixed] = await db
  .insert(policies)
  .values({ name: '双休', kind: 'fixed_weekend', allowedRestWeekdays: [6, 7], restDaysPerWeek: 2 })
  .returning()

await db.insert(departments).values([
  { id: 'od-dev-tech', name: '市场部', minOnDuty: 2 },
  { id: 'od-dev-ops', name: '运营部', minOnDuty: 1 },
])

const today = todayIn('Asia/Shanghai')
const monday = weekStart(today)
const since = addDays(monday, -14)
const people = [
  {
    name: '管理员',
    feishuUserId: 'dev_admin',
    departmentId: 'od-dev-ops',
    policyId: fixed!.id,
    role: 'admin' as const,
  },
  { name: 'A 阿杰', feishuUserId: 'dev_a', departmentId: 'od-dev-tech', policyId: flex!.id },
  { name: 'B 小白', feishuUserId: 'dev_b', departmentId: 'od-dev-tech', policyId: flex!.id },
  { name: 'C 晨晨', feishuUserId: 'dev_c', departmentId: 'od-dev-tech', policyId: flex!.id },
  { name: 'D 大东', feishuUserId: 'dev_d', departmentId: 'od-dev-tech', policyId: flex!.id },
  { name: 'E 二丫', feishuUserId: 'dev_e', departmentId: 'od-dev-ops', policyId: flex!.id },
  { name: 'F 方方', feishuUserId: 'dev_f', departmentId: 'od-dev-ops', policyId: fixed!.id },
]
const emps = await db
  .insert(employees)
  .values(people.map((p) => ({ ...p, policySince: since })))
  .returning()

const byName = (prefix: string) => emps.find((e) => e.name.startsWith(prefix))!
const friday = addDays(monday, 4)
const rests = new Map<string, string[]>([
  [byName('C').id, [addDays(since, 2), addDays(since, 9), friday]],
  [byName('D').id, [addDays(since, 3), addDays(since, 10), friday]],
  [byName('B').id, [addDays(since, 5), addDays(since, 12), addDays(monday, 5)]],
  // A worked 7 days in each of the last two weeks → owed 2 days of 排班调休
  [byName('E').id, [addDays(since, 6), addDays(since, 13)]],
])
const end = addDays(monday, 27)
const rows = []
for (const e of emps.filter((e) => e.policyId === flex!.id)) {
  const r = new Set(rests.get(e.id) ?? [])
  for (const d of eachDate(since, end))
    rows.push({
      employeeId: e.id,
      date: d,
      status: r.has(d) ? ('rest' as const) : ('work' as const),
      source: 'generated' as const,
    })
}
await db.insert(scheduleDays).values(rows)

console.log(
  `seeded ${emps.length} employees, ${rows.length} schedule cells (week of ${monday}; C & D rest ${friday})`,
)
await sqlClient.end()
