import { getLocale } from '#/paraglide/runtime'
import { cn } from '#/lib/utils'
import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Pencil, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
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
import { ToggleGroup, ToggleGroupItem } from '#/components/ui/toggle-group'
import { feishuDiscoveryFn, listSettings, updateDepartmentFn, upsertPolicyFn } from '#/fns/admin'
import { PageHeader } from '#/components/app-shell'
import { LogoLoader } from '#/components/logo'
import { errorText, weekdayNarrow } from '#/lib/i18n'
import { m } from '#/paraglide/messages'

export const Route = createFileRoute('/admin/settings')({ component: SettingsPage })

/** Segmented-control item. Selected neighbours keep a visible divider (in dark mode the input border
 * is translucent white and vanishes on the white fill). */
const SEGMENT =
  'flex-1 text-muted-foreground data-[state=on]:border-primary-foreground/20 data-[state=on]:bg-primary data-[state=on]:font-medium data-[state=on]:text-primary-foreground data-[state=on]:hover:bg-primary/90'

const WD_SHORT = [m.wd_1, m.wd_2, m.wd_3, m.wd_4, m.wd_5, m.wd_6, m.wd_7]
type Settings = Awaited<ReturnType<typeof listSettings>>
type Policy = Settings['policies'][number]
type Dept = Settings['departments'][number]

type Discovery = Awaited<ReturnType<typeof feishuDiscoveryFn>>

