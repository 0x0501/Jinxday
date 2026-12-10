import {
  addDays,
  cell,
  dateHeader,
  expect,
  expectNoHorizontalOverflow,
  friday,
  fridayAhead,
  isMobile,
  label,
  nextMonday,
  reseed,
  signIn,
  test,
  unsavedBar,
} from './fixtures'

test.beforeEach(async ({ page }) => {
  reseed()
  await signIn(page, '管理员')
  await expect(page.getByRole('heading', { name: 'Schedule', level: 1 })).toBeVisible()
})

test('board renders without overflow', async ({ page }) => {
  await expectNoHorizontalOverflow(page)
  await expect(cell(page, 'A 阿杰', nextMonday)).toHaveAttribute('aria-label', /· Work$/)
})

test('paint with a tool, then discard', async ({ page }) => {
  await page.getByRole('button', { name: /Rest$/ }).first().click()
  await cell(page, 'A 阿杰', nextMonday).click()
  await expect(unsavedBar(page)).toHaveText('1 unsaved change')
  await expect(cell(page, 'A 阿杰', nextMonday)).toHaveAttribute('aria-label', /· Rest$/)
  await cell(page, 'B 小白', nextMonday).click()
  await expect(unsavedBar(page)).toHaveText('2 unsaved changes')
  await page.getByRole('button', { name: 'Discard' }).click()
  await expect(unsavedBar(page)).toHaveCount(0)
  await expect(cell(page, 'A 阿杰', nextMonday)).toHaveAttribute('aria-label', /· Work$/)
})

test('cell menu: click and right-click, set, undo', async ({ page }, info) => {
  const a = cell(page, 'A 阿杰', nextMonday)
  await a.click()
  const menu = page.getByRole('menu')
  await expect(menu).toContainText(`A 阿杰 · ${label(nextMonday)}`)
  for (const item of ['Set to work', 'Set to rest', 'Clear', 'Set Free Day…'])
    await expect(menu.getByRole('menuitem', { name: item })).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Set to rest' }).click()
  await expect(menu).toBeHidden()
  await expect(a).toHaveAttribute('aria-label', /· Rest$/)

  if (!isMobile(info)) await a.click({ button: 'right' })
  else await a.click()
  await menu.getByRole('menuitem', { name: 'Undo this change' }).click()
  await expect(a).toHaveAttribute('aria-label', /· Work$/)
  await expect(unsavedBar(page)).toHaveCount(0)
})

