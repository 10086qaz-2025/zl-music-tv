/**
 * 网易云音乐歌单导入 / 同步（v1.9.42）。
 *
 * 与 qqMusic.ts 同构，只是把平台换成网易云：
 * - 登录：复用内置 WebView（QqLoginModule.openLoginEx），采集 music.163.com 域 cookie，
 *   拿到 MUSIC_U 即视为登录成功；
 * - 歌单列表：/api/user/playlist?uid=…；
 * - 歌曲：直接走上游 lx 的 wy 音源 getListDetailAll（它支持任意 playlist id 全量拉取），
 *   所以这一层不需要自己解析歌曲结构。
 *
 * 注意：网易云接口对 Referer / Cookie 敏感，请求必须带 music.163.com 的 Referer，
 * 否则会返回 code 400 或空列表。
 */
import { NativeModules } from 'react-native'
import { getData, saveData, removeData } from '@/plugins/storage'
import { createList } from './list'
import syncSourceList from './syncSourceList'
import listState from '@/store/list/state'
import { debugLog } from '@/utils/nativeModules/utils'
import { httpFetch } from '@/utils/request'
import { weapi } from '@/utils/musicSdk/wy/utils/crypto'

const WY_COOKIE_KEY = 'wy_music_cookie'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
const REFERER = 'https://music.163.com/'

export interface WyPlaylistInfo {
  id: string
  name: string
  count: number
}

export const getWyCookie = async(): Promise<string> => {
  return (await getData<string>(WY_COOKIE_KEY)) ?? ''
}

export const saveWyCookie = async(cookie: string) => {
  await saveData(WY_COOKIE_KEY, cookie.trim())
}

export const clearWyCookie = async() => {
  await removeData(WY_COOKIE_KEY)
}

/** 网易云登录态最关键的是 MUSIC_U；有它就能调用户接口。 */
export const isWyCookieUsable = (cookie: string): boolean => {
  return !!cookie && /MUSIC_U=/.test(cookie)
}

const requestJson = async(url: string, cookie: string): Promise<any> => {
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Referer: REFERER,
      Cookie: cookie,
      'User-Agent': UA,
    },
  })
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('接口返回的不是 JSON：' + text.replace(/\s+/g, ' ').slice(0, 120))
  }
}

const parseWyCsrf = (cookie: string): string => {
  const m = cookie.match(/(?:^|;\s*)__csrf=([^;]+)/)
  return m ? m[1] : ''
}

/**
 * 网易云 weapi 加密 POST。
 * 老 /api/* 接口 2026 年起大面积下线（拿 uid / 歌单都返回空），
 * 用户态接口必须走 weapi，请求带上完整 Cookie。
 */
const weapiRequest = async(url: string, data: object, cookie: string): Promise<any> => {
  const requestObj = httpFetch(url, {
    method: 'post',
    headers: {
      'User-Agent': UA,
      Origin: 'https://music.163.com',
      Referer: REFERER,
      Cookie: cookie,
    },
    form: weapi(data),
  })
  const { body } = await requestObj.promise
  return body
}

/** 取当前登录账号的 uid（歌单接口必须带 uid）。 */
export const fetchWyUid = async(cookie: string): Promise<string> => {
  const json = await weapiRequest('https://music.163.com/weapi/w/nuser/account/get', {}, cookie)
  const uid = json?.account?.id ?? json?.profile?.userId
  if (!uid) {
    debugLog(`[网易云] weapi/w/nuser/account/get 没取到 uid，响应: ${JSON.stringify(json).slice(0, 300)}`)
    throw new Error('Cookie 可能已失效：没有取到账号 id，请重新登录网易云')
  }
  return String(uid)
}

/** 登录账号创建 + 收藏的歌单。 */
export const fetchWyPlaylists = async(cookie: string): Promise<WyPlaylistInfo[]> => {
  if (!isWyCookieUsable(cookie)) throw new Error('Cookie 里没有 MUSIC_U，请重新登录网易云')
  const uid = await fetchWyUid(cookie)
  const json = await weapiRequest('https://music.163.com/weapi/user/playlist', {
    uid: Number(uid),
    offset: 0,
    limit: 1000,
    csrf_token: parseWyCsrf(cookie),
  }, cookie)
  const list = json?.playlist
  if (!Array.isArray(list)) {
    debugLog(`[网易云] weapi/user/playlist 返回异常: ${JSON.stringify(json).slice(0, 300)}`)
    if (json?.code && json.code != 200 && json.code != 0) {
      throw new Error('接口返回错误码 ' + json.code + '，Cookie 可能已失效')
    }
    throw new Error('没有解析到歌单，请稍后重试')
  }
  if (!list.length) {
    debugLog(`[网易云] weapi/user/playlist 返回空列表，响应: ${JSON.stringify(json).slice(0, 300)}`)
  }
  return list
    .filter((item: any) => item && (item.id || item.creator?.userId))
    .map((item: any) => ({
      id: String(item.id),
      name: String(item.name ?? `歌单 ${item.id}`),
      count: Number(item.trackCount ?? 0),
    }))
}

export const listIdOfWyPlaylist = (id: string) => `userlist_wy_${id}`

export const isWyPlaylistImported = (id: string): boolean => {
  return listState.userList.some(l => l.id == listIdOfWyPlaylist(id))
}

/** 新建在线歌单并拉全量歌曲。 */
export const importWyPlaylist = async(playlist: WyPlaylistInfo): Promise<number> => {
  const id = listIdOfWyPlaylist(playlist.id)
  if (isWyPlaylistImported(playlist.id)) throw new Error('已经导入过了')
  await createList({
    id,
    name: playlist.name,
    source: 'wy',
    sourceListId: playlist.id,
  })
  await syncSourceList({
    id,
    name: playlist.name,
    source: 'wy',
    sourceListId: playlist.id,
    locationUpdateTime: null,
  })
  return listState.allMusicList.get(id)?.length ?? 0
}

/** 已导入歌单只重拉歌曲。 */
export const resyncWyPlaylist = async(playlist: WyPlaylistInfo): Promise<number> => {
  const id = listIdOfWyPlaylist(playlist.id)
  await syncSourceList({
    id,
    name: playlist.name,
    source: 'wy',
    sourceListId: playlist.id,
    locationUpdateTime: null,
  } as LX.List.UserListInfo)
  return listState.allMusicList.get(id)?.length ?? 0
}

interface LoginModuleType {
  openLoginEx: (url: string, cookieUrls: string[], requiredKeys: string[], tip: string, requireUin: boolean) => Promise<string>
}

/** 打开内置网页登录网易云，返回整段 cookie。 */
export const openWyLogin = async(): Promise<string> => {
  const mod = (NativeModules as any).QqLoginModule as LoginModuleType | undefined
  if (!mod?.openLoginEx) throw new Error('当前版本缺少内置登录模块')
  return await mod.openLoginEx(
    'https://music.163.com/',
    ['https://music.163.com', 'https://.music.163.com'],
    ['MUSIC_U='],
    '登录网易云音乐账号，成功后会自动返回（点右上角登录）',
    false,
  )
}
