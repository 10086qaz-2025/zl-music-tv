import { forwardRef, memo, type ComponentProps } from 'react'
import { Text, View, type TextStyle, type ViewStyle } from 'react-native'
import Focusable from './Focusable'
import { tvFont, tvSize, tvTokens } from '@/theme/tv'
import { useTVTheme, type TVPalette } from '@/theme/tvTheme'

interface Props extends Omit<ComponentProps<typeof Focusable>, 'children'> {
  label: string
  tone?: 'primary' | 'dark' | 'ghost' | 'danger' | 'warning'
  style?: ViewStyle | ViewStyle[]
  focusStyle?: ViewStyle | ViewStyle[]
}

const getToneStyle = (tone: Props['tone'], p: TVPalette): ViewStyle => {
  switch (tone) {
    case 'dark': return { backgroundColor: p.pillBg, borderColor: p.border }
    case 'ghost': return { backgroundColor: p.subtleBg, borderColor: p.line }
    case 'danger': return { backgroundColor: p.dangerBg, borderColor: p.dangerBorder }
    case 'warning': return { backgroundColor: p.warnBg, borderColor: p.warnBorder }
    case 'primary':
    default: return { backgroundColor: p.accentBg, borderColor: p.accentBorder }
  }
}

const getFocusToneStyle = (tone: Props['tone'], p: TVPalette): ViewStyle => {
  switch (tone) {
    case 'danger': return { backgroundColor: p.focusDangerBg, borderColor: p.focusBorder, transform: [{ scale: 1.03 }] }
    case 'warning': return { backgroundColor: p.focusWarnBg, borderColor: p.focusBorder, transform: [{ scale: 1.03 }] }
    case 'primary':
    case 'dark':
    case 'ghost':
    default: return { backgroundColor: p.focusBg, borderColor: p.focusBorder, transform: [{ scale: 1.03 }] }
  }
}

const getTextColor = (tone: Props['tone'], focused: boolean, p: TVPalette): string => {
  if (focused) {
    if (tone === 'danger') return '#FFFFFF'
    if (tone === 'warning') return p.focusWarnText
    return p.focusText
  }
  switch (tone) {
    case 'danger': return p.dangerText
    case 'warning': return p.warnText
    case 'primary': return p.accentText
    default: return p.text
  }
}

const TVButtonBase = forwardRef<any, Props>(({ label, tone = 'primary', style, focusStyle, onPress, hasTVPreferredFocus, ...rest }, ref) => {
  const palette = useTVTheme()
  return (
    <Focusable
      ref={ref}
      style={[styles.root, getToneStyle(tone, palette), style]}
      focusStyle={focusStyle ?? getFocusToneStyle(tone, palette)}
      onPress={onPress}
      hasTVPreferredFocus={hasTVPreferredFocus}
      {...rest}
    >
      {focused => (
        <View style={styles.inner}>
          <Text
            style={[
              styles.text,
              { color: getTextColor(tone, focused, palette) },
              focused ? styles.focusedText : null,
            ]}
            numberOfLines={1}
          >
            {label}
          </Text>
        </View>
      )}
    </Focusable>
  )
})

const styles: Record<string, ViewStyle | TextStyle> = {
  root: {
    // 车机（v1.9.104）：按钮放大，充分利用纵向空间。
    //
    // 【原来】minHeight 52 / paddingVertical 12 / fontSize 18。
    // 截图显示：三个播放键和下面一排功能键都很小，按钮区上方留白很多，
    // 而歌名区因为歌名歌手挤一行反而显示不全 —— 空间分配不合理。
    //
    // 【现在】歌名歌手改回两行（各占一行可完整显示），
    // 按钮区从原本的多余留白里拿到高度：minHeight 52 → 74，字号 18 → 24。
    minHeight: tvSize(74),
    paddingHorizontal: tvSize(30),
    paddingVertical: tvSize(16),
    borderRadius: tvTokens.radiusPill,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  inner: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    fontWeight: '800',
    fontSize: tvFont(24),
  },
  focusedText: {
    fontWeight: '900',
  },
}

export default memo(TVButtonBase)
