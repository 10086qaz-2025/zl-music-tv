import { memo, useCallback, useEffect, useMemo, useRef, useState, type PropsWithChildren, type ReactNode } from 'react'
import { AppState, ImageBackground, PanResponder, View, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native'
import Image, { defaultHeaders } from '@/components/common/Image'
import TVText from './TVText'
import TVEqualizerBars from './TVEqualizerBars'
import { useProgress } from '@/store/player/hook'
import { useTVScale } from './useTVScale'
import { tvFont, tvSize, tvTokens } from '@/theme/tv'
import { useTVTheme } from '@/theme/tvTheme'
import { formatPlayTime } from '@/utils/common'
import { useSettingValue } from '@/store/setting/hook'
import { getImageDominantColor } from '@/utils/nativeModules/utils'

interface Props {
  kicker?: string
  title: string
  subtitle?: string
  image?: string | null
  /** 正在播放态：展示微动音波与底部实时进度细线 */
  isPlaying?: boolean
  progressPercent?: number
  /** 独立叶子订阅播放进度（v1.9.34）：避免把 useProgress 放进 TVHome 根节点导致全页每秒重渲染 */
  liveProgress?: boolean
  /** 当宿主处于保活隐藏态时暂停订阅进度，彻底零空转 */
  liveProgressActive?: boolean
  /** 歌名/歌手与操作区之间的当前歌词行（车机版首页用，v1.9.47） */
  lyricNode?: ReactNode
  /** 车机（v1.9.117）：所在页面当前是否可见（隐藏页暂停取色） */
  active?: boolean
  style?: ViewStyle | ViewStyle[]
}

/**
 * 车机（v1.9.116）：应用是否在前台。
 *
 * 只用于「看不见的取色工作就别做」这类门控，不参与播放逻辑。
 * 初值用 AppState.currentState 判断，避免后台启动时误判为前台。
 */
const useAppActive = () => {
  const [active, setActive] = useState(() => AppState.currentState === 'active')
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      setActive(state === 'active')
    })
    return () => { sub.remove() }
  }, [])
  return active
}

const TVHeroSeekBar = memo(({ active, trackBg, fillBg }: { active: boolean, trackBg: string, fillBg: string }) => {
  const progress = useProgress(active)
  const percent = Math.max(0, Math.min(progress.progress * 100, 100))
  const durationRef = useRef(progress.maxPlayTime)
  useEffect(() => { durationRef.current = progress.maxPlayTime }, [progress.maxPlayTime])
  const [trackWidth, setTrackWidth] = useState(0)
  // 修复「点都点不了」：PanResponder useRef 只建一次，闭包捕获首次 trackWidth(=0)，
  // onLayout 之后点击仍被 trackWidth<=0 静默丢弃。改用 ref 读取最新宽。
  const trackWidthRef = useRef(0)
  trackWidthRef.current = trackWidth
  const seekTo = useCallback((locationX: number) => {
    const width = trackWidthRef.current
    if (width <= 0 || durationRef.current <= 0) return
    const ratio = Math.max(0, Math.min(locationX / width, 1))
    global.app_event.setProgress(ratio * durationRef.current)
  }, [])
  const panResponder = useRef(PanResponder.create({
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponderCapture: () => true,
    onPanResponderGrant: evt => { seekTo(evt.nativeEvent.locationX) },
    onPanResponderMove: evt => { seekTo(evt.nativeEvent.locationX) },
    onPanResponderRelease: () => {},
    onPanResponderTerminate: () => {},
  })).current
  const palette = useTVTheme()
  return (
    <View
      style={styles.seekHost}
      onLayout={event => { setTrackWidth(event.nativeEvent.layout.width) }}
      {...panResponder.panHandlers}
    >
      <View style={styles.seekBarRow}>
        <View style={styles.seekTrackWrap}>
          <View style={[styles.seekTrack, { backgroundColor: trackBg }]}>
            <View style={[styles.seekFill, { width: `${percent}%`, backgroundColor: fillBg }]} />
          </View>
          <View style={[styles.seekDot, { left: `${percent}%`, backgroundColor: fillBg }]} />
        </View>
        <TVText variant="caption" color={palette.subtext} style={styles.seekDuration} numberOfLines={1}>{formatPlayTime(progress.maxPlayTime)}</TVText>
      </View>
    </View>
  )
})

