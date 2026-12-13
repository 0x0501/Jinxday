import { createFileRoute, redirect } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isoWeekday, weekDates, type DayStatus, type ISODate } from '@jinx/core'
import { Hourglass, Loader2, Undo2, Users, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { create } from 'zustand'
import { PageHeader, TopbarShell } from '#/components/app-shell'
import { MonthCalendar, monthGrid, monthKey } from '#/components/month-calendar'
import { Legend, StatusBadge, statusCell } from '#/components/status'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import { Textarea } from '#/components/ui/textarea'
import {
  cancelRestFn,
  withdrawRestRequestFn,
  createSwapFn,
  getMyCalendar,
  getSessionInfo,
  myOvertimeFn,
  requestRestFn,
  respondSwapFn,
} from '#/fns/me'
import { dayLabel, daysText, errorText, shortDate, statusShort, swapFailText } from '#/lib/i18n'
import { cn } from '#/lib/utils'
import { m } from '#/paraglide/messages'

export const Route = createFileRoute('/me')({
  beforeLoad: async () => {
    const s = await getSessionInfo()
    if (!s.employee) throw redirect({ to: '/login' })
    return { session: s }
  },
  loader: ({ context }) => context.session,
  component: MePage,
})

const useMeUi = create<{
  month: string | null
  selected: ISODate | null
  setMonth: (m: string) => void
  select: (d: ISODate | null) => void
}>((set) => ({
  month: null,
  selected: null,
  setMonth: (month) => set({ month }),
  select: (selected) => set({ selected }),
}))

type SwapDialogState = { date: ISODate; reason: string; candidates: { id: string; name: string }[] }

function MePage() {
  const session = Route.useLoaderData()
  const qc = useQueryClient()
  const ui = useMeUi()
  const month = ui.month ?? monthKey(session.today)
  const grid = monthGrid(month)
  const isFlex = session.policy?.kind === 'flex_rest'

  const cal = useQuery({
    queryKey: ['me', 'calendar', grid.from, grid.to],
    queryFn: () => getMyCalendar({ data: { from: grid.from, to: grid.to } }),
    placeholderData: (prev) => prev,
    // a pending request is decided in Feishu: keep checking until it is
    refetchInterval: (q) => (q.state.data?.pendingRest.length ? 5_000 : false),
  })
  const refresh = () => qc.invalidateQueries({ queryKey: ['me'] })
  const [swapDialog, setSwapDialog] = useState<SwapDialogState | null>(null)

  const rest = useMutation({
    mutationFn: (date: ISODate) => requestRestFn({ data: { date } }),
    onSuccess: (r, date) => {
      if (r.ok && r.pending) {
        toast.success(m.me_rest_pending({ day: dayLabel(date) }), {
          description: m.me_rest_pending_sub(),
        })
        refresh()
      } else if (r.ok) {
        toast.success(m.me_rest_ok({ day: dayLabel(date) }), {
          description: r.usesBalance ? m.me_rest_ok_balance() : m.me_rest_ok_sync(),
        })
        refresh()
      } else if (r.candidates?.length) {
        // a swap can still make this day work: pick a colleague who is off
        setSwapDialog({
          date,
          reason:
            r.code === 'understaffed'
              ? m.swap_dialog_understaffed({
                  on: String(r.staffing!.onDutyAfter + 1),
                  min: String(r.staffing!.minOnDuty),
                })
              : m.swap_dialog_no_balance(),
          candidates: r.candidates,
        })
      } else if (r.code === 'understaffed') {
        toast.error(m.err_understaffed(), { description: m.swap_none_today() })
      } else toast.error(errorText(new Error(r.code)))
    },
    onError: (e) => toast.error(errorText(e)),
  })
  const cancel = useMutation({
    mutationFn: (date: ISODate) => cancelRestFn({ data: { date } }),
    onSuccess: (_r, date) => {
      toast.success(m.me_back_ok({ day: dayLabel(date) }))
      refresh()
    },
    onError: (e) => toast.error(errorText(e)),
  })

  const withdraw = useMutation({
    mutationFn: (date: ISODate) => withdrawRestRequestFn({ data: { date } }),
    onSuccess: () => {
      toast.success(m.appr_withdrawn())
      refresh()
    },
    onError: (e) => toast.error(errorText(e)),
  })

  // fixed-schedule staff have no stored schedule: they follow the public calendar
  const stored = cal.data?.days ?? {}
  const fixedStatus = (d: ISODate): DayStatus => {
    const hol = cal.data?.holidays[d]?.kind
    return (hol ? hol === 'workday' : isoWeekday(d) <= 5) ? 'work' : 'rest'
  }
  const days: Record<string, DayStatus | undefined> = isFlex
    ? stored
    : Object.fromEntries(grid.days.map((d) => [d, stored[d] ?? fixedStatus(d)]))
  const freeByDate = new Map((cal.data?.freeDays ?? []).map((f) => [f.date, f.reason]))
  const pendingRest = new Set(cal.data?.pendingRest ?? [])
  const sel = ui.selected
  const allowed = session.policy?.allowedRestWeekdays ?? []

  const dayPanel = sel ? (
    <DayPanel
      date={sel}
      status={days[sel]}
      isFlex={isFlex}
      isPast={sel < session.today}
      weekdayAllowed={allowed.includes(isoWeekday(sel))}
      restsThisWeek={weekDates(sel).filter((d) => days[d] === 'rest' || pendingRest.has(d)).length}
      pending={pendingRest.has(sel)}
      freeReason={freeByDate.get(sel)}
      deptName={session.department?.name ?? ''}
      staffing={cal.data?.staffing[sel]}
      busy={rest.isPending || cancel.isPending || withdraw.isPending}
      onRest={() => rest.mutate(sel)}
      onWithdraw={() => withdraw.mutate(sel)}
      onCancel={() => cancel.mutate(sel)}
      onClose={() => ui.select(null)}
    />
  ) : null

  return (
    <TopbarShell user={session.employee!}>
      <PageHeader
        title={m.me_title()}
        sub={m.me_scope({ dept: session.department?.name ?? m.me_unassigned() })}
        actions={
          cal.isFetching ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : null
        }
      />

      {!isFlex && <p className="mb-6 rounded-lg bg-muted px-4 py-3 text-sm">{m.me_fixed_note()}</p>}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          <div className="rounded-xl border bg-card p-3 sm:p-5">
            <MonthCalendar
              month={month}
              onMonthChange={ui.setMonth}
              today={session.today}
              selected={sel}
              onSelect={(d) => ui.select(d === sel ? null : d)}
              dayClassName={(d) => {
                const s = days[d]
                return cn(
                  s
                    ? cn(statusCell[s], 'hover:brightness-[0.97] dark:hover:brightness-110')
                    : 'bg-muted/40 hover:bg-muted',
                  // waiting for approval: still a workday, marked with a dashed outline
                  pendingRest.has(d) &&
                    'outline-1 -outline-offset-2 outline-rest-ink outline-dashed',
                )
              }}
              renderDay={(d) => {
                const s = days[d]
                const st = cal.data?.staffing[d]
                const tight =
                  st && st.min > 0 && d >= session.today && s === 'work' && st.onDuty <= st.min
                const hol = cal.data?.holidays[d]
                // 补班 only means something to people on a fixed schedule
                const showHol = hol && (hol.kind === 'holiday' || !isFlex)
                return (
                  <>
                    {showHol && <HolidayMark kind={hol.kind} name={hol.name} />}
                    <span className="mt-auto flex items-end justify-between gap-0.5">
                      <span className="text-[11px] font-semibold sm:text-xs">
                        {pendingRest.has(d) ? (
                          <span className="text-rest-ink" title={m.appr_pending()}>
                            <Hourglass
                              className="size-3.5 sm:hidden"
                              aria-label={m.appr_pending()}
                            />
                            <span className="hidden sm:inline">{m.appr_pending_short()}</span>
                          </span>
                        ) : s ? (
                          statusShort(s)
                        ) : (
                          ''
                        )}
                      </span>
                      {isFlex && tight && (
                        <span
                          title={m.me_tight()}
                          className="tnum hidden items-center gap-0.5 text-[10px] font-medium text-warn sm:flex"
                        >
                          <Users className="size-3" />
                          {st.onDuty}/{st.min}
                        </span>
                      )}
                      {isFlex && tight && (
                        <span className="size-1.5 rounded-full bg-warn sm:hidden" />
                      )}
                    </span>
                    {freeByDate.has(d) && (
                      <span className="sr-only">
                        {m.me_free_reason({ reason: freeByDate.get(d)! })}
                      </span>
                    )}
                  </>
                )
              }}
            />
            <Legend className="mt-4" />
          </div>
          <SwapList swaps={cal.data?.swaps ?? []} onChanged={refresh} />
        </div>

        <aside className="space-y-6 lg:sticky lg:top-20">
          <div className="hidden lg:block">
            {dayPanel ?? (
              <div className="rounded-xl bg-muted/60 p-4">
                <div className="text-sm font-medium">{m.me_select_day()}</div>
                <p className="mt-1 text-sm text-muted-foreground">{m.me_select_hint()}</p>
              </div>
            )}
          </div>
          <Balances
            isFlex={isFlex}
            available={cal.data?.ledger?.available}
            notes={cal.data?.holidayNotes ?? []}
            ledgerYear={cal.data?.ledgerYear ?? 0}
            nextYear={cal.data?.nextYear ?? null}
          />
        </aside>
      </div>

      {dayPanel && (
        <div className="fixed inset-x-0 bottom-0 z-40 rounded-t-2xl border-x border-t bg-popover p-4 pb-[max(env(safe-area-inset-bottom),1rem)] shadow-[0_-12px_32px_-16px_rgb(0_0_0/0.25)] animate-in slide-in-from-bottom-4 duration-200 lg:hidden">
          {dayPanel}
        </div>
      )}

      {swapDialog && (
        <SwapDialog
          {...swapDialog}
          onClose={() => setSwapDialog(null)}
          onSent={() => {
            setSwapDialog(null)
            refresh()
          }}
        />
      )}
    </TopbarShell>
  )
}

/** Holiday name (or 补班) in the corner of a day; a dot on phones. */
function HolidayMark({ kind, name }: { kind: 'holiday' | 'workday'; name: string }) {
  const label = kind === 'holiday' ? m.cal_holiday({ name }) : m.cal_workday_sr({ name })
  return (
    <span
      title={label}
      className={cn(
        'absolute top-1 right-1 sm:top-1.5 sm:right-1.5',
        kind === 'holiday' ? 'text-brand' : 'text-muted-foreground',
      )}
    >
      <span className="block size-1.5 rounded-full bg-current sm:hidden" />
      <span className="hidden max-w-[5em] truncate text-[10px] leading-none font-medium sm:block">
        {kind === 'holiday' ? name : m.cal_workday()}
      </span>
      <span className="sr-only">{label}</span>
    </span>
  )
}

type HolidayNote = NonNullable<Awaited<ReturnType<typeof getMyCalendar>>['holidayNotes']>[number]

/** How a break counted: the same days in both modes, only taken at different times. */
function holidayParts(n: HolidayNote, year: number) {
  const parts =
    n.mode === 'banked'
      ? [m.me_holiday_work()]
      : [
          m.me_holiday_off({ days: daysText(n.restDays) }),
          n.weeklyRest > 0 && m.me_holiday_weekly({ days: daysText(n.weeklyRest) }),
          n.statutoryDays - n.banked > 0 &&
            m.me_holiday_statutory({ days: daysText(n.statutoryDays - n.banked) }),
          n.early > 0 && m.me_holiday_early({ days: daysText(n.early) }),
        ]
  if (n.banked > 0) parts.push(m.me_holiday_banked({ days: daysText(n.banked) }))
  if (n.year !== year) parts.push(m.me_holiday_year({ year: String(n.year) }))
  return parts.filter(Boolean).join(' · ')
}

function Balances({
  isFlex,
  available,
  notes,
  ledgerYear,
  nextYear,
}: {
  isFlex: boolean
  available?: number
  notes: HolidayNote[]
  ledgerYear: number
  nextYear: { year: number; available: number } | null
}) {
  const { data } = useQuery({
    queryKey: ['me', 'overtime'],
    queryFn: () => myOvertimeFn(),
    staleTime: 5 * 60_000,
  })
  const hours = (data?.items ?? []).reduce(
    (a, o) => a + (o.unit === 2 ? o.duration : o.unit === 1 ? o.duration * 8 : o.duration),
    0,
  )
  return (
    <dl className="divide-y rounded-xl border bg-card">
      <div className="px-4 py-3.5">
        <dt className="text-sm text-muted-foreground">{m.me_balance()}</dt>
        <dd className="tnum mt-1 text-2xl font-semibold tracking-[-0.02em]">
          {isFlex ? (available == null ? '—' : daysText(available)) : m.me_balance_na()}
        </dd>
        {isFlex && <dd className="mt-0.5 text-xs text-muted-foreground">{m.me_balance_hint()}</dd>}
        {isFlex && available != null && available < 0 && (
          <dd className="mt-2 text-xs">{m.me_balance_early({ days: daysText(-available) })}</dd>
        )}
        {isFlex && nextYear && (
          <dd className="mt-2 text-xs">
            {m.me_balance_next({ year: String(nextYear.year), days: daysText(nextYear.available) })}
          </dd>
        )}
        {isFlex && notes.length > 0 && (
          <dd className="mt-3 space-y-2 border-t pt-3">
            <p className="text-xs text-muted-foreground">{m.me_holiday_title()}</p>
            {notes.map((n) => (
              <div key={n.start}>
                <p className="text-sm font-medium">
                  {n.name}
                  <span className="ml-1.5 font-normal text-muted-foreground">
                    {n.start === n.end
                      ? shortDate(n.start)
                      : `${shortDate(n.start)} – ${shortDate(n.end)}`}
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">{holidayParts(n, ledgerYear)}</p>
              </div>
            ))}
          </dd>
        )}
      </div>
      <div className="px-4 py-3.5">
        <dt className="text-sm text-muted-foreground">{m.me_overtime()}</dt>
        <dd className="tnum mt-1 text-2xl font-semibold tracking-[-0.02em]">
          {data?.enabled ? m.me_hours({ n: String(hours) }) : '—'}
        </dd>
        <dd className="mt-0.5 text-xs text-muted-foreground">{m.me_overtime_hint()}</dd>
      </div>
    </dl>
  )
}

function DayPanel(p: {
  date: ISODate
  status: DayStatus | undefined
  isFlex: boolean
  isPast: boolean
  weekdayAllowed: boolean
  restsThisWeek: number
  freeReason?: string
  deptName: string
  staffing?: { onDuty: number; min: number }
  /** a rest request for this day is waiting for approval */
  pending: boolean
  busy: boolean
  onRest: () => void
  onWithdraw: () => void
  onCancel: () => void
  onClose: () => void
}) {
  const s = p.status
  const tight = p.staffing && p.staffing.min > 0 && p.staffing.onDuty <= p.staffing.min
  return (
    <div className="lg:rounded-xl lg:border lg:bg-card lg:p-4">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="text-base font-semibold">{dayLabel(p.date)}</span>
          <StatusBadge status={s} />
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="-mt-1 -mr-1 size-7 text-muted-foreground"
          onClick={p.onClose}
          aria-label={m.close()}
        >
          <X className="size-4" />
        </Button>
      </div>
      <ul className="mt-3 space-y-1.5 text-sm text-muted-foreground">
        {p.freeReason && <li>{m.me_free_reason({ reason: p.freeReason })}</li>}
        {p.staffing && p.staffing.min > 0 && (
          <li className={cn('flex items-center gap-1.5', tight && 'text-warn')}>
            <Users className="size-3.5" />
            {m.me_staffing({
              dept: p.deptName,
              on: String(p.staffing.onDuty),
              min: String(p.staffing.min),
            })}
          </li>
        )}
        {p.pending && <li className="text-foreground">{m.appr_pending_note()}</li>}
        {p.isFlex && <li>{m.me_this_week({ n: String(p.restsThisWeek) })}</li>}
        {p.isPast && <li>{m.me_past()}</li>}
      </ul>
      {p.isFlex && !p.isPast && s !== 'free' && (
        <div className="mt-4 flex gap-2">
          {p.pending ? (
            <Button variant="outline" className="flex-1" disabled={p.busy} onClick={p.onWithdraw}>
              <Undo2 /> {m.appr_withdraw()}
            </Button>
          ) : s === 'rest' ? (
            <Button variant="outline" className="flex-1" disabled={p.busy} onClick={p.onCancel}>
              <Undo2 /> {m.me_back_to_work()}
            </Button>
          ) : (
            <>
              <Button className="flex-1" disabled={p.busy || !p.weekdayAllowed} onClick={p.onRest}>
                {p.busy && <Loader2 className="animate-spin" />}
                {p.weekdayAllowed ? m.me_take_break() : m.me_not_allowed()}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function SwapDialog(p: SwapDialogState & { onClose: () => void; onSent: () => void }) {
  const [target, setTarget] = useState<string | null>(p.candidates[0]?.id ?? null)
  const [message, setMessage] = useState('')
  const send = useMutation({
    mutationFn: () =>
      createSwapFn({ data: { date: p.date, targetId: target!, message: message || undefined } }),
    onSuccess: () => {
      toast.success(m.swap_sent(), { description: m.swap_sent_desc() })
      p.onSent()
    },
    onError: (e) => toast.error(errorText(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && p.onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{m.swap_dialog_title({ day: dayLabel(p.date) })}</DialogTitle>
          <DialogDescription>{p.reason}</DialogDescription>
        </DialogHeader>
        {p.candidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">{m.swap_dialog_none()}</p>
        ) : (
          <div className="grid gap-1.5">
            {p.candidates.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={target === c.id}
                onClick={() => setTarget(c.id)}
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors',
                  target === c.id ? 'bg-accent ring-1 ring-foreground/15' : 'hover:bg-accent/60',
                )}
              >
                <span className="grid size-7 place-items-center rounded-full bg-rest text-xs font-medium text-rest-ink">
                  {c.name.slice(0, 1)}
                </span>
                <span className="flex-1 font-medium">{c.name}</span>
                <span className="text-xs text-muted-foreground">{m.swap_dialog_off()}</span>
              </button>
            ))}
            <label className="mt-3 grid gap-1.5 text-sm">
              <span className="text-muted-foreground">{m.swap_dialog_message()}</span>
              <Textarea
                placeholder={m.swap_dialog_placeholder()}
                value={message}
                maxLength={200}
                onChange={(e) => setMessage(e.target.value)}
              />
            </label>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={p.onClose}>
            {m.cancel()}
          </Button>
          <Button disabled={!target || send.isPending} onClick={() => send.mutate()}>
            {send.isPending && <Loader2 className="animate-spin" />}
            {m.swap_dialog_send()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type Swap = NonNullable<Awaited<ReturnType<typeof getMyCalendar>>>['swaps'][number]
const SWAP_STATUS: Record<string, { text: () => string; cls: string }> = {
  pending: { text: m.swap_pending, cls: 'bg-brand/12 text-brand' },
  accepted: { text: m.swap_accepted, cls: 'bg-rest text-rest-ink' },
  declined: { text: m.swap_declined, cls: 'bg-muted text-muted-foreground' },
  withdrawn: { text: m.swap_withdrawn, cls: 'bg-muted text-muted-foreground' },
  expired: { text: m.swap_expired, cls: 'bg-muted text-muted-foreground' },
  failed: { text: m.swap_failed, cls: 'bg-destructive/10 text-destructive' },
}
const SWAP_DONE: Record<string, () => string> = {
  accepted: m.swap_done_accepted,
  declined: m.swap_done_declined,
  withdrawn: m.swap_done_withdrawn,
}

function SwapList({ swaps, onChanged }: { swaps: Swap[]; onChanged: () => void }) {
  const respond = useMutation({
    mutationFn: (v: { swapId: string; response: 'accept' | 'decline' | 'withdraw' }) =>
      respondSwapFn({ data: v }),
    onSuccess: (r) => {
      if (r.status === 'failed' || r.status === 'expired')
        toast.warning(r.detail ? swapFailText(r.detail) : SWAP_STATUS[r.status]!.text())
      else if (!r.changed) toast.success(m.swap_done_noop())
      else toast.success(SWAP_DONE[r.status]?.() ?? SWAP_STATUS[r.status]?.text() ?? '')
      onChanged()
    },
    onError: (e) => toast.error(errorText(e)),
  })
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold">{m.me_swaps()}</h2>
      {swaps.length === 0 ? (
        <p className="rounded-xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground">
          {m.me_swaps_empty()}
        </p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {swaps.map((s) => {
            const st = SWAP_STATUS[s.status]!
            const busy = respond.isPending && respond.variables?.swapId === s.id
            const name = s.other?.name ?? '—'
            return (
              <li key={s.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">
                      {s.direction === 'outgoing'
                        ? m.me_swap_out({ name })
                        : m.me_swap_in({ name })}
                    </span>
                    <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-medium', st.cls)}>
                      {st.text()}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">
                    {s.direction === 'outgoing'
                      ? m.me_swap_out_desc({ day: dayLabel(s.date) })
                      : m.me_swap_in_desc({ day: dayLabel(s.date) })}
                    {s.exchangedDate &&
                      ` · ${m.me_swap_exchange({ day: dayLabel(s.exchangedDate) })}`}
                    {s.failureReason && ` · ${swapFailText(s.failureReason)}`}
                  </p>
                  {s.message && <p className="mt-1 text-[13px]">“{s.message}”</p>}
                </div>
                {s.status === 'pending' && (
                  <div className="flex gap-2">
                    {s.direction === 'incoming' ? (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => respond.mutate({ swapId: s.id, response: 'decline' })}
                        >
                          {m.me_decline()}
                        </Button>
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => respond.mutate({ swapId: s.id, response: 'accept' })}
                        >
                          {busy && <Loader2 className="animate-spin" />}
                          {m.me_accept()}
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => respond.mutate({ swapId: s.id, response: 'withdraw' })}
                      >
                        {m.me_withdraw()}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
