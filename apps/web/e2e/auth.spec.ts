import { expect, go, reseed, signIn, test } from './fixtures'

test.beforeAll(reseed)

test('signed-out visitors are sent to login', async ({ page }) => {
  for (const p of ['/me', '/admin', '/admin/people', '/app']) {
    await go(page, p)
    await expect(page, p).toHaveURL(/\/login/)
  }
  await expect(page.getByRole('heading', { name: 'Sign in to Jinx Day' })).toBeVisible()
})

test('employee lands on /me and cannot open admin', async ({ page }) => {
  await signIn(page, 'B 小白')
  await expect(page).toHaveURL(/\/me$/)
  await go(page, '/admin')
  await expect(page).toHaveURL(/\/me$/)
})

test('admin lands on the admin console', async ({ page }) => {
  await signIn(page, '管理员')
  await expect(page).toHaveURL(/\/admin$/)
  await go(page, '/app')
  await expect(page).toHaveURL(/\/admin$/)
})

test('sign out from the account menu', async ({ page }) => {
  await signIn(page, 'B 小白')
  await page.getByRole('button', { name: /B 小白/ }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/(login)?$/)
  await go(page, '/me')
  await expect(page).toHaveURL(/\/login/)
})

test('unknown route shows a not-found page', async ({ page, problems }) => {
  const res = await go(page, '/definitely-not-here')
  expect(res?.status()).toBe(404)
  await expect(page.getByText(/not found/i).first()).toBeVisible()
  problems.length = 0 // the 404 itself is expected
})
