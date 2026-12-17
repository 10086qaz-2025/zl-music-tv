/**
 * 榜单封面本地内置（车机适配）。
 *
 * 榜单分类是固定的（酷我飙升榜、新歌榜、热歌榜、抖音热歌榜、铃声榜、热评榜……），
 * 封面图来自各音乐平台的榜单接口，但内容长期不变。
 *
 * 原实现：每次冷启动都要联网拉榜单元信息 → 才有封面 → 图片再走网络下载。
 * 车机上网络慢，这一段经常要等好几秒，首页榜单区先是空白再逐个冒出来。
 *
 * 现在：把 32 张官方榜单封面随 APK 一起打包（共 522KB），
 * 运行时按 bangid 直接命中本地资源，零网络请求、零解码等待。
 * 命中不到的（平台新增榜单）再回退到远程 cover。
 */

/** bangid -> 本地封面（键是酷我榜单 id，与 board.bangid 对应） */
const LOCAL_BOARD_COVERS: Record<string, number> = {
  '534804': require('./board_534804.jpg'),
  '80358': require('./board_80358.jpg'),
  '25': require('./board_25.jpg'),
  '26': require('./board_26.jpg'),
  '490742': require('./board_490742.jpg'),
  '239993': require('./board_239993.jpg'),
  '507684': require('./board_507684.jpg'),
  '534811': require('./board_534811.jpg'),
  '534813': require('./board_534813.jpg'),
  '532838': require('./board_532838.jpg'),
  '532225': require('./board_532225.jpg'),
  '531978': require('./board_531978.jpg'),
  '531675': require('./board_531675.jpg'),
  '530772': require('./board_530772.jpg'),
  '530767': require('./board_530767.jpg'),
  '509615': require('./board_509615.jpg'),
  '22504': require('./board_22504.jpg'),
  '87641': require('./board_87641.jpg'),
  '509091': require('./board_509091.jpg'),
  '22495': require('./board_22495.jpg'),
  '509616': require('./board_509616.jpg'),
  '509617': require('./board_509617.jpg'),
  '488639': require('./board_488639.jpg'),
  '22502': require('./board_22502.jpg'),
  '485879': require('./board_485879.jpg'),
  '31': require('./board_31.jpg'),
  '508786': require('./board_508786.jpg'),
  '34': require('./board_34.jpg'),
  '504546': require('./board_504546.jpg'),
  '531854': require('./board_531854.jpg'),
  '33': require('./board_33.jpg'),
  '506056': require('./board_506056.jpg'),
}

/**
 * 取榜单本地封面。
 * @param bangid 榜单 id
 * @returns 本地图片资源号；没有对应内置图时返回 null（调用方回退远程封面）
 */
export const getLocalBoardCoverRes = (bangid: string | number | undefined | null): number | null => {
  if (bangid == null) return null
  return LOCAL_BOARD_COVERS[String(bangid)] ?? null
}

export const hasLocalBoardCover = (bangid: string | number | undefined | null): boolean =>
  getLocalBoardCoverRes(bangid) != null
