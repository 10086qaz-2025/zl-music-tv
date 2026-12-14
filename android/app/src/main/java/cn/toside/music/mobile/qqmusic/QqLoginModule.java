package cn.toside.music.mobile.qqmusic;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Color;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableArray;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * QQ 音乐网页登录：内置 WebView 打开 y.qq.com（桌面版 UA），
 * 轮询 CookieManager，一旦拿到 uin + qm_keyst/skey 就把整段 cookie 交回 JS。
 */
public class QqLoginModule extends ReactContextBaseJavaModule {

  private static final String DESKTOP_UA =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
          + "(KHTML, like Gecko) Chrome/120.0 Safari/537.36";
  private static final String DEFAULT_URL = "https://y.qq.com/";
  private static final int POLL_INTERVAL = 1200;
  private static final Pattern UIN_RX =
      Pattern.compile("(?:^|;\\s*)(?:wx)?uin=(?:o)?(\\d+)");

  private final ReactApplicationContext reactContext;
  private final Handler handler = new Handler(Looper.getMainLooper());

  private Dialog dialog;
  private WebView webView;
  private Promise pendingPromise;
  private Runnable pollTask;
  // 通用登录参数（openLoginEx 传入；openLogin 走 QQ 音乐默认值）
  private String[] cookieUrls = { "https://y.qq.com" };
  private String[] requiredKeys = { "qm_keyst=" };
  private boolean requireUin = true;
  private String tipText = "登录 QQ 音乐账号，成功后会自动返回（点右上角登录）";

  public QqLoginModule(ReactApplicationContext context) {
    super(context);
    this.reactContext = context;
  }

  @Override
  public String getName() {
    return "QqLoginModule";
  }

  @ReactMethod
  public void openLogin(String startUrl, Promise promise) {
    String[] urls = {
        "https://y.qq.com",
        "https://.qq.com",
        "https://graph.qq.com",
        "https://music.qq.com",
    };
    String[] required = { "qm_keyst=", "qqmusic_key=", "skey=" };
    openLoginInternal(startUrl, urls, required, "登录 QQ 音乐账号，成功后会自动返回（点右上角登录）",
        true, promise);
  }

  /**
   * 通用网页登录（v1.9.42 起用于网易云等其它音源）：
   * 传 cookie 采集域、必须命中的 cookie 名，轮询拿到就回传整段 cookie。
   *
   * @param startUrl      打开的登录页
   * @param cookieUrls    CookieManager.getCookie 要采的域（https://music.163.com 这类）
   * @param requiredKeys  任一出现在 cookie 里即视为登录成功（如 MUSIC_U=）
   * @param tipText       顶部提示文案
   * @param requireUin    是否还要求 cookie 里带数字 uin（QQ 音乐需要，其它站点传 false）
   */
  @ReactMethod
  public void openLoginEx(String startUrl, ReadableArray cookieUrls, ReadableArray requiredKeys,
      String tipText, boolean requireUin, Promise promise) {
    String[] urls = new String[cookieUrls == null ? 0 : cookieUrls.size()];
    for (int i = 0; i < urls.length; i++) urls[i] = cookieUrls.getString(i);
    String[] required = new String[requiredKeys == null ? 0 : requiredKeys.size()];
    for (int i = 0; i < required.length; i++) required[i] = requiredKeys.getString(i);
    openLoginInternal(startUrl, urls, required,
        TextUtils.isEmpty(tipText) ? "登录后会自动返回" : tipText, requireUin, promise);
  }

  private void openLoginInternal(String startUrl, String[] cookieUrls, String[] requiredKeys,
      String tipText, boolean requireUin, Promise promise) {
    final Activity activity = getCurrentActivity();
    if (activity == null) {
      promise.reject("no_activity", "当前没有可用界面");
      return;
    }
    if (pendingPromise != null) {
      promise.reject("busy", "登录窗口已经打开");
      return;
    }
    pendingPromise = promise;
    this.cookieUrls = cookieUrls;
    this.requiredKeys = requiredKeys;
    this.requireUin = requireUin;
    this.tipText = tipText;
    final String url = TextUtils.isEmpty(startUrl) ? DEFAULT_URL : startUrl;

    activity.runOnUiThread(() -> {
      try {
        showDialog(activity, url);
        startPoll();
      } catch (Throwable e) {
        closeDialog();
        rejectPending("open_failed", String.valueOf(e.getMessage()));
      }
    });
  }

