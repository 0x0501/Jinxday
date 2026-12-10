import type { Page } from '@playwright/test'
import {
  expect,
  friday,
  fridayAhead,
  label,
  pickDay,
  reseed,
  saturday,
  signIn,
  test,
  visibleButton,
} from './fixtures'

test.beforeEach(reseed)
test.skip(!fridayAhead, 'needs this week’s Friday to be in the future')

async function requestSwap(page: Page, to: string) {
  await signIn(page, 'B 小白')
  await pickDay(page, friday)
  await visibleButton(page, 'Take a break').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: new RegExp(to) }).click()
  await dialog.getByPlaceholder(/Family thing/).fill('e2e: family thing')
  await dialog.getByRole('button', { name: 'Send request' }).click()
  await expect(page.getByText('Swap request sent')).toBeVisible()
  const card = page.getByText(`You → ${to}`).locator('xpath=ancestor::li[1]')
  await expect(card).toContainText('Pending')
  return card
}

const swapsSection = (page: Page) =>
  page.getByRole('heading', { name: 'Swap requests' }).locator('..')

test('accepted swap updates both schedules', async ({ page }) => {
  await requestSwap(page, 'C 晨晨')
  await signIn(page, 'C 晨晨')
  await expect(swapsSection(page)).toContainText('B 小白 → you')
  await expect(swapsSection(page)).toContainText('e2e: family thing')
  await swapsSection(page).getByRole('button', { name: 'Accept' }).click()
  await expect(page.getByText('Swap applied')).toBeVisible()
  // C now works Friday and takes B's Saturday instead
  await expect(page.getByRole('button', { name: label(friday), exact: true })).not.toContainText(
    'R',
  )
  await expect(page.getByRole('button', { name: label(saturday), exact: true })).toContainText('R')

  await signIn(page, 'B 小白')
  await expect(page.getByRole('button', { name: label(friday), exact: true })).toContainText('R')
  await expect(swapsSection(page)).toContainText('Accepted')
})

test('declined swap leaves schedules alone', async ({ page }) => {
  await requestSwap(page, 'D 大东')
  await signIn(page, 'D 大东')
  await swapsSection(page).getByRole('button', { name: 'Decline' }).click()
  await expect(swapsSection(page)).toContainText('Declined')
  await signIn(page, 'B 小白')
  await expect(swapsSection(page)).toContainText('Declined')
  await expect(page.getByRole('button', { name: label(friday), exact: true })).not.toContainText(
    'R',
  )
})

test('requester can withdraw a pending swap', async ({ page }) => {
  await requestSwap(page, 'D 大东')
  await swapsSection(page).getByRole('button', { name: 'Withdraw' }).click()
  await expect(swapsSection(page)).toContainText('Withdrawn')
  await signIn(page, 'D 大东')
  await expect(swapsSection(page)).not.toContainText('Accept')
})
