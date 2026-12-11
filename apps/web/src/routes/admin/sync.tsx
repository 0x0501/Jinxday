import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, CircleAlert, Copy, Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { PageHeader } from '#/components/app-shell'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import {
  approvalSettingsFn,
  generateHorizonFn,
  saveApprovalSettingsFn,
  jobsStatusFn,
  listSettings,
  retryJobFn,
  syncDirectoryFn,
} from '#/fns/admin'
import { errorText } from '#/lib/i18n'
import { cn } from '#/lib/utils'
import { m } from '#/paraglide/messages'

export const Route = createFileRoute('/admin/sync')({ component: SyncPage })

function SyncPage() {
  const qc = useQueryClient()
  const jobs = useQuery({
    queryKey: ['admin', 'jobs'],
    queryFn: () => jobsStatusFn(),
    refetchInterval: 5000,
  })
  const settings = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => listSettings() })
  const sync = useMutation({
    mutationFn: () => syncDirectoryFn(),
    onSuccess: (r) => {
      if (r.missingNames > 0)
        toast.warning(m.sync_missing_names({ n: String(r.missingNames) }), { duration: 15_000 })
      toast.success(
        m.sync_dir_ok({ d: String(r.departments), e: String(r.employees), g: String(r.generated) }),
        {
          description: Object.entries(r.assigned)
            .map(([k, n]) => `${k} · ${n}`)
            .join(', '),
        },
      )
      qc.invalidateQueries({ queryKey: ['admin'] })
    },
    onError: (e) => toast.error(errorText(e)),
  })
  const horizon = useMutation({
    mutationFn: () => generateHorizonFn(),
    onSuccess: (r) =>
      toast.success(
        r.generated === 0
          ? m.sync_fill_none()
          : r.generated === 1
            ? m.sync_fill_ok_one()
            : m.sync_fill_ok({ n: String(r.generated) }),
        { description: m.sync_fill_sent({ n: String(r.synced) }) },
      ),
    onError: (e) => toast.error(errorText(e)),
  })
  const retry = useMutation({
    mutationFn: (id?: string) => retryJobFn({ data: { id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'jobs'] }),
  })
  const appUrl = settings.data?.feishu.appUrl ?? ''
  const c = jobs.data?.counts ?? {}
  const failed = c.failed ?? 0

  return (
    <div>
      <PageHeader
        title={m.sync_title()}
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => horizon.mutate()}
              title={m.sync_fill_hint()}
              disabled={horizon.isPending}
            >
              {horizon.isPending && <Loader2 className="animate-spin" />}
              {m.sync_fill()}
            </Button>
            <Button
              size="sm"
              onClick={() => sync.mutate()}
              title={m.sync_directory_hint()}
              disabled={sync.isPending || !settings.data?.feishu.enabled}
            >
              {sync.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              {m.sync_directory()}
            </Button>
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-8 xl:grid-cols-2">
        <section className="space-y-4">
          <dl className="grid grid-cols-3 divide-x rounded-xl border bg-card">
            <Stat label={m.sync_pending()} value={(c.pending ?? 0) + (c.running ?? 0)} />
            <Stat label={m.sync_done()} value={c.done ?? 0} />
            <Stat label={m.sync_failed()} value={failed} danger={failed > 0} />
          </dl>
          {(['unconfigured', 'unlinked'] as const).map((why) => {
            const n = jobs.data?.skipped[why] ?? 0
            if (!n) return null
            const text =
              why === 'unconfigured'
                ? n === 1
                  ? m.sync_skipped_one()
                  : m.sync_skipped({ n: String(n) })
                : n === 1
                  ? m.sync_unlinked_one()
                  : m.sync_unlinked({ n: String(n) })
            return (
              <p
                key={why}
                className="flex items-start gap-2 rounded-xl border border-warn/30 bg-warn/10 px-4 py-3 text-sm"
              >
                <CircleAlert className="mt-0.5 size-4 shrink-0 text-warn" />
                {text}
              </p>
            )
          })}
          {jobs.data?.failed.length ? (
            <div className="rounded-xl border bg-card">
              <div className="flex items-center border-b px-4 py-2.5">
                <h2 className="text-sm font-semibold">{m.sync_failed()}</h2>
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto"
                  onClick={() => retry.mutate(undefined)}
                >
                  <RotateCcw /> {m.sync_retry_all()}
                </Button>
              </div>
              <ul className="divide-y text-sm">
                {jobs.data.failed.map((j) => (
                  <li key={j.id} className="flex items-start gap-3 px-4 py-2.5">
                    <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">
                        {j.kind}{' '}
                        <span className="text-xs font-normal text-muted-foreground">
                          × {j.attempts}
                        </span>
                      </div>
                      <div className="text-xs break-all text-muted-foreground">{j.lastError}</div>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => retry.mutate(j.id)}>
                      {m.sync_retry()}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="flex items-center gap-2 rounded-xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground">
              <CheckCircle2 className="size-4 text-rest-ink" /> {m.sync_no_failures()}
            </p>
          )}
        </section>

        <section className="rounded-xl border bg-card">
          <div className="border-b px-4 py-3">
            <h2 className="text-sm font-semibold">{m.sync_setup()}</h2>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              {m.sync_setup_sub({ url: appUrl })}
            </p>
          </div>
          <ul className="divide-y text-sm">
            <Item done={settings.data?.feishu.enabled} title={m.sync_step_env()} />
            <CopyItem title={m.sync_step_home()} value={`${appUrl}/app`} />
            <CopyItem title={m.sync_step_redirect()} value={`${appUrl}/api/auth/callback/feishu`} />
            <CopyItem title={m.sync_step_redirect_h5()} value={`${appUrl}/login`} />
            <CopyItem title={m.sync_step_callback()} value={`${appUrl}/api/feishu/webhook`} />
            <Item title={m.sync_step_h5()} />
            <Item title={m.sync_step_caps()} />
            <Item title={m.sync_step_scopes()} />
            <Item done={settings.data?.feishu.operatorConfigured} title={m.sync_step_api()} />
            <Item title={m.sync_step_publish()} />
            <Item title={m.sync_step_approval()} />
          </ul>
        </section>
      </div>
      <ApprovalSettings />
    </div>
  )
}

function Stat({ label, value, danger }: { label: string; value: number; danger?: boolean }) {
  return (
    <div className="px-4 py-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'tnum mt-1 text-2xl font-semibold tracking-[-0.02em]',
          danger && 'text-destructive',
        )}
      >
        {value}
      </dd>
    </div>
  )
}

