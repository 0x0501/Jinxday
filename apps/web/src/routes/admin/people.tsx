import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Plus, Search } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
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
import { addLedgerAdjustmentFn, listPeopleFn, listSettings, updateEmployeeFn } from '#/fns/admin'
import { PageHeader } from '#/components/app-shell'
import { daysText, errorText } from '#/lib/i18n'
import { cn } from '#/lib/utils'
import { m } from '#/paraglide/messages'

export const Route = createFileRoute('/admin/people')({ component: PeoplePage })

type Person = Awaited<ReturnType<typeof listPeopleFn>>[number]

function PeoplePage() {
  const qc = useQueryClient()
  const people = useQuery({ queryKey: ['admin', 'people'], queryFn: () => listPeopleFn() })
  const settings = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => listSettings() })
  const [q, setQ] = useState('')
  const dq = useDeferredValue(q)
  const [adjust, setAdjust] = useState<Person | null>(null)
  const update = useMutation({
    mutationFn: (v: Parameters<typeof updateEmployeeFn>[0]['data']) =>
      updateEmployeeFn({ data: v }),
    onSuccess: () => {
      toast.success(m.ppl_updated())
      qc.invalidateQueries({ queryKey: ['admin'] })
    },
    onError: (e) => toast.error(errorText(e)),
  })

  const rows = (people.data ?? []).filter(
    (p) =>
      !dq || p.name.includes(dq) || p.departmentName?.includes(dq) || p.feishuUserId.includes(dq),
  )
  const flex = rows.filter((p) => p.policyKind === 'flex_rest')
  const totalOwed = flex.reduce((a, p) => a + Math.max(0, p.ledger?.available ?? 0), 0)

  return (
    <div className="space-y-4">
      <PageHeader
        title={m.ppl_title()}
        sub={totalOwed === 1 ? m.ppl_sub_one() : m.ppl_sub({ n: String(totalOwed) })}
        actions={
          <div className="relative w-full sm:w-72">
            <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="h-8 pl-8"
              placeholder={m.ppl_search()}
              aria-label={m.ppl_search()}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        }
      />

      <div className="relative overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b bg-muted/60 text-left text-xs whitespace-nowrap text-muted-foreground">
            <tr>
              <th className="sticky left-0 z-10 bg-[color-mix(in_oklab,var(--muted)_60%,var(--card))] px-4 py-2 font-medium xl:static xl:bg-transparent">
                {m.ppl_col_person()}
              </th>
              <th className="px-2 py-2 font-medium">{m.ppl_col_dept()}</th>
              <th className="px-2 py-2 font-medium">{m.ppl_col_group()}</th>
              <th className="px-2 py-2 font-medium">{m.ppl_col_since()}</th>
              <th className="px-2 py-2 text-right font-medium">{m.ppl_col_owed()}</th>
              <th className="px-2 py-2 font-medium">{m.ppl_col_weeks()}</th>
              <th className="px-2 py-2 font-medium">{m.ppl_col_role()}</th>
              <th className="px-4 py-2">
                <span className="sr-only">{m.ppl_adjust()}</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {people.isLoading && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                  <Loader2 className="mx-auto size-4 animate-spin" />
                </td>
              </tr>
            )}
            {rows.map((p) => (
              <tr key={p.id} className={cn(!p.active && 'opacity-50')}>
                <td className="sticky left-0 z-10 bg-card px-4 py-2 xl:static">
                  <div className="font-medium">{p.name}</div>
                  <div className="text-[11px] whitespace-nowrap text-muted-foreground">
                    {p.feishuUserId}
                    {!p.linked && ` · ${m.ppl_never()}`}
                  </div>
                </td>
                <td className="px-2 py-2 whitespace-nowrap text-muted-foreground">
                  {p.departmentName ?? '—'}
                </td>
                <td className="px-2 py-2">
                  <Select
                    value={p.policyId ?? 'none'}
                    onValueChange={(v) =>
                      update.mutate({ id: p.id, policyId: v === 'none' ? null : v })
                    }
                  >
                    <SelectTrigger size="sm" className="w-28" aria-label={m.ppl_col_group()}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{m.me_unassigned()}</SelectItem>
                      {settings.data?.policies.map((pol) => (
                        <SelectItem key={pol.id} value={pol.id}>
                          {pol.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </td>
                <td className="px-2 py-2">
                  <Input
                    type="date"
                    aria-label={m.ppl_col_since()}
                    className="h-8 w-36"
                    defaultValue={p.policySince ?? ''}
                    onBlur={(e) =>
                      e.target.value !== (p.policySince ?? '') &&
                      update.mutate({ id: p.id, policySince: e.target.value || null })
                    }
                  />
                </td>
                <td className="px-2 py-2 text-right whitespace-nowrap tabular-nums">
                  {p.ledger ? (
                    <span
                      className={cn(
                        'font-semibold',
                        p.ledger.available > 0 && 'text-rest-ink',
                        p.ledger.available < 0 && 'text-destructive',
                      )}
                    >
                      {daysText(p.ledger.available)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                  {p.ledger && p.ledger.adjustments !== 0 && (
                    <div className="text-[10px] text-muted-foreground">
                      {m.ppl_incl_adj({
                        n: `${p.ledger.adjustments > 0 ? '+' : ''}${p.ledger.adjustments}`,
                      })}
                    </div>
                  )}
                </td>
                <td className="px-2 py-2">
                  <div className="flex gap-0.5" aria-label={m.ppl_col_weeks()}>
                    {!p.ledger?.weeks.length && <span className="text-muted-foreground">—</span>}
                    {p.ledger?.weeks.map((w) => (
                      <span
                        key={w.weekStart}
                        title={`${w.weekStart} · ${w.delta > 0 ? m.ppl_week_owed() : w.delta < 0 ? m.ppl_week_used() : m.ppl_week_ok()}`}
                        className={cn(
                          'h-4 w-2.5 rounded-sm',
                          w.delta > 0 ? 'bg-warn/70' : w.delta < 0 ? 'bg-brand/60' : 'bg-rest',
                        )}
                      />
                    ))}
                  </div>
                </td>
                <td className="px-2 py-2">
                  <Select
                    value={p.role}
                    onValueChange={(v) =>
                      update.mutate({ id: p.id, role: v as 'employee' | 'admin' })
                    }
                  >
                    <SelectTrigger size="sm" className="w-28" aria-label={m.ppl_col_role()}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="employee">{m.role_employee()}</SelectItem>
                      <SelectItem value="admin">{m.role_admin()}</SelectItem>
                    </SelectContent>
                  </Select>
                </td>
                <td className="px-4 py-2 text-right">
                  {p.policyKind === 'flex_rest' && (
                    <Button size="sm" variant="ghost" onClick={() => setAdjust(p)}>
                      <Plus /> {m.ppl_adjust()}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <span className="h-3 w-2 rounded-sm bg-warn/70" /> {m.ppl_week_owed()}
        </span>
        <span className="flex items-center gap-1">
          <span className="h-3 w-2 rounded-sm bg-rest" /> {m.ppl_week_ok()}
        </span>
        <span className="flex items-center gap-1">
          <span className="h-3 w-2 rounded-sm bg-brand/60" /> {m.ppl_week_used()}
        </span>
      </p>

      {adjust && <AdjustDialog person={adjust} onClose={() => setAdjust(null)} />}
    </div>
  )
}

function AdjustDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const qc = useQueryClient()
  const [days, setDays] = useState(1)
  const [reason, setReason] = useState('')
  const mut = useMutation({
    mutationFn: () => addLedgerAdjustmentFn({ data: { employeeId: person.id, days, reason } }),
    onSuccess: () => {
      toast.success(m.ppl_adj_ok())
      qc.invalidateQueries({ queryKey: ['admin', 'people'] })
      onClose()
    },
    onError: (e) => toast.error(errorText(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{m.ppl_adj_title({ name: person.name })}</DialogTitle>
          <DialogDescription>
            {m.ppl_adj_desc({ days: daysText(person.ledger?.available ?? 0) })}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="adj-days">{m.ppl_adj_days()}</Label>
            <Input
              id="adj-days"
              type="number"
              min={-30}
              max={30}
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="adj-reason">{m.ppl_adj_reason()}</Label>
            <Input
              id="adj-reason"
              value={reason}
              placeholder={m.ppl_adj_reason_ph()}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {m.cancel()}
          </Button>
          <Button disabled={!days || !reason.trim() || mut.isPending} onClick={() => mut.mutate()}>
            {mut.isPending && <Loader2 className="animate-spin" />}
            {m.save()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
