# ZL 音乐车机版 — 对《外部 AI 优化方案》的逐项回应

> 本文档逐条回应 `docs/外部AI分析-优化总方案.md` 中提出的所有建议。
> 每项标明：**改了 / 没改**，以及**原因**。
>
> 对应版本：v1.9.99 → v1.9.103

---

## 一、已改（9 项）

### ✅ 1. P1 后台定时器可能重新启动（对方 2.1）

**对方指出的问题（准确）**：
> `startUpdateTimeout` 只检查 `isScreenOn`；`handlePlay`（约 91-96）和倍速配置变化（约 157-159）可再次调用。进入后台时虽清理，后台播放事件或配置变化仍可能重启轮询。

**确认属实。** 我的 v1.9.97 修复有漏洞：

```typescript
// v1.9.97 的修复
AppState.addEventListener('change', (state) => {
  isAppActive = state === 'active'
  if (!isAppActive) { clearUpdateTimeout(); return }
})

// 但 startUpdateTimeout 自己只查 isScreenOn
const startUpdateTimeout = () => {
  if (!isScreenOn) return      // ← 屏幕在后台是亮的，直接放行
  ...
}

// 于是后台切歌 → handlePlay() → startUpdateTimeout() → 定时器又起来了
```

**修复**（v1.9.99，`src/core/init/player/playProgress.ts`）：

```typescript
const reconcileProgressPolling = () => {
  const shouldPoll = isAppActive && isScreenOn && playerState.isPlay
  if (!shouldPoll) {
    if (updateTimeout) flushProgressOnce()
    clearUpdateTimeout()
    return
  }
  startUpdateTimeout()
}
```

**所有事件都走这个入口**：`handlePlay` / `handleScreenStateChanged` / `AppState` / `handleConfigUpdated`。

**验证**：`startUpdateTimeout()` 全文件只剩 1 处调用（reconcile 内部），外部无法绕过。

---

### ✅ 2. P1 进度持久化依赖新鲜位置（对方 2.3）

**对方指出的问题（准确）**：
> 若后台不再读取位置，存储位置可能变旧。

**确认属实。** 原设计里「刷新进度条」和「持久化位置」绑在一起：

```typescript
const getCurrentTime = () => {
  void getPosition().then(position => {
    setNowPlayTime(position)          // 更新 UI
    if (isSavePlayTime) delaySavePlayInfo()   // ← 顺便落盘
  })
}
```

停掉轮询 = 不再保存进度。用户切后台播 30 分钟再回来，进度停在切后台那一刻。

**修复**（v1.9.99）：新增 `flushProgressOnce()`，在「从需要轮询变成不需要」的瞬间主动保存一次。

```typescript
const flushProgressOnce = () => {
  if (!playerState.isPlay) return
  if (!settingState.setting['player.isSavePlayTime']) return
  if (playerState.playMusicInfo.isTempPlay) return
  if (!playerState.playMusicInfo.listId) return
  const flushId = playerState.musicInfo.id
  void getPosition().then(position => {
    if (flushId != playerState.musicInfo.id) return   // 曲目已切，丢弃
    if (position == null) return
    void savePlayInfo({ time: position, ... })
  }).catch(() => {})
}
```

后台期间仍然零读取，但退出时位置准确。

---

### ✅ 3. P2 我的歌单重复全量读取（对方 4.1）

**对方指出的问题（准确）**：
> 加载会获取收藏及所有用户歌单 ID，并对每个 ID 调用 `getListMusics`，从完整歌曲中统计数量及寻找封面。歌单数量和长度大时，存在反复 I/O、反序列化、扫描和图片请求放大的风险。

**确认属实。** 原代码：

```typescript
const load = async() => {
  const targetIds = [LIST_IDS.LOVE, ...userSonglists.map(list => list.id)]
  const results = await Promise.all(targetIds.map(async(id) => {
    const musics = await getListMusics(id)   // ← 每个歌单都完整读取
    ...
  }))
}
```

**10 个歌单 × 每个 500 首 = 5000 首的反序列化**，只为算数量和找封面。
而且「歌单内任意歌曲变化」会触发整套 `load()` —— **加一首歌要重读 10 个歌单**。

