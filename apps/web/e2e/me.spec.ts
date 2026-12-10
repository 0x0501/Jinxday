import {
  addDays,
  expect,
  expectNoHorizontalOverflow,
  friday,
  fridayAhead,
  isMobile,
  iso,
  label,
  pickDay,
  visibleButton,
  toast,
  nextMonday,
  reseed,
  signIn,
  sunday,
  test,
  today,
} from './fixtures'

test.beforeEach(reseed)

test('take a break, then change it back', async ({ page }) => {
  await signIn(page, 'A 阿杰')
  await expect(page.getByRole('heading', { name: 'My schedule' })).toBeVisible()
  await pickDay(page, nextMonday)
  await visibleButton(page, 'Take a break').click()
  await expect(toast(page)).toContainText(`${label(nextMonday)} is now a rest day`)
  await expect(page.getByRole('button', { name: label(nextMonday), exact: true })).toContainText(
    'R',
  )

  // the day stays selected; the panel now offers to undo
  await visibleButton(page, 'Change back to work').click()
  await expect(page.getByText(`${label(nextMonday)} changed back to work`)).toBeVisible()
  await expect(
    page.getByRole('button', { name: label(nextMonday), exact: true }),
  ).not.toContainText('R')
})

test('a second rest in a week spends rest owed', async ({ page }) => {
  await signIn(page, 'A 阿杰')
  const balance = page.getByText('Rest owed', { exact: true }).locator('..')
  await expect(balance).toContainText('2 days')
  for (const d of [nextMonday, addDays(nextMonday, 1)]) {
    await pickDay(page, d) // selecting another day moves the panel
    await visibleButton(page, 'Take a break').click()
    await expect(page.getByText(`${label(d)} is now a rest day`)).toBeVisible()
  }
  await expect(page.getByText('Used 1 day of rest owed')).toBeVisible()
  await expect(balance).toContainText('1 day')
})

test('understaffed day opens the swap dialog with who is off', async ({ page }) => {
  test.skip(!fridayAhead, 'needs this week’s Friday to be in the future')
  await signIn(page, 'B 小白')
  await pickDay(page, friday)
  await visibleButton(page, 'Take a break').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(`Swap · ${label(friday)}`)
  await expect(dialog.getByRole('button', { name: /C 晨晨/ })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /D 大东/ })).toBeVisible()
  // first colleague is preselected; picking another moves the selection
  await expect(dialog.getByRole('button', { name: /C 晨晨/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await dialog.getByRole('button', { name: /D 大东/ }).click()
  await expect(dialog.getByRole('button', { name: /D 大东/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
})

test('no rest owed and nobody off → explained, nothing changes', async ({ page }) => {
  test.skip(iso(sunday) <= iso(today), 'needs Sunday ahead')
  await signIn(page, 'B 小白') // B already rests Saturday and owes nothing
  await pickDay(page, sunday)
  await visibleButton(page, 'Take a break').click()
  await expect(page.getByText('no rest owed to use')).toBeVisible()
  await expect(page.getByRole('dialog')).toBeHidden()
})

test('fixed-weekend staff get a read-only view', async ({ page }) => {
  await signIn(page, 'F 方方')
  await expect(page.getByText(/fixed weekends/)).toBeVisible()
  await pickDay(page, nextMonday).catch(() => {})
  await expect(visibleButton(page, 'Take a break')).toHaveCount(0)
})

const month = (d: Date) =>
  new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d)

test('month navigation and Today', async ({ page }) => {
  await signIn(page, 'A 阿杰')
  await expect(page.getByText(month(today), { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Next month' }).click()
  const next = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1))
  await expect(page.getByText(month(next), { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Today' }).click()
  await expect(page.getByText(month(today), { exact: true })).toBeVisible()
})

test('account menu switches theme and language inside the app', async ({ page }) => {
  await signIn(page, 'A 阿杰')
  await page.getByRole('button', { name: /A 阿杰/ }).click()
  await page.getByRole('menuitem', { name: 'Theme' }).click()
  await page.getByRole('menuitem', { name: 'Dark' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.getByRole('button', { name: /A 阿杰/ }).click()
  await page.getByRole('menuitem', { name: 'Language' }).click()
  await page.getByRole('menuitem', { name: '简体中文' }).click()
  await expect(page.getByRole('heading', { name: '我的排班' })).toBeVisible()
})

test('mobile: day details open as a bottom sheet', async ({ page }, info) => {
  test.skip(!isMobile(info), 'mobile only')
  await signIn(page, 'A 阿杰')
  await expectNoHorizontalOverflow(page)
  await pickDay(page, nextMonday)
  const take = visibleButton(page, 'Take a break')
  await expect(take).toBeInViewport()
  const box = (await take.boundingBox())!
  expect(box.y).toBeGreaterThan(page.viewportSize()!.height / 2)
  await expectNoHorizontalOverflow(page)
  await visibleButton(page, 'Close').click()
  await expect(take).toHaveCount(0)
})
