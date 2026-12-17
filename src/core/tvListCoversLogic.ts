/**
 * 车机（v1.9.94）：给封面 URL 追加 CDN 缩图参数，减少下载体积和解码内存。
 *
 * 背景：推荐页/列表页的封面在 1920x720 屏上实际只显示 120~200dp，
 * 但很多音源返回的是 500x500 甚至 1000x1000 原图，每张下载 100~300KB。
 * 一屏 8 张就是 1~2MB，解码后位图更是几十 MB——这是启动和滚动卡顿的主因。
 *
 * 各音源 CDN 支持的缩图参数不同，这里按域名分别处理：
 *   - 酷我 (kuwo.cn)：加 /300/ 路径段或用 ?param=300y300
 *   - 酷狗 (kugou.com)：URL 里已有 /480/ 之类的段，替换成 /240/
 *   - QQ音乐 (y.qq.com / qqmusic.qq.com)：?param=300y300
 *   - 网易云 (126.net)：?param=300y300
 * 不认识的域名原样返回，交给 Fresco 的 downsample 兜底。
 */
export const shrinkCoverUrl = (url: string, size = 300): string => {
  if (!url) return url
  // 已经带缩图参数的不重复加
  if (/[?&](param|size|w|width)=/i.test(url)) return url
  try {
    if (/kuwo\.cn/i.test(url)) return `${url}${url.includes('?') ? '&' : '?'}param=${size}y${size}`
    if (/kugou\.com/i.test(url)) {
      // 酷狗封面形如 https://imge.kugou.com/stdmusic/480/20200101/xxx.jpg
      return url.replace(/\/(\d{3,4})\//, '/240/')
    }
    if (/(y\.qq\.com|qqmusic\.qq\.com)/i.test(url)) return `${url}${url.includes('?') ? '&' : '?'}param=${size}y${size}`
    if (/126\.net/i.test(url)) return `${url}${url.includes('?') ? '&' : '?'}param=${size}y${size}`
    return url
  } catch {
    return url
  }
}

/**
 * 歌单封面解析纯逻辑（零 React Native 依赖，供 tvListCovers.ts 与单测共用）。
 */

export const normalizeCoverUrl = (url?: string | null): string => {
  if (typeof url !== 'string') return ''
  const trimmed = url.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('//')) return `https:${trimmed}`
  // 与 boardCoverParser.ts 及 network_security_config.xml 保持一致：保留 http:// 避免仅支持明文的封面域名 TLS 失败
  // 车机（v1.9.94）：规范化后顺便缩图，减少下载体积与解码内存
  return /^https?:\/\//i.test(trimmed) ? shrinkCoverUrl(trimmed) : ''
}

/**
 * 按优先级解析歌单展示封面：
 * 1) 收藏/记录的专属歌单封面；
 * 2) 歌单内第一首自带有效封面图的歌曲（不局限于第 0 首，防止第 0 首无图显示默认图标）。
 */
export const resolvePlaylistCover = (
  savedCover: string | null | undefined,
  musics: ReadonlyArray<{ meta?: { picUrl?: string | null }, pic?: string | null }>,
): string => {
  const explicit = normalizeCoverUrl(savedCover)
  if (explicit) return explicit
  for (const item of musics) {
    const pic = normalizeCoverUrl(item?.meta?.picUrl ?? item?.pic)
    if (pic) return pic
  }
  return ''
}
