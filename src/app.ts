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

  let isInited = false
  let handlePushedHomeScreen: () => void | Promise<void>
  // 车机（v1.9.111）：把初始化收敛成单一 Promise。
  // 保证并发调用（提前启动 + 导航就绪后回调）等待的是同一次初始化，
  // 而不是第二个调用看到 isInited=false 又跑一遍。
  let initPromise: Promise<void> | null = null

  const tryGetBootLog = () => {
    try {
      return getBootLog()
    } catch (err) {
      return 'Get boot log failed.'
    }
  }

  const doInit = async() => {
    if (isInited) return
    void initLog()
    // 车机（v1.9.111）：把整个初始化包进 try/catch。
    // 因为现在它是提前启动的 Promise，如果 import 阶段就失败，
    // 未捕获的 rejection 会变成全局错误。这里统一兜住。
    try {
      const { default: init } = await import('@/core/init')
      handlePushedHomeScreen = await init()
      isInited ||= true
    } catch (err: any) {
      void tipDialog({
        title: 'Init Failed',
        message: `Boot Log:\n${tryGetBootLog()}\n\n${(err.stack ?? err.message) as string}`,
        btnText: 'Exit',
        bgClose: false,
      }).then(() => {
        exitApp()
      })
    }
  }

  const handleInit = (): Promise<void> => {
    initPromise ??= doInit()
    return initPromise
  }

  bootLog('core/init imported')

  // 车机（v1.9.111）：核心初始化与导航模块加载并行。
  //
  // 【原来为什么慢】原代码是严格串行：
  //     await import('@/navigation')   // 加载导航模块
  //     initNavigation(callback)       // 注册监听，然后等 RNN 原生发 appLaunched
  //       └─ callback 里才 await handleInit()  // 此时才开始读设置/歌单
  //
  // 实测日志（手机，2160ms 总启动）：
  //     +749ms   navigation imported
  //     +1213ms  Initing...            ← 中间 468ms 什么都没做，纯等 RNN 启动
  //     +1248ms  init done             ← 初始化本身只用 19ms
  //
  // 这 468ms 完全在等原生导航框架，而 handleInit() 里的工作
  // （读设置、读歌单、初始化音源）根本不依赖导航 —— 可以提前并行跑。
  //
  // 【现在】先启动 handleInit()，再加载导航模块。两者并行，
  // 等 RNN 就绪时初始化很可能已经做完，这 468ms 就被利用起来了。
  //
  // 【风险控制】handleInit 里的错误处理和 isInited 判断保持不变；
  // 如果初始化失败，isInited 保持 false，后续 pushHomeScreen 会跳过。
  bootLog('early init started (parallel with navigation)')
  const earlyInit = handleInit().then(() => {
    bootLog('early init finished at ' + getBootElapsed() + 'ms')
  })
  const navPromise = import('@/navigation').then(mod => {
    bootLog('navigation imported')
    return mod
  })
  const [{ init: initNavigation, navigations }] = await Promise.all([navPromise, earlyInit])

  initNavigation(async() => {
    // 这里 await 的是一个已经开始的 Promise，如果已完成则立即返回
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
