import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addDays, isoWeekday, todayIn, weekStart, type DayStatus, type ISODate } from '@jinx/core'
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  Gift,
  Loader2,
  MousePointer2,
  Save,
  Undo2,
  Users,
} from 'lucide-react'
import { memo, useState } from 'react'
import { toast } from 'sonner'
import { create } from 'zustand'
import { PageHeader } from '#/components/app-shell'
import { Legend, statusCell } from '#/components/status'
import { Button } from '#/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '#/components/ui/tooltip'
import { adminCalendar, adminSetDaysFn, removeFreeDayFn, setFreeDayFn } from '#/fns/admin'
import { dayLabel, errorText, statusName, statusShort, weekdayShort } from '#/lib/i18n'
import { cn } from '#/lib/utils'
import { m } from '#/paraglide/messages'

export const Route = createFileRoute('/admin/')({ component: AdminBoard })

type Tool = DayStatus | 'clear' | null
// a drag ends with a click on the cell it started from; swallow that click
let lastDragEnd = 0
const markDragEnd = () => {
  lastDragEnd = Date.now()
}
const justDragged = () => Date.now() - lastDragEnd < 250
type Edit = DayStatus | null // null = clear
const key = (e: string, d: ISODate) => `${e}|${d}`

/** Board UI state: view window, filters, paint tool and staged (unsaved) edits. */
const useBoard = create<{
  start: ISODate | null
  span: 7 | 14 | 28
  policyId: string | 'all'
  departmentId: string | 'all'
  tool: Tool
  edits: Record<string, Edit>
  set: (
    p: Partial<{
      start: ISODate
      span: 7 | 14 | 28
      policyId: string
      departmentId: string
      tool: Tool
    }>,
  ) => void
  stage: (cells: { employeeId: string; date: ISODate; status: Edit }[]) => void
  undo: (k: string) => void
  reset: () => void
}>((set) => ({
  start: null,
  span: 14,
  policyId: 'all',
  departmentId: 'all',
  tool: null,
  edits: {},
  set: (p) => set(p),
  stage: (cells) =>
    set((s) => ({
      edits: {
        ...s.edits,
        ...Object.fromEntries(cells.map((c) => [key(c.employeeId, c.date), c.status])),
      },
    })),
  undo: (k) =>
    set((s) => {
      const { [k]: _, ...rest } = s.edits
      return { edits: rest }
    }),
  reset: () => set({ edits: {} }),
}))

type Data = Awaited<ReturnType<typeof adminCalendar>>
type Person = Data['people'][number]