function SettingsPage() {
  const q = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => listSettings() })
  const discovery = useQuery({
    queryKey: ['admin', 'discovery'],
    queryFn: () => feishuDiscoveryFn(),
    staleTime: 5 * 60_000,
  })
  // null: closed; 'new': create; otherwise the rule being edited
  const [editing, setEditing] = useState<Policy | 'new' | null>(null)
  const [editingDept, setEditingDept] = useState<Dept | null>(null)
  if (!q.data) return <LogoLoader />
  return (
    <div className="space-y-10">
      <section className="space-y-3">
        <PageHeader
          title={m.rules_title()}
          sub={m.rules_groups_sub()}
          actions={
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus /> {m.rules_new()}
            </Button>
          }
        />
        {discovery.data && 'error' in discovery.data && discovery.data.error && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {m.rules_feishu_err({ error: discovery.data.error })}
          </p>
        )}
        <RulesTable policies={q.data.policies} discovery={discovery.data} onEdit={setEditing} />
      </section>
      <section className="space-y-3">
        <div>
          <h2 className="text-base font-semibold">{m.rules_min_title()}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{m.rules_min_sub()}</p>
        </div>
        <MinTable departments={q.data.departments} onEdit={setEditingDept} />
      </section>
      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl"
          // editing: don't drop the caret into (and select) the name; new rule: start typing
          onOpenAutoFocus={(e) => {
            if (editing === 'new') return
            e.preventDefault()
            ;(e.currentTarget as HTMLElement).focus()
          }}
        >
          {editing !== null && (
            <PolicyForm
              key={editing === 'new' ? 'new' : editing.id}
              policy={editing === 'new' ? undefined : editing}
              discovery={discovery.data}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={editingDept !== null} onOpenChange={(o) => !o && setEditingDept(null)}>
        <DialogContent className="sm:max-w-lg" onOpenAutoFocus={(e) => e.preventDefault()}>
          {editingDept && (
            <MinForm key={editingDept.id} dept={editingDept} onDone={() => setEditingDept(null)} />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Name for a linked Feishu id, from discovery; falls back to the raw id. */
function feishuName(list: { id: string; name: string }[], id: string | null) {
  if (!id) return null
  return list.find((x) => x.id === id)?.name ?? id
}

function cycleText(p: Policy) {
  return p.kind === 'flex_rest'
    ? m.rules_cycle_opt({
        work: cycleNum(7 - p.restDaysPerWeek),
        rest: cycleNum(p.restDaysPerWeek),
      })
    : m.rules_fixed_cycle()
}

function holidayText(p: Policy) {
  if (p.kind !== 'flex_rest' || p.holidayMode === 'off') return null
  return p.holidayMode === 'default'
    ? m.rules_holiday_short_default()
    : m.rules_holiday_short_banked()
}

function daysText(p: Policy) {
  if (p.kind !== 'flex_rest') return '—'
  if (p.allowedRestWeekdays.length === 7) return m.rules_any_day()
  return p.allowedRestWeekdays.map((d) => WD_SHORT[d - 1]!()).join(' ')
}

function RulesTable({
  policies,
  discovery,
  onEdit,
}: {
  policies: Policy[]
  discovery?: Discovery
  onEdit: (p: Policy) => void
}) {
  const groups = (discovery?.groups ?? []).map((g) => ({ id: g.group_id, name: g.group_name }))
  const shifts = (discovery?.shifts ?? []).map((s) => ({ id: s.shift_id, name: s.shift_name }))
  if (policies.length === 0)
    return (
      <p className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
        {m.rules_empty()}
      </p>
    )
  const kind = (p: Policy) => (
    <Badge variant={p.kind === 'flex_rest' ? 'secondary' : 'outline'} className="font-normal">
      {p.kind === 'flex_rest' ? m.rules_kind_flex() : m.rules_kind_fixed()}
    </Badge>
  )
  const link = (p: Policy) => {
    const g = feishuName(groups, p.feishuGroupId)
    const sh = p.kind === 'flex_rest' ? feishuName(shifts, p.feishuShiftId) : null
    if (!g) return <span className="text-warn">{m.rules_unbound()}</span>
    return (
      <>
        <div>{g}</div>
        {p.kind === 'flex_rest' && (
          <div className="text-xs text-muted-foreground">
            {sh ?? <span className="text-warn">{m.rules_unbound()}</span>}
          </div>
        )}
      </>
    )
  }
  const people = (p: Policy) =>
    p.members === 1 ? m.people_n_one() : m.people_n({ n: String(p.members) })
  const edit = (p: Policy, className?: string) => (
    <Button
      size="sm"
      variant="ghost"
      className={className}
      onClick={() => onEdit(p)}
      aria-label={`${m.rules_edit()} ${p.name}`}
    >
      <Pencil /> {m.rules_edit()}
    </Button>
  )
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      {/* desktop: one row per rule */}
      <table className="hidden w-full text-sm lg:table">
        <thead className="border-b bg-muted/60 text-left text-xs whitespace-nowrap text-muted-foreground">
          <tr>
            <th className="px-4 py-2 font-medium">{m.rules_name()}</th>
            <th className="px-2 py-2 font-medium">{m.rules_col_feishu()}</th>
            <th className="px-2 py-2 font-medium">{m.rules_col_cycle()}</th>
            <th className="px-2 py-2 font-medium">{m.rules_col_days()}</th>
            <th className="px-2 py-2 text-right font-medium">{m.rules_col_people()}</th>
            <th className="px-4 py-2">
              <span className="sr-only">{m.rules_actions()}</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {policies.map((p) => (
            <tr key={p.id} className="hover:bg-muted/40">
              <td className="px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{p.name}</span>
                  {kind(p)}
                </div>
              </td>
              <td className="px-2 py-2.5">{link(p)}</td>
              <td className="px-2 py-2.5 whitespace-nowrap">
                {cycleText(p)}
                {p.kind === 'flex_rest' && (
                  <div className="text-xs text-muted-foreground">
                    {[
                      p.horizonWeeks === 1
                        ? m.rules_weeks_one()
                        : m.rules_weeks({ n: String(p.horizonWeeks) }),
                      holidayText(p),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
              </td>
              <td className="px-2 py-2.5 text-muted-foreground">{daysText(p)}</td>
              <td className="px-2 py-2.5 text-right whitespace-nowrap tabular-nums">{people(p)}</td>
              <td className="px-4 py-2.5 text-right">{edit(p, '-mr-2')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* phones: a compact list, the whole row opens the editor */}
      <ul className="divide-y lg:hidden">
        {policies.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-muted/40"
              onClick={() => onEdit(p)}
              aria-label={`${m.rules_edit()} ${p.name}`}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium">{p.name}</span>
                  {kind(p)}
                </div>
                <div className="text-sm">{link(p)}</div>
                <div className="text-xs text-muted-foreground">
                  {[cycleText(p), p.kind === 'flex_rest' && daysText(p), holidayText(p), people(p)]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
              <Pencil className="mt-1 size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function PolicyForm({
  policy,
  discovery,
  onDone,
}: {
  policy?: Policy
  discovery?: Discovery
  onDone: () => void
}) {
  const qc = useQueryClient()
  const [v, setV] = useState({
    name: policy?.name ?? '',
    kind: policy?.kind ?? ('flex_rest' as const),
    feishuGroupId: policy?.feishuGroupId ?? '',
    feishuShiftId: policy?.feishuShiftId ?? '',
    allowedRestWeekdays: policy?.allowedRestWeekdays ?? [1, 2, 3, 4, 5, 6, 7],
    restDaysPerWeek: policy?.restDaysPerWeek ?? 1,
    horizonWeeks: policy?.horizonWeeks ?? 4,
    holidayMode: policy?.holidayMode ?? ('off' as const),
  })
  const mut = useMutation({
    mutationFn: () =>
      upsertPolicyFn({
        data: {
          id: policy?.id,
          ...v,
          feishuGroupId: v.feishuGroupId || null,
          feishuShiftId: v.feishuShiftId || null,
        },
      }),
    onSuccess: () => {
      toast.success(m.rules_saved())
      qc.invalidateQueries({ queryKey: ['admin'] })
      onDone()
    },
    onError: (e) => toast.error(errorText(e)),
  })
  const groups = discovery?.groups ?? []
  const tooFewDays = v.kind === 'flex_rest' && v.allowedRestWeekdays.length < v.restDaysPerWeek
  const shifts = discovery?.shifts ?? []
  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault()
        mut.mutate()
      }}
    >
      <DialogHeader className="sm:col-span-2">
        <DialogTitle>{policy ? m.rules_edit_title() : m.rules_new_title()}</DialogTitle>
        <DialogDescription>{m.rules_dialog_sub()}</DialogDescription>
      </DialogHeader>
      <div className="grid content-start gap-1.5">
        <Label>{m.rules_name()}</Label>
        <Input
          value={v.name}
          required
          onChange={(e) => setV({ ...v, name: e.target.value })}
          placeholder={m.rules_name_ph()}
        />
      </div>
      <div className="grid content-start gap-1.5">
        <Label>{m.rules_kind()}</Label>
        <Select value={v.kind} onValueChange={(k) => setV({ ...v, kind: k as typeof v.kind })}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="flex_rest">{m.rules_kind_flex()}</SelectItem>
            <SelectItem value="fixed_weekend">{m.rules_kind_fixed()}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {v.kind === 'flex_rest' ? m.rules_kind_flex_sub() : m.rules_kind_fixed_sub()}
        </p>
      </div>
      <IdPicker
        label={m.rules_group()}
        value={v.feishuGroupId}
        options={groups.map((g) => ({ id: g.group_id, name: g.group_name }))}
        onChange={(id) => setV({ ...v, feishuGroupId: id })}
      />
      {v.kind === 'flex_rest' && (
        <IdPicker
          label={m.rules_shift()}
          value={v.feishuShiftId}
          options={shifts.map((s) => ({ id: s.shift_id, name: s.shift_name }))}
          onChange={(id) => setV({ ...v, feishuShiftId: id })}
        />
      )}
      {v.kind === 'flex_rest' && (
        <>
          <div className="grid content-start gap-1.5 sm:col-span-2">
            <Label>{m.rules_cycle()}</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              className="w-full"
              value={String(v.restDaysPerWeek)}
              onValueChange={(x) => x && setV({ ...v, restDaysPerWeek: Number(x) })}
            >
              {[1, 2, 3].map((rest) => (
                <ToggleGroupItem
                  key={rest}
                  value={String(rest)}
                  className={cn(SEGMENT, 'tabular-nums')}
                >
                  {m.rules_cycle_opt({ work: cycleNum(7 - rest), rest: cycleNum(rest) })}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <p className="text-xs text-muted-foreground">
              {m.rules_cycle_desc({
                work: String(7 - v.restDaysPerWeek),
                rest: String(v.restDaysPerWeek),
              })}
            </p>
          </div>
          <div className="grid content-start gap-1.5 sm:col-span-2">
            <Label>{m.rules_allowed()}</Label>
            <ToggleGroup
              type="multiple"
              variant="outline"
              className="w-full"
              value={v.allowedRestWeekdays.map(String)}
              onValueChange={(xs) =>
                xs.length &&
                setV({ ...v, allowedRestWeekdays: xs.map(Number).toSorted((a, b) => a - b) })
              }
            >
              {WD_SHORT.map((w, i) => (
                <ToggleGroupItem key={i} value={String(i + 1)} className={SEGMENT} aria-label={w()}>
                  <span className="sm:hidden">{weekdayNarrow(i)}</span>
                  <span className="hidden sm:inline">{w()}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {tooFewDays && (
              <p className="text-xs text-destructive">
                {m.rules_allowed_short({ n: String(v.restDaysPerWeek) })}
              </p>
            )}
          </div>
          <div className="grid content-start gap-1.5 sm:col-span-2">
            <Label>{m.rules_holiday()}</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              className="w-full"
              value={v.holidayMode}
              onValueChange={(x) => x && setV({ ...v, holidayMode: x as typeof v.holidayMode })}
            >
              {(['off', 'default', 'banked'] as const).map((mode) => (
                <ToggleGroupItem key={mode} value={mode} className={SEGMENT}>
                  {HOLIDAY_LABEL[mode]()}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <p className="text-xs text-muted-foreground">
              {HOLIDAY_DESC[v.holidayMode]()}
              {v.holidayMode !== 'off' && <> {m.rules_holiday_reset()}</>}
            </p>
          </div>
          <div className="grid content-start gap-1.5">
            <Label>{m.rules_horizon()}</Label>
            <Input
              type="number"
              min={1}
              max={12}
              value={v.horizonWeeks}
              onChange={(e) => setV({ ...v, horizonWeeks: Number(e.target.value) })}
            />
          </div>
        </>
      )}
      <DialogFooter className="sm:col-span-2">
        <Button type="button" variant="outline" onClick={onDone}>
          {m.cancel()}
        </Button>
        <Button type="submit" disabled={mut.isPending || tooFewDays}>
          {mut.isPending && <Loader2 className="animate-spin" />}
          {m.save()}
        </Button>
      </DialogFooter>
    </form>
  )
}

const HOLIDAY_LABEL = {
  off: m.rules_holiday_off,
  default: m.rules_holiday_default,
  banked: m.rules_holiday_banked,
}
const HOLIDAY_DESC = {
  off: m.rules_holiday_off_desc,
  default: m.rules_holiday_default_desc,
  banked: m.rules_holiday_banked_desc,
}

/** 做六休一 reads in Chinese numerals; English keeps digits. */
const cycleNum = (n: number) => (getLocale() === 'zh' ? '一二三四五六'[n - 1] : String(n))

/** Choose from discovered Feishu ids, or type one manually. */
function IdPicker({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: { id: string; name: string }[]
  onChange: (id: string) => void
}) {
  return (
    <div className="grid content-start gap-1.5">
      <Label>{label}</Label>
      {options.length > 0 ? (
        <Select value={value || 'none'} onValueChange={(x) => onChange(x === 'none' ? '' : x)}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{m.rules_unbound()}</SelectItem>
            {options.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <Input
          value={value}
          placeholder={m.rules_id_ph()}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  )
}

/** "Sat 2 · Sun 0": the days that differ from the daily minimum. */
function overridesText(d: Dept) {
  return (d.minOnDutyByWeekday ?? [])
    .map((n, i) => (n == null ? null : `${WD_SHORT[i]!()} ${n}`))
    .filter(Boolean)
    .join(' · ')
}

function MinTable({ departments, onEdit }: { departments: Dept[]; onEdit: (d: Dept) => void }) {
  if (departments.length === 0)
    return (
      <p className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
        {m.rules_no_depts()}
      </p>
    )
  const people = (d: Dept) =>
    d.members === 1 ? m.people_n_one() : m.people_n({ n: String(d.members) })
  const min = (d: Dept) => (
    <>
      <div className="tabular-nums">{d.minOnDuty > 0 ? d.minOnDuty : m.rules_min_none()}</div>
      {overridesText(d) && (
        <div className="text-xs text-muted-foreground tabular-nums">{overridesText(d)}</div>
      )}
    </>
  )
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <table className="hidden w-full text-sm lg:table">
        <thead className="border-b bg-muted/60 text-left text-xs whitespace-nowrap text-muted-foreground">
          <tr>
            <th className="px-4 py-2 font-medium">{m.rules_min_col_dept()}</th>
            <th className="px-2 py-2 text-right font-medium">{m.rules_min_col_people()}</th>
            <th className="w-1/3 px-2 py-2 pl-10 font-medium">{m.rules_min_col_min()}</th>
            <th className="px-4 py-2">
              <span className="sr-only">{m.rules_actions()}</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {departments.map((d) => (
            <tr key={d.id} className="hover:bg-muted/40">
              <td className="px-4 py-2.5 font-medium">{d.name}</td>
              <td className="px-2 py-2.5 text-right whitespace-nowrap tabular-nums">{people(d)}</td>
              <td className="px-2 py-2.5 pl-10">{min(d)}</td>
              <td className="px-4 py-2.5 text-right">
                <Button
                  size="sm"
                  variant="ghost"
                  className="-mr-2"
                  onClick={() => onEdit(d)}
                  aria-label={`${m.rules_edit()} ${d.name}`}
                >
                  <Pencil /> {m.rules_edit()}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="divide-y lg:hidden">
        {departments.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40"
              onClick={() => onEdit(d)}
              aria-label={`${m.rules_edit()} ${d.name}`}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{d.name}</div>
                <div className="text-xs text-muted-foreground">{people(d)}</div>
              </div>
              <div className="text-right text-sm">{min(d)}</div>
              <Pencil className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function MinForm({ dept, onDone }: { dept: Dept; onDone: () => void }) {
  const qc = useQueryClient()
  const [daily, setDaily] = useState(String(dept.minOnDuty))
  const [byDay, setByDay] = useState<string[]>(
    (dept.minOnDutyByWeekday ?? Array(7).fill(null)).map((n) => (n == null ? '' : String(n))),
  )
  const [showDays, setShowDays] = useState(byDay.some((x) => x !== ''))
  const num = (x: string) => Math.max(0, Math.floor(Number(x) || 0))
  const mut = useMutation({
    mutationFn: () => {
      const days = showDays ? byDay.map((x) => (x === '' ? null : num(x))) : null
      return updateDepartmentFn({
        data: {
          id: dept.id,
          minOnDuty: num(daily),
          minOnDutyByWeekday: days?.some((x) => x != null) ? days : null,
        },
      })
    },
    onSuccess: () => {
      toast.success(m.rules_min_saved({ dept: dept.name, n: String(num(daily)) }))
      qc.invalidateQueries({ queryKey: ['admin'] })
      onDone()
    },
    onError: (e) => toast.error(errorText(e)),
  })
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault()
        mut.mutate()
      }}
    >
      <DialogHeader>
        <DialogTitle>{m.rules_min_edit_title({ dept: dept.name })}</DialogTitle>
        <DialogDescription>{m.rules_min_dialog_sub()}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor="min-daily">{m.rules_min_daily()}</Label>
        <Input
          id="min-daily"
          type="number"
          min={0}
          inputMode="numeric"
          className="w-28"
          value={daily}
          onChange={(e) => setDaily(e.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <label className="flex items-center gap-2 text-sm font-medium">
          <Checkbox checked={showDays} onCheckedChange={(c) => setShowDays(c === true)} />
          {m.rules_min_by_day()}
        </label>
        {showDays && (
          <>
            <div className="grid grid-cols-7 gap-1.5">
              {WD_SHORT.map((w, i) => (
                <label key={i} className="grid gap-1 text-center text-xs text-muted-foreground">
                  <span className="sm:hidden">{weekdayNarrow(i)}</span>
                  <span className="hidden sm:inline">{w()}</span>
                  <Input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    aria-label={w()}
                    className="[appearance:textfield] px-1 text-center [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    placeholder={String(num(daily))}
                    value={byDay[i]}
                    onChange={(e) => setByDay(byDay.map((x, j) => (j === i ? e.target.value : x)))}
                  />
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{m.rules_min_by_day_sub()}</p>
          </>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {m.cancel()}
        </Button>
        <Button type="submit" disabled={mut.isPending}>
          {mut.isPending && <Loader2 className="animate-spin" />}
          {m.save()}
        </Button>
      </DialogFooter>
    </form>
  )
}
