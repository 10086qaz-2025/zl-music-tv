/**
 * 酷我音乐歌单导入 / 同步（v1.9.43）。
 *
 * 与 wyMusic.ts 同构：
 * - 登录：复用内置 WebView（QqLoginModule.openLoginEx）采 kuwo.cn 域 cookie，
 *   拿到 kw_token 视为登录成功；
 * - 歌单列表：/api/www/user/playlist?uid=…（该接口要求 cookie 里带 kw_token，
 *   同时请求头必须带 csrf: <kw_token>，否则返回 403 或空列表）；
 * - 歌曲：走上游 lx 的 kw 音源 getListDetail（nplserver pl.svc，公开歌单，无需 cookie）。
 */
import { NativeModules } from 'react-native'
import { getData, saveData, removeData } from '@/plugins/storage'
import { createList } from './list'
import syncSourceList from './syncSourceList'
import listState from '@/store/list/state'

const KW_COOKIE_KEY = 'kw_music_cookie'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
const REFERER = 'https://www.kuwo.cn/'

export interface KwPlaylistInfo {
  id: string
  name: string
  count: number
}

export const getKwCookie = async(): Promise<string> => {
  return (await getData<string>(KW_COOKIE_KEY)) ?? ''
}

export const saveKwCookie = async(cookie: string) => {
  await saveData(KW_COOKIE_KEY, cookie.trim())
}

export const clearKwCookie = async() => {
  await removeData(KW_COOKIE_KEY)
}

/** 酷我登录态的关键字段是 kw_token，它同时充当 csrf 令牌。 */
export const isKwCookieUsable = (cookie: string): boolean => {
  return !!cookie && /kw_token=/.test(cookie)
}

const parseKwToken = (cookie: string): string => {
  const m = /kw_token=([^;]+)/.exec(cookie)
  return m ? m[1] : ''
}

const requestJson = async(url: string, cookie: string): Promise<any> => {
  const token = parseKwToken(cookie)
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Referer: REFERER,
      Cookie: cookie,
      'User-Agent': UA,
      // 酷我 www 接口强制校验 csrf，值必须等于 cookie 里的 kw_token
      ...(token ? { csrf: token } : {}),
    },
  })
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('接口返回的不是 JSON：' + text.replace(/\s+/g, ' ').slice(0, 120))
  }
}

/** 取当前登录账号 uid（歌单接口必须带 uid）。 */
export const fetchKwUid = async(cookie: string): Promise<string> => {
  try {
    const json = await requestJson('https://www.kuwo.cn/api/user/info?httpsStatus=1', cookie)
    const uid = json?.data?.userInfo?.uid ?? json?.data?.uid ?? json?.data?.userInfo?.id
    if (uid) return String(uid)
  } catch { /* 下面用 cookie 兜底 */ }
  const m = /(?:^|;\s*)(?:uid|userid|user_id)=(\d+)/.exec(cookie)
  if (m) return m[1]
  throw new Error('没有取到酷我账号 uid，请重新登录酷我')
}

/** 登录账号创建 + 收藏的歌单。 */
export const fetchKwPlaylists = async(cookie: string): Promise<KwPlaylistInfo[]> => {
  if (!isKwCookieUsable(cookie)) throw new Error('Cookie 里没有 kw_token，请重新登录酷我')
  const uid = await fetchKwUid(cookie)
  const url = `https://www.kuwo.cn/api/www/user/playlist?uid=${uid}&pn=1&rn=200&httpsStatus=1&reqId=zl`
  const json = await requestJson(url, cookie)
  const list = json?.data?.list
  if (!Array.isArray(list)) {
    if (json?.code && json.code != 200) throw new Error('接口返回错误码 ' + json.code + '，Cookie 可能已失效')
    throw new Error('没有解析到歌单，请稍后重试')
  }
  return list
    .filter((item: any) => item && item.id)
    .map((item: any) => ({
      id: String(item.id),
      name: String(item.name ?? `歌单 ${item.id}`),
      count: Number(item.total ?? item.songCount ?? item.count ?? 0),
    }))
}

export const listIdOfKwPlaylist = (id: string) => `userlist_kw_${id}`

export const isKwPlaylistImported = (id: string): boolean => {
  return listState.userList.some(l => l.id == listIdOfKwPlaylist(id))
}

/** 新建在线歌单并拉全量歌曲。 */
export const importKwPlaylist = async(playlist: KwPlaylistInfo): Promise<number> => {
  const id = listIdOfKwPlaylist(playlist.id)
  if (isKwPlaylistImported(playlist.id)) throw new Error('已经导入过了')
  await createList({
    id,
    name: playlist.name,
    source: 'kw',
    sourceListId: playlist.id,
  })
  await syncSourceList({
    id,
    name: playlist.name,
    source: 'kw',
    sourceListId: playlist.id,
    locationUpdateTime: null,
  })
  return listState.allMusicList.get(id)?.length ?? 0
}

/** 已导入歌单只重拉歌曲。 */
export const resyncKwPlaylist = async(playlist: KwPlaylistInfo): Promise<number> => {
  const id = listIdOfKwPlaylist(playlist.id)
  await syncSourceList({
    id,
    name: playlist.name,
    source: 'kw',
    sourceListId: playlist.id,
    locationUpdateTime: null,
  } as LX.List.UserListInfo)
  return listState.allMusicList.get(id)?.length ?? 0
}

interface LoginModuleType {
  openLoginEx: (url: string, cookieUrls: string[], requiredKeys: string[], tip: string, requireUin: boolean) => Promise<string>
}

/** 打开内置网页登录酷我，返回整段 cookie。 */
export const openKwLogin = async(): Promise<string> => {
  const mod = (NativeModules as any).QqLoginModule as LoginModuleType | undefined
  if (!mod?.openLoginEx) throw new Error('当前版本缺少内置登录模块')
  return await mod.openLoginEx(
    'https://www.kuwo.cn/',
    ['https://www.kuwo.cn', 'https://.kuwo.cn'],
    ['kw_token='],
    '登录酷我音乐账号，成功后会自动返回',
    false,
  )
}
