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
      activity.homeReady = true;
      if (activity.splashOverlay != null) {
        activity.splashOverlay.markHomeReady();
      }
      activity.removePlainCover();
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
    pendingProcessExit = false;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      try {
        getSplashScreen().setOnExitAnimationListener(splashScreenView -> splashScreenView.remove());
      } catch (Throwable ignored) {}
    }
    super.onCreate(savedInstanceState);
    currentActivityRef = new WeakReference<>(this);
    boolean isLight = TVSplashPrefs.resolveIsLightTheme(this);
    if (getWindow() != null) {
      getWindow().setBackgroundDrawable(new ColorDrawable(
        isLight ? Color.rgb(245, 247, 252) : Color.rgb(7, 9, 17)
      ));
    }
    if (BuildConfig.IS_TV_BUILD && savedInstanceState == null) {
      if (TVSplashPrefs.isEnabled(this)) attachSplashOverlay(isLight, false);
      else attachPlainCover(isLight);
    }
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

}
