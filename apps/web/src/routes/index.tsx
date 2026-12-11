import { createFileRoute, Link } from '@tanstack/react-router'
import { ArrowRight, Plus } from 'lucide-react'
import { useEffect } from 'react'
import { DemoBoard } from '#/components/landing/demo-board'
import { AdminBoardFragment, Chip, SwapCardFragment } from '#/components/landing/fragments'
import { Logo, LogoMark } from '#/components/logo'
import { PrefsButtons } from '#/components/prefs'
import { Button } from '#/components/ui/button'
import { getSessionInfo } from '#/fns/me'
import { m } from '#/paraglide/messages'

export const Route = createFileRoute('/')({
  loader: async () => {
    const s = await getSessionInfo()
    if (!s.employee) return { app: null }
    return {
      app:
        s.employee.role === 'admin' && s.policy?.kind !== 'flex_rest'
          ? ('/admin' as const)
          : ('/me' as const),
    }
  },
  component: Landing,
})

/** Section parts rise in as they enter; content stays visible when scripts don't run. */
function useEntrances() {
  useEffect(() => {
    const els = [...document.querySelectorAll<HTMLElement>('[data-enter]')]
    const below = els.filter((el) => el.getBoundingClientRect().top > window.innerHeight * 0.92)
    for (const el of below) el.dataset.enter = 'hidden'
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue
          const el = e.target as HTMLElement
          const siblings = [...(el.parentElement?.querySelectorAll(':scope > [data-enter]') ?? [])]
          el.style.transitionDelay = `${Math.max(0, siblings.indexOf(el)) * 70}ms`
          el.dataset.enter = 'shown'
          io.unobserve(el)
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    )
    for (const el of below) io.observe(el)
    return () => io.disconnect()
  }, [])
}

