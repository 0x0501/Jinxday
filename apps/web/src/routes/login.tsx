import { Link, createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { getSessionInfo, reportLoginIssueFn } from '#/fns/me'
import { devEmployeesFn } from '#/fns/admin'
import { authClient, postAuth } from '#/lib/auth-client'
import { getFeishuAuthCode, isInFeishu } from '#/lib/feishu-h5'
import { Logo } from '#/components/logo'
import { PrefsButtons } from '#/components/prefs'
import { m } from '#/paraglide/messages'

export const Route = createFileRoute('/login')({
  beforeLoad: async () => {
    const s = await getSessionInfo()
    if (s.employee) throw redirect({ to: '/app' })
    return { session: s }
  },
  loader: ({ context }) => context.session,
  component: LoginPage,
})

const noopSubscribe = () => () => {}

function LoginPage() {
  const session = Route.useLoaderData()
  const router = useRouter()
  const [state, setState] = useState<'idle' | 'working' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  // read on the client only: the server can't know, and a mismatch would break hydration
  const inFeishu = useSyncExternalStore(noopSubscribe, isInFeishu, () => false)
  const [silentTried, setSilentTried] = useState(false)
  const autoLogin = inFeishu && Boolean(session.feishuAppId) && !silentTried

  const finish = async () => {
    await router.invalidate()
    await router.navigate({ to: '/app' })
  }
  const fail = (stage: string, e: unknown) => {
    const message = e instanceof Error ? e.message : String(e)
    const url = /^REDIRECT_NOT_ALLOWED:(.+)$/.exec(message)?.[1]
    setError(url ? m.login_redirect_not_allowed({ url }) : message || m.login_failed())
    setState('error')
    void reportLoginIssueFn({
      data: { stage, message, ua: navigator.userAgent.slice(0, 300) },
    }).catch(() => {})
  }

  // Inside the Feishu client: silent login via tt.requestAccess → our /feishu/h5-sign-in endpoint.
  const silentLogin = async (appId: string) => {
    await postAuth('/feishu/h5-sign-in', { code: await getFeishuAuthCode(appId) })
    await finish()
  }
  const autoSilent = useEffectEvent((appId: string) => {
    silentLogin(appId)
      .catch((e) => fail('silent', e))
      .finally(() => setSilentTried(true))
  })
  useEffect(() => {
    if (autoLogin && session.feishuAppId) autoSilent(session.feishuAppId)
  }, [autoLogin, session.feishuAppId])

  // OAuth redirect. Also the fallback inside Feishu when the JSAPI route fails.
  const redirectLogin = async () => {
    const res = await authClient.signIn.social({ provider: 'feishu', callbackURL: '/app' })
    if (res.error) throw new Error(res.error.message ?? m.login_failed())
    // the client navigates away on success; if we are still here, the webview blocked it
    await new Promise((r) => setTimeout(r, 6000))
    throw new Error(m.login_stuck())
  }
  // The button shows once silent login is done (or never applies), so it goes straight to OAuth.
  const onSignIn = async () => {
    setState('working')
    setError(null)
    try {
      await redirectLogin()
    } catch (e) {
      fail(inFeishu ? 'redirect-in-feishu' : 'redirect', e)
    }
  }

  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] bg-background">
      <header className="flex h-16 items-center px-6">
        <Link to="/" aria-label="Jinx Day">
          <Logo />
        </Link>
        <div className="ml-auto">
          <PrefsButtons />
        </div>
      </header>
      <main className="grid place-items-center px-6 pb-24">
        <div className="w-full max-w-[360px]">
          <h1 className="text-2xl font-semibold tracking-[-0.02em]">{m.login_title()}</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{m.login_sub()}</p>

          <div className="mt-8 space-y-3">
            {autoLogin && state !== 'error' ? (
              <div className="flex h-10 items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> {m.login_working()}
              </div>
            ) : (
              <Button
                size="lg"
                className="h-10 w-full"
                onClick={onSignIn}
                disabled={state === 'working' || !session.feishuAppId}
              >
                {state === 'working' && <Loader2 className="size-4 animate-spin" />}
                {m.sign_in_feishu()}
              </Button>
            )}
            {!session.feishuAppId && (
              <p className="text-[13px] text-muted-foreground">{m.login_unconfigured()}</p>
            )}
            {error && (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            )}
          </div>

          {session.devLogin && <DevLogin onDone={finish} />}
        </div>
      </main>
    </div>
  )
}

function DevLogin({ onDone }: { onDone: () => Promise<void> }) {
  const { data } = useQuery({ queryKey: ['dev-employees'], queryFn: () => devEmployeesFn() })
  const [busy, setBusy] = useState<string | null>(null)
  return (
    <div className="mt-10 rounded-xl bg-muted/60 p-3">
      <p className="mb-2 px-1 text-[13px] text-muted-foreground">{m.login_dev()}</p>
      <div className="grid grid-cols-2 gap-1.5">
        {data?.map((e) => (
          <Button
            key={e.id}
            variant="ghost"
            size="sm"
            className="justify-start bg-background hover:bg-background/70"
            disabled={busy !== null}
            onClick={async () => {
              setBusy(e.id)
              await postAuth('/dev/sign-in', { employeeId: e.id })
              await onDone()
            }}
          >
            {busy === e.id && <Loader2 className="size-3 animate-spin" />}
            <span className="truncate">{e.name}</span>
            {e.role === 'admin' && (
              <span className="ml-auto text-[11px] text-muted-foreground">{m.role_admin()}</span>
            )}
          </Button>
        ))}
      </div>
    </div>
  )
}
