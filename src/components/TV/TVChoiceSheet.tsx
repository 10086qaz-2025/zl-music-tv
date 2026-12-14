import { memo } from 'react'
import { Modal, Pressable, ScrollView, Text, View, type TextStyle, type ViewStyle } from 'react-native'
import { tvFont, tvSize, tvTokens } from '@/theme/tv'
import { useTVTheme } from '@/theme/tvTheme'

export interface TVChoiceAction {
  label: string
  tone?: 'primary' | 'danger'
  onPress: () => void
}

export interface TVChoiceOption {
  label: string
  value: string
  hint?: string
  /** 行尾附加操作按钮（如「播放全部 / 删除」），点击不触发行本身 onSelect */
  actions?: TVChoiceAction[]
}

interface Props {
  visible: boolean
  title: string
  options: TVChoiceOption[]
  current?: string | null
  onSelect: (value: string) => void
  onClose: () => void
}

/**
 * 车机触屏用的底部选择面板（v1.9.47）。
 * 用于「播放顺序 / 音质」这类多档位设置：短按循环切换，长按弹出本面板直接点选。
 * 纯触屏交互，不参与遥控器焦点链。
 */
const TVChoiceSheet = ({ visible, title, options, current, onSelect, onClose }: Props) => {
  const palette = useTVTheme()
  if (!visible) return null
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <Pressable style={styles.mask} onPress={onClose}>
        <Pressable
          style={[styles.sheet, { backgroundColor: palette.isLight ? '#FFFFFF' : '#15161C', borderColor: palette.border }]}
          onPress={() => { /* 吞掉点击，避免穿透关闭 */ }}
        >
          <Text style={[styles.title, { color: palette.text }]} numberOfLines={1}>{title}</Text>
          <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
            {options.map(option => {
              const active = option.value === current
              return (
                <View
                  key={option.value}
                  style={[
                    styles.option,
                    {
                      backgroundColor: active ? palette.accentBg : palette.pillBg,
                      borderColor: active ? palette.accentBorder : palette.border,
                    },
                  ]}
                >
                  <Pressable
                    onPress={() => { onSelect(option.value); onClose() }}
                    style={styles.optionBody}
                  >
                    <Text
                      style={[styles.optionText, { color: active ? palette.accentText : palette.text }]}
                      numberOfLines={1}
                    >
                      {option.label}
                    </Text>
                    {option.hint ? (
                      <Text style={[styles.optionHint, { color: active ? palette.accentText : palette.subtext }]} numberOfLines={1}>
                        {option.hint}
                      </Text>
                    ) : null}
                  </Pressable>
                  {option.actions?.map((action, index) => {
                    const tone = action.tone ?? 'primary'
                    const isPrimary = tone === 'primary'
                    const isDanger = tone === 'danger'
                    return (
                      <Pressable
                        key={`${action.label}_${index}`}
                        onPress={action.onPress}
                        style={[
                          styles.actionBtn,
                          {
                            backgroundColor: isDanger ? palette.warnBg : (isPrimary ? palette.accentBg : palette.pillBg),
                            borderColor: isDanger ? palette.warnBorder : (isPrimary ? palette.accentBorder : palette.border),
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.actionBtnText,
                            { color: isDanger ? palette.warnText : (isPrimary ? palette.accentText : palette.subtext) },
                          ]}
                          numberOfLines={1}
                        >
                          {action.label}
                        </Text>
                      </Pressable>
                    )
                  })}
                </View>
              )
            })}
          </ScrollView>
          <Pressable onPress={onClose} style={[styles.cancel, { borderColor: palette.line }]}>
            <Text style={[styles.cancelText, { color: palette.subtext }]} numberOfLines={1}>取消</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const styles: Record<string, ViewStyle | TextStyle> = {
  mask: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: tvTokens.radiusXl,
    borderTopRightRadius: tvTokens.radiusXl,
    borderWidth: 1,
    paddingHorizontal: tvSize(20),
    paddingTop: tvSize(16),
    paddingBottom: tvSize(14),
    maxHeight: '78%',
  },
  title: {
    fontSize: tvFont(19),
    fontWeight: '900',
    marginBottom: tvSize(10),
  },
  list: {
    flexGrow: 0,
  },
  option: {
    minHeight: tvSize(56),
    borderRadius: tvSize(14),
    borderWidth: 2,
    paddingHorizontal: tvSize(18),
    marginBottom: tvSize(8),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: tvSize(12),
  },
  optionText: {
    fontSize: tvFont(18),
    fontWeight: '800',
    flexShrink: 1,
  },
  optionHint: {
    fontSize: tvFont(14),
    fontWeight: '600',
  },
  optionBody: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: tvSize(12),
  },
  actionBtn: {
    paddingHorizontal: tvSize(14),
    paddingVertical: tvSize(10),
    borderRadius: tvSize(10),
    borderWidth: 1,
    flexShrink: 0,
  },
  actionBtnText: {
    fontSize: tvFont(14),
    fontWeight: '700',
  },
  cancel: {
    marginTop: tvSize(4),
    minHeight: tvSize(50),
    borderRadius: tvSize(14),
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    fontSize: tvFont(17),
    fontWeight: '700',
  },
}

export default memo(TVChoiceSheet)