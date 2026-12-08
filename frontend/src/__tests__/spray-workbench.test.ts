import { describe, it, expect, beforeEach } from 'vitest'
import { listRows, resetRows, saveRows } from '@/data/local-store'
import { runAction } from '@/api/local-service'
import type { EntryRow } from '@/data/types'
import {
  DRUG_SAFETY_INTERVAL_DAYS,
  addDays,
  checkSprayWindow,
  effectiveSprays,
  nextEligibleSprayDate,
  reassignmentCandidates,
  shiftQueue,
  sameDayRinseMaintain,
  claimForIsolation,
  haltAfterSprayed,
  intervalDays,
} from '@spray/engine'
import {
  sprayWorkbench,
  inspectTreeSprayWindow,
  dispatchControlAction,
  arrangeRinseAfterSpray,
} from '@/business/spray-workbench'

const TODAY = '2026-12-08'

function findControl(id: number): EntryRow {
  const found = listRows('control').find((r) => Number(r.id) === id)
  if (!found) throw new Error(`防治记录 ${id} 不存在`)
  return found
}

function row(partial: Partial<EntryRow>): EntryRow {
  return {
    id: 1,
    status: '待确认',
    pending: true,
    abnormal: false,
    树木编号: 'TREE-900',
    病虫害编号: 'PEST-900',
    防治方法: '药剂喷洒',
    用药名称: '多菌灵',
    用药量: '100g',
    施药日期: TODAY,
    施药人: '测试员',
    排班班次: '夜班',
    效果评估: '',
    ...partial,
  }
}

describe('用药安全间隔标准', () => {
  it('各登记药品有明确间隔天数，未登记药品走兜底值', () => {
    expect(DRUG_SAFETY_INTERVAL_DAYS['阿维菌素']).toBe(14)
    expect(DRUG_SAFETY_INTERVAL_DAYS['高效氯氰菊酯']).toBe(14)
    expect(intervalDays('未登记新药')).toBe(7)
    expect(addDays('2026-12-07', 14)).toBe('2026-12-21')
  })
})

describe('施药间隔核验（纯引擎规则）', () => {
  it('同株树上次施药间隔未到时拦截，并给出下次可喷日期', () => {
    const rows = [
      row({ id: 1, status: '已确认', 用药名称: '阿维菌素', 施药日期: '2026-12-07' }),
      row({ id: 2, status: '待确认', 用药名称: '高效氯氰菊酯', 施药日期: TODAY }),
    ]
    const window = checkSprayWindow('TREE-900', TODAY, rows)
    expect(window.allowed).toBe(false)
    expect(window.nextEligibleDate).toBe('2026-12-21')
    expect(window.blockers[0]).toMatchObject({
      drugName: '阿维菌素',
      intervalDays: 14,
      eligibleDate: '2026-12-21',
      daysRemaining: 13,
    })
    expect(nextEligibleSprayDate('TREE-900', rows, TODAY)).toBe('2026-12-21')
  })

  it('间隔已满足时放行', () => {
    const rows = [
      row({ id: 1, status: '已确认', 用药名称: '苦参碱', 施药日期: '2026-11-20' }),
    ]
    const window = checkSprayWindow('TREE-900', TODAY, rows)
    expect(window.allowed).toBe(true)
    expect(window.blockers).toHaveLength(0)
  })

  it('一次施药多种记录逐药判定，任一未到即拦截，取最晚解禁日', () => {
    const rows = [
      row({ id: 1, status: '已确认', 用药名称: '苦参碱', 施药日期: '2026-12-05' }),
      row({ id: 2, status: '已确认', 用药名称: '波尔多液', 施药日期: '2026-12-01' }),
    ]
    const window = checkSprayWindow('TREE-900', TODAY, rows)
    expect(window.allowed).toBe(false)
    // 苦参碱 7 天 → 12-12；波尔多液 20 天 → 12-21，取最晚
    expect(window.nextEligibleDate).toBe('2026-12-21')
    expect(window.blockers.map((b) => b.drugName).sort()).toEqual(['波尔多液', '苦参碱'])
  })

  it('隔离观察记录不是喷药，不计入生效施药', () => {
    const rows = [
      row({
        id: 1,
        status: '已确认',
        防治方法: '隔离观察',
        用药名称: '阿维菌素',
        施药日期: '2026-12-07',
      }),
    ]
    expect(effectiveSprays(rows, 'TREE-900')).toHaveLength(0)
    expect(checkSprayWindow('TREE-900', TODAY, rows).allowed).toBe(true)
  })

  it('已停喷但确实喷过的记录仍参与间隔判定', () => {
    const rows = [
      row({ id: 1, status: '已停喷', 用药名称: '阿维菌素', 施药日期: '2026-12-07' }),
    ]
    expect(effectiveSprays(rows, 'TREE-900')).toHaveLength(1)
    expect(checkSprayWindow('TREE-900', TODAY, rows).allowed).toBe(false)
  })
})

