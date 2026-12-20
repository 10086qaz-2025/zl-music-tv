package cn.toside.music.mobile;

import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.TextView;

import com.reactnativenavigation.NavigationActivity;

import java.lang.ref.WeakReference;

import cn.toside.music.mobile.utils.UtilsEvent;

public class MainActivity extends NavigationActivity {
  private static WeakReference<MainActivity> currentActivityRef;

  /**
   * 系统输入法（IME）激活期间放行标志（Issue #21）：
   * TV 构建下默认全量截获方向/OK/返回键交 JS 焦点引擎；
   * 当用户开启「搜索框调用电视自带输入法」并呼出软键盘时置 true，
   * 把按键交还 Android 系统供输入法选字/上屏/返回收起，收起或页面退后台即刻复位。
   */
  private static volatile boolean imePassthrough = false;
  // 记录在 !imePassthrough 下刚被消费的按键 DOWN，防止开启放行后同一按键的孤儿 repeat/UP 漏进 ReactEditText/IME
  private long swallowedDownTime = -1;
  private int swallowedKeyCode = KeyEvent.KEYCODE_UNKNOWN;

  private TVSplashOverlayView splashOverlay;
  /** 关掉开机动画时用的纯色占位层：只保证「不露白」，到首帧就绪立即淡出（v1.9.42） */
  private View plainCover;
  private boolean homeReady = false;
  // 主动退出应用时置 true：待 MainActivity 完整走完 onPause -> onStop -> onDestroy 交回系统桌面后再结束空进程，
  // 杜绝 Sony Bravia / Android TV 将前台硬杀误判为崩溃并自动重启应用（Issue #29）
  private static volatile boolean pendingProcessExit = false;
  /** 上次系统深浅色模式（UI_MODE_NIGHT_MASK），用于 onConfigurationChanged 时识别深浅色切换 */
  private int lastNightMode = -1;

  public static void setImePassthrough(boolean enabled) {
    imePassthrough = enabled;
  }

  public static void requestCleanProcessExit() {
    pendingProcessExit = true;
  }

  public static void markHomeReadyFromJS() {
    MainActivity activity = currentActivityRef == null ? null : currentActivityRef.get();
    if (activity == null) return;
    activity.runOnUiThread(() -> {
      BootTrace.mark("JS called markHomeReady -> home is ready");
      activity.homeReady = true;
      // 车机适配：JS 的 useEffect 触发时，React 只是提交完了，首帧未必已经上屏。
      // 这里再等一次绘制回调，确保遮罩淡出时底下真的有内容，避免「遮罩没了但还是一片黑」。
      final View decor = activity.getWindow() == null ? null : activity.getWindow().getDecorView();
      if (decor != null) {
        decor.postOnAnimation(() -> {
          BootTrace.mark("decor first animation frame posted");
          if (activity.splashOverlay != null) {
            activity.splashOverlay.markHomeReady();
          }
          activity.removePlainCover();
        });
        // 关键测量：注册一次性「预绘制」回调。
        // postOnAnimation 只保证下一帧被排上，不保证 RN 内容真的画进了这一帧；
        // onPreDraw 返回前的这次回调，说明布局与绘制都已完成，画面马上要上屏。
        decor.getViewTreeObserver().addOnPreDrawListener(
          new android.view.ViewTreeObserver.OnPreDrawListener() {
            @Override
            public boolean onPreDraw() {
              BootTrace.mark("decor onPreDraw (content actually drawn)");
              try {
                decor.getViewTreeObserver().removeOnPreDrawListener(this);
              } catch (Throwable ignored) {}
              return true;
            }
          }
        );
      } else {
        if (activity.splashOverlay != null) {
          activity.splashOverlay.markHomeReady();
        }
        activity.removePlainCover();
      }
    });
  }

  /** 首帧就绪后移除纯色占位层（600ms 淡出，给 RN 首帧留出余量，避免硬切露白） */
  private void removePlainCover() {
    final View cover = plainCover;
    if (cover == null) return;
    plainCover = null;
    try {
      cover.animate().alpha(0f).setDuration(600).withEndAction(() -> {
        ViewGroup parent = (ViewGroup) cover.getParent();
        if (parent != null) parent.removeView(cover);
      }).start();
    } catch (Throwable ignored) {
      ViewGroup parent = (ViewGroup) cover.getParent();
      if (parent != null) parent.removeView(cover);
    }
  }

