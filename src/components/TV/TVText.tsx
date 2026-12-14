import { memo, type PropsWithChildren } from 'react'
import { StyleSheet, Text, type TextProps, type TextStyle } from 'react-native'
import { tvFont, tvTokens } from '@/theme/tv'
import { useTVTheme } from '@/theme/tvTheme'
import { useTVUiScaleRatio } from '@/theme/tvUiScale'

interface Props extends TextProps {
  variant?: 'brand' | 'pageTitle' | 'sectionTitle' | 'cardTitle' | 'body' | 'caption' | 'meta'
  color?: string
}

const variants: Record<NonNullable<Props['variant']>, TextStyle> = {
  brand: {
    fontSize: tvFont(28),
    fontWeight: '900',
  },
  pageTitle: {
    fontSize: tvTokens.title,
    fontWeight: '900',
  },
  sectionTitle: {
    fontSize: tvTokens.railTitle,
    fontWeight: '800',
  },
  cardTitle: {
    fontSize: tvTokens.cardTitle,
    fontWeight: '800',
  },
  body: {
    fontSize: tvTokens.body,
  },
  caption: {
    fontSize: tvTokens.caption,
  },
  meta: {
    fontSize: tvFont(15),
  },
}

const TVText = ({ variant = 'body', color, style, children, ...props }: PropsWithChildren<Props>) => {
  const palette = useTVTheme()
  const ratio = useTVUiScaleRatio()
  const defaultColor = variant === 'caption' || variant === 'meta' ? palette.subtext : palette.text
  // 用户手动改过界面字号时才做逐条换算（自动 = 1 时零开销，保持原有渲染路径）
  let scaleStyle: TextStyle | null = null
  if (ratio !== 1) {
    const flat = StyleSheet.flatten(style) as TextStyle | undefined
    const baseSize = flat?.fontSize ?? variants[variant].fontSize ?? 16
    scaleStyle = { fontSize: Math.round(baseSize * ratio) }
    // lineHeight 不一起放大就会把字裁掉（大量标题行内都写死了 lineHeight）
    if (typeof flat?.lineHeight === 'number') scaleStyle.lineHeight = Math.round(flat.lineHeight * ratio)
  }
  return (
    <Text
      style={[
        variants[variant],
        { color: color ?? defaultColor },
        style,
        scaleStyle,
      ]}
      {...props}
    >
      {children}
    </Text>
  )
}

export default memo(TVText)
