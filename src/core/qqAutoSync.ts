/**
 * QQ 歌单后台自动同步调度（v1.9.41）。
 *
 * 触发时机：
 * 1) 冷启动后 6 秒（等音源、列表数据都就绪）；
 * 2) App 从后台回到前台；
 * 3) 常驻期间每 20 分钟。
 *
 * 不打扰用户：只有真有歌单歌曲数变化时才弹一条 toast，其余静默。
 * 没有卡密 / 没有服务端校验，纯本地按 QQ cookie 拉取。
 */
import { AppState } from 'react-native'
import { autoSyncImportedPlaylists } from './qqMusic'
import { showTVToast } from '@/components/TV/TVToast'
import { debugLog } from '@/utils/nativeModules/utils'

const STARTup_DELAY = 6000
const ALIVE_INTERVAL = 20 * 60 * 1000

let started = false
let running = false

const run = async(reason: string) => {
  if (running) return
  running = true
  try {
    const res = await autoSyncImportedPlaylists()
    if (res.synced > 0) {
      debugLog(`[QQ歌单] 自动同步(${reason}) ${res.synced}/${res.total} 个，变化 ${res.changed} 个`)
    }
    if (res.changed > 0) {
      showTVToast(`QQ 歌单已自动同步（${res.changed} 个有更新）`, { tone: 'success' })
    }
  } catch (e) {
    debugLog(`[QQ歌单] 自动同步(${reason}) 失败: ${(e as Error)?.message ?? e}`)
  } finally {
    running = false
  }
}

export const startQqAutoSync = () => {
  if (started) return
  started = true
  // 车机（v1.9.114）：启动分支也要判断前台。
  //
  // 【原问题】原来只给 interval 分支加了前台判断，startup 分支没有。
  // 如果用户启动后 6 秒内就切到高德，这个定时同步会在后台跑一次，
  // 白白占网络和 CPU —— 正是「后台要安静」要避免的。
  setTimeout(() => {
    if (AppState.currentState !== 'active') return
    void run('startup')
  }, STARTup_DELAY)
  AppState.addEventListener('change', state => {
    if (state === 'active') void run('foreground')
  })
  // 车机（v1.9.101）：定时同步只在 App 前台时执行。
  //
  // 【原问题】setInterval 每 20 分钟无条件触发一次网络同步。
  // 车机场景是「音乐后台播放 + 高德前台导航」，后台期间同步纯属浪费：
  // 用户看不到界面，网络请求还会和高德抢带宽/CPU。
  // 而且 QQ 歌单变化不频繁，晚点同步完全没影响。
  //
  // 现在：后台跳过，等下次回前台时 AppState 的 foreground 分支会补一次。
  setInterval(() => {
    if (AppState.currentState !== 'active') return
    void run('interval')
  }, ALIVE_INTERVAL)
}
/** 手动触发一次（跳过 10 分钟节流），给「设置 → QQ音乐歌单」里的按钮用 */
export const forceQqAutoSync = async() => {
  const res = await autoSyncImportedPlaylists(true)
  if (res.changed > 0) showTVToast(`已同步 ${res.changed} 个歌单`, { tone: 'success' })
  return res
}
