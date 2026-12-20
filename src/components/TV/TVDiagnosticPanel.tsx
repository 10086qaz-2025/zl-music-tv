import { memo, useCallback, useEffect, useState } from 'react'
import { ScrollView, View, Pressable, AppState } from 'react-native'
import TVText from '@/components/TV/TVText'
import { tvFont, tvSize } from '@/theme/tv'
import { useTVTheme } from '@/theme/tvTheme'
import { readBootTrace, getMemoryInfo, exportBootTrace, type MemoryInfo } from '@/utils/nativeModules/utils'
import { getSwitchRecords, getSwitchSummary, getPollStats, resetPollStats, getVisibility } from '@/utils/perfProbe'
import { useIsPlay } from '@/store/player/hook'

/**
 * 车机（v1.9.114）：极简性能观察 —— 修正计数口径。
 *
 * 【v1.9.109 版本的缺陷（外部审查指出，已核实）】
 *
 * 1. 轮询计数是单一累计值，回前台重启定时器也算进去，
 *    所以「数字涨了」不能推出「后台在轮询」—— 假阳性。
 *    本版按 AppState 分桶：前台/后台/不活跃/未知，各分 4 类事件。
 *
 * 2. Tab 计时终点在父 effect，不能证明页面已显示。
 *    本版明确标注为「请求 → effect 提交」，不是上屏，也不是可交互。
 *    并区分首次 / 保活返回 / 卸载后重建三类。
 *
 * 【诚实标注局限】
 * 面板上每一组数据都写清楚它「是什么」和「不是什么」。
 */

interface Props {
  visible: boolean
  onClose: () => void
}

