import { jobs, type DbOrTx } from '@jinx/db'
import type { ISODate } from '@jinx/core'

export type JobPayloads = {
  'feishu.sync': { items: { employeeId: string; date: ISODate }[] }
  'swap.created': { swapId: string }
  'swap.final': { swapId: string; detail?: string }
  'approval.submit': { requestId: string }
  'approval.cancel': { requestId: string }
  'approval.sync': { instanceCode: string }
  'notify.text': {
    employeeId: string
    title: string
    content: string
    template?: 'blue' | 'green' | 'grey' | 'orange' | 'red'
  }
  'notify.schedule_changed': {
    employeeId: string
    title: string
    reason?: string | null
    lines: { date: ISODate; from: string | null; to: string | null }[]
  }
}
export type JobKind = keyof JobPayloads

export async function enqueue<K extends JobKind>(
  tx: DbOrTx,
  kind: K,
  payload: JobPayloads[K],
  runAt?: Date,
) {
  await tx.insert(jobs).values({ kind, payload, runAt: runAt ?? new Date() })
}
