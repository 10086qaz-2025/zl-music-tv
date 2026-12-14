import { NativeModules } from 'react-native'
import { getData, saveData, removeData } from '@/plugins/storage'
import { createList } from './list'
import syncSourceList from './syncSourceList'
import listState from '@/store/list/state'

const QQ_COOKIE_KEY = 'qq_music_cookie'
const QQ_AUTO_SYNC_KEY = 'qq_music_last_auto_sync'
/** 自动同步节流：10 分钟内不重复拉（只在同步成功时才记录时间，失败下次还会重试） */
const AUTO_SYNC_INTERVAL = 10 * 60 * 1000

export interface QqPlaylistInfo {
  id: string
  name: string
  count: number
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'

export const getQqCookie = async(): Promise<string> => {
  return (await getData<string>(QQ_COOKIE_KEY)) ?? ''
}

export const saveQqCookie = async(cookie: string) => {
  await saveData(QQ_COOKIE_KEY, cookie.trim())
}

export const clearQqCookie = async() => {
  await removeData(QQ_COOKIE_KEY)
}

/** uin=o0123456789 / uin=123456789 / wxuin= 都兼容，也接受只粘贴 uin。 */
export const parseUin = (cookie: string): string => {
  if (!cookie) return ''
  const matched = /(?:^|;\s*)(?:wx)?uin=(?:o)?(\d+)/.exec(cookie)
  if (matched) return matched[1]
  const text = cookie.trim()
  return /^o?\d{5,12}$/.test(text) ? text.replace(/^o/, '') : ''
}

const getSkey = (cookie: string): string => {
  for (const key of ['qm_keyst=', 'qqmusic_key=', 'skey=']) {
    const index = cookie.indexOf(key)
    if (index < 0) continue
    const start = index + key.length
    let end = cookie.indexOf(';', start)
    if (end < 0) end = cookie.length
    const value = cookie.substring(start, end).trim()
    if (value) return value
  }
  return ''
}

/** 所有 fcg 接口都要 g_tk = hash33(skey)。 */
export const getGtk = (cookie: string): string => {
  const skey = getSkey(cookie)
  if (!skey) return '5381'
  let hash = 5381
  for (let i = 0; i < skey.length; i++) hash += (hash << 5) + skey.charCodeAt(i)
  return String(hash & 0x7fffffff)
}

export const isCookieUsable = (cookie: string): boolean => {
  if (!cookie) return false
  if (!parseUin(cookie)) return false
  return /qm_keyst=|qqmusic_key=|skey=/.test(cookie)
}

const requestText = async(url: string, cookie: string): Promise<string> => {
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Referer: 'https://y.qq.com/',
      Origin: 'https://y.qq.com',
      Cookie: cookie,
      'User-Agent': UA,
    },
  })
  return await res.text()
}

const pickStr = (obj: any, keys: string[]): string => {
  if (!obj) return ''
  for (const key of keys) {
    const v = obj[key]
    if (typeof v === 'string' && v.trim()) return v.trim()
    if (typeof v === 'number') return String(v)
  }
  return ''
}

const pickNum = (obj: any, keys: string[]): number => {
  if (!obj) return 0
  for (const key of keys) {
    const v = obj[key]
    if (typeof v === 'number' && v > 0) return v
    if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v)
  }
  return 0
}

/** 登录用户自己创建/收藏的歌单。 */
export const fetchPlaylists = async(cookie: string): Promise<QqPlaylistInfo[]> => {
  const uin = parseUin(cookie)
  if (!uin) throw new Error('Cookie 里找不到 uin，请重新复制完整 Cookie')
  const url = 'https://c.y.qq.com/rsc/fcgi-bin/fcg_user_created_diss'
    + '?hostuin=' + uin
    + '&sin=0&size=200&format=json&inCharset=utf8&outCharset=utf-8'
    + '&g_tk=' + getGtk(cookie)
  const body = await requestText(url, cookie)
  let json: any
  try {
    json = JSON.parse(body)
  } catch (e) {
    throw new Error('接口返回的不是 JSON：' + body.replace(/\s+/g, ' ').slice(0, 120))
  }
  const data = json?.data ?? json
  const list = data?.disslist ?? json?.disslist
  if (!Array.isArray(list)) {
    if (json?.code && json.code != 0) throw new Error('接口返回错误码 ' + json.code + '，Cookie 可能已失效')
    throw new Error('没有解析到歌单：' + body.replace(/\s+/g, ' ').slice(0, 120))
  }
  const out: QqPlaylistInfo[] = []
  for (const item of list) {
    if (!item) continue
    const id = pickStr(item, ['dissid', 'tid'])
    if (!id) continue
    let name = pickStr(item, ['dissname', 'dirname', 'diss_name', 'name', 'title'])
    if (!name) name = '歌单 ' + id
    out.push({ id, name, count: pickNum(item, ['song_cnt', 'songnum', 'song_count']) })
  }
  return out
}

