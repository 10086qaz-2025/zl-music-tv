package cn.toside.music.mobile.lyric;

import android.app.Activity;
import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.graphics.drawable.GradientDrawable;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.text.TextPaint;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Display;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.OrientationEventListener;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.WritableMap;

import java.util.ArrayList;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import cn.toside.music.mobile.R;

public class LyricView extends Activity implements View.OnTouchListener {
  LyricSwitchView textView = null;
  WindowManager windowManager = null;
  WindowManager.LayoutParams layoutParams = null;
  final private ReactApplicationContext reactContext;
  final private LyricEvent lyricEvent;

  // private int winWidth = 0;

  private float lastX; //上一次位置的X.Y坐标
  private float lastY;
  private float nowX;  //当前移动位置的X.Y坐标
  private float nowY;
  private float tranX; //悬浮窗移动位置的相对值
  private float tranY;
  private float prevViewPercentageX = 0;
  private float prevViewPercentageY = 0;
  // v1.9.48+：宽度改为「按文字实测宽自适应」，widthPercentage 只作最大上限（默认 90%）。
  // 短歌词窗口窄 → 左右拖动行程大；长歌词窗口放宽 → 尽可能一行显示，不因窄窗被迫换行。
  private float widthPercentage = 0.9f;

  private float preY = 0;
  // private static boolean isVibrated = false;

  private boolean isLock = false;
  // 车机（v1.9.87）：本 APP 是否在前台（决定歌词窗口能否接收触摸）
  private boolean isAppForeground = true;
  private boolean isTouchArmed = false;
  // 车机（v1.9.84）：锁定态专用的解锁悬浮球
  private TextView unlockHandleView = null;
  private WindowManager.LayoutParams unlockHandleParams = null;
  private boolean isSingleLine = false;
  private boolean isShowToggleAnima = false;
  private String unplayColor = "rgba(255, 255, 255, 1)";
  private String playedColor = "rgba(7, 197, 86, 1)";
  private String shadowColor = "rgba(0, 0, 0, 0.15)";
  // private String lastText = "LX Music ^-^";
  private String textX = "LEFT";
  private String textY = "TOP";
  private float alpha = 1f;
  private float textSize = 18f;
  private int maxWidth = 0;
  private int maxHeight = 0;

  private int maxLineNum = 5;
  // private float lineHeight = 1;
  private String currentLyric = "LX Music ^-^";
  private ArrayList<String> currentExtendedLyrics = new ArrayList<>();

  private int mLastRotation;
  private OrientationEventListener orientationEventListener = null;

  final Handler fixViewPositionHandler;
  final Runnable fixViewPositionRunnable = this::updateViewPosition;

  LyricView(ReactApplicationContext reactContext, LyricEvent lyricEvent) {
    this.reactContext = reactContext;
    this.lyricEvent = lyricEvent;
    fixViewPositionHandler = new Handler();
  }

  private void listenOrientationEvent() {
    if (orientationEventListener == null) {
      orientationEventListener = new OrientationEventListener(reactContext, SensorManager.SENSOR_DELAY_NORMAL) {
        @Override
        public void onOrientationChanged(int orientation) {
          Display display = windowManager.getDefaultDisplay();
          int rotation = display.getRotation();
          if(rotation != mLastRotation){
            //rotation changed
            // if (rotation == Surface.ROTATION_90){} // check rotations here
            // if (rotation == Surface.ROTATION_270){} //
            // Log.d("Lyric", "rotation: " + rotation);
            fixViewPositionHandler.postDelayed(fixViewPositionRunnable, 300);
          }
          mLastRotation = rotation;
        }
      };
    }
    // Log.d("Lyric", "orientationEventListener: " + orientationEventListener.canDetectOrientation());
    if (orientationEventListener.canDetectOrientation()) {
      orientationEventListener.enable();
    }
  }
  private void removeOrientationEvent() {
    if (orientationEventListener == null) return;
    orientationEventListener.disable();
    // orientationEventListener = null;
  }

  private int getLayoutParamsFlags() {
    int flag = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE |
      WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL |
      WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN |
      WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;

    // 车机（v1.9.87）：桌面歌词改为「默认穿透 + 长按操作」模型。
    //
    // 历史包袱：v1.9.47 起是「锁定/解锁」二态，锁定时窗口仍可触摸（为了能点解锁），
    // 结果透明歌词把下层 APP 的按钮全挡住，用户反复反馈。
    // v1.9.84 改成锁定时 FLAG_NOT_TOUCHABLE，但又要挂一个 🔒 悬浮球来解锁，
    // 那个球本身也挡界面（截图确认它压住了歌词和列表）。
    //
    // 现在的模型（用户提的方案，更干净）：
    //   - 平时：整窗 NOT_TOUCHABLE，点击直接穿透到下层 APP，完全不挡操作；
    //   - 需要操作歌词时：长按歌词区域 → 窗口临时切成可触摸 → 弹出操作条；
    //   - 操作条里直接给「关闭歌词」，不再有锁定/解锁的概念。
    //
    // 关键：长按要靠「触摸」才能感知，所以平时不能真的一直 NOT_TOUCHABLE。
    // 折中方案见 startTouchWindow()：窗口平时透明穿透，但每隔一段时间
    // 由 showTouchHint() 短暂打开一个极小的触摸区域用于长按检测。
    // 这里先返回穿透标志，触摸能力由 setTouchable() 动态切换。
    // 关键判定：只有「本 APP 在前台」时才允许歌词窗接收触摸（用于长按操作条）。
    // 后台时整窗穿透，绝不挡导航栏 / 桌面 / 其他 APP 的按钮。
    if (!isAppForeground) {
      flag |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
    }
    return flag;
  }

