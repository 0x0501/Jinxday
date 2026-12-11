import { Bot, CalendarClock, Clock, Gift, RotateCcw, Users } from 'lucide-react'
import { useState } from 'react'
import { Button } from '#/components/ui/button'
import { LogoMark } from '#/components/logo'
import { dayLabel } from '#/lib/i18n'
import { cn } from '#/lib/utils'
import { m } from '#/paraglide/messages'

/** The Feishu interactive card the swap target receives. Works: Accept / Decline. */
export function SwapCardFragment({
  onResult,
}: {
  onResult?: (r: 'accepted' | 'declined' | null) => void
}) {
  const [result, setResult] = useState<'accepted' | 'declined' | null>(null)
  const set = (r: typeof result) => {
    setResult(r)
    onResult?.(r)
  }
  const from = m.demo_p0()
  const day = dayLabel('2026-12-11')
  return (
    <div
      data-ui
      className="w-[min(420px,100%)] overflow-hidden rounded-xl border bg-card text-[14px] shadow-xl shadow-black/[0.06] dark:shadow-black/40"
    >
      <div className="flex items-center gap-2 border-b px-4 py-2.5 text-xs text-muted-foreground">
        <LogoMark className="size-4" />
        {m.card_from_bot()}
        <span className="ml-auto tnum">10:41</span>
      </div>
      <div
        className={cn(
          'px-4 py-2.5 font-medium transition-colors duration-300',
          result === 'accepted'
            ? 'bg-rest text-rest-ink'
            : result === 'declined'
              ? 'bg-muted text-muted-foreground'
              : 'bg-brand/10 text-brand',
        )}
      >
        {result === 'accepted'
          ? m.card_done()
          : result === 'declined'
            ? m.card_declined()
            : m.card_title()}
      </div>
      <div className="space-y-2 px-4 py-3.5 leading-relaxed">
        {result === 'accepted' ? (
          <p>{m.card_done_body()}</p>
        ) : (
          <>
            <p>{rich(m.card_body({ from }))}</p>
            <ul className="list-disc space-y-1 pl-5 text-foreground/85">
              <li>{rich(m.card_line1({ day, from }))}</li>
              <li>{m.card_line2()}</li>
            </ul>
          </>
        )}
      </div>
      <div className="flex gap-2 px-4 pb-4">
        {result ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => set(null)}
          >
            <RotateCcw /> {m.card_reset()}
          </Button>
        ) : (
          <>
            <Button
              size="sm"
              className="bg-brand text-brand-foreground hover:bg-brand/90"
              onClick={() => set('accepted')}
            >
              {m.card_accept()}
            </Button>
            <Button size="sm" variant="outline" onClick={() => set('declined')}>
              {m.card_decline()}
            </Button>
            <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground">
              {m.card_open()}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

const ROWS: { name: () => string; cells: ('w' | 'r' | 'f' | 'n')[] }[] = [
  { name: m.demo_p0, cells: ['w', 'w', 'w', 'w', 'f', 'r', 'w'] },
  { name: m.demo_p2, cells: ['w', 'r', 'w', 'w', 'f', 'w', 'w'] },
  { name: m.demo_p3, cells: ['w', 'w', 'r', 'w', 'f', 'w', 'w'] },
  { name: m.demo_p4, cells: ['w', 'w', 'w', 'r', 'f', 'w', 'n'] },
  { name: m.demo_p5, cells: ['r', 'w', 'w', 'w', 'f', 'w', 'w'] },
]

/** A crop of the admin board with the date context menu open on Fri Dec 18. */
export function AdminBoardFragment() {
  const days = ['14', '15', '16', '17', '18', '19', '20']
  const wd = [m.wd_1, m.wd_2, m.wd_3, m.wd_4, m.wd_5, m.wd_6, m.wd_7]
  const onDuty = [4, 4, 4, 4, 0, 4, 4]
  return (
    <div data-ui className="relative overflow-hidden rounded-xl border bg-card text-[13px]">
      <div className="flex items-center gap-2 border-b px-4 py-2.5">
        <span className="font-medium">{m.adm_schedule_title()}</span>
        <span className="text-muted-foreground">· {m.admin_range()}</span>
        <span className="ml-auto flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs">
          <span className="grid size-4 place-items-center rounded bg-rest text-[10px] font-semibold text-rest-ink">
            {m.status_short_rest()}
          </span>
          {m.status_rest()}
        </span>
      </div>
      <table className="w-full border-separate border-spacing-0">
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th className="w-20 px-4 py-2 text-left font-normal" />
            {days.map((d, i) => (
              <th
                key={d}
                className={cn('px-0.5 py-2 text-center font-normal', i === 4 && 'text-foreground')}
              >
                <div>{wd[i]!()}</div>
                <div
                  className={cn(
                    'tnum',
                    i === 4 && 'mx-auto w-fit rounded bg-foreground px-1 text-background',
                  )}
                >
                  12/{d}
                </div>
              </th>
            ))}
          </tr>
          <tr className="bg-muted/60 text-[11px] text-muted-foreground">
            <th className="px-4 py-1 text-left font-medium text-foreground">{m.demo_dept()}</th>
            {onDuty.map((n, i) => (
              <th key={i} className="tnum py-1 text-center font-normal">
                <span className="inline-flex items-center gap-0.5">
                  <Users className="size-3" />
                  {n}/2
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.name()}>
              <th className="border-t px-4 py-1 text-left font-normal">{r.name()}</th>
              {r.cells.map((c, i) => (
                <td key={i} className="border-t p-0.5">
                  <span
                    className={cn(
                      'grid h-7 place-items-center rounded text-[11px] font-semibold',
                      c === 'w' && 'bg-work text-work-ink',
                      c === 'r' && 'bg-rest text-rest-ink',
                      c === 'f' && 'bg-free text-free-ink',
                      c === 'n' && 'border border-dashed',
                    )}
                  >
                    {c === 'w'
                      ? m.status_short_work()
                      : c === 'r'
                        ? m.status_short_rest()
                        : c === 'f'
                          ? m.status_short_free()
                          : ''}
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {/* the open context menu */}
      <div className="absolute top-[176px] left-[52%] w-52 rounded-lg border bg-popover p-1 text-[13px] shadow-lg">
        <div className="px-2 py-1.5 text-xs text-muted-foreground">{m.admin_menu_label()}</div>
        <div className="-mx-1 my-1 h-px bg-border" />
        <div className="flex items-center gap-2 rounded-md bg-accent px-2 py-1.5">
          <Gift className="size-4 text-free-ink" /> {m.admin_menu_free()}
        </div>
      </div>
    </div>
  )
}

/** Inline "picture words" for the features statement. */
export function Chip({ kind }: { kind: 'owed' | 'ot' | 'free' | 'bot' }) {
  const map = {
    owed: { icon: CalendarClock, text: m.features_chip_owed(), cls: 'bg-rest text-rest-ink' },
    ot: { icon: Clock, text: m.features_chip_ot(), cls: 'bg-muted text-foreground' },
    free: { icon: Gift, text: m.features_chip_free(), cls: 'bg-free text-free-ink' },
    bot: { icon: Bot, text: m.features_chip_bot(), cls: 'bg-brand/12 text-brand' },
  }[kind]
  return (
    <span
      data-ui
      className={cn(
        'mx-[0.12em] inline-flex h-[1.05em] translate-y-[0.1em] items-center gap-[0.18em] rounded-[0.22em] px-[0.3em] align-baseline text-[0.62em] font-medium',
        map.cls,
      )}
    >
      <map.icon className="size-[0.95em]" />
      {map.text}
    </span>
  )
}

/** Render the bot's **bold** markdown subset. */
function rich(text: string) {
  return text.split('**').map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))
}