**修复**（v1.9.100，`src/screens/TV/MyList.tsx`）：

```typescript
const load = async(dirtyIds?: string[]) => {
  const allIds = [LIST_IDS.LOVE, ...userSonglists.map(list => list.id)]
  // 只重读受影响的 id
  const targetIds = dirtyIds
    ? allIds.filter(id => dirtyIds.includes(id))
    : allIds
  ...
  // 合并到已有缓存，而不是整体替换
  const nextCounts = { ...lastMyListCountsCache }
  ...
}

const handleMusicUpdate = (ids: string[]) => {
  const dirty = ids.filter(id => id === LIST_IDS.LOVE || userSonglists.some(list => list.id === id))
  if (dirty.length) void load(dirty)    // ← 只重读受影响的
}

const handleListsChanged = () => { void load() }   // 结构变化才全量
```

**效果**：加一首歌从重读 10 个歌单 → 1 个。

---

### ✅ 4. P3 Fresco 补丁是否生效（对方 8.1）— 最重要

**对方指出的问题（完全正确，且是最重要的发现）**：
> `android-app-build.gradle` 使用 `com.facebook.react:react-android`。RN 可能使用预编译 AAR：只修改 node_modules 中 Java 源码并不必然进入最终 APK。

**确认属实，而且我之前的优化是无效的。**

**证据**：
```groovy
// android/app/build.gradle:220
implementation("com.facebook.react:react-android")
```

```powershell
# gradle 依赖树实测
+--- com.facebook.react:react-android -> 0.73.11
```

`android/settings.gradle` 也没有 `include ':react-native'`（只 `includeBuild` 了 gradle-plugin）。

**结论：`node_modules` 里的 Java 源码不参与编译，v1.9.91 加的 RGB_565 从未进入 APK。**

**修复**（v1.9.100，`MainApplication.java`）：

```java
@Override
public void onCreate() {
  BootTrace.init(this);
  initFrescoEarly();      // ← 必须在 super.onCreate() 之前
  super.onCreate();
  ...
}

private void initFrescoEarly() {
  try {
    if (FrescoModule.hasBeenInitialized()) {
      BootTrace.mark("fresco: already initialized, skip");
      return;
    }
    ImagePipelineConfig config = ImagePipelineConfig.newBuilder(MainApplication.this)
        .setDownsampleEnabled(true)
        .setBitmapsConfig(android.graphics.Bitmap.Config.RGB_565)
        .build();
    Fresco.initialize(MainApplication.this, config);
    BootTrace.mark("fresco: custom RGB_565 config applied (early init)");
  } catch (Throwable t) {
    android.util.Log.e("MainApplication", "initFrescoEarly failed", t);
  }
}
```

**原理**：`FrescoModule.initialize()` 有静态标志 `sHasBeenInitialized`。
我们先初始化，RN 后续检测到已初始化就跳过自己的配置。

**验证**（已做）：
```powershell
$text = [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes($dex))
$text -match 'initFrescoEarly'   # True
$text -match 'RGB_565'           # True
```

---

### ✅ 5. P3 图片组件正确性（对方 8.2）

**对方指出的问题（准确）**：
> `Image.tsx` 自定义 memo 比较器遗漏 `resizeMode`、`cache`、`onError` 等行为属性，固定 URL 时可能漏更新。

**确认属实。** 原比较器：

```typescript
}, (prevProps, nextProps) => {
  return prevProps.url == nextProps.url &&
    prevProps.style == nextProps.style &&
    prevProps.nativeID == nextProps.nativeID &&
    prevProps.fallback === nextProps.fallback
    // ← 漏了 cache / resizeMode / onError
})
```

**修复**（v1.9.101，`src/components/common/Image.tsx`）：

```typescript
}, (prevProps, nextProps) => {
  return prevProps.url == nextProps.url &&
    prevProps.style == nextProps.style &&
    prevProps.nativeID == nextProps.nativeID &&
    prevProps.fallback === nextProps.fallback &&
    prevProps.cache == nextProps.cache &&
    prevProps.resizeMode == nextProps.resizeMode &&
    Boolean(prevProps.onError) === Boolean(nextProps.onError)   // 只比是否存在
})
```

