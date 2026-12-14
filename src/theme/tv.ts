import { Dimensions, PixelRatio } from 'react-native'

const TV_BASE_WIDTH = 1280
const TV_BASE_HEIGHT = 720
const TV_UHD_EDGE = 3000

export const getTVLayoutMetrics = (width: number, height: number, pixelRatio = PixelRatio.get()) => {
  const longEdge = Math.max(width, height)
  const shortEdge = Math.min(width, height)
  const physicalLongEdge = longEdge * pixelRatio
  const physicalShortEdge = shortEdge * pixelRatio
  const logicalScale = Math.min(width / TV_BASE_WIDTH, height / TV_BASE_HEIGHT)
  const isUhd = longEdge >= TV_UHD_EDGE || physicalLongEdge >= TV_UHD_EDGE || physicalShortEdge >= 1700
  // 小屏下限（手机横屏 / 小平板）：旧值 0.9 会把 1280x720 的版面硬塞进 400dp 高的屏幕里，
  // 结果就是「显示不全、上下被裁」。现在放宽到 0.45，让整页按比例整体缩小，
  // 手机横屏（如 K80U 约 890x420dp）算出 ≈0.58，版面正好完整落在屏内。
  // 字太小时用「设置 → 界面字号」的 100%~160% 手动放大即可（会在该比例上再乘倍率）。
  const minScale = shortEdge < 650 ? 0.45 : 1
  // 4K 等比适配：逻辑分辨率 ≤1080p 沿用旧封顶曲线（1080p 观感基准 scale=1.2）；
  // 超过 1080p 后按 1080p 基准等比放大——任何分辨率下界面比例与 1080p 完全一致（高分屏仅更清晰，由系统密度负责渲染）。
  // 不再按 isUhd 分叉上限（旧 1.4/1.32 会导致 4K 上布局与字体比例失衡、观感割裂）。
  const scale = shortEdge <= 1080
    ? Math.max(minScale, Math.min(logicalScale, 1.2))
    : Math.max(Math.min(shortEdge / 900, 3), 1.2)
  // 字号别跟着缩得太狠：小屏上保底 0.62，避免正文缩成蚂蚁（版面仍按 scale 缩，文字略大于版面比例）
  const fontScale = Math.max(shortEdge < 650 ? 0.62 : minScale, Math.min(scale * (1.16 / 1.2), 3))

  return {
    width,
    height,
    pixelRatio,
    isUhd,
    scale,
    fontScale,
  }
}

const initialWindow = Dimensions.get('window')
export const tvMetrics = getTVLayoutMetrics(initialWindow.width, initialWindow.height)
export const tvSize = (value: number) => Math.round(value * tvMetrics.scale)
export const tvFont = (value: number) => Math.round(value * tvMetrics.fontScale)

// ── 整体界面缩放（布局层） ──
// 文字缩放由 TVText 逐条动态应用（设置里改完立即生效）；但布局尺寸 tvSize / tvTokens
// 是在模块加载时按 tvMetrics.scale 计算好的常量，无法像文字一样动态逐条改。
// 因此在 App 启动、TV 组件模块尚未加载前，用 applyTVUiScale 把缩放倍率并入 tvMetrics.scale
// 并重建 tokens，让「按钮 / 卡片 / 间距 / 圆角」跟着一起放大。
// 改「界面字号」后：文字立即变化；布局需重启 App 后按新倍率完整重算（启动时自动应用）。
let uiScaleApplied = 1
export const applyTVUiScale = (ratio: number) => {
  const target = Number.isFinite(ratio) && ratio > 0 ? ratio : 1
  if (target === uiScaleApplied) return
  tvMetrics.scale = (tvMetrics.scale / uiScaleApplied) * target
  uiScaleApplied = target
  Object.assign(tvTokens, makeTVTokens())
}

export const tvColors = {
  bg: '#0a0d15',
  bgDeep: '#060810',
  bgWarm: '#111827',
  bgElevated: 'rgba(22,26,36,0.82)',
  surface: 'rgba(255,255,255,0.065)',
  surfaceHigh: 'rgba(255,255,255,0.14)',
  surfaceWarm: 'rgba(145,164,196,0.13)',
  surfaceRed: 'rgba(138,173,255,0.14)',
  glass: 'rgba(255,255,255,0.082)',
  glassHigh: 'rgba(255,255,255,0.15)',
  text: '#f7f8fb',
  subtext: '#c4c9d4',
  dimText: '#7d8493',
  primary: '#8aadff',
  primaryHigh: '#d8e6ff',
  primarySoft: 'rgba(138,173,255,0.20)',
  blue: '#6ea8ff',
  purple: '#b8a6ff',
  orange: '#f1c36d',
  green: '#77d9a8',
  danger: '#ff6b6b',
  warn: '#f1c36d',
  muted: '#646b78',
  border: 'rgba(255,255,255,0.16)',
  line: 'rgba(255,255,255,0.12)',
  overlay: 'rgba(4,6,12,0.62)',
  lyricDim: 'rgba(247,248,251,0.38)',
  lyricActive: '#ffffff',
  // Apple tvOS / Android TV Material 3 高对比焦点色板（10 英尺外一眼锁定焦点）
  focusBg: '#F7F8FB',
  focusText: '#0A0D15',
  focusSubtext: '#475569',
  focusAccent: '#1D4ED8',
  focusAccentSoft: 'rgba(29,78,216,0.12)',
  focusRing: '#FFFFFF',
  focusDangerBg: '#FF5B5B',
  focusWarnBg: '#F5C451',
} as const

type TVTokens = Record<string, number>

const makeTVTokens = (): TVTokens => ({
  radius: tvSize(22),
  radiusLg: tvSize(30),
  radiusXl: tvSize(38),
  radiusPill: 999,
  gap: tvSize(22),
  cardPad: tvSize(22),
  pagePadX: tvSize(68),
  pagePadY: tvSize(34),
  title: tvFont(44),
  subtitle: tvFont(21),
  body: tvFont(19),
  caption: tvFont(15),
  nav: tvFont(20),
  cardTitle: tvFont(22),
  heroTitle: tvFont(56),
  railTitle: tvFont(28),
  focusScale: 1.025,
})

export const tvTokens: TVTokens = makeTVTokens()
