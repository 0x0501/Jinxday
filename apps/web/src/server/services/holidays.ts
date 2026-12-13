import {
  addDays,
  companyCalendar,
  holidayBreaks,
  parseChineseDays,
  weekStart,
  weekYear,
  type CalendarDay,
  type HolidayBreak,
  type ISODate,
} from '@jinx/core'
import {
  calendarDays,
  db,
  employees,
  ledgerAdjustments,
  policies,
  scheduleDays,
  type DbOrTx,
  type Tx,
} from '@jinx/db'
import { and, eq, gt, gte, inArray, lte } from 'drizzle-orm'
import { enqueue } from './jobs'
import { applyChanges, dateLabel, today, type Policy } from './schedule'

/** China's holiday calendar, maintained by https://github.com/vsme/chinese-days. */
const CALENDAR_URL = 'https://cdn.jsdelivr.net/npm/chinese-days/dist/chinese-days.json'

/**
 * Download the holiday calendar and update the stored copy from today on; dates already past are
 * never rewritten. The file is validated strictly and a bad download changes nothing, so a CDN
 * outage or a broken release never clears or corrupts holidays.
 */
export async function refreshCalendar(): Promise<number> {
  const res = await fetch(CALENDAR_URL, { signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`holiday calendar: HTTP ${res.status}`)
  const all = parseChineseDays(await res.json())
  if (all.length < 100) throw new Error(`holiday calendar: only ${all.length} days`)
  const now = today()
  return db.transaction(async (tx) => {
    const [stored] = await tx.select({ date: calendarDays.date }).from(calendarDays).limit(1)
    // the first load takes history too, so breaks that started before today are complete
    const days = stored ? all.filter((d) => d.date >= now) : all
    await tx.delete(calendarDays).where(gte(calendarDays.date, now))
    for (let i = 0; i < days.length; i += 500)
      await tx
        .insert(calendarDays)
        .values(days.slice(i, i + 500))
        .onConflictDoNothing()
    return days.length
  })
}

export async function calendarRows(tx: DbOrTx, from: ISODate, to: ISODate): Promise<CalendarDay[]> {
  return tx
    .select()
    .from(calendarDays)
    .where(and(gte(calendarDays.date, from), lte(calendarDays.date, to)))
}

/** Holidays and 补班 days in a range, for counting who is on duty. */
export async function calendarFor(tx: DbOrTx, from: ISODate, to: ISODate) {
  return companyCalendar(await calendarRows(tx, from, to))
}

/** Holiday breaks overlapping [from, to], each complete even where it runs past the range. */
export async function breaksOverlapping(tx: DbOrTx, from: ISODate, to: ISODate) {
  // the longest break is 9 days: reading two weeks either side always gets whole breaks
  const rows = await calendarRows(tx, addDays(from, -14), addDays(to, 14))
  return holidayBreaks(rows).filter((b) => b.end >= from && b.start <= to)
}

/** Last day a rule's schedule is generated to. */
function horizonEnd(p: Policy) {
  return addDays(weekStart(today()), p.horizonWeeks * 7 - 1)
}

/**
 * When a break's credit counts. `default`: the break's first day, so the credit falls in the same
 * year as the rest days of the break it pays for. `banked`: no earlier than the first week of the
 * year the break ends in, so a credit for 元旦 isn't wiped by the reset days after it arrives.
 */
const rangeLabel = (b: HolidayBreak) =>
  b.start === b.end ? dateLabel(b.start) : `${dateLabel(b.start)} – ${dateLabel(b.end)}`

/**
 * Bring every flexible rule in line with its holiday mode for breaks that haven't ended and fall
 * within its schedule horizon. Idempotent: safe to run on every housekeeping pass and after a
 * rule changes.
 *
 * - Credit: members of `default` and `banked` rules get the break's statutory days added to their
 *   排班调休 balance, once per break.
 * - `default`: generated workdays in a break become rest days. They count as rest, so with the
 *   credit only the statutory days are extra, as for someone on a fixed schedule.
 * - Leaving `default`: rest days it set, still untouched, go back to workdays. Switching a rule
 *   `off` also withdraws credits for breaks that haven't started.
 */
export async function applyHolidays(policyId?: string) {
  const now = today()
  const pols = await db
    .select()
    .from(policies)
    .where(and(eq(policies.kind, 'flex_rest'), policyId ? eq(policies.id, policyId) : undefined))
  let credited = 0
  let changed = 0
  for (const p of pols) {
    const members = (
      await db
        .select({ id: employees.id })
        .from(employees)
        .where(and(eq(employees.policyId, p.id), eq(employees.active, true)))
    ).map((m) => m.id)
    if (!members.length) continue
    const end = horizonEnd(p)
    const breaks = p.holidayMode === 'off' ? [] : await breaksOverlapping(db, now, end)

    await db.transaction(async (tx) => {
      if (p.holidayMode !== 'default') changed += await undoHolidayRest(tx, members, now)
      if (p.holidayMode === 'off')
        await tx
          .delete(ledgerAdjustments)
          .where(
            and(
              inArray(ledgerAdjustments.employeeId, members),
              gt(ledgerAdjustments.holidayStart, now),
            ),
          )

      for (const b of breaks) {
        // both modes date the credit at the break: it lands in the same year as the break itself
        const effectiveOn = b.start
        const fresh = await tx
          .insert(ledgerAdjustments)
          .values(
            members.map((employeeId) => ({
              employeeId,
              days: b.statutoryDays,
              reason: `${b.name}法定假日`,
              effectiveOn,
              holidayStart: b.start,
            })),
          )
          .onConflictDoNothing()
          .returning({ employeeId: ledgerAdjustments.employeeId })
        // credits dated by an earlier version move to the break
        await tx
          .update(ledgerAdjustments)
          .set({ effectiveOn })
          .where(
            and(
              inArray(ledgerAdjustments.employeeId, members),
              eq(ledgerAdjustments.holidayStart, b.start),
            ),
          )
        credited += fresh.length
        for (const { employeeId } of fresh)
          await enqueue(tx, 'notify.text', {
            employeeId,
            title: `${b.name}：排班调休 +${b.statutoryDays} 天`,
            content:
              p.holidayMode === 'default'
                ? `${rangeLabel(b)} 放假 ${b.dates.length} 天，${b.statutoryDays} 天法定假日已加入你的排班调休余额。放假的日子先抵当周的休息，再用这 ${b.statutoryDays} 天；还不够的算提前休，之后整周没休时补回。`
                : `${rangeLabel(b)} 照常按排班上班，${b.statutoryDays} 天法定假日已加入你的排班调休余额，可以选别的日子休。`,
            template: 'green',
          })
        if (p.holidayMode === 'default') changed += await restOnBreak(tx, members, b, now, end)
      }
    })
  }
  return { credited, changed }
}

/** Turn generated workdays of a break into rest days, within [from, to]. */
async function restOnBreak(tx: Tx, members: string[], b: HolidayBreak, from: ISODate, to: ISODate) {
  const dates = b.dates.filter((d) => d >= from && d <= to)
  if (!dates.length) return 0
  const rows = await tx
    .select({ employeeId: scheduleDays.employeeId, date: scheduleDays.date })
    .from(scheduleDays)
    .where(
      and(
        inArray(scheduleDays.employeeId, members),
        inArray(scheduleDays.date, dates),
        eq(scheduleDays.status, 'work'),
        eq(scheduleDays.source, 'generated'),
      ),
    )
  await applyChanges(
    tx,
    rows.map((r) => ({ ...r, from: 'work' as const, to: 'rest' as const })),
    { source: 'holiday', reason: `${b.name}放假` },
  )
  return rows.length
}

/** Upcoming rest days set by `default` mode and not changed since go back to workdays. */
async function undoHolidayRest(tx: Tx, members: string[], from: ISODate) {
  const rows = await tx
    .select({ employeeId: scheduleDays.employeeId, date: scheduleDays.date })
    .from(scheduleDays)
    .where(
      and(
        inArray(scheduleDays.employeeId, members),
        gte(scheduleDays.date, from),
        eq(scheduleDays.status, 'rest'),
        eq(scheduleDays.source, 'holiday'),
      ),
    )
  await applyChanges(
    tx,
    rows.map((r) => ({ ...r, from: 'rest' as const, to: 'work' as const })),
    { source: 'generated', reason: '取消节假日放假' },
  )
  return rows.length
}

/** Names of holidays and 补班 days in a range, for calendars. */
export async function calendarLabels(tx: DbOrTx, from: ISODate, to: ISODate) {
  const rows = await calendarRows(tx, from, to)
  return Object.fromEntries(rows.map((r) => [r.date, { kind: r.kind, name: r.name }])) as Record<
    ISODate,
    { kind: 'holiday' | 'workday'; name: string }
  >
}

/** How one holiday break counted for one person, for the balance card. */
export interface HolidayNote {
  name: string
  start: ISODate
  end: ISODate
  mode: 'default' | 'banked'
  /** the ledger year the break and its credit count in */
  year: number
  statutoryDays: number
  /** Days off: break days that were rest */
  restDays: number
  /** …of which covered the week's own rest */
  weeklyRest: number
  /** …taken beyond the week's rest and the statutory days */
  early: number
  /** statutory days left in the balance */
  banked: number
}

/** Holiday credits a person got for breaks from `from` on, and how each break counted. */
export async function holidayNotes(
  tx: DbOrTx,
  employeeId: string,
  policy: Policy,
  from: ISODate,
): Promise<HolidayNote[]> {
  if (policy.kind !== 'flex_rest' || policy.holidayMode === 'off') return []
  const credits = await tx
    .select({ days: ledgerAdjustments.days, start: ledgerAdjustments.holidayStart })
    .from(ledgerAdjustments)
    .where(
      and(eq(ledgerAdjustments.employeeId, employeeId), gte(ledgerAdjustments.holidayStart, from)),
    )
  if (!credits.length) return []
  const starts = credits.map((c) => c.start!).toSorted()
  const last = addDays(starts.at(-1)!, 14)
  const breaks = await breaksOverlapping(tx, starts[0]!, last)
  const cal = await calendarFor(tx, addDays(starts[0]!, -14), last)
  const rests = (
    await tx
      .select({ date: scheduleDays.date })
      .from(scheduleDays)
      .where(
        and(
          eq(scheduleDays.employeeId, employeeId),
          eq(scheduleDays.status, 'rest'),
          gte(scheduleDays.date, weekStart(starts[0]!)),
          lte(scheduleDays.date, last),
        ),
      )
  ).map((r) => r.date)
  const mode = policy.holidayMode
  return credits.flatMap((c) => {
    const b = breaks.find((x) => x.start === c.start)
    if (!b) return []
    const base = { name: b.name, start: b.start, end: b.end, mode, year: weekYear(b.start, cal) }
    if (mode === 'banked')
      return [
        { ...base, statutoryDays: c.days, restDays: 0, weeklyRest: 0, early: 0, banked: c.days },
      ]
    // in each week the break touches, rest beyond the weekly entitlement counts against the credit
    let restDays = 0
    let extra = 0
    for (let ws = weekStart(b.start); ws <= b.end; ws = addDays(ws, 7)) {
      const week = rests.filter((d) => d >= ws && d <= addDays(ws, 6))
      const onBreak = week.filter((d) => b.dates.includes(d)).length
      restDays += onBreak
      extra += Math.min(onBreak, Math.max(0, week.length - policy.restDaysPerWeek))
    }
    const used = Math.min(c.days, extra)
    return [
      {
        ...base,
        statutoryDays: c.days,
        restDays,
        weeklyRest: restDays - extra,
        early: extra - used,
        banked: c.days - used,
      },
    ]
  })
}
