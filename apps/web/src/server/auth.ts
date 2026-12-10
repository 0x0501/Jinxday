import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthEndpoint } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import { genericOAuth } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import type { BetterAuthPlugin } from 'better-auth'
import { db, employees, schema } from '@jinx/db'
import { exchangeCode, getUserInfo, LOGIN_SCOPES, type FeishuUserInfo } from '@jinx/feishu'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { env } from './env'
import { linkEmployeeToUser } from './services/directory'

const FEISHU = 'feishu'

/**
 * better-auth requires an email, but identity is the Feishu open_id. A Feishu user can type any
 * personal email into their profile, so a real address must never decide whose account this is:
 * use a unique placeholder derived from open_id (the app never sends email).
 */
function emailFor(info: FeishuUserInfo) {
  return `${info.open_id}@feishu.invalid`
}

/** Upsert user + feishu account rows, link the employee, and return the better-auth user. */
async function upsertFeishuUser(
  ctx: { context: any },
  info: FeishuUserInfo,
  token: { access_token: string; refresh_token?: string; expires_in: number },
) {
  const adapter = ctx.context.internalAdapter
  const [existing] = await db
    .select({ userId: schema.account.userId })
    .from(schema.account)
    .where(and(eq(schema.account.providerId, FEISHU), eq(schema.account.accountId, info.open_id)))
  let user = existing ? await adapter.findUserById(existing.userId) : null
  if (!user) {
    user = await adapter.createUser({
      name: info.name,
      email: emailFor(info),
      emailVerified: true,
      image: info.avatar_url,
    })
    await adapter.linkAccount({
      userId: user.id,
      providerId: FEISHU,
      accountId: info.open_id,
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      accessTokenExpiresAt: new Date(Date.now() + token.expires_in * 1000),
      scope: LOGIN_SCOPES.join(' '),
    })
  }
  await linkEmployeeToUser(user.id, info)
  return user
}

/**
 * In-Feishu (H5 web app) login: the page calls `tt.requestAccess` to get a code, then POSTs it here.
 * We exchange it, upsert the user, and mint a better-auth session cookie — no redirect needed.
 */
const feishuH5Plugin = () =>
  ({
    id: 'feishu-h5',
    endpoints: {
      feishuH5SignIn: createAuthEndpoint(
        '/feishu/h5-sign-in',
        { method: 'POST', body: z.object({ code: z.string().min(1) }) },
        async (ctx) => {
          const token = await exchangeCode(env.feishu, ctx.body.code).catch((e: Error) => {
            throw new APIError('UNAUTHORIZED', { message: e.message })
          })
          const info = await getUserInfo(env.feishu, token.access_token)
          const user = await upsertFeishuUser(ctx, info, token)
          const session = await ctx.context.internalAdapter.createSession(user.id)
          await setSessionCookie(ctx, { session, user })
          return ctx.json({ ok: true, userId: user.id })
        },
      ),
      devSignIn: createAuthEndpoint(
        '/dev/sign-in',
        { method: 'POST', body: z.object({ employeeId: z.string().uuid() }) },
        async (ctx) => {
          if (!env.devLogin) throw new APIError('NOT_FOUND')
          const [emp] = await db
            .select()
            .from(employees)
            .where(eq(employees.id, ctx.body.employeeId))
          if (!emp) throw new APIError('NOT_FOUND', { message: 'employee not found' })
          const info: FeishuUserInfo = {
            name: emp.name,
            open_id: emp.feishuOpenId ?? `dev_${emp.feishuUserId}`,
            user_id: emp.feishuUserId,
            avatar_url: emp.avatarUrl ?? undefined,
          }
          const user = await upsertFeishuUser(ctx, info, { access_token: 'dev', expires_in: 3600 })
          const session = await ctx.context.internalAdapter.createSession(user.id)
          await setSessionCookie(ctx, { session, user })
          return ctx.json({ ok: true })
        },
      ),
    },
  }) satisfies BetterAuthPlugin

export const auth = betterAuth({
  baseURL: env.appUrl,
  secret: env.authSecret,
  trustedOrigins: [env.appUrl, 'http://localhost:3000'],
  database: drizzleAdapter(db, { provider: 'pg', schema }),
  // accounts are keyed by Feishu open_id only; never merge users because their emails match
  account: { accountLinking: { enabled: false } },
  session: { expiresIn: 60 * 60 * 24 * 30, cookieCache: { enabled: true, maxAge: 300 } },
  advanced: {
    // Feishu's in-app webview loads the page cross-site in some contexts; SameSite=None needs HTTPS (tunnel).
    defaultCookieAttributes: env.appUrl.startsWith('https://')
      ? { sameSite: 'none', secure: true }
      : undefined,
  },
  plugins: [
    genericOAuth({
      config: [
        {
          providerId: FEISHU,
          clientId: env.feishu.appId || 'unset',
          clientSecret: env.feishu.appSecret || 'unset',
          authorizationUrl: `${env.feishu.accountsUrl}/open-apis/authen/v1/authorize`,
          scopes: LOGIN_SCOPES,
          pkce: false,
          getToken: async ({ code, redirectURI }) => {
            const t = await exchangeCode(env.feishu, code, redirectURI)
            return {
              accessToken: t.access_token,
              refreshToken: t.refresh_token,
              accessTokenExpiresAt: new Date(Date.now() + t.expires_in * 1000),
              scopes: t.scope?.split(' ') ?? [],
              raw: t as unknown as Record<string, unknown>,
            }
          },
          getUserInfo: async (tokens) => {
            const info = await getUserInfo(env.feishu, tokens.accessToken!)
            // stash for the after-hook that links the employee row
            pendingInfo.set(info.open_id, info)
            return {
              id: info.open_id,
              name: info.name,
              email: emailFor(info),
              emailVerified: true,
              image: info.avatar_url,
            }
          },
        },
      ],
    }),
    feishuH5Plugin(),
    tanstackStartCookies(),
  ],
  databaseHooks: {
    session: {
      create: {
        // genericOAuth path: link the employee using the user_info captured in getUserInfo.
        after: async (session) => {
          const accounts = await db
            .select({ accountId: schema.account.accountId })
            .from(schema.account)
            .where(
              and(eq(schema.account.userId, session.userId), eq(schema.account.providerId, FEISHU)),
            )
          for (const a of accounts) {
            const info = pendingInfo.get(a.accountId)
            if (info) {
              pendingInfo.delete(a.accountId)
              await linkEmployeeToUser(session.userId, info)
            }
          }
        },
      },
    },
  },
})

/** Short-lived handoff between genericOAuth getUserInfo and the account hooks (same process, same request). */
const pendingInfo = new Map<string, FeishuUserInfo>()
