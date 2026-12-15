/**
 * 酷狗音乐歌单导入 / 同步（v1.9.43，实验性）。
 *
 * 结构与 wyMusic.ts 一致：
 * - 登录：内置 WebView 采 kugou.com cookie，关键字段是 KuGoo（内含 UserID / Token）；
 * - 歌单列表：mobiles.kugou.com/api/v3/user/playlist（需要 userid + token）；
 * - 歌曲：走上游 lx 的 kg 音源 getListDetail。注意它的 id 分发规则：
 *     纯数字 → 当成「酷狗码」解析；`id_<数字>` → 当成 specialid 拉歌单。
 *   所以这里统一把接口返回的 listid 拼成 `id_xxx` 作为 sourceListId。
 */
import { NativeModules } from 'react-native'
import { getData, saveData, removeData } from '@/plugins/storage'
import { createList } from './list'
import syncSourceList from './syncSourceList'
import listState from '@/store/list/state'
import { debugLog } from '@/utils/nativeModules/utils'

const KG_COOKIE_KEY = 'kg_music_cookie'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
const REFERER = 'https://www.kugou.com/'

export interface KgPlaylistInfo {
  id: string
  name: string
  count: number
}

export const getKgCookie = async(): Promise<string> => {
  return (await getData<string>(KG_COOKIE_KEY)) ?? ''
}

export const saveKgCookie = async(cookie: string) => {
  await saveData(KG_COOKIE_KEY, cookie.trim())
}

export const clearKgCookie = async() => {
  await removeData(KG_COOKIE_KEY)
}

export const isKgCookieUsable = (cookie: string): boolean => {
  return !!cookie && /KuGoo=/.test(cookie)
}

/** 从 KuGoo cookie 里取 userid / token（值是 URL 编码的键值串）。 */
const parseKgAccount = (cookie: string): { userId: string, token: string } => {
  const m = /KuGoo=([^;]+)/.exec(cookie)
  if (!m) return { userId: '', token: '' }
  let raw = m[1]
  try { raw = decodeURIComponent(raw) } catch { /* 原样解析 */ }
  const uid = /UserID[:=]?(\d+)/i.exec(raw)?.[1]
    ?? /KugouID[:=]?(\d+)/i.exec(raw)?.[1]
    ?? /(?:^|[&;])(?:userid|uid)[:=](\d+)/i.exec(raw)?.[1]
    ?? ''
  const token = /Token[:=]?([0-9a-zA-Z]+)/i.exec(raw)?.[1]
    ?? /(?:^|[&;])(?:token|verify|p2pkey)[:=]([0-9a-zA-Z]+)/i.exec(raw)?.[1]
    ?? ''
  debugLog(`[酷狗] parseKgAccount uid=${uid} token=${token ? '有' : '无'}`)
  return { userId: uid, token }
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

/** 登录账号创建 + 收藏的歌单。 */
export const fetchKgPlaylists = async(cookie: string): Promise<KgPlaylistInfo[]> => {
  if (!isKgCookieUsable(cookie)) throw new Error('Cookie 里没有 KuGoo，请重新登录酷狗')
  const { userId, token } = parseKgAccount(cookie)
  if (!userId || !token) throw new Error('没能从 KuGoo 里解析出 userid/token，请重新登录酷狗')
  const mid = /kg_mid=([0-9a-f]+)/.exec(cookie)?.[1] ?? '21511157a05844bd085308bc76ef3343'
  const url = `https://mobiles.kugou.com/api/v3/user/playlist?page=1&pagesize=100&plat=0&userid=${userId}&token=${token}&appid=1005&clientver=9000&mid=${mid}`
  const json = await requestJson(url, cookie)
  const info = json?.data?.info
  if (!Array.isArray(info)) {
    debugLog(`[酷狗] user/playlist 返回异常: ${JSON.stringify(json).slice(0, 300)}`)
    if (json?.errcode && json.errcode != 0) throw new Error('接口返回错误码 ' + json.errcode + '，Cookie 可能已失效')
    throw new Error('没有解析到歌单，请稍后重试')
  }
  if (!info.length) debugLog(`[酷狗] user/playlist 返回空列表: ${JSON.stringify(json).slice(0, 300)}`)
  return info
    .filter((item: any) => item && (item.listid || item.global_collection_id))
    .map((item: any) => {
      const rawId = String(item.listid ?? item.global_collection_id)
      return {
        // kg 音源要求 `id_` 前缀才会按戏单拉取，否则会被当成酷狗码
        id: rawId.startsWith('id_') ? rawId : `id_${rawId}`,
        name: String(item.listname ?? `歌单 ${rawId}`),
        count: Number(item.songcount ?? item.song_count ?? 0),
      }
    })
}

export const listIdOfKgPlaylist = (id: string) => `userlist_kg_${id}`

export const isKgPlaylistImported = (id: string): boolean => {
  return listState.userList.some(l => l.id == listIdOfKgPlaylist(id))
}

export const importKgPlaylist = async(playlist: KgPlaylistInfo): Promise<number> => {
  const id = listIdOfKgPlaylist(playlist.id)
  if (isKgPlaylistImported(playlist.id)) throw new Error('已经导入过了')
  await createList({
    id,
    name: playlist.name,
    source: 'kg',
    sourceListId: playlist.id,
  })
  await syncSourceList({
    id,
    name: playlist.name,
    source: 'kg',
    sourceListId: playlist.id,
    locationUpdateTime: null,
  })
  return listState.allMusicList.get(id)?.length ?? 0
}

export const resyncKgPlaylist = async(playlist: KgPlaylistInfo): Promise<number> => {
  const id = listIdOfKgPlaylist(playlist.id)
  await syncSourceList({
    id,
    name: playlist.name,
    source: 'kg',
    sourceListId: playlist.id,
    locationUpdateTime: null,
  } as LX.List.UserListInfo)
  return listState.allMusicList.get(id)?.length ?? 0
}

interface LoginModuleType {
  openLoginEx: (url: string, cookieUrls: string[], requiredKeys: string[], tip: string, requireUin: boolean) => Promise<string>
}

export const openKgLogin = async(): Promise<string> => {
  const mod = (NativeModules as any).QqLoginModule as LoginModuleType | undefined
  if (!mod?.openLoginEx) throw new Error('当前版本缺少内置登录模块')
  return await mod.openLoginEx(
    'https://www.kugou.com/',
    ['https://www.kugou.com', 'https://.kugou.com'],
    ['KuGoo='],
    '登录酷狗音乐账号，成功后会自动返回',
    false,
  )
}
