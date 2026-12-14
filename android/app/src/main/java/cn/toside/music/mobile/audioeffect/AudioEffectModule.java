package cn.toside.music.mobile.audioeffect;

import android.media.audiofx.BassBoost;
import android.media.audiofx.Equalizer;
import android.media.audiofx.LoudnessEnhancer;
import android.media.audiofx.PresetReverb;
import android.media.audiofx.Virtualizer;
import android.util.Log;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;

import com.guichaguri.trackplayer.service.MusicManager;

/**
 * v1.9.48：内置音效（均衡器 / 低音增强 / 虚拟环绕）。
 *
 * 依赖 react-native-track-player 里为 ExoPlayer 固定的 audio session（MusicManager.getAudioSessionId()），
 * 用系统 AudioEffect 框架把效果只挂到本播放器的音频流上，不影响车机导航、电话等其他声音。
 * 播放器尚未创建时 session 为 0，此时效果走全局输出 mix，仍可用（车机 Android 5.1 上全局效果完全可用）。
 */
public class AudioEffectModule extends ReactContextBaseJavaModule {
  private static final String TAG = "AudioEffect";

  private final ReactApplicationContext reactContext;

  private Equalizer equalizer;
  private BassBoost bassBoost;
  private Virtualizer virtualizer;
  private PresetReverb reverb;
  private LoudnessEnhancer loudness;
  private int boundSession = -1;

  AudioEffectModule(ReactApplicationContext reactContext) {
    super(reactContext);
    this.reactContext = reactContext;
  }

  @Override
  public String getName() {
    return "AudioEffectModule";
  }

  /** 当前绑定到的音频会话（0 = 尚未创建播放器，走全局输出） */
  private int currentSession() {
    int session = MusicManager.getAudioSessionId();
    return session != 0 ? session : 0;
  }

  /** session 变化时释放旧效果，下次访问时按新 session 重建 */
  private void ensureSession() {
    int session = currentSession();
    if (boundSession == session) return;
    releaseAll();
    boundSession = session;
  }

  private Equalizer ensureEqualizer() {
    ensureSession();
    if (equalizer != null) return equalizer;
    try {
      equalizer = new Equalizer(0, boundSession);
      return equalizer;
    } catch (Throwable e) {
      Log.w(TAG, "Equalizer unavailable: " + e.getMessage());
      equalizer = null;
      return null;
    }
  }

  private BassBoost ensureBassBoost() {
    ensureSession();
    if (bassBoost != null) return bassBoost;
    try {
      bassBoost = new BassBoost(0, boundSession);
      return bassBoost;
    } catch (Throwable e) {
      Log.w(TAG, "BassBoost unavailable: " + e.getMessage());
      bassBoost = null;
      return null;
    }
  }

  private Virtualizer ensureVirtualizer() {
    ensureSession();
    if (virtualizer != null) return virtualizer;
    try {
      virtualizer = new Virtualizer(0, boundSession);
      return virtualizer;
    } catch (Throwable e) {
      Log.w(TAG, "Virtualizer unavailable: " + e.getMessage());
      virtualizer = null;
      return null;
    }
  }

  private PresetReverb ensureReverb() {
    ensureSession();
    if (reverb != null) return reverb;
    try {
      reverb = new PresetReverb(0, boundSession);
      return reverb;
    } catch (Throwable e) {
      Log.w(TAG, "PresetReverb unavailable: " + e.getMessage());
      reverb = null;
      return null;
    }
  }

  private LoudnessEnhancer ensureLoudness() {
    ensureSession();
    if (loudness != null) return loudness;
    try {
      loudness = new LoudnessEnhancer(boundSession);
      return loudness;
    } catch (Throwable e) {
      Log.w(TAG, "LoudnessEnhancer unavailable: " + e.getMessage());
      loudness = null;
      return null;
    }
  }

