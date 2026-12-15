/**
 * 在线歌单弹窗（v1.9.43）：QQ音乐 / 网易云 / 酷我 / 酷狗 四平台切换。
 *
 * 交互沿用 TVQqMusicModal：遥控器上/下选歌单，左右切平台或底部按钮，OK 导入/同步。
 * 每个平台只暴露一套相同的适配函数，UI 不关心具体接口。
 */
import { memo, useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, Text, TextInput, View, useWindowDimensions, type TextStyle, type ViewStyle } from 'react-native'
import { onTVRemoteEvent } from '@/utils/nativeModules/utils'
import { isActiveTVFocusScope, setTVDialogActive } from './tvFocusManager'
import { registerTVBack } from './tvBackManager'
import { isTVDialogVisible } from './TVDialog'
import { isTVPactModalVisible } from './TVPactModal'
import { showTVToast } from './TVToast'
import TVText from './TVText'
import { tvFont, tvSize } from '@/theme/tv'
import { useTVTheme } from '@/theme/tvTheme'
import { useTVUiScaleRatio } from '@/theme/tvUiScale'
import {
  clearQqCookie,
  fetchPlaylists,
  getQqCookie,
  importPlaylist,
  isCookieUsable,
  isPlaylistImported,
  openQqLogin,
  parseUin,
  resyncPlaylist,
  saveQqCookie,
} from '@/core/qqMusic'
import {
  clearWyCookie,
  fetchWyPlaylists,
  getWyCookie,
  importWyPlaylist,
  isWyCookieUsable,
  isWyPlaylistImported,
  openWyLogin,
  resyncWyPlaylist,
  saveWyCookie,
} from '@/core/wyMusic'
import {
  clearKwCookie,
  fetchKwPlaylists,
  getKwCookie,
  importKwPlaylist,
  isKwCookieUsable,
  isKwPlaylistImported,
  openKwLogin,
  resyncKwPlaylist,
  saveKwCookie,
} from '@/core/kwMusic'
import {
  clearKgCookie,
  fetchKgPlaylists,
  getKgCookie,
  importKgPlaylist,
  isKgCookieUsable,
  isKgPlaylistImported,
  openKgLogin,
  resyncKgPlaylist,
  saveKgCookie,
} from '@/core/kgMusic'

type OnlinePlatform = 'qq' | 'wy' | 'kw' | 'kg'

interface Item {
  id: string
  name: string
  count: number
}

interface Adapter {
  key: OnlinePlatform
  label: string
  short: string
  loginTip: string
  getCookie: () => Promise<string>
  saveCookie: (cookie: string) => Promise<void>
  clearCookie: () => Promise<void>
  usable: (cookie: string) => boolean
  account: (cookie: string) => string
  fetchList: (cookie: string) => Promise<Item[]>
  isImported: (id: string) => boolean
  importOne: (item: Item) => Promise<number>
  resyncOne: (item: Item) => Promise<number>
  login: () => Promise<string>
}

