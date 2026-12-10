import { Feishu, isFeishuConfigured } from '@jinx/feishu'
import { env } from '../env'

const g = globalThis as unknown as { __jinxFeishu?: Feishu }
export const feishu = (g.__jinxFeishu ??= new Feishu(env.feishu))
export const feishuEnabled = () => isFeishuConfigured(env.feishu)