  /**
   * update screen width and height
   * @return has updated
   */
  private boolean updateWH() {
    Display display = windowManager.getDefaultDisplay();
    Point size = new Point();
    display.getRealSize(size);
    if (maxWidth == size.x && maxHeight == size.y) return false;
    maxWidth = size.x;
    maxHeight = size.y;
    return true;
  }

  private void setLayoutParamsHeight() {
    if (textView == null) return;
    // 高度改成 WRAP_CONTENT：窗口高度随实际歌词行数收缩，不再固定占满 maxLineNum 行。
    // 否则歌词只有一行时，悬浮窗底部仍有几行透明占位，视觉上永远"贴不到屏幕最底部"。
    layoutParams.height = WindowManager.LayoutParams.WRAP_CONTENT;
  }

  /** 窗口宽按文字实测宽度自适应：短歌词窄窗（行程大），长歌词放宽到上限（尽量一行显示） */
  private void applyAdaptiveWidth() {
    if (textView == null || layoutParams == null || maxWidth <= 0) return;
    TextPaint paint = textView.getPaint();
    CharSequence text = textView.getText();
    float textW = (paint != null && text != null) ? paint.measureText(text.toString()) : 0;
    // 车机（v1.9.88）：窗口宽度上限从「屏宽 × widthPercentage」收紧到「屏宽 × 0.62」。
    //
    // 问题现场（截图确认）：一句长歌词（英文）让 desired 直接顶到 maxAllowed=屏宽×0.9，
    // 窗口几乎铺满整屏 → maxX = maxWidth - width ≈ 0 → 左右完全拖不动，
    // 而且歌词横穿整个界面，压住列表和按钮。
    //
    // 关键认识：窗口宽度 ≠ 歌词显示宽度。文字超出窗口时 LyricTextView 自己会做
    // 横向滚动（它有 mSpeed 滚动逻辑），所以窗口没必要跟文字一样宽。
    // 限制在 62% 屏宽既保证长歌词能完整看到（靠滚动），又留出 38% 的拖动行程。
    int maxAllowed = (int) (maxWidth * 0.62f);
    int minAllowed = dp(44);
    int desired = (int) (textW + dp(16) + 0.5f);
    if (desired < minAllowed) desired = minAllowed;
    if (desired > maxAllowed) desired = maxAllowed;
    if (layoutParams.width != desired) {
      layoutParams.width = desired;
      textView.setWidth(desired);
    }
  }

  private int currentViewHeight() {
    if (textView == null) return 0;
    int h = textView.getHeight();
    return h > 0 ? h : 0;
  }

  private void fixViewPosition() {
    int maxX = maxWidth - layoutParams.width;
    if (maxX < 0) maxX = 0;
    int x = (int)(maxWidth * prevViewPercentageX);
    if (x < 0) x = 0;
    else if (x > maxX) x = maxX;
    if (layoutParams.x != x) layoutParams.x = x;

    setLayoutParamsHeight();

    // 用真实测量高度算边界，允许拖到屏幕最底部（含导航栏之下的全屏区域）
    int maxY = maxHeight - currentViewHeight();
    if (maxY < 0) maxY = 0;
    int y = (int)(maxHeight * prevViewPercentageY);
    if (y < 0) y = 0;
    else if (y > maxY) y = maxY;
    if (layoutParams.y != y) layoutParams.y = y;
  }

  private void updateViewPosition() {
    if (!updateWH()) return;

    applyAdaptiveWidth();

    fixViewPosition();
    // Log.d("Lyric", "widthPercentage: " + widthPercentage + "  prevViewPercentageX: " + prevViewPercentageX);
    // Log.d("Lyric", "prevViewPercentageY: " + prevViewPercentageY + "  layoutParams.x: " + layoutParams.x);
    // Log.d("Lyric", "layoutParams.y: " + layoutParams.y + "  layoutParams.width: " + layoutParams.width);

    windowManager.updateViewLayout(textView, layoutParams);
  }

