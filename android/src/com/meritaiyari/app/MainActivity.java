package com.meritaiyari.app;

import android.accounts.AccountManager;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

public class MainActivity extends Activity {

    private static volatile boolean sCrashShieldInstalled = false;

    private WebView mWebView;
    private NativeFirebaseBridge mFirebaseBridge;
    private long mLastBackPress = 0;
    private volatile boolean mIsActivityForeground = false;

    // Bounded background executors prevent unbounded thread-spawning OOM/SIGABRT & keep WebView JavaBridge non-blocking
    private final ExecutorService mProgressIoExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService mNetExecutor = Executors.newFixedThreadPool(2);
    private final AtomicReference<String> mPendingProgressJson = new AtomicReference<>(null);
    private final AtomicBoolean mProgressWriteScheduled = new AtomicBoolean(false);
    // Bounded zero-IPC-overflow handoff buffer for large Google Docs (prevents Android Binder TransactionTooLargeException / evaluateJavascript OOM)
    private final java.util.concurrent.ConcurrentHashMap<String, String> mNativeDocResults = new java.util.concurrent.ConcurrentHashMap<>();

    private void recordDiagnosticEvent(String tag, Throwable t) {
        try {
            StringBuilder sb = new StringBuilder();
            sb.append(new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", java.util.Locale.US).format(new java.util.Date()));
            sb.append(" [").append(tag != null ? tag : "ERR").append("] ");
            if (t != null) {
                StringWriter sw = new StringWriter();
                t.printStackTrace(new PrintWriter(sw));
                String trace = sw.toString();
                sb.append(trace.length() > 1400 ? trace.substring(0, 1400) : trace);
            }
            SharedPreferences prefs = getApplicationContext().getSharedPreferences("mt_crash_prefs", Context.MODE_PRIVATE);
            prefs.edit().putString("last_crash_log", sb.toString()).apply();
        } catch (Throwable ignored) {}
    }

    private void installProcessCrashShield() {
        if (sCrashShieldInstalled) return;
        sCrashShieldInstalled = true;
        final Context appCtx = getApplicationContext();
        final Thread.UncaughtExceptionHandler previousHandler = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            @Override
            public void uncaughtException(Thread thread, Throwable ex) {
                boolean isMainThread = (thread == android.os.Looper.getMainLooper().getThread());
                try {
                    StringBuilder sb = new StringBuilder();
                    sb.append(new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", java.util.Locale.US).format(new java.util.Date()));
                    sb.append(" [").append(isMainThread ? "MAIN" : ("BG:" + (thread != null ? thread.getName() : "unknown"))).append("] ");
                    if (ex != null) {
                        StringWriter sw = new StringWriter();
                        ex.printStackTrace(new PrintWriter(sw));
                        String trace = sw.toString();
                        sb.append(trace.length() > 1600 ? trace.substring(0, 1600) : trace);
                    }
                    SharedPreferences prefs = appCtx.getSharedPreferences("mt_crash_prefs", Context.MODE_PRIVATE);
                    prefs.edit().putString("last_crash_log", sb.toString()).apply();
                } catch (Throwable ignored) {}

                // Absorb non-fatal background thread exceptions so a transient Firebase/network/audio thread error
                // NEVER kills the whole app process and kicks the user to the home screen!
                if (!isMainThread && !(ex instanceof VirtualMachineError)) {
                    return;
                }
                if (previousHandler != null) {
                    previousHandler.uncaughtException(thread, ex);
                }
            }
        });
    }

    private String jsQuote(String value) {
        return JSONObject.quote(value != null ? value : "")
            .replace("\u2028", "\\u2028")
            .replace("\u2029", "\\u2029");
    }

