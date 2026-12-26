package cn.toside.music.mobile.utils;

import cn.toside.music.mobile.BuildConfig;
import cn.toside.music.mobile.MainActivity;
import cn.toside.music.mobile.TVSplashPrefs;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Rect;
import android.net.Uri;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.app.UiModeManager;
import android.os.Build;
import android.util.Log;
import android.view.Window;
import android.view.WindowManager;
import android.view.View;

import androidx.core.app.LocaleManagerCompat;
import androidx.core.content.FileProvider;
import androidx.core.os.LocaleListCompat;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.bridge.WritableNativeArray;
import com.facebook.react.uimanager.NativeViewHierarchyManager;
import com.facebook.react.uimanager.UIBlock;
import com.facebook.react.uimanager.UIManagerModule;

import java.io.File;
import java.util.Locale;
import java.util.Objects;

import android.graphics.Bitmap;
import android.graphics.Color;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;

public class UtilsModule extends ReactContextBaseJavaModule {
  private final ReactApplicationContext reactContext;

  private int listenerCount = 0;

  UtilsEvent utilsEvent;

  UtilsModule(ReactApplicationContext reactContext) {
    super(reactContext);
    this.reactContext = reactContext;
    utilsEvent = new UtilsEvent(reactContext);
    registerScreenBroadcastReceiver();
  }

  @Override
  public String getName() {
    return "UtilsModule";
  }

  /**
   * 车机（v1.9.114）：取图片主色（播放页动态背景用）。
   *
   * 【v1.9.113 及之前的问题（外部审查指出，已核实）】
   *
   * 1. 没有缓存 —— 每次换歌、每次重进播放页都重新下载整张封面。
   *    同一首歌来回切换会反复下载同一个 URL。
   *
   * 2. 下载无字节上限 —— `while ((n = in.read(buf)) > 0) bos.write(...)`
   *    会把整个响应读进内存。封面如果是 2MB，就是 2MB 堆分配。
   *
   * 3. 先完整解码再缩小 —— `decodeByteArray` 解出原始尺寸位图
   *    （1000x1000 ARGB_8888 = 4MB），再 createScaledBitmap 到 32x32。
   *    中间那 4MB 是纯浪费，低内存车机上很容易触发 GC 甚至 OOM。
   *
   * 4. 每请求新建 Thread —— 快速切歌会产生多个并发线程同时下载+解码。
   *
   * 【本版改动】
   *
   * - 加有界 LRU 缓存（16 条），同 URL 直接返回，不重复下载
   * - 流式读取加字节上限（MAX_BYTES），超限放弃
   * - 用 inJustDecodeBounds 先读尺寸，算 inSampleSize 后再解码
   *   （目标 64px，比 32px 略大以保留采样精度，解码后仍缩到 32）
   * - 用固定大小线程池替代 new Thread，限制并发
   * - 用 try/finally 确保连接和流关闭
   *
   * 【风险控制】
   * 失败一律 resolve(null)，调用方 buildAuroraPalette 会回退默认配色，
   * 不影响播放、不影响封面显示本身（封面走 Fresco，与此无关）。
   */
  @ReactMethod
  public void getDominantColor(String imageUrl, Promise promise) {
    if (imageUrl == null || imageUrl.isEmpty()) {
      promise.resolve(null);
      return;
    }
    // 命中缓存直接返回，不下载
    String cached;
    synchronized (dominantColorCache) { cached = dominantColorCache.get(imageUrl); }
    if (cached != null) {
      promise.resolve(cached);
      return;
    }
    try {
    COLOR_EXECUTOR.execute(() -> {
        try {
          String result = computeDominantColor(imageUrl);
          if (result != null) putDominantColorCache(imageUrl, result);
          promise.resolve(result);
        } catch (Throwable t) {
          promise.resolve(null);
        }
      });
    } catch (java.util.concurrent.RejectedExecutionException rejected) {
      // 队列满（慢网 + 快速切歌）。
      // 必须在这里 resolve，否则 JS 侧的 .then() 永远不回调，
      // 播放页的动态背景会卡在「取色中」状态。
      android.util.Log.w("UtilsModule", "getDominantColor: queue full, fallback to default");
          promise.resolve(null);
    }
  }

  // 主色缓存：16 条足够覆盖「当前歌 + 来回切几首」，不会无限增长
  private static final int DOMINANT_CACHE_MAX = 16;
  private static final java.util.LinkedHashMap<String, String> dominantColorCache =
      new java.util.LinkedHashMap<String, String>(DOMINANT_CACHE_MAX, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(java.util.Map.Entry<String, String> eldest) {
          return size() > DOMINANT_CACHE_MAX;
        }
      };

  private static void putDominantColorCache(String url, String color) {
    synchronized (dominantColorCache) {
      dominantColorCache.put(url, color);
    }
  }


  // 车机（v1.9.115）：固定 2 线程 + **有界**等待队列。
  //
  // 【v1.9.114 的问题（外部审查指出，已核实）】
  // Executors.newFixedThreadPool(2) 只限制「同时执行数」，
  // 它的等待队列是**无界**的 LinkedBlockingQueue。
  // 慢网 + 快速切歌时，旧取色任务会一直排队，
  // 而且每个任务都持有 URL / Promise 引用，队列越长占用越多。
  //
  // 【现在】显式构造 ThreadPoolExecutor：
  //   核心 2 线程 / 最大 2 线程 / 队列上限 8 / 超出直接拒绝
  // 拒绝时由调用方 resolve(null) —— 回退默认配色，绝不留下 pending 的 Promise。
  private static final java.util.concurrent.ExecutorService COLOR_EXECUTOR =
      new java.util.concurrent.ThreadPoolExecutor(
          2, 2,
          30L, java.util.concurrent.TimeUnit.SECONDS,
          new java.util.concurrent.ArrayBlockingQueue<Runnable>(8),
          // 用 AbortPolicy（默认）：队列满时抛 RejectedExecutionException，
          // 由调用方捕获并 resolve(null)。
          //
          // 【为什么不用 DiscardOldestPolicy】它会悄悄丢弃最老的任务，
          // 那个任务的 Promise 就永远 pending，JS 侧 .then() 永不回调。
          // 审查特别警告过这一点。
          new java.util.concurrent.ThreadPoolExecutor.AbortPolicy());

