/**
 * 车机（v1.9.114）：极简性能观察 —— 修正计数口径。
 *
 * 【v1.9.109 版本的缺陷（外部审查指出，已核实）】
 *
 * 1. 后台轮询计数是「整个会话累计」的单一计数器：
 *    `pollStartCount++` 不区分当时 App 在前台还是后台。
 *    而回前台时本来就会重启定时器（这是正常行为），
 *    所以「回前台后数字涨了」根本不能推出「后台在轮询」—— 假阳性。
 *
 * 2. Tab 切换计时终点在父组件 effect 里，
 *    不能证明目标页面已经显示（effect 可能先于 layout 完成）。
 *    而且没有区分「首次访问 / 保活返回 / 卸载后重建」。
 *
 * 【本版修正】
 *
 * - 轮询按 AppState 分桶：active / background / inactive / unknown
 * - 区分 timerStart / timerTick / immediateRead / flushRead 四类
 * - Tab 切换记录 token，快速连切时旧记录作废
 * - 记录三类切换：first（首次）/ warm（保活返回）/ remount（重建）
 *
 * 【仍然诚实说明局限】
 *
 * - AppState 与系统后台调度边界本身有误差
 * - 只覆盖已埋点位置，不代表其他后台任务为零
 * - Tab 计时终点是「effect 提交」，不是「像素上屏」，也不是「可交互」
 * - 这些数字只能用于同口径下的版本对比，不能当作绝对性能指标
 */

// ── App 可见性 ────────────────────────────────────────────────────
//
// 用 unknown 而不是默认 active：AppState.currentState 在启动早期
// 可能是 null，不能强行归为 active。

export type Visibility = 'active' | 'background' | 'inactive' | 'unknown'

let currentVisibility: Visibility = 'unknown'

export const setVisibility = (state: string | null | undefined) => {
  if (state === 'active') currentVisibility = 'active'
  else if (state === 'background') currentVisibility = 'background'
  else if (state === 'inactive') currentVisibility = 'inactive'
  else currentVisibility = 'unknown'
}

export const getVisibility = (): Visibility => currentVisibility

// ── 轮询分桶 ──────────────────────────────────────────────────────

export type PollKind = 'timerStart' | 'timerTick' | 'immediateRead' | 'flushRead'

interface Bucket {
  timerStart: number
  timerTick: number
  immediateRead: number
  flushRead: number
}

const emptyBucket = (): Bucket => ({ timerStart: 0, timerTick: 0, immediateRead: 0, flushRead: 0 })

const buckets: Record<Visibility, Bucket> = {
  active: emptyBucket(),
  background: emptyBucket(),
  inactive: emptyBucket(),
  unknown: emptyBucket(),
}

/**
 * 记录一次轮询事件。
 *
 * 关键：按「事件发生时的实际状态」归类。
 * 回前台后重启定时器会记进 active 桶，不会污染 background 桶。
 */
export const notePoll = (kind: PollKind) => {
  try {
    buckets[currentVisibility][kind] += 1
  } catch { /* 诊断失败不影响播放 */ }
}

export interface PollStats {
  active: Bucket
  background: Bucket
  inactive: Bucket
  unknown: Bucket
}

export const getPollStats = (): PollStats => ({
  active: { ...buckets.active },
  background: { ...buckets.background },
  inactive: { ...buckets.inactive },
  unknown: { ...buckets.unknown },
})

export const resetPollStats = () => {
  for (const k of ['active', 'background', 'inactive', 'unknown'] as Visibility[]) {
    buckets[k] = emptyBucket()
  }
}

// ── Tab 切换 ──────────────────────────────────────────────────────

/**
 * 切换类型：
 * - first   首次进入该 Tab（要构建页面）
 * - warm    保活返回（页面还在，只是显示）
 * - remount 曾访问过但已被卸载，需要重建
 */
export type SwitchKind = 'first' | 'warm' | 'remount'

export interface SwitchRecord {
  from: string
  to: string
  kind: SwitchKind
  /** 请求发出 → effect 提交 的毫秒数 */
  commitMs: number
  /** 记录时刻 */
  at: string
}

const MAX_RECORDS = 12
const records: SwitchRecord[] = []

/** 递增 token：快速连切时，旧请求的回调看到 token 不匹配就丢弃 */
let switchToken = 0
let pending: { token: number, from: string, to: string, kind: SwitchKind, t0: number } | null = null

const nowText = () => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/**
 * 开始记录一次切换。返回 token，调用方在 effect 里传回来。
 *
 * @param everVisited 该 Tab 是否在本会话中被访问过（决定 first vs warm/remount）
 * @param stillMounted 该 Tab 当前是否仍挂载（决定 warm vs remount）
 */
export const beginTabSwitch = (from: string, to: string, everVisited: boolean, stillMounted: boolean): number => {
  try {
    switchToken += 1
    const kind: SwitchKind = !everVisited ? 'first' : (stillMounted ? 'warm' : 'remount')
    pending = { token: switchToken, from, to, kind, t0: performance.now() }
    return switchToken
  } catch {
    return -1
  }
}

/**
 * 结束记录。token 不匹配则丢弃（说明用户在测量期间又切了一次）。
 */
export const endTabSwitch = (token: number, actualTab?: string) => {
  try {
    if (!pending || pending.token !== token) return
    // 车机（v1.9.115）：核对实际落点。
    // A→B→A 被批处理时 activeTab 不变，effect 不触发，pending 会遗留；
    // 即便触发了，也要确认落点就是当初的目标，否则是错配。
    if (actualTab != null && pending.to !== actualTab) { pending = null; return }
    const ms = Math.round(performance.now() - pending.t0)
    // 过滤明显异常值
    if (ms < 0 || ms > 30000) { pending = null; return }
    records.push({ from: pending.from, to: pending.to, kind: pending.kind, commitMs: ms, at: nowText() })
    if (records.length > MAX_RECORDS) records.shift()
    pending = null
  } catch { /* 诊断失败不影响切换 */ }
}

export const getSwitchRecords = (): SwitchRecord[] => records.slice()

export const getSwitchSummary = () => {
  const byKind = (k: SwitchKind) => records.filter(r => r.kind === k)
  const avg = (list: SwitchRecord[]) => list.length
    ? Math.round(list.reduce((s, r) => s + r.commitMs, 0) / list.length)
    : null
  const first = byKind('first')
  const warm = byKind('warm')
  const remount = byKind('remount')
  return {
    first: { count: first.length, avg: avg(first) },
    warm: { count: warm.length, avg: avg(warm) },
    remount: { count: remount.length, avg: avg(remount) },
  }
}
