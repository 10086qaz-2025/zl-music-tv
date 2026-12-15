package cn.toside.music.mobile.utils;

import androidx.annotation.Nullable;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;

public class UtilsEvent {
  public static final String SCREEN_STATE = "screen-state";
  public static final String SCREEN_SIZE_CHANGED = "screen-size-changed";
  public static final String TV_REMOTE_EVENT = "tv-remote-event";
  public static final String LAN_SOURCE_EVENT = "lan-source-event";
  public static final String IME_EXIT_EVENT = "ime-exit";
  public static final String SYSTEM_COLOR_SCHEME_CHANGED = "system-color-scheme-changed";
  public static final String DAY_NIGHT_CHANGED = "day-night-changed";

  private static ReactApplicationContext sharedReactContext;

  private final ReactApplicationContext reactContext;
  UtilsEvent(ReactApplicationContext reactContext) {
    this.reactContext = reactContext;
    sharedReactContext = reactContext;
  }

  public void sendEvent(String eventName, @Nullable WritableMap params) {
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
      .emit(eventName, params);
  }

  public static void sendTVRemoteEvent(String eventType, int eventKeyAction, int repeatCount, int keyCode) {
    if (sharedReactContext == null || !sharedReactContext.hasActiveCatalystInstance()) return;

    WritableMap params = Arguments.createMap();
    params.putString("eventType", eventType);
    params.putInt("eventKeyAction", eventKeyAction);
    params.putInt("repeatCount", repeatCount);
    params.putInt("keyCode", keyCode);

    sharedReactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
      .emit(TV_REMOTE_EVENT, params);
  }

  public static void sendLanSourceEvent(String action, String payload) {
    if (sharedReactContext == null || !sharedReactContext.hasActiveCatalystInstance()) return;

    WritableMap params = Arguments.createMap();
    params.putString("action", action);
    params.putString("payload", payload == null ? "" : payload);

    sharedReactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
      .emit(LAN_SOURCE_EVENT, params);
  }

  public static void sendImeExit() {
    if (sharedReactContext == null || !sharedReactContext.hasActiveCatalystInstance()) return;

    sharedReactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
      .emit(IME_EXIT_EVENT, Arguments.createMap());
  }

  public static void sendSystemColorSchemeChanged(String colorScheme) {
    if (sharedReactContext == null || !sharedReactContext.hasActiveCatalystInstance()) return;

    WritableMap params = Arguments.createMap();
    params.putString("colorScheme", colorScheme == null ? "dark" : colorScheme);

    sharedReactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
      .emit(SYSTEM_COLOR_SCHEME_CHANGED, params);
  }

  public static void sendDayNightChanged(String mode) {
    if (sharedReactContext == null || !sharedReactContext.hasActiveCatalystInstance()) return;

    WritableMap params = Arguments.createMap();
    params.putString("mode", mode == null ? "day" : mode);

    sharedReactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
      .emit(DAY_NIGHT_CHANGED, params);
  }
}
