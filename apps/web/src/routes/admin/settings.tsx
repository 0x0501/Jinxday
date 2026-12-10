import { getLocale } from '#/paraglide/runtime'
import { cn } from '#/lib/utils'
import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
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

function SettingsPage() {
  const q = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => listSettings() })
  const discovery = useQuery({
    queryKey: ['admin', 'discovery'],
    queryFn: () => feishuDiscoveryFn(),
    staleTime: 5 * 60_000,
  })
  const [adding, setAdding] = useState(false)
  if (!q.data)
    return <Loader2 className="mx-auto mt-10 size-5 animate-spin text-muted-foreground" />
  return (
    <div>
      <PageHeader title={m.rules_title()} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-8 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <section className="space-y-3">
          <div className="flex items-end gap-4">
            <div>
              <h2 className="text-base font-semibold">{m.rules_groups()}</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">{m.rules_groups_sub()}</p>
            </div>
            <Button size="sm" variant="outline" className="ml-auto" onClick={() => setAdding(true)}>
              <Plus /> {m.rules_new()}
            </Button>
          </div>
          {discovery.data && 'error' in discovery.data && discovery.data.error && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {m.rules_feishu_err({ error: discovery.data.error })}
            </p>
          )}
          {adding && <PolicyForm discovery={discovery.data} onDone={() => setAdding(false)} />}
          {q.data.policies.map((p) => (
            <PolicyForm key={p.id} policy={p} discovery={discovery.data} />
          ))}
        </section>
        <section className="space-y-3">
          <div>
            <h2 className="text-base font-semibold">{m.rules_min_title()}</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">{m.rules_min_sub()}</p>
          </div>
          <div className="divide-y rounded-xl border bg-card">
            {q.data.departments.map((d) => (
              <DeptRow key={d.id} dept={d} />
            ))}
            {q.data.departments.length === 0 && (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                {m.rules_no_depts()}
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

function PolicyForm({
  policy,
  discovery,
  onDone,
}: {
  policy?: Policy
  discovery?: Awaited<ReturnType<typeof feishuDiscoveryFn>>
  onDone?: () => void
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
      onDone?.()
    },
    onError: (e) => toast.error(errorText(e)),
  })
  const groups = discovery?.groups ?? []
  const tooFewDays = v.kind === 'flex_rest' && v.allowedRestWeekdays.length < v.restDaysPerWeek
  const shifts = discovery?.shifts ?? []
  return (
    <form
      className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault()
        mut.mutate()
      }}
    >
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
      <div className="flex justify-end gap-2 sm:col-span-2">
        {onDone && (
          <Button type="button" variant="ghost" onClick={onDone}>
            {m.cancel()}
          </Button>
        )}
        <Button type="submit" size="sm" disabled={mut.isPending || tooFewDays}>
          {mut.isPending && <Loader2 className="animate-spin" />}
          {m.save()}
        </Button>
      </div>
    </form>
  )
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

function DeptRow({ dept }: { dept: Settings['departments'][number] }) {
  const qc = useQueryClient()
  const [min, setMin] = useState(dept.minOnDuty)
  const mut = useMutation({
    mutationFn: () =>
      updateDepartmentFn({
        data: { id: dept.id, minOnDuty: min, minOnDutyByWeekday: dept.minOnDutyByWeekday ?? null },
      }),
    onSuccess: () => {
      toast.success(m.rules_min_saved({ dept: dept.name, n: String(min) }))
      qc.invalidateQueries({ queryKey: ['admin'] })
    },
    onError: (e) => toast.error(errorText(e)),
  })
  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{dept.name}</div>
        <div className="text-xs text-muted-foreground">
          {m.people_n({ n: String(dept.members) })}
        </div>
      </div>
      <Input
        type="number"
        min={0}
        className="h-8 w-20"
        value={min}
        aria-label={`${dept.name} · ${m.rules_min_title()}`}
        onChange={(e) => setMin(Number(e.target.value))}
      />
      <Button
        size="sm"
        variant="outline"
        disabled={min === dept.minOnDuty || mut.isPending}
        onClick={() => mut.mutate()}
      >
        {m.save()}
      </Button>
    </div>
  )
}
