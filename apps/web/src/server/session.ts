import { getRequestHeaders } from '@tanstack/react-start/server'
import { db, departments, employees, policies } from '@jinx/db'
import { eq } from 'drizzle-orm'
import { auth } from './auth'

export async function getViewer(headers: Headers = getRequestHeaders() as unknown as Headers) {
  const session = await auth.api.getSession({ headers })
  if (!session) return null
  const [row] = await db
    .select({ employee: employees, policy: policies, department: departments })
    .from(employees)
    .leftJoin(policies, eq(employees.policyId, policies.id))
    .leftJoin(departments, eq(employees.departmentId, departments.id))
    .where(eq(employees.userId, session.user.id))
  return { user: session.user, ...(row ?? { employee: null, policy: null, department: null }) }
}
export type Viewer = NonNullable<Awaited<ReturnType<typeof getViewer>>>
