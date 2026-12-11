import { feishuConfigFromEnv, type FeishuConfig } from './config'
import { FeishuHttp } from './http'
import { AttendanceApi } from './attendance'
import { ContactApi } from './contact'
import { ImApi } from './im'
import { ApprovalApi } from './approval'

export * from './config'
export * from './http'
export * from './attendance'
export * from './contact'
export * from './im'
export * from './approval'
export * from './cards'
export * from './oauth'
export * from './webhook'

export class Feishu {
  readonly http: FeishuHttp
  readonly attendance: AttendanceApi
  readonly contact: ContactApi
  readonly im: ImApi
  readonly approval: ApprovalApi
  constructor(readonly cfg: FeishuConfig = feishuConfigFromEnv()) {
    this.http = new FeishuHttp(cfg)
    this.attendance = new AttendanceApi(this.http, cfg.attendanceOperatorId)
    this.contact = new ContactApi(this.http)
    this.im = new ImApi(this.http)
    this.approval = new ApprovalApi(this.http)
  }
}