  // 单张封面最多读 2MB，超了就当失败（正常封面远小于这个值）
  private static final int COLOR_MAX_BYTES = 2 * 1024 * 1024;

  /** 实际计算主色。任何失败返回 null，由调用方兜底。 */
  private static String computeDominantColor(String imageUrl) {
    java.net.HttpURLConnection conn = null;
    java.io.InputStream in = null;
    android.graphics.Bitmap bmp = null;
    try {
      java.net.URL url = new java.net.URL(imageUrl);
      conn = (java.net.HttpURLConnection) url.openConnection();
      conn.setConnectTimeout(6000);
      conn.setReadTimeout(8000);
      conn.setRequestProperty("User-Agent", "Mozilla/5.0");
      int code = conn.getResponseCode();
      if (code != 200) return null;

      // 有上限地读入内存，避免大图把堆撑爆
      in = conn.getInputStream();
      java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
      byte[] buf = new byte[8192];
      int n;
      int total = 0;
      while ((n = in.read(buf)) > 0) {
        total += n;
        if (total > COLOR_MAX_BYTES) {
          android.util.Log.w("UtilsModule", "getDominantColor: image exceeds " + COLOR_MAX_BYTES + " bytes, skip");
          return null;
        }
        bos.write(buf, 0, n);
      }
      byte[] data = bos.toByteArray();

      // 先只读尺寸，算好 inSampleSize 再解码 —— 避免完整解码出几 MB 的位图
      android.graphics.BitmapFactory.Options bounds = new android.graphics.BitmapFactory.Options();
      bounds.inJustDecodeBounds = true;
      android.graphics.BitmapFactory.decodeByteArray(data, 0, data.length, bounds);
      if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;

      // 目标解码尺寸 64px，足够采样 32x32，又不会分配大内存
      int target = 64;
      int sample = 1;
      while ((bounds.outWidth / sample) > target * 2 || (bounds.outHeight / sample) > target * 2) {
        sample *= 2;
      }

      android.graphics.BitmapFactory.Options opts = new android.graphics.BitmapFactory.Options();
      opts.inSampleSize = sample;
      opts.inPreferredConfig = android.graphics.Bitmap.Config.ARGB_8888;
      bmp = android.graphics.BitmapFactory.decodeByteArray(data, 0, data.length, opts);
      if (bmp == null) return null;

      // 缩到 32x32 做采样（此时源图已经很小，这一步开销可忽略）
      android.graphics.Bitmap small = android.graphics.Bitmap.createScaledBitmap(bmp, 32, 32, true);
      if (small != bmp) {
        bmp.recycle();
        bmp = small;
      }

      // HSV 分桶：跳过近黑/近白，取「饱和度×数量」加权最高的桶
      int[] best = {0, 0, 0, 0};
      long bestScore = -1;
      java.util.Map<Integer, int[]> buckets = new java.util.HashMap<>();
      float[] hsv = new float[3];
      for (int y = 0; y < 32; y++) {
        for (int x = 0; x < 32; x++) {
          int c = bmp.getPixel(x, y);
          android.graphics.Color.colorToHSV(c, hsv);
          if (hsv[2] < 0.18f || hsv[2] > 0.95f || hsv[1] < 0.15f) continue;
          int key = (int) (hueBucket(hsv[0]) * 100);
          int[] agg = buckets.get(key);
          if (agg == null) { agg = new int[]{0, 0, 0, 0}; buckets.put(key, agg); }
          agg[0] += android.graphics.Color.red(c);
          agg[1] += android.graphics.Color.green(c);
          agg[2] += android.graphics.Color.blue(c);
          agg[3] += 1;
        }
      }
      for (int[] agg : buckets.values()) {
        long score = (long) agg[3] * (agg[3] > 4 ? 2 : 1);
        if (score > bestScore) { bestScore = score; best = agg; }
      }
      if (best[3] == 0) return null;
      int r = best[0] / best[3], g = best[1] / best[3], b = best[2] / best[3];
      // 压暗到适合做背景的亮度（V 上限 0.45）
      android.graphics.Color.RGBToHSV(r, g, b, hsv);
      hsv[1] = Math.min(hsv[1] * 0.85f, 0.75f);
      hsv[2] = Math.min(hsv[2], 0.45f);
      int out = android.graphics.Color.HSVToColor(hsv);
      return String.format("#%06X", 0xFFFFFF & out);
    } catch (Throwable t) {
      return null;
    } finally {
      if (bmp != null) {
        try { bmp.recycle(); } catch (Throwable ignored) {}
      }
      if (in != null) {
        try { in.close(); } catch (Throwable ignored) {}
      }
      if (conn != null) {
        try { conn.disconnect(); } catch (Throwable ignored) {}
      }
    }
  }

  private static int hueBucket(float hue) {
    // 12° 一桶共 30 桶；hue ∈ [0,360)
    return (int) (hue / 12f) % 30;
  }

  @ReactMethod
  public void isTVDevice(Promise promise) {
    try {
      if (BuildConfig.IS_TV_BUILD) {
        promise.resolve(true);
        return;
      }
      UiModeManager uiModeManager = (UiModeManager) reactContext.getSystemService(Context.UI_MODE_SERVICE);
      boolean isTV = uiModeManager != null && uiModeManager.getCurrentModeType() == android.content.res.Configuration.UI_MODE_TYPE_TELEVISION;
      promise.resolve(isTV);
    } catch (Exception e) {
      promise.resolve(false);
    }
  }

