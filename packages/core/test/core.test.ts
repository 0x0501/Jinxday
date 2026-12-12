import { describe, expect, test } from 'bun:test'
import {
  addDays,
  canTransition,
  checkStaffing,
  companyCalendar,
  computeLedger,
  holidayBreaks,
  isoWeekday,
  NO_HOLIDAYS,
  parseChineseDays,
  weekYear,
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
    expect(checkStaffing(FRI, dept, 2, ['A'], NO_HOLIDAYS).onDutyAfter).toBe(2)
    expect(checkStaffing('2026-12-12', dept, 2, ['A'], NO_HOLIDAYS).onDutyAfter).toBe(1)
  })
  test('fixed-weekend members are off on holidays and in on 补班 days', () => {
    const cal = companyCalendar(parseChineseDays(CN))
    // Fri 2027-02-05 is 春节; Sun 2027-01-31 is 补班
    expect(checkStaffing('2027-02-05', dept, 2, ['A'], cal).onDutyAfter).toBe(1)
    expect(checkStaffing('2027-01-31', dept, 2, ['A'], cal).onDutyAfter).toBe(2)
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
      adjustments: [{ days: 2, date: '2026-12-01' }],
    })
    expect(r.weeks.map((w) => w.weekStart)).toEqual(['2026-11-30'])
    expect(r.available).toBe(3)
  })
})

describe('ledger year', () => {
  test("rest booked in next year's weeks is limited by next year's balance", () => {
    const base = { policyStart: '2026-06-01', today: '2026-12-20', restDaysPerWeek: 1 }
    // one rest in the week of 2027-01-04 is the weekly rest: nothing to spare for a second
    const one = computeLedger({ ...base, year: 2027, restDates: ['2027-01-05'], adjustments: [] })
    expect(one.available).toBe(0)
    // a 2027 credit pays for one extra
    const credited = computeLedger({
      ...base,
      year: 2027,
      restDates: ['2027-01-05', '2027-01-06'],
      adjustments: [{ days: 1, date: '2027-01-04' }],
    })
    expect(credited.available).toBe(0)
    expect(credited.settled).toBe(0)
  })
  test('a week belongs to the year of its Thursday', () => {
    expect(weekYear('2026-12-28')).toBe(2026) // Thu 2026-12-31
    expect(weekYear('2027-01-03')).toBe(2026)
    expect(weekYear('2027-01-04')).toBe(2027)
    expect(weekYear('2025-12-29')).toBe(2026) // Thu 2026-01-01
  })
  test('the balance starts at 0 each year, debts included', () => {
    const base = { policyStart: '2026-06-01', restDaysPerWeek: 1, restDates: [] as string[] }
    // 2026: three unused weeks and a grant; 2027 starts clean
    const owed = computeLedger({
      ...base,
      today: '2027-01-13',
      restDates: ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-05'],
      adjustments: [
        { days: 5, date: '2026-10-01' },
        { days: 1, date: '2027-01-01' }, // 元旦 2027 counts in 2026: its week does
        { days: 2, date: '2027-01-06' },
      ],
    })
    expect(owed.weeks.map((w) => w.weekStart)).toEqual(['2027-01-04'])
    expect(owed.available).toBe(2)
    // a debt at the end of 2026 is forgiven too
    const debt = computeLedger({
      ...base,
      today: '2027-01-04',
      restDates: ['2026-12-21', '2026-12-22', '2026-12-23'],
      adjustments: [],
    })
    expect(debt.available).toBe(0)
  })
})

const CN = {
  holidays: {
    '2027-01-01': "New Year's Day,元旦,1",
    '2027-01-02': "New Year's Day,元旦,1",
    '2027-01-03': "New Year's Day,元旦,1",
    '2027-02-05': 'Spring Festival,春节,4',
    '2027-02-06': 'Spring Festival,春节,4',
    '2027-02-07': 'Spring Festival,春节,4',
    '2027-02-08': 'Spring Festival,春节,4',
    '2027-02-09': 'Spring Festival,春节,4',
    '2027-02-10': 'Spring Festival,春节,4',
    '2027-02-11': 'Spring Festival,春节,4',
    '2027-02-12': 'Spring Festival,春节,4',
    '2027-02-13': 'Spring Festival,春节,4',
    '2025-10-01': 'National Day,国庆节,3',
    '2025-10-02': 'National Day,国庆节,3',
    '2025-10-03': 'National Day,国庆节,3',
    '2025-10-04': 'National Day,国庆节,3',
    '2025-10-05': 'National Day,国庆节,3',
    '2025-10-06': 'Mid-autumn Festival,中秋,1',
    '2025-10-07': 'National Day,国庆节,3',
    '2025-10-08': 'National Day,国庆节,3',
  },
  workdays: {
    '2027-01-31': 'Spring Festival,春节,4',
    '2027-02-14': 'Spring Festival,春节,4',
    '2025-09-28': 'National Day,国庆节,3',
    '2025-10-11': 'National Day,国庆节,3',
  },
}

describe('holiday breaks', () => {
  test('credits statutory days per break; holidays that touch share one', () => {
    const b = holidayBreaks(parseChineseDays(CN))
    expect(b.map((x) => [x.name, x.start, x.end, x.dates.length, x.statutoryDays])).toEqual([
      ['国庆节、中秋', '2025-10-01', '2025-10-08', 8, 4],
      ['元旦', '2027-01-01', '2027-01-03', 3, 1],
      ['春节', '2027-02-05', '2027-02-13', 9, 4],
    ])
  })
  test('rejects data in an unexpected shape', () => {
    expect(() => parseChineseDays({ foo: 1 })).toThrow()
    const bad = (v: string) => parseChineseDays({ holidays: { '2027-01-01': v }, workdays: {} })
    expect(() => bad("New Year's Day,元旦,9")).toThrow()
    expect(() => bad('Pay week,发薪周,5')).toThrow()
    expect(bad('Victory Day,胜利纪念日,1')).toHaveLength(1)
    expect(bad("New Year's Day,元旦,1")).toHaveLength(1)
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
    calendar: NO_HOLIDAYS,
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