const DiagnosticPanel = memo(({ visible, onClose }: Props) => {
  const palette = useTVTheme()
  const isPlay = useIsPlay()
  const [trace, setTrace] = useState('')
  const [mem, setMem] = useState<MemoryInfo | null>(null)
  const [switches, setSwitches] = useState(getSwitchRecords())
  const [summary, setSummary] = useState(getSwitchSummary())
  const [polls, setPolls] = useState(getPollStats())
  const [appState, setAppState] = useState(AppState.currentState)
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportResult, setExportResult] = useState<{ ok: boolean, path: string } | null>(null)

  const refresh = useCallback(async() => {
    setLoading(true)
    try {
      const [text, info] = await Promise.all([readBootTrace(), getMemoryInfo()])
      setTrace(text || '（没有读到 boot_trace.log）')
      setMem(info)
      setSwitches(getSwitchRecords())
      setSummary(getSwitchSummary())
      setPolls(getPollStats())
      setAppState(AppState.currentState)
    } finally {
      setLoading(false)
    }
  }, [])

  const handleExport = useCallback(async() => {
    setExporting(true)
    try {
      const res = await exportBootTrace()
      if (res?.path) {
        setExportResult({ ok: true, path: res.path })
      } else {
        setExportResult({ ok: false, path: '（导出失败，可能是存储权限问题）' })
      }
    } catch (e) {
      setExportResult({ ok: false, path: String(e) })
    } finally {
      setExporting(false)
    }
  }, [])

  useEffect(() => {
    if (!visible) return
    void refresh()
  }, [visible, refresh])

  if (!visible) return null

  const bg = polls.background
  const fg = polls.active
  const bgTotal = bg.timerStart + bg.timerTick + bg.immediateRead + bg.flushRead

  return (
    <View style={styles.overlay}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.panel, { backgroundColor: palette.panelBg, borderColor: palette.border }]}>
        <View style={styles.header}>
          <TVText variant="pageTitle" style={styles.title}>性能观察</TVText>
          <View style={styles.headerActions}>
            <Pressable
              onPress={() => { void handleExport() }}
              style={[styles.btn, { borderColor: palette.accentBorder, backgroundColor: palette.accentBg }]}
            >
              <TVText variant="body" style={styles.btnText}>
                {exporting ? '导出中…' : '导出日志'}
              </TVText>
            </Pressable>
            <Pressable onPress={() => { void refresh() }} style={[styles.btn, { borderColor: palette.border }]}>
              <TVText variant="body" style={styles.btnText}>{loading ? '读取中…' : '刷新'}</TVText>
            </Pressable>
            <Pressable onPress={onClose} style={[styles.btn, { borderColor: palette.border }]}>
              <TVText variant="body" style={styles.btnText}>关闭</TVText>
            </Pressable>
          </View>
        </View>

        {exportResult ? (
          <View style={[styles.exportBox, { borderColor: palette.accentBorder, backgroundColor: palette.accentBg }]}>
            <TVText variant="body" style={styles.exportTitle}>
              {exportResult.ok ? '已导出，用文件管理器打开这个路径：' : '导出失败'}
            </TVText>
            <TVText variant="caption" style={styles.exportPath}>
              {exportResult.path}
            </TVText>
            {exportResult.ok ? (
              <TVText variant="caption" color={palette.subtext} style={styles.note}>
                文件包含完整启动时间线 + 导出时的内存/设备信息。
              </TVText>
            ) : null}
          </View>
        ) : null}

        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          {/* ── 后台轮询（分桶） ── */}
          <TVText variant="body" style={styles.sectionTitle}>一、后台轮询（分桶计数）</TVText>
          <View style={[styles.box, { borderColor: palette.border }]}>
            <TVText variant="body" color={palette.subtext} style={styles.line}>
              {`当前状态：${getVisibility() === 'active' ? '前台' : getVisibility() === 'background' ? '后台' : getVisibility()}　播放：${isPlay ? '播放中' : '已暂停'}`}
            </TVText>
            <TVText variant="body" color={bgTotal > 0 ? palette.warnText : palette.subtext} style={styles.line}>
              {`后台期间：定时器启动 ${bg.timerStart} / 刷新 ${bg.timerTick} / 立即读 ${bg.immediateRead} / 持久化 ${bg.flushRead}`}
            </TVText>
            <TVText variant="caption" color={palette.subtext} style={styles.line}>
              {`前台期间：定时器启动 ${fg.timerStart} / 刷新 ${fg.timerTick} / 立即读 ${fg.immediateRead} / 持久化 ${fg.flushRead}`}
            </TVText>
            <TVText variant="caption" color={palette.subtext} style={styles.note}>
              【怎么判断】只看「后台期间」那一行。
              切高德让音乐后台播 3-5 分钟，回来看这一行的「刷新」数字。
              不涨 = 后台确实没在轮询；涨了 = 后台仍在跑。
              {'\n'}
              【为什么以前会误判】旧版只有一个总数，回前台重启定时器也算进去，
              所以数字必然涨，根本不能说明后台行为。现在按 AppState 分桶修正了。
              {'\n'}
              【局限】只覆盖已埋点位置，不代表其他后台任务为零。
            </TVText>
            <Pressable
              onPress={() => { resetPollStats(); setPolls(getPollStats()) }}
              style={[styles.smallBtn, { borderColor: palette.border }]}
            >
              <TVText variant="caption" style={styles.smallBtnText}>清零计数（重新观察）</TVText>
            </Pressable>
          </View>

          {/* ── Tab 切换 ── */}
          <TVText variant="body" style={styles.sectionTitle}>二、Tab 切换（最近 {switches.length} 次）</TVText>
          <View style={[styles.box, { borderColor: palette.border }]}>
            <TVText variant="body" color={palette.subtext} style={styles.line}>
              {`首次进入：${summary.first.avg ?? '—'} ms（${summary.first.count} 次）`}
            </TVText>
            <TVText variant="body" color={palette.subtext} style={styles.line}>
              {`保活返回：${summary.warm.avg ?? '—'} ms（${summary.warm.count} 次）`}
            </TVText>
            <TVText variant="body" color={palette.subtext} style={styles.line}>
              {`卸载重建：${summary.remount.avg ?? '—'} ms（${summary.remount.count} 次）`}
            </TVText>
            {switches.length === 0 ? (
              <TVText variant="caption" color={palette.subtext} style={styles.note}>
                还没有记录。切几次 Tab（首页 → 音乐馆 → 我的歌单 → 首页）再回来刷新。
              </TVText>
            ) : (
              switches.map((r, i) => (
                <TVText key={`${r.at}-${i}`} variant="caption" style={styles.mono}>
                  {`${r.at}  ${r.from} → ${r.to}  ${r.commitMs}ms  ${r.kind === 'first' ? '首次' : r.kind === 'warm' ? '保活' : '重建'}`}
                </TVText>
              ))
            )}
            <TVText variant="caption" color={palette.subtext} style={styles.note}>
              【口径】从点击那一刻 → 目标页 effect 提交完成。
              {'\n'}
              【不是什么】不是「像素上屏」，也不是「可交互」。
              effect 可能先于布局完成，所以这个数字偏乐观。
              {'\n'}
              【怎么用】只用于同口径下的版本对比，不能当绝对性能指标。
            </TVText>
          </View>

          {/* ── 内存 ── */}
          <TVText variant="body" style={styles.sectionTitle}>三、内存</TVText>
          <View style={[styles.box, { borderColor: palette.border }]}>
            {mem ? (
              <>
                <TVText variant="body" color={palette.subtext} style={styles.line}>
                  {`本进程 Java 堆：${mem.javaUsedMb.toFixed(0)} / ${mem.javaMaxMb.toFixed(0)} MB`}
                </TVText>
                <TVText variant="body" color={palette.subtext} style={styles.line}>
                  {`系统可用内存：${mem.systemAvailMb.toFixed(0)} / ${mem.systemTotalMb.toFixed(0)} MB`}
                </TVText>
                <TVText variant="caption" color={palette.subtext} style={styles.note}>
                  【注意】Java 堆不含 Native 堆和图片缓存，不等于应用总占用。
                  不能把这两行相加，也不能单次采样判定泄漏。
                </TVText>
                {mem.lowMemory ? (
                  <TVText variant="body" style={[styles.line, styles.warn]}>系统内存吃紧</TVText>
                ) : null}
              </>
            ) : (
              <TVText variant="caption" color={palette.subtext} style={styles.note}>
                内存信息读取失败（Android 5.1 上可能不可用），不显示估算值。
              </TVText>
            )}
          </View>

          {/* ── 启动 ── */}
          <TVText variant="body" style={styles.sectionTitle}>四、启动时间线</TVText>
          <View style={[styles.box, { borderColor: palette.border }]}>
            <TVText variant="caption" color={palette.subtext} style={styles.note}>
              【口径】+XXXms = 距原生打点起点的毫秒数。
              外层时间是原生收到日志的时刻，[JS] 是 JS 侧时间 —— 两者有桥接排队，
              不能直接相减当纯 JS 耗时。
              {'\n'}
              【不是什么】onPreDraw 是绘制前，不等于已上屏。
              起点不含「点击图标 → 进程创建」。
              {'\n'}
              【怎么看】只看相邻两行差值，找最大的那一段。
            </TVText>
            <TVText variant="caption" style={styles.mono}>{trace}</TVText>
          </View>
        </ScrollView>
      </View>
    </View>
  )
})

