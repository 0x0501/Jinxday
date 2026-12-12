import { db } from '@jinx/db'
import { expireStaleApprovals, pendingInstanceCodes } from '../services/approval'
import { enqueue } from '../services/jobs'
import { applyHolidays, refreshCalendar } from '../services/holidays'
import { expireStaleSwaps, generateHorizon } from '../services/schedule'
import { pruneJobs, tick } from './process'

const POLL_MS = Number(process.env.WORKER_POLL_MS ?? 2000)
const HOUSEKEEPING_MS = 15 * 60_000
// Feishu events report approval results right away; this catches any that were missed
const APPROVAL_POLL_MS = 5 * 60_000
// the State Council publishes next year's holidays around November; daily is plenty
const CALENDAR_MS = 24 * 3600_000
let lastCalendar = 0
let lastHousekeeping = 0
let lastApprovalPoll = 0
let stopping = false

async function housekeeping() {
  if (Date.now() - lastCalendar > CALENDAR_MS) {
    try {
      const n = await refreshCalendar()
      lastCalendar = Date.now()
      console.log(`[worker] holiday calendar: ${n} days`)
    } catch (e) {
      // keep the stored calendar; try again next pass
      console.error('[worker] holiday calendar refresh failed:', (e as Error).message)
    }
  }
  const created = await generateHorizon()
  const holidays = await applyHolidays()
  const expired = await expireStaleSwaps()
  const expiredApprovals = await expireStaleApprovals()
  const pruned = await pruneJobs()
  if (created || holidays.credited || holidays.changed || expired || expiredApprovals || pruned)
    console.log(
      `[worker] housekeeping: generated ${created} cells, holidays credited ${holidays.credited} and changed ${holidays.changed} days, expired ${expired} swaps and ${expiredApprovals} approvals, pruned ${pruned} old jobs`,
    )
}

async function pollApprovals() {
  const codes = await pendingInstanceCodes()
  if (codes.length)
    await db.transaction(async (tx) => {
      for (const instanceCode of codes) await enqueue(tx, 'approval.sync', { instanceCode })
    })
}

async function loop() {
  console.log(`[worker] started (poll ${POLL_MS}ms)`)
  while (!stopping) {
    try {
      if (Date.now() - lastHousekeeping > HOUSEKEEPING_MS) {
        lastHousekeeping = Date.now()
        await housekeeping()
      }
      if (Date.now() - lastApprovalPoll > APPROVAL_POLL_MS) {
        lastApprovalPoll = Date.now()
        await pollApprovals()
      }
      const n = await tick()
      if (n > 0) continue
    } catch (e) {
      console.error('[worker] error', e)
    }
    await Bun.sleep(POLL_MS)
  }
  process.exit(0)
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => (stopping = true))
void loop()
