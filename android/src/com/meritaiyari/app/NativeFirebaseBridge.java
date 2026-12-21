package com.meritaiyari.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.tasks.Continuation;
import com.google.android.gms.tasks.OnCompleteListener;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.FirebaseApp;
import com.google.firebase.Timestamp;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.AuthResult;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GetTokenResult;
import com.google.firebase.auth.GoogleAuthProvider;
import com.google.firebase.firestore.DocumentReference;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.EventListener;
import com.google.firebase.firestore.FieldValue;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.FirebaseFirestoreException;
import com.google.firebase.firestore.FirebaseFirestoreSettings;
import com.google.firebase.firestore.ListenerRegistration;
import com.google.firebase.firestore.MetadataChanges;
import com.google.firebase.firestore.PersistentCacheSettings;
import com.google.firebase.firestore.QueryDocumentSnapshot;
import com.google.firebase.firestore.QuerySnapshot;
import com.google.firebase.firestore.Source;
import com.google.firebase.firestore.WriteBatch;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Native Android bridge for Firebase Authentication (Google Sign-In) and
 * Cloud Firestore named database sync strictly compliant with firestore.rules.
 */
public class NativeFirebaseBridge {
    private static final String TAG = "MTNativeFirebase";

    public interface AuthCallback {
        void onSuccess(String userJson);
        void onCancelled();
        void onFallbackNeeded(String reason);
    }

    public interface SyncCallback {
        void onComplete(boolean success, String message);
    }

    public interface DataCallback {
        void onResult(String jsonData);
    }

    private final Context mContext;
    private FirebaseAuth mAuth;
    private FirebaseFirestore mDb;
    private GoogleSignInClient mGoogleSignInClient;
    private boolean mFirebaseReady = false;
    private volatile String mLastCloudError = "";
    private final ExecutorService mSyncExecutor = Executors.newSingleThreadExecutor();
    private final AtomicReference<String> mPendingSavePayload = new AtomicReference<>(null);
    private final java.util.List<SyncCallback> mPendingSaveCallbacks = new java.util.ArrayList<>();
    private final AtomicBoolean mSaveScheduled = new AtomicBoolean(false);
    private ListenerRegistration mUserCloudListener;
    private volatile String mListeningUid = "";

    public NativeFirebaseBridge(Context context) {
        mContext = context.getApplicationContext();
        init();
    }

    public String getLastCloudError() {
        return mLastCloudError != null ? mLastCloudError : "";
    }

    private String resolveProjectId() {
        try {
            if (mAuth != null && mAuth.getApp() != null && mAuth.getApp().getOptions() != null) {
                String pid = mAuth.getApp().getOptions().getProjectId();
                if (pid != null && !pid.trim().isEmpty()) {
                    return pid.trim();
                }
            }
        } catch (Exception ignored) {}
        return BuildConfig.FIREBASE_PROJECT_ID;
    }

    private void init() {
        try {
            FirebaseApp app = null;
            List<FirebaseApp> apps = FirebaseApp.getApps(mContext);
            if (apps != null && !apps.isEmpty()) {
                app = FirebaseApp.getInstance();
            } else {
                app = FirebaseApp.initializeApp(mContext);
            }

            if (app == null) {
                Log.w(TAG, "FirebaseApp not initialized (google-services.json not bundled yet). Running in safe fallback mode.");
                mFirebaseReady = false;
                return;
            }

            mAuth = FirebaseAuth.getInstance(app);
            mDb = FirebaseFirestore.getInstance(app, BuildConfig.FIRESTORE_DATABASE_ID);

            try {
                FirebaseFirestoreSettings settings = new FirebaseFirestoreSettings.Builder()
                    .setLocalCacheSettings(PersistentCacheSettings.newBuilder().build())
                    .build();
                mDb.setFirestoreSettings(settings);
            } catch (Exception ignored) {
                // Firestore settings may already be applied if instance was reused
            }

            String webClientId = resolveWebClientId();
            if (webClientId != null && !webClientId.isEmpty()) {
                GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                    .requestIdToken(webClientId)
                    .requestEmail()
                    .requestProfile()
                    .build();
                mGoogleSignInClient = GoogleSignIn.getClient(mContext, gso);
                mFirebaseReady = true;
                Log.i(TAG, "Native Firebase Auth + Firestore (" + BuildConfig.FIRESTORE_DATABASE_ID + ") ready.");
            } else {
                mFirebaseReady = false;
                Log.w(TAG, "Web Client ID missing; native Google Sign-In disabled.");
            }
        } catch (Throwable t) {
            mFirebaseReady = false;
            Log.w(TAG, "Native Firebase init skipped (fallback mode): " + t.getMessage());
        }
    }

    private String resolveWebClientId() {
        try {
            int resId = mContext.getResources().getIdentifier(
                "default_web_client_id",
                "string",
                mContext.getPackageName()
            );
            if (resId != 0) {
                String fromRes = mContext.getString(resId);
                if (fromRes != null && !fromRes.trim().isEmpty()) {
                    return fromRes.trim();
                }
            }
        } catch (Exception ignored) {}
        return BuildConfig.FALLBACK_WEB_CLIENT_ID;
    }

    public boolean isFirebaseReady() {
        return mFirebaseReady && mAuth != null && mDb != null && mGoogleSignInClient != null;
    }

