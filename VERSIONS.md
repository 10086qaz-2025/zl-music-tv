# ZL 音乐 车机版 — 版本历史与回滚指南

> 本文件由每版构建后追加维护。**要回滚到某个版本时，直接告诉 AI「回滚到 1.9.XX」即可。**
>
> 回滚方式：`git checkout v1.9.XX`（每个版本都有对应的 tag）

---

## 设备信息

| 项 | 值 |
|---|---|
| 车型 | 吉利星瑞 2021 |
| 车机 | NEUSOFT E01 |
| Android | 5.1 (API 22) |
| CPU | MT6735 四核 ARMv7 |
| 屏幕 | 1920×720 @160dpi（density 1.0） |
| 内存 | 1921 MB（常驻可用 ~268 MB） |
| **交互方式** | **纯触屏**（无遥控器、无 OK 键、无方向键） |

---

## 版本历史

### v1.9.92 — 桌面歌词长按/拖动修复

**桌面歌词长按太灵敏（用户反馈：车上手抖菜单就消失）**
- `tapSlop` 14f → **32f**（车机屏手抖就超 14px）
- 关键修复：长按**已触发后不再因移动而取消**
  ```java
  // 原来：只要位移超阈值就 removeCallbacks（即使菜单已弹出）
  // 现在：只有 !longPressTriggered 时才判断是否算拖动
  if (!longPressTriggered && (moveAccX >= tapSlop || moveAccY >= tapSlop)) {
    longPressHandler.removeCallbacks(longPressRunnable);
  }
  ```

**操作条跟随歌词移动**
- 新增 `syncActionBarPosition()`：拖动时重新定位操作条到歌词正上方
- 删除了拖动时无条件 `hideActionBar()`（原来一拖菜单就没了）

---

### v1.9.91 — 上游 1.9.36 优化对齐（部分）

**性能**
- `FrescoModule.java`：新增 `.setBitmapConfig(RGB_565)` — 封面内存减半（4MB → 125KB/张）

**Bug 修复**
- 推荐页播放按钮图标反了：`isPlay ? '▶' : '❚❚'` → `isPlay ? '❚❚' : '▶'`
- 桌面歌词两行：`LyricTextView` 是 `canvas.drawText` 手绘，`setMaxLines` 无效。
  新增 `isSingleLine` 字段，绘制前把 `\n`/`\r` 替换为空格
- 歌词窗口宽度上限 0.9 → 0.62 屏宽（解决拖动行程为 0 拖不动）
- 删除 `if (isLock) break;`（锁定态禁止拖动的残留）

**UI**
- 推荐页删除音效按钮及 `TVSoundEffectModal` 引用
- 歌名与歌手同一行（`titleRow` / `subtitleInline`）
- 长按选项改为绝对定位浮层下拉框（不再把页面顶开）
- 播放三键改图形：`◀◀` / `▶` `❚❚` / `▶▶`
- 按钮尺寸：48→56 高，字号 15→17
- 快捷卡片：74→92 高，标题 16.5→19，副标题 12.5→14.5

**已撤回（不适合触屏车机）**
- ❌ 上游「按 OK 键确认切页」— 车机无 OK 键，已恢复为点击即切页
- ❌ 上游「焦点回声拦截 250ms」— 触屏快速点击会丢失焦事件导致双高亮，已撤回

---

### v1.9.90 — 低配常驻 + 操作条重构

**低配模式**
- 设置页开关删除，改为常驻（`const lowPower = true` 4 处）
- 涉及 `TVAuroraBackdrop` / `TVEqualizerBars` / `Player` / `Settings`

**桌面歌词操作条**
- 拖动时立即收起（原来会停在原地不动）
- 轻点歌词收起操作条（原来只能等 8 秒超时）
- 五项按钮：上一首 / 暂停 / 下一首 / 字号 / 关闭歌词
- 按钮宽度改 `WRAP_CONTENT` + `paddingHorizontal 16dp`（原来固定 52dp 导致「关闭歌词」被截断）

**推荐页**
- 去掉重复的「播放中」（kicker 已有「正在播放」，subtitle 又拼一次）

---

### v1.9.89 — 列表性能 + 二维码修复

**性能**
- `MyList.tsx` 歌单卡片分批渲染（每批 12 个，滚动到底追加）
- `playProgress.ts` 进度刷新间隔 1000ms → 1500ms

**Bug 修复**
- 二维码弹层文字被裁：二维码 420→340dp，padding 28→18，gap 18→10
- 文案「手机与电视」→「手机与车机」

---

### v1.9.88 — 桌面歌词拖动修复

**Bug 修复**
- 歌词窗口宽度上限 0.9 → 0.62 屏宽（`maxX = maxWidth - width` 顶到 0 导致拖不动）
- 删除 `if (isLock) break;`