function Item({ title, done }: { title: string; done?: boolean }) {
  return (
    <li className="flex items-start gap-2.5 px-4 py-2.5">
      {done ? (
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-rest-ink" />
      ) : (
        <span className="mt-[7px] ml-[5px] mr-[3px] size-1.5 shrink-0 rounded-full bg-muted-foreground/50" />
      )}
      <span>{title}</span>
    </li>
  )
}

function CopyItem({ title, value }: { title: string; value: string }) {
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-start gap-2.5">
        <span className="mt-[7px] ml-[5px] mr-[3px] size-1.5 shrink-0 rounded-full bg-muted-foreground/50" />
        <div className="min-w-0 flex-1">
          <div>{title}</div>
          <div className="mt-1.5 flex items-center gap-1 rounded-md bg-muted py-0.5 pr-0.5 pl-2.5">
            <code className="min-w-0 flex-1 truncate text-xs">{value}</code>
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label={m.copy()}
              onClick={async () => {
                await navigator.clipboard.writeText(value)
                toast.success(m.copied())
              }}
            >
              <Copy className="size-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </li>
  )
}

type ApprovalKind = 'rest' | 'swap' | 'free_day'
type ApprovalConfig = Awaited<ReturnType<typeof approvalSettingsFn>>

function ApprovalSettings() {
  const cfg = useQuery({ queryKey: ['admin', 'approval'], queryFn: () => approvalSettingsFn() })
  if (!cfg.data) return null
  return <ApprovalForm key={JSON.stringify(cfg.data)} initial={cfg.data} />
}

