/**
 * 施药安全间隔手机核验：班组可领工序、下次可喷日期、转派人手、
 * 领单改隔离/挂起/迟到停喷，以及实际施药后的当日冲洗联动。
 * 规则全部来自 @spray/engine，本层只负责读写本地数据存储。
 */
import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  ACTION_TARGET,
  checkSprayWindow,
  nextEligibleSprayDate,
  reassignmentCandidates,
  sameDayRinseMaintain,
  shiftQueue,
} from '@spray/engine'
import { guardAction } from '@/domain/control'

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

export {
  checkSprayWindow,
  nextEligibleSprayDate,
  reassignmentCandidates,
  shiftQueue,
}

/** 手机核验台：某班次今晚能领的工序，以及被间隔拦截的药单。 */
export function sprayWorkbench(shift: string, date = today()) {
  const controlRows = listRows('control')
  const queue = shiftQueue(controlRows, shift)
  return {
    date,
    shift,
    queue,
    claimable: queue.filter((item) => item.claimable),
    blocked: queue.filter((item) => item.blocked),
    /** 被停/挂后是否还要领班再派人：另有可立即喷药的树则需要。 */
    needReassign: reassignmentCandidates(controlRows, '', shift).length > 0,
    reassignTo: reassignmentCandidates(controlRows, '', shift),
  }
}

/** 单株核验：下次有资格喷药日期与各药间隔明细。 */
export function inspectTreeSprayWindow(treeCode: string, date = today()) {
  const controlRows = listRows('control')
  const window = checkSprayWindow(treeCode, date, controlRows)
  return {
    ...window,
    nextEligibleDate: nextEligibleSprayDate(treeCode, controlRows, date),
  }
}

function updateControl(id: number, apply: (row: EntryRow) => EntryRow): EntryRow {
  const rows = listRows('control')
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) throw new Error(`没有找到编号为 ${id} 的防治记录`)
  rows[index] = apply(rows[index])
  saveRows('control', rows)
  return rows[index]
}

/** 班组办理动作：走领域守卫后落盘；实际施药确认时联动当日冲洗养护。 */
export function dispatchControlAction(id: number, action: string) {
  const rows = listRows('control')
  const row = rows.find((item) => Number(item.id) === id)
  if (!row) throw new Error(`没有找到编号为 ${id} 的防治记录`)
  const guard = guardAction(action, row, rows)
  if (!guard.allowed) return { ok: false, message: guard.message }

  const targetStatus = ACTION_TARGET[action]
  updateControl(id, (current) => {
    const patched = guard.patch ? { ...current, ...guard.patch } : current
    return {
      ...patched,
      status: targetStatus,
      pending: targetStatus === '待确认',
      abnormal: guard.abnormal ?? patched.abnormal ?? false,
    }
  })

  let rinse: EntryRow | null = null
  if (guard.arrangeRinse) {
    rinse = arrangeRinseAfterSpray(id)
  }
  return {
    ok: true,
    message: `防治记录已${action}，当前状态「${targetStatus}」${rinse ? '，已办理当日冲洗养护' : ''}`,
    rinseId: rinse ? Number(rinse.id) : null,
  }
}

/**
 * 实际施药确认后，关联同树在用养护措施办理当日冲洗。
 * 已存在当日冲洗记录则跳过，保证不重复办理。
 */
export function arrangeRinseAfterSpray(controlId: number, operator = '现场领班'): EntryRow | null {
  const controlRows = listRows('control')
  const control = controlRows.find((row) => Number(row.id) === controlId)
  if (!control) throw new Error(`没有找到编号为 ${controlId} 的防治记录`)
  const maintainRows = listRows('maintain')
  const rinse = sameDayRinseMaintain(control, maintainRows, today(), operator)
  if (!rinse) return null
  saveRows('maintain', [...maintainRows, rinse])
  return rinse
}
