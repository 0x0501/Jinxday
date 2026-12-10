import { createHash, timingSafeEqual } from 'node:crypto'
import { AESCipher } from '@larksuiteoapi/node-sdk'

export interface WebhookSecrets {
  encryptKey?: string
  verificationToken?: string
}

export type WebhookParseResult =
  | { kind: 'challenge'; challenge: string }
  | { kind: 'event'; eventType: string; payload: CardActionPayload & Record<string, unknown> }
  | { kind: 'invalid'; reason: string }

/** `card.action.trigger` (callback 2.0) payload. */
export interface CardActionPayload {
  schema?: string
  header?: {
    event_id?: string
    event_type?: string
    token?: string
    create_time?: string
    app_id?: string
    tenant_key?: string
  }
  event?: {
    operator?: { open_id?: string; user_id?: string; union_id?: string }
    token?: string
    action?: { value?: Record<string, unknown>; tag?: string; form_value?: Record<string, unknown> }
    context?: { open_message_id?: string; open_chat_id?: string }
  }
  // v1 url_verification
  type?: string
  challenge?: string
  token?: string
}

function safeEqual(a: string, b: string) {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

/**
 * Verify + decrypt a Feishu event/callback request.
 * - Signature (when Encrypt Key is set): sha256(timestamp + nonce + encryptKey + rawBody) == X-Lark-Signature.
 *   Feishu does not sign url_verification requests, so those are checked via the token instead.
 * - Body may be `{ encrypt }` (AES-256-CBC, key = sha256(encryptKey)).
 * - Verification token is checked on header.token (v2) or token (v1).
 */
export function parseWebhook(
  rawBody: string,
  headers: Headers,
  secrets: WebhookSecrets,
): WebhookParseResult {
  // fail closed: without a shared secret anyone could post fake card actions
  if (!secrets.verificationToken && !secrets.encryptKey)
    return { kind: 'invalid', reason: 'no FEISHU_VERIFICATION_TOKEN or FEISHU_ENCRYPT_KEY set' }

  let outer: Record<string, unknown>
  try {
    outer = JSON.parse(rawBody)
  } catch {
    return { kind: 'invalid', reason: 'body is not JSON' }
  }

  let data = outer as CardActionPayload & Record<string, unknown>
  const encrypted = typeof outer.encrypt === 'string'
  if (encrypted) {
    if (!secrets.encryptKey)
      return { kind: 'invalid', reason: 'encrypted body but FEISHU_ENCRYPT_KEY not set' }
    try {
      data = JSON.parse(new AESCipher(secrets.encryptKey).decrypt(outer.encrypt))
    } catch {
      return { kind: 'invalid', reason: 'decrypt failed' }
    }
  }

  const token = data.header?.token ?? data.token
  if (secrets.verificationToken && (!token || !safeEqual(token, secrets.verificationToken))) {
    return { kind: 'invalid', reason: 'verification token mismatch' }
  }

  if (data.type === 'url_verification')
    return { kind: 'challenge', challenge: String(data.challenge ?? '') }

  const signature = headers.get('x-lark-signature')
  if (secrets.encryptKey && signature) {
    const ts = headers.get('x-lark-request-timestamp') ?? ''
    const nonce = headers.get('x-lark-request-nonce') ?? ''
    const expected = createHash('sha256')
      .update(ts + nonce + secrets.encryptKey + rawBody)
      .digest('hex')
    if (!safeEqual(expected, signature)) return { kind: 'invalid', reason: 'signature mismatch' }
  }

  // with only an Encrypt Key configured, a request must prove it knows the key: by being
  // encrypted with it, or by a valid signature
  if (!secrets.verificationToken && !encrypted && !signature)
    return { kind: 'invalid', reason: 'unsigned, unencrypted request' }

  const eventType = data.header?.event_type ?? (data.type as string | undefined) ?? 'unknown'
  return { kind: 'event', eventType, payload: data }
}
