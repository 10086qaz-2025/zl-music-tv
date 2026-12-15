import { useEffect, useState } from 'react'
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
export const useTVTheme = (): TVPalette => {
  const mode = useTVThemeMode()
  const systemScheme = useSystemColorScheme()
  const dayNightScheme = useDayNightScheme()
  // 「按时间」模式需要当前小时，每分钟刷新一次即可在 6:00/18:00 边界自动切换深浅色
  const [hour, setHour] = useState(() => new Date().getHours())
  useEffect(() => {
    if (mode !== 'auto') return
    const timer = setInterval(() => {
      setHour(prev => {
        const h = new Date().getHours()
        return prev === h ? prev : h
      })
    }, 60 * 1000)
    return () => clearInterval(timer)
  }, [mode])
  const effective = resolveEffectiveTVTheme(mode, systemScheme, hour, dayNightScheme)
  return getTVPalette(effective === 'light')
}
