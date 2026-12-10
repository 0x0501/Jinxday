import type { FeishuConfig } from './config'

export class FeishuApiError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly path: string,
    readonly logId?: string,
  ) {
    super(`[feishu ${path}] ${code}: ${message}${logId ? ` (log_id ${logId})` : ''}`)
  }
}

interface TokenCache {
  token: string
  expiresAt: number
}

/**
 * Minimal Feishu Open API client: tenant_access_token caching + JSON requests.
 * We call REST endpoints directly so request/response shapes match the official docs 1:1.
 */
export class FeishuHttp {
  private tenantToken?: TokenCache
  private inflight?: Promise<string>

  constructor(readonly cfg: FeishuConfig) {}

  async tenantAccessToken(): Promise<string> {
    if (this.tenantToken && this.tenantToken.expiresAt > Date.now() + 60_000)
      return this.tenantToken.token
    this.inflight ??= (async () => {
      try {
        const res = await fetch(
          `${this.cfg.baseUrl}/open-apis/auth/v3/tenant_access_token/internal`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify({ app_id: this.cfg.appId, app_secret: this.cfg.appSecret }),
          },
        )
        const json = (await res.json()) as {
          code: number
          msg: string
          tenant_access_token: string
          expire: number
        }
        if (json.code !== 0) throw new FeishuApiError(json.msg, json.code, 'tenant_access_token')
        this.tenantToken = {
          token: json.tenant_access_token,
          expiresAt: Date.now() + json.expire * 1000,
        }
        return json.tenant_access_token
      } finally {
        this.inflight = undefined
      }
    })()
    return this.inflight
  }

  async request<T = unknown>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    opts: {
      query?: Record<string, string | number | boolean | undefined>
      body?: unknown
      userToken?: string
    } = {},
  ): Promise<{ data: T; msg: string }> {
    const url = new URL(`${this.cfg.baseUrl}${path}`)
    for (const [k, v] of Object.entries(opts.query ?? {}))
      if (v !== undefined) url.searchParams.set(k, String(v))
    const token = opts.userToken ?? (await this.tenantAccessToken())
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
    })
    const logId = res.headers.get('x-tt-logid') ?? undefined
    const text = await res.text()
    let json: { code: number; msg: string; data?: T }
    try {
      json = JSON.parse(text)
    } catch {
      throw new FeishuApiError(
        `non-JSON response (${res.status}): ${text.slice(0, 200)}`,
        res.status,
        path,
        logId,
      )
    }
    if (json.code !== 0) throw new FeishuApiError(json.msg, json.code, path, logId)
    return { data: json.data as T, msg: json.msg }
  }

  /** Iterate a paginated GET endpoint (`items` + `page_token` + `has_more`). */
  async *paginate<T>(
    path: string,
    query: Record<string, string | number | boolean | undefined>,
    itemsKey = 'items',
  ) {
    let pageToken: string | undefined
    do {
      const { data } = await this.request<
        Record<string, unknown> & { page_token?: string; has_more?: boolean }
      >('GET', path, { query: { ...query, page_token: pageToken } })
      for (const item of (data?.[itemsKey] as T[] | undefined) ?? []) yield item
      pageToken = data?.has_more ? data.page_token : undefined
    } while (pageToken)
  }
}
