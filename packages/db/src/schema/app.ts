import { sql } from 'drizzle-orm'
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { user } from './auth'

export const policyKind = pgEnum('policy_kind', ['flex_rest', 'fixed_weekend'])
export const dayStatus = pgEnum('day_status', ['work', 'rest', 'free'])
export const daySource = pgEnum('day_source', [
  'generated',
  'employee',
  'swap',
  'admin',
  'free_day',
  'holiday',
])
export const employeeRole = pgEnum('employee_role', ['employee', 'admin'])
export const swapStatus = pgEnum('swap_status', [
  'pending',
  'accepted',
  'declined',
  'withdrawn',
  'expired',
  'failed',
])
export const approvalKind = pgEnum('approval_kind', ['rest', 'swap', 'free_day'])
export const approvalStatus = pgEnum('approval_status', [
  'pending',
  'approved',
  'rejected',
  'canceled',
  'expired',
  'failed',
])
export const jobStatus = pgEnum('job_status', ['pending', 'running', 'done', 'failed'])
/**
 * How a flexible rule treats public holidays.
 * `off`: holidays are ordinary days. `default`: holiday breaks are rest days and their statutory
 * days are credited, so only the statutory days are extra. `banked`: people work as scheduled and
 * the statutory days are credited for later.
 */
export const holidayMode = pgEnum('holiday_mode', ['off', 'default', 'banked'])
export const calendarDayKind = pgEnum('calendar_day_kind', ['holiday', 'workday'])