  private void showDialog(Activity activity, String url) {
    Dialog d = new Dialog(activity, android.R.style.Theme_DeviceDefault_Light_NoActionBar);
    Window window = d.getWindow();
    if (window != null) {
      window.setLayout(WindowManager.LayoutParams.MATCH_PARENT,
          WindowManager.LayoutParams.MATCH_PARENT);
    }

    LinearLayout root = new LinearLayout(activity);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setBackgroundColor(Color.WHITE);

    TextView tip = new TextView(activity);
    tip.setText(tipText);
    tip.setTextSize(13);
    tip.setTextColor(Color.parseColor("#333333"));
    tip.setGravity(Gravity.CENTER_VERTICAL);
    tip.setPadding(24, 18, 24, 18);
    tip.setBackgroundColor(Color.parseColor("#F2F2F2"));
    root.addView(tip, new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

    WebView wv = new WebView(activity);
    WebSettings settings = wv.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setDatabaseEnabled(true);
    settings.setLoadWithOverviewMode(true);
    settings.setUseWideViewPort(true);
    settings.setBuiltInZoomControls(false);
    settings.setUserAgentString(DESKTOP_UA);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
      settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
      CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true);
    }
    CookieManager.getInstance().setAcceptCookie(true);
    CookieManager.getInstance().setCookie(url, "login_sig=");
    wv.setWebViewClient(new WebViewClient());
    wv.setWebChromeClient(new WebChromeClient());
    LinearLayout.LayoutParams wvLp = new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);
    root.addView(wv, wvLp);

    Button cancel = new Button(activity);
    cancel.setText("取消");
    cancel.setOnClickListener(v -> {
      closeDialog();
      rejectPending("cancel", "用户取消登录");
    });
    root.addView(cancel, new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

    d.setContentView(root);
    d.setCancelable(true);
    d.setOnCancelListener(di -> {
      closeDialog();
      rejectPending("cancel", "用户取消登录");
    });
    d.show();

    this.dialog = d;
    this.webView = wv;
    wv.loadUrl(url);
  }

  private void startPoll() {
    pollTask = new Runnable() {
      @Override
      public void run() {
        if (pendingPromise == null) return;
        String cookie = collectCookies();
        if (isUsable(cookie)) {
          Promise p = pendingPromise;
          pendingPromise = null;
          closeDialog();
          p.resolve(cookie);
          return;
        }
        handler.postDelayed(this, POLL_INTERVAL);
      }
    };
    handler.postDelayed(pollTask, POLL_INTERVAL);
  }

  /** 几个域的 cookie 合并，去重后拼成一行。 */
  private String collectCookies() {
    CookieManager cm = CookieManager.getInstance();
    StringBuilder sb = new StringBuilder();
    String[] urls = cookieUrls == null || cookieUrls.length == 0
        ? new String[] { "https://y.qq.com" }
        : cookieUrls;
    for (String u : urls) {
      String c = cm.getCookie(u);
      if (TextUtils.isEmpty(c)) continue;
      if (sb.length() > 0) sb.append("; ");
      sb.append(c);
    }
    return sb.toString();
  }

  private boolean isUsable(String cookie) {
    if (TextUtils.isEmpty(cookie)) return false;
    if (requireUin) {
      Matcher m = UIN_RX.matcher(cookie);
      if (!m.find()) return false;
    }
    if (requiredKeys == null || requiredKeys.length == 0) return true;
    for (String key : requiredKeys) {
      if (key != null && !key.isEmpty() && cookie.contains(key)) return true;
    }
    return false;
  }

  private void closeDialog() {
    handler.removeCallbacksAndMessages(null);
    final Dialog d = dialog;
    dialog = null;
    final WebView wv = webView;
    webView = null;
    if (d != null) {
      try {
        d.dismiss();
      } catch (Throwable ignored) { }
    }
    if (wv != null) {
      try {
        wv.stopLoading();
        wv.destroy();
      } catch (Throwable ignored) { }
    }
  }

  private void rejectPending(String code, String message) {
    Promise p = pendingPromise;
    pendingPromise = null;
    if (p != null) p.reject(code, message);
  }

}