const TVHeroShelf = ({ kicker, title, subtitle, image, isPlaying = false, progressPercent, liveProgress = false, liveProgressActive = true, active = true, lyricNode, style, children }: PropsWithChildren<Props>) => {
  const palette = useTVTheme()
  const { isUhd } = useTVScale()
  const showStaticProgress = !liveProgress && typeof progressPercent === 'number' && Number.isFinite(progressPercent)
  const showProgressChrome = liveProgress || showStaticProgress
  const clampedProgress = showStaticProgress ? Math.max(0, Math.min(progressPercent, 100)) : 0
  // 车机（v1.9.84）：低配模式下不再用专辑封面当背景。
  //
  // 原因：每换一首歌都要重新下载 + 解码一张大图做背景，
  // 老车机上就是「切歌卡一下」的主要来源之一。低配模式改为纯色卡片，
  // 车机（v1.9.87）：背景改为「纯色 + 单色光晕」，不再用专辑封面。
  //
  // 用户反馈：浅色模式用专辑封面当背景很丑（花哨图片把文字压得看不清），
  // 且每换一首歌都要重新下载+解码一张大图，是切歌卡顿的来源之一。
  //
  // 新方案：纯色打底 + 一个从封面主色派生的柔和光晕块（无图片、无模糊），
  // 既保留「跟随歌曲变色」的沉浸感，又完全不产生图片解码开销。
  // 光晕颜色取自 palette.accent（已按深浅主题分别定义），保证与整体 UI 一致。
  // 车机（v1.9.94）：背景色跟随封面主色（对齐 QQ 音乐做法）。
  //
  // 原生侧 getImageDominantColor 把封面降到 16x16 采样取平均色，
  // 只解出 256 个像素，几十 KB 内存、几毫秒，取完立即 recycle。
  // 拿到 RGB 后用极低透明度（0.16~0.22）铺在卡片上，
  // 既有「跟随歌曲变色」的沉浸感，又不影响文字可读性。
  // 取色失败（网络/格式问题）时回退到原来的主题色。
  const [dominantRgb, setDominantRgb] = useState<[number, number, number] | null>(null)
  // 车机（v1.9.116）：只有应用在前台时才取色。
  //
  // 【为什么】这个组件挂在首页，image 直接来自 musicInfo.pic，
  // 后台自动切歌时 image 会变 → 触发取色。
  // 但用户此刻在高德前台，这块辉光根本看不见，等于白跑一次网络请求。
  //
  // 而 getImageDominantColor 的原生实现是「每次新建线程 + 发两次 HTTP」
  // （先读尺寸、再读内容），不像 getDominantColor 那样有线程池和缓存。
  // 后台连续切歌就会连续新建线程。
  //
  // 所以这里加前台门控：后台不取色，回前台时如果 image 变了再补一次。
  const appActive = useAppActive()
  // 车机（v1.9.117）：记录上一次真正开始取色的封面 URL。
  // 116 只按 appActive 门控，结果「切回前台」或「切回首页 Tab」
  // 都会因为 appActive/active 变化而重新取一次同一张封面 —— 白跑两次 HTTP。
  // 用这个 ref 对比 image，同一张封面不重复取。
  const lastFetchedImageRef = useRef<string | null>(null)
  const shouldFetch = appActive && active
  useEffect(() => {
    if (!image) {
      setDominantRgb(null)
      lastFetchedImageRef.current = null
      return
    }
    // 车机（v1.9.117）：appActive 只挡「应用在后台」；active 挡「首页 Tab 被隐藏
    // 但仍保活挂载」——display:none 时组件仍会收到 musicInfo.pic 变化。
    if (!shouldFetch) return
    if (lastFetchedImageRef.current === image) return
    let cancelled = false
    void getImageDominantColor(image).then(rgb => {
      if (cancelled) return
      lastFetchedImageRef.current = image
      setDominantRgb(rgb)
    })
    return () => { cancelled = true }
  }, [image, shouldFetch])

  const glowColor = useMemo(() => {
    if (dominantRgb) {
      const [r, g, b] = dominantRgb
      return `rgba(${r},${g},${b},${palette.isLight ? 0.16 : 0.22})`
    }
    return palette.isLight ? 'rgba(0,122,255,0.10)' : 'rgba(96,165,250,0.13)'
  }, [dominantRgb, palette.isLight])
  const trackBg = palette.isLight ? 'rgba(15,23,42,0.08)' : 'rgba(255,255,255,0.10)'
  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: palette.glass,
          borderColor: palette.isLight ? 'rgba(255,255,255,0.82)' : palette.border,
        },
        style,
      ]}
    >
      {/* 纯色光晕：代替原来的专辑封面背景，零图片解码开销 */}
      <View pointerEvents="none" style={[styles.ambientGlow, { backgroundColor: glowColor }]} />
      <View style={styles.copy}>
        {kicker ? (
          <View style={styles.kickerRow}>
            {showProgressChrome ? (
              <TVEqualizerBars playing={isPlaying} color={palette.accent} height={tvSize(13)} />
            ) : null}
            <TVText variant="caption" color={palette.accentText} style={styles.kicker}>{kicker}</TVText>
          </View>
        ) : null}
        {/* 车机（v1.9.104）：歌名和歌手改成上下两行。
            【为什么改回两行】v1.9.91 把两者并排，想省纵向空间给按钮，
            但两者在 copy 区（约 862px）里抢宽度：歌名 flexGrow 1.6、歌手 1，
            长歌名时歌手被压成「李…」（截图确认），反而更难看。
            现在歌名独占一行可完整显示，歌手另起一行也不会被截断。
            纵向空间从按钮区回收（按钮区原本留白过多）。 */}
        <View style={styles.titleRow}>
          <TVText variant="pageTitle" style={styles.title} numberOfLines={1} ellipsizeMode="tail">{title}</TVText>
          {subtitle ? <TVText variant="body" color={palette.subtext} style={styles.subtitleInline} numberOfLines={1} ellipsizeMode="tail">{subtitle}</TVText> : null}
        </View>
        <View style={styles.actions}>{children}</View>
      </View>
      {/* v1.9.48：首页当前歌词挪到歌名区与专辑封面之间的空白带，不再压在歌名下方 */}
      {lyricNode ? <View style={styles.lyricStage}>{lyricNode}</View> : null}
      <View style={[styles.coverWrap, { backgroundColor: palette.coverSurface, borderColor: palette.isLight ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.16)' }]}>
        {image ? <Image url={image} resizeMode="cover" style={styles.cover as ImageStyle} /> : <TVText variant="pageTitle" color={palette.accentText} style={styles.placeholder}>♪</TVText>}
      </View>
      {liveProgress ? (
        <TVHeroSeekBar active={liveProgressActive} trackBg={trackBg} fillBg={palette.accent} />
      ) : showStaticProgress ? (
        <View
          pointerEvents="none"
          style={[
            styles.progressTrack,
            { backgroundColor: trackBg },
          ]}
        >
          <View
            style={[
              styles.progressFill,
              { width: `${clampedProgress}%`, backgroundColor: palette.accent },
            ]}
          />
        </View>
      ) : null}
    </View>
  )
}

