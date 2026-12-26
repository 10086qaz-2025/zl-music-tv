import { AppState, NativeEventEmitter, NativeModules } from 'react-native'

const { UtilsModule } = NativeModules

export type TVRemoteEventType =
  | 'playPause'
  | 'rewind'
  | 'fastForward'
  | 'stop'
  | 'next'
  | 'previous'
  | 'down'
  | 'up'
  | 'left'
  | 'right'
  | 'select'
  | 'menu'
  | 'back'

export interface TVRemoteEvent {
  eventType: TVRemoteEventType
  eventKeyAction: number
  repeatCount: number
  keyCode: number
}

export const exitApp = UtilsModule.exitApp

export const restartApp = UtilsModule.restartApp

export const getSupportedAbis = UtilsModule.getSupportedAbis

export const installApk = (filePath: string, fileProviderAuthority: string) => UtilsModule.installApk(filePath, fileProviderAuthority)


export const screenkeepAwake = () => {
  if (global.lx.isScreenKeepAwake) return
  global.lx.isScreenKeepAwake = true
  UtilsModule.screenkeepAwake()
}
export const screenUnkeepAwake = () => {
  // console.log('screenUnkeepAwake')
  if (!global.lx.isScreenKeepAwake) return
  global.lx.isScreenKeepAwake = false
  UtilsModule.screenUnkeepAwake()
}

export const getWIFIIPV4Address = UtilsModule.getWIFIIPV4Address as () => Promise<string>

export const getDominantColor = (imageUrl: string) => UtilsModule.getDominantColor(imageUrl) as Promise<string | null>

// 手机页「运行日志」的 JS 侧入口：排查真机按键/焦点问题用
export const debugLog = (message: string) => {
  try { UtilsModule.debugLog(message) } catch { /* 原生侧不可用时静默 */ }
}

// 系统输入法弹出期间放行遥控器按键给 Android 系统（Issue #21）
export const setImePassthrough = (enabled: boolean) => {
  try { UtilsModule.setImePassthrough(enabled) } catch { /* 原生侧不可用时静默 */ }
}

// 同步开机动画开关与深浅主题到原生 SharedPreferences，确保下次冷启动 0ms 匹配正确背景色
export const syncBootSplashPrefs = (enabled: boolean, themeMode: string, legacyLight: boolean) => {
  try { UtilsModule.syncBootSplashPrefs(enabled, themeMode, legacyLight) } catch { /* 原生侧不可用时静默 */ }
}

// 通知原生开机动画：TV 首页首帧已挂载就绪，可在 2.2s 定格后平滑呼吸淡出
/** JS 侧启动打点：写入原生 boot_trace.log，用于定位启动耗时。 */
export const bootTrace = (label: string) => {
  try { (UtilsModule as any).bootTrace(label) } catch { /* 原生不可用时静默 */ }
}

export const markTVHomeReady = () => {
  try { UtilsModule.markTVHomeReady() } catch { /* 原生侧不可用时静默 */ }
}

// 车机（v1.9.109）：读取原生 boot_trace.log 全文，供设置页诊断面板显示。
// 这个文件里已有 20+ 个原生打点，不需要 adb / logcat。
export const readBootTrace = async(): Promise<string> => {
  try {
    return (await (UtilsModule as any).readBootTrace()) ?? ''
  } catch {
    return ''
  }
}

export interface MemoryInfo {
  javaUsedMb: number
  javaMaxMb: number
  systemAvailMb: number
  systemTotalMb: number
  lowMemory: boolean
}

// 车机（v1.9.109）：当前进程运行时内存，供诊断面板显示。
export const getMemoryInfo = async(): Promise<MemoryInfo | null> => {
  try {
    return (await (UtilsModule as any).getMemoryInfo()) ?? null
  } catch {
    return null
  }
}

// 车机（v1.9.119）：本进程 PSS / CPU 区间采样（「油耗表」）。
// 只由用户主动触发，不启动后台定时器；失败返回 null，不显示估算值。
export interface ProcessStats {
  pid: number
  pssKb: number        // -1 表示 API 22 上不可用
  cpuPercent: number   // -1 表示没有可用的同 PID 基线
  windowSec: number    // CPU 区间时长（秒）
}

export const getProcessStats = async(): Promise<ProcessStats | null> => {
  try {
    return (await (UtilsModule as any).getProcessStats()) ?? null
  } catch {
    return null
  }
}

export const resetProcessStatsBaseline = () => {
  try { (UtilsModule as any).resetProcessStatsBaseline() } catch { /* 静默 */ }
}

// 车机（v1.9.110）：把 boot_trace.log 导出到文件管理器能看到的目录。
// 返回 { path, fileName, isPublic }，path 直接显示给用户。
export const exportBootTrace = async(): Promise<{ path: string, fileName: string, isPublic: boolean } | null> => {
  try {
    return (await (UtilsModule as any).exportBootTrace()) ?? null
  } catch {
    return null
  }
}

// 在偏好页一键实时预览暗黑 / 亮色两套原生 60fps 开机动画
export const previewBootAnimation = (isLight: boolean) => {
  try { UtilsModule.previewBootAnimation(isLight) } catch { /* 原生侧不可用时静默 */ }
}

// 原生侧因返回键退出 IME 放行态时通知 JS 侧同步 blur 与复位
export const onImeExit = (handler: () => void): (() => void) => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    const eventEmitter = new NativeEventEmitter(UtilsModule)
    const eventListener = eventEmitter.addListener('ime-exit', () => {
      handler()
    })
    return () => {
      eventListener.remove()
    }
  } catch {
    return () => { }
  }
}

