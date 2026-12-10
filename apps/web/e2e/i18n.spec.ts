import { expect, expectNoHorizontalOverflow, go, isMobile, reseed, signIn, test } from './fixtures'

test.beforeAll(reseed)

const PAGES: [string, string][] = [
  ['/admin', '排班'],
  ['/admin/people', '人员'],
  ['/admin/settings', '规则'],
  ['/admin/sync', '飞书同步'],
]

test('Chinese UI: no raw message keys, no overflow', async ({ page, context }, info) => {
  await context.addCookies([{ name: 'JINX_LOCALE', value: 'zh', url: 'http://localhost:3000' }])
  await go(page, '/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  const check = async (where: string) => {
    const text = await page.locator('body').innerText()
    // message keys look like adm_save_title. Not keys: Feishu user ids (dev_a) and the Feishu
    // API and scope names shown on purpose (landing mock-up, sync setup checklist).
    const allowed = /^(dev_|user_daily_shifts$|batch_create$|cli_|employee_id$|send_as_bot$)/
    const raw = text.match(/\b[a-z]+_[a-z0-9_]+\b/g)?.filter((k) => !allowed.test(k)) ?? []
    expect(raw, `${where}: untranslated keys`).toEqual([])
    if (isMobile(info)) await expectNoHorizontalOverflow(page)
  }
  await check('/')
  await signIn(page, '管理员')
  for (const [url, h1] of PAGES) {
    await go(page, url)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(h1)
    await check(url)
  }
  await signIn(page, 'A 阿杰')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('我的排班')
  await check('/me')
})
