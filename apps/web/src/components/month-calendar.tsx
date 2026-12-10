import { addDays, isoWeekday, weekStart, type ISODate } from '@jinx/core'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { Button } from '#/components/ui/button'
import { dayLabel, monthLabel, weekdayNarrow } from '#/lib/i18n'
import { cn } from '#/lib/utils'
import { m as msg } from '#/paraglide/messages'

export function monthKey(date: ISODate) {
  return date.slice(0, 7)
}
export function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y!, m! - 1 + delta, 1))
  return d.toISOString().slice(0, 7)
}
/** Visible grid (Monday-first, 6 weeks) for a `YYYY-MM` month. */
export function monthGrid(month: string): { from: ISODate; to: ISODate; days: ISODate[] } {
  const first = `${month}-01`
  const from = weekStart(first)
  const days = Array.from({ length: 42 }, (_, i) => addDays(from, i))
  return { from, to: days[41]!, days }
}

export interface MonthCalendarProps {
  month: string
  onMonthChange: (m: string) => void
  today: ISODate
  selected?: ISODate | null
  onSelect?: (d: ISODate) => void
  renderDay: (
    d: ISODate,
    ctx: { inMonth: boolean; isToday: boolean; isSelected: boolean },
  ) => ReactNode
  dayClassName?: (d: ISODate) => string | undefined
  isDisabled?: (d: ISODate) => boolean
  header?: ReactNode
}

/**
 * Custom month calendar: Monday-first, keyboard navigable (arrows / Enter), swipe to change month on touch.
 */
export function MonthCalendar(p: MonthCalendarProps) {
  const { days } = monthGrid(p.month)
  const touch = useRef<{ x: number; y: number } | null>(null)

  const move = (from: ISODate, delta: number) => {
    const next = addDays(from, delta)
    if (monthKey(next) !== p.month) p.onMonthChange(monthKey(next))
    p.onSelect?.(next)
    requestAnimationFrame(() =>
      document.querySelector<HTMLButtonElement>(`[data-day="${next}"]`)?.focus(),
    )
  }

  return (
    <div
      className="select-none"
      onTouchStart={(e) => (touch.current = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY })}
      onTouchEnd={(e) => {
        if (!touch.current) return
        const dx = e.changedTouches[0]!.clientX - touch.current.x
        const dy = e.changedTouches[0]!.clientY - touch.current.y
        touch.current = null
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5)
          p.onMonthChange(shiftMonth(p.month, dx < 0 ? 1 : -1))
      }}
    >
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-base font-semibold tracking-[-0.01em] tabular-nums">
          {monthLabel(p.month)}
        </h2>
        <div className="ml-auto flex items-center gap-1">
          {p.header}
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={() => p.onMonthChange(monthKey(p.today))}
          >
            {msg.today()}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={msg.prev_month()}
            onClick={() => p.onMonthChange(shiftMonth(p.month, -1))}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={msg.next_month()}
            onClick={() => p.onMonthChange(shiftMonth(p.month, 1))}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
      <section aria-label={monthLabel(p.month)} className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <div
            key={i}
            aria-hidden
            className={cn(
              'pb-1 text-center text-xs text-muted-foreground',
              i >= 5 && 'text-muted-foreground/70',
            )}
          >
            {weekdayNarrow(i)}
          </div>
        ))}
        {days.map((d) => {
          const inMonth = monthKey(d) === p.month
          const isToday = d === p.today
          const isSelected = d === p.selected
          const disabled = p.isDisabled?.(d) ?? false
          return (
            <button
              key={d}
              type="button"
              data-day={d}
              aria-pressed={isSelected}
              aria-label={dayLabel(d)}
              disabled={disabled}
              tabIndex={isSelected || (!p.selected && isToday) ? 0 : -1}
              onClick={() => p.onSelect?.(d)}
              onKeyDown={(e) => {
                const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]
                if (delta) {
                  e.preventDefault()
                  move(d, delta)
                }
              }}
              className={cn(
                'relative flex aspect-square min-h-11 flex-col items-stretch rounded-md p-1 text-left transition-[box-shadow,transform,opacity] duration-150 outline-none sm:aspect-[4/3.4] sm:p-1.5',
                'focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]',
                !inMonth && 'opacity-40',
                isSelected && 'ring-2 ring-foreground ring-offset-2 ring-offset-card',
                disabled && 'cursor-not-allowed opacity-30',
                p.dayClassName?.(d),
              )}
            >
              <span
                className={cn(
                  'text-xs leading-none font-medium tabular-nums sm:text-sm',
                  isToday &&
                    'grid size-5 place-items-center rounded-full bg-brand text-brand-foreground sm:size-6',
                  isoWeekday(d) >= 6 && !isToday && 'opacity-80',
                )}
              >
                {Number(d.slice(8))}
              </span>
              {p.renderDay(d, { inMonth, isToday, isSelected })}
            </button>
          )
        })}
      </section>
    </div>
  )
}
