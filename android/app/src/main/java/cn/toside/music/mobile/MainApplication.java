package cn.toside.music.mobile;

import com.facebook.react.PackageList;
import com.facebook.react.flipper.ReactNativeFlipper;
import com.reactnativenavigation.NavigationApplication;
import com.facebook.react.ReactNativeHost;
import com.facebook.react.ReactPackage;
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint;
import com.reactnativenavigation.react.NavigationReactNativeHost;
import java.util.List;

import cn.toside.music.mobile.audioeffect.AudioEffectPackage;
import cn.toside.music.mobile.cache.CachePackage;
import cn.toside.music.mobile.crypto.CryptoPackage;
import cn.toside.music.mobile.fresco.FrescoPackage;
import cn.toside.music.mobile.lyric.LyricPackage;
import cn.toside.music.mobile.qqmusic.QqLoginPackage;
import cn.toside.music.mobile.userApi.UserApiPackage;
import cn.toside.music.mobile.utils.UtilsPackage;

public class MainApplication extends NavigationApplication {

  private final ReactNativeHost mReactNativeHost =
      new NavigationReactNativeHost(this) {
        @Override
        public boolean getUseDeveloperSupport() {
          return BuildConfig.DEBUG;
        }

        @Override
    protected List<ReactPackage> getPackages() {
      @SuppressWarnings("UnnecessaryLocalVariable")
      List<ReactPackage> packages = new PackageList(this).getPackages();
      // Packages that cannot be autolinked yet can be added manually here, for example:
      // packages.add(new MyReactNativePackage());
      packages.add(new CachePackage());
      packages.add(new LyricPackage());
      packages.add(new UtilsPackage());
      packages.add(new CryptoPackage());
      packages.add(new UserApiPackage());
      packages.add(new QqLoginPackage());
      packages.add(new AudioEffectPackage());

      // 车机（v1.9.104）：用官方支持的方式替换 Fresco 配置。
      //
      // 【为什么不用「提前 Fresco.initialize()」】
      // v1.9.100 的做法是在 onCreate 里先调 Fresco.initialize()，
      // 指望 RN 的 FrescoModule.hasBeenInitialized() 变 true 从而跳过自己的初始化。
      // 但查 RN 0.73.11 源码 FrescoModule.java:46 可知：
      //     private static boolean sHasBeenInitialized = false;
      // 这个标志只在 FrescoModule 自己的 initialize() 里（第137行）或
      // 带 hasBeenInitializedExternally=true 的构造函数里（第102行）被置位。
      // 单独调 Fresco.initialize() 不会设置它 → RN 会再初始化一次 → 我们的配置被忽略。
      //
      // 【正确做法】替换 package 里的 FrescoModule，用带 config 的构造函数，
      // 让 RN 在 initialize() 时直接使用我们的 ImagePipelineConfig。
      //
      // 注意：RN 0.73.11 里没有 FrescoPackage 这个类（fresco 包下只有 FrescoModule），
      // 所以这里按「包含 FrescoModule 的 package」来识别并移除。
      for (int i = packages.size() - 1; i >= 0; i--) {
        ReactPackage pkg = packages.get(i);
        String name = pkg.getClass().getName();
        if (name.contains("Fresco")) {
          packages.remove(i);
        }
      }
      packages.add(new FrescoPackage());
      return packages;
    }

        @Override
        protected String getJSMainModuleName() {
          return "index";
        }

        @Override
        protected boolean isNewArchEnabled() {
          return BuildConfig.IS_NEW_ARCHITECTURE_ENABLED;
        }

        @Override
        protected Boolean isHermesEnabled() {
          return BuildConfig.IS_HERMES_ENABLED;
        }

        // 车机适配（v1.9.65）：bundle 不再加密，直接走 assets 里的明文 HBC。
        //
        // 返回 null = 让 RN 用默认逻辑从 assets/index.android.bundle 加载，
        // Hermes 会对它做零拷贝 mmap，不再有「解密 3.2MB → 写 filesDir → 再读回」的开销。
        //
        // 恢复加密：改回 return BundleCrypto.prepare(getApplicationContext());
        // 并在 app/build.gradle 里取消 zlEncryptReleaseBundle 的注释。
        @Override
        protected String getJSBundleFile() {
          BootTrace.mark("getJSBundleFile called (RN about to load JS bundle)");
          return null;
        }
      };

  @Override
  public ReactNativeHost getReactNativeHost() {
    return mReactNativeHost;
  }

  @Override
  public void onCreate() {
    BootTrace.init(this);
    BootTrace.mark("MainApplication.onCreate start");
    super.onCreate();
    BootTrace.mark("super.onCreate done (RN core + navigation init)");

    if (BuildConfig.IS_NEW_ARCHITECTURE_ENABLED) {
      // If you opted-in for the New Architecture, we load the native entry point for this app.
      DefaultNewArchitectureEntryPoint.load();
    }
    ReactNativeFlipper.initializeFlipper(this, getReactNativeHost().getReactInstanceManager());
    BootTrace.mark("MainApplication.onCreate end");
  }
}
