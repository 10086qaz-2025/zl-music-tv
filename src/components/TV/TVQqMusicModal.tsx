import { memo, useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, Text, View, useWindowDimensions, type TextStyle, type ViewStyle } from 'react-native'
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
  type QqPlaylistInfo,
} from '@/core/qqMusic'

interface Props {
  visible: boolean
  componentId: string
  onClose: () => void
  /** 登录态/导入结果变化时通知设置页刷新入口副标题 */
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

const TVQqMusicModal = ({ visible, componentId, onClose, onChanged }: Props) => {
  const palette = useTVTheme()
  const ratio = useTVUiScaleRatio()
  const { height: windowHeight } = useWindowDimensions()
  const [cookie, setCookie] = useState('')
  const [uin, setUin] = useState('')
  const [playlists, setPlaylists] = useState<QqPlaylistInfo[]>([])
  const [status, setStatus] = useState('未登录')
  const [busy, setBusy] = useState(false)
  const [importingId, setImportingId] = useState('')
  const [, forceUpdate] = useState(0)
  const [zone, setZone] = useState<'list' | 'footer'>('footer')
  const [rowIdx, setRowIdx] = useState(0)
  const [footerIdx, setFooterIdx] = useState(0)

  const zoneRef = useRef<'list' | 'footer'>('footer')
  const rowIdxRef = useRef(0)
  const footerIdxRef = useRef(0)
  const openedAtRef = useRef(0)
  const scrollRef = useRef<ScrollView>(null)
  const scrollYRef = useRef(0)
  const viewportHRef = useRef(0)
  const playlistsRef = useRef<QqPlaylistInfo[]>([])
  playlistsRef.current = playlists
  const footerRef = useRef<FooterItem[]>([])
  const onChangedRef = useRef(onChanged)
  onChangedRef.current = onChanged
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  rowIdxRef.current = rowIdx

  const refresh = () => forceUpdate(v => v + 1)

  // 列表高度按窗口高度自适应：竖屏手机不再把弹窗撑爆，车机横屏也能多显示几行
  const listMaxHeight = Math.max(tvSize(200), Math.round(Math.min(windowHeight * 0.44, tvSize(560))))

  // 已导入歌单的自动同步（顺序执行，避免车机上并发打满）
  const autoSyncImported = async(imported: QqPlaylistInfo[]) => {
    for (let i = 0; i < imported.length; i++) {
      setStatus(`正在同步「${imported[i].name}」…（${i + 1}/${imported.length}）`)
      try {
        await resyncPlaylist(imported[i])
      } catch { /* 单个失败不打断 */ }
    }
    setStatus(`已与 QQ 账号同步 ${imported.length} 个歌单`)
    refresh()
  }

  const loadPlaylists = async(cookieText: string) => {
    setBusy(true)
    setStatus('正在获取歌单…')
    try {
      const list = await fetchPlaylists(cookieText)
      setPlaylists(list)
      setUin(parseUin(cookieText))
      setStatus(list.length ? `共 ${list.length} 个歌单 · OK 导入 / 已导入的 OK 同步` : '账号下没有歌单')
      // 已导入过的，登录后顺手和 QQ 账号对齐一次（账号里增删的歌会同步过来）
      const imported = list.filter(p => isPlaylistImported(p.id))
      if (imported.length) void autoSyncImported(imported)
    } catch (e) {
      setPlaylists([])
      setStatus('获取失败：' + tipText(e))
    } finally {
      setBusy(false)
      onChangedRef.current?.()
    }
  }

  // 打开时读缓存 cookie
  useEffect(() => {
    if (!visible) return
    void (async() => {
      const saved = await getQqCookie()
      setCookie(saved)
      setUin(parseUin(saved))
      if (isCookieUsable(saved)) {
        setStatus('已登录 QQ ' + parseUin(saved))
        void loadPlaylists(saved)
      } else {
        setPlaylists([])
        setStatus('未登录，点下方「网页登录」登录 QQ 音乐')
      }
    })()
  }, [visible])

  const handleWebLogin = async() => {
    if (busy) return
    setBusy(true)
    setStatus('请在打开的页面里登录 QQ 音乐…')
    try {
      const cookieText = await openQqLogin()
      setCookie(cookieText)
      await saveQqCookie(cookieText)
      await loadPlaylists(cookieText)
      onChangedRef.current?.()
    } catch (e) {
      const msg = tipText(e)
      setStatus(msg.includes('cancel') ? '已取消登录' : '登录失败：' + msg)
      setBusy(false)
    }
  }

  const handleLogout = async() => {
    await clearQqCookie()
    setCookie('')
    setUin('')
    setPlaylists([])
    setStatus('已退出登录')
    onChangedRef.current?.()
    refresh()
  }

  // 未导入 = 导入；已导入 = 重新同步（把账号里最新的歌拉过来）
  const handleTapPlaylist = async(playlist: QqPlaylistInfo) => {
    if (busy) return
    const done = isPlaylistImported(playlist.id)
    setBusy(true)
    setImportingId(playlist.id)
    setStatus(done ? `正在同步「${playlist.name}」…` : `正在导入「${playlist.name}」…`)
    try {
      const count = done ? await resyncPlaylist(playlist) : await importPlaylist(playlist)
      setStatus(done ? `「${playlist.name}」已同步，共 ${count} 首` : `「${playlist.name}」导入完成，共 ${count} 首`)
      showTVToast(done ? `「${playlist.name}」已与账号同步（${count} 首）` : `「${playlist.name}」已导入我的列表（${count} 首）`, { tone: 'success' })
    } catch (e) {
      setStatus(`${done ? '同步' : '导入'}「${playlist.name}」失败：` + tipText(e))
    } finally {
      setImportingId('')
      setBusy(false)
      refresh()
    }
  }

  // 一键：未导入的全部导入；都导入过了就全部同步
  const handleBatch = async() => {
    const pending = playlistsRef.current.filter(p => !isPlaylistImported(p.id))
    if (!pending.length) {
      const imported = playlistsRef.current.filter(p => isPlaylistImported(p.id))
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
    for (const playlist of pending) {
      setStatus(`正在导入「${playlist.name}」…（${ok + fail + 1}/${pending.length}）`)
      try {
        await importPlaylist(playlist)
        ok++
      } catch (e) {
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

  // 底部按钮表（登录态不同，按钮数量会变）
  const footerItems: FooterItem[] = []
  footerItems.push({ key: 'login', label: cookie ? '重新登录' : '网页登录', primary: true, onPress: () => { void handleWebLogin() } })
  if (cookie && playlists.length > 0) {
    footerItems.push({ key: 'all', label: '批量处理', onPress: () => { void handleBatch() } })
  }
  if (cookie) footerItems.push({ key: 'logout', label: '退出登录', onPress: () => { void handleLogout() } })
  footerItems.push({ key: 'close', label: '关闭', onPress: () => { onCloseRef.current() } })
  footerRef.current = footerItems

  useEffect(() => {
    if (!visible) return
    setTVDialogActive(true)
    openedAtRef.current = Date.now()
    zoneRef.current = 'footer'
    footerIdxRef.current = 0
    rowIdxRef.current = 0
    setZone('footer')
    setFooterIdx(0)
    setRowIdx(0)

    const unsub = onTVRemoteEvent(({ eventType, eventKeyAction, repeatCount }) => {
      if (!isActiveTVFocusScope(componentId) || isTVDialogVisible() || isTVPactModalVisible()) return
      if (Date.now() - openedAtRef.current < 320) return
      if (eventKeyAction !== 0) return
      const list = playlistsRef.current
      const footers = footerRef.current

      if (eventType === 'up') {
        if (zoneRef.current === 'footer') {
          if (list.length > 0) {
            zoneRef.current = 'list'
            rowIdxRef.current = Math.max(0, list.length - 1)
            setZone('list')
            setRowIdx(rowIdxRef.current)
            scrollRowIntoView(rowIdxRef.current, list.length)
          }
          return
        }
        if (rowIdxRef.current > 0) {
          rowIdxRef.current -= 1
          setRowIdx(rowIdxRef.current)
          scrollRowIntoView(rowIdxRef.current, list.length)
        }
        return
      }

      if (eventType === 'down') {
        if (zoneRef.current === 'list') {
          if (rowIdxRef.current < list.length - 1) {
            rowIdxRef.current += 1
            setRowIdx(rowIdxRef.current)
            scrollRowIntoView(rowIdxRef.current, list.length)
          } else {
            zoneRef.current = 'footer'
            setZone('footer')
          }
        }
        return
      }

      if (repeatCount > 0) return

      if (eventType === 'left') {
        if (zoneRef.current === 'footer' && footerIdxRef.current > 0) {
          footerIdxRef.current -= 1
          setFooterIdx(footerIdxRef.current)
        }
        return
      }

      if (eventType === 'right') {
        if (zoneRef.current === 'footer' && footerIdxRef.current < footers.length - 1) {
          footerIdxRef.current += 1
          setFooterIdx(footerIdxRef.current)
        }
        return
      }

      if (eventType === 'select') {
        if (zoneRef.current === 'footer') {
          const item = footers[footerIdxRef.current]
          if (item) item.onPress()
          return
        }
        const playlist = list[rowIdxRef.current]
        if (playlist) void handleTapPlaylist(playlist)
      }
    })

    const unregisterBack = registerTVBack({
      z: 245,
      componentId,
      handler: () => {
        if (isTVDialogVisible() || isTVPactModalVisible()) return false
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

  const loggedIn = !!cookie && !!uin
  const pendingCount = playlists.filter(p => !isPlaylistImported(p.id)).length
  const importedCount = playlists.length - pendingCount

  return (
    <View style={[styles.backdrop, { backgroundColor: palette.modalBackdrop }]}>
      <View style={[styles.card, { backgroundColor: palette.modalCardBg, borderColor: palette.border }]}>
        <View style={styles.header}>
          <TVText variant="sectionTitle" style={styles.title}>QQ音乐歌单</TVText>
          <TVText variant="caption" color={loggedIn ? palette.accentText : palette.subtext} style={styles.statusLine} numberOfLines={2}>
            {loggedIn ? `已登录 QQ ${uin}` : '未登录'} · {status}
          </TVText>
        </View>

        <View
          style={[styles.listWrap, { maxHeight: listMaxHeight }]}
          onLayout={event => { viewportHRef.current = event.nativeEvent.layout.height }}
        >
          <ScrollView
            ref={scrollRef}
            showsVerticalScrollIndicator={playlists.length > 4}
            scrollEventThrottle={16}
            onScroll={event => { scrollYRef.current = event.nativeEvent.contentOffset.y }}
            contentContainerStyle={styles.listContent}
          >
            {playlists.length === 0
              ? (
                  <View style={styles.emptyBox}>
                    <TVText variant="body" color={palette.subtext}>
                      {loggedIn ? '账号下暂时没有歌单' : '登录后即可导入你账号里的歌单'}
                    </TVText>
                    <TVText variant="caption" color={palette.dimText} numberOfLines={2}>
                      点下方「网页登录」，在弹出的页面里登录 QQ 音乐，成功会自动回到这里
                    </TVText>
                  </View>
                )
              : playlists.map((playlist, index) => {
                  const rowFocused = zone === 'list' && rowIdx === index
                  const done = isPlaylistImported(playlist.id)
                  const loading = importingId === playlist.id
                  return (
                    <Pressable
                      key={playlist.id}
                      onPress={() => { void handleTapPlaylist(playlist) }}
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
                          {playlist.name}
                        </TVText>
                        <TVText
                          variant="caption"
                          color={rowFocused ? palette.focusSurfaceSubtext : palette.subtext}
                          numberOfLines={1}
                        >
                          {playlist.count ? `${playlist.count} 首` : `歌单 ${playlist.id}`}{done ? ' · 已导入，OK 同步最新' : ''}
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
                    {
                      color: focused
                        ? palette.focusText
                        : (item.primary ? palette.accentText : palette.text),
                    },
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
    paddingTop: tvSize(24),
    paddingBottom: tvSize(20),
    paddingHorizontal: tvSize(24),
  },
  header: {
    marginBottom: tvSize(12),
    gap: tvSize(6),
  },
  title: {
    fontSize: tvFont(28),
    lineHeight: tvFont(34),
  },
  statusLine: {
    fontSize: tvFont(15),
  },
  listWrap: {
    minHeight: tvSize(140),
    marginBottom: tvSize(14),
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

export default memo(TVQqMusicModal)