function approvalError(code: string) {
  if (code === 'feishu_not_configured') return m.appr_err_unconfigured()
  if (code === 'no_code') return m.appr_err_no_code()
  if (code === 'no_actions') return m.appr_err_no_actions()
  if (code === 'no_type_field') return m.appr_err_no_type_field()
  if (code.startsWith('unfillable:')) return m.appr_err_unfillable({ fields: code.slice(11) })
  return m.appr_err_feishu({ msg: code.replace(/^feishu:/, '') })
}

function ApprovalForm({ initial }: { initial: ApprovalConfig }) {
  const qc = useQueryClient()
  const [enabled, setEnabled] = useState(initial.enabled)
  const [code, setCode] = useState(initial.code ?? '')
  const [actions, setActions] = useState(initial.actions)
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => saveApprovalSettingsFn({ data: { enabled, code: code || null, actions } }),
    onSuccess: (r) => {
      if (!r.ok) return setError(r.error)
      setError(null)
      toast.success(m.appr_saved())
      qc.invalidateQueries({ queryKey: ['admin', 'approval'] })
    },
    onError: (e) => toast.error(errorText(e)),
  })
  const rows: { kind: ApprovalKind; title: string; sub: string }[] = [
    { kind: 'rest', title: m.appr_rest(), sub: m.appr_rest_sub() },
    { kind: 'free_day', title: m.appr_free(), sub: m.appr_free_sub() },
    { kind: 'swap', title: m.appr_swap(), sub: m.appr_swap_sub() },
  ]
  return (
    <section className="mt-8 rounded-xl border bg-card">
      <div className="border-b px-4 py-3">
        <h2 className="text-sm font-semibold">{m.appr_title()}</h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{m.appr_sub()}</p>
      </div>
      <form
        className="space-y-5 p-4"
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate()
        }}
      >
        <Label className="flex w-fit items-center gap-2 font-normal">
          <Checkbox checked={enabled} onCheckedChange={(v) => setEnabled(v === true)} />
          {m.appr_enable()}
        </Label>
        <div className="grid max-w-md gap-1.5">
          <Label htmlFor="appr-code">{m.appr_code()}</Label>
          <Input
            id="appr-code"
            value={code}
            disabled={!enabled}
            placeholder="68A2B8C5-FD77-…"
            aria-invalid={Boolean(error)}
            onChange={(e) => setCode(e.target.value)}
          />
          {initial.name && code === initial.code && !error && (
            <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
              <CheckCircle2 className="size-3.5 text-rest-ink" /> {initial.name}
            </p>
          )}
        </div>
        <fieldset disabled={!enabled} className="space-y-2 disabled:opacity-60">
          <legend className="mb-2 text-sm font-medium">{m.appr_actions()}</legend>
          {rows.map((row) => (
            <Label
              key={row.kind}
              className="flex items-start gap-3 rounded-lg border px-4 py-3 font-normal"
            >
              <Checkbox
                className="mt-0.5"
                checked={actions[row.kind]}
                onCheckedChange={(v) => setActions({ ...actions, [row.kind]: v === true })}
              />
              <span className="grid gap-0.5">
                <span className="font-medium">{row.title}</span>
                <span className="text-[13px] leading-snug text-muted-foreground">{row.sub}</span>
              </span>
            </Label>
          ))}
        </fieldset>
        {error && <p className="text-sm text-destructive">{approvalError(error)}</p>}
        <p className="max-w-[70ch] text-[13px] text-muted-foreground">{m.appr_help()}</p>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && <Loader2 className="animate-spin" />} {m.appr_save()}
        </Button>
      </form>
    </section>
  )
}
