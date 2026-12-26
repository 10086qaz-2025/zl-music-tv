import { isActive } from '@/utils/tools'
import { useEffect, useState } from 'react'
import state, { type InitState } from './state'

/**
 * 车机（v1.9.118）：播放信息订阅加**字段级浅比较**。
 *
 * 【问题】setMusicInfo({ pic: url }) / setMusicInfo({ lrc: ... }) 每次都会
 * emit playerMusicInfoChanged({ ...state.musicInfo }) 一个新对象。
 * 22 个调用 usePlayerMusicInfo 的组件全都会重渲染，包括只显示歌名、
 * 只显示收藏态、甚至处于 display:none 保活隐藏态的页面。
 * 每首歌至少触发 2~3 次（换歌 + 封面异步回填 + 歌词异步回填），
 * 在 MT6735 / 1921MB 的车机上就是换歌瞬间卡顿的来源之一。
 *
 * 【改法】所有调用方声明自己真正关注的字段；只有这些字段发生变化时才 setState。
 * 例如只关心「是否正在播歌」的页面，不会再因为封面异步回填或歌词到达而重渲染。
 * 不传 keys 时保持旧语义（返回完整对象），兼容未改造的调用方。
 */
export function usePlayerMusicInfo(): InitState['musicInfo']
export function usePlayerMusicInfo<K extends keyof InitState['musicInfo']>(
  ...keys: K[]
): Pick<InitState['musicInfo'], K>
export function usePlayerMusicInfo<K extends keyof InitState['musicInfo']>(
  ...keys: K[]
): InitState['musicInfo'] | Pick<InitState['musicInfo'], K> {
  const keysKey = keys.join(',')
  // 关键：state.musicInfo 在 setMusicInfo 里是**原地修改**的（action.ts:29），
  // 如果直接持有它的引用做字段比较，旧值会被原地改写，导致变化检测失效。
  // 所以声明字段时必须保存独立快照，比较快照旧值 vs emit 的新快照。
  const read = (): InitState['musicInfo'] => ({ ...state.musicInfo })
  const [value, setValue] = useState(read)

  useEffect(() => {
    if (!keys.length) {
      // 未声明字段：保持旧语义（整对象替换）
      global.state_event.on('playerMusicInfoChanged', setValue)
      return () => {
        global.state_event.off('playerMusicInfoChanged', setValue)
      }
    }
    const handle = (next: InitState['musicInfo']) => {
      setValue(prev => {
        for (const k of keys) {
          if (!Object.is(prev[k], next[k])) return { ...next }
        }
        return prev
      })
    }
    global.state_event.on('playerMusicInfoChanged', handle)
    return () => {
      global.state_event.off('playerMusicInfoChanged', handle)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keysKey])

  return value
}

export const usePlayMusicInfo = () => {
  const [value, update] = useState(state.playMusicInfo)

  useEffect(() => {
    global.state_event.on('playMusicInfoChanged', update)
    return () => {
      global.state_event.off('playMusicInfoChanged', update)
    }
  }, [])

  return value
}

export const usePlayInfo = () => {
  const [value, update] = useState(state.playInfo)

  useEffect(() => {
    global.state_event.on('playInfoChanged', update)
    return () => {
      global.state_event.off('playInfoChanged', update)
    }
  }, [])

  return value
}

export const useStatusText = () => {
  const [value, update] = useState(state.statusText)

  useEffect(() => {
    global.state_event.on('playStateTextChanged', update)
    return () => {
      global.state_event.off('playStateTextChanged', update)
    }
  }, [])

  return value
}

export const useIsPlay = () => {
  const [value, update] = useState(state.isPlay)

  useEffect(() => {
    global.state_event.on('playStateChanged', update)
    return () => {
      global.state_event.off('playStateChanged', update)
    }
  }, [])

  return value
}

export const useProgress = (autoUpdate = true) => {
  const [value, update] = useState(state.progress)

  useEffect(() => {
    if (!autoUpdate) return
    const handleUpdate = (progress: InitState['progress']) => {
      if (isActive()) update(progress)
    }
    update(state.progress)
    global.state_event.on('playProgressChanged', handleUpdate)
    return () => {
      global.state_event.off('playProgressChanged', handleUpdate)
    }
  }, [autoUpdate])

  return value
}

export const usePlayedList = () => {
  const [value, update] = useState(state.playedList)

  useEffect(() => {
    global.state_event.on('playPlayedListChanged', update)
    return () => {
      global.state_event.off('playPlayedListChanged', update)
    }
  }, [])

  return value
}

export const useTempPlayList = () => {
  const [value, update] = useState(state.tempPlayList)

  useEffect(() => {
    global.state_event.on('playTempPlayListChanged', update)
    return () => {
      global.state_event.off('playTempPlayListChanged', update)
    }
  }, [])

  return value
}
