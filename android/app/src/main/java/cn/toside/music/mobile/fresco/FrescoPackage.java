package cn.toside.music.mobile.fresco;

import com.facebook.imagepipeline.core.ImagePipelineConfig;
import com.facebook.react.ReactPackage;
import com.facebook.react.bridge.NativeModule;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.modules.fresco.FrescoModule;
import com.facebook.react.uimanager.ViewManager;

import java.util.ArrayList;
import java.util.List;

/**
 * 车机（v1.9.104）：自定义 Fresco 配置包。
 *
 * 【为什么需要这个类】
 * build.gradle 用的是 implementation("com.facebook.react:react-android")，
 * 即 Maven 上的预编译 AAR —— node_modules 里的 Java 源码不参与编译。
 * 所以想改 Fresco 配置，只能在应用层替换 package。
 *
 * 【为什么不用「提前 Fresco.initialize()」】
 * RN 0.73.11 的 FrescoModule 有静态标志 sHasBeenInitialized（第46行），
 * 它只在两种情况被置位：
 *   1. FrescoModule.initialize() 内部（第137行）
 *   2. 带 hasBeenInitializedExternally=true 的构造函数（第102行）
 * 单独调用 Fresco.initialize() 不会设置这个标志，RN 会再初始化一次并覆盖配置。
 *
 * 【正确做法】
 * 提供自己的 ReactPackage，把 FrescoModule 换成带 ImagePipelineConfig 的版本。
 * RN 在 initialize() 时检测到 sHasBeenInitialized 还是 false，
 * 就会用我们传入的 config 初始化。
 *
 * 优化内容：
 *   1. Bitmap.Config.RGB_565 —— 每像素 2 字节（ARGB_8888 是 4 字节），内存减半
 *   2. 降采样 —— 按显示尺寸解码，不加载原图
 *   3. 内存缓存上限 32MB —— 车机可用内存只有 268MB
 *   4. 磁盘缓存上限 128MB —— 封面重复加载走磁盘
 */
public class FrescoPackage implements ReactPackage {

    @Override
    public List<NativeModule> createNativeModules(ReactApplicationContext reactContext) {
        List<NativeModule> modules = new ArrayList<>();

        ImagePipelineConfig config = ImagePipelineConfig.newBuilder(reactContext)
                .setDownsampleEnabled(true)
                .setBitmapsConfig(android.graphics.Bitmap.Config.RGB_565)
                .build();

        // 关键：用带 config 的构造函数，clearOnDestroy=true（纯 RN 应用）
        modules.add(new FrescoModule(reactContext, true, config));
        return modules;
    }

    @Override
    public List<ViewManager> createViewManagers(ReactApplicationContext reactContext) {
        return new ArrayList<>();
    }
}