describe('班组工序池与转派（纯引擎）', () => {
  function fixture() {
    return [
      row({ id: 1, 树木编号: 'TREE-A', status: '已确认', 用药名称: '阿维菌素', 施药日期: '2026-12-07' }),
      row({ id: 2, 树木编号: 'TREE-A', status: '待确认', 用药名称: '高效氯氰菊酯', 施药日期: TODAY }),
      row({ id: 3, 树木编号: 'TREE-B', status: '待确认', 用药名称: '苦参碱', 施药日期: TODAY }),
      row({ id: 4, 树木编号: 'TREE-C', status: '已挂起', 用药名称: '吡虫啉', 施药日期: TODAY }),
      row({ id: 5, 树木编号: 'TREE-D', status: '草稿', 用药名称: '多菌灵', 施药日期: TODAY }),
    ]
  }

  it('工序池只含待确认/已挂起，并标注可领与拦截', () => {
    const queue = shiftQueue(fixture(), '夜班')
    expect(queue.map((q) => q.controlId).sort()).toEqual([2, 3, 4])
    const blocked = queue.find((q) => q.treeCode === 'TREE-A')
    const ok = queue.find((q) => q.treeCode === 'TREE-B')
    expect(blocked?.blocked).toBe(true)
    expect(blocked?.claimable).toBe(false)
    expect(ok?.claimable).toBe(true)
  })

  it('被拦截树之外的合格药单作为转派候选', () => {
    const candidates = reassignmentCandidates(fixture(), 'TREE-A', '夜班')
    expect(candidates.map((c) => c.treeCode)).toEqual(['TREE-B'])
  })

  it('没有合格替代树时候选为空，领班无需再派人', () => {
    const onlyBlocked = [
      row({ id: 1, 树木编号: 'TREE-A', status: '已确认', 施药日期: '2026-12-07' }),
      row({ id: 2, 树木编号: 'TREE-A', status: '待确认', 施药日期: TODAY }),
    ]
    expect(reassignmentCandidates(onlyBlocked, 'TREE-A', '夜班')).toHaveLength(0)
  })
})

