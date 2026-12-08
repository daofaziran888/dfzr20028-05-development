/**
 * 防治施药安全间隔引擎（纯逻辑，无框架/存储依赖）。
 * Vue 工作台（src/business、src/domain）与手机核验页（public/desk/spray）共用同一份规则，
 * 数据形态与 src/data/local-store 的 EntryRow 保持一致。
 */

export const CONTROL_STATUS = ['草稿', '待确认', '已确认', '已挂起', '已停喷', '已撤回']

export const CONTROL_ACTIONS = [
  '提交确认',
  '提交防治记录',
  '登记实际施药',
  '挂起原单',
  '恢复挂起',
  '领单改隔离观察',
  '停喷通知',
  '撤回记录',
]

export const ACTION_TARGET = {
  提交确认: '待确认',
  提交防治记录: '已确认',
  登记实际施药: '已确认',
  挂起原单: '已挂起',
  恢复挂起: '待确认',
  领单改隔离观察: '已确认',
  停喷通知: '已停喷',
  撤回记录: '已撤回',
}

/** 已实际喷药、其施药时间参与安全间隔判定的状态（已停喷但确实喷过的也算）。 */
export const EFFECTIVE_SPRAY_STATUS = ['已确认', '已停喷']

/** 仍在班组工序池内、可被领取或处置的状态。 */
export const QUEUE_STATUS = ['待确认', '已挂起']

/** 不喷药、改做人工管护的防治方法关键字。 */
export const NON_SPRAY_METHOD_KEYWORD = '隔离'

/**
 * 各用药安全间隔标准（天）：同株树距上一次生效施药的最小间隔。
 * 未列出的药品按 DEFAULT_SAFETY_INTERVAL_DAYS 兜底。
 */
export const DRUG_SAFETY_INTERVAL_DAYS = {
  多菌灵: 14,
  甲基硫菌灵: 14,
  百菌清: 10,
  石硫合剂: 15,
  阿维菌素: 14,
  高效氯氰菊酯: 14,
  氯氰菊酯: 14,
  吡虫啉: 7,
  苦参碱: 7,
  波尔多液: 20,
  代森锰锌: 15,
}

export const DEFAULT_SAFETY_INTERVAL_DAYS = 7

export function intervalDays(drugName) {
  return DRUG_SAFETY_INTERVAL_DAYS[String(drugName ?? '').trim()] ?? DEFAULT_SAFETY_INTERVAL_DAYS
}

