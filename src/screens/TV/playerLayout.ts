/**
 * 播放页 Apple Music TV 版式（从 Player.tsx 抽出的纯数学，有单测）。
 * 设计基准 1144×644（等比缩放，offsetX/Y 居中），度量由 getTVLayoutMetrics
 * （theme/tv）在外层算好注入——本模块不依赖 react-native。
 */

export interface PlayerLayoutMetrics {
  scale: number
}

export interface PlayerLayout {
  albumColumn: { left: number, top: number, width: number }
  coverStage: { width: number, height: number }
  coverGlow: { width: number, height: number, borderRadius: number, left: number, top: number }
  coverWrap: { width: number, height: number, borderRadius: number }
  cover: { borderRadius: number }
  songIdentity: { marginTop: number, width: number }
  songTitle: { fontSize: number, lineHeight: number }
  metaRow: { marginTop: number, maxWidth: number }
  songMeta: { fontSize: number, lineHeight: number }
  sourceMeta: { fontSize: number, lineHeight: number }
  lyricColumn: { left: number, right: number, top: number, height: number }
  lyricContent: { paddingRight: number }
  lyricTextActive: { fontSize: number, lineHeight: number }
  lyricTextNear: { fontSize: number, lineHeight: number }
  lyricTextFar: { fontSize: number, lineHeight: number }
  translation: { fontSize: number }
  dockOverlay: { left: number, right: number, bottom: number }
  dockControls: {
    position: 'relative'
    right: number
    top: number
    marginTop: number
    flexDirection: 'row'
    alignItems: 'center'
    justifyContent: 'center'
    gap: number
  }
  controlSmall: number
  controlPrimary: number
  backdropBlur: number
  backdropInsetX: number
  backdropInsetY: number
  edgeInset: number
}

export const buildPlayerLayout = (screenWidth: number, screenHeight: number, metrics: PlayerLayoutMetrics): PlayerLayout => {
  const rawScale = Math.min(screenWidth / 1144, screenHeight / 644)
  // v1.9.47：原来硬保底 0.92，在 1008×465 这类小横屏车机上会把 1144×644 的版式放大到
  // 1052×592 —— 超出屏幕，offset 变负数，封面被上/左裁掉、歌名被底栏压住（用户截图现象）。
  // 下限降到 0.5，让版式真正装得进屏幕。
  const scale = Math.max(0.5, Math.min(rawScale, metrics.scale * (1.22 / 1.2)))
  // 居中偏移可能为负（超宽/超高的窄屏），一律夹到 0，保证内容从屏幕左上开始而不是被裁
  const offsetX = Math.max(0, (screenWidth - 1144 * scale) / 2)
  const offsetY = Math.max(0, (screenHeight - 644 * scale) / 2)
  const s = (value: number) => Math.round(value * scale)
  const coverSize = s(312)

  return {
    albumColumn: {
      left: offsetX + s(88),
      top: offsetY + s(102),
      width: coverSize,
    },
    coverStage: {
      width: coverSize,
      height: coverSize,
    },
    coverGlow: {
      width: coverSize + s(18),
      height: coverSize + s(18),
      borderRadius: s(13),
      left: -s(9),
      top: -s(9),
    },
    coverWrap: {
      width: coverSize,
      height: coverSize,
      borderRadius: s(8),
    },
    cover: {
      borderRadius: s(8),
    },
    songIdentity: {
      marginTop: s(14),
      width: coverSize,
    },
    songTitle: {
      fontSize: Math.max(15, s(19)),
      lineHeight: Math.max(20, s(24)),
    },
    metaRow: {
      marginTop: s(4),
      maxWidth: coverSize,
    },
    songMeta: {
      fontSize: Math.max(13, s(16)),
      lineHeight: Math.max(18, s(21)),
    },
    sourceMeta: {
      fontSize: Math.max(13, s(16)),
      lineHeight: Math.max(18, s(21)),
    },
    lyricColumn: {
      left: offsetX + s(501),
      // 右边界收紧到距屏 ≤7%：旧公式在大屏上把歌词列大幅收窄（实测右侧空白 38%，
      // 老板要求对齐模拟器的铺满观感），现在歌词列尽量贴向屏幕右缘
      right: Math.max(s(24), Math.min(screenWidth - (offsetX + s(1100)), Math.round(screenWidth * 0.07))),
      // 垂直方向与封面对齐（v1.9.24 实机反馈）：顶边=封面顶边、底边=封面底边，
      // 高亮行在区域内垂直居中（样式层本就 justifyContent:center）
      top: offsetY + s(102),
      height: coverSize,
    },
    lyricContent: {
      paddingRight: s(18),
    },
    lyricTextActive: {
      fontSize: Math.max(34, s(44)),
      lineHeight: Math.max(42, s(54)),
    },
    lyricTextNear: {
      fontSize: Math.max(22, s(30)),
      lineHeight: Math.max(29, s(38)),
    },
    lyricTextFar: {
      fontSize: Math.max(19, s(26)),
      lineHeight: Math.max(26, s(34)),
    },
    translation: {
      fontSize: Math.max(14, s(18)),
    },
    dockOverlay: {
      left: offsetX + s(48),
      right: offsetX + s(48),
      // 车机触屏版（v1.9.46）：不再用 top 硬钉在 538，改为贴底自适应高度。
      // 原来 dock 内容高度约 100dp，而 top=538 只留 107dp，控制按钮被 overflow 裁掉，
      // 用户看到的就是"播放页没控制栏"。
      bottom: 0,
    },
    dockControls: {
      // 原来 position:absolute + top:-26 会把按钮顶出容器；改成正常流式一行居中
      position: 'relative',
      right: 0,
      top: 0,
      marginTop: 0,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: Math.max(10, s(16)),
    },
    controlSmall: Math.max(34, s(42)),
    controlPrimary: Math.max(42, s(52)),
    backdropBlur: 34,
    backdropInsetX: s(160),
    backdropInsetY: s(130),
    edgeInset: Math.max(0, offsetX),
  }
}