export const listIdOfQqPlaylist = (dissid: string) => `userlist_qq_${dissid}`

export const isPlaylistImported = (dissid: string): boolean => {
  const id = listIdOfQqPlaylist(dissid)
  return listState.userList.some(l => l.id == id)
}

/** 新建一个在线歌单并拉取全部歌曲。 */
export const importPlaylist = async(playlist: QqPlaylistInfo): Promise<number> => {
  const id = listIdOfQqPlaylist(playlist.id)
  if (isPlaylistImported(playlist.id)) throw new Error('已经导入过了')
  await createList({
    id,
    name: playlist.name,
    source: 'tx',
    sourceListId: playlist.id,
  })
  await syncSourceList({
    id,
    name: playlist.name,
    source: 'tx',
    sourceListId: playlist.id,
    locationUpdateTime: null,
  })
  const target = listState.allMusicList.get(id)
  return target?.length ?? 0
}

/**
 * 已导入歌单的「重新同步」：只重拉歌曲，不新建列表、不改名。
 * 上游账号里歌单增删了歌，走这个就能和账号保持一致。
 */
export const resyncPlaylist = async(playlist: QqPlaylistInfo): Promise<number> => {
  const id = listIdOfQqPlaylist(playlist.id)
  await syncSourceList({
    id,
    name: playlist.name,
    source: 'tx',
    sourceListId: playlist.id,
    locationUpdateTime: null,
  } as LX.List.UserListInfo)
  const target = listState.allMusicList.get(id)
  return target?.length ?? 0
}

interface QqLoginModuleType {
  openLogin: (url: string, ...rest: any[]) => Promise<string>
}

export interface QqAutoSyncResult {
  synced: number
  changed: number
  total: number
}

/**
 * 已导入 QQ 歌单的自动同步（v1.9.41 重写）。
 *
 * 上一版为什么"点了才同步"：它是拿本地 userList 里存的 sourceListId 去匹配，
 * 而 1.9.36/1.9.37 早期导入的记录里这个字段可能缺失/为空，过滤后一条都不剩，
 * 函数直接 return 0，表现就是「从来不自动同步，手动点一下才有」。
 *
 * 现在改成和手动同步走同一条路：先向 QQ 拉账号歌单列表，再对"已导入"的那些逐个
 * resyncPlaylist()——这条路径是验证过能用的。接口挂了才退回本地记录兜底。
 */
export const autoSyncImportedPlaylists = async(force = false): Promise<QqAutoSyncResult> => {
  const empty: QqAutoSyncResult = { synced: 0, changed: 0, total: 0 }
  const cookie = await getQqCookie()
  if (!isCookieUsable(cookie)) return empty
  if (!force) {
    const last = Number((await getData<unknown>(QQ_AUTO_SYNC_KEY)) ?? 0)
    if (last > 0 && Date.now() - last < AUTO_SYNC_INTERVAL) return empty
  }

  let imported: QqPlaylistInfo[] = []
  try {
    const playlists = await fetchPlaylists(cookie)
    imported = playlists.filter(item => isPlaylistImported(item.id))
  } catch {
    imported = (listState.userList as LX.List.UserListInfo[])
      .filter(list => typeof list.id == 'string' && list.id.startsWith('userlist_qq_') && !!list.sourceListId)
      .map(list => ({ id: String(list.sourceListId), name: list.name, count: 0 }))
  }
  if (!imported.length) return empty

  let synced = 0
  let changed = 0
  for (const item of imported) {
    const listId = listIdOfQqPlaylist(item.id)
    const before = listState.allMusicList.get(listId)?.length ?? 0
    try {
      await resyncPlaylist(item)
      synced++
      const after = listState.allMusicList.get(listId)?.length ?? 0
      if (after !== before) changed++
    } catch { /* 单个歌单失败不影响其他 */ }
  }
  // 只有真的成功过才记时间，避免一次网络抖动把接下来 10 分钟都锁死
  if (synced > 0) await saveData(QQ_AUTO_SYNC_KEY, String(Date.now()))
  return { synced, changed, total: imported.length }
}

/** 打开内置网页登录，返回拿到的整段 cookie。 */
export const openQqLogin = async(): Promise<string> => {
  const mod = (NativeModules as any).QqLoginModule as QqLoginModuleType | undefined
  if (!mod) throw new Error('当前版本缺少内置登录模块，请改用粘贴 Cookie')
  return await mod.openLogin('https://y.qq.com/')
}
