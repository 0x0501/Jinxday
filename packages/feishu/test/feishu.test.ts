import { describe, expect, test } from 'bun:test'
import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { parseRejectedMsg, parseWebhook, swapRequestCard } from '../src'

function feishuEncrypt(key: string, plaintext: string) {
  const k = createHash('sha256').update(key).digest()
  const iv = randomBytes(16)
  const c = createCipheriv('aes-256-cbc', k, iv)
  return Buffer.concat([iv, c.update(plaintext, 'utf8'), c.final()]).toString('base64')
}

const secrets = { encryptKey: 'ek-test', verificationToken: 'vt-test' }

describe('webhook', () => {
  test('encrypted url_verification challenge', () => {
    const body = JSON.stringify({
      encrypt: feishuEncrypt(
        'ek-test',
        JSON.stringify({ type: 'url_verification', challenge: 'abc', token: 'vt-test' }),
      ),
    })
    expect(parseWebhook(body, new Headers(), secrets)).toEqual({
      kind: 'challenge',
      challenge: 'abc',
    })
  })
  test('signed card.action.trigger', () => {
    const inner = {
      schema: '2.0',
      header: { event_type: 'card.action.trigger', token: 'vt-test' },
      event: { action: { value: { action: 'swap.accept', swapId: 'x' } } },
    }
    const body = JSON.stringify({ encrypt: feishuEncrypt('ek-test', JSON.stringify(inner)) })
    const ts = '1700000000'
    const nonce = 'n1'
    const sig = createHash('sha256')
      .update(ts + nonce + 'ek-test' + body)
      .digest('hex')
    const h = new Headers({
      'x-lark-request-timestamp': ts,
      'x-lark-request-nonce': nonce,
      'x-lark-signature': sig,
    })
    const r = parseWebhook(body, h, secrets)
    expect(r.kind).toBe('event')
    if (r.kind === 'event') expect(r.payload.event?.action?.value?.swapId).toBe('x')
    const bad = parseWebhook(
      body,
      new Headers({ ...Object.fromEntries(h), 'x-lark-signature': 'deadbeef' }),
      secrets,
    )
    expect(bad.kind).toBe('invalid')
  })
  test('wrong token rejected', () => {
    const body = JSON.stringify({ type: 'url_verification', challenge: 'abc', token: 'nope' })
    expect(parseWebhook(body, new Headers(), { verificationToken: 'vt-test' }).kind).toBe('invalid')
  })
})

describe('attendance msg', () => {
  test('parses rejected person/date map', () => {
    const m = parseRejectedMsg('success {"abd754f7":["20210121", "2021-01-22"]}')
    expect([...m.get('abd754f7')!]).toEqual(['20210121', '20210122'])
    expect(parseRejectedMsg('success').size).toBe(0)
  })
})

describe('cards', () => {
  test('swap card is JSON 2.0 with callback buttons', () => {
    const c = swapRequestCard({
      swapId: 's1',
      requesterName: 'A',
      targetName: 'C',
      dateLabel: '12/5 周五',
    })
    expect(c.schema).toBe('2.0')
    expect(JSON.stringify(c)).toContain('"swap.accept"')
  })
})
