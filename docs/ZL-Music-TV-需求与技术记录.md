# ZL-Music TV（洛雪 lx-music-mobile 车机分支）需求与技术记录

> 本文件由开发者与 AI 助手在 2026-12 的迭代过程中整理，记录**为什么改**，配合 git 提交记录看**改了什么**。
> 包名 `cn.toside.music.mobile`，`IS_TV_BUILD=true` 强制走 TV UI（车机界面独立于手机界面）。

---

## 一、项目定位

- 基于开源项目 **lx-music-mobile（洛雪音乐助手）** 二次开发，产出**车机专用**版本。
- 目标设备：
  1. **车机**：Android 5.1 车规系统，32 位 ARM（armeabi-v7a），常见 1280×720 或 1024×600 屏；
  2. **手机横屏**：Redmi K80U（物理 1280×2772，TV 模式横屏），作为没有车机时的替代验证设备。
- 硬约束：
  - **只改车机那套 UI**（`src/screens/TV/*`、`src/components/TV/*`）。手机端界面不再维护。
  - 保持上游原有功能完整，只做增量，不删功能换编译速度。
  - 同签名可覆盖安装（升级不丢数据）。

---

## 二、需求清单与落地情况

| # | 需求 | 背景 | 落地版本 | 实现位置 |
|---|---|---|---|---|
| 1 | 设置页内「QQ音乐歌单」：登录 QQ 音乐并导入账号歌单 | 车机上不方便扫码/浏览器登录，希望 App 内直接登录 QQ 音乐、把账号歌单导入成「我的歌单」 | 1.9.37 | `android/.../qqmusic/QqLoginModule.java`、`src/core/qqMusic.ts`、`src/components/TV/TVQqMusicModal.tsx`、`src/screens/TV/Settings.tsx` |
| 2 | 界面按屏幕比例自适应（手机横屏与车机都完整显示） | 1280×720 版面在手机横屏上被裁切、显示不全 | 1.9.37 / 1.9.39 重算 | `src/theme/tv.ts` |
| 3 | 可手动调「界面字号」 | 小屏等比缩小后字太小，需要手动放大 | 1.9.37 | `src/theme/tvUiScale.ts`、`src/components/TV/TVText.tsx`、`src/screens/TV/Settings.tsx` |
| 4 | 手机锁定横屏 | 手机上竖屏进入 TV UI 版面错乱 | 1.9.37 | `android/app/src/main/AndroidManifest.xml`（`sensorLandscape`） |
| 5 | 歌单「直接播放整单」 | 原来只能进歌单详情逐首点，车机上遥控器操作太累 | 1.9.38 | `src/screens/TV/MyList.tsx`（长按 OK 弹菜单） |
| 6 | QQ 歌单**自动同步**（对标汽水音乐，不需手点） | 手动点「同步」才更新，体验差 | 1.9.39 首版 → 1.9.41 修根因 | `src/core/qqMusic.ts`、`src/core/qqAutoSync.ts`、`src/core/init/index.ts` |
| 7 | 推荐页快捷卡「我的收藏」换成「我的歌单」，并要有「播放列表」入口 | 想从首页一步进 QQ 歌单开播；播放列表入口缺失 | 1.9.39 | `src/screens/TV/tvPreferences.ts`、`src/core/init/index.ts`（一次性迁移）、`src/screens/TV/Home.tsx` |
| 8 | APK 加固 / 加密，防止被逆向、被同签名改包 | 担心改包分发 | 1.9.40 起 | `android/app/src/main/java/.../crypto/BundleCrypto.java`、`android/app/build.gradle`、`metro.config.js` |
| 9 | 换自有签名 | 上游 debug.keystore 是公开密钥，任何人可造同签名覆盖包 | 1.9.41 | `android/app/build.gradle`（`signingConfigs.release`）、`android/keystore.properties` |
| 10 | 不做卡密 / 不做联网授权校验 | 参考包（凉水音乐、气泡水 Pro）都带卡密，本版本自用不需要 | 全程 | — |

---

## 三、关键技术决策

### 3.1 为什么编译必须在本机 Windows（I 盘工具链）

云主机链路（10 余次失败后废弃）遇到的问题：CMake 缺失、maven 镜像不可达、`fs.inotify.max_user_watches` 上限导致 Metro ENOSPC、20 分钟进程被杀。

本机工具链全装在 I 盘：

