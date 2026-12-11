import { describe, expect, test } from 'bun:test'
import { buildApprovalForm } from './approval'

const fill = {
  action: 'rest' as const,
  date: '2026-12-18',
  text: '申请 12/18 休息',
  timeZone: 'Asia/Shanghai',
}

describe('buildApprovalForm', () => {
  test('fills date, date range and text widgets, skipping display text', () => {
    const r = buildApprovalForm(
      [
        { id: 'a', name: '说明', type: 'text' },
        { id: 'b', name: '日期', type: 'date', required: true },
        { id: 'c', name: '时间', type: 'dateInterval' },
        { id: 'd', name: '事由', type: 'textarea', required: true },
      ],
      fill,
    )
    expect(r).toEqual({
      ok: true,
      form: [
        { id: 'b', type: 'date', value: '2026-12-18T00:00:00+08:00' },
        {
          id: 'c',
          type: 'dateInterval',
          value: {
            start: '2026-12-18T00:00:00+08:00',
            end: '2026-12-18T23:59:59+08:00',
            interval: 1,
          },
        },
        { id: 'd', type: 'textarea', value: '申请 12/18 休息' },
      ],
    })
  })
  test('leaves optional unknown widgets empty', () => {
    const r = buildApprovalForm([{ id: 'x', name: '附件', type: 'attachmentV2' }], fill)
    expect(r).toEqual({ ok: true, form: [] })
  })
  test('reports required widgets it cannot fill', () => {
    const r = buildApprovalForm(
      [
        { id: 'x', name: '附件', type: 'attachmentV2', required: true },
        { id: 'y', name: '金额', type: 'amount', required: true },
      ],
      fill,
    )
    expect(r).toEqual({ ok: false, unfillable: ['附件', '金额'] })
  })
  test('ticks the option of the action in a single-choice field', () => {
    const type = {
      id: 't',
      name: '申请类型',
      type: 'radioV2',
      required: true,
      options: [
        { value: 'o1', text: '休息 (rest)' },
        { value: 'o2', text: '福利假 (free day)' },
        { value: 'o3', text: '换休 (swap)' },
      ],
    }
    const pick = (action: 'rest' | 'swap' | 'free_day') => {
      const r = buildApprovalForm([type], { ...fill, action })
      return r.ok ? r.form[0]!.value : r.unfillable
    }
    expect([pick('rest'), pick('free_day'), pick('swap')]).toEqual(['o1', 'o2', 'o3'])
    const noSwap = buildApprovalForm([{ ...type, options: type.options.slice(0, 2) }], {
      ...fill,
      action: 'swap',
    })
    expect(noSwap).toEqual({ ok: false, unfillable: ['申请类型（缺少「换休」选项）'] })
  })
  test('uses the time zone offset of that date', () => {
    const r = buildApprovalForm([{ id: 'b', name: 'd', type: 'date' }], {
      ...fill,
      timeZone: 'America/New_York',
    })
    expect(r.ok && r.form[0]!.value).toBe('2026-12-18T00:00:00-05:00')
  })
})
