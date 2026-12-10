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

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang={getLocale() === 'zh' ? 'zh-CN' : 'en'} suppressHydrationWarning>
      <head>
        {/* applies the saved theme before first paint, then removes itself */}
        <ScriptOnce>{themeBootScript}</ScriptOnce>
        <HeadContent />
      </head>
      <body>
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