const ADAPTERS: Record<OnlinePlatform, Adapter> = {
  qq: {
    key: 'qq',
    label: 'QQ音乐',
    short: 'QQ',
    loginTip: '登录 QQ 音乐账号，成功后会自动返回',
    getCookie: getQqCookie,
    saveCookie: saveQqCookie,
    clearCookie: clearQqCookie,
    usable: isCookieUsable,
    account: cookie => (parseUin(cookie) ? 'QQ ' + parseUin(cookie) : 'QQ音乐'),
    fetchList: async cookie => (await fetchPlaylists(cookie)) as Item[],
    isImported: isPlaylistImported,
    importOne: async item => await importPlaylist(item as any),
    resyncOne: async item => await resyncPlaylist(item as any),
    login: openQqLogin,
  },
  wy: {
    key: 'wy',
    label: '网易云',
    short: '网易云',
    loginTip: '登录网易云音乐账号，成功后会自动返回',
    getCookie: getWyCookie,
    saveCookie: saveWyCookie,
    clearCookie: clearWyCookie,
    usable: isWyCookieUsable,
    account: () => '网易云',
    fetchList: async cookie => (await fetchWyPlaylists(cookie)) as Item[],
    isImported: isWyPlaylistImported,
    importOne: importWyPlaylist as any,
    resyncOne: resyncWyPlaylist as any,
    login: openWyLogin,
  },
  kw: {
    key: 'kw',
    label: '酷我',
    short: '酷我',
    loginTip: '登录酷我音乐账号，成功后会自动返回',
    getCookie: getKwCookie,
    saveCookie: saveKwCookie,
    clearCookie: clearKwCookie,
    usable: isKwCookieUsable,
    account: () => '酷我',
    fetchList: async cookie => (await fetchKwPlaylists(cookie)) as Item[],
    isImported: isKwPlaylistImported,
    importOne: importKwPlaylist as any,
    resyncOne: resyncKwPlaylist as any,
    login: openKwLogin,
  },
  kg: {
    key: 'kg',
    label: '酷狗',
    short: '酷狗',
    loginTip: '登录酷狗音乐账号，成功后会自动返回',
    getCookie: getKgCookie,
    saveCookie: saveKgCookie,
    clearCookie: clearKgCookie,
    usable: isKgCookieUsable,
    account: () => '酷狗',
    fetchList: async cookie => (await fetchKgPlaylists(cookie)) as Item[],
    isImported: isKgPlaylistImported,
    importOne: importKgPlaylist as any,
    resyncOne: resyncKgPlaylist as any,
    login: openKgLogin,
  },
}

const PLATFORM_ORDER: OnlinePlatform[] = ['qq', 'wy', 'kw', 'kg']

interface Props {
  visible: boolean
  componentId: string
  onClose: () => void
  onChanged?: () => void
}

interface FooterItem {
  key: string
  label: string
  primary?: boolean
  onPress: () => void
}

const ROW_STRIDE = tvSize(78)

const tipText = (e: any) => String(e?.message ?? e ?? '未知错误')

