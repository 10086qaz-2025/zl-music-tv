import { DeviceEventEmitter } from 'react-native'
import { togglePlay, playNext, playPrev } from '@/core/player/player'
import { hideDesktopLyric, toggleDesktopLyricLock } from '@/core/desktopLyric'
import { updateSetting } from '@/core/common'
import settingState from '@/store/setting/state'
import playerState from '@/store/player/state'
import { showTVToast } from '@/components/TV/TVToast'

/**
 * 桌面歌词「轻点操作条」回调（v1.9.47）。
 *
 * 车机上桌面歌词是系统级悬浮窗，用户点歌词会弹出一条原生小操作条
 * （上一首 / 播放暂停 / 下一首 / 解锁），这里负责把原生事件翻译成播放动作。
 * 在 App 启动时调用一次 registerDesktopLyricActions()。
 */
const handleAction = (action: string) => {
  switch (action) {
    case 'prev':
      void playPrev()
      break
    case 'next':
      void playNext()
      break
    case 'toggle':
      if (playerState.playMusicInfo.musicInfo) togglePlay()
      break
    case 'unlock': {
      const next = !settingState.setting['desktopLyric.isLock']
      void toggleDesktopLyricLock(next)
      updateSetting({ 'desktopLyric.isLock': next })
      showTVToast(next ? '桌面歌词已锁定' : '桌面歌词已解锁，可拖动')
      break
    }
    case 'lock':
      void toggleDesktopLyricLock(true)
      updateSetting({ 'desktopLyric.isLock': true })
      showTVToast('桌面歌词已锁定，点歌词可解锁')
      break
    // 车机（v1.9.87）：操作条新增「关闭歌词」。
    // 旧版没有这个按钮，用户只能进设置页关，非常反人类。
    case 'close':
      void hideDesktopLyric()
      updateSetting({ 'desktopLyric.enable': false })
      showTVToast('桌面歌词已关闭')
      break
    default:
      break
  }
}

let subscribed = false

export const registerDesktopLyricActions = () => {
  if (subscribed) return
  subscribed = true
  DeviceEventEmitter.addListener('lyric-action', (payload?: { action?: string }) => {
    if (!payload?.action) return
    try {
      handleAction(payload.action)
    } catch { /* 后台态下播放核心异常时静默，避免影响歌词悬浮窗 */ }
  })
}