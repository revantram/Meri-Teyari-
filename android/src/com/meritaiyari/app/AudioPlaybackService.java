package com.meritaiyari.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * High-Performance Native Android Audio Playback Service:
 * 1. Android 12-15 Foreground Service crash-proof contract (EXTRA_STARTED_FOREGROUND always satisfied immediately)
 * 2. Single-Connection Local Streaming Cache Proxy (127.0.0.1):
 *    - Eliminates double-bandwidth contention & Google Drive rate-limiting
 *    - Starts playback in <1s once first 96 KB hits disk, while downloading ahead at full speed
 *    - Handles tail-moov M4A Range probes directly against resolved CDN URL so prepareAsync() never blocks
 *    - Auto-resumes dropped mobile connections seamlessly while MediaPlayer keeps playing from disk buffer
 *    - 140 MB bounded LRU disk cache for instant 0 KB repeat playback
 */
public class AudioPlaybackService extends Service {

    public static final String ACTION_START_OR_UPDATE = "com.meritaiyari.app.AUDIO_START_OR_UPDATE";
    public static final String ACTION_PLAY_TRACK = "com.meritaiyari.app.AUDIO_PLAY_TRACK";
    public static final String ACTION_PAUSE = "com.meritaiyari.app.AUDIO_PAUSE";
    public static final String ACTION_RESUME = "com.meritaiyari.app.AUDIO_RESUME";
    public static final String ACTION_TOGGLE_PLAY = "com.meritaiyari.app.AUDIO_TOGGLE_PLAY";
    public static final String ACTION_SEEK = "com.meritaiyari.app.AUDIO_SEEK";
    public static final String ACTION_SET_SPEED = "com.meritaiyari.app.AUDIO_SET_SPEED";
    public static final String ACTION_NEXT = "com.meritaiyari.app.AUDIO_NEXT";
    public static final String ACTION_PREV = "com.meritaiyari.app.AUDIO_PREV";
    public static final String ACTION_STOP = "com.meritaiyari.app.AUDIO_STOP";

    public static final String EXTRA_TRACK_ID = "extra_track_id";
    public static final String EXTRA_AUDIO_URL = "extra_audio_url";
    public static final String EXTRA_DRIVE_ID = "extra_drive_id";
    public static final String EXTRA_TITLE = "extra_title";
    public static final String EXTRA_SUBTITLE = "extra_subtitle";
    public static final String EXTRA_RESUME_MS = "extra_resume_ms";
    public static final String EXTRA_SPEED = "extra_speed";
    public static final String EXTRA_PRECACHE_FIRST = "extra_precache_first";
    public static final String EXTRA_STARTED_FOREGROUND = "extra_started_foreground";

    private static final String CHANNEL_ID = "audio_playback_v2";
    private static final int NOTIFICATION_ID = 2001;
    private static final long MAX_CACHE_BYTES = 140L * 1024L * 1024L;
    private static final long STARTUP_BUFFER_BYTES = 96L * 1024L; // Start playback as soon as 96 KB is buffered (~0.5s)
    private static final int MAX_AUTO_RETRIES = 4;
    private static final String BROWSER_UA =
        "Mozilla/5.0 (Linux; Android " + Build.VERSION.RELEASE + ") AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36";

    public interface PlaybackListener {
        void onAudioEvent(String eventJson);
    }

    private static volatile PlaybackListener sListener;
    private static volatile AudioPlaybackService sInstance;
    private static volatile boolean sIsRunning = false;

    public static void setPlaybackListener(PlaybackListener listener) {
        sListener = listener;
    }

    public static boolean isServiceRunning() {
        return sIsRunning && sInstance != null;
    }

    public static String getCurrentStateJson() {
        AudioPlaybackService svc = sInstance;
        if (svc == null) {
            return "{\"active\":false,\"playing\":false,\"buffering\":false}";
        }
        return svc.buildStateJson("state");
    }

    private final Handler mMainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService mDownloadExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService mProxyClientExecutor = Executors.newCachedThreadPool();
    private final AtomicInteger mPlayGeneration = new AtomicInteger(0);

    private MediaPlayer mMediaPlayer;
    private PowerManager.WakeLock mWakeLock;
    private AudioManager mAudioManager;
    private AudioFocusRequest mAudioFocusRequest;
    private boolean mHasAudioFocus = false;
    private boolean mPausedByTransientFocusLoss = false;
    private boolean mNoisyReceiverRegistered = false;

    // Localhost single-connection streaming proxy state
    private volatile ServerSocket mProxyServer;
    private volatile int mProxyPort = 0;
    private volatile Thread mProxyAcceptThread;

    private static class StreamSession {
        final int generation;
        final File destFile;
        final File partFile;
        final Object lock = new Object();
        volatile long downloadedBytes = 0L;
        volatile long totalBytes = -1L;
        volatile String mimeType = "audio/mp4";
        volatile String resolvedDirectUrl = "";
        volatile boolean finished = false;
        volatile boolean failed = false;
        volatile boolean playbackLaunched = false;

        StreamSession(int generation, File destFile, File partFile) {
            this.generation = generation;
            this.destFile = destFile;
            this.partFile = partFile;
        }
    }

    private volatile StreamSession mActiveStreamSession;

    private volatile String mTrackId = "";
    private volatile String mAudioUrl = "";
    private volatile String mDriveId = "";
    private volatile String mTitle = "मेरी तैयारी • ऑडियो";
    private volatile String mSubtitle = "ऑडियो बैकग्राउंड में चल रहा है";
    private volatile float mSpeed = 1.0f;
    private volatile boolean mPreCacheFirst = false;
    private volatile boolean mIsPrepared = false;
    private volatile boolean mIsPlaying = false;
    private volatile boolean mIsBuffering = false;
    private volatile boolean mPlayingFromCache = false;
    private volatile int mCacheProgressPct = 0;
    private volatile int mLastKnownPosMs = 0;
    private volatile int mDurationMs = 0;
    private volatile int mRetryCount = 0;
    private volatile long mLastStallStartMs = 0L;