  /** 能力与当前状态（供 JS 侧音效页回显） */
  @ReactMethod
  public void getStatus(Promise promise) {
    try {
      ensureSession();
      WritableMap result = Arguments.createMap();
      result.putInt("sessionId", boundSession);

      Equalizer eq = ensureEqualizer();
      if (eq == null) {
        result.putNull("equalizer");
      } else {
        WritableMap eqMap = Arguments.createMap();
        short bands = eq.getNumberOfBands();
        short[] range = eq.getBandLevelRange();
        eqMap.putInt("bands", bands);
        eqMap.putInt("levelMin", range[0]);
        eqMap.putInt("levelMax", range[1]);
        eqMap.putBoolean("enabled", eq.getEnabled());
        WritableArray freqs = Arguments.createArray();
        for (short i = 0; i < bands; i++) {
          int[] freq = eq.getBandFreqRange(i);
          freqs.pushInt(freq[1]); // 中心频率（Hz）
        }
        eqMap.putArray("centerFreqs", freqs);
        result.putMap("equalizer", eqMap);
      }

      BassBoost bb = ensureBassBoost();
      if (bb == null) {
        result.putNull("bassBoost");
      } else {
        WritableMap bbMap = Arguments.createMap();
        bbMap.putBoolean("enabled", bb.getEnabled());
        bbMap.putInt("strength", bb.getRoundedStrength());
        result.putMap("bassBoost", bbMap);
      }

      Virtualizer vz = ensureVirtualizer();
      if (vz == null) {
        result.putNull("virtualizer");
      } else {
        WritableMap vzMap = Arguments.createMap();
        vzMap.putBoolean("enabled", vz.getEnabled());
        vzMap.putInt("strength", vz.getRoundedStrength());
        result.putMap("virtualizer", vzMap);
      }

      PresetReverb rv = ensureReverb();
      if (rv == null) {
        result.putNull("reverb");
      } else {
        WritableMap rvMap = Arguments.createMap();
        rvMap.putBoolean("enabled", rv.getEnabled());
        rvMap.putInt("preset", rv.getPreset());
        result.putMap("reverb", rvMap);
      }

      LoudnessEnhancer ld = ensureLoudness();
      if (ld == null) {
        result.putNull("loudness");
      } else {
        WritableMap ldMap = Arguments.createMap();
        ldMap.putBoolean("enabled", ld.getEnabled());
        ldMap.putDouble("gain", ld.getTargetGain());
        result.putMap("loudness", ldMap);
      }

      promise.resolve(result);
    } catch (Throwable e) {
      promise.reject("GET_STATUS_ERROR", e.getMessage(), e);
    }
  }

  /** 低音增强：strength 0~1000 */
  @ReactMethod
  public void setBassBoost(int strength, boolean enabled, Promise promise) {
    try {
      BassBoost bb = ensureBassBoost();
      if (bb == null) {
        promise.reject("UNSUPPORTED", "设备不支持低音增强");
        return;
      }
      int s = Math.max(0, Math.min(1000, strength));
      bb.setStrength((short) s);
      bb.setEnabled(enabled);
      promise.resolve(true);
    } catch (Throwable e) {
      promise.reject("BASS_BOOST_ERROR", e.getMessage(), e);
    }
  }

  /** 虚拟环绕：strength 0~1000 */
  @ReactMethod
  public void setVirtualizer(int strength, boolean enabled, Promise promise) {
    try {
      Virtualizer vz = ensureVirtualizer();
      if (vz == null) {
        promise.reject("UNSUPPORTED", "设备不支持虚拟环绕");
        return;
      }
      int s = Math.max(0, Math.min(1000, strength));
      vz.setStrength((short) s);
      vz.setEnabled(enabled);
      promise.resolve(true);
    } catch (Throwable e) {
      promise.reject("VIRTUALIZER_ERROR", e.getMessage(), e);
    }
  }

