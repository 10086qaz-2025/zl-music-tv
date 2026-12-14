import { useSettingValue } from '@/store/setting/hook'

/**
 * TV / 车机界面「整体字号缩放」。
 *
 * 说明：
 * - ''  = 自动，完全沿用 theme/tv.ts 里按屏幕分辨率算出的 fontScale（老行为，默认）
 * - 其它 = 在自动值之上再乘一个固定倍率，用于「车机摆得远、看不清」或「手机/小平板显示不全」时手动微调
 *
 * 实现只作用于文字（TVText 统一注入），不改变布局像素，避免整页重排导致控件错位；
 * 布局本身仍然由 theme/tv.ts 的 tvSize 按分辨率自适应。
 */
export type TVUiScaleId = '' | '0.8' | '0.9' | '1' | '1.1' | '1.2' | '1.3' | '1.4' | '1.5' | '1.6'

export interface TVUiScaleOption {
  id: TVUiScaleId
  label: string
  desc: string
  ratio: number
}

export const TV_UI_SCALE_OPTIONS: TVUiScaleOption[] = [
  { id: '', label: '自动（跟随屏幕）', desc: '按屏幕分辨率自动计算，推荐', ratio: 1 },
  { id: '0.8', label: '80%', desc: '最小，适合小屏手机横向摆放', ratio: 0.8 },
  { id: '0.9', label: '90%', desc: '偏小', ratio: 0.9 },
  { id: '1', label: '100%', desc: '标准（等同自动）', ratio: 1 },
  { id: '1.1', label: '110%', desc: '略大', ratio: 1.1 },
  { id: '1.2', label: '120%', desc: '偏大', ratio: 1.2 },
  { id: '1.3', label: '130%', desc: '大，车内中距离可读', ratio: 1.3 },
  { id: '1.4', label: '140%', desc: '很大', ratio: 1.4 },
  { id: '1.5', label: '150%', desc: '超大', ratio: 1.5 },
  { id: '1.6', label: '160%', desc: '最大，远距离观看', ratio: 1.6 },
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