export function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00`)
  d.setDate(d.getDate() + days)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function diffDays(fromIso, toIso) {
  const a = new Date(`${fromIso}T00:00:00`).getTime()
  const b = new Date(`${toIso}T00:00:00`).getTime()
  return Math.round((b - a) / 86400000)
}

function isNonSpray(row) {
  return String(row['防治方法'] ?? '').includes(NON_SPRAY_METHOD_KEYWORD)
}

/**
 * 取同株树已生效的实际施药记录：
 * 状态为已确认/已停喷、有施药日期与用药名称/用量，且不是隔离观察等未喷药记录。
 * 按施药日期倒序排列。
 */
export function effectiveSprays(controlRows, treeCode) {
  const code = String(treeCode)
  return controlRows
    .filter((r) => String(r['树木编号'] ?? '') === code)
    .filter((r) => EFFECTIVE_SPRAY_STATUS.includes(String(r.status)))
    .filter((r) => !isNonSpray(r))
    .filter((r) => String(r['施药日期'] ?? '').trim() !== '')
    .filter((r) => String(r['用药名称'] ?? '').trim() !== '')
    .filter((r) => String(r['用药量'] ?? '').trim() !== '')
    .sort((a, b) => String(b['施药日期']).localeCompare(String(a['施药日期'])))
}

/**
 * 核验某株树在申请日期施药是否超出安全间隔限制。
 * 逐一对上一次生效施药所用各药的间隔标准判定，任一不满足即拦截。
 */
export function checkSprayWindow(treeCode, applyDate, controlRows) {
  const blockers = []
  let nextEligible = applyDate
  for (const spray of effectiveSprays(controlRows, treeCode)) {
    const drug = String(spray['用药名称'])
    const interval = intervalDays(drug)
    const eligible = addDays(String(spray['施药日期']), interval)
    if (eligible > nextEligible) nextEligible = eligible
    if (applyDate < eligible) {
      blockers.push({
        controlId: Number(spray.id),
        drugName: drug,
        sprayDate: String(spray['施药日期']),
        intervalDays: interval,
        eligibleDate: eligible,
        daysRemaining: diffDays(applyDate, eligible),
      })
    }
  }
  return {
    treeCode: String(treeCode),
    applyDate,
    allowed: blockers.length === 0,
    blockers,
    nextEligibleDate: blockers.length === 0 ? applyDate : nextEligible,
  }
}

/** 下次有资格喷药的日期：已满足则返回申请日本身，否则返回最晚一个解禁日。 */
export function nextEligibleSprayDate(treeCode, controlRows, fromDate) {
  const result = checkSprayWindow(treeCode, fromDate, controlRows)
  return result.allowed ? fromDate : result.nextEligibleDate
}

/** 班组工序池：可领取/待处置的药单，附带安全间隔核验结果。 */
export function shiftQueue(controlRows, shift) {
  return controlRows
    .filter((r) => QUEUE_STATUS.includes(String(r.status)))
    .filter((r) => !shift || String(r['排班班次'] ?? '') === shift)
    .map((r) => {
      const treeCode = String(r['树木编号'] ?? '')
      const applyDate = String(r['施药日期'] ?? '')
      const window = checkSprayWindow(treeCode, applyDate, controlRows)
      return {
        controlId: Number(r.id),
        treeCode,
        pestCode: String(r['病虫害编号'] ?? ''),
        method: String(r['防治方法'] ?? ''),
        drugName: String(r['用药名称'] ?? ''),
        dose: String(r['用药量'] ?? ''),
        sprayDate: applyDate,
        shift: String(r['排班班次'] ?? ''),
        operator: String(r['施药人'] ?? ''),
        status: String(r.status),
        claimable: r.status === '待确认' && window.allowed,
        blocked: !window.allowed,
        interval: window,
      }
    })
    .sort((a, b) => a.treeCode.localeCompare(b.treeCode) || a.controlId - b.controlId)
}

/** 可转派人手的其他树：间隔合格、可立即喷药且不属于被停/挂树的待办药单。 */
export function reassignmentCandidates(controlRows, excludeTreeCode, shift) {
  return shiftQueue(controlRows, shift)
    .filter((item) => item.claimable)
    .filter((item) => item.treeCode !== String(excludeTreeCode))
}

function appendNote(row, note) {
  const old = String(row['效果评估'] ?? '').trim()
  return old ? `${old}｜${note}` : note
}

/** 领单改做隔离观察：不喷药，原计划用药留痕但不计入施药间隔。 */
export function claimForIsolation(row, today, operator) {
  return {
    ...row,
    防治方法: '隔离观察',
    效果评估: appendNote(
      row,
      `已领单改做隔离观察，不进行喷洒；原计划用药 ${row['用药名称'] || '—'}（${row['用药量'] || '—'}）未使用，${today} ${operator}`,
    ),
  }
}

/** 挂起原单：只追加说明，不动任何实际用量字段。 */
export function suspendOrder(row, reason) {
  return { ...row, 效果评估: appendNote(row, `原单挂起：${reason}`) }
}

/**
 * 已喷过的树收到迟到的停喷通知：实际用量据实保留，
 * 仅把状态改为已停喷并补注通知迟到原因。
 */
export function haltAfterSprayed(row, noticeDate) {
  const dose = String(row['用药量'] ?? '')
  return {
    ...row,
    用药量: dose,
    效果评估: appendNote(
      row,
      `停喷通知${noticeDate}才送达；实际已于${row['施药日期']}按 ${dose || '实际用量'} 喷药，实际用量据实保留`,
    ),
  }
}

/**
 * 登记实际施药后，关联同树在用养护措施，办理当日冲洗养护日志。
 * 已存在当日冲洗记录时返回 null，避免重复办理。
 */
export function sameDayRinseMaintain(controlRow, maintainRows, today, operator) {
  const treeCode = String(controlRow['树木编号'] ?? '')
  const exists = maintainRows.some(
    (m) =>
      String(m['树木编号'] ?? '') === treeCode &&
      String(m['养护日期'] ?? '') === today &&
      String(m['养护内容'] ?? '').includes('施药后') &&
      String(m['养护内容'] ?? '').includes('冲洗'),
  )
  if (exists) return null
  const inUse = maintainRows.filter(
    (m) => String(m['树木编号'] ?? '') === treeCode && String(m.status) !== '已撤回',
  )
  const id = Math.max(0, ...maintainRows.map((m) => Number(m.id) || 0)) + 1
  return {
    id,
    status: '待确认',
    pending: true,
    abnormal: false,
    树木编号: treeCode,
    养护日期: today,
    养护内容: `施药后当日冲洗（防治单 #${controlRow.id}，用药 ${controlRow['用药名称'] || '—'}）`,
    养护人员: operator || String(controlRow['施药人'] ?? ''),
    使用材料: '清水',
    工时: '1h',
    备注: inUse.length
      ? `关联同树在用养护措施：${inUse.map((m) => `#${m.id}`).join('、')}`
      : '施药后安全冲洗，减少叶面农药残留',
  }
}
