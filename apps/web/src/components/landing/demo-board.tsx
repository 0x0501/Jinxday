import {
  addDays,
  checkStaffing,
  NO_HOLIDAYS,
  planSwap,
  type DayStatus,
  type MemberDay,
} from '@jinx/core'
import { Check, RotateCcw, Users } from 'lucide-react'
import { useState } from 'react'
import { Button } from '#/components/ui/button'
import { dayLabel, shortDate, statusShort, weekdayShort } from '#/lib/i18n'
import { cn } from '#/lib/utils'
import { m } from '#/paraglide/messages'

const MON = '2026-12-07'
const DAYS = Array.from({ length: 7 }, (_, i) => addDays(MON, i))
const FRI = DAYS[4]!
const SAT = DAYS[5]!
const MIN = 2

type Person = { id: string; name: () => string; you?: boolean }
const PEOPLE: Person[] = [
  { id: 'you', name: m.demo_you, you: true },
  { id: 'bea', name: m.demo_p2 },
  { id: 'chen', name: m.demo_p3 },
  { id: 'dana', name: m.demo_p4 },
]

type Week = Record<string, Record<string, DayStatus>>
function initial(): Week {
  const w: Week = {}
  for (const p of PEOPLE) w[p.id] = Object.fromEntries(DAYS.map((d) => [d, 'work' as DayStatus]))
  w.bea![SAT] = 'rest'
  w.chen![FRI] = 'rest'
  w.dana![FRI] = 'rest'
  return w
}

type State =
  | { kind: 'idle' }
  | { kind: 'booked'; day: string }
  | { kind: 'blocked'; day: string; candidates: string[] }
  | { kind: 'swapped'; day: string; with: string }

/**
 * The product doing its job: a real week for a 4-person team with a minimum of 2 on duty.
 * Uses the same staffing and swap rules as the server (@jinx/core).
 */
