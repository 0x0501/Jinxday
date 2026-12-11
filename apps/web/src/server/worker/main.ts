import { expireStaleSwaps, generateHorizon } from '../services/schedule'
import { pruneJobs, tick } from './process'

const POLL_MS = Number(process.env.WORKER_POLL_MS ?? 2000)
const HOUSEKEEPING_MS = 15 * 60_000
let lastHousekeeping = 0
let stopping = false

async function housekeeping() {
  const created = await generateHorizon()
  const expired = await expireStaleSwaps()
  const pruned = await pruneJobs()
  if (created || expired || pruned)
    console.log(
      `[worker] housekeeping: generated ${created} cells, expired ${expired} swaps, pruned ${pruned} old jobs`,
    )
}

async function loop() {
  console.log(`[worker] started (poll ${POLL_MS}ms)`)
  while (!stopping) {
    try {
      if (Date.now() - lastHousekeeping > HOUSEKEEPING_MS) {
        lastHousekeeping = Date.now()
        await housekeeping()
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