function AdminBoard() {
  const qc = useQueryClient()
  const b = useBoard()
  const today = todayIn('Asia/Shanghai')
  const start = b.start ?? weekStart(today)
  const dates = Array.from({ length: b.span }, (_, i) => addDays(start, i))
  const to = dates[dates.length - 1]!

  const q = useQuery({
    queryKey: ['admin', 'calendar', start, to, b.policyId, b.departmentId],
    queryFn: () =>
      adminCalendar({
        data: {
          from: start,
          to,
          policyId: b.policyId === 'all' ? undefined : b.policyId,
          departmentId: b.departmentId === 'all' ? undefined : b.departmentId,
        },
      }),
    placeholderData: (p) => p,
    // a pending Free Day is decided in Feishu: keep checking until it is
    refetchInterval: (q) => (q.state.data?.pendingFreeDays.length ? 5_000 : false),
  })
  const data = q.data
  const editsCount = Object.keys(b.edits).length

  const [freeDialog, setFreeDialog] = useState<ISODate | null>(null)
  const [saveOpen, setSaveOpen] = useState(false)

  // rest days the server found on top of someone's full weekly rest, awaiting the admin's OK
  const [extra, setExtra] = useState<ExtraRest[]>([])
  const save = useMutation({
    mutationFn: ({ reason, confirmExtra }: { reason: string; confirmExtra?: boolean }) =>
      adminSetDaysFn({
        data: {
          reason: reason || undefined,
          confirmExtra,
          cells: Object.entries(b.edits).map(([k, status]) => {
            const [employeeId, date] = k.split('|') as [string, ISODate]
            return { employeeId, date, status }
          }),
        },
      }),
    onSuccess: (r) => {
      if (r.extra.length) return setExtra(r.extra)
      setExtra([])
      toast.success(r.changed === 1 ? m.adm_saved_one() : m.adm_saved({ n: String(r.changed) }), {
        description: m.adm_saved_desc(),
      })
      b.reset()
      setSaveOpen(false)
      qc.invalidateQueries({ queryKey: ['admin'] })
    },
    onError: (e) => toast.error(errorText(e)),
  })

  const removeFree = useMutation({
    mutationFn: (freeDayId: string) => removeFreeDayFn({ data: { freeDayId } }),
    onSuccess: (r) => {
      toast.success(
        r.restored === 1 ? m.adm_free_removed_one() : m.adm_free_removed({ n: String(r.restored) }),
      )
      qc.invalidateQueries({ queryKey: ['admin'] })
    },
    onError: (e) => toast.error(errorText(e)),
  })

  const statusOf = (p: Person, d: ISODate): { status: DayStatus | undefined; staged: boolean } => {
    const k = key(p.id, d)
    if (k in b.edits) return { status: b.edits[k] ?? undefined, staged: true }
    if (p.policyKind === 'fixed_weekend') {
      // the public calendar: off on holidays, in on 补班 days
      const hol = data?.holidays[d]?.kind
      const works = hol ? hol === 'workday' : isoWeekday(d) <= 5
      return { status: works ? 'work' : 'rest', staged: false }
    }
    return { status: data?.cells[p.id]?.[d]?.status, staged: false }
  }
  const editable = (p: Person) => p.policyKind === 'flex_rest'
  /** On-duty change on `d` caused by unsaved edits for these people. */
  const stagedDelta = (people: Person[], d: ISODate) =>
    people.reduce((n, p) => {
      const k = key(p.id, d)
      if (!(k in b.edits)) return n
      const before = data?.cells[p.id]?.[d]?.status === 'work' ? 1 : 0
      return n + (b.edits[k] === 'work' ? 1 : 0) - before
    }, 0)

  const applyTool = (p: Person, d: ISODate, tool: Tool = b.tool) => {
    if (!tool || !editable(p)) return
    const next: Edit = tool === 'clear' ? null : tool
    const server = data?.cells[p.id]?.[d]?.status ?? null
    if (server === next) b.undo(key(p.id, d))
    else b.stage([{ employeeId: p.id, date: d, status: next }])
  }

  // ── drag & drop: anchors (palette) and existing cells ──
  const sensors = useSensors(
    // Mouse and touch are separate on purpose: a PointerSensor also fires for touch, claims the
    // finger before the long-press TouchSensor can, and is then cancelled when the browser pans.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  )
  const [dragging, setDragging] = useState<{ label: string; status: Edit } | null>(null)
  const peopleById = new Map((data?.people ?? []).map((p) => [p.id, p]))

  const onDragStart = (e: DragStartEvent) => {
    const d = e.active.data.current as { status: Edit; label: string }
    setDragging({ status: d.status, label: d.label })
  }
  const onDragEnd = (e: DragEndEvent) => {
    markDragEnd()
    setDragging(null)
    if (!e.over) return
    const target = e.over.data.current as { employeeId: string; date: ISODate }
    const src = e.active.data.current as {
      kind: 'anchor' | 'cell'
      status: Edit
      employeeId?: string
      date?: ISODate
    }
    const tp = peopleById.get(target.employeeId)
    if (!tp || !editable(tp)) return toast.info(m.adm_fixed_toast())
    if (src.kind === 'anchor') return applyTool(tp, target.date, src.status ?? 'clear')
    if (src.employeeId === target.employeeId && src.date === target.date) return
    if (src.employeeId === target.employeeId) {
      // same employee: swap the two days (e.g. move a rest day from Tue to Thu)
      const a = statusOf(tp, src.date!).status ?? null
      const c = statusOf(tp, target.date).status ?? null
      b.stage([
        { employeeId: tp.id, date: src.date!, status: c },
        { employeeId: tp.id, date: target.date, status: a },
      ])
    } else {
      applyTool(tp, target.date, src.status ?? 'clear')
    }
  }

  // group rows by department
  const groups = new Map<string, Person[]>()
  for (const p of data?.people ?? []) {
    const g = p.departmentId ?? '—'
    groups.set(g, [...(groups.get(g) ?? []), p])
  }
  const deptName = (id: string) =>
    data?.departments.find((d) => d.id === id)?.name ?? m.me_unassigned()
  const flexPolicies = (data?.policies ?? []).filter((p) => p.kind === 'flex_rest')
  const freeByDate = new Map((data?.freeDays ?? []).map((f) => [f.date, f]))
  const pendingFreeByDate = new Map((data?.pendingFreeDays ?? []).map((f) => [f.date, f]))

  return (
    <div className="space-y-4">
      <PageHeader
        title={m.adm_schedule_title()}
        sub={m.adm_schedule_sub({ from: dayLabel(start), to: dayLabel(to) })}
        actions={
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/admin/export?from=${start}&to=${to}`}>
              <Download /> {m.adm_export()}
            </a>
          </Button>
        }
      />
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            className="size-8"
            aria-label={m.adm_prev()}
            onClick={() => b.set({ start: addDays(start, -7) })}
          >
            <ChevronLeft />
          </Button>
          <Button variant="outline" size="sm" onClick={() => b.set({ start: weekStart(today) })}>
            {m.adm_this_week()}
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-8"
            aria-label={m.adm_next()}
            onClick={() => b.set({ start: addDays(start, 7) })}
          >
            <ChevronRight />
          </Button>
        </div>
        <Select
          value={String(b.span)}
          onValueChange={(v) => b.set({ span: Number(v) as 7 | 14 | 28 })}
        >
          <SelectTrigger className="w-28" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="7">{m.adm_span_1()}</SelectItem>
            <SelectItem value="14">{m.adm_span_2()}</SelectItem>
            <SelectItem value="28">{m.adm_span_4()}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={b.policyId} onValueChange={(v) => b.set({ policyId: v })}>
          <SelectTrigger className="w-40" size="sm">
            <SelectValue placeholder={m.adm_all_groups()} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{m.adm_all_groups()}</SelectItem>
            {data?.policies.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={b.departmentId} onValueChange={(v) => b.set({ departmentId: v })}>
          <SelectTrigger className="w-40" size="sm">
            <SelectValue placeholder={m.adm_all_depts()} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{m.adm_all_depts()}</SelectItem>
            {data?.departments.map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {d.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {q.isFetching && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
      </div>

      <DndContext
        id="schedule-board"
        sensors={sensors}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          markDragEnd()
          setDragging(null)
        }}
      >
        {/* anchors palette */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/60 px-2 py-1.5">
          <ToolButton
            active={b.tool === null}
            onClick={() => b.set({ tool: null })}
            icon={<MousePointer2 className="size-3.5" />}
          >
            {m.adm_tool_select()}
          </ToolButton>
          {(['work', 'rest'] as const).map((s) => (
            <Anchor
              key={s}
              status={s}
              active={b.tool === s}
              onClick={() => b.set({ tool: b.tool === s ? null : s })}
            />
          ))}
          <Anchor
            status={null}
            active={b.tool === 'clear'}
            onClick={() => b.set({ tool: b.tool === 'clear' ? null : 'clear' })}
          />
          <span className="hidden text-xs text-muted-foreground sm:inline">
            {m.adm_tools_hint()}
          </span>
          <span className="w-full px-1 pb-0.5 text-xs text-muted-foreground sm:hidden">
            {m.cell_menu_hint()}
          </span>
          <Legend className="ml-auto hidden lg:flex" />
        </div>

        {/* grid */}
        <div
          className="relative overflow-auto rounded-xl border bg-card"
          style={{ maxHeight: 'calc(100dvh - 13rem)' }}
        >
          <table className="w-max min-w-full border-separate border-spacing-0 text-sm">
            <thead className="sticky top-0 z-20 bg-card">
              <tr>
                <th className="sticky left-0 z-30 w-24 min-w-24 border-b bg-card px-3 py-2 text-left text-xs font-medium text-muted-foreground sm:w-48 sm:min-w-40 sm:px-4">
                  {m.adm_employee()}
                </th>
                {dates.map((d) => {
                  const fd = freeByDate.get(d)
                  return (
                    <th key={d} className="border-b p-0 font-normal">
                      <DateHeader
                        date={d}
                        today={today}
                        freeDay={fd}
                        pendingFree={pendingFreeByDate.get(d)}
                        holiday={data?.holidays[d]}
                        onSetFree={() => setFreeDialog(d)}
                        onRemoveFree={() => fd && removeFree.mutate(fd.id)}
                      />
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {[...groups].map(([deptId, people]) => (
                <DeptGroup
                  key={deptId}
                  name={deptName(deptId)}
                  dates={dates}
                  staffing={data?.staffing[deptId]}
                  people={people}
                  statusOf={statusOf}
                  editable={editable}
                  tool={b.tool}
                  today={today}
                  onPaint={applyTool}
                  onSetFree={setFreeDialog}
                  stagedDelta={stagedDelta}
                  freeDates={freeByDate}
                />
              ))}
              {data && data.people.length === 0 && (
                <tr>
                  <td
                    colSpan={dates.length + 1}
                    className="px-4 py-10 text-center text-sm text-muted-foreground"
                  >
                    {m.adm_no_people()}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <DragOverlay dropAnimation={null}>
          {dragging && (
            <div
              className={cn(
                'grid size-10 place-items-center rounded-md text-sm font-semibold shadow-lg',
                statusCell[dragging.status ?? 'none'],
                'bg-background',
              )}
            >
              {dragging.label}
            </div>
          )}
        </DragOverlay>
      </DndContext>

      <Legend className="lg:hidden" />

      {/* staged edits bar */}
      {editsCount > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-popover px-4 pt-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] animate-in slide-in-from-bottom-4 sm:px-8 md:left-[232px]">
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-2 text-sm">
              <span className="size-2 rounded-full bg-brand" />
              {editsCount === 1 ? m.adm_unsaved_one() : m.adm_unsaved({ n: String(editsCount) })}
            </span>
            <Button variant="ghost" size="sm" className="ml-auto" onClick={b.reset}>
              <Undo2 /> {m.adm_discard()}
            </Button>
            <Button size="sm" onClick={() => setSaveOpen(true)}>
              <Save /> {m.adm_save_notify()}
            </Button>
          </div>
        </div>
      )}

      {saveOpen && (
        <SaveDialog
          count={editsCount}
          busy={save.isPending}
          onClose={() => {
            setSaveOpen(false)
            setExtra([])
          }}
          extra={extra}
          onSave={(reason, confirmExtra) => save.mutate({ reason, confirmExtra })}
          onBack={() => setExtra([])}
        />
      )}
      {freeDialog && (
        <FreeDayDialog
          date={freeDialog}
          policies={flexPolicies}
          onClose={() => setFreeDialog(null)}
          onDone={() => {
            setFreeDialog(null)
            qc.invalidateQueries({ queryKey: ['admin'] })
          }}
        />
      )}
    </div>
  )
}

function ToolButton({
  active,
  onClick,
  icon,
  children,
}: {
  active: boolean
  onClick: () => void
  icon: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors',
        active
          ? 'bg-background text-foreground shadow-xs'
          : 'text-muted-foreground hover:bg-background/60 hover:text-foreground',
      )}
    >
      {icon}
      {children}
    </button>
  )
}

/** Draggable status anchor in the palette. */
function Anchor({
  status,
  active,
  onClick,
}: {
  status: DayStatus | null
  active: boolean
  onClick: () => void
}) {
  const label = status ? statusName(status) : m.adm_tool_clear()
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({
    id: `anchor-${status ?? 'clear'}`,
    data: { kind: 'anchor', status, label: status ? statusShort(status) : '×' },
  })
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...listeners}
      {...attributes}
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex h-8 touch-none items-center gap-1.5 rounded-md px-2.5 text-xs transition-[background-color,box-shadow,opacity] hover:bg-background/60',
        active && 'bg-background shadow-xs ring-1 ring-brand',
        isDragging && 'opacity-50',
      )}
    >
      <span
        className={cn(
          'grid size-5 place-items-center rounded text-[11px] font-semibold',
          statusCell[status ?? 'none'],
        )}
      >
        {status ? statusShort(status) : <Eraser className="size-3" />}
      </span>
      {label}
    </button>
  )
}

function DateHeader({
  date,
  today,
  freeDay,
  pendingFree,
  holiday,
  onSetFree,
  onRemoveFree,
}: {
  date: ISODate
  today: ISODate
  freeDay?: { reason: string }
  /** a Free Day for this date is waiting for approval */
  pendingFree?: { reason: string | null }
  holiday?: { kind: 'holiday' | 'workday'; name: string }
  onSetFree: () => void
  onRemoveFree: () => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      {/* opened on click rather than Radix's pointerdown, so a swipe across the header scrolls the grid */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="menu"
        aria-expanded={open}
        onContextMenu={(e) => {
          e.preventDefault()
          setOpen(true)
        }}
        title={m.adm_free_hint()}
        className={cn(
          'flex h-14 w-full min-w-10 flex-col items-center justify-center gap-0.5 px-1 outline-none hover:bg-accent/60 focus-visible:bg-accent sm:min-w-14 sm:px-1.5',
          date === today && 'text-brand',
          (holiday ? holiday.kind === 'holiday' : isoWeekday(date) >= 6) && 'bg-muted/40',
          freeDay && 'bg-free/60',
          pendingFree && !freeDay && 'outline-1 -outline-offset-4 outline-free-ink outline-dashed',
        )}
      >
        <span className="text-[11px] text-muted-foreground">{weekdayShort(date)}</span>
        <span
          className={cn(
            'text-xs font-semibold tabular-nums',
            date === today && 'rounded-full bg-brand px-1.5 text-brand-foreground',
          )}
        >
          {Number(date.slice(5, 7))}/{Number(date.slice(8))}
        </span>
        {holiday && (
          <span
            className={cn(
              'max-w-full truncate text-[10px] leading-none',
              holiday.kind === 'holiday' ? 'text-brand' : 'text-muted-foreground',
            )}
            title={
              holiday.kind === 'holiday'
                ? m.cal_holiday({ name: holiday.name })
                : m.cal_workday_sr({ name: holiday.name })
            }
          >
            {holiday.kind === 'holiday' ? holiday.name : m.cal_workday()}
          </span>
        )}
      </button>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="center"
          className="w-56"
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
            {dayLabel(date)}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {pendingFree && !freeDay ? (
            <DropdownMenuItem disabled>
              <Gift className="text-free-ink" />{' '}
              {m.adm_free_pending({ reason: pendingFree.reason ?? '' })}
            </DropdownMenuItem>
          ) : freeDay ? (
            <DropdownMenuItem onSelect={onRemoveFree} variant="destructive">
              <Gift /> {m.adm_remove_free({ reason: freeDay.reason })}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={onSetFree}>
              <Gift className="text-free-ink" /> {m.adm_set_free()}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function DeptGroup(p: {
  name: string
  dates: ISODate[]
  staffing?: Record<string, { onDuty: number; min: number }>
  people: Person[]
  statusOf: (p: Person, d: ISODate) => { status: DayStatus | undefined; staged: boolean }
  editable: (p: Person) => boolean
  tool: Tool
  today: ISODate
  onPaint: (p: Person, d: ISODate) => void
  onSetFree: (d: ISODate) => void
  stagedDelta: (people: Person[], d: ISODate) => number
  freeDates: Map<string, unknown>
}) {
  return (
    <>
      <tr>
        <th className="sticky left-0 z-10 border-b bg-muted px-3 py-2 text-left text-xs font-semibold sm:px-4">
          {p.name}
        </th>
        {p.dates.map((d) => {
          const s = p.staffing?.[d]
          // reflect staged edits in the headcount
          const onDuty = (s?.onDuty ?? 0) + p.stagedDelta(p.people, d)
          const below = s && s.min > 0 && onDuty < s.min && !p.freeDates.has(d)
          return (
            <td
              key={d}
              className={cn(
                'border-b bg-muted py-2 text-center text-[11px] tabular-nums',
                below ? 'font-semibold text-destructive' : 'text-muted-foreground',
              )}
            >
              {s ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex items-center gap-0.5">
                      <Users className="size-3" />
                      {onDuty}
                      {s.min > 0 && `/${s.min}`}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    {s.min > 0
                      ? m.adm_headcount({ on: String(onDuty), min: String(s.min) })
                      : m.adm_headcount_nomin({ on: String(onDuty) })}
                  </TooltipContent>
                </Tooltip>
              ) : null}
            </td>
          )
        })}
      </tr>
      {p.people.map((person) => (
        <PersonRow key={person.id} person={person} {...p} />
      ))}
    </>
  )
}

function PersonRow(p: {
  person: Person
  dates: ISODate[]
  statusOf: (p: Person, d: ISODate) => { status: DayStatus | undefined; staged: boolean }
  editable: (p: Person) => boolean
  tool: Tool
  today: ISODate
  onPaint: (p: Person, d: ISODate) => void
  onSetFree: (d: ISODate) => void
}) {
  const { person } = p
  const editable = p.editable(person)
  // weeks in view with unscheduled days (flexible staff must be fully scheduled to get reminders)
  const gaps = editable
    ? p.dates.filter((d) => d >= p.today && p.statusOf(person, d).status === undefined).length
    : 0
  return (
    <tr className="group">
      <th className="sticky left-0 z-10 max-w-24 border-b bg-card px-3 py-2 text-left font-normal group-hover:bg-accent/60 sm:max-w-none sm:px-4">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm">{person.name}</span>
          {gaps > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <AlertTriangle
                  className="size-3.5 shrink-0 text-warn"
                  aria-label={gaps === 1 ? m.adm_gaps_one() : m.adm_gaps({ n: String(gaps) })}
                />
              </TooltipTrigger>
              <TooltipContent>
                {gaps === 1 ? m.adm_gaps_one() : m.adm_gaps({ n: String(gaps) })}
              </TooltipContent>
            </Tooltip>
          )}
          {!editable && (
            <span className="hidden shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground sm:inline">
              {person.policyKind === 'fixed_weekend' ? m.adm_fixed() : m.adm_ungrouped()}
            </span>
          )}
        </div>
      </th>
      {p.dates.map((d) => {
        const { status, staged } = p.statusOf(person, d)
        return (
          <Cell
            key={d}
            person={person}
            date={d}
            status={status}
            staged={staged}
            editable={editable}
            tool={p.tool}
            onPaint={p.onPaint}
            onSetFree={p.onSetFree}
          />
        )
      })}
    </tr>
  )
}

const Cell = memo(function Cell(p: {
  person: Person
  date: ISODate
  status: DayStatus | undefined
  staged: boolean
  editable: boolean
  tool: Tool
  onPaint: (p: Person, d: ISODate) => void
  onSetFree: (d: ISODate) => void
}) {
  const id = key(p.person.id, p.date)
  const drop = useDroppable({
    id: `drop-${id}`,
    data: { employeeId: p.person.id, date: p.date },
    disabled: !p.editable,
  })
  const drag = useDraggable({
    id: `cell-${id}`,
    data: {
      kind: 'cell',
      status: p.status ?? null,
      employeeId: p.person.id,
      date: p.date,
      label: p.status ? statusShort(p.status) : '×',
    },
    disabled: !p.editable || !p.status || p.tool !== null,
  })
  const stage = useBoard((s) => s.stage)
  const undo = useBoard((s) => s.undo)
  const [menu, setMenu] = useState(false)
  const set = (status: Edit) => stage([{ employeeId: p.person.id, date: p.date, status }])
  const onActivate = () => {
    if (justDragged()) return
    if (p.tool) return p.onPaint(p.person, p.date)
    if (p.editable) setMenu(true)
  }
  return (
    <td className="relative border-b px-1 py-1.5 sm:px-1.5 sm:py-2" ref={drop.setNodeRef}>
      <button
        ref={drag.setNodeRef}
        type="button"
        {...drag.listeners}
        {...drag.attributes}
        // dnd-kit marks the cell aria-disabled whenever dragging is off (e.g. a paint tool is
        // active), but it is still clickable; only non-editable rows are really disabled
        aria-disabled={!p.editable || undefined}
        onClick={onActivate}
        onContextMenu={(e) => {
          if (!p.editable) return
          e.preventDefault()
          setMenu(true)
        }}
        aria-haspopup="menu"
        aria-expanded={menu}
        aria-label={`${p.person.name} · ${dayLabel(p.date)} · ${statusName(p.status)}`}
        className={cn(
          'relative grid h-10 w-full min-w-10 place-items-center rounded-md text-xs font-semibold transition-[transform,box-shadow,opacity] duration-100 sm:min-w-11',
          statusCell[p.status ?? 'none'],
          !p.editable && 'cursor-default opacity-55',
          p.editable && p.tool && 'cursor-crosshair hover:ring-2 hover:ring-brand/40',
          p.editable && !p.tool && 'cursor-pointer hover:ring-2 hover:ring-foreground/15',
          menu && 'ring-2 ring-foreground/40',
          drop.isOver && 'scale-105 ring-2 ring-brand',
          drag.isDragging && 'opacity-40',
          p.staged && 'ring-2 ring-brand ring-offset-1 ring-offset-card',
        )}
      >
        {p.status ? statusShort(p.status) : ''}
        {p.staged && <span className="absolute -top-1 -right-1 size-2 rounded-full bg-brand" />}
      </button>
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none absolute inset-x-1 bottom-1.5 h-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-52"
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">
            {p.person.name} · {dayLabel(p.date)}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {(['work', 'rest'] as const).map((st) => (
            <DropdownMenuItem key={st} onSelect={() => set(st)}>
              <span
                className={cn(
                  'grid size-5 place-items-center rounded text-[10px] font-semibold ring-1 ring-border ring-inset',
                  statusCell[st],
                )}
              >
                {statusShort(st)}
              </span>
              {st === 'work' ? m.adm_set_work() : m.adm_set_rest()}
              {p.status === st && <Check className="ml-auto" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onSelect={() => set(null)} disabled={!p.status}>
            <span className={cn('grid size-5 place-items-center rounded', statusCell.none)} />
            {m.adm_clear()}
          </DropdownMenuItem>
          {p.staged && (
            <DropdownMenuItem onSelect={() => undo(id)}>
              <Undo2 /> {m.adm_undo_cell()}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => p.onSetFree(p.date)}>
            <Gift className="text-free-ink" /> {m.adm_set_free()}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </td>
  )
})

type ExtraRest = { employeeId: string; name: string; date: ISODate; restDays: ISODate[] }

function SaveDialog({
  count,
  busy,
  extra,
  onClose,
  onSave,
  onBack,
}: {
  count: number
  busy: boolean
  /** extra rest days to confirm; empty while editing the reason */
  extra: ExtraRest[]
  onClose: () => void
  onSave: (reason: string, confirmExtra?: boolean) => void
  onBack: () => void
}) {
  const [reason, setReason] = useState('')
  if (extra.length)
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{m.adm_extra_title()}</DialogTitle>
            <DialogDescription>{m.adm_extra_desc()}</DialogDescription>
          </DialogHeader>
          <ul className="divide-y rounded-lg border text-sm">
            {extra.map((x) => (
              <li key={`${x.employeeId}|${x.date}`} className="px-3 py-2">
                <div className="font-medium">
                  {x.name} · {dayLabel(x.date)}
                </div>
                <div className="text-muted-foreground">
                  {m.adm_extra_line({ days: x.restDays.map(dayLabel).join('、') })}
                </div>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="ghost" onClick={onBack}>
              {m.adm_extra_back()}
            </Button>
            <Button disabled={busy} onClick={() => onSave(reason, true)}>
              {busy && <Loader2 className="animate-spin" />}
              {m.adm_extra_confirm()}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {count === 1 ? m.adm_save_title_one() : m.adm_save_title({ n: String(count) })}
          </DialogTitle>
          <DialogDescription>{m.adm_save_desc()}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="reason">{m.adm_reason()}</Label>
          <Input
            id="reason"
            value={reason}
            maxLength={200}
            placeholder={m.adm_reason_ph()}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {m.cancel()}
          </Button>
          <Button disabled={busy} onClick={() => onSave(reason)}>
            {busy && <Loader2 className="animate-spin" />}
            {m.adm_save_notify()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FreeDayDialog({
  date,
  policies,
  onClose,
  onDone,
}: {
  date: ISODate
  policies: { id: string; name: string }[]
  onClose: () => void
  onDone: () => void
}) {
  const [policyId, setPolicyId] = useState(policies[0]?.id ?? '')
  const [reason, setReason] = useState('')
  const mut = useMutation({
    mutationFn: () => setFreeDayFn({ data: { policyId, date, reason } }),
    onSuccess: (r) => {
      if (r.pending) {
        toast.success(m.adm_free_pending_ok(), { description: m.adm_free_pending_desc() })
        return onDone()
      }
      toast.success(
        r.affected === 1 ? m.adm_free_ok_one() : m.adm_free_ok({ n: String(r.affected) }),
        { description: m.adm_free_ok_desc() },
      )
      onDone()
    },
    onError: (e) => toast.error(errorText(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{m.adm_free_title({ day: dayLabel(date) })}</DialogTitle>
          <DialogDescription>{m.adm_free_desc()}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {policies.length > 1 && (
            <div className="grid gap-2">
              <Label>{m.adm_free_group()}</Label>
              <Select value={policyId} onValueChange={setPolicyId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {policies.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid gap-2">
            <Label htmlFor="free-reason">{m.adm_free_reason()}</Label>
            <Input
              id="free-reason"
              value={reason}
              maxLength={200}
              placeholder={m.adm_free_reason_ph()}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          {policies.length === 0 && <p className="text-sm text-destructive">{m.adm_free_none()}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {m.cancel()}
          </Button>
          <Button
            disabled={!reason.trim() || !policyId || mut.isPending}
            onClick={() => mut.mutate()}
          >
            {mut.isPending && <Loader2 className="animate-spin" />}
            {m.save()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
