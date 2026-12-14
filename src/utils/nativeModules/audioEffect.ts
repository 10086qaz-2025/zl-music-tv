import { NativeModules } from 'react-native'

const { AudioEffectModule } = NativeModules

export interface AudioEffectEqualizerStatus {
  bands: number
  levelMin: number
  levelMax: number
  enabled: boolean
  centerFreqs: number[]
}

export interface AudioEffectStatus {
  sessionId: number
  equalizer: AudioEffectEqualizerStatus | null
  bassBoost: { enabled: boolean; strength: number } | null
  virtualizer: { enabled: boolean; strength: number } | null
  reverb: { enabled: boolean; preset: number } | null
  loudness: { enabled: boolean; gain: number } | null
}

/** 拉取设备能力与当前音效状态（音效页打开时回显） */
export const getAudioEffectStatus = (): Promise<AudioEffectStatus> =>
  AudioEffectModule.getStatus()

/** 低音增强，strength 0~1000 */
export const setBassBoost = (strength: number, enabled: boolean): Promise<boolean> =>
  AudioEffectModule.setBassBoost(strength, enabled)

/** 虚拟环绕，strength 0~1000 */
export const setVirtualizer = (strength: number, enabled: boolean): Promise<boolean> =>
  AudioEffectModule.setVirtualizer(strength, enabled)

/** 混响预设：0=关、2=房间、5=大厅、6=板 */
export const setReverbPreset = (preset: number, enabled: boolean): Promise<boolean> =>
  AudioEffectModule.setReverbPreset(preset, enabled)

/** 响度增益，targetGain 单位毫分贝（mB），0~1000 */
export const setLoudness = (targetGain: number, enabled: boolean): Promise<boolean> =>
  AudioEffectModule.setLoudness(targetGain, enabled)

/** 设置单个均衡器频段增益，level 单位毫分贝（mB） */
export const setEqualizerBand = (band: number, level: number): Promise<boolean> =>
  AudioEffectModule.setEqualizerBand(band, level)

/** 均衡器总开关 */
export const setEqualizerEnabled = (enabled: boolean): Promise<boolean> =>
  AudioEffectModule.setEqualizerEnabled(enabled)

/** 一键关闭并释放所有音效 */
export const resetAudioEffect = (): Promise<boolean> =>
  AudioEffectModule.resetAll()
