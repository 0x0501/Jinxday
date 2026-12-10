/** Feishu/Lark client webview helpers (H5 web app, 免登). */
const JSSDK = 'https://lf-scm-cn.feishucdn.com/lark/op/h5-js-sdk-1.5.48.js'

type TT = {
  requestAccess?: (o: {
    appID: string
    scopeList: string[]
    state?: string
    success: (r: { code: string }) => void
    fail: (e: { errno?: number; errString?: string; errMsg?: string }) => void
  }) => void
  requestAuthCode: (o: {
    appId: string
    success: (r: { code: string }) => void
    fail: (e: { errno?: number; errString?: string; errMsg?: string }) => void
  }) => void
}
declare global {
  interface Window {
    h5sdk?: { ready: (cb: () => void) => void; error: (cb: (e: unknown) => void) => void }
    tt?: TT
  }
}

export function isInFeishu() {
  if (typeof navigator === 'undefined') return false
  return /Lark|Feishu/i.test(navigator.userAgent)
}

function loadSdk(): Promise<void> {
  if (window.h5sdk) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = JSSDK
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('Failed to load the Feishu JSSDK'))
    document.head.appendChild(s)
  })
}

/** Reject if a Feishu JSAPI step never calls back (the webview sometimes just stays silent). */
function within<T>(
  ms: number,
  step: string,
  run: (ok: (v: T) => void, no: (e: Error) => void) => void,
) {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Feishu ${step} timed out`)), ms)
    run(
      (v) => {
        clearTimeout(t)
        resolve(v)
      },
      (e) => {
        clearTimeout(t)
        reject(e)
      },
    )
  })
}

const failText = (e: { errno?: number; errString?: string; errMsg?: string }, what: string) =>
  new Error(
    `${what}: ${e.errString ?? e.errMsg ?? 'failed'}${e.errno ? ` (errno ${e.errno})` : ''}`,
  )

/** Get a pre-authorization code for silent login inside the Feishu client. */
export async function getFeishuAuthCode(appId: string): Promise<string> {
  await loadSdk()
  await within<void>(8000, 'JSSDK ready', (ok, no) => {
    window.h5sdk!.error((e) => no(new Error(`Feishu JSSDK error: ${JSON.stringify(e)}`)))
    window.h5sdk!.ready(() => ok())
  })
  const tt = window.tt
  if (!tt) throw new Error('Feishu JSAPI (tt) is not available in this view')
  const viaAuthCode = () =>
    within<string>(10_000, 'requestAuthCode', (ok, no) =>
      tt.requestAuthCode({
        appId,
        success: (r) => ok(r.code),
        fail: (e) => no(failText(e, 'requestAuthCode')),
      }),
    )
  if (!tt.requestAccess) return viaAuthCode()
  return within<string>(15_000, 'requestAccess', (ok, no) =>
    tt.requestAccess!({
      appID: appId,
      scopeList: ['contact:user.employee_id:readonly'],
      success: (r) => ok(r.code),
      // 103: this client predates requestAccess → fall back to the older API
      fail: (e) =>
        e.errno === 103
          ? viaAuthCode().then(ok, no)
          : no(
              // 20029: the page URL isn't a registered redirect URL (安全设置 → 重定向 URL)
              /20029|redirect uri/i.test(e.errString ?? '')
                ? new Error(`REDIRECT_NOT_ALLOWED:${location.origin}${location.pathname}`)
                : failText(e, 'requestAccess'),
            ),
    }),
  )
}
