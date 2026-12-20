import '@/utils/errorHandle'
import { init as initLog } from '@/utils/log'
import { bootLog, getBootLog, getBootElapsed } from '@/utils/bootLog'
import '@/config/globalData'
import { storageDataPrefix } from '@/config/constant'
import { preloadDataMultiple } from '@/plugins/storage'
import { hydrateTVBoardSource } from '@/core/tvBootCache'
import { getFontSize } from '@/utils/data'
import { exitApp } from './utils/nativeModules/utils'
import { windowSizeTools } from '@/utils/windowSizeTools'
import { listenLaunchEvent } from './navigation/regLaunchedEvent'
import { tipDialog } from './utils/tools'
import { resolveIsTV, getCachedIsTV } from '@/utils/tvMode'
import { AppState } from 'react-native'
import { pause } from '@/core/player/player'
import settingState from '@/store/setting/state'
import { shouldAutoPauseOnBackground } from '@/screens/TV/tvPreferences'
import { registerDesktopLyricActions } from '@/core/desktopLyricActions'
import { applyTVUiScale } from '@/theme/tv'
import { setVisibility } from '@/utils/perfProbe'
import { getTVUiScaleRatio } from '@/theme/tvUiScale'

bootLog('app.ts loaded (bundle parsed)')
listenLaunchEvent()

const STARTUP_PRELOAD_KEYS = [
  storageDataPrefix.fontSize,
  storageDataPrefix.setting,
  storageDataPrefix.userApi,
  storageDataPrefix.playInfo,
  storageDataPrefix.userList,
  storageDataPrefix.dislikeList,
  'tv_board_source',
  'tv_recent_plays',
  'tv_followed_singers',
] as const

void Promise.all([
  preloadDataMultiple(STARTUP_PRELOAD_KEYS),
  windowSizeTools.init(),
  resolveIsTV(),
]).then(async([preloaded]) => {
  // 先应用整体界面缩放（布局层）：必须在任何 TV UI 组件模块动态加载前完成，
  // 否则组件 styles 已按旧 tvMetrics.scale 算好，改倍率不会生效。
  const setting = preloaded[storageDataPrefix.setting] as LX.AppSetting | undefined
  applyTVUiScale(getTVUiScaleRatio(setting?.['tv.uiScale']))

  hydrateTVBoardSource(preloaded.tv_board_source)
  // 桌面歌词轻点操作条（上一首/暂停/下一首/解锁）的回调，越早注册越稳
  registerDesktopLyricActions()
  const fontSize = await getFontSize()
  global.lx.fontSize = fontSize
  bootLog('Font size setting loaded.')
  bootLog(`TV mode: ${getCachedIsTV()}`)

  if (getCachedIsTV()) {
    AppState.addEventListener('change', state => {
      if (state === 'background' && global.lx.playerStatus.isInitialized && shouldAutoPauseOnBackground(true, !!settingState.setting['tv.backgroundPlay'])) {
        void pause()
      }
    })
    bootLog('TV background auto-pause listener enabled.')
  }

  // 车机（v1.9.114）：把 AppState 同步给性能探针，
  // 让轮询计数能按前台/后台分桶（原来只有单一累计计数，会假阳性）。
  setVisibility(AppState.currentState)
  AppState.addEventListener('change', state => { setVisibility(state) })

  let isInited = false
  let handlePushedHomeScreen: () => void | Promise<void>

  const tryGetBootLog = () => {
    try {
      return getBootLog()
    } catch (err) {
      return 'Get boot log failed.'
    }
  }

  const handleInit = async() => {
    if (isInited) return
    void initLog()
    const { default: init } = await import('@/core/init')
    try {
      handlePushedHomeScreen = await init()
    } catch (err: any) {
      void tipDialog({
        title: 'Init Failed',
        message: `Boot Log:\n${tryGetBootLog()}\n\n${(err.stack ?? err.message) as string}`,
        btnText: 'Exit',
        bgClose: false,
      }).then(() => {
        exitApp()
      })
      return
    }
    isInited ||= true
  }
  bootLog('core/init imported')
  const { init: initNavigation, navigations } = await import('@/navigation')
  bootLog('navigation imported')

  initNavigation(async() => {
    await handleInit()
    if (!isInited) return

    bootLog('init done at ' + getBootElapsed() + 'ms, pushing home')
    await navigations.pushHomeScreen().then(() => {
      bootLog('home screen pushed')
      void handlePushedHomeScreen()
    }).catch((err: any) => {
      void tipDialog({
        title: 'Error',
        message: err.message,
        btnText: 'Exit',
        bgClose: false,
      }).then(() => {
        exitApp()
      })
    })
  })
}).catch((err) => {
  void tipDialog({
    title: 'Init Failed',
    message: `Boot Log:\n\n${(err.stack ?? err.message) as string}`,
    btnText: 'Exit',
    bgClose: false,
  }).then(() => {
    exitApp()
  })
})
