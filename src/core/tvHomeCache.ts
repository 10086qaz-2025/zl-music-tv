import { getData, saveData, preloadDataMultiple } from '@/plugins/storage'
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

/**
 * 车机（v1.9.120）：启动期一次性预读首页两个缓存 key。
 *
 * 【为什么需要】车机实测日志（zlm-boot-20261230-172527）：
 *   +3285ms boards request start: kw   ← 首页 effect 这时才执行
 *   +4912ms songlists cache hit        ← 缓存读盘花了约 1.6 秒
 *   +5393ms boards cache hit           ← 缓存读盘花了约 2.1 秒
 *
 * 也就是说「缓存秒开」根本没生效：缓存比网络还慢，等它回来时
 * 网络数据已经先显示了（这也是上面能出现「旧缓存覆盖新数据」的前提）。
 *
 * storage.ts 里本来就有 preloadDataMultiple()（单次 multiGet 批量预读，
 * 把值放进 preloadCache，之后 getData 命中就直接返回、不再读盘），
 * 但全工程没有任何地方调用它 —— 等于白写的。
 *
 * 这里在 init 阶段 fire-and-forget 发起，与后续初始化并行，
 * 到首页 effect 执行时（约 3.3 秒后）多半已预读完成，缓存就能立刻出。
 */
export const preloadTVHomeCache = () => {
  void preloadDataMultiple([SONGLIST_KEY, BOARDS_KEY])
}

export type { BoardMeta }
