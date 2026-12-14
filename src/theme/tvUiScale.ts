import { useSettingValue } from '@/store/setting/hook'

/**
 * TV / 车机界面「整体缩放」。
 *
 * 说明：
 * - ''  = 自动，完全沿用 theme/tv.ts 里按屏幕分辨率算出的 scale / fontScale（老行为，默认）
 * - 其它 = 在自动值之上再乘一个固定倍率，用于「车机摆得远、看不清」或「手机/小平板显示不全」时手动微调
 *
 * 文字（TVText）改完立即生效；布局（按钮/卡片/间距/圆角）在 App 启动时按该倍率并入
 * tvMetrics.scale 并重建 tokens（见 theme/tv.ts 的 applyTVUiScale），因此改布局需重启 App 完整生效。
 */
export type TVUiScaleId = '' | '0.8' | '0.85' | '0.9' | '0.95' | '1' | '1.05' | '1.1' | '1.15' | '1.2' | '1.25' | '1.3' | '1.35' | '1.4' | '1.45' | '1.5' | '1.55' | '1.6' | '1.7' | '1.8' | '1.9' | '2.0'

export interface TVUiScaleOption {
  id: TVUiScaleId
  label: string
  desc: string
  ratio: number
}

export const TV_UI_SCALE_OPTIONS: TVUiScaleOption[] = [
  { id: '', label: '自动（跟随屏幕）', desc: '按屏幕分辨率自动计算，推荐', ratio: 1 },
  { id: '0.8', label: '80%', desc: '最小', ratio: 0.8 },
  { id: '0.85', label: '85%', desc: '', ratio: 0.85 },
  { id: '0.9', label: '90%', desc: '偏小', ratio: 0.9 },
  { id: '0.95', label: '95%', desc: '', ratio: 0.95 },
  { id: '1', label: '100%', desc: '标准（等同自动）', ratio: 1 },
  { id: '1.05', label: '105%', desc: '', ratio: 1.05 },
  { id: '1.1', label: '110%', desc: '略大', ratio: 1.1 },
  { id: '1.15', label: '115%', desc: '', ratio: 1.15 },
  { id: '1.2', label: '120%', desc: '偏大', ratio: 1.2 },
  { id: '1.25', label: '125%', desc: '', ratio: 1.25 },
  { id: '1.3', label: '130%', desc: '大，车内中距离可读', ratio: 1.3 },
  { id: '1.35', label: '135%', desc: '', ratio: 1.35 },
  { id: '1.4', label: '140%', desc: '很大', ratio: 1.4 },
  { id: '1.45', label: '145%', desc: '', ratio: 1.45 },
  { id: '1.5', label: '150%', desc: '超大', ratio: 1.5 },
  { id: '1.55', label: '155%', desc: '', ratio: 1.55 },
  { id: '1.6', label: '160%', desc: '远距离观看', ratio: 1.6 },
  { id: '1.7', label: '170%', desc: '', ratio: 1.7 },
  { id: '1.8', label: '180%', desc: '', ratio: 1.8 },
  { id: '1.9', label: '190%', desc: '', ratio: 1.9 },
  { id: '2.0', label: '200%', desc: '最大', ratio: 2.0 },
]

export const getTVUiScaleRatio = (id?: string | null): number => {
  const matched = TV_UI_SCALE_OPTIONS.find(option => option.id === (id ?? ''))
  return matched ? matched.ratio : 1
}

export const getTVUiScaleLabel = (id?: string | null): string => {
  const matched = TV_UI_SCALE_OPTIONS.find(option => option.id === (id ?? ''))
  return matched ? matched.label : '自动（跟随屏幕）'
}

export const useTVUiScaleRatio = (): number => getTVUiScaleRatio(useSettingValue('tv.uiScale'))