describe('领单改隔离与迟到停喷留痕（纯引擎）', () => {
  it('领单改隔离观察保留原计划用药但方法改为隔离观察', () => {
    const patched = claimForIsolation(row({ id: 9 }), TODAY, '现场领班')
    expect(patched['防治方法']).toBe('隔离观察')
    expect(patched['用药名称']).toBe('多菌灵')
    expect(patched['用药量']).toBe('100g')
    expect(String(patched['效果评估'])).toContain('隔离观察')
  })

  it('迟到停喷通知保住实际用量', () => {
    const sprayed = row({ id: 9, status: '已确认', 用药量: '200ml', 施药日期: TODAY })
    const patched = haltAfterSprayed(sprayed, TODAY)
    expect(patched['用药量']).toBe('200ml')
    expect(String(patched['效果评估'])).toContain('200ml')
    expect(String(patched['效果评估'])).toContain('实际用量据实保留')
  })

  it('当日冲洗关联同树在用养护措施，且重复办理幂等', () => {
    const control = row({ id: 7, 树木编号: 'TREE-900' })
    const maintains: EntryRow[] = [
      {
        id: 1, status: '待确认', pending: true, abnormal: false,
        树木编号: 'TREE-900', 养护日期: '2026-12-06', 养护内容: '松土覆膜（在用措施）',
        养护人员: '养护班', 使用材料: '腐殖土', 工时: '3h', 备注: '',
      },
    ]
    const rinse = sameDayRinseMaintain(control, maintains, TODAY, '现场领班')
    expect(rinse).not.toBeNull()
    expect(rinse?.['养护日期']).toBe(TODAY)
    expect(String(rinse?.['养护内容'])).toContain('施药后当日冲洗')
    expect(String(rinse?.['备注'])).toContain('#1')
    const again = sameDayRinseMaintain(control, [...maintains, rinse as EntryRow], TODAY, '现场领班')
    expect(again).toBeNull()
  })
})

