package cn.toside.music.mobile;

import android.content.Context;
import android.os.SystemClock;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * 启动耗时追踪（车机排障用）。
 *
 * 目的：搞清楚「黑屏 7~8 秒」到底花在哪一段。
 * 从进程创建那一刻开始计时，每个关键节点追加一行到应用私有目录的 boot_trace.log，
 * 用户可以直接用文件管理器打开看（路径见 tracePath()）。
 *
 * 日志同时写 Logcat（tag=ZLBoot）和文件，文件每次进程启动都会重建。
 */
public final class BootTrace {
  private static final String TAG = "ZLBoot";
  private static final String FILE_NAME = "boot_trace.log";
  /**
   * 进程启动时刻。
   *
   * 注意：这里是 class 首次加载的时间，通常在 Application.onCreate 里，
   * 并不是真正的 process start——进程创建、加载 classes.dex（6.9MB）、
   * 链接 62 个 .so（9.6MB）都发生在它之前，这段是冷启动的「黑洞」。
   *
   * 为了把黑洞也量出来，改用 Process.getStartUptimeMillis()（API 24+），
   * 它返回的是内核记录的真实进程创建时刻。API < 24 时退回 uptimeMillis。
   */
  private static final long PROCESS_START = resolveProcessStart();

  private static long resolveProcessStart() {
    try {
      if (android.os.Build.VERSION.SDK_INT >= 24) {
        long start = android.os.Process.getStartUptimeMillis();
        if (start > 0) return start;
      }
    } catch (Throwable ignored) {}
    return SystemClock.uptimeMillis();
  }
  private static final SimpleDateFormat FMT = new SimpleDateFormat("HH:mm:ss.SSS", Locale.US);

  private static File sFile;
  private static boolean sReady;

  private BootTrace() {}

  public static synchronized void init(Context context) {
    if (sReady) return;
    try {
      // 写到外部私有目录（Android/data/<pkg>/files/），文件管理器能直接看到；
      // 外部不可用时回退到内部私有目录。
      File dir = context.getApplicationContext().getExternalFilesDir(null);
      if (dir == null) dir = context.getApplicationContext().getFilesDir();
      sFile = new File(dir, FILE_NAME);
      // 每次启动重建，避免历史日志混淆
      if (sFile.exists()) sFile.delete();
      sReady = true;
      mark("=== BootTrace started (Application.onCreate reached) ===");
      mark(">> 进程创建 -> Application.onCreate 这段（dex 加载 + so 链接）耗时见上面的毫秒数");
    } catch (Throwable t) {
      Log.e(TAG, "BootTrace init failed", t);
    }
  }

  /** 记录一个节点，自动带上距进程启动的毫秒数。 */
  public static synchronized void mark(String label) {
    long dt = SystemClock.uptimeMillis() - PROCESS_START;
    String line = "[" + FMT.format(new Date()) + "] +" + dt + "ms  " + label;
    Log.i(TAG, line);
    if (!sReady || sFile == null) return;
    FileOutputStream fos = null;
    try {
      fos = new FileOutputStream(sFile, true);
      fos.write((line + "\n").getBytes("UTF-8"));
      fos.flush();
    } catch (Throwable ignored) {
    } finally {
      if (fos != null) try { fos.close(); } catch (Throwable ignored) {}
    }
  }

  /** 记录异常堆栈。 */
  public static synchronized void markError(String label, Throwable t) {
    StringWriter sw = new StringWriter();
    if (t != null) t.printStackTrace(new PrintWriter(sw));
    mark(label + "\n" + sw);
  }

  /** 日志文件的绝对路径，方便在界面上提示用户去查看。 */
  public static String tracePath(Context context) {
    File dir = context.getApplicationContext().getExternalFilesDir(null);
    if (dir == null) dir = context.getApplicationContext().getFilesDir();
    return new File(dir, FILE_NAME).getAbsolutePath();
  }
}