    private void evalJsOnUi(final String script) {
        if (script == null || script.isEmpty()) return;
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (mWebView != null && !isFinishing() && (Build.VERSION.SDK_INT < Build.VERSION_CODES.JELLY_BEAN_MR1 || !isDestroyed())) {
                        mWebView.evaluateJavascript(script, null);
                    }
                } catch (Throwable ignored) {}
            }
        });
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                "app_updates",
                "App Updates",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Notifications for app updates and download progress");
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    public class WebAppInterface {
        private Context mContext;

        WebAppInterface(Context context) {
            mContext = context;
        }

        @JavascriptInterface
        public String getInstalledVersionName() {
            try {
                android.content.pm.PackageInfo pInfo = getPackageManager().getPackageInfo(getPackageName(), 0);
                if (pInfo != null && pInfo.versionName != null && !pInfo.versionName.isEmpty()) {
                    return pInfo.versionName;
                }
            } catch (Exception ignored) {}
            return BuildConfig.APP_VERSION_NAME;
        }

        @JavascriptInterface
        public long getInstalledVersionCode() {
            try {
                android.content.pm.PackageInfo pInfo = getPackageManager().getPackageInfo(getPackageName(), 0);
                if (pInfo != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        return pInfo.getLongVersionCode();
                    } else {
                        return pInfo.versionCode;
                    }
                }
            } catch (Exception ignored) {}
            return BuildConfig.VERSION_CODE;
        }

        @JavascriptInterface
        public void showUpdateAvailableNotification(final String versionName, final String message) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        createNotificationChannel();
                        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                        if (nm == null) return;

                        Intent intent = new Intent(MainActivity.this, MainActivity.class);
                        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                        intent.putExtra("OPEN_UPDATE_MODAL", true);
                        PendingIntent pi = PendingIntent.getActivity(
                            MainActivity.this, 0, intent,
                            Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE) : PendingIntent.FLAG_UPDATE_CURRENT
                        );

                        Notification.Builder builder;
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            builder = new Notification.Builder(MainActivity.this, "app_updates");
                        } else {
                            builder = new Notification.Builder(MainActivity.this);
                        }

                        builder.setContentTitle("🎉 नया अपडेट उपलब्ध है (" + versionName + ")")
                               .setContentText(message != null ? message : "1-क्लिक में नया अपडेट इंस्टॉल करने हेतु टैप करें")
                               .setSmallIcon(R.mipmap.ic_launcher)
                               .setContentIntent(pi)
                               .setAutoCancel(true);

                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                            builder.setPriority(Notification.PRIORITY_HIGH);
                        }

                        nm.notify(1001, builder.build());
                    } catch (Exception e) {
                        e.printStackTrace();
                    }
                }
            });
        }

        @JavascriptInterface
        public void downloadAndInstallApk(final String downloadUrl, final String versionName) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    HttpURLConnection conn = null;
                    InputStream is = null;
                    java.io.FileOutputStream fos = null;
                    final NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                    createNotificationChannel();

                    try {
                        String safeVer = (versionName != null && !versionName.trim().isEmpty()) ? versionName.trim() : BuildConfig.APP_VERSION_NAME;
                        String currentUrl = downloadUrl;
                        if (currentUrl == null || currentUrl.isEmpty()) {
                            currentUrl = "https://github.com/revantram/Meri-Teyari-/releases/download/" + (safeVer.startsWith("v") ? safeVer : ("v" + safeVer)) + "/MeriTaiyari_MCQ_Prep.apk";
                        }

                        // Follow HTTP redirects (GitHub Releases redirect 302 to AWS S3)
                        int redirects = 0;
                        while (redirects < 6) {
                            URL url = new URL(currentUrl);
                            conn = (HttpURLConnection) url.openConnection();
                            conn.setInstanceFollowRedirects(true);
                            conn.setConnectTimeout(25000);
                            conn.setReadTimeout(35000);
                            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android " + Build.VERSION.RELEASE + "; MeriTaiyariApp)");
                            int code = conn.getResponseCode();
                            if (code == HttpURLConnection.HTTP_MOVED_PERM || code == HttpURLConnection.HTTP_MOVED_TEMP || code == 307 || code == 308 || code == 302 || code == 301) {
                                String loc = conn.getHeaderField("Location");
                                if (loc != null) {
                                    conn.disconnect();
                                    currentUrl = loc;
                                    redirects++;
                                    continue;
                                }
                            }
                            break;
                        }

                        final long totalBytes = conn.getContentLengthLong();
                        is = conn.getInputStream();

                        java.io.File destFile = new java.io.File(android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS), "MeriTaiyari_MCQ_Prep.apk");
                        try {
                            destFile.getParentFile().mkdirs();
                            fos = new java.io.FileOutputStream(destFile);
                        } catch (Exception e) {
                            destFile = new java.io.File(getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS), "MeriTaiyari_MCQ_Prep.apk");
                            destFile.getParentFile().mkdirs();
                            fos = new java.io.FileOutputStream(destFile);
                        }

                        byte[] buffer = new byte[8192];
                        long downloadedBytes = 0;
                        int read;
                        long lastUiUpdate = 0;

                        while ((read = is.read(buffer)) != -1) {
                            fos.write(buffer, 0, read);
                            downloadedBytes += read;

                            long now = System.currentTimeMillis();
                            if (now - lastUiUpdate > 120 || downloadedBytes == totalBytes) {
                                lastUiUpdate = now;
                                final int percent = totalBytes > 0 ? (int)((downloadedBytes * 100) / totalBytes) : 50;
                                final long curBytes = downloadedBytes;
                                final long totBytes = totalBytes;

                                evalJsOnUi("window.onUpdateDownloadProgress && window.onUpdateDownloadProgress(" + percent + ", " + curBytes + ", " + totBytes + ")");

                                if (nm != null) {
                                    try {
                                        Notification.Builder pb;
                                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                            pb = new Notification.Builder(MainActivity.this, "app_updates");
                                        } else {
                                            pb = new Notification.Builder(MainActivity.this);
                                        }
                                        String curMb = String.format(java.util.Locale.US, "%.1f", curBytes / (1024.0 * 1024.0));
                                        String totMb = String.format(java.util.Locale.US, "%.1f", totBytes / (1024.0 * 1024.0));
                                        pb.setContentTitle("मेरी तैयारी (" + safeVer + ") डाउनलोड हो रही है...")
                                          .setContentText(percent + "% पूर्ण (" + curMb + " / " + totMb + " MB)")
                                          .setSmallIcon(R.mipmap.ic_launcher)
                                          .setProgress(100, percent, false)
                                          .setOngoing(true);
                                        nm.notify(1002, pb.build());
                                    } catch (Throwable ignored) {}
                                }
                            }
                        }

                        fos.flush();
                        fos.close();
                        fos = null;
                        is.close();
                        is = null;

                        final java.io.File finalApk = destFile;

                        if (nm != null) {
                            try {
                                Notification.Builder cb;
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                    cb = new Notification.Builder(MainActivity.this, "app_updates");
                                } else {
                                    cb = new Notification.Builder(MainActivity.this);
                                }
                                cb.setContentTitle("✅ मेरी तैयारी (" + safeVer + ") डाउनलोड पूर्ण!")
                                  .setContentText("1-क्लिक में इंस्टॉल करने हेतु टैप करें")
                                  .setSmallIcon(R.mipmap.ic_launcher)
                                  .setAutoCancel(true)
                                  .setOngoing(false);
                                nm.notify(1002, cb.build());
                            } catch (Throwable ignored) {}
                        }

                        evalJsOnUi("window.onUpdateDownloadComplete && window.onUpdateDownloadComplete(" + jsQuote(finalApk.getAbsolutePath()) + ")");
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                try {
                                    installDownloadedApk(finalApk.getAbsolutePath());
                                } catch (Throwable ignored) {}
                            }
                        });

                    } catch (final Throwable e) {
                        e.printStackTrace();
                        final String errMsg = (e != null && e.getMessage() != null && !e.getMessage().isEmpty())
                            ? e.getMessage()
                            : (e != null ? e.toString() : "अज्ञात त्रुटि");
                        if (nm != null) {
                            try {
                                Notification.Builder eb;
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                    eb = new Notification.Builder(MainActivity.this, "app_updates");
                                } else {
                                    eb = new Notification.Builder(MainActivity.this);
                                }
                                eb.setContentTitle("❌ अपडेट डाउनलोड विफल")
                                  .setContentText(errMsg)
                                  .setSmallIcon(R.mipmap.ic_launcher)
                                  .setAutoCancel(true)
                                  .setOngoing(false);
                                nm.notify(1002, eb.build());
                            } catch (Throwable ignored) {}
                        }
                        evalJsOnUi("window.onUpdateDownloadError && window.onUpdateDownloadError(" + jsQuote(errMsg) + ")");
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                try {
                                    if (!isFinishing()) {
                                        Toast.makeText(MainActivity.this, "अपडेट डाउनलोड में त्रुटि: " + errMsg, Toast.LENGTH_LONG).show();
                                    }
                                } catch (Throwable ignored) {}
                            }
                        });
                    } finally {
                        try { if (fos != null) fos.close(); } catch (Exception ignored) {}
                        try { if (is != null) is.close(); } catch (Exception ignored) {}
                        if (conn != null) conn.disconnect();
                    }
                }
            }).start();
        }

        @JavascriptInterface
        public void saveUserSession(final String sessionJson) {
            try {
                SharedPreferences prefs = mContext.getSharedPreferences("mt_auth_prefs", Context.MODE_PRIVATE);
                prefs.edit().putString("user_profile_json", sessionJson != null ? sessionJson : "").apply();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public String loadUserSession() {
            try {
                SharedPreferences prefs = mContext.getSharedPreferences("mt_auth_prefs", Context.MODE_PRIVATE);
                return prefs.getString("user_profile_json", "");
            } catch (Throwable e) {
                return "";
            }
        }

        @JavascriptInterface
        public void clearUserSession() {
            try {
                SharedPreferences prefs = mContext.getSharedPreferences("mt_auth_prefs", Context.MODE_PRIVATE);
                prefs.edit().remove("user_profile_json").apply();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public String getLastCrashLog() {
            try {
                SharedPreferences prefs = mContext.getSharedPreferences("mt_crash_prefs", Context.MODE_PRIVATE);
                return prefs.getString("last_crash_log", "");
            } catch (Throwable e) {
                return "";
            }
        }

        @JavascriptInterface
        public void clearLastCrashLog() {
            try {
                SharedPreferences prefs = mContext.getSharedPreferences("mt_crash_prefs", Context.MODE_PRIVATE);
                prefs.edit().remove("last_crash_log").apply();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public boolean saveStudyProgress(final String progressJson) {
            if (progressJson == null || progressJson.trim().isEmpty()) return false;
            // Non-blocking coalesced disk write: never stall WebView JavaBridge thread with synchronous fsync()!
            mPendingProgressJson.set(progressJson);
            if (mProgressWriteScheduled.compareAndSet(false, true)) {
                mProgressIoExecutor.execute(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            while (true) {
                                String latestJson = mPendingProgressJson.getAndSet(null);
                                if (latestJson == null) {
                                    mProgressWriteScheduled.set(false);
                                    if (mPendingProgressJson.get() == null) break;
                                    if (!mProgressWriteScheduled.compareAndSet(false, true)) break;
                                    continue;
                                }
                                writeStudyProgressFileSafely(latestJson);
                            }
                        } catch (Throwable ignored) {
                            mProgressWriteScheduled.set(false);
                        }
                    }
                });
            }
            return true;
        }

        private void writeStudyProgressFileSafely(final String progressJson) {
            try {
                java.io.File targetFile = new java.io.File(mContext.getFilesDir(), "mt_study_progress.json");
                java.io.File tempFile = new java.io.File(mContext.getFilesDir(), "mt_study_progress.json.tmp");
                byte[] bytes = progressJson.getBytes(StandardCharsets.UTF_8);
                java.io.FileOutputStream fos = new java.io.FileOutputStream(tempFile);
                try {
                    fos.write(bytes);
                    fos.flush();
                } finally {
                    fos.close();
                }
                if (targetFile.exists()) {
                    targetFile.delete();
                }
                if (!tempFile.renameTo(targetFile)) {
                    java.io.FileOutputStream directFos = new java.io.FileOutputStream(targetFile);
                    try {
                        directFos.write(bytes);
                        directFos.flush();
                    } finally {
                        directFos.close();
                    }
                    tempFile.delete();
                }
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public String loadStudyProgress() {
            try {
                java.io.File targetFile = new java.io.File(mContext.getFilesDir(), "mt_study_progress.json");
                if (!targetFile.exists() || !targetFile.isFile()) return "";
                java.io.FileInputStream fis = new java.io.FileInputStream(targetFile);
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                try {
                    byte[] buffer = new byte[8192];
                    int n;
                    while ((n = fis.read(buffer)) != -1) {
                        out.write(buffer, 0, n);
                    }
                } finally {
                    fis.close();
                }
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            } catch (Exception e) {
                e.printStackTrace();
                return "";
            }
        }

        @JavascriptInterface
        public void clearStudyProgress() {
            try {
                java.io.File targetFile = new java.io.File(mContext.getFilesDir(), "mt_study_progress.json");
                if (targetFile.exists()) targetFile.delete();
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void installDownloadedApk(final String filePath) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    java.io.File apkFile = null;
                    try {
                        apkFile = new java.io.File(filePath != null ? filePath : "/sdcard/Download/MeriTaiyari_MCQ_Prep.apk");
                        if (!apkFile.exists()) {
                            apkFile = new java.io.File(android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS), "MeriTaiyari_MCQ_Prep.apk");
                        }
                        if (!apkFile.exists()) {
                            apkFile = new java.io.File(getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS), "MeriTaiyari_MCQ_Prep.apk");
                        }
                        if (!apkFile.exists()) {
                            final String missingPath = apkFile.getAbsolutePath();
                            runOnUiThread(new Runnable() {
                                @Override
                                public void run() {
                                    Toast.makeText(MainActivity.this, "APK फ़ाइल Download फ़ोल्डर में नहीं मिली: " + missingPath, Toast.LENGTH_LONG).show();
                                }
                            });
                            return;
                        }

                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                            runOnUiThread(new Runnable() {
                                @Override
                                public void run() {
                                    android.content.Intent permIntent = new android.content.Intent(
                                        android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                        android.net.Uri.parse("package:" + getPackageName())
                                    );
                                    startActivity(permIntent);
                                    Toast.makeText(MainActivity.this, "कृपया 'Unknown Apps' इंस्टॉल करने की अनुमति दें और पुनः इंस्टॉल बटन दबाएं", Toast.LENGTH_LONG).show();
                                }
                            });
                            return;
                        }

                        // Primary: Official Android PackageInstaller.Session API (launches system installer directly; never opens AntiGem / chooser!)
                        PackageInstaller installer = getPackageManager().getPackageInstaller();
                        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
                            PackageInstaller.SessionParams.MODE_FULL_INSTALL
                        );
                        params.setAppPackageName(getPackageName());
                        int sessionId = installer.createSession(params);
                        PackageInstaller.Session session = installer.openSession(sessionId);
                        java.io.FileInputStream fis = null;
                        java.io.OutputStream os = null;
                        try {
                            fis = new java.io.FileInputStream(apkFile);
                            os = session.openWrite("meri_taiyari_update.apk", 0, apkFile.length());
                            byte[] buf = new byte[16384];
                            int len;
                            while ((len = fis.read(buf)) != -1) {
                                os.write(buf, 0, len);
                            }
                            session.fsync(os);
                        } finally {
                            try { if (os != null) os.close(); } catch (Exception ignored) {}
                            try { if (fis != null) fis.close(); } catch (Exception ignored) {}
                        }

                        Intent callbackIntent = new Intent(MainActivity.this, MainActivity.class);
                        callbackIntent.setAction("com.meritaiyari.app.APK_INSTALL_COMMIT");
                        // FLAG_MUTABLE (0x02000000) is required on Android 12+ so OS can attach EXTRA_STATUS & EXTRA_INTENT
                        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? 0x02000000 : 0);
                        PendingIntent pendingIntent = PendingIntent.getActivity(MainActivity.this, sessionId, callbackIntent, piFlags);
                        session.commit(pendingIntent.getIntentSender());
                        session.close();
                    } catch (final Exception e) {
                        e.printStackTrace();
                        // Fallback: ACTION_INSTALL_PACKAGE with content:// GenericFileProvider URI
                        final java.io.File fallbackFile = apkFile;
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                try {
                                    if (fallbackFile == null || !fallbackFile.exists()) return;
                                    android.net.Uri provUri = android.net.Uri.parse("content://" + getPackageName() + ".provider" + fallbackFile.getAbsolutePath());
                                    Intent installIntent = new Intent(Intent.ACTION_INSTALL_PACKAGE);
                                    installIntent.setData(provUri);
                                    installIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                                    installIntent.putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true);
                                    installIntent.putExtra(Intent.EXTRA_RETURN_RESULT, false);
                                    startActivity(installIntent);
                                } catch (Exception ex) {
                                    Toast.makeText(MainActivity.this, "इंस्टॉल प्रारंभ करने में त्रुटि: " + ex.getMessage(), Toast.LENGTH_LONG).show();
                                }
                            }
                        });
                    }
                }
            }).start();
        }

        @JavascriptInterface
        public void showToast(String message) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(mContext, message, Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void shareWhatsApp(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        android.content.Intent sendIntent = new android.content.Intent();
                        sendIntent.setAction(android.content.Intent.ACTION_SEND);
                        sendIntent.putExtra(android.content.Intent.EXTRA_TEXT, text);
                        sendIntent.setType("text/plain");
                        sendIntent.setPackage("com.whatsapp");
                        startActivity(sendIntent);
                    } catch (Exception e) {
                        try {
                            android.content.Intent shareIntent = new android.content.Intent(android.content.Intent.ACTION_SEND);
                            shareIntent.setType("text/plain");
                            shareIntent.putExtra(android.content.Intent.EXTRA_TEXT, text);
                            startActivity(android.content.Intent.createChooser(shareIntent, "प्रश्न शेयर करें"));
                        } catch (Exception ex) {
                            Toast.makeText(MainActivity.this, "शेयर नहीं हो सका", Toast.LENGTH_SHORT).show();
                        }
                    }
                }
            });
        }

        @JavascriptInterface
        public void saveHtmlAsPdf(final String htmlContent, final String fileName, final String jobTitle) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.KITKAT) {
                            Toast.makeText(MainActivity.this, "PDF निर्माण हेतु Android 4.4+ आवश्यक है", Toast.LENGTH_SHORT).show();
                            return;
                        }

                        final WebView pdfWebView = new WebView(MainActivity.this);
                        WebSettings settings = pdfWebView.getSettings();
                        settings.setJavaScriptEnabled(false);
                        settings.setLoadsImagesAutomatically(true);
                        settings.setDefaultTextEncodingName("UTF-8");

                        pdfWebView.setWebViewClient(new WebViewClient() {
                            @Override
                            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                                try {
                                    android.view.ViewParent p = view.getParent();
                                    if (p instanceof android.view.ViewGroup) {
                                        ((android.view.ViewGroup) p).removeView(view);
                                    }
                                    view.destroy();
                                } catch (Throwable ignored) {}
                                return true;
                            }

                            @Override
                            public void onPageFinished(WebView view, String url) {
                                try {
                                    String safeTitle = (jobTitle != null && !jobTitle.trim().isEmpty()) 
                                        ? jobTitle.replaceAll("[^a-zA-Z0-9\u0900-\u097F_ -]", "_") 
                                        : "MeriTaiyari_Quiz";
                                    String cleanFileName = (fileName != null && !fileName.trim().isEmpty()) 
                                        ? fileName.replaceAll("[^a-zA-Z0-9\u0900-\u097F_.-]", "_") 
                                        : (safeTitle + ".pdf");
                                    if (!cleanFileName.toLowerCase().endsWith(".pdf")) {
                                        cleanFileName += ".pdf";
                                    }

                                    final java.io.File destFile = new java.io.File(getCacheDir(), cleanFileName);

                                    PrintAttributes printAttributes = new PrintAttributes.Builder()
                                        .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                                        .setResolution(new PrintAttributes.Resolution("pdf", "pdf", 300, 300))
                                        .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                                        .build();

                                    final PrintDocumentAdapter adapter;
                                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                                        adapter = pdfWebView.createPrintDocumentAdapter(safeTitle);
                                    } else {
                                        adapter = pdfWebView.createPrintDocumentAdapter();
                                    }

                                    android.print.PdfPrintHelper.printToPdf(adapter, printAttributes, destFile, new android.print.PdfPrintHelper.Callback() {
                                        @Override
                                        public void onSuccess(final java.io.File file) {
                                            runOnUiThread(new Runnable() {
                                                @Override
                                                public void run() {
                                                    android.net.Uri openUri = null;
                                                    try {
                                                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                                                            android.content.ContentValues cv = new android.content.ContentValues();
                                                            cv.put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, file.getName());
                                                            cv.put(android.provider.MediaStore.MediaColumns.MIME_TYPE, "application/pdf");
                                                            cv.put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, android.os.Environment.DIRECTORY_DOWNLOADS);
                                                            android.net.Uri uri = getContentResolver().insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                                                            if (uri != null) {
                                                                try (java.io.InputStream in = new java.io.FileInputStream(file);
                                                                     java.io.OutputStream out = getContentResolver().openOutputStream(uri)) {
                                                                    byte[] buf = new byte[8192];
                                                                    int len;
                                                                    while ((len = in.read(buf)) > 0) {
                                                                        out.write(buf, 0, len);
                                                                    }
                                                                }
                                                                openUri = uri;
                                                            }
                                                        } else {
                                                            java.io.File downloadDir = android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS);
                                                            if (!downloadDir.exists()) downloadDir.mkdirs();
                                                            java.io.File pubFile = new java.io.File(downloadDir, file.getName());
                                                            try (java.io.InputStream in = new java.io.FileInputStream(file);
                                                                 java.io.OutputStream out = new java.io.FileOutputStream(pubFile)) {
                                                                byte[] buf = new byte[8192];
                                                                int len;
                                                                while ((len = in.read(buf)) > 0) out.write(buf, 0, len);
                                                            }
                                                            android.media.MediaScannerConnection.scanFile(
                                                                MainActivity.this,
                                                                new String[]{pubFile.getAbsolutePath()},
                                                                new String[]{"application/pdf"},
                                                                null
                                                            );
                                                            openUri = androidx.core.content.FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", pubFile);
                                                        }
                                                        Toast.makeText(MainActivity.this, "✅ PDF डाउनलोड हो गई है: Download/" + file.getName(), Toast.LENGTH_LONG).show();
                                                        if (openUri != null) {
                                                            Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                                                            viewIntent.setDataAndType(openUri, "application/pdf");
                                                            viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                                                            startActivity(Intent.createChooser(viewIntent, "PDF खोलें"));
                                                        }
                                                    } catch (Exception e) {
                                                        Toast.makeText(MainActivity.this, "PDF खोलने में त्रुटि: " + e.getMessage(), Toast.LENGTH_SHORT).show();
                                                    }
                                                    try {
                                                        pdfWebView.destroy();
                                                    } catch (Exception ignored) {}
                                                }
                                            });
                                        }

                                        @Override
                                        public void onError(final String message) {
                                            runOnUiThread(new Runnable() {
                                                @Override
                                                public void run() {
                                                    Toast.makeText(MainActivity.this, "PDF सहेजने में विफल: " + message, Toast.LENGTH_SHORT).show();
                                                    try { pdfWebView.destroy(); } catch (Exception ignored) {}
                                                }
                                            });
                                        }
                                    });
                                } catch (Exception e) {
                                    Toast.makeText(MainActivity.this, "PDF निर्माण त्रुटि: " + e.getMessage(), Toast.LENGTH_SHORT).show();
                                    try { pdfWebView.destroy(); } catch (Exception ignored) {}
                                }
                            }
                        });

                        pdfWebView.loadDataWithBaseURL("file:///android_asset/", htmlContent, "text/html", "UTF-8", null);

                    } catch (Exception e) {
                        Toast.makeText(MainActivity.this, "PDF त्रुटि: " + e.getMessage(), Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }

        @JavascriptInterface
        public void printDocument(final String jobName) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (mWebView == null || isFinishing()) return;
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                            PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                            PrintDocumentAdapter printAdapter = mWebView.createPrintDocumentAdapter();
                            if (printManager != null && printAdapter != null) {
                                printManager.print(jobName != null ? jobName : "मेरी तैयारी परीक्षा नोट्स", printAdapter, new PrintAttributes.Builder().build());
                            }
                        }
                    } catch (Throwable ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void fetchGoogleDocNative(final String urlString, final String callbackId) {
            mNetExecutor.execute(new Runnable() {
                @Override
                public void run() {
                    try {
                        String finalUrl = urlString;
                        if (finalUrl.contains("/document/d/") && !finalUrl.contains("/export?format=txt")) {
                            int start = finalUrl.indexOf("/document/d/") + 12;
                            int end = finalUrl.indexOf("/", start);
                            String docId = (end != -1) ? finalUrl.substring(start, end) : finalUrl.substring(start);
                            if (docId.contains("?")) docId = docId.substring(0, docId.indexOf("?"));
                            finalUrl = "https://docs.google.com/document/d/" + docId + "/export?format=txt";
                        }

                        if (!finalUrl.contains("_mt_ts=")) {
                            finalUrl += (finalUrl.contains("?") ? "&" : "?") + "_mt_ts=" + System.currentTimeMillis();
                        }

                        String currentUrl = finalUrl;
                        HttpURLConnection conn = null;
                        int redirects = 0;
                        while (redirects < 5) {
                            conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                            conn.setInstanceFollowRedirects(true);
                            conn.setUseCaches(false);
                            conn.setRequestProperty("Cache-Control", "no-cache, no-store, must-revalidate");
                            conn.setRequestProperty("Pragma", "no-cache");
                            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");
                            conn.setConnectTimeout(20000);
                            conn.setReadTimeout(45000);

                            int status = conn.getResponseCode();
                            if (status == HttpURLConnection.HTTP_MOVED_TEMP || status == HttpURLConnection.HTTP_MOVED_PERM 
                                    || status == 307 || status == 302 || status == 303 || status == 308) {
                                String redirectUrl = conn.getHeaderField("Location");
                                if (redirectUrl != null) {
                                    conn.disconnect();
                                    currentUrl = redirectUrl;
                                    redirects++;
                                    continue;
                                }
                            }
                            break;
                        }

                        if (conn == null) throw new Exception("Connection failed");

                        InputStream in = conn.getInputStream();
                        ByteArrayOutputStream out = new ByteArrayOutputStream();
                        byte[] buffer = new byte[8192];
                        int n;
                        while ((n = in.read(buffer)) > 0) {
                            out.write(buffer, 0, n);
                        }
                        in.close();
                        conn.disconnect();

                        final String content = new String(out.toByteArray(), StandardCharsets.UTF_8);
                        if (mNativeDocResults.size() >= 6) {
                            mNativeDocResults.clear();
                        }
                        mNativeDocResults.put(callbackId, content);

                        // Send tiny 80-byte notification instead of a multi-MB Base64 string over evaluateJavascript() Binder IPC!
                        evalJsOnUi("window.onNativeDocFetched && window.onNativeDocFetched(" + jsQuote(callbackId) + ", true, '__NATIVE_BUF__')");
                    } catch (final Throwable e) {
                        final String safeErr = (e != null && e.getMessage() != null && !e.getMessage().isEmpty())
                            ? e.getMessage()
                            : (e != null ? e.toString() : "Network timeout");
                        evalJsOnUi("window.onNativeDocFetched && window.onNativeDocFetched(" + jsQuote(callbackId) + ", false, " + jsQuote(safeErr) + ")");
                    }
                }
            });
        }

        @JavascriptInterface
        public String consumeNativeDocResult(final String callbackId) {
            if (callbackId == null || callbackId.isEmpty()) return "";
            try {
                String res = mNativeDocResults.remove(callbackId);
                return res != null ? res : "";
            } catch (Throwable ignored) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean isNativeFirebaseReady() {
            return mFirebaseBridge != null && mFirebaseBridge.isFirebaseReady();
        }

        @JavascriptInterface
        public String getNativeFirebaseUser() {
            if (mFirebaseBridge == null) return "";
            return mFirebaseBridge.getCurrentUserJson();
        }

        @JavascriptInterface
        public String getAppSigningSha1() {
            if (mFirebaseBridge == null) return "";
            return mFirebaseBridge.getSigningSha1();
        }

        @JavascriptInterface
        public void signInWithGoogleNative() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (mFirebaseBridge != null && mFirebaseBridge.isFirebaseReady()) {
                        boolean launched = mFirebaseBridge.startGoogleSignIn(MainActivity.this, REQ_GOOGLE_SIGN_IN);
                        if (launched) return;
                    }
                    // Safe fallback when google-services.json is not bundled yet
                    chooseGoogleAccount();
                }
            });
        }

        @JavascriptInterface
        public void signOutFirebaseNative() {
            if (mFirebaseBridge != null) {
                mFirebaseBridge.signOut();
            }
        }

        @JavascriptInterface
        public void saveProgressNative(final String payloadJson) {
            if (mFirebaseBridge == null || !mFirebaseBridge.isFirebaseReady()) {
                evalJsOnUi("window.onNativeCloudSaveResult && window.onNativeCloudSaveResult(false, " + jsQuote("Firebase not configured") + ")");
                return;
            }
            mFirebaseBridge.saveProgress(payloadJson, new NativeFirebaseBridge.SyncCallback() {
                @Override
                public void onComplete(boolean success, String message) {
                    evalJsOnUi("window.onNativeCloudSaveResult && window.onNativeCloudSaveResult(" + (success ? "true" : "false") + ", " + jsQuote(message) + ")");
                }
            });
        }

        @JavascriptInterface
        public void restoreProgressNative() {
            if (mFirebaseBridge == null || !mFirebaseBridge.isFirebaseReady()) {
                evalJsOnUi("window.onNativeCloudRestored && window.onNativeCloudRestored('')");
                return;
            }
            mFirebaseBridge.restoreProgress(new NativeFirebaseBridge.DataCallback() {
                @Override
                public void onResult(String jsonData) {
                    evalJsOnUi("window.onNativeCloudRestored && window.onNativeCloudRestored(" + jsQuote(jsonData) + ")");
                }
            });
        }

        @JavascriptInterface
        public void loadLeaderboardNative() {
            if (mFirebaseBridge == null || !mFirebaseBridge.isFirebaseReady()) {
                evalJsOnUi("window.onNativeLeaderboardLoaded && window.onNativeLeaderboardLoaded('[]')");
                return;
            }
            mFirebaseBridge.loadLeaderboard(new NativeFirebaseBridge.DataCallback() {
                @Override
                public void onResult(String jsonData) {
                    evalJsOnUi("window.onNativeLeaderboardLoaded && window.onNativeLeaderboardLoaded(" + jsQuote(jsonData) + ")");
                }
            });
        }

        @JavascriptInterface
        public void loadRegisteredStudentsNative() {
            if (mFirebaseBridge == null || !mFirebaseBridge.isFirebaseReady()) {
                evalJsOnUi("window.onNativeRegisteredStudentsLoaded && window.onNativeRegisteredStudentsLoaded('[]')");
                return;
            }
            mFirebaseBridge.loadRegisteredStudents(new NativeFirebaseBridge.DataCallback() {
                @Override
                public void onResult(String jsonData) {
                    evalJsOnUi("window.onNativeRegisteredStudentsLoaded && window.onNativeRegisteredStudentsLoaded(" + jsQuote(jsonData) + ")");
                }
            });
        }

        @JavascriptInterface
        public void loadAllUsersForAdminNative() {
            if (mFirebaseBridge == null || !mFirebaseBridge.isFirebaseReady()) {
                evalJsOnUi("window.onNativeAllUsersLoaded && window.onNativeAllUsersLoaded('[]')");
                return;
            }
            mFirebaseBridge.loadAllUsersForAdmin(new NativeFirebaseBridge.DataCallback() {
                @Override
                public void onResult(String jsonData) {
                    evalJsOnUi("window.onNativeAllUsersLoaded && window.onNativeAllUsersLoaded(" + jsQuote(jsonData) + ")");
                }
            });
        }

        @JavascriptInterface
        public void loadAdminRosterNative() {
            if (mFirebaseBridge == null || !mFirebaseBridge.isFirebaseReady()) {
                evalJsOnUi("window.onNativeAdminRosterLoaded && window.onNativeAdminRosterLoaded('[]')");
                return;
            }
            mFirebaseBridge.loadAdminRoster(new NativeFirebaseBridge.DataCallback() {
                @Override
                public void onResult(String jsonData) {
                    evalJsOnUi("window.onNativeAdminRosterLoaded && window.onNativeAdminRosterLoaded(" + jsQuote(jsonData) + ")");
                }
            });
        }

        @JavascriptInterface
        public String getLastCloudError() {
            if (mFirebaseBridge == null) return "";
            return mFirebaseBridge.getLastCloudError();
        }

        @JavascriptInterface
        public void notifyAudioPlaybackState(final boolean playing, final String title, final String subtitle) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent svcIntent = new Intent(MainActivity.this, AudioPlaybackService.class);
                        if (playing) {
                            svcIntent.setAction(AudioPlaybackService.ACTION_START_OR_UPDATE);
                            svcIntent.putExtra(AudioPlaybackService.EXTRA_TITLE, title != null ? title : "");
                            svcIntent.putExtra(AudioPlaybackService.EXTRA_SUBTITLE, subtitle != null ? subtitle : "");
                            startAudioServiceSafely(svcIntent, true);
                        } else if (AudioPlaybackService.isServiceRunning()) {
                            svcIntent.setAction(AudioPlaybackService.ACTION_STOP);
                            startAudioServiceSafely(svcIntent, false);
                        }
                    } catch (Throwable ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void nativeAudioPlay(final String trackId, final String audioUrl, final String driveId, final String title, final String subtitle, final int resumeMs, final float speed, final boolean preCacheFirst) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent svcIntent = new Intent(MainActivity.this, AudioPlaybackService.class);
                        svcIntent.setAction(AudioPlaybackService.ACTION_PLAY_TRACK);
                        svcIntent.putExtra(AudioPlaybackService.EXTRA_TRACK_ID, trackId != null ? trackId : "");
                        svcIntent.putExtra(AudioPlaybackService.EXTRA_AUDIO_URL, audioUrl != null ? audioUrl : "");
                        svcIntent.putExtra(AudioPlaybackService.EXTRA_DRIVE_ID, driveId != null ? driveId : "");
                        svcIntent.putExtra(AudioPlaybackService.EXTRA_TITLE, title != null ? title : "");
                        svcIntent.putExtra(AudioPlaybackService.EXTRA_SUBTITLE, subtitle != null ? subtitle : "");
                        svcIntent.putExtra(AudioPlaybackService.EXTRA_RESUME_MS, Math.max(0, resumeMs));
                        svcIntent.putExtra(AudioPlaybackService.EXTRA_SPEED, speed > 0f ? speed : 1.0f);
                        svcIntent.putExtra(AudioPlaybackService.EXTRA_PRECACHE_FIRST, preCacheFirst);
                        startAudioServiceSafely(svcIntent, true);
                    } catch (Throwable ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void nativeAudioPause() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (!AudioPlaybackService.isServiceRunning()) return;
                        Intent svcIntent = new Intent(MainActivity.this, AudioPlaybackService.class);
                        svcIntent.setAction(AudioPlaybackService.ACTION_PAUSE);
                        startAudioServiceSafely(svcIntent, false);
                    } catch (Throwable ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void nativeAudioResume() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent svcIntent = new Intent(MainActivity.this, AudioPlaybackService.class);
                        svcIntent.setAction(AudioPlaybackService.ACTION_RESUME);
                        startAudioServiceSafely(svcIntent, true);
                    } catch (Throwable ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void nativeAudioSeek(final int positionMs) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (!AudioPlaybackService.isServiceRunning()) return;
                        Intent svcIntent = new Intent(MainActivity.this, AudioPlaybackService.class);
                        svcIntent.setAction(AudioPlaybackService.ACTION_SEEK);
                        svcIntent.putExtra(AudioPlaybackService.EXTRA_RESUME_MS, Math.max(0, positionMs));
                        startAudioServiceSafely(svcIntent, false);
                    } catch (Throwable ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void nativeAudioSetSpeed(final float speed) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (!AudioPlaybackService.isServiceRunning()) return;
                        Intent svcIntent = new Intent(MainActivity.this, AudioPlaybackService.class);
                        svcIntent.setAction(AudioPlaybackService.ACTION_SET_SPEED);
                        svcIntent.putExtra(AudioPlaybackService.EXTRA_SPEED, speed > 0f ? speed : 1.0f);
                        startAudioServiceSafely(svcIntent, false);
                    } catch (Throwable ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void nativeAudioStop() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (!AudioPlaybackService.isServiceRunning()) return;
                        Intent svcIntent = new Intent(MainActivity.this, AudioPlaybackService.class);
                        svcIntent.setAction(AudioPlaybackService.ACTION_STOP);
                        startAudioServiceSafely(svcIntent, false);
                    } catch (Throwable ignored) {}
                }
            });
        }

        @JavascriptInterface
        public String nativeAudioGetState() {
            return AudioPlaybackService.getCurrentStateJson();
        }

        @JavascriptInterface
        public void fetchDriveFolderHtmlNative(final String folderId, final String callbackId) {
            mNetExecutor.execute(new Runnable() {
                @Override
                public void run() {
                    HttpURLConnection conn = null;
                    try {
                        String safeId = folderId != null ? folderId.trim() : "";
                        if (!safeId.matches("^[a-zA-Z0-9_-]{15,120}$")) {
                            evalJsOnUi("window.onNativeDriveFolderFetched && window.onNativeDriveFolderFetched(" + jsQuote(callbackId) + ", false, " + jsQuote("Invalid folder ID") + ")");
                            return;
                        }
                        String targetUrl = "https://drive.google.com/embeddedfolderview?id=" + safeId + "&_mt_ts=" + System.currentTimeMillis();
                        String currentUrl = targetUrl;
                        int redirects = 0;
                        while (redirects < 5) {
                            conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                            conn.setInstanceFollowRedirects(true);
                            conn.setUseCaches(false);
                            conn.setRequestProperty("Cache-Control", "no-cache, no-store, must-revalidate");
                            conn.setRequestProperty("Pragma", "no-cache");
                            conn.setRequestProperty("Accept-Language", "hi-IN,hi;q=0.9,en;q=0.8");
                            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36");
                            conn.setConnectTimeout(15000);
                            conn.setReadTimeout(20000);
                            int status = conn.getResponseCode();
                            if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                                String loc = conn.getHeaderField("Location");
                                if (loc != null) {
                                    conn.disconnect();
                                    currentUrl = loc;
                                    redirects++;
                                    continue;
                                }
                            }
                            break;
                        }
                        if (conn == null || conn.getResponseCode() >= 400) {
                            evalJsOnUi("window.onNativeDriveFolderFetched && window.onNativeDriveFolderFetched(" + jsQuote(callbackId) + ", false, " + jsQuote("HTTP error") + ")");
                            return;
                        }
                        InputStream in = conn.getInputStream();
                        ByteArrayOutputStream out = new ByteArrayOutputStream();
                        byte[] buf = new byte[8192];
                        int n;
                        while ((n = in.read(buf)) > 0) {
                            out.write(buf, 0, n);
                        }
                        in.close();
                        final String b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
                        evalJsOnUi("window.onNativeDriveFolderFetched && window.onNativeDriveFolderFetched(" + jsQuote(callbackId) + ", true, " + jsQuote(b64) + ")");
                    } catch (final Throwable e) {
                        String msg = (e != null && e.getMessage() != null) ? e.getMessage() : "Drive fetch error";
                        evalJsOnUi("window.onNativeDriveFolderFetched && window.onNativeDriveFolderFetched(" + jsQuote(callbackId) + ", false, " + jsQuote(msg) + ")");
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                }
            });
        }

        @JavascriptInterface
        public String readLocalNotesAsset(final String fileName) {
            if (fileName == null || !fileName.matches("^[a-z0-9_]+\\.json$")) {
                return "";
            }
            InputStream in = null;
            try {
                in = getAssets().open("notes/" + fileName);
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                }
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            } catch (Exception e) {
                return "";
            } finally {
                if (in != null) {
                    try { in.close(); } catch (Exception ignored) {}
                }
            }
        }

        @JavascriptInterface
        public void chooseGoogleAccount() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent intent = AccountManager.newChooseAccountIntent(
                            null, null, new String[]{"com.google"}, null, null, null, null
                        );
                        startActivityForResult(intent, REQ_CHOOSE_ACCOUNT);
                    } catch (final Exception e) {
                        e.printStackTrace();
                        if (mWebView != null) {
                            mWebView.evaluateJavascript("window.onGoogleAccountPickerFailed && window.onGoogleAccountPickerFailed(" + jsQuote(e.getMessage()) + ")", null);
                        }
                    }
                }
            });
        }

        @JavascriptInterface
        public void saveBackupJsonNative(final String rawFileName, final String jsonContent) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (jsonContent == null || jsonContent.isEmpty()) {
                        Toast.makeText(MainActivity.this, "बैकअप डेटा खाली है।", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    String safeName = (rawFileName != null && !rawFileName.trim().isEmpty())
                        ? rawFileName.trim().replaceAll("[^a-zA-Z0-9._-]", "_")
                        : "meri_taiyari_backup.json";
                    if (!safeName.toLowerCase().endsWith(".json")) {
                        safeName = safeName + ".json";
                    }
                    android.net.Uri shareUri = null;
                    try {
                        byte[] bytes = jsonContent.getBytes("UTF-8");
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            android.content.ContentValues cv = new android.content.ContentValues();
                            cv.put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                            cv.put(android.provider.MediaStore.MediaColumns.MIME_TYPE, "application/json");
                            cv.put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, android.os.Environment.DIRECTORY_DOWNLOADS);
                            android.net.Uri uri = getContentResolver().insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                            if (uri != null) {
                                try (java.io.OutputStream out = getContentResolver().openOutputStream(uri)) {
                                    if (out != null) {
                                        out.write(bytes);
                                        out.flush();
                                    }
                                }
                                shareUri = uri;
                            }
                        } else {
                            java.io.File downloadDir = android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS);
                            if (!downloadDir.exists()) downloadDir.mkdirs();
                            java.io.File pubFile = new java.io.File(downloadDir, safeName);
                            try (java.io.OutputStream out = new java.io.FileOutputStream(pubFile)) {
                                out.write(bytes);
                                out.flush();
                            }
                            android.media.MediaScannerConnection.scanFile(
                                MainActivity.this,
                                new String[]{pubFile.getAbsolutePath()},
                                new String[]{"application/json"},
                                null
                            );
                            shareUri = androidx.core.content.FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", pubFile);
                        }
                        Toast.makeText(MainActivity.this, "✅ बैकअप फ़ाइल सेव हो गई: Download/" + safeName, Toast.LENGTH_LONG).show();
                        if (shareUri != null) {
                            Intent shareIntent = new Intent(Intent.ACTION_SEND);
                            shareIntent.setType("application/json");
                            shareIntent.putExtra(Intent.EXTRA_STREAM, shareUri);
                            shareIntent.putExtra(Intent.EXTRA_SUBJECT, safeName);
                            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(Intent.createChooser(shareIntent, "बैकअप फ़ाइल शेयर / सेव करें"));
                        }
                    } catch (Exception e) {
                        Toast.makeText(MainActivity.this, "बैकअप सेव करने में त्रुटि: " + e.getMessage(), Toast.LENGTH_LONG).show();
                    }
                }
            });
        }
    }

    private static final int REQ_CHOOSE_ACCOUNT = 1002;
    private static final int REQ_GOOGLE_SIGN_IN = 1003;
    private static final int REQ_FILE_CHOOSER = 1004;
    private android.webkit.ValueCallback<android.net.Uri[]> mFilePathCallback = null;

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER) {
            if (mFilePathCallback != null) {
                android.net.Uri[] results = null;
                if (resultCode == RESULT_OK && data != null) {
                    if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                        int count = data.getClipData().getItemCount();
                        results = new android.net.Uri[count];
                        for (int i = 0; i < count; i++) {
                            results[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        results = new android.net.Uri[]{data.getData()};
                    }
                }
                mFilePathCallback.onReceiveValue(results);
                mFilePathCallback = null;
            }
            return;
        }
        if (requestCode == REQ_GOOGLE_SIGN_IN) {
            if (mFirebaseBridge == null) {
                evalJsOnUi("window.onGoogleAccountPickerCancelled && window.onGoogleAccountPickerCancelled()");
                return;
            }
            mFirebaseBridge.handleGoogleSignInResult(data, new NativeFirebaseBridge.AuthCallback() {
                @Override
                public void onSuccess(String userJson) {
                    evalJsOnUi("window.onNativeFirebaseAuthSuccess && window.onNativeFirebaseAuthSuccess(" + jsQuote(userJson) + ")");
                    startNativeCloudListener();
                }

                @Override
                public void onCancelled() {
                    evalJsOnUi("window.onNativeFirebaseAuthCancelled && window.onNativeFirebaseAuthCancelled()");
                }

                @Override
                public void onFallbackNeeded(final String reason) {
                    final String sha1 = (mFirebaseBridge != null) ? mFirebaseBridge.getSigningSha1() : "";
                    evalJsOnUi("window.onNativeFirebaseAuthFallback && window.onNativeFirebaseAuthFallback(" + jsQuote(reason) + ", " + jsQuote(sha1) + ")");
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            try {
                                Intent fallbackIntent = AccountManager.newChooseAccountIntent(
                                    null, null, new String[]{"com.google"}, null, null, null, null
                                );
                                startActivityForResult(fallbackIntent, REQ_CHOOSE_ACCOUNT);
                            } catch (Exception e) {
                                evalJsOnUi("window.onGoogleAccountPickerFailed && window.onGoogleAccountPickerFailed(" + jsQuote(reason) + ")");
                            }
                        }
                    });
                }
            });
            return;
        }
        if (requestCode == REQ_CHOOSE_ACCOUNT) {
            if (resultCode == RESULT_OK && data != null) {
                String accountName = data.getStringExtra(AccountManager.KEY_ACCOUNT_NAME);
                if (accountName != null && !accountName.trim().isEmpty()) {
                    final String safeEmail = accountName.trim();
                    evalJsOnUi("window.onGoogleAccountSelected && window.onGoogleAccountSelected(" + jsQuote(safeEmail) + ")");
                    return;
                }
            }
            evalJsOnUi("window.onGoogleAccountPickerCancelled && window.onGoogleAccountPickerCancelled()");
        }
    }

    private long mLastRenderRecoveryMs = 0L;

    private void startAudioServiceSafely(Intent svcIntent, boolean foreground) {
        if (svcIntent == null) return;
        try {
            // Android 12-15 (API 31+) strictly forbids startForegroundService() while app is backgrounded
            boolean canStartFg = foreground && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || mIsActivityForeground || AudioPlaybackService.isServiceRunning());
            if (canStartFg) {
                svcIntent.putExtra(AudioPlaybackService.EXTRA_STARTED_FOREGROUND, true);
                startForegroundService(svcIntent);
            } else {
                svcIntent.putExtra(AudioPlaybackService.EXTRA_STARTED_FOREGROUND, false);
                startService(svcIntent);
            }
        } catch (Throwable t) {
            // Safe fallback: try regular startService or absorb cleanly without crashing ActivityThread
            try {
                svcIntent.putExtra(AudioPlaybackService.EXTRA_STARTED_FOREGROUND, false);
                startService(svcIntent);
            } catch (Throwable ignored) {}
        }
    }

    private void destroyWebViewSafely(WebView view) {
        if (view == null) return;
        try {
            android.view.ViewParent parent = view.getParent();
            if (parent instanceof android.view.ViewGroup) {
                ((android.view.ViewGroup) parent).removeView(view);
            }
        } catch (Throwable ignored) {}
        try { view.stopLoading(); } catch (Throwable ignored) {}
        try { view.removeAllViews(); } catch (Throwable ignored) {}
        try { view.destroy(); } catch (Throwable ignored) {}
    }

    private void initWebView() {
        if (mWebView != null) {
            WebView oldView = mWebView;
            mWebView = null;
            destroyWebViewSafely(oldView);
        }

        mWebView = new WebView(this);
        // Hardware acceleration is already enabled at Activity level in AndroidManifest.xml.
        // Avoid LAYER_TYPE_HARDWARE on WebView itself to prevent extra offscreen GPU texture copies & scroll lag.
        mWebView.setOverScrollMode(android.view.View.OVER_SCROLL_NEVER);
        mWebView.setVerticalScrollBarEnabled(false);
        mWebView.setHorizontalScrollBarEnabled(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                // Keep foreground WebView renderer protected from aggressive Android LMK background kills
                mWebView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
            } catch (Throwable ignored) {}
        }
        setContentView(mWebView);

        WebSettings settings = mWebView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setAllowFileAccessFromFileURLs(true);
        settings.setAllowUniversalAccessFromFileURLs(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.JELLY_BEAN_MR1) {
            settings.setMediaPlaybackRequiresUserGesture(false);
        }
        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                cm.setAcceptThirdPartyCookies(mWebView, true);
            }
        } catch (Throwable ignored) {}

        mWebView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView webView, android.webkit.ValueCallback<android.net.Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                if (mFilePathCallback != null) {
                    mFilePathCallback.onReceiveValue(null);
                    mFilePathCallback = null;
                }
                mFilePathCallback = filePathCallback;
                try {
                    Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "application/octet-stream", "*/*"});
                    startActivityForResult(Intent.createChooser(intent, "बैकअप JSON फ़ाइल चुनें"), REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    if (mFilePathCallback != null) {
                        mFilePathCallback.onReceiveValue(null);
                        mFilePathCallback = null;
                    }
                    Toast.makeText(MainActivity.this, "फ़ाइल चुनने में त्रुटि: " + e.getMessage(), Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });
        mWebView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // Critical Android 8-15 stability fix:
                // Synchronously detach & destroy dead WebView BEFORE returning true so OS never SIGABRT-kills the app!
                boolean didCrash = false;
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && detail != null) {
                        didCrash = detail.didCrash();
                    }
                } catch (Throwable ignored) {}
                recordDiagnosticEvent("WEBVIEW_RENDER_GONE", new RuntimeException("didCrash=" + didCrash));
                if (view == mWebView) {
                    mWebView = null;
                    destroyWebViewSafely(view);
                    if (!isFinishing() && (Build.VERSION.SDK_INT < Build.VERSION_CODES.JELLY_BEAN_MR1 || !isDestroyed())) {
                        long now = System.currentTimeMillis();
                        long delay = (now - mLastRenderRecoveryMs < 4000L) ? 900L : 80L;
                        mLastRenderRecoveryMs = now;
                        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(new Runnable() {
                            @Override
                            public void run() {
                                if (!isFinishing() && (Build.VERSION.SDK_INT < Build.VERSION_CODES.JELLY_BEAN_MR1 || !isDestroyed())) {
                                    try {
                                        initWebView();
                                    } catch (Throwable ignored) {}
                                }
                            }
                        }, delay);
                    }
                    return true;
                }
                destroyWebViewSafely(view);
                return true;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url == null) return false;
                if (url.contains("firebaseapp.com/__/auth") || url.contains("accounts.google.com/o/oauth2")) {
                    // Never allow Firebase web popup/redirect handler to overwrite the local APK WebView
                    Toast.makeText(MainActivity.this, "कृपया Android Google खाता चुनें", Toast.LENGTH_SHORT).show();
                    return true;
                }
                if (url.startsWith("whatsapp:") || url.startsWith("intent:") || url.startsWith("tel:") || url.startsWith("mailto:")) {
                    try {
                        android.content.Intent intent = android.content.Intent.parseUri(url, android.content.Intent.URI_INTENT_SCHEME);
                        view.getContext().startActivity(intent);
                        return true;
                    } catch (Exception e) {
                        if (url.startsWith("whatsapp://send?text=")) {
                            try {
                                String query = url.substring("whatsapp://send?text=".length());
                                android.content.Intent webIntent = new android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse("https://api.whatsapp.com/send?text=" + query));
                                view.getContext().startActivity(webIntent);
                                return true;
                            } catch (Throwable ignored) {}
                        }
                    }
                }
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    try {
                        android.content.Intent browserIntent = new android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url));
                        view.getContext().startActivity(browserIntent);
                        return true;
                    } catch (Throwable ignored) {}
                }
                return false;
            }
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP && request != null && request.getUrl() != null) {
                    String urlStr = request.getUrl().toString();
                    boolean isDriveAudio =
                        (urlStr.startsWith("https://drive.usercontent.google.com/download?") && urlStr.contains("id=")) ||
                        (urlStr.startsWith("https://drive.google.com/uc?") && urlStr.contains("id="));
                    if (isDriveAudio) {
                        HttpURLConnection conn = null;
                        boolean handedOffStream = false;
                        try {
                            String current = urlStr;
                            int redirects = 0;
                            String rangeHeader = request.getRequestHeaders() != null ? request.getRequestHeaders().get("Range") : null;
                            while (redirects < 5) {
                                conn = (HttpURLConnection) new URL(current).openConnection();
                                conn.setInstanceFollowRedirects(false);
                                conn.setConnectTimeout(15000);
                                conn.setReadTimeout(30000);
                                conn.setRequestProperty("User-Agent", "MeriTaiyari-Audio/6.9");
                                if (rangeHeader != null && !rangeHeader.isEmpty()) {
                                    conn.setRequestProperty("Range", rangeHeader);
                                }
                                int code = conn.getResponseCode();
                                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                                    String loc = conn.getHeaderField("Location");
                                    conn.disconnect();
                                    conn = null;
                                    if (loc == null || loc.isEmpty()) break;
                                    current = loc;
                                    redirects++;
                                    continue;
                                }
                                break;
                            }
                            if (conn != null) {
                                int status = conn.getResponseCode();
                                if (status == 200 || status == 206) {
                                    String rawType = conn.getContentType();
                                    String disp = conn.getHeaderField("Content-Disposition");
                                    String mime = "audio/mp4";
                                    if (disp != null) {
                                        String lowerDisp = disp.toLowerCase();
                                        if (lowerDisp.contains(".mp3")) mime = "audio/mpeg";
                                        else if (lowerDisp.contains(".ogg")) mime = "audio/ogg";
                                        else if (lowerDisp.contains(".wav")) mime = "audio/wav";
                                        else if (lowerDisp.contains(".m4a") || lowerDisp.contains(".mp4") || lowerDisp.contains(".aac")) mime = "audio/mp4";
                                    } else if (rawType != null && rawType.startsWith("audio/")) {
                                        mime = rawType.split(";")[0].trim();
                                    }
                                    java.util.Map<String, String> headers = new java.util.HashMap<String, String>();
                                    headers.put("Content-Type", mime);
                                    headers.put("Content-Disposition", "inline");
                                    headers.put("Accept-Ranges", "bytes");
                                    headers.put("Access-Control-Allow-Origin", "*");
                                    String cl = conn.getHeaderField("Content-Length");
                                    if (cl != null) headers.put("Content-Length", cl);
                                    String cr = conn.getHeaderField("Content-Range");
                                    if (cr != null) headers.put("Content-Range", cr);
                                    String reason = (status == 206) ? "Partial Content" : "OK";
                                    InputStream is = conn.getInputStream();
                                    handedOffStream = true;
                                    return new WebResourceResponse(mime, null, status, reason, headers, is);
                                }
                            }
                        } catch (Throwable ignored) {
                            // Fall back to default WebView loader
                        } finally {
                            if (!handedOffStream && conn != null) {
                                try { conn.disconnect(); } catch (Throwable ignored) {}
                            }
                        }
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                // Respect 4-hour CA sync cooldown so launching the app never triggers forced multi-doc RAM spikes
                evalJsOnUi("window.autoSyncCurrentAffairsInBackground && window.autoSyncCurrentAffairsInBackground(false)");
            }
        });
        mWebView.addJavascriptInterface(new WebAppInterface(this), "AndroidNative");
        mWebView.addJavascriptInterface(new WebAppInterface(this), "AndroidInterface");

        mWebView.loadUrl("file:///android_asset/index.html");
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        installProcessCrashShield();
        try {
            createNotificationChannel();
        } catch (Throwable ignored) {}
        try {
            mFirebaseBridge = new NativeFirebaseBridge(this);
        } catch (Throwable ignored) {
            mFirebaseBridge = null;
        }

        AudioPlaybackService.setPlaybackListener(new AudioPlaybackService.PlaybackListener() {
            @Override
            public void onAudioEvent(final String eventJson) {
                // Always forward critical track transition/stop events even while screen is locked (next/prev/ended/closed),
                // and skip high-frequency UI ticks while activity is backgrounded to keep battery & CPU low.
                boolean isCritical = eventJson != null && (
                    eventJson.contains("\"ended\"") ||
                    eventJson.contains("\"next\"") ||
                    eventJson.contains("\"prev\"") ||
                    eventJson.contains("\"closed\"") ||
                    eventJson.contains("\"error\"")
                );
                if (mIsActivityForeground || isCritical) {
                    evalJsOnUi("window.onNativeAudioEvent && window.onNativeAudioEvent(" + jsQuote(eventJson) + ")");
                }
            }
        });

        initWebView();
        registerPredictiveBackCallback();
    }

    private void registerPredictiveBackCallback() {
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    new android.window.OnBackInvokedCallback() {
                        @Override
                        public void onBackInvoked() {
                            dispatchBackToWebView();
                        }
                    }
                );
            } catch (Throwable ignored) {}
        }
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if ((level >= TRIM_MEMORY_RUNNING_MODERATE || level == TRIM_MEMORY_UI_HIDDEN) && mWebView != null) {
            try {
                // Immediately release idle in-memory subject chunks, confetti canvas & hidden DOM so Android LMK never kills the app
                evalJsOnUi("window.mtReleaseMemoryPressure && window.mtReleaseMemoryPressure()");
            } catch (Throwable ignored) {}
            if (level >= TRIM_MEMORY_RUNNING_LOW) {
                try {
                    mNativeDocResults.clear();
                    mWebView.clearCache(false);
                } catch (Throwable ignored) {}
            }
        }
    }

    @Override
    public void onLowMemory() {
        super.onLowMemory();
        if (mWebView != null) {
            try {
                evalJsOnUi("window.mtReleaseMemoryPressure && window.mtReleaseMemoryPressure()");
            } catch (Throwable ignored) {}
            try {
                mWebView.clearCache(false);
            } catch (Throwable ignored) {}
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent == null) return;
        try {
            if ("com.meritaiyari.app.APK_INSTALL_COMMIT".equals(intent.getAction())) {
                int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    Intent confirmIntent = (Intent) intent.getParcelableExtra(Intent.EXTRA_INTENT);
                    if (confirmIntent != null) {
                        confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(confirmIntent);
                    }
                } else if (status == PackageInstaller.STATUS_SUCCESS) {
                    Toast.makeText(this, "✅ नया अपडेट सफलतापूर्वक इंस्टॉल हो गया!", Toast.LENGTH_LONG).show();
                } else {
                    String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                    Toast.makeText(this, "इंस्टॉल स्थिति: " + (msg != null ? msg : ("कोड " + status)), Toast.LENGTH_LONG).show();
                }
                return;
            }
            if (intent.getBooleanExtra("OPEN_UPDATE_MODAL", false)) {
                evalJsOnUi("window.checkForAppUpdates && window.checkForAppUpdates(true)");
            }
        } catch (Throwable ignored) {}
    }

    private void startNativeCloudListener() {
        if (mFirebaseBridge != null && mFirebaseBridge.isFirebaseReady()) {
            mFirebaseBridge.startCloudListener(new NativeFirebaseBridge.DataCallback() {
                @Override
                public void onResult(String jsonData) {
                    if (mIsActivityForeground && mWebView != null && jsonData != null && !jsonData.isEmpty()) {
                        evalJsOnUi("window.onNativeCloudRestored && window.onNativeCloudRestored(" + jsQuote(jsonData) + ")");
                    }
                }
            });
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        mIsActivityForeground = true;
        startNativeCloudListener();
        if (mWebView != null) {
            evalJsOnUi("if(window.onNativeAppResumed){window.onNativeAppResumed();}else{window.resumeAppTimers&&window.resumeAppTimers();window.autoSyncCurrentAffairsInBackground&&window.autoSyncCurrentAffairsInBackground(false);}");
            String audioState = AudioPlaybackService.getCurrentStateJson();
            if (audioState != null && audioState.contains("\"active\":true")) {
                evalJsOnUi("window.onNativeAudioEvent && window.onNativeAudioEvent(" + jsQuote(audioState) + ")");
            }
        }
    }

    @Override
    protected void onPause() {
        mIsActivityForeground = false;
        super.onPause();
        if (mFirebaseBridge != null) {
            mFirebaseBridge.stopCloudListener();
        }
        if (mWebView != null) {
            evalJsOnUi("window.flushPendingCloudSync && window.flushPendingCloudSync()");
            evalJsOnUi("window.pauseAppTimers && window.pauseAppTimers()");
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                CookieManager.getInstance().flush();
            }
        } catch (Throwable ignored) {}
    }

    @Override
    protected void onDestroy() {
        if (mFirebaseBridge != null) {
            mFirebaseBridge.stopCloudListener();
        }
        AudioPlaybackService.setPlaybackListener(null);
        if (isFinishing() && AudioPlaybackService.isServiceRunning()) {
            try {
                // Use stopService instead of startService in onDestroy to avoid Android 12-15 BackgroundServiceStartNotAllowedException
                stopService(new Intent(this, AudioPlaybackService.class));
            } catch (Throwable ignored) {}
        }
        if (mWebView != null) {
            WebView oldView = mWebView;
            mWebView = null;
            destroyWebViewSafely(oldView);
        }
        try { mNativeDocResults.clear(); } catch (Throwable ignored) {}
        try { mNetExecutor.shutdownNow(); } catch (Throwable ignored) {}
        try { mProgressIoExecutor.shutdown(); } catch (Throwable ignored) {}
        super.onDestroy();
    }

    private void dispatchBackToWebView() {
        if (mWebView != null && !isFinishing()) {
            try {
                mWebView.evaluateJavascript("window.handleNativeBackPressed ? window.handleNativeBackPressed() : false", new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        // If JavaScript handled the back navigation (closed workspace, modal, or detail screen)
                        if ("true".equalsIgnoreCase(value) || "\"true\"".equalsIgnoreCase(value)) {
                            return;
                        }

                        // Otherwise at root screen: double press back to exit
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                if (isFinishing()) return;
                                long now = System.currentTimeMillis();
                                if (now - mLastBackPress < 2000) {
                                    finish();
                                } else {
                                    mLastBackPress = now;
                                    Toast.makeText(MainActivity.this, "बाहर निकलने के लिए एक बार फिर 'वापस' दबाएं", Toast.LENGTH_SHORT).show();
                                }
                            }
                        });
                    }
                });
            } catch (Throwable e) {
                super.onBackPressed();
            }
        } else {
            super.onBackPressed();
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        dispatchBackToWebView();
    }
}