  @ReactMethod
  public void getSystemColorScheme(Promise promise) {
    try {
      int nightMode = reactContext.getResources().getConfiguration().uiMode
        & android.content.res.Configuration.UI_MODE_NIGHT_MASK;
      promise.resolve(nightMode == android.content.res.Configuration.UI_MODE_NIGHT_YES ? "dark" : "light");
    } catch (Exception e) {
      promise.resolve("dark");
    }
  }

  @ReactMethod
  public void requestTVFocus(int reactTag) {
    UIManagerModule uiManager = reactContext.getNativeModule(UIManagerModule.class);
    if (uiManager == null) return;

    uiManager.addUIBlock(new UIBlock() {
      @Override
      public void execute(NativeViewHierarchyManager nativeViewHierarchyManager) {
        try {
          View view = nativeViewHierarchyManager.resolveView(reactTag);
          view.setFocusable(true);
          view.setFocusableInTouchMode(true);
          view.requestFocus();
        } catch (Exception e) {
          Log.w("Utils", "requestTVFocus failed: " + reactTag, e);
        }
      }
    });
  }


  @ReactMethod
  public void addListener(String eventName) {
    if (listenerCount == 0) {
      // Set up any upstream listeners or background tasks as necessary
    }

    listenerCount += 1;
  }

  @ReactMethod
  public void removeListeners(Integer count) {
    listenerCount -= count;
    if (listenerCount == 0) {
      // Remove upstream listeners, stop unnecessary background tasks
    }
  }

  private void registerScreenBroadcastReceiver() {
    final IntentFilter theFilter = new IntentFilter();
    /** System Defined Broadcast */
    theFilter.addAction(Intent.ACTION_SCREEN_ON);
    theFilter.addAction(Intent.ACTION_SCREEN_OFF);

    BroadcastReceiver screenOnOffReceiver = new BroadcastReceiver() {
      @Override
      public void onReceive(Context context, Intent intent) {
        String strAction = intent.getAction();

        WritableMap params = Arguments.createMap();

        switch (Objects.requireNonNull(strAction)) {
          case Intent.ACTION_SCREEN_OFF:

            params.putString("state", "OFF");
            utilsEvent.sendEvent(utilsEvent.SCREEN_STATE, params);
            break;
          case Intent.ACTION_SCREEN_ON:
            params.putString("state", "ON");
            utilsEvent.sendEvent(utilsEvent.SCREEN_STATE, params);
            break;
        }
      }
    };

    reactContext.registerReceiver(screenOnOffReceiver, theFilter);
  }

