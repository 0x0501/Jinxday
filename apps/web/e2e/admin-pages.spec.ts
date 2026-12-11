import {
  cell,
  expect,
  expectNoHorizontalOverflow,
  go,
  isMobile,
  nextMonday,
  reseed,
  signIn,
  test,
} from './fixtures'

test.beforeEach(async ({ page }) => {
  reseed()
  await signIn(page, '管理员')
})

test('navigation between admin pages', async ({ page }, info) => {
  const nav = async (name: string) => {
    if (isMobile(info)) await page.getByRole('button', { name: 'Menu' }).click()
    await page.getByRole('link', { name }).filter({ visible: true }).click()
  }
  for (const [name, url, h1] of [
    ['People', /\/admin\/people$/, 'People'],
    ['Rules', /\/admin\/settings$/, 'Rules'],
    ['Feishu sync', /\/admin\/sync$/, 'Feishu sync'],
    ['Schedule', /\/admin$/, 'Schedule'],
  ] as const) {
    await nav(name)
    await expect(page).toHaveURL(url)
    await expect(page.getByRole('heading', { level: 1, name: h1 })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    if (isMobile(info)) await expect(page.getByRole('dialog')).toBeHidden()
  }
})

test('people: search, group, role and balance adjustment', async ({ page }) => {
  await go(page, '/admin/people')
  const rows = page.locator('tbody tr')
  await expect(rows).toHaveCount(7)
  await page.getByPlaceholder('Search name, department or user ID').fill('阿杰')
  await expect(rows).toHaveCount(1)
  const row = rows.first()

  await row.getByRole('button', { name: 'Adjust' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Days').fill('1')
  await dialog.getByLabel('Reason').fill('e2e grant')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Balance adjusted')).toBeVisible()
  await expect(row).toContainText('3')

  const combos = row.getByRole('combobox')
  await combos.first().click()
  await page.getByRole('option', { name: '双休' }).click()
  await expect(page.getByText('Updated').first()).toBeVisible()
  await expect(combos.first()).toHaveText('双休')
})

test('rules: create a 4-on/3-off rule; guard against too few days', async ({ page }) => {
  await go(page, '/admin/settings')
  await page.getByRole('button', { name: 'New rule' }).click()
  const form = page.getByRole('dialog')
  await form.getByRole('textbox').first().fill('e2e 做四休三')
  await form.getByRole('radio', { name: '4 on · 3 off' }).click()
  await expect(form).toContainText('Work 4 days, rest 3 each week')
  // keep only Sat + Sun → fewer than 3 days → save blocked
  for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])
    await form.getByRole('button', { name: d, exact: true }).click()
  await expect(form).toContainText('Pick at least 3 days')
  await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled()
  await form.getByRole('button', { name: 'Fri', exact: true }).click()
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Rule saved')).toBeVisible()
  await expect(form).toBeHidden()
  await page.reload()
  await expect(page.getByText('e2e 做四休三').locator('visible=true')).toBeVisible()
  await expect(page.getByText('4 on · 3 off').locator('visible=true').first()).toBeVisible()
})

test('rules: edit opens a dialog prefilled with the rule', async ({ page }) => {
  await go(page, '/admin/settings')
  const edit = page
    .getByRole('button', { name: /^Edit / })
    .locator('visible=true')
    .first()
  const name = (await edit.getAttribute('aria-label'))!.replace(/^Edit /, '')
  await edit.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Edit rule' })).toBeVisible()
  await expect(dialog.getByRole('textbox').first()).toHaveValue(name)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await expectNoHorizontalOverflow(page)
})

test('rules: minimum on duty saves, with a different number on Saturdays', async ({ page }) => {
  await go(page, '/admin/settings')
  await page.getByRole('button', { name: 'Edit 市场部' }).locator('visible=true').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Every day').fill('3')
  await dialog.getByRole('checkbox', { name: 'Different on some days' }).click()
  await dialog.getByRole('spinbutton', { name: 'Sat' }).fill('1')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('市场部: minimum 3 on duty')).toBeVisible()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Sat 1').locator('visible=true')).toBeVisible()
})

test('sync page: Feishu actions without credentials', async ({ page }) => {
  // a saved schedule change queues a Feishu sync job for the worker
  await cell(page, 'A 阿杰', nextMonday).click()
  await page.getByRole('menuitem', { name: 'Set to rest' }).click()
  await page.getByRole('button', { name: 'Save & notify' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Save & notify' }).click()
  await expect(page.getByText('Saved 1 change', { exact: true })).toBeVisible()

  await go(page, '/admin/sync')
  await expect(page.getByRole('button', { name: 'Sync Feishu' })).toBeDisabled()
  await page.getByRole('button', { name: 'Fill schedule' }).click()
  await expect(page.getByText(/^Filled \d+ days? with Work$/)).toBeVisible()
  // without credentials, worker output is reported as skipped, not as done
  await expect(
    page.getByText(
      /^(1 job was|([02-9]|\d{2,}) jobs were) skipped because Feishu isn't configured/,
    ),
  ).toBeVisible({
    timeout: 15_000,
  })
  await expectNoHorizontalOverflow(page)
})
