import { memo, useMemo, type PropsWithChildren } from 'react'
import { ImageBackground, View, type ViewStyle } from 'react-native'
import { defaultHeaders } from '@/components/common/Image'
import { tvTokens } from '@/theme/tv'
import { useTVTheme } from '@/theme/tvTheme'
import { useTVScale } from './useTVScale'
import { TVDialogHost } from './TVDialog'
import TVFadeOverlay from './TVFadeOverlay'
import { TVToastHost } from './TVToast'

interface Props {
  image?: string | null
  immersive?: boolean
  themeMode?: 'dark' | 'light'
  style?: ViewStyle | ViewStyle[]
  contentStyle?: ViewStyle | ViewStyle[]
}

const TVAppleScaffold = ({ image, immersive, themeMode, style, contentStyle, children }: PropsWithChildren<Props>) => {
  const { isUhd, s } = useTVScale()
  const palette = useTVTheme()
  const isLight = themeMode ? themeMode === 'light' : palette.isLight
  // 车机适配：去掉整屏高斯模糊。
  //
  // 这一层是每个页面共用的背景：ImageBackground 外扩 150dp 后覆盖整屏，
  // 再对 1920×720（138 万像素）做 blurRadius=48~58 的高斯模糊。
  // RN 的 blurRadius 在 Android 上是 CPU 端逐像素计算的，MT6735 单核性能只有
  // 现代手机的 1/8，这一张图就要算好几秒——首页 1.7 秒就绪、画面却要 7~8 秒才出来，
  // 就是卡在这一步。
  //
  // 改为 blurRadius=0 + 更浓的 scrim：观感上仍是「封面晕开的暗底」，
  // 但完全不产生模糊开销，切页也不再重新算。
  const ambientInset = isUhd ? s(78) : s(150)
  const blurRadius = 0
  const ambientSource = useMemo(
    () => (image ? { uri: image, headers: defaultHeaders } : null),
    [image],
  )

  return (
    <View style={[styles.root, isLight ? styles.rootLight : styles.rootDark, style]}>
      {ambientSource ? (
        <ImageBackground
          source={ambientSource}
          blurRadius={blurRadius}
          resizeMode="cover"
          style={[
            styles.ambientImage,
            { left: -ambientInset, right: -ambientInset, top: -ambientInset, bottom: -ambientInset },
            immersive ? styles.immersiveAmbientImage : null,
            isLight ? styles.lightAmbientImage : null,
          ]}
        >
          <View
            style={[
              styles.ambientScrim,
              immersive ? styles.immersiveAmbientScrim : null,
              isLight ? styles.lightAmbientScrim : null,
            ]}
          />
        </ImageBackground>
      ) : null}
      {isLight ? (
        <View style={[styles.lightBaseWash, image ? styles.lightImageBaseWash : null]} />
      ) : (
        <>
          <View style={[styles.baseWash, image ? styles.imageBaseWash : null, immersive && image ? styles.immersiveBaseWash : null]} />
          <View style={[styles.softWash, image ? styles.imageSoftWash : null]} />
          <View style={[styles.vignette, image ? styles.imageVignette : null, immersive && image ? styles.immersiveVignette : null]} />
          <TVFadeOverlay height={s(180)} peak={0.36} direction="down" />
          <TVFadeOverlay height={immersive ? s(310) : s(260)} peak={immersive ? 0.46 : 0.44} direction="up" />
        </>
      )}
      <View collapsable={false} style={[styles.content, contentStyle]}>{children}</View>
      <TVDialogHost />
      <TVToastHost />
    </View>
  )
}

const styles: Record<string, ViewStyle> = {
  root: {
    flex: 1,
    overflow: 'hidden',
  },
  rootDark: {
    backgroundColor: '#070911',
  },
  rootLight: {
    backgroundColor: '#F2F4F8',
  },
  // 浅色模式氛围色层次：保留封面柔和色调透出（约 24% 有效通透度），既具备首页沉浸感又保证黑字锐利可读
  lightAmbientImage: {
    opacity: 0.58,
  },
  lightAmbientScrim: {
    backgroundColor: 'rgba(244,246,251,0.40)',
  },
  lightBaseWash: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(242,244,248,0.92)',
  },
  lightImageBaseWash: {
    backgroundColor: 'rgba(244,246,251,0.32)',
  },
  ambientImage: {
    position: 'absolute',
    // 无模糊后：图片本身降透明度，靠下层 scrim 压暗，模拟「晕开的封面」观感
    opacity: 0.30,
  },
  immersiveAmbientImage: {
    opacity: 0.26,
  },
  ambientScrim: {
    flex: 1,
    backgroundColor: 'rgba(4,6,12,0.78)',
  },
  immersiveAmbientScrim: {
    backgroundColor: 'rgba(4,6,12,0.80)',
  },
  baseWash: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(7,9,17,0.92)',
  },
  imageBaseWash: {
    backgroundColor: 'rgba(7,9,17,0.44)',
  },
  immersiveBaseWash: {
    backgroundColor: 'rgba(7,9,17,0.32)',
  },
  softWash: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(255,255,255,0.018)',
  },
  imageSoftWash: {
    backgroundColor: 'rgba(255,255,255,0.032)',
  },
  vignette: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(1,2,6,0.42)',
  },
  imageVignette: {
    backgroundColor: 'rgba(1,2,6,0.24)',
  },
  immersiveVignette: {
    backgroundColor: 'rgba(1,2,6,0.22)',
  },
  content: {
    flex: 1,
    paddingHorizontal: tvTokens.pagePadX,
    paddingVertical: tvTokens.pagePadY,
  },
}

export default memo(TVAppleScaffold)