export function DemoBoard() {
  const [week, setWeek] = useState<Week>(initial)
  const [state, setState] = useState<State>({ kind: 'idle' })

  const members = (d: string): MemberDay[] =>
    PEOPLE.map((p) => ({ employeeId: p.id, policyKind: 'flex_rest', status: week[p.id]![d] }))
  const onDuty = (d: string) => members(d).filter((x) => x.status === 'work').length
  const nameOf = (id: string) => PEOPLE.find((p) => p.id === id)!.name()

  const pick = (d: string) => {
    if (week.you![d] === 'rest') return
    const check = checkStaffing(d, members(d), MIN, ['you'], NO_HOLIDAYS)
    if (!check.ok) {
      setState({
        kind: 'blocked',
        day: d,
        candidates: PEOPLE.filter((p) => week[p.id]![d] === 'rest').map((p) => p.id),
      })
      return
    }
    // move the single rest day of the week
    const next = structuredClone(week)
    for (const x of DAYS) if (next.you![x] === 'rest') next.you![x] = 'work'
    next.you![d] = 'rest'
    setWeek(next)
    setState({ kind: 'booked', day: d })
  }

  const swap = (day: string, target: string) => {
    const plan = planSwap({
      requesterId: 'you',
      targetId: target,
      date: day,
      requesterWeek: new Map(Object.entries(week.you!)),
      targetWeek: new Map(Object.entries(week[target]!)),
      targetAllowedWeekdays: [1, 2, 3, 4, 5, 6, 7],
    })
    if (!plan.ok) return
    const next = structuredClone(week)
    for (const c of plan.changes) next[c.employeeId]![c.date] = c.to
    setWeek(next)
    setState({ kind: 'swapped', day, with: target })
  }

  const reset = () => {
    setWeek(initial())
    setState({ kind: 'idle' })
  }

  return (
    <div data-ui className="overflow-hidden rounded-xl border bg-card text-[13px]">
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <div className="truncate font-medium">{m.demo_title()}</div>
          <div className="text-muted-foreground">{m.demo_min()}</div>
        </div>
        <span className="ml-auto hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex">
          <span className="size-2 rounded-full bg-brand" />
          {m.demo_label()}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-muted-foreground"
          onClick={reset}
          aria-label={m.demo_reset()}
        >
          <RotateCcw className="size-3.5" />
        </Button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[296px] sm:min-w-[520px] border-separate border-spacing-0">
          <thead>
            <tr className="text-muted-foreground">
              <th className="w-9 px-2 py-2 text-left text-xs font-normal sm:w-24 sm:px-4" />
              {DAYS.map((d) => (
                <th key={d} className="px-1 py-2 text-center text-xs font-normal">
                  <div>{weekdayShort(d)}</div>
                  <div className="tnum hidden text-foreground sm:block">{shortDate(d)}</div>
                </th>
              ))}
            </tr>
            <tr>
              <th className="px-2 pb-2 text-left text-xs font-normal text-muted-foreground sm:px-4">
                <span className="inline-flex items-center gap-1">
                  <Users className="size-3" />{' '}
                  <span className="hidden sm:inline">{m.demo_onduty()}</span>
                </span>
              </th>
              {DAYS.map((d) => {
                const n = onDuty(d)
                return (
                  <th
                    key={d}
                    className={cn(
                      'tnum pb-2 text-center text-xs font-medium transition-colors',
                      n < MIN
                        ? 'text-destructive'
                        : n === MIN
                          ? 'text-warn'
                          : 'text-muted-foreground',
                    )}
                  >
                    {n}/{MIN}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {PEOPLE.map((p) => (
              <tr key={p.id} className={cn(p.you && 'bg-brand/[0.04]')}>
                <th className="border-t px-2 py-1.5 text-left font-normal sm:px-4">
                  <span className="flex items-center gap-2">
                    <span
                      className={cn(
                        'grid size-5 place-items-center rounded-full text-[10px] font-medium',
                        p.you ? 'bg-brand text-brand-foreground' : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {p.name().slice(0, 1)}
                    </span>
                    <span className={cn('hidden sm:inline', p.you && 'font-medium')}>
                      {p.name()}
                    </span>
                  </span>
                </th>
                {DAYS.map((d) => {
                  const s = week[p.id]![d]!
                  const active =
                    (state.kind === 'blocked' && state.day === d && p.you) ||
                    ((state.kind === 'booked' || state.kind === 'swapped') &&
                      state.day === d &&
                      p.you)
                  const cell = (
                    <span
                      className={cn(
                        'grid h-8 place-items-center rounded-md text-xs font-medium transition-[background-color,color,box-shadow,transform] duration-200',
                        s === 'rest' ? 'bg-rest text-rest-ink' : 'bg-work text-work-ink',
                        active && 'ring-2 ring-brand ring-offset-1 ring-offset-card',
                      )}
                    >
                      <span className="sm:hidden">{statusShort(s)}</span>
                      <span className="hidden sm:inline">
                        {s === 'rest' ? m.status_rest() : m.status_work()}
                      </span>
                    </span>
                  )
                  return (
                    <td key={d} className="border-t px-0.5 py-1.5 sm:px-1">
                      {p.you ? (
                        <button
                          type="button"
                          onClick={() => pick(d)}
                          aria-label={`${dayLabel(d)} · ${m.me_take_break()}`}
                          className="block w-full rounded-md hover:[&>span]:ring-1 hover:[&>span]:ring-foreground/20 active:scale-[0.96]"
                        >
                          {cell}
                        </button>
                      ) : (
                        cell
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div aria-live="polite" className="min-h-[76px] border-t bg-surface px-4 py-3">
        {state.kind === 'idle' && <p className="text-muted-foreground">{m.demo_hint()}</p>}
        {state.kind === 'booked' && (
          <p className="flex items-start gap-2">
            <Check className="mt-0.5 size-4 shrink-0 text-rest-ink" />
            {m.demo_booked({ day: dayLabel(state.day) })}
          </p>
        )}
        {state.kind === 'blocked' && (
          <div className="space-y-2.5">
            <p>{m.demo_blocked({ day: dayLabel(state.day) })}</p>
            <div className="flex flex-wrap gap-2">
              {state.candidates.map((c) => (
                <Button
                  key={c}
                  size="sm"
                  variant="outline"
                  className="h-8"
                  onClick={() => swap(state.day, c)}
                >
                  {m.demo_swap_with({ name: nameOf(c) })}
                </Button>
              ))}
            </div>
          </div>
        )}
        {state.kind === 'swapped' && (
          <p className="flex items-start gap-2">
            <Check className="mt-0.5 size-4 shrink-0 text-rest-ink" />
            {m.demo_swapped({ name: nameOf(state.with), day: dayLabel(state.day) })}
          </p>
        )}
      </div>
    </div>
  )
}
