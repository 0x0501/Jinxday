/**
 * Feishu card JSON 2.0 builders for jinx-day.
 * Buttons use `behaviors: [{ type: 'callback', value }]` → `card.action.trigger` callbacks.
 */
type Template = 'blue' | 'green' | 'orange' | 'red' | 'grey' | 'turquoise' | 'purple'

export interface CardAction {
  action: 'swap.accept' | 'swap.decline' | 'swap.withdraw'
  swapId: string
}

function card(title: string, template: Template, elements: object[]) {
  return {
    schema: '2.0',
    config: { update_multi: true },
    header: { title: { tag: 'plain_text', content: title }, template },
    body: { elements },
  }
}

const md = (content: string) => ({ tag: 'markdown', content })

function button(text: string, type: string, value: CardAction, confirm?: string) {
  return {
    tag: 'button',
    type,
    text: { tag: 'plain_text', content: text },
    behaviors: [{ type: 'callback', value }],
    ...(confirm
      ? {
          confirm: {
            title: { tag: 'plain_text', content: '确认操作' },
            text: { tag: 'plain_text', content: confirm },
          },
        }
      : {}),
  }
}

/**
 * Escape text people typed (names, swap messages, reasons) before it goes into card markdown, so
 * it can't add links, mentions or formatting. Card markdown accepts HTML character references.
 */
export function mdText(v: string | null | undefined) {
  return String(v ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[&<>*_~`[\]()#\\|!]/g, (c) => `&#${c.charCodeAt(0)};`)
}

function openAppButton(appUrl: string | undefined) {
  if (!appUrl) return []
  return [
    {
      tag: 'button',
      type: 'default',
      text: { tag: 'plain_text', content: '打开排班' },
      behaviors: [{ type: 'open_url', default_url: appUrl }],
    },
  ]
}

export interface SwapCardInput {
  swapId: string
  requesterName: string
  targetName: string
  dateLabel: string
  /** If the requester gives their own rest day to the target in exchange. */
  exchangedDateLabel?: string | null
  message?: string | null
  appUrl?: string
}

function swapSummary(i: SwapCardInput, forTarget: boolean) {
  const lines = forTarget
    ? [
        `**${mdText(i.requesterName)}** 想与你换休：`,
        `- **${i.dateLabel}**：你改为 **上班**，${mdText(i.requesterName)} 休息`,
        i.exchangedDateLabel
          ? `- **${i.exchangedDateLabel}**：你改为 **休息**，${mdText(i.requesterName)} 上班`
          : `- 本周你的休息日将返还为 **排班调休 +1 天**（可另选休息日）`,
      ]
    : [
        `你向 **${mdText(i.targetName)}** 发起了换休：`,
        `- **${i.dateLabel}**：你休息，${mdText(i.targetName)} 上班`,
        ...(i.exchangedDateLabel
          ? [`- **${i.exchangedDateLabel}**：你上班，${mdText(i.targetName)} 休息`]
          : []),
      ]
  if (i.message) lines.push(`\n> ${mdText(i.message)}`)
  return lines.join('\n')
}

/** Card sent to the swap target with Accept / Decline. */
export function swapRequestCard(i: SwapCardInput) {
  return card('换休申请', 'blue', [
    md(swapSummary(i, true)),
    {
      tag: 'column_set',
      columns: [
        {
          tag: 'column',
          width: 'auto',
          elements: [
            button(
              '同意换休',
              'primary_filled',
              { action: 'swap.accept', swapId: i.swapId },
              `同意后 ${i.dateLabel} 你将上班，排班会自动同步到飞书考勤。`,
            ),
          ],
        },
        {
          tag: 'column',
          width: 'auto',
          elements: [button('拒绝', 'danger', { action: 'swap.decline', swapId: i.swapId })],
        },
        { tag: 'column', width: 'auto', elements: openAppButton(i.appUrl) },
      ],
    },
  ])
}

/** Card sent to the requester, with Withdraw while pending. */
export function swapRequesterCard(i: SwapCardInput) {
  return card('换休申请已发送', 'turquoise', [
    md(`${swapSummary(i, false)}\n\n等待 ${mdText(i.targetName)} 确认…`),
    {
      tag: 'column_set',
      columns: [
        {
          tag: 'column',
          width: 'auto',
          elements: [
            button(
              '撤回申请',
              'danger',
              { action: 'swap.withdraw', swapId: i.swapId },
              '确定撤回这次换休申请吗？',
            ),
          ],
        },
        { tag: 'column', width: 'auto', elements: openAppButton(i.appUrl) },
      ],
    },
  ])
}

type Viewer = 'requester' | 'target'
type FinalText = { title: string; template: Template; text: string }
/** Wording per outcome; where it differs, by who is reading (the requester or the target). */
const FINAL: Record<string, FinalText | Record<Viewer, FinalText>> = {
  accepted: {
    title: '换休已生效',
    template: 'green',
    text: '双方排班已更新，飞书考勤将按新排班提醒打卡。',
  },
  declined: {
    requester: { title: '换休被拒绝', template: 'orange', text: '对方拒绝了这次换休。' },
    target: { title: '已拒绝换休', template: 'grey', text: '你拒绝了这次换休。' },
  },
  withdrawn: {
    requester: { title: '换休已撤回', template: 'grey', text: '你撤回了这次换休。' },
    target: { title: '换休已撤回', template: 'grey', text: '申请人已撤回这次换休。' },
  },
  expired: { title: '换休已过期', template: 'grey', text: '日期已过，申请自动失效。' },
  failed: { title: '换休未能生效', template: 'red', text: '排班已发生变化，无法完成换休。' },
}

/** Terminal-state card used for both parties after accept/decline/withdraw/expire/fail. */
export function swapFinalCard(
  i: SwapCardInput,
  status: keyof typeof FINAL | string,
  viewer: Viewer,
  detail?: string,
) {
  const entry = FINAL[status] ?? FINAL.failed!
  const f = 'text' in entry ? entry : entry[viewer]
  return card(f.title, f.template, [
    md(
      `**${mdText(i.requesterName)}** ⇄ **${mdText(i.targetName)}** · ${i.dateLabel}${i.exchangedDateLabel ? ` / ${i.exchangedDateLabel}` : ''}`,
    ),
    md(detail ? `${f.text}\n${detail}` : f.text),
    ...openAppButton(i.appUrl),
  ])
}

export interface ScheduleChangeLine {
  dateLabel: string
  from: string
  to: string
}

/** Notification for admin adjustments / Free Days. */
export function scheduleChangedCard(opts: {
  title: string
  reason?: string | null
  lines: ScheduleChangeLine[]
  appUrl?: string
  template?: Template
}) {
  const body = opts.lines.map((l) => `- **${l.dateLabel}**：${l.from} → **${l.to}**`).join('\n')
  return card(opts.title, opts.template ?? 'blue', [
    md(body || '你的排班已更新。'),
    ...(opts.reason ? [md(`原因：${mdText(opts.reason)}`)] : []),
    ...openAppButton(opts.appUrl),
  ])
}

export function textCard(
  title: string,
  content: string,
  appUrl?: string,
  template: Template = 'blue',
) {
  return card(title, template, [md(content), ...openAppButton(appUrl)])
}