  public void sendPositionEvent(float x, float y) {
    WritableMap params = Arguments.createMap();
    params.putDouble("x", x);
    params.putDouble("y", y);
    lyricEvent.sendEvent(lyricEvent.SET_VIEW_POSITION, params);
  }

//  public void permission(){
//    if (Build.VERSION.SDK_INT >= 23) {
//      if(!Settings.canDrawOverlays(this)) {
//        Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION);
//        startActivity(intent);
//        return;
//      } else {
//        //Android6.0以上
//        if (mFloatView!=null && mFloatView.isShow()==false) {
//          mFloatView.show();
//        }
//      }
//    } else {
//      //Android6.0以下，不用动态声明权限
//      if (mFloatView!=null && mFloatView.isShow()==false) {
//        mFloatView.show();
//      }
//    }
//  }
// boolean isLock, String themeColor, float alpha, int lyricViewX, int lyricViewY, String textX, String textY
  public void showLyricView(Bundle options) {
    isLock = options.getBoolean("isLock", isLock);
    isSingleLine = options.getBoolean("isSingleLine", isSingleLine);
    isShowToggleAnima = options.getBoolean("isShowToggleAnima", isShowToggleAnima);
    unplayColor = options.getString("unplayColor", unplayColor);
    playedColor = options.getString("playedColor", playedColor);
    shadowColor = options.getString("shadowColor", shadowColor);
    prevViewPercentageX = (float) options.getDouble("lyricViewX", 0f) / 100f;
    prevViewPercentageY = (float) options.getDouble("lyricViewY", 0f) / 100f;
    textX = options.getString("textX", textX);
    textY = options.getString("textY", textY);
    alpha = (float) options.getDouble("alpha", alpha);
    textSize = (float) options.getDouble("textSize", textSize);
    widthPercentage = (float) options.getDouble("width", 90) / 100f;
    // 车机（v1.9.84）：宽度上限从 0.9 放开到 1.0。
    //
    // 原来是 0.9，理由是「窗口贴满屏宽会让左右拖动行程归零」。
    // 但实际代价是：大字号时歌词文字宽度超过屏幕 90%，被 applyAdaptiveWidth()
    // 里的 maxAllowed 强制截断——车机上就是「明明空间还很大，歌词却显示不完」。
    // 现在允许贴满整屏，让长歌词完整显示；拖动行程的损失由 fixViewPosition()
    // 的 maxX 计算兜住（窗口等于屏宽时 maxX=0，窗口固定居中，歌词本身不截断）。
    if (widthPercentage > 1.0f) widthPercentage = 1.0f;
    if (widthPercentage < 0.2f) widthPercentage = 0.2f;
    maxLineNum = (int) options.getDouble("maxLineNum", maxLineNum);
    handleShowLyric();
    listenOrientationEvent();
  }
  public void showLyricView() {
    try {
      handleShowLyric();
    } catch (Exception e) {
      Log.e("Lyric", e.getMessage());
      return;
    }
    listenOrientationEvent();
  }
  public static int parseColor(String input) {
    if (input.startsWith("#")) return Color.parseColor(input);
    Pattern c = Pattern.compile("rgba? *\\( *(\\d+), *(\\d+), *(\\d+)(?:, *([\\d.]+))? *\\)");
    Matcher m = c.matcher(input);
    if (m.matches()) {
      int red = Integer.parseInt(m.group(1));
      int green = Integer.parseInt(m.group(2));
      int blue = Integer.parseInt(m.group(3));
      float a = 1;
      if (m.group(4) != null) a = Float.parseFloat(m.group(4));
      return Color.argb((int) (a * 255), red, green, blue);
    }
    return Color.parseColor("#000000");
  }

