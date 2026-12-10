import type { FeishuHttp } from './http'

export interface FeishuDepartment {
  open_department_id: string
  department_id?: string
  name: string
  parent_department_id?: string
}

export interface FeishuUser {
  user_id: string
  open_id: string
  /** Only present when the app may read basic user info (contact:user.base:readonly). */
  name?: string
  en_name?: string
  /** 别名: what Feishu shows instead of the name when set. */
  nickname?: string
  avatar?: { avatar_72?: string; avatar_240?: string }
  department_ids?: string[]
}

export class ContactApi {
  constructor(private readonly http: FeishuHttp) {}

  /** All departments under root (recursive). */
  async listDepartments(): Promise<FeishuDepartment[]> {
    const out: FeishuDepartment[] = []
    for await (const d of this.http.paginate<FeishuDepartment>(
      '/open-apis/contact/v3/departments/0/children',
      {
        department_id_type: 'open_department_id',
        fetch_child: true,
        page_size: 50,
      },
    ))
      out.push(d)
    return out
  }

  async listUsersInDepartment(openDepartmentId: string): Promise<FeishuUser[]> {
    const out: FeishuUser[] = []
    for await (const u of this.http.paginate<FeishuUser>(
      '/open-apis/contact/v3/users/find_by_department',
      {
        department_id: openDepartmentId,
        department_id_type: 'open_department_id',
        user_id_type: 'user_id',
        page_size: 50,
      },
    ))
      out.push(u)
    return out
  }
}
