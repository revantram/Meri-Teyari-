package com.meritaiyari.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;

import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.tasks.OnCompleteListener;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.FirebaseApp;
import com.google.firebase.Timestamp;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.AuthResult;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GoogleAuthProvider;
import com.google.firebase.firestore.DocumentReference;
import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FieldValue;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.FirebaseFirestoreSettings;
import com.google.firebase.firestore.PersistentCacheSettings;
import com.google.firebase.firestore.QueryDocumentSnapshot;
import com.google.firebase.firestore.QuerySnapshot;
import com.google.firebase.firestore.WriteBatch;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;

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

    public NativeFirebaseBridge(Context context) {
        mContext = context.getApplicationContext();
        init();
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

    public boolean startGoogleSignIn(Activity activity, int requestCode) {
        if (!isFirebaseReady() || activity == null) return false;
        try {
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

    public void signOut() {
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
            final String phone = sanitizePhone(payload.optString("phone", ""));
            final String role = BuildConfig.BOOTSTRAP_ADMIN_EMAIL.equalsIgnoreCase(authEmail) ? "admin" : "student";

            JSONObject statsObj = payload.optJSONObject("stats");
            final long attempted = clampLong(statsObj != null ? statsObj.optLong("attempted", 0L) : 0L, 0L, 1000000L);
            final long correct = clampLong(statsObj != null ? statsObj.optLong("correct", 0L) : 0L, 0L, attempted);
            final long wrong = clampLong(statsObj != null ? statsObj.optLong("wrong", 0L) : 0L, 0L, attempted);

            final Map<String, Object> statsMap = new HashMap<>();
            statsMap.put("attempted", attempted);
            statsMap.put("correct", correct);
            statsMap.put("wrong", wrong);

            final List<Map<String, Object>> subjectBreakdown = sanitizeSubjectBreakdown(payload.optJSONArray("subjectBreakdown"));
            final Map<String, Object> practiceAnswers = sanitizeBoundedIntMap(payload.optJSONObject("practiceAnswers"), 5000);
            final Map<String, Object> masteryStats = sanitizeMasteryMap(payload.optJSONObject("masteryStats"), 500);
            final List<Map<String, Object>> rapidFireHistory = sanitizeBoundedListOfMaps(payload.optJSONArray("rapidFireHistory"), 30);
            final Map<String, Object> wrongVault = sanitizeBoundedObjectMap(payload.optJSONObject("wrongVault"), 2000);
            final Map<String, Object> bookmarks = sanitizeBoundedObjectMap(payload.optJSONObject("bookmarks"), 2000);

            final long wrongVaultCount = Math.min(2000L, (long) wrongVault.size());
            final long bookmarksCount = Math.min(2000L, (long) bookmarks.size());
            final long streak = clampLong(payload.optLong("streak", 0L), 0L, 10000L);
            final String theme = sanitizeString(payload.optString("theme", "light"), 32, "light");
            final boolean isPublic = payload.optBoolean("isPublicLeaderboard", true);
            final long accuracy = attempted > 0
                ? clampLong(Math.round((correct * 100.0) / (double) attempted), 0L, 100L)
                : 0L;
            final String appVersion = sanitizeString(BuildConfig.APP_VERSION_NAME, 32, "6.0.8");

            final DocumentReference userRef = mDb.collection("users").document(uid);
            final DocumentReference lbRef = mDb.collection("leaderboard").document(uid);
            final DocumentReference regRef = mDb.collection("registered_students").document(uid);

            final Task<DocumentSnapshot> userTask = userRef.get();
            final Task<DocumentSnapshot> lbTask = lbRef.get();
            final Task<DocumentSnapshot> regTask = regRef.get();

            Tasks.whenAllComplete(userTask, lbTask, regTask).addOnCompleteListener(new OnCompleteListener<List<Task<?>>>() {
                @Override
                public void onComplete(Task<List<Task<?>>> allTask) {
                    try {
                        if (!userTask.isSuccessful() || !lbTask.isSuccessful() || !regTask.isSuccessful()) {
                            String err = "Pre-read failed";
                            if (!userTask.isSuccessful() && userTask.getException() != null) {
                                err = userTask.getException().getMessage();
                            } else if (!lbTask.isSuccessful() && lbTask.getException() != null) {
                                err = lbTask.getException().getMessage();
                            } else if (!regTask.isSuccessful() && regTask.getException() != null) {
                                err = regTask.getException().getMessage();
                            }
                            if (callback != null) callback.onComplete(false, err != null ? err : "Sync read failed");
                            return;
                        }

                        boolean userExists = userTask.getResult() != null && userTask.getResult().exists();
                        boolean lbExists = lbTask.getResult() != null && lbTask.getResult().exists();
                        boolean regExists = regTask.getResult() != null && regTask.getResult().exists();

                        WriteBatch batch = mDb.batch();

                        // 1. /users/{uid}
                        Map<String, Object> userData = new HashMap<>();
                        userData.put("displayName", displayName);
                        userData.put("phone", phone);
                        userData.put("stats", statsMap);
                        userData.put("subjectBreakdown", subjectBreakdown);
                        userData.put("practiceAnswers", practiceAnswers);
                        userData.put("masteryStats", masteryStats);
                        userData.put("rapidFireHistory", rapidFireHistory);
                        userData.put("wrongVault", wrongVault);
                        userData.put("bookmarks", bookmarks);
                        userData.put("wrongVaultCount", wrongVaultCount);
                        userData.put("bookmarksCount", bookmarksCount);
                        userData.put("streak", streak);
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
                        Map<String, Object> lbData = new HashMap<>();
                        lbData.put("displayName", displayName);
                        lbData.put("attempted", attempted);
                        lbData.put("correct", correct);
                        lbData.put("accuracy", accuracy);
                        lbData.put("streak", streak);
                        lbData.put("isPublic", isPublic);
                        lbData.put("updatedAt", FieldValue.serverTimestamp());

                        if (!lbExists) {
                            lbData.put("uid", uid);
                            lbData.put("createdAt", FieldValue.serverTimestamp());
                            batch.set(lbRef, lbData);
                        } else {
                            batch.update(lbRef, lbData);
                        }

                        // 3. /registered_students/{uid}
                        Map<String, Object> regData = new HashMap<>();
                        regData.put("displayName", displayName);
                        regData.put("phone", phone);
                        regData.put("attempted", attempted);
                        regData.put("correct", correct);
                        regData.put("appVersion", appVersion);
                        regData.put("lastActive", FieldValue.serverTimestamp());

                        if (!regExists) {
                            regData.put("uid", uid);
                            regData.put("email", authEmail);
                            regData.put("role", role);
                            regData.put("createdAt", FieldValue.serverTimestamp());
                            batch.set(regRef, regData);
                        } else {
                            batch.update(regRef, regData);
                        }

                        batch.commit().addOnCompleteListener(new OnCompleteListener<Void>() {
                            @Override
                            public void onComplete(Task<Void> commitTask) {
                                if (commitTask.isSuccessful()) {
                                    if (callback != null) callback.onComplete(true, "Synced");
                                } else {
                                    String err = commitTask.getException() != null
                                        ? commitTask.getException().getMessage()
                                        : "Commit failed";
                                    Log.w(TAG, "Firestore saveProgress failed: " + err);
                                    if (callback != null) callback.onComplete(false, err != null ? err : "Commit failed");
                                }
                            }
                        });
                    } catch (Exception ex) {
                        Log.w(TAG, "saveProgress batch build error: " + ex.getMessage());
                        if (callback != null) callback.onComplete(false, ex.getMessage());
                    }
                }
            });
        } catch (Exception e) {
            Log.w(TAG, "saveProgress parse error: " + e.getMessage());
            if (callback != null) callback.onComplete(false, e.getMessage());
        }
    }

    public void restoreProgress(final DataCallback callback) {
        if (callback == null) return;
        if (!isFirebaseReady() || mAuth.getCurrentUser() == null) {
            callback.onResult("");
            return;
        }
        String uid = mAuth.getCurrentUser().getUid();
        mDb.collection("users").document(uid).get().addOnCompleteListener(new OnCompleteListener<DocumentSnapshot>() {
            @Override
            public void onComplete(Task<DocumentSnapshot> task) {
                if (!task.isSuccessful() || task.getResult() == null || !task.getResult().exists()) {
                    callback.onResult("");
                    return;
                }
                try {
                    Map<String, Object> data = task.getResult().getData();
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
        });
    }

    public void loadLeaderboard(final DataCallback callback) {
        if (callback == null) return;
        if (!isFirebaseReady() || mAuth.getCurrentUser() == null) {
            callback.onResult("[]");
            return;
        }
        mDb.collection("leaderboard")
            .whereEqualTo("isPublic", true)
            .limit(50)
            .get()
            .addOnCompleteListener(new OnCompleteListener<QuerySnapshot>() {
                @Override
                public void onComplete(Task<QuerySnapshot> task) {
                    if (!task.isSuccessful() || task.getResult() == null) {
                        callback.onResult("[]");
                        return;
                    }
                    try {
                        List<JSONObject> rows = new ArrayList<>();
                        for (QueryDocumentSnapshot doc : task.getResult()) {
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
                                return Long.compare(b.optLong("accuracy", 0L), a.optLong("accuracy", 0L));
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
            });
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
}