const styles = {
  overlay: {
    position: 'absolute' as const,
    left: 0, top: 0, right: 0, bottom: 0,
    zIndex: 999,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  backdrop: {
    position: 'absolute' as const,
    left: 0, top: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.72)',
  },
  panel: {
    width: '92%' as const,
    maxHeight: '90%' as const,
    borderRadius: tvSize(28),
    borderWidth: 2,
    padding: tvSize(26),
  },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    marginBottom: tvSize(14),
  },
  title: { fontSize: tvFont(34), fontWeight: '900' as const },
  headerActions: { flexDirection: 'row' as const, gap: tvSize(12) },
  btn: {
    paddingHorizontal: tvSize(20),
    paddingVertical: tvSize(10),
    borderRadius: tvSize(14),
    borderWidth: 2,
  },
  btnText: { fontSize: tvFont(20), fontWeight: '800' as const },
  smallBtn: {
    marginTop: tvSize(10),
    paddingHorizontal: tvSize(16),
    paddingVertical: tvSize(8),
    borderRadius: tvSize(12),
    borderWidth: 1,
    alignSelf: 'flex-start' as const,
  },
  smallBtnText: { fontSize: tvFont(16) },
  scroll: { flexGrow: 0, maxHeight: '84%' as const },
  scrollContent: { paddingBottom: tvSize(12) },
  exportBox: {
    borderWidth: 1,
    borderRadius: tvSize(12),
    padding: tvSize(12),
    marginBottom: tvSize(10),
  },
  exportTitle: { fontSize: tvFont(18), fontWeight: '800' as const },
  exportPath: {
    fontSize: tvFont(16),
    lineHeight: tvFont(24),
    marginTop: tvSize(6),
    fontFamily: 'monospace',
  },
  sectionTitle: {
    fontSize: tvFont(22),
    fontWeight: '900' as const,
    marginTop: tvSize(14),
    marginBottom: tvSize(8),
  },
  box: {
    borderWidth: 1,
    borderRadius: tvSize(14),
    padding: tvSize(14),
    marginBottom: tvSize(8),
  },
  line: { fontSize: tvFont(19), lineHeight: tvFont(27) },
  note: {
    fontSize: tvFont(15),
    lineHeight: tvFont(22),
    marginTop: tvSize(6),
    opacity: 0.8,
  },
  warn: { color: '#FF6B6B', fontWeight: '900' as const },
  mono: {
    fontSize: tvFont(15),
    lineHeight: tvFont(22),
    fontFamily: 'monospace',
  },
}

export default DiagnosticPanel
