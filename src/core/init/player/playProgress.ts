import { updateListMusics } from '@/core/list'
import { setMaxplayTime, setNowPlayTime } from '@/core/player/progress'
import { setCurrentTime, getDuration, getPosition } from '@/plugins/player'
import { formatPlayTime2 } from '@/utils/common'
import { savePlayInfo } from '@/utils/data'
import { throttleBackgroundTimer } from '@/utils/tools'
import BackgroundTimer from 'react-native-background-timer'
import playerState from '@/store/player/state'
import { notePoll } from '@/utils/perfProbe'
import settingState from '@/store/setting/state'
import { onScreenStateChange } from '@/utils/nativeModules/utils'
import { AppState } from 'react-native'

const delaySavePlayInfo = throttleBackgroundTimer(() => {
  void savePlayInfo({
    time: playerState.progress.nowPlayTime,
    maxTime: playerState.progress.maxPlayTime,
    listId: playerState.playMusicInfo.listId!,
    index: playerState.playInfo.playIndex,
  })
}, 2000)

export default () => {
  // const updateMusicInfo = useCommit('list', 'updateMusicInfo')

  let updateTimeout: number | null = null

  let isScreenOn = true

  const getCurrentTime = () => {
    let id = playerState.musicInfo.id
    void getPosition().then(position => {
      if (!position || id != playerState.musicInfo.id) return
      setNowPlayTime(position)
      if (!playerState.isPlay) return

      if (settingState.setting['player.isSavePlayTime'] && !playerState.playMusicInfo.isTempPlay && isScreenOn) {
        delaySavePlayInfo()
      }
    })
  }
  const getMaxTime = async() => {
    setMaxplayTime(await getDuration())

    if (playerState.playMusicInfo.musicInfo && 'source' in playerState.playMusicInfo.musicInfo && !playerState.playMusicInfo.musicInfo.interval) {
      // console.log(formatPlayTime2(playProgress.maxPlayTime))

      if (playerState.playMusicInfo.listId) {
        void updateListMusics([{
          id: playerState.playMusicInfo.listId,
          musicInfo: {
            ...playerState.playMusicInfo.musicInfo,
            interval: formatPlayTime2(playerState.progress.maxPlayTime),
          },
        }])
      }
    }
  }

  const clearUpdateTimeout = () => {
    if (!updateTimeout) return
    BackgroundTimer.clearInterval(updateTimeout)
    updateTimeout = null
  }
  const startUpdateTimeout = () => {
  if (!isScreenOn) return
  clearUpdateTimeout()
  // 车机（v1.9.89）：进度刷新间隔从「1000/倍速」放宽到「1500/倍速」。
  //
  // getCurrentTime() 每次都会跨线程调原生拿播放位置（BackgroundTimer 本身也是
  // 独立线程定时器，开销比普通 setInterval 大）。车机上 1 秒刷一次进度条，
  // 肉眼几乎看不出差别，但 CPU 唤醒次数能少三分之一。
  // 进度条本身有 CSS 过渡，视觉上依然平滑。
  updateTimeout = BackgroundTimer.setInterval(() => {
    // 车机（v1.9.109）：诊断计数（无副作用，仅自增）
    // 车机（v1.9.114）：按当时 AppState 分桶，不再用单一累计计数
    notePoll('timerTick')
    getCurrentTime()
  }, 1500 / (settingState.setting['player.playbackRate'] || 1))
  // 车机（v1.9.109）：诊断计数 —— 轮询真正启动一次就 +1。
  // 后台待几分钟后看这个数字是否还在涨，即可验证 reconcile 修复是否生效。
  notePoll('timerStart')
  // 车机（v1.9.115）：启动后这次立即读取单独计数。
  // 审查指出：timerStart 只是「启动了一次」，不代表读取次数。
  notePoll('immediateRead')
  getCurrentTime()
}


// 车机（v1.9.99）：停掉轮询前，主动同步一次进度并保存。
//
// 【为什么需要】原设计里「刷新进度条」和「持久化播放位置」绑在一起：
// getCurrentTime() 既更新 UI，又通过 delaySavePlayInfo() 落盘。
// 停掉轮询后，后台播放的位置就不再保存 —— 用户切回前台或重启 App
// 会发现进度停在切后台那一刻。
//
// 解决：在「即将停止轮询」这个节点主动读一次位置并保存，
// 后台期间不再高频读取，但退出时位置是准的。
const flushProgressOnce = () => {
  if (!playerState.isPlay) return
  if (!settingState.setting['player.isSavePlayTime']) return
  if (playerState.playMusicInfo.isTempPlay) return
  if (!playerState.playMusicInfo.listId) return
    // 车机（v1.9.114）：持久化读取单独分类，不能和 UI 周期轮询混算
    notePoll('flushRead')
  const flushId = playerState.musicInfo.id
  void getPosition().then(position => {
    // 异步返回时曲目可能已切换，丢弃过期结果
    if (flushId != playerState.musicInfo.id) return
    if (position == null) return
    setNowPlayTime(position)
    void savePlayInfo({
      time: position,
      maxTime: playerState.progress.maxPlayTime,
      listId: playerState.playMusicInfo.listId!,
      index: playerState.playInfo.playIndex,
    })
  }).catch(() => {})
}

// 车机（v1.9.99）：统一的状态协调入口。
//
// 【为什么需要重构】v1.9.97 的修复有漏洞：只在 AppState 切后台时停掉定时器，
// 但 startUpdateTimeout() 自己只检查 isScreenOn，不检查 App 是否在前台。
// 于是后台播放时一旦发生「切歌 / 暂停再播 / 改倍速」，
// handlePlay() / handleConfigUpdated() 就会把定时器重新拉起来 —— 修复失效。
//
// 现在所有「可能改变轮询需求」的事件都走同一个入口 reconcileProgressPolling()，
// 由它统一决定该开还是该关。这样任何单点事件都无法绕过前后台判断。
const reconcileProgressPolling = () => {
  // 三个条件同时满足才需要刷新进度：
  //   1. App 在前台（后台时界面不可见，刷新纯属浪费）
  //   2. 屏幕是亮的（灭屏时同样不可见）
  //   3. 正在播放（暂停时进度不会变）
  const shouldPoll = isAppActive && isScreenOn && playerState.isPlay
  if (!shouldPoll) {
    // 从「需要轮询」变成「不需要」的瞬间，先保存一次位置
    if (updateTimeout) flushProgressOnce()
    clearUpdateTimeout()
    return
  }
  startUpdateTimeout()
}


  const setProgress = (time: number, maxTime?: number) => {
    if (!playerState.musicInfo.id) return
    // console.log('setProgress', time, maxTime)
    setNowPlayTime(time)
    void setCurrentTime(time)

    if (maxTime != null) setMaxplayTime(maxTime)

    // if (!isPlay) audio.play()
  }


  const handlePlay = () => {
    void getMaxTime()
    // prevProgressStatus = 'normal'
    // handleSetTaskBarState(playProgress.progress, prevProgressStatus)
  reconcileProgressPolling()
  }
  const handlePause = () => {
    // prevProgressStatus = 'paused'
    // handleSetTaskBarState(playProgress.progress, prevProgressStatus)
    // clearBufferTimeout()
    clearUpdateTimeout()
  }

  const handleStop = () => {
    clearUpdateTimeout()
    setNowPlayTime(0)
    setMaxplayTime(0)
    // prevProgressStatus = 'none'
    // handleSetTaskBarState(playProgress.progress, prevProgressStatus)
  }

  const handleError = () => {
    // if (!restorePlayTime) restorePlayTime = getCurrentTime() // 记录出错的播放时间
    // console.log('handleError')
    // prevProgressStatus = 'error'
    // handleSetTaskBarState(playProgress.progress, prevProgressStatus)
    clearUpdateTimeout()
  }


  const handleSetPlayInfo = () => {
    // restorePlayTime = playProgress.nowPlayTime
    // void setCurrentTime(playerState.progress.nowPlayTime)
    // setMaxplayTime(playProgress.maxPlayTime)
    handlePause()
    if (!playerState.playMusicInfo.isTempPlay) {
      void savePlayInfo({
        time: playerState.progress.nowPlayTime,
        maxTime: playerState.progress.maxPlayTime,
        listId: playerState.playMusicInfo.listId!,
        index: playerState.playInfo.playIndex,
      })
    }
  }

  // watch(() => playerState.progress.nowPlayTime, (newValue, oldValue) => {
  //   if (settingState.setting['player.isSavePlayTime'] && !playMusicInfo.isTempPlay) {
  //     delaySavePlayInfo({
  //       time: newValue,
  //       maxTime: playerState.progress.maxPlayTime,
  //       listId: playMusicInfo.listId as string,
  //       index: playInfo.playIndex,
  //     })
  //   }
  // })
  // watch(() => playerState.progress.maxPlayTime, maxPlayTime => {
  //   if (!playMusicInfo.isTempPlay) {
  //     delaySavePlayInfo({
  //       time: playerState.progress.nowPlayTime,
  //       maxTime: maxPlayTime,
  //       listId: playMusicInfo.listId as string,
  //       index: playInfo.playIndex,
  //     })
  //   }
  // })

  const handleConfigUpdated: typeof global.state_event.configUpdated = (keys, settings) => {
  if (keys.includes('player.playbackRate')) reconcileProgressPolling()
  }

// 车机（v1.9.97）：进度刷新要同时看「屏幕亮」和「App 在前台」。
//
// 问题：原逻辑只判断 isScreenOn（屏幕开关）。车机场景是「音乐后台播放、
// 高德前台巡航」，此时屏幕是亮的，isScreenOn = true，于是每秒都在调
// getCurrentTime() 跨线程拿播放位置——界面根本不可见，这些调用纯属浪费。
//
// 现在：App 切到后台就停掉定时器，回前台再恢复。
// 播放本身不受影响（原生 track-player 在跑），只是不再频繁同步进度到 JS。
let isAppActive = true

  const handleScreenStateChanged: Parameters<typeof onScreenStateChange>[0] = (state) => {
  isScreenOn = state == 'ON'
  reconcileProgressPolling()
}

// 车机（v1.9.97 / v1.9.99）：App 前后台切换参与进度刷新的开关判断
AppState.addEventListener('change', (state) => {
  isAppActive = state === 'active'
  reconcileProgressPolling()
  // 回前台时如果屏幕状态被系统漏报，补一次
  if (isAppActive && !isScreenOn) {
    isScreenOn = true
    reconcileProgressPolling()
  }
})
  global.app_event.on('play', handlePlay)
  global.app_event.on('pause', handlePause)
  global.app_event.on('stop', handleStop)
  global.app_event.on('error', handleError)
  global.app_event.on('setProgress', setProgress)
  // global.app_event.on(eventPlayerNames.restorePlay, handleRestorePlay)
  // global.app_event.on('playerLoadeddata', handleLoadeddata)
  // global.app_event.on('playerCanplay', handleCanplay)
  // global.app_event.on('playerWaiting', handleWating)
  // global.app_event.on('playerEmptied', handleEmpied)
  global.app_event.on('musicToggled', handleSetPlayInfo)
  global.state_event.on('configUpdated', handleConfigUpdated)

  onScreenStateChange(handleScreenStateChanged)
}
