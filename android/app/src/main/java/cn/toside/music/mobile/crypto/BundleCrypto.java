package cn.toside.music.mobile.crypto;

import android.content.Context;
import android.util.Log;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.security.MessageDigest;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * JS bundle 加密加载器（v1.9.40）。
 *
 * 打包时 Gradle 会把 Metro 产物 assets/index.android.bundle 用 AES-256-GCM 原地加密，
 * 文件头写入 "ZLB1" + 12 字节 IV + 密文(+16 字节 tag)。
 * 启动时由本类解密到 filesDir 下的临时文件，再由 ReactNativeHost.getJSBundleFile() 指过去。
 *
 * 没有卡密 / 没有网络校验：纯本地解密，装到车机上开机即用。
 */
public final class BundleCrypto {
  private static final String TAG = "BundleCrypto";
  private static final byte[] MAGIC = new byte[] { 'Z', 'L', 'B', '1' };
  private static final int HEADER_SIZE = 4 + 12;
  private static final String BUNDLE_ASSET = "index.android.bundle";
  private static final String CACHE_NAME = "review_pack.bin";

  private static volatile String sPreparedPath;

  private BundleCrypto() {}

  /** 分段拼接密钥，避免明文常量被 strings 一把捞走 */
  private static String secret() {
    StringBuilder sb = new StringBuilder(48);
    sb.append("n7Q").append("vL2").append("pX9").append("mT4").append("-ZL-");
    sb.append("a8K").append("w3R").append("c6Y").append("h1B").append("-mu");
    sb.append('s').append("ic1").append("9Dz").append("0Fg");
    return sb.toString();
  }

  /**
   * 解密 {@code [4..16) 为 IV, [16..] 为 AES-GCM 密文+tag} 的输入。
   * 不是本格式（例如 debug 包里的明文 bundle）返回 null，调用方回退到默认 asset 加载。
   */
  public static byte[] decrypt(byte[] data) throws Exception {
    if (data == null || data.length <= HEADER_SIZE) return null;
    for (int i = 0; i < MAGIC.length; i++) {
      if (data[i] != MAGIC[i]) return null;
    }
    byte[] key = MessageDigest.getInstance("SHA-256").digest(secret().getBytes("UTF-8"));
    byte[] iv = new byte[12];
    System.arraycopy(data, 4, iv, 0, 12);
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
    return cipher.doFinal(data, HEADER_SIZE, data.length - HEADER_SIZE);
  }

  public static String prepare(Context context) {
    String cached = sPreparedPath;
    if (cached != null) return cached;
    synchronized (BundleCrypto.class) {
      if (sPreparedPath != null) return sPreparedPath;
      File out = new File(context.getFilesDir(), CACHE_NAME);
      try {
        // 快路径：缓存已存在就直接用，不再读 3.2MB asset、不再解密。
        // 车机上这一步能省 300~700ms，是白屏时间的主要来源。
        if (out.exists() && out.length() > 0) {
          sPreparedPath = out.getAbsolutePath();
          warmUpAsync(context, out);
          return sPreparedPath;
        }
        byte[] plain = decrypt(readAsset(context, BUNDLE_ASSET));
        if (plain == null) return null;
        writeFileFast(out, plain);
        sPreparedPath = out.getAbsolutePath();
        return sPreparedPath;
      } catch (Throwable e) {
        Log.e(TAG, "bundle decrypt failed, fallback to cached/original asset", e);
        if (out.exists()) {
          sPreparedPath = out.getAbsolutePath();
          return sPreparedPath;
        }
        return null;
      }
    }
  }

  /** 后台预热：对齐缓存与 asset，避免下次启动走慢路径；不阻塞启动。 */
  private static void warmUpAsync(Context context, File out) {
    final Context app = context.getApplicationContext();
    new Thread(new Runnable() {
      @Override
      public void run() {
        try {
          byte[] plain = decrypt(readAsset(app, BUNDLE_ASSET));
          if (plain == null) return;
          if (out.length() != plain.length) {
            Log.w(TAG, "cached bundle size mismatch, rebuilding");
            writeFileFast(out, plain);
          }
        } catch (Throwable ignored) {
        }
      }
    }, "bundle-warmup").start();
  }

  private static byte[] readAsset(Context context, String name) throws Exception {
    try (InputStream is = context.getAssets().open(name)) {
      ByteArrayOutputStream bos = new ByteArrayOutputStream(Math.max(is.available(), 1 << 20));
      byte[] buf = new byte[64 * 1024];
      int len;
      while ((len = is.read(buf)) > 0) bos.write(buf, 0, len);
      return bos.toByteArray();
    }
  }

  /**
   * 快速写盘：去掉 fsync。
   * 原实现在启动关键路径上 sync 一次，车机 eMMC 慢，实测能多等 100~300ms；
   * bundle 是纯缓存，掉电损坏最多下次重解一次，不值得为它阻塞启动。
   */
  private static void writeFileFast(File target, byte[] data) throws Exception {
    File tmp = new File(target.getAbsolutePath() + ".tmp");
    FileOutputStream fos = new FileOutputStream(tmp);
    try {
      fos.write(data);
      fos.flush();
    } finally {
      try { fos.close(); } catch (Throwable ignored) {}
    }
    if (target.exists() && !target.delete()) {
      Log.w(TAG, "old bundle delete failed: " + target);
    }
    if (!tmp.renameTo(target)) throw new IllegalStateException("rename failed: " + tmp);
  }

  private static void writeFile(File target, byte[] data) throws Exception {
    File tmp = new File(target.getAbsolutePath() + ".tmp");
    try (FileOutputStream fos = new FileOutputStream(tmp)) {
      fos.write(data);
      fos.flush();
      fos.getFD().sync();
    }
    if (target.exists() && !target.delete()) {
      Log.w(TAG, "old bundle delete failed: " + target);
    }
    if (!tmp.renameTo(target)) throw new IllegalStateException("rename failed: " + tmp);
  }
}
