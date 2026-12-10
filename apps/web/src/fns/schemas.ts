import { z } from 'zod'

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid date')
export const range = z.object({ from: isoDate, to: isoDate })
export const dayStatus = z.enum(['work', 'rest', 'free'])
