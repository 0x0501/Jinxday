import { createAuthClient } from 'better-auth/react'

// better-auth ≥1.7: genericOAuth providers sign in via signIn.social({ provider }).
export const authClient = createAuthClient()

/** Endpoints from our custom server plugin (feishu-h5). */
export async function postAuth(path: '/feishu/h5-sign-in' | '/dev/sign-in', body: unknown) {
  const res = await fetch(`/api/auth${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { message?: string }
    throw new Error(j.message ?? `Sign-in failed (${res.status})`)
  }
}
