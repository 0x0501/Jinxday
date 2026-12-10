import { expect, go, expectNoHorizontalOverflow, isMobile, reseed, signIn, test } from './fixtures'

test.beforeAll(reseed)

test('landing renders, demo board books and blocks days', async ({ page }) => {
  await go(page, '/')
  await expect(page).toHaveTitle(/^Jinx Day/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Pick your own')
  await expectNoHorizontalOverflow(page)

  const board = page.locator('[aria-live="polite"]').first()
  // Friday leaves Engineering at its minimum → blocked, swap offered
  await page.getByRole('button', { name: /^Fri, .* · Take a break$/ }).click()
  await expect(board).toContainText('would leave Engineering')
  await board
    .getByRole('button', { name: /^Swap with / })
    .first()
    .click()
  await expect(board).toContainText('accepted')
  await page.getByRole('button', { name: 'Reset' }).click()
  await expect(board).toContainText('Click a day in your row')
})

test('FAQ opens', async ({ page }) => {
  await go(page, '/')
  const items = page.locator('details[name="faq"]')
  await expect(items.first()).toHaveAttribute('open', '')
  await items.nth(2).locator('summary').click()
  await expect(items.nth(2)).toHaveAttribute('open', '')
  // exclusive accordion: opening one closes the others
  await expect(items.first()).not.toHaveAttribute('open', '')
})

test('language switch persists via cookie', async ({ page, context }) => {
  await go(page, '/')
  await page.getByRole('button', { name: 'Language' }).first().click()
  await page.getByRole('menuitem', { name: '简体中文' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await page.reload()
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' })
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  expect((await context.cookies()).find((c) => c.name === 'JINX_LOCALE')?.value).toBe('zh')
  await page.getByRole('button', { name: '语言' }).first().click()
  await page.getByRole('menuitem', { name: 'English' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
})

test('theme toggle persists without a flash', async ({ page }) => {
  await go(page, '/')
  const btn = page.getByRole('button', { name: /^Theme: / }).first()
  while (!(await btn.getAttribute('aria-label'))!.endsWith('Dark')) await btn.click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.reload()
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' })
  // class must be present before hydration: check the very first paint
  expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true)
  while (!(await btn.getAttribute('aria-label'))!.endsWith('Light')) await btn.click()
  await expect(page.locator('html')).not.toHaveClass(/dark/)
})

test('signed-in visitor gets "Open app"', async ({ page }) => {
  await signIn(page, 'B 小白')
  await go(page, '/')
  await page.getByRole('link', { name: 'Open app' }).first().click()
  await expect(page).toHaveURL(/\/me$/)
})

test('mobile: landing sections fit the screen', async ({ page }, info) => {
  test.skip(!isMobile(info), 'mobile only')
  await go(page, '/')
  for (const y of [800, 1800, 2800, 3800, 4800]) {
    await page.evaluate((top) => window.scrollTo(0, top), y)
    await expectNoHorizontalOverflow(page)
  }
})
