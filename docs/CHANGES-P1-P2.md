# ZL 音乐车机版 — 优化改动记录（P1 + P2 阶段）

> 本文档对应 v1.9.97 → v1.9.100 的改动。
> 每项都写明：**问题证据 → 改动内容 → 预期效果 → 验证方法 → 风险**。

---

## 目录

- [v1.9.100 — Fresco 配置真正生效（重大发现）](#v19100--fresco-配置真正生效重大发现)
- [v1.9.100 — MyList 增量加载](#v19100--mylist-增量加载)
- [v1.9.100 — History 歌单网格分批渲染](#v19100--history-歌单网格分批渲染)
- [v1.9.99 — 进度轮询统一协调](#v1999--进度轮询统一协调)
- [v1.9.99 — 停轮询前保存进度](#v1999--停轮询前保存进度)

---

## v1.9.100 — Fresco 配置真正生效（重大发现）

### 问题证据

**之前 v1.9.91 的改动是无效的。**

原改动位置：
```
node_modules/react-native/ReactAndroid/src/main/java/
  com/facebook/react/modules/fresco/FrescoModule.java
```

改动内容：
```java
.setDownsampleEnabled(true)
.setBitmapConfig(android.graphics.Bitmap.Config.RGB_565)
```

**为什么无效**——`android/app/build.gradle` 第 220 行：

```groovy
implementation("com.facebook.react:react-android")
```

这是 **Maven 上的预编译 AAR**，不是本地源码。

验证证据（gradle 依赖树）：
```
+--- com.facebook.react:react-android -> 0.73.11
|    +--- com.facebook.react:react-android:0.73.11 (*)
```

`android/settings.gradle` 也没有 `include ':react-native'`（只 `includeBuild` 了 gradle-plugin）。

**结论：`node_modules` 里的 Java 源码不参与编译，那次改动从未进入 APK。**

### 改动内容

**文件**：`android/app/src/main/java/cn/toside/music/mobile/MainApplication.java`

新增方法：

```java
private void initFrescoEarly() {
  try {
    if (com.facebook.react.modules.fresco.FrescoModule.hasBeenInitialized()) {
      BootTrace.mark("fresco: already initialized, skip");
      return;
    }
    com.facebook.imagepipeline.core.ImagePipelineConfig config =
        com.facebook.imagepipeline.core.ImagePipelineConfig.newBuilder(MainApplication.this)
            .setDownsampleEnabled(true)
            .setBitmapsConfig(android.graphics.Bitmap.Config.RGB_565)
            .build();
    com.facebook.drawee.backends.pipeline.Fresco.initialize(MainApplication.this, config);
    BootTrace.mark("fresco: custom RGB_565 config applied (early init)");
  } catch (Throwable t) {
    android.util.Log.e("MainApplication", "initFrescoEarly failed", t);
  }
}
```

在 `onCreate()` 中调用（**必须在 `super.onCreate()` 之前**）：

```java
@Override
public void onCreate() {
  BootTrace.init(this);
  BootTrace.mark("MainApplication.onCreate start");
  initFrescoEarly();          // ← 新增
  super.onCreate();
  ...
}
```

### 原理

`FrescoModule.initialize()` 里有静态标志：

```java
private static boolean sHasBeenInitialized = false;

public void initialize() {
  if (!hasBeenInitialized()) {
    Fresco.initialize(reactContext.getApplicationContext(), mConfig);
    sHasBeenInitialized = true;
  }
  ...
}
```

**我们在 RN 启动前先调用 `Fresco.initialize()`，RN 后续检测到已初始化就跳过自己的配置**，我们的 RGB_565 就生效了。

### 预期效果

| 项目 | 之前 | 之后 |
|---|---|---|
| 图片位图格式 | ARGB_8888（4 字节/像素） | **RGB_565（2 字节/像素）** |
| 单张 500×500 封面 | 约 1000 KB | **约 500 KB** |
| 一屏 6 张封面 | 约 6 MB | **约 3 MB** |
| 降采样 | 依赖 AAR 默认值 | **明确启用** |

### 验证方法

**方法 1：检查 dex（已做）**

```powershell
$dex = 'android\app\build\intermediates\dex\release\minifyReleaseWithR8\classes.dex'
$text = [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes($dex))
$text -match 'initFrescoEarly'   # True
$text -match 'RGB_565'           # True
```

实测结果：**两项都是 True**，确认已编入 APK。

**方法 2：车机上观察**

- 滚动封面多的页面（推荐页、歌单页），看是否更流畅
- 看封面是否有明显色带（RGB_565 只有 16 位色）
- 系统设置里看 ZL 音乐的内存占用是否下降

### 风险

| 风险 | 说明 | 缓解 |
|---|---|---|
| 透明 PNG 变黑底 | RGB_565 无 Alpha 通道 | 音乐封面基本都是不透明 JPG，影响可忽略 |
| 色带 | 16 位色（5-6-5） | 车机屏幕小，肉眼不明显 |
| Fresco 初始化时机 | 提前初始化可能与 RN 冲突 | 已用 try-catch 包裹，失败会回退到 RN 默认配置 |

---

## v1.9.100 — MyList 增量加载

### 问题证据

**文件**：`src/screens/TV/MyList.tsx`

**原代码**（每次 `load()` 都全量读取）：

```typescript
const load = async() => {
  const storedCovers = await getTVUserListCovers()
  const targetIds = [LIST_IDS.LOVE, ...userSonglists.map(list => list.id)]
  const results = await Promise.all(targetIds.map(async(id) => {
    const musics = await getListMusics(id)   // ← 对每个歌单都完整读取全部歌曲
    ...
    return [id, musics.length, pic]
  }))
  ...
}
```

**问题**：
- 10 个歌单 × 每个 500 首 = **5000 首的反序列化 + 扫描**，只为算个数量和找张封面
- `handleMusicUpdate` 在任意歌单有歌曲变化时触发 `load()`，**加一首歌要重读 10 个歌单**
- 模块级缓存 `lastMyListCountsCache` 只用于首屏快速显示，没有用于跳过读取

### 改动内容

```typescript
const load = async(dirtyIds?: string[]) => {
  const storedCovers = await getTVUserListCovers()
  const allIds = [LIST_IDS.LOVE, ...userSonglists.map(list => list.id)]
  
  // 只重读受影响的 id；未受影响的直接用上一次的缓存摘要
  const targetIds = dirtyIds
    ? allIds.filter(id => dirtyIds.includes(id))
    : allIds
  
  const results = await Promise.all(targetIds.map(async(id) => {
    const musics = await getListMusics(id)
    ...
  }))
  
  if (!mounted) return
  
  // 合并到已有缓存，而不是整体替换
  const nextCounts = { ...lastMyListCountsCache }
  const nextCovers = { ...lastMyListCoversCache }
  for (const [id, count] of results) nextCounts[id] = count
  for (const [id, , pic] of results) nextCovers[id] = pic
  
  // 已删除的歌单从摘要里清掉
  for (const id of Object.keys(nextCounts)) {
    if (!allIds.includes(id)) { delete nextCounts[id]; delete nextCovers[id] }
  }
  
  lastMyListCountsCache = nextCounts
  lastMyListCoversCache = nextCovers
  setSongCounts(nextCounts)
  setCardCovers(nextCovers)
  ...
}

// 事件只重读受影响的歌单
const handleMusicUpdate = (ids: string[]) => {
  const dirty = ids.filter(id => id === LIST_IDS.LOVE || userSonglists.some(list => list.id === id))
  if (dirty.length) void load(dirty)
}

// 歌单结构变化（增删歌单）才全量重读
const handleListsChanged = () => { void load() }
```

### 预期效果

| 场景 | 之前 | 之后 |
|---|---|---|
| 进入「我的歌单」页 | 读取 10 个歌单（5000 首） | 读取 10 个歌单（首次仍需） |
| 加一首歌到某个歌单 | 重读 **10 个**歌单 | 重读 **1 个**歌单 |
| 收藏一首歌 | 重读 10 个歌单 | 重读 1 个（只读「我的收藏」） |

**关键改善**：日常操作（加歌、收藏）的读取量从 **10 倍降到 1 倍**。

### 验证方法

车机上：
1. 进入「我的歌单」页，记下显示时间
2. 返回首页，播放一首歌并收藏
3. 再进「我的歌单」，观察：
   - 「我的收藏」数量是否正确 +1
   - 其他歌单数量是否保持不变（不能变成 0 或乱码）
4. 加一首歌到某个歌单，再看数量是否正确

**重点**：数量必须正确，封面不能丢失。

### 风险

| 风险 | 说明 | 缓解 |
|---|---|---|
| 数量不同步 | 增量更新可能漏掉某些变化 | 保留 `handleListsChanged` 全量重读兜底 |
| 已删除歌单残留 | 缓存里留着旧 id | 已在合并时清理不存在的 id |

---

## v1.9.100 — History 歌单网格分批渲染

### 问题证据

**文件**：`src/screens/TV/History.tsx` 第 1372 行

```typescript
{songlists.map((item, index) => {   // ← 全量渲染
  ...
})}
```

**问题**：音乐馆的「歌单」子 Tab 是 `ScrollView` + `map()` 全量渲染。翻页加载后，之前渲染的卡片不会被回收，翻到第 5 页时前 4 页的卡片（含封面）都还活着。

### 改动内容

```typescript
// 新增状态
const [visibleSonglistCount, setVisibleSonglistCount] = useState(15)

// 渲染改为分批
{songlists.slice(0, visibleSonglistCount).map((item, index) => {
  ...
})}

// 滚动到底部追加
onScroll={e => {
  ...
  if (contentOffset.y + layoutMeasurement.height >= contentSize.height - 500) {
    setVisibleSingerCount(prev => (prev < visibleSingers.length ? prev + 40 : prev))
    setVisibleSonglistCount(prev => (prev < songlists.length ? prev + 10 : prev))
  }
}}
```

**注意**：焦点邻居仍按 `songlists` 完整数组计算，`index` 不变，所以焦点逻辑不受影响。

### 预期效果

| 场景 | 之前 | 之后 |
|---|---|---|
| 首次进入歌单 Tab | 渲染全部（可能 50+ 张） | 渲染 15 张 |
| 翻到第 5 页 | 50+ 张全部挂载 | 逐步增加到实际需要的数量 |

### 验证方法

车机上：
1. 进入「音乐馆」→「歌单」子 Tab
2. 连续向下滚动多页
3. 观察是否越来越卡、白屏、封面加载失败
4. 快速返回顶部，看是否流畅

### 风险

| 风险 | 说明 |
|---|---|
| 滚动到底部才追加 | 快速滑动可能看到空白（已用 500px 提前量缓解） |

---

## v1.9.99 — 进度轮询统一协调

### 问题证据

**v1.9.97 的修复有漏洞。**

原修复：
```typescript
AppState.addEventListener('change', (state) => {
  isAppActive = state === 'active'
  if (!isAppActive) { clearUpdateTimeout(); return }
  ...
})
```

**漏洞**：`startUpdateTimeout()` 自己只检查 `isScreenOn`：

```typescript
const startUpdateTimeout = () => {
  if (!isScreenOn) return      // ← 只看屏幕，不看 App 是否在前台
  ...
}
```

**后果**：后台播放时一旦发生以下情况，定时器会被重新拉起：
- 切歌 → `handlePlay()` → `startUpdateTimeout()`
- 暂停再播 → `handlePlay()` → `startUpdateTimeout()`
- 改倍速 → `handleConfigUpdated()` → `startUpdateTimeout()`

**屏幕在后台是亮的，所以 `isScreenOn = true`，直接放行。修复失效。**

### 改动内容

**文件**：`src/core/init/player/playProgress.ts`

新增统一入口：

```typescript
const reconcileProgressPolling = () => {
  // 三个条件同时满足才轮询
  const shouldPoll = isAppActive && isScreenOn && playerState.isPlay
  if (!shouldPoll) {
    if (updateTimeout) flushProgressOnce()   // 停之前先存进度
    clearUpdateTimeout()
    return
  }
  startUpdateTimeout()
}
```

**所有事件都走这个入口**：

| 事件 | 原调用 | 现调用 |
|---|---|---|
| `handlePlay`（切歌/播放） | `startUpdateTimeout()` | `reconcileProgressPolling()` |
| `handlePause` | `clearUpdateTimeout()` | 保持不变（暂停确实要停） |
| `handleScreenStateChanged` | 条件判断 + start/clear | `reconcileProgressPolling()` |
| `AppState` 变化 | 条件判断 + start/clear | `reconcileProgressPolling()` |
| `handleConfigUpdated`（倍速） | `startUpdateTimeout()` | `reconcileProgressPolling()` |

**验证结果**：`startUpdateTimeout()` 现在全文件只剩 **1 处调用**（reconcile 内部），外部无法绕过。

### 预期效果

后台播放时，无论切歌、暂停再播、改倍速，**都不会重新启动进度轮询**。

### 验证方法

车机上：
1. 播放 → 切到高德 → **在后台用方向盘切歌** → 切回 ZL
2. 观察进度条位置是否正确
3. 后台停留 5 分钟后切回，看进度是否正常

### 风险

| 风险 | 说明 | 缓解 |
|---|---|---|
| 回前台进度不更新 | 极端时序下 AppState 事件丢失 | AppState 回前台时额外检查 `!isScreenOn` 并补一次 |

---

## v1.9.99 — 停轮询前保存进度

### 问题证据

**进度保存依赖 `getCurrentTime()`**：

```typescript
const getCurrentTime = () => {
  let id = playerState.musicInfo.id
  void getPosition().then(position => {
    setNowPlayTime(position)                    // 更新 UI
    if (settingState.setting['player.isSavePlayTime'] && !isTempPlay) {
      delaySavePlayInfo()                       // ← 顺便落盘
    }
  })
}
```

**停掉轮询 = 不再保存进度。**

用户切后台播 30 分钟再回来，进度会停在切后台那一刻。

### 改动内容

```typescript
const flushProgressOnce = () => {
  if (!playerState.isPlay) return
  if (!settingState.setting['player.isSavePlayTime']) return
  if (playerState.playMusicInfo.isTempPlay) return
  if (!playerState.playMusicInfo.listId) return
  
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
```

**触发时机**：只在「从需要轮询变成不需要」的瞬间（`if (updateTimeout) flushProgressOnce()`），后台期间仍然零读取。

### 预期效果

切后台前保存一次准确位置，之后后台期间不再读取，但退出时位置是准的。

### 验证方法

车机上：
1. 播放一首歌，记住进度（比如 1:30）
2. 切到高德，等 5 分钟
3. 切回 ZL，看进度条位置
   - **正确**：约 6:30（继续播放了 5 分钟）
   - **错误**：停在 1:30

### 风险

| 风险 | 说明 |
|---|---|
| 强杀/断电 | 无法保证回调运行，最多恢复到最后一次成功保存的位置 |

---

## 汇总对比

| 版本 | 改动 | 类型 | 预期收益 |
|---|---|---|---|
| **1.9.100** | Fresco 提前初始化 | **重大修复** | 图片内存减半（之前一直无效） |
| **1.9.100** | MyList 增量加载 | 性能 | 日常操作读取量 10 倍 → 1 倍 |
| **1.9.100** | History 歌单网格分批 | 性能 | 翻页不再累积挂载 |
| 1.9.99 | 进度轮询统一协调 | 修复 | 后台真正停止轮询 |
| 1.9.99 | 停轮询前保存进度 | 修复 | 后台播放进度不丢 |

## 未做但对方建议的

| 建议 | 我的判断 |
|---|---|
| 建立不依赖 ADB 的诊断页 | 增加复杂度，车机验证主要靠体感，暂缓 |
| 歌单网格改 FlatList 虚拟化 | 分批渲染已缓解，虚拟化改动大、风险高 |
| Tab 生命周期精细化管理 | 现有 TVTabMountGate 已做当前+上一页保留 |
| 启动依赖图重构 | 现有 init 链已并行化，再拆风险高 |
| Image.tsx memo 比较器补全 | **待做**，低风险 |

## 待验证项

- [ ] Fresco RGB_565 是否真的降低了内存（车机上观察）
- [ ] 封面是否有明显色带
- [ ] MyList 数量是否正确
- [ ] 后台切歌后进度是否正确
- [ ] History 歌单滚动是否更流畅

---

## v1.9.101 — Image.tsx memo 比较器补全

### 问题证据

**文件**：`src/components/common/Image.tsx` 第 99-104 行

```typescript
}, (prevProps, nextProps) => {
  return prevProps.url == nextProps.url &&
    prevProps.style == nextProps.style &&
    prevProps.nativeID == nextProps.nativeID &&
    prevProps.fallback === nextProps.fallback
})
```

**漏掉了三个属性**：`cache`、`resizeMode`、`onError`。

**后果**：同一个 URL 下如果只改了 `resizeMode`（cover → contain）或 `cache` 策略，
组件不会重新渲染，图片显示模式不会变 —— 表现为「改了属性但界面没反应」。

### 改动内容

```typescript
}, (prevProps, nextProps) => {
  return prevProps.url == nextProps.url &&
    prevProps.style == nextProps.style &&
    prevProps.nativeID == nextProps.nativeID &&
    prevProps.fallback === nextProps.fallback &&
    prevProps.cache == nextProps.cache &&
    prevProps.resizeMode == nextProps.resizeMode &&
    Boolean(prevProps.onError) === Boolean(nextProps.onError)
})
```

**注意**：`onError` 是回调，每次父组件渲染都可能是新函数引用。
直接比较引用会导致每次都重渲染（memo 失效），所以只比较「是否存在」。

### 预期效果

| 场景 | 之前 | 之后 |
|---|---|---|
| 同 URL，改 resizeMode | 不更新 | **正确更新** |
| 同 URL，改 cache 策略 | 不更新 | **正确更新** |
| 父组件重渲染（onError 新引用） | 不重渲染 | **仍不重渲染**（保持 memo 有效） |

### 风险

低。只影响「属性变化时是否重渲染」，不影响正常加载。

---

## v1.9.101 — QQ 自动同步后台静默

### 问题证据

**文件**：`src/core/qqAutoSync.ts` 第 48 行

```typescript
setInterval(() => { void run('interval') }, ALIVE_INTERVAL)   // 20 分钟
```

**问题**：无条件触发，后台也执行。车机场景是「音乐后台播放 + 高德前台导航」，
后台期间同步纯属浪费：用户看不到界面，网络请求还会和高德抢带宽/CPU。

### 改动内容

```typescript
setInterval(() => {
  if (AppState.currentState !== 'active') return
  void run('interval')
}, ALIVE_INTERVAL)
```

**回前台时会补一次**：`AppState` 的 `foreground` 分支已经存在（第 46 行）。

### 预期效果

后台期间不再发起 QQ 歌单同步请求。回前台时自动补同步。

### 风险

低。QQ 歌单变化不频繁，晚点同步完全没影响。

---

## v1.9.101 — 主题小时定时器全局化（重要）

### 问题证据

**文件**：`src/theme/tvTheme.ts` 原第 39-49 行

```typescript
const [hour, setHour] = useState(() => new Date().getHours())
useEffect(() => {
  if (mode !== 'auto') return
  const timer = setInterval(() => {
    setHour(prev => { ... })
  }, 60 * 1000)
  return () => clearInterval(timer)
}, [mode])
```

**问题**：`useTVTheme()` 被 **39 个组件**调用。

在「按时间」主题模式下，**39 个组件各自创建一个 60 秒定时器** ——
每分钟 39 次 JS 线程唤醒，只为检查小时数变没变。

验证：
```powershell
(Get-ChildItem src -Recurse -Include *.tsx,*.ts | Select-String 'useTVTheme\(\)').Count
# 39
```

### 改动内容

改成模块级单例 + `useSyncExternalStore`（与 `useDayNightScheme` 同一模式）：

```typescript
let currentHour = new Date().getHours()
const hourListeners = new Set<() => void>()
let hourTimer: ReturnType<typeof setInterval> | null = null

const checkHour = () => {
  const h = new Date().getHours()
  if (h === currentHour) return
  currentHour = h
  for (const listener of hourListeners) listener()
}

const subscribeHour = (listener: () => void) => {
  hourListeners.add(listener)
  if (hourTimer == null) {
    hourTimer = setInterval(checkHour, 60 * 1000)
  }
  return () => {
    hourListeners.delete(listener)
    if (hourListeners.size === 0 && hourTimer != null) {
      clearInterval(hourTimer)
      hourTimer = null
    }
  }
}

const getHourSnapshot = () => currentHour

export const useTVTheme = (): TVPalette => {
  const mode = useTVThemeMode()
  const systemScheme = useSystemColorScheme()
  const dayNightScheme = useDayNightScheme()
  const hour = useSyncExternalStore(subscribeHour, getHourSnapshot)
  const effective = resolveEffectiveTVTheme(mode, systemScheme, hour, dayNightScheme)
  return getTVPalette(effective === 'light')
}
```

### 预期效果

| 项目 | 之前 | 之后 |
|---|---|---|
| 定时器数量（auto 模式） | 39 个 | **1 个** |
| 每分钟 JS 唤醒 | 39 次 | **1 次** |
| 无人订阅时 | 定时器仍在跑 | **自动停止** |

### 风险

低。`useSyncExternalStore` 是 React 18 官方 API，与项目已有的 `useDayNightScheme` 同一模式。

**唯一注意**：定时器只在有订阅者时运行。如果所有组件都卸载（理论上不会），
小时数不会更新 —— 但下次挂载时 `getHourSnapshot()` 会读到模块级的 `currentHour`，
而这个值在首次订阅时会被 `checkHour` 校正。

---

## 未做项及原因

| 对方建议 | 我的判断 |
|---|---|
| `removeClippedSubviews` 改 true | **未做**。Preferences 页有 `scrollToItem` 依赖离屏项挂载（`onTVFocusChange` 触发），改了可能导致点击后滚动不到位置。列表已用 `windowSize=5`，收益不明确。 |
| 歌单网格改真 FlatList | **未做**。分批渲染已缓解主要问题，改 FlatList 需要处理焦点邻居计算、动态列数、`getItemLayout`，风险高收益不确定。 |
| 建立诊断页 | **未做**。用户主要靠体感验证，加诊断页增加复杂度且可能拖慢启动。 |
| Tab 生命周期精细化管理 | **部分已有**。`TVTabMountGate` 已做「当前+上一页保留」，`TVTabKeepAlive` 已用 `pointerEvents='none'` 隔离隐藏页。各页面已有 `tabActive`/`activeTab` 检查。 |
| 启动依赖图重构 | **未做**。`core/init/index.ts` 已做并行化（音源预热+播放器恢复后台跑），再拆需要改初始化顺序，风险高。 |
---

## v1.9.102 — 缓存无上限问题（内存优化）

### 问题证据

排查全项目 `new Map<string, ...>` 时发现三个**无上限缓存**：

| 文件 | 变量 | 原状态 |
|---|---|---|
| `src/core/songlist.ts` | `cache` | 无限增长 |
| `src/core/leaderboard.ts` | `cache` | 无限增长 |
| `src/core/tvSinger.ts` | `singerPageCache` | 无限增长 |

**后果**：用户浏览歌单/榜单/歌手越多，缓存越大。每个条目是**完整的列表数据**
（含每首歌的元信息、封面 URL、歌词 URL 等）。

车机可用内存只有 268 MB，浏览 50 个歌单后这些缓存可能占几十 MB。

### 改动内容

**统一加 LRU（最近最少使用）淘汰**：

```typescript
// songlist.ts
const MAX_CACHE_ENTRIES = 20

const touchCache = (key: string): CacheValue | undefined => {
  const value = cache.get(key)
  if (value === undefined) return undefined
  // 命中：移到末尾（标记为最近使用）
  cache.delete(key)
  cache.set(key, value)
  return value
}

const putCache = (key: string, value: CacheValue) => {
  if (cache.has(key)) cache.delete(key)
  cache.set(key, value)
  // 超出上限：淘汰最久未使用的（Map 的第一个）
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}
```

**各缓存上限**：

| 文件 | 上限 | 理由 |
|---|---|---|
| `songlist.ts` | 20 个歌单 | 用户近期访问的几个 |
| `songlist.ts`（内层分页） | 10 页 | 每页 30 首 = 300 首 |
| `leaderboard.ts` | 8 个榜单 | 榜单数量本来就少 |
| `tvSinger.ts` | 12 页歌手 | 每页 60 位 |

**原理**：`Map` 的迭代顺序就是插入顺序，所以「读命中时删除再插入」即可实现 LRU。

### 预期效果

| 场景 | 之前 | 之后 |
|---|---|---|
| 浏览 50 个歌单 | 缓存 50 个（持续增长） | **最多 20 个** |
| 长时间使用后内存 | 持续增长 | **稳定在上限** |

### 验证方法

车机上：
1. 连续浏览 10+ 个歌单
2. 再浏览 10+ 个榜单
3. 观察是否变卡（内存压力）
4. 返回之前看过的歌单，看是否能秒开（LRU 命中）

### 风险

| 风险 | 说明 | 缓解 |
|---|---|---|
| 返回旧页面需重新加载 | 超出上限的歌单被淘汰 | 上限 20 足够覆盖正常浏览 |
| 淘汰正在使用的缓存 | 极端情况下 | `listCache !== cache.get(listKey)` 已有守卫 |

---

## v1.9.102 — 排查结果：其他项已优化过

排查后发现以下几项**项目里已经做好了**，不需要改：

| 检查项 | 现状 |
|---|---|
| FlatList 的 `getItemLayout` | Detail/Queue/Search/Singer **都有** |
| `useProgress` 是否轮询 | **事件驱动**，不是轮询 |
| `TVHeroShelf` 进度订阅 | 已做**叶子订阅**，不会带动整页重渲染 |
| `themes.ts`（4036 行） | TV 模式下 `initTheme` **直接 return**，不加载 |
| `dataInit` 的 `musicSdkInit` | 已经是 `void`（不阻塞） |
| 启动预读 | 9 个 key 都是必需的 |
| `useBufferProgress` | 只在手机版页面用，TV 不用 |
| `usePlayerProgress` | **无人调用**（死代码） |

### 发现但未修的问题

| 问题 | 为什么没修 |
|---|---|
| `plugins/player/hook.ts` 的 `usePlayerProgress` 有轮询 | **无人调用**，是死代码。删了没收益，留着也没影响。 |
| `Preferences.tsx` 的 `scrollToItem` | 依赖 `onTVFocusChange`，触屏点击也会触发。不能改 `removeClippedSubviews`。 |
| `Home.tsx` 有 23 个 `useEffect` | 结构复杂但已优化（memo + 叶子订阅），拆分风险大于收益。 |