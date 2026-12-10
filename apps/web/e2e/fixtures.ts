import { execSync } from 'node:child_process'
import path from 'node:path'
import { expect, test as base, type Page } from '@playwright/test'

const ROOT = path.resolve(import.meta.dirname, '../../..')

/** Wipe and reseed the dev database (relative to today, Asia/Shanghai). */
export function reseed() {
  execSync('bun run db:seed', { cwd: ROOT, stdio: 'pipe' })
}

// ---- dates, mirroring packages/db/src/seed.ts ----
const pad = (n: number) => String(n).padStart(2, '0')
function shanghaiToday(): Date {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date())
  return new Date(`${s}T00:00:00Z`)
}
export const iso = (d: Date) =>
  `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000)
export const today = shanghaiToday()
export const monday = addDays(today, -((today.getUTCDay() + 6) % 7))
/** C and D already rest on this week's Friday; B rests Saturday. */
export const friday = addDays(monday, 4)
export const saturday = addDays(monday, 5)
export const sunday = addDays(monday, 6)
export const nextMonday = addDays(monday, 7)
/** "Fri, Dec 11" — matches lib/i18n dayLabel in English. */
export const label = (d: Date) =>
  new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(d)
/** The swap scenario needs this week's Friday to still be ahead. */
export const fridayAhead = iso(friday) > iso(today)

/** Navigate and wait until React has hydrated (see <Hydrated/> in __root). */
export async function go(page: Page, url: string) {
  const res = await page.goto(url)
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' })
  return res
}

// ---- sign-in via the dev login list ----
export async function signIn(page: Page, name: string) {
  // sign out but keep the language choice
  await page.context().clearCookies({ name: /^(?!JINX_LOCALE$)/ })
  await go(page, '/login')
  await page.getByRole('button', { name }).click()
  await page.waitForURL(/\/(me|admin)/)
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' })
}

export async function expectNoHorizontalOverflow(page: Page) {
  const r = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }))
  expect(r.sw, `page scrolls sideways (${r.sw} > ${r.cw})`).toBeLessThanOrEqual(r.cw)
}

/** Fails the test on uncaught errors, console errors and failed requests. */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use, info) => {
      const problems: string[] = []
      page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
      page.on('console', (msg) => {
        if (msg.type() === 'error') problems.push(`console.error: ${msg.text().slice(0, 300)}`)
      })
      page.on('response', (res) => {
        const u = res.url()
        if (res.status() >= 400 && !u.includes('/api/auth/get-session'))
          problems.push(`HTTP ${res.status()} ${res.request().method()} ${u}`)
      })
      await use(problems)
      if (info.status === info.expectedStatus)
        expect(problems, 'page errors / failed requests').toEqual([])
    },
    { auto: true },
  ],
})

export const isMobile = (p: { project: { name: string } }) => p.project.name === 'mobile'
export { expect }

// ---- /me helpers ----
export async function pickDay(page: Page, d: Date) {
  await page.getByRole('button', { name: label(d), exact: true }).click()
}
export const visibleButton = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name }).filter({ visible: true })
export const toast = (page: Page) => page.locator('[data-sonner-toast]').first()

// ---- admin board helpers ----
export const cell = (page: Page, person: string, d: Date) =>
  page.locator(`tbody button[aria-label^="${person} · ${label(d)} ·"]`)
export const dateHeader = (page: Page, d: Date) =>
  page
    .locator('thead button')
    .filter({ hasText: `${d.getUTCMonth() + 1}/${d.getUTCDate()}` })
    .first()
export const unsavedBar = (page: Page) => page.getByText(/^\d+ unsaved changes?$/)
