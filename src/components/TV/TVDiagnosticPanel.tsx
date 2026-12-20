import { memo, useCallback, useEffect, useState } from 'react'
import { ScrollView, View, Pressable, AppState } from 'react-native'
import TVText from '@/components/TV/TVText'
import { tvFont, tvSize } from '@/theme/tv'
import { useTVTheme } from '@/theme/tvTheme'
import { readBootTrace, getMemoryInfo, exportBootTrace, type MemoryInfo } from '@/utils/nativeModules/utils'
import { getSwitchRecords, getPollStats, resetPollStats } from '@/utils/perfProbe'
import { useIsPlay } from '@/store/player/hook'

/**
 * 车机（v1.9.109）：极简性能观察页。
 *
 * 【设计原则】
 *   1. 零常驻开销 —— 无定时器、无每帧采样、不写磁盘
 *   2. 只在打开时读一次，手动点「刷新」才重读
 *   3. 数据只在内存，不联网、不记录账号/Cookie
 *   4. 诊断失败不影响播放（所有原生调用都有 try/catch 兜底）
 *
 * 【三组数据】
 *   一、启动：直接读原生 BootTrace 的 boot_trace.log（20+ 个原生打点，零额外开销）
 *   二、切 Tab：perfProbe 记录最近 12 次切换耗时（区分首次/再次）
 *   三、后台：前后台状态、播放状态、进度轮询启动次数与 tick 次数
 *
 * 【怎么判断】
 *   启动：看相邻两行的时间差，差值大的那段就是瓶颈
 *   切 Tab：首次进入 vs 再次进入，前者慢说明页面构建重，后者慢说明渲染重
 *   后台：后台待几分钟后回来看「轮询启动」是否还是 0。若在涨，说明后台仍在轮询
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
  const [polls, setPolls] = useState(getPollStats())
  const [appState, setAppState] = useState(AppState.currentState)
  const [loading, setLoading] = useState(false)
  // 车机（v1.9.110）：导出日志到文件
  const [exporting, setExporting] = useState(false)
  const [exportResult, setExportResult] = useState<{ ok: boolean, path: string } | null>(null)

  const refresh = useCallback(async() => {
    setLoading(true)
    try {
      const [text, info] = await Promise.all([readBootTrace(), getMemoryInfo()])
      setTrace(text || '（没有读到 boot_trace.log）')
      setMem(info)
      setSwitches(getSwitchRecords())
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

  const firstSwitches = switches.filter(r => r.firstTime)
  const againSwitches = switches.filter(r => !r.firstTime)
  const avg = (list: typeof switches) => {
    if (!list.length) return null
    return Math.round(list.reduce((s, r) => s + r.ms, 0) / list.length)
  }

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
                文件里包含：完整启动时间线 + 导出时的内存/设备信息。
                把它拷到电脑上发给我即可，不需要截图。
              </TVText>
            ) : null}
          </View>
        ) : null}

        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          {/* ── 三、后台状态 ── */}
          <TVText variant="body" style={styles.sectionTitle}>三、当前状态</TVText>
          <View style={[styles.box, { borderColor: palette.border }]}>
            <TVText variant="body" color={palette.subtext} style={styles.line}>
              {`App 状态：${appState === 'active' ? '前台' : '后台'}　播放：${isPlay ? '播放中' : '已暂停'}`}
            </TVText>
            <TVText variant="body" color={palette.subtext} style={styles.line}>
              {`进度轮询：启动 ${polls.starts} 次 / 刷新 ${polls.ticks} 次`}
            </TVText>
            <TVText variant="caption" color={palette.subtext} style={styles.note}>
              验证方法：切到高德让音乐后台播放 3-5 分钟，回来看「启动/刷新」数字有没有涨。
              不涨 = 后台确实没轮询（v1.9.99 修复生效）；在涨 = 后台仍在跑，需要继续查。
            </TVText>
            {mem ? (
              <>
                <TVText variant="body" color={palette.subtext} style={styles.line}>
                  {`本进程 Java 堆：${mem.javaUsedMb.toFixed(0)} / ${mem.javaMaxMb.toFixed(0)} MB`}
                </TVText>
                <TVText variant="body" color={palette.subtext} style={styles.line}>
                  {`系统可用内存：${mem.systemAvailMb.toFixed(0)} / ${mem.systemTotalMb.toFixed(0)} MB`}
                </TVText>
                <TVText variant="caption" color={palette.subtext} style={styles.note}>
                  注意：Java 堆不含 Native 堆和图片缓存，不等于总占用。
                  只适合同一场景下前后对比，不能看一次就下结论。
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
            <Pressable
              onPress={() => { resetPollStats(); setPolls(getPollStats()) }}
              style={[styles.smallBtn, { borderColor: palette.border }]}
            >
              <TVText variant="caption" style={styles.smallBtnText}>清零轮询计数（便于重新观察）</TVText>
            </Pressable>
          </View>

          {/* ── 二、切 Tab ── */}
          <TVText variant="body" style={styles.sectionTitle}>二、Tab 切换（最近 {switches.length} 次）</TVText>
          <View style={[styles.box, { borderColor: palette.border }]}>
            <TVText variant="body" color={palette.subtext} style={styles.line}>
              {`首次进入平均：${avg(firstSwitches) ?? '—'} ms（${firstSwitches.length} 次）`}
            </TVText>
            <TVText variant="body" color={palette.subtext} style={styles.line}>
              {`再次返回平均：${avg(againSwitches) ?? '—'} ms（${againSwitches.length} 次）`}
            </TVText>
            {switches.length === 0 ? (
              <TVText variant="caption" color={palette.subtext} style={styles.note}>
                还没有记录。切几次 Tab（首页 → 音乐馆 → 我的歌单 → 首页）再回来刷新。
              </TVText>
            ) : (
              switches.map((r, i) => (
                <TVText key={`${r.at}-${i}`} variant="caption" style={styles.mono}>
                  {`${r.at}  ${r.from} → ${r.to}  ${r.ms}ms${r.firstTime ? '（首次）' : ''}`}
                </TVText>
              ))
            )}
            <TVText variant="caption" color={palette.subtext} style={styles.note}>
              计时口径：点击那一刻 → 目标页 commit 完成。
              不等于完整帧率，也不等于所有内容（封面/列表）都已绘制完。
              只用于同一套口径下的版本对比。
            </TVText>
          </View>

          {/* ── 一、启动 ── */}
          <TVText variant="body" style={styles.sectionTitle}>一、启动时间线</TVText>
          <View style={[styles.box, { borderColor: palette.border }]}>
            <TVText variant="caption" color={palette.subtext} style={styles.note}>
              +XXXms = 距进程创建的毫秒数。看相邻两行的差值。
              注意：起点是进程创建，不含「点击图标 → 进程创建」这段时间；
              终点是 splash 遮罩移除，接近但不完全等于「可操作」。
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
  exportTitle: {
    fontSize: tvFont(18),
    fontWeight: '800' as const,
  },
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
