import { createMiddleware } from '@tanstack/react-start'

// Client-safe: server-only modules are imported lazily inside .server().
export const authed = createMiddleware({ type: 'function' }).server(async ({ next }) => {
  const { getViewer } = await import('./session')
  const viewer = await getViewer()
  if (!viewer?.employee) throw new Error('UNAUTHENTICATED')
  return next({
    context: {
      viewer: viewer as typeof viewer & { employee: NonNullable<typeof viewer.employee> },
    },
  })
})

export const adminOnly = createMiddleware({ type: 'function' })
  .middleware([authed])
  .server(async ({ next, context }) => {
    if (context.viewer.employee.role !== 'admin') throw new Error('FORBIDDEN')
    return next()
  })
