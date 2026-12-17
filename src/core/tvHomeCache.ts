import { getData, saveData } from '@/plugins/storage'
import { bootLog } from '@/utils/bootLog'
import type { ListInfoItem } from '@/store/songlist/state'
import type { BoardMeta } from '@/core/boardCovers'

/**
 * 首页推荐数据本地缓存（车机冷启动优化）。
 *
 * 问题：首页「推荐歌单」和「热门榜单」都是网络请求，冷启动时从发起到返回要
 * 1~5 秒（取决于音源和网络）。这段时间用户看到的是深色背景 + 骨架屏，
 * 在车内暗光环境下观感就是「黑屏」，这也是「代码 1.3 秒就绪但感觉 7~8 秒」的来源。
 *
 * 做法：每次成功拉到数据后落盘一份；下次冷启动时先用缓存立刻渲染，
 * 网络回来后再静默替换。用户打开就能看到上次的歌单封面，无需等待。
 *
 * 缓存带时间戳，超过 MAX_AGE_MS 就只用缓存做「秒开占位」但不再信任其新鲜度，
 * 仍然等网络结果覆盖。
 */

const SONGLIST_KEY = '@tv_home_songlists_v1'
const BOARDS_KEY = '@tv_home_boards_v1'
/** 缓存超过 24 小时视为过期，但仍可作为秒开占位 */
const MAX_AGE_MS = 24 * 60 * 60 * 1000

interface CachedPayload<T> {
  at: number
  source: string
  data: T
}

export const readCachedSonglists = async(source: string): Promise<ListInfoItem[] | null> => {
  try {
    const raw = await getData<CachedPayload<ListInfoItem[]>>(SONGLIST_KEY)
    if (!raw || raw.source !== source || !Array.isArray(raw.data) || !raw.data.length) return null
    bootLog(`songlists cache hit: ${raw.data.length} items, age ${Math.round((Date.now() - raw.at) / 1000)}s`)
    return raw.data
  } catch {
    return null
  }
}

export const writeCachedSonglists = async(source: string, data: ListInfoItem[]) => {
  try {
    if (!data.length) return
    await saveData(SONGLIST_KEY, { at: Date.now(), source, data } as CachedPayload<ListInfoItem[]>)
  } catch { /* 缓存失败不影响主流程 */ }
}

export const readCachedBoards = async(source: string): Promise<Array<{ bangid: string, name: string }> | null> => {
  try {
    const raw = await getData<CachedPayload<Array<{ bangid: string, name: string }>>>(BOARDS_KEY)
    if (!raw || raw.source !== source || !Array.isArray(raw.data) || !raw.data.length) return null
    bootLog(`boards cache hit: ${raw.data.length} items`)
    return raw.data
  } catch {
    return null
  }
}

export const writeCachedBoards = async(source: string, data: Array<{ bangid: string, name: string }>) => {
  try {
    if (!data.length) return
    await saveData(BOARDS_KEY, { at: Date.now(), source, data } as CachedPayload<Array<{ bangid: string, name: string }>>)
  } catch { /* 忽略 */ }
}

export const isCacheStale = (at: number) => Date.now() - at > MAX_AGE_MS
export type { BoardMeta }