    private final BroadcastReceiver mNoisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            try {
                if (intent != null && AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                    pausePlaybackInternal(false);
                }
            } catch (Throwable ignored) {}
        }
    };

    private final AudioManager.OnAudioFocusChangeListener mFocusChangeListener = new AudioManager.OnAudioFocusChangeListener() {
        @Override
        public void onAudioFocusChange(int focusChange) {
            try {
                if (focusChange == AudioManager.AUDIOFOCUS_LOSS) {
                    mPausedByTransientFocusLoss = false;
                    pausePlaybackInternal(false);
                } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                    if (mIsPlaying) {
                        mPausedByTransientFocusLoss = true;
                        pausePlaybackInternal(false);
                    }
                } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
                    if (mMediaPlayer != null && mIsPrepared) {
                        mMediaPlayer.setVolume(0.25f, 0.25f);
                    }
                } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
                    if (mMediaPlayer != null && mIsPrepared) {
                        mMediaPlayer.setVolume(1.0f, 1.0f);
                    }
                    if (mPausedByTransientFocusLoss) {
                        mPausedByTransientFocusLoss = false;
                        resumePlaybackInternal();
                    }
                }
            } catch (Throwable ignored) {}
        }
    };

    private final Runnable mProgressTicker = new Runnable() {
        @Override
        public void run() {
            if (mMediaPlayer != null && mIsPrepared) {
                try {
                    int pos = mMediaPlayer.getCurrentPosition();
                    int dur = mMediaPlayer.getDuration();
                    if (pos >= 0) mLastKnownPosMs = pos;
                    if (dur > 0) mDurationMs = dur;

                    // Detect prolonged stall (> 14s) and recover cleanly
                    if (mIsBuffering && mLastStallStartMs > 0L && (System.currentTimeMillis() - mLastStallStartMs > 14000L)) {
                        mLastStallStartMs = 0L;
                        attemptSilentReconnect(mPlayGeneration.get());
                        return;
                    }
                } catch (Exception ignored) {}
            }
            emitEvent("timeupdate");
            if (mIsPlaying || mIsBuffering) {
                mMainHandler.postDelayed(this, 1000L);
            }
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        sInstance = this;
        sIsRunning = true;
        mAudioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        ensureChannel();
        ensureLocalProxyStarted();
        try {
            IntentFilter noisyFilter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(mNoisyReceiver, noisyFilter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(mNoisyReceiver, noisyFilter);
            }
            mNoisyReceiverRegistered = true;
        } catch (Throwable ignored) {}
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private synchronized int ensureLocalProxyStarted() {
        if (mProxyServer != null && !mProxyServer.isClosed() && mProxyPort > 0) {
            return mProxyPort;
        }
        try {
            ServerSocket server = new ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"));
            mProxyServer = server;
            mProxyPort = server.getLocalPort();
            mProxyAcceptThread = new Thread(new Runnable() {
                @Override
                public void run() {
                    while (!server.isClosed()) {
                        try {
                            final Socket client = server.accept();
                            mProxyClientExecutor.execute(new Runnable() {
                                @Override
                                public void run() {
                                    handleProxyClient(client);
                                }
                            });
                        } catch (Throwable e) {
                            if (server.isClosed()) break;
                        }
                    }
                }
            }, "MT-AudioProxy");
            mProxyAcceptThread.setDaemon(true);
            mProxyAcceptThread.start();
            return mProxyPort;
        } catch (Throwable t) {
            mProxyPort = 0;
            return 0;
        }
    }

    private void shutdownLocalProxy() {
        try {
            if (mProxyServer != null) {
                mProxyServer.close();
            }
        } catch (Throwable ignored) {}
        mProxyServer = null;
        mProxyPort = 0;
    }

    private void handleProxyClient(Socket socket) {
        try {
            socket.setSoTimeout(15000);
            BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.isEmpty()) {
                return;
            }
            String rangeHeader = null;
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                if (line.toLowerCase(Locale.US).startsWith("range:")) {
                    rangeHeader = line.substring(6).trim();
                }
            }

            StreamSession session = mActiveStreamSession;
            OutputStream out = socket.getOutputStream();
            if (session == null || session.generation != mPlayGeneration.get()) {
                out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                out.flush();
                return;
            }

            long total = session.totalBytes;
            String mime = (session.mimeType != null && !session.mimeType.isEmpty()) ? session.mimeType : "audio/mp4";

            long start = 0L;
            long end = (total > 0L) ? (total - 1L) : -1L;
            boolean hasRange = false;

            if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                hasRange = true;
                String spec = rangeHeader.substring(6).trim();
                int comma = spec.indexOf(',');
                if (comma != -1) spec = spec.substring(0, comma).trim();
                int dash = spec.indexOf('-');
                if (dash != -1) {
                    String sPart = spec.substring(0, dash).trim();
                    String ePart = spec.substring(dash + 1).trim();
                    try {
                        if (!sPart.isEmpty()) {
                            start = Long.parseLong(sPart);
                        } else if (!ePart.isEmpty() && total > 0L) {
                            long suffix = Long.parseLong(ePart);
                            start = Math.max(0L, total - suffix);
                        }
                        if (!ePart.isEmpty()) {
                            end = Long.parseLong(ePart);
                        }
                    } catch (NumberFormatException ignored) {}
                }
            }

            if (total > 0L) {
                if (start < 0L) start = 0L;
                if (start >= total) {
                    out.write(("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */" + total + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                    out.flush();
                    return;
                }
                if (end < start || end >= total) {
                    end = total - 1L;
                }
            }

            // Fast-path for M4A tail-moov probe or far-ahead user seek:
            // If MediaPlayer asks for bytes far beyond what's downloaded so far, proxy that small Range directly from CDN!
            if (hasRange && !session.finished && start > session.downloadedBytes + 393216L &&
                session.resolvedDirectUrl != null && !session.resolvedDirectUrl.isEmpty()) {
                proxyUpstreamRange(out, session.resolvedDirectUrl, mime, start, end, total, session.generation);
                return;
            }

            // Serve from growing local disk file (.part or completed .m4a)
            StringBuilder hdr = new StringBuilder();
            if (hasRange && total > 0L) {
                long contentLen = (end - start) + 1L;
                hdr.append("HTTP/1.1 206 Partial Content\r\n");
                hdr.append("Content-Type: ").append(mime).append("\r\n");
                hdr.append("Accept-Ranges: bytes\r\n");
                hdr.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(total).append("\r\n");
                hdr.append("Content-Length: ").append(contentLen).append("\r\n");
                hdr.append("Connection: close\r\n\r\n");
            } else {
                hdr.append("HTTP/1.1 200 OK\r\n");
                hdr.append("Content-Type: ").append(mime).append("\r\n");
                hdr.append("Accept-Ranges: bytes\r\n");
                if (total > 0L) {
                    hdr.append("Content-Length: ").append(total).append("\r\n");
                }
                hdr.append("Connection: close\r\n\r\n");
            }
            out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
            out.flush();

            long offset = start;
            byte[] buf = new byte[32768];
            RandomAccessFile raf = null;
            File openedFile = null;
            try {
                while (mPlayGeneration.get() == session.generation) {
                    if (total > 0L && offset > end) break;

                    File activeFile = (session.finished && session.destFile.exists()) ? session.destFile : session.partFile;
                    long available = session.finished
                        ? (activeFile.exists() ? activeFile.length() : session.downloadedBytes)
                        : session.downloadedBytes;

                    if (offset < available) {
                        if (raf == null || !activeFile.equals(openedFile)) {
                            if (raf != null) {
                                try { raf.close(); } catch (Exception ignored) {}
                            }
                            if (!activeFile.exists()) {
                                Thread.sleep(30L);
                                continue;
                            }
                            raf = new RandomAccessFile(activeFile, "r");
                            openedFile = activeFile;
                        }
                        raf.seek(offset);
                        long maxReadable = available - offset;
                        if (total > 0L) {
                            maxReadable = Math.min(maxReadable, (end - offset) + 1L);
                        }
                        int toRead = (int) Math.min((long) buf.length, maxReadable);
                        int read = raf.read(buf, 0, toRead);
                        if (read > 0) {
                            out.write(buf, 0, read);
                            offset += read;
                        } else if (session.finished) {
                            break;
                        } else {
                            Thread.sleep(25L);
                        }
                    } else {
                        if (session.finished || session.failed) {
                            break;
                        }
                        synchronized (session.lock) {
                            try {
                                session.lock.wait(120L);
                            } catch (InterruptedException ie) {
                                break;
                            }
                        }
                    }
                }
                out.flush();
            } finally {
                if (raf != null) {
                    try { raf.close(); } catch (Exception ignored) {}
                }
            }
        } catch (Throwable ignored) {
            // Client closed socket (normal during MediaPlayer seek/stop)
        } finally {
            try { socket.close(); } catch (Throwable ignored) {}
        }
    }

    private void proxyUpstreamRange(OutputStream out, String directUrl, String mime, long start, long end, long knownTotal, int generation) {
        HttpURLConnection conn = null;
        InputStream in = null;
        try {
            conn = (HttpURLConnection) new URL(directUrl).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(20000);
            conn.setRequestProperty("User-Agent", BROWSER_UA);
            String rangeVal = (end >= start) ? ("bytes=" + start + "-" + end) : ("bytes=" + start + "-");
            conn.setRequestProperty("Range", rangeVal);

            int code = conn.getResponseCode();
            if (code != 206 && code != 200) {
                out.write("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                out.flush();
                return;
            }
            long cl = conn.getContentLengthLong();
            String cr = conn.getHeaderField("Content-Range");
            StringBuilder hdr = new StringBuilder();
            hdr.append(code == 206 ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
            hdr.append("Content-Type: ").append(mime).append("\r\n");
            hdr.append("Accept-Ranges: bytes\r\n");
            if (cr != null && !cr.isEmpty()) {
                hdr.append("Content-Range: ").append(cr).append("\r\n");
            } else if (code == 206 && knownTotal > 0L && end >= start) {
                hdr.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(knownTotal).append("\r\n");
            }
            if (cl > 0L) {
                hdr.append("Content-Length: ").append(cl).append("\r\n");
            }
            hdr.append("Connection: close\r\n\r\n");
            out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
            out.flush();

            in = conn.getInputStream();
            byte[] buf = new byte[32768];
            int n;
            while (mPlayGeneration.get() == generation && (n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            out.flush();
        } catch (Throwable ignored) {
        } finally {
            try { if (in != null) in.close(); } catch (Exception ignored) {}
            if (conn != null) conn.disconnect();
        }
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "ऑडियो प्लेबैक (बैकग्राउंड)",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("स्क्रीन बंद होने पर भी अध्ययन ऑडियो बैकग्राउंड में चलता रहता है");
            channel.setSound(null, null);
            channel.setShowBadge(false);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private void acquireWakeLock() {
        try {
            if (mWakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    mWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MeriTaiyari:AudioPlayback");
                    mWakeLock.setReferenceCounted(false);
                }
            }
            if (mWakeLock != null && !mWakeLock.isHeld()) {
                mWakeLock.acquire(3 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {}
    }

    private void releaseWakeLock() {
        try {
            if (mWakeLock != null && mWakeLock.isHeld()) {
                mWakeLock.release();
            }
        } catch (Exception ignored) {}
    }

    private boolean requestAudioFocus() {
        if (mAudioManager == null) return true;
        try {
            int result;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (mAudioFocusRequest == null) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build();
                    mAudioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(attrs)
                        .setAcceptsDelayedFocusGain(true)
                        .setOnAudioFocusChangeListener(mFocusChangeListener, mMainHandler)
                        .build();
                }
                result = mAudioManager.requestAudioFocus(mAudioFocusRequest);
            } else {
                result = mAudioManager.requestAudioFocus(
                    mFocusChangeListener,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN
                );
            }
            mHasAudioFocus = (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
            return mHasAudioFocus;
        } catch (Exception e) {
            return true;
        }
    }

    private void abandonAudioFocus() {
        if (mAudioManager == null || !mHasAudioFocus) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && mAudioFocusRequest != null) {
                mAudioManager.abandonAudioFocusRequest(mAudioFocusRequest);
            } else {
                mAudioManager.abandonAudioFocus(mFocusChangeListener);
            }
        } catch (Exception ignored) {}
        mHasAudioFocus = false;
    }

    private File getCacheDirectory() {
        File dir = new File(getCacheDir(), "audio_cache");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    private String getSafeCacheKey(String driveId, String trackId) {
        String raw = (driveId != null && !driveId.trim().isEmpty()) ? driveId.trim() : trackId;
        if (raw == null || raw.trim().isEmpty()) raw = "audio_default";
        return raw.replaceAll("[^a-zA-Z0-9_-]", "_");
    }

    private File getCacheFile(String driveId, String trackId) {
        return new File(getCacheDirectory(), getSafeCacheKey(driveId, trackId) + ".m4a");
    }

    private void pruneCacheIfNeeded(File keepFile) {
        try {
            File dir = getCacheDirectory();
            File[] files = dir.listFiles();
            if (files == null || files.length == 0) return;
            long total = 0L;
            for (File f : files) {
                if (f.isFile()) total += f.length();
            }
            if (total <= MAX_CACHE_BYTES) return;

            Arrays.sort(files, new Comparator<File>() {
                @Override
                public int compare(File a, File b) {
                    return Long.compare(a.lastModified(), b.lastModified());
                }
            });
            for (File f : files) {
                if (total <= MAX_CACHE_BYTES * 8 / 10) break;
                if (keepFile != null && f.getAbsolutePath().equals(keepFile.getAbsolutePath())) continue;
                long len = f.length();
                if (f.delete()) {
                    total -= len;
                }
            }
        } catch (Exception ignored) {}
    }

    private String[] buildCandidateUrls(String driveId, String audioUrl) {
        if (driveId != null && !driveId.trim().isEmpty()) {
            String safeId = driveId.trim();
            return new String[] {
                "https://drive.usercontent.google.com/download?id=" + safeId + "&export=download&confirm=t",
                "https://drive.google.com/uc?export=download&confirm=t&id=" + safeId
            };
        }
        return new String[] { audioUrl != null ? audioUrl : "" };
    }

    private String detectMimeFromHeaders(String contentType, String contentDisposition) {
        if (contentDisposition != null) {
            String lower = contentDisposition.toLowerCase(Locale.US);
            if (lower.contains(".mp3")) return "audio/mpeg";
            if (lower.contains(".ogg")) return "audio/ogg";
            if (lower.contains(".wav")) return "audio/wav";
            if (lower.contains(".m4a") || lower.contains(".mp4") || lower.contains(".aac")) return "audio/mp4";
        }
        if (contentType != null && contentType.toLowerCase(Locale.US).startsWith("audio/")) {
            return contentType.split(";")[0].trim();
        }
        return "audio/mp4";
    }

    private void releaseMediaPlayerOnly() {
        mMainHandler.removeCallbacks(mProgressTicker);
        mIsPrepared = false;
        mIsPlaying = false;
        mIsBuffering = false;
        mLastStallStartMs = 0L;
        if (mMediaPlayer != null) {
            try { mMediaPlayer.stop(); } catch (Exception ignored) {}
            try { mMediaPlayer.reset(); } catch (Exception ignored) {}
            try { mMediaPlayer.release(); } catch (Exception ignored) {}
            mMediaPlayer = null;
        }
    }

    private void startPlaybackForGeneration(final int generation, final int resumeMs, final boolean forcePreCache) {
        final String trackId = mTrackId;
        final String audioUrl = mAudioUrl;
        final String driveId = mDriveId;

        mIsBuffering = true;
        mIsPlaying = false;
        mIsPrepared = false;
        mLastKnownPosMs = Math.max(0, resumeMs);
        mCacheProgressPct = 0;
        updateForegroundNotification(true);
        emitEvent("buffering");

        // Wake any previous proxy waiter cleanly
        StreamSession prevSession = mActiveStreamSession;
        if (prevSession != null) {
            prevSession.failed = true;
            synchronized (prevSession.lock) {
                prevSession.lock.notifyAll();
            }
        }

        mDownloadExecutor.execute(new Runnable() {
            @Override
            public void run() {
                if (mPlayGeneration.get() != generation) return;

                final File cacheFile = getCacheFile(driveId, trackId);
                if (cacheFile.exists() && cacheFile.length() > 32768L) {
                    // Instant 0ms local cache playback!
                    cacheFile.setLastModified(System.currentTimeMillis());
                    mPlayingFromCache = true;
                    mCacheProgressPct = 100;
                    emitEvent("cache_ready");
                    mMainHandler.post(new Runnable() {
                        @Override
                        public void run() {
                            if (mPlayGeneration.get() != generation) return;
                            prepareAndStartMediaPlayer(cacheFile.getAbsolutePath(), true, resumeMs, generation);
                        }
                    });
                    return;
                }

                // Single-Connection Progressive Local Streaming Proxy (ZERO competing downloads!)
                mPlayingFromCache = false;
                final int port = ensureLocalProxyStarted();
                final File partFile = new File(cacheFile.getParentFile(), cacheFile.getName() + ".part");
                final StreamSession session = new StreamSession(generation, cacheFile, partFile);
                mActiveStreamSession = session;

                String[] candidates = buildCandidateUrls(driveId, audioUrl);
                boolean completed = false;
                int lastEmittedPct = -1;

                for (int attempt = 0; attempt < 5 && !completed; attempt++) {
                    if (mPlayGeneration.get() != generation) return;
                    String baseUrl = candidates[attempt % candidates.length];
                    if (baseUrl == null || baseUrl.isEmpty()) continue;

                    HttpURLConnection conn = null;
                    InputStream in = null;
                    FileOutputStream fos = null;
                    try {
                        long existingLen = partFile.exists() ? partFile.length() : 0L;
                        String currentUrl = (session.resolvedDirectUrl != null && !session.resolvedDirectUrl.isEmpty() && attempt > 0)
                            ? session.resolvedDirectUrl
                            : baseUrl;

                        // Follow redirects on the EXACT same request (zero extra probe round-trips!)
                        int redirects = 0;
                        while (redirects < 6) {
                            if (mPlayGeneration.get() != generation) return;
                            conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                            conn.setInstanceFollowRedirects(false);
                            conn.setConnectTimeout(15000);
                            conn.setReadTimeout(25000);
                            conn.setRequestProperty("User-Agent", BROWSER_UA);
                            if (existingLen > 0L) {
                                conn.setRequestProperty("Range", "bytes=" + existingLen + "-");
                            }
                            int code = conn.getResponseCode();
                            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                                String loc = conn.getHeaderField("Location");
                                conn.disconnect();
                                if (loc == null || loc.isEmpty()) break;
                                currentUrl = loc;
                                redirects++;
                                continue;
                            }
                            break;
                        }

                        if (conn == null) continue;
                        int code = conn.getResponseCode();
                        String contentType = conn.getContentType();
                        if (contentType != null && contentType.toLowerCase(Locale.US).contains("text/html")) {
                            conn.disconnect();
                            partFile.delete();
                            session.resolvedDirectUrl = "";
                            continue;
                        }

                        boolean append = (code == 206 && existingLen > 0L);
                        if (code == 200) {
                            existingLen = 0L;
                            append = false;
                        } else if (code != 206) {
                            conn.disconnect();
                            continue;
                        }

                        session.resolvedDirectUrl = currentUrl;
                        session.mimeType = detectMimeFromHeaders(contentType, conn.getHeaderField("Content-Disposition"));

                        long contentLen = conn.getContentLengthLong();
                        String cr = conn.getHeaderField("Content-Range");
                        long totalFromCr = -1L;
                        if (cr != null && cr.contains("/")) {
                            try {
                                totalFromCr = Long.parseLong(cr.substring(cr.indexOf('/') + 1).trim());
                            } catch (Exception ignored) {}
                        }
                        if (totalFromCr > 0L) {
                            session.totalBytes = totalFromCr;
                        } else if (contentLen > 0L) {
                            session.totalBytes = append ? (existingLen + contentLen) : contentLen;
                        }

                        in = conn.getInputStream();
                        fos = new FileOutputStream(partFile, append);
                        session.downloadedBytes = existingLen;

                        byte[] buf = new byte[65536]; // Fast 64 KB read buffer
                        long written = existingLen;
                        int read;
                        long lastNotifyMs = 0L;

                        // If existing partial buffer already has >= 96 KB and not forcing full pre-cache, start immediately!
                        if (!forcePreCache && !session.playbackLaunched && port > 0 && written >= STARTUP_BUFFER_BYTES) {
                            launchProxyPlayback(session, port, resumeMs, generation);
                        }

                        while ((read = in.read(buf)) != -1) {
                            if (mPlayGeneration.get() != generation) {
                                return;
                            }
                            fos.write(buf, 0, read);
                            written += read;
                            session.downloadedBytes = written;

                            long now = System.currentTimeMillis();
                            if (now - lastNotifyMs >= 35L) {
                                lastNotifyMs = now;
                                synchronized (session.lock) {
                                    session.lock.notifyAll();
                                }
                            }

                            if (session.totalBytes > 0L) {
                                int pct = (int) Math.min(99L, (written * 100L) / session.totalBytes);
                                if (pct != lastEmittedPct && (pct - lastEmittedPct >= 4 || pct == 99)) {
                                    lastEmittedPct = pct;
                                    mCacheProgressPct = pct;
                                    emitEvent("cache_progress");
                                }
                            }

                            // Trigger instant playback as soon as initial 96 KB is on disk!
                            if (!forcePreCache && !session.playbackLaunched && port > 0 && written >= STARTUP_BUFFER_BYTES) {
                                fos.flush();
                                launchProxyPlayback(session, port, resumeMs, generation);
                            }
                        }

                        fos.flush();
                        fos.close();
                        fos = null;
                        in.close();
                        in = null;
                        conn.disconnect();
                        conn = null;

                        if (written > 16384L && (session.totalBytes <= 0L || written >= session.totalBytes - 2048L)) {
                            if (cacheFile.exists()) cacheFile.delete();
                            if (partFile.renameTo(cacheFile)) {
                                cacheFile.setLastModified(System.currentTimeMillis());
                            }
                            session.downloadedBytes = written;
                            if (session.totalBytes <= 0L) session.totalBytes = written;
                            session.finished = true;
                            synchronized (session.lock) {
                                session.lock.notifyAll();
                            }
                            mCacheProgressPct = 100;
                            mPlayingFromCache = true;
                            pruneCacheIfNeeded(cacheFile);
                            emitEvent("cache_ready");
                            completed = true;

                            // If playback hasn't started yet (e.g. Pre-Cache mode or very short file < 96 KB), play directly from local file!
                            if (!session.playbackLaunched && mPlayGeneration.get() == generation) {
                                session.playbackLaunched = true;
                                final String localPath = cacheFile.exists() ? cacheFile.getAbsolutePath() : partFile.getAbsolutePath();
                                mMainHandler.post(new Runnable() {
                                    @Override
                                    public void run() {
                                        if (mPlayGeneration.get() != generation) return;
                                        prepareAndStartMediaPlayer(localPath, true, resumeMs, generation);
                                    }
                                });
                            }
                        }
                    } catch (Throwable ignored) {
                        try { Thread.sleep(500L); } catch (InterruptedException ie) { return; }
                    } finally {
                        try { if (fos != null) fos.close(); } catch (Exception ignored) {}
                        try { if (in != null) in.close(); } catch (Exception ignored) {}
                        try { if (conn != null) conn.disconnect(); } catch (Exception ignored) {}
                    }
                }

                if (!completed && mPlayGeneration.get() == generation) {
                    session.failed = true;
                    synchronized (session.lock) {
                        session.lock.notifyAll();
                    }
                    if (!session.playbackLaunched) {
                        // Direct fallback if localhost proxy couldn't download
                        final String fallbackUrl = (session.resolvedDirectUrl != null && !session.resolvedDirectUrl.isEmpty())
                            ? session.resolvedDirectUrl
                            : (candidates.length > 0 ? candidates[0] : "");
                        mMainHandler.post(new Runnable() {
                            @Override
                            public void run() {
                                if (mPlayGeneration.get() != generation) return;
                                if (fallbackUrl != null && !fallbackUrl.isEmpty()) {
                                    prepareAndStartMediaPlayer(fallbackUrl, false, resumeMs, generation);
                                } else {
                                    mIsBuffering = false;
                                    mIsPlaying = false;
                                    releaseWakeLock();
                                    emitError("ऑडियो लोड नहीं हो सका। कृपया इंटरनेट जांचें या पुनः प्रयास करें।");
                                }
                            }
                        });
                    }
                }
            }
        });
    }

    private void launchProxyPlayback(final StreamSession session, final int port, final int resumeMs, final int generation) {
        if (session.playbackLaunched) return;
        session.playbackLaunched = true;
        final String localStreamUrl = "http://127.0.0.1:" + port + "/audio/" + generation;
        mMainHandler.post(new Runnable() {
            @Override
            public void run() {
                if (mPlayGeneration.get() != generation) return;
                prepareAndStartMediaPlayer(localStreamUrl, false, resumeMs, generation);
            }
        });
    }

    private void prepareAndStartMediaPlayer(final String source, final boolean isLocal, final int resumeMs, final int generation) {
        releaseMediaPlayerOnly();
        if (!requestAudioFocus()) {
            mIsBuffering = false;
            emitEvent("paused");
            return;
        }

        acquireWakeLock();
        mIsBuffering = true;
        mLastStallStartMs = System.currentTimeMillis();

        try {
            final MediaPlayer mp = new MediaPlayer();
            mMediaPlayer = mp;

            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
            mp.setAudioAttributes(attrs);
            mp.setWakeMode(getApplicationContext(), PowerManager.PARTIAL_WAKE_LOCK);

            if (isLocal || source.startsWith("http://127.0.0.1:")) {
                mp.setDataSource(source);
            } else {
                Map<String, String> headers = new HashMap<String, String>();
                headers.put("User-Agent", BROWSER_UA);
                mp.setDataSource(getApplicationContext(), android.net.Uri.parse(source), headers);
            }

            mp.setOnPreparedListener(new MediaPlayer.OnPreparedListener() {
                @Override
                public void onPrepared(MediaPlayer player) {
                    if (mPlayGeneration.get() != generation || mMediaPlayer != player) return;
                    mIsPrepared = true;
                    mIsBuffering = false;
                    mLastStallStartMs = 0L;
                    mRetryCount = 0;

                    int dur = player.getDuration();
                    if (dur > 0) mDurationMs = dur;

                    if (resumeMs > 2000 && (dur <= 0 || resumeMs < dur - 3000)) {
                        try {
                            player.seekTo(resumeMs);
                            mLastKnownPosMs = resumeMs;
                        } catch (Exception ignored) {}
                    }

                    applySpeedInternal(player, mSpeed);
                    player.start();
                    mIsPlaying = true;
                    updateForegroundNotification(true);
                    emitEvent("playing");
                    mMainHandler.removeCallbacks(mProgressTicker);
                    mMainHandler.postDelayed(mProgressTicker, 1000L);
                }
            });

            mp.setOnInfoListener(new MediaPlayer.OnInfoListener() {
                @Override
                public boolean onInfo(MediaPlayer player, int what, int extra) {
                    if (mPlayGeneration.get() != generation || mMediaPlayer != player) return false;
                    if (what == MediaPlayer.MEDIA_INFO_BUFFERING_START) {
                        mIsBuffering = true;
                        mLastStallStartMs = System.currentTimeMillis();
                        emitEvent("buffering");
                    } else if (what == MediaPlayer.MEDIA_INFO_BUFFERING_END) {
                        mIsBuffering = false;
                        mLastStallStartMs = 0L;
                        emitEvent(mIsPlaying ? "playing" : "paused");
                    }
                    return false;
                }
            });

            mp.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                @Override
                public void onCompletion(MediaPlayer player) {
                    if (mPlayGeneration.get() != generation || mMediaPlayer != player) return;
                    int pos = mLastKnownPosMs;
                    int dur = mDurationMs;
                    if (!mPlayingFromCache && dur > 30000 && pos > 0 && pos < dur - 8000 && mRetryCount < MAX_AUTO_RETRIES) {
                        attemptSilentReconnect(generation);
                        return;
                    }
                    mIsPlaying = false;
                    mIsBuffering = false;
                    mMainHandler.removeCallbacks(mProgressTicker);
                    releaseWakeLock();
                    updateForegroundNotification(false);
                    emitEvent("ended");
                }
            });

            mp.setOnErrorListener(new MediaPlayer.OnErrorListener() {
                @Override
                public boolean onError(MediaPlayer player, int what, int extra) {
                    if (mPlayGeneration.get() != generation || mMediaPlayer != player) return true;
                    attemptSilentReconnect(generation);
                    return true;
                }
            });

            mp.prepareAsync();
        } catch (Exception e) {
            attemptSilentReconnect(generation);
        }
    }

    private void attemptSilentReconnect(final int generation) {
        if (mPlayGeneration.get() != generation) return;
        int resumePos = mLastKnownPosMs;
        try {
            if (mMediaPlayer != null && mIsPrepared) {
                int cur = mMediaPlayer.getCurrentPosition();
                if (cur > 0) resumePos = cur;
            }
        } catch (Exception ignored) {}
        final int safeResumePos = resumePos;

        final File cacheFile = getCacheFile(mDriveId, mTrackId);
        if (cacheFile.exists() && cacheFile.length() > 32768L && !mPlayingFromCache) {
            mRetryCount = 0;
            startPlaybackForGeneration(generation, safeResumePos, false);
            return;
        }

        if (mRetryCount < MAX_AUTO_RETRIES) {
            mRetryCount++;
            mIsBuffering = true;
            emitEvent("buffering");
            final boolean usePreCache = mPreCacheFirst || (mRetryCount >= 3);
            mMainHandler.postDelayed(new Runnable() {
                @Override
                public void run() {
                    if (mPlayGeneration.get() != generation) return;
                    startPlaybackForGeneration(generation, safeResumePos, usePreCache);
                }
            }, 700L * mRetryCount);
        } else {
            releaseMediaPlayerOnly();
            releaseWakeLock();
            abandonAudioFocus();
            updateForegroundNotification(false);
            emitError("इंटरनेट कमजोर होने से ऑडियो रुक गया। कृपया पुनः प्रयास करें।");
        }
    }

    private void applySpeedInternal(MediaPlayer mp, float speed) {
        if (mp == null || !mIsPrepared) return;
        float clamped = Math.max(0.5f, Math.min(2.5f, speed));
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                boolean wasPlaying = mp.isPlaying();
                PlaybackParams params = mp.getPlaybackParams();
                if (params == null) params = new PlaybackParams();
                params.setSpeed(clamped);
                mp.setPlaybackParams(params);
                if (!wasPlaying && mp.isPlaying()) {
                    mp.pause();
                }
            }
        } catch (Exception ignored) {}
    }

    private void pausePlaybackInternal(boolean userStopped) {
        mMainHandler.removeCallbacks(mProgressTicker);
        if (mMediaPlayer != null && mIsPrepared) {
            try {
                int pos = mMediaPlayer.getCurrentPosition();
                if (pos >= 0) mLastKnownPosMs = pos;
                if (mMediaPlayer.isPlaying()) {
                    mMediaPlayer.pause();
                }
            } catch (Exception ignored) {}
        }
        mIsPlaying = false;
        mIsBuffering = false;
        releaseWakeLock();
        if (userStopped) {
            stopAndShutdownSelf(true);
        } else {
            updateForegroundNotification(false);
            emitEvent("paused");
        }
    }

    private void resumePlaybackInternal() {
        if (mMediaPlayer != null && mIsPrepared) {
            if (!requestAudioFocus()) return;
            acquireWakeLock();
            try {
                applySpeedInternal(mMediaPlayer, mSpeed);
                mMediaPlayer.start();
                mIsPlaying = true;
                mIsBuffering = false;
                updateForegroundNotification(true);
                emitEvent("playing");
                mMainHandler.removeCallbacks(mProgressTicker);
                mMainHandler.postDelayed(mProgressTicker, 1000L);
            } catch (Exception e) {
                int gen = mPlayGeneration.incrementAndGet();
                startPlaybackForGeneration(gen, mLastKnownPosMs, mPreCacheFirst);
            }
        } else if (mAudioUrl != null && !mAudioUrl.isEmpty()) {
            int gen = mPlayGeneration.incrementAndGet();
            startPlaybackForGeneration(gen, mLastKnownPosMs, mPreCacheFirst);
        }
    }

    private void stopAndShutdownSelf(boolean notifyJsClosed) {
        mPlayGeneration.incrementAndGet();
        StreamSession sess = mActiveStreamSession;
        if (sess != null) {
            sess.failed = true;
            synchronized (sess.lock) {
                sess.lock.notifyAll();
            }
            mActiveStreamSession = null;
        }
        releaseMediaPlayerOnly();
        releaseWakeLock();
        abandonAudioFocus();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Exception ignored) {}
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(NOTIFICATION_ID);
        } catch (Exception ignored) {}
        if (notifyJsClosed) {
            emitEvent("closed");
        }
        stopSelf();
    }

    private PendingIntent buildServiceActionIntent(String action, int reqCode) {
        Intent intent = new Intent(this, AudioPlaybackService.class);
        intent.setAction(action);
        boolean needsForeground = ACTION_RESUME.equals(action) || ACTION_NEXT.equals(action) || ACTION_PREV.equals(action);
        intent.putExtra(EXTRA_STARTED_FOREGROUND, needsForeground);
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
            : PendingIntent.FLAG_UPDATE_CURRENT;
        // Android 12-15 fix: use getForegroundService for playback-starting notification controls so tapping
        // Play/Next/Prev while paused in background never throws BackgroundServiceStartNotAllowedException!
        if (needsForeground && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return PendingIntent.getForegroundService(this, reqCode, intent, flags);
        }
        return PendingIntent.getService(this, reqCode, intent, flags);
    }

    private void updateForegroundNotification(boolean keepForegroundOngoing) {
        try {
            ensureChannel();
            Intent openIntent = new Intent(this, MainActivity.class);
            openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int openFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
                : PendingIntent.FLAG_UPDATE_CURRENT;
            PendingIntent openPi = PendingIntent.getActivity(this, 2001, openIntent, openFlags);

            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);

            String statusSub = mIsBuffering
                ? (mCacheProgressPct > 0 && mCacheProgressPct < 100
                    ? ("स्मार्ट बफ़र " + mCacheProgressPct + "% • " + mSubtitle)
                    : ("लोड हो रहा है... • " + mSubtitle))
                : mSubtitle;

            builder.setContentTitle(mTitle)
                .setContentText(statusSub)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentIntent(openPi)
                .setOnlyAlertOnce(true)
                .setOngoing(keepForegroundOngoing)
                .setVisibility(Notification.VISIBILITY_PUBLIC);

            builder.addAction(
                android.R.drawable.ic_media_previous,
                "पिछला",
                buildServiceActionIntent(ACTION_PREV, 2101)
            );
            if (mIsPlaying || mIsBuffering) {
                builder.addAction(
                    android.R.drawable.ic_media_pause,
                    "पॉज़",
                    buildServiceActionIntent(ACTION_PAUSE, 2102)
                );
            } else {
                builder.addAction(
                    android.R.drawable.ic_media_play,
                    "चलाएं",
                    buildServiceActionIntent(ACTION_RESUME, 2103)
                );
            }
            builder.addAction(
                android.R.drawable.ic_media_next,
                "अगला",
                buildServiceActionIntent(ACTION_NEXT, 2104)
            );
            builder.addAction(
                android.R.drawable.ic_menu_close_clear_cancel,
                "बंद करें",
                buildServiceActionIntent(ACTION_STOP, 2105)
            );

            try {
                builder.setStyle(new Notification.MediaStyle().setShowActionsInCompactView(0, 1, 2));
            } catch (Exception ignored) {}

            Notification notification = builder.build();
            if (keepForegroundOngoing) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                } else {
                    startForeground(NOTIFICATION_ID, notification);
                }
            } else {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                        stopForeground(STOP_FOREGROUND_DETACH);
                    } else {
                        stopForeground(false);
                    }
                } catch (Throwable ignored) {}
                try {
                    NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                    if (nm != null) {
                        nm.notify(NOTIFICATION_ID, notification);
                    }
                } catch (Throwable ignored) {}
            }
        } catch (Throwable t) {
            if (keepForegroundOngoing) {
                try {
                    ensureChannel();
                    Notification.Builder fb = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? new Notification.Builder(this, CHANNEL_ID)
                        : new Notification.Builder(this);
                    fb.setContentTitle(mTitle != null ? mTitle : "मेरी तैयारी • ऑडियो")
                      .setContentText("ऑडियो प्लेयर सक्रिय है")
                      .setSmallIcon(android.R.drawable.ic_media_play)
                      .setOngoing(true);
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        startForeground(NOTIFICATION_ID, fb.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                    } else {
                        startForeground(NOTIFICATION_ID, fb.build());
                    }
                } catch (Throwable ignored) {}
            }
        }
    }

    private String buildStateJson(String eventType) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("type", eventType);
            obj.put("active", mTrackId != null && !mTrackId.isEmpty());
            obj.put("trackId", mTrackId != null ? mTrackId : "");
            obj.put("playing", mIsPlaying);
            obj.put("buffering", mIsBuffering);
            obj.put("currentTime", mLastKnownPosMs / 1000.0);
            obj.put("duration", mDurationMs / 1000.0);
            obj.put("speed", mSpeed);
            obj.put("cached", mPlayingFromCache || mCacheProgressPct >= 100);
            obj.put("cacheProgress", mCacheProgressPct);
            return obj.toString();
        } catch (Exception e) {
            return "{\"type\":\"" + eventType + "\"}";
        }
    }

    private void emitEvent(String eventType) {
        PlaybackListener listener = sListener;
        if (listener != null) {
            listener.onAudioEvent(buildStateJson(eventType));
        }
    }

    private void emitError(String message) {
        PlaybackListener listener = sListener;
        if (listener != null) {
            try {
                JSONObject obj = new JSONObject();
                obj.put("type", "error");
                obj.put("trackId", mTrackId != null ? mTrackId : "");
                obj.put("playing", false);
                obj.put("buffering", false);
                obj.put("message", message);
                listener.onAudioEvent(obj.toString());
            } catch (Exception ignored) {}
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            // CRITICAL Android 12-15 crash guard:
            // If launched via startForegroundService(), satisfy startForeground() IMMEDIATELY before any branch/return!
            boolean startedForeground = (intent == null) || intent.getBooleanExtra(EXTRA_STARTED_FOREGROUND, false);
            if (startedForeground) {
                updateForegroundNotification(true);
            }

            if (intent == null || intent.getAction() == null) {
                if (!mIsPlaying && !mIsBuffering) {
                    stopAndShutdownSelf(false);
                }
                return START_NOT_STICKY;
            }
            String action = intent.getAction();

            if (ACTION_STOP.equals(action)) {
                stopAndShutdownSelf(true);
                return START_NOT_STICKY;
            }

            if (ACTION_PLAY_TRACK.equals(action)) {
                mTrackId = intent.getStringExtra(EXTRA_TRACK_ID);
                if (mTrackId == null) mTrackId = "";
                mAudioUrl = intent.getStringExtra(EXTRA_AUDIO_URL);
                if (mAudioUrl == null) mAudioUrl = "";
                mDriveId = intent.getStringExtra(EXTRA_DRIVE_ID);
                if (mDriveId == null) mDriveId = "";
                String t = intent.getStringExtra(EXTRA_TITLE);
                String s = intent.getStringExtra(EXTRA_SUBTITLE);
                mTitle = (t != null && !t.trim().isEmpty()) ? t.trim() : "मेरी तैयारी • ऑडियो";
                mSubtitle = (s != null && !s.trim().isEmpty()) ? s.trim() : "ऑडियो बैकग्राउंड में चल रहा है";
                int resumeMs = Math.max(0, intent.getIntExtra(EXTRA_RESUME_MS, 0));
                mSpeed = intent.getFloatExtra(EXTRA_SPEED, 1.0f);
                mPreCacheFirst = intent.getBooleanExtra(EXTRA_PRECACHE_FIRST, false);
                mRetryCount = 0;

                int gen = mPlayGeneration.incrementAndGet();
                startPlaybackForGeneration(gen, resumeMs, mPreCacheFirst);
                return START_NOT_STICKY;
            }

            if (ACTION_PAUSE.equals(action)) {
                mPausedByTransientFocusLoss = false;
                pausePlaybackInternal(false);
                return START_NOT_STICKY;
            }

            if (ACTION_RESUME.equals(action)) {
                mPausedByTransientFocusLoss = false;
                updateForegroundNotification(true);
                if ((mMediaPlayer != null && mIsPrepared) || (mAudioUrl != null && !mAudioUrl.isEmpty())) {
                    resumePlaybackInternal();
                } else {
                    stopAndShutdownSelf(false);
                }
                return START_NOT_STICKY;
            }

            if (ACTION_TOGGLE_PLAY.equals(action)) {
                if (mIsPlaying) {
                    pausePlaybackInternal(false);
                } else {
                    resumePlaybackInternal();
                }
                return START_NOT_STICKY;
            }

            if (ACTION_SEEK.equals(action)) {
                int seekMs = Math.max(0, intent.getIntExtra(EXTRA_RESUME_MS, 0));
                mLastKnownPosMs = seekMs;
                if (mMediaPlayer != null && mIsPrepared) {
                    try {
                        mMediaPlayer.seekTo(seekMs);
                        emitEvent("timeupdate");
                    } catch (Exception ignored) {}
                }
                return START_NOT_STICKY;
            }

            if (ACTION_SET_SPEED.equals(action)) {
                mSpeed = intent.getFloatExtra(EXTRA_SPEED, 1.0f);
                applySpeedInternal(mMediaPlayer, mSpeed);
                emitEvent("state");
                return START_NOT_STICKY;
            }

            if (ACTION_NEXT.equals(action)) {
                emitEvent("next");
                return START_NOT_STICKY;
            }

            if (ACTION_PREV.equals(action)) {
                emitEvent("prev");
                return START_NOT_STICKY;
            }

            if (ACTION_START_OR_UPDATE.equals(action)) {
                String title = intent.getStringExtra(EXTRA_TITLE);
                String subtitle = intent.getStringExtra(EXTRA_SUBTITLE);
                if (title != null && !title.trim().isEmpty()) mTitle = title.trim();
                if (subtitle != null && !subtitle.trim().isEmpty()) mSubtitle = subtitle.trim();
                acquireWakeLock();
                updateForegroundNotification(true);
                return START_NOT_STICKY;
            }
        } catch (Throwable ignored) {}

        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopAndShutdownSelf(false);
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        sIsRunning = false;
        sInstance = null;
        mPlayGeneration.incrementAndGet();
        StreamSession sess = mActiveStreamSession;
        if (sess != null) {
            sess.failed = true;
            synchronized (sess.lock) {
                sess.lock.notifyAll();
            }
            mActiveStreamSession = null;
        }
        releaseMediaPlayerOnly();
        releaseWakeLock();
        abandonAudioFocus();
        shutdownLocalProxy();
        if (mNoisyReceiverRegistered) {
            try { unregisterReceiver(mNoisyReceiver); } catch (Exception ignored) {}
            mNoisyReceiverRegistered = false;
        }
        try { mDownloadExecutor.shutdownNow(); } catch (Exception ignored) {}
        try { mProxyClientExecutor.shutdownNow(); } catch (Exception ignored) {}
        super.onDestroy();
    }
}
