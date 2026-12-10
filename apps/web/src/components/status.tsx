import type { DayStatus } from '@jinx/core'
import { statusName, statusShort } from '#/lib/i18n'
import { cn } from '#/lib/utils'
import { m } from '#/paraglide/messages'

export const statusCell: Record<DayStatus | 'none', string> = {
  work: 'bg-work text-work-ink',
  rest: 'bg-rest text-rest-ink',
  free: 'bg-free text-free-ink',
  none: 'border border-dashed border-muted-foreground/55 text-muted-foreground/70',
}

export function StatusDot({
  status,
  className,
}: {
  status: DayStatus | null | undefined
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-block size-2 rounded-full',
        status === 'rest'
          ? 'bg-rest-ink'
          : status === 'free'
            ? 'bg-free-ink'
            : status === 'work'
              ? 'bg-work-ink/50'
              : 'border border-muted-foreground/40',
        className,
      )}
    />
  )
}

export function StatusBadge({ status }: { status: DayStatus | null | undefined }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded px-1.5 text-xs font-medium',
        status ? statusCell[status] : statusCell.none,
      )}
    >
      {statusName(status)}
    </span>
  )
}

export function Legend({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground',
        className,
      )}
    >
      {(['work', 'rest', 'free'] as const).map((s) => (
        <span key={s} className="flex items-center gap-1.5">
          <span
            className={cn(
              'grid size-4 place-items-center rounded text-[10px] font-semibold',
              statusCell[s],
            )}
          >
            {statusShort(s)}
          </span>
          {statusName(s)}
        </span>
      ))}
      <span className="flex items-center gap-1.5">
        <span className={cn('size-4 rounded', statusCell.none)} />
        {m.status_none()}
      </span>
    </div>
  )
}
