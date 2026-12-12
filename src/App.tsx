import React, { Component, useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { type User } from 'firebase/auth';
import {
  AudioPlayerProvider,
  AudioTabScreen,
  SettingsSavedAudioSection,
} from './components/AudioPlayerModule';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallBanner';
import {
  Cloud,
  CloudUpload,
  CloudDownload,
  FileText,
  FolderOpen,
  Sparkles,
  Trash2,
  X,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  LogOut,
  Shield,
  Search,
  ExternalLink,
  Plus,
} from 'lucide-react';
import {
  auth,
  firebaseLogout,
  getQuotaUpgradeUrl,
  getWorkspaceAccessToken,
  googleSignIn,
  initAuthListener,
  isAndroidFileWebView,
  isQuotaExceededError,
  isUserBootstrapAdmin,
  waitForAuthReady,
} from './firebase';
import {
  deleteSharedDocFromCloud,
  fetchAllUsersForAdmin,
  fetchCloudLeaderboard,
  fetchRegisteredStudents,
  fetchSharedDocsFromCloud,
  restoreUserDataFromCloud,
  saveAllUserDataToCloud,
  saveSharedDocToCloud,
  subscribeToUserCloudData,
  type CloudUserRecord,
  type LeaderboardEntry,
  type RegisteredStudentRecord,
  type SharedDocRecord,
  type UserStudyPayload,
} from './firestoreSync';
import {
  appendToExistingGoogleDoc,
  createGoogleDocWithContent,
  extractGoogleDocId,
  fetchGoogleDocTextWithAuth,
  listMyGoogleDocs,
  trashGoogleDriveFile,
  type DriveDocSummary,
} from './workspaceDocs';
import { hasActiveSubscription } from './services/subscriptionService';
interface GeneratedMCQ {
  question: string;
  options: string[];
  correct_index: number;
  note: string;
}

interface ConfirmDialogState {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
}

type StudioTab = 'drive' | 'export' | 'gemini' | 'cloud';

declare global {
  interface Window {
    MT_GITHUB_REPO?: string;
    MTCloud?: {
      signInWithGoogle: () => Promise<{ user: User; accessToken: string | null }>;
      logout: () => Promise<void>;
      getCurrentUser: () => User | null;
      waitForAuthReady: (timeoutMs?: number) => Promise<User | null>;
      hasWorkspaceToken: () => boolean;
      isAdmin: () => boolean;
      saveProgress: (payload: UserStudyPayload) => Promise<void>;
      restoreProgress: () => Promise<CloudUserRecord | null>;
      loadLeaderboard: () => Promise<LeaderboardEntry[]>;
      loadRegisteredStudents: () => Promise<RegisteredStudentRecord[]>;
      loadAllUsersForAdmin: () => Promise<RegisteredStudentRecord[]>;
      saveSharedDoc: (input: {
        docId?: string;
        title: string;
        category: string;
        docUrl: string;
        googleDocId: string;
        questionCount: number;
        isPublic?: boolean;
      }) => Promise<SharedDocRecord>;
      listSharedDocs: () => Promise<SharedDocRecord[]>;
      deleteSharedDoc: (docId: string) => Promise<void>;
      fetchGoogleDocText: (urlOrId: string) => Promise<string>;
      generateMCQsWithGemini: (
        text: string,
        topicTitle: string,
        count?: number
      ) => Promise<GeneratedMCQ[]>;
      explainMCQWithGemini: (payload: {
        question: string;
        options: string[];
        correctIndex: number;
        existingNote?: string;
      }) => Promise<string>;
      openWorkspaceStudio: (tab?: StudioTab) => void;
    };
    onMTCloudAuthChanged?: (user: {
      uid: string;
      displayName: string;
      email: string;
      photoURL: string;
      emailVerified: boolean;
      isAdmin: boolean;
    } | null) => void;
    onMTCloudUserDataSynced?: (record: CloudUserRecord) => void;
    onMTCloudImportMCQs?: (payload: {
      category: string;
      title: string;
      docUrl?: string;
      rawText?: string;
      questions?: GeneratedMCQ[];
    }) => void;
    getMTExportData?: (kind: 'vault' | 'bookmarks' | 'report') => {
      title: string;
      text: string;
      count: number;
    };
    triggerMTCloudSaveNow?: () => Promise<void>;
  }
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isQuota: boolean;
}

class CloudErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '', isQuota: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected cloud error occurred.',
      isQuota: isQuotaExceededError(error),
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="fixed bottom-20 left-4 right-4 z-[9999] mx-auto max-w-md rounded-2xl border border-red-300 bg-white p-4 shadow-2xl text-slate-900">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
            <div className="flex-1 min-w-0">
              <h3 className="text-sm font-bold text-red-700">
                {this.state.isQuota ? 'Firestore Quota Exceeded' : 'Cloud Sync Notice'}
              </h3>
              <p className="mt-1 text-xs text-slate-600 break-words">
                {this.state.isQuota
                  ? 'Free daily Firestore quota reached. Quota resets tomorrow, or you can upgrade in Firebase Console.'
                  : this.state.errorMessage}
              </p>
              {this.state.isQuota && (
                <a
                  href={getQuotaUpgradeUrl()}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-blue-600 underline"
                >
                  Open Firebase Console <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <button
              onClick={() => this.setState({ hasError: false, errorMessage: '', isQuota: false })}
              className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              aria-label="Dismiss error"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function GoogleSignInButton({
  onClick,
  disabled,
  label = 'Sign in with Google',
}: {
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      className="gsi-material-button"
      onClick={onClick}
      disabled={disabled}
    >
      <div className="gsi-material-button-state" />
      <div className="gsi-material-button-content-wrapper">
        <div className="gsi-material-button-icon">
          <svg
            version="1.1"
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 48 48"
            style={{ display: 'block' }}
          >
            <path
              fill="#EA4335"
              d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
            />
            <path
              fill="#4285F4"
              d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
            />
            <path
              fill="#FBBC05"
              d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
            />
            <path
              fill="#34A853"
              d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
            />
            <path fill="none" d="M0 0h48v48H0z" />
          </svg>
        </div>
        <span className="gsi-material-button-contents">{label}</span>
        <span style={{ display: 'none' }}>{label}</span>
      </div>
    </button>
  );
}

const TARGET_CATEGORIES = [
  { value: 'national_ca', label: '🌍 राष्ट्रीय / अंतरराष्ट्रीय करंट अफेयर' },
  { value: 'rajasthan_ca', label: '🏜️ राजस्थान करंट अफेयर' },
  { value: 'geography', label: '🗺️ राजस्थान भूगोल (Geography)' },
  { value: 'art_culture', label: '🎭 राजस्थान कला एवं संस्कृति' },
  { value: 'history', label: '🏰 राजस्थान इतिहास (History)' },
  { value: 'polity', label: '🏛️ राजस्थान राजव्यवस्था (Polity)' },
  { value: 'computer', label: '💻 कम्प्यूटर ज्ञान (Computer)' },
  { value: 'lsa_anatomy', label: '🐾 LSA 1. वेटरनरी एनाटॉमी' },
  { value: 'lsa_physiology', label: '🐾 LSA 2. वेटरनरी फिजियोलॉजी' },
  { value: 'lsa_nutrition', label: '🐾 LSA 3. पशु पोषण विज्ञान' },
  { value: 'lsa_lpm', label: '🐾 LSA 4. पशुधन उत्पादन एवं प्रबंधन (LPM)' },
  { value: 'lsa_pharmacology', label: '🐾 LSA 5. वेटरनरी फार्माकोलॉजी' },
  { value: 'lsa_medicine', label: '🐾 LSA 6. वेटरनरी मेडिसिन' },
  { value: 'lsa_surgery', label: '🐾 LSA 7. वेटरनरी सर्जरी' },
  { value: 'lsa_gynecology', label: '🐾 LSA 8. पशु प्रसूति विज्ञान' },
  { value: 'lsa_genetics', label: '🐾 LSA 9. पशु आनुवंशिकी एवं प्रजनन' },
  { value: 'lsa_extension', label: '🐾 LSA 10. पशु प्रसार शिक्षा' },
];

function CloudWorkspaceHub() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [hasToken, setHasToken] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [studioOpen, setStudioOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<StudioTab>('drive');
  const [statusMsg, setStatusMsg] = useState<{ type: 'info' | 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [userSubscription, setUserSubscription] = useState<{
    subscriptionActive?: boolean;
    subscriptionExpiry?: string | null;
    planId?: string | null;
  } | null>(null);
 
  // Google Drive Docs Browser state
  const [driveDocs, setDriveDocs] = useState<DriveDocSummary[]>([]);
  const [driveSearch, setDriveSearch] = useState('');
  const [driveCategory, setDriveCategory] = useState('national_ca');
  const [enhanceWithGemini, setEnhanceWithGemini] = useState(true);

  // Export to Google Docs state
  const [exportKind, setExportKind] = useState<'vault' | 'bookmarks' | 'report'>('vault');
  const [exportMode, setExportMode] = useState<'create' | 'append'>('create');
  const [exportDocTitle, setExportDocTitle] = useState('मेरी तैयारी - गलत सवाल रिवीज़न नोट्स');
  const [appendTargetDocId, setAppendTargetDocId] = useState('');

  // Gemini MCQ Studio state
  const [geminiCategory, setGeminiCategory] = useState('geography');
  const [geminiTopic, setGeminiTopic] = useState('');
  const [geminiNotes, setGeminiNotes] = useState('');
  const [geminiCount, setGeminiCount] = useState(10);
  const [previewMCQs, setPreviewMCQs] = useState<GeneratedMCQ[]>([]);

  // Firebase Cloud Data state
  const [sharedDocs, setSharedDocs] = useState<SharedDocRecord[]>([]);
  const [students, setStudents] = useState<RegisteredStudentRecord[]>([]);
  const [lastSyncedTime, setLastSyncedTime] = useState<string>('');

  // Mandatory explicit confirmation dialog for destructive/mutating Workspace ops
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);

  const notifyUserChangeToLegacy = useCallback((fbUser: User | null) => {
    if (typeof window.onMTCloudAuthChanged === 'function') {
      if (fbUser && fbUser.email) {
        window.onMTCloudAuthChanged({
          uid: fbUser.uid,
          displayName: fbUser.displayName || fbUser.email.split('@')[0],
          email: fbUser.email,
          photoURL: fbUser.photoURL || '',
          emailVerified: fbUser.emailVerified,
          isAdmin: isUserBootstrapAdmin(fbUser),
        });
      } else {
        window.onMTCloudAuthChanged(null);
      }
    }
  }, []);

  // Auth listener & guarded Firestore onSnapshot (ONLY when authReady && user authenticated)
  useEffect(() => {
    let unsubUserDoc: (() => void) | null = null;

    const unsubAuth = initAuthListener((fbUser, tokenAvailable) => {
      setUser(fbUser);
      setHasToken(tokenAvailable);
      setAuthReady(true);
      notifyUserChangeToLegacy(fbUser);

      if (unsubUserDoc) {
        unsubUserDoc();
        unsubUserDoc = null;
      }

      if (fbUser && fbUser.emailVerified) {
        unsubUserDoc = subscribeToUserCloudData(
          fbUser,
          (record) => {
            if (record) {
              setLastSyncedTime(new Date().toLocaleTimeString('hi-IN'));
              const recAny = record as CloudUserRecord & {
                subscriptionActive?: boolean;
                subscriptionExpiry?: string | null;
                planId?: string | null;
              };
              setUserSubscription({
                subscriptionActive: Boolean(recAny.subscriptionActive),
                subscriptionExpiry: recAny.subscriptionExpiry ?? null,
                planId: recAny.planId ?? null,
              });
              if (typeof window.onMTCloudUserDataSynced === 'function') {
                window.onMTCloudUserDataSynced(record);
              }
            } else {
              setUserSubscription({
                subscriptionActive: false,
                subscriptionExpiry: null,
                planId: null,
              });
            }
          },
          (err) => {
            console.warn('[Firestore onSnapshot notice]:', err.message);
          }
        );
      } else {
        setUserSubscription(null);
      }
    });

    return () => {
      unsubAuth();
      if (unsubUserDoc) unsubUserDoc();
    };
  }, [notifyUserChangeToLegacy]);

  const handleGoogleSignIn = useCallback(async () => {
    const nativeBridge = (window as unknown as {
      AndroidNative?: { signInWithGoogleNative?: () => void; chooseGoogleAccount?: () => void };
      AndroidInterface?: { signInWithGoogleNative?: () => void; chooseGoogleAccount?: () => void };
    }).AndroidNative || (window as unknown as {
      AndroidInterface?: { signInWithGoogleNative?: () => void; chooseGoogleAccount?: () => void };
    }).AndroidInterface;

    if (isAndroidFileWebView()) {
      if (nativeBridge && typeof nativeBridge.signInWithGoogleNative === 'function') {
        setStatusMsg({
          type: 'info',
          text: '🔐 Native Firebase Google Sign-In शुरू किया जा रहा है...',
        });
        nativeBridge.signInWithGoogleNative();
      } else if (nativeBridge && typeof nativeBridge.chooseGoogleAccount === 'function') {
        setStatusMsg({
          type: 'info',
          text: '🔐 Android Google खाता चयनकर्ता खोला जा रहा है... Google Drive/Docs OAuth के लिए ऐप को Chrome ब्राउज़र में खोलें।',
        });
        nativeBridge.chooseGoogleAccount();
      } else {
        setStatusMsg({
          type: 'info',
          text: 'Google Drive/Docs सीधे एक्सेस करने हेतु कृपया ऐप को Chrome वेब ब्राउज़र में खोलकर Google से साइन इन करें।',
        });
      }
      return { user: auth.currentUser as User, accessToken: null };
    }

    setIsLoggingIn(true);
    setStatusMsg(null);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setHasToken(Boolean(result.accessToken));
      notifyUserChangeToLegacy(result.user);
      setStatusMsg({
        type: 'success',
        text: `✅ ${result.user.displayName || result.user.email} से Google, Firebase और Google Docs/Drive कनेक्ट हो गया!`,
      });
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setStatusMsg({ type: 'error', text: `लॉगिन त्रुटि: ${msg}` });
      throw err;
    } finally {
      setIsLoggingIn(false);
    }
  }, [notifyUserChangeToLegacy]);

  const handleLogout = useCallback(async () => {
    await firebaseLogout();
    setUser(null);
    setHasToken(false);
    setDriveDocs([]);
    setSharedDocs([]);
    setStudents([]);
    notifyUserChangeToLegacy(null);
  }, [notifyUserChangeToLegacy]);

  const callGeminiGenerate = useCallback(
    async (text: string, topicTitle: string, count = 10): Promise<GeneratedMCQ[]> => {
      const res = await fetch('/api/gemini/generate-mcqs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          topicTitle,
          count,
          examPattern: 'RPSC / RSSB / पशुधन सहायक (LSA)',
        }),
      });
      const data = (await res.json()) as { questions?: GeneratedMCQ[]; error?: string };
      if (!res.ok) {
        throw new Error(data.error || `Gemini API त्रुटि (${res.status})`);
      }
      const rawQuestions = data.questions || [];
      const parser = (window as unknown as {
        TaiyariParser?: {
          validateMCQStrict?: (q: unknown) => { valid: boolean; reasons: string[] };
          homogenizeQuestionOptions?: (q: GeneratedMCQ, isRaj?: boolean) => GeneratedMCQ;
        };
      }).TaiyariParser;
      const isRajTopic = /राजस्थान|rajasthan/i.test(topicTitle);
      return rawQuestions
        .map((q) => {
          let out: GeneratedMCQ = { ...q, correct_index: Number(q.correct_index) };
          if (parser?.validateMCQStrict && !parser.validateMCQStrict(out).valid && parser.homogenizeQuestionOptions) {
            out = parser.homogenizeQuestionOptions(out, isRajTopic) || out;
          }
          return out;
        })
        .filter((q) => {
          if (!parser?.validateMCQStrict) return true;
          const check = parser.validateMCQStrict(q);
          return !check.reasons.some((r) =>
            ['options_must_be_4_non_empty', 'duplicate_options', 'invalid_correct_index', 'foreign_corrupted_script', 'gender_template_leak', 'same_entity_numeric_mutation'].includes(r)
          );
        });
    },
    []
  );

  const callGeminiExplain = useCallback(
    async (payload: {
      question: string;
      options: string[];
      correctIndex: number;
      existingNote?: string;
    }): Promise<string> => {
      const res = await fetch('/api/gemini/explain-mcq', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { explanation?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || `Gemini व्याख्या त्रुटि (${res.status})`);
      }
      return data.explanation || '';
    },
    []
  );

  // Expose unified bridge on window.MTCloud and active GitHub repo for public/app.js & public/parser.js
  useEffect(() => {
    window.MT_GITHUB_REPO =
      (import.meta.env.VITE_GITHUB_REPO as string | undefined)?.trim() ||
      'revantram/Meri-Teyari-';
    window.MTCloud = {
      signInWithGoogle: handleGoogleSignIn,
      logout: handleLogout,
      getCurrentUser: () => auth.currentUser,
      waitForAuthReady,
      hasWorkspaceToken: () => Boolean(getWorkspaceAccessToken()),
      isAdmin: () => isUserBootstrapAdmin(auth.currentUser),
      saveProgress: async (payload: UserStudyPayload) => {
        const current = auth.currentUser;
        if (!current) return;
        await saveAllUserDataToCloud(current, payload);
        setLastSyncedTime(new Date().toLocaleTimeString('hi-IN'));
      },
      restoreProgress: async () => {
        const current = auth.currentUser;
        if (!current) return null;
        return restoreUserDataFromCloud(current);
      },
      loadLeaderboard: async () => {
        if (!auth.currentUser) return [];
        return fetchCloudLeaderboard(auth.currentUser);
      },
      loadRegisteredStudents: async () => {
        const current = auth.currentUser;
        if (!current) return [];
        return fetchRegisteredStudents(current);
      },
      loadAllUsersForAdmin: async () => {
        const current = auth.currentUser;
        if (!current) return [];
        return fetchAllUsersForAdmin(current);
      },
      saveSharedDoc: async (input) => {
        const current = auth.currentUser;
        if (!current) throw new Error('Please sign in with Google first.');
        return saveSharedDocToCloud(current, input);
      },
      listSharedDocs: async () => {
        const current = auth.currentUser;
        if (!current) return [];
        return fetchSharedDocsFromCloud(current);
      },
      deleteSharedDoc: async (docId: string) => {
        await deleteSharedDocFromCloud(docId);
      },
      fetchGoogleDocText: async (urlOrId: string) => {
        const result = await fetchGoogleDocTextWithAuth(urlOrId);
        return result.text;
      },
      generateMCQsWithGemini: callGeminiGenerate,
      explainMCQWithGemini: callGeminiExplain,
      openWorkspaceStudio: (tab: StudioTab = 'drive') => {
        setActiveTab(tab);
        setStatusMsg(null);
        setStudioOpen(true);
      },
    };
  }, [handleGoogleSignIn, handleLogout, callGeminiGenerate, callGeminiExplain]);

  // Load Drive docs list
  const loadDriveDocs = useCallback(async () => {
    if (!getWorkspaceAccessToken()) {
      setHasToken(false);
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const files = await listMyGoogleDocs(driveSearch);
      setDriveDocs(files);
      if (files.length === 0) {
        setStatusMsg({ type: 'info', text: 'आपके Google Drive में कोई मिलान करने वाला Google Doc नहीं मिला।' });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'WORKSPACE_AUTH_REQUIRED') {
        setHasToken(false);
        setStatusMsg({
          type: 'info',
          text: 'Google Drive एक्सेस टोकन के लिए कृपया पुनः Google से साइन इन करें।',
        });
      } else {
        setStatusMsg({ type: 'error', text: msg });
      }
    } finally {
      setBusy(false);
    }
  }, [driveSearch]);

  // Load Cloud shared docs & admin student list when switching to Cloud tab
  const loadCloudData = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) return;
    setBusy(true);
    try {
      const docs = await fetchSharedDocsFromCloud(current);
      setSharedDocs(docs);
      const regStudents = await fetchRegisteredStudents(current);
      setStudents(regStudents);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMsg({ type: 'error', text: msg });
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!studioOpen) return;
    if ((activeTab === 'drive' || activeTab === 'export') && hasToken) {
      void loadDriveDocs();
    }
    if (activeTab === 'cloud' && user) {
      void loadCloudData();
    }
  }, [studioOpen, activeTab, hasToken, user, loadDriveDocs, loadCloudData]);

  // Import a selected Google Doc from Drive into Meri Taiyari MCQ bank + Firestore
  const handleImportDriveDoc = async (docItem: DriveDocSummary) => {
    setBusy(true);
    setStatusMsg({ type: 'info', text: `"${docItem.name}" को Google Docs API से पढ़ा जा रहा है...` });
    try {
      const fetched = await fetchGoogleDocTextWithAuth(docItem.id);
      let aiQuestions: GeneratedMCQ[] | undefined;

      if (enhanceWithGemini && driveCategory !== 'national_ca' && driveCategory !== 'rajasthan_ca') {
        setStatusMsg({
          type: 'info',
          text: `✨ Gemini AI द्वारा "${docItem.name}" से परीक्षा-स्तरीय MCQ बनाए जा रहे हैं...`,
        });
        aiQuestions = await callGeminiGenerate(fetched.text, docItem.name, 12);
      }

      if (typeof window.onMTCloudImportMCQs === 'function') {
        window.onMTCloudImportMCQs({
          category: driveCategory,
          title: docItem.name,
          docUrl: docItem.webViewLink || `https://docs.google.com/document/d/${docItem.id}/edit`,
          rawText: fetched.text,
          questions: aiQuestions,
        });
      }

      if (auth.currentUser) {
        const googleDocId = extractGoogleDocId(docItem.id) || docItem.id;
        await saveSharedDocToCloud(auth.currentUser, {
          title: docItem.name,
          category: driveCategory,
          docUrl: docItem.webViewLink || `https://docs.google.com/document/d/${googleDocId}/edit`,
          googleDocId,
          questionCount: aiQuestions?.length || Math.max(1, Math.floor(fetched.text.length / 250)),
        });
      }

      setStatusMsg({
        type: 'success',
        text: aiQuestions
          ? `✅ "${docItem.name}" से Gemini AI द्वारा ${aiQuestions.length} MCQ इम्पोर्ट और Firebase में सिंक किए गए!`
          : `✅ "${docItem.name}" सफलतापूर्वक इम्पोर्ट और Firebase में सिंक किया गया!`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'WORKSPACE_AUTH_REQUIRED') {
        setHasToken(false);
        setStatusMsg({ type: 'info', text: 'कृपया Google Docs पढ़ने के लिए पुनः Google से साइन इन करें।' });
      } else {
        setStatusMsg({ type: 'error', text: msg });
      }
    } finally {
      setBusy(false);
    }
  };

  // Trash Drive file with MANDATORY explicit confirmation dialog
  const requestTrashDriveDoc = (docItem: DriveDocSummary) => {
    setConfirmDialog({
      title: 'Google Drive से फ़ाइल ट्रैश में भेजें?',
      description: `क्या आप वाकई Google Doc "${docItem.name}" को अपने Google Drive के Trash में भेजना चाहते हैं? यह आपके Google Drive में बदलाव करेगा।`,
      confirmLabel: 'हाँ, Trash में भेजें',
      danger: true,
      onConfirm: async () => {
        setBusy(true);
        try {
          await trashGoogleDriveFile(docItem.id);
          setDriveDocs((prev) => prev.filter((d) => d.id !== docItem.id));
          setStatusMsg({ type: 'success', text: `🗑️ "${docItem.name}" को Google Drive Trash में भेज दिया गया।` });
        } finally {
          setBusy(false);
        }
      },
    });
  };

  // Export Vault / Bookmarks / Report to Google Docs with MANDATORY explicit confirmation dialog
  const requestExportToGoogleDocs = () => {
    if (!getWorkspaceAccessToken()) {
      setHasToken(false);
      setStatusMsg({ type: 'info', text: 'Google Docs में एक्सपोर्ट करने हेतु कृपया Google से साइन इन करें।' });
      return;
    }

    const exportPayload =
      typeof window.getMTExportData === 'function'
        ? window.getMTExportData(exportKind)
        : {
            title: exportDocTitle || 'मेरी तैयारी रिवीज़न नोट्स',
            text: 'मेरी तैयारी • MCQ Prep अध्ययन रिपोर्ट',
            count: 0,
          };

    if (exportMode === 'append' && !appendTargetDocId) {
      setStatusMsg({ type: 'error', text: 'कृपया अपडेट करने के लिए एक मौजूदा Google Doc चुनें।' });
      return;
    }

    const targetTitle =
      exportMode === 'create'
        ? exportDocTitle.trim() || exportPayload.title
        : driveDocs.find((d) => d.id === appendTargetDocId)?.name || appendTargetDocId;

    setConfirmDialog({
      title:
        exportMode === 'create'
          ? 'नया Google Doc बनाएं?'
          : 'मौजूदा Google Doc में नोट्स जोड़ें?',
      description:
        exportMode === 'create'
          ? `आपके Google Drive में "${targetTitle}" नाम का नया Google Doc बनाया जाएगा जिसमें ${exportPayload.count} प्रश्न / रिवीज़न आइटम लिखे जाएंगे। क्या आप आगे बढ़ना चाहते हैं?`
          : `आपके मौजूदा Google Doc "${targetTitle}" के अंत में ${exportPayload.count} प्रश्न / रिवीज़न आइटम जोड़े जाएंगे। क्या आप इस बदलाव की पुष्टि करते हैं?`,
      confirmLabel: exportMode === 'create' ? 'हाँ, Google Doc बनाएं' : 'हाँ, Doc अपडेट करें',
      onConfirm: async () => {
        setBusy(true);
        try {
          if (exportMode === 'create') {
            const created = await createGoogleDocWithContent(targetTitle, exportPayload.text);
            setStatusMsg({
              type: 'success',
              text: `✅ नया Google Doc "${created.title}" तैयार हो गया! (ID: ${created.documentId})`,
            });
            await loadDriveDocs();
          } else {
            await appendToExistingGoogleDoc(appendTargetDocId, exportPayload.text);
            setStatusMsg({
              type: 'success',
              text: `✅ "${targetTitle}" में आपके रिवीज़न नोट्स सफलतापूर्वक जोड़ दिए गए!`,
            });
          }
        } finally {
          setBusy(false);
        }
      },
    });
  };

  // Generate MCQs via Server-Side Gemini 4 Hydrogen
  const handleGenerateGeminiPreview = async () => {
    if (geminiNotes.trim().length < 30) {
      setStatusMsg({ type: 'error', text: 'कृपया कम से कम 30 अक्षरों के अध्ययन नोट्स लिखें या पेस्ट करें।' });
      return;
    }
    setBusy(true);
    setStatusMsg({ type: 'info', text: '✨ Gemini AI से उच्च-स्तरीय RPSC/RSSB/LSA MCQ बनाए जा रहे हैं...' });
    try {
      const generated = await callGeminiGenerate(
        geminiNotes,
        geminiTopic.trim() || 'नया अध्याय',
        geminiCount
      );
      setPreviewMCQs(generated);
      setStatusMsg({
        type: 'success',
        text: `✨ ${generated.length} सटीक MCQ तैयार हैं! नीचे समीक्षा करें और ऐप में जोड़ें।`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gemini MCQ निर्माण विफल रहा।',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSavePreviewMCQsToApp = async () => {
    if (previewMCQs.length === 0) return;
    if (typeof window.onMTCloudImportMCQs === 'function') {
      window.onMTCloudImportMCQs({
        category: geminiCategory,
        title: geminiTopic.trim() || `Gemini AI अध्याय (${new Date().toLocaleDateString('hi-IN')})`,
        questions: previewMCQs,
      });
    }
    if (typeof window.triggerMTCloudSaveNow === 'function') {
      await window.triggerMTCloudSaveNow();
    }
    setStatusMsg({
      type: 'success',
      text: `✅ सभी ${previewMCQs.length} Gemini MCQ आपके अभ्यास बैंक में जुड़ गए और Firebase पर सिंक हो गए!`,
    });
    setPreviewMCQs([]);
    setGeminiNotes('');
  };

  const requestDeleteSharedDoc = (item: SharedDocRecord) => {
    setConfirmDialog({
      title: 'क्लाउड से लिंक किया डॉक हटाएं?',
      description: `क्या आप "${item.title}" को Firebase क्लाउड सूची से हटाना चाहते हैं? (यह आपकी Google Drive फ़ाइल को नहीं मिटाएगा।)`,
      confirmLabel: 'हाँ, हटाएं',
      danger: true,
      onConfirm: async () => {
        setBusy(true);
        try {
          await deleteSharedDocFromCloud(item.docId);
          setSharedDocs((prev) => prev.filter((d) => d.docId !== item.docId));
          setStatusMsg({ type: 'success', text: `🗑️ "${item.title}" क्लाउड सूची से हटाया गया।` });
        } finally {
          setBusy(false);
        }
      },
    });
  };

  if (
    authReady &&
    user &&
    user.emailVerified &&
    !isUserBootstrapAdmin(user) &&
    userSubscription !== null &&
    !hasActiveSubscription(userSubscription)
  ) {
    return (
      <div className="fixed inset-0 z-[9800] bg-black text-white overflow-y-auto p-5 flex flex-col justify-between">
        <div className="max-w-md w-full mx-auto space-y-5 pt-3">
          <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
            <span className="text-sm font-extrabold text-amber-400">
              Meri Teyari • Subscription Required
            </span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              Logout
            </button>
          </div>

          <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 space-y-1.5">
            <h2 className="text-lg font-extrabold">
              {userSubscription.subscriptionExpiry
                ? 'Aapka subscription samapt ho gaya hai'
                : 'App ka upyog karne ke liye plan active karein'}
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Account: {user.email}
            </p>
          </div>

          <div className="space-y-2.5">
            {[
              { title: 'Monthly Plan (30 Days)', sub: 'Masik subscription' },
              { title: 'Quarterly Plan (90 Days)', sub: 'Traimasik subscription' },
              { title: 'Yearly Plan (365 Days)', sub: 'Varshik subscription' },
            ].map((p) => (
              <div
                key={p.title}
                className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 flex items-center justify-between"
              >
                <div>
                  <div className="text-sm font-bold">{p.title}</div>
                  <div className="text-xs text-zinc-400">{p.sub}</div>
                </div>
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={async () => {
              const restored = await restoreUserDataFromCloud(user);
              if (restored) {
                const rAny = restored as CloudUserRecord & {
                  subscriptionActive?: boolean;
                  subscriptionExpiry?: string | null;
                  planId?: string | null;
                };
                setUserSubscription({
                  subscriptionActive: Boolean(rAny.subscriptionActive),
                  subscriptionExpiry: rAny.subscriptionExpiry ?? null,
                  planId: rAny.planId ?? null,
                });
              }
            }}
            className="w-full rounded-xl bg-white text-black py-3 text-xs font-extrabold flex items-center justify-center gap-2"
          >
            <RefreshCw className="h-4 w-4" />
            Subscription status refresh karein
          </button>
        </div>

        <div className="text-center text-[11px] text-zinc-600 pt-5">
          Meri Teyari • Subscription Gate
        </div>
      </div>
    );
  }

  if (!studioOpen) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-[9500] flex items-center justify-center bg-slate-950/65 backdrop-blur-md p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !confirmDialog) setStudioOpen(false);
      }}
    >
      <div className="relative flex max-h-[86vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4 bg-gradient-to-r from-blue-600/10 via-indigo-500/10 to-emerald-500/10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-md">
              <Cloud className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold leading-snug text-slate-900 dark:text-white">
                क्लाउड सिंक व Google Docs AI स्टूडियो
              </h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                अपने Google Drive नोट्स से MCQ बनाएं, गलत सवाल एक्सपोर्ट करें व क्लाउड बैकअप लें
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setStudioOpen(false)}
            className="shrink-0 rounded-xl p-2 text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            aria-label="Close studio"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-4 gap-1 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-2 text-xs font-bold">
          <button
            type="button"
            onClick={() => {
              setActiveTab('drive');
              setStatusMsg(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-2 transition ${
              activeTab === 'drive'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            <FolderOpen className="h-4 w-4 shrink-0" />
            <span className="truncate">Google Drive</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('export');
              setStatusMsg(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-2 transition ${
              activeTab === 'export'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            <FileText className="h-4 w-4 shrink-0" />
            <span className="truncate">Docs एक्सपोर्ट</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('gemini');
              setStatusMsg(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-2 transition ${
              activeTab === 'gemini'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            <Sparkles className="h-4 w-4 shrink-0" />
            <span className="truncate">Gemini MCQ</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('cloud');
              setStatusMsg(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-2 transition ${
              activeTab === 'cloud'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            <Cloud className="h-4 w-4 shrink-0" />
            <span className="truncate">Firebase सिंक</span>
          </button>
        </div>

        {/* Status Banner */}
        {statusMsg && (
          <div
            className={`mx-5 mt-4 flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold ${
              statusMsg.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800'
                : statusMsg.type === 'error'
                  ? 'bg-red-50 text-red-800 border border-red-200 dark:bg-red-950/50 dark:text-red-200 dark:border-red-800'
                  : 'bg-blue-50 text-blue-800 border border-blue-200 dark:bg-blue-950/50 dark:text-blue-200 dark:border-blue-800'
            }`}
          >
            {statusMsg.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : statusMsg.type === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <RefreshCw className={`h-4 w-4 shrink-0 ${busy ? 'animate-spin' : ''}`} />
            )}
            <span className="flex-1">{statusMsg.text}</span>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* TAB 1: GOOGLE DRIVE & DOCS IMPORT */}
          {activeTab === 'drive' && (
            <div className="space-y-4">
              {!user || !hasToken ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-6 text-center flex flex-col items-center gap-3">
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-100 dark:bg-blue-950/70 text-blue-600 dark:text-blue-400">
                    <FolderOpen className="h-7 w-7" />
                  </div>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                    Google Drive व Google Docs से जुड़ें
                  </h3>
                  <p className="max-w-md text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    इस टूल से आप अपने Google Drive में रखे अध्ययन नोट्स (Google Docs) को सीधे ऐप में लाकर RPSC/RSSB/LSA प्रश्न बना सकते हैं और अपनी प्रैक्टिस क्लाउड पर सेव कर सकते हैं।
                  </p>
                  <div className="w-full max-w-xs pt-2 flex justify-center">
                    <GoogleSignInButton
                      onClick={() => void handleGoogleSignIn()}
                      disabled={isLoggingIn}
                      label={isLoggingIn ? 'कनेक्ट हो रहा है...' : 'Sign in with Google'}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold mb-1 text-slate-600 dark:text-slate-300">
                        लक्ष्य विषय चुनें (Target Category)
                      </label>
                      <select
                        value={driveCategory}
                        onChange={(e) => setDriveCategory(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-semibold"
                      >
                        {TARGET_CATEGORIES.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold mb-1 text-slate-600 dark:text-slate-300">
                        Google Drive में Doc खोजें
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={driveSearch}
                          onChange={(e) => setDriveSearch(e.target.value)}
                          placeholder="Doc का नाम लिखें..."
                          className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => void loadDriveDocs()}
                          disabled={busy}
                          className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                        >
                          <Search className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/70 dark:bg-indigo-950/30 px-3 py-2.5 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enhanceWithGemini}
                      onChange={(e) => setEnhanceWithGemini(e.target.checked)}
                      className="h-4 w-4 rounded accent-blue-600"
                    />
                    <span>
                      ✨ GK / LSA नोट्स इम्पोर्ट करते समय Gemini AI से स्मार्ट एग्जामिनर-ग्रेड MCQ बनाएं
                    </span>
                  </label>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-500">
                        आपके Google Docs ({driveDocs.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => void loadDriveDocs()}
                        disabled={busy}
                        className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 hover:underline"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                        रिफ्रेश करें
                      </button>
                    </div>

                    {driveDocs.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500">
                        {busy ? 'Google Drive फ़ाइलें लोड हो रही हैं...' : 'कोई Google Doc नहीं मिला। रिफ्रेश करें या नया खोजें।'}
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                        {driveDocs.map((docItem) => (
                          <div
                            key={docItem.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 p-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-extrabold">{docItem.name}</div>
                              <div className="text-[11px] text-slate-500">
                                अंतिम बदलाव: {new Date(docItem.modifiedTime).toLocaleDateString('hi-IN')}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleImportDriveDoc(docItem)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                              >
                                <CloudDownload className="h-3.5 w-3.5" />
                                इम्पोर्ट
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => requestTrashDriveDoc(docItem)}
                                className="rounded-lg border border-red-200 dark:border-red-900 p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                                title="Trash in Google Drive"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: EXPORT VAULT / BOOKMARKS TO GOOGLE DOCS */}
          {activeTab === 'export' && (
            <div className="space-y-4">
              {!user || !hasToken ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 p-6 text-center space-y-3">
                  <FileText className="mx-auto h-10 w-10 text-emerald-600" />
                  <h3 className="text-sm font-extrabold">Google Docs में रिवीज़न शीट एक्सपोर्ट करें</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    अपनी गलत सवाल तिजोरी (Wrong Vault), बुकमार्क या अध्ययन रिपोर्ट को सीधे नए Google Doc में सेव करने हेतु Google से साइन इन करें।
                  </p>
                  <div className="max-w-xs mx-auto pt-1">
                    <GoogleSignInButton
                      onClick={() => void handleGoogleSignIn()}
                      disabled={isLoggingIn}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-bold mb-1.5 text-slate-600 dark:text-slate-300">
                      क्या एक्सपोर्ट करना है?
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'vault', label: '❌ गलत सवाल तिजोरी' },
                        { id: 'bookmarks', label: '⭐ बुकमार्क सवाल' },
                        { id: 'report', label: '📊 अध्ययन रिपोर्ट' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            const kind = opt.id as 'vault' | 'bookmarks' | 'report';
                            setExportKind(kind);
                            setExportDocTitle(
                              kind === 'vault'
                                ? 'मेरी तैयारी - गलत सवाल रिवीज़न नोट्स'
                                : kind === 'bookmarks'
                                  ? 'मेरी तैयारी - महत्वपूर्ण बुकमार्क MCQ'
                                  : 'मेरी तैयारी - परीक्षा प्रगति रिपोर्ट'
                            );
                          }}
                          className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                            exportKind === opt.id
                              ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-200'
                              : 'border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setExportMode('create')}
                      className={`rounded-xl border py-2 text-xs font-bold ${
                        exportMode === 'create'
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      ➕ नया Google Doc बनाएं
                    </button>
                    <button
                      type="button"
                      onClick={() => setExportMode('append')}
                      className={`rounded-xl border py-2 text-xs font-bold ${
                        exportMode === 'append'
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      📝 मौजूदा Doc में जोड़ें
                    </button>
                  </div>

                  {exportMode === 'create' ? (
                    <div>
                      <label className="block text-xs font-bold mb-1 text-slate-600 dark:text-slate-300">
                        नए Google Doc का शीर्षक
                      </label>
                      <input
                        type="text"
                        value={exportDocTitle}
                        onChange={(e) => setExportDocTitle(e.target.value)}
                        maxLength={160}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2.5 text-xs font-semibold"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-bold mb-1 text-slate-600 dark:text-slate-300">
                        अपना मौजूदा Google Doc चुनें
                      </label>
                      <select
                        value={appendTargetDocId}
                        onChange={(e) => setAppendTargetDocId(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2.5 text-xs font-semibold"
                      >
                        <option value="">-- Google Doc चुनें --</option>
                        {driveDocs.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={busy}
                    onClick={requestExportToGoogleDocs}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 py-3 text-xs font-extrabold text-white shadow-md hover:bg-blue-700 disabled:opacity-50"
                  >
                    <CloudUpload className="h-4 w-4" />
                    Google Docs में एक्सपोर्ट करें (पुष्टि के साथ)
                  </button>
                </>
              )}
            </div>
          )}

          {/* TAB 3: GEMINI AI MCQ GENERATOR (Server-side Free-Tier gemini-4-hydrogen) */}
          {activeTab === 'gemini' && (
            <div className="space-y-3.5">
              <div className="rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 px-3.5 py-2.5 text-xs text-blue-900 dark:text-blue-200">
                <div className="font-extrabold flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-blue-600" />
                  Gemini AI एग्जामिनर इंजन सक्रिय है
                </div>
                <p className="mt-0.5 text-[11px] opacity-90">
                  अपने हिंदी/अंग्रेजी नोट्स, पुस्तक पैराग्राफ या करंट अफेयर तथ्य पेस्ट करें—Gemini AI स्वतः RPSC / RSSB / LSA स्तर के 4-विकल्प वाले MCQ और व्याख्या तैयार कर देगा।
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-1">
                  <label className="block text-xs font-bold mb-1">विषय श्रेणी</label>
                  <select
                    value={geminiCategory}
                    onChange={(e) => setGeminiCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-semibold"
                  >
                    {TARGET_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-1">
                  <label className="block text-xs font-bold mb-1">अध्याय / टॉपिक नाम</label>
                  <input
                    type="text"
                    value={geminiTopic}
                    onChange={(e) => setGeminiTopic(e.target.value)}
                    placeholder="उदा. अरावली पर्वतमाला / पाचन तंत्र"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-1">
                  <label className="block text-xs font-bold mb-1">MCQ संख्या ({geminiCount})</label>
                  <input
                    type="range"
                    min={5}
                    max={20}
                    step={1}
                    value={geminiCount}
                    onChange={(e) => setGeminiCount(Number(e.target.value))}
                    className="w-full accent-blue-600 mt-2"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold mb-1">
                  अध्ययन सामग्री / नोट्स पेस्ट करें
                </label>
                <textarea
                  rows={5}
                  value={geminiNotes}
                  onChange={(e) => setGeminiNotes(e.target.value)}
                  placeholder="यहाँ अपने नोट्स, करंट अफेयर बिंदु या अध्याय का पाठ पेस्ट करें..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 text-xs leading-relaxed"
                />
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGenerateGeminiPreview()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 py-3 text-xs font-extrabold text-white shadow-md hover:opacity-95 disabled:opacity-50"
              >
                <Sparkles className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
                {busy ? 'Gemini AI प्रश्न बना रहा है...' : '✨ Gemini AI से स्मार्ट MCQ बनाएं'}
              </button>

              {previewMCQs.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-emerald-700 dark:text-emerald-300">
                      तैयार MCQ पूर्वावलोकन ({previewMCQs.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleSavePreviewMCQsToApp()}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-700"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      अभ्यास बैंक में जोड़ें
                    </button>
                  </div>
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {previewMCQs.map((q, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3 text-xs space-y-1.5"
                      >
                        <div className="font-bold">
                          {idx + 1}. {q.question}
                        </div>
                        <div className="grid grid-cols-2 gap-1 text-[11px]">
                          {q.options.map((opt, oIdx) => (
                            <div
                              key={oIdx}
                              className={`rounded-lg px-2 py-1 ${
                                oIdx === q.correct_index
                                  ? 'bg-emerald-100 text-emerald-900 font-bold dark:bg-emerald-900/50 dark:text-emerald-200'
                                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {String.fromCharCode(65 + oIdx)}) {opt}
                            </div>
                          ))}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          💡 {q.note}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: FIREBASE CLOUD STATUS, SHARED DOCS & ADMIN STUDENTS */}
          {activeTab === 'cloud' && (
            <div className="space-y-4">
              {!authReady ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  Firebase प्रमाणीकरण जांच हो रही है...
                </div>
              ) : !user ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 p-6 text-center space-y-3">
                  <Cloud className="mx-auto h-10 w-10 text-blue-600" />
                  <h3 className="text-sm font-extrabold">Firebase क्लाउड सिंक प्रारंभ करें</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Google से लॉगिन करें ताकि आपके हल किए गए प्रश्न, स्कोर, गलत सवाल तिजोरी और बुकमार्क सभी डिवाइस पर रियल-टाइम सिंक हों।
                  </p>
                  <div className="max-w-xs mx-auto pt-1">
                    <GoogleSignInButton
                      onClick={() => void handleGoogleSignIn()}
                      disabled={isLoggingIn}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 p-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-extrabold">
                          {user.displayName || user.email}
                        </span>
                        {isUserBootstrapAdmin(user) && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-red-600/15 px-2 py-0.5 text-[11px] font-extrabold text-red-600">
                            <Shield className="h-3 w-3" /> मुख्य एडमिन
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400">{user.email}</div>
                      {lastSyncedTime && (
                        <div className="text-[11px] text-emerald-700 dark:text-emerald-300 mt-0.5">
                          ☁️ अंतिम क्लाउड सिंक: {lastSyncedTime}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            if (typeof window.triggerMTCloudSaveNow === 'function') {
                              await window.triggerMTCloudSaveNow();
                            }
                            await loadCloudData();
                            setStatusMsg({ type: 'success', text: '☁️ आपका पूरा अध्ययन डेटा Firebase में सिंक हो गया!' });
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-700"
                      >
                        <CloudUpload className="h-3.5 w-3.5" />
                        अभी सिंक करें
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleLogout()}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        लॉगआउट
                      </button>
                    </div>
                  </div>

                  {/* Cloud Shared Docs */}
                  <div className="space-y-2">
                    <h4 className="text-xs font-extrabold text-slate-600 dark:text-slate-300">
                      📄 क्लाउड में सहेजे गए Google Docs ({sharedDocs.length})
                    </h4>
                    {sharedDocs.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-4 text-center text-xs text-slate-500">
                        अभी तक कोई Google Doc क्लाउड में लिंक नहीं किया गया है।
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-44 overflow-y-auto">
                        {sharedDocs.map((sd) => (
                          <div
                            key={sd.docId}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-bold">{sd.title}</div>
                              <div className="text-[11px] text-slate-500">
                                श्रेणी: {sd.category} • {sd.questionCount} MCQ
                              </div>
                            </div>
                            {(sd.ownerId === user.uid || isUserBootstrapAdmin(user)) && (
                              <button
                                type="button"
                                onClick={() => requestDeleteSharedDoc(sd)}
                                className="rounded-lg p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                                title="Delete cloud doc link"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Admin Registered Students Panel */}
                  {isUserBootstrapAdmin(user) && (
                    <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <h4 className="text-xs font-extrabold text-slate-600 dark:text-slate-300">
                        🛡️ पंजीकृत विद्यार्थी सूची ({students.length})
                      </h4>
                      <div className="space-y-1.5 max-h-44 overflow-y-auto">
                        {students.map((st) => (
                          <div
                            key={st.uid}
                            className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs"
                          >
                            <div>
                              <div className="font-bold">{st.displayName}</div>
                              <div className="text-[11px] text-slate-500">{st.email}</div>
                            </div>
                            <div className="text-right font-bold text-blue-600">
                              {st.correct}/{st.attempted} सही
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Mandatory Explicit Confirmation Modal */}
        {confirmDialog && (
          <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4">
              <div className="flex items-start gap-3">
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                    confirmDialog.danger
                      ? 'bg-red-100 text-red-600 dark:bg-red-950/60'
                      : 'bg-blue-100 text-blue-600 dark:bg-blue-950/60'
                  }`}
                >
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold">{confirmDialog.title}</h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {confirmDialog.description}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDialog(null)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  रद्द करें (Cancel)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const action = confirmDialog.onConfirm;
                    setConfirmDialog(null);
                    try {
                      await action();
                    } catch (err) {
                      setStatusMsg({
                        type: 'error',
                        text: err instanceof Error ? err.message : 'ऑपरेशन विफल रहा।',
                      });
                    }
                  }}
                  className={`rounded-xl px-4 py-2 text-xs font-extrabold text-white ${
                    confirmDialog.danger
                      ? 'bg-red-600 hover:bg-red-700'
                      : 'bg-blue-600 hover:bg-blue-700'
                  }`}
                >
                  {confirmDialog.confirmLabel}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function AudioTabPortal() {
  const [target, setTarget] = useState<HTMLElement | null>(() =>
    typeof document !== 'undefined' ? document.getElementById('mt-audio-tab-root') : null
  );

  useEffect(() => {
    if (!target) {
      setTarget(document.getElementById('mt-audio-tab-root'));
    }
  }, [target]);

  if (!target) return null;
  return createPortal(<AudioTabScreen />, target);
}

function SettingsAudioPortal() {
  const [target, setTarget] = useState<HTMLElement | null>(() =>
    typeof document !== 'undefined' ? document.getElementById('mt-settings-audio-root') : null
  );

  useEffect(() => {
    if (!target) {
      setTarget(document.getElementById('mt-settings-audio-root'));
    }
  }, [target]);

  if (!target) return null;
  return createPortal(<SettingsSavedAudioSection />, target);
}

function PWAInstallPortal() {
  const [target, setTarget] = useState<HTMLElement | null>(() =>
    typeof document !== 'undefined' ? document.getElementById('mt-pwa-install-slot') : null
  );

  useEffect(() => {
    if (!target) {
      setTarget(document.getElementById('mt-pwa-install-slot'));
    }
  }, [target]);

  if (!target) return null;
  return createPortal(<PWAInstallButton />, target);
}

export default function App() {
  return (
    <CloudErrorBoundary>
      <AudioPlayerProvider>
        <CloudWorkspaceHub />
        <AudioTabPortal />
        <SettingsAudioPortal />
        <PWAInstallPortal />
        <OfflineIndicator />
      </AudioPlayerProvider>
    </CloudErrorBoundary>
  );
}
