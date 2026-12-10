import { feishuConfigFromEnv } from '@jinx/feishu'

const DEV_SECRET = 'dev-insecure-secret-change-me-please-32chars'

/**
 * The session signing secret. The built-in fallback is public, so it is only allowed while the app
 * is reachable from this machine alone (not in production, not behind a public https URL).
 */
function authSecret() {
  const s = process.env.BETTER_AUTH_SECRET
  const exposed =
    process.env.NODE_ENV === 'production' || (process.env.APP_URL ?? '').startsWith('https://')
  if (s && s.length >= 32 && !/change-?me/i.test(s)) return s
  if (exposed)
    throw new Error(
      'BETTER_AUTH_SECRET must be set to a random value of at least 32 characters (openssl rand -base64 32)',
    )
  return s || DEV_SECRET
}

export const env = {
  /** Public base URL (cloudflared tunnel in dev). Used for OAuth redirects and card links. */
  appUrl: (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
  authSecret: authSecret(),
  timeZone: process.env.TZ_COMPANY ?? 'Asia/Shanghai',
  /** Dev-only: allow signing in as any seeded employee without Feishu. */
  devLogin: process.env.DEV_LOGIN === '1' && process.env.NODE_ENV !== 'production',
  /** Comma-separated Feishu user_ids that are always admins. */
  adminUserIds: (process.env.ADMIN_FEISHU_USER_IDS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  feishu: feishuConfigFromEnv(),
}

/**
 * Link for buttons in bot cards. A plain https URL opens in the system browser; an AppLink makes
 * the Feishu client open the page inside its own web-app container (signed in silently).
 */
export function appLink(path = '/me') {
  const url = `${env.appUrl}${path}`
  if (!env.feishu.appId) return url
  const host = process.env.FEISHU_DOMAIN === 'lark' ? 'applink.larksuite.com' : 'applink.feishu.cn'
  const q = new URLSearchParams({ appId: env.feishu.appId, lk_target_url: url })
  return `https://${host}/client/web_app/open?${q}`
}