| 组件 | 路径 |
|---|---|
| JDK 17 | `I:\ZLDev\jdk17` |
| Android SDK | `I:\ZLDev\android-sdk`（build-tools 34/35、platforms android-34/36、ndk 26.1.10909125、cmake 3.22.1） |
| Node 18 | `I:\ZLDev\node` |
| MinGit | `I:\ZLDev\git` |
| Gradle home / init 脚本 | `I:\ZLDev\gradle-home`（阿里云 4 仓库 + jitpack 前置） |
| 构建命令 | `cd android && gradlew.bat assembleRelease --no-daemon --max-workers=6 -x lint -x lintVitalRelease` |

- 全量构建约 14 分钟，增量约 7~9 分钟。
- 本地 `maven.google.com`、`github.com` 不稳定，靠 `init.gradle` 镜像 + git `insteadOf` 代理拉依赖。

### 3.2 为什么 QQ 歌单入口必须放在 `src/screens/TV/Settings.tsx`

第一版把入口加在手机端设置页 `src/screens/Home/Views/Setting/settings/Basic/QqMusic/index.tsx`，用户反馈「一个都没有」——因为车机渲染的是完全独立的一套 `src/screens/TV/Settings.tsx`，两套 UI 不共享组件。**这是本项目最容易踩的坑：改 TV 功能时永远先确认改的是 TV 那套文件。**

TV 设置页行序（1.9.37 起）：音源管理 → 音乐音质 → QQ音乐歌单 → 手机互联 → 缓存与存储 → 界面字号 → 应用更新。

### 3.3 横屏比例自适应的算法

`src/theme/tv.ts` 的 `getTVLayoutMetrics`：

```
logicalScale = min(longEdge / 1280, shortEdge / 720)
```

**关键**：必须用「长边对 1280、短边对 720」，**不能**用 `width/1280` 和 `height/720`——后者依赖调用瞬间的横竖方向，冷启动时窗口常还是竖的，会算出偏小的比例并把版面挤出屏幕。

- K80U 横屏（约 1008×465dp）：`min(0.787, 0.646)` ≈ 0.646，整版等比落在屏内；
- 1080p 车机 ≈ 1.2；720p ≈ 1.0；
- 小屏下限 0.42，字号单独保底（比版面比例略大），再用「界面字号」手动调。

### 3.4 QQ 歌单自动同步：三个版本的演进（重要教训）

- **1.9.39 首版失败**：拿本地 `userList` 里存的 `sourceListId` 去匹配已导入歌单。但 1.9.36/1.9.37 早期导入的记录里该字段可能为空，过滤后一条不剩，函数直接 `return 0`——表现就是「永远不自动同步，手点一下才有」。
- **1.9.41 修复**：改成和手动同步**同一条路径**——先 `fetchPlaylists(cookie)` 从 QQ 拉账号歌单列表，再对「已导入」的逐个 `resyncPlaylist()`。接口失败才退回本地记录兜底。
- **触发点**（`src/core/qqAutoSync.ts`）：冷启动 6 秒、App 回前台、常驻每 20 分钟；只有检测到某歌单歌曲数变化才弹一条 toast，其余静默。
- **节流**：10 分钟，且**只在同步成功后才记时间**，避免一次网络抖动把接下来 10 分钟锁死。

### 3.5 加密与加固（1.9.40 起）

对两个参考包逆向后的结论：

| | 凉水音乐 1.0 | 气泡水 Pro 1.1 | 本版本 |
|---|---|---|---|
| 业务代码位置 | dex 加密抽出（`assets/zoth/...bin` 2.2 MB）+ NMMP 壳 + VMP + so 改名分片 | Flutter `libapp.so`（Dart AOT 机器码） | Hermes 字节码 `index.android.bundle` |
| dex 混淆 | 壳保护 | 类名完全未混淆（`com.bubble.water.BubbleBrowser` 可读） | R8 |
| 完整性校验 | 有 | 无 | 有（AES-GCM tag） |
| 32 位车机支持 | 支持 | **只有 arm64，装不上 Android 5.1 车机** | 支持 armeabi-v7a |
| 卡密 | 有 | 有 | **无** |

**结论**：气泡水没有可照搬的「加密方式」——它的保护来自「用 Flutter 重写」，代价是丢弃 32 位；凉水的 NMMP 壳是为原生 App 设计，套 RN 极易误伤（RN 反射加载模块、SoLoader、QuickJS 自定义模块）。本项目业务代码 95% 在 JS 层，因此**只对 JS bundle 加密**，收益最大、风险最低。

实现：

