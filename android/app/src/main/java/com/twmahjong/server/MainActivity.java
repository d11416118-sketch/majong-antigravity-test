package com.twmahjong.server;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import com.chaquo.python.PyObject;
import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;

import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URI;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

public class MainActivity extends Activity {
    private static final int PORT = 5001;
    private static final int FILE_CHOOSER_REQUEST_CODE = 1001;
    private static final String PREFS_NAME = "tw_mahjong_android_prefs";
    private static final String PREF_CUSTOM_SERVER = "custom_server_url";

    private WebView webView;
    private LinearLayout loadingOverlay;
    private TextView loadingText;
    private Button hostControlButton;
    private ValueCallback<Uri[]> filePathCallback;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private PyObject pythonServerModule;
    private static final String LOCAL_URL = "http://127.0.0.1:" + PORT + "/";
    private String currentTargetUrl = LOCAL_URL;

    private static String origin(String url) {
        if (url == null) return null;
        try {
            URI uri = URI.create(url);
            boolean https = "https".equalsIgnoreCase(uri.getScheme());
            if (!https && !"http".equalsIgnoreCase(uri.getScheme())) return null;
            String host = uri.getHost();
            int port = uri.getPort();
            if (host == null || uri.getRawUserInfo() != null || port == 0 || port > 65535) {
                return null;
            }
            if (port == -1) port = https ? 443 : 80;
            return (https ? "https://" : "http://") + host.toLowerCase(Locale.ROOT) + ":" + port;
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    private boolean allowed(String url) {
        String source = origin(url);
        return source != null && (source.equals(origin(LOCAL_URL))
                || source.equals("http://localhost:" + PORT)
                || source.equals(origin(currentTargetUrl)));
    }

    private void openExternal(Uri uri) {
        if (origin(uri.toString()) == null) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (android.content.ActivityNotFoundException | SecurityException e) {
            Toast.makeText(this, "無法開啟外部瀏覽器", Toast.LENGTH_SHORT).show();
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#141817"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#141817"));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setAllowFileAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);

        webView.addJavascriptInterface(new AndroidBridge(), "MahjongAndroid");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (allowed(request.getUrl().toString())) return false;
                if (request.isForMainFrame()) openExternal(request.getUrl());
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                // POST 與歷史導覽可能略過 shouldOverrideUrlLoading。
                if (!allowed(url)) {
                    view.stopLoading();
                    openExternal(Uri.parse(url));
                    view.loadUrl(currentTargetUrl);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                loadingOverlay.setVisibility(View.GONE);
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams
            ) {
                if (MainActivity.this.filePathCallback != null) {
                    MainActivity.this.filePathCallback.onReceiveValue(null);
                }
                MainActivity.this.filePathCallback = filePathCallback;
                try {
                    Intent intent = fileChooserParams.createIntent();
                    startActivityForResult(intent, FILE_CHOOSER_REQUEST_CODE);
                } catch (Exception e) {
                    MainActivity.this.filePathCallback = null;
                    return false;
                }
                return true;
            }
        });

        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        loadingOverlay = new LinearLayout(this);
        loadingOverlay.setOrientation(LinearLayout.VERTICAL);
        loadingOverlay.setGravity(Gravity.CENTER);
        loadingOverlay.setBackgroundColor(Color.parseColor("#141817"));
        int pad = dp(24);
        loadingOverlay.setPadding(pad, pad, pad, pad);

        ProgressBar spinner = new ProgressBar(this);
        loadingOverlay.addView(spinner, new LinearLayout.LayoutParams(dp(48), dp(48)));

        loadingText = new TextView(this);
        loadingText.setText("正在啟動手機內建麻將伺服器...");
        loadingText.setTextColor(Color.parseColor("#F8F4E8"));
        loadingText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        loadingText.setTypeface(Typeface.DEFAULT_BOLD);
        loadingText.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams textParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        textParams.topMargin = dp(16);
        loadingOverlay.addView(loadingText, textParams);

        root.addView(loadingOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        hostControlButton = new Button(this);
        hostControlButton.setText("主機 / IP");
        hostControlButton.setTextColor(Color.parseColor("#1F2933"));
        hostControlButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        hostControlButton.setTypeface(Typeface.DEFAULT_BOLD);
        hostControlButton.setAllCaps(false);
        GradientDrawable pillBg = new GradientDrawable();
        pillBg.setColor(Color.parseColor("#D9D49A2A"));
        pillBg.setCornerRadius(dp(16));
        pillBg.setStroke(dp(1), Color.parseColor("#F8F4E8"));
        hostControlButton.setBackground(pillBg);
        hostControlButton.setPadding(dp(10), dp(4), dp(10), dp(4));
        hostControlButton.setMinimumHeight(dp(28));
        hostControlButton.setMinHeight(dp(28));
        hostControlButton.setMinimumWidth(0);
        hostControlButton.setMinWidth(0);
        hostControlButton.setOnClickListener(v -> showServerControlDialog());

        FrameLayout.LayoutParams btnParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                 dp(30),
                Gravity.BOTTOM | Gravity.LEFT
        );
        btnParams.leftMargin = dp(10);
        btnParams.bottomMargin = dp(8);
        root.addView(hostControlButton, btnParams);

        setContentView(root);

        startEmbeddedPythonServer();
    }

    private void startEmbeddedPythonServer() {
        new Thread(() -> {
            try {
                if (!Python.isStarted()) {
                    Python.start(new AndroidPlatform(getApplicationContext()));
                }
                Python py = Python.getInstance();
                pythonServerModule = py.getModule("android_server");
                String ipsCsv = String.join(",", detectDeviceLanIps());
                pythonServerModule.callAttr(
                        "start_background_server",
                        getFilesDir().getAbsolutePath(),
                        ipsCsv,
                        PORT
                );
                waitForServerAndLoad(0);
            } catch (Exception e) {
                mainHandler.post(() -> {
                    loadingText.setText("伺服器啟動失敗：" + e.getMessage());
                    Toast.makeText(this, "啟動失敗：" + e.getMessage(), Toast.LENGTH_LONG).show();
                });
            }
        }, "PythonBootstrapThread").start();
    }

    private void waitForServerAndLoad(int attempt) {
        new Thread(() -> {
            boolean ready = false;
            try {
                URL url = new URL("http://127.0.0.1:" + PORT + "/api/server-info");
                HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(400);
                conn.setReadTimeout(400);
                int code = conn.getResponseCode();
                conn.disconnect();
                ready = (code == 200);
            } catch (Exception ignored) {
            }

            if (ready) {
                mainHandler.post(() -> {
                    SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                    String savedUrl = prefs.getString(PREF_CUSTOM_SERVER, "");
                    currentTargetUrl = origin(savedUrl) != null ? savedUrl : LOCAL_URL;
                    webView.loadUrl(currentTargetUrl);
                });
            } else if (attempt < 60) {
                mainHandler.postDelayed(() -> waitForServerAndLoad(attempt + 1), 250);
            } else {
                String err = "";
                if (pythonServerModule != null) {
                    try {
                        err = pythonServerModule.callAttr("get_last_error").toString();
                    } catch (Exception ignored) {
                    }
                }
                final String finalErr = err;
                mainHandler.post(() -> loadingText.setText("伺服器啟動逾時\n" + finalErr));
            }
        }).start();
    }

    private List<String> detectDeviceLanIps() {
        List<String> ips = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            if (interfaces != null) {
                for (NetworkInterface nif : Collections.list(interfaces)) {
                    if (!nif.isUp() || nif.isLoopback()) {
                        continue;
                    }
                    for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                        if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                            String host = addr.getHostAddress();
                            if (host != null && !host.startsWith("127.") && !host.startsWith("10.0.2.")) {
                                ips.add(host);
                            }
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return ips;
    }

    private void showServerControlDialog() {
        List<String> lanIps = detectDeviceLanIps();
        if (pythonServerModule != null) {
            try {
                pythonServerModule.callAttr("update_extra_lan_ips", String.join(",", lanIps));
            } catch (Exception ignored) {
            }
        }

        StringBuilder lanText = new StringBuilder();
        if (lanIps.isEmpty()) {
            lanText.append("尚未偵測到區網 IP（請連接 Wi-Fi 或開啟手機個人熱點）");
        } else {
            for (String ip : lanIps) {
                if (lanText.length() > 0) {
                    lanText.append("\n");
                }
                lanText.append("http://").append(ip).append(":").append(PORT).append("/");
            }
        }

        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(18);
        container.setPadding(pad, dp(12), pad, dp(8));

        TextView infoView = new TextView(this);
        infoView.setText(
                "【本機伺服器已啟動】\n" +
                "同 Wi-Fi 或連上此手機熱點的其他手機／平板／電腦，可在瀏覽器或此 App 輸入以下網址連線：\n\n" +
                lanText + "\n\n" +
                "【切換此 App 連線目標】\n" +
                "留空代表使用本機伺服器（127.0.0.1:" + PORT + "）；若要連往別台主機，請輸入對方網址："
        );
        infoView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        container.addView(infoView);

        final EditText serverInput = new EditText(this);
        serverInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        serverInput.setHint("http://192.168.x.x:5001/");
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        serverInput.setText(prefs.getString(PREF_CUSTOM_SERVER, ""));
        container.addView(serverInput);

        final String primaryLanUrl = lanIps.isEmpty()
                ? "http://127.0.0.1:" + PORT + "/"
                : "http://" + lanIps.get(0) + ":" + PORT + "/";

        new AlertDialog.Builder(this)
                .setTitle("台灣麻將 - 手機主機與連線設定")
                .setView(container)
                .setPositiveButton("套用並重新整理", (dialog, which) -> {
                    String custom = serverInput.getText().toString().trim();
                    if (!custom.isEmpty() && !custom.startsWith("http://") && !custom.startsWith("https://")) {
                        if (!custom.contains(":")) {
                            custom = "http://" + custom + ":" + PORT + "/";
                        } else {
                            custom = "http://" + custom;
                        }
                    }
                    if (!custom.isEmpty() && origin(custom) == null) {
                        Toast.makeText(this, "請輸入有效的 HTTP 或 HTTPS 網址", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    prefs.edit().putString(PREF_CUSTOM_SERVER, custom).apply();
                    currentTargetUrl = custom.isEmpty() ? LOCAL_URL : custom;
                    webView.loadUrl(currentTargetUrl);
                    Toast.makeText(this, "已切換至：" + currentTargetUrl, Toast.LENGTH_SHORT).show();
                })
                .setNeutralButton("複製本機區網網址", (dialog, which) -> {
                    ClipboardManager clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (clipboard != null) {
                        clipboard.setPrimaryClip(ClipData.newPlainText("Mahjong LAN URL", primaryLanUrl));
                        Toast.makeText(this, "已複製：" + primaryLanUrl, Toast.LENGTH_SHORT).show();
                    }
                })
                .setNegativeButton("用回本機主機", (dialog, which) -> {
                    prefs.edit().remove(PREF_CUSTOM_SERVER).apply();
                    currentTargetUrl = LOCAL_URL;
                    webView.loadUrl(currentTargetUrl);
                    Toast.makeText(this, "已切回本機伺服器", Toast.LENGTH_SHORT).show();
                })
                .show();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQUEST_CODE && filePathCallback != null) {
            Uri[] results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            android.webkit.WebBackForwardList history = webView.copyBackForwardList();
            if (history.getCurrentIndex() > 0
                    && allowed(history.getItemAtIndex(history.getCurrentIndex() - 1).getUrl())) {
                webView.goBack();
            } else {
                webView.clearHistory();
                webView.loadUrl(currentTargetUrl);
            }
        } else {
            new AlertDialog.Builder(this)
                    .setTitle("離開台灣麻將")
                    .setMessage("確定要關閉麻將應用程式嗎？（若本機正在主持房間，關閉後房間將會中斷）")
                    .setPositiveButton("確定關閉", (d, w) -> finish())
                    .setNegativeButton("取消", null)
                    .show();
        }
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
        ));
    }

    public class AndroidBridge {
        @JavascriptInterface
        public String getLanUrlsJson() {
            // Bridge 在背景執行緒呼叫，getUrl 只能在 UI 執行緒讀取。
            FutureTask<Boolean> check = new FutureTask<>(() -> allowed(webView.getUrl()));
            mainHandler.post(check);
            try {
                if (!check.get(1, TimeUnit.SECONDS)) return "[]";
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return "[]";
            } catch (java.util.concurrent.ExecutionException | java.util.concurrent.TimeoutException e) {
                return "[]";
            }
            List<String> ips = detectDeviceLanIps();
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < ips.size(); i++) {
                if (i > 0) sb.append(",");
                sb.append("\"http://").append(ips.get(i)).append(":").append(PORT).append("/\"");
            }
            sb.append("]");
            return sb.toString();
        }

        @JavascriptInterface
        public void openHostDialog() {
            mainHandler.post(() -> {
                if (allowed(webView.getUrl())) showServerControlDialog();
            });
        }

        // The floating host button sits on the player's melds, so the page hides it at the table.
        @JavascriptInterface
        public void setHostButtonVisible(boolean visible) {
            mainHandler.post(() -> {
                if (allowed(webView.getUrl())) {
                    hostControlButton.setVisibility(visible ? View.VISIBLE : View.GONE);
                }
            });
        }
    }
}
