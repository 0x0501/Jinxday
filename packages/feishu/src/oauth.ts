import type { FeishuConfig } from './config'
import { FeishuApiError } from './http'

export interface FeishuUserInfo {
  name: string
  en_name?: string
  avatar_url?: string
  open_id: string
  union_id?: string
  /** Requires scope contact:user.employee_id:readonly. */
  user_id?: string
  email?: string
  enterprise_email?: string
  tenant_key?: string
}

export interface FeishuUserToken {
  access_token: string
  expires_in: number
  refresh_token?: string
  refresh_token_expires_in?: number
  scope?: string
}

/** Scopes requested at login. `contact:user.employee_id:readonly` gives us user_id (= attendance employee_id). */
export const LOGIN_SCOPES = ['contact:user.employee_id:readonly']

export function authorizeUrl(
  cfg: FeishuConfig,
  redirectUri: string,
  state: string,
  scopes = LOGIN_SCOPES,
) {
  const u = new URL(`${cfg.accountsUrl}/open-apis/authen/v1/authorize`)
  u.searchParams.set('client_id', cfg.appId)
  u.searchParams.set('redirect_uri', redirectUri)
  u.searchParams.set('state', state)
  u.searchParams.set('scope', scopes.join(' '))
  return u.toString()
}

/**
 * POST /authen/v2/oauth/token — exchange an authorization code (from browser OAuth redirect
 * or from `tt.requestAccess` inside the Feishu client) for a user_access_token.
 * `redirectUri` must be omitted for codes obtained via tt.requestAccess.
 */
export async function exchangeCode(
  cfg: FeishuConfig,
  code: string,
  redirectUri?: string,
): Promise<FeishuUserToken> {
  const res = await fetch(`${cfg.baseUrl}/open-apis/authen/v2/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      client_id: cfg.appId,
      client_secret: cfg.appSecret,
      code,
      ...(redirectUri ? { redirect_uri: redirectUri } : {}),
    }),
  })
  const json = (await res.json()) as FeishuUserToken & {
    code: number
    error?: string
    error_description?: string
  }
  if (json.code !== 0)
    throw new FeishuApiError(
      json.error_description ?? json.error ?? 'oauth error',
      json.code,
      'oauth/token',
    )
  return json
}

/** GET /authen/v1/user_info with a user_access_token. */
export async function getUserInfo(
  cfg: FeishuConfig,
  userAccessToken: string,
): Promise<FeishuUserInfo> {
  const res = await fetch(`${cfg.baseUrl}/open-apis/authen/v1/user_info`, {
    headers: { Authorization: `Bearer ${userAccessToken}` },
  })
  const json = (await res.json()) as { code: number; msg: string; data: FeishuUserInfo }
  if (json.code !== 0) throw new FeishuApiError(json.msg, json.code, 'authen/v1/user_info')
  return json.data
}
