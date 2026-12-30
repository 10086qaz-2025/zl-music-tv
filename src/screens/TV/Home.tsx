import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ComponentType, type PropsWithChildren } from 'react'
import { Animated, Easing, Pressable, ScrollView, Text, View, findNodeHandle, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native'
import Image from '@/components/common/Image'
import TVAppleScaffold from '@/components/TV/TVAppleScaffold'
import { bootLog } from '@/utils/bootLog'
import { readCachedSonglists, writeCachedSonglists, readCachedBoards, writeCachedBoards } from '@/core/tvHomeCache'
import TVTopTabs from '@/components/TV/TVTopTabs'
import TVHeroShelf from '@/components/TV/TVHeroShelf'
import TVHeroLyricLine from '@/components/TV/TVHeroLyricLine'
import TVChoiceSheet from '@/components/TV/TVChoiceSheet'
import TVShelf from '@/components/TV/TVShelf'
import TVPosterCard from '@/components/TV/TVPosterCard'
import TVButton from '@/components/TV/TVButton'
import TVText from '@/components/TV/TVText'
import { TVPosterShelfSkeleton } from '@/components/TV/TVSkeleton'
import { showTVToast } from '@/components/TV/TVToast'
import Focusable from '@/components/TV/Focusable'
import { tvColors, tvFont, tvSize } from '@/theme/tv'
import { beginTabSwitch, endTabSwitch } from '@/utils/perfProbe'
import { useTVTheme } from '@/theme/tvTheme'
import { exitApp, setComponentId, updateSetting } from '@/core/common'
import { COMPONENT_IDS, LIST_IDS, MUSIC_TOGGLE_MODE_LIST } from '@/config/constant'
import { togglePlay, playNext, playPrev, playList } from '@/core/player/player'
import { getListMusics, addListMusics, removeListMusics, removeUserList, setTempList } from '@/core/list'
import { checkDesktopLyricOverlayPermission, hideDesktopLyric, showDesktopLyric } from '@/core/desktopLyric'
import { useIsPlay, usePlayerMusicInfo } from '@/store/player/hook'
import { useMyList } from '@/store/list/hook'
import { useSettingValue } from '@/store/setting/hook'
import settingState from '@/store/setting/state'
import { getList as getSonglist } from '@/core/songlist'
import { getBoardsList } from '@/core/leaderboard'
import { getBoardMetas, getCachedBoardMetas, type BoardMeta } from '@/core/boardCovers'
import { getLocalBoardCoverRes } from '@/resources/images/boards'
import { subscribeFollowedSingers, type TVSingerSummary } from '@/core/tvSinger'
import { subscribeTVRecentPlays } from '@/core/tvPlaybackMeta'
import type { BoardItem } from '@/store/leaderboard/state'
import songlistState, { type ListInfoItem } from '@/store/songlist/state'
import { useBackHandler } from '@/utils/hooks/useBackHandler'
import { useTVRemoteActions } from '@/utils/hooks/useTVRemoteActions'
import { getCachedIsTV } from '@/utils/tvMode'
import { markTVHomeReady, onTVRemoteEvent, syncBootSplashPrefs } from '@/utils/nativeModules/utils'
import { useTVFocusRef } from '@/components/TV/useTVFocusRef'
import { useTVFocusRefresh } from '@/components/TV/useTVFocusRefresh'
import { useNavigationComponentDidAppear, useNavigationComponentDidDisappear } from '@/navigation/hooks'
import {
  pushTVDetailScreen,
  pushTVPlayerScreen,
  pushTVQueueScreen,
} from '@/navigation/navigation'
import { createTVTabs, getPlayModeName, getSourceName, normalizeMusicInfo } from './utils'
import playerState from '@/store/player/state'
import { dot, tvText } from './labels'
import { getData, saveData } from '@/plugins/storage'
import { getCachedTVBoardSource, setCachedTVBoardSource } from '@/core/tvBootCache'
import { isTVDialogVisible, showTVDialog } from '@/components/TV/TVDialog'
import TVPactModal, { isTVPactModalVisible } from '@/components/TV/TVPactModal'
import {
  TVFocusActiveContext,
  focusTVTargetByRef,
  getActiveTVTargetRef,
  isActiveTVFocusScope,
  isTVDialogActive,
  isTVTargetRefFocused,
} from '@/components/TV/tvFocusManager'
import { registerTVBack } from '@/components/TV/tvBackManager'
import { checkTVUpdate, isTVUpdateDownloading, setPendingTVUpdateAction } from './update'
import { buildTVUpdateDialogMessage, resolveTVUpdateQrUrl, shouldShowAutoUpdatePrompt } from './updateUrlChain'
import {
  resolveStartupTabAction,
  resolveTVHomeQuickSlots,
  resolveTVStartupTab,
  shouldRunStartupAutoUpdate,
  shouldShowTVPactModal,
  type TVHomeQuickSlotId,
  type TVStartupTab,
} from './tvPreferences'
import {
  resolveTVShellBackAction,
  resolveTVTabSwitchDelayMs,
  resolveTVTopBarDownAction,
  resolveTVTopBarPressAction,
} from './tvTabShellLogic'
import {
  isTVSettingsScreenActive,
  registerTVMainTabHost,
  requestTVMainTab,
  setPendingMusicHallTarget,
  type TVMainTabRequestOptions,
  type TVTabFocusNode,
  type TVTabPanelProps,
} from './tvTabShell'
import pkg from '../../../package.json'

type LazyTabComponent = ComponentType<TVTabPanelProps>
const lazyTabCache: Partial<Record<Exclude<TVStartupTab, 'home'>, LazyTabComponent>> = {}

const getLazyTabPanel = (tab: Exclude<TVStartupTab, 'home'>): LazyTabComponent => {
  const cached = lazyTabCache[tab]
  if (cached) return cached
  /* eslint-disable @typescript-eslint/no-var-requires */
  let loaded: LazyTabComponent
  switch (tab) {
    case 'new':
      loaded = (require('./History') as { default: LazyTabComponent }).default
      break
    case 'mylist':
      loaded = (require('./MyList') as { default: LazyTabComponent }).default
      break
    case 'search':
      loaded = (require('./Search') as { default: LazyTabComponent }).default
      break
    case 'preferences':
      loaded = (require('./Preferences') as { default: LazyTabComponent }).default
      break
    case 'settings':
      loaded = (require('./Settings') as { default: LazyTabComponent }).default
      break
  }
  /* eslint-enable @typescript-eslint/no-var-requires */
  lazyTabCache[tab] = loaded
  return loaded
}

type FocusNode = ComponentRef<typeof Focusable> | null
type FocusRefMap = Record<string, FocusNode>

// 构建标记自动跟随 package.json（v1.9.25 教训：手工维护的版本号一定会忘——
// 226 之后连出 9 个构建标记纹丝不动，用户拿着旧包当新包测）
const BUILD_VERSION = (pkg as { version?: string }).version ?? ''
const BUILD_CODE = String((pkg as { versionCode?: number }).versionCode ?? '')
const STARTUP_UPDATE_DELAY_MS = 10_000
let startupUpdateCheckedThisSession = false
let startupTabConsumedThisSession = false

// 车机（v1.9.84）：Tab 保活从「永不卸载」改成「只保留当前 + 上一页」。
//
// 原来的 TVTabKeepAlive 用 display:'none' 隐藏非活动页，组件树一直挂在内存里。
// 好处是切回来瞬间恢复、焦点状态不丢；代价是 6 个页面同时常驻——
// 车机上实测 ZL 进程 230MB，而官方竖屏版只有 97MB，差的就是这部分。
//
// 现在改为：active 时正常挂载；非 active 且是「上一个访问过的页」时保留（切回瞬间恢复）；
// 更早的页面真正卸载（return null），释放它的列表数据、图片、订阅。
// 这样既保留最常用的「来回切」手感，又不会 6 个页面同时吃内存。
const TVTabKeepAlive = memo(({ active, children }: PropsWithChildren<{ active: boolean }>) => (
  <TVFocusActiveContext.Provider value={active}>
    <View
      style={active ? styles.tabPaneActive : styles.tabPaneHidden}
      pointerEvents={active ? 'auto' : 'none'}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
    >
      {children}
    </View>
  </TVFocusActiveContext.Provider>
))

// 只有「当前页」和「上一页」保持挂载，其余页面卸载释放内存。
const TVTabMountGate = memo(({ mount, children }: PropsWithChildren<{ mount: boolean }>) => (
  mount ? <>{children}</> : null
))

// 首页音质快捷循环四档（与设置页 QUALITY_OPTIONS 一致）
const HOME_QUALITY_CYCLE: Array<{ q: LX.Quality, label: string, short: string }> = [
  { q: '128k', label: '流畅 128K', short: '128K' },
  { q: '320k', label: '高清 320K', short: '320K' },
  { q: 'flac', label: '无损 FLAC', short: 'FLAC' },
  { q: 'flac24bit', label: 'Hi-Res 24bit', short: 'Hi-Res' },
]

function TVHome({ componentId }: { componentId: string }) {
  const palette = useTVTheme()
  const musicInfo = usePlayerMusicInfo('id', 'name', 'pic', 'singer')
  const isPlay = useIsPlay()
  const isPlayRef = useRef(isPlay)
  isPlayRef.current = isPlay
  const pactAccepted = useSettingValue('tv.pactAccepted')
  const pactAcceptedRef = useRef(pactAccepted)
  pactAcceptedRef.current = pactAccepted
  const autoCheckUpdate = useSettingValue('tv.autoCheckUpdate')
  const startupTab = resolveTVStartupTab(useSettingValue('tv.startupTab'))
  const startupPushPlayDetail = useSettingValue('player.startupPushPlayDetailScreen')
  const startupPushPlayDetailArmedRef = useRef(false)
  const rawThemeMode = useSettingValue('tv.themeMode')
  const legacyLightTheme = useSettingValue('tv.playerLightTheme')
  const showHomeQuickCards = useSettingValue('tv.showHomeQuickCards')
  const rawHomeQuickSlots = useSettingValue('tv.homeQuickSlots')
  const quickSlotIds = useMemo(() => resolveTVHomeQuickSlots(rawHomeQuickSlots), [rawHomeQuickSlots])
  const allUserLists = useMyList()
  const myUserListCount = useMemo(
    () => allUserLists.filter(item => item.id !== LIST_IDS.DEFAULT && item.id !== LIST_IDS.LOVE).length,
    [allUserLists],
  )

  // ── 首页快捷工具条（v1.9.46 车机触屏）：歌词开关 / 播放顺序 / 音质 / 收藏 ──
  const playModeSetting = useSettingValue('player.togglePlayMethod')
  const playQualitySetting = useSettingValue('player.playQuality')
  const desktopLyricOn = useSettingValue('desktopLyric.enable')
  const [homeLovedIds, setHomeLovedIds] = useState<Set<string>>(() => new Set())
  const homeLoveBusyRef = useRef(false)
  // 长按「顺序 / 音质」弹出的选择面板（v1.9.47）
  const [choiceSheet, setChoiceSheet] = useState<null | 'mode' | 'quality' | 'playlist'>(null)

  useEffect(() => {
    let alive = true
    const sync = () => {
      void getListMusics(LIST_IDS.LOVE).then(musics => {
        if (alive) setHomeLovedIds(new Set(musics.map(m => m.id)))
      }).catch(() => {})
    }
    sync()
    const onUpdate = (ids: string[]) => {
      if (Array.isArray(ids) && ids.includes(LIST_IDS.LOVE)) sync()
    }
    global.app_event.on('myListMusicUpdate', onUpdate)
    return () => {
      alive = false
      global.app_event.off('myListMusicUpdate', onUpdate)
    }
  }, [])

  const isHomeLoved = Boolean(musicInfo.id && homeLovedIds.has(musicInfo.id))

  // 播放顺序：列表循环 → 单曲循环 → 随机 → 顺序 → 停止
  const cycleHomePlayMode = useCallback(() => {
    const modes = MUSIC_TOGGLE_MODE_LIST
    let idx = modes.indexOf(playModeSetting)
    if (++idx >= modes.length) idx = 0
    const nextMode = modes[idx]
    updateSetting({ 'player.togglePlayMethod': nextMode })
    showTVToast(`播放顺序：${getPlayModeName(nextMode)}`)
  }, [playModeSetting])

  // 音质：流畅 128K → 高清 320K → 无损 FLAC → Hi-Res（逐次切下一档）
  const cycleHomeQuality = useCallback(() => {
    const list = HOME_QUALITY_CYCLE
    let idx = list.findIndex(item => item.q === playQualitySetting)
    if (idx < 0) idx = 0
    const next = list[(idx + 1) % list.length]
    updateSetting({ 'player.playQuality': next.q })
    showTVToast(`音质：${next.label}`)
  }, [playQualitySetting])

  const homeQualityShort = HOME_QUALITY_CYCLE.find(item => item.q === playQualitySetting)?.short ?? '128K'

  const toggleHomeDesktopLyric = useCallback(async() => {
    try {
      if (desktopLyricOn) {
        await hideDesktopLyric()
        updateSetting({ 'desktopLyric.enable': false })
        showTVToast('桌面歌词已关闭')
      } else {
        try {
          await checkDesktopLyricOverlayPermission()
        } catch {
          showTVToast('请先在设置-桌面歌词里授予悬浮窗权限', { tone: 'warn' })
          return
        }
        await showDesktopLyric()
        updateSetting({ 'desktopLyric.enable': true })
        showTVToast('桌面歌词已开启', { tone: 'success' })
      }
    } catch {
      showTVToast('桌面歌词操作失败', { tone: 'warn' })
    }
  }, [desktopLyricOn])

  const toggleHomeLove = useCallback(async() => {
    if (!musicInfo.id || homeLoveBusyRef.current) return
    homeLoveBusyRef.current = true
    const wasLoved = homeLovedIds.has(musicInfo.id)
    try {
      if (wasLoved) {
        await removeListMusics(LIST_IDS.LOVE, [musicInfo.id])
        showTVToast('已取消收藏')
      } else {
        // 车机（v1.9.118）：收藏需要完整 MusicInfo，直接从 state 读当前值，
        // 不为了这一次点击让整页订阅完整对象。
        await addListMusics(LIST_IDS.LOVE, [normalizeMusicInfo(playerState.musicInfo) as LX.Music.MusicInfo], 'top')
        showTVToast('已收藏到「我的收藏」', { tone: 'love' })
      }
    } catch {
      showTVToast(wasLoved ? '取消收藏失败' : '收藏失败', { tone: 'warn' })
    } finally {
      homeLoveBusyRef.current = false
    }
  }, [homeLovedIds, musicInfo])

  // ── 方案 C 单容器 6-Tab 保活主壳状态（懒挂载 + 保活缓存，回切已访问 Tab 零重建 1 帧瞬显） ──
  const [activeTab, setActiveTab] = useState<TVStartupTab>(() => {
    const decision = resolveStartupTabAction({
      pactAccepted: settingState.setting['tv.pactAccepted'],
      startupTab: resolveTVStartupTab(settingState.setting['tv.startupTab']),
      alreadyConsumedThisSession: startupTabConsumedThisSession,
    })
    if (decision.consumeSession) {
      startupTabConsumedThisSession = true
      return decision.targetTab ?? 'home'
    }
    return 'home'
  })
  const [mountedTabs, setMountedTabs] = useState<Record<TVStartupTab, boolean>>(() => ({
    home: activeTab === 'home',
    new: activeTab === 'new',
    mylist: activeTab === 'mylist',
    search: activeTab === 'search',
    preferences: activeTab === 'preferences',
    settings: activeTab === 'settings',
  }))
  const mountedTabsRef = useRef(mountedTabs)
  mountedTabsRef.current = mountedTabs
  // 车机（v1.9.84）：记录上一个访问过的 Tab，用于「当前 + 上一页」保活策略
  const [prevTab, setPrevTab] = useState<TVStartupTab | null>(null)
  // 车机（v1.9.114）：prevTab 的 ref 版本，供计时判断「是否仍挂载」
  const prevTabRef = useRef<TVStartupTab | null>(null)
  const activeTabRef = useRef<TVStartupTab>(activeTab)
  // 车机（v1.9.109）：Tab 切换计时（诊断用，仅内存）
  // 车机（v1.9.114）：Tab 切换计时 token（诊断用，仅内存）
  const pendingSwitchTokenRef = useRef<number>(-1)
  activeTabRef.current = activeTab
  prevTabRef.current = prevTab

  // 车机（v1.9.109）：页面 commit 后记录切换耗时（诊断用）
  useEffect(() => {
    const token = pendingSwitchTokenRef.current
    if (token < 0) return
    pendingSwitchTokenRef.current = -1
    // 车机（v1.9.115）：不只看 token，还要核对当前 activeTab 是不是当初的目标。
    //
    // 【为什么】审查指出：A→B→A 这种快速往返，React 可能批处理成一次提交，
    // 最终 activeTab 还是 A，effect 依赖 [activeTab] 不变就不触发，
    // pending 会遗留下来，下一次切换时被错误配对。
    //
    // 所以这里额外校验 activeTab === pending.to，不匹配就丢弃。
    endTabSwitch(token, activeTab)
  }, [activeTab])

  const [pendingSearchKeyword, setPendingSearchKeyword] = useState<string | null>(null)
  const [contentPrimaryHandle, setContentPrimaryHandle] = useState<number | undefined>(undefined)

  const tabRefsMap = useRef<Record<string, FocusNode>>({})
  const activeTabFocus = useRef<FocusNode>(null)
  const focusedTabIdRef = useRef<TVStartupTab | null>(null)
  const tabSwitchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const focusRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const contentPrimaryNodeRef = useRef<FocusNode>(null)
  const lastFocusedNodeBeforeLeaveRef = useRef<FocusNode>(null)
  const scrollTopCallbackRef = useRef<(() => void) | null>(null)
  // 冷启动直接落内容首焦点；平时顶栏 ← / → 切换时置 false（焦点稳留顶栏）
  const pendingFocusContentRef = useRef<boolean>(true)

  // ── 「推荐」Tab 自身状态（保留在宿主，切走再回来零闪烁秒出） ──────────────
  const [songlists, setSonglists] = useState<ListInfoItem[]>([])
  const [songlistsLoading, setSonglistsLoading] = useState(true)
  const [songlistPage, setSonglistPage] = useState(1)
  const [hotBoards, setHotBoards] = useState<BoardItem[]>([])
  const [hotBoardsLoading, setHotBoardsLoading] = useState(true)
  const [boardMetas, setBoardMetas] = useState<Record<string, BoardMeta>>({})
  const [recentPlays, setRecentPlays] = useState<LX.Music.MusicInfoOnline[]>([])
  const [followedSingers, setFollowedSingers] = useState<TVSingerSummary[]>([])
  const [loveSummary, setLoveSummary] = useState<{ count: number, firstSongName: string, cover: string | null }>({
    count: 0,
    firstSongName: '',
    cover: null,
  })
  const playFocus = useTVFocusRef()
  const queueFocus = useTVFocusRef()
  const searchFocus = useTVFocusRef()
  const quick0Focus = useTVFocusRef()
  const quick1Focus = useTVFocusRef()
  const quick2Focus = useTVFocusRef()
  const quick3Focus = useTVFocusRef()
  const lastQuickIndexRef = useRef<number>(0)
  const switchSourceFocus = useTVFocusRef()
  const refreshBatchFocus = useTVFocusRef()
  const firstCardFocus = useTVFocusRef()
  const firstBoardFocus = useTVFocusRef()
  const contentScrollRef = useRef<ComponentRef<typeof ScrollView>>(null)
  const cardRefs = useRef<FocusRefMap>({})
  const boardCardRefs = useRef<FocusRefMap>({})
  const sectionOffsetRef = useRef({
    hero: 0,
    quick: 0,
    quickHeight: 0,
    songlists: 0,
    songlistsHeight: 0,
    boards: 0,
    boardsHeight: 0,
  })
  const scrollYRef = useRef(0)
  const viewportHRef = useRef(0)
  const mountedRef = useRef(true)
  const queueFocusRefresh = useTVFocusRefresh()

  const clearTabSwitchTimer = useCallback(() => {
    if (tabSwitchTimerRef.current) {
      clearTimeout(tabSwitchTimerRef.current)
      tabSwitchTimerRef.current = null
    }
  }, [])

  const clearFocusRetryTimer = useCallback(() => {
    if (focusRetryTimerRef.current) {
      clearTimeout(focusRetryTimerRef.current)
      focusRetryTimerRef.current = null
    }
  }, [])

  const focusContentPrimary = useCallback(() => {
    clearFocusRetryTimer()
    let attempts = 0
    const tryFocus = () => {
      if (!mountedRef.current || isTVDialogActive() || isTVPactModalVisible()) return
      // 冷启动时 TVRemoteFocusController 可能尚未跑完 320ms scope 激活，排队等待而不提前放弃
      if (!isActiveTVFocusScope(componentId)) {
        if (++attempts < 16 && pendingFocusContentRef.current) {
          focusRetryTimerRef.current = setTimeout(tryFocus, 65)
        }
        return
      }
      const node = contentPrimaryNodeRef.current
      if (!node) {
        if (++attempts < 16 && pendingFocusContentRef.current) {
          focusRetryTimerRef.current = setTimeout(tryFocus, 65)
        }
        return
      }
      void focusTVTargetByRef(node).then(ok => {
        if (ok) {
          pendingFocusContentRef.current = false
        } else if (++attempts < 16 && mountedRef.current && pendingFocusContentRef.current) {
          focusRetryTimerRef.current = setTimeout(tryFocus, 70)
        }
      })
    }
    requestAnimationFrame(tryFocus)
  }, [clearFocusRetryTimer, componentId])

  const handlePrimaryFocusNodeChange = useCallback((node: TVTabFocusNode) => {
    contentPrimaryNodeRef.current = node
    const handle = node ? (findNodeHandle(node) ?? undefined) : undefined
    setContentPrimaryHandle(prev => (prev === handle ? prev : handle))
    if (node && pendingFocusContentRef.current && pactAcceptedRef.current && !isTVPactModalVisible()) {
      focusContentPrimary()
    }
  }, [focusContentPrimary])

  const handleRegisterScrollTop = useCallback((fn: (() => void) | null) => {
    scrollTopCallbackRef.current = fn
  }, [])

  const switchActiveTab = useCallback((nextTab: TVStartupTab, options?: TVMainTabRequestOptions) => {
    clearTabSwitchTimer()
    const focusContent = Boolean(options?.focusContent)
    if (options?.searchKeyword) {
      setPendingSearchKeyword(options.searchKeyword)
    }
    if (nextTab === activeTabRef.current) {
      if (focusContent) {
        pendingFocusContentRef.current = true
        focusContentPrimary()
      }
      return
    }
    // 车机（v1.9.109）：记录 Tab 切换耗时（仅内存，无副作用）
    // 起点是点击这一刻，终点在下方 useEffect 里页面 commit 后写入。
    // 车机（v1.9.114）：区分首次 / 保活返回 / 卸载后重建
    const switchFrom = activeTabRef.current
    const everVisited = Boolean(mountedTabsRef.current[nextTab])
    // 该 Tab 当前是否还挂载：activeTab 或 prevTab 指向它
    const stillMounted = activeTabRef.current === nextTab || prevTabRef.current === nextTab
    pendingSwitchTokenRef.current = beginTabSwitch(switchFrom, nextTab, everVisited, stillMounted)
    pendingFocusContentRef.current = focusContent
    if (!focusContent) {
      clearFocusRetryTimer()
    }
    contentPrimaryNodeRef.current = null
    setContentPrimaryHandle(undefined)
    if (!mountedTabsRef.current[nextTab]) {
      const updated = { ...mountedTabsRef.current, [nextTab]: true }
      mountedTabsRef.current = updated
      setMountedTabs(updated)
    }
    // 车机（v1.9.84）：切走前把当前页记为「上一页」，供保活策略判断
    setPrevTab(activeTabRef.current)
    activeTabRef.current = nextTab
    setActiveTab(nextTab)
  }, [clearFocusRetryTimer, clearTabSwitchTimer, focusContentPrimary])

  // 注册主壳 Tab 切换桥（供手机扫码远程搜歌、冷启动自动更新弹窗等跨模块无缝直达）
  useEffect(() => {
    return registerTVMainTabHost({
      componentId,
      getActiveTab: () => activeTabRef.current,
      switchTab: switchActiveTab,
    })
  }, [componentId, switchActiveTab])

  useEffect(() => { setComponentId(COMPONENT_IDS.home, componentId) }, [componentId])
  useEffect(() => {
    mountedRef.current = true
    const refreshTimer = setTimeout(() => { queueFocusRefresh() }, 220)
    // 冷启动兜底：刚好晚于 TVRemoteFocusController 的 320ms 初始化窗口，确保首焦点稳落内容区
    const coldFocusTimer = setTimeout(() => {
      if (mountedRef.current && pendingFocusContentRef.current && pactAcceptedRef.current && !isTVPactModalVisible()) {
        focusContentPrimary()
      }
    }, 380)
    return () => {
      mountedRef.current = false
      clearTimeout(refreshTimer)
      clearTimeout(coldFocusTimer)
      clearTabSwitchTimer()
      clearFocusRetryTimer()
    }
  }, [clearFocusRetryTimer, clearTabSwitchTimer, focusContentPrimary, queueFocusRefresh])

  // 「推荐」Tab 激活时同步上报 Hero 首钮作为内容区入口焦点，并注册回顶滚动回调
  const scrollToHero = useCallback((animated = true) => {
    scrollYRef.current = 0
    contentScrollRef.current?.scrollTo({ y: 0, animated })
  }, [])

  useEffect(() => {
    if (activeTab !== 'home') return
    scrollTopCallbackRef.current = () => { scrollToHero(true) }
    const reportHomePrimary = () => {
      const node = playFocus.ref.current as FocusNode
      if (node) handlePrimaryFocusNodeChange(node)
    }
    reportHomePrimary()
    requestAnimationFrame(reportHomePrimary)
    const timer = setTimeout(() => {
      reportHomePrimary()
      queueFocusRefresh()
    }, 180)
    return () => {
      clearTimeout(timer)
      if (activeTabRef.current !== 'home') scrollTopCallbackRef.current = null
    }
  }, [activeTab, handlePrimaryFocusNodeChange, playFocus.ref, queueFocusRefresh, scrollToHero])

  const handleAcceptPact = useCallback(() => {
    pactAcceptedRef.current = true
    updateSetting({ 'tv.pactAccepted': true, 'common.isAgreePact': true })
    const decision = resolveStartupTabAction({
      pactAccepted: true,
      startupTab: resolveTVStartupTab(settingState.setting['tv.startupTab']),
      alreadyConsumedThisSession: startupTabConsumedThisSession,
    })
    if (decision.consumeSession) {
      startupTabConsumedThisSession = true
      if (settingState.setting['player.startupPushPlayDetailScreen'] && musicInfo.id) {
        pushTVPlayerScreen(componentId)
        return
      }
      if (decision.targetTab && decision.targetTab !== activeTabRef.current) {
        switchActiveTab(decision.targetTab, { focusContent: true })
        return
      }
    }
    pendingFocusContentRef.current = true
    requestAnimationFrame(() => {
      if (!mountedRef.current) return
      queueFocusRefresh()
      focusContentPrimary()
    })
  }, [focusContentPrimary, queueFocusRefresh, switchActiveTab, musicInfo.id, componentId])

  // 「选择我的歌单」弹窗：行尾「播放全部」直接整单播放
  const handlePlaylistPlayAll = (listId: string) => {
    setChoiceSheet(null)
    void (async() => {
      const list = await getListMusics(listId)
      if (!list.length) {
        showTVToast('这个歌单还是空的')
        return
      }
      await setTempList(listId, list as LX.Music.MusicInfoOnline[])
      await playList(LIST_IDS.TEMP, 0)
    })()
  }

  // 「选择我的歌单」弹窗：行尾「删除」二次确认后删歌单（系统列表不显示删除）
  const handleDeletePlaylist = (list: { id: string; name: string }) => {
    showTVDialog({
      title: `删除歌单「${list.name}」`,
      message: '删除后本地歌曲记录一并清除，无法撤销。',
      buttons: [
        {
          label: '确认删除',
          tone: 'danger',
          autoFocus: true,
          onPress: () => {
            void removeUserList([list.id])
              .then(() => { showTVToast(`已删除「${list.name}」`, { tone: 'success' }) })
              .catch((e: unknown) => {
                showTVDialog({
                  title: '删除失败',
                  message: e instanceof Error ? e.message : '未知错误',
                  buttons: [{ label: '知道了', tone: 'primary' }],
                })
              })
          },
        },
        { label: '取消', tone: 'dark' },
      ],
    })
  }

  // 首次同意版权协议后（TVPactModal 卸载完成后的 commit），把焦点送进首屏内容首焦点
  useEffect(() => {
    if (!pactAccepted || !pendingFocusContentRef.current) return
    const timer = setTimeout(() => {
      if (mountedRef.current && pendingFocusContentRef.current && !isTVPactModalVisible()) {
        focusContentPrimary()
      }
    }, 120)
    return () => { clearTimeout(timer) }
  }, [focusContentPrimary, pactAccepted])
  // 冷启动「自动进入播放页」：先武装标记，等恢复的歌曲信息到位后跳播放页
  useEffect(() => {
    if (pactAccepted && startupPushPlayDetail && !startupTabConsumedThisSession) {
      startupPushPlayDetailArmedRef.current = true
    }
  }, [pactAccepted, startupPushPlayDetail])

  useEffect(() => {
    if (!startupPushPlayDetailArmedRef.current || !musicInfo.id) return
    startupPushPlayDetailArmedRef.current = false
    startupTabConsumedThisSession = true
    // 车机版：播放页已下线，冷启动不再自动跳转，直接停在推荐页（Hero 卡即可操作）
    // 恢复播放页时改回：pushTVPlayerScreen(componentId)
  }, [musicInfo.id, componentId])

  // 超时兜底：开启自动进播放页但无上次播放记录时，回退默认启动页
  useEffect(() => {
    if (!startupPushPlayDetailArmedRef.current) return
    const timer = setTimeout(() => {
      if (!startupPushPlayDetailArmedRef.current) return
      startupPushPlayDetailArmedRef.current = false
      const decision = resolveStartupTabAction({
        pactAccepted,
        startupTab,
        alreadyConsumedThisSession: startupTabConsumedThisSession,
      })
      if (!decision.consumeSession) return
      startupTabConsumedThisSession = true
      if (decision.targetTab && decision.targetTab !== activeTabRef.current) {
        switchActiveTab(decision.targetTab, { focusContent: true })
      } else if (pendingFocusContentRef.current) {
        focusContentPrimary()
      }
    }, 1200)
    return () => { clearTimeout(timer) }
  }, [pactAccepted, startupTab, switchActiveTab, focusContentPrimary])

  useEffect(() => {
    const decision = resolveStartupTabAction({
      pactAccepted,
      startupTab,
      alreadyConsumedThisSession: startupTabConsumedThisSession,
    })
    if (!decision.consumeSession) return
    startupTabConsumedThisSession = true
    // 已决定进播放页时不再跳默认启动页（等恢复歌曲到位或超时回退）
    if (startupPushPlayDetailArmedRef.current) return
    if (decision.targetTab && decision.targetTab !== activeTabRef.current) {
      switchActiveTab(decision.targetTab, { focusContent: true })
    } else if (pendingFocusContentRef.current) {
      focusContentPrimary()
    }
  }, [focusContentPrimary, pactAccepted, startupTab, switchActiveTab])

  // 方案 A：顶栏切换 85ms 极轻原生淡入（0.84 → 1.0，不黑闪、丝滑衔接）
  const tabFadeOpacity = useRef(new Animated.Value(1)).current
  const tabFadeInitializedRef = useRef(false)
  useEffect(() => {
    if (!tabFadeInitializedRef.current) {
      tabFadeInitializedRef.current = true
      return
    }
    tabFadeOpacity.setValue(0.84)
    Animated.timing(tabFadeOpacity, {
      toValue: 1,
      duration: 85,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start()
  }, [activeTab, tabFadeOpacity])

  useEffect(() => {
    markTVHomeReady()
  }, [])

  useEffect(() => {
    syncBootSplashPrefs(true, rawThemeMode, legacyLightTheme)
  }, [legacyLightTheme, rawThemeMode])

  useEffect(() => {
    if (activeTab === 'home') queueFocusRefresh()
  }, [activeTab, queueFocusRefresh, quickSlotIds, showHomeQuickCards])

  // 顶栏横向聚焦切页：已保活挂载的 Tab 0ms 一帧切换；首次未访问的重 Tab 留 110ms 掠过合并，
  // 连续快按 ←/→ 跨多栏时不白挂载中间 Tab，手快按 OK / ↓ 依然 0ms 立即冲刷切入
  const handleTopTabFocus = useCallback((tabId: string) => {
    const target = tabId as TVStartupTab
    focusedTabIdRef.current = target
    clearTabSwitchTimer()
    if (target === activeTabRef.current) return
    const delayMs = resolveTVTabSwitchDelayMs(Boolean(mountedTabsRef.current[target]))
    if (delayMs <= 0) {
      if (!mountedRef.current) return
      if (!isActiveTVFocusScope(componentId) || isTVDialogActive() || isTVPactModalVisible()) return
      switchActiveTab(target, { focusContent: false })
      return
    }
    tabSwitchTimerRef.current = setTimeout(() => {
      tabSwitchTimerRef.current = null
      if (!mountedRef.current || focusedTabIdRef.current !== target) return
      if (!isActiveTVFocusScope(componentId) || isTVDialogActive() || isTVPactModalVisible()) return
      switchActiveTab(target, { focusContent: false })
    }, delayMs)
  }, [clearTabSwitchTimer, componentId, switchActiveTab])

  const handleTopTabBlur = useCallback((tabId: string) => {
    if (focusedTabIdRef.current === tabId) {
      focusedTabIdRef.current = null
      clearTabSwitchTimer()
    }
  }, [clearTabSwitchTimer])

  const handleTopTabPress = useCallback((pressedTabId: TVStartupTab) => {
    const action = resolveTVTopBarPressAction({
      activeTab: activeTabRef.current,
      pressedTabId,
    })
    if (action.type === 'focusContent') {
      pendingFocusContentRef.current = true
      focusContentPrimary()
      return
    }
    switchActiveTab(action.targetTab, { focusContent: true })
  }, [focusContentPrimary, switchActiveTab])

  // 防抖窗口早按 ↓ 守卫：焦点已移到目标 Tab 但未满 140ms 时按下 ↓，立刻切入并落焦新 Tab 首焦点
  useEffect(() => {
    if (!getCachedIsTV()) return
    return onTVRemoteEvent(({ eventType, eventKeyAction }) => {
      if (eventType !== 'down' || eventKeyAction !== 0) return
      if (!isActiveTVFocusScope(componentId) || isTVDialogActive() || isTVPactModalVisible()) return
      const action = resolveTVTopBarDownAction({
        activeTab: activeTabRef.current,
        focusedTabId: focusedTabIdRef.current,
      })
      if (action.type === 'flushAndFocusContent') {
        switchActiveTab(action.targetTab, { focusContent: true })
      }
    })
  }, [componentId, switchActiveTab])

  // 大厂三段式返回键：内容区 → 滚顶并回顶栏；非主 Tab 顶栏 → 回主 Tab 顶栏；主 Tab 顶栏 → 退出确认框
  const handleShellBack = useCallback((): boolean => {
    if (isTVPactModalVisible()) return true
    const isTopBarFocused = Boolean(focusedTabIdRef.current) ||
      Object.values(tabRefsMap.current).some(node => isTVTargetRefFocused(node))
    const homeTab = resolveTVStartupTab(settingState.setting['tv.startupTab'])
    const action = resolveTVShellBackAction({
      activeTab: activeTabRef.current,
      homeTab,
      isTopBarFocused,
    })

    if (action.type === 'focusTopBar') {
      clearFocusRetryTimer()
      pendingFocusContentRef.current = false
      scrollTopCallbackRef.current?.()
      const currentTabNode = tabRefsMap.current[activeTabRef.current] ?? activeTabFocus.current
      if (currentTabNode) void focusTVTargetByRef(currentTabNode)
      return true
    }

    if (action.type === 'switchHomeTab') {
      switchActiveTab(action.targetTab, { focusContent: false })
      requestAnimationFrame(() => {
        const targetTabNode = tabRefsMap.current[action.targetTab]
        if (targetTabNode) void focusTVTargetByRef(targetTabNode)
      })
      return true
    }

    showTVDialog({
      title: '退出 ZL-Music',
      message: isPlayRef.current
        ? '当前正在播放音乐，确定要退出应用吗？'
        : '确定要退出 ZL-Music 吗？',
      buttons: [
        { label: '继续使用', tone: 'dark' },
        {
          label: '退出应用',
          tone: 'primary',
          autoFocus: true,
          onPress: () => { exitApp('TV 用户确认退出应用') },
        },
      ],
    })
    return true
  }, [clearFocusRetryTimer, switchActiveTab])

  const isTV = getCachedIsTV()
  useBackHandler(useCallback(() => (isTV ? false : handleShellBack()), [handleShellBack, isTV]))
  useEffect(() => {
    if (!isTV) return
    return registerTVBack({ z: 10, componentId, handler: handleShellBack })
  }, [componentId, handleShellBack, isTV])

  // 冷启动 10 秒自动静默检查更新（v1.9.28 / v1.9.31 升级）
  useEffect(() => {
    if (!shouldRunStartupAutoUpdate({
      pactAccepted,
      autoCheckUpdate,
      alreadyCheckedThisSession: startupUpdateCheckedThisSession,
    })) return

    let cancelled = false
    let deferTimer: ReturnType<typeof setTimeout> | null = null

    const timer = setTimeout(() => {
      if (cancelled || !mountedRef.current || startupUpdateCheckedThisSession) return
      if (!settingState.setting['tv.pactAccepted'] || !settingState.setting['tv.autoCheckUpdate']) return
      if (isTVPactModalVisible() || isTVUpdateDownloading()) return

      startupUpdateCheckedThisSession = true
      void checkTVUpdate().then(result => {
        if (cancelled || !mountedRef.current || !result.hasUpdate || !result.info || isTVUpdateDownloading()) return
        const latestInfo = result.info
        if (!shouldShowAutoUpdatePrompt(latestInfo.version, settingState.setting['tv.ignoredUpdateVersion'])) return

        let tries = 0
        const presentWhenIdle = () => {
          if (cancelled || !mountedRef.current || isTVUpdateDownloading()) return
          // 不仅检查 TVDialog，也检查 isTVDialogActive()（避免在全屏歌词或二维码弹层期间叠弹）
          if (isTVDialogVisible() || isTVDialogActive() || isTVPactModalVisible()) {
            if (++tries > 10) return
            deferTimer = setTimeout(presentWhenIdle, 2000)
            return
          }
          showTVDialog({
            title: `发现新版本 v${latestInfo.version}`,
            message: buildTVUpdateDialogMessage({
              currentVersion: latestInfo.currentVersion,
              version: latestInfo.version,
              sizeBytes: latestInfo.asset.size,
              body: latestInfo.body,
              fromSettings: false,
            }),
            qrCode: {
              url: resolveTVUpdateQrUrl(latestInfo.releaseUrl),
              title: '扫码查看详细更新',
              caption: 'GitHub Releases · 项目主页',
            },
            buttons: [
              {
                label: '忽略',
                tone: 'dark',
                onPress: () => {
                  updateSetting({ 'tv.ignoredUpdateVersion': latestInfo.version })
                },
              },
              {
                label: '去更新',
                tone: 'primary',
                autoFocus: true,
                onPress: () => {
                  if (settingState.setting['tv.ignoredUpdateVersion']) {
                    updateSetting({ 'tv.ignoredUpdateVersion': '' })
                  }
                  setPendingTVUpdateAction({ info: latestInfo, autoDownload: true })
                  if (isTVSettingsScreenActive()) {
                    global.app_event.tvPendingUpdateReady()
                    return
                  }
                  requestTVMainTab('settings', { focusContent: true })
                },
              },
            ],
          })
        }
        presentWhenIdle()
      }).catch(() => { })
    }, STARTUP_UPDATE_DELAY_MS)

    return () => {
      cancelled = true
      clearTimeout(timer)
      if (deferTimer) clearTimeout(deferTimer)
    }
  }, [autoCheckUpdate, componentId, pactAccepted])

  useTVRemoteActions({
    playPause: () => {
      if (isTVPactModalVisible()) return
      if (musicInfo.id) {
        if (activeTabRef.current === 'home') togglePlay()
        pushTVPlayerScreen(componentId)
        return
      }
      switchActiveTab('search', { focusContent: true })
    },
  }, componentId)

  // 首页快捷入口实时数量订阅（最近播放 / 我的收藏 / 关注歌手）
  useEffect(() => subscribeTVRecentPlays(setRecentPlays), [])
  useEffect(() => subscribeFollowedSingers(setFollowedSingers), [])
  useEffect(() => {
    let alive = true
    const syncLoveSummary = async() => {
      try {
        const list = await getListMusics(LIST_IDS.LOVE)
        if (!alive) return
        const cover = list.find(m => m.meta?.picUrl)?.meta?.picUrl ?? null
        setLoveSummary({
          count: list.length,
          firstSongName: list[0]?.name ?? '',
          cover,
        })
      } catch { /* ignore */ }
    }
    void syncLoveSummary()
    const onMusicUpdate = (ids: string[]) => {
      if (Array.isArray(ids) && ids.includes(LIST_IDS.LOVE)) void syncLoveSummary()
    }
    global.app_event.on('myListMusicUpdate', onMusicUpdate)
    return () => {
      alive = false
      global.app_event.off('myListMusicUpdate', onMusicUpdate)
    }
  }, [])

  // 排行榜推荐源跟随排行榜页选择（09-22 老板需求）：
  // 启动期已在 app.ts 单次 multiGet 预热至内存缓存，首帧同步命中彻底消除先发 'kw' 再重刷的双请求抖动
  const [boardSource, setBoardSource] = useState<LX.OnlineSource | null>(() => {
    const cached = getCachedTVBoardSource()
    return cached && songlistState.sources.includes(cached) ? cached : null
  })
  const readBoardSource = useCallback(() => {
    const cached = getCachedTVBoardSource()
    if (cached !== undefined) {
      if (cached && songlistState.sources.includes(cached)) {
        setBoardSource(prev => {
          if (prev && prev !== cached) setSonglistPage(1)
          return cached
        })
      }
      return
    }
    void getData<LX.OnlineSource>('tv_board_source').then(saved => {
      if (saved && songlistState.sources.includes(saved)) {
        setCachedTVBoardSource(saved)
        setBoardSource(prev => {
          if (prev && prev !== saved) setSonglistPage(1)
          return saved
        })
      }
    }).catch(() => { })
  }, [])
  useEffect(() => {
    if (activeTab === 'home') readBoardSource()
  }, [activeTab, readBoardSource])
  const songlistSource = boardSource ?? songlistState.sources[0]
  const sortId = songlistSource ? songlistState.sortList[songlistSource]?.[0]?.id : ''

  const [songlistsError, setSonglistsError] = useState(false)
  const [hotBoardsError, setHotBoardsError] = useState(false)
  const [songlistRetryNonce, setSonglistRetryNonce] = useState(0)
  const [boardsRetryNonce, setBoardsRetryNonce] = useState(0)
  const pendingRefreshToastRef = useRef(false)
  // 车机（v1.9.117）：当前 songlists state 里显示的数据来自哪里（音源 + 页码）。
  // 网络失败时用它判断能不能保留已显示的数据 —— 之前失败会 setSonglists([])，
  // 把刚显示出来的缓存清空，弱网/离线时列表直接闪没。
  const songlistsOriginRef = useRef<{ source: string, page: number } | null>(null)

  useEffect(() => {
    let mounted = true
    // 车机（v1.9.116）：网络结果是否已经落地。
    //
    // 【为什么需要】缓存读取是异步的（AsyncStorage），在车机上可能比
    // 300ms 后的网络请求更晚返回。没有这个标记时，旧缓存会覆盖刚拿到的
    // 新数据，用户会看到列表「闪回」成上一次的内容。
    let freshApplied = false
    setSonglistsLoading(true)
    setSonglistsError(false)
    // 车机冷启动优化：先用上次缓存立刻渲染，网络回来后再静默替换。
    // 这样遮罩一消失就有封面可看，不会停在骨架屏上等网络。
    if (songlistPage === 1 && songlistSource && sortId) {
      void readCachedSonglists(songlistSource).then(cached => {
        if (mounted && cached && !freshApplied) {
          setSonglists(cached.slice(0, 6))
          setSonglistsLoading(false)
          songlistsOriginRef.current = { source: songlistSource, page: 1 }
        }
      })
    }
    const load = async() => {
      try {
        if (!songlistSource || !sortId) {
          if (mounted) {
            setSonglists([])
            songlistsOriginRef.current = null
          }
          return
        }
        bootLog('songlist request start: ' + songlistSource)
        const songlistResult = await getSonglist(songlistSource, '', sortId, songlistPage)
        bootLog('songlist request done: ' + songlistResult.list.length + ' items')
        if (!mounted) return
        if (!songlistResult.list.length && songlistPage > 1) {
          setSonglistPage(1)
          return
        }
        setSonglists(songlistResult.list.slice(0, 8))
        freshApplied = true
        songlistsOriginRef.current = { source: songlistSource, page: songlistPage }
        // 车机（v1.9.116）：只缓存第 1 页。
        //
        // 【为什么】SONGLIST_KEY 是单一 key（不按 page 分），但读缓存只发生在
        // songlistPage === 1。如果第 2~4 页也写同一个 key，用户翻页后
        // 缓存就被翻页数据覆盖了 —— 下次冷启动首页会先显示第 2 页的歌单，
        // 直到网络返回才纠正。这属于数据错页，不是性能问题。
        if (songlistPage === 1) {
          void writeCachedSonglists(songlistSource, songlistResult.list.slice(0, 8))
        }
        if (pendingRefreshToastRef.current) {
          pendingRefreshToastRef.current = false
          showTVToast('已为你换一批推荐歌单')
        }
      } catch {
        if (!mounted) return
        // 车机（v1.9.117）：网络失败时，如果屏幕上的列表本来就是
        // 「同一音源 + 同一页」的数据（来自缓存或上一次成功），就保留它；
        // 不要把刚显示出来的内容清空、只留一行错误。
        // 只有没有可用数据、或数据属于别的音源/页时才清空，避免跨音源显示旧内容。
        const origin = songlistsOriginRef.current
        const keepShown = origin != null && origin.source === songlistSource && origin.page === songlistPage
        if (!keepShown) {
          setSonglists([])
          songlistsOriginRef.current = null
        }
        setSonglistsError(true)
        if (pendingRefreshToastRef.current) {
          pendingRefreshToastRef.current = false
          showTVToast('推荐歌单加载失败，请重试', { tone: 'warn' })
        }
      } finally {
        if (mounted) setSonglistsLoading(false)
      }
    }
        // 车机（v1.9.96）：网络请求延后到首帧渲染之后。
        //
        // 缓存已经在上面同步塞进 state 了，首屏能立刻画出封面；
        // 网络请求（getSonglist）要等 QuickJS 音源预热 + HTTP 往返，
        // 立刻发起会和首帧渲染抢主线程。延迟 300ms 让首帧先落地。
        const delayTimer = setTimeout(() => { void load() }, 300)
        return () => { mounted = false; clearTimeout(delayTimer) }
  }, [songlistPage, songlistRetryNonce, songlistSource, sortId])

  // 首页底部「热门榜单精选」：跟随当前推荐音源拉取官方榜 + 官方封面/热歌预览
  useEffect(() => {
    let mounted = true
    if (!songlistSource) return
    // 车机（v1.9.120）：网络结果是否已经落地。
    //
    // 【为什么必须有】车机实测日志（zlm-boot-20261230-172527）显示：
    //   +3285ms boards request start: kw
    //   +3309ms boards request done: 43 items   ← 网络已经回来了
    //   +5393ms boards cache hit: 6 items       ← 缓存晚了 2 秒才到
    // 没有这个标记时，5393ms 晚到的旧缓存会 setHotBoards(cached)，
    // 把 3309ms 刚显示的 6 条真实榜单覆盖掉 —— 用户看到列表闪一下变旧数据。
    //
    // songlists 在 v1.9.116 已经加过同样的保护，这里当时漏了。
    let freshApplied = false
    // 榜单同样先用缓存秒出
    if (songlistSource) {
      void readCachedBoards(songlistSource).then(cached => {
        if (mounted && cached && !freshApplied) {
          setHotBoards(cached as any)
          setHotBoardsLoading(false)
        }
      })
    }
    setHotBoardsLoading(true)
    setHotBoardsError(false)
    setBoardMetas(getCachedBoardMetas(songlistSource))
    bootLog('boards request start: ' + songlistSource)
    void getBoardsList(songlistSource).then(list => {
      if (!mounted) return
      bootLog('boards request done: ' + list.length + ' items')
      void writeCachedBoards(songlistSource, list.slice(0, 6).map(b => ({ bangid: b.bangid, name: b.name })))
      freshApplied = true
      setHotBoards(list.slice(0, 6))
    }).catch(() => {
      if (mounted) {
        setHotBoards([])
        setHotBoardsError(true)
      }
    }).finally(() => {
      if (mounted) setHotBoardsLoading(false)
    })
    void getBoardMetas(songlistSource).then(metas => {
      if (mounted && metas) setBoardMetas(metas)
    }).catch(() => { })
    return () => { mounted = false }
  }, [boardsRetryNonce, songlistSource])

  const handleCycleHomeSource = useCallback(() => {
    const sources = songlistState.sources
    if (!sources.length) return
    const curIdx = sources.indexOf(songlistSource)
    const nextSource = sources[(curIdx + 1) % sources.length]
    pendingRefreshToastRef.current = false
    setBoardSource(nextSource)
    setSonglistPage(1)
    setCachedTVBoardSource(nextSource)
    void saveData('tv_board_source', nextSource).catch(() => { })
    showTVToast(`推荐源已切换为 ${getSourceName(nextSource)}`)
  }, [songlistSource])

  const handleRefreshHomeSonglists = useCallback(() => {
    pendingRefreshToastRef.current = true
    setSonglistPage(prev => (prev >= 4 ? 1 : prev + 1))
  }, [])

  // 性能关键：ref 回调必须保持稳定引用，并且只在「节点真的换了」时才触发刷新。
  const cardRefCallbacks = useRef<Record<string, (node: FocusNode) => void>>({})
  const notifiedCardNodes = useRef<Record<string, FocusNode>>({})
  const boardCardRefCallbacks = useRef<Record<string, (node: FocusNode) => void>>({})
  const notifiedBoardCardNodes = useRef<Record<string, FocusNode>>({})

  const getCardRefCallback = (key: string, syncFirst = false) => {
    const cacheKey = `${key}_${syncFirst ? 1 : 0}`
    let callback = cardRefCallbacks.current[cacheKey]
    if (!callback) {
      callback = (node: FocusNode) => {
        cardRefs.current[key] = node
        if (!node) return
        const needSyncFirst = syncFirst && firstCardFocus.ref.current !== node
        if (needSyncFirst) firstCardFocus.ref.current = node as any
        const freshNode = notifiedCardNodes.current[key] !== node
        if (freshNode) notifiedCardNodes.current[key] = node
        if (freshNode || needSyncFirst) queueFocusRefresh()
      }
      cardRefCallbacks.current[cacheKey] = callback
    }
    return callback
  }

  const getBoardCardRefCallback = (key: string, syncFirst = false) => {
    const cacheKey = `${key}_${syncFirst ? 1 : 0}`
    let callback = boardCardRefCallbacks.current[cacheKey]
    if (!callback) {
      callback = (node: FocusNode) => {
        boardCardRefs.current[key] = node
        if (!node) return
        const needSyncFirst = syncFirst && firstBoardFocus.ref.current !== node
        if (needSyncFirst) firstBoardFocus.ref.current = node as any
        const freshNode = notifiedBoardCardNodes.current[key] !== node
        if (freshNode) notifiedBoardCardNodes.current[key] = node
        if (freshNode || needSyncFirst) queueFocusRefresh()
      }
      boardCardRefCallbacks.current[cacheKey] = callback
    }
    return callback
  }

  const getActiveTabHandle = () => (activeTabFocus.current ? findNodeHandle(activeTabFocus.current) : null)
  const getCardHandle = (key?: string | null) => (key && cardRefs.current[key] ? findNodeHandle(cardRefs.current[key]) : null)
  const getBoardCardHandle = (key?: string | null) => (key && boardCardRefs.current[key] ? findNodeHandle(boardCardRefs.current[key]) : null)

  const scrollToSection = useCallback((section: 'quick' | 'songlists' | 'boards', animated = true) => {
    const scroller = contentScrollRef.current
    if (!scroller) return
    const top = section === 'quick'
      ? sectionOffsetRef.current.quick
      : section === 'songlists'
        ? sectionOffsetRef.current.songlists
        : sectionOffsetRef.current.boards
    const height = section === 'quick'
      ? sectionOffsetRef.current.quickHeight
      : section === 'songlists'
        ? sectionOffsetRef.current.songlistsHeight
        : sectionOffsetRef.current.boardsHeight
    const viewport = viewportHRef.current
    const margin = tvSize(18)
    if (viewport > 0 && height > 0) {
      const bottom = top + height
      const y = scrollYRef.current
      if (bottom > y + viewport - margin) {
        const targetY = Math.min(Math.max(0, top - margin), Math.max(0, bottom - viewport + margin))
        scroller.scrollTo({ y: targetY, animated })
      } else if (top < y + margin) {
        scroller.scrollTo({ y: Math.max(0, top - margin), animated })
      }
      return
    }
    scroller.scrollTo({ y: Math.max(0, top - margin), animated })
  }, [])
  const handleHeroFocusChange = useCallback((focused: boolean) => {
    if (focused) scrollToHero()
  }, [scrollToHero])
  const handleQuickFocusChange = useCallback((focused: boolean) => {
    if (focused) scrollToSection('quick')
  }, [scrollToSection])
  const handleSonglistFocusChange = useCallback((focused: boolean) => {
    if (focused) scrollToSection('songlists')
  }, [scrollToSection])
  const handleBoardFocusChange = useCallback((focused: boolean) => {
    if (focused) scrollToSection('boards')
  }, [scrollToSection])

  // 进入二级页（播放页 / 详情页 / 歌手页 / 播放列表 / 改名页）前记住原焦点，退回主壳时原位无损恢复
  useNavigationComponentDidDisappear(componentId, useCallback(() => {
    clearTabSwitchTimer()
    const current = getActiveTVTargetRef() as FocusNode
    if (current) lastFocusedNodeBeforeLeaveRef.current = current
  }, [clearTabSwitchTimer]))

  // 从二级页返回主壳时保留当前 Tab，并按优先级恢复焦点：待落内容首焦点 > 离屏前原位焦点 > 内容首焦点
  useNavigationComponentDidAppear(componentId, useCallback(() => {
    if (activeTabRef.current === 'home') {
      readBoardSource()
    }
    queueFocusRefresh()
    if (!pactAcceptedRef.current || isTVPactModalVisible()) return
    if (pendingFocusContentRef.current) {
      focusContentPrimary()
      return
    }
    const savedNode = lastFocusedNodeBeforeLeaveRef.current
    if (!savedNode) return
    requestAnimationFrame(() => {
      if (!mountedRef.current || !isActiveTVFocusScope(componentId) || isTVDialogActive()) return
      void focusTVTargetByRef(savedNode).then(ok => {
        if (!ok && mountedRef.current && isActiveTVFocusScope(componentId) && !isTVDialogActive()) {
          const fallback = contentPrimaryNodeRef.current ?? tabRefsMap.current[activeTabRef.current]
          if (fallback) void focusTVTargetByRef(fallback)
        }
      })
    })
  }, [componentId, focusContentPrimary, queueFocusRefresh, readBoardSource]))

  const openSonglist = (songlist: ListInfoItem) => {
    pushTVDetailScreen(componentId, { type: 'songlist', id: songlist.id, source: songlist.source, title: songlist.name, subtitle: songlist.desc ?? songlist.author, songlist })
  }

  const openBoard = useCallback((board: BoardItem) => {
    const meta = boardMetas[String(board.bangid)]
    pushTVDetailScreen(componentId, {
      type: 'board',
      id: board.id,
      source: songlistSource,
      title: board.name,
      subtitle: meta?.updateTip ? meta.updateTip : `${getSourceName(songlistSource)} 官方榜`,
      cover: meta?.cover ?? null,
      playCount: meta?.playCount,
      board,
    })
  }, [boardMetas, componentId, songlistSource])

  const tabs = useMemo(
    () => createTVTabs(componentId, activeTab, handleTopTabPress),
    [activeTab, componentId, handleTopTabPress],
  )

  const heroTitle = musicInfo.name || tvText.livingRoom
  // 车机（v1.9.90）：副标题只保留歌手，不再拼「播放中」。
  // 原来 kicker 已经写了「正在播放 / 已暂停」，副标题又拼一次「播放中」，
  // 同一张卡片上「播放中」出现两次（截图确认）。
  const heroSubtitle = musicInfo.id
    ? (musicInfo.singer || tvText.unknownSinger)
    : tvText.allMusicDesc
  const topRisingBoard = useMemo(
    () => hotBoards.find(b => /飙升|热歌|流行|新歌/.test(b.name)) ?? hotBoards[0] ?? null,
    [hotBoards],
  )
  const hasSonglists = songlists.length > 0
  const hasHotBoards = hotBoards.length > 0
  const playHandle = playFocus.getNodeHandle() ?? undefined
  const queueHandle = queueFocus.getNodeHandle() ?? undefined
  const searchHandle = searchFocus.getNodeHandle() ?? undefined
  const quick0Handle = quick0Focus.getNodeHandle() ?? undefined
  const quick1Handle = quick1Focus.getNodeHandle() ?? undefined
  const quick2Handle = quick2Focus.getNodeHandle() ?? undefined
  const quick3Handle = quick3Focus.getNodeHandle() ?? undefined
  const switchSourceHandle = switchSourceFocus.getNodeHandle() ?? undefined
  const refreshBatchHandle = refreshBatchFocus.getNodeHandle() ?? undefined
  const firstSonglistHandle = hasSonglists ? (firstCardFocus.getNodeHandle() ?? undefined) : undefined
  const firstBoardHandle = hasHotBoards ? (firstBoardFocus.getNodeHandle() ?? undefined) : undefined

  const handlePendingSearchConsumed = useCallback(() => {
    setPendingSearchKeyword(null)
  }, [])

  const risingBoardMeta = topRisingBoard ? boardMetas[String(topRisingBoard.bangid)] : undefined
  const quickRefsBySlot = useMemo(
    () => [quick0Focus.ref, quick1Focus.ref, quick2Focus.ref, quick3Focus.ref],
    [quick0Focus.ref, quick1Focus.ref, quick2Focus.ref, quick3Focus.ref],
  )
  const quickHandlesBySlot = useMemo(
    () => (showHomeQuickCards ? [quick0Handle, quick1Handle, quick2Handle, quick3Handle] : []),
    [quick0Handle, quick1Handle, quick2Handle, quick3Handle, showHomeQuickCards],
  )
  const quickEntries = useMemo(() => {
    const latestRecent = recentPlays[0]
    const recentSub = recentPlays.length > 0
      ? (latestRecent?.name ? `${latestRecent.name} · ${recentPlays.length} 首` : `${recentPlays.length} 首历史`)
      : '记录最近听过的歌'
    const loveSub = loveSummary.count > 0
      ? (loveSummary.firstSongName ? `${loveSummary.firstSongName} · ${loveSummary.count} 首` : `${loveSummary.count} 首收藏`)
      : '点亮红心珍藏旋律'
    const singerSub = followedSingers.length > 0
      ? `${followedSingers[0].name}${followedSingers.length > 1 ? ` 等 ${followedSingers.length} 位` : ''}`
      : '发现喜欢的歌手'
    const risingFirstTrack = risingBoardMeta?.tracks?.[0]?.name ?? ''
    const risingSub = topRisingBoard
      ? (risingFirstTrack ? `${topRisingBoard.name} · ${risingFirstTrack}` : topRisingBoard.name)
      : '实时流行风向'
    const firstBoardMeta = hotBoards[0] ? boardMetas[String(hotBoards[0].bangid)] : undefined
    const sourceLabel = getSourceName(songlistSource)
    const upHandles = [playHandle, playHandle, queueHandle ?? playHandle, searchHandle ?? queueHandle ?? playHandle]

    const buildSlot = (slotId: TVHomeQuickSlotId, slotIndex: number) => {
      const base = {
        id: slotId,
        ref: quickRefsBySlot[slotIndex],
        handle: quickHandlesBySlot[slotIndex],
        upHandle: upHandles[slotIndex],
        // 只有「我的歌单」支持长按弹歌单列表，其余卡片保持纯点击
        onLongPress: undefined as undefined | (() => void),
      }
      switch (slotId) {
        case 'recent':
          return {
            ...base,
            title: '最近播放',
            subtitle: recentSub,
            cover: latestRecent?.meta?.picUrl ? latestRecent.meta.picUrl : null,
            onPress: () => {
              pushTVDetailScreen(componentId, {
                type: 'recent',
                id: 'tv_recent_plays',
                title: '最近播放',
                subtitle: '最近听过的歌曲',
              })
            },
          }
        case 'love':
          return {
            ...base,
            title: '我的收藏',
            subtitle: loveSub,
            cover: loveSummary.cover,
            onPress: () => {
              pushTVDetailScreen(componentId, {
                type: 'userlist',
                id: LIST_IDS.LOVE,
                title: '我的收藏',
                subtitle: '收藏',
                userlist: { id: LIST_IDS.LOVE, name: '我的收藏', locationUpdateTime: null } as unknown as LX.List.UserListInfo,
              })
            },
          }
        case 'followed_singers':
          return {
            ...base,
            title: '关注歌手',
            subtitle: singerSub,
            cover: followedSingers[0]?.avatar ? followedSingers[0].avatar : null,
            onPress: () => {
              setPendingMusicHallTarget({ tab: 'singer', singerFilter: followedSingers.length > 0 ? 'followed' : 'hot' })
              switchActiveTab('new', { focusContent: true })
            },
          }
        case 'rising_chart':
          return {
            ...base,
            title: '飙升热榜',
            subtitle: risingSub,
            cover: risingBoardMeta?.cover ? risingBoardMeta.cover : null,
            onPress: () => {
              if (topRisingBoard) {
                openBoard(topRisingBoard)
                return
              }
              setPendingMusicHallTarget({ tab: 'rank' })
              switchActiveTab('new', { focusContent: true })
            },
          }
        case 'music_rank':
          return {
            ...base,
            title: '官方排行',
            subtitle: hotBoards.length > 0 ? `${sourceLabel} · ${hotBoards.length} 个热门榜` : `${sourceLabel} 官方榜单`,
            cover: firstBoardMeta?.cover ? firstBoardMeta.cover : null,
            onPress: () => {
              setPendingMusicHallTarget({ tab: 'rank' })
              switchActiveTab('new', { focusContent: true })
            },
          }
        case 'music_singer':
          return {
            ...base,
            title: '热门歌手',
            subtitle: followedSingers.length > 0 ? `已关注 ${followedSingers.length} 位 · 发现更多` : '华语 / 欧美 / 日韩歌手',
            cover: followedSingers[0]?.avatar ? followedSingers[0].avatar : null,
            onPress: () => {
              setPendingMusicHallTarget({ tab: 'singer', singerFilter: 'hot' })
              switchActiveTab('new', { focusContent: true })
            },
          }
        case 'music_songlist':
          return {
            ...base,
            title: '分类歌单',
            subtitle: songlists[0]?.name ? `${sourceLabel} · ${songlists[0].name}` : `${sourceLabel} 精选歌单`,
            cover: songlists[0]?.img ? songlists[0].img : null,
            onPress: () => {
              setPendingMusicHallTarget({ tab: 'songlist' })
              switchActiveTab('new', { focusContent: true })
            },
          }
        case 'mylist':
          return {
            ...base,
            title: '我的歌单',
            subtitle: myUserListCount > 0 ? `${myUserListCount} 个自建歌单` : '管理与导入个人歌单',
            cover: loveSummary.cover,
            onPress: () => {
              switchActiveTab('mylist', { focusContent: true })
            },
            // 长按：直接弹出自建歌单列表，选中即把该歌单塞进临时队列开始播放
            onLongPress: () => { setChoiceSheet('playlist') },
          }
        case 'search':
          return {
            ...base,
            title: '搜索音乐',
            subtitle: '搜歌曲 · 歌手 · 歌单',
            cover: null,
            onPress: () => {
              switchActiveTab('search', { focusContent: true })
            },
          }
        case 'queue':
        default:
          return {
            ...base,
            title: '播放列表',
            subtitle: musicInfo.name ? `当前：${musicInfo.name}` : '查看待播队列',
            cover: musicInfo.pic ? musicInfo.pic : null,
            onPress: () => {
              pushTVQueueScreen(componentId)
            },
          }
      }
    }

    return quickSlotIds.map((slotId, slotIndex) => buildSlot(slotId, slotIndex))
  }, [
    boardMetas,
    componentId,
    followedSingers,
    hotBoards,
    loveSummary,
    musicInfo.name,
    musicInfo.pic,
    myUserListCount,
    openBoard,
    playHandle,
    queueHandle,
    quickHandlesBySlot,
    quickRefsBySlot,
    quickSlotIds,
    recentPlays,
    risingBoardMeta,
    searchHandle,
    songlistSource,
    songlists,
    switchActiveTab,
    topRisingBoard,
  ])

  const activeQuickUpHandle = showHomeQuickCards
    ? (quickHandlesBySlot[lastQuickIndexRef.current] ?? quick0Handle ?? playHandle)
    : playHandle

  return (
    <View style={styles.screenRoot}>
      <TVAppleScaffold image={musicInfo.pic}>
        <TVTopTabs
          items={tabs}
          activeId={activeTab}
          nextFocusDown={contentPrimaryHandle ?? (activeTab === 'home' ? playHandle : undefined)}
          activeTabRef={activeTabFocus as any}
          tabRefsMap={tabRefsMap as any}
          onActiveTabReady={queueFocusRefresh}
          onTabFocus={handleTopTabFocus}
          onTabBlur={handleTopTabBlur}
          // 车机版：播放页已下线，右上角「正在播放」胶囊入口同步移除（代码保留，恢复时取消注释即可）
          // onOpenPlayer={() => { pushTVPlayerScreen(componentId) }}
          disablePressBlur
          blockDownOnInactiveTabs
          jsPreferredActiveTab
        />

        <Animated.View style={[styles.tabStage, { opacity: tabFadeOpacity }]}>
        {mountedTabs.home ? (
          <TVTabMountGate mount={activeTab === 'home' || prevTab === 'home'}>
          <TVTabKeepAlive active={activeTab === 'home'}>
          <ScrollView
            ref={contentScrollRef}
            style={styles.homeScroll}
            contentContainerStyle={styles.homeScrollContent}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={event => { scrollYRef.current = event.nativeEvent.contentOffset.y }}
            onLayout={event => { viewportHRef.current = event.nativeEvent.layout.height }}
          >
            <View onLayout={event => { sectionOffsetRef.current.hero = event.nativeEvent.layout.y }}>
              <TVHeroShelf
                kicker={musicInfo.id ? (isPlay ? '正在播放' : '已暂停') : tvText.todayRecommend}
                title={heroTitle}
                subtitle={heroSubtitle}
                image={musicInfo.pic}
                isPlaying={isPlay}
                liveProgress={Boolean(musicInfo.id)}
                liveProgressActive={activeTab === 'home' && Boolean(musicInfo.id)}
                active={activeTab === 'home'}
                lyricNode={musicInfo.id ? <TVHeroLyricLine active={activeTab === 'home'} hasTrack /> : null}
              >
                <View style={styles.heroActions}>
                  {musicInfo.id ? (
                    // 车机（v1.9.94）：播放三键改为 QQ 音乐风格图形（View 绘制，不依赖字体字形）。
                    //
                    // 之前用 ◀◀ ▶▶ 文本符号，在车机字体下看起来像「快退/快进」而不是
                    // 「上一首/下一首」（用户反馈）。QQ 音乐用的是：
                    //   上一首 = 竖线 + 左三角（|◀）
                    //   下一首 = 右三角 + 竖线（▶|）
                    //   播放   = 实心三角（▶）
                    //   暂停   = 两条竖线（❚❚）
                    // 这里全部用 View + transform 画出来，任何字体环境下都一致。
                    <View style={styles.heroRow}>
                      <Pressable
                        onPress={() => { void playPrev() }}
                        style={[styles.heroIconChip, { backgroundColor: palette.pillBg, borderColor: palette.border }]}
                      >
                        <View style={styles.glyphRow}>
                          <View style={[styles.glyphBar, { backgroundColor: palette.text }]} />
                          <View style={[styles.glyphTriangleLeft, { borderRightColor: palette.text }]} />
                        </View>
                      </Pressable>
                      <Pressable
                        onPress={() => { if (musicInfo.id) togglePlay() }}
                        style={[styles.heroIconChip, styles.heroChipPrimary, { backgroundColor: palette.accentBg, borderColor: palette.accentBorder }]}
                      >
                        {isPlay ? (
                          <View style={styles.glyphRow}>
                            <View style={[styles.glyphPauseBar, { backgroundColor: palette.accentText }]} />
                            <View style={[styles.glyphPauseBar, { backgroundColor: palette.accentText }]} />
                          </View>
                        ) : (
                          <View style={[styles.glyphTriangleRight, { borderLeftColor: palette.accentText }]} />
                        )}
                      </Pressable>
                      <Pressable
                        onPress={() => { void playNext() }}
                        style={[styles.heroIconChip, { backgroundColor: palette.pillBg, borderColor: palette.border }]}
                      >
                        <View style={styles.glyphRow}>
                          <View style={[styles.glyphTriangleRight, { borderLeftColor: palette.text }]} />
                          <View style={[styles.glyphBar, { backgroundColor: palette.text }]} />
                        </View>
                      </Pressable>
                      <Pressable
                        onPress={cycleHomePlayMode}
                        onLongPress={() => { setChoiceSheet(choiceSheet === 'mode' ? null : 'mode') }}
                        delayLongPress={420}
                        style={[styles.heroChip, { backgroundColor: palette.pillBg, borderColor: palette.border }]}
                      >
                        <Text style={[styles.heroChipText, { color: palette.text }]} numberOfLines={1}>
                          {`顺序 ${getPlayModeName(playModeSetting)}`}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={cycleHomeQuality}
                        onLongPress={() => { setChoiceSheet(choiceSheet === 'quality' ? null : 'quality') }}
                        delayLongPress={420}
                        style={[styles.heroChip, { backgroundColor: palette.pillBg, borderColor: palette.border }]}
                      >
                        <Text style={[styles.heroChipText, { color: palette.text }]} numberOfLines={1}>
                          {`音质 ${homeQualityShort}`}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}
                  {/* v1.9.48：长按「顺序 / 音质」改为按钮下方原位展开选项，不再弹居中面板 */}
                  {choiceSheet === 'mode' ? (
                    <View style={styles.inlineOptions}>
                      {[
                        { label: '列表循环', value: 'listLoop' },
                        { label: '单曲循环', value: 'singleLoop' },
                        { label: '随机播放', value: 'random' },
                        { label: '顺序播放', value: 'list' },
                      ].map(opt => {
                        const active = playModeSetting === opt.value
                        return (
                          <Pressable
                            key={opt.value}
                            onPress={() => {
                              updateSetting({ 'player.togglePlayMethod': opt.value as LX.AppSetting['player.togglePlayMethod'] })
                              showTVToast(`播放顺序：${getPlayModeName(opt.value as LX.AppSetting['player.togglePlayMethod'])}`)
                              setChoiceSheet(null)
                            }}
                            style={[styles.inlineOption, { backgroundColor: active ? palette.accentBg : palette.pillBg, borderColor: active ? palette.accentBorder : palette.border }]}
                          >
                            <Text style={[styles.inlineOptionText, { color: active ? palette.accentText : palette.text }]} numberOfLines={1}>{opt.label}</Text>
                          </Pressable>
                        )
                      })}
                    </View>
                  ) : null}
                  {choiceSheet === 'quality' ? (
                    <View style={styles.inlineOptions}>
                      {HOME_QUALITY_CYCLE.map(opt => {
                        const active = playQualitySetting === opt.q
                        return (
                          <Pressable
                            key={opt.q}
                            onPress={() => {
                              updateSetting({ 'player.playQuality': opt.q })
                              showTVToast(`音质：${opt.label}`)
                              setChoiceSheet(null)
                            }}
                            style={[styles.inlineOption, { backgroundColor: active ? palette.accentBg : palette.pillBg, borderColor: active ? palette.accentBorder : palette.border }]}
                          >
                            <Text style={[styles.inlineOptionText, { color: active ? palette.accentText : palette.text }]} numberOfLines={1}>{opt.label}</Text>
                          </Pressable>
                        )
                      })}
                    </View>
                  ) : null}
                  {/* 第二行：低频入口挪下来，主行只留常用操作 */}
                  <View style={[styles.heroRow, styles.heroRowSecondary]}>
                    <TVButton ref={playFocus.ref as any} style={styles.heroRowBtn} label="桌面歌词" tone="dark" onTVFocusChange={handleHeroFocusChange} onPress={() => {
                      // 车机版：播放页已下线，这个按钮改为切换桌面歌词
                      // 恢复播放页时改回：if (musicInfo.id) { pushTVPlayerScreen(componentId); return }
                      if (musicInfo.id) { void toggleHomeDesktopLyric(); return }
                      switchActiveTab('mylist', { focusContent: true })
                    }} nextFocusUp={getActiveTabHandle() ?? playHandle} nextFocusLeft={playHandle} nextFocusRight={queueHandle ?? searchHandle ?? playHandle} nextFocusDown={(showHomeQuickCards ? quick0Handle : undefined) ?? switchSourceHandle ?? firstSonglistHandle ?? firstBoardHandle ?? playHandle} />
                    <TVButton ref={queueFocus.ref as any} style={styles.heroRowBtn} label={tvText.playlist} tone="dark" onTVFocusChange={handleHeroFocusChange} onPress={() => { pushTVQueueScreen(componentId) }} nextFocusUp={getActiveTabHandle() ?? queueHandle} nextFocusLeft={playHandle ?? queueHandle} nextFocusRight={searchHandle ?? queueHandle} nextFocusDown={(showHomeQuickCards ? (quick1Handle ?? quick0Handle) : undefined) ?? switchSourceHandle ?? firstSonglistHandle ?? firstBoardHandle ?? queueHandle} />
                    <TVButton ref={searchFocus.ref as any} style={styles.heroRowBtn} label={tvText.searchSong} tone="dark" onTVFocusChange={handleHeroFocusChange} onPress={() => { switchActiveTab('search', { focusContent: true }) }} nextFocusUp={getActiveTabHandle() ?? searchHandle} nextFocusLeft={queueHandle ?? playHandle ?? searchHandle} nextFocusRight={searchHandle} nextFocusDown={(showHomeQuickCards ? (quick2Handle ?? quick0Handle) : undefined) ?? switchSourceHandle ?? firstSonglistHandle ?? firstBoardHandle ?? searchHandle} />
                    {musicInfo.id ? (
                      // 车机（v1.9.95）：收藏改回中文按钮，与其他按钮统一风格
                      <TVButton
                        style={styles.heroRowBtn}
                        label={isHomeLoved ? '已收藏' : '收藏'}
                        tone="dark"
                        onTVFocusChange={handleHeroFocusChange}
                        onPress={() => { void toggleHomeLove() }}
                        nextFocusLeft={searchHandle ?? queueHandle ?? playHandle}
                        nextFocusRight={playHandle}
                      />
                    ) : null}
                  </View>
                </View>
              </TVHeroShelf>
            </View>

            {showHomeQuickCards ? (
            <View
              style={styles.quickRow}
              onLayout={event => {
                sectionOffsetRef.current.quick = event.nativeEvent.layout.y
                sectionOffsetRef.current.quickHeight = event.nativeEvent.layout.height
              }}
            >
              {quickEntries.map((entry, idx) => {
                const selfHandle = entry.handle
                const leftHandle = idx > 0 ? (quickEntries[idx - 1].handle ?? selfHandle) : selfHandle
                const rightHandle = idx < quickEntries.length - 1 ? (quickEntries[idx + 1].handle ?? selfHandle) : selfHandle
                // 全行严格逐层下行：任意快捷卡按 ↓ 都直达「音源切换 / 换一批」行，绝不跨行漏焦
                const downHandle = idx === quickEntries.length - 1
                  ? (refreshBatchHandle ?? switchSourceHandle ?? firstSonglistHandle ?? firstBoardHandle ?? selfHandle)
                  : (switchSourceHandle ?? refreshBatchHandle ?? firstSonglistHandle ?? firstBoardHandle ?? selfHandle)
                return (
                  <Focusable
                    key={`${idx}_${entry.id}`}
                    ref={entry.ref as any}
                    style={[
                      styles.quickCard,
                      {
                        backgroundColor: palette.isLight ? 'rgba(255,255,255,0.66)' : 'rgba(255,255,255,0.075)',
                        borderColor: palette.isLight ? 'rgba(255,255,255,0.88)' : 'rgba(255,255,255,0.13)',
                      },
                    ]}
                    focusStyle={[
                      styles.quickCardFocused,
                      {
                        backgroundColor: palette.focusSurfaceBg,
                        borderColor: palette.focusSurfaceBorder,
                      },
                    ]}
                    onTVFocusChange={focused => {
                      if (focused) lastQuickIndexRef.current = idx
                      handleQuickFocusChange(focused)
                    }}
                    onPress={entry.onPress}
                    onLongPress={entry.onLongPress}
                    nextFocusUp={entry.upHandle ?? getActiveTabHandle() ?? selfHandle}
                    nextFocusLeft={leftHandle}
                    nextFocusRight={rightHandle}
                    nextFocusDown={downHandle}
                  >
                    {focused => (
                      <>
                        <View
                          style={[
                            styles.quickArt,
                            entry.id === 'love'
                              ? styles.quickArtLove
                              : entry.id === 'recent'
                                ? styles.quickArtRecent
                                : entry.id === 'followed_singers' || entry.id === 'music_singer'
                                  ? styles.quickArtSinger
                                  : entry.id === 'rising_chart'
                                    ? styles.quickArtChart
                                    : entry.id === 'music_rank'
                                      ? styles.quickArtRank
                                      : entry.id === 'music_songlist'
                                        ? styles.quickArtSonglist
                                        : entry.id === 'mylist'
                                          ? styles.quickArtMyList
                                          : entry.id === 'search'
                                            ? styles.quickArtSearch
                                            : styles.quickArtQueue,
                          ]}
                        >
                          {entry.id === 'love' ? (
                            <>
                              {entry.cover ? (
                                <Image url={entry.cover} style={[styles.quickArtImg as ImageStyle, styles.quickArtLoveImg as ImageStyle]} resizeMode="cover" />
                              ) : null}
                              <View pointerEvents="none" style={styles.quickArtLoveGlowTop} />
                              <View pointerEvents="none" style={styles.quickArtLoveGlowBottom} />
                              <TVText style={styles.quickArtLoveHeart}>♥</TVText>
                            </>
                          ) : entry.cover ? (
                            <Image url={entry.cover} style={styles.quickArtImg as ImageStyle} resizeMode="cover" />
                          ) : entry.id === 'recent' ? (
                            <View pointerEvents="none" style={styles.quickVinylDisc}>
                              <View style={styles.quickVinylRing} />
                              <View style={styles.quickVinylCore} />
                            </View>
                          ) : entry.id === 'followed_singers' || entry.id === 'music_singer' ? (
                            <View pointerEvents="none" style={styles.quickSingerArt}>
                              <View style={styles.quickSingerGlow} />
                              <View style={styles.quickSingerHead} />
                              <View style={styles.quickSingerShoulders} />
                            </View>
                          ) : entry.id === 'search' ? (
                            <View pointerEvents="none" style={styles.quickSearchArt}>
                              <View style={styles.quickSearchLens} />
                              <View style={styles.quickSearchHandle} />
                            </View>
                          ) : entry.id === 'queue' || entry.id === 'mylist' || entry.id === 'music_songlist' ? (
                            <View pointerEvents="none" style={styles.quickLinesArt}>
                              <View style={[styles.quickLineBar, styles.quickLineBarLong]} />
                              <View style={[styles.quickLineBar, styles.quickLineBarMid]} />
                              <View style={[styles.quickLineBar, styles.quickLineBarShort]} />
                            </View>
                          ) : (
                            <View pointerEvents="none" style={styles.quickChartArt}>
                              <View style={styles.quickChartGlow} />
                              <View style={styles.quickChartBars}>
                                <View style={[styles.quickChartBar, styles.quickChartBar1]} />
                                <View style={[styles.quickChartBar, styles.quickChartBar2]} />
                                <View style={[styles.quickChartBar, styles.quickChartBar3]} />
                              </View>
                            </View>
                          )}
                        </View>
                        <View style={styles.quickCopy}>
                          <TVText
                            variant="cardTitle"
                            color={focused ? palette.focusSurfaceText : palette.text}
                            style={[styles.quickTitle, focused ? styles.quickTitleFocused : null]}
                            numberOfLines={1}
                          >
                            {entry.title}
                          </TVText>
                          <TVText
                            variant="caption"
                            color={focused ? palette.focusSurfaceSubtext : palette.subtext}
                            style={styles.quickSubtitle}
                            numberOfLines={1}
                          >
                            {entry.subtitle}
                          </TVText>
                        </View>
                        <TVText
                          variant="body"
                          color={focused ? palette.focusSurfaceAccent : palette.dimText}
                          style={[styles.quickChevron, focused ? styles.quickChevronFocused : null]}
                          allowFontScaling={false}
                        >
                          ›
                        </TVText>
                      </>
                    )}
                  </Focusable>
                )
              })}
            </View>
            ) : null}

            <View onLayout={event => {
              sectionOffsetRef.current.songlists = event.nativeEvent.layout.y
              sectionOffsetRef.current.songlistsHeight = event.nativeEvent.layout.height
            }}
            >
              <TVShelf
                title={tvText.recommendSonglist}
                subtitle={songlistSource ? `${getSourceName(songlistSource)} · 第 ${songlistPage} 批` : tvText.loading}
                headerRight={(
                  <>
                    <Focusable
                      ref={switchSourceFocus.ref as any}
                      style={[styles.shelfPill, { backgroundColor: palette.pillBg, borderColor: palette.border }]}
                      focusStyle={[styles.shelfPillFocused, { backgroundColor: palette.focusBg, borderColor: palette.focusBorder }]}
                      onTVFocusChange={handleSonglistFocusChange}
                      onPress={handleCycleHomeSource}
                      nextFocusUp={activeQuickUpHandle ?? switchSourceHandle}
                      nextFocusLeft={switchSourceHandle}
                      nextFocusRight={refreshBatchHandle ?? switchSourceHandle}
                      nextFocusDown={firstSonglistHandle ?? firstBoardHandle ?? switchSourceHandle}
                    >
                      {focused => (
                        <TVText
                          variant="caption"
                          color={focused ? palette.focusText : palette.accentText}
                          style={[styles.shelfPillText, focused ? styles.quickTitleFocused : null]}
                        >
                          {`音源：${getSourceName(songlistSource)} ⇄`}
                        </TVText>
                      )}
                    </Focusable>
                    <Focusable
                      ref={refreshBatchFocus.ref as any}
                      style={[styles.shelfPill, { backgroundColor: palette.pillBg, borderColor: palette.border }]}
                      focusStyle={[styles.shelfPillFocused, { backgroundColor: palette.focusBg, borderColor: palette.focusBorder }]}
                      onTVFocusChange={handleSonglistFocusChange}
                      onPress={handleRefreshHomeSonglists}
                      nextFocusUp={activeQuickUpHandle ?? refreshBatchHandle}
                      nextFocusLeft={switchSourceHandle ?? refreshBatchHandle}
                      nextFocusRight={refreshBatchHandle}
                      nextFocusDown={firstSonglistHandle ?? firstBoardHandle ?? refreshBatchHandle}
                    >
                      {focused => (
                        <TVText
                          variant="caption"
                          color={focused ? palette.focusText : palette.text}
                          style={[styles.shelfPillText, focused ? styles.quickTitleFocused : null]}
                        >
                          ↻ 换一批
                        </TVText>
                      )}
                    </Focusable>
                  </>
                )}
              >
                {songlistsLoading && !songlists.length ? (
                  <TVPosterShelfSkeleton count={5} />
                ) : songlistsError && !songlists.length ? (
                  <View style={styles.shelfRetryRow}>
                    <TVText variant="caption" color={palette.subtext}>推荐歌单加载失败，网络波动或音源暂时不可用</TVText>
                    <TVButton
                      label="↻ 重新加载"
                      tone="dark"
                      onTVFocusChange={handleSonglistFocusChange}
                      onPress={() => { setSonglistRetryNonce(n => n + 1) }}
                      nextFocusUp={switchSourceHandle ?? refreshBatchHandle ?? activeQuickUpHandle}
                      nextFocusDown={firstBoardHandle}
                    />
                  </View>
                ) : (
                  songlists.map((item, index) => {
                    const key = `songlist_${item.source}_${item.id}`
                    const nextKey = songlists[index + 1] ? `songlist_${songlists[index + 1].source}_${songlists[index + 1].id}` : null
                    const prevKey = songlists[index - 1] ? `songlist_${songlists[index - 1].source}_${songlists[index - 1].id}` : null
                    const selfHandle = getCardHandle(key) ?? undefined
                    // 任意推荐歌单卡片按 ↑ 均先落到「音源切换 / 换一批」行，保证绝不绕过
                    const upHandle = index >= 3
                      ? (refreshBatchHandle ?? switchSourceHandle ?? activeQuickUpHandle ?? selfHandle)
                      : (switchSourceHandle ?? refreshBatchHandle ?? activeQuickUpHandle ?? selfHandle)
                    return (
                      <TVPosterCard
                        key={key}
                        ref={getCardRefCallback(key, index === 0) as any}
                        title={item.name}
                        subtitle={item.author || tvText.songlist}
                        meta={item.play_count ? `${item.play_count}` : tvText.openSonglist}
                        badge={item.play_count ? `♪ ${item.play_count}` : undefined}
                        image={item.img}
                        size="medium"
                        tint={index % 2 ? tvColors.purple : tvColors.primary}
                        onTVFocusChange={handleSonglistFocusChange}
                        onPress={() => { openSonglist(item) }}
                        nextFocusUp={upHandle}
                        nextFocusLeft={getCardHandle(prevKey) ?? selfHandle}
                        nextFocusRight={getCardHandle(nextKey) ?? selfHandle}
                        nextFocusDown={firstBoardHandle ?? selfHandle}
                      />
                    )
                  })
                )}
              </TVShelf>
            </View>

            <View onLayout={event => {
              sectionOffsetRef.current.boards = event.nativeEvent.layout.y
              sectionOffsetRef.current.boardsHeight = event.nativeEvent.layout.height
            }}
            >
              <TVShelf
                title="热门榜单精选"
                subtitle={songlistSource ? `${getSourceName(songlistSource)} 官方实时榜` : tvText.loading}
              >
                {hotBoardsLoading && !hotBoards.length ? (
                  <TVPosterShelfSkeleton count={5} />
                ) : hotBoardsError && !hotBoards.length ? (
                  <View style={styles.shelfRetryRow}>
                    <TVText variant="caption" color={palette.subtext}>热门榜单加载失败，请稍后重试</TVText>
                    <TVButton
                      label="↻ 重新加载"
                      tone="dark"
                      onTVFocusChange={handleBoardFocusChange}
                      onPress={() => { setBoardsRetryNonce(n => n + 1) }}
                      nextFocusUp={firstSonglistHandle ?? switchSourceHandle ?? activeQuickUpHandle}
                    />
                  </View>
                ) : (
                  hotBoards.map((board, index) => {
                    const key = `home_board_${songlistSource}_${board.id}`
                    const prevKey = hotBoards[index - 1] ? `home_board_${songlistSource}_${hotBoards[index - 1].id}` : null
                    const nextKey = hotBoards[index + 1] ? `home_board_${songlistSource}_${hotBoards[index + 1].id}` : null
                    const selfHandle = getBoardCardHandle(key) ?? undefined
                    const meta = boardMetas[String(board.bangid)]
                    const boardTints = ['#C43E7A', '#1F8E80', '#2E74CE', '#CC4F39', '#6D4FD1', '#B87B1E']
                    const firstTrack = meta?.tracks?.[0]
                    const firstTrackLabel = firstTrack
                      ? `1. ${firstTrack.name}${firstTrack.singer ? ` · ${firstTrack.singer}` : ''}`
                      : '热歌风向'
                    return (
                      <TVPosterCard
                        key={key}
                        ref={getBoardCardRefCallback(key, index === 0) as any}
                        title={board.name}
                        subtitle={meta?.updateTip ? meta.updateTip : `${getSourceName(songlistSource)} 官方榜`}
                        meta={firstTrackLabel}
                        badge={meta?.playCount ? `🎧 ${meta.playCount}` : undefined}
                        image={getLocalBoardCoverRes(board.bangid) ?? meta?.cover ?? null}
                        size="medium"
                        tint={boardTints[index % boardTints.length]}
                        onTVFocusChange={handleBoardFocusChange}
                        onPress={() => { openBoard(board) }}
                        nextFocusUp={firstSonglistHandle ?? switchSourceHandle ?? quick0Handle ?? selfHandle}
                        nextFocusLeft={getBoardCardHandle(prevKey) ?? selfHandle}
                        nextFocusRight={getBoardCardHandle(nextKey) ?? selfHandle}
                        nextFocusDown={selfHandle}
                      />
                    )
                  })
                )}
              </TVShelf>
            </View>
            <View style={styles.bottomSpace} />
          </ScrollView>
          </TVTabKeepAlive>
          </TVTabMountGate>
        ) : null}

        {mountedTabs.new ? (() => {
          const Panel = getLazyTabPanel('new')
          return (
            <TVTabMountGate mount={activeTab === 'new' || prevTab === 'new'}>
            <TVTabKeepAlive active={activeTab === 'new'}>
              <Panel
                componentId={componentId}
                embedded
                tabActive={activeTab === 'new'}
                topTabRef={activeTabFocus}
                onPrimaryFocusNodeChange={handlePrimaryFocusNodeChange}
                onRegisterScrollTop={handleRegisterScrollTop}
              />
            </TVTabKeepAlive>
            </TVTabMountGate>
          )
        })() : null}

        {mountedTabs.mylist ? (() => {
          const Panel = getLazyTabPanel('mylist')
          return (
            <TVTabMountGate mount={activeTab === 'mylist' || prevTab === 'mylist'}>
            <TVTabKeepAlive active={activeTab === 'mylist'}>
              <Panel
                componentId={componentId}
                embedded
                tabActive={activeTab === 'mylist'}
                topTabRef={activeTabFocus}
                onPrimaryFocusNodeChange={handlePrimaryFocusNodeChange}
                onRegisterScrollTop={handleRegisterScrollTop}
              />
            </TVTabKeepAlive>
            </TVTabMountGate>
          )
        })() : null}

        {mountedTabs.search ? (() => {
          const Panel = getLazyTabPanel('search')
          return (
            <TVTabMountGate mount={activeTab === 'search' || prevTab === 'search'}>
            <TVTabKeepAlive active={activeTab === 'search'}>
              <Panel
                componentId={componentId}
                embedded
                tabActive={activeTab === 'search'}
                topTabRef={activeTabFocus}
                onPrimaryFocusNodeChange={handlePrimaryFocusNodeChange}
                onRegisterScrollTop={handleRegisterScrollTop}
                pendingSearchKeyword={pendingSearchKeyword}
                onPendingSearchKeywordConsumed={handlePendingSearchConsumed}
              />
            </TVTabKeepAlive>
            </TVTabMountGate>
          )
        })() : null}

        {mountedTabs.preferences ? (() => {
          const Panel = getLazyTabPanel('preferences')
          return (
            <TVTabMountGate mount={activeTab === 'preferences' || prevTab === 'preferences'}>
            <TVTabKeepAlive active={activeTab === 'preferences'}>
              <Panel
                componentId={componentId}
                embedded
                tabActive={activeTab === 'preferences'}
                topTabRef={activeTabFocus}
                onPrimaryFocusNodeChange={handlePrimaryFocusNodeChange}
                onRegisterScrollTop={handleRegisterScrollTop}
              />
            </TVTabKeepAlive>
            </TVTabMountGate>
          )
        })() : null}

        {mountedTabs.settings ? (() => {
          const Panel = getLazyTabPanel('settings')
          return (
            <TVTabMountGate mount={activeTab === 'settings' || prevTab === 'settings'}>
            <TVTabKeepAlive active={activeTab === 'settings'}>
              <Panel
                componentId={componentId}
                embedded
                tabActive={activeTab === 'settings'}
                topTabRef={activeTabFocus}
                onPrimaryFocusNodeChange={handlePrimaryFocusNodeChange}
                onRegisterScrollTop={handleRegisterScrollTop}
              />
            </TVTabKeepAlive>
            </TVTabMountGate>
          )
        })() : null}
        </Animated.View>

        {/* 版本构建标记（仅在推荐主页展示，避免遮挡其他页右下角控件） */}
        {activeTab === 'home' ? (
          <View style={styles.buildMark} pointerEvents="none">
            <TVText variant="caption" color={palette.dimText}>{`v${BUILD_VERSION} · ${BUILD_CODE}`}</TVText>
          </View>
        ) : null}
      </TVAppleScaffold>
      <TVPactModal visible={shouldShowTVPactModal(pactAccepted)} onAccept={handleAcceptPact} />
      <TVChoiceSheet
        visible={choiceSheet === 'playlist'}
        title="选择我的歌单"
        options={allUserLists.map(item => {
          const deletable = !['default', 'love', 'temp', 'download'].includes(item.id)
          return {
            label: item.name,
            value: item.id,
            hint: item.id === LIST_IDS.LOVE ? '收藏夹' : undefined,
            actions: [
              { label: '▶ 播放全部', tone: 'primary' as const, onPress: () => { handlePlaylistPlayAll(item.id) } },
              ...(deletable
                ? [{ label: '删除', tone: 'danger' as const, onPress: () => { handleDeletePlaylist(item) } }]
                : []),
            ],
          }
        })}
        onSelect={value => {
          setChoiceSheet(null)
          void (async() => {
            const list = await getListMusics(value)
            if (!list.length) {
              showTVToast('这个歌单还是空的')
              return
            }
            await setTempList(value, list as LX.Music.MusicInfoOnline[])
            await playList(LIST_IDS.TEMP, 0)
            // v1.9.48：选中歌单后留在首页直接播放，不再跳进播放页
          })()
        }}
        onClose={() => { setChoiceSheet(null) }}
      />
    </View>
  )
}

const styles: Record<string, ViewStyle | TextStyle | any> = {
  screenRoot: { flex: 1 },
  tabStage: { flex: 1 },
  tabPaneActive: { flex: 1 },
  tabPaneHidden: { display: 'none' },
  // 12dp 安全出血槽：与顶栏左/右边保持 0dp 对齐，同时彻底杜绝卡片获焦微放大时左右边缘被 ScrollView 裁切
  homeScroll: {
    marginHorizontal: -tvSize(12),
  },
  homeScrollContent: {
    paddingHorizontal: tvSize(12),
  },
  shelfRetryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: tvSize(16),
    paddingVertical: tvSize(18),
    paddingHorizontal: tvSize(4),
  },
  quickRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: tvSize(14),
    marginTop: tvSize(16),
    paddingVertical: tvSize(6),
  },
  toolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: tvSize(10),
    marginTop: tvSize(12),
  },
  toolChip: {
    minHeight: tvSize(44),
    paddingHorizontal: tvSize(20),
    borderRadius: 999,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolChipText: {
    fontWeight: '800',
    fontSize: tvFont(15),
  },
  heroActions: {
    flex: 1,
    flexDirection: 'column',
  },
  //
  // 原来 flexWrap:'wrap'，在 1920 宽屏上按钮宽度不一致，
  // 换行位置不可控——截图里「音质」被单独挤到一行、
  // 「收藏」又掉到下一行，看起来像四个碎片。
  // 去掉 wrap 后每行是完整的一组，超宽就横向压缩而不是折行。
  heroRow: {
    justifyContent: 'space-between',
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
    gap: tvSize(10),
  },
  heroRowSecondary: {
    justifyContent: 'space-between',
    gap: tvSize(10),
    marginTop: tvSize(10),
    flexWrap: 'nowrap',
  },
  // 第二行按钮等分（与第一行 heroChip 的 flex:1 配合，两行总长一致）
  heroRowBtn: {
    minHeight: tvSize(56),
  },
  // 车机（v1.9.91）：长按弹出的选项改为「浮层下拉框」，不再占文档流。
  //
  // 原来这里是普通 View（flexDirection row），插在按钮下面会把整页往下顶，
  // 每次长按界面都跳一下。现在改成 absolute 定位的浮层卡片，浮在按钮上方，
  // 不参与布局，界面完全不动。
  inlineOptions: {
    position: 'absolute',
    bottom: '100%',
    left: 0,
    marginBottom: tvSize(8),
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: tvSize(8),
    padding: tvSize(10),
    borderRadius: tvSize(16),
    backgroundColor: 'rgba(20,22,30,0.96)',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.16)',
    zIndex: 50,
    elevation: 20,
  },
  inlineOption: {
    minHeight: tvSize(40),
    paddingHorizontal: tvSize(16),
    borderRadius: tvSize(12),
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineOptionText: {
    fontSize: tvFont(15),
    fontWeight: '800',
  },
  // 车机（v1.9.82）：按钮不再 flex:1 等分，改回自适应宽度 + 两端对齐。
  //
  // 上一版用 flex:1 平分，导致「顺序 列表循环」这种长标签被压到只剩
  // 「顺序 列...」，文字显示不全——截图确认过。
  // 现在按钮按内容自然撑开，两行各自用 space-between 把首尾顶到边缘，
  // 视觉上两行等长对齐，又不牺牲文字完整。
  // 车机（v1.9.90）：图形按钮（播放三键），比文字窄一半
  heroIconChip: {
    minHeight: tvSize(56),
    minWidth: tvSize(72),
    paddingHorizontal: tvSize(16),
    borderRadius: 999,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // 车机（v1.9.94）：QQ 音乐风格播放图形（View 绘制，不依赖字体）
  glyphRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: tvSize(4),
  },
  glyphBar: {
    width: tvSize(4),
    height: tvSize(20),
    borderRadius: 1,
  },
  glyphPauseBar: {
    width: tvSize(6),
    height: tvSize(22),
    borderRadius: 2,
  },
  // 右向三角（播放 / 下一首用）
  glyphTriangleRight: {
    width: 0,
    height: 0,
    borderTopWidth: tvSize(11),
    borderBottomWidth: tvSize(11),
    borderLeftWidth: tvSize(17),
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },
  // 左向三角（上一首用）
  glyphTriangleLeft: {
    width: 0,
    height: 0,
    borderTopWidth: tvSize(11),
    borderBottomWidth: tvSize(11),
    borderRightWidth: tvSize(17),
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },
  heroIconGlyph: {
    fontSize: tvFont(17),
    fontWeight: '800',
    letterSpacing: 1,
  },
  heroChip: {
    minHeight: tvSize(56),
    paddingHorizontal: tvSize(22),
    borderRadius: 999,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroChipPrimary: {
    paddingHorizontal: tvSize(24),
  },
  heroChipText: {
    fontWeight: '800',
    fontSize: tvFont(17),
  },
  quickCard: {
    flex: 1,
    // 车机（v1.9.98）：快捷入口加高，车上更好按
    // 车机（v1.9.104）：快捷入口从 108 加高到 150，向下延伸铺满纵向空间
    minHeight: tvSize(150),
    borderRadius: tvSize(16),
    paddingLeft: tvSize(9),
    paddingRight: tvSize(12),
    paddingVertical: tvSize(9),
    borderWidth: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: tvSize(12),
  },
  quickCardFocused: {
    transform: [{ scale: 1.024 }],
  },
  quickArt: {
    width: tvSize(92),
    height: tvSize(92),
    borderRadius: tvSize(11),
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    position: 'relative',
  },
  quickArtImg: {
    width: '100%',
    height: '100%',
  },
  quickArtRecent: {
    backgroundColor: '#1E2538',
  },
  quickArtLove: {
    backgroundColor: '#C81E5A',
  },
  quickArtLoveImg: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    opacity: 0.24,
  },
  quickArtLoveGlowTop: {
    position: 'absolute',
    width: tvSize(48),
    height: tvSize(48),
    borderRadius: tvSize(24),
    top: -tvSize(16),
    left: -tvSize(14),
    backgroundColor: 'rgba(255,156,192,0.40)',
  },
  quickArtLoveGlowBottom: {
    position: 'absolute',
    width: tvSize(48),
    height: tvSize(48),
    borderRadius: tvSize(24),
    bottom: -tvSize(18),
    right: -tvSize(14),
    backgroundColor: 'rgba(84,10,46,0.44)',
  },
  quickArtLoveHeart: {
    fontSize: tvFont(24),
    lineHeight: tvFont(28),
    color: '#FFFFFF',
    fontWeight: '900',
  },
  quickVinylDisc: {
    width: tvSize(36),
    height: tvSize(36),
    borderRadius: tvSize(18),
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickVinylRing: {
    width: tvSize(22),
    height: tvSize(22),
    borderRadius: tvSize(11),
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    position: 'absolute',
  },
  quickVinylCore: {
    width: tvSize(9),
    height: tvSize(9),
    borderRadius: tvSize(4.5),
    backgroundColor: '#93C5FD',
  },
  quickArtSinger: {
    backgroundColor: '#1B3B5C',
  },
  quickSingerArt: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  quickSingerGlow: {
    position: 'absolute',
    width: tvSize(44),
    height: tvSize(44),
    borderRadius: tvSize(22),
    top: -tvSize(14),
    right: -tvSize(14),
    backgroundColor: 'rgba(125,211,252,0.26)',
  },
  quickSingerHead: {
    width: tvSize(16),
    height: tvSize(16),
    borderRadius: tvSize(8),
    backgroundColor: 'rgba(255,255,255,0.88)',
    marginBottom: tvSize(4),
  },
  quickSingerShoulders: {
    width: tvSize(34),
    height: tvSize(18),
    borderTopLeftRadius: tvSize(17),
    borderTopRightRadius: tvSize(17),
    backgroundColor: 'rgba(255,255,255,0.72)',
    marginBottom: -tvSize(2),
  },
  quickArtChart: {
    backgroundColor: '#B93815',
  },
  quickArtRank: {
    backgroundColor: '#3730A3',
  },
  quickArtSonglist: {
    backgroundColor: '#6D28D9',
  },
  quickArtMyList: {
    backgroundColor: '#0F766E',
  },
  quickArtSearch: {
    backgroundColor: '#0369A1',
  },
  quickArtQueue: {
    backgroundColor: '#334155',
  },
  quickSearchArt: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickSearchLens: {
    width: tvSize(20),
    height: tvSize(20),
    borderRadius: tvSize(10),
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    transform: [{ translateX: -2 }, { translateY: -2 }],
  },
  quickSearchHandle: {
    width: tvSize(9),
    height: 2.5,
    borderRadius: 2,
    backgroundColor: '#FFFFFF',
    transform: [{ translateX: 7 }, { translateY: -1 }, { rotate: '45deg' }],
  },
  quickLinesArt: {
    width: '100%',
    height: '100%',
    alignItems: 'flex-start',
    justifyContent: 'center',
    paddingHorizontal: tvSize(12),
    gap: tvSize(5),
  },
  quickLineBar: {
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.90)',
  },
  quickLineBarLong: {
    width: '100%',
  },
  quickLineBarMid: {
    width: '76%',
    opacity: 0.82,
  },
  quickLineBarShort: {
    width: '54%',
    opacity: 0.65,
  },
  quickChartArt: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickChartGlow: {
    position: 'absolute',
    width: tvSize(46),
    height: tvSize(46),
    borderRadius: tvSize(23),
    top: -tvSize(14),
    left: -tvSize(14),
    backgroundColor: 'rgba(253,186,116,0.34)',
  },
  quickChartBars: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: tvSize(4),
    height: tvSize(24),
  },
  quickChartBar: {
    width: tvSize(5),
    borderRadius: tvSize(2.5),
    backgroundColor: '#FFFFFF',
  },
  quickChartBar1: {
    height: tvSize(11),
    opacity: 0.72,
  },
  quickChartBar2: {
    height: tvSize(17),
    opacity: 0.88,
  },
  quickChartBar3: {
    height: tvSize(24),
  },
  quickCopy: {
    flex: 1,
    minWidth: 0,
    gap: tvSize(3),
  },
  quickTitle: {
    fontSize: tvFont(30),
    fontWeight: '800',
  },
  quickTitleFocused: {
    fontWeight: '900',
  },
  quickSubtitle: {
    fontSize: tvFont(21),
  },
  quickChevron: {
    fontSize: tvFont(34),
    fontWeight: '700',
    opacity: 0.45,
    flexShrink: 0,
  },
  quickChevronFocused: {
    opacity: 0.95,
  },
  shelfPill: {
    minHeight: tvSize(34),
    paddingHorizontal: tvSize(14),
    borderRadius: 999,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shelfPillFocused: {
    transform: [{ scale: 1.04 }],
  },
  shelfPillText: {
    fontSize: tvFont(13),
    fontWeight: '800',
  },
  bottomSpace: { height: 60 },
  buildMark: { position: 'absolute', right: tvSize(10), bottom: tvSize(6) },
}

export default memo(TVHome)
