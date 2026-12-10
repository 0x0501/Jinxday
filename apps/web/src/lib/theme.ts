export type ThemePref = 'light' | 'dark' | 'system'
const KEY = 'jinx-theme'

/** Inline <head> script: apply the saved theme before first paint (no flash). */
export const themeBootScript = `(function(){try{var p=localStorage.getItem('${KEY}')||'system';var d=p==='dark'||(p==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d)}catch(e){}})()`

export function getThemePref(): ThemePref {
  if (typeof localStorage === 'undefined') return 'system'
  return (localStorage.getItem(KEY) as ThemePref | null) ?? 'system'
}

const listeners = new Set<() => void>()

export function setThemePref(p: ThemePref) {
  localStorage.setItem(KEY, p)
  applyTheme(p)
  for (const l of listeners) l()
}

/** useSyncExternalStore adapter: the preference, and OS changes while it is "system". */
export function subscribeTheme(listener: () => void) {
  listeners.add(listener)
  const mq = matchMedia('(prefers-color-scheme: dark)')
  const onOs = () => {
    if (getThemePref() === 'system') applyTheme('system')
  }
  mq.addEventListener('change', onOs)
  return () => {
    listeners.delete(listener)
    mq.removeEventListener('change', onOs)
  }
}

export function applyTheme(p: ThemePref) {
  const dark =
    p === 'dark' || (p === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  const root = document.documentElement
  // suppress transitions during the switch so colours change in one frame
  root.classList.add('[&_*]:!transition-none')
  root.classList.toggle('dark', dark)
  requestAnimationFrame(() => root.classList.remove('[&_*]:!transition-none'))
}