  private void createTextView() {
    textView = new LyricSwitchView(reactContext, isSingleLine, isShowToggleAnima);
    textView.setText("");
    textView.setText(currentLyric);

    textView.setTextColor(parseColor(playedColor));
    textView.setShadowColor(parseColor(shadowColor));
    textView.setAlpha(alpha);
    textView.setTextSize(textSize);
    // Log.d("Lyric", "alpha: " + alpha + " text size: " + textSize);

    //监听 OnTouch 事件 为了实现"移动歌词"功能
    textView.setOnTouchListener(this);

    int textPositionX;
    int textPositionY;
    switch (textX) {
      case "CENTER":
        textPositionX = Gravity.CENTER;
        break;
      case "RIGHT":
        textPositionX = Gravity.END;
        break;
      case "Left":
      default:
        textPositionX = Gravity.START;
        break;
    }
    switch (textY) {
      case "CENTER":
        textPositionY = Gravity.CENTER;
        break;
      case "BOTTOM":
        textPositionY = Gravity.BOTTOM;
        break;
      case "TOP":
      default:
        textPositionY = Gravity.TOP;
        break;
    }
    textView.setGravity(textPositionX | textPositionY);

    // 车机（v1.9.87）：单行模式必须锁死 1 行，否则窗口 WRAP_CONTENT +
    // 长歌词会自动折成两行（用户反馈「设置单行但有时显示两行」）。
    if (isSingleLine) {
      textView.setMaxLines(1);
      textView.setSingleLine(true);
    } else {
      textView.setMaxLines(maxLineNum);
    }
  }
  private void handleShowLyric() {
    if (windowManager == null) {
      windowManager = (WindowManager) reactContext.getSystemService(Context.WINDOW_SERVICE);
      //设置TextView的属性
      layoutParams = new WindowManager.LayoutParams();

      DisplayMetrics outMetrics = new DisplayMetrics();
      windowManager.getDefaultDisplay().getMetrics(outMetrics);
      // winWidth = (int)(outMetrics.widthPixels * 0.92);
    }

    // 注意，悬浮窗只有一个，而当打开应用的时候才会产生悬浮窗，所以要判断悬浮窗是否已经存在，
    if (textView != null) {
      windowManager.removeView(textView);
    }

    // 使用Application context
    // 创建UI控件，避免Activity销毁导致上下文出现问题,因为现在的悬浮窗是系统级别的，不依赖与Activity存在
    //创建自定义的TextView
    createTextView();

    // layoutParams.type = WindowManager.LayoutParams.TYPE_SYSTEM_ALERT | WindowManager.LayoutParams.TYPE_SYSTEM_OVERLAY;
    // layoutParams.type = WindowManager.LayoutParams.TYPE_SYSTEM_OVERLAY;
    layoutParams.type = Build.VERSION.SDK_INT < Build.VERSION_CODES.O ?
      WindowManager.LayoutParams.TYPE_SYSTEM_ALERT :
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY;

    // layoutParams.flags = isLock
    //  ? WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
    //  : WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL;
    layoutParams.flags = getLayoutParamsFlags();
    // 车机需求：歌词外不要任何边框/底板，只保留文字本身的阴影保证在亮背景上可读。
    // 未锁定与锁定都用透明背景（原 rounded_corner 就是用户看到的"框"）。
    textView.setBackgroundColor(Color.TRANSPARENT);
    if (isLock) {
      // 修复 Android 12 的穿透点击问题
      if (Build.VERSION.SDK_INT > Build.VERSION_CODES.R) {
        layoutParams.alpha = 0.8f;
      }
    } else {
      if (Build.VERSION.SDK_INT > Build.VERSION_CODES.R) {
        layoutParams.alpha = 1.0f;
      }
    }

    // TYPE_SYSTEM_ALERT  系统提示,它总是出现在应用程序窗口之上
    // TYPE_SYSTEM_OVERLAY   系统顶层窗口。显示在其他一切内容之上。此窗口不能获得输入焦点，否则影响锁屏
    // FLAG_NOT_FOCUSABLE 悬浮窗口较小时，后面的应用图标由不可长按变为可长按,不设置这个flag的话，home页的划屏会有问题
    // FLAG_NOT_TOUCH_MODAL不阻塞事件传递到后面的窗口
    layoutParams.gravity = Gravity.TOP | Gravity.START;  //显示在屏幕上中部

    updateWH();

    // 悬浮窗宽度按歌词文字实测宽自适应（上限 widthPercentage），短歌词窄窗、长歌词放宽
    applyAdaptiveWidth();
    setLayoutParamsHeight();

    //显示位置与指定位置的相对位置差
    layoutParams.x = (int)(maxWidth * prevViewPercentageX);
    layoutParams.y = (int)(maxHeight * prevViewPercentageY);

    fixViewPosition();

    //设置透明
    layoutParams.format = PixelFormat.TRANSPARENT;

    //添加到window中
    windowManager.addView(textView, layoutParams);
  }

  public void setLyric(String text, ArrayList<String> extendedLyrics) {
    if (text.equals("") && text.equals(currentLyric) && extendedLyrics.size() == 0) return;
    currentLyric = text;
    currentExtendedLyrics = extendedLyrics;
    if (textView == null) return;
    if (extendedLyrics.size() > 0 && maxLineNum > 1 && !isSingleLine) {
      int num = maxLineNum - 1;
      StringBuilder textBuilder = new StringBuilder(text);
      for (String lrc : extendedLyrics) {
        textBuilder.append("\n").append(lrc);
        if (--num < 1) break;
      }
      text = textBuilder.toString();
    }
    textView.setText(text);
    // 宽度随新歌词自适应：短歌词窄窗、长歌词放宽，避免窄窗把一行强行折成两行
    applyAdaptiveWidth();
    // WRAP_CONTENT 高度随内容变化，切歌/换行后重排一次，保证仍能贴到底部且窗口不残留空白
    if (windowManager != null) {
      windowManager.updateViewLayout(textView, layoutParams);
    }
  }

  public void setMaxLineNum(int maxLineNum) {
    this.maxLineNum = maxLineNum;
    if (textView == null) return;
    if (!isSingleLine) textView.setMaxLines(maxLineNum);
    setLayoutParamsHeight();

    int maxY = maxHeight - currentViewHeight();
    if (maxY < 0) maxY = 0;
    int y = layoutParams.y;
    if (y < 0) y = 0;
    else if (y > maxY) y = maxY;
    if (layoutParams.y != y) layoutParams.y = y;

    windowManager.updateViewLayout(textView, layoutParams);
  }

  public void setWidth(int width) {
    if (textView == null) return;
    widthPercentage = width / 100f;
    if (widthPercentage > 1.0f) widthPercentage = 1.0f;
    if (widthPercentage < 0.2f) widthPercentage = 0.2f;
    applyAdaptiveWidth();

    int maxX = maxWidth - layoutParams.width;
    if (maxX < 0) maxX = 0;
    int x = layoutParams.x;
    if (x < 0) x = 0;
    else if (x > maxX) x = maxX;
    if (layoutParams.x != x) layoutParams.x = x;

    windowManager.updateViewLayout(textView, layoutParams);
  }

