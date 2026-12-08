/** 手机核验页与工作台共用的施药间隔引擎类型声明（实现见 public/desk/spray/engine.js）。 */

declare module '@spray/engine' {
  import type { EntryRow } from '@/data/types'

  export const CONTROL_STATUS: string[]
  export const CONTROL_ACTIONS: string[]
  export const ACTION_TARGET: Record<string, string>
  export const EFFECTIVE_SPRAY_STATUS: string[]
  export const QUEUE_STATUS: string[]
  export const DRUG_SAFETY_INTERVAL_DAYS: Record<string, number>
  export const DEFAULT_SAFETY_INTERVAL_DAYS: number

  export interface IntervalBlocker {
    controlId: number
    drugName: string
    sprayDate: string
    intervalDays: number
    eligibleDate: string
    daysRemaining: number
  }

  export interface SprayWindow {
    treeCode: string
    applyDate: string
    allowed: boolean
    blockers: IntervalBlocker[]
    nextEligibleDate: string
  }

  export interface ShiftQueueItem {
    controlId: number
    treeCode: string
    pestCode: string
    method: string
    drugName: string
    dose: string
    sprayDate: string
    shift: string
    operator: string
    status: string
    claimable: boolean
    blocked: boolean
    interval: SprayWindow
  }

  export function intervalDays(drugName: string): number
  export function addDays(isoDate: string, days: number): string
  export function diffDays(fromIso: string, toIso: string): number
  export function effectiveSprays(controlRows: EntryRow[], treeCode: string): EntryRow[]
  export function checkSprayWindow(
    treeCode: string,
    applyDate: string,
    controlRows: EntryRow[],
  ): SprayWindow
  export function nextEligibleSprayDate(
    treeCode: string,
    controlRows: EntryRow[],
    fromDate: string,
  ): string
  export function shiftQueue(controlRows: EntryRow[], shift?: string): ShiftQueueItem[]
  export function reassignmentCandidates(
    controlRows: EntryRow[],
    excludeTreeCode: string,
    shift?: string,
  ): ShiftQueueItem[]
  export function claimForIsolation(row: EntryRow, today: string, operator: string): EntryRow
  export function suspendOrder(row: EntryRow, reason: string): EntryRow
  export function haltAfterSprayed(row: EntryRow, noticeDate: string): EntryRow
  export function sameDayRinseMaintain(
    controlRow: EntryRow,
    maintainRows: EntryRow[],
    today: string,
    operator: string,
  ): EntryRow | null
}
