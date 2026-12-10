import { describe, expect, test } from 'bun:test'
import {
  addDays,
  canTransition,
  checkStaffing,
  computeLedger,
  isoWeekday,
  planSwap,
  swapActorAllowed,
  toFeishuMonthDay,
  todayIn,
  validateRestRequest,
  weekStart,
  type DayStatus,
  type MemberDay,
  type PolicyRules,
} from '../src'

const flex: PolicyRules = {
  kind: 'flex_rest',
  allowedRestWeekdays: [1, 2, 3, 4, 5, 6, 7],
  restDaysPerWeek: 1,
}
// 2026-12-07 is a Monday
const MON = '2026-12-07'
const FRI = '2026-12-11'

describe('date', () => {
  test('weekday & week start', () => {
    expect(isoWeekday(MON)).toBe(1)
    expect(isoWeekday('2026-12-13')).toBe(7)
    expect(weekStart('2026-12-13')).toBe(MON)
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
  test('feishu month/day', () => {
    expect(toFeishuMonthDay('2026-12-05')).toEqual({ month: 202612, dayNo: 5 })
  })
  test('todayIn shanghai crosses UTC midnight', () => {
    expect(todayIn('Asia/Shanghai', new Date('2026-12-08T17:30:00Z'))).toBe('2026-12-09')
  })
})

describe('staffing', () => {
  const dept: MemberDay[] = [
    { employeeId: 'A', policyKind: 'flex_rest', status: 'work' },
    { employeeId: 'B', policyKind: 'flex_rest', status: 'work' },
    { employeeId: 'C', policyKind: 'flex_rest', status: 'rest' },
    { employeeId: 'F', policyKind: 'fixed_weekend' },
  ]
  test('fixed-weekend members count Mon–Fri only', () => {
    expect(checkStaffing(FRI, dept, 2, ['A']).onDutyAfter).toBe(2)
    expect(checkStaffing('2026-12-12', dept, 2, ['A']).onDutyAfter).toBe(1)
  })
})

describe('ledger', () => {
  test('worked 7 days → owed 1; comp rest consumes it; free day is not rest', () => {
    const r = computeLedger({
      policyStart: '2026-11-23',
      today: '2026-12-09',
      restDaysPerWeek: 1,
      // week of 11-23: no rest (owed +1); week of 11-30: rest on 12-02 (0)
      // current week: two rests booked (one extra)
      restDates: ['2026-12-02', '2026-12-08', '2026-12-10'],
      adjustments: [],
    })
    expect(r.settled).toBe(1)
    expect(r.committedExtra).toBe(1)
    expect(r.available).toBe(0)
  })
  test('partial first week not counted', () => {
    const r = computeLedger({
      policyStart: '2026-11-25',
      today: '2026-12-09',
      restDaysPerWeek: 1,
      restDates: [],
      adjustments: [2],
    })
    expect(r.weeks.map((w) => w.weekStart)).toEqual(['2026-11-30'])
    expect(r.available).toBe(3)
  })
})

function week(entries: Record<string, DayStatus>) {
  const m = new Map<string, DayStatus>()
  for (let i = 0; i < 7; i++) m.set(addDays(MON, i), 'work')
  for (const [k, v] of Object.entries(entries)) m.set(k, v)
  return m
}

describe('rest request', () => {
  const base = {
    employeeId: 'A',
    date: FRI,
    today: MON,
    policy: flex,
    ownWeek: week({}),
    availableBalance: 0,
    minOnDuty: 2,
  }
  test('understaffed returns swap candidates', () => {
    const d = validateRestRequest({
      ...base,
      department: [
        { employeeId: 'A', policyKind: 'flex_rest', status: 'work' },
        { employeeId: 'B', policyKind: 'flex_rest', status: 'work' },
        { employeeId: 'C', policyKind: 'flex_rest', status: 'rest' },
        { employeeId: 'D', policyKind: 'flex_rest', status: 'rest' },
      ],
    })
    expect(d.ok).toBe(false)
    if (!d.ok && d.code === 'understaffed') expect(d.swapCandidateIds).toEqual(['C', 'D'])
    else throw new Error('expected understaffed')
  })
  test('weekday not allowed', () => {
    const d = validateRestRequest({
      ...base,
      policy: { ...flex, allowedRestWeekdays: [1, 2, 3] },
      department: [],
    })
    expect(d.ok || d.code).toBe('weekday_not_allowed')
  })
  test('a 4-on/3-off rule allows three rests before touching balance', () => {
    const dept: MemberDay[] = [{ employeeId: 'A', policyKind: 'flex_rest', status: 'work' }]
    const policy = { ...flex, restDaysPerWeek: 3 }
    const third = validateRestRequest({
      ...base,
      policy,
      minOnDuty: 0,
      ownWeek: week({ '2026-12-08': 'rest', '2026-12-09': 'rest' }),
      department: dept,
    })
    expect(third.ok && !third.usesBalance).toBe(true)
    const fourth = validateRestRequest({
      ...base,
      policy,
      minOnDuty: 0,
      ownWeek: week({ '2026-12-08': 'rest', '2026-12-09': 'rest', '2026-12-10': 'rest' }),
      department: dept,
    })
    expect(fourth.ok || fourth.code).toBe('no_balance')
  })
  test('second rest in a week needs balance', () => {
    const dept: MemberDay[] = [{ employeeId: 'A', policyKind: 'flex_rest', status: 'work' }]
    const noBal = validateRestRequest({
      ...base,
      minOnDuty: 0,
      ownWeek: week({ [MON]: 'rest' }),
      department: dept,
    })
    expect(noBal.ok || noBal.code).toBe('no_balance')
    const withBal = validateRestRequest({
      ...base,
      minOnDuty: 0,
      availableBalance: 1,
      ownWeek: week({ [MON]: 'rest' }),
      department: dept,
    })
    expect(withBal.ok && withBal.usesBalance).toBe(true)
  })
  test('past date rejected', () => {
    const d = validateRestRequest({ ...base, date: '2026-12-01', department: [] })
    expect(d.ok || d.code).toBe('past_date')
  })
})

describe('swap', () => {
  test('simple swap on the same date', () => {
    const p = planSwap({
      requesterId: 'A',
      targetId: 'C',
      date: FRI,
      requesterWeek: week({}),
      targetWeek: week({ [FRI]: 'rest' }),
      targetAllowedWeekdays: flex.allowedRestWeekdays,
    })
    expect(p.ok && p.changes).toEqual([
      { employeeId: 'A', date: FRI, from: 'work', to: 'rest' },
      { employeeId: 'C', date: FRI, from: 'rest', to: 'work' },
    ])
  })
  test('exchange when requester already rests another day', () => {
    const p = planSwap({
      requesterId: 'A',
      targetId: 'C',
      date: FRI,
      requesterWeek: week({ [MON]: 'rest' }),
      targetWeek: week({ [FRI]: 'rest' }),
      targetAllowedWeekdays: flex.allowedRestWeekdays,
    })
    expect(p.ok && p.exchangedDate).toBe(MON)
    expect(p.ok && p.changes.length).toBe(4)
  })
  test('stale swap rejected', () => {
    const p = planSwap({
      requesterId: 'A',
      targetId: 'C',
      date: FRI,
      requesterWeek: week({}),
      targetWeek: week({}),
      targetAllowedWeekdays: [1],
    })
    expect(p.ok || p.reason).toBe('target_not_resting')
  })
  test('state machine', () => {
    expect(canTransition('pending', 'accepted')).toBe(true)
    expect(canTransition('declined', 'accepted')).toBe(false)
    expect(swapActorAllowed('withdrawn', 'target')).toBe(false)
    expect(swapActorAllowed('accepted', 'target')).toBe(true)
  })
})