const TVOnlinePlaylistModal = ({ visible, componentId, onClose, onChanged }: Props) => {
  const palette = useTVTheme()
  const ratio = useTVUiScaleRatio()
  const { height: windowHeight } = useWindowDimensions()

  const [platform, setPlatform] = useState<OnlinePlatform>('qq')
  const [cookie, setCookie] = useState('')
  const [list, setList] = useState<Item[]>([])
  const [status, setStatus] = useState('未登录')
  const [busy, setBusy] = useState(false)
  const [importingId, setImportingId] = useState('')
  const [, forceUpdate] = useState(0)
  const [zone, setZone] = useState<'tabs' | 'list' | 'footer'>('tabs')
  const [tabIdx, setTabIdx] = useState(0)
  const [rowIdx, setRowIdx] = useState(0)
  const [footerIdx, setFooterIdx] = useState(0)
  const [pasteMode, setPasteMode] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const pasteModeRef = useRef(false)

  const zoneRef = useRef<'tabs' | 'list' | 'footer'>('tabs')
  const tabIdxRef = useRef(0)
  const rowIdxRef = useRef(0)
  const footerIdxRef = useRef(0)
  const platformRef = useRef<OnlinePlatform>('qq')
  const openedAtRef = useRef(0)
  const scrollRef = useRef<ScrollView>(null)
  const scrollYRef = useRef(0)
  const viewportHRef = useRef(0)
  const listRef = useRef<Item[]>([])
  listRef.current = list
  const footerRef = useRef<FooterItem[]>([])
  const onChangedRef = useRef(onChanged)
  onChangedRef.current = onChanged
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  rowIdxRef.current = rowIdx
  tabIdxRef.current = tabIdx
  platformRef.current = platform

  const refresh = () => forceUpdate(v => v + 1)

  const listMaxHeight = Math.max(tvSize(180), Math.round(Math.min(windowHeight * 0.40, tvSize(520))))
  const adapter = ADAPTERS[platform]

  const autoSyncImported = async(items: Item[]) => {
    for (let i = 0; i < items.length; i++) {
      setStatus(`正在同步「${items[i].name}」…（${i + 1}/${items.length}）`)
      try {
        await ADAPTERS[platformRef.current].resyncOne(items[i])
      } catch { /* 单个失败不打断 */ }
    }
    setStatus(`已与 ${ADAPTERS[platformRef.current].label} 账号同步 ${items.length} 个歌单`)
    refresh()
  }

  const loadPlaylists = async(cookieText: string) => {
    const act = ADAPTERS[platformRef.current]
    setBusy(true)
    setStatus('正在获取歌单…')
    try {
      const items = await act.fetchList(cookieText)
      setList(items)
      setStatus(items.length ? `共 ${items.length} 个歌单 · OK 导入 / 已导入的 OK 同步` : '账号下没有歌单')
      const imported = items.filter(p => act.isImported(p.id))
      if (imported.length) void autoSyncImported(imported)
    } catch (e) {
      setList([])
      setStatus('获取失败：' + tipText(e))
    } finally {
      setBusy(false)
      onChangedRef.current?.()
    }
  }

  // 切换平台：读该平台缓存 cookie，有就加载歌单
  const activatePlatform = async(key: OnlinePlatform) => {
    const act = ADAPTERS[key]
    setPlatform(key)
    platformRef.current = key
    setList([])
    setImportingId('')
    setStatus('未登录')
    const saved = await act.getCookie()
    setCookie(saved)
    if (act.usable(saved)) {
      setStatus(`已登录 ${act.account(saved)}`)
      void loadPlaylists(saved)
    } else {
      setStatus(`未登录，点下方「网页登录」登录${act.label}`)
      refresh()
    }
  }

  useEffect(() => {
    if (!visible) return
    void activatePlatform(platformRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  const handleWebLogin = async() => {
    if (busy) return
    const act = ADAPTERS[platformRef.current]
    setBusy(true)
    setStatus(`请在打开的页面里登录${act.label}…`)
    try {
      const cookieText = await act.login()
      setCookie(cookieText)
      await act.saveCookie(cookieText)
      await loadPlaylists(cookieText)
    } catch (e) {
      const msg = tipText(e)
      setStatus(msg.includes('cancel') ? '已取消登录' : '登录失败：' + msg)
      setBusy(false)
    }
  }

  const handleLogout = async() => {
    const act = ADAPTERS[platformRef.current]
    await act.clearCookie()
    setCookie('')
    setList([])
    setStatus(`已退出 ${act.label}`)
    onChangedRef.current?.()
    refresh()
  }

  const handleOpenPaste = () => {
    pasteModeRef.current = true
    setPasteMode(true)
    setPasteText('')
    setStatus(`粘贴 ${ADAPTERS[platformRef.current].label} 的整段 Cookie，按输入法「完成」保存`)
  }

  const handleCancelPaste = () => {
    pasteModeRef.current = false
    setPasteMode(false)
    setPasteText('')
    const act = ADAPTERS[platformRef.current]
    const saved = cookie
    setStatus(act.usable(saved) ? `已登录 ${act.account(saved)}` : `未登录，点下方「网页登录」登录${act.label}`)
  }

  const handleSavePasted = async() => {
    if (busy) return
    const text = pasteText.trim()
    if (!text) {
      setStatus('请先粘贴 Cookie')
      return
    }
    const act = ADAPTERS[platformRef.current]
    if (!act.usable(text)) {
      setStatus('Cookie 不完整，请重新粘贴整段 Cookie')
      return
    }
    setBusy(true)
    try {
      setCookie(text)
      await act.saveCookie(text)
      pasteModeRef.current = false
      setPasteMode(false)
      await loadPlaylists(text)
    } catch (e) {
      setStatus('保存失败：' + tipText(e))
    } finally {
      setBusy(false)
    }
  }

  const handleTapPlaylist = async(item: Item) => {
    if (busy) return
    const act = ADAPTERS[platformRef.current]
    const done = act.isImported(item.id)
    setBusy(true)
    setImportingId(item.id)
    setStatus(done ? `正在同步「${item.name}」…` : `正在导入「${item.name}」…`)
    try {
      const count = done ? await act.resyncOne(item) : await act.importOne(item)
      setStatus(done ? `「${item.name}」已同步，共 ${count} 首` : `「${item.name}」导入完成，共 ${count} 首`)
      showTVToast(done ? `「${item.name}」已与账号同步（${count} 首）` : `「${item.name}」已导入我的列表（${count} 首）`, { tone: 'success' })
    } catch (e) {
      setStatus(`${done ? '同步' : '导入'}「${item.name}」失败：` + tipText(e))
    } finally {
      setImportingId('')
      setBusy(false)
      refresh()
    }
  }

  const handleBatch = async() => {
    const act = ADAPTERS[platformRef.current]
    const pending = listRef.current.filter(p => !act.isImported(p.id))
    if (!pending.length) {
      const imported = listRef.current.filter(p => act.isImported(p.id))
      if (!imported.length) {
        showTVToast('没有可操作的歌单')
        return
      }
      if (busy) return
      setBusy(true)
      await autoSyncImported(imported)
      setBusy(false)
      showTVToast(`已同步 ${imported.length} 个歌单`, { tone: 'success' })
      return
    }
    if (busy) return
    setBusy(true)
    let ok = 0
    let fail = 0
    for (const item of pending) {
      setStatus(`正在导入「${item.name}」…（${ok + fail + 1}/${pending.length}）`)
      try {
        await act.importOne(item)
        ok++
      } catch {
        fail++
      }
    }
    setBusy(false)
    setStatus(`全部导入结束：成功 ${ok} 个，失败 ${fail} 个`)
    showTVToast(`全部导入结束：成功 ${ok} 个，失败 ${fail} 个`, { tone: fail > 0 ? 'warn' : 'success' })
    refresh()
  }

  const scrollRowIntoView = (index: number, total: number) => {
    const scroller = scrollRef.current
    const viewport = viewportHRef.current
    if (!scroller || viewport <= 0) return
    const margin = tvSize(10)
    const top = index * ROW_STRIDE
    const bottom = top + ROW_STRIDE
    const y = scrollYRef.current
    if (bottom > y + viewport - margin) {
      scroller.scrollTo({ y: Math.max(0, Math.min(bottom - viewport + margin, total * ROW_STRIDE - viewport)), animated: true })
    } else if (top < y + margin) {
      scroller.scrollTo({ y: Math.max(0, top - margin), animated: true })
    }
  }

  // 底部按钮
  const footerItems: FooterItem[] = []
  if (pasteMode) {
    footerItems.push({ key: 'paste-save', label: '保存', primary: true, onPress: () => { void handleSavePasted() } })
    footerItems.push({ key: 'paste-cancel', label: '取消', onPress: () => { handleCancelPaste() } })
  } else {
    footerItems.push({ key: 'login', label: cookie ? '重新登录' : '网页登录', primary: true, onPress: () => { void handleWebLogin() } })
    if (!cookie) footerItems.push({ key: 'paste', label: '粘贴Cookie', onPress: () => { handleOpenPaste() } })
    if (cookie && list.length > 0) footerItems.push({ key: 'all', label: '批量处理', onPress: () => { void handleBatch() } })
    if (cookie) footerItems.push({ key: 'logout', label: '退出登录', onPress: () => { void handleLogout() } })
  }
  footerItems.push({ key: 'close', label: '关闭', onPress: () => { onCloseRef.current() } })
  footerRef.current = footerItems

  useEffect(() => {
    if (!visible) return
    setTVDialogActive(true)
    openedAtRef.current = Date.now()
    zoneRef.current = 'tabs'
    tabIdxRef.current = PLATFORM_ORDER.indexOf(platformRef.current)
    footerIdxRef.current = 0
    rowIdxRef.current = 0
    setZone('tabs')
    setTabIdx(tabIdxRef.current)
    setFooterIdx(0)
    setRowIdx(0)

    const unsub = onTVRemoteEvent(({ eventType, eventKeyAction, repeatCount }) => {
      if (!isActiveTVFocusScope(componentId) || isTVDialogVisible() || isTVPactModalVisible()) return
      // 粘贴 Cookie 输入态：方向键/OK 交给系统软键盘，不要抢焦点
      if (pasteModeRef.current) return
      if (Date.now() - openedAtRef.current < 320) return
      if (eventKeyAction !== 0) return
      const items = listRef.current
      const footers = footerRef.current

      if (eventType === 'up') {
        if (zoneRef.current === 'footer') {
          if (items.length > 0) {
            zoneRef.current = 'list'
            rowIdxRef.current = Math.max(0, items.length - 1)
            setZone('list')
            setRowIdx(rowIdxRef.current)
            scrollRowIntoView(rowIdxRef.current, items.length)
          } else {
            zoneRef.current = 'tabs'
            setZone('tabs')
          }
          return
        }
        if (zoneRef.current === 'list') {
          if (rowIdxRef.current > 0) {
            rowIdxRef.current -= 1
            setRowIdx(rowIdxRef.current)
            scrollRowIntoView(rowIdxRef.current, items.length)
          } else {
            zoneRef.current = 'tabs'
            setZone('tabs')
          }
        }
        return
      }

      if (eventType === 'down') {
        if (zoneRef.current === 'tabs') {
          if (items.length > 0) {
            zoneRef.current = 'list'
            rowIdxRef.current = 0
            setZone('list')
            setRowIdx(0)
            scrollRowIntoView(0, items.length)
          } else {
            zoneRef.current = 'footer'
            footerIdxRef.current = 0
            setFooterIdx(0)
            setZone('footer')
          }
          return
        }
        if (zoneRef.current === 'list') {
          if (rowIdxRef.current < items.length - 1) {
            rowIdxRef.current += 1
            setRowIdx(rowIdxRef.current)
            scrollRowIntoView(rowIdxRef.current, items.length)
          } else {
            zoneRef.current = 'footer'
            footerIdxRef.current = 0
            setFooterIdx(0)
            setZone('footer')
          }
        }
        return
      }

      if (repeatCount > 0) return

      if (eventType === 'left') {
        if (zoneRef.current === 'tabs') {
          if (tabIdxRef.current > 0) {
            tabIdxRef.current -= 1
            setTabIdx(tabIdxRef.current)
            void activatePlatform(PLATFORM_ORDER[tabIdxRef.current])
          }
          return
        }
        if (zoneRef.current === 'footer' && footerIdxRef.current > 0) {
          footerIdxRef.current -= 1
          setFooterIdx(footerIdxRef.current)
        }
        return
      }

      if (eventType === 'right') {
        if (zoneRef.current === 'tabs') {
          if (tabIdxRef.current < PLATFORM_ORDER.length - 1) {
            tabIdxRef.current += 1
            setTabIdx(tabIdxRef.current)
            void activatePlatform(PLATFORM_ORDER[tabIdxRef.current])
          }
          return
        }
        if (zoneRef.current === 'footer' && footerIdxRef.current < footers.length - 1) {
          footerIdxRef.current += 1
          setFooterIdx(footerIdxRef.current)
        }
        return
      }

      if (eventType === 'select') {
        if (zoneRef.current === 'tabs') {
          // 在平台行上按 OK：把焦点交给列表（无歌单则给底部）
          if (items.length > 0) {
            zoneRef.current = 'list'
            rowIdxRef.current = 0
            setZone('list')
            setRowIdx(0)
          } else {
            zoneRef.current = 'footer'
            setZone('footer')
          }
          return
        }
        if (zoneRef.current === 'footer') {
          const item = footers[footerIdxRef.current]
          if (item) item.onPress()
          return
        }
        const item = items[rowIdxRef.current]
        if (item) void handleTapPlaylist(item)
      }
    })

    const unregisterBack = registerTVBack({
      z: 245,
      componentId,
      handler: () => {
        if (isTVDialogVisible() || isTVPactModalVisible()) return false
        if (pasteModeRef.current) {
          handleCancelPaste()
          return true
        }
        onCloseRef.current()
        return true
      },
    })

    return () => {
      setTVDialogActive(false)
      unsub()
      unregisterBack()
    }
  }, [componentId, visible])

  if (!visible) return null

  const loggedIn = !!cookie
  const pendingCount = list.filter(p => !ADAPTERS[platform].isImported(p.id)).length
  const importedCount = list.length - pendingCount

  return (
    <View style={[styles.backdrop, { backgroundColor: palette.modalBackdrop }]}>
      <View style={[styles.card, { backgroundColor: palette.modalCardBg, borderColor: palette.border }]}>
        <View style={styles.header}>
          <TVText variant="sectionTitle" style={styles.title}>在线歌单</TVText>
          <TVText variant="caption" color={loggedIn ? palette.accentText : palette.subtext} style={styles.statusLine} numberOfLines={2}>
            {(loggedIn ? adapter.account(cookie) : adapter.label + ' 未登录') + ' · ' + status}
          </TVText>
        </View>

        {/* 平台切换行 */}
        <View style={styles.tabs}>
          {PLATFORM_ORDER.map((key, index) => {
            const active = key === platform
            const focused = zone === 'tabs' && tabIdx === index
            return (
              <Pressable
                key={key}
                onPress={() => { void activatePlatform(key) }}
                style={[
                  styles.tab,
                  active
                    ? { backgroundColor: palette.accentBg, borderColor: palette.accentBorder }
                    : { backgroundColor: palette.pillBg, borderColor: palette.border },
                  focused ? [styles.tabFocused, { backgroundColor: palette.focusBg, borderColor: palette.focusBorder }] : null,
                ]}
              >
                <Text
                  style={[
                    styles.tabText,
                    { fontSize: Math.round(tvFont(16) * ratio) },
                    { color: focused ? palette.focusText : (active ? palette.accentText : palette.text) },
                  ]}
                  numberOfLines={1}
                >
                  {ADAPTERS[key].label}
                </Text>
              </Pressable>
            )
          })}
        </View>

        <View
          style={[styles.listWrap, { maxHeight: listMaxHeight }]}
          onLayout={event => { viewportHRef.current = event.nativeEvent.layout.height }}
        >
          {pasteMode
            ? (
                <TextInput
                  autoFocus
                  multiline
                  value={pasteText}
                  onChangeText={setPasteText}
                  placeholder="把整段 Cookie 粘贴到这里"
                  placeholderTextColor={palette.dimText}
                  style={[styles.pasteInput, { color: palette.text, backgroundColor: palette.inputBg, borderColor: palette.border }]}
                  onSubmitEditing={() => { void handleSavePasted() }}
                />
              )
            : (
          <ScrollView
            ref={scrollRef}
            showsVerticalScrollIndicator={list.length > 4}
            scrollEventThrottle={16}
            onScroll={event => { scrollYRef.current = event.nativeEvent.contentOffset.y }}
            contentContainerStyle={styles.listContent}
          >
            {list.length === 0
              ? (
                  <View style={styles.emptyBox}>
                    <TVText variant="body" color={palette.subtext}>
                      {loggedIn ? '账号下暂时没有歌单' : '登录后即可导入你账号里的歌单'}
                    </TVText>
                    <TVText variant="caption" color={palette.dimText} numberOfLines={2}>
                      点下方「网页登录」，在弹出的页面里登录{adapter.label}，成功会自动回到这里
                    </TVText>
                  </View>
                )
              : list.map((item, index) => {
                  const rowFocused = zone === 'list' && rowIdx === index
                  const done = ADAPTERS[platform].isImported(item.id)
                  const loading = importingId === item.id
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => { void handleTapPlaylist(item) }}
                      style={[
                        styles.row,
                        { backgroundColor: palette.cardBg, borderColor: palette.border },
                        done ? { backgroundColor: palette.accentBg, borderColor: palette.accentBorder } : null,
                        rowFocused ? { backgroundColor: palette.focusSurfaceBg, borderColor: palette.focusSurfaceBorder } : null,
                      ]}
                    >
                      <View style={styles.rowInfo}>
                        <TVText
                          variant="cardTitle"
                          color={rowFocused ? palette.focusSurfaceText : palette.text}
                          numberOfLines={1}
                        >
                          {item.name}
                        </TVText>
                        <TVText
                          variant="caption"
                          color={rowFocused ? palette.focusSurfaceSubtext : palette.subtext}
                          numberOfLines={1}
                        >
                          {item.count ? `${item.count} 首` : `歌单 ${item.id}`}{done ? ' · 已导入，OK 同步最新' : ''}
                        </TVText>
                      </View>
                      <View
                        style={[
                          styles.pill,
                          { backgroundColor: palette.pillBg, borderColor: palette.line },
                          done ? { backgroundColor: palette.accentBg, borderColor: palette.accentBorder } : null,
                          rowFocused ? { backgroundColor: palette.focusSurfacePillBg, borderColor: palette.focusSurfacePillBorder } : null,
                        ]}
                      >
                        <Text
                          style={[
                            styles.pillText,
                            { fontSize: Math.round(tvFont(15) * ratio) },
                            { color: done ? palette.accentText : (rowFocused ? palette.focusSurfacePillText : palette.accentText) },
                          ]}
                          numberOfLines={1}
                        >
                          {loading ? '处理中…' : (done ? '同步' : '导入')}
                        </Text>
                      </View>
                    </Pressable>
                  )
                })}
          </ScrollView>
            )}
        </View>

        <View style={styles.footer}>
          {footerItems.map((item, index) => {
            const focused = zone === 'footer' && footerIdx === index
            const label = item.key === 'all'
              ? (pendingCount > 0 ? `全部导入（${pendingCount}）` : `全部同步（${importedCount}）`)
              : item.label
            return (
              <Pressable
                key={item.key}
                onPress={item.onPress}
                style={[
                  styles.footerBtn,
                  item.primary
                    ? { backgroundColor: palette.accentBg, borderColor: palette.accentBorder }
                    : { backgroundColor: palette.pillBg, borderColor: palette.border },
                  focused ? [styles.footerBtnFocused, { backgroundColor: palette.focusBg, borderColor: palette.focusBorder }] : null,
                ]}
              >
                <Text
                  style={[
                    styles.footerBtnText,
                    { fontSize: Math.round(tvFont(17) * ratio) },
                    { color: focused ? palette.focusText : (item.primary ? palette.accentText : palette.text) },
                  ]}
                  numberOfLines={1}
                >
                  {label}
                </Text>
              </Pressable>
            )
          })}
        </View>
      </View>
    </View>
  )
}

const styles: Record<string, ViewStyle | TextStyle> = {
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 830,
    elevation: 18,
  },
  card: {
    width: tvSize(880),
    maxWidth: '94%',
    maxHeight: '92%',
    borderRadius: tvSize(28),
    borderWidth: 1,
    paddingTop: tvSize(22),
    paddingBottom: tvSize(18),
    paddingHorizontal: tvSize(24),
  },
  header: {
    marginBottom: tvSize(10),
    gap: tvSize(6),
  },
  title: {
    fontSize: tvFont(28),
    lineHeight: tvFont(34),
  },
  statusLine: {
    fontSize: tvFont(15),
  },
  tabs: {
    flexDirection: 'row',
    gap: tvSize(10),
    marginBottom: tvSize(12),
    flexWrap: 'wrap',
  },
  tab: {
    minHeight: tvSize(44),
    paddingHorizontal: tvSize(18),
    paddingVertical: tvSize(8),
    borderRadius: 999,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabFocused: {
    transform: [{ scale: 1.05 }],
  },
  tabText: {
    fontWeight: '800',
  },
  listWrap: {
    minHeight: tvSize(140),
    marginBottom: tvSize(12),
  },
  pasteInput: {
    minHeight: tvSize(140),
    maxHeight: tvSize(220),
    borderRadius: tvSize(16),
    borderWidth: 2,
    paddingHorizontal: tvSize(16),
    paddingVertical: tvSize(12),
    fontSize: tvFont(15),
    textAlignVertical: 'top',
  },
  listContent: {
    gap: tvSize(10),
    paddingVertical: tvSize(4),
    paddingHorizontal: tvSize(2),
  },
  emptyBox: {
    minHeight: tvSize(140),
    alignItems: 'center',
    justifyContent: 'center',
    gap: tvSize(10),
    paddingHorizontal: tvSize(24),
  },
  row: {
    minHeight: ROW_STRIDE - tvSize(10),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: tvSize(12),
    paddingHorizontal: tvSize(18),
    paddingVertical: tvSize(10),
    borderRadius: tvSize(18),
    borderWidth: 2,
  },
  rowInfo: {
    flex: 1,
    minWidth: 0,
    gap: tvSize(3),
  },
  pill: {
    paddingHorizontal: tvSize(16),
    paddingVertical: tvSize(7),
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  pillText: {
    fontWeight: '800',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: tvSize(10),
    paddingTop: tvSize(4),
    flexWrap: 'wrap',
  },
  footerBtn: {
    minHeight: tvSize(46),
    paddingHorizontal: tvSize(20),
    paddingVertical: tvSize(10),
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  footerBtnFocused: {
    transform: [{ scale: 1.04 }],
  },
  footerBtnText: {
    fontWeight: '800',
  },
}

export default memo(TVOnlinePlaylistModal)
