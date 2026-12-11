import { db } from '@jinx/db'
import { expireStaleApprovals, pendingInstanceCodes } from '../services/approval'
import { enqueue } from '../services/jobs'
import { expireStaleSwaps, generateHorizon } from '../services/schedule'
import { pruneJobs, tick } from './process'

const POLL_MS = Number(process.env.WORKER_POLL_MS ?? 2000)
const HOUSEKEEPING_MS = 15 * 60_000
// Feishu events report approval results right away; this catches any that were missed
const APPROVAL_POLL_MS = 5 * 60_000
let lastHousekeeping = 0
let lastApprovalPoll = 0
let stopping = false

async function housekeeping() {
  const created = await generateHorizon()
  const expired = await expireStaleSwaps()
  const expiredApprovals = await expireStaleApprovals()
  const pruned = await pruneJobs()
  if (created || expired || expiredApprovals || pruned)
    console.log(
      `[worker] housekeeping: generated ${created} cells, expired ${expired} swaps and ${expiredApprovals} approvals, pruned ${pruned} old jobs`,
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
