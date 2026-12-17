import { memo, useRef } from 'react'
import { Pressable, View, type TextStyle, type ViewStyle } from 'react-native'
import TVText from './TVText'
import { useSettingValue } from '@/store/setting/hook'
import { pop } from '@/navigation'
import { tvColors, tvFont, tvSize } from '@/theme/tv'

interface Props {
  componentId: string
  /** 浅色主题样式（如播放页白底黑字模式） */
  light?: boolean
  /** 自定义点击行为（例如播放页全屏歌词时优先退全屏，再退页） */
  onPress?: () => void
  style?: ViewStyle | ViewStyle[]
}

/**
 * 触屏辅助返回按钮（Issue #18：平板 / 车机无遥控器返回键时使用）。
 *
 * 刻意直接使用原生 Pressable 而非 Focusable：不注册进自研 TV 焦点引擎，
 * 确保开启后不会抢占或打乱遥控器方向键焦点链路，纯触屏点击零干扰。
 */
const TVTouchBackButton = ({ componentId, light = false, onPress, style }: Props) => {
  const showBack = useSettingValue('tv.showTouchBackButton')
  const poppingRef = useRef(false)
  if (!showBack) return null

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="返回上一页"
      focusable={false}
      onPress={() => {
        if (onPress) {
          onPress()
          return
        }
        if (poppingRef.current) return
        poppingRef.current = true
        void pop(componentId).catch(() => { }).finally(() => { poppingRef.current = false })
      }}
      style={({ pressed }) => [
        styles.button,
        light ? styles.buttonLight : styles.buttonDark,
        pressed ? (light ? styles.pressedLight : styles.pressedDark) : null,
        style,
      ]}
    >
      {/* 车机（v1.9.84）：箭头改用 View 画，不再用「←」字符。 */}
      {/* 车机字体（尤其精简过的 ROM）经常缺 U+2190 字形，会渲染成方块/乱码， */}
      {/* 而且字符箭头大小不可控。这里用两根旋转的细条拼一个箭头，任何字体下都正常。 */}
      <View style={[styles.arrow, light ? styles.arrowLight : styles.arrowDark]} />
      <TVText
        variant="body"
        numberOfLines={1}
        allowFontScaling={false}
        style={[styles.label, light ? styles.labelLight : styles.labelDark]}
      >
        返回
      </TVText>
    </Pressable>
  )
}

const styles: Record<string, ViewStyle | TextStyle> = {
  // 车机（v1.9.84）：按钮整体放大，箭头用两根 2dp 斜条拼出「<」。
  // 原来 minHeight 42 / 字号 16，在 1920 宽车机上偏小且箭头依赖字体。
  // 车机（v1.9.87）：按钮加长，图标与文字同一行垂直居中
  button: {
    minHeight: tvSize(52),
    minWidth: tvSize(132),
    paddingHorizontal: tvSize(26),
    gap: tvSize(10),
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  buttonDark: {
    backgroundColor: 'rgba(18,22,34,0.72)',
    borderColor: 'rgba(255,255,255,0.22)',
  },
  buttonLight: {
    backgroundColor: 'rgba(255,255,255,0.88)',
    borderColor: 'rgba(15,23,42,0.16)',
  },
  pressedDark: {
    backgroundColor: 'rgba(255,255,255,0.20)',
  },
  pressedLight: {
    backgroundColor: 'rgba(15,23,42,0.10)',
  },
  label: {
    fontSize: tvFont(20),
    fontWeight: '800',
  },
  // 「<」箭头：上下两根短斜条，交汇在左侧
  arrow: {
    width: tvSize(10),
    height: tvSize(10),
    borderLeftWidth: tvSize(3),
    borderBottomWidth: tvSize(3),
    transform: [{ rotate: '45deg' }],
    marginRight: tvSize(2),
  },
  arrowDark: {
    borderColor: tvColors.text,
  },
  arrowLight: {
    borderColor: '#111827',
  },
  labelDark: {
    color: tvColors.text,
  },
  labelLight: {
    color: '#111827',
  },
}

export default memo(TVTouchBackButton)
