import { memo } from 'react'
import { View, type TextStyle, type ViewStyle } from 'react-native'
import TVText from './TVText'
import { useLrcPlay, useLrcSet } from '@/plugins/lyric'
import { tvFont } from '@/theme/tv'
import { useTVTheme } from '@/theme/tvTheme'

interface Props {
  /** 首页是否处于前台：不在前台时取消订阅，避免白跑 */
  active?: boolean
  hasTrack: boolean
  style?: ViewStyle | ViewStyle[]
}

/**
 * 首页 Hero 卡片中间的「当前歌词」区（v1.9.47，v1.9.48 起多行）。
 * 显示当前行（高亮）+ 前后各一行（弱化），无歌词或当前无文本时整块隐藏。
 * 独立叶子组件订阅播放进度，避免把 useLrcPlay 放进 TVHome 根节点导致整页每秒重渲染。
 */
const TVHeroLyricLine = ({ active = true, hasTrack, style }: Props) => {
  const palette = useTVTheme()
  const lines = useLrcSet()
  const current = useLrcPlay(active && hasTrack)
  if (!hasTrack) return null

  const lineIndex = current.line
  const rows: Array<{ text: string; isCurrent: boolean; key: number }> = []
  for (let i = lineIndex - 1; i <= lineIndex + 1; i++) {
    if (i < 0 || i >= lines.length) continue
    const text = (lines[i].text ?? '').trim()
    if (!text) continue
    rows.push({ text, isCurrent: i === lineIndex, key: i })
  }
  if (rows.length === 0) return null

  const currentColor = palette.isLight ? 'rgba(17,24,39,0.84)' : 'rgba(247,248,251,0.90)'
  const nearColor = palette.isLight ? 'rgba(17,24,39,0.38)' : 'rgba(247,248,251,0.34)'

  return (
    <View style={[styles.root, style]}>
      {rows.map(item => (
        <TVText
          key={item.key}
          variant="body"
          color={item.isCurrent ? currentColor : nearColor}
          style={item.isCurrent ? styles.current : styles.near}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {item.text}
        </TVText>
      ))}
    </View>
  )
}

const styles: Record<string, ViewStyle | TextStyle> = {
  root: {
    width: '100%',
    gap: 6,
  },
  current: {
    fontSize: tvFont(22),
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  near: {
    fontSize: tvFont(16),
    fontWeight: '500',
    letterSpacing: 0.3,
  },
}

export default memo(TVHeroLyricLine)