  /**
   * 纯色启动占位：只有「关掉开机动画」的用户才会用到。
   * 旧逻辑在这种情况下什么都不盖，RN 首帧出来前就是几秒空白（浅色机型上表现为白屏）。
   */
  private void attachPlainCover(boolean isLight) {
    ViewGroup decor = (ViewGroup) getWindow().getDecorView();
    if (decor == null) return;
    FrameLayout cover = new FrameLayout(this);
    cover.setBackgroundColor(isLight ? Color.rgb(245, 247, 252) : Color.rgb(7, 9, 17));
    cover.setClickable(true);
    TextView title = new TextView(this);
    title.setText("ZL MUSIC");
    title.setTextSize(20f);
    title.setLetterSpacing(0.22f);
    title.setTextColor(isLight ? Color.rgb(17, 24, 39) : Color.rgb(226, 232, 240));
    FrameLayout.LayoutParams titleLp = new FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    titleLp.gravity = Gravity.CENTER;
    cover.addView(title, titleLp);
    FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    decor.addView(cover, lp);
    plainCover = cover;
    if (homeReady) removePlainCover();
  }

  public static void previewBootAnimationFromJS(boolean isLight) {
    MainActivity activity = currentActivityRef == null ? null : currentActivityRef.get();
    if (activity == null) return;
    activity.runOnUiThread(() -> activity.attachSplashOverlay(isLight, true));
  }

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    // 车机（v1.9.83）：强制锁定横屏，不依赖系统的自动旋转开关。
    //
    // 之前只在 AndroidManifest 里写了 android:screenOrientation="landscape"，
    // 但 configChanges 里带着 orientation，意味着「旋转事件交给应用自己处理」，
    // 部分机型（尤其手机）会忽略 manifest 的锁定，仍然按传感器转成竖屏。
    // 这里在 onCreate 里再显式设一次，双保险：
    //   SCREEN_ORIENTATION_LANDSCAPE = 0，锁死横屏，不受自动旋转开关影响。
    try {
      setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
    } catch (Throwable ignored) {}
    pendingProcessExit = false;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      try {
        getSplashScreen().setOnExitAnimationListener(splashScreenView -> splashScreenView.remove());
      } catch (Throwable ignored) {}
    }
    BootTrace.mark("MainActivity.onCreate start");
    super.onCreate(savedInstanceState);
    BootTrace.mark("MainActivity super.onCreate done");
    currentActivityRef = new WeakReference<>(this);
    boolean isLight = TVSplashPrefs.resolveIsLightTheme(this);
    if (getWindow() != null) {
      // 车机适配：窗口底色始终用深色。
      // 浅色主题的 #F5F7FC 在车机屏幕上就是「一片白」，冷启动那几百毫秒
      // 用户会误以为卡死/白屏；深色底与开屏动画、主界面过渡都更自然。
      getWindow().setBackgroundDrawable(new ColorDrawable(
        Color.rgb(7, 9, 17)
      ));
    }
    if (BuildConfig.IS_TV_BUILD && savedInstanceState == null) {
      // 车机适配：开屏遮罩构造涉及多个 Gradient Shader，个别 GPU 驱动会抛异常。
      // 一旦抛出且不接住，就只剩窗口背景色，用户看到的就是「长时间白屏」。
      // 这里做降级：遮罩失败就退到纯色覆盖层，纯色再失败至少保证窗口背景是深色。
      try {
        if (TVSplashPrefs.isEnabled(this)) attachSplashOverlay(isLight, false);
        else attachPlainCover(isLight);
        BootTrace.mark("splash attached (UI visible)");
      } catch (Throwable t) {
        android.util.Log.e("MainActivity", "splash overlay failed, fallback to plain cover", t);
        try {
          attachPlainCover(isLight);
        } catch (Throwable ignored) {
          if (getWindow() != null) {
            getWindow().setBackgroundDrawable(new ColorDrawable(Color.rgb(7, 9, 17)));
          }
        }
      }
    }
    // 车机（v1.9.98）：onCreate 里也要做一次横屏兜底。
    //
    // 原来只在 onResume 调用，但手机上「方向锁定」开启时，
    // setRequestedOrientation 会被系统忽略，onCreate 阶段就已经是竖屏，
    // 首帧渲染完才等到 onResume —— 用户看到的是整个竖屏界面（截图确认）。
    // 这里在 onCreate 末尾补一次，让旋转尽早生效。
    ensureLandscapeRendering();
  }

  private void attachSplashOverlay(boolean isLight, boolean isPreview) {
    ViewGroup decor = (ViewGroup) getWindow().getDecorView();
    if (decor == null) return;
    if (splashOverlay != null) {
      ViewGroup parent = (ViewGroup) splashOverlay.getParent();
      if (parent != null) parent.removeView(splashOverlay);
      splashOverlay = null;
    }
    final TVSplashOverlayView[] holder = new TVSplashOverlayView[1];
    TVSplashOverlayView overlay = new TVSplashOverlayView(this, isLight, isPreview, () -> {
      if (splashOverlay == holder[0]) {
        splashOverlay = null;
      }
    });
    holder[0] = overlay;
    if (homeReady) {
      overlay.markHomeReady();
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
      overlay.setElevation(1000f);
    }
    FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.MATCH_PARENT
    );
    decor.addView(overlay, lp);
    splashOverlay = overlay;
    overlay.start();
  }

  @Override
  protected void onDestroy() {
    boolean shouldKillProcess = pendingProcessExit;
    pendingProcessExit = false;
    if (splashOverlay != null) {
      ViewGroup parent = (ViewGroup) splashOverlay.getParent();
      if (parent != null) parent.removeView(splashOverlay);
      splashOverlay = null;
    }
    if (plainCover != null) {
      ViewGroup parent = (ViewGroup) plainCover.getParent();
      if (parent != null) parent.removeView(plainCover);
      plainCover = null;
    }
    if (currentActivityRef != null && currentActivityRef.get() == this) {
      currentActivityRef.clear();
    }
    super.onDestroy();
    if (shouldKillProcess) {
      new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
        android.os.Process.killProcess(android.os.Process.myPid());
        System.exit(0);
      }, 150);
    }
  }

  @Override
  protected void onStop() {
    super.onStop();
    // 应用退后台时兜底复位，杜绝异常退出导致返回 App 后遥控器失灵
    imePassthrough = false;
    swallowedDownTime = -1;
    swallowedKeyCode = KeyEvent.KEYCODE_UNKNOWN;
  }

  @Override
  public void onConfigurationChanged(Configuration newConfig) {
    super.onConfigurationChanged(newConfig);
    // 深浅色跟随系统：系统深浅色切换时（configChanges 含 uiMode，Activity 不重建）主动推给 JS，
    // 绕开 RN Appearance 在 react-native-navigation + 部分机型下 change 事件偶发不触发的坑
    if (newConfig != null) {
      int nightMode = newConfig.uiMode & Configuration.UI_MODE_NIGHT_MASK;
      if (lastNightMode != -1 && lastNightMode != nightMode) {
        UtilsEvent.sendSystemColorSchemeChanged(
          nightMode == Configuration.UI_MODE_NIGHT_YES ? "dark" : "light");
      }
      lastNightMode = nightMode;
    }
  }

  @Override
  public boolean dispatchKeyEvent(KeyEvent event) {
    if (splashOverlay != null) {
      int code = event.getKeyCode();
      if (splashOverlay.isPreviewMode()
        && event.getAction() == KeyEvent.ACTION_UP
        && splashOverlay.canDismissPreviewNow()
        && (code == KeyEvent.KEYCODE_BACK
          || code == KeyEvent.KEYCODE_DPAD_CENTER
          || code == KeyEvent.KEYCODE_ENTER)) {
        splashOverlay.dismissImmediately();
      }
      return true;
    }
    if (BuildConfig.IS_TV_BUILD && imePassthrough) {
      int code = event.getKeyCode();
      // 1) 吞掉开启放行那一瞬间尚未松手的同一按键 repeat/UP（防止 KEYCODE_ENTER 的 UP 直接触发 ReactEditText.hideSoftKeyboard）
      if (swallowedKeyCode != KeyEvent.KEYCODE_UNKNOWN && code == swallowedKeyCode && event.getDownTime() == swallowedDownTime) {
        if (event.getAction() == KeyEvent.ACTION_UP) {
          swallowedDownTime = -1;
          swallowedKeyCode = KeyEvent.KEYCODE_UNKNOWN;
        }
        return true;
      }
      // 2) Android 会先把 BACK 交给 ImeInputStage（输入法窗口）；能落到 Activity.dispatchKeyEvent 说明输入法未消费
      //    （软键盘已关/悬浮输入法/无输入法）→ 拦截 BACK 退出 IME 放行态并通知 JS blur，不再穿透 pop 整个搜索页
      if (code == KeyEvent.KEYCODE_BACK) {
        if (event.getAction() == KeyEvent.ACTION_UP) {
          imePassthrough = false;
          UtilsEvent.sendImeExit();
        }
        return true;
      }
      return super.dispatchKeyEvent(event);
    }
    boolean isTVRemoteEvent = dispatchTVRemoteEvent(event);
    if (BuildConfig.IS_TV_BUILD && isTVRemoteEvent && isHandledTVRemoteKey(event.getKeyCode())) {
      if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
        swallowedDownTime = event.getDownTime();
        swallowedKeyCode = event.getKeyCode();
      } else if (event.getAction() == KeyEvent.ACTION_UP && event.getKeyCode() == swallowedKeyCode && event.getDownTime() == swallowedDownTime) {
        swallowedDownTime = -1;
        swallowedKeyCode = KeyEvent.KEYCODE_UNKNOWN;
      }
      return true;
    }
    return super.dispatchKeyEvent(event);
  }

  private boolean dispatchTVRemoteEvent(KeyEvent event) {
    String eventType;
    switch (event.getKeyCode()) {
      case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
      case KeyEvent.KEYCODE_BUTTON_START:
        eventType = "playPause";
        break;
      case KeyEvent.KEYCODE_MEDIA_REWIND:
        eventType = "rewind";
        break;
      case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
        eventType = "fastForward";
        break;
      case KeyEvent.KEYCODE_MEDIA_STOP:
        eventType = "stop";
        break;
      case KeyEvent.KEYCODE_MEDIA_NEXT:
        eventType = "next";
        break;
      case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
        eventType = "previous";
        break;
      case KeyEvent.KEYCODE_DPAD_DOWN:
      case KeyEvent.KEYCODE_SYSTEM_NAVIGATION_DOWN:
      case KeyEvent.KEYCODE_NUMPAD_2:
        eventType = "down";
        break;
      case KeyEvent.KEYCODE_DPAD_UP:
      case KeyEvent.KEYCODE_SYSTEM_NAVIGATION_UP:
      case KeyEvent.KEYCODE_NUMPAD_8:
        eventType = "up";
        break;
      case KeyEvent.KEYCODE_DPAD_LEFT:
      case KeyEvent.KEYCODE_SYSTEM_NAVIGATION_LEFT:
      case KeyEvent.KEYCODE_NUMPAD_4:
        eventType = "left";
        break;
      case KeyEvent.KEYCODE_DPAD_RIGHT:
      case KeyEvent.KEYCODE_SYSTEM_NAVIGATION_RIGHT:
      case KeyEvent.KEYCODE_NUMPAD_6:
        eventType = "right";
        break;
      case KeyEvent.KEYCODE_DPAD_CENTER:
      case KeyEvent.KEYCODE_ENTER:
      case KeyEvent.KEYCODE_NUMPAD_ENTER:
      case KeyEvent.KEYCODE_BUTTON_A:
      case KeyEvent.KEYCODE_BUTTON_SELECT:
        eventType = "select";
        break;
      case KeyEvent.KEYCODE_MENU:
        eventType = "menu";
        break;
      case KeyEvent.KEYCODE_BACK:
        // 返回键纳入统一管线（v1.9.24）：此前唯一走系统 BackHandler 的键——
        // 全局监听器栈（LIFO+按引用去重）依赖不可见的注册顺序，是播放页
        // 「返回键收栏」系列时序 bug 的共同根源。现在与其他遥控键同路径交 JS 路由
        eventType = "back";
        break;
      default:
        return false;
    }

    UtilsEvent.sendTVRemoteEvent(
      eventType,
      event.getAction(),
      event.getRepeatCount(),
      event.getKeyCode()
    );
    return true;
  }

  private boolean isHandledTVRemoteKey(int keyCode) {
    switch (keyCode) {
      case KeyEvent.KEYCODE_DPAD_DOWN:
      case KeyEvent.KEYCODE_SYSTEM_NAVIGATION_DOWN:
      case KeyEvent.KEYCODE_NUMPAD_2:
      case KeyEvent.KEYCODE_DPAD_UP:
      case KeyEvent.KEYCODE_SYSTEM_NAVIGATION_UP:
      case KeyEvent.KEYCODE_NUMPAD_8:
      case KeyEvent.KEYCODE_DPAD_LEFT:
      case KeyEvent.KEYCODE_SYSTEM_NAVIGATION_LEFT:
      case KeyEvent.KEYCODE_NUMPAD_4:
      case KeyEvent.KEYCODE_DPAD_RIGHT:
      case KeyEvent.KEYCODE_SYSTEM_NAVIGATION_RIGHT:
      case KeyEvent.KEYCODE_NUMPAD_6:
      case KeyEvent.KEYCODE_DPAD_CENTER:
      case KeyEvent.KEYCODE_ENTER:
      case KeyEvent.KEYCODE_NUMPAD_ENTER:
      case KeyEvent.KEYCODE_BUTTON_A:
      case KeyEvent.KEYCODE_BUTTON_SELECT:
      case KeyEvent.KEYCODE_MENU:
      case KeyEvent.KEYCODE_BACK:
        return true;
      default:
        return false;
    }
  }

  // 车机（v1.9.86）：横屏兜底——系统拒绝旋转时，手动把内容转 90°。
  //
  // 现象：部分手机 ROM 会无视 Manifest 的 screenOrientation="landscape"，
  // 也忽略 setRequestedOrientation，窗口始终是竖屏。而 tvMetrics 按「长边=宽」
  // 算出的横屏版面被塞进竖屏，界面就整体错位、挤成一条。
  //
  // 这里在窗口 attach 后检查：如果屏幕仍是竖的，就取 decorView 的父容器，
  // 给它设置旋转+尺寸互换，把横屏版面直接画在竖屏上（用户横着拿手机即正常）。
  // 车机（v1.9.86）：横屏兜底——系统拒绝旋转时，手动把内容转 90°。
  //
  // 现象：部分手机 ROM 无视 Manifest 的 screenOrientation="landscape"，
  // 也忽略 setRequestedOrientation，窗口始终是竖屏。而 tvMetrics 按「长边=宽」
  // 算出的横屏版面被塞进竖屏，界面就整体挤成一条、文字全变成「...」。
  //
  // 这里在窗口 attach 后检查：
  //   - 窗口已是横屏（车机 / 自动旋转已开）→ 清掉旋转，恢复 MATCH_PARENT；
  //   - 窗口仍是竖屏 → 把内容旋转 90° 并互换宽高，让横屏版面正确铺满。
  // 两种情况都幂等，可反复调用。
  private void ensureLandscapeRendering() {
    try {
      View decor = getWindow() != null ? getWindow().getDecorView() : null;
      if (decor == null) return;
      final View content = decor.findViewById(android.R.id.content);
      if (!(content instanceof ViewGroup)) return;
      final ViewGroup contentGroup = (ViewGroup) content;
      contentGroup.post(new Runnable() {
        @Override
        public void run() {
          try {
            android.util.DisplayMetrics d = getResources().getDisplayMetrics();
            boolean isPortrait = d.heightPixels > d.widthPixels;
            if (contentGroup.getChildCount() == 0) return;
            View child = contentGroup.getChildAt(0);
            ViewGroup.LayoutParams lp = child.getLayoutParams();
            if (lp == null) return;
            if (!isPortrait) {
              // 已经是横屏：确保没有残留旋转
              if (child.getRotation() != 0f || lp.width != ViewGroup.LayoutParams.MATCH_PARENT) {
                child.setRotation(0f);
                child.setTranslationX(0f);
                child.setTranslationY(0f);
                lp.width = ViewGroup.LayoutParams.MATCH_PARENT;
                lp.height = ViewGroup.LayoutParams.MATCH_PARENT;
                child.setLayoutParams(lp);
                BootTrace.mark("landscape rendering reset (window is landscape)");
              }
              return;
            }
            int w = d.widthPixels;
            int h = d.heightPixels;
            child.setPivotX(0f);
            child.setPivotY(0f);
            child.setRotation(90f);
            child.setTranslationX(w);
            child.setTranslationY(0f);
            lp.width = h;
            lp.height = w;
            child.setLayoutParams(lp);
            BootTrace.mark("forced landscape by rotating content " + w + "x" + h);
          } catch (Throwable ignored) {}
        }
      });
    } catch (Throwable ignored) {}
  }

  @Override
  protected void onResume() {
    super.onResume();
    // 车机（v1.9.86）：每次回到前台都再确认一次横屏状态
    try {
      setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
    } catch (Throwable ignored) {}
    ensureLandscapeRendering();
    // 车机（v1.9.87）：回到前台 → 桌面歌词恢复可触摸（长按可呼出操作条）
    notifyLyricForeground(true);
  }

  @Override
  protected void onPause() {
    super.onPause();
    // 车机（v1.9.87）：切到后台 → 桌面歌词整窗穿透，不挡导航栏/桌面/其他 APP
    notifyLyricForeground(false);
  }

  /** 把前后台状态透传给桌面歌词窗口 */
  private void notifyLyricForeground(boolean foreground) {
    try {
      cn.toside.music.mobile.lyric.Lyric lyric = cn.toside.music.mobile.lyric.LyricModule.getInstance();
      if (lyric != null) lyric.setAppForeground(foreground);
    } catch (Throwable ignored) {}
  }
}
