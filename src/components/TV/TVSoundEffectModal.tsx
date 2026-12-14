import { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, Text, View, type TextStyle, type ViewStyle } from 'react-native'
import Slider from '@react-native-community/slider'
import { setTVDialogActive } from './tvFocusManager'
import { registerTVBack } from './tvBackManager'
import { isTVDialogVisible } from './TVDialog'
import { isTVPactModalVisible } from './TVPactModal'
import { showTVToast } from './TVToast'
import TVText from './TVText'
import { tvFont, tvSize } from '@/theme/tv'
import { useTVTheme } from '@/theme/tvTheme'
import { useTVUiScaleRatio } from '@/theme/tvUiScale'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import {
  getAudioEffectStatus,
  resetAudioEffect,
  setBassBoost,
  setEqualizerBand,
  setEqualizerEnabled,
  setLoudness,
  setReverbPreset,
  setVirtualizer,
  type AudioEffectStatus,
} from '@/utils/nativeModules/audioEffect'

interface Props {
  visible: boolean
  componentId: string
  onClose: () => void
}

const fmtFreq = (hz: number) => (hz >= 1000 ? `${Math.round(hz / 100) / 10}kHz` : `${Math.round(hz)}Hz`)
const mBToDb = (mB: number) => Math.round(mB / 10) / 10

const REVERB_PRESETS = [
  { value: 0, label: '关' },
  { value: 2, label: '房间' },
  { value: 5, label: '大厅' },
  { value: 6, label: '板' },
] as const

/**
 * v1.9.48 内置音效面板。
 * 基于系统 AudioEffect（绑定 ZL 自己的 ExoPlayer audio session），提供均衡器 / 低音增强 / 虚拟环绕。
 * 调整即生效并持久化；每次打开会重新下发一次已保存设置，避免重启后 ExoPlayer 换了 session 音效失效。
 */
