import type { ISODate } from '@jinx/core'
import type { FeishuHttp } from './http'

/** A widget of an approval definition's form (GET /approval/v4/approvals/:code → form). */
export interface ApprovalWidget {
  id: string
  name: string
  type: string
  required?: boolean
  /** single-choice options: `value` is what an instance submits, `text` what people see */
  options?: { value: string; text: string }[]
}

export type ApprovalAction = 'rest' | 'swap' | 'free_day'

/** How a single-choice option is recognised for each action ("休息 (rest)", "换休", "Free Day"…). */
const OPTION_MATCH: Record<ApprovalAction, RegExp> = {
  rest: /休息|\brest\b/i,
  swap: /换休|\bswap\b/i,
  free_day: /福利|free\s*day/i,
}
const ACTION_ZH: Record<ApprovalAction, string> = { rest: '休息', swap: '换休', free_day: '福利假' }

/** Option lists come back under different keys depending on the widget's age. */
function parseOptions(w: Record<string, unknown>): ApprovalWidget['options'] {
  const raw = [w.option, w.options, w.value].find(Array.isArray) as
    | Record<string, unknown>[]
    | undefined
  const opts = raw
    ?.map((o) => ({ value: String(o.value ?? o.key ?? ''), text: String(o.text ?? o.name ?? '') }))
    .filter((o) => o.value && o.text)
  return opts?.length ? opts : undefined
}

const CHOICE = new Set(['radio', 'radioV2'])

/** Whether the form has a single-choice field that tells the workflow which action this is. */
export function hasTypeField(widgets: ApprovalWidget[]) {
  return widgets.some((w) => CHOICE.has(w.type) && w.options?.length)
}

export interface ApprovalDefinition {
  name: string
  widgets: ApprovalWidget[]
}

export type InstanceStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELED'
  | 'DELETED'
  | 'REVERTED'
  | 'OVERTIME_CLOSE'
  | 'OVERTIME_RECOVER'

/** What Jinx Day knows about a request, used to fill whichever widgets the admin's form has. */
export interface ApprovalFill {
  /** picks the matching option in single-choice fields (申请类型) */
  action: ApprovalAction
  date: ISODate
  /** One-paragraph description; goes into text widgets. */
  text: string
  timeZone: string
}

type FormValue = { id: string; type: string; value: unknown }

/** UTC offset of `timeZone` on `date`, as "+08:00". */
function offsetOf(date: ISODate, timeZone: string) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${date}T12:00:00Z`))
    .find((p) => p.type === 'timeZoneName')!.value
  const m = /GMT([+-]\d{2}):?(\d{2})?/.exec(name)
  return m ? `${m[1]}:${m[2] ?? '00'}` : '+00:00'
}

/** Widgets that only display text and take no value. */
const DISPLAY_ONLY = new Set(['text'])

/**
 * Fill an approval form from Jinx Day's data: date widgets get the day, a date range covers
 * the whole day, text widgets get the description. Optional widgets of other types are left
 * empty; a required one makes the form unfillable, and its name is reported.
 */
export function buildApprovalForm(
  widgets: ApprovalWidget[],
  fill: ApprovalFill,
): { ok: true; form: FormValue[] } | { ok: false; unfillable: string[] } {
  const off = offsetOf(fill.date, fill.timeZone)
  const form: FormValue[] = []
  const unfillable: string[] = []
  for (const w of widgets) {
    if (DISPLAY_ONLY.has(w.type)) continue
    switch (w.type) {
      case 'input':
      case 'textarea':
        form.push({ id: w.id, type: w.type, value: fill.text })
        break
      case 'date':
        form.push({ id: w.id, type: w.type, value: `${fill.date}T00:00:00${off}` })
        break
      case 'dateInterval':
        form.push({
          id: w.id,
          type: w.type,
          value: {
            start: `${fill.date}T00:00:00${off}`,
            end: `${fill.date}T23:59:59${off}`,
            interval: 1,
          },
        })
        break
      case 'radio':
      case 'radioV2': {
        // an option counts only if it names this action and no other ("福利假（全员休息）" isn't rest)
        const opt = w.options?.find(
          (o) =>
            OPTION_MATCH[fill.action].test(o.text) &&
            !(Object.keys(OPTION_MATCH) as ApprovalAction[]).some(
              (k) => k !== fill.action && OPTION_MATCH[k].test(o.text),
            ),
        )
        if (opt) form.push({ id: w.id, type: w.type, value: opt.value })
        else if (w.required) unfillable.push(`${w.name}（缺少「${ACTION_ZH[fill.action]}」选项）`)
        break
      }
      default:
        if (w.required) unfillable.push(w.name)
    }
  }
  return unfillable.length ? { ok: false, unfillable } : { ok: true, form }
}

/** Feishu Approval v4: definitions, instances and event subscriptions. */
export class ApprovalApi {
  constructor(private http: FeishuHttp) {}

  async getDefinition(approvalCode: string): Promise<ApprovalDefinition> {
    const { data } = await this.http.request<{ approval_name: string; form: string }>(
      'GET',
      `/open-apis/approval/v4/approvals/${encodeURIComponent(approvalCode)}`,
    )
    const widgets = (JSON.parse(data.form || '[]') as Record<string, unknown>[]).map((w) => ({
      id: String(w.id),
      name: String(w.name ?? ''),
      type: String(w.type),
      required: Boolean(w.required),
      options: parseOptions(w),
    }))
    return { name: data.approval_name, widgets }
  }

  /** Turn on approval_instance events for this definition. Already subscribed counts as success. */
  async subscribe(approvalCode: string) {
    try {
      await this.http.request(
        'POST',
        `/open-apis/approval/v4/approvals/${encodeURIComponent(approvalCode)}/subscribe`,
      )
    } catch (e) {
      if ((e as { code?: number }).code !== 1390007) throw e
    }
  }

  /** `uuid` makes creation idempotent: the same uuid never creates a second instance. */
  async createInstance(input: {
    approvalCode: string
    userId: string
    form: FormValue[]
    uuid: string
  }): Promise<string> {
    const { data } = await this.http.request<{ instance_code: string }>(
      'POST',
      '/open-apis/approval/v4/instances',
      {
        body: {
          approval_code: input.approvalCode,
          user_id: input.userId,
          form: JSON.stringify(input.form),
          uuid: input.uuid,
        },
      },
    )
    return data.instance_code
  }

  async getInstanceStatus(instanceCode: string): Promise<InstanceStatus> {
    const { data } = await this.http.request<{ status: InstanceStatus }>(
      'GET',
      `/open-apis/approval/v4/instances/${encodeURIComponent(instanceCode)}`,
    )
    return data.status
  }

  /** Withdraw a pending instance; the definition must allow withdrawing (允许撤销审批中的申请). */
  async cancelInstance(approvalCode: string, instanceCode: string, userId: string) {
    await this.http.request('POST', '/open-apis/approval/v4/instances/cancel', {
      query: { user_id_type: 'user_id' },
      body: { approval_code: approvalCode, instance_code: instanceCode, user_id: userId },
    })
  }
}