function Landing() {
  const { app } = Route.useLoaderData()
  useEntrances()
  const primary = app ? (
    <Button asChild size="lg" className="h-11 rounded-full px-6 text-[15px]">
      <Link to={app}>
        {m.open_app()} <ArrowRight />
      </Link>
    </Button>
  ) : (
    <Button asChild size="lg" className="h-11 rounded-full px-6 text-[15px]">
      <Link to="/login">
        {m.sign_in_feishu()} <ArrowRight />
      </Link>
    </Button>
  )

  return (
    <div className="min-h-dvh bg-background">
      <header className="sticky top-0 z-30 bg-background/95 supports-[backdrop-filter]:bg-background">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center gap-8 px-6">
          <Link to="/" aria-label="Jinx Day">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-6 text-sm text-muted-foreground md:flex">
            <a href="#how" className="transition-colors hover:text-foreground">
              {m.nav_how()}
            </a>
            <a href="#admin" className="transition-colors hover:text-foreground">
              {m.nav_admin()}
            </a>
            <a href="#faq" className="transition-colors hover:text-foreground">
              {m.nav_faq()}
            </a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <PrefsButtons />
            <Button
              asChild
              size="sm"
              variant={app ? 'default' : 'outline'}
              className="h-8 rounded-full px-4"
            >
              <Link to={app ?? '/login'}>{app ? m.open_app() : m.sign_in()}</Link>
            </Button>
          </div>
        </div>
      </header>

      <main>
        {/* Hero: the product, working */}
        <section className="mx-auto grid max-w-[1200px] grid-cols-[minmax(0,1fr)] gap-12 px-6 pt-16 pb-28 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:items-center lg:gap-16 lg:pt-24 lg:pb-40">
          <div>
            <h1 className="text-[clamp(44px,4.9vw,72px)] leading-[1] font-semibold tracking-[-0.045em] [&_span]:whitespace-nowrap">
              <span className="reveal-line">
                <span>{m.hero_l1()}</span>
              </span>
              <span className="reveal-line">
                <span>{m.hero_l2()}</span>
              </span>
            </h1>
            <p className="reveal-after mt-8 max-w-[34rem] text-lg leading-relaxed text-foreground">
              {m.hero_sub()}
            </p>
            <div className="reveal-after mt-10 flex flex-wrap items-center gap-3">
              {primary}
              <Button
                asChild
                size="lg"
                variant="ghost"
                className="h-11 rounded-full px-5 text-[15px]"
              >
                <a href="#how">{m.hero_secondary()}</a>
              </Button>
            </div>
          </div>
          <div className="reveal-after">
            <DemoBoard />
          </div>
        </section>

        {/* Showcase: the bot card */}
        <section className="bg-surface">
          <div className="mx-auto grid max-w-[1200px] grid-cols-[minmax(0,1fr)] gap-12 px-6 py-28 lg:grid-cols-2 lg:items-center lg:py-40">
            <div>
              <h2 className="max-w-[16ch] text-[clamp(32px,4vw,52px)] leading-[1.04] font-semibold tracking-[-0.035em]">
                {m.swap_h2()}
              </h2>
              <p data-enter className="mt-6 max-w-[34rem] text-lg leading-relaxed text-foreground">
                {m.swap_sub()}
              </p>
              <p data-enter className="mt-6 text-sm text-muted-foreground">
                {m.card_hint()}
              </p>
            </div>
            <div data-enter className="flex justify-center lg:justify-end">
              <div className="w-full max-w-[460px] rounded-2xl bg-muted p-5 sm:p-8">
                <SwapCardFragment />
              </div>
            </div>
          </div>
        </section>

        {/* How it works: call and response */}
        <section id="how" className="mx-auto max-w-[1200px] scroll-mt-16 px-6 py-28 lg:py-40">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
            <h2 className="text-[clamp(32px,4vw,52px)] leading-[1.04] font-semibold tracking-[-0.035em]">
              {m.how_h2()}
            </h2>
            <p data-enter className="self-end text-lg text-foreground">
              {m.how_sub()}
            </p>
          </div>
          <ol className="mt-16 space-y-4">
            <HowRow title={m.how_1()}>
              <Exchange call={m.how_1_call()} response={m.how_1_resp()} tone="warn" />
            </HowRow>
            <HowRow title={m.how_2()}>
              <Exchange call={m.how_2_call()} response={m.how_2_resp()} tone="ok" />
            </HowRow>
            <HowRow title={m.how_3()}>
              <div data-ui className="overflow-hidden rounded-xl border bg-card text-[13px]">
                <div className="border-b bg-muted/50 px-4 py-2.5">
                  <code className="text-xs text-muted-foreground">{m.how_3_call()}</code>
                </div>
                <table className="w-full">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th className="px-4 py-2 font-normal">{m.how_col_person()}</th>
                      <th className="px-4 py-2 font-normal">{m.how_col_shift()}</th>
                      <th className="px-4 py-2 font-normal">{m.how_col_reminder()}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <ShiftRow who={m.demo_you()} rest />
                    <ShiftRow who={m.demo_p3()} />
                  </tbody>
                </table>
              </div>
            </HowRow>
          </ol>
        </section>

        {/* Admin board */}
        <section id="admin" className="scroll-mt-16 bg-surface">
          <div className="mx-auto grid max-w-[1200px] grid-cols-[minmax(0,1fr)] gap-12 px-6 py-28 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-center lg:gap-16 lg:py-40">
            <div data-enter className="order-2 lg:order-1">
              <AdminBoardFragment />
            </div>
            <div className="order-1 lg:order-2">
              <h2 className="max-w-[14ch] text-[clamp(32px,4vw,52px)] leading-[1.04] font-semibold tracking-[-0.035em]">
                {m.admin_h2()}
              </h2>
              <p data-enter className="mt-6 text-lg leading-relaxed text-foreground">
                {m.admin_sub()}
              </p>
            </div>
          </div>
        </section>

        {/* Features as one statement */}
        <section className="mx-auto max-w-[1200px] px-6 py-28 lg:py-40">
          <h2 className="text-[clamp(32px,4vw,52px)] leading-[1.04] font-semibold tracking-[-0.035em]">
            {m.features_heading()}
          </h2>
          <div
            data-enter
            className="mt-10 max-w-[1000px] space-y-3 text-[clamp(20px,2.6vw,32px)] leading-[1.32] font-medium tracking-[-0.02em]"
          >
            <p>
              {m.features_p1()}
              <Chip kind="owed" /> {m.features_p1b()} {m.features_p2()}
              <Chip kind="ot" /> {m.features_p2b()}
            </p>
            <p className="text-foreground/55">
              {m.features_p3()}
              <Chip kind="free" /> {m.features_p3b()} {m.features_p4()}
              <Chip kind="bot" /> {m.features_p4b()}
            </p>
          </div>
          <p data-enter className="mt-10 max-w-[40rem] text-base text-muted-foreground">
            {m.features_note()}
          </p>
        </section>

        {/* FAQ */}
        <section
          id="faq"
          className="mx-auto grid max-w-[1200px] grid-cols-[minmax(0,1fr)] scroll-mt-16 gap-12 px-6 pb-28 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16 lg:pb-40"
        >
          <div>
            <h2 className="text-[clamp(32px,4vw,52px)] leading-[1.04] font-semibold tracking-[-0.035em]">
              {m.faq_h2()}
            </h2>
            <p data-enter className="mt-6 max-w-[28rem] text-lg text-foreground">
              {m.faq_sub()}
            </p>
          </div>
          <div className="space-y-2">
            {(
              [
                [m.faq_q1, m.faq_a1],
                [m.faq_q2, m.faq_a2],
                [m.faq_q3, m.faq_a3],
                [m.faq_q4, m.faq_a4],
                [m.faq_q5, m.faq_a5],
                [m.faq_q6, m.faq_a6],
                [m.faq_q7, m.faq_a7],
              ] as const
            ).map(([q, a], i) => (
              <details
                key={i}
                name="faq"
                open={i === 0}
                data-enter
                className="group rounded-xl bg-muted/70 transition-colors open:bg-muted"
              >
                <summary className="flex cursor-pointer list-none items-center gap-4 px-5 py-4 text-[17px] font-medium [&::-webkit-details-marker]:hidden">
                  {q()}
                  <Plus className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform duration-300 group-open:rotate-45" />
                </summary>
                <p className="max-w-[60ch] px-5 pb-5 text-base leading-relaxed text-foreground">
                  {a()}
                </p>
              </details>
            ))}
          </div>
        </section>

        {/* CTA: the first step, already open */}
        <section className="bg-brand text-brand-foreground">
          <div className="mx-auto grid max-w-[1200px] grid-cols-[minmax(0,1fr)] gap-12 px-6 py-24 lg:grid-cols-2 lg:items-center lg:py-32">
            <div>
              <h2 className="text-[clamp(36px,5vw,64px)] leading-[1] font-semibold tracking-[-0.04em]">
                {m.cta_h2()}
              </h2>
              <p
                data-enter
                className="mt-6 max-w-[30rem] text-lg leading-relaxed text-brand-foreground/85"
              >
                {m.cta_sub()}
              </p>
            </div>
            <div
              data-enter
              data-ui
              className="justify-self-center rounded-xl bg-card p-6 text-card-foreground shadow-2xl shadow-black/20 lg:justify-self-end"
            >
              <div className="w-[min(380px,78vw)]">
                <div className="flex items-center gap-2.5">
                  <LogoMark className="size-7" />
                  <div className="text-base font-semibold">{m.cta_dialog_title()}</div>
                </div>
                <dl className="mt-5 space-y-3 text-sm">
                  <div className="flex items-center justify-between gap-4 rounded-lg bg-muted px-3 py-2.5">
                    <dt className="text-muted-foreground">{m.cta_region()}</dt>
                    <dd className="font-medium">{m.cta_region_feishu()}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 rounded-lg bg-muted px-3 py-2.5">
                    <dt className="text-muted-foreground">{m.cta_app_id()}</dt>
                    <dd className="tnum font-medium">cli_a7f3…</dd>
                  </div>
                </dl>
                <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">
                  {m.cta_after()}
                </p>
                <Button asChild className="mt-5 h-10 w-full rounded-full">
                  <Link to={app ?? '/login'}>
                    {app ? m.open_app() : m.sign_in_feishu()} <ArrowRight />
                  </Link>
                </Button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-6 gap-y-2 px-6 py-8 text-sm text-muted-foreground">
        <Logo className="text-foreground" mark="size-5" />
        <span>{m.footer_about()}</span>
        <span className="ml-auto">{m.footer_rights()}</span>
      </footer>
    </div>
  )
}

