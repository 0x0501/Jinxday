import { Outlet, createFileRoute, redirect } from '@tanstack/react-router'
import { CalendarRange, RefreshCw, SlidersHorizontal, Users } from 'lucide-react'
import { SidebarShell } from '#/components/app-shell'
import { getSessionInfo } from '#/fns/me'
import { m } from '#/paraglide/messages'

export const Route = createFileRoute('/admin')({
  beforeLoad: async () => {
    const s = await getSessionInfo()
    if (!s.employee) throw redirect({ to: '/login' })
    if (s.employee.role !== 'admin') throw redirect({ to: '/me' })
    return { session: s }
  },
  loader: ({ context }) => context.session,
  component: AdminLayout,
})

function AdminLayout() {
  const s = Route.useLoaderData()
  return (
    <SidebarShell
      user={s.employee!}
      nav={[
        { to: '/admin', label: m.nav_schedule(), icon: CalendarRange, exact: true },
        { to: '/admin/people', label: m.nav_people(), icon: Users },
        { to: '/admin/settings', label: m.nav_rules(), icon: SlidersHorizontal },
        { to: '/admin/sync', label: m.nav_sync(), icon: RefreshCw },
      ]}
    >
      <Outlet />
    </SidebarShell>
  )
}