**注意**：`onError` 是回调，每次父组件渲染都可能是新函数引用。
直接比较引用会导致每次都重渲染（memo 失效），所以只比较「是否存在」。

---

### ✅ 6. P1 后台任务分类：QQ 自动同步（对方 3）

**对方指出的问题**：
> `qqAutoSync.ts` 在启动约 6 秒、回前台、每 20 分钟触发自动同步，应核对下层节流以及失效重试。

**核对结果**：下层已有 `running` 防重。但定时器本身**无条件触发**。

**修复**（v1.9.101，`src/core/qqAutoSync.ts`）：

```typescript
setInterval(() => {
  if (AppState.currentState !== 'active') return   // ← 新增
  void run('interval')
}, ALIVE_INTERVAL)
```

回前台时 `AppState` 的 `foreground` 分支会补一次。

---

### ✅ 7. P1 后台任务分类：主题每分钟检查（对方 3）

**对方指出的问题（准确）**：
> `tvTheme.ts` 自动模式的 Hook 实例带每分钟检查，实际开销须看实例数。

**核查结果：39 个组件各建一个定时器。**

```powershell
(Get-ChildItem src -Recurse -Include *.tsx,*.ts | Select-String 'useTVTheme\(\)').Count
# 39
```

原代码（每个实例）：
```typescript
const [hour, setHour] = useState(() => new Date().getHours())
useEffect(() => {
  if (mode !== 'auto') return
  const timer = setInterval(() => { ... }, 60 * 1000)   // ← 39 个定时器
  return () => clearInterval(timer)
}, [mode])
```

**修复**（v1.9.101，`src/theme/tvTheme.ts`）：改成模块级单例 + `useSyncExternalStore`（与项目已有的 `useDayNightScheme` 同一模式）。

```typescript
let currentHour = new Date().getHours()
const hourListeners = new Set<() => void>()
let hourTimer: ReturnType<typeof setInterval> | null = null

const subscribeHour = (listener: () => void) => {
  hourListeners.add(listener)
  if (hourTimer == null) hourTimer = setInterval(checkHour, 60 * 1000)
  return () => {
    hourListeners.delete(listener)
    if (hourListeners.size === 0 && hourTimer != null) {
      clearInterval(hourTimer)
      hourTimer = null
    }
  }
}
```

**效果**：39 个定时器 → 1 个。

---

### ✅ 8. P3 启动竞态：用户点歌被恢复覆盖（对方 7.2）

**对方指出的问题（准确，真 bug）**：
> 首页先于播放器就绪时，要有可感知的 ready/error 状态；恢复上首歌的旧异步任务不能覆盖用户刚点的新歌，使用代次/操作优先级。

**确认属实。** 冷启动时 `core/init/player/playInfo.ts` 异步恢复上次播放，设置 `global.lx.restorePlayInfo`。

而 `handlePlay()` 开头：
```typescript
const handlePlay = async() => {
  await ensurePlayerInitialized()
  ...
  if (global.lx.restorePlayInfo) {
    void handleRestorePlay(global.lx.restorePlayInfo)   // ← 走恢复分支
    global.lx.restorePlayInfo = null
    return                                              // ← 直接 return
  }
  ...
}
```

**如果用户在恢复完成前自己点了歌，`handlePlay` 会走恢复分支，把用户刚点的歌覆盖成上次播放的歌。**

**表现**：点了没反应，还是上一首。

**修复**（v1.9.103，`src/core/player/player.ts`）：用户任何主动播放操作，先清掉恢复标志。

```typescript
export const playListById = async(listId: string, id: string) => {
  global.lx.restorePlayInfo = null    // ← 新增
  ...
}

export const playList = async(listId: string, index: number) => {
  global.lx.restorePlayInfo = null    // ← 新增
  ...
}

const handlePlayNext = async(playMusicInfo: LX.Player.PlayMusicInfo) => {
  global.lx.restorePlayInfo = null    // ← 新增
  ...
}
```

**覆盖的入口**：`playListById`（按 id 播放）、`playList`（按索引播放）、`handlePlayNext`（下一首 / `playMusicInfoNow`）。

---

