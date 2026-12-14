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

    // v1.9.47：锁定后不再整窗 NOT_TOUCHABLE —— 否则连「解锁」都点不到。
    // 改成仍可接收触摸，但拖动被 isLock 拦截，轻点只弹一个「解锁」。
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
    int maxAllowed = (int) (maxWidth * widthPercentage);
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
    widthPercentage = (float) options.getDouble("width", 35) / 100f;
    // 夹住上限：窗口贴满屏宽会让左右拖动行程归零
    if (widthPercentage > 0.9f) widthPercentage = 0.9f;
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

    if (!isSingleLine) {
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
    if (widthPercentage > 0.9f) widthPercentage = 0.9f;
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
        if (isLock) break;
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
        if (Math.abs(moveAccX) >= tapSlop || Math.abs(moveAccY) >= tapSlop) {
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
  private final float tapSlop = 14f;
  // v1.9.48：轻点不再弹操作条，改为「按住 500ms 长按」才呼出（锁定/解锁/切歌），
  // 拖动直接拖不弹菜单，彻底解决误触频繁弹出「锁定/解锁」的问题。
  private final Handler longPressHandler = new Handler();
  private Runnable longPressRunnable = null;
  private boolean longPressTriggered = false;

  private int dp(float value) {
    return (int) (value * reactContext.getResources().getDisplayMetrics().density + 0.5f);
  }

  private LinearLayout.LayoutParams actionItemParams(int widthDp) {
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(widthDp), dp(44));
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
    if (isLock) {
      // 锁定时只有一个「解锁」出口，符合「锁定才不可点不可拖」的预期
      bar.addView(buildActionItem("🔓 解锁歌词", "unlock", 118));
    } else {
      bar.addView(buildActionItem("⏮", "prev"));
      // 用中性 ⏯ 图标：原生侧拿不到稳定的播放态，避免出现「暂停」时显示 ▶ 的错位
      bar.addView(buildActionItem("⏯", "toggle"));
      bar.addView(buildActionItem("⏭", "next"));
      bar.addView(buildActionItem("🔒", "lock"));
    }

    actionBarParams = new WindowManager.LayoutParams();
    actionBarParams.type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
      ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
      : WindowManager.LayoutParams.TYPE_PHONE;
    actionBarParams.format = PixelFormat.TRANSLUCENT;
    actionBarParams.flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
      | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;
    actionBarParams.width = WindowManager.LayoutParams.WRAP_CONTENT;
    actionBarParams.height = WindowManager.LayoutParams.WRAP_CONTENT;
    actionBarParams.gravity = Gravity.TOP | Gravity.LEFT;
    int barWidth = isLock ? dp(118 + 8 + 12) : dp(52 * 4 + 8 * 4 + 12);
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
      actionBarHandler.removeCallbacks(hideActionBarRunnable);
      actionBarHandler.postDelayed(hideActionBarRunnable, 6000);
    } catch (Throwable e) {
      actionBar = null;
      Log.e("Lyric", "showActionBar: " + e.getMessage());
    }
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

  public void lockView() {
    isLock = true;
    // 锁定后窗口仍可点（只能弹出「解锁」），所以这里不隐藏操作条，等用户用按钮解锁
    if (windowManager == null || textView == null) return;
    layoutParams.flags = getLayoutParamsFlags();

    if (Build.VERSION.SDK_INT > Build.VERSION_CODES.R) {
      layoutParams.alpha = 0.8f;
    }
    textView.setBackgroundColor(Color.TRANSPARENT);
    windowManager.updateViewLayout(textView, layoutParams);
  }

  public void unlockView() {
    isLock = false;
    if (windowManager == null || textView == null) return;
    layoutParams.flags = getLayoutParamsFlags();

    if (Build.VERSION.SDK_INT > Build.VERSION_CODES.R) {
      layoutParams.alpha = 1.0f;
    }
    textView.setBackgroundColor(Color.TRANSPARENT);
    windowManager.updateViewLayout(textView, layoutParams);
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
