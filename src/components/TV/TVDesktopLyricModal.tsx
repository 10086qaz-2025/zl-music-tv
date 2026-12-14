/**
 * 桌面歌词设置面板（v1.9.44，车机版）。
 *
 * 为什么单独做：桌面歌词的原生实现（LyricModule / LyricView，悬浮窗滚动歌词）
 * 在仓库里一直是完整的，但入口只挂在手机版设置页
 * （src/screens/Home/Views/Setting/...），TV/车机这套 UI 从来没暴露过它，
 * 所以车上看起来像"没有桌面歌词"。
 *
 * 车机的真实痛点：导航/倒车影像占满屏幕，音乐只能听不能看。
 * 悬浮歌词能盖在导航上，这才是车机场景下最有价值的一个开关，
 * 所以参数默认值按车机调过：字号更大、行数更少、默认单行。
 */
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
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import {
  checkDesktopLyricOverlayPermission,
  hideDesktopLyric,
  openDesktopLyricOverlayPermissionActivity,
  setDesktopLyricTextSize,
  showDesktopLyric,
} from '@/core/desktopLyric'

interface Props {
  visible: boolean
  componentId: string
  onClose: () => void
  onChanged?: () => void
}

/** 字号档位：存的是 18~40 的整数（原生侧再 /10 变成 sp） */
const SIZE_STEPS = [200, 240, 280, 320, 360] as const
const SIZE_LABELS = ['标准', '大', '特大', '超大', '巨大']
const LINE_STEPS = [1, 2, 3, 5] as const
const OPACITY_STEPS = [40, 60, 80, 100] as const
const COLOR_STEPS = [
  { label: '荧光绿', value: 'rgba(7, 197, 86, 1)' },
  { label: '纯白', value: 'rgba(255, 255, 255, 1)' },
  { label: '亮黄', value: 'rgba(255, 213, 0, 1)' },
  { label: '曼红', value: 'rgba(255, 18, 34, 1)' },
] as const

const ROW_STRIDE = tvSize(70)

const tipText = (e: any) => String(e?.message ?? e ?? '未知错误')

const closestIndex = (steps: readonly number[], value: number) => {
  let best = 0
  let diff = Number.MAX_SAFE_INTEGER
  steps.forEach((s, i) => {
    const d = Math.abs(s - value)
    if (d < diff) { diff = d; best = i }
  })
  return best
}