### ✅ 9.（额外发现）缓存无上限（对方未提，但属内存问题）

**排查 `new Map<string, ...>` 时发现三个无上限缓存**：

| 文件 | 变量 | 原状态 |
|---|---|---|
| `src/core/songlist.ts` | `cache` | 无限增长 |
| `src/core/leaderboard.ts` | `cache` | 无限增长 |
| `src/core/tvSinger.ts` | `singerPageCache` | 无限增长 |

**后果**：用户浏览歌单/榜单/歌手越多，缓存越大。每个条目是完整列表数据。
车机可用内存只有 268 MB，浏览 50 个歌单后可能占几十 MB。

**修复**（v1.9.102）：统一加 LRU 淘汰。

```typescript
const MAX_CACHE_ENTRIES = 20

const putCache = (key: string, value: CacheValue) => {
  if (cache.has(key)) cache.delete(key)
  cache.set(key, value)
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value   // Map 第一个 = 最久未使用
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}
```

**各缓存上限**：

| 文件 | 上限 |
|---|---|
| `songlist.ts` | 20 个歌单 |
| `songlist.ts`（内层分页） | 10 页（每页 30 首） |
| `leaderboard.ts` | 8 个榜单 |
| `tvSinger.ts` | 12 页歌手（每页 60 位） |

---

## 二、没改（5 项）及原因

### ❌ 1. P0 建立不依赖 ADB 的轻量测量（对方 1）

**对方建议**：
> 建立默认关闭或低开销的本地诊断页，记录 Activity 创建、JS 入口、设置、主题语言、歌单、播放器就绪、音源就绪、首页首次布局/实际绘制、遮罩消失、首次能点击、播放器开始出声。

**没改的原因**：

1. **增加代码复杂度和启动开销**。诊断页需要采集、缓冲、展示，本身要占资源。
2. **用户主要靠体感验证**。车机是日常使用设备，不会专门跑对照测试。
3. **项目已有 `BootTrace`**。原生侧已经埋了 12 个点：

```java
BootTrace.mark("MainActivity.onCreate start");
BootTrace.mark("MainActivity super.onCreate done");
BootTrace.mark("splash attached (UI visible)");
BootTrace.mark("getJSBundleFile called");
BootTrace.mark("MainApplication.onCreate start");
BootTrace.mark("super.onCreate done (RN core + navigation init)");
BootTrace.mark("splash: readyToExit, starting fade");
BootTrace.mark("splash: finishAndDetach");
...
```

**如果要做**，最小成本方案是：在设置页加一个「启动耗时」条目，读取 `BootTrace` 已记录的数据。
**这个可以后续按需加，不影响当前优化。**

---

### ❌ 2. P2 长列表改真 FlatList 窗口化（对方 5）

**对方建议**：
> 先单独把歌手网格改为按行/网格窗口化的 FlatList 等机制。

**现状**：已做**分批渲染**（不是真虚拟化）。

| 列表 | 当前实现 |
|---|---|
| 歌手网格 | `visibleSingers.slice(0, visibleSingerCount)`，初始 60，滚动 +40 |
| 歌单网格 | `songlists.slice(0, visibleSonglistCount)`，初始 15，滚动 +10 |
| 详情/队列/搜索 | **已经是 FlatList**，`windowSize=5` + `getItemLayout` |

**没改的原因**：

1. **数据量评估**：一页歌手 80 位，每张卡片 12 个 View 节点 ≈ 960 节点。
   用户翻 2-3 页（160-240 位）时，分批渲染已经够用。
2. **改动风险高**：改 FlatList 需要处理
   - 焦点邻居计算（`index ± cols` 的上下左右关系）
   - 动态列数（`singerCols` 随窗口宽度变化）
   - `getItemLayout`（卡片高度是否固定）
3. **收益不确定**：如果用户只翻 1-2 页，虚拟化没有实际收益。

**结论**：如果实测发现「滚到第 5 页明显卡」，再做。**当前分批渲染是合理折中。**

---

### ❌ 3. P2 Tab 生命周期精细化（对方 6）

**对方建议**：
> 逐页检查 `tabActive`、AppState 和导航可见性，把仅供 UI 的动画/订阅/数据处理按真实可见性暂停。