test('save & notify persists after reload', async ({ page }) => {
  const a = cell(page, 'A 阿杰', nextMonday)
  await a.click()
  await page.getByRole('menuitem', { name: 'Set to rest' }).click()
  await page.getByRole('button', { name: 'Save & notify' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Save 1 change')
  await dialog.getByLabel('Reason (sent to employees)').fill('e2e')
  await dialog.getByRole('button', { name: 'Save & notify' }).click()
  await expect(page.getByText('Saved 1 change', { exact: true })).toBeVisible()
  await page.reload()
  await expect(cell(page, 'A 阿杰', nextMonday)).toHaveAttribute('aria-label', /· Rest$/)
})

test('headcount turns red when a staged change drops below minimum', async ({ page }) => {
  test.skip(!fridayAhead, 'needs Friday ahead')
  const b = cell(page, 'B 小白', friday)
  await b.click()
  await page.getByRole('menuitem', { name: 'Set to rest' }).click()
  // 技术部 row: Friday column is now 1 on duty, minimum 2
  const deptRow = page.locator('tbody tr', { hasText: '技术部' }).first()
  const idx = await page
    .locator('thead th')
    .evaluateAll(
      (ths, t) => ths.findIndex((th) => th.textContent?.includes(t)),
      `${friday.getUTCMonth() + 1}/${friday.getUTCDate()}`,
    )
  const fri = deptRow.locator('th, td').nth(idx)
  await expect(fri).toContainText('1/2')
  await expect(fri).toHaveClass(/text-destructive/)
})

test('fixed-weekend rows are read-only', async ({ page }) => {
  await cell(page, 'F 方方', nextMonday).click({ force: true })
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.getByRole('button', { name: /Rest$/ }).first().click()
  await cell(page, 'F 方方', nextMonday).click({ force: true })
  await expect(unsavedBar(page)).toHaveCount(0)
})

test('Free Day: set and remove from the date header', async ({ page }) => {
  const d = addDays(friday, 7)
  await dateHeader(page, d).click()
  await page.getByRole('menuitem', { name: 'Set Free Day…' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(`Free Day · ${label(d)}`)
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
  await dialog.getByLabel('Reason').fill('Year-end')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText(/^Free Day set for 5 people$/)).toBeVisible()
  await expect(cell(page, 'A 阿杰', d)).toHaveAttribute('aria-label', /· Free Day$/)

  await dateHeader(page, d).click()
  await page.getByRole('menuitem', { name: /Remove Free Day \(Year-end\)/ }).click()
  await expect(page.getByText(/Free Day removed/)).toBeVisible()
  await expect(cell(page, 'A 阿杰', d)).toHaveAttribute('aria-label', /· Work$/)
})

test('range, week navigation and filters', async ({ page }) => {
  const trigger = page.getByRole('combobox').filter({ hasText: '2 weeks' })
  const t = (await trigger.boundingBox())!
  await trigger.click()
  const list = page.getByRole('listbox')
  // after the open animation settles, the list sits just under its button
  await expect(async () => {
    const l = (await list.boundingBox())!
    expect(l.y).toBeGreaterThanOrEqual(t.y + t.height)
    expect(Math.abs(l.x - t.x)).toBeLessThan(2)
  }).toPass({ timeout: 2000 })
  await page.getByRole('option', { name: '1 week' }).click()
  await expect(page.locator('thead button')).toHaveCount(7)

  await page.getByRole('button', { name: 'Next week' }).click()
  await expect(cell(page, 'A 阿杰', nextMonday)).toBeVisible()
  await page.getByRole('button', { name: 'This week' }).click()
  await expect(cell(page, 'A 阿杰', nextMonday)).toHaveCount(0)

  await page.getByRole('combobox').filter({ hasText: 'All groups' }).click()
  await page.getByRole('option', { name: '双休' }).click()
  await expect(page.locator('tbody th', { hasText: 'F 方方' })).toBeVisible()
  await expect(page.locator('tbody th', { hasText: 'A 阿杰' })).toHaveCount(0)
})

test('export CSV downloads the visible range', async ({ page }) => {
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page
      .getByRole('link', { name: 'Export CSV' })
      .or(page.getByRole('button', { name: 'Export CSV' }))
      .click(),
  ])
  expect(dl.suggestedFilename()).toMatch(/^jinx-day-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/)
  const body = await (await import('node:fs/promises')).readFile((await dl.path())!, 'utf8')
  expect(body).toContain('A 阿杰')
  expect(body.split('\n').length).toBeGreaterThan(5)
})

const center = async (l: ReturnType<typeof cell>) => {
  const b = (await l.boundingBox())!
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}

test('desktop: drag a tool and move a rest day', async ({ page }, info) => {
  test.skip(isMobile(info), 'mouse drag')
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 12 })
    await page.mouse.up()
  }
  const anchor = page.getByRole('button', { name: /Rest$/ }).first()
  await drag(await center(anchor), await center(cell(page, 'A 阿杰', nextMonday)))
  await expect(cell(page, 'A 阿杰', nextMonday)).toHaveAttribute('aria-label', /· Rest$/)
  await expect(page.getByRole('menu')).toHaveCount(0) // a drag must not open the menu

  // move A's rest day from Monday to Wednesday (same row → swap the two days)
  const wed = addDays(nextMonday, 2)
  await drag(
    await center(cell(page, 'A 阿杰', nextMonday)),
    await center(cell(page, 'A 阿杰', wed)),
  )
  await expect(cell(page, 'A 阿杰', wed)).toHaveAttribute('aria-label', /· Rest$/)
  await expect(cell(page, 'A 阿杰', nextMonday)).toHaveAttribute('aria-label', /· Work$/)
})
