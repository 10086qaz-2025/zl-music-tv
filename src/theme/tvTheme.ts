import { useSyncExternalStore } from 'react'
import { useSettingValue } from '@/store/setting/hook'
import { useSystemColorScheme } from './systemColorScheme'
import { useDayNightScheme } from './dayNightScheme'
import {
  getTVPalette,
  normalizeTVThemeMode,
  resolveEffectiveTVTheme,
  type TVPalette,
  type TVThemeMode,
} from './tvPalette'

export {
  getTVPalette,
  normalizeTVThemeMode,
  resolveEffectiveTVTheme,
  TV_DARK_PALETTE,
  TV_LIGHT_PALETTE,
  TV_THEME_MODE_OPTIONS,
  type TVPalette,
  type TVThemeMode,
  type TVThemeModeOption,
  type TVThemeModeSetting,
} from './tvPalette'

/** 读取用户选中的三态外观偏好（深色 / 浅色 / 根据系统） */
export const useTVThemeMode = (): TVThemeMode => {
  const rawMode = useSettingValue('tv.themeMode')
  const legacyLight = !!useSettingValue('tv.playerLightTheme')
  return normalizeTVThemeMode(rawMode, legacyLight)
}

/** 读取全局 TV 外观偏好并结合系统深浅色，返回当前生效的完整色板 */
// 车机（v1.9.101）：当前小时的全局单例订阅。
//
// 【原问题】useTVTheme 被 39 个组件调用，每个实例在「按时间」模式下都会
// 各自创建一个 60 秒的 setInterval —— 39 个定时器每分钟各唤醒一次 JS 线程，
// 只为检查小时数变没变。车机上这是纯浪费。
//
// 【现在】模块级只保留一个定时器 + 一个订阅集合，
// 所有组件通过 useSyncExternalStore 共享同一份「当前小时」快照。
// 定时器只在有人订阅时才运行，最后一个订阅者卸载后自动清理。
let currentHour = new Date().getHours()
const hourListeners = new Set<() => void>()
let hourTimer: ReturnType<typeof setInterval> | null = null

const checkHour = () => {
  const h = new Date().getHours()
  if (h === currentHour) return
  currentHour = h
  for (const listener of hourListeners) listener()
}

const subscribeHour = (listener: () => void) => {
  hourListeners.add(listener)
  // 第一个订阅者：启动定时器
  if (hourTimer == null) {
    hourTimer = setInterval(checkHour, 60 * 1000)
  }
  return () => {
    hourListeners.delete(listener)
    // 最后一个订阅者离开：停掉定时器
    if (hourListeners.size === 0 && hourTimer != null) {
      clearInterval(hourTimer)
      hourTimer = null
    }
  }
}

const getHourSnapshot = () => currentHour

// 非「按时间」模式下用空订阅，完全不启动定时器（对齐 v1.9.100 的行为）
const noopSubscribe = () => () => { /* noop */ }

export const useTVTheme = (): TVPalette => {
  const mode = useTVThemeMode()
  const systemScheme = useSystemColorScheme()
  const dayNightScheme = useDayNightScheme()
  // 车机（v1.9.108）：只有「按时间」模式才订阅小时变化。
  // v1.9.101 曾改成无条件订阅，导致所有主题模式都常驻一个 60 秒定时器，
  // 比原版（v1.9.100 的 if (mode !== 'auto') return）还多。
  // 现在：全局单例 + 仅 auto 模式订阅，既省掉 39 个定时器，也不多跑一个。
  const hour = useSyncExternalStore(
    mode === 'auto' ? subscribeHour : noopSubscribe,
    getHourSnapshot,
  )
  const effective = resolveEffectiveTVTheme(mode, systemScheme, hour, dayNightScheme)
  return getTVPalette(effective === 'light')
}
