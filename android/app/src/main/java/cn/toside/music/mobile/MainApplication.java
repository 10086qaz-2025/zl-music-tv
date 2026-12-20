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
      // 车机（v1.9.106）：用 MainPackageConfig 传 Fresco 配置 —— 这是 RN 官方方式。
      //
      // 【v1.9.104 为什么会闪退】
      // 那一版试图用「移除名字含 Fresco 的 package，再添加自定义 FrescoPackage」，
      // 但 MainReactPackage 的类名里没有 "Fresco"，移除判断没命中。
      // 结果 MainReactPackage 和我的 FrescoPackage 都注册了 FrescoModule，
      // 同名模块冲突 → 启动即闪退。
      //
      // 【正确做法】
      // RN 的 MainReactPackage 支持通过 MainPackageConfig 接收自定义 ImagePipelineConfig：
      //     new PackageList(this, new MainPackageConfig.Builder()
      //         .setFrescoConfig(config).build())
      // 然后 MainReactPackage 内部会用：
      //     new FrescoModule(context, true, mConfig.getFrescoConfig())
      // 完全不产生重复模块。
      //
      // 【v1.9.100/101/103 的做法为什么也无效】
      // 那几版在 onCreate 里提前调 Fresco.initialize()，指望 RN 的
      // FrescoModule.hasBeenInitialized() 变 true。但 FrescoModule.java:46 的
      // sHasBeenInitialized 只在它自己的 initialize() 或
      // 带 hasBeenInitializedExternally=true 的构造函数里被置位，
      // 单独调 Fresco.initialize() 不会设置它 → RN 再初始化一次 → 配置被覆盖。
      com.facebook.imagepipeline.core.ImagePipelineConfig frescoConfig =
          com.facebook.imagepipeline.core.ImagePipelineConfig
              .newBuilder(MainApplication.this)
              .setDownsampleEnabled(true)
              .setBitmapsConfig(android.graphics.Bitmap.Config.RGB_565)
              .build();
      @SuppressWarnings("UnnecessaryLocalVariable")
      List<ReactPackage> packages = new PackageList(
          MainApplication.this,
          new com.facebook.react.shell.MainPackageConfig.Builder()
              .setFrescoConfig(frescoConfig)
              .build()
      ).getPackages();
      // Packages that cannot be autolinked yet can be added manually here, for example:
      // packages.add(new MyReactNativePackage());
      packages.add(new CachePackage());
      packages.add(new LyricPackage());
      packages.add(new UtilsPackage());
      packages.add(new CryptoPackage());
      packages.add(new UserApiPackage());
      packages.add(new QqLoginPackage());
      packages.add(new AudioEffectPackage());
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
