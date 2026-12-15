package cn.toside.music.mobile.utils;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 车机大灯 / 昼夜模式广播接收器（配合 Tasker 或车机系统发送显式广播）。
 *
 * 背景：吉利 E01 的大灯状态来自 CAN 总线，暴露在 logcat 的
 *   VehicleDataBuilder parseCanData: key = BCM_PositionLightSts, data = 0/1
 * 普通 App 无 READ_LOGS 权限读不到其它进程日志，因此本 App 不直接读 CAN，
 * 而是约定一个广播入口，由 Tasker（已有 logcat 监听能力）或车机系统转发：
 *
 *   action: cn.toside.music.mobile.zl.action.DAY_NIGHT_CHANGE
 *   extra : EXTRA_DAY_NIGHT_MODE  -> 0 = 日间 / 2 = 黑夜（对齐高德；兼容 1 = 黑夜）
 *
 * 收到后把昼夜状态推到 JS，主题选择「跟随大灯」时即时切换深浅色。
 */
public class DayNightReceiver extends BroadcastReceiver {

  public static final String ACTION_DAY_NIGHT_CHANGE = "cn.toside.music.mobile.zl.action.DAY_NIGHT_CHANGE";
  public static final String EXTRA_MODE = "EXTRA_DAY_NIGHT_MODE";

  @Override
  public void onReceive(Context context, Intent intent) {
    if (intent == null) return;
    String mode;
    if (intent.hasExtra(EXTRA_MODE)) {
      int v = intent.getIntExtra(EXTRA_MODE, 0);
      mode = (v == 1 || v == 2) ? "night" : "day";
    } else {
      mode = intent.getStringExtra("mode");
      if (mode == null) mode = "day";
      if (!"night".equals(mode) && !"day".equals(mode)) mode = "day";
    }
    UtilsEvent.sendDayNightChanged(mode);
  }
}
