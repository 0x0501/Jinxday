import type { CDPSession, Page } from '@playwright/test'
import {
  addDays,
  cell,
  dateHeader,
  expect,
  isMobile,
  nextMonday,
  reseed,
  signIn,
  test,
  unsavedBar,
} from './fixtures'

/** Real touch input via CDP: Playwright's touchscreen can only tap. */
async function touch(page: Page) {
  const cdp: CDPSession = await page.context().newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: x === undefined ? [] : [{ x, y: y!, id: 1 }],
    })
  return {
    async press(x: number, y: number) {
      await send('touchStart', x, y)
    },
    async move(x: number, y: number) {
      await send('touchMove', x, y)
    },
    async release() {
      await send('touchEnd')
    },
    async swipe(from: [number, number], to: [number, number], steps = 10) {
      await send('touchStart', ...from)
      for (let i = 1; i <= steps; i++)
        await send(
          'touchMove',
          from[0] + ((to[0] - from[0]) * i) / steps,
          from[1] + ((to[1] - from[1]) * i) / steps,
        )
      await send('touchEnd')
    },
  }
}
const center = async (l: ReturnType<typeof cell>) => {
  await l.scrollIntoViewIfNeeded()
  const b = (await l.boundingBox())!
  return [b.x + b.width / 2, b.y + b.height / 2] as [number, number]
}

test.beforeEach(async ({ page }, info) => {
  test.skip(!isMobile(info), 'touch only')
  reseed()
  await signIn(page, '管理员')
})

test('tap a cell opens its menu', async ({ page }) => {
  await cell(page, 'A 阿杰', nextMonday).tap()
  await expect(page.getByRole('menu')).toBeVisible()
  await page.getByRole('menuitem', { name: 'Set to rest' }).tap()
  await expect(unsavedBar(page)).toHaveText('1 unsaved change')
})

test('swiping the grid scrolls it and changes nothing', async ({ page }) => {
  const scroller = page.locator('table').locator('xpath=..')
  const before = await scroller.evaluate((el) => el.scrollLeft)
  const [, y] = await center(cell(page, 'A 阿杰', addDays(nextMonday, -3)))
  const w = page.viewportSize()!.width
  const t = await touch(page)
  await t.swipe([w - 40, y], [w - 260, y])
  await page.waitForTimeout(400)
  expect(await scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(before + 50)
  await expect(unsavedBar(page)).toHaveCount(0)
  await expect(page.getByRole('menu')).toHaveCount(0)
})

test('long-press drags a rest day to another cell', async ({ page }) => {
  // give A a rest day to move, via the menu
  const mon = cell(page, 'A 阿杰', nextMonday)
  await mon.tap()
  await page.getByRole('menuitem', { name: 'Set to rest' }).tap()
  await expect(mon).toHaveAttribute('aria-label', /· Rest$/)
  await expect(page.getByRole('menu')).toHaveCount(0) // wait for the menu to finish closing

  const tue = cell(page, 'A 阿杰', addDays(nextMonday, 1))
  await tue.scrollIntoViewIfNeeded() // scroll first, then measure both
  const box = async (l: typeof mon) => {
    const b = (await l.boundingBox())!
    return [b.x + b.width / 2, b.y + b.height / 2] as [number, number]
  }
  const from = await box(mon)
  const to = await box(tue)
  const t = await touch(page)
  await t.press(...from)
  await page.waitForTimeout(450) // past the 300 ms long-press delay
  for (let i = 1; i <= 10; i++)
    await t.move(from[0] + ((to[0] - from[0]) * i) / 10, from[1] + ((to[1] - from[1]) * i) / 10)
  await t.release()
  await expect(tue).toHaveAttribute('aria-label', /· Rest$/)
  await expect(mon).toHaveAttribute('aria-label', /· Work$/)
  await expect(page.getByRole('menu')).toHaveCount(0)
})

test('swiping the date header scrolls instead of opening its menu', async ({ page }) => {
  const scroller = page.locator('table').locator('xpath=..')
  const h = (await dateHeader(page, nextMonday).boundingBox())!
  const w = page.viewportSize()!.width
  const t = await touch(page)
  await t.swipe([w - 40, h.y + h.height / 2], [w - 260, h.y + h.height / 2])
  await page.waitForTimeout(400)
  expect(await scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(50)
  await expect(page.getByRole('menu')).toHaveCount(0)
  // a plain tap still opens it
  await dateHeader(page, nextMonday).tap()
  await expect(page.getByRole('menuitem', { name: 'Set Free Day…' })).toBeVisible()
})
