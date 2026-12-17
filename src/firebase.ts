import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  setLogLevel,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export const BOOTSTRAP_ADMIN_EMAIL = 'revantrambhati@gmail.com';

export const app: FirebaseApp = initializeApp(firebaseConfig);

// Prevent Firestore SDK internal transient retry noise in sandboxed iframes / offline switches
try {
  setLogLevel('silent');
} catch {
  // Ignore if unsupported in runtime
}

export function isAndroidFileWebView(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as { AndroidNative?: { chooseGoogleAccount?: () => void } };
  return (
    window.location.protocol === 'file:' ||
    Boolean(win.AndroidNative && typeof win.AndroidNative.chooseGoogleAccount === 'function')
  );
}

function initResilientFirestore(): Firestore {
  const transportSettings = {
    experimentalForceLongPolling: true,
    useFetchStreams: false,
  };
  // Inside Android APK WebView, Native Android Firestore already handles offline persistence;
  // avoid running a second IndexedDB multi-tab SQLite cache in WebView to prevent RAM/lock spikes.
  if (isAndroidFileWebView()) {
    try {
      return initializeFirestore(
        app,
        {
          ...transportSettings,
          localCache: memoryLocalCache(),
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
  try {
    return initializeFirestore(
      app,
      {
        ...transportSettings,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    try {
      return initializeFirestore(
        app,
        {
          ...transportSettings,
          localCache: memoryLocalCache(),
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
}

export const db: Firestore = initResilientFirestore();
export const auth: Auth = getAuth(app);

// Explicitly enforce persistent auth across browser/WebView restarts
export const authPersistenceReady: Promise<void> = setPersistence(auth, indexedDBLocalPersistence)
  .catch(() => setPersistence(auth, browserLocalPersistence))
  .catch((err) => {
    console.warn('[Firebase Auth] Persistence fallback notice:', err);
  });

export async function waitForAuthReady(timeoutMs = 2000): Promise<User | null> {
  await authPersistenceReady;
  try {
    await Promise.race([
      auth.authStateReady(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // Fallback safely if WebView blocks authStateReady
  }
  return auth.currentUser;
}

// Standard Firebase Google Sign-In ONLY (basic identity: openid, email, profile — no Drive/Docs/Photos scopes)
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isOfflineFirestoreError(error: unknown): boolean {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code === 'unavailable' ||
    msg.includes('the client is offline') ||
    msg.includes('client is offline') ||
    msg.includes('could not reach cloud firestore') ||
    msg.includes('code=unavailable') ||
    msg.includes('failed to get document because the client is offline')
  );
}

export function isQuotaExceededError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.toLowerCase().includes('quota exceeded') || msg.includes('RESOURCE_EXHAUSTED');
}

export function getQuotaUpgradeUrl(): string {
  return `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;
}

// Mandatory startup connectivity check (with graceful offline/transient handling)
export async function testConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      // Single quiet retry after brief delay for iframe/proxy cold-start stabilization
      await new Promise<void>((resolve) => setTimeout(resolve, 1200));
      try {
        await getDocFromServer(doc(db, 'test', 'connection'));
        return true;
      } catch (retryErr) {
        if (isOfflineFirestoreError(retryErr)) {
          return false;
        }
        return true;
      }
    }
    // Permission denied on test/connection confirms Firestore server is reachable
    return true;
  }
}

if (!isAndroidFileWebView() && typeof window !== 'undefined') {
  window.setTimeout(() => {
    void testConnection();
  }, 2500);
}

export function initAuthListener(
  onUserChange: (user: User | null) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    onUserChange(user ?? null);
  });
}

export async function googleSignIn(): Promise<{ user: User }> {
  if (isAndroidFileWebView()) {
    throw new Error('ANDROID_WEBVIEW_NATIVE_PICKER');
  }
  await authPersistenceReady;
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return {
      user: result.user,
    };
  } catch (err: unknown) {
    const code = (err && typeof err === 'object' && 'code' in err) ? String((err as { code?: unknown }).code) : '';
    const isIos = typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent);
    if (
      isIos ||
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      await signInWithRedirect(auth, googleProvider);
      return new Promise(() => {});
    }
    throw err;
  }
}

export async function firebaseLogout(): Promise<void> {
  await signOut(auth);
}

export function isUserBootstrapAdmin(user: User | null): boolean {
  if (!user || !user.email || !user.emailVerified) return false;
  return user.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
}