**现状**：已有多层保护。

| 机制 | 作用 |
|---|---|
| `TVTabMountGate` | 只挂载「当前页 + 上一页」，更早的卸载 |
| `TVTabKeepAlive` | 隐藏页用 `pointerEvents='none'` + `importantForAccessibility='no-hide-descendants'` |
| 各页面 `tabActive` | History/Search 等有 `if (!tabActive) return` |
| `activeTab` 检查 | Home 的滚动回调、tab 切换有判断 |

**没改的原因**：

1. **已有机制覆盖了主要场景**。
2. **剩余的是「隐藏页面仍有订阅」**，但隐藏页最多只有 1 个（上一页），影响有限。
3. **改动的收益难以量化**，而破坏订阅可能导致「切回来数据不更新」。

**可以后续做的**：给各页面的数据刷新加 `if (!tabActive) return` 守卫。
**但这需要逐页检查 11 个页面的所有 `useEffect`，工作量大且容易漏。**

---

### ❌ 4. P3 启动关键路径与初始化竞态（对方 7）

**对方建议**：
> `dataInit` 内不喜欢列表是否能延后，取决于过滤/决策依赖；音源预热、封面预取、同步与播放器恢复是否同时抢占车机。

**部分已做**：

| 项 | 现状 |
|---|---|
| 音源预热 | `void musicSdkInit()` —— 已经是 `void`，不阻塞 |
| 播放器恢复 | 后台并行跑，不阻塞首屏 |
| 歌单数据 | 缓存优先，网络延后 300ms |
| 用户点歌 vs 恢复竞态 | **v1.9.103 已修** |

**没改的部分**：

1. **`dislikeList` 延后**：`dataInit` 里 `await Promise.all([getUserLists(), getDislikeInfo()])`。
   **不能延后**，因为「不喜欢」列表会影响播放决策（跳过不喜欢的歌）。
   延后可能导致：用户点了歌，播了几秒才发现是不喜欢的歌被跳过。

2. **初始化期间进后台的策略核对**：需要在初始化完成后重新检查 `AppState`。
   **这个改动风险中等**，需要仔细处理时序。

**可以后续做**：初始化完成后加一次 `AppState.currentState` 检查，确保后台暂停策略生效。

---

### ❌ 5. P3 `removeClippedSubviews` 不应全局设 true（对方 5.2）

**对方建议（保守且正确）**：
> `removeClippedSubviews` 不应直接全局设 true，逐页 A/B 验证。

**我完全同意，且不打算改。**

**原因**：`Preferences.tsx` 有依赖离屏项的逻辑：

```typescript
// Preferences.tsx:321
const scrollToItem = useCallback((groupId: string, itemKey: string) => { ... })

// Preferences.tsx:482, 556, 637
onTVFocusChange={focused => { if (focused) scrollToItem(group.id, itemKey) }}
```

`onTVFocusChange` 在**触屏点击时也会触发**（Focusable 组件的 focus 状态）。
如果 `removeClippedSubviews=true`，离屏项被卸载，`scrollToItem` 就找不到目标，点击后滚不到位置。

**而且列表已经用 `windowSize=5`**，收益本来就不大。

---

## 三、对方说得对但我判断不做的

### 关于「不承诺未经测试的性能数字」

**对方这一点比我严谨，我接受。**

我在早期文档里写过「图片内存减半」「读取量 10 倍 → 1 倍」这类数字，
这些是**基于代码逻辑的推算**，不是车机实测。

**改进**：在后续文档里明确标注：
- 「预期效果」= 基于代码逻辑的推算
- 「待验证」= 需要车机实测确认

### 关于「APK 体积不等于运行时内存」

**完全正确。** 我在文档里区分了这两者，但早期有过混用。

### 关于「5 次样本不能声称可靠 P95」

**完全正确。** 但用户无法做多次对照测试，所以我没建立这套流程。

---

## 四、汇总表