  @Override
  public boolean onTouch(View v, MotionEvent event) {
    // v1.9.48+：宽度异常（等于或超过屏宽）会让 maxX <= 0，导致只能上下拖、左右拖不动。
    // 每次按下先按歌词文字实测宽自愈一次，保证左右始终有可用行程。
    if (layoutParams.width <= 0 || layoutParams.width >= maxWidth) {
      applyAdaptiveWidth();
      try {
        windowManager.updateViewLayout(textView, layoutParams);
      } catch (Throwable ignored) { }
    }
    int maxX = maxWidth - layoutParams.width;
    if (maxX < 0) maxX = 0;
    int maxY = maxHeight - currentViewHeight();
    if (maxY < 0) maxY = 0;

    switch (event.getAction()){
      case MotionEvent.ACTION_DOWN:
        // 获取按下时的X，Y坐标
        lastX = event.getRawX();
        lastY = event.getRawY();
        moveAccX = 0;
        moveAccY = 0;

        preY = lastY;
        // 启动长按计时：按住 500ms 且期间没有拖动，才呼出操作条（解锁/锁定/切歌）
        longPressTriggered = false;
        longPressHandler.removeCallbacks(longPressRunnable);
        // 车机（v1.9.91）：长按阈值放宽到 32px，并区分「按下阶段」与「长按已触发」。
        //
        // 原逻辑问题（用户反馈）：
        //   「在车上长按歌词时，手是不停摆动和移动的，只要歌词稍微移动一点点，菜单就会消失」
        //
        // 根因有两个：
        //   1. tapSlop = 14px 太严——车机屏密度低，手指自然抖动就超过 14px；
        //   2. 更关键：ACTION_MOVE 里只要累计位移超阈值就 removeCallbacks，
        //      即使长按已经触发、操作条已经弹出，手一动也会被判定成拖动而收起。
        //
        // 现在：
        //   - 阈值放宽到 32px；
        //   - 长按「已触发」之后不再取消，只在「还没触发」时才判断是否算拖动。
        longPressRunnable = () -> {
          if (!longPressTriggered && Math.abs(moveAccX) < tapSlop && Math.abs(moveAccY) < tapSlop) {
            longPressTriggered = true;
            showActionBar();
          }
        };
        longPressHandler.postDelayed(longPressRunnable, 500);
        break;
      case MotionEvent.ACTION_MOVE:
        // 锁定状态下不允许拖动，只能长按呼出「解锁」
        // 车机（v1.9.88）：v1.9.87 起已取消锁定概念，拖动不再被拦截。
        // 原来这行是 if (isLock) break;，锁定时完全无法拖动。
        // 获取移动时的X，Y坐标
        nowX = event.getRawX();
        nowY = event.getRawY();
        if (preY == 0){
          preY = nowY;
        }
        // 计算XY坐标偏移量
        tranX = nowX - lastX;
        tranY = nowY - lastY;
        moveAccX += Math.abs(tranX);
        moveAccY += Math.abs(tranY);
        // 一旦发生真实拖动，就取消长按计时（拖动本身不需要长按）
        // 车机（v1.9.91）：只有「长按还没触发」时才因拖动而取消。
        // 长按已触发（操作条已弹出）后不再取消，否则手一抖菜单就没了。
        if (!longPressTriggered && (Math.abs(moveAccX) >= tapSlop || Math.abs(moveAccY) >= tapSlop)) {
          longPressHandler.removeCallbacks(longPressRunnable);
        }

        int x = layoutParams.x + (int)tranX;
        if (x < 0) x = 0;
        else if (x > maxX) x = maxX;
        int y = layoutParams.y + (int)tranY;
        if (y < 0) y = 0;
        else if (y > maxY) y = maxY;

        // 移动悬浮窗
        layoutParams.x = x;
        layoutParams.y = y;
        //更新悬浮窗位置
        windowManager.updateViewLayout(textView, layoutParams);
        // 车机（v1.9.91）：拖动时让操作条跟着歌词一起走，而不是收起。
        // 原来拖动就 hideActionBar，用户刚长按呼出的菜单一拖就没了。
        // 现在改成同步位置，菜单始终贴在歌词上方。
        syncActionBarPosition();
        //记录当前坐标作为下一次计算的上一次移动的位置坐标
        lastX = nowX;
        lastY = nowY;
        break;
      case MotionEvent.ACTION_UP:
        // float dy = nowY - preY;
        // Log.d("Lyric","dy: " + dy);
        // if (isVibrated){
        //   if (dy > 10){
        //     //down
        //     actions(AppHolder.actions[3]);
        //   }else if (dy<-10){
        //     //up
        //     actions(AppHolder.actions[4]);
        //   }else {
        //     //longClick
        //     actions(AppHolder.actions[2]);
        //   }
        //   isVibrated =false;
        // }
        //根据移动的位置来判断
        // dy = 0;
        tranY = 0;
        // 松手即取消长按计时（若长按已触发则操作条已弹出，不再重复）
        longPressHandler.removeCallbacks(longPressRunnable);
        // 车机（v1.9.90）：轻点歌词（没有触发长按、也没有拖动）→ 收起操作条。
        // 这样「点歌词」就是开关操作条，不必干等 8 秒自动消失。
        if (!longPressTriggered && Math.abs(moveAccX) < tapSlop && Math.abs(moveAccY) < tapSlop) {
          if (actionBar != null) hideActionBar();
        }
        float percentageX = (float)layoutParams.x / (float) maxWidth * 100f;
        float percentageY = (float)layoutParams.y / (float) maxHeight * 100f;
        if (percentageX != prevViewPercentageX || percentageY != prevViewPercentageY) {
          prevViewPercentageX = percentageX / 100f;
          prevViewPercentageY = percentageY / 100f;
          sendPositionEvent(percentageX, percentageY);
        }
        break;
    }
    return true;
  }

