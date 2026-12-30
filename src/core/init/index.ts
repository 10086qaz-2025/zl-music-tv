import { initSetting, showPactModal, updateSetting } from '@/core/common'
import registerPlaybackService from '@/plugins/player/service'
import initTheme from './theme'
import initI18n from './i18n'
import initUserApi from './userApi'
import initPlayer from './player'
import dataInit from './dataInit'
import initSync from './sync'
import initCommonState from './common'
import { startQqAutoSync } from '@/core/qqAutoSync'
import { initDeeplink } from './deeplink'
import { setApiSource } from '@/core/apiSource'
import commonActions from '@/store/common/action'
import settingState from '@/store/setting/state'
import { checkUpdate } from '@/core/version'
import { bootLog } from '@/utils/bootLog'
import { cheatTip } from '@/utils/tools'
import { getCachedIsTV } from '@/utils/tvMode'
import { ensureTVPresetUserApi } from '@/core/tvPresetUserApi'
import { state as userApiState } from '@/store/userApi/state'
import { TV_PRESET_USER_API_CANDIDATES } from '@/config/tvPresetUserApi'
import apiSourceInfo from '@/utils/musicSdk/api-source-info'
import { resolveTVStartupApiSource } from '@/screens/TV/tvPreferences'
import { LEGACY_TV_HOME_QUICK_SLOTS, DEFAULT_TV_HOME_QUICK_SLOTS } from '@/screens/TV/tvPreferences'
import { debugLog, syncBootSplashPrefs } from '@/utils/nativeModules/utils'
import { preloadTVHomeCache } from '@/core/tvHomeCache'

let isFirstPush = true
const handlePushedHomeScreen = async() => {
  const isTVMode = getCachedIsTV()

  if (!isTVMode) await cheatTip()

  if (settingState.setting['common.isAgreePact'] || isTVMode) {
    if (isFirstPush) {
      isFirstPush = false
      if (!isTVMode) void checkUpdate()
      void initDeeplink()
    }
  } else {
    if (isFirstPush) isFirstPush = false
    showPactModal()
  }
}

let isInited = false
export default async() => {
  if (isInited) return handlePushedHomeScreen
  bootLog('Initing...')
  commonActions.setFontSize(global.lx.fontSize)
  bootLog('Font size changed.')
  const setting = await initSetting()
  bootLog('Setting inited.')
  // 车机（v1.9.120）：预读首页缓存，和后面的 theme/i18n 初始化并行。
  // 日志显示两个缓存 key 读盘各花 1.6~2.1 秒，等首页 effect 去读时早已错过
  // 「缓存秒开」的时机。这里提前批量预读，首页就能直接命中内存缓存。
  // 不 await：它只影响首页首屏数据，不应拖慢初始化。
  preloadTVHomeCache()
  if (getCachedIsTV()) {
    syncBootSplashPrefs(
      true,
      setting['tv.themeMode'] || '',
      Boolean(setting['tv.playerLightTheme']),
    )
  }
  // console.log(setting)

  await Promise.all([
    initTheme(setting),
    initI18n(setting),
  ])
  bootLog('Theme & I18n inited.')

  registerPlaybackService()
  bootLog('Playback Service Registered.')

  // 并行启动音源 QuickJS 预热、播放器恢复、歌单数据与公共状态初始化，缩短冷启动关键路径
  const initApiTask = (async() => {
    await initUserApi(setting)
    bootLog('User Api inited.')

    if (getCachedIsTV()) {
      const startupDecision = resolveTVStartupApiSource({
        rememberLastSource: Boolean(setting['tv.rememberLastSource']),
        savedApiSource: setting['common.apiSource'],
        userApiIds: userApiState.list.map(item => item.id),
        presetIds: TV_PRESET_USER_API_CANDIDATES.map(item => item.id),
        removedSources: setting['common.tvRemovedSources'] ?? [],
        builtinIds: apiSourceInfo.filter(item => !item.disabled).map(item => item.id),
      })
      if (startupDecision.mode === 'saved') {
        debugLog(`[音源] 启动恢复上次音源: ${startupDecision.apiId}`)
        setApiSource(startupDecision.apiId)
        bootLog(`TV restored last Api: ${startupDecision.apiId}`)
      } else {
        await ensureTVPresetUserApi()
        bootLog('TV preset User Api ensured.')
      }
    } else {
      setApiSource(setting['common.apiSource'])
      bootLog('Api inited.')
    }
  })()

  // 车机适配：冷启动关键路径瘦身。
  //
  // 原来首页要等「音源 QuickJS 预热 + 播放器恢复 + 歌单数据 + 公共状态」全部完成
  // 才 pushHomeScreen，MT6735 上这一段要 1.5~3 秒，期间用户只看到开屏遮罩。
  //
  // 现在只等「首页渲染必需」的两项（公共状态、歌单数据），
  // 音源预热和播放器恢复放到后台继续跑——它们只影响「能不能立刻播放」，
  // 不影响首页骨架先画出来。
  const backgroundTasks = Promise.all([
    initApiTask.catch(err => { console.warn('initApiTask failed', err) }),
    initPlayer(setting)
      .then(() => { bootLog('Player inited.') })
      .catch(err => { console.warn('initPlayer failed', err) }),
    // 公共状态只负责「预加载上次播放歌曲的封面」，不影响首页骨架，
    // 放后台可以让首页少等一次图片 prefetch。
    initCommonState(setting)
      .then(() => { bootLog('Common State inited.') })
      .catch(err => { console.warn('initCommonState failed', err) }),
  ])

  // 首页必须等：用户歌单（首页「我的歌单」卡片要立刻有数据，否则会先空再跳）
  await dataInit(setting).then(() => { bootLog('Data inited.') })

  // 不 await：让首页先上屏，这些在后台补完
  void backgroundTasks

  void initSync(setting)
  bootLog('Sync inited.')

  // v1.9.39 默认位迁移：老用户从没动过首页快捷位时，把「我的收藏 / 关注歌手」换成「我的歌单 / 播放列表」
  if (getCachedIsTV()) {
    const current = setting['tv.homeQuickSlots']
    if (Array.isArray(current) && current.length === LEGACY_TV_HOME_QUICK_SLOTS.length
      && current.every((id, i) => id === LEGACY_TV_HOME_QUICK_SLOTS[i])) {
      updateSetting({ 'tv.homeQuickSlots': [...DEFAULT_TV_HOME_QUICK_SLOTS] as any })
      debugLog('[偏好] 首页快捷位已迁移为：我的歌单 / 播放列表')
    }

    // v1.9.41 QQ 歌单自动同步：冷启动 6 秒 + 回前台 + 每 20 分钟
    startQqAutoSync()
  }

  // syncSetting()

  isInited ||= true

  return handlePushedHomeScreen
}
