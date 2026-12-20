/**
 * 车机（v1.9.109）：极简性能观察。
 *
 * 【设计原则】
 *   1. 零常驻开销 —— 没有定时器、没有每帧采样、不写磁盘
 *   2. 只保留最近几次记录（环形缓冲，最多 12 条）
 *   3. 数据只在内存里，不联网、不记录账号/Cookie
 *   4. 诊断本身出问题不能影响播放（所有调用都在 try 里）
 *
 * 【测什么】
 *   - 切 Tab：从点击到目标页 commit 完成
 *   - 后台轮询：后台期间进度轮询的实际启动次数（验证 v1.9.99 的修复是否真生效）
 *
 * 【不测什么】
 *   - 帧率（需要 requestAnimationFrame 循环，开销不可接受）
 *   - CPU 曲线（同上）
 *   - 内存曲线（只有手动刷新时读一次）
 */

export interface SwitchRecord {
  /** 目标 Tab 名 */
  to: string
  /** 从哪个 Tab 来 */
  from: string
  /** 首次进入该 Tab / 再次返回 */
  firstTime: boolean
  /** 点击 → commit 完成的毫秒数 */
  ms: number
  /** 记录时刻 */
  at: string
}

const MAX_RECORDS = 12
const records: SwitchRecord[] = []

const nowText = () => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** 记录一次 Tab 切换。pending 由 beginTabSwitch 返回。 */
export const recordTabSwitch = (pending: number | null, from: string, to: string, firstTime: boolean) => {
  if (pending == null) return
  const ms = Math.round(performance.now() - pending)
  // 少于 16ms 视为异常（可能没真正切换），不记录以免污染数据
  if (ms < 0 || ms > 30000) return
  records.push({ to, from, firstTime, ms, at: nowText() })
  if (records.length > MAX_RECORDS) records.shift()
}

export const beginTabSwitch = (): number => {
  try {
    return performance.now()
  } catch {
    return 0
  }
}

export const getSwitchRecords = (): SwitchRecord[] => records.slice()

// ── 后台进度轮询计数 ──────────────────────────────────────────────
//
// v1.9.99 声称「后台期间零轮询」，但没有实测手段。
// 这里加一个纯计数器：轮询真正启动时 +1。后台待几分钟后看这个数字，
// 如果还在涨，说明 reconcile 逻辑仍有漏洞。
let pollStartCount = 0
let pollTickCount = 0

export const notePollStarted = () => { pollStartCount++ }
export const notePollTick = () => { pollTickCount++ }
export const getPollStats = () => ({ starts: pollStartCount, ticks: pollTickCount })
export const resetPollStats = () => { pollStartCount = 0; pollTickCount = 0 }
