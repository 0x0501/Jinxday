import { describe, expect, test } from 'bun:test'
import { parseWebhook } from './webhook'

const body = (token?: string) =>
  JSON.stringify({ schema: '2.0', header: { event_type: 'card.action.trigger', token } })
const h = new Headers()

describe('parseWebhook', () => {
  test('rejects everything when no secret is configured', () => {
    expect(parseWebhook(body('t'), h, {}).kind).toBe('invalid')
  })
  test('accepts a matching verification token', () => {
    expect(parseWebhook(body('t'), h, { verificationToken: 't' }).kind).toBe('event')
  })
  test('rejects a wrong verification token', () => {
    expect(parseWebhook(body('x'), h, { verificationToken: 't' }).kind).toBe('invalid')
  })
  test('with only an encrypt key, rejects a plain unsigned request', () => {
    expect(parseWebhook(body(), h, { encryptKey: 'k' }).kind).toBe('invalid')
  })
})

describe('mdText', () => {
  test('neutralises markdown links and formatting', async () => {
    const { mdText } = await import('./cards')
    const out = mdText('[click](https://evil.test) **x**\nnext')
    expect(out).not.toMatch(/[[\]()*\n]/)
    expect(out).toContain('click')
  })
})