const TVDesktopLyricModal = ({ visible, componentId, onClose, onChanged }: Props) => {
  const palette = useTVTheme()
  const ratio = useTVUiScaleRatio()
  const { height: windowHeight } = useWindowDimensions()

  const enabled = useSettingValue('desktopLyric.enable')
  const rawSize = useSettingValue('desktopLyric.style.fontSize')
  const rawLines = useSettingValue('desktopLyric.maxLineNum')
  const rawOpacity = useSettingValue('desktopLyric.style.opacity')
  const locked = useSettingValue('desktopLyric.isLock')
  const rawColor = useSettingValue('desktopLyric.style.lyricPlayedColor')

  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [rowIdx, setRowIdx] = useState(0)
  const [, forceUpdate] = useState(0)
  const rowIdxRef = useRef(0)
  const openedAtRef = useRef(0)
  const scrollRef = useRef<ScrollView>(null)
  const scrollYRef = useRef(0)
  const viewportHRef = useRef(0)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const onChangedRef = useRef(onChanged)
  onChangedRef.current = onChanged

  const refresh = () => forceUpdate(v => v + 1)

  const sizeIdx = closestIndex(SIZE_STEPS, rawSize)
  const lineIdx = closestIndex(LINE_STEPS, rawLines)
  const opacityIdx = closestIndex(OPACITY_STEPS, rawOpacity)
  const colorIdx = Math.max(0, COLOR_STEPS.findIndex(c => c.value === rawColor))

  const listMaxHeight = Math.max(tvSize(240), Math.round(Math.min(windowHeight * 0.52, tvSize(460))))

  /** 开：先要悬浮窗权限，失败提示去授权；关：直接 hide */
  const toggleEnable = async() => {
    if (busy) return
    setBusy(true)
    try {
      if (enabled) {
        await hideDesktopLyric()
        updateSetting({ 'desktopLyric.enable': false })
        setStatus('已关闭桌面歌词')
        showTVToast('桌面歌词已关闭')
      } else {
        try {
          await checkDesktopLyricOverlayPermission()
        } catch {
          setStatus('缺少「显示在其他应用上层」权限，请先用下面的「悬浮窗权限」去开启')
          showTVToast('请先授予悬浮窗权限', { tone: 'warn' })
          setBusy(false)
          return
        }
        await showDesktopLyric()
        updateSetting({ 'desktopLyric.enable': true })
        setStatus('已开启，歌词会浮在导航/桌面之上，可长按解锁后拖动位置')
        showTVToast('桌面歌词已开启', { tone: 'success' })
      }
      onChangedRef.current?.()
    } catch (e) {
      setStatus('操作失败：' + tipText(e))
    } finally {
      setBusy(false)
      refresh()
    }
  }

  const gotoPermission = async() => {
    try {
      await openDesktopLyricOverlayPermissionActivity()
      setStatus('已打开系统设置，请允许「显示在其他应用上层」后返回再开启')
    } catch (e) {
      setStatus('无法打开授权页：' + tipText(e))
    }
  }

  /** 改字号：立即下发原生，同时存设置，下次启动沿用 */
  const applySize = async(next: number) => {
    updateSetting({ 'desktopLyric.style.fontSize': next as LX.AppSetting['desktopLyric.style.fontSize'] })
    if (!enabled) return
    try { await setDesktopLyricTextSize(next) } catch { /* 未开启时忽略 */ }
  }

  const items = [
    {
      key: 'enable',
      title: '桌面歌词',
      desc: enabled
        ? '已开启 · 悬浮在导航和桌面之上，长按可解锁拖动'
        : '开启后歌词以悬浮窗形式盖在其它应用上（车机导航时也能看）',
      value: busy ? '处理中…' : (enabled ? '已开启' : '已关闭'),
      active: enabled,
      onLeft: () => {},
      onRight: () => { void toggleEnable() },
      onPress: () => { void toggleEnable() },
    },
    {
      key: 'size',
      title: '歌词字号',
      desc: '车机上建议「特大」以上，副驾和后排也看得清',
      value: SIZE_LABELS[sizeIdx],
      active: sizeIdx >= 2,
      onLeft: () => {
        const next = Math.max(0, sizeIdx - 1)
        void applySize(SIZE_STEPS[next])
      },
      onRight: () => {
        const next = Math.min(SIZE_STEPS.length - 1, sizeIdx + 1)
        void applySize(SIZE_STEPS[next])
      },
      onPress: () => {
        const next = (sizeIdx + 1) % SIZE_STEPS.length
        void applySize(SIZE_STEPS[next])
      },
    },
    {
      key: 'lines',
      title: '同时显示行数',
      desc: '行数越多越占屏幕；导航时建议 1 行，停车看歌词用 3 行',
      value: `${LINE_STEPS[lineIdx]} 行`,
      active: LINE_STEPS[lineIdx] === 1,
      onLeft: () => {
        const next = Math.max(0, lineIdx - 1)
        updateSetting({ 'desktopLyric.maxLineNum': LINE_STEPS[next] as LX.AppSetting['desktopLyric.maxLineNum'] })
      },
      onRight: () => {
        const next = Math.min(LINE_STEPS.length - 1, lineIdx + 1)
        updateSetting({ 'desktopLyric.maxLineNum': LINE_STEPS[next] as LX.AppSetting['desktopLyric.maxLineNum'] })
      },
      onPress: () => {
        const next = (lineIdx + 1) % LINE_STEPS.length
        updateSetting({ 'desktopLyric.maxLineNum': LINE_STEPS[next] as LX.AppSetting['desktopLyric.maxLineNum'] })
      },
    },
    {
      key: 'opacity',
      title: '不透明度',
      desc: '调低可以让歌词更"淡"，减少遮挡导航路口提示',
      value: `${OPACITY_STEPS[opacityIdx]}%`,
      onLeft: () => {
        const next = Math.max(0, opacityIdx - 1)
        updateSetting({ 'desktopLyric.style.opacity': OPACITY_STEPS[next] as LX.AppSetting['desktopLyric.style.opacity'] })
      },
      onRight: () => {
        const next = Math.min(OPACITY_STEPS.length - 1, opacityIdx + 1)
        updateSetting({ 'desktopLyric.style.opacity': OPACITY_STEPS[next] as LX.AppSetting['desktopLyric.style.opacity'] })
      },
      onPress: () => {
        const next = (opacityIdx + 1) % OPACITY_STEPS.length
        updateSetting({ 'desktopLyric.style.opacity': OPACITY_STEPS[next] as LX.AppSetting['desktopLyric.style.opacity'] })
      },
    },
    {
      key: 'color',
      title: '已播放歌词颜色',
      desc: '车辆颠簸时高对比度颜色更容易扫一眼看清',
      value: COLOR_STEPS[colorIdx].label,
      onLeft: () => {
        const next = (colorIdx - 1 + COLOR_STEPS.length) % COLOR_STEPS.length
        updateSetting({ 'desktopLyric.style.lyricPlayedColor': COLOR_STEPS[next].value })
      },
      onRight: () => {
        const next = (colorIdx + 1) % COLOR_STEPS.length
        updateSetting({ 'desktopLyric.style.lyricPlayedColor': COLOR_STEPS[next].value })
      },
      onPress: () => {
        const next = (colorIdx + 1) % COLOR_STEPS.length
        updateSetting({ 'desktopLyric.style.lyricPlayedColor': COLOR_STEPS[next].value })
      },
    },
    {
      key: 'lock',
      title: '锁定位置',
      desc: locked ? '已锁定 · 歌词窗不可拖动，避免误碰跑位' : '未锁定 · 可以直接拖动歌词窗换位置',
      value: locked ? '已锁定' : '可拖动',
      active: locked,
      onLeft: () => {},
      onRight: () => { updateSetting({ 'desktopLyric.isLock': !locked }) },
      onPress: () => { updateSetting({ 'desktopLyric.isLock': !locked }) },
    },
    {
      key: 'permission',
      title: '悬浮窗权限',
      desc: 'Android 需要在系统设置里允许本应用「显示在其他应用上层」',
      value: '去设置 ›',
      onLeft: () => {},
      onRight: () => { void gotoPermission() },
      onPress: () => { void gotoPermission() },
    },
  ]

  useEffect(() => {
    if (!visible) return
    setTVDialogActive(true)
    openedAtRef.current = Date.now()
    rowIdxRef.current = 0
    setRowIdx(0)
    setStatus(enabled ? '桌面歌词已开启' : '')

    const unsub = onTVRemoteEvent(({ eventType, eventKeyAction, repeatCount }) => {
      if (!isActiveTVFocusScope(componentId) || isTVDialogVisible() || isTVPactModalVisible()) return
      if (Date.now() - openedAtRef.current < 320) return
      if (eventKeyAction !== 0) return
      const rows = items

      if (eventType === 'up') {
        if (rowIdxRef.current > 0) {
          rowIdxRef.current -= 1
          setRowIdx(rowIdxRef.current)
          scrollRowIntoView(rowIdxRef.current, rows.length)
        }
        return
      }
      if (eventType === 'down') {
        if (rowIdxRef.current < rows.length - 1) {
          rowIdxRef.current += 1
          setRowIdx(rowIdxRef.current)
          scrollRowIntoView(rowIdxRef.current, rows.length)
        }
        return
      }
      if (repeatCount > 0) return
      const row = rows[rowIdxRef.current]
      if (!row) return
      if (eventType === 'left') row.onLeft()
      else if (eventType === 'right') row.onRight()
      else if (eventType === 'select') row.onPress()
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
  }, [componentId, visible, enabled, rawSize, rawLines, rawOpacity, locked, rawColor, busy])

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

  if (!visible) return null

  return (
    <View style={[styles.backdrop, { backgroundColor: palette.modalBackdrop }]}>
      <View style={[styles.card, { backgroundColor: palette.modalCardBg, borderColor: palette.border }]}>
        <View style={styles.header}>
          <TVText variant="sectionTitle" style={styles.title}>桌面歌词</TVText>
          <TVText variant="caption" color={enabled ? palette.accentText : palette.subtext} style={styles.statusLine} numberOfLines={2}>
            {status || '上下选行 · 左右调整 · OK 切换'}
          </TVText>
        </View>

        <View
          style={[styles.listWrap, { maxHeight: listMaxHeight }]}
          onLayout={event => { viewportHRef.current = event.nativeEvent.layout.height }}
        >
          <ScrollView
            ref={scrollRef}
            showsVerticalScrollIndicator={items.length > 5}
            scrollEventThrottle={16}
            onScroll={event => { scrollYRef.current = event.nativeEvent.contentOffset.y }}
            contentContainerStyle={styles.listContent}
          >
            {items.map((item, index) => {
              const rowFocused = rowIdx === index
              return (
                <Pressable
                  key={item.key}
                  onPress={item.onPress}
                  style={[
                    styles.row,
                    { backgroundColor: palette.cardBg, borderColor: palette.border },
                    item.active ? { backgroundColor: palette.accentBg, borderColor: palette.accentBorder } : null,
                    rowFocused ? { backgroundColor: palette.focusSurfaceBg, borderColor: palette.focusSurfaceBorder } : null,
                  ]}
                >
                  <View style={styles.rowInfo}>
                    <TVText variant="cardTitle" color={rowFocused ? palette.focusSurfaceText : palette.text} numberOfLines={1}>
                      {item.title}
                    </TVText>
                    <TVText variant="caption" color={rowFocused ? palette.focusSurfaceSubtext : palette.subtext} numberOfLines={2}>
                      {item.desc}
                    </TVText>
                  </View>
                  <View
                    style={[
                      styles.pill,
                      { backgroundColor: palette.pillBg, borderColor: palette.line },
                      item.active ? { backgroundColor: palette.accentBg, borderColor: palette.accentBorder } : null,
                      rowFocused ? { backgroundColor: palette.focusSurfacePillBg, borderColor: palette.focusSurfacePillBorder } : null,
                    ]}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        { fontSize: Math.round(tvFont(15) * ratio) },
                        { color: item.active ? palette.accentText : (rowFocused ? palette.focusSurfacePillText : palette.accentText) },
                      ]}
                      numberOfLines={1}
                    >
                      {item.value}
                    </Text>
                  </View>
                </Pressable>
              )
            })}
          </ScrollView>
        </View>

        <View style={styles.footer}>
          <Pressable
            onPress={() => { onCloseRef.current() }}
            style={[styles.footerBtn, { backgroundColor: palette.pillBg, borderColor: palette.border }]}
          >
            <Text style={[styles.footerBtnText, { fontSize: Math.round(tvFont(17) * ratio), color: palette.text }]} numberOfLines={1}>
              关闭
            </Text>
          </Pressable>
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
    zIndex: 832,
    elevation: 19,
  },
  card: {
    width: tvSize(900),
    maxWidth: '94%',
    maxHeight: '92%',
    borderRadius: tvSize(28),
    borderWidth: 1,
    paddingTop: tvSize(22),
    paddingBottom: tvSize(16),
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
  listWrap: {
    minHeight: tvSize(160),
    marginBottom: tvSize(12),
  },
  listContent: {
    gap: tvSize(10),
    paddingVertical: tvSize(4),
    paddingHorizontal: tvSize(2),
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
  },
  footerBtn: {
    minHeight: tvSize(46),
    paddingHorizontal: tvSize(24),
    paddingVertical: tvSize(10),
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  footerBtnText: {
    fontWeight: '800',
  },
}

export default memo(TVDesktopLyricModal)