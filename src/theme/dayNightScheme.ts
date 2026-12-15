/**
 * 车机大灯 / 昼夜状态的全局可订阅快照（配合 Tasker 发送显式广播）。
 *
 * 链路：Tasker 监听 logcat 的 CAN 大灯状态（BCM_PositionLightSts）→
 *      发送广播 cn.toside.music.mobile.zl.action.DAY_NIGHT_CHANGE（extra EXTRA_DAY_NIGHT_MODE:0/2）→
 *      原生 DayNightReceiver 接收 → 推 `day-night-changed` 事件 → 这里更新快照。
 *
 * 主题选「跟随大灯」时，day=浅色、night=深色；冷启动未收到广播前默认 day。
 */

import { useSyncExternalStore } from 'react'
import { NativeEventEmitter, NativeModules } from 'react-native'

const { UtilsModule } = NativeModules

export type DayNightScheme = 'day' | 'night'

let currentDayNight: DayNightScheme = 'day'
const listeners = new Set<() => void>()

const emitChange = () => {
  for (const listener of listeners) listener()
}

const setDayNight = (mode: string | null | undefined) => {
  const next: DayNightScheme = mode === 'night' ? 'night' : 'day'
  if (next !== currentDayNight) {
    currentDayNight = next
    emitChange()
  }
}

try {
  const emitter = new NativeEventEmitter(UtilsModule)
  emitter.addListener('day-night-changed', (event: { mode?: string }) => {
    setDayNight(event?.mode)
  })
} catch {
  /* 原生不可用时静默 */
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const getSnapshot = (): DayNightScheme => currentDayNight

/** 读取当前大灯昼夜状态，并在收到车机大灯广播时自动触发重渲染 */
export const useDayNightScheme = (): DayNightScheme =>
  useSyncExternalStore(subscribe, getSnapshot)
