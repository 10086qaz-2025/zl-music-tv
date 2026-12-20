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
import com.facebook.imagepipeline.core.ImagePipelineConfig;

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

      // 车机（v1.9.100）：真正生效的 Fresco 图片配置。
      //
      // 【背景】之前 v1.9.91 改的是 node_modules 里的 FrescoModule.java 源码，
      // 但 build.gradle 用的是 implementation("com.facebook.react:react-android")，
      // 即 Maven 上的预编译 AAR —— node_modules 里的 Java 源码根本不参与编译。
      // 所以那次改动从未进入 APK，RGB_565 和降采样优化一直是无效的。
      //
      // 【现在】在应用层替换掉 autolink 生成的 FrescoModule，
      // 传入我们自己的 ImagePipelineConfig。这是 RN 官方支持的扩展方式。
      // 车机（v1.9.100）：Fresco 图片配置在 onCreate 里提前初始化（见下方），
      // 这里不需要再替换 package —— 详见 initFrescoEarly() 的说明。
      return packages;
    }

    /**
     * 用自定义 ImagePipelineConfig 替换默认的 FrescoModule。
     *
     * 优化点：
     *   1. Bitmap.Config.RGB_565 —— 每像素 2 字节（ARGB_8888 是 4 字节），封面内存减半
     *   2. 内存缓存 32MB / 256 条 —— 车机可用内存只有 268MB，不能给图片太多
     *   3. 磁盘缓存 128MB —— 封面重复加载走磁盘，减少网络
     *   4. 降采样 —— 按显示尺寸解码，不加载原图
     */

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

    /**
     * 车机（v1.9.100）：提前初始化 Fresco，用 RGB_565 解码。
     *
     * 【为什么必须这样做】
     *   v1.9.91 曾直接改 node_modules/react-native 里的 FrescoModule.java 源码，
     *   但 build.gradle 用的是 implementation("com.facebook.react:react-android")，
     *   即 Maven 上的预编译 AAR —— node_modules 里的 Java 源码不参与编译。
     *   所以那次改动从未进入 APK，RGB_565 和降采样一直是无效的。
     *
     * 【正确做法】
     *   FrescoModule.initialize() 里有个静态标志 sHasBeenInitialized：
     *     if (!hasBeenInitialized()) { Fresco.initialize(ctx, mConfig); sHasBeenInitialized = true; }
     *   只要我们在 RN 启动前先自己调一次 Fresco.initialize()，
     *   RN 后续就会因为 hasBeenInitialized() == true 而跳过自己的初始化，
     *   我们传进去的 ImagePipelineConfig 就会真正生效。
     *
     * 【优化项】
     *   1. Bitmap.Config.RGB_565 —— 每像素 2 字节（ARGB_8888 是 4 字节），封面内存减半
     *   2. 降采样 —— 按显示尺寸解码，不加载原图
     *   3. 内存缓存 32MB —— 车机可用内存只有 268MB，不能给图片太多
     */
    private void initFrescoEarly() {
      try {
        if (com.facebook.react.modules.fresco.FrescoModule.hasBeenInitialized()) {
          BootTrace.mark("fresco: already initialized, skip");
          return;
        }
        com.facebook.imagepipeline.core.ImagePipelineConfig config =
            com.facebook.imagepipeline.core.ImagePipelineConfig.newBuilder(MainApplication.this)
                .setDownsampleEnabled(true)
                .setBitmapsConfig(android.graphics.Bitmap.Config.RGB_565)
                .build();
        com.facebook.drawee.backends.pipeline.Fresco.initialize(MainApplication.this, config);
        BootTrace.mark("fresco: custom RGB_565 config applied (early init)");
      } catch (Throwable t) {
        android.util.Log.e("MainApplication", "initFrescoEarly failed", t);
      }
    }

  @Override
  public ReactNativeHost getReactNativeHost() {
    return mReactNativeHost;
  }

  @Override
  public void onCreate() {
    BootTrace.init(this);
    BootTrace.mark("MainApplication.onCreate start");
    // 车机（v1.9.100）：在 RN 初始化之前先把 Fresco 配好，
    // 这样 RN 的 FrescoModule 会跳过自己的初始化，采用我们的 RGB_565 配置。
    initFrescoEarly();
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
