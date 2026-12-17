const logs: string[] = []
const t0 = Date.now()

// 原生侧写入能力（首次调用时才解析，避免模块加载期依赖原生模块就绪）
let nativeWriter: ((label: string) => void) | null = null
let nativeLookupDone = false

const getNativeWriter = () => {
  if (nativeLookupDone) return nativeWriter
  nativeLookupDone = true
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('@/utils/nativeModules/utils') as { bootTrace?: (label: string) => void }
    nativeWriter = mod.bootTrace ?? null
  } catch {
    nativeWriter = null
  }
  return nativeWriter
}

/**
 * 启动打点。
 *
 * 每行带「距 JS 引擎启动的毫秒数」，同时写进内存（失败弹窗用）和原生 boot_trace.log
 * （用户可以用文件管理器直接打开看）。
 */
export const bootLog = (...msgs: any[]) => {
  const dt = Date.now() - t0
  const text = msgs.map(m => typeof m == 'string' ? m : JSON.stringify(m)).join(' ')
  logs.push(`[${String(dt).padStart(5, ' ')}ms] ${text}`)
  try {
    getNativeWriter()?.(`+${dt}ms ${text}`)
  } catch { /* 原生不可用时静默 */ }
}

export const getBootLog = () => {
  return logs.join('\n')
}

/** 距 JS 引擎启动时刻的毫秒数。 */
export const getBootElapsed = () => Date.now() - t0