function HowRow({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <li
      data-enter
      className="grid grid-cols-[minmax(0,1fr)] gap-6 rounded-2xl bg-surface p-6 sm:p-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:gap-16"
    >
      <h3 className="text-2xl font-semibold tracking-[-0.02em]">{title}</h3>
      {children}
    </li>
  )
}

function Exchange({
  call,
  response,
  tone,
}: {
  call: string
  response: string
  tone: 'ok' | 'warn'
}) {
  return (
    <div data-ui className="space-y-2 text-[14px]">
      <div className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-primary-foreground">
        {call}
      </div>
      <div className="flex w-fit max-w-[90%] items-start gap-2.5 rounded-2xl rounded-bl-md border bg-card px-4 py-2.5">
        <span
          className={
            tone === 'ok'
              ? 'mt-1.5 size-2 shrink-0 rounded-full bg-rest-ink'
              : 'mt-1.5 size-2 shrink-0 rounded-full bg-warn'
          }
        />
        {response}
      </div>
    </div>
  )
}

function ShiftRow({ who, rest }: { who: string; rest?: boolean }) {
  return (
    <tr className="border-t">
      <td className="px-4 py-2.5 font-medium">{who}</td>
      <td className="px-4 py-2.5">
        <span
          className={
            rest
              ? 'rounded bg-rest px-1.5 py-0.5 text-rest-ink'
              : 'rounded bg-work px-1.5 py-0.5 text-work-ink'
          }
        >
          {rest ? m.how_shift_rest() : m.how_shift_day()}
        </span>
      </td>
      <td className="px-4 py-2.5 text-muted-foreground">{rest ? m.how_off() : m.how_on()}</td>
    </tr>
  )
}
