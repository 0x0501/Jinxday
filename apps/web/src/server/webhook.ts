import { db, employees } from '@jinx/db'
import { parseWebhook, swapFinalCard, type CardActionPayload } from '@jinx/feishu'
import { eq, or } from 'drizzle-orm'
import { appLink, env } from './env'
import { dateLabel, DomainError, respondSwap, type SwapResponse } from './services/schedule'

const ACTIONS: Record<string, SwapResponse> = {
  'swap.accept': 'accept',
  'swap.decline': 'decline',
  'swap.withdraw': 'withdraw',
}

const toast = (type: 'success' | 'error' | 'info' | 'warning', content: string) => ({
  toast: { type, content },
})

/** card.action.trigger: must answer within 3 s → only DB work here; Feishu pushes happen in the worker. */
async function onCardAction(p: CardActionPayload) {
  const value = p.event?.action?.value ?? {}
  const response = ACTIONS[String(value.action)]
  const swapId = String(value.swapId ?? '')
  if (!response || !swapId) return toast('info', '未知操作')
  const op = p.event?.operator ?? {}
  const [actor] = await db
    .select()
    .from(employees)
    .where(
      or(
        eq(employees.feishuUserId, op.user_id ?? '__'),
        eq(employees.feishuOpenId, op.open_id ?? '__'),
      ),
    )
  if (!actor) return toast('error', '未找到你的员工档案，请先打开 Jinx Day 应用登录一次')
  try {
    const r = await respondSwap(swapId, actor.id, response)
    const people = await db
      .select({ id: employees.id, name: employees.name })
      .from(employees)
      .where(or(eq(employees.id, r.swap.requesterId), eq(employees.id, r.swap.targetId)))
    const name = (id: string) => people.find((x) => x.id === id)?.name ?? ''
    const card = swapFinalCard(
      {
        swapId,
        requesterName: name(r.swap.requesterId),
        targetName: name(r.swap.targetId),
        dateLabel: dateLabel(r.swap.date),
        exchangedDateLabel: r.swap.exchangedDate ? dateLabel(r.swap.exchangedDate) : null,
        appUrl: appLink('/me'),
      },
      r.status,
      // this card replaces the one the clicker is looking at
      actor.id === r.swap.requesterId ? 'requester' : 'target',
      'detail' in r ? r.detail : undefined,
    )
    const msg: Record<string, string> = {
      accepted: '换休成功，排班已更新',
      declined: '已拒绝',
      withdrawn: '已撤回',
      failed: '排班已变化，换休未能生效',
      expired: '申请已过期',
    }
    return {
      ...toast(
        r.status === 'failed' || r.status === 'expired' ? 'warning' : 'success',
        r.changed ? (msg[r.status] ?? r.status) : '该申请已处理',
      ),
      card: { type: 'raw', data: card },
    }
  } catch (e) {
    if (e instanceof DomainError) return toast('error', e.message)
    console.error('[webhook] card action failed', e)
    return toast('error', '处理失败，请稍后在应用内重试')
  }
}

export async function handleFeishuWebhook(request: Request): Promise<Response> {
  const raw = await request.text()
  const parsed = parseWebhook(raw, request.headers, {
    encryptKey: env.feishu.encryptKey,
    verificationToken: env.feishu.verificationToken,
  })
  if (parsed.kind === 'invalid') {
    console.warn('[webhook] rejected:', parsed.reason)
    return Response.json({ msg: parsed.reason }, { status: 401 })
  }
  if (parsed.kind === 'challenge') return Response.json({ challenge: parsed.challenge })
  switch (parsed.eventType) {
    case 'card.action.trigger':
      return Response.json(await onCardAction(parsed.payload))
    default:
      // other subscribed events (e.g. bot added) — acknowledge
      return Response.json({})
  }
}
