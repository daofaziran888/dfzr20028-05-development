import { describe, it, expect, beforeEach, vi } from 'vitest'
import { SEED_ROWS } from '@/data/seed'

/**
 * 手机核验页（public/desk/spray）是无框架的浏览器 ESM，不被 Vitest 自动收集，
 * 这里用 jsdom 搭出其所需 DOM 与 localStorage 后动态加载，验证真实页面行为。
 */
const STORAGE_KEY = 'ancient-tree-patrol:entries'

function setupDom() {
  document.body.innerHTML = `
    <output id="status"></output>
    <select id="shift"><option value="夜班" selected>夜班</option><option value="早班">早班</option></select>
    <strong id="today"></strong>
    <div id="stats"></div>
    <div id="queue"></div>
    <div id="reassign"></div>
    <div id="halted"></div>
    <button id="refresh" type="button"></button>
  `
}

async function loadPage() {
  // 重置模块缓存，让页面顶层代码在每个用例的新 DOM 上重新绑定监听并渲染。
  vi.resetModules()
  return import('../../public/desk/spray/spray.js')
}

describe('手机施药核验页（真实 DOM 冒烟）', () => {
  beforeEach(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(SEED_ROWS))
    setupDom()
  })

  it('渲染夜班工序：树52显示拦截与下次可喷日期，树54可领', async () => {
    await loadPage()
    const queueText = document.getElementById('queue')?.textContent ?? ''
    expect(queueText).toContain('TREE-052')
    expect(queueText).toContain('间隔未到')
    expect(queueText).toContain('2026-12-21')
    expect(queueText).toContain('TREE-054')
    expect(queueText).toContain('可领取')
    // 统计卡片
    expect(document.getElementById('stats')?.textContent).toContain('间隔拦截')
  })

  it('领班转派区提示需要再派人，并列出树54', async () => {
    await loadPage()
    const text = document.getElementById('reassign')?.textContent ?? ''
    expect(text).toContain('领班需要再派人')
    expect(text).toContain('TREE-054')
  })

  it('在页面上把树52旧单挂起，原用量保留且队列刷新', async () => {
    await loadPage()
    const btn = Array.from(document.querySelectorAll('#queue button')).find(
      (b) => b.textContent?.includes('挂起原单'),
    ) as HTMLButtonElement
    btn.click()
    const db = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    const row3 = db.control.find((r: { id: number }) => r.id === 3)
    expect(row3.status).toBe('已挂起')
    expect(row3['用药量']).toBe('450ml')
    expect(document.getElementById('status')?.textContent).toContain('挂起原单')
  })

  it('树53迟到停喷按钮保住实际用量并改为已停喷', async () => {
    await loadPage()
    const card = Array.from(document.querySelectorAll('#halted .card')).find((c) =>
      c.textContent?.includes('TREE-053'),
    )
    expect(card).toBeTruthy()
    const btn = Array.from(card!.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('停喷通知'),
    ) as HTMLButtonElement
    btn.click()
    const db = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    const row4 = db.control.find((r: { id: number }) => r.id === 4)
    expect(row4.status).toBe('已停喷')
    expect(row4['用药量']).toBe('200ml')
    expect(row4.abnormal).toBe(true)
  })

  it('切换早班后工序池为空（夜班单不串班）', async () => {
    await loadPage()
    const select = document.getElementById('shift') as HTMLSelectElement
    select.value = '早班'
    select.dispatchEvent(new Event('change'))
    expect(document.getElementById('queue')?.textContent).toContain('本班次暂无待处置药单')
  })
})
