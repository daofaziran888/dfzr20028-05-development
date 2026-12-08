import type { EntryRow } from '@/data/types'
import {
  ACTION_TARGET,
  CONTROL_ACTIONS,
  CONTROL_STATUS,
  checkSprayWindow,
  claimForIsolation,
  haltAfterSprayed,
  suspendOrder,
} from '@spray/engine'

export const MODULE = 'control'
export const ENTITY = '防治记录'
export const NAME = '防治措施'
export const OPERATION_TERM = "提交确认"
export const FIELDS = ["树木编号", "病虫害编号", "防治方法", "用药名称", "用药量", "施药日期", "施药人", "排班班次", "效果评估"]
export const REQUIRED_FIELDS = ["树木编号", "病虫害编号", "防治方法", "用药名称"]
export const STATUS_ORDER = CONTROL_STATUS
export const ACTION_RULES: Record<string, string> = ACTION_TARGET
export const ACTIONS = CONTROL_ACTIONS

/** 领域动作守卫的判定结果。 */
export type GuardResult = {
  allowed: boolean
  message?: string
  /** 允许但需改写记录行（隔离观察/挂起/停喷留痕）。 */
  patch?: EntryRow
  /** 实际施药确认后需要办理当日冲洗养护。 */
  arrangeRinse?: boolean
  abnormal?: boolean
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_TARGET[action]
}

/**
 * 防治措施动作规则：
 * - 待确认药单的喷药类动作先过安全间隔核验，命中即拦截；
 * - 领单改隔离观察不喷药，间隔未到也可办理，原计划用药留痕但不计入间隔；
 * - 挂起/恢复只动状态与备注；迟到的停喷通知保住实际用量。
 */
export function guardAction(action: string, row: EntryRow, controlRows: EntryRow[]): GuardResult {
  const now = today()
  const status = String(row.status)
  const treeCode = String(row['树木编号'] ?? '')
  const applyDate = String(row['施药日期'] ?? '') || now

  switch (action) {
    case '提交确认':
      return { allowed: true }
    case '提交防治记录':
    case '登记实际施药': {
      if (status === '已确认' || status === '已停喷') {
        return { allowed: false, message: '该防治单已完成施药，不能重复登记' }
      }
      if (status === '已挂起') {
        return { allowed: false, message: '药单已挂起，请先恢复挂起再登记施药' }
      }
      const window = checkSprayWindow(treeCode, applyDate, controlRows)
      if (!window.allowed) {
        const detail = window.blockers
          .map((b) => `${b.drugName}间隔${b.intervalDays}天（${b.sprayDate}施药，${b.eligibleDate}解禁，还差${b.daysRemaining}天）`)
          .join('；')
        return {
          allowed: false,
          message: `${treeCode}安全间隔未到，今晚不能喷药：${detail}；最早可喷日期 ${window.nextEligibleDate}`,
        }
      }
      return { allowed: true, arrangeRinse: true }
    }
    case '挂起原单': {
      if (status !== '待确认') {
        return { allowed: false, message: `仅待确认药单可挂起，当前状态「${status}」` }
      }
      return {
        allowed: true,
        patch: suspendOrder(row, `安全间隔未到，转人手处理其他虫害树（${now}）`),
      }
    }
    case '恢复挂起': {
      if (status !== '已挂起') {
        return { allowed: false, message: `仅已挂起药单可恢复，当前状态「${status}」` }
      }
      return { allowed: true }
    }
    case '领单改隔离观察': {
      if (status !== '待确认') {
        return { allowed: false, message: `仅待确认药单可领单，当前状态「${status}」` }
      }
      return {
        allowed: true,
        patch: claimForIsolation(row, now, '现场领班'),
        arrangeRinse: false,
      }
    }
    case '停喷通知': {
      if (status === '已撤回') {
        return { allowed: false, message: '已撤回药单无需再停喷' }
      }
      if (status === '已停喷') {
        return { allowed: false, message: '该防治单已是停喷状态' }
      }
      if (status === '已确认') {
        // 通知迟到：树确实已经喷过，实际用量必须保住
        return {
          allowed: true,
          patch: haltAfterSprayed(row, now),
          abnormal: true,
        }
      }
      return { allowed: true, message: '停喷通知已送达，药单未喷洒，按停喷处理' }
    }
    case '撤回记录':
      return { allowed: true }
    default:
      return { allowed: false, message: `未登记的防治动作：${action}` }
  }
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
