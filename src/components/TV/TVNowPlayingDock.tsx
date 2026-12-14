import { memo, useCallback, useEffect, useRef, useState, type PropsWithChildren } from 'react'
import { PanResponder, View, type TextStyle, type ViewStyle } from 'react-native'
import TVText from './TVText'
import { tvColors, tvSize } from '@/theme/tv'

interface Props {
  progressPercent: number
  now: string
  total: string
  /** 歌曲总时长（秒），用于拖动 seek；传 0 表示不可拖动 */
  duration?: number
  light?: boolean
  style?: ViewStyle | ViewStyle[]
  controlsStyle?: ViewStyle | ViewStyle[]
}

const TVNowPlayingDock = ({ progressPercent, now, total, duration = 0, light = false, style, controlsStyle, children }: PropsWithChildren<Props>) => {
  const [trackWidth, setTrackWidth] = useState(0)
  // 修复「进度条点都点不了」：PanResponder 用 useRef 只创建一次，闭包会捕获首次渲染的
  // trackWidth(=0)/duration，导致 onLayout 之后点击仍因 trackWidth<=0 被静默丢弃。
  // 改为 ref 读取最新宽/时长，seek 回调本身保持稳定。
  const trackWidthRef = useRef(0)
  trackWidthRef.current = trackWidth
  const durationRef = useRef(duration)
  useEffect(() => { durationRef.current = duration }, [duration])
  const seekTo = useCallback((locationX: number) => {
    const width = trackWidthRef.current
    const totalTime = durationRef.current
    if (width <= 0 || totalTime <= 0) return
    const ratio = Math.max(0, Math.min(locationX / width, 1))
    global.app_event.setProgress(ratio * totalTime)
  }, [])
  const panResponder = useRef(PanResponder.create({
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponderCapture: () => true,
    onPanResponderGrant: evt => { seekTo(evt.nativeEvent.locationX) },
    onPanResponderMove: evt => { seekTo(evt.nativeEvent.locationX) },
    onPanResponderRelease: () => {},
    onPanResponderTerminate: () => {},
  })).current
  const clamped = Math.max(0, Math.min(progressPercent, 100))
  return (
    <View style={[styles.root, style]}>
      <View
        style={styles.seekHost}
        onLayout={event => { setTrackWidth(event.nativeEvent.layout.width) }}
        {...panResponder.panHandlers}
      >
        <TVText variant="caption" color={light ? '#374151' : undefined} style={styles.timeLabel}>{now}</TVText>
        <View style={styles.trackWrap}>
          <View style={[styles.progressTrack, light ? styles.progressTrackLight : null]}>
            <View style={[styles.progressBar, light ? styles.progressBarLight : null, { width: `${clamped}%` }]} />
          </View>
          <View style={[styles.seekDot, light ? styles.seekDotLight : null, { left: `${clamped}%` }]} />
        </View>
        <TVText variant="caption" color={light ? '#374151' : undefined} style={styles.timeLabel}>{total}</TVText>
      </View>
      <View style={[styles.controls, controlsStyle]}>{children}</View>
    </View>
  )
}

const styles: Record<string, ViewStyle | TextStyle> = {
  root: {
    position: 'relative',
    paddingTop: 0,
  },
  seekHost: {
    height: tvSize(30),
    flexDirection: 'row',
    alignItems: 'center',
    gap: tvSize(8),
  },
  trackWrap: {
    flex: 1,
    position: 'relative',
    height: tvSize(6),
    justifyContent: 'center',
  },
  progressTrack: {
    height: tvSize(6),
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.18)',
    overflow: 'hidden',
  },
  progressTrackLight: {
    backgroundColor: 'rgba(15,23,42,0.12)',
  },
  progressBar: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: tvColors.text,
  },
  progressBarLight: {
    backgroundColor: '#007AFF',
  },
  seekDot: {
    position: 'absolute',
    width: tvSize(12),
    height: tvSize(12),
    borderRadius: tvSize(6),
    marginLeft: -tvSize(6),
    top: -tvSize(3),
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.92)',
    backgroundColor: tvColors.text,
  },
  seekDotLight: {
    borderColor: 'rgba(255,255,255,0.92)',
    backgroundColor: '#007AFF',
  },
  timeLabel: {
    minWidth: tvSize(44),
    textAlign: 'center',
  },
  controls: {
    position: 'absolute',
    marginTop: tvSize(8),
    flexDirection: 'column',
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 0,
  },
}

export default memo(TVNowPlayingDock)
