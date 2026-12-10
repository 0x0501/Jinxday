import { createFileRoute, redirect } from '@tanstack/react-router'
import { getSessionInfo } from '#/fns/me'

/** Post-sign-in landing: admins without a flexible schedule go to the console, everyone else to their schedule. */
export const Route = createFileRoute('/app')({
  beforeLoad: async () => {
    const s = await getSessionInfo()
    if (!s.employee) throw redirect({ to: '/login' })
    throw redirect({
      to: s.employee.role === 'admin' && s.policy?.kind !== 'flex_rest' ? '/admin' : '/me',
    })
  },
})