const TVSoundEffectModal = ({ visible, componentId, onClose }: Props) => {
  const palette = useTVTheme()
  const ratio = useTVUiScaleRatio()

  const [status, setStatus] = useState<AudioEffectStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [eqEnabled, setEqEnabled] = useState(false)
  const [levels, setLevels] = useState<number[]>([])
  const [bassEnabled, setBassEnabled] = useState(false)
  const [bassStrength, setBassStrength] = useState(0)
  const [virtEnabled, setVirtEnabled] = useState(false)
  const [virtStrength, setVirtStrength] = useState(0)
  const [reverbPreset, setReverbPresetState] = useState(0)
  const [reverbEnabled, setReverbEnabled] = useState(false)
  const [loudnessEnabled, setLoudnessEnabled] = useState(false)
  const [loudnessGain, setLoudnessGain] = useState(0)

  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const savedEqEnabled = useSettingValue('audioEffect.equalizer.enabled')
  const savedLevels = useSettingValue('audioEffect.equalizer.levels')
  const savedBassEnabled = useSettingValue('audioEffect.bassBoost.enabled')
  const savedBassStrength = useSettingValue('audioEffect.bassBoost.strength')
  const savedVirtEnabled = useSettingValue('audioEffect.virtualizer.enabled')
  const savedVirtStrength = useSettingValue('audioEffect.virtualizer.strength')
  const savedReverbEnabled = useSettingValue('audioEffect.reverb.enabled')
  const savedReverbPreset = useSettingValue('audioEffect.reverb.preset')
  const savedLoudnessEnabled = useSettingValue('audioEffect.loudness.enabled')
  const savedLoudnessGain = useSettingValue('audioEffect.loudness.gain')

  // 打开时回显 + 重新下发已保存设置
  useEffect(() => {
    if (!visible) return
    setTVDialogActive(true)
    void (async() => {
      setLoading(true)
      try {
        const s = await getAudioEffectStatus()
        setStatus(s)
        const bands = s.equalizer?.bands ?? 0
        const saved = savedLevels ?? []
        const initLevels = saved.length === bands ? [...saved] : new Array(bands).fill(0)
        setLevels(initLevels)
        setEqEnabled(savedEqEnabled)
        setBassEnabled(savedBassEnabled)
        setBassStrength(savedBassStrength)
        setVirtEnabled(savedVirtEnabled)
        setVirtStrength(savedVirtStrength)
        setReverbEnabled(savedReverbEnabled)
        setReverbPresetState(savedReverbPreset)
        setLoudnessEnabled(savedLoudnessEnabled)
        setLoudnessGain(savedLoudnessGain)

        // 重新应用（session 可能在重启后已变化，effect 对象需重建）
        if (savedEqEnabled && s.equalizer && initLevels.length === bands) {
          await setEqualizerEnabled(true).catch(() => {})
          for (let i = 0; i < bands; i++) {
            await setEqualizerBand(i, initLevels[i]).catch(() => {})
          }
        }
        if (savedBassEnabled && s.bassBoost) {
          await setBassBoost(savedBassStrength, true).catch(() => {})
        }
        if (savedVirtEnabled && s.virtualizer) {
          await setVirtualizer(savedVirtStrength, true).catch(() => {})
        }
        if (s.reverb) {
          await setReverbPreset(savedReverbPreset, savedReverbEnabled).catch(() => {})
        }
        if (s.loudness) {
          await setLoudness(savedLoudnessGain, savedLoudnessEnabled).catch(() => {})
        }
      } catch {
        showTVToast('读取音效能力失败', { tone: 'warn' })
      } finally {
        setLoading(false)
      }
    })()

    const unregister = registerTVBack({
      z: 246,
      componentId,
      handler: () => {
        if (isTVDialogVisible() || isTVPactModalVisible()) return false
        onCloseRef.current()
        return true
      },
    })
    return () => {
      setTVDialogActive(false)
      unregister()
    }
  }, [componentId, visible])

  const toggleEq = async() => {
    const next = !eqEnabled
    setEqEnabled(next)
    updateSetting({ 'audioEffect.equalizer.enabled': next })
    if (next && levels.length > 0) {
      await setEqualizerEnabled(true).catch(() => {})
      for (let i = 0; i < levels.length; i++) {
        await setEqualizerBand(i, levels[i]).catch(() => {})
      }
    } else {
      await setEqualizerEnabled(false).catch(() => {})
    }
  }

  const changeBand = (band: number, mB: number) => {
    const next = [...levels]
    next[band] = mB
    setLevels(next)
    updateSetting({ 'audioEffect.equalizer.levels': next })
    void setEqualizerBand(band, mB).catch(() => {})
    if (!eqEnabled) {
      setEqEnabled(true)
      updateSetting({ 'audioEffect.equalizer.enabled': true })
      void setEqualizerEnabled(true).catch(() => {})
    }
  }

  const toggleBass = async() => {
    const next = !bassEnabled
    setBassEnabled(next)
    updateSetting({ 'audioEffect.bassBoost.enabled': next })
    await setBassBoost(bassStrength, next).catch(() => {})
  }

  const changeBass = (strength: number) => {
    setBassStrength(strength)
    updateSetting({ 'audioEffect.bassBoost.strength': strength })
    if (!bassEnabled) {
      setBassEnabled(true)
      updateSetting({ 'audioEffect.bassBoost.enabled': true })
    }
    void setBassBoost(strength, true).catch(() => {})
  }

  const toggleVirt = async() => {
    const next = !virtEnabled
    setVirtEnabled(next)
    updateSetting({ 'audioEffect.virtualizer.enabled': next })
    await setVirtualizer(virtStrength, next).catch(() => {})
  }

  const changeVirt = (strength: number) => {
    setVirtStrength(strength)
    updateSetting({ 'audioEffect.virtualizer.strength': strength })
    if (!virtEnabled) {
      setVirtEnabled(true)
      updateSetting({ 'audioEffect.virtualizer.enabled': true })
    }
    void setVirtualizer(strength, true).catch(() => {})
  }

  // 混响：点预设直接生效，选「关」则关闭
  const chooseReverb = (preset: number) => {
    const enabled = preset !== 0
    setReverbPresetState(preset)
    setReverbEnabled(enabled)
    updateSetting({ 'audioEffect.reverb.preset': preset, 'audioEffect.reverb.enabled': enabled })
    void setReverbPreset(preset, enabled).catch(() => {})
  }

  const toggleLoudness = async() => {
    const next = !loudnessEnabled
    setLoudnessEnabled(next)
    updateSetting({ 'audioEffect.loudness.enabled': next })
    await setLoudness(loudnessGain, next).catch(() => {})
  }

  const changeLoudness = (gain: number) => {
    setLoudnessGain(gain)
    updateSetting({ 'audioEffect.loudness.gain': gain })
    if (!loudnessEnabled && gain > 0) {
      setLoudnessEnabled(true)
      updateSetting({ 'audioEffect.loudness.enabled': true })
    }
    void setLoudness(gain, gain > 0).catch(() => {})
  }

  const resetAll = async() => {
    await resetAudioEffect().catch(() => {})
    setEqEnabled(false)
    setLevels(new Array(status?.equalizer?.bands ?? 0).fill(0))
    setBassEnabled(false)
    setBassStrength(0)
    setVirtEnabled(false)
    setVirtStrength(0)
    setReverbEnabled(false)
    setReverbPresetState(0)
    setLoudnessEnabled(false)
    setLoudnessGain(0)
    updateSetting({
      'audioEffect.equalizer.enabled': false,
      'audioEffect.equalizer.levels': new Array(status?.equalizer?.bands ?? 0).fill(0),
      'audioEffect.bassBoost.enabled': false,
      'audioEffect.bassBoost.strength': 0,
      'audioEffect.virtualizer.enabled': false,
      'audioEffect.virtualizer.strength': 0,
      'audioEffect.reverb.enabled': false,
      'audioEffect.reverb.preset': 0,
      'audioEffect.loudness.enabled': false,
      'audioEffect.loudness.gain': 0,
    })
    showTVToast('音效已全部重置')
  }

  if (!visible) return null

  const eq = status?.equalizer ?? null
  const eqLevelMin = eq?.levelMin ?? -1500
  const eqLevelMax = eq?.levelMax ?? 1500

  return (
    <View style={[styles.backdrop, { backgroundColor: palette.modalBackdrop }]}>
      <View style={[styles.card, { backgroundColor: palette.modalCardBg, borderColor: palette.border }]}>
        <View style={styles.header}>
          <TVText variant="sectionTitle" style={styles.title}>音效</TVText>
          <TVText variant="caption" color={palette.subtext} style={styles.statusLine} numberOfLines={2}>
            {loading ? '正在读取设备音效能力…' : '拖动滑块即时生效 · 只作用于本软件播放的音乐'}
          </TVText>
        </View>

        <ScrollView showsVerticalScrollIndicator={false} style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          {/* 均衡器 */}
          <View style={[styles.section, { backgroundColor: palette.cardBg, borderColor: palette.border }]}>
            <View style={styles.sectionHeader}>
              <TVText variant="cardTitle" color={palette.text}>均衡器</TVText>
              <Pressable
                onPress={() => { void toggleEq() }}
                style={[styles.switchPill, { backgroundColor: eqEnabled ? palette.accentBg : palette.pillBg, borderColor: eqEnabled ? palette.accentBorder : palette.border }]}
              >
                <Text style={[styles.switchText, { fontSize: Math.round(tvFont(15) * ratio), color: eqEnabled ? palette.accentText : palette.subtext }]}>
                  {eqEnabled ? '开' : '关'}
                </Text>
              </Pressable>
            </View>
            {eq ? (
              levels.map((level, band) => (
                <View key={band} style={styles.bandRow}>
                  <TVText variant="caption" color={palette.subtext} style={styles.bandLabel} numberOfLines={1}>
                    {fmtFreq(eq.centerFreqs[band] ?? 0)}
                  </TVText>
                  <Slider
                    style={styles.slider}
                    minimumValue={eqLevelMin}
                    maximumValue={eqLevelMax}
                    step={50}
                    value={level}
                    onValueChange={value => {
                      const next = [...levels]
                      next[band] = value
                      setLevels(next)
                    }}
                    onSlidingComplete={value => { changeBand(band, value) }}
                    minimumTrackTintColor={palette.accentText}
                    maximumTrackTintColor={palette.line}
                    thumbTintColor={palette.accentText}
                  />
                  <TVText variant="caption" color={eqEnabled ? palette.accentText : palette.subtext} style={styles.valueLabel} numberOfLines={1}>
                    {mBToDb(level) > 0 ? '+' : ''}{mBToDb(level)}dB
                  </TVText>
                </View>
              ))
            ) : (
              <TVText variant="caption" color={palette.subtext} style={styles.unsupported}>当前设备不支持均衡器</TVText>
            )}
          </View>

          {/* 低音增强 */}
          <View style={[styles.section, { backgroundColor: palette.cardBg, borderColor: palette.border }]}>
            <View style={styles.sectionHeader}>
              <TVText variant="cardTitle" color={palette.text}>低音增强</TVText>
              <Pressable
                onPress={() => { void toggleBass() }}
                style={[styles.switchPill, { backgroundColor: bassEnabled ? palette.accentBg : palette.pillBg, borderColor: bassEnabled ? palette.accentBorder : palette.border }]}
              >
                <Text style={[styles.switchText, { fontSize: Math.round(tvFont(15) * ratio), color: bassEnabled ? palette.accentText : palette.subtext }]}>
                  {bassEnabled ? '开' : '关'}
                </Text>
              </Pressable>
            </View>
            {status?.bassBoost ? (
              <View style={styles.bandRow}>
                <TVText variant="caption" color={palette.subtext} style={styles.bandLabel} numberOfLines={1}>强度</TVText>
                <Slider
                  style={styles.slider}
                  minimumValue={0}
                  maximumValue={1000}
                  step={10}
                  value={bassStrength}
                  onValueChange={setBassStrength}
                  onSlidingComplete={changeBass}
                  minimumTrackTintColor={palette.accentText}
                  maximumTrackTintColor={palette.line}
                  thumbTintColor={palette.accentText}
                />
                <TVText variant="caption" color={bassEnabled ? palette.accentText : palette.subtext} style={styles.valueLabel} numberOfLines={1}>
                  {Math.round(bassStrength / 10)}%
                </TVText>
              </View>
            ) : (
              <TVText variant="caption" color={palette.subtext} style={styles.unsupported}>当前设备不支持低音增强</TVText>
            )}
          </View>

          {/* 虚拟环绕 */}
          <View style={[styles.section, { backgroundColor: palette.cardBg, borderColor: palette.border }]}>
            <View style={styles.sectionHeader}>
              <TVText variant="cardTitle" color={palette.text}>虚拟环绕</TVText>
              <Pressable
                onPress={() => { void toggleVirt() }}
                style={[styles.switchPill, { backgroundColor: virtEnabled ? palette.accentBg : palette.pillBg, borderColor: virtEnabled ? palette.accentBorder : palette.border }]}
              >
                <Text style={[styles.switchText, { fontSize: Math.round(tvFont(15) * ratio), color: virtEnabled ? palette.accentText : palette.subtext }]}>
                  {virtEnabled ? '开' : '关'}
                </Text>
              </Pressable>
            </View>
            {status?.virtualizer ? (
              <View style={styles.bandRow}>
                <TVText variant="caption" color={palette.subtext} style={styles.bandLabel} numberOfLines={1}>强度</TVText>
                <Slider
                  style={styles.slider}
                  minimumValue={0}
                  maximumValue={1000}
                  step={10}
                  value={virtStrength}
                  onValueChange={setVirtStrength}
                  onSlidingComplete={changeVirt}
                  minimumTrackTintColor={palette.accentText}
                  maximumTrackTintColor={palette.line}
                  thumbTintColor={palette.accentText}
                />
                <TVText variant="caption" color={virtEnabled ? palette.accentText : palette.subtext} style={styles.valueLabel} numberOfLines={1}>
                  {Math.round(virtStrength / 10)}%
                </TVText>
              </View>
            ) : (
              <TVText variant="caption" color={palette.subtext} style={styles.unsupported}>当前设备不支持虚拟环绕</TVText>
            )}
          </View>

          {/* 混响 */}
          <View style={[styles.section, { backgroundColor: palette.cardBg, borderColor: palette.border }]}>
            <View style={styles.sectionHeader}>
              <TVText variant="cardTitle" color={palette.text}>混响</TVText>
            </View>
            {status?.reverb ? (
              <View style={styles.reverbRow}>
                {REVERB_PRESETS.map(item => (
                  <Pressable
                    key={item.value}
                    onPress={() => { chooseReverb(item.value) }}
                    style={[styles.reverbBtn, {
                      backgroundColor: reverbPreset === item.value ? palette.accentBg : palette.pillBg,
                      borderColor: reverbPreset === item.value ? palette.accentBorder : palette.border,
                    }]}
                  >
                    <Text style={[styles.reverbBtnText, { fontSize: Math.round(tvFont(16) * ratio), color: reverbPreset === item.value ? palette.accentText : palette.text }]} numberOfLines={1}>
                      {item.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : (
              <TVText variant="caption" color={palette.subtext} style={styles.unsupported}>当前设备不支持混响</TVText>
            )}
          </View>

          {/* 响度增益 */}
          <View style={[styles.section, { backgroundColor: palette.cardBg, borderColor: palette.border }]}>
            <View style={styles.sectionHeader}>
              <TVText variant="cardTitle" color={palette.text}>响度增益</TVText>
              <Pressable
                onPress={() => { void toggleLoudness() }}
                style={[styles.switchPill, { backgroundColor: loudnessEnabled ? palette.accentBg : palette.pillBg, borderColor: loudnessEnabled ? palette.accentBorder : palette.border }]}
              >
                <Text style={[styles.switchText, { fontSize: Math.round(tvFont(15) * ratio), color: loudnessEnabled ? palette.accentText : palette.subtext }]}>
                  {loudnessEnabled ? '开' : '关'}
                </Text>
              </Pressable>
            </View>
            {status?.loudness ? (
              <View style={styles.bandRow}>
                <TVText variant="caption" color={palette.subtext} style={styles.bandLabel} numberOfLines={1}>强度</TVText>
                <Slider
                  style={styles.slider}
                  minimumValue={0}
                  maximumValue={1000}
                  step={50}
                  value={loudnessGain}
                  onValueChange={setLoudnessGain}
                  onSlidingComplete={changeLoudness}
                  minimumTrackTintColor={palette.accentText}
                  maximumTrackTintColor={palette.line}
                  thumbTintColor={palette.accentText}
                />
                <TVText variant="caption" color={loudnessEnabled ? palette.accentText : palette.subtext} style={styles.valueLabel} numberOfLines={1}>
                  {mBToDb(loudnessGain) > 0 ? '+' : ''}{mBToDb(loudnessGain)}dB
                </TVText>
              </View>
            ) : (
              <TVText variant="caption" color={palette.subtext} style={styles.unsupported}>当前设备不支持响度增益</TVText>
            )}
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <Pressable
            onPress={() => { void resetAll() }}
            style={[styles.footerBtn, { backgroundColor: palette.warnBg, borderColor: palette.warnBorder }]}
          >
            <Text style={[styles.footerBtnText, { fontSize: Math.round(tvFont(17) * ratio), color: palette.warnText }]} numberOfLines={1}>
              全部重置
            </Text>
          </Pressable>
          <Pressable
            onPress={() => { onCloseRef.current() }}
            style={[styles.footerBtn, { backgroundColor: palette.pillBg, borderColor: palette.border }]}
          >
            <Text style={[styles.footerBtnText, { fontSize: Math.round(tvFont(17) * ratio), color: palette.text }]} numberOfLines={1}>
              关闭
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  )
}

const styles: Record<string, ViewStyle | TextStyle> = {
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 833,
    elevation: 20,
  },
  card: {
    width: tvSize(860),
    maxWidth: '94%',
    maxHeight: '92%',
    borderRadius: tvSize(28),
    borderWidth: 1,
    paddingTop: tvSize(22),
    paddingBottom: tvSize(16),
    paddingHorizontal: tvSize(24),
  },
  header: {
    marginBottom: tvSize(10),
    gap: tvSize(6),
  },
  title: {
    fontSize: tvFont(28),
    lineHeight: tvFont(34),
  },
  statusLine: {
    fontSize: tvFont(15),
  },
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    gap: tvSize(12),
    paddingVertical: tvSize(4),
  },
  section: {
    borderRadius: tvSize(16),
    borderWidth: 1,
    padding: tvSize(16),
    gap: tvSize(12),
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  switchPill: {
    paddingHorizontal: tvSize(18),
    paddingVertical: tvSize(8),
    borderRadius: 999,
    borderWidth: 1,
  },
  switchText: {
    fontWeight: '700',
  },
  bandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: tvSize(10),
  },
  bandLabel: {
    width: tvSize(58),
    textAlign: 'right',
  },
  slider: {
    flex: 1,
    height: tvSize(36),
  },
  valueLabel: {
    width: tvSize(56),
    textAlign: 'left',
  },
  unsupported: {
    paddingVertical: tvSize(8),
  },
  reverbRow: {
    flexDirection: 'row',
    gap: tvSize(10),
  },
  reverbBtn: {
    flex: 1,
    paddingVertical: tvSize(12),
    borderRadius: tvSize(12),
    borderWidth: 1,
    alignItems: 'center',
  },
  reverbBtnText: {
    fontWeight: '700',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: tvSize(12),
    marginTop: tvSize(12),
  },
  footerBtn: {
    flex: 1,
    paddingVertical: tvSize(14),
    borderRadius: tvSize(14),
    borderWidth: 1,
    alignItems: 'center',
  },
  footerBtnText: {
    fontWeight: '700',
  },
}

export default TVSoundEffectModal
