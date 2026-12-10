import { Link, useRouter, useRouterState } from '@tanstack/react-router'
import { CalendarDays, ChevronsUpDown, LogOut, Menu, Shield } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { PrefsSubmenus } from '#/components/prefs'
import { Button } from '#/components/ui/button'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '#/components/ui/sheet'
import { Avatar, AvatarFallback, AvatarImage } from '#/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { authClient } from '#/lib/auth-client'
import { cn } from '#/lib/utils'
import { m } from '#/paraglide/messages'
import { Logo } from './logo'

export interface ShellUser {
  name: string
  avatarUrl: string | null
  role: 'employee' | 'admin'
}

/** Feishu-style initials: last two characters of a Chinese name (王小明 → 小明), first letter otherwise. */
function initial(name: string) {
  const n = name.trim().split(/\s+/).at(-1) ?? name
  return /[\u4e00-\u9fa5]/.test(n) ? n.slice(-2) : n.slice(0, 1).toUpperCase()
}

function UserAvatar({ user, className }: { user: ShellUser; className?: string }) {
  return (
    <Avatar className={cn('size-7', className)}>
      {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" referrerPolicy="no-referrer" />}
      <AvatarFallback className="bg-muted text-[10px] font-medium text-foreground">
        {initial(user.name)}
      </AvatarFallback>
    </Avatar>
  )
}

function AccountMenuItems({ user }: { user: ShellUser }) {
  const router = useRouter()
  return (
    <>
      <DropdownMenuLabel className="font-normal">
        <div className="text-sm font-medium">{user.name}</div>
        <div className="text-xs text-muted-foreground">
          {user.role === 'admin' ? m.role_admin() : m.role_employee()}
        </div>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem asChild>
        <Link to="/me">
          <CalendarDays /> {m.my_schedule()}
        </Link>
      </DropdownMenuItem>
      {user.role === 'admin' && (
        <DropdownMenuItem asChild>
          <Link to="/admin">
            <Shield /> {m.admin_console()}
          </Link>
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      <PrefsSubmenus />
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onSelect={async () => {
          await authClient.signOut()
          await router.invalidate()
          await router.navigate({ to: '/login' })
        }}
      >
        <LogOut /> {m.sign_out()}
      </DropdownMenuItem>
    </>
  )
}

/** Employee surface: a compact top bar over a centred column. */
export function TopbarShell({ user, children }: { user: ShellUser; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-background">
      <header className="sticky top-0 z-30 border-b bg-background">
        <div className="mx-auto flex h-12 max-w-[1100px] items-center gap-3 px-4 sm:px-6">
          <Link to="/" aria-label="Jinx Day">
            <Logo />
          </Link>
          <DropdownMenu>
            <DropdownMenuTrigger
              className="ml-auto flex items-center gap-2 rounded-full p-0.5 pr-0.5 outline-none hover:bg-accent sm:pr-2.5"
              aria-label={user.name}
            >
              <UserAvatar user={user} />
              <span className="hidden text-sm sm:inline">{user.name}</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <AccountMenuItems user={user} />
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <main className="mx-auto max-w-[1100px] px-4 pt-6 pb-24 sm:px-6 sm:pt-9">{children}</main>
    </div>
  )
}

export interface NavItem {
  to: string
  label: string
  icon: typeof CalendarDays
  exact?: boolean
  count?: number
}

/** Admin surface: a Linear-style labelled sidebar on desktop; a drawer behind a menu button on phones. */
export function SidebarShell({
  user,
  nav,
  children,
}: {
  user: ShellUser
  nav: NavItem[]
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const current =
    nav.find((n) => (n.exact ? pathname === n.to : pathname.startsWith(n.to))) ?? nav[0]
  return (
    <div className="min-h-dvh bg-background md:grid md:grid-cols-[232px_minmax(0,1fr)]">
      {/* desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-r bg-sidebar md:flex">
        <SidebarBody user={user} nav={nav} />
      </aside>

      {/* phone top bar + drawer */}
      <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b bg-background px-2 md:hidden">
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="size-9" aria-label={m.menu()}>
              <Menu className="size-5" />
            </Button>
          </SheetTrigger>
          <SheetContent
            side="left"
            className="w-[280px] gap-0 bg-sidebar p-0"
            showCloseButton={false}
          >
            <SheetTitle className="sr-only">{m.admin_console()}</SheetTitle>
            <SidebarBody user={user} nav={nav} onNavigate={() => setOpen(false)} />
          </SheetContent>
        </Sheet>
        <span className="min-w-0 truncate text-sm font-medium">{current?.label}</span>
      </header>

      <main className="min-w-0 px-4 pt-5 pb-24 sm:px-8 sm:pt-8">{children}</main>
    </div>
  )
}

function SidebarBody({
  user,
  nav,
  onNavigate,
}: {
  user: ShellUser
  nav: NavItem[]
  onNavigate?: () => void
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 items-center gap-2 px-4">
        <Link to="/" aria-label="Jinx Day" onClick={onNavigate}>
          <Logo />
        </Link>
        <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
          {m.admin_console()}
        </span>
      </div>
      <nav className="mt-3 flex flex-col gap-0.5 px-2">
        {nav.map((n) => (
          <Link
            key={n.to}
            to={n.to}
            onClick={onNavigate}
            activeOptions={{ exact: n.exact }}
            className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground data-[status=active]:bg-sidebar-accent data-[status=active]:text-foreground md:h-8"
          >
            <n.icon className="size-4" />
            {n.label}
            {!!n.count && (
              <span className="tnum ml-auto rounded bg-destructive/12 px-1.5 text-xs font-medium text-destructive">
                {n.count}
              </span>
            )}
          </Link>
        ))}
      </nav>
      <div className="mt-auto p-2 pb-[max(env(safe-area-inset-bottom),0.5rem)]">
        <DropdownMenu>
          <DropdownMenuTrigger className="flex w-full items-center gap-2.5 rounded-md p-2 text-left text-sm outline-none hover:bg-sidebar-accent">
            <UserAvatar user={user} className="size-6" />
            <span className="min-w-0 flex-1 truncate">{user.name}</span>
            <ChevronsUpDown className="size-3.5 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-56">
            <AccountMenuItems user={user} />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

/** Page header: one h1 noun, an optional one-line scope, real actions on the right. */
export function PageHeader({
  title,
  sub,
  actions,
}: {
  title: string
  sub?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-[-0.02em]">{title}</h1>
        {sub && <p className="mt-1 text-sm text-muted-foreground">{sub}</p>}
      </div>
      {actions && (
        <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:has-[input]:w-full">
          {actions}
        </div>
      )}
    </div>
  )
}