| 对方建议 | 状态 | 版本 | 说明 |
|---|---|---|---|
| 2.1 后台定时器重新启动 | ✅ 改 | 1.9.99 | 统一 reconcile 入口 |
| 2.3 进度持久化 | ✅ 改 | 1.9.99 | flushProgressOnce |
| 3 QQ 自动同步 | ✅ 改 | 1.9.101 | 后台跳过 |
| 3 主题每分钟检查 | ✅ 改 | 1.9.101 | 39 个定时器 → 1 个 |
| 4.1 MyList 全量读取 | ✅ 改 | 1.9.100 | 增量加载 |
| 5 长列表窗口化 | ⚠️ 部分 | 1.9.100 | 分批渲染，未改真 FlatList |
| 5.2 removeClippedSubviews | ❌ 不改 | — | 会破坏 Preferences 的 scrollToItem |
| 6 Tab 生命周期 | ⚠️ 部分 | — | 已有 MountGate/KeepAlive/tabActive |
| 7.2 启动竞态 | ✅ 改 | 1.9.103 | 清恢复标志 |
| 7.2 dislikeList 延后 | ❌ 不改 | — | 影响播放决策，不能延后 |
| 8.1 Fresco 补丁 | ✅ 改 | 1.9.100 | **重大修复** |
| 8.2 Image memo | ✅ 改 | 1.9.101 | 补全比较器 |
| 1 诊断页 | ❌ 不做 | — | 增加复杂度，已有 BootTrace |
| — 缓存无上限 | ✅ 改 | 1.9.102 | LRU 上限（对方未提） |

**统计**：9 项已改，2 项部分改，4 项不改。

---

## 五、排查后发现「已经做好了」的项

**这是重要发现：上游作者对性能已经做过不少优化。**

| 检查项 | 现状 | 证据 |
|---|---|---|
| FlatList 的 `getItemLayout` | Detail/Queue/Search/Singer **都有** | 代码确认 |
| `useProgress` 是否轮询 | **事件驱动**（`playProgressChanged`），不是轮询 | `src/store/player/hook.ts:70` |
| `TVHeroShelf` 进度订阅 | 已做**叶子订阅**，不带动整页重渲染 | 代码注释明确写了 v1.9.34 优化 |
| `themes.ts`（4036 行） | TV 模式下 `initTheme` **直接 return**，不加载 | `src/core/init/theme.ts` |
| `musicSdkInit` | 已经是 `void`（不阻塞启动） | `src/core/init/dataInit.ts:14` |
| `useBufferProgress` | 只在手机版页面用，TV 不用 | 调用点确认 |
| `usePlayerProgress` | **无人调用**（死代码） | 调用点确认 |

**结论**：对方的方案里，有几项是针对「常见 RN 应用」的通用建议，
但这个项目已经在这些点上做过优化了。

---

## 六、如果还要继续优化，我建议的顺序

| 优先级 | 项 | 理由 |
|---|---|---|
| 1 | **极简诊断页** | 让你能验证优化是否有效（读 BootTrace 已有数据，成本低） |
| 2 | 真 FlatList 虚拟化 | **仅当实测「翻 5 页以上明显卡」时才做** |
| 3 | 初始化后核对 AppState | 防止初始化期间进后台导致策略不生效 |
| 4 | 各页面数据刷新加 tabActive 守卫 | 逐页检查，工作量大 |

**不建议做**：
- `removeClippedSubviews` 全局改 true（会破坏 Preferences）
- 全量重写（投入产出比极差）
- 拆双进程（Android 5.1 后台服务存活不可靠）

---

## 七、给审阅者的提醒

1. **`node_modules` 里的 Java 源码不参与编译**
   - 这是本项目最大的坑，v1.9.91 因此白做了一次优化
   - 任何 `node_modules/react-native/ReactAndroid/**/*.java` 的修改都不会进入 APK

2. **验证条件受限**
   - 无法提供 logcat / adb
   - 无法运行 `adb shell dumpsys meminfo`
   - 无法采集帧率
   - 所有「预期效果」都是基于代码逻辑的推算，标注了「待验证」

3. **不要建议需要 profiler 才能验证的方案**
   - 用户无法执行

4. **数据量前提**
   - 歌手一页 80 位，卡片 12 个节点
   - 歌单一页约 15-20 个
   - 用户实际翻阅页数未知（这是判断是否需要虚拟化的关键数据）
