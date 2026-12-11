import {
  HeadContent,
  ScriptOnce,
  Link,
  Scripts,
  createRootRouteWithContext,
} from '@tanstack/react-router'
import { useEffect } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { LogoMark } from '#/components/logo'
import { Button } from '#/components/ui/button'
import { Toaster } from '#/components/ui/sonner'
import { TooltipProvider } from '#/components/ui/tooltip'
import { themeBootScript } from '#/lib/theme'
import { m } from '#/paraglide/messages'
import { getLocale } from '#/paraglide/runtime'
import appCss from '../styles.css?url'

interface RouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      { name: 'theme-color', media: '(prefers-color-scheme: light)', content: '#ffffff' },
      { name: 'theme-color', media: '(prefers-color-scheme: dark)', content: '#0a0a0a' },
      { title: `Jinx Day — ${m.tagline()}` },
      { name: 'description', content: m.hero_sub() },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
    ],
  }),
  shellComponent: RootDocument,
  notFoundComponent: NotFound,
})

/**
 * Inline so it works before the stylesheet arrives (slow networks, the dev server through a
 * tunnel). Paints the theme's background and shows a loading screen until styles.css applies.
 * styles.css then swaps it for a thin progress bar at the top, shown until the page is
 * interactive, so only one indicator is ever visible. Both fade in only after 300ms, so fast
 * loads never see them.
 */
const bootCss = `
html{background:#fff;color:#0a0a0a}
html.dark{background:#0a0a0a;color:#fafafa}
#boot{position:fixed;inset:0;z-index:2147483646;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;background:#fff;font:500 15px/1.4 system-ui,-apple-system,sans-serif;opacity:0;animation:jd-in .2s ease-out .3s forwards}
html.dark #boot{background:#0a0a0a}
#boot svg{width:48px;height:48px}
#boot .jd-track{position:relative;width:120px;height:3px;overflow:hidden;border-radius:3px;background:rgba(127,127,127,.2)}
#boot .jd-track::after,html:not([data-hydrated]) body::before{content:"";position:absolute;inset:0 auto 0 0;width:40%;border-radius:3px;background:#006bfb;animation:jd-slide 1.1s ease-in-out infinite}
html:not([data-hydrated]) body::before{display:none;position:fixed;top:0;height:2px;z-index:2147483647;opacity:0;animation:jd-in .2s ease-out .3s forwards,jd-slide 1.1s ease-in-out infinite}
html[data-hydrated] #boot{display:none}
@keyframes jd-in{to{opacity:1}}
@keyframes jd-slide{0%{transform:translateX(-100%)}100%{transform:translateX(350%)}}
@media (prefers-reduced-motion:reduce){#boot .jd-track::after,html:not([data-hydrated]) body::before{animation:jd-in .2s ease-out .3s forwards;width:100%;transform:none}}
`

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang={getLocale() === 'zh' ? 'zh-CN' : 'en'} suppressHydrationWarning>
      <head>
        {/* applies the saved theme before first paint, then removes itself */}
        <ScriptOnce>{themeBootScript}</ScriptOnce>
        <style dangerouslySetInnerHTML={{ __html: bootCss }} />
        <HeadContent />
      </head>
      <body>
        <div id="boot" aria-hidden>
          <LogoMark />
          <div className="jd-track" />
        </div>
        <TooltipProvider delayDuration={300}>{children}</TooltipProvider>
        <Toaster position="top-center" />
        <Hydrated />
        <Scripts />
      </body>
    </html>
  )
}

/** Marks <html data-hydrated> once React has taken over, so e2e tests know the page is interactive. */
function Hydrated() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = ''
  }, [])
  return null
}

function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <div className="flex max-w-sm flex-col items-center text-center">
        <LogoMark className="size-10" />
        <p className="mt-6 text-sm font-medium text-muted-foreground tabular-nums">404</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{m.not_found_title()}</h1>
        <p className="mt-2 text-muted-foreground">{m.not_found_sub()}</p>
        <Button asChild className="mt-6">
          <Link to="/">{m.not_found_home()}</Link>
        </Button>
      </div>
    </main>
  )
}