export const isTVDevice = UtilsModule.isTVDevice as () => Promise<boolean>

export const requestTVFocus = UtilsModule.requestTVFocus as (reactTag: number) => void

export const getDeviceName = async(): Promise<string> => {
  return UtilsModule.getDeviceName().then((deviceName: string) => deviceName || 'Unknown')
}

export const isNotificationsEnabled = UtilsModule.isNotificationsEnabled as () => Promise<boolean>

export const requestNotificationPermission = async() => new Promise<boolean>((resolve) => {
  let subscription = AppState.addEventListener('change', (state) => {
    if (state != 'active') return
    subscription.remove()
    setTimeout(() => {
      void isNotificationsEnabled().then(resolve)
    }, 1000)
  })
  UtilsModule.openNotificationPermissionActivity().then((result: boolean) => {
    if (result) return
    subscription.remove()
    resolve(false)
  })
})

export const shareText = async(shareTitle: string, title: string, text: string): Promise<void> => {
  UtilsModule.shareText(shareTitle, title, text)
}

export const getSystemLocales = async(): Promise<string> => {
  return UtilsModule.getSystemLocales()
}

export const onScreenStateChange = (handler: (state: 'ON' | 'OFF') => void): () => void => {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
  const eventEmitter = new NativeEventEmitter(UtilsModule)
  const eventListener = eventEmitter.addListener('screen-state', event => {
    handler(event.state as 'ON' | 'OFF')
  })

  return () => {
    eventListener.remove()
  }
}

export const getWindowSize = async(): Promise<{ width: number, height: number }> => {
  return UtilsModule.getWindowSize()
}

export const onWindowSizeChange = (handler: (size: { width: number, height: number }) => void): () => void => {
  UtilsModule.listenWindowSizeChanged()
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
  const eventEmitter = new NativeEventEmitter(UtilsModule)
  const eventListener = eventEmitter.addListener('screen-size-changed', event => {
    handler(event as { width: number, height: number })
  })

  return () => {
    eventListener.remove()
  }
}

export const onTVRemoteEvent = (handler: (event: TVRemoteEvent) => void): () => void => {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
  const eventEmitter = new NativeEventEmitter(UtilsModule)
  const eventListener = eventEmitter.addListener('tv-remote-event', event => {
    handler(event as TVRemoteEvent)
  })

  return () => {
    eventListener.remove()
  }
}

export const isIgnoringBatteryOptimization = async(): Promise<boolean> => {
  return UtilsModule.isIgnoringBatteryOptimization()
}

export const requestIgnoreBatteryOptimization = async() => new Promise<boolean>((resolve) => {
  let subscription = AppState.addEventListener('change', (state) => {
    if (state != 'active') return
    subscription.remove()
    setTimeout(() => {
      void isIgnoringBatteryOptimization().then(resolve)
    }, 1000)
  })
  UtilsModule.requestIgnoreBatteryOptimization().then((result: boolean) => {
    if (result) return
    subscription.remove()
    resolve(false)
  })
})

export const startLanImportServer = (port: number) => UtilsModule.startLanImportServer(port) as Promise<{ ip: string, port: number, token: string }>

export const stopLanImportServer = () => UtilsModule.stopLanImportServer() as Promise<void>

export const generateQRCodeBase64 = (text: string, size = 560) => UtilsModule.generateQRCodeBase64(text, size) as Promise<string>

export const pushLanSources = (sourcesJson: string) => UtilsModule.pushLanSources(sourcesJson) as Promise<void>

export const pushLanSonglists = async(songlistsJson: string): Promise<void> => {
  await UtilsModule.pushLanSonglists(songlistsJson)
}

export const pushLanSyncStatus = async(syncStatusJson: string): Promise<void> => {
  try { await UtilsModule.pushLanSyncStatus(syncStatusJson) } catch { /* 原生侧不可用时静默 */ }
}

export const pushLanSonglistExport = async(json: string): Promise<void> => {
  await UtilsModule.pushLanSonglistExport(json)
}

export const pushLanSearchHistory = async(historyJson: string): Promise<void> => {
  try { await UtilsModule.pushLanSearchHistory(historyJson) } catch { /* 原生侧不可用时静默 */ }
}

export const onLanSourceEvent = (handler: (event: { action: string, payload: string }) => void): (() => void) => {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
  const eventEmitter = new NativeEventEmitter(UtilsModule)
  const eventListener = eventEmitter.addListener('lan-source-event', event => {
    handler(event as { action: string, payload: string })
  })

  return () => {
    eventListener.remove()
  }
}

/**
 * 车机（v1.9.94）：从封面 URL 提取主色，用于首页动态背景。
 *
 * 原生侧用 inSampleSize 把图降到 16x16 再采样，一张 1000x1000 封面
 * 只解出 256 个像素（几十 KB 内存，几毫秒），取完立即 recycle。
 * 失败返回 null，调用方回退到默认配色。
 */
export const getImageDominantColor = async(url: string): Promise<[number, number, number] | null> => {
  if (!url) return null
  try {
    const res = await UtilsModule.getImageDominantColor(url)
    if (!res || !Array.isArray(res) || res.length < 3) return null
    return [res[0], res[1], res[2]]
  } catch {
    return null
  }
}