  @ReactMethod
  public void exitApp() {
    Log.d("Utils", "Exit app (graceful full process termination)...");
    try {
      LanImportServer.stopServer();
    } catch (Exception ignored) {}
    try {
      // 原生硬兜底停掉 TrackPlayer 前台服务并清空媒体通知，防止残留 Service 拖住进程或诱发 Sony TV 重建（Issue #29）
      Context appCtx = reactContext.getApplicationContext();
      Intent musicServiceIntent = new Intent();
      musicServiceIntent.setClassName(appCtx, "com.guichaguri.trackplayer.service.MusicService");
      appCtx.stopService(musicServiceIntent);
      android.app.NotificationManager nm = (android.app.NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) nm.cancelAll();
    } catch (Exception ignored) {}

    Activity currentActivity = reactContext.getCurrentActivity();
    if (currentActivity == null) {
      android.os.Process.killProcess(android.os.Process.myPid());
      System.exit(0);
      return;
    }
    // 交由 MainActivity.onDestroy() 完成后再收尾杀进程：保证 AMS 先把焦点平稳交回电视桌面、移除任务栈，
    // 绝不在 Activity 仍在前台时硬杀进程导致系统误判崩溃并自动重启（Issue #29）。
    MainActivity.requestCleanProcessExit();
    currentActivity.runOnUiThread(() -> {
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
          currentActivity.finishAndRemoveTask();
        } else {
          currentActivity.finishAffinity();
        }
      } catch (Exception ignored) {
        try {
          currentActivity.finish();
        } catch (Exception ignored2) {}
      }
      // 安全阀兜底：若极个别定制 ROM 长时间未触发 onDestroy，1200ms 后在 Activity 已退回桌面后再结束进程
      new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
        android.os.Process.killProcess(android.os.Process.myPid());
        System.exit(0);
      }, 1200);
    });
  }

  /** v1.9.48：重启应用（车机没有任务管理，界面缩放等需重启才完整生效的设置在 App 内一键重启） */
  @ReactMethod
  public void restartApp() {
    Log.d("Utils", "Restart app...");
    try {
      LanImportServer.stopServer();
    } catch (Exception ignored) {}
    try {
      Context appCtx = reactContext.getApplicationContext();
      Intent launchIntent = appCtx.getPackageManager().getLaunchIntentForPackage(appCtx.getPackageName());
      if (launchIntent == null) {
        launchIntent = new Intent(appCtx, MainActivity.class);
      }
      launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
      appCtx.startActivity(launchIntent);
    } catch (Exception ignored) {}
    // 给新实例留出启动窗口后再结束旧进程，避免系统误判崩溃
    new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
      android.os.Process.killProcess(android.os.Process.myPid());
      System.exit(0);
    }, 600);
  }

  @ReactMethod
  public void getSupportedAbis(Promise promise) {
    // https://github.com/react-native-device-info/react-native-device-info/blob/ff8f672cb08fa39a887567d6e23e2f08778e8340/android/src/main/java/com/learnium/RNDeviceInfo/RNDeviceModule.java#L877
    WritableArray array = new WritableNativeArray();
    for (String abi : Build.SUPPORTED_ABIS) {
      array.pushString(abi);
    }
    promise.resolve(array);
  }

  @ReactMethod
  public void debugLog(String message) {
    // 手机页「运行日志」的 JS 侧入口：排查真机遥控/返回键等问题（v1.9.24）
    LanImportServer.addLog("[JS] " + message);
  }

  @ReactMethod
  public void setImePassthrough(boolean enabled) {
    // 系统输入法激活期间将遥控按键临时交还 Android 系统（Issue #21）
    MainActivity.setImePassthrough(enabled);
    LanImportServer.addLog("[Native] IME按键放行=" + enabled);
  }

  @ReactMethod
  public void installApk(String filePath, String fileProviderAuthority, Promise promise) {
    // https://github.com/mikehardy/react-native-update-apk/blob/master/android/src/main/java/net/mikehardy/rnupdateapk/RNUpdateAPK.java
    File file = new File(filePath);
    if (!file.exists()) {
      Log.e("Utils", "installApk: file doe snot exist '" + filePath + "'");
      // FIXME this should take a promise and fail it
      promise.reject("Utils", "installApk: file doe snot exist '" + filePath + "'");
      return;
    }

    if (Build.VERSION.SDK_INT >= 24) {
      // API24 and up has a package installer that can handle FileProvider content:// URIs
      Uri contentUri;
      try {
        contentUri = FileProvider.getUriForFile(getReactApplicationContext(), fileProviderAuthority, file);
      } catch (Exception e) {
        // FIXME should be a Promise.reject really
        Log.e("Utils", "installApk exception with authority name '" + fileProviderAuthority + "'", e);
        promise.reject("Utils", "installApk exception with authority name '" + fileProviderAuthority + "'");
        return;
        // throw e;
      }
      Intent installApp = new Intent(Intent.ACTION_INSTALL_PACKAGE);
      installApp.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      installApp.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      installApp.setData(contentUri);
      installApp.putExtra(Intent.EXTRA_INSTALLER_PACKAGE_NAME, reactContext.getApplicationInfo().packageName);
      reactContext.startActivity(installApp);
      promise.resolve(null);
    } else {
      // API < 24（Android 5.x/6.x，如小米电视 3 Android 5.1）：PackageInstaller 不支持 content://，
      // 且无法穿透应用私有 cache 目录（0700）。优先拷贝到应用专属外部缓存目录（API 19+ 免动态存储权限，
      // 系统安装器可直接读取）；若无外部存储则退回 chmod 755 父目录 + chmod 644 文件并同步 waitFor()。
      File installFile = file;
      try {
        File extCache = reactContext.getExternalCacheDir();
        if (extCache != null && (extCache.exists() || extCache.mkdirs())) {
          File target = new File(extCache, file.getName());
          if (!target.getAbsolutePath().equals(file.getAbsolutePath())) {
            try (java.io.InputStream in = new java.io.FileInputStream(file);
                 java.io.OutputStream out = new java.io.FileOutputStream(target)) {
              byte[] buf = new byte[32768];
              int n;
              while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
              }
            }
          }
          installFile = target;
        } else {
          File parent = file.getParentFile();
          if (parent != null) {
            Runtime.getRuntime().exec(new String[]{"chmod", "755", parent.getAbsolutePath()}).waitFor();
          }
          Runtime.getRuntime().exec(new String[]{"chmod", "644", file.getAbsolutePath()}).waitFor();
        }
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        intent.setDataAndType(Uri.fromFile(installFile), "application/vnd.android.package-archive");
        reactContext.startActivity(intent);
        promise.resolve(null);
      } catch (Exception e) {
        Log.e("Utils", "installApk exception : " + e.getMessage(), e);
        promise.reject("Utils", e.getMessage());
      }
    }
  }

  @ReactMethod
  public void screenkeepAwake() {
    // https://github.com/corbt/react-native-keep-awake/blob/master/android/src/main/java/com/corbt/keepawake/KCKeepAwake.java
    final Activity activity = getCurrentActivity();

    if (activity != null) {
      activity.runOnUiThread(() -> {
        activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      });
    }
  }

  @ReactMethod
  public void screenUnkeepAwake() {
    // https://github.com/corbt/react-native-keep-awake/blob/master/android/src/main/java/com/corbt/keepawake/KCKeepAwake.java
    final Activity activity = getCurrentActivity();

    if (activity != null) {
      activity.runOnUiThread(() -> {
        activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      });
    }
  }

  /**
   Gets the device's WiFi interface IP address
   @return device's WiFi IP if connected to WiFi, else '0.0.0.0'
   */
  @ReactMethod
  public void getWIFIIPV4Address(final Promise promise) throws Exception {
    // https://github.com/pusherman/react-native-network-info/blob/master/android/src/main/java/com/pusherman/networkinfo/RNNetworkInfo.java
    WifiManager wifi = (WifiManager) reactContext.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
    new Thread(new Runnable() {
      public void run() {
        try {
          WifiInfo info = wifi.getConnectionInfo();
          int ipAddress = info.getIpAddress();
          @SuppressLint("DefaultLocale") String stringip = String.format("%d.%d.%d.%d", (ipAddress & 0xff), (ipAddress >> 8 & 0xff),
            (ipAddress >> 16 & 0xff), (ipAddress >> 24 & 0xff));
          promise.resolve(stringip);
        }catch (Exception e) {
          promise.resolve(null);
        }
      }
    }).start();
  }

  // https://stackoverflow.com/a/26117646
  @ReactMethod
  public void getDeviceName(final Promise promise) {
    String manufacturer = Build.MANUFACTURER;
    String model = Build.MODEL;
    if (model.startsWith(manufacturer)) {
      promise.resolve(capitalize(model));
    } else {
      promise.resolve(capitalize(manufacturer) + " " + model);
    }
  }
  private String capitalize(String s) {
    if (s == null || s.isEmpty()) {
      return "";
    }
    char first = s.charAt(0);
    if (Character.isUpperCase(first)) {
      return s;
    } else {
      return Character.toUpperCase(first) + s.substring(1);
    }
  }

  @ReactMethod
  public void isNotificationsEnabled(final Promise promise) {
    new Thread(() -> {
      boolean enabled = NotificationPermissionUtil.isNotificationsEnabled(
        reactContext.getApplicationContext());
      promise.resolve(enabled);
    }).start();
  }

  @ReactMethod
  public void openNotificationPermissionActivity(Promise promise) {
    new Thread(() -> {
      boolean result = NotificationPermissionUtil.openNotificationPermissionActivity(
        reactContext.getApplicationContext());
      promise.resolve(result);
    }).start();
  }

  @ReactMethod
  public void shareText(String shareTitle, String title, String text) {
    Intent shareIntent = new Intent(Intent.ACTION_SEND);
    shareIntent.setType("text/plain");
    shareIntent.putExtra(Intent.EXTRA_TEXT,text);
    shareIntent.putExtra(Intent.EXTRA_SUBJECT, title);
    Objects.requireNonNull(reactContext.getCurrentActivity()).startActivity(Intent.createChooser(shareIntent, shareTitle));
  }

  // https://stackoverflow.com/questions/73463341/in-per-app-language-how-to-get-app-locale-in-api-33-if-system-locale-is-diffe
  @ReactMethod
  public void getSystemLocales(Promise promise) {
    Locale locale = null;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      LocaleListCompat list = LocaleManagerCompat.getSystemLocales(reactContext);
      if (!list.isEmpty()) {
        locale = list.get(0);
      } else {
        promise.resolve(null);
        return;
      }
    } else {
      locale = Locale.getDefault();
    }
    if (locale == null) {
      promise.resolve("");
      return;
    }

    // Format to values like zh_cn / en_us
    String language = locale.getLanguage(); // zh, en
    String country = locale.getCountry();   // CN, US
    String localeStr;

    if (!country.isEmpty()) {
      localeStr = language.toLowerCase() + "_" + country.toLowerCase();
    } else {
      localeStr = language.toLowerCase();
    }

    promise.resolve(localeStr);
  }

  // https://github.com/Anthonyzou/react-native-full-screen/blob/master/android/src/main/java/com/rn/full/screen/FullScreen.java
  //  @ReactMethod
  //  public void onFullScreen() {
  //    UiThreadUtil.runOnUiThread(() -> {
  //      Activity currentActivity = reactContext.getCurrentActivity();
  //      if (currentActivity == null) return;
  //      currentActivity.getWindow().getDecorView().setSystemUiVisibility(
  //        View.SYSTEM_UI_FLAG_LAYOUT_STABLE
  //          | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
  //          | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
  //          | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION // hide nav bar
  //          | View.SYSTEM_UI_FLAG_FULLSCREEN // hide status bar
  //          | View.SYSTEM_UI_FLAG_IMMERSIVE
  //      );
  //    });
  //  }
  //  @ReactMethod
  //  public void offFullScreen() {
  //    UiThreadUtil.runOnUiThread(() -> {
  //      Activity currentActivity = reactContext.getCurrentActivity();
  //      if (currentActivity == null) return;
  //      currentActivity.getWindow().getDecorView().setSystemUiVisibility(
  //        View.SYSTEM_UI_FLAG_LAYOUT_STABLE
  //          | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
  //          | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
  //      );
  //    });
  //  }

  @ReactMethod
  public void getWindowSize(Promise promise) {
    WritableMap params = Arguments.createMap();

    Activity currentActivity = reactContext.getCurrentActivity();
    if (currentActivity == null) {
      params.putInt("width", 0);
      params.putInt("height", 0);
      promise.resolve(params);
      return;
    }
    // 鑾峰彇褰撳墠搴旂敤鍙敤鍖哄煙澶у皬
    Window window = currentActivity.getWindow();
    Rect rect = new Rect();
    window.getDecorView().getWindowVisibleDisplayFrame(rect);
    // View decorView = window.getDecorView();
    // int width = decorView.getMeasuredWidth();
    // int height = decorView.getMeasuredHeight();
    params.putInt("width", rect.width());
    params.putInt("height", rect.height());
    promise.resolve(params);
  }

  @ReactMethod
  public void isIgnoringBatteryOptimization(Promise promise) {
    new Thread(() -> {
      boolean result = BatteryOptimizationUtil.isIgnoringBatteryOptimization(
        reactContext.getApplicationContext(),
        reactContext.getPackageName()
      );
      promise.resolve(result);
    }).start();
  }

  @ReactMethod
  public void requestIgnoreBatteryOptimization(Promise promise) {
    new Thread(() -> {
      try {
        boolean result = BatteryOptimizationUtil.requestIgnoreBatteryOptimization(
          reactContext.getApplicationContext(),
          reactContext.getPackageName()
        );
        promise.resolve(result);
      } catch (Exception e) {
        promise.reject("ERROR", e);
      }
    }).start();
  }

  @ReactMethod
  public void startLanImportServer(int port, Promise promise) {
    try {
      // start() 现在返回【实际监听】的端口（请求端口被占用时会向后顺延），
      // 并且失败时会把内部状态复位后抛异常 —— 不会再出现「半死实例把后续启动全堵死」。
      int actualPort = LanImportServer.start(port > 0 ? port : 9527, reactContext.getApplicationContext(), (action, payload) ->
        utilsEvent.sendLanSourceEvent(action, payload));
      if (actualPort <= 0) {
        promise.reject("LAN_SERVER_ERROR", "局域网服务没能监听任何端口，请重试");
        return;
      }
      String ip = getLanIp();
      if (ip == null || ip.isEmpty()) ip = "0.0.0.0";
      // 不再因为「暂时没有可用局域网 IP」直接拒掉：车机可能此刻没连 WiFi/热点，
      // 二维码页照样打开，JS 侧发现 0.0.0.0 时提示「先连 WiFi，再重试」即可，
      // 避免用户一点扫码就弹「启动失败」，连上网后还得退出重进。
      WritableMap params = Arguments.createMap();
      params.putString("ip", ip);
      params.putInt("port", actualPort);
      params.putString("token", LanImportServer.getAuthToken());
      promise.resolve(params);
    } catch (Exception e) {
      promise.reject("LAN_SERVER_ERROR", e);
    }
  }

  @ReactMethod
  public void stopLanImportServer(Promise promise) {
    LanImportServer.stopServer();
    promise.resolve(null);
  }

  @ReactMethod
  public void pushLanSources(String sourcesJson, Promise promise) {
    LanImportServer.setSources(sourcesJson);
    promise.resolve(null);
  }

  @ReactMethod
  public void pushLanSonglists(String songlistsJson, Promise promise) {
    LanImportServer.setSonglists(songlistsJson);
    promise.resolve(null);
  }

  @ReactMethod
  public void pushLanSyncStatus(String syncStatusJson, Promise promise) {
    LanImportServer.setSyncStatus(syncStatusJson);
    promise.resolve(null);
  }

  @ReactMethod
  public void pushLanSonglistExport(String json, Promise promise) {
    LanImportServer.setSonglistExport(json);
    promise.resolve(null);
  }

  @ReactMethod
  public void pushLanSearchHistory(String historyJson, Promise promise) {
    LanImportServer.setSearchHistory(historyJson);
    promise.resolve(null);
  }

  @ReactMethod
  public void syncBootSplashPrefs(boolean enabled, String themeMode, boolean legacyLight) {
    TVSplashPrefs.save(reactContext, enabled, themeMode, legacyLight);
  }

  /** JS 侧启动打点：写入 boot_trace.log，与原生 BootTrace 同一份文件。 */
  @ReactMethod
  public void bootTrace(String label) {
    cn.toside.music.mobile.BootTrace.mark("[JS] " + label);
  }

  /**
   * 车机（v1.9.110）：把 boot_trace.log 导出到用户能找到的地方。
   *
   * 【为什么需要】之前只能靠截图看诊断页。其实日志本来就在磁盘上，
   * 只是路径藏在 Android/data/<pkg>/files/ 里，用户不容易找到、也不好传出来。
   *
   * 【导出到哪】优先公共目录（文件管理器能直接看到）：
   *   /sdcard/ZL音乐诊断/zlm-boot-<时间>.log
   * 失败则回退到应用外部私有目录（同样是文件可见，只是路径深一点）。
   *
   * 【为什么不用分享 Intent】Android 5.1 车机上分享面板行为不确定，
   * 而且用户需要的是「把文件拿到电脑上」，直接给路径最直接。
   */
  @ReactMethod
  public void exportBootTrace(Promise promise) {
    try {
      String content = "";
      String srcPath = cn.toside.music.mobile.BootTrace.tracePath(reactContext);
      File src = new File(srcPath);
      if (src.exists()) {
        java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
        java.io.FileInputStream fis = new java.io.FileInputStream(src);
        try {
          byte[] buf = new byte[4096];
          int n;
          while ((n = fis.read(buf)) > 0) bos.write(buf, 0, n);
        } finally {
          try { fis.close(); } catch (Throwable ignored) {}
        }
        content = bos.toString("UTF-8");
      }
      if (content.length() == 0) {
        content = "（boot_trace.log 为空或不存在）\n路径: " + srcPath + "\n";
      }

      // 加上诊断页上那些不在 boot_trace.log 里的信息
      StringBuilder sb = new StringBuilder(content);
      sb.append("\n\n===== 运行时状态（导出时）=====\n");
      try {
        android.app.ActivityManager am = (android.app.ActivityManager)
            reactContext.getSystemService(android.content.Context.ACTIVITY_SERVICE);
        android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        Runtime rt = Runtime.getRuntime();
        sb.append("Java 堆: ").append((rt.totalMemory() - rt.freeMemory()) / 1048576).append(" / ")
          .append(rt.maxMemory() / 1048576).append(" MB\n");
        sb.append("系统可用: ").append(mi.availMem / 1048576).append(" / ")
          .append(mi.totalMem / 1048576).append(" MB\n");
        sb.append("低内存标志: ").append(mi.lowMemory).append("\n");
      } catch (Throwable t) {
        sb.append("内存信息读取失败: ").append(t).append("\n");
      }
      sb.append("设备: ").append(android.os.Build.MODEL)
        .append(" / Android ").append(android.os.Build.VERSION.RELEASE)
        .append(" (API ").append(android.os.Build.VERSION.SDK_INT).append(")\n");

      String stamp = new java.text.SimpleDateFormat("yyyyMMdd-HHmmss", java.util.Locale.US)
          .format(new java.util.Date());
      String fileName = "zlm-boot-" + stamp + ".log";

      // 目标 1：公共目录（文件管理器最容易看到）
      File outDir = new File(android.os.Environment.getExternalStorageDirectory(), "ZL音乐诊断");
      String savedPath = null;
      try {
        if (!outDir.exists()) outDir.mkdirs();
        File out = new File(outDir, fileName);
        java.io.FileOutputStream fos = new java.io.FileOutputStream(out);
        try {
          fos.write(sb.toString().getBytes("UTF-8"));
          fos.flush();
        } finally {
          try { fos.close(); } catch (Throwable ignored) {}
        }
        savedPath = out.getAbsolutePath();
      } catch (Throwable t) {
        android.util.Log.w("UtilsModule", "exportBootTrace: public dir failed", t);
      }

      // 目标 2：应用外部私有目录（备用，一定可写）
      if (savedPath == null) {
        try {
          File dir2 = reactContext.getExternalFilesDir(null);
          if (dir2 == null) dir2 = reactContext.getFilesDir();
          File out2 = new File(dir2, fileName);
          java.io.FileOutputStream fos2 = new java.io.FileOutputStream(out2);
          try {
            fos2.write(sb.toString().getBytes("UTF-8"));
            fos2.flush();
          } finally {
            try { fos2.close(); } catch (Throwable ignored) {}
          }
          savedPath = out2.getAbsolutePath();
        } catch (Throwable t) {
          promise.reject("exportBootTrace failed", t);
          return;
        }
      }

      com.facebook.react.bridge.WritableMap map =
          com.facebook.react.bridge.Arguments.createMap();
      map.putString("path", savedPath);
      map.putString("fileName", fileName);
      map.putBoolean("isPublic", !savedPath.contains("/Android/data/"));
      promise.resolve(map);
    } catch (Throwable t) {
      promise.reject("exportBootTrace failed", t);
    }
  }

  /**
   * 车机（v1.9.109）：读取 boot_trace.log 全文，供设置页的诊断面板显示。
   *
   * 这个文件里已经有 20+ 个原生打点（进程创建、Activity.onCreate、super.onCreate、
   * splash 显示、JS bundle 加载、JS 侧各初始化阶段、首帧绘制、splash 消失），
   * 用户不需要 adb / logcat，直接在界面上就能看到启动时间线。
   */
  @ReactMethod
  public void readBootTrace(Promise promise) {
    try {
      String path = cn.toside.music.mobile.BootTrace.tracePath(reactContext);
      File f = new File(path);
      if (!f.exists()) {
        promise.resolve("");
        return;
      }
      // 文件很小（几十行），一次读完即可
      java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
      java.io.FileInputStream fis = new java.io.FileInputStream(f);
      try {
        byte[] buf = new byte[4096];
        int n;
        while ((n = fis.read(buf)) > 0) bos.write(buf, 0, n);
      } finally {
        try { fis.close(); } catch (Throwable ignored) {}
      }
      promise.resolve(bos.toString("UTF-8"));
    } catch (Throwable t) {
      promise.reject("readBootTrace failed", t);
    }
  }

  /** 车机（v1.9.109）：当前进程的运行时内存占用，供诊断面板显示。 */
  @ReactMethod
  public void getMemoryInfo(Promise promise) {
    try {
      android.app.ActivityManager am =
          (android.app.ActivityManager) reactContext.getSystemService(android.content.Context.ACTIVITY_SERVICE);
      android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo();
      am.getMemoryInfo(mi);
      Runtime rt = Runtime.getRuntime();
      com.facebook.react.bridge.WritableMap map =
          com.facebook.react.bridge.Arguments.createMap();
      // 本进程 Java 堆
      map.putDouble("javaUsedMb", (rt.totalMemory() - rt.freeMemory()) / 1048576.0);
      map.putDouble("javaMaxMb", rt.maxMemory() / 1048576.0);
      // 系统剩余
      map.putDouble("systemAvailMb", mi.availMem / 1048576.0);
      map.putDouble("systemTotalMb", mi.totalMem / 1048576.0);
      map.putBoolean("lowMemory", mi.lowMemory);
      promise.resolve(map);
    } catch (Throwable t) {
      promise.reject("getMemoryInfo failed", t);
    }
  }

  // ── 车机（v1.9.119）：进程 PSS / CPU 区间采样（「油耗表」） ────────────────
  //
  // 【口径】
  //   PSS：Debug.getMemoryInfo 读取本进程当前总占用（含 Native 堆、图片缓存、
  //        共享库分摊），单位 KB。API 22 上通常可用，失败返回 -1，不猜数字。
  //   CPU：Process.getElapsedCpuTime() 与 SystemClock.elapsedRealtime()
  //        同 PID 的区间差，得到「单核基准的进程平均占用 %」，可超过 100%。
  //        包含本进程所有线程，不等于整机、高德或耗电。
  //
  // 【为什么用静态快照】
  //   不启动任何后台定时器！只在用户打开诊断页并点「采样」时读一次，
  //   前后台切换时由 JS 记录快照，避免为了测量本身制造后台唤醒。
  private static long lastCpuMs = -1L;
  private static long lastWallMs = -1L;
  private static int lastPid = -1;

  @ReactMethod
  public void getProcessStats(Promise promise) {
    try {
      int pid = android.os.Process.myPid();
      long wall = android.os.SystemClock.elapsedRealtime();
      long cpu = android.os.Process.getElapsedCpuTime();

      com.facebook.react.bridge.WritableMap map =
          com.facebook.react.bridge.Arguments.createMap();
      map.putInt("pid", pid);
      map.putDouble("wallMs", wall);
      map.putDouble("cpuMs", cpu);

      // PSS：低频、只在用户主动查时读一次
      int pssKb = -1;
      try {
        android.os.Debug.MemoryInfo mi = new android.os.Debug.MemoryInfo();
        android.os.Debug.getMemoryInfo(mi);
        pssKb = mi.getTotalPss();
      } catch (Throwable ignored) {
        // API 22 或 ROM 裁剪导致不可用：返回 -1，JS 侧显示「不可用」
      }
      map.putInt("pssKb", pssKb);

      // CPU 区间：只有同 PID 且上次快照存在时才可计算
      double cpuPercent = -1;
      double windowSec = -1;
      if (lastPid == pid && lastWallMs >= 0 && lastCpuMs >= 0
          && wall > lastWallMs && cpu >= lastCpuMs) {
        long dWall = wall - lastWallMs;
        long dCpu = cpu - lastCpuMs;
        windowSec = dWall / 1000.0;
        cpuPercent = 100.0 * dCpu / dWall;
      }
      map.putDouble("cpuPercent", cpuPercent);
      map.putDouble("windowSec", windowSec);

      // 更新基线
      lastPid = pid;
      lastWallMs = wall;
      lastCpuMs = cpu;
      promise.resolve(map);
    } catch (Throwable t) {
      promise.reject("getProcessStats failed", t);
    }
  }

  /** 清零 CPU 采样基线（点「开始观察」时调用，避免把历史时间算进区间） */
  @ReactMethod
  public void resetProcessStatsBaseline() {
    lastPid = -1;
    lastWallMs = -1;
    lastCpuMs = -1;
  }

  @ReactMethod
  public void markTVHomeReady() {
    MainActivity.markHomeReadyFromJS();
  }

  @ReactMethod
  public void previewBootAnimation(boolean isLight) {
    MainActivity.previewBootAnimationFromJS(isLight);
  }

  @ReactMethod
  public void generateQRCodeBase64(String text, int size, Promise promise) {
    try {
      BitMatrix matrix = new QRCodeWriter()
        .encode(text, BarcodeFormat.QR_CODE, size, size);
      Bitmap bmp = Bitmap.createBitmap(size, size, Bitmap.Config.RGB_565);
      int[] pixels = new int[size * size];
      for (int x = 0; x < size; x++) {
        for (int y = 0; y < size; y++) {
          pixels[y * size + x] = matrix.get(x, y) ? Color.BLACK : Color.WHITE;
        }
      }
      bmp.setPixels(pixels, 0, size, 0, 0, size, size);
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
      bmp.recycle();
      promise.resolve("data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
    } catch (Exception e) {
      promise.reject("QR_ERROR", e);
    }
  }

  private String getLanIp() {
    // 初始版本逻辑（v1.9.41 实测扫码可用）：Wi-Fi 优先，否则遍历所有网卡取第一个非 loopback IPv4。
    // 之前为「过滤运营商 4G IP」加的 isUp / 网卡名 / 私有网段过滤，在车机上会把可用网卡一起滤掉，
    // 导致二维码拿到 0.0.0.0 死链（长按 127.0.0.1 能开、扫码打不开）。这里恢复简单兜底。
    try {
      WifiManager wifiManager = (WifiManager) reactContext.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
      WifiInfo wifiInfo = wifiManager == null ? null : wifiManager.getConnectionInfo();
      int ip = wifiInfo == null ? 0 : wifiInfo.getIpAddress();
      if (ip != 0) {
        return (ip & 0xff) + "." + ((ip >> 8) & 0xff) + "." + ((ip >> 16) & 0xff) + "." + ((ip >> 24) & 0xff);
      }
    } catch (Exception ignored) {
    }
    try {
      java.util.Enumeration<java.net.NetworkInterface> interfaces = java.net.NetworkInterface.getNetworkInterfaces();
      while (interfaces.hasMoreElements()) {
        java.net.NetworkInterface networkInterface = interfaces.nextElement();
        java.util.Enumeration<java.net.InetAddress> addresses = networkInterface.getInetAddresses();
        while (addresses.hasMoreElements()) {
          java.net.InetAddress address = addresses.nextElement();
          if (!address.isLoopbackAddress() && address instanceof java.net.Inet4Address) {
            return address.getHostAddress();
          }
        }
      }
    } catch (Exception ignored) {
    }
    return "0.0.0.0";
  }

  /**
   * 车机（v1.9.94）：从封面图提取主色，用于首页动态背景（对齐 QQ 音乐的做法）。
   *
   * 为什么这样做省资源：
   *   - 用 BitmapFactory.Options.inSampleSize 把图降到约 16x16 再采样，
   *     1000x1000 的封面也只解出 256 个像素，内存几十 KB，耗时几毫秒；
   *   - 不缓存完整位图，取完颜色立刻 recycle；
   *   - 在后台线程跑（AsyncTask 替代：这里用 HandlerThread 简化）。
   *
   * 返回 [r, g, b] 三个 0-255 的整数。失败返回 null。
   */
  @ReactMethod
  public void getImageDominantColor(String url, Promise promise) {
    new Thread(() -> {
      java.io.InputStream input = null;
      android.graphics.Bitmap bitmap = null;
      try {
        java.net.URL u = new java.net.URL(url);
        java.net.HttpURLConnection conn = (java.net.HttpURLConnection) u.openConnection();
        conn.setConnectTimeout(5000);
        conn.setReadTimeout(5000);
        conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36");
        input = conn.getInputStream();

        // 第一遍：只读尺寸
        android.graphics.BitmapFactory.Options bounds = new android.graphics.BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        android.graphics.BitmapFactory.decodeStream(input, null, bounds);
        if (input != null) { input.close(); input = null; }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
          promise.resolve(null);
          return;
        }

        // 算采样率：把最短边降到约 16px
        int minSide = Math.min(bounds.outWidth, bounds.outHeight);
        int sample = 1;
        while (minSide / sample > 16) sample *= 2;

        // 第二遍：真正解码（极小图）
        java.net.HttpURLConnection conn2 = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
        conn2.setConnectTimeout(5000);
        conn2.setReadTimeout(5000);
        conn2.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36");
        input = conn2.getInputStream();
        android.graphics.BitmapFactory.Options opts = new android.graphics.BitmapFactory.Options();
        opts.inSampleSize = sample;
        opts.inPreferredConfig = android.graphics.Bitmap.Config.RGB_565;
        bitmap = android.graphics.BitmapFactory.decodeStream(input, null, opts);
        if (bitmap == null) {
          promise.resolve(null);
          return;
        }

        // 采样：跳过接近纯黑/纯白的像素（它们不代表封面主色）
        long rSum = 0, gSum = 0, bSum = 0, count = 0;
        int w = bitmap.getWidth(), h = bitmap.getHeight();
        for (int y = 0; y < h; y++) {
          for (int x = 0; x < w; x++) {
            int px = bitmap.getPixel(x, y);
            int r = (px >> 16) & 0xFF;
            int g = (px >> 8) & 0xFF;
            int b = px & 0xFF;
            int brightness = (r * 299 + g * 587 + b * 114) / 1000;
            if (brightness < 24 || brightness > 232) continue;
            rSum += r; gSum += g; bSum += b; count++;
          }
        }
        if (count == 0) {
          // 全黑/全白封面：退回整体平均
          for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
              int px = bitmap.getPixel(x, y);
              rSum += (px >> 16) & 0xFF;
              gSum += (px >> 8) & 0xFF;
              bSum += px & 0xFF;
              count++;
            }
          }
        }
        if (count == 0) {
          promise.resolve(null);
          return;
        }
        com.facebook.react.bridge.WritableArray arr = com.facebook.react.bridge.Arguments.createArray();
        arr.pushInt((int) (rSum / count));
        arr.pushInt((int) (gSum / count));
        arr.pushInt((int) (bSum / count));
        promise.resolve(arr);
      } catch (Throwable e) {
        promise.resolve(null);
      } finally {
        try { if (input != null) input.close(); } catch (Throwable ignored) {}
        try { if (bitmap != null) bitmap.recycle(); } catch (Throwable ignored) {}
      }
    }).start();
  }
}