    /**
     * Returns this APK's signing certificate SHA-1 formatted as AA:BB:CC:...
     * Used to diagnose SHA-1 mismatches against google-services.json.
     */
    @SuppressWarnings("deprecation")
    public String getSigningSha1() {
        try {
            PackageManager pm = mContext.getPackageManager();
            String pkg = mContext.getPackageName();
            Signature[] signatures = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageInfo pi = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
                if (pi != null && pi.signingInfo != null) {
                    signatures = pi.signingInfo.hasMultipleSigners()
                        ? pi.signingInfo.getApkContentsSigners()
                        : pi.signingInfo.getSigningCertificateHistory();
                }
            } else {
                PackageInfo pi = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
                if (pi != null) {
                    signatures = pi.signatures;
                }
            }
            if (signatures == null || signatures.length == 0 || signatures[0] == null) {
                return "";
            }
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            byte[] digest = md.digest(signatures[0].toByteArray());
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < digest.length; i++) {
                if (i > 0) sb.append(':');
                sb.append(String.format(Locale.US, "%02X", digest[i] & 0xFF));
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    public String getCurrentUserJson() {
        if (!isFirebaseReady()) return "";
        try {
            FirebaseUser user = mAuth.getCurrentUser();
            if (user == null || user.getEmail() == null || user.getEmail().trim().isEmpty()) {
                return "";
            }
            return buildUserJson(user);
        } catch (Exception e) {
            return "";
        }
    }

    private String buildUserJson(FirebaseUser user) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("uid", user.getUid());
            obj.put("email", user.getEmail() != null ? user.getEmail().trim() : "");
            obj.put("displayName", user.getDisplayName() != null ? user.getDisplayName().trim() : "");
            Uri photo = user.getPhotoUrl();
            obj.put("photoURL", photo != null ? photo.toString() : "");
            obj.put("emailVerified", user.isEmailVerified());
            obj.put("provider", "native_firebase_google");
            return obj.toString();
        } catch (JSONException e) {
            return "";
        }
    }

    public boolean startGoogleSignIn(final Activity activity, final int requestCode) {
        if (!isFirebaseReady() || activity == null) return false;
        try {
            // If a prior GoogleSignIn account is cached, sign out the client first so
            // Android ALWAYS issues a fresh Google ID token & lets the user pick/refresh cleanly.
            if (mAuth != null && mAuth.getCurrentUser() != null) {
                mGoogleSignInClient.signOut().addOnCompleteListener(new OnCompleteListener<Void>() {
                    @Override
                    public void onComplete(Task<Void> ignored) {
                        try {
                            if (!activity.isFinishing()) {
                                Intent signInIntent = mGoogleSignInClient.getSignInIntent();
                                activity.startActivityForResult(signInIntent, requestCode);
                            }
                        } catch (Exception e) {
                            Log.e(TAG, "Failed to launch GoogleSignInIntent after signOut: " + e.getMessage());
                        }
                    }
                });
                return true;
            }
            Intent signInIntent = mGoogleSignInClient.getSignInIntent();
            activity.startActivityForResult(signInIntent, requestCode);
            return true;
        } catch (Exception e) {
            Log.e(TAG, "Failed to launch GoogleSignInIntent: " + e.getMessage());
            return false;
        }
    }

    public void handleGoogleSignInResult(Intent data, final AuthCallback callback) {
        if (callback == null) return;
        if (!isFirebaseReady()) {
            callback.onFallbackNeeded("Firebase not configured");
            return;
        }
        try {
            Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(data);
            GoogleSignInAccount account = task.getResult(ApiException.class);
            if (account == null) {
                callback.onCancelled();
                return;
            }
            String idToken = account.getIdToken();
            if (idToken == null || idToken.trim().isEmpty()) {
                callback.onFallbackNeeded("Missing Google ID token (check SHA-1 & google-services.json)");
                return;
            }
            AuthCredential credential = GoogleAuthProvider.getCredential(idToken, null);
            mAuth.signInWithCredential(credential).addOnCompleteListener(new OnCompleteListener<AuthResult>() {
                @Override
                public void onComplete(Task<AuthResult> authTask) {
                    if (authTask.isSuccessful() && mAuth.getCurrentUser() != null) {
                        callback.onSuccess(buildUserJson(mAuth.getCurrentUser()));
                    } else {
                        String msg = authTask.getException() != null
                            ? authTask.getException().getMessage()
                            : "Firebase credential sign-in failed";
                        Log.w(TAG, "Firebase signInWithCredential failed: " + msg);
                        callback.onFallbackNeeded(msg != null ? msg : "Firebase auth failed");
                    }
                }
            });
        } catch (ApiException e) {
            int code = e.getStatusCode();
            Log.w(TAG, "GoogleSignIn ApiException statusCode=" + code + " msg=" + e.getMessage());
            if (code == 12501 || code == CommonStatusCodes.CANCELED) {
                callback.onCancelled();
            } else {
                // Status code 10 (DEVELOPER_ERROR = SHA-1 mismatch / missing Android OAuth client) or 12500
                callback.onFallbackNeeded("GoogleSignIn status=" + code);
            }
        } catch (Exception e) {
            Log.w(TAG, "GoogleSignIn unexpected error: " + e.getMessage());
            callback.onFallbackNeeded(e.getMessage() != null ? e.getMessage() : "Sign-in error");
        }
    }

    public void startCloudListener(final DataCallback callback) {
        if (callback == null || !isFirebaseReady() || mAuth.getCurrentUser() == null) {
            return;
        }
        final FirebaseUser user = mAuth.getCurrentUser();
        final String uid = user.getUid();
        if (uid == null || uid.trim().isEmpty()) return;
        if (mUserCloudListener != null && uid.equals(mListeningUid)) {
            return;
        }
        stopCloudListener();
        mListeningUid = uid;
        final DocumentReference userRef = mDb.collection("users").document(uid);
        mUserCloudListener = userRef.addSnapshotListener(MetadataChanges.EXCLUDE, new EventListener<DocumentSnapshot>() {
            @Override
            public void onEvent(DocumentSnapshot snap, FirebaseFirestoreException error) {
                if (error != null || snap == null || !snap.exists()) return;
                if (snap.getMetadata().hasPendingWrites()) return;
                emitDocumentSnapshot(snap, callback);
            }
        });
    }

    public void stopCloudListener() {
        mListeningUid = "";
        if (mUserCloudListener != null) {
            try {
                mUserCloudListener.remove();
            } catch (Exception ignored) {}
            mUserCloudListener = null;
        }
    }

    public void signOut() {
        stopCloudListener();
        try {
            if (mAuth != null) {
                mAuth.signOut();
            }
        } catch (Exception ignored) {}
        try {
            if (mGoogleSignInClient != null) {
                mGoogleSignInClient.signOut();
            }
        } catch (Exception ignored) {}
    }

    public void saveProgress(final String payloadJson, final SyncCallback callback) {
        if (!isFirebaseReady()) {
            if (callback != null) callback.onComplete(false, "Firebase not ready");
            return;
        }
        final FirebaseUser user = mAuth.getCurrentUser();
        if (user == null || user.getUid() == null || user.getEmail() == null || user.getEmail().trim().isEmpty()) {
            if (callback != null) callback.onComplete(false, "Not signed in to Firebase Auth");
            return;
        }

        // Coalesce rapid successive saves and run ALL JSON parsing + Map merging off the UI & WebView JavaBridge threads!
        mPendingSavePayload.set(payloadJson != null ? payloadJson : "{}");
        if (callback != null) {
            synchronized (mPendingSaveCallbacks) {
                mPendingSaveCallbacks.add(callback);
            }
        }
        if (mSaveScheduled.compareAndSet(false, true)) {
            mSyncExecutor.execute(new Runnable() {
                @Override
                public void run() {
                    try {
                        String nextPayload = mPendingSavePayload.getAndSet(null);
                        final java.util.List<SyncCallback> batchCallbacks;
                        synchronized (mPendingSaveCallbacks) {
                            batchCallbacks = new java.util.ArrayList<>(mPendingSaveCallbacks);
                            mPendingSaveCallbacks.clear();
                        }
                        mSaveScheduled.set(false);
                        SyncCallback fanoutCb = new SyncCallback() {
                            @Override
                            public void onComplete(boolean success, String message) {
                                for (SyncCallback cb : batchCallbacks) {
                                    if (cb != null) {
                                        try { cb.onComplete(success, message); } catch (Throwable ignored) {}
                                    }
                                }
                            }
                        };
                        if (nextPayload != null) {
                            executeSaveProgressOffMainThread(nextPayload, fanoutCb);
                        } else {
                            fanoutCb.onComplete(true, "Coalesced");
                        }
                    } catch (Throwable t) {
                        mSaveScheduled.set(false);
                        String errMsg = (t != null && t.getMessage() != null) ? t.getMessage() : "Native save error";
                        Log.w(TAG, "saveProgress background guard: " + errMsg);
                        synchronized (mPendingSaveCallbacks) {
                            java.util.List<SyncCallback> failed = new java.util.ArrayList<>(mPendingSaveCallbacks);
                            mPendingSaveCallbacks.clear();
                            for (SyncCallback cb : failed) {
                                if (cb != null) {
                                    try { cb.onComplete(false, errMsg); } catch (Throwable ignored) {}
                                }
                            }
                        }
                    }
                }
            });
        }
    }

    private void executeSaveProgressOffMainThread(final String payloadJson, final SyncCallback callback) {
        if (!isFirebaseReady()) {
            if (callback != null) callback.onComplete(false, "Firebase not ready");
            return;
        }
        final FirebaseUser user = mAuth.getCurrentUser();
        if (user == null || user.getUid() == null || user.getEmail() == null || user.getEmail().trim().isEmpty()) {
            if (callback != null) callback.onComplete(false, "Not signed in to Firebase Auth");
            return;
        }

        try {
            final JSONObject payload = (payloadJson != null && payloadJson.trim().startsWith("{"))
                ? new JSONObject(payloadJson)
                : new JSONObject();

            final String uid = user.getUid();
            // Keep exact email from Firebase Auth token so incoming().email == request.auth.token.email always matches
            final String authEmail = user.getEmail().trim();
            final String defaultName = (user.getDisplayName() != null && !user.getDisplayName().trim().isEmpty())
                ? user.getDisplayName().trim()
                : (authEmail.contains("@") ? authEmail.substring(0, authEmail.indexOf('@')) : "विद्यार्थी");

            final String displayName = sanitizeString(payload.optString("displayName", defaultName), 100, defaultName);
            final String incomingPhone = sanitizePhone(payload.optString("phone", ""));
            final String role = BuildConfig.BOOTSTRAP_ADMIN_EMAIL.equalsIgnoreCase(authEmail) ? "admin" : "student";

            JSONObject statsObj = payload.optJSONObject("stats");
            final long incomingAttempted = clampLong(statsObj != null ? statsObj.optLong("attempted", 0L) : 0L, 0L, 1000000L);
            final long incomingCorrect = clampLong(statsObj != null ? statsObj.optLong("correct", 0L) : 0L, 0L, incomingAttempted);
            final long incomingWrong = clampLong(statsObj != null ? statsObj.optLong("wrong", 0L) : 0L, 0L, incomingAttempted);

            final List<Map<String, Object>> incomingSubjectBreakdown = sanitizeSubjectBreakdown(payload.optJSONArray("subjectBreakdown"));
            final Map<String, Object> incomingPracticeAnswers = sanitizeBoundedIntMap(payload.optJSONObject("practiceAnswers"), 5000);
            final Map<String, Object> incomingMasteryStats = sanitizeMasteryMap(payload.optJSONObject("masteryStats"), 500);
            final List<Map<String, Object>> incomingRapidFireHistory = sanitizeBoundedListOfMaps(payload.optJSONArray("rapidFireHistory"), 30);
            final Map<String, Object> incomingWrongVault = sanitizeBoundedObjectMap(payload.optJSONObject("wrongVault"), 2000);
            final Map<String, Object> incomingBookmarks = sanitizeBoundedObjectMap(payload.optJSONObject("bookmarks"), 2000);

            // Client-side explicit deletion hints (NOT written to Firestore so firestore.rules hasOnly() stays satisfied)
            final Set<String> removedVaultIds = parseStringSet(payload.optJSONArray("removedVaultIds"));
            final Set<String> removedBookmarkIds = parseStringSet(payload.optJSONArray("removedBookmarkIds"));

            final long incomingStreak = clampLong(payload.optLong("streak", 0L), 0L, 10000L);
            final String theme = sanitizeString(payload.optString("theme", "light"), 32, "light");
            final boolean isPublic = payload.optBoolean("isPublicLeaderboard", true);
            final String appVersion = sanitizeString(BuildConfig.APP_VERSION_NAME, 32, "6.1.0");

            final DocumentReference userRef = mDb.collection("users").document(uid);
            final DocumentReference lbRef = mDb.collection("leaderboard").document(uid);
            final DocumentReference regRef = mDb.collection("registered_students").document(uid);

            final Task<DocumentSnapshot> userTask = userRef.get(com.google.firebase.firestore.Source.DEFAULT);
            final Task<DocumentSnapshot> lbTask = lbRef.get(com.google.firebase.firestore.Source.DEFAULT);
            final Task<DocumentSnapshot> regTask = regRef.get(com.google.firebase.firestore.Source.DEFAULT);

            // Run union-merge & WriteBatch construction on mSyncExecutor (NEVER block Android Main UI Thread!)
            Tasks.whenAllComplete(userTask, lbTask, regTask).addOnCompleteListener(mSyncExecutor, new OnCompleteListener<List<Task<?>>>() {
                @Override
                public void onComplete(Task<List<Task<?>>> allTask) {
                    try {
                        if (!userTask.isSuccessful()) {
                            String err = userTask.getException() != null
                                ? userTask.getException().getMessage()
                                : "Pre-read failed";
                            mLastCloudError = err != null ? err : "Sync read failed";
                            if (callback != null) callback.onComplete(false, mLastCloudError);
                            return;
                        }

                        final boolean userExists = userTask.getResult() != null && userTask.getResult().exists();
                        final boolean lbReadOk = lbTask.isSuccessful();
                        final boolean regReadOk = regTask.isSuccessful();
                        final boolean lbExists = lbReadOk && lbTask.getResult() != null && lbTask.getResult().exists();
                        final boolean regExists = regReadOk && regTask.getResult() != null && regTask.getResult().exists();
                        Map<String, Object> existingData = userExists ? userTask.getResult().getData() : null;

                        // ===============================================================
                        // NON-DESTRUCTIVE UNION MERGE WITH EXISTING CLOUD RECORD
                        // Ensures a fresh install/reinstall NEVER wipes existing progress!
                        // ===============================================================
                        final String mergedPhone = !incomingPhone.isEmpty()
                            ? incomingPhone
                            : sanitizePhone(existingData != null && existingData.get("phone") != null ? String.valueOf(existingData.get("phone")) : "");

                        // 1. Merge practiceAnswers (existing cloud + incoming local, capped at 5000)
                        final Map<String, Object> mergedPracticeAnswers = mergeBoundedIntMaps(
                            existingData != null ? existingData.get("practiceAnswers") : null,
                            incomingPracticeAnswers,
                            5000
                        );

                        // 2. Merge masteryStats (keep max per chapter/date, capped at 500)
                        final Map<String, Object> mergedMasteryStats = mergeMasteryMaps(
                            existingData != null ? existingData.get("masteryStats") : null,
                            incomingMasteryStats,
                            500
                        );

                        // 3. Merge wrongVault (existing - removedVaultIds + incoming, capped at 2000)
                        Map<String, Object> mergedWrongVault = mergeBoundedObjectMaps(
                            existingData != null ? existingData.get("wrongVault") : null,
                            incomingWrongVault,
                            removedVaultIds,
                            2000
                        );

                        // 4. Merge bookmarks (existing - removedBookmarkIds + incoming, capped at 2000)
                        Map<String, Object> mergedBookmarks = mergeBoundedObjectMaps(
                            existingData != null ? existingData.get("bookmarks") : null,
                            incomingBookmarks,
                            removedBookmarkIds,
                            2000
                        );

                        // 5. Merge rapidFireHistory (deduped up to 30, sorted newest-first)
                        List<Map<String, Object>> mergedRapidFireHistory = mergeRapidFireLists(
                            existingData != null ? existingData.get("rapidFireHistory") : null,
                            incomingRapidFireHistory,
                            30
                        );

                        // 6. Merge stats (Math.max so fresh install never zeroes out history)
                        long prevAttempted = 0L;
                        long prevCorrect = 0L;
                        long prevWrong = 0L;
                        if (existingData != null && existingData.get("stats") instanceof Map) {
                            @SuppressWarnings("unchecked")
                            Map<String, Object> exStats = (Map<String, Object>) existingData.get("stats");
                            prevAttempted = clampLong(toLong(exStats.get("attempted")), 0L, 1000000L);
                            prevCorrect = clampLong(toLong(exStats.get("correct")), 0L, prevAttempted);
                            prevWrong = clampLong(toLong(exStats.get("wrong")), 0L, prevAttempted);
                        }
                        long mergedAttempted = clampLong(
                            Math.max(Math.max(incomingAttempted, prevAttempted), (long) mergedPracticeAnswers.size()),
                            0L, 1000000L
                        );
                        long mergedCorrect = clampLong(Math.max(incomingCorrect, prevCorrect), 0L, mergedAttempted);
                        long mergedWrong = clampLong(Math.max(0L, mergedAttempted - mergedCorrect), 0L, mergedAttempted);

                        final Map<String, Object> mergedStatsMap = new HashMap<>();
                        mergedStatsMap.put("attempted", mergedAttempted);
                        mergedStatsMap.put("correct", mergedCorrect);
                        mergedStatsMap.put("wrong", mergedWrong);

                        // 7. Preserve existing subjectBreakdown if incoming is empty (keep final for inner listener capture)
                        final List<Map<String, Object>> mergedSubjectBreakdownFinal = (incomingSubjectBreakdown.isEmpty() && existingData != null && existingData.get("subjectBreakdown") instanceof List)
                            ? sanitizeExistingSubjectBreakdown(existingData.get("subjectBreakdown"))
                            : incomingSubjectBreakdown;

                        long prevStreak = existingData != null ? clampLong(toLong(existingData.get("streak")), 0L, 10000L) : 0L;
                        final long mergedStreak = clampLong(Math.max(incomingStreak, prevStreak), 0L, 10000L);
                        long mergedAccuracy = mergedAttempted > 0
                            ? clampLong(Math.round((mergedCorrect * 100.0) / (double) mergedAttempted), 0L, 100L)
                            : 0L;

                        // ===============================================================
                        // 400 KB UTF-8 DOCUMENT SIZE GUARD (Firestore hard limit is 1 MiB)
                        // Always preserves practiceAnswers; compacts history/vault if needed
                        // ===============================================================
                        long approxBytes = estimatePayloadBytes(mergedPracticeAnswers, mergedMasteryStats, mergedRapidFireHistory, mergedWrongVault, mergedBookmarks);
                        if (approxBytes > 400000L) {
                            mergedRapidFireHistory = stripRapidFireDetailsAfterIndex(mergedRapidFireHistory, 5);
                            approxBytes = estimatePayloadBytes(mergedPracticeAnswers, mergedMasteryStats, mergedRapidFireHistory, mergedWrongVault, mergedBookmarks);
                        }
                        if (approxBytes > 400000L) {
                            mergedRapidFireHistory = stripRapidFireDetails(mergedRapidFireHistory);
                            approxBytes = estimatePayloadBytes(mergedPracticeAnswers, mergedMasteryStats, mergedRapidFireHistory, mergedWrongVault, mergedBookmarks);
                        }
                        if (approxBytes > 400000L) {
                            mergedWrongVault = trimObjectMap(mergedWrongVault, 200);
                            mergedBookmarks = trimObjectMap(mergedBookmarks, 200);
                            approxBytes = estimatePayloadBytes(mergedPracticeAnswers, mergedMasteryStats, mergedRapidFireHistory, mergedWrongVault, mergedBookmarks);
                        }
                        if (approxBytes > 400000L) {
                            mergedWrongVault = trimObjectMap(mergedWrongVault, 80);
                            mergedBookmarks = trimObjectMap(mergedBookmarks, 80);
                            approxBytes = estimatePayloadBytes(mergedPracticeAnswers, mergedMasteryStats, mergedRapidFireHistory, mergedWrongVault, mergedBookmarks);
                        }
                        if (approxBytes > 400000L) {
                            mergedWrongVault = trimObjectMap(mergedWrongVault, 25);
                            mergedBookmarks = trimObjectMap(mergedBookmarks, 25);
                            if (mergedRapidFireHistory.size() > 15) {
                                mergedRapidFireHistory = new ArrayList<>(mergedRapidFireHistory.subList(0, 15));
                            }
                        }

                        long mergedWrongVaultCount = Math.min(2000L, (long) mergedWrongVault.size());
                        long mergedBookmarksCount = Math.min(2000L, (long) mergedBookmarks.size());

                        WriteBatch batch = mDb.batch();

                        // 1. /users/{uid}
                        Map<String, Object> userData = new HashMap<>();
                        userData.put("displayName", displayName);
                        userData.put("phone", mergedPhone);
                        userData.put("stats", mergedStatsMap);
                        userData.put("subjectBreakdown", mergedSubjectBreakdownFinal);
                        userData.put("practiceAnswers", mergedPracticeAnswers);
                        userData.put("masteryStats", mergedMasteryStats);
                        userData.put("rapidFireHistory", mergedRapidFireHistory);
                        userData.put("wrongVault", mergedWrongVault);
                        userData.put("bookmarks", mergedBookmarks);
                        userData.put("wrongVaultCount", mergedWrongVaultCount);
                        userData.put("bookmarksCount", mergedBookmarksCount);
                        userData.put("streak", mergedStreak);
                        userData.put("theme", theme);
                        userData.put("updatedAt", FieldValue.serverTimestamp());

                        if (!userExists) {
                            userData.put("uid", uid);
                            userData.put("email", authEmail);
                            userData.put("role", role);
                            userData.put("createdAt", FieldValue.serverTimestamp());
                            batch.set(userRef, userData);
                        } else {
                            batch.update(userRef, userData);
                        }

                        // 2. /leaderboard/{uid}
                        final Map<String, Object> lbData = new HashMap<>();
                        lbData.put("displayName", displayName);
                        lbData.put("attempted", mergedAttempted);
                        lbData.put("correct", mergedCorrect);
                        lbData.put("accuracy", mergedAccuracy);
                        lbData.put("streak", mergedStreak);
                        lbData.put("isPublic", isPublic);
                        lbData.put("updatedAt", FieldValue.serverTimestamp());

                        if (lbReadOk) {
                            if (!lbExists) {
                                lbData.put("uid", uid);
                                lbData.put("createdAt", FieldValue.serverTimestamp());
                                batch.set(lbRef, lbData);
                            } else {
                                batch.update(lbRef, lbData);
                            }
                        }

                        // 3. /registered_students/{uid}
                        final Map<String, Object> regData = new HashMap<>();
                        regData.put("displayName", displayName);
                        regData.put("phone", mergedPhone);
                        regData.put("attempted", mergedAttempted);
                        regData.put("correct", mergedCorrect);
                        regData.put("appVersion", appVersion);
                        regData.put("lastActive", FieldValue.serverTimestamp());

                        if (regReadOk) {
                            if (!regExists) {
                                regData.put("uid", uid);
                                regData.put("email", authEmail);
                                regData.put("role", role);
                                regData.put("createdAt", FieldValue.serverTimestamp());
                                batch.set(regRef, regData);
                            } else {
                                batch.update(regRef, regData);
                            }
                        }

                        final Map<String, Object> compactVaultRetry = trimObjectMap(mergedWrongVault, 40);
                        final Map<String, Object> compactBmRetry = trimObjectMap(mergedBookmarks, 40);
                        final List<Map<String, Object>> compactRfRetry = stripRapidFireDetails(
                            mergedRapidFireHistory.size() > 15 ? new ArrayList<>(mergedRapidFireHistory.subList(0, 15)) : mergedRapidFireHistory
                        );

                        batch.commit().addOnCompleteListener(mSyncExecutor, new OnCompleteListener<Void>() {
                            @Override
                            public void onComplete(Task<Void> commitTask) {
                                if (commitTask.isSuccessful()) {
                                    mLastCloudError = "";
                                    if (callback != null) callback.onComplete(true, "Synced");
                                    return;
                                }
                                final String err = commitTask.getException() != null
                                    ? commitTask.getException().getMessage()
                                    : "Commit failed";
                                mLastCloudError = err != null ? err : "Commit failed";
                                Log.w(TAG, "Firestore saveProgress primary batch failed: " + mLastCloudError + " — retrying /users/{uid} standalone");

                                // Standalone compacted write to /users/{uid} first so /leaderboard or /registered_students never block core progress
                                getDocServerFirst(userRef).addOnCompleteListener(mSyncExecutor, new OnCompleteListener<DocumentSnapshot>() {
                                    @Override
                                    public void onComplete(Task<DocumentSnapshot> freshUserTask) {
                                        final boolean existsOnServer = freshUserTask.isSuccessful() && freshUserTask.getResult() != null
                                            ? freshUserTask.getResult().exists()
                                            : userExists;

                                        Map<String, Object> compactUser = new HashMap<>();
                                        compactUser.put("displayName", displayName);
                                        compactUser.put("phone", mergedPhone);
                                        compactUser.put("stats", mergedStatsMap);
                                        compactUser.put("subjectBreakdown", mergedSubjectBreakdownFinal);
                                        compactUser.put("practiceAnswers", mergedPracticeAnswers);
                                        compactUser.put("masteryStats", mergedMasteryStats);
                                        compactUser.put("rapidFireHistory", compactRfRetry);
                                        compactUser.put("wrongVault", compactVaultRetry);
                                        compactUser.put("bookmarks", compactBmRetry);
                                        compactUser.put("wrongVaultCount", Math.min(2000L, (long) compactVaultRetry.size()));
                                        compactUser.put("bookmarksCount", Math.min(2000L, (long) compactBmRetry.size()));
                                        compactUser.put("streak", mergedStreak);
                                        compactUser.put("theme", theme);
                                        compactUser.put("updatedAt", FieldValue.serverTimestamp());

                                        Task<Void> userWriteTask;
                                        if (!existsOnServer) {
                                            compactUser.put("uid", uid);
                                            compactUser.put("email", authEmail);
                                            compactUser.put("role", role);
                                            compactUser.put("createdAt", FieldValue.serverTimestamp());
                                            userWriteTask = userRef.set(compactUser);
                                        } else {
                                            userWriteTask = userRef.update(compactUser);
                                        }

                                        userWriteTask.addOnCompleteListener(mSyncExecutor, new OnCompleteListener<Void>() {
                                            @Override
                                            public void onComplete(Task<Void> uTask) {
                                                if (!uTask.isSuccessful()) {
                                                    String fbErr = uTask.getException() != null ? uTask.getException().getMessage() : mLastCloudError;
                                                    mLastCloudError = fbErr != null ? fbErr : "Standalone commit failed";
                                                    Log.w(TAG, "Firestore saveProgress standalone /users failed: " + mLastCloudError);
                                                    if (callback != null) callback.onComplete(false, mLastCloudError);
                                                    return;
                                                }
                                                mLastCloudError = "";
                                                if (callback != null) callback.onComplete(true, "Synced (standalone)");

                                                // Best-effort secondary docs independently
                                                getDocServerFirst(lbRef).addOnCompleteListener(mSyncExecutor, new OnCompleteListener<DocumentSnapshot>() {
                                                    @Override
                                                    public void onComplete(Task<DocumentSnapshot> freshLb) {
                                                        boolean lbEx = freshLb.isSuccessful() && freshLb.getResult() != null
                                                            ? freshLb.getResult().exists() : lbExists;
                                                        Map<String, Object> lbCopy = new HashMap<>(lbData);
                                                        lbCopy.put("updatedAt", FieldValue.serverTimestamp());
                                                        if (!lbEx) {
                                                            lbCopy.put("uid", uid);
                                                            lbCopy.put("createdAt", FieldValue.serverTimestamp());
                                                            lbRef.set(lbCopy);
                                                        } else {
                                                            lbCopy.remove("uid");
                                                            lbCopy.remove("createdAt");
                                                            lbRef.update(lbCopy);
                                                        }
                                                    }
                                                });
                                                getDocServerFirst(regRef).addOnCompleteListener(mSyncExecutor, new OnCompleteListener<DocumentSnapshot>() {
                                                    @Override
                                                    public void onComplete(Task<DocumentSnapshot> freshReg) {
                                                        boolean regEx = freshReg.isSuccessful() && freshReg.getResult() != null
                                                            ? freshReg.getResult().exists() : regExists;
                                                        Map<String, Object> regCopy = new HashMap<>(regData);
                                                        regCopy.put("lastActive", FieldValue.serverTimestamp());
                                                        if (!regEx) {
                                                            regCopy.put("uid", uid);
                                                            regCopy.put("email", authEmail);
                                                            regCopy.put("role", role);
                                                            regCopy.put("createdAt", FieldValue.serverTimestamp());
                                                            regRef.set(regCopy);
                                                        } else {
                                                            regCopy.remove("uid");
                                                            regCopy.remove("email");
                                                            regCopy.remove("role");
                                                            regCopy.remove("createdAt");
                                                            regRef.update(regCopy);
                                                        }
                                                    }
                                                });
                                            }
                                        });
                                    }
                                });
                            }
                        });
                    } catch (Throwable ex) {
                        mLastCloudError = ex != null && ex.getMessage() != null ? ex.getMessage() : "Sync error";
                        Log.w(TAG, "saveProgress batch build error: " + mLastCloudError);
                        if (callback != null) callback.onComplete(false, mLastCloudError);
                    }
                }
            });
        } catch (Throwable e) {
            mLastCloudError = e != null && e.getMessage() != null ? e.getMessage() : "Sync parse error";
            Log.w(TAG, "saveProgress parse error: " + mLastCloudError);
            if (callback != null) callback.onComplete(false, mLastCloudError);
        }
    }

    private Task<DocumentSnapshot> getDocServerFirst(final DocumentReference ref) {
        return ref.get(Source.SERVER).continueWithTask(mSyncExecutor, new Continuation<DocumentSnapshot, Task<DocumentSnapshot>>() {
            @Override
            public Task<DocumentSnapshot> then(Task<DocumentSnapshot> serverTask) {
                if (serverTask.isSuccessful()) {
                    return serverTask;
                }
                return ref.get();
            }
        });
    }

    public void restoreProgress(final DataCallback callback) {
        if (callback == null) return;
        if (!isFirebaseReady() || mAuth.getCurrentUser() == null) {
            callback.onResult("");
            return;
        }
        final String uid = mAuth.getCurrentUser().getUid();
        final DocumentReference userRef = mDb.collection("users").document(uid);

        // Fetch directly from SERVER first so a fresh install/reinstall always gets latest cloud history!
        userRef.get(Source.SERVER).addOnCompleteListener(new OnCompleteListener<DocumentSnapshot>() {
            @Override
            public void onComplete(Task<DocumentSnapshot> serverTask) {
                if (serverTask.isSuccessful()) {
                    emitDocumentSnapshot(serverTask.getResult(), callback);
                    return;
                }
                // Offline or transient network error: fall back to default (cache-aware) get()
                userRef.get().addOnCompleteListener(new OnCompleteListener<DocumentSnapshot>() {
                    @Override
                    public void onComplete(Task<DocumentSnapshot> cacheTask) {
                        if (cacheTask.isSuccessful()) {
                            emitDocumentSnapshot(cacheTask.getResult(), callback);
                        } else {
                            callback.onResult("");
                        }
                    }
                });
            }
        });
    }

    private void emitDocumentSnapshot(DocumentSnapshot snap, DataCallback callback) {
        if (snap == null || !snap.exists()) {
            callback.onResult("");
            return;
        }
        try {
            Map<String, Object> data = snap.getData();
            if (data == null) {
                callback.onResult("");
                return;
            }
            Object json = toJsonValue(data);
            callback.onResult(json instanceof JSONObject ? json.toString() : "");
        } catch (Exception e) {
            Log.w(TAG, "restoreProgress serialization error: " + e.getMessage());
            callback.onResult("");
        }
    }

    private interface TokenCallback {
        void onToken(String idToken, String error);
    }

    private void fetchFreshIdToken(final FirebaseUser user, final TokenCallback cb) {
        user.getIdToken(true).addOnCompleteListener(new OnCompleteListener<GetTokenResult>() {
            @Override
            public void onComplete(Task<GetTokenResult> task) {
                if (task.isSuccessful() && task.getResult() != null && task.getResult().getToken() != null && !task.getResult().getToken().isEmpty()) {
                    cb.onToken(task.getResult().getToken(), null);
                    return;
                }
                final String firstErr = task.getException() != null ? task.getException().getMessage() : "Token refresh failed";
                user.getIdToken(false).addOnCompleteListener(new OnCompleteListener<GetTokenResult>() {
                    @Override
                    public void onComplete(Task<GetTokenResult> fallbackTask) {
                        if (fallbackTask.isSuccessful() && fallbackTask.getResult() != null && fallbackTask.getResult().getToken() != null && !fallbackTask.getResult().getToken().isEmpty()) {
                            cb.onToken(fallbackTask.getResult().getToken(), null);
                        } else {
                            String err = fallbackTask.getException() != null ? fallbackTask.getException().getMessage() : firstErr;
                            cb.onToken(null, err != null ? err : "Auth token unavailable");
                        }
                    }
                });
            }
        });
    }

    private List<JSONObject> fetchFirestoreDocsViaRunQuery(final String idToken, final String collection, final String[] selectFields, final String filterUid) {
        if (idToken == null || idToken.trim().isEmpty()) return null;
        final String projectId = resolveProjectId();
        final String dbId = BuildConfig.FIRESTORE_DATABASE_ID;
        HttpURLConnection conn = null;
        try {
            String urlStr = "https://firestore.googleapis.com/v1/projects/"
                + URLEncoder.encode(projectId, "UTF-8")
                + "/databases/" + URLEncoder.encode(dbId, "UTF-8")
                + "/documents:runQuery";

            JSONObject sq = new JSONObject();
            JSONArray fromArr = new JSONArray();
            JSONObject fromObj = new JSONObject();
            fromObj.put("collectionId", collection);
            fromArr.put(fromObj);
            sq.put("from", fromArr);
            sq.put("limit", (filterUid != null && !filterUid.isEmpty()) ? 1 : 200);

            if (filterUid != null && !filterUid.isEmpty()) {
                JSONObject fieldFilter = new JSONObject();
                JSONObject fieldRef = new JSONObject();
                fieldRef.put("fieldPath", "uid");
                fieldFilter.put("field", fieldRef);
                fieldFilter.put("op", "EQUAL");
                JSONObject valObj = new JSONObject();
                valObj.put("stringValue", filterUid);
                fieldFilter.put("value", valObj);
                JSONObject whereObj = new JSONObject();
                whereObj.put("fieldFilter", fieldFilter);
                sq.put("where", whereObj);
            }

            if (selectFields != null && selectFields.length > 0) {
                JSONArray selArr = new JSONArray();
                for (String fp : selectFields) {
                    JSONObject fRef = new JSONObject();
                    fRef.put("fieldPath", fp);
                    selArr.put(fRef);
                }
                JSONObject selObj = new JSONObject();
                selObj.put("fields", selArr);
                sq.put("select", selObj);
            }

            JSONObject reqBody = new JSONObject();
            reqBody.put("structuredQuery", sq);
            byte[] payloadBytes = reqBody.toString().getBytes(StandardCharsets.UTF_8);

            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(18000);
            conn.setUseCaches(false);
            conn.setRequestProperty("Authorization", "Bearer " + idToken);
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("Cache-Control", "no-cache");

            OutputStream os = conn.getOutputStream();
            os.write(payloadBytes);
            os.flush();
            os.close();

            int code = conn.getResponseCode();
            InputStream stream = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
            StringBuilder sb = new StringBuilder();
            if (stream != null) {
                BufferedReader br = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8));
                String line;
                while ((line = br.readLine()) != null) {
                    sb.append(line);
                }
                br.close();
            }
            String body = sb.toString();
            if (code < 200 || code >= 300) {
                String shortErr = body.length() > 180 ? body.substring(0, 180) : body;
                mLastCloudError = "runQuery " + collection + " HTTP " + code + " " + shortErr;
                Log.w(TAG, mLastCloudError);
                return null;
            }

            List<JSONObject> docs = new ArrayList<>();
            if (body.trim().startsWith("[")) {
                JSONArray arr = new JSONArray(body);
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject item = arr.optJSONObject(i);
                    if (item != null && item.has("document")) {
                        JSONObject d = item.optJSONObject("document");
                        if (d != null) docs.add(d);
                    }
                }
            }
            return docs;
        } catch (Exception e) {
            mLastCloudError = "runQuery " + collection + ": " + (e.getMessage() != null ? e.getMessage() : e.toString());
            Log.w(TAG, mLastCloudError);
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private List<JSONObject> fetchFirestoreDocsViaRest(final String idToken, final String collection, final String extraQuery, final String singleDocId) {
        List<JSONObject> docs = new ArrayList<>();
        if (idToken == null || idToken.trim().isEmpty()) return null;
        final String projectId = resolveProjectId();
        final String dbId = BuildConfig.FIRESTORE_DATABASE_ID;
        try {
            if (singleDocId != null && !singleDocId.trim().isEmpty()) {
                String urlStr = "https://firestore.googleapis.com/v1/projects/"
                    + URLEncoder.encode(projectId, "UTF-8")
                    + "/databases/" + URLEncoder.encode(dbId, "UTF-8")
                    + "/documents/" + URLEncoder.encode(collection, "UTF-8")
                    + "/" + URLEncoder.encode(singleDocId.trim(), "UTF-8");
                if (extraQuery != null && !extraQuery.isEmpty()) {
                    urlStr += "?" + extraQuery;
                }
                JSONObject docObj = executeRestGetJson(urlStr, idToken);
                if (docObj == null) return null;
                if (docObj.has("fields") || docObj.has("name")) {
                    docs.add(docObj);
                }
                return docs;
            }

            String pageToken = null;
            int pages = 0;
            while (pages < 5) {
                StringBuilder urlBuilder = new StringBuilder();
                urlBuilder.append("https://firestore.googleapis.com/v1/projects/")
                    .append(URLEncoder.encode(projectId, "UTF-8"))
                    .append("/databases/").append(URLEncoder.encode(dbId, "UTF-8"))
                    .append("/documents/").append(URLEncoder.encode(collection, "UTF-8"))
                    .append("?pageSize=200");
                if (extraQuery != null && !extraQuery.isEmpty()) {
                    urlBuilder.append("&").append(extraQuery);
                }
                if (pageToken != null && !pageToken.isEmpty()) {
                    urlBuilder.append("&pageToken=").append(URLEncoder.encode(pageToken, "UTF-8"));
                }

                JSONObject respObj = executeRestGetJson(urlBuilder.toString(), idToken);
                if (respObj == null) {
                    return pages > 0 ? docs : null;
                }
                JSONArray docArr = respObj.optJSONArray("documents");
                if (docArr != null) {
                    for (int i = 0; i < docArr.length(); i++) {
                        JSONObject d = docArr.optJSONObject(i);
                        if (d != null) docs.add(d);
                    }
                }
                pageToken = respObj.optString("nextPageToken", "");
                pages++;
                if (pageToken == null || pageToken.isEmpty()) break;
            }
            return docs;
        } catch (Exception e) {
            mLastCloudError = "REST " + collection + ": " + (e.getMessage() != null ? e.getMessage() : e.toString());
            Log.w(TAG, mLastCloudError);
            return null;
        }
    }

    /**
     * Unified atomic member roster loader for Admin & Students:
     * Fetches a single fresh Firebase ID token once, then queries registered_students,
     * leaderboard, and (for Admin) users via:
     *   1) Firestore REST runQuery (exact wire query as Web SDK)
     *   2) Firestore REST documents.list GET
     *   3) Native Android Firestore SDK Source.SERVER
     *   4) Native Android Firestore SDK Source.DEFAULT (cache)
     * Merges all unique members cleanly so partial failures never hide registered users.
     */
    public void loadAdminRoster(final DataCallback callback) {
        if (callback == null) return;
        if (!isFirebaseReady() || mAuth.getCurrentUser() == null) {
            mLastCloudError = "Firebase Auth session missing";
            callback.onResult("[]");
            return;
        }
        final FirebaseUser user = mAuth.getCurrentUser();
        final String email = user.getEmail() != null ? user.getEmail().trim() : "";
        final String uid = user.getUid();
        final boolean isAdmin = BuildConfig.BOOTSTRAP_ADMIN_EMAIL.equalsIgnoreCase(email);

        fetchFreshIdToken(user, new TokenCallback() {
            @Override
            public void onToken(final String idToken, final String tokenErr) {
                new Thread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                        Map<String, JSONObject> merged = new LinkedHashMap<>();
                        boolean anySuccess = false;
                        if (tokenErr != null && idToken == null) {
                            mLastCloudError = tokenErr;
                        }

                        // 1. registered_students (primary source of all signed-in members)
                        List<JSONObject> regDocs = null;
                        if (idToken != null) {
                            regDocs = fetchFirestoreDocsViaRunQuery(idToken, "registered_students", null, isAdmin ? null : uid);
                            if (regDocs == null) {
                                regDocs = fetchFirestoreDocsViaRest(idToken, "registered_students", "", isAdmin ? null : uid);
                            }
                        }
                        if (regDocs != null) {
                            anySuccess = true;
                            for (JSONObject d : regDocs) {
                                mergeRestRegisteredStudent(merged, d);
                            }
                        } else {
                            QuerySnapshot snap = fetchSdkCollectionBlocking(
                                isAdmin ? mDb.collection("registered_students").limit(200)
                                        : mDb.collection("registered_students").whereEqualTo("uid", uid).limit(1),
                                "registered_students"
                            );
                            if (snap != null) {
                                anySuccess = true;
                                for (QueryDocumentSnapshot d : snap) {
                                    mergeSdkRegisteredStudent(merged, d);
                                }
                            }
                        }

                        // 2. leaderboard (scores & streaks)
                        List<JSONObject> lbDocs = null;
                        if (idToken != null) {
                            lbDocs = fetchFirestoreDocsViaRunQuery(idToken, "leaderboard", null, isAdmin ? null : uid);
                            if (lbDocs == null) {
                                lbDocs = fetchFirestoreDocsViaRest(idToken, "leaderboard", "", isAdmin ? null : uid);
                            }
                        }
                        if (lbDocs != null) {
                            anySuccess = true;
                            for (JSONObject d : lbDocs) {
                                mergeRestLeaderboard(merged, d);
                            }
                        } else {
                            QuerySnapshot snap = fetchSdkCollectionBlocking(
                                isAdmin ? mDb.collection("leaderboard").limit(200)
                                        : mDb.collection("leaderboard").whereEqualTo("uid", uid).limit(1),
                                "leaderboard"
                            );
                            if (snap != null) {
                                anySuccess = true;
                                for (QueryDocumentSnapshot d : snap) {
                                    mergeSdkLeaderboard(merged, d);
                                }
                            }
                        }

                        // 3. users (admin full fallback with lightweight field projection)
                        if (isAdmin) {
                            String[] userFields = new String[]{"uid", "displayName", "email", "phone", "role", "stats", "streak"};
                            String maskQuery = "mask.fieldPaths=uid&mask.fieldPaths=displayName&mask.fieldPaths=email&mask.fieldPaths=phone&mask.fieldPaths=role&mask.fieldPaths=stats&mask.fieldPaths=streak";
                            List<JSONObject> userDocs = null;
                            if (idToken != null) {
                                userDocs = fetchFirestoreDocsViaRunQuery(idToken, "users", userFields, null);
                                if (userDocs == null) {
                                    userDocs = fetchFirestoreDocsViaRest(idToken, "users", maskQuery, null);
                                }
                            }
                            if (userDocs != null) {
                                anySuccess = true;
                                for (JSONObject d : userDocs) {
                                    mergeRestUser(merged, d);
                                }
                            } else if (merged.size() <= 1) {
                                QuerySnapshot snap = fetchSdkCollectionBlocking(
                                    mDb.collection("users").limit(200),
                                    "users"
                                );
                                if (snap != null) {
                                    anySuccess = true;
                                    for (QueryDocumentSnapshot d : snap) {
                                        mergeSdkUser(merged, d);
                                    }
                                }
                            }
                        }

                        if (anySuccess) {
                            mLastCloudError = "";
                        }

                        JSONArray out = new JSONArray();
                        for (JSONObject row : merged.values()) {
                            out.put(row);
                        }
                        callback.onResult(out.toString());
                        } catch (Throwable t) {
                            mLastCloudError = t != null && t.getMessage() != null ? t.getMessage() : "Roster load error";
                            Log.w(TAG, "loadAdminRoster safe catch: " + mLastCloudError);
                            try { callback.onResult("[]"); } catch (Throwable ignored) {}
                        }
                    }
                }).start();
            }
        });
    }

    private QuerySnapshot fetchSdkCollectionBlocking(com.google.firebase.firestore.Query q, String label) {
        try {
            return Tasks.await(q.get(Source.SERVER), 12, TimeUnit.SECONDS);
        } catch (Exception serverEx) {
            mLastCloudError = "SDK " + label + ": " + (serverEx.getMessage() != null ? serverEx.getMessage() : serverEx.toString());
            Log.w(TAG, mLastCloudError);
            try {
                return Tasks.await(q.get(), 6, TimeUnit.SECONDS);
            } catch (Exception ignored) {
                return null;
            }
        }
    }

    private void upsertMergedRosterRow(Map<String, JSONObject> map, String uid, String name, String email, String phone, String role, String appVersion, long attempted, long correct) {
        try {
            String cleanUid = uid != null ? uid.trim() : "";
            String cleanEmail = email != null ? email.trim().toLowerCase(Locale.US) : "";
            String cleanName = (name != null && !name.trim().isEmpty()) ? name.trim() : "विद्यार्थी";
            String cleanPhone = phone != null ? phone.trim() : "";
            String cleanRole = "admin".equalsIgnoreCase(role) ? "admin" : "student";
            String cleanVer = appVersion != null ? appVersion.trim() : "";
            long safeAttempted = Math.max(0L, attempted);
            long safeCorrect = Math.max(0L, Math.min(safeAttempted, correct));
            long safeAcc = safeAttempted > 0 ? Math.round((safeCorrect * 100.0) / (double) safeAttempted) : 0L;
            String key = !cleanUid.isEmpty() ? cleanUid : (!cleanEmail.isEmpty() ? ("email:" + cleanEmail) : ("name:" + cleanName.toLowerCase(Locale.US)));

            JSONObject prev = map.get(key);
            if (prev == null) {
                JSONObject row = new JSONObject();
                row.put("uid", cleanUid);
                row.put("displayName", cleanName);
                row.put("email", cleanEmail);
                row.put("phone", cleanPhone);
                row.put("role", cleanRole);
                row.put("appVersion", cleanVer);
                row.put("attempted", safeAttempted);
                row.put("correct", safeCorrect);
                row.put("accuracy", safeAcc);
                map.put(key, row);
            } else {
                long bestAtt = Math.max(prev.optLong("attempted", 0L), safeAttempted);
                long bestCor = Math.min(bestAtt, Math.max(prev.optLong("correct", 0L), safeCorrect));
                long bestAcc = bestAtt > 0 ? Math.round((bestCor * 100.0) / (double) bestAtt) : 0L;
                if (prev.optString("uid", "").isEmpty() && !cleanUid.isEmpty()) prev.put("uid", cleanUid);
                if (("विद्यार्थी".equals(prev.optString("displayName", "")) || prev.optString("displayName", "").isEmpty()) && !"विद्यार्थी".equals(cleanName)) {
                    prev.put("displayName", cleanName);
                }
                if (prev.optString("email", "").isEmpty() && !cleanEmail.isEmpty()) prev.put("email", cleanEmail);
                if (prev.optString("phone", "").isEmpty() && !cleanPhone.isEmpty()) prev.put("phone", cleanPhone);
                if ("admin".equals(cleanRole)) prev.put("role", "admin");
                if (prev.optString("appVersion", "").isEmpty() && !cleanVer.isEmpty()) prev.put("appVersion", cleanVer);
                prev.put("attempted", bestAtt);
                prev.put("correct", bestCor);
                prev.put("accuracy", bestAcc);
            }
        } catch (Exception ignored) {}
    }

    private void mergeRestRegisteredStudent(Map<String, JSONObject> map, JSONObject doc) {
        JSONObject f = doc != null ? doc.optJSONObject("fields") : null;
        if (f == null) return;
        String docId = extractRestDocId(doc);
        upsertMergedRosterRow(
            map,
            restString(f, "uid", docId),
            restString(f, "displayName", "विद्यार्थी"),
            restString(f, "email", ""),
            restString(f, "phone", ""),
            restString(f, "role", "student"),
            restString(f, "appVersion", ""),
            restLong(f, "attempted"),
            restLong(f, "correct")
        );
    }

    private void mergeSdkRegisteredStudent(Map<String, JSONObject> map, QueryDocumentSnapshot doc) {
        Map<String, Object> d = doc.getData();
        upsertMergedRosterRow(
            map,
            d.get("uid") != null ? String.valueOf(d.get("uid")) : doc.getId(),
            d.get("displayName") != null ? String.valueOf(d.get("displayName")) : "विद्यार्थी",
            d.get("email") != null ? String.valueOf(d.get("email")) : "",
            d.get("phone") != null ? String.valueOf(d.get("phone")) : "",
            d.get("role") != null ? String.valueOf(d.get("role")) : "student",
            d.get("appVersion") != null ? String.valueOf(d.get("appVersion")) : "",
            toLong(d.get("attempted")),
            toLong(d.get("correct"))
        );
    }

    private void mergeRestLeaderboard(Map<String, JSONObject> map, JSONObject doc) {
        JSONObject f = doc != null ? doc.optJSONObject("fields") : null;
        if (f == null) return;
        String docId = extractRestDocId(doc);
        upsertMergedRosterRow(
            map,
            restString(f, "uid", docId),
            restString(f, "displayName", "विद्यार्थी"),
            "",
            "",
            "student",
            "",
            restLong(f, "attempted"),
            restLong(f, "correct")
        );
    }

    private void mergeSdkLeaderboard(Map<String, JSONObject> map, QueryDocumentSnapshot doc) {
        Map<String, Object> d = doc.getData();
        upsertMergedRosterRow(
            map,
            d.get("uid") != null ? String.valueOf(d.get("uid")) : doc.getId(),
            d.get("displayName") != null ? String.valueOf(d.get("displayName")) : "विद्यार्थी",
            "",
            "",
            "student",
            "",
            toLong(d.get("attempted")),
            toLong(d.get("correct"))
        );
    }

    private void mergeRestUser(Map<String, JSONObject> map, JSONObject doc) {
        JSONObject f = doc != null ? doc.optJSONObject("fields") : null;
        if (f == null) return;
        String docId = extractRestDocId(doc);
        JSONObject statsFields = restMapFields(f, "stats");
        upsertMergedRosterRow(
            map,
            restString(f, "uid", docId),
            restString(f, "displayName", "विद्यार्थी"),
            restString(f, "email", ""),
            restString(f, "phone", ""),
            restString(f, "role", "student"),
            "",
            restLong(statsFields, "attempted"),
            restLong(statsFields, "correct")
        );
    }

    private void mergeSdkUser(Map<String, JSONObject> map, QueryDocumentSnapshot doc) {
        Map<String, Object> d = doc.getData();
        long att = 0L;
        long cor = 0L;
        if (d.get("stats") instanceof Map) {
            @SuppressWarnings("unchecked")
            Map<String, Object> st = (Map<String, Object>) d.get("stats");
            att = toLong(st.get("attempted"));
            cor = toLong(st.get("correct"));
        }
        upsertMergedRosterRow(
            map,
            d.get("uid") != null ? String.valueOf(d.get("uid")) : doc.getId(),
            d.get("displayName") != null ? String.valueOf(d.get("displayName")) : "विद्यार्थी",
            d.get("email") != null ? String.valueOf(d.get("email")) : "",
            d.get("phone") != null ? String.valueOf(d.get("phone")) : "",
            d.get("role") != null ? String.valueOf(d.get("role")) : "student",
            "",
            att,
            cor
        );
    }

    private JSONObject executeRestGetJson(final String urlStr, final String idToken) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(18000);
            conn.setUseCaches(false);
            conn.setRequestProperty("Authorization", "Bearer " + idToken);
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("Cache-Control", "no-cache");

            int code = conn.getResponseCode();
            InputStream stream = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
            StringBuilder sb = new StringBuilder();
            if (stream != null) {
                BufferedReader br = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8));
                String line;
                while ((line = br.readLine()) != null) {
                    sb.append(line);
                }
                br.close();
            }
            String body = sb.toString();
            if (code == 404) {
                return new JSONObject();
            }
            if (code < 200 || code >= 300) {
                String shortErr = body.length() > 180 ? body.substring(0, 180) : body;
                mLastCloudError = "HTTP " + code + " " + shortErr;
                Log.w(TAG, "Firestore REST error " + mLastCloudError);
                return null;
            }
            if (body.trim().isEmpty()) {
                return new JSONObject();
            }
            return new JSONObject(body);
        } catch (Exception e) {
            mLastCloudError = "Network: " + (e.getMessage() != null ? e.getMessage() : e.toString());
            Log.w(TAG, "Firestore REST network error: " + mLastCloudError);
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String extractRestDocId(JSONObject docObj) {
        if (docObj == null) return "";
        String name = docObj.optString("name", "");
        int idx = name.lastIndexOf('/');
        return (idx >= 0 && idx + 1 < name.length()) ? name.substring(idx + 1) : "";
    }

    private static String restString(JSONObject fields, String key, String fallback) {
        if (fields == null) return fallback;
        JSONObject v = fields.optJSONObject(key);
        if (v == null) return fallback;
        if (v.has("stringValue")) {
            String s = v.optString("stringValue", "");
            return s != null && !s.isEmpty() ? s : fallback;
        }
        return fallback;
    }

    private static long restLong(JSONObject fields, String key) {
        if (fields == null) return 0L;
        JSONObject v = fields.optJSONObject(key);
        if (v == null) return 0L;
        if (v.has("integerValue")) {
            try {
                return Long.parseLong(String.valueOf(v.opt("integerValue")).trim());
            } catch (Exception ignored) {}
        }
        if (v.has("doubleValue")) {
            try {
                return Math.round(v.optDouble("doubleValue", 0.0));
            } catch (Exception ignored) {}
        }
        return 0L;
    }

    private static boolean restBool(JSONObject fields, String key, boolean fallback) {
        if (fields == null) return fallback;
        JSONObject v = fields.optJSONObject(key);
        if (v == null || !v.has("booleanValue")) return fallback;
        return v.optBoolean("booleanValue", fallback);
    }

    private static JSONObject restMapFields(JSONObject fields, String key) {
        if (fields == null) return null;
        JSONObject v = fields.optJSONObject(key);
        if (v == null) return null;
        JSONObject mapVal = v.optJSONObject("mapValue");
        return mapVal != null ? mapVal.optJSONObject("fields") : null;
    }

    public void loadLeaderboard(final DataCallback callback) {
        if (callback == null) return;
        if (!isFirebaseReady() || mAuth.getCurrentUser() == null) {
            mLastCloudError = "Firebase Auth session missing";
            callback.onResult("[]");
            return;
        }
        final FirebaseUser user = mAuth.getCurrentUser();
        final String email = user.getEmail() != null ? user.getEmail().trim() : "";
        final String uid = user.getUid();
        final boolean isAdmin = BuildConfig.BOOTSTRAP_ADMIN_EMAIL.equalsIgnoreCase(email);

        // 1. Primary path: Fresh Firebase ID token + Firestore HTTPS REST API v1
        //    (immune to Android gRPC/IPv6 mobile carrier stalls & stale offline cache)
        fetchFreshIdToken(user, new TokenCallback() {
            @Override
            public void onToken(final String idToken, final String tokenErr) {
                if (idToken != null) {
                    new Thread(new Runnable() {
                        @Override
                        public void run() {
                            List<JSONObject> docs = fetchFirestoreDocsViaRest(idToken, "leaderboard", "", isAdmin ? null : uid);
                            if (docs != null) {
                                mLastCloudError = "";
                                emitRestLeaderboardDocs(docs, callback);
                                return;
                            }
                            loadLeaderboardViaSdkFallback(uid, isAdmin, callback);
                        }
                    }).start();
                } else {
                    mLastCloudError = tokenErr != null ? tokenErr : "Auth token error";
                    loadLeaderboardViaSdkFallback(uid, isAdmin, callback);
                }
            }
        });
    }

    private void loadLeaderboardViaSdkFallback(final String uid, final boolean isAdmin, final DataCallback callback) {
        final com.google.firebase.firestore.Query lbQuery = isAdmin
            ? mDb.collection("leaderboard").limit(200)
            : mDb.collection("leaderboard").whereEqualTo("uid", uid).limit(1);

        lbQuery.get(Source.SERVER).addOnCompleteListener(new OnCompleteListener<QuerySnapshot>() {
            @Override
            public void onComplete(Task<QuerySnapshot> serverTask) {
                if (serverTask.isSuccessful() && serverTask.getResult() != null) {
                    mLastCloudError = "";
                    emitLeaderboardSnapshot(serverTask.getResult(), callback);
                    return;
                }
                if (serverTask.getException() != null) {
                    mLastCloudError = "SDK leaderboard: " + serverTask.getException().getMessage();
                    Log.w(TAG, mLastCloudError);
                }
                lbQuery.get().addOnCompleteListener(new OnCompleteListener<QuerySnapshot>() {
                    @Override
                    public void onComplete(Task<QuerySnapshot> cacheTask) {
                        if (cacheTask.isSuccessful() && cacheTask.getResult() != null) {
                            emitLeaderboardSnapshot(cacheTask.getResult(), callback);
                        } else {
                            callback.onResult("[]");
                        }
                    }
                });
            }
        });
    }

    private void emitRestLeaderboardDocs(List<JSONObject> docs, DataCallback callback) {
        try {
            List<JSONObject> rows = new ArrayList<>();
            for (JSONObject doc : docs) {
                JSONObject f = doc.optJSONObject("fields");
                if (f == null) continue;
                String docId = extractRestDocId(doc);
                JSONObject row = new JSONObject();
                row.put("uid", restString(f, "uid", docId));
                row.put("displayName", restString(f, "displayName", "विद्यार्थी"));
                row.put("attempted", restLong(f, "attempted"));
                row.put("correct", restLong(f, "correct"));
                row.put("accuracy", restLong(f, "accuracy"));
                row.put("streak", restLong(f, "streak"));
                row.put("isPublic", restBool(f, "isPublic", true));
                rows.add(row);
            }
            Collections.sort(rows, new Comparator<JSONObject>() {
                @Override
                public int compare(JSONObject a, JSONObject b) {
                    int cmp = Long.compare(b.optLong("correct", 0L), a.optLong("correct", 0L));
                    if (cmp != 0) return cmp;
                    cmp = Long.compare(b.optLong("accuracy", 0L), a.optLong("accuracy", 0L));
                    if (cmp != 0) return cmp;
                    return Long.compare(b.optLong("attempted", 0L), a.optLong("attempted", 0L));
                }
            });
            JSONArray arr = new JSONArray();
            for (JSONObject r : rows) arr.put(r);
            callback.onResult(arr.toString());
        } catch (Exception e) {
            Log.w(TAG, "emitRestLeaderboardDocs error: " + e.getMessage());
            callback.onResult("[]");
        }
    }

    private void emitLeaderboardSnapshot(QuerySnapshot snap, DataCallback callback) {
        try {
            List<JSONObject> rows = new ArrayList<>();
            for (QueryDocumentSnapshot doc : snap) {
                Map<String, Object> d = doc.getData();
                JSONObject row = new JSONObject();
                row.put("uid", d.get("uid") != null ? String.valueOf(d.get("uid")) : doc.getId());
                row.put("displayName", d.get("displayName") != null ? String.valueOf(d.get("displayName")) : "विद्यार्थी");
                row.put("attempted", toLong(d.get("attempted")));
                row.put("correct", toLong(d.get("correct")));
                row.put("accuracy", toLong(d.get("accuracy")));
                row.put("streak", toLong(d.get("streak")));
                row.put("isPublic", true);
                rows.add(row);
            }
            Collections.sort(rows, new Comparator<JSONObject>() {
                @Override
                public int compare(JSONObject a, JSONObject b) {
                    int cmp = Long.compare(b.optLong("correct", 0L), a.optLong("correct", 0L));
                    if (cmp != 0) return cmp;
                    cmp = Long.compare(b.optLong("accuracy", 0L), a.optLong("accuracy", 0L));
                    if (cmp != 0) return cmp;
                    return Long.compare(b.optLong("attempted", 0L), a.optLong("attempted", 0L));
                }
            });
            JSONArray arr = new JSONArray();
            for (JSONObject r : rows) {
                arr.put(r);
            }
            callback.onResult(arr.toString());
        } catch (Exception e) {
            Log.w(TAG, "loadLeaderboard error: " + e.getMessage());
            callback.onResult("[]");
        }
    }

    public void loadRegisteredStudents(final DataCallback callback) {
        if (callback == null) return;
        if (!isFirebaseReady() || mAuth.getCurrentUser() == null) {
            mLastCloudError = "Firebase Auth session missing";
            callback.onResult("[]");
            return;
        }
        final FirebaseUser user = mAuth.getCurrentUser();
        final String email = user.getEmail() != null ? user.getEmail().trim() : "";
        final String uid = user.getUid();
        final boolean isAdmin = BuildConfig.BOOTSTRAP_ADMIN_EMAIL.equalsIgnoreCase(email);

        fetchFreshIdToken(user, new TokenCallback() {
            @Override
            public void onToken(final String idToken, final String tokenErr) {
                if (idToken != null) {
                    new Thread(new Runnable() {
                        @Override
                        public void run() {
                            List<JSONObject> docs = fetchFirestoreDocsViaRest(idToken, "registered_students", "", isAdmin ? null : uid);
                            if (docs != null) {
                                mLastCloudError = "";
                                emitRestRegisteredStudentsDocs(docs, callback);
                                return;
                            }
                            loadRegisteredStudentsViaSdkFallback(uid, isAdmin, callback);
                        }
                    }).start();
                } else {
                    mLastCloudError = tokenErr != null ? tokenErr : "Auth token error";
                    loadRegisteredStudentsViaSdkFallback(uid, isAdmin, callback);
                }
            }
        });
    }

    private void loadRegisteredStudentsViaSdkFallback(final String uid, final boolean isAdmin, final DataCallback callback) {
        final com.google.firebase.firestore.Query regQuery = isAdmin
            ? mDb.collection("registered_students").limit(200)
            : mDb.collection("registered_students").whereEqualTo("uid", uid).limit(1);

        regQuery.get(Source.SERVER).addOnCompleteListener(new OnCompleteListener<QuerySnapshot>() {
            @Override
            public void onComplete(Task<QuerySnapshot> serverTask) {
                if (serverTask.isSuccessful() && serverTask.getResult() != null) {
                    mLastCloudError = "";
                    emitRegisteredStudentsSnapshot(serverTask.getResult(), callback);
                    return;
                }
                if (serverTask.getException() != null) {
                    mLastCloudError = "SDK registered_students: " + serverTask.getException().getMessage();
                    Log.w(TAG, mLastCloudError);
                }
                regQuery.get().addOnCompleteListener(new OnCompleteListener<QuerySnapshot>() {
                    @Override
                    public void onComplete(Task<QuerySnapshot> cacheTask) {
                        if (cacheTask.isSuccessful() && cacheTask.getResult() != null) {
                            emitRegisteredStudentsSnapshot(cacheTask.getResult(), callback);
                        } else {
                            callback.onResult("[]");
                        }
                    }
                });
            }
        });
    }

    private void emitRestRegisteredStudentsDocs(List<JSONObject> docs, DataCallback callback) {
        try {
            JSONArray arr = new JSONArray();
            for (JSONObject doc : docs) {
                JSONObject f = doc.optJSONObject("fields");
                if (f == null) continue;
                String docId = extractRestDocId(doc);
                long attempted = restLong(f, "attempted");
                long correct = clampLong(restLong(f, "correct"), 0L, Math.max(attempted, 0L));
                long accuracy = attempted > 0 ? Math.round((correct * 100.0) / (double) attempted) : 0L;
                JSONObject row = new JSONObject();
                row.put("uid", restString(f, "uid", docId));
                row.put("displayName", restString(f, "displayName", "विद्यार्थी"));
                row.put("email", restString(f, "email", ""));
                row.put("phone", restString(f, "phone", ""));
                row.put("role", restString(f, "role", "student"));
                row.put("attempted", attempted);
                row.put("correct", correct);
                row.put("accuracy", accuracy);
                row.put("appVersion", restString(f, "appVersion", ""));
                arr.put(row);
            }
            callback.onResult(arr.toString());
        } catch (Exception e) {
            Log.w(TAG, "emitRestRegisteredStudentsDocs error: " + e.getMessage());
            callback.onResult("[]");
        }
    }

    private void emitRegisteredStudentsSnapshot(QuerySnapshot snap, DataCallback callback) {
        try {
            JSONArray arr = new JSONArray();
            for (QueryDocumentSnapshot doc : snap) {
                Map<String, Object> d = doc.getData();
                long attempted = toLong(d.get("attempted"));
                long correct = clampLong(toLong(d.get("correct")), 0L, Math.max(attempted, 0L));
                long accuracy = attempted > 0 ? Math.round((correct * 100.0) / (double) attempted) : 0L;
                JSONObject row = new JSONObject();
                row.put("uid", d.get("uid") != null ? String.valueOf(d.get("uid")) : doc.getId());
                row.put("displayName", d.get("displayName") != null ? String.valueOf(d.get("displayName")) : "विद्यार्थी");
                row.put("email", d.get("email") != null ? String.valueOf(d.get("email")) : "");
                row.put("phone", d.get("phone") != null ? String.valueOf(d.get("phone")) : "");
                row.put("role", d.get("role") != null ? String.valueOf(d.get("role")) : "student");
                row.put("attempted", attempted);
                row.put("correct", correct);
                row.put("accuracy", accuracy);
                row.put("appVersion", d.get("appVersion") != null ? String.valueOf(d.get("appVersion")) : "");
                arr.put(row);
            }
            callback.onResult(arr.toString());
        } catch (Exception e) {
            Log.w(TAG, "loadRegisteredStudents error: " + e.getMessage());
            callback.onResult("[]");
        }
    }

    public void loadAllUsersForAdmin(final DataCallback callback) {
        if (callback == null) return;
        if (!isFirebaseReady() || mAuth.getCurrentUser() == null) {
            mLastCloudError = "Firebase Auth session missing";
            callback.onResult("[]");
            return;
        }
        final FirebaseUser user = mAuth.getCurrentUser();
        final String email = user.getEmail() != null ? user.getEmail().trim() : "";
        if (!BuildConfig.BOOTSTRAP_ADMIN_EMAIL.equalsIgnoreCase(email)) {
            callback.onResult("[]");
            return;
        }

        // Field mask fetches only lightweight roster fields (skips massive practiceAnswers/bookmarks maps)
        final String maskQuery = "mask.fieldPaths=uid&mask.fieldPaths=displayName&mask.fieldPaths=email&mask.fieldPaths=phone&mask.fieldPaths=role&mask.fieldPaths=stats&mask.fieldPaths=streak";

        fetchFreshIdToken(user, new TokenCallback() {
            @Override
            public void onToken(final String idToken, final String tokenErr) {
                if (idToken != null) {
                    new Thread(new Runnable() {
                        @Override
                        public void run() {
                            List<JSONObject> docs = fetchFirestoreDocsViaRest(idToken, "users", maskQuery, null);
                            if (docs != null) {
                                mLastCloudError = "";
                                emitRestAllUsersDocs(docs, callback);
                                return;
                            }
                            loadAllUsersViaSdkFallback(callback);
                        }
                    }).start();
                } else {
                    mLastCloudError = tokenErr != null ? tokenErr : "Auth token error";
                    loadAllUsersViaSdkFallback(callback);
                }
            }
        });
    }

    private void loadAllUsersViaSdkFallback(final DataCallback callback) {
        final com.google.firebase.firestore.Query usersQuery = mDb.collection("users").limit(200);
        usersQuery.get(Source.SERVER).addOnCompleteListener(new OnCompleteListener<QuerySnapshot>() {
            @Override
            public void onComplete(Task<QuerySnapshot> serverTask) {
                if (serverTask.isSuccessful() && serverTask.getResult() != null) {
                    mLastCloudError = "";
                    emitAllUsersSnapshot(serverTask.getResult(), callback);
                    return;
                }
                if (serverTask.getException() != null) {
                    mLastCloudError = "SDK users: " + serverTask.getException().getMessage();
                    Log.w(TAG, mLastCloudError);
                }
                usersQuery.get().addOnCompleteListener(new OnCompleteListener<QuerySnapshot>() {
                    @Override
                    public void onComplete(Task<QuerySnapshot> cacheTask) {
                        if (cacheTask.isSuccessful() && cacheTask.getResult() != null) {
                            emitAllUsersSnapshot(cacheTask.getResult(), callback);
                        } else {
                            callback.onResult("[]");
                        }
                    }
                });
            }
        });
    }

    private void emitRestAllUsersDocs(List<JSONObject> docs, DataCallback callback) {
        try {
            JSONArray arr = new JSONArray();
            for (JSONObject doc : docs) {
                JSONObject f = doc.optJSONObject("fields");
                if (f == null) continue;
                String docId = extractRestDocId(doc);
                JSONObject statsFields = restMapFields(f, "stats");
                long attempted = restLong(statsFields, "attempted");
                long correct = clampLong(restLong(statsFields, "correct"), 0L, Math.max(attempted, 0L));
                long accuracy = attempted > 0 ? Math.round((correct * 100.0) / (double) attempted) : 0L;
                JSONObject row = new JSONObject();
                row.put("uid", restString(f, "uid", docId));
                row.put("displayName", restString(f, "displayName", "विद्यार्थी"));
                row.put("email", restString(f, "email", ""));
                row.put("phone", restString(f, "phone", ""));
                row.put("role", restString(f, "role", "student"));
                row.put("attempted", attempted);
                row.put("correct", correct);
                row.put("accuracy", accuracy);
                arr.put(row);
            }
            callback.onResult(arr.toString());
        } catch (Exception e) {
            Log.w(TAG, "emitRestAllUsersDocs error: " + e.getMessage());
            callback.onResult("[]");
        }
    }

    private void emitAllUsersSnapshot(QuerySnapshot snap, DataCallback callback) {
        try {
            JSONArray arr = new JSONArray();
            for (QueryDocumentSnapshot doc : snap) {
                Map<String, Object> d = doc.getData();
                long attempted = 0L;
                long correct = 0L;
                if (d.get("stats") instanceof Map) {
                    @SuppressWarnings("unchecked")
                    Map<String, Object> st = (Map<String, Object>) d.get("stats");
                    attempted = toLong(st.get("attempted"));
                    correct = clampLong(toLong(st.get("correct")), 0L, Math.max(attempted, 0L));
                }
                long accuracy = attempted > 0 ? Math.round((correct * 100.0) / (double) attempted) : 0L;
                JSONObject row = new JSONObject();
                row.put("uid", d.get("uid") != null ? String.valueOf(d.get("uid")) : doc.getId());
                row.put("displayName", d.get("displayName") != null ? String.valueOf(d.get("displayName")) : "विद्यार्थी");
                row.put("email", d.get("email") != null ? String.valueOf(d.get("email")) : "");
                row.put("phone", d.get("phone") != null ? String.valueOf(d.get("phone")) : "");
                row.put("role", d.get("role") != null ? String.valueOf(d.get("role")) : "student");
                row.put("attempted", attempted);
                row.put("correct", correct);
                row.put("accuracy", accuracy);
                arr.put(row);
            }
            callback.onResult(arr.toString());
        } catch (Exception e) {
            Log.w(TAG, "loadAllUsersForAdmin error: " + e.getMessage());
            callback.onResult("[]");
        }
    }

    // =========================================================================
    // SANITIZATION & JSON CONVERSION HELPERS (strictly matching firestore.rules)
    // =========================================================================

    private static long clampLong(long value, long min, long max) {
        if (value < min) return min;
        if (value > max) return max;
        return value;
    }

    private static long toLong(Object obj) {
        if (obj instanceof Number) return ((Number) obj).longValue();
        try {
            return obj != null ? Long.parseLong(String.valueOf(obj)) : 0L;
        } catch (Exception e) {
            return 0L;
        }
    }

    private static String sanitizeString(String value, int maxLen, String fallback) {
        String s = value != null ? value.trim() : "";
        if (s.isEmpty()) s = fallback != null ? fallback.trim() : "विद्यार्थी";
        if (s.length() > maxLen) s = s.substring(0, maxLen).trim();
        return s.isEmpty() ? "विद्यार्थी" : s;
    }

    private static String sanitizePhone(String raw) {
        if (raw == null) return "";
        String digits = raw.replaceAll("[^0-9]", "");
        if (digits.length() < 10 || digits.length() > 15) return "";
        return digits;
    }

    private static List<Map<String, Object>> sanitizeSubjectBreakdown(JSONArray arr) {
        List<Map<String, Object>> list = new ArrayList<>();
        if (arr == null) return list;
        int limit = Math.min(arr.length(), 20);
        for (int i = 0; i < limit; i++) {
            JSONObject item = arr.optJSONObject(i);
            if (item == null) continue;
            long att = clampLong(item.optLong("attempted", 0L), 0L, 1000000L);
            long cor = clampLong(item.optLong("correct", 0L), 0L, att);
            long acc = att > 0 ? clampLong(Math.round((cor * 100.0) / (double) att), 0L, 100L) : 0L;
            Map<String, Object> m = new HashMap<>();
            m.put("key", sanitizeString(item.optString("key", "subject_" + i), 64, "subject_" + i));
            m.put("name", sanitizeString(item.optString("name", "विषय"), 80, "विषय"));
            m.put("icon", sanitizeString(item.optString("icon", "📘"), 16, "📘"));
            m.put("attempted", att);
            m.put("correct", cor);
            m.put("accuracy", acc);
            list.add(m);
        }
        return list;
    }

    private static Map<String, Object> sanitizeBoundedIntMap(JSONObject obj, int maxEntries) {
        Map<String, Object> map = new HashMap<>();
        if (obj == null) return map;
        Iterator<String> keys = obj.keys();
        int count = 0;
        while (keys.hasNext() && count < maxEntries) {
            String key = keys.next();
            if (key == null || key.isEmpty() || key.length() > 128) continue;
            Object val = obj.opt(key);
            if (val == null || val == JSONObject.NULL) continue;
            long parsed = -1L;
            if (val instanceof Number) {
                parsed = ((Number) val).longValue();
            } else {
                try {
                    parsed = Long.parseLong(String.valueOf(val).trim());
                } catch (Exception ignored) {
                    continue;
                }
            }
            if (parsed >= 0L && parsed <= 20L) {
                map.put(key, parsed);
                count++;
            }
        }
        return map;
    }

    private static Map<String, Object> sanitizeMasteryMap(JSONObject obj, int maxEntries) {
        Map<String, Object> map = new HashMap<>();
        if (obj == null) return map;
        Iterator<String> keys = obj.keys();
        int count = 0;
        while (keys.hasNext() && count < maxEntries) {
            String key = keys.next();
            if (key == null || key.isEmpty() || key.length() > 128) continue;
            JSONObject entry = obj.optJSONObject(key);
            if (entry == null) continue;
            long totalVal = entry.has("totalAttempted")
                ? entry.optLong("totalAttempted", 0L)
                : entry.optLong("total", 0L);
            Map<String, Object> m = new HashMap<>();
            m.put("total", clampLong(totalVal, 0L, 1000000L));
            m.put("totalAttempted", clampLong(totalVal, 0L, 1000000L));
            m.put("correct", clampLong(entry.optLong("correct", 0L), 0L, 1000000L));
            map.put(key, m);
            count++;
        }
        return map;
    }

    private static List<Map<String, Object>> sanitizeBoundedListOfMaps(JSONArray arr, int maxItems) {
        List<Map<String, Object>> list = new ArrayList<>();
        if (arr == null) return list;
        int limit = Math.min(arr.length(), maxItems);
        for (int i = 0; i < limit; i++) {
            JSONObject obj = arr.optJSONObject(i);
            if (obj == null) continue;
            Object converted = fromJsonValue(obj);
            if (converted instanceof Map) {
                @SuppressWarnings("unchecked")
                Map<String, Object> m = (Map<String, Object>) converted;
                list.add(m);
            }
        }
        return list;
    }

    private static Map<String, Object> sanitizeBoundedObjectMap(JSONObject obj, int maxEntries) {
        Map<String, Object> map = new HashMap<>();
        if (obj == null) return map;
        Iterator<String> keys = obj.keys();
        int count = 0;
        while (keys.hasNext() && count < maxEntries) {
            String key = keys.next();
            if (key == null || key.isEmpty()) continue;
            Object val = obj.opt(key);
            if (val == null || val == JSONObject.NULL) continue;
            map.put(key, fromJsonValue(val));
            count++;
        }
        return map;
    }

    private static Object fromJsonValue(Object value) {
        if (value == null || value == JSONObject.NULL) return null;
        if (value instanceof JSONObject) {
            JSONObject jsonObj = (JSONObject) value;
            Map<String, Object> map = new HashMap<>();
            Iterator<String> keys = jsonObj.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                Object v = jsonObj.opt(k);
                if (v != null && v != JSONObject.NULL) {
                    map.put(k, fromJsonValue(v));
                }
            }
            return map;
        }
        if (value instanceof JSONArray) {
            JSONArray jsonArr = (JSONArray) value;
            List<Object> list = new ArrayList<>();
            for (int i = 0; i < jsonArr.length(); i++) {
                Object v = jsonArr.opt(i);
                if (v != null && v != JSONObject.NULL) {
                    list.add(fromJsonValue(v));
                }
            }
            return list;
        }
        if (value instanceof Integer) {
            return ((Integer) value).longValue();
        }
        if (value instanceof Long || value instanceof Boolean || value instanceof String) {
            return value;
        }
        if (value instanceof Double) {
            double d = (Double) value;
            if (Double.isNaN(d) || Double.isInfinite(d)) return 0L;
            if (d == Math.rint(d) && d >= Long.MIN_VALUE && d <= Long.MAX_VALUE) {
                return (long) d;
            }
            return d;
        }
        return String.valueOf(value);
    }

    @SuppressWarnings("unchecked")
    private static Object toJsonValue(Object value) throws JSONException {
        if (value == null) return JSONObject.NULL;
        if (value instanceof Timestamp) {
            return ((Timestamp) value).toDate().getTime();
        }
        if (value instanceof Map) {
            JSONObject obj = new JSONObject();
            Map<String, Object> map = (Map<String, Object>) value;
            for (Map.Entry<String, Object> entry : map.entrySet()) {
                if (entry.getKey() != null) {
                    obj.put(entry.getKey(), toJsonValue(entry.getValue()));
                }
            }
            return obj;
        }
        if (value instanceof List) {
            JSONArray arr = new JSONArray();
            List<Object> list = (List<Object>) value;
            for (Object item : list) {
                arr.put(toJsonValue(item));
            }
            return arr;
        }
        if (value instanceof Boolean || value instanceof Number || value instanceof String) {
            return value;
        }
        return String.valueOf(value);
    }

    // =========================================================================
    // NON-DESTRUCTIVE UNION MERGE & SIZE GUARD HELPERS
    // =========================================================================

    private static Set<String> parseStringSet(JSONArray arr) {
        Set<String> set = new HashSet<>();
        if (arr == null) return set;
        for (int i = 0; i < arr.length(); i++) {
            String s = arr.optString(i, "");
            if (s != null && !s.trim().isEmpty()) {
                set.add(s.trim());
            }
        }
        return set;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> mergeBoundedIntMaps(Object existingObj, Map<String, Object> incoming, int maxEntries) {
        Map<String, Object> merged = new HashMap<>();
        if (existingObj instanceof Map) {
            Map<String, Object> ex = (Map<String, Object>) existingObj;
            for (Map.Entry<String, Object> entry : ex.entrySet()) {
                if (merged.size() >= maxEntries) break;
                String k = entry.getKey();
                if (k == null || k.isEmpty() || k.length() > 128) continue;
                long v = toLong(entry.getValue());
                if (v >= 0L && v <= 20L) {
                    merged.put(k, v);
                }
            }
        }
        if (incoming != null) {
            for (Map.Entry<String, Object> entry : incoming.entrySet()) {
                if (!merged.containsKey(entry.getKey()) && merged.size() >= maxEntries) break;
                merged.put(entry.getKey(), entry.getValue());
            }
        }
        return merged;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> mergeMasteryMaps(Object existingObj, Map<String, Object> incoming, int maxEntries) {
        Map<String, Object> merged = new HashMap<>();
        if (existingObj instanceof Map) {
            Map<String, Object> ex = (Map<String, Object>) existingObj;
            for (Map.Entry<String, Object> entry : ex.entrySet()) {
                if (merged.size() >= maxEntries) break;
                String k = entry.getKey();
                if (k == null || k.isEmpty() || k.length() > 128) continue;
                if (!(entry.getValue() instanceof Map)) continue;
                Map<String, Object> m = (Map<String, Object>) entry.getValue();
                long totalVal = clampLong(Math.max(toLong(m.get("totalAttempted")), toLong(m.get("total"))), 0L, 1000000L);
                long corVal = clampLong(toLong(m.get("correct")), 0L, 1000000L);
                Map<String, Object> copy = new HashMap<>();
                copy.put("total", totalVal);
                copy.put("totalAttempted", totalVal);
                copy.put("correct", corVal);
                merged.put(k, copy);
            }
        }
        if (incoming != null) {
            for (Map.Entry<String, Object> entry : incoming.entrySet()) {
                String k = entry.getKey();
                if (!merged.containsKey(k) && merged.size() >= maxEntries) break;
                if (!(entry.getValue() instanceof Map)) continue;
                Map<String, Object> inc = (Map<String, Object>) entry.getValue();
                long incTotal = clampLong(Math.max(toLong(inc.get("totalAttempted")), toLong(inc.get("total"))), 0L, 1000000L);
                long incCor = clampLong(toLong(inc.get("correct")), 0L, 1000000L);
                if (merged.containsKey(k) && merged.get(k) instanceof Map) {
                    Map<String, Object> prev = (Map<String, Object>) merged.get(k);
                    incTotal = Math.max(incTotal, toLong(prev.get("totalAttempted")));
                    incCor = Math.max(incCor, toLong(prev.get("correct")));
                }
                Map<String, Object> out = new HashMap<>();
                out.put("total", incTotal);
                out.put("totalAttempted", incTotal);
                out.put("correct", incCor);
                merged.put(k, out);
            }
        }
        return merged;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> mergeBoundedObjectMaps(
        Object existingObj,
        Map<String, Object> incoming,
        Set<String> removedIds,
        int maxEntries
    ) {
        Map<String, Object> merged = new HashMap<>();
        if (existingObj instanceof Map) {
            Map<String, Object> ex = (Map<String, Object>) existingObj;
            for (Map.Entry<String, Object> entry : ex.entrySet()) {
                if (merged.size() >= maxEntries) break;
                String k = entry.getKey();
                if (k == null || k.isEmpty()) continue;
                if (removedIds != null && removedIds.contains(k)) continue;
                if (entry.getValue() != null) {
                    merged.put(k, entry.getValue());
                }
            }
        }
        if (incoming != null) {
            for (Map.Entry<String, Object> entry : incoming.entrySet()) {
                String k = entry.getKey();
                if (k == null || k.isEmpty()) continue;
                if (!merged.containsKey(k) && merged.size() >= maxEntries) break;
                if (entry.getValue() != null) {
                    merged.put(k, entry.getValue());
                }
            }
        }
        return merged;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> mergeRapidFireLists(
        Object existingObj,
        List<Map<String, Object>> incoming,
        int maxItems
    ) {
        Map<String, Map<String, Object>> byKey = new LinkedHashMap<>();
        if (existingObj instanceof List) {
            List<Object> exList = (List<Object>) existingObj;
            for (Object o : exList) {
                if (!(o instanceof Map)) continue;
                Map<String, Object> item = (Map<String, Object>) o;
                String id = rapidFireItemKey(item);
                if (!byKey.containsKey(id) || hasQuestionDetails(item)) {
                    byKey.put(id, item);
                }
            }
        }
        if (incoming != null) {
            for (Map<String, Object> item : incoming) {
                String id = rapidFireItemKey(item);
                Map<String, Object> prev = byKey.get(id);
                if (prev == null || hasQuestionDetails(item) || !hasQuestionDetails(prev)) {
                    byKey.put(id, item);
                }
            }
        }
        List<Map<String, Object>> merged = new ArrayList<>(byKey.values());
        Collections.sort(merged, new Comparator<Map<String, Object>>() {
            @Override
            public int compare(Map<String, Object> a, Map<String, Object> b) {
                return Long.compare(extractRapidFireTimestampMs(b), extractRapidFireTimestampMs(a));
            }
        });
        if (merged.size() > maxItems) {
            return new ArrayList<>(merged.subList(0, maxItems));
        }
        return merged;
    }

    private static boolean hasQuestionDetails(Map<String, Object> item) {
        if (item == null) return false;
        Object d = item.get("questionDetails");
        return (d instanceof List) && !((List<?>) d).isEmpty();
    }

    private static long extractRapidFireTimestampMs(Map<String, Object> item) {
        if (item == null) return 0L;
        Object idObj = item.get("id");
        if (idObj != null) {
            String id = String.valueOf(idObj);
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("(\\d{12,15})").matcher(id);
            if (m.find()) {
                try {
                    return Long.parseLong(m.group(1));
                } catch (Exception ignored) {}
            }
        }
        Object dateObj = item.get("date");
        if (dateObj != null) {
            String dateStr = String.valueOf(dateObj).trim();
            java.util.regex.Matcher dm = java.util.regex.Pattern.compile("^(\\d{1,2})[/-](\\d{1,2})[/-](\\d{2,4})").matcher(dateStr);
            if (dm.find()) {
                try {
                    int day = Integer.parseInt(dm.group(1));
                    int month = Integer.parseInt(dm.group(2)) - 1;
                    int year = Integer.parseInt(dm.group(3));
                    if (year < 100) year += 2000;
                    int hour = 0;
                    int min = 0;
                    Object timeObj = item.get("time");
                    if (timeObj != null) {
                        String timeStr = String.valueOf(timeObj).trim().toLowerCase(Locale.US);
                        java.util.regex.Matcher tm = java.util.regex.Pattern.compile("^(\\d{1,2}):(\\d{2})(?::(\\d{2}))?\\s*(am|pm)?").matcher(timeStr);
                        if (tm.find()) {
                            hour = Integer.parseInt(tm.group(1));
                            min = Integer.parseInt(tm.group(2));
                            String ap = tm.group(4);
                            if ("pm".equals(ap) && hour < 12) hour += 12;
                            if ("am".equals(ap) && hour == 12) hour = 0;
                        }
                    }
                    java.util.Calendar cal = java.util.Calendar.getInstance();
                    cal.set(year, month, day, hour, min, 0);
                    cal.set(java.util.Calendar.MILLISECOND, 0);
                    return cal.getTimeInMillis();
                } catch (Exception ignored) {}
            }
        }
        return 0L;
    }

    private static String rapidFireItemKey(Map<String, Object> item) {
        if (item == null) return "";
        Object id = item.get("id");
        if (id != null && !String.valueOf(id).isEmpty()) return String.valueOf(id);
        return String.valueOf(item.get("date")) + "_" + String.valueOf(item.get("time")) + "_" + String.valueOf(item.get("score"));
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> sanitizeExistingSubjectBreakdown(Object existingObj) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (!(existingObj instanceof List)) return out;
        List<Object> list = (List<Object>) existingObj;
        int limit = Math.min(list.size(), 20);
        for (int i = 0; i < limit; i++) {
            Object o = list.get(i);
            if (!(o instanceof Map)) continue;
            Map<String, Object> item = (Map<String, Object>) o;
            long att = clampLong(toLong(item.get("attempted")), 0L, 1000000L);
            long cor = clampLong(toLong(item.get("correct")), 0L, att);
            long acc = att > 0 ? clampLong(Math.round((cor * 100.0) / (double) att), 0L, 100L) : 0L;
            Map<String, Object> m = new HashMap<>();
            m.put("key", sanitizeString(item.get("key") != null ? String.valueOf(item.get("key")) : "", 64, "subject_" + i));
            m.put("name", sanitizeString(item.get("name") != null ? String.valueOf(item.get("name")) : "", 80, "विषय"));
            m.put("icon", sanitizeString(item.get("icon") != null ? String.valueOf(item.get("icon")) : "", 16, "📘"));
            m.put("attempted", att);
            m.put("correct", cor);
            m.put("accuracy", acc);
            out.add(m);
        }
        return out;
    }

    private static long estimatePayloadBytes(
        Map<String, Object> practiceAnswers,
        Map<String, Object> masteryStats,
        List<Map<String, Object>> rapidFireHistory,
        Map<String, Object> wrongVault,
        Map<String, Object> bookmarks
    ) {
        try {
            JSONObject probe = new JSONObject();
            probe.put("p", toJsonValue(practiceAnswers));
            probe.put("m", toJsonValue(masteryStats));
            probe.put("r", toJsonValue(rapidFireHistory));
            probe.put("w", toJsonValue(wrongVault));
            probe.put("b", toJsonValue(bookmarks));
            return probe.toString().getBytes(StandardCharsets.UTF_8).length;
        } catch (Exception e) {
            return 0L;
        }
    }

    private static List<Map<String, Object>> stripRapidFireDetailsAfterIndex(List<Map<String, Object>> list, int keepCount) {
        List<Map<String, Object>> compact = new ArrayList<>();
        if (list == null) return compact;
        for (int i = 0; i < list.size(); i++) {
            Map<String, Object> item = list.get(i);
            if (item == null) continue;
            if (i < keepCount) {
                compact.add(item);
            } else {
                Map<String, Object> copy = new HashMap<>(item);
                copy.remove("questionDetails");
                compact.add(copy);
            }
        }
        return compact;
    }

    private static List<Map<String, Object>> stripRapidFireDetails(List<Map<String, Object>> list) {
        List<Map<String, Object>> compact = new ArrayList<>();
        if (list == null) return compact;
        for (Map<String, Object> item : list) {
            if (item == null) continue;
            Map<String, Object> copy = new HashMap<>(item);
            copy.remove("questionDetails");
            compact.add(copy);
        }
        return compact;
    }

    private static Map<String, Object> trimObjectMap(Map<String, Object> source, int maxEntries) {
        if (source == null || source.size() <= maxEntries) return source;
        List<Map.Entry<String, Object>> entries = new ArrayList<>(source.entrySet());
        Collections.sort(entries, new Comparator<Map.Entry<String, Object>>() {
            @Override
            public int compare(Map.Entry<String, Object> a, Map.Entry<String, Object> b) {
                long ta = extractTimestamp(a.getValue());
                long tb = extractTimestamp(b.getValue());
                return Long.compare(tb, ta);
            }
        });
        Map<String, Object> trimmed = new HashMap<>();
        int limit = Math.min(entries.size(), maxEntries);
        for (int i = 0; i < limit; i++) {
            trimmed.put(entries.get(i).getKey(), entries.get(i).getValue());
        }
        return trimmed;
    }

    @SuppressWarnings("unchecked")
    private static long extractTimestamp(Object val) {
        if (val instanceof Map) {
            Map<String, Object> m = (Map<String, Object>) val;
            return toLong(m.get("timestamp"));
        }
        return 0L;
    }
}
