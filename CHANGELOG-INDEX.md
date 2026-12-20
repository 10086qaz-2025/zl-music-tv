# 车机版改动索引（供外部审阅）

> 本仓库是 [kaosZL/ZL_Musicos](https://github.com/kaosZL/ZL_Musicos) 的车机适配分支。
> 目标设备：吉利星瑞 2021 车机（NEUSOFT E01）。
>
> **当前版本**：v1.9.103

## 设备规格

| 项目 | 规格 |
|---|---|
| 系统 | Android 5.1（API 22） |
| CPU | MT6735 四核 ARMv7（32 位） |
| 内存 | 1921 MB 总，可用约 268 MB |
| 屏幕 | 1920×720 px，160 dpi（density 1.0） |
| 交互 | 纯触屏，无遥控器/D-pad |
| 方向盘 | 仅 `MEDIA_NEXT` / `MEDIA_PREVIOUS` / 音量（走 MediaSession） |
| 使用场景 | 音乐后台播放 + 高德前台导航 |

## 文档索引

| 文档 | 内容 |
|---|---|
| **[docs/对AI方案的逐项回应.md](docs/对AI方案的逐项回应.md)** | ⭐ **对方方案的逐项回应：改了什么、没改什么、为什么** |
| **[docs/CHANGES-P1-P2.md](docs/CHANGES-P1-P2.md)** | ⭐ **v1.9.97 → v1.9.100 的完整改动记录**（问题证据/改动/效果/验证/风险） |
| [docs/外部AI分析-优化总方案.md](docs/外部AI分析-优化总方案.md) | 外部 AI 提供的优化总方案（作为输入参考） |
| [docs/外部AI分析-分阶段任务书.md](docs/外部AI分析-分阶段任务书.md) | 外部 AI 提供的分阶段任务书 |
| [VERSIONS.md](VERSIONS.md) | 完整版本历史（v1.9.62 → 当前） |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | 上游开发文档 |

## 近期改动速览

### v1.9.103（当前）

| 改动 | 类型 | 说明 |
|---|---|---|
| **启动竞态修复** | 修复 | 用户点歌时清除 `restorePlayInfo`，防止被启动恢复覆盖 |

### v1.9.102

| 改动 | 类型 | 说明 |
|---|---|---|
| **歌单/榜单/歌手缓存加 LRU** | 内存 | 三个无上限 Map 改为 20/8/12 条上限 |

### v1.9.101

| 改动 | 类型 | 说明 |
|---|---|---|
| **Image.tsx memo 补全** | 修复 | 比较器漏了 cache/resizeMode/onError，属性变化不重渲染 |
| **QQ 自动同步后台静默** | 性能 | 20 分钟定时同步改为仅前台执行 |
| **主题小时定时器全局化** | 性能 | 39 个组件各建 60s 定时器 → 全局 1 个 |

### v1.9.100

| 改动 | 类型 | 说明 |
|---|---|---|
| **Fresco 提前初始化** | 重大修复 | 之前改 node_modules 源码无效（用的是 Maven AAR），改为在 `MainApplication.onCreate()` 提前调 `Fresco.initialize()`，RGB_565 才真正生效 |
| **MyList 增量加载** | 性能 | 加一首歌从重读 10 个歌单降到 1 个 |
| **History 歌单网格分批** | 性能 | 初始渲染 15 张，滚动追加 10 张 |

### v1.9.99

| 改动 | 类型 | 说明 |
|---|---|---|
| **进度轮询统一协调** | 修复 | v1.9.97 有漏洞：切歌会绕过前后台判断重新拉起定时器 |
| **停轮询前保存进度** | 修复 | 停轮询后进度不再保存，改为停止前主动存一次 |

### 更早的关键改动

| 版本 | 改动 |
|---|---|
| 1.9.98 | onCreate 补横屏兜底、歌名歌手按比例分配、快捷入口放大 |
| 1.9.97 | 后台停止进度轮询、停用方向键焦点 prop |
| 1.9.96 | 歌手网格分批渲染、首页网络请求延后 300ms |
| 1.9.94 | 封面 CDN 缩图、封面主色提取 |
| 1.9.91 | 图片 RGB_565（**实际无效**，v1.9.100 才修复） |

## 关键文件位置

| 功能 | 文件 |
|---|---|
| Fresco 配置 | `android/app/src/main/java/cn/toside/music/mobile/MainApplication.java` |
| 进度轮询 | `src/core/init/player/playProgress.ts` |
| 我的歌单 | `src/screens/TV/MyList.tsx` |
| 音乐馆 | `src/screens/TV/History.tsx` |
| 首页 | `src/screens/TV/Home.tsx` |
| 封面处理 | `src/core/tvListCoversLogic.ts` |
| 焦点容器 | `src/components/TV/Focusable.tsx` |

## 构建

```powershell
$env:JAVA_HOME='<jdk17>'
$env:GRADLE_USER_HOME='<gradle-home>'
$env:ANDROID_HOME='<android-sdk>'
$env:ANDROID_SDK_ROOT='<android-sdk>'

& android\gradlew.bat -p android assembleRelease `
    --no-daemon -PreactNativeArchitectures=armeabi-v7a
```

**输出**：`android/app/build/outputs/apk/release/zl-music-v<ver>-lulu-armeabi-v7a.apk`

## 重要提醒（给审阅者）

1. **`node_modules` 里的 Java 源码不参与编译**
   - `build.gradle` 用 `implementation("com.facebook.react:react-android")`，是 Maven AAR
   - 任何对 `node_modules/react-native/ReactAndroid/**/*.java` 的修改都不会进入 APK
   - 已验证：gradle 依赖树显示 `com.facebook.react:react-android -> 0.73.11`

2. **验证条件受限**
   - 无法提供 logcat / adb
   - 只能靠截图和主观体感
   - 任何需要 profiler 的结论都标为"待验证"

3. **不可用的验证方式**
   - 无法运行 `adb shell dumpsys meminfo`
   - 无法采集帧率数据

## 已知未解决问题

| 问题 | 状态 |
|---|---|
| 启动慢（用户体感 3-5 秒） | 部分优化，未根治 |
| 切 Tab 卡顿 | 未定位 |
| 内存约 230 MB | Fresco 修复后待观察 |
| APK 11.32 MB | 未优化（62 个 .so 占 3.87 MB） |

## 许可证

继承上游 ZL_Musicos 的 Apache-2.0 许可证。
