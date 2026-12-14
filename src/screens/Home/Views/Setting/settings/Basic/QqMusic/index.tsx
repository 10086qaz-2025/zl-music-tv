import { memo, useCallback, useRef, useState } from 'react'
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'

import Dialog, { type DialogType } from '@/components/common/Dialog'
import Button from '@/components/common/Button'
import Input from '@/components/common/Input'
import Text from '@/components/common/Text'
import SubTitle from '../../../components/SubTitle'
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'
import {
  clearQqCookie,
  fetchPlaylists,
  getQqCookie,
  importPlaylist,
  isCookieUsable,
  isPlaylistImported,
  openQqLogin,
  parseUin,
  saveQqCookie,
  type QqPlaylistInfo,
} from '@/core/qqMusic'

const tipText = (e: any) => {
  const msg = e?.message ?? e
  return String(msg ?? '未知错误')
}

export default memo(() => {
  const theme = useTheme()
  const dialogRef = useRef<DialogType>(null)
  const [visible, setVisible] = useState(false)
  const [uin, setUin] = useState('')
  const [cookie, setCookie] = useState('')
  const [inputText, setInputText] = useState('')
  const [pasteMode, setPasteMode] = useState(false)
  const [playlists, setPlaylists] = useState<QqPlaylistInfo[]>([])
  const [status, setStatus] = useState('未登录')
  const [busy, setBusy] = useState(false)
  const [, forceUpdate] = useState(0)
  const [importingId, setImportingId] = useState('')

  const refresh = useCallback(() => { forceUpdate(v => v + 1) }, [])

  const loadPlaylists = useCallback(async(cookieText: string) => {
    setBusy(true)
    setStatus('正在获取歌单…')
    try {
      const list = await fetchPlaylists(cookieText)
      setPlaylists(list)
      setUin(parseUin(cookieText))
      setStatus(list.length ? `共 ${list.length} 个歌单` : '账号下没有歌单')
    } catch (e) {
      setPlaylists([])
      setStatus('获取失败：' + tipText(e))
    } finally {
      setBusy(false)
      refresh()
    }
  }, [refresh])

  const handleShow = useCallback(() => {
    setVisible(true)
    dialogRef.current?.setVisible(true)
    void (async() => {
      const saved = await getQqCookie()
      setCookie(saved)
      setUin(parseUin(saved))
      if (isCookieUsable(saved)) {
        setStatus('已登录 QQ ' + parseUin(saved))
        void loadPlaylists(saved)
      } else {
        setStatus('未登录')
      }
    })()
  }, [loadPlaylists])

  const handleClose = useCallback(() => {
    dialogRef.current?.setVisible(false)
  }, [])

  const applyCookie = useCallback(async(cookieText: string) => {
    if (!isCookieUsable(cookieText)) {
      setStatus('Cookie 不完整：需要包含 uin 和 qm_keyst / skey')
      return
    }
    setCookie(cookieText)
    await saveQqCookie(cookieText)
    await loadPlaylists(cookieText)
  }, [loadPlaylists])

  const handleWebLogin = useCallback(async() => {
    if (busy) return
    setBusy(true)
    setStatus('请在打开的页面里登录 QQ 音乐…')
    try {
      const cookieText = await openQqLogin()
      setPasteMode(false)
      await applyCookie(cookieText)
    } catch (e) {
      const msg = tipText(e)
      setStatus(msg.includes('cancel') ? '已取消登录' : '登录失败：' + msg)
      setBusy(false)
    }
  }, [applyCookie, busy])

  const handleSavePasted = useCallback(async() => {
    if (busy) return
    const text = inputText.trim()
    if (!text) {
      setStatus('请先粘贴 Cookie')
      return
    }
    setBusy(true)
    try {
      await applyCookie(text)
      setPasteMode(false)
    } finally {
      setBusy(false)
    }
  }, [applyCookie, busy, inputText])

  const handleLogout = useCallback(async() => {
    await clearQqCookie()
    setCookie('')
    setUin('')
    setPlaylists([])
    setStatus('已退出登录')
    setPasteMode(false)
    refresh()
  }, [refresh])

  const handleImport = useCallback(async(playlist: QqPlaylistInfo) => {
    if (busy && importingId != playlist.id) return
    setImportingId(playlist.id)
    setStatus(`正在导入「${playlist.name}」…`)
    try {
      const count = await importPlaylist(playlist)
      setStatus(`「${playlist.name}」导入完成，共 ${count} 首`)
    } catch (e) {
      setStatus(`「${playlist.name}」导入失败：` + tipText(e))
    } finally {
      setImportingId('')
      refresh()
    }
  }, [busy, importingId, refresh])

  const handleImportAll = useCallback(async() => {
    if (busy || !playlists.length) return
    setBusy(true)
    let ok = 0
    let fail = 0
    for (const playlist of playlists) {
      if (isPlaylistImported(playlist.id)) continue
      setStatus(`正在导入「${playlist.name}」…（${ok + fail + 1}/${playlists.length}）`)
      try {
        await importPlaylist(playlist)
        ok++
      } catch (e) {
        fail++
      }
    }
    setStatus(`全部导入结束：成功 ${ok} 个，失败 ${fail} 个`)
    setBusy(false)
    refresh()
  }, [busy, playlists, refresh])

  const pendingCount = playlists.filter(p => !isPlaylistImported(p.id)).length

  return (
    <>
      <SubTitle title="QQ音乐歌单">
        <View style={styles.row}>
          <Text size={13} style={styles.statusInline} color={theme['c-500']}>
            {cookie && uin ? `已登录 QQ ${uin}` : '未登录，可导入自己账号里的歌单'}
          </Text>
          <Button onPress={handleShow}>管理</Button>
        </View>
      </SubTitle>
      {
        visible
          ? (
              <Dialog ref={dialogRef} onHide={() => { setVisible(false) }} bgHide={false}>
                <View style={styles.content}>
                  <Text size={15} style={styles.title}>QQ音乐歌单</Text>

                  <View style={styles.btnRow}>
                    <Button onPress={handleWebLogin} disabled={busy}>网页登录</Button>
                    <Button onPress={() => { setPasteMode(!pasteMode) }} disabled={busy}>{pasteMode ? '收起粘贴' : '粘贴Cookie'}</Button>
                    {
                      cookie
                        ? <Button onPress={handleLogout} disabled={busy}>退出登录</Button>
                        : null
                    }
                  </View>

                  {
                    pasteMode
                      ? (
                          <View style={styles.pasteBox}>
                            <Text size={12} style={styles.tips} color={theme['c-500']}>
                              在浏览器登录 y.qq.com 后，把整段 Cookie（含 uin、qm_keyst）粘贴到这里
                            </Text>
                            <Input
                              value={inputText}
                              onChangeText={setInputText}
                              multiline
                              textAlignVertical="top"
                              placeholder="uin=o0123456789; qm_keyst=..."
                              style={{ ...styles.input, backgroundColor: theme['c-primary-input-background'] }}
                            />
                            <View style={styles.btnRow}>
                              <Button onPress={handleSavePasted} disabled={busy}>保存并获取歌单</Button>
                            </View>
                          </View>
                        )
                      : null
                  }

                  <Text size={12} style={styles.tips} color={theme['c-500']}>{status}</Text>

                  {
                    playlists.length
                      ? (
                          <ScrollView style={styles.listBox} nestedScrollEnabled>
                            {
                              playlists.map(playlist => {
                                const done = isPlaylistImported(playlist.id)
                                const loading = importingId == playlist.id
                                return (
                                  <View key={playlist.id} style={styles.item}>
                                    <Text size={13} style={styles.itemName} numberOfLines={1}>
                                      {playlist.name + (playlist.count ? ` · ${playlist.count}首` : '')}
                                    </Text>
                                    {
                                      done
                                        ? <Text size={12} color={theme['c-primary']}>已导入</Text>
                                        : (
                                            <TouchableOpacity onPress={() => { void handleImport(playlist) }} disabled={loading || busy}>
                                              <Text size={12} color={theme['c-primary']}>{loading ? '导入中…' : '导入'}</Text>
                                            </TouchableOpacity>
                                          )
                                    }
                                  </View>
                                )
                              })
                            }
                          </ScrollView>
                        )
                      : null
                  }

                  {
                    pendingCount > 1
                      ? (
                          <View style={styles.btnRow}>
                            <Button onPress={handleImportAll} disabled={busy}>{`全部导入（${pendingCount}）`}</Button>
                          </View>
                        )
                      : null
                  }

                  <View style={styles.btnRow}>
                    <Button onPress={handleClose}>关闭</Button>
                  </View>
                </View>
              </Dialog>
            )
          : null
      }
    </>
  )
})

const styles = createStyle({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  statusInline: {
    flexGrow: 1,
    flexShrink: 1,
    marginRight: 10,
  },
  content: {
    paddingLeft: 20,
    paddingRight: 20,
    paddingTop: 10,
    paddingBottom: 15,
    width: '94%',
    maxWidth: 520,
  },
  title: {
    marginBottom: 10,
  },
  btnRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    marginBottom: 8,
  },
  pasteBox: {
    marginBottom: 8,
  },
  tips: {
    marginBottom: 8,
    lineHeight: 18,
  },
  input: {
    minHeight: 60,
    maxHeight: 90,
    borderRadius: 4,
    paddingLeft: 6,
    paddingRight: 6,
    paddingTop: 4,
    paddingBottom: 4,
    fontSize: 12,
  },
  listBox: {
    maxHeight: 240,
    marginBottom: 8,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 7,
    paddingBottom: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(128,128,128,0.25)',
  },
  itemName: {
    flexGrow: 1,
    flexShrink: 1,
    marginRight: 10,
  },
})
