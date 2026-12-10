export interface FeishuConfig {
  appId: string
  appSecret: string
  /** Event & callback "Encrypt Key" (optional but recommended). */
  encryptKey?: string
  /** Event & callback "Verification Token". */
  verificationToken?: string
  /** open.feishu.cn (Feishu) or open.larksuite.com (Lark). */
  baseUrl: string
  /** Account/authorize host: accounts.feishu.cn or accounts.larksuite.com. */
  accountsUrl: string
  /** Attendance operator (employee_id). Needed unless "API access" is enabled in the attendance console. */
  attendanceOperatorId?: string
}

export function feishuConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): FeishuConfig {
  const appId = env.FEISHU_APP_ID ?? ''
  const appSecret = env.FEISHU_APP_SECRET ?? ''
  const isLark = env.FEISHU_DOMAIN === 'lark'
  return {
    appId,
    appSecret,
    encryptKey: env.FEISHU_ENCRYPT_KEY || undefined,
    verificationToken: env.FEISHU_VERIFICATION_TOKEN || undefined,
    baseUrl: isLark ? 'https://open.larksuite.com' : 'https://open.feishu.cn',
    accountsUrl: isLark ? 'https://accounts.larksuite.com' : 'https://accounts.feishu.cn',
    attendanceOperatorId: env.FEISHU_ATTENDANCE_OPERATOR_ID || undefined,
  }
}

export function isFeishuConfigured(cfg: FeishuConfig): boolean {
  return Boolean(cfg.appId && cfg.appSecret)
}