  // ── 轻点操作条（车机没有遥控器，不回 App 也能切歌） ──
  private View actionBar = null;
  private WindowManager.LayoutParams actionBarParams = null;
  private final Handler actionBarHandler = new Handler();
  private final Runnable hideActionBarRunnable = () -> hideActionBar();
  private float moveAccX = 0;
  private float moveAccY = 0;
  // 车机（v1.9.91）：14f 太严，车机屏上手抖就超了，放宽到 32f
  private final float tapSlop = 32f;
  // v1.9.48：轻点不再弹操作条，改为「按住 500ms 长按」才呼出（锁定/解锁/切歌），
  // 拖动直接拖不弹菜单，彻底解决误触频繁弹出「锁定/解锁」的问题。
  private final Handler longPressHandler = new Handler();
  private Runnable longPressRunnable = null;
  private boolean longPressTriggered = false;

  private int dp(float value) {
    return (int) (value * reactContext.getResources().getDisplayMetrics().density + 0.5f);
  }

  private LinearLayout.LayoutParams actionItemParams(int widthDp) {
    // 车机（v1.9.88）：按钮宽度改为自适应文字。
    //
    // 原来固定 52dp（那是给 ⏮ ⏯ ⏭ 这类单字符图标定的），
    // v1.9.87 把图标换成「上一首 / 关闭歌词」这类中文后，
    // 4 个汉字挤在 52dp 里直接被截断成「关闭...」，按钮也就歪歪扭扭。
    // 现在用 WRAP_CONTENT + 左右内边距，文字多长按钮就多宽。
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
      LinearLayout.LayoutParams.WRAP_CONTENT, dp(46));
    lp.setMargins(dp(4), 0, dp(4), 0);
    return lp;
  }

  private TextView buildActionItem(String text, final String action) {
    return buildActionItem(text, action, 52);
  }

  private TextView buildActionItem(String text, final String action, int widthDp) {
    TextView tv = new TextView(reactContext);
    tv.setText(text);
    tv.setTextSize(18f);
    tv.setTextColor(Color.WHITE);
    tv.setGravity(Gravity.CENTER);
    // 车机（v1.9.88）：左右留内边距，文字不贴边
    tv.setPadding(dp(16), 0, dp(16), 0);
    GradientDrawable bg = new GradientDrawable();
    bg.setColor(Color.parseColor("#33FFFFFF"));
    bg.setCornerRadius(dp(12));
    tv.setBackground(bg);
    tv.setLayoutParams(actionItemParams(widthDp));
    tv.setOnClickListener(v -> {
      WritableMap params = Arguments.createMap();
      params.putString("action", action);
      lyricEvent.sendEvent("lyric-action", params);
      hideActionBar();
    });
    return tv;
  }

  private void showActionBar() {
    if (windowManager == null) return;
    hideActionBar();
    LinearLayout bar = new LinearLayout(reactContext);
    bar.setOrientation(LinearLayout.HORIZONTAL);
    GradientDrawable bg = new GradientDrawable();
    bg.setColor(Color.parseColor("#E61A1B20"));
    bg.setCornerRadius(dp(16));
    bar.setBackground(bg);
    bar.setPadding(dp(6), dp(6), dp(6), dp(6));
    // 车机（v1.9.87）：统一一条操作条，不再区分锁定/解锁。
    //
    // 旧设计：未锁定时给 ⏮ ⏯ ⏭ 🔒，锁定时只给「解锁歌词」，
    // 而且两个状态都没有「关闭歌词」，用户只能去设置里关——很不合理。
    // 现在固定五项：上一首 / 播放暂停 / 下一首 / 字号 / 关闭歌词。
    // 图标全部换成文字，避免车机字体缺 emoji 字形显示成方块。
    bar.addView(buildActionItem("上一首", "prev"));
    bar.addView(buildActionItem(isPlaying() ? "暂停" : "播放", "toggle"));
    bar.addView(buildActionItem("下一首", "next"));
    bar.addView(buildActionItem("字号", "size"));
    bar.addView(buildActionItem("关闭歌词", "close"));

    actionBarParams = new WindowManager.LayoutParams();
    actionBarParams.type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
      ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
      : WindowManager.LayoutParams.TYPE_PHONE;
    actionBarParams.format = PixelFormat.TRANSLUCENT;
    actionBarParams.flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
      | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
      | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;
    actionBarParams.width = WindowManager.LayoutParams.WRAP_CONTENT;
    actionBarParams.height = WindowManager.LayoutParams.WRAP_CONTENT;
    actionBarParams.gravity = Gravity.TOP | Gravity.LEFT;
    int barWidth = dp(76 * 5 + 8 * 4 + 12);
    int x = layoutParams.x + (layoutParams.width - barWidth) / 2;
    if (x < dp(8)) x = dp(8);
    if (x > maxWidth - barWidth - dp(8)) x = Math.max(dp(8), maxWidth - barWidth - dp(8));
    actionBarParams.x = x;
    // 默认放在歌词窗口正上方；顶部放不下就压到下方
    int y = layoutParams.y - dp(56);
    if (y < dp(8)) y = layoutParams.y + currentViewHeight() + dp(8);
    if (y > maxHeight - dp(64)) y = Math.max(dp(8), maxHeight - dp(64));
    actionBarParams.y = y;

    try {
      actionBar = bar;
      windowManager.addView(actionBar, actionBarParams);
      // 车机（v1.9.93）：点操作条以外的任何地方 → 立即收起。
      //
      // 原实现只靠 8 秒超时和「点歌词」收起，用户点别处菜单一直挂着（用户反馈）。
      // FLAG_WATCH_OUTSIDE_TOUCH 让窗口收到 ACTION_OUTSIDE 事件，
      // 这是 Android 提供的标准「点击窗口外部」通知，不消耗下层触摸。
      bar.setOnTouchListener((v, ev) -> {
        if (ev.getAction() == MotionEvent.ACTION_OUTSIDE) {
          hideActionBar();
          return true;
        }
        return false;
      });
      actionBarHandler.removeCallbacks(hideActionBarRunnable);
      actionBarHandler.postDelayed(hideActionBarRunnable, 8000);
    } catch (Throwable e) {
      actionBar = null;
      Log.e("Lyric", "showActionBar: " + e.getMessage());
    }
  }

  /**
   * 车机（v1.9.91）：操作条跟随歌词窗口移动。
   *
   * 拖动歌词时调用，把操作条重新定位到歌词正上方。
   * 只更新已有窗口的位置，不重建视图——拖动时每帧调用也不会有性能问题。
   */
  private void syncActionBarPosition() {
    if (actionBar == null || actionBarParams == null || windowManager == null) return;
    try {
      int barWidth = actionBar.getWidth() > 0 ? actionBar.getWidth() : dp(380);
      int x = layoutParams.x + (layoutParams.width - barWidth) / 2;
      if (x < dp(8)) x = dp(8);
      if (x > maxWidth - barWidth - dp(8)) x = Math.max(dp(8), maxWidth - barWidth - dp(8));
      actionBarParams.x = x;
      int y = layoutParams.y - dp(56);
      if (y < dp(8)) y = layoutParams.y + currentViewHeight() + dp(8);
      if (y > maxHeight - dp(64)) y = Math.max(dp(8), maxHeight - dp(64));
      actionBarParams.y = y;
      windowManager.updateViewLayout(actionBar, actionBarParams);
    } catch (Throwable ignored) {}
  }

  public void hideActionBar() {
    actionBarHandler.removeCallbacks(hideActionBarRunnable);
    if (actionBar == null || windowManager == null) return;
    try {
      windowManager.removeView(actionBar);
    } catch (Throwable ignored) { }
    actionBar = null;
  }

  /** 操作条上的播放/暂停图标要跟着实际状态走，由 JS 侧同步过来 */
  private boolean playingState = true;
  private boolean isPlaying() { return playingState; }
  public void setPlayingState(boolean playing) { playingState = playing; }

  /**
   * 车机（v1.9.87）：根据本 APP 是否在前台，切换歌词窗口的触摸能力。
   *
   * 用户反馈的核心问题：
   *   「桌面歌词在音乐 APP 内不会挡住操作，但切到后台以后会挡住其他 APP，
   *     甚至挡住车机的返回主页状态栏」
   *
   * 原因：悬浮窗是 TYPE_APPLICATION_OVERLAY，本来就在所有应用之上，
   * 只要它能接收触摸，就会把下面那一层的点击吃掉。
   *
   * 策略：
   *   - APP 在前台（foreground=true）：窗口可触摸，长按歌词能呼出操作条；
   *   - APP 在后台（foreground=false）：整窗 NOT_TOUCHABLE，彻底穿透，
   *     完全不挡导航、桌面、其他 APP 的按钮。
   *
   * 这样既保留了「在自己 APP 里长按调歌词」，又不影响车机其他界面。
   */
  public void setAppForeground(boolean foreground) {
    if (isAppForeground == foreground) return;
    isAppForeground = foreground;
    if (windowManager == null || textView == null) return;
    layoutParams.flags = getLayoutParamsFlags();
    try {
      windowManager.updateViewLayout(textView, layoutParams);
    } catch (Throwable ignored) {}
    if (!foreground) hideActionBar();
  }

  public void lockView() {
    isLock = true;
    if (windowManager == null || textView == null) return;
    layoutParams.flags = getLayoutParamsFlags();

    if (Build.VERSION.SDK_INT > Build.VERSION_CODES.R) {
      layoutParams.alpha = 0.8f;
    }
    textView.setBackgroundColor(Color.TRANSPARENT);
    try {
      windowManager.updateViewLayout(textView, layoutParams);
    } catch (Throwable ignored) {}
    // 车机（v1.9.84）：锁定后歌词窗不可触摸，必须给一个独立的解锁入口
    showUnlockHandle();
  }

  /**
   * 车机（v1.9.84）：锁定态专用的解锁悬浮球。
   *
   * 为什么需要它：锁定后歌词窗口设了 FLAG_NOT_TOUCHABLE，点击会穿透到下层 APP，
   * 这是「锁定=像不存在」的正确行为。但代价是没法再点歌词本身来解锁，
   * 所以单独开一个几十 dp 的小窗（🔒 图标），点它才解锁。
   * 小窗放在歌词窗口右上角外侧，不遮挡歌词文字，也不遮挡下层内容的主要区域。
   */
  private void showUnlockHandle() {
    if (windowManager == null) return;
    removeUnlockHandle();
    TextView handle = new TextView(reactContext);
    handle.setText("🔒");
    handle.setTextSize(18);
    handle.setGravity(Gravity.CENTER);
    handle.setTextColor(Color.WHITE);
    GradientDrawable bg = new GradientDrawable();
    bg.setColor(Color.parseColor("#B3000000"));
    bg.setCornerRadius(dp(22));
    handle.setBackground(bg);
    handle.setOnClickListener(v -> unlockView());

    unlockHandleParams = new WindowManager.LayoutParams();
    unlockHandleParams.type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
      ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
      : WindowManager.LayoutParams.TYPE_PHONE;
    unlockHandleParams.format = PixelFormat.TRANSLUCENT;
    unlockHandleParams.flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
      | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;
    unlockHandleParams.width = dp(44);
    unlockHandleParams.height = dp(44);
    unlockHandleParams.gravity = Gravity.TOP | Gravity.START;
    int hx = layoutParams.x + layoutParams.width - dp(44);
    if (hx < 0) hx = 0;
    if (hx > maxWidth - dp(44)) hx = Math.max(0, maxWidth - dp(44));
    unlockHandleParams.x = hx;
    int hy = layoutParams.y;
    if (hy < dp(4)) hy = dp(4);
    if (hy > maxHeight - dp(44)) hy = Math.max(dp(4), maxHeight - dp(44));
    unlockHandleParams.y = hy;
    try {
      windowManager.addView(handle, unlockHandleParams);
      unlockHandleView = handle;
    } catch (Throwable ignored) {}
  }

  private void removeUnlockHandle() {
    if (unlockHandleView == null || windowManager == null) return;
    try {
      windowManager.removeView(unlockHandleView);
    } catch (Throwable ignored) {}
    unlockHandleView = null;
    unlockHandleParams = null;
  }

  public void unlockView() {
    isLock = false;
    // 车机（v1.9.84）：解锁后移除那个 🔒 悬浮球
    removeUnlockHandle();
    if (windowManager == null || textView == null) return;
    layoutParams.flags = getLayoutParamsFlags();

    if (Build.VERSION.SDK_INT > Build.VERSION_CODES.R) {
      layoutParams.alpha = 1.0f;
    }
    textView.setBackgroundColor(Color.TRANSPARENT);
    try {
      windowManager.updateViewLayout(textView, layoutParams);
    } catch (Throwable ignored) {}
  }

  public void setColor(String unplayColor, String playedColor, String shadowColor) {
    this.unplayColor = unplayColor;
    this.playedColor = playedColor;
    this.shadowColor = shadowColor;
    if (textView == null) return;
    textView.setTextColor(parseColor(playedColor));
    textView.setShadowColor(parseColor(shadowColor));
    // windowManager.updateViewLayout(textView, layoutParams);
  }

  public void setLyricTextPosition(String textX, String textY) {
    this.textX = textX;
    this.textY = textY;
    if (windowManager == null || textView == null) return;
    int textPositionX;
    int textPositionY;
    // Log.d("Lyric", "textX: " + textX + "  textY: " + textY);
    switch (textX) {
      case "CENTER":
        textPositionX = Gravity.CENTER_HORIZONTAL;
        break;
      case "RIGHT":
        textPositionX = Gravity.END;
        break;
      case "LEFT":
      default:
        textPositionX = Gravity.START;
        break;
    }
    switch (textY) {
      case "CENTER":
        textPositionY = Gravity.CENTER_VERTICAL;
        break;
      case "BOTTOM":
        textPositionY = Gravity.BOTTOM;
        break;
      case "TOP":
      default:
        textPositionY = Gravity.TOP;
        break;
    }
    textView.setGravity(textPositionX | textPositionY);
    windowManager.updateViewLayout(textView, layoutParams);
  }

  public void setAlpha(float alpha) {
    this.alpha = alpha;
    if (textView == null) return;
    textView.setAlpha(alpha);
  }

  public void setSingleLine(boolean isSingleLine) {
    this.isSingleLine = isSingleLine;
    if (textView == null) return;
    hideActionBar();
    windowManager.removeView(textView);
    createTextView();
    textView.setWidth(layoutParams.width);
    textView.setHeight(layoutParams.height);
    windowManager.addView(textView, layoutParams);

    if (isLock) lockView();
    else unlockView();

    setLyric(currentLyric, currentExtendedLyrics);
  }

  public void setShowToggleAnima(boolean showToggleAnima) {
    isShowToggleAnima = showToggleAnima;
    if (textView == null) return;
    textView.setShowAnima(showToggleAnima);
  }

  public void setTextSize(float size) {
    this.textSize = size;
    if (windowManager == null || textView == null) return;
    textView.setTextSize(size);
    setLayoutParamsHeight();
    windowManager.updateViewLayout(textView, layoutParams);
  }

  public void destroyView() {
    hideActionBar();
    if (textView == null || windowManager == null) return;
    windowManager.removeView(textView);
    textView = null;
    removeOrientationEvent();
  }

  public void destroy() {
    destroyView();
    windowManager = null;
    layoutParams = null;
  }
}