const styles: Record<string, ViewStyle | TextStyle | ImageStyle> = {
  root: {
    minHeight: tvSize(300),
    borderRadius: tvTokens.radiusXl,
    padding: tvSize(32),
    // 车机（v1.9.81）：底部额外留出进度条的高度。
    // 进度条是 absolute 定位在 bottom:10、高 30，占用底部 10~40 的区域；
    // 原来内容会一直排到 padding 边缘，和进度条叠在一起（截图里进度条压在按钮上）。
    // 留 58 后内容止步于此，进度条独占底部一条带。
    paddingBottom: tvSize(58),
    flexDirection: 'row',
    overflow: 'hidden',
    borderWidth: 1,
    position: 'relative',
  },
  // 车机（v1.9.87）：纯色光晕层，代替原来的专辑封面背景
  ambientGlow: {
    position: 'absolute',
    left: -tvSize(60),
    top: -tvSize(60),
    width: '72%',
    height: '150%',
    borderRadius: tvSize(400),
  },
  copy: {
    // 车机（v1.9.104）：歌名区从 1.2 加宽到 1.75。
    //
    // 【原因】歌名和歌手改回上下两行后，需要更多横向空间才能完整显示。
    // 而右侧歌词区（lyricStage flex:1）实际只显示一行当前歌词，
    // 截图里那片区域大量留白，把宽度让给歌名区更合理。
    flex: 1.75,
    justifyContent: 'center',
    paddingRight: tvSize(24),
  },
  kickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: tvSize(8),
  },
  kicker: {
    fontWeight: '900',
    letterSpacing: 1.2,
  },
  // 车机（v1.9.104）：歌名独占一行，歌手另起一行。
  //
  // 【为什么改回纵向】v1.9.91 把歌名和歌手并排（歌名 flexGrow 1.6、歌手 1），
  // 想省一行纵向空间给按钮。但两者在 copy 区里抢宽度，长歌名时
  // 歌手被压成「李…」（截图确认），反而更难看。
  // 现在歌名独占一行可完整显示，歌手另起一行也不会被截断。
  titleRow: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: tvSize(2),
    marginTop: tvSize(6),
  },
  title: {
    // 独占一行，不再和歌手抢宽度
    alignSelf: 'stretch',
    fontSize: tvTokens.heroTitle,
    lineHeight: tvFont(62),
  },
  subtitleInline: {
    // 歌手名另起一行，独占宽度
    alignSelf: 'stretch',
    lineHeight: tvFont(28),
  },
  subtitle: {
    marginTop: tvSize(12),
    lineHeight: tvFont(29),
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: tvSize(14),
    marginTop: tvSize(28),
  },
  // 车机（v1.9.81）：歌词区居中 + 占满剩余空间。
  //
  // 之前 flex:1 + paddingHorizontal:24 但没有 alignItems，歌词整体靠左，
  // 在 1920 宽屏上左侧贴着歌名区、右侧大片空白，看着"不居中"。
  // 加上 alignItems:'center' 后歌词在可用区域内水平居中。
  lyricStage: {
    flex: 1,
    minWidth: tvSize(320),
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: tvSize(24),
  },
  coverWrap: {
    width: tvSize(276),
    height: tvSize(276),
    borderRadius: tvSize(36),
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  cover: {
    width: '100%',
    height: '100%',
  },
  placeholder: {
    fontSize: tvFont(110),
  },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
  },
  progressFill: {
    height: '100%',
    borderTopRightRadius: 999,
    borderBottomRightRadius: 999,
  },
  // 车机（v1.9.80）：进度条回到绝对定位，但内缩到卡片内边距以内。
  //
  // 关键：root 是 flexDirection:'row'，进度条如果作为普通子元素，
  // 会变成 row 里的第 4 个兄弟（copy / lyricStage / coverWrap / seekBar），
  // 没有宽度直接被挤成 0——这就是上一版「进度条没了」的原因。
  //
  // 所以必须绝对定位。但原来用 bottom:0 会贴着边框被 overflow:hidden 裁掉，
  // 现在左右下都内缩，落在内容区底部，不碰边框。
  seekHost: {
    position: 'absolute',
    left: tvSize(32),
    right: tvSize(32),
    bottom: tvSize(10),
    height: tvSize(30),
    justifyContent: 'center',
  },
  seekBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: tvSize(10),
  },
  seekTrackWrap: {
    flex: 1,
    position: 'relative',
    height: tvSize(8),
    justifyContent: 'center',
  },
  seekTrack: {
    height: tvSize(8),
    borderRadius: 999,
  },
  seekFill: {
    height: '100%',
    borderTopRightRadius: 999,
    borderBottomRightRadius: 999,
  },
  seekDot: {
    position: 'absolute',
    width: tvSize(18),
    height: tvSize(18),
    borderRadius: tvSize(9),
    marginLeft: -tvSize(9),
    top: -tvSize(5),
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.92)',
  },
  seekDuration: {
    minWidth: tvSize(52),
    textAlign: 'right',
  },
}

export default memo(TVHeroShelf)