/** Attendance policy ↔ Feishu attendance group. */
export const policies = pgTable('policies', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  kind: policyKind().notNull(),
  /** Feishu attendance group id (排班制 for flex_rest, 固定班制 for fixed_weekend). */
  feishuGroupId: text(),
  /** Feishu shift used for scheduled workdays (flex_rest only). */
  feishuShiftId: text(),
  allowedRestWeekdays: integer()
    .array()
    .notNull()
    .default(sql`'{1,2,3,4,5,6,7}'`),
  restDaysPerWeek: integer().notNull().default(1),
  /** Public holidays (flex_rest only). */
  holidayMode: holidayMode().notNull().default('off'),
  /** How many weeks ahead the generator pre-fills workdays. */
  horizonWeeks: integer().notNull().default(4),
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp({ withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
})

export const departments = pgTable('departments', {
  /** Feishu open_department_id ("0" = root). */
  id: text().primaryKey(),
  name: text().notNull(),
  parentId: text(),
  /** Minimum on-duty headcount per day. 0 = no constraint. */
  minOnDuty: integer().notNull().default(0),
  /** Optional per-ISO-weekday overrides: index 0 = Monday. null entries fall back to minOnDuty. */
  minOnDutyByWeekday: jsonb().$type<(number | null)[]>(),
  updatedAt: timestamp({ withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
})

export const employees = pgTable(
  'employees',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Feishu user_id (= attendance employee_id). Required for attendance APIs. */
    feishuUserId: text().notNull().unique(),
    feishuOpenId: text().unique(),
    name: text().notNull(),
    avatarUrl: text(),
    departmentId: text().references(() => departments.id, { onDelete: 'set null' }),
    policyId: uuid().references(() => policies.id, { onDelete: 'set null' }),
    /** First day on the current policy — ledger starts counting from here. */
    policySince: date({ mode: 'string' }),
    role: employeeRole().notNull().default('employee'),
    active: boolean().notNull().default(true),
    userId: text().references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    index('employees_department_idx').on(t.departmentId),
    index('employees_policy_idx').on(t.policyId),
  ],
)

/** One row per (employee, date) that has been scheduled. Absent row = unscheduled. */
export const scheduleDays = pgTable(
  'schedule_days',
  {
    employeeId: uuid()
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    date: date({ mode: 'string' }).notNull(),
    status: dayStatus().notNull(),
    source: daySource().notNull(),
    /** For free days: the status before the Free Day, so removing it can restore. */
    statusBeforeFree: dayStatus(),
    note: text(),
    updatedAt: timestamp({ withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.employeeId, t.date] }),
    index('schedule_days_date_idx').on(t.date),
  ],
)

/** Immutable audit trail of every schedule change. */
export const scheduleEvents = pgTable(
  'schedule_events',
  {
    id: uuid().primaryKey().defaultRandom(),
    employeeId: uuid()
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    date: date({ mode: 'string' }).notNull(),
    fromStatus: dayStatus(),
    toStatus: dayStatus(),
    source: daySource().notNull(),
    actorEmployeeId: uuid().references(() => employees.id, { onDelete: 'set null' }),
    reason: text(),
    swapId: uuid(),
    freeDayId: uuid(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('schedule_events_employee_idx').on(t.employeeId, t.date)],
)

export const swapRequests = pgTable(
  'swap_requests',
  {
    id: uuid().primaryKey().defaultRandom(),
    requesterId: uuid()
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    targetId: uuid()
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    /** Date the requester wants off; target currently rests on it. */
    date: date({ mode: 'string' }).notNull(),
    status: swapStatus().notNull().default('pending'),
    message: text(),
    /** Date exchanged back to the target (requester's previous rest day), if any. */
    exchangedDate: date({ mode: 'string' }),
    failureReason: text(),
    /** Feishu message ids of the interactive cards (target's card, requester's status card). */
    targetMessageId: text(),
    requesterMessageId: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    respondedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index('swap_requests_target_idx').on(t.targetId, t.status),
    index('swap_requests_requester_idx').on(t.requesterId, t.status),
    // one pending swap per requester+date+target
    uniqueIndex('swap_requests_pending_uq')
      .on(t.requesterId, t.targetId, t.date)
      .where(sql`status = 'pending'`),
  ],
)

export const freeDays = pgTable(
  'free_days',
  {
    id: uuid().primaryKey().defaultRandom(),
    policyId: uuid()
      .notNull()
      .references(() => policies.id, { onDelete: 'cascade' }),
    date: date({ mode: 'string' }).notNull(),
    reason: text().notNull(),
    createdBy: uuid().references(() => employees.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('free_days_policy_date_uq').on(t.policyId, t.date)],
)

/**
 * A request sent through a Feishu approval workflow. Rest and Free Day requests change the
 * schedule only once approved; swap records are notifications for an already-applied swap.
 */
export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: uuid().primaryKey().defaultRandom(),
    kind: approvalKind().notNull(),
    status: approvalStatus().notNull().default('pending'),
    /** Who submits it in Feishu: the employee (rest, swap) or the admin (Free Day). */
    employeeId: uuid()
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    date: date({ mode: 'string' }).notNull(),
    /** Free Day: the rule whose members get the day. */
    policyId: uuid().references(() => policies.id, { onDelete: 'cascade' }),
    swapId: uuid().references(() => swapRequests.id, { onDelete: 'cascade' }),
    reason: text(),
    /** Definition used, kept so a later settings change doesn't affect requests in flight. */
    approvalCode: text().notNull(),
    instanceCode: text().unique(),
    failureReason: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index('approval_requests_status_idx').on(t.status),
    uniqueIndex('approval_requests_rest_pending_uq')
      .on(t.employeeId, t.date)
      .where(sql`kind = 'rest' and status = 'pending'`),
    uniqueIndex('approval_requests_free_day_pending_uq')
      .on(t.policyId, t.date)
      .where(sql`kind = 'free_day' and status = 'pending'`),
  ],
)

/**
 * 排班调休 adjustments (days): made by an admin, credited for a public holiday, or balancing an
 * extra rest day an admin gave, so it doesn't come out of the employee's balance.
 */
export const ledgerAdjustments = pgTable(
  'ledger_adjustments',
  {
    id: uuid().primaryKey().defaultRandom(),
    employeeId: uuid()
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    days: integer().notNull(),
    reason: text().notNull(),
    /** Counts toward this date's year; balances start at 0 each year. */
    effectiveOn: date({ mode: 'string' })
      .notNull()
      .default(sql`current_date`),
    /** First day of the holiday break this credits, so a break is credited once. */
    holidayStart: date({ mode: 'string' }),
    /** The extra rest day an admin gave; the credit goes when that day stops being a rest day. */
    restDate: date({ mode: 'string' }),
    createdBy: uuid().references(() => employees.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('ledger_adjustments_holiday_uq')
      .on(t.employeeId, t.holidayStart)
      .where(sql`holiday_start is not null`),
    uniqueIndex('ledger_adjustments_rest_date_uq')
      .on(t.employeeId, t.restDate)
      .where(sql`rest_date is not null`),
  ],
)

/** China's public holiday calendar: holidays and 补班 days, refreshed daily by the worker. */
export const calendarDays = pgTable('calendar_days', {
  date: date({ mode: 'string' }).primaryKey(),
  kind: calendarDayKind().notNull(),
  name: text().notNull(),
  statutoryDays: integer().notNull(),
})

/** Transactional outbox: Feishu shift sync + bot notifications, processed by the worker. */
export const jobs = pgTable(
  'jobs',
  {
    id: uuid().primaryKey().defaultRandom(),
    kind: text().notNull(),
    payload: jsonb().notNull(),
    status: jobStatus().notNull().default('pending'),
    attempts: integer().notNull().default(0),
    runAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    lastError: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [index('jobs_pending_idx').on(t.status, t.runAt)],
)

/** Key/value settings editable by admins (e.g. Feishu ids discovered at setup). */
export const settings = pgTable('settings', {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  updatedAt: timestamp({ withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
})
