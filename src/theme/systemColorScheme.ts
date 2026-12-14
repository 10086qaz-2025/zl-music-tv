/**
 * 系统深浅色的全局可订阅快照。
 *
 * 为什么不用 React Native 自带的 useColorScheme：
 * - 本工程走 react-native-navigation（NavigationActivity），冷启动与部分机型上
 *   Appearance.getColorScheme() 可能拿到 null/旧值，且系统切换深浅色时
 *   「不重建 Activity」的配置路径下 change 事件偶发不触发；
 * - 车机（吉利 E01 / Android 5.1）没有系统深色模式，RN Appearance 返回值不可靠。
 *
 * 因此这里做双保险：
 * 1. 订阅 RN Appearance change（正常机型直接生效）；
 * 2. 订阅原生 `system-color-scheme-changed` 事件（原生直接读 Configuration.uiMode，
 *    绕开 RN Appearance 的链路）；
 * 3. 启动时用原生 `getSystemColorScheme` 兜底读一次，避免首帧拿不到。
 */

import { useSyncExternalStore } from 'react'
import { Appearance, NativeEventEmitter, NativeModules } from 'react-native'

const { UtilsModule } = NativeModules

export type SystemColorScheme = 'light' | 'dark'

let currentScheme: SystemColorScheme = Appearance.getColorScheme() === 'light' ? 'light' : 'dark'
const listeners = new Set<() => void>()

const emitChange = () => {
  for (const listener of listeners) listener()
}

const setScheme = (scheme: string | null | undefined) => {
  const next: SystemColorScheme = scheme === 'light' ? 'light' : 'dark'
  if (next !== currentScheme) {
    currentScheme = next
    emitChange()
  }
}

// 1) RN Appearance 订阅（正常链路）
try {
  Appearance.addChangeListener(({ colorScheme }) => { setScheme(colorScheme) })
} catch {
  /* 不可用时静默，走原生兜底 */
}

// 2) 原生事件订阅（Configuration.uiMode 直接读取，绕开 RN Appearance 偶发不触发）
try {
  const emitter = new NativeEventEmitter(UtilsModule)
  emitter.addListener('system-color-scheme-changed', (event: { colorScheme?: string }) => {
    setScheme(event?.colorScheme)
  })
} catch {
  /* 不可用时静默 */
}

// 3) 启动时原生兜底读一次（避免 RN Appearance 首帧 null 被当成深色）
try {
  UtilsModule?.getSystemColorScheme?.().then((scheme: string) => {
    setScheme(scheme)
  }).catch(() => {})
} catch {
  /* 不可用时静默 */
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const getSnapshot = (): SystemColorScheme => currentScheme

/** 读取当前系统深浅色，并在系统切换时自动触发重渲染（已含原生兜底） */
export const useSystemColorScheme = (): SystemColorScheme =>
  useSyncExternalStore(subscribe, getSnapshot)
