import { Check, Languages, Monitor, Moon, Sun } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { Button } from '#/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { getThemePref, setThemePref, subscribeTheme, type ThemePref } from '#/lib/theme'
import { m } from '#/paraglide/messages'
import { getLocale, setLocale, type Locale } from '#/paraglide/runtime'

const LOCALES: { id: Locale; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'zh', label: '简体中文' },
]

export function useThemePref() {
  const pref = useSyncExternalStore(subscribeTheme, getThemePref, () => 'system' as ThemePref)
  return [pref, setThemePref] as const
}

const THEMES: { id: ThemePref; icon: typeof Sun; label: () => string }[] = [
  { id: 'light', icon: Sun, label: m.theme_light },
  { id: 'dark', icon: Moon, label: m.theme_dark },
  { id: 'system', icon: Monitor, label: m.theme_system },
]

/** Theme + language submenus, for use inside an account dropdown. */
export function PrefsSubmenus() {
  const [pref, setPref] = useThemePref()
  const locale = getLocale()
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Sun className="dark:hidden" />
          <Moon className="hidden dark:block" />
          {m.theme()}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {THEMES.map((t) => (
            <DropdownMenuItem key={t.id} onSelect={() => setPref(t.id)}>
              <t.icon /> {t.label()}
              {pref === t.id && <Check className="ml-auto" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Languages /> {m.language()}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {LOCALES.map((l) => (
            <DropdownMenuItem key={l.id} onSelect={() => l.id !== locale && setLocale(l.id)}>
              {l.label}
              {locale === l.id && <Check className="ml-auto" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  )
}

/** Compact standalone controls (landing / login): theme cycle + language menu. */
export function PrefsButtons() {
  const [pref, setPref] = useThemePref()
  const locale = getLocale()
  const next: Record<ThemePref, ThemePref> = { light: 'dark', dark: 'system', system: 'light' }
  const Icon = THEMES.find((t) => t.id === pref)!.icon
  return (
    <div className="flex items-center">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground"
            aria-label={m.language()}
          >
            <Languages className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
            {m.language()}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {LOCALES.map((l) => (
            <DropdownMenuItem key={l.id} onSelect={() => l.id !== locale && setLocale(l.id)}>
              {l.label}
              {locale === l.id && <Check className="ml-auto" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        variant="ghost"
        size="icon"
        className="size-8 text-muted-foreground"
        aria-label={`${m.theme()}: ${THEMES.find((t) => t.id === pref)!.label()}`}
        onClick={() => setPref(next[pref])}
      >
        <Icon className="size-4" />
      </Button>
    </div>
  )
}
