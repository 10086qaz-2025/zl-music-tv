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
