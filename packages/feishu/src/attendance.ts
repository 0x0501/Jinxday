import { toFeishuMonthDay, type ISODate } from '@jinx/core'
import type { FeishuHttp } from './http'

/** One schedule cell to push to Feishu. `shiftId: '0'` = rest; `clear` = remove scheduling. */
export interface ShiftCell {
  groupId: string
  userId: string
  date: ISODate
  shiftId: string | null
}

export interface BatchResult {
  ok: ShiftCell[]
  /** Cells Feishu silently rejected (code 0 but listed in msg) — usually user not in that group on that date. */
  rejected: ShiftCell[]
  rawMsg: string
}

const BATCH = 50

/**
 * Feishu returns `code: 0` with msg like `{"abd754f7":["20210121"]}` for invalid person/date pairs.
 * Parse that defensively; anything that isn't a JSON object is treated as "no rejections".
 */
export function parseRejectedMsg(msg: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  const start = msg.indexOf('{')
  if (start < 0) return out
  try {
    const parsed = JSON.parse(msg.slice(start)) as Record<string, unknown>
    for (const [user, dates] of Object.entries(parsed)) {
      if (Array.isArray(dates))
        out.set(user, new Set(dates.map((d) => String(d).replace(/-/g, ''))))
    }
  } catch {
    // not structured — ignore
  }
  return out
}

export class AttendanceApi {
  constructor(
    private readonly http: FeishuHttp,
    private readonly operatorId?: string,
  ) {}

  /** POST /attendance/v1/user_daily_shifts/batch_create — chunked to 50 rows. */
  async batchCreateShifts(cells: ShiftCell[]): Promise<BatchResult> {
    const result: BatchResult = { ok: [], rejected: [], rawMsg: '' }
    for (let i = 0; i < cells.length; i += BATCH) {
      const chunk = cells.slice(i, i + BATCH)
      const { msg } = await this.http.request(
        'POST',
        '/open-apis/attendance/v1/user_daily_shifts/batch_create',
        {
          query: { employee_type: 'employee_id' },
          body: {
            user_daily_shifts: chunk.map((c) => {
              const { month, dayNo } = toFeishuMonthDay(c.date)
              return c.shiftId === null
                ? {
                    group_id: c.groupId,
                    shift_id: '0',
                    month,
                    user_id: c.userId,
                    day_no: dayNo,
                    is_clear_schedule: true,
                  }
                : {
                    group_id: c.groupId,
                    shift_id: c.shiftId,
                    month,
                    user_id: c.userId,
                    day_no: dayNo,
                  }
            }),
            ...(this.operatorId ? { operator_id: this.operatorId } : {}),
          },
        },
      )
      result.rawMsg += msg
      const rejected = parseRejectedMsg(msg)
      for (const c of chunk) {
        const ymd = c.date.replace(/-/g, '')
        if (rejected.get(c.userId)?.has(ymd)) result.rejected.push(c)
        else result.ok.push(c)
      }
    }
    return result
  }

  /** POST /attendance/v1/user_daily_shifts/query (max 31 days per call). */
  async queryShifts(userIds: string[], from: ISODate, to: ISODate) {
    const { data } = await this.http.request<{
      user_daily_shifts?: {
        group_id: string
        shift_id: string
        month: number
        user_id: string
        day_no: number
      }[]
    }>('POST', '/open-apis/attendance/v1/user_daily_shifts/query', {
      query: { employee_type: 'employee_id' },
      body: {
        user_ids: userIds,
        check_date_from: Number(from.replace(/-/g, '')),
        check_date_to: Number(to.replace(/-/g, '')),
      },
    })
    return data?.user_daily_shifts ?? []
  }

  async listGroups() {
    const out: { group_id: string; group_name: string }[] = []
    for await (const g of this.http.paginate<{ group_id: string; group_name: string }>(
      '/open-apis/attendance/v1/groups',
      { page_size: 50 },
      'group_list',
    ))
      out.push(g)
    return out
  }

  async getGroup(groupId: string) {
    const { data } = await this.http.request<{
      group_id: string
      group_name: string
      group_type: number
    }>('GET', `/open-apis/attendance/v1/groups/${groupId}`, {
      query: { employee_type: 'employee_id', dept_type: 'open_id' },
    })
    return data
  }

  /** GET /attendance/v1/groups/:id/list_user — Feishu user_ids (employee_id) in the group. */
  async listGroupUserIds(groupId: string): Promise<string[]> {
    const ids: string[] = []
    let pageToken: string | undefined
    do {
      const { data } = await this.http.request<{
        users?: { user_id: string }[]
        items?: { user_id: string }[]
        page_token?: string
        has_more?: boolean
      }>('GET', `/open-apis/attendance/v1/groups/${groupId}/list_user`, {
        query: {
          employee_type: 'employee_id',
          dept_type: 'open_id',
          member_clock_type: 1,
          page_size: 50,
          page_token: pageToken,
        },
      })
      for (const u of data?.users ?? data?.items ?? []) ids.push(u.user_id)
      pageToken = data?.has_more ? data.page_token : undefined
    } while (pageToken)
    return ids
  }

  /** POST /attendance/v1/shifts/query?shift_name= */
  async findShiftByName(name: string) {
    const { data } = await this.http.request<{ shift_id: string; shift_name: string }>(
      'POST',
      '/open-apis/attendance/v1/shifts/query',
      { query: { shift_name: name } },
    )
    return data
  }

  async listShifts() {
    const out: { shift_id: string; shift_name: string }[] = []
    for await (const s of this.http.paginate<{ shift_id: string; shift_name: string }>(
      '/open-apis/attendance/v1/shifts',
      { page_size: 50 },
      'shift_list',
    ))
      out.push(s)
    return out
  }

  /**
   * Read-only: Feishu-native approvals (overtime etc.) for display next to our 排班调休 ledger.
   * Range must be ≤ 30 days. We never write overtime — it stays in Feishu.
   */
  async queryApprovals(userIds: string[], from: ISODate, to: ISODate) {
    const { data } = await this.http.request<{
      user_approvals?: {
        user_id: string
        date: string
        overtime_works?: {
          duration: number
          unit: number
          category: number
          type: number
          start_time: string
          end_time: string
        }[]
        leaves?: {
          uniq_id?: string
          duration: number
          unit: number
          start_time: string
          end_time: string
          i18n_names?: Record<string, string>
        }[]
      }[]
    }>('POST', '/open-apis/attendance/v1/user_approvals/query', {
      query: { employee_type: 'employee_id' },
      body: {
        user_ids: userIds,
        check_date_from: Number(from.replace(/-/g, '')),
        check_date_to: Number(to.replace(/-/g, '')),
        status: 2,
      },
    })
    return data?.user_approvals ?? []
  }
}