---

### v1.9.87 — 歌词居中 + 前后台穿透

**Bug 修复（歌词不居中，反复反馈 3 次以上）**
- `TVHeroLyricLine.tsx` 根因：`root` 有 `width:'100%'` 但没有 `alignItems`，
  外层 `lyricStage` 的 `alignItems:'center'` 只让 root 居中、管不到 root 内文字。
  修复：`root` 加 `alignItems:'center'`，`current`/`near` 加 `textAlign:'center'`

**桌面歌词**
- 前后台切换触摸能力：前台可触摸（长按呼出操作条），后台 `FLAG_NOT_TOUCHABLE` 完全穿透
- 新增 `LyricView.setAppForeground()` / `Lyric.setAppForeground()` / `LyricModule.getInstance()`
- `MainActivity` 新增 `onPause()` + `notifyLyricForeground()`
- 删除 🔒 解锁悬浮球（会挡住歌词和下层 UI）

**UI**
- 返回按钮：`minWidth 132`、`minHeight 52`、`paddingHorizontal 26`、`gap 10`
- 纯色背景：去掉专辑封面 `ImageBackground`，改 `ambientGlow` 纯色光晕（零图片解码）

---

### v1.9.86 — 横屏兜底

- `MainActivity.ensureLandscapeRendering()`：系统拒绝旋转时，手动把内容旋转 90°
- `onResume()` 重新确认横屏状态

---

### v1.9.85 — （内部版本，未单独发布）

### v1.9.84 — 横屏修复

- `src/theme/tv.ts` `getTVLayoutMetrics` 顶部加横竖屏归一化：
  `landscapeWidth = Math.max(width, height)` 等
- 根因：强制横屏的 Activity 重建可能报告竖屏 `Dimensions`，导致整个会话 `tvMetrics` 全错

### v1.9.83 及更早

- 1.9.76~1.9.82：启动优化（Hermes mmap、去加密、splash 修复、Tab 保活）
- 1.9.62~1.9.75：初始性能优化（Fresco 降采样、缓存、横屏适配）

---

## 关键文件索引

| 文件 | 作用 |
|---|---|
| `package.json` | `version` + `versionCode`（每次构建必须改） |
| `android/app/build.gradle` | `versionCodeOverride = versionCode * 1000 + abiIndex` |
| `src/theme/tv.ts` | `tvMetrics` 模块加载期常量，横屏归一化在这里 |
| `src/theme/tvPalette.ts` | 深/浅色板 |
| `src/components/TV/TVHeroShelf.tsx` | 首页 Hero 卡片（封面、歌词舞台、按钮容器） |
| `src/components/TV/TVHeroLyricLine.tsx` | 首页歌词三行（居中问题在此） |
| `src/screens/TV/Home.tsx` | 首页主体（按钮行、Tab、焦点） |
| `src/components/TV/tvFocusManager.ts` | 焦点引擎（触屏也会用，勿删） |
| `android/.../lyric/LyricView.java` | 桌面歌词悬浮窗（拖动、操作条、前后台） |
| `android/.../lyric/LyricTextView.java` | 歌词手绘（`canvas.drawText`，单行处理在此） |
| `android/.../MainActivity.java` | 横屏兜底、前后台通知 |

---

## 构建命令

```powershell
$z='I:\ZLDev\ZL_Musicos'
$env:PATH="I:\ZLDev\node;I:\ZLDev\git\cmd;$env:PATH"
$env:JAVA_HOME='I:\ZLDev\jdk17'
$env:GRADLE_USER_HOME='I:\ZLDev\gradle-home'
$env:ANDROID_HOME='I:\ZLDev\android-sdk'
$env:ANDROID_SDK_ROOT='I:\ZLDev\android-sdk'
& "$z\android\gradlew.bat" -p "$z\android" assembleRelease --no-daemon -PreactNativeArchitectures=armeabi-v7a
```

产物：`android/app/build/outputs/apk/release/zl-music-v<ver>-lulu-armeabi-v7a.apk`

类型检查：
```powershell
& 'I:\ZLDev\node\node.exe' "$z\node_modules\typescript\bin\tsc" --noEmit -p "$z\tsconfig.json"
```

---

## 重要约束

- **纯触屏车机**：不要引入 OK 键 / 方向键 / 遥控器相关交互
- `removeClippedSubviews={false}` 在 TV 列表是有意的（焦点环需要屏外项），用 `windowSize` / `maxRenderPerBatch` 限制
- `tv.lowPowerMode` 已常驻 `true`，不再有开关
- 桌面歌词是 `TYPE_APPLICATION_OVERLAY` 系统级悬浮窗
- 用户常用 **界面缩放 120%**，`tvSize`/`tvFont` 实际是 1.5× 基准值
