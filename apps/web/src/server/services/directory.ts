import { todayIn } from '@jinx/core'
import { db, departments, employees, policies } from '@jinx/db'
import type { FeishuUserInfo } from '@jinx/feishu'
import { eq, isNotNull, or } from 'drizzle-orm'
import { env } from '../env'
import { feishu, feishuEnabled } from './feishu'

/** Attach a better-auth user to an employee row (creating it if the directory hasn't been synced yet). */
export async function linkEmployeeToUser(userId: string, info: FeishuUserInfo) {
  if (!info.user_id) {
    throw new Error(
      '飞书未返回 user_id：请为应用开通权限 contact:user.employee_id:readonly 并重新发布版本',
    )
  }
  const isAdmin = env.adminUserIds.includes(info.user_id)
  const [existing] = await db
    .select()
    .from(employees)
    .where(or(eq(employees.feishuUserId, info.user_id), eq(employees.feishuOpenId, info.open_id)))
  if (existing) {
    await db
      .update(employees)
      .set({
        userId,
        feishuOpenId: info.open_id,
        // the directory sync is the source of truth for names (it knows the 别名); sign-in
        // only fills one in for people the directory hasn't covered yet
        name: existing.name || info.name,
        avatarUrl: info.avatar_url ?? existing.avatarUrl,
        ...(isAdmin ? { role: 'admin' as const } : {}),
      })
      .where(eq(employees.id, existing.id))
  } else {
    await db.insert(employees).values({
      feishuUserId: info.user_id,
      feishuOpenId: info.open_id,
      name: info.name,
      avatarUrl: info.avatar_url,
      userId,
      role: isAdmin ? 'admin' : 'employee',
    })
  }
}

export interface DirectorySyncResult {
  departments: number
  employees: number
  assigned: Record<string, number>
  /** People Feishu returned without a name: the app lacks contact:user.base:readonly. */
  missingNames: number
}

/**
 * Pull departments + users from Feishu contacts, then assign each employee to the policy whose
 * Feishu attendance group they belong to. The Feishu group is the source of truth for membership,
 * so batch_create never targets a user outside their group.
 */
export async function syncDirectory(): Promise<DirectorySyncResult> {
  if (!feishuEnabled())
    throw new Error('Feishu is not configured (FEISHU_APP_ID / FEISHU_APP_SECRET)')
  const depts = await feishu.contact.listDepartments()
  const all = [{ open_department_id: '0', name: '公司', parent_department_id: undefined }, ...depts]
  for (const d of all) {
    await db
      .insert(departments)
      .values({ id: d.open_department_id, name: d.name, parentId: d.parent_department_id ?? null })
      .onConflictDoUpdate({
        target: departments.id,
        set: { name: d.name, parentId: d.parent_department_id ?? null },
      })
  }

  let count = 0
  let missingNames = 0
  const seen = new Set<string>()
  for (const d of all) {
    for (const u of await feishu.contact.listUsersInDepartment(d.open_department_id)) {
      if (seen.has(u.user_id)) continue
      seen.add(u.user_id)
      count++
      const deptId = u.department_ids?.[0] ?? d.open_department_id
      // Feishu omits `name` unless the app may read basic user info; keep a placeholder and say so
      if (!u.name) missingNames++
      // Feishu shows the 别名 (nickname) instead of the name wherever one is set; do the same
      const shown = u.nickname || u.name
      const name = shown || u.en_name || u.user_id
      await db
        .insert(employees)
        .values({
          feishuUserId: u.user_id,
          feishuOpenId: u.open_id,
          name,
          avatarUrl: u.avatar?.avatar_240 ?? u.avatar?.avatar_72,
          departmentId: deptId,
          role: env.adminUserIds.includes(u.user_id) ? 'admin' : 'employee',
        })
        .onConflictDoUpdate({
          target: employees.feishuUserId,
          set: {
            feishuOpenId: u.open_id,
            // never replace a real name (e.g. from the person's own sign-in) with the placeholder
            ...(shown ? { name: shown } : {}),
            departmentId: deptId,
            avatarUrl: u.avatar?.avatar_240 ?? u.avatar?.avatar_72,
          },
        })
    }
  }

  const assigned: Record<string, number> = {}
  const today = todayIn(env.timeZone)
  const pols = await db.select().from(policies).where(isNotNull(policies.feishuGroupId))
  for (const p of pols) {
    const ids = await feishu.attendance.listGroupUserIds(p.feishuGroupId!)
    assigned[p.name] = ids.length
    for (const uid of ids) {
      const [emp] = await db.select().from(employees).where(eq(employees.feishuUserId, uid))
      if (emp && emp.policyId !== p.id) {
        await db
          .update(employees)
          .set({ policyId: p.id, policySince: today })
          .where(eq(employees.id, emp.id))
      }
    }
  }
  return { departments: all.length, employees: count, assigned, missingNames }
}