describe('本地存储联动（种子场景：树52/53/54）', () => {
  beforeEach(() => {
    resetRows('control')
    resetRows('maintain')
  })

  it('夜班工序台：树52被间隔拦截，树54可领，领班需要再派人', () => {
    const bench = sprayWorkbench('夜班')
    expect(bench.queue.map((q) => q.controlId).sort((a, b) => a - b)).toEqual([3, 5])
    const tree52 = bench.queue.find((q) => q.treeCode === 'TREE-052')
    const tree54 = bench.queue.find((q) => q.treeCode === 'TREE-054')
    expect(tree52?.blocked).toBe(true)
    expect(tree52?.claimable).toBe(false)
    expect(tree52?.interval.nextEligibleDate).toBe('2026-12-21')
    expect(tree54?.claimable).toBe(true)
    expect(bench.needReassign).toBe(true)
    expect(bench.reassignTo.map((c) => c.treeCode)).toContain('TREE-054')
  })

  it('早班查看：早班池无待办药单，但可逐株核验树52拦截与树54合格', () => {
    const bench = sprayWorkbench('早班')
    expect(bench.queue).toHaveLength(0)
    // 树52/54是夜班单不在早班池，但手机可逐株核验间隔
    expect(inspectTreeSprayWindow('TREE-052').allowed).toBe(false)
    expect(inspectTreeSprayWindow('TREE-052').nextEligibleDate).toBe('2026-12-21')
    expect(inspectTreeSprayWindow('TREE-054').allowed).toBe(true)
  })

  it('树52夜班登记施药被安全间隔拦截，状态不变', () => {
    const before = findControl(3)
    const result = runAction('control', 3, '登记实际施药')
    const after = findControl(3)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('安全间隔未到')
    expect(result.message).toContain('2026-12-21')
    expect(after.status).toBe(before?.status)
    expect(after['用药量']).toBe(before?.['用药量'])
  })

  it('树52方案一：领单改隔离观察，不喷药且原计划用药留痕', () => {
    const result = dispatchControlAction(3, '领单改隔离观察')
    expect(result.ok).toBe(true)
    const row3 = findControl(3)
    expect(row3.status).toBe('已确认')
    expect(row3['防治方法']).toBe('隔离观察')
    expect(row3['用药量']).toBe('450ml')
    // 改隔离后该单不计入间隔，树52下次可喷日期只由昨日实喷决定，仍是12-21
    expect(inspectTreeSprayWindow('TREE-052').nextEligibleDate).toBe('2026-12-21')
  })

  it('树52方案二：挂起原单后可恢复，挂起不产生冲洗', () => {
    const maintainBefore = listRows('maintain').length
    const suspend = dispatchControlAction(3, '挂起原单')
    expect(suspend.ok).toBe(true)
    const row3 = findControl(3)
    expect(row3.status).toBe('已挂起')
    expect(row3['用药量']).toBe('450ml')
    expect(String(row3['效果评估'])).toContain('原单挂起')
    expect(listRows('maintain').length).toBe(maintainBefore)

    const resume = dispatchControlAction(3, '恢复挂起')
    expect(resume.ok).toBe(true)
    expect(findControl(3).status).toBe('待确认')
  })

  it('树54间隔合格，登记实际施药后自动关联同树措施办理当日冲洗', () => {
    // 给树54补一条在用养护措施，验证关联
    const maintains = listRows('maintain')
    saveRows('maintain', [
      ...maintains,
      {
        id: Math.max(0, ...maintains.map((m) => Number(m.id))) + 1,
        status: '待确认', pending: true, abnormal: false,
        树木编号: 'TREE-054', 养护日期: '2026-12-05', 养护内容: '枯枝修剪（在用措施）',
        养护人员: '养护班', 使用材料: '工具', 工时: '2h', 备注: '',
      },
    ])
    const result = runAction('control', 5, '登记实际施药')
    expect(result.ok).toBe(true)
    const row5 = findControl(5)
    expect(row5.status).toBe('已确认')
    const rinse = listRows('maintain').find(
      (m) => m['树木编号'] === 'TREE-054' && String(m['养护内容']).includes('施药后当日冲洗'),
    )
    expect(rinse).toBeDefined()
    expect(String(rinse?.['养护日期'])).toBe(TODAY)
    expect(String(rinse?.['备注'])).toContain('在用养护措施')
  })

  it('冲洗办理幂等：重复触发不会产生第二条冲洗日志', () => {
    arrangeRinseAfterSpray(2)
    const once = listRows('maintain').filter((m) => m['树木编号'] === 'TREE-052').length
    arrangeRinseAfterSpray(2)
    const twice = listRows('maintain').filter((m) => m['树木编号'] === 'TREE-052').length
    expect(twice).toBe(once)
  })

  it('树53迟到停喷：已喷药，实际用量保住，状态改已停喷并标异常', () => {
    const before = findControl(4)
    expect(before['用药量']).toBe('200ml')
    const result = runAction('control', 4, '停喷通知')
    expect(result.ok).toBe(true)
    const after = findControl(4)
    expect(after.status).toBe('已停喷')
    expect(after.abnormal).toBe(true)
    expect(after['用药量']).toBe('200ml')
    expect(String(after['效果评估'])).toContain('实际用量据实保留')
  })

  it('未喷洒药单收到停喷通知可直接停喷，不要求用量', () => {
    const result = runAction('control', 5, '停喷通知')
    expect(result.ok).toBe(true)
    const after = findControl(5)
    expect(after.status).toBe('已停喷')
    expect(after.abnormal).toBe(false)
    expect(after['用药量']).toBe('250ml')
  })

  it('已停喷药单不能重复停喷，已撤回药单也无需再停喷', () => {
    expect(runAction('control', 5, '停喷通知').ok).toBe(true)
    const repeat = runAction('control', 5, '停喷通知')
    expect(repeat.ok).toBe(false)
    expect(repeat.message).toContain('已是停喷状态')
    const withdrawn = runAction('control', 3, '撤回记录')
    expect(withdrawn.ok).toBe(true)
    const again = runAction('control', 3, '停喷通知')
    expect(again.ok).toBe(false)
    expect(again.message).toContain('已撤回药单无需再停喷')
  })

  it('已挂起药单不能直接登记施药，需先恢复', () => {
    dispatchControlAction(3, '挂起原单')
    const result = dispatchControlAction(3, '登记实际施药')
    expect(result.ok).toBe(false)
    expect(result.message).toContain('先恢复挂起')
  })
})