- `android/app/build.gradle` 里注册独立任务 `zlEncryptReleaseBundle`（挂 `mergeReleaseAssets` 之前）。**必须是独立任务而非 `createBundle...doLast`**——JS 没改动时 `createBundleReleaseJsAndAssets` 会 UP-TO-DATE，`doLast` 不执行，密文就漏了。
- 格式：`"ZLB1" + 12 字节随机 IV + AES-256-GCM 密文(+16 字节 tag)`，原地替换 `index.android.bundle`。
- 运行期 `BundleCrypto.prepare()` 解密到 `filesDir/review_pack.bin`，由 `ReactNativeHost.getJSBundleFile()` 指过去；debug 包返回 `null` 走默认 asset 逻辑。
- 密钥由 Gradle 脚本和 Java 各存一半、分段拼接，`strings` 捞不到完整密钥。
- `metro.config.js` 的 `minifierConfig` 开了 `drop_console` / `drop_debugger`，release 包不泄露调试信息。
- 已验证：加密 3,290,104 → 3,290,136 字节，JVM 往返解密 SHA-256 与原 bundle 完全一致，Hermes magic `c6 1f bc 03` 保留。

**签名**：1.9.41 起改用自有密钥（`android/keystore.properties` + `android/app/zl-release.jks`，RSA 2048 / 100 年，SHA-256 `7AB9048E…9AC3`）。上游 `debug.keystore` 是公开密钥，任何人可造同签名覆盖包，这是原先最大的风险点。

---

## 四、构建与验证速查

```powershell
# 构建（I 盘工具链）
$env:JAVA_HOME='I:\ZLDev\jdk17'
$env:GRADLE_USER_HOME='I:\ZLDev\gradle-home'
$env:Path = "I:\ZLDev\jdk17\bin;I:\ZLDev\node;I:\ZLDev\git\cmd;" + $env:Path
cd I:\ZLDev\ZL_Musicos\android
.\gradlew.bat assembleRelease --no-daemon --max-workers=6 -x lint -x lintVitalRelease

# 成功判定：日志出现 BUILD SUCCESSFUL（不是 EXIT=0）
# 产物：android\app\build\outputs\apk\release\zl-music-v<ver>-lulu-{armeabi-v7a,universal}.apk

# 验签名
& 'I:\ZLDev\android-sdk\build-tools\35.0.0\apksigner.bat' verify --print-certs <apk>

# 验版本 / ABI
& 'I:\ZLDev\android-sdk\build-tools\35.0.0\aapt.exe' dump badging <apk>

# 验 bundle 是密文
# 解包后 assets/index.android.bundle 前 4 字节应为 ASCII "ZLB1"
```

版本号约定：`package.json` 的 `version` / `versionCode`，APK 内 `versionCode = versionCode * 1000 + abiCode`（armeabi-v7a=1，arm64=3，universal）。

已发布版本：1.9.36（279001）→ 1.9.37（280001）→ 1.9.38（281001）→ 1.9.39（282001）→ 1.9.40（283001）→ 1.9.41（284001）。

---

## 五、踩坑记录（勿重复）

1. **改错 UI**：车机是 `src/screens/TV/*`，手机是 `src/screens/Home/*`，两套完全独立。
2. **PowerShell 改中文源文件**：`Get-Content -Raw` + `Set-Content` 会把 UTF-8 读成 GBK 再写回，中文全变乱码且吞换行。正确做法是 `[IO.File]::ReadAllBytes` + `Encoding.UTF8.GetString` + `[IO.File]::WriteAllText(..., UTF8Encoding($false))`，或直接用编辑工具整文件写。
3. **云主机「快通道」不可用**：CLI 直出 bundle + zip 替换 + 重签，产出的包启动即崩（`RNCAsyncStorage ExceptionInInitializerError`）。必须走 Gradle 正规链路。
4. **Gradle 增量构建会跳过加密**：见 3.5，加密必须是独立任务。
5. **扫码导入打不开**：`http://<车机IP>:9527/?t=<token>`（`LanImportServer.java`，NanoHTTPD）打不开通常是手机与车机不在同一网段（车机走 4G）或热点 AP 隔离，不是 App bug。
6. **换签名后不能覆盖安装**：必须先卸载旧版（会清空本地歌单与设置，QQ 歌单需重新导入一次）。

---

## 六、已知未完成 / 待验证

- **车机实机从未验证过任何一版**（用户尚未反馈安装结果），32 位 + Android 5.1 的启动、遥控器焦点链、字体渲染都需要真机确认。
- 手机无法自测，横屏比例只能靠算法推导 + 用户反馈迭代。
- 「短按进歌单详情」是否正常未在真机验证（1.9.38 补了长按「▶ 直接播放整单」作为缓解）。
- 商用加固（360加固保 / 腾讯乐固）未接入，建议在本版本真机跑通后再考虑，加固后需重验 32 位与 5.1 启动。
- 内置音源脚本（`assets/script/*.js`）仍是明文，未做二进制容器封装（参考气泡水的 `molan_builtin.bin` 思路）。
