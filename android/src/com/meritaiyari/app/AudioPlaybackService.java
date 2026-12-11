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

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Native Android Background Audio Service with:
 * - Uninterrupted playback when screen turns off or app is backgrounded (Foreground Service + WakeLock + AudioFocus)
 * - Automatic smart local disk caching & mid-stream auto-reconnect (eliminates Google Drive dropouts)
 * - Optional Pre-Cache ("Low-Data / Smooth Buffer") mode for slow/flaky mobile networks
 * - Media notification controls (Prev / Play-Pause / Next / Close)
 * - Auto-pause on headphone unplug / phone call, and immediate clean shutdown when app is swiped away (onTaskRemoved)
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

    private static final String CHANNEL_ID = "audio_playback_v2";
    private static final int NOTIFICATION_ID = 2001;
    private static final long MAX_CACHE_BYTES = 140L * 1024L * 1024L; // 140 MB bounded LRU cache
    private static final int MAX_AUTO_RETRIES = 4;

    public interface PlaybackListener {
        void onAudioEvent(String eventJson);
    }

    private static volatile PlaybackListener sListener;
    private static volatile AudioPlaybackService sInstance;

    public static void setPlaybackListener(PlaybackListener listener) {
        sListener = listener;
    }

    public static String getCurrentStateJson() {
        AudioPlaybackService svc = sInstance;
        if (svc == null) {
            return "{\"active\":false,\"playing\":false,\"buffering\":false}";
        }
        return svc.buildStateJson("state");
    }

    private final Handler mMainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService mLoadExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService mCacheExecutor = Executors.newSingleThreadExecutor();
    private final AtomicInteger mPlayGeneration = new AtomicInteger(0);

    private MediaPlayer mMediaPlayer;
    private PowerManager.WakeLock mWakeLock;
    private AudioManager mAudioManager;
    private AudioFocusRequest mAudioFocusRequest;
    private boolean mHasAudioFocus = false;
    private boolean mPausedByTransientFocusLoss = false;
    private boolean mNoisyReceiverRegistered = false;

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
            if (intent != null && AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                pausePlaybackInternal(false);
            }
        }
    };

    private final AudioManager.OnAudioFocusChangeListener mFocusChangeListener = new AudioManager.OnAudioFocusChangeListener() {
        @Override
        public void onAudioFocusChange(int focusChange) {
            if (focusChange == AudioManager.AUDIOFOCUS_LOSS) {
                mPausedByTransientFocusLoss = false;
                pausePlaybackInternal(false);
            } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                if (mIsPlaying) {
                    mPausedByTransientFocusLoss = true;
                    pausePlaybackInternal(false);
                }
            } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
                try {
                    if (mMediaPlayer != null && mIsPrepared) {
                        mMediaPlayer.setVolume(0.25f, 0.25f);
                    }
                } catch (Exception ignored) {}
            } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
                try {
                    if (mMediaPlayer != null && mIsPrepared) {
                        mMediaPlayer.setVolume(1.0f, 1.0f);
                    }
                } catch (Exception ignored) {}
                if (mPausedByTransientFocusLoss) {
                    mPausedByTransientFocusLoss = false;
                    resumePlaybackInternal();
                }
            }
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

                    // Detect prolonged network stall (> 12s) and silently auto-recover from cache or fresh URL
                    if (mIsBuffering && mLastStallStartMs > 0L && (System.currentTimeMillis() - mLastStallStartMs > 12000L)) {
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
        mAudioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        ensureChannel();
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

    private String resolveDirectAudioUrl(String initialUrl) {
        String current = initialUrl;
        int redirects = 0;
        while (redirects < 6 && current != null && !current.isEmpty()) {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(current).openConnection();
                conn.setRequestMethod("GET");
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(15000);
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android " + Build.VERSION.RELEASE + ") AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36");
                conn.setRequestProperty("Range", "bytes=0-1");
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) break;
                    current = loc;
                    redirects++;
                    continue;
                }
                String contentType = conn.getContentType();
                conn.disconnect();
                if ((code == 200 || code == 206) && (contentType == null || !contentType.toLowerCase().contains("text/html"))) {
                    return current;
                }
                return null;
            } catch (Exception e) {
                if (conn != null) conn.disconnect();
                return null;
            }
        }
        return current;
    }

    /**
     * Resilient Range-resuming downloader to local cache so playback never drops mid-episode
     * and repeat listens use 0 KB mobile data.
     */
    private boolean downloadToCacheWithResume(String driveId, String audioUrl, File destFile, int generation, boolean emitProgress) {
        if (destFile.exists() && destFile.length() > 65536L) {
            destFile.setLastModified(System.currentTimeMillis());
            return true;
        }
        File partFile = new File(destFile.getParentFile(), destFile.getName() + ".part");
        String[] candidates = buildCandidateUrls(driveId, audioUrl);

        for (int attempt = 0; attempt < 4; attempt++) {
            if (mPlayGeneration.get() != generation) return false;
            String baseUrl = candidates[attempt % candidates.length];
            String directUrl = resolveDirectAudioUrl(baseUrl);
            if (directUrl == null || directUrl.isEmpty()) {
                directUrl = baseUrl;
            }

            HttpURLConnection conn = null;
            InputStream in = null;
            FileOutputStream fos = null;
            try {
                long existingLen = partFile.exists() ? partFile.length() : 0L;
                conn = (HttpURLConnection) new URL(directUrl).openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(30000);
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android " + Build.VERSION.RELEASE + ") AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36");
                if (existingLen > 0L) {
                    conn.setRequestProperty("Range", "bytes=" + existingLen + "-");
                }

                int code = conn.getResponseCode();
                String contentType = conn.getContentType();
                if (contentType != null && contentType.toLowerCase().contains("text/html")) {
                    conn.disconnect();
                    partFile.delete();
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

                long contentLen = conn.getContentLengthLong();
                long totalExpected = contentLen > 0L ? (append ? existingLen + contentLen : contentLen) : -1L;

                in = conn.getInputStream();
                fos = new FileOutputStream(partFile, append);
                byte[] buf = new byte[16384];
                long written = existingLen;
                int lastPct = -1;
                int read;
                while ((read = in.read(buf)) != -1) {
                    if (mPlayGeneration.get() != generation) {
                        return false;
                    }
                    fos.write(buf, 0, read);
                    written += read;
                    if (totalExpected > 0L) {
                        int pct = (int) Math.min(99L, (written * 100L) / totalExpected);
                        if (pct != lastPct && (pct - lastPct >= 3 || pct == 99)) {
                            lastPct = pct;
                            mCacheProgressPct = pct;
                            if (emitProgress) {
                                emitEvent("cache_progress");
                            }
                        }
                    }
                }
                fos.flush();
                fos.close();
                fos = null;
                in.close();
                in = null;
                conn.disconnect();
                conn = null;

                if (written > 32768L && (totalExpected <= 0L || written >= totalExpected - 1024L)) {
                    if (destFile.exists()) destFile.delete();
                    if (partFile.renameTo(destFile)) {
                        destFile.setLastModified(System.currentTimeMillis());
                        mCacheProgressPct = 100;
                        pruneCacheIfNeeded(destFile);
                        emitEvent("cache_ready");
                        return true;
                    }
                }
            } catch (Exception ignored) {
                try { Thread.sleep(700L); } catch (InterruptedException ie) { return false; }
            } finally {
                try { if (fos != null) fos.close(); } catch (Exception ignored) {}
                try { if (in != null) in.close(); } catch (Exception ignored) {}
                try { if (conn != null) conn.disconnect(); } catch (Exception ignored) {}
            }
        }
        return false;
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

        mLoadExecutor.execute(new Runnable() {
            @Override
            public void run() {
                if (mPlayGeneration.get() != generation) return;

                final File cacheFile = getCacheFile(driveId, trackId);
                boolean hasCache = cacheFile.exists() && cacheFile.length() > 65536L;

                if (!hasCache && forcePreCache) {
                    // Low-Data / Smooth Pre-Cache Mode: download resiliently first, then play locally with 0 dropouts
                    hasCache = downloadToCacheWithResume(driveId, audioUrl, cacheFile, generation, true);
                    if (mPlayGeneration.get() != generation) return;
                }

                String resolvedPlayPath = null;
                boolean isLocal = false;

                if (hasCache) {
                    resolvedPlayPath = cacheFile.getAbsolutePath();
                    isLocal = true;
                    mPlayingFromCache = true;
                    mCacheProgressPct = 100;
                } else {
                    mPlayingFromCache = false;
                    // Kick off silent background cache download so any future seek/drop switches to local file seamlessly!
                    mCacheExecutor.execute(new Runnable() {
                        @Override
                        public void run() {
                            downloadToCacheWithResume(driveId, audioUrl, cacheFile, generation, false);
                        }
                    });

                    String[] candidates = buildCandidateUrls(driveId, audioUrl);
                    for (String candidate : candidates) {
                        if (mPlayGeneration.get() != generation) return;
                        String direct = resolveDirectAudioUrl(candidate);
                        if (direct != null && !direct.isEmpty()) {
                            resolvedPlayPath = direct;
                            break;
                        }
                    }
                    if (resolvedPlayPath == null && candidates.length > 0) {
                        resolvedPlayPath = candidates[0];
                    }
                }

                if (mPlayGeneration.get() != generation) return;

                if (resolvedPlayPath == null || resolvedPlayPath.isEmpty()) {
                    mMainHandler.post(new Runnable() {
                        @Override
                        public void run() {
                            if (mPlayGeneration.get() != generation) return;
                            mIsBuffering = false;
                            mIsPlaying = false;
                            releaseWakeLock();
                            emitError("ऑडियो स्ट्रीम लोड नहीं हो सका। कृपया इंटरनेट जांचें या पुनः प्रयास करें।");
                        }
                    });
                    return;
                }

                final String finalSource = resolvedPlayPath;
                final boolean finalIsLocal = isLocal;
                mMainHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        if (mPlayGeneration.get() != generation) return;
                        prepareAndStartMediaPlayer(finalSource, finalIsLocal, resumeMs, generation);
                    }
                });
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

            if (isLocal) {
                mp.setDataSource(source);
            } else {
                Map<String, String> headers = new HashMap<String, String>();
                headers.put("User-Agent", "Mozilla/5.0 (Linux; Android " + Build.VERSION.RELEASE + ") AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36");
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
                    // Guard against premature Google Drive TCP stream cutoff before episode actually finished!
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
        boolean cacheReady = cacheFile.exists() && cacheFile.length() > 65536L;

        if (cacheReady && !mPlayingFromCache) {
            // Instant seamless failover from dropped network stream to completed local cache file!
            mRetryCount = 0;
            startPlaybackForGeneration(generation, safeResumePos, false);
            return;
        }

        if (mRetryCount < MAX_AUTO_RETRIES) {
            mRetryCount++;
            mIsBuffering = true;
            emitEvent("buffering");
            // On 2nd+ retry, switch to resilient pre-cache download so weak connections stop dropping!
            final boolean usePreCache = mPreCacheFirst || (mRetryCount >= 2);
            mMainHandler.postDelayed(new Runnable() {
                @Override
                public void run() {
                    if (mPlayGeneration.get() != generation) return;
                    startPlaybackForGeneration(generation, safeResumePos, usePreCache);
                }
            }, 900L * mRetryCount);
        } else {
            releaseMediaPlayerOnly();
            releaseWakeLock();
            abandonAudioFocus();
            updateForegroundNotification(false);
            emitError("इंटरनेट कनेक्शन कमजोर होने से ऑडियो रुक गया। 'ऑफलाइन बफ़र' मोड चालू करें या पुनः प्रयास दबाएं।");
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
            // Drop foreground lock when paused so user can dismiss or resume cleanly, and playback stays stopped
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
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
            : PendingIntent.FLAG_UPDATE_CURRENT;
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
                    ? ("स्मार्ट बफ़रिंग " + mCacheProgressPct + "% • " + mSubtitle)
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
                // Stop foreground priority when paused so user can dismiss or leave paused without draining battery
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
        if (intent == null || intent.getAction() == null) {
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
            // Always satisfy Android 12-15 startForegroundService() contract immediately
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
            // Legacy keep-alive update when HTML5 fallback is active
            String title = intent.getStringExtra(EXTRA_TITLE);
            String subtitle = intent.getStringExtra(EXTRA_SUBTITLE);
            if (title != null && !title.trim().isEmpty()) mTitle = title.trim();
            if (subtitle != null && !subtitle.trim().isEmpty()) mSubtitle = subtitle.trim();
            acquireWakeLock();
            updateForegroundNotification(true);
            return START_NOT_STICKY;
        }

        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // User swiped APK away from Recents -> immediately stop audio & terminate service!
        stopAndShutdownSelf(false);
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        sInstance = null;
        mPlayGeneration.incrementAndGet();
        releaseMediaPlayerOnly();
        releaseWakeLock();
        abandonAudioFocus();
        if (mNoisyReceiverRegistered) {
            try { unregisterReceiver(mNoisyReceiver); } catch (Exception ignored) {}
            mNoisyReceiverRegistered = false;
        }
        try { mLoadExecutor.shutdownNow(); } catch (Exception ignored) {}
        try { mCacheExecutor.shutdownNow(); } catch (Exception ignored) {}
        super.onDestroy();
    }
}