  /**
   * 混响预设。preset 取值：0=关、2=房间(中房)、5=大厅(大厅堂)、6=板(金属板)。
   * preset=0 时强制关闭；其余 preset 写入 PresetReverb 并按 enabled 启停。
   */
  @ReactMethod
  public void setReverbPreset(int preset, boolean enabled, Promise promise) {
    try {
      PresetReverb rv = ensureReverb();
      if (rv == null) {
        promise.reject("UNSUPPORTED", "设备不支持混响");
        return;
      }
      int p = Math.max(0, Math.min(6, preset));
      if (p == 0) {
        rv.setEnabled(false);
      } else {
        rv.setPreset((short) p);
        rv.setEnabled(enabled);
      }
      promise.resolve(true);
    } catch (Throwable e) {
      promise.reject("REVERB_ERROR", e.getMessage(), e);
    }
  }

  /** 响度增益：targetGain 单位毫分贝（mB），0~1000（约 0~10dB） */
  @ReactMethod
  public void setLoudness(int targetGain, boolean enabled, Promise promise) {
    try {
      LoudnessEnhancer ld = ensureLoudness();
      if (ld == null) {
        promise.reject("UNSUPPORTED", "设备不支持响度增益");
        return;
      }
      int g = Math.max(0, Math.min(1000, targetGain));
      ld.setTargetGain(g);
      ld.setEnabled(enabled && g > 0);
      promise.resolve(true);
    } catch (Throwable e) {
      promise.reject("LOUDNESS_ERROR", e.getMessage(), e);
    }
  }

  /** 设置单个均衡器频段增益，level 单位毫分贝（mB） */
  @ReactMethod
  public void setEqualizerBand(int band, int level, Promise promise) {
    try {
      Equalizer eq = ensureEqualizer();
      if (eq == null) {
        promise.reject("UNSUPPORTED", "设备不支持均衡器");
        return;
      }
      short[] range = eq.getBandLevelRange();
      short clamped = (short) Math.max(range[0], Math.min(range[1], level));
      eq.setBandLevel((short) band, clamped);
      promise.resolve(true);
    } catch (Throwable e) {
      promise.reject("EQUALIZER_BAND_ERROR", e.getMessage(), e);
    }
  }

  /** 均衡器开关 */
  @ReactMethod
  public void setEqualizerEnabled(boolean enabled, Promise promise) {
    try {
      Equalizer eq = ensureEqualizer();
      if (eq == null) {
        promise.reject("UNSUPPORTED", "设备不支持均衡器");
        return;
      }
      eq.setEnabled(enabled);
      promise.resolve(true);
    } catch (Throwable e) {
      promise.reject("EQUALIZER_ERROR", e.getMessage(), e);
    }
  }

  /** 一键重置：关闭所有效果并释放 */
  @ReactMethod
  public void resetAll(Promise promise) {
    try {
      releaseAll();
      boundSession = -1;
      promise.resolve(true);
    } catch (Throwable e) {
      promise.reject("RESET_ERROR", e.getMessage(), e);
    }
  }

  private void releaseAll() {
    if (equalizer != null) {
      try { equalizer.setEnabled(false); } catch (Throwable ignored) { }
      try { equalizer.release(); } catch (Throwable ignored) { }
      equalizer = null;
    }
    if (bassBoost != null) {
      try { bassBoost.setEnabled(false); } catch (Throwable ignored) { }
      try { bassBoost.release(); } catch (Throwable ignored) { }
      bassBoost = null;
    }
    if (virtualizer != null) {
      try { virtualizer.setEnabled(false); } catch (Throwable ignored) { }
      try { virtualizer.release(); } catch (Throwable ignored) { }
      virtualizer = null;
    }
    if (reverb != null) {
      try { reverb.setEnabled(false); } catch (Throwable ignored) { }
      try { reverb.release(); } catch (Throwable ignored) { }
      reverb = null;
    }
    if (loudness != null) {
      try { loudness.setEnabled(false); } catch (Throwable ignored) { }
      try { loudness.release(); } catch (Throwable ignored) { }
      loudness = null;
    }
  }
}
