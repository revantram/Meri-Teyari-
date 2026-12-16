import { type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  isOfflineFirestoreError,
  isUserBootstrapAdmin,
  OperationType,
} from './firebase';

// Validation constants synchronized verbatim with firebase-blueprint.json & firestore.rules
export const BLUEPRINT_LIMITS = {
  ID_MAX: 128,
  ID_REGEX: /^[a-zA-Z0-9_-]+$/,
  DISPLAY_NAME_MAX: 100,
  EMAIL_MAX: 160,
  PHONE_MAX: 15,
  PHONE_REGEX: /^(|[0-9]{10,15})$/,
  THEME_MAX: 32,
  APP_VERSION_MAX: 32,
  TITLE_MAX: 160,
  CATEGORY_MAX: 64,
  CATEGORY_REGEX: /^[a-zA-Z0-9_-]+$/,
  DOC_URL_MAX: 500,
  DOC_URL_REGEX: /^https:\/\/(docs|drive)\.google\.com\/.*$/,
  GOOGLE_DOC_ID_MAX: 128,
  SUBJECT_BREAKDOWN_MAX: 20,
  RAPID_FIRE_MAX: 30,
  PRACTICE_ANSWERS_MAX: 5000,
  MASTERY_STATS_MAX: 500,
  VAULT_MAX: 2000,
  BOOKMARKS_MAX: 2000,
} as const;

export interface StudyStats {
  attempted: number;
  correct: number;
  wrong: number;
}

export interface SubjectBreakdownItem {
  key: string;
  name: string;
  icon: string;
  attempted: number;
  correct: number;
  accuracy: number;
}

export interface UserStudyPayload {
  displayName: string;
  phone?: string;
  stats: StudyStats;
  subjectBreakdown?: SubjectBreakdownItem[];
  practiceAnswers?: Record<string, unknown>;
  masteryStats?: Record<string, unknown>;
  rapidFireHistory?: Array<Record<string, unknown>>;
  wrongVault?: Record<string, unknown>;
  bookmarks?: Record<string, unknown>;
  removedVaultIds?: string[];
  removedBookmarkIds?: string[];
  streak?: number;
  theme?: string;
  isPublicLeaderboard?: boolean;
}

export interface CloudUserRecord {
  uid: string;
  displayName: string;
  email: string;
  phone: string;
  role: 'student' | 'admin';
  stats: StudyStats;
  subjectBreakdown: SubjectBreakdownItem[];
  practiceAnswers: Record<string, unknown>;
  masteryStats: Record<string, unknown>;
  rapidFireHistory: Array<Record<string, unknown>>;
  wrongVault: Record<string, unknown>;
  bookmarks: Record<string, unknown>;
  wrongVaultCount: number;
  bookmarksCount: number;
  streak: number;
  theme: string;
}

export interface LeaderboardEntry {
  uid: string;
  displayName: string;
  attempted: number;
  correct: number;
  accuracy: number;
  streak: number;
  isPublic: boolean;
}

export interface SharedDocRecord {
  docId: string;
  ownerId: string;
  ownerName: string;
  title: string;
  category: string;
  docUrl: string;
  googleDocId: string;
  questionCount: number;
  isPublic: boolean;
  status: 'active' | 'archived';
}

export interface RegisteredStudentRecord {
  uid: string;
  displayName: string;
  email: string;
  phone: string;
  role: 'student' | 'admin';
  attempted: number;
  correct: number;
  appVersion: string;
}

function clampInt(val: unknown, min: number, max: number): number {
  const n = Math.floor(Number(val) || 0);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function sanitizeString(val: unknown, maxLen: number, fallback = ''): string {
  const s = String(val ?? fallback).trim();
  if (!s) return fallback.slice(0, maxLen);
  return s.slice(0, maxLen);
}

function sanitizePhone(val: unknown): string {
  const digits = String(val ?? '').replace(/\D/g, '').slice(0, BLUEPRINT_LIMITS.PHONE_MAX);
  return BLUEPRINT_LIMITS.PHONE_REGEX.test(digits) ? digits : '';
}

function stripUndefinedDeep(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === undefined) return undefined;
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value) {
      const cleaned = stripUndefinedDeep(item, depth + 1);
      if (cleaned !== undefined) out.push(cleaned);
    }
    return out;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!k) continue;
      const cleaned = stripUndefinedDeep(v, depth + 1);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  }
  return String(value);
}

function truncateMap<T extends Record<string, unknown>>(
  raw: unknown,
  maxEntries: number
): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = Object.entries(raw as T).slice(0, maxEntries);
  const out: Record<string, unknown> = {};
  for (const [k, v] of entries) {
    if (k && k.length <= 128 && v !== undefined) {
      const cleaned = stripUndefinedDeep(v);
      if (cleaned !== undefined) {
        out[k] = cleaned;
      }
    }
  }
  return out;
}

function sanitizePracticeAnswersMap(
  raw: unknown,
  maxEntries: number
): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = Object.entries(raw as Record<string, unknown>);
  // Keep most recent entries if exceeding limit
  const sliced = entries.length > maxEntries ? entries.slice(-maxEntries) : entries;
  const out: Record<string, number> = {};
  for (const [k, v] of sliced) {
    if (!k || k.length > 128) continue;
    const n = Number(v);
    if (Number.isInteger(n) && n >= 0 && n <= 20) {
      out[k] = n;
    }
  }
  return out;
}

function sanitizeStats(raw?: Partial<StudyStats>): StudyStats {
  const attempted = clampInt(raw?.attempted, 0, 1000000);
  const correct = clampInt(raw?.correct, 0, attempted);
  const wrong = clampInt(raw?.wrong, 0, attempted);
  return { attempted, correct, wrong };
}

function sanitizeArrayOfMaps(
  raw: unknown,
  maxItems: number
): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  const cleaned: Array<Record<string, unknown>> = [];
  for (const item of raw) {
    if (cleaned.length >= maxItems) break;
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const cleanObj = stripUndefinedDeep(item);
      if (cleanObj && typeof cleanObj === 'object' && !Array.isArray(cleanObj)) {
        cleaned.push(cleanObj as Record<string, unknown>);
      }
    }
  }
  return cleaned;
}

export function sanitizeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, BLUEPRINT_LIMITS.ID_MAX);
  return cleaned.length > 0 ? cleaned : `doc_${Date.now()}`;
}

export async function saveAllUserDataToCloud(
  user: User,
  input: UserStudyPayload
): Promise<void> {
  if (!user.uid || !user.email || !user.emailVerified) {
    throw new Error('Verified Google account is required to sync data to Firebase.');
  }
  if (!BLUEPRINT_LIMITS.ID_REGEX.test(user.uid)) {
    throw new Error('Invalid Firebase UID format.');
  }

  const uid = user.uid;
  const userPath = `users/${uid}`;
  const leaderboardPath = `leaderboard/${uid}`;
  const studentPath = `registered_students/${uid}`;

  const userRef = doc(db, 'users', uid);
  const leaderboardRef = doc(db, 'leaderboard', uid);
  const studentRef = doc(db, 'registered_students', uid);

  let userSnap;
  let lbSnap;
  let studentSnap;

  try {
    [userSnap, lbSnap, studentSnap] = await Promise.all([
      getDoc(userRef),
      getDoc(leaderboardRef),
      getDoc(studentRef),
    ]);
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      console.warn('[Firestore] Offline during cloud save pre-read; local progress preserved.');
      return;
    }
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  const existingData = userSnap.exists() ? (userSnap.data() as Record<string, unknown>) : null;

  const isAdmin = isUserBootstrapAdmin(user);
  const displayName = sanitizeString(
    input.displayName || (existingData?.displayName as string) || user.displayName || user.email.split('@')[0],
    BLUEPRINT_LIMITS.DISPLAY_NAME_MAX,
    'विद्यार्थी'
  );
  const email = sanitizeString(user.email, BLUEPRINT_LIMITS.EMAIL_MAX);
  const phone = sanitizePhone(input.phone || (existingData?.phone as string) || '');

  // NON-DESTRUCTIVE UNION MERGE with existing cloud data so a fresh install/reinstall NEVER wipes cloud history
  const existingPractice = sanitizePracticeAnswersMap(
    existingData?.practiceAnswers,
    BLUEPRINT_LIMITS.PRACTICE_ANSWERS_MAX
  );
  const incomingPractice = sanitizePracticeAnswersMap(
    input.practiceAnswers,
    BLUEPRINT_LIMITS.PRACTICE_ANSWERS_MAX
  );
  const practiceAnswers = sanitizePracticeAnswersMap(
    { ...existingPractice, ...incomingPractice },
    BLUEPRINT_LIMITS.PRACTICE_ANSWERS_MAX
  );

  const existingMastery = truncateMap(
    existingData?.masteryStats,
    BLUEPRINT_LIMITS.MASTERY_STATS_MAX
  );
  const incomingMastery = truncateMap(
    input.masteryStats,
    BLUEPRINT_LIMITS.MASTERY_STATS_MAX
  );
  const mergedMasteryRaw: Record<string, unknown> = { ...existingMastery };
  for (const [k, v] of Object.entries(incomingMastery)) {
    const prev = mergedMasteryRaw[k] as Record<string, unknown> | undefined;
    const cur = v as Record<string, unknown> | undefined;
    if (prev && cur && typeof prev === 'object' && typeof cur === 'object') {
      const prevTotal = Number(prev.totalAttempted ?? prev.total ?? 0);
      const curTotal = Number(cur.totalAttempted ?? cur.total ?? 0);
      const bestTotal = Math.max(prevTotal, curTotal);
      const bestCorrect = Math.min(bestTotal, Math.max(Number(prev.correct ?? 0), Number(cur.correct ?? 0)));
      mergedMasteryRaw[k] = { total: bestTotal, totalAttempted: bestTotal, correct: bestCorrect };
    } else {
      mergedMasteryRaw[k] = v;
    }
  }
  const masteryStats = truncateMap(mergedMasteryRaw, BLUEPRINT_LIMITS.MASTERY_STATS_MAX);

  const removedVaultSet = new Set(Array.isArray(input.removedVaultIds) ? input.removedVaultIds : []);
  const removedBookmarkSet = new Set(Array.isArray(input.removedBookmarkIds) ? input.removedBookmarkIds : []);

  const existingWrongVault = truncateMap(existingData?.wrongVault, BLUEPRINT_LIMITS.VAULT_MAX);
  const incomingWrongVault = truncateMap(input.wrongVault, BLUEPRINT_LIMITS.VAULT_MAX);
  const mergedWrongVaultRaw: Record<string, unknown> = { ...existingWrongVault, ...incomingWrongVault };
  for (const rid of removedVaultSet) {
    delete mergedWrongVaultRaw[rid];
  }
  let wrongVault = truncateMap(mergedWrongVaultRaw, BLUEPRINT_LIMITS.VAULT_MAX);

  const existingBookmarks = truncateMap(existingData?.bookmarks, BLUEPRINT_LIMITS.BOOKMARKS_MAX);
  const incomingBookmarks = truncateMap(input.bookmarks, BLUEPRINT_LIMITS.BOOKMARKS_MAX);
  const mergedBookmarksRaw: Record<string, unknown> = { ...existingBookmarks, ...incomingBookmarks };
  for (const rid of removedBookmarkSet) {
    delete mergedBookmarksRaw[rid];
  }
  let bookmarks = truncateMap(mergedBookmarksRaw, BLUEPRINT_LIMITS.BOOKMARKS_MAX);

  const existingStats = sanitizeStats(existingData?.stats as Partial<StudyStats> | undefined);
  const incomingStats = sanitizeStats(input.stats);
  const mergedAttempted = clampInt(
    Math.max(existingStats.attempted, incomingStats.attempted, Object.keys(practiceAnswers).length),
    0,
    1000000
  );
  const mergedCorrect = clampInt(
    Math.max(existingStats.correct, incomingStats.correct),
    0,
    mergedAttempted
  );
  const mergedWrong = clampInt(
    Math.max(existingStats.wrong, incomingStats.wrong),
    0,
    mergedAttempted
  );
  const stats: StudyStats = {
    attempted: mergedAttempted,
    correct: mergedCorrect,
    wrong: mergedWrong,
  };
  const accuracy =
    stats.attempted > 0
      ? clampInt(Math.round((stats.correct / stats.attempted) * 100), 0, 100)
      : 0;
  const streak = clampInt(
    Math.max(Number(existingData?.streak || 0), Number(input.streak || 0)),
    0,
    10000
  );
  const theme = sanitizeString(input.theme || (existingData?.theme as string) || 'light', BLUEPRINT_LIMITS.THEME_MAX, 'light');

  const existingBreakdown = sanitizeArrayOfMaps(
    existingData?.subjectBreakdown,
    BLUEPRINT_LIMITS.SUBJECT_BREAKDOWN_MAX
  );
  const incomingBreakdown = sanitizeArrayOfMaps(
    input.subjectBreakdown,
    BLUEPRINT_LIMITS.SUBJECT_BREAKDOWN_MAX
  );
  const subjectBreakdown = incomingBreakdown.length >= existingBreakdown.length ? incomingBreakdown : existingBreakdown;

  const existingRf = sanitizeArrayOfMaps(existingData?.rapidFireHistory, BLUEPRINT_LIMITS.RAPID_FIRE_MAX);
  const incomingRf = sanitizeArrayOfMaps(input.rapidFireHistory, BLUEPRINT_LIMITS.RAPID_FIRE_MAX);
  const rfSeen = new Set<string>();
  const mergedRf: Array<Record<string, unknown>> = [];
  for (const item of [...incomingRf, ...existingRf]) {
    if (mergedRf.length >= BLUEPRINT_LIMITS.RAPID_FIRE_MAX) break;
    const key = String(item.id || `${item.date || ''}_${item.time || ''}_${item.score || ''}`);
    if (rfSeen.has(key)) continue;
    rfSeen.add(key);
    mergedRf.push(item);
  }
  let rapidFireHistory = mergedRf;

  // Enforce Firestore 1 MiB single-document safety ceiling while always prioritizing practiceAnswers
  const approxPayloadBytes = () =>
    JSON.stringify({
      practiceAnswers,
      masteryStats,
      wrongVault,
      bookmarks,
      subjectBreakdown,
      rapidFireHistory,
    }).length * 2;
  if (approxPayloadBytes() > 620000) {
    rapidFireHistory = rapidFireHistory.slice(0, 10).map((r) => {
      const copy = { ...r };
      delete copy.questionDetails;
      return copy;
    });
  }
  if (approxPayloadBytes() > 620000) {
    wrongVault = truncateMap(wrongVault, 200);
    bookmarks = truncateMap(bookmarks, 200);
  }
  if (approxPayloadBytes() > 620000) {
    wrongVault = truncateMap(wrongVault, 50);
    bookmarks = truncateMap(bookmarks, 50);
    rapidFireHistory = rapidFireHistory.slice(0, 5);
  }

  const wrongVaultCount = clampInt(
    Object.keys(wrongVault).length,
    0,
    BLUEPRINT_LIMITS.VAULT_MAX
  );
  const bookmarksCount = clampInt(
    Object.keys(bookmarks).length,
    0,
    BLUEPRINT_LIMITS.BOOKMARKS_MAX
  );

  const batch = writeBatch(db);
  const nowTs = serverTimestamp();

  // 1. Private User Profile & Full Progress (/users/{uid})
  if (!userSnap.exists()) {
    batch.set(userRef, {
      uid,
      displayName,
      email,
      phone,
      role: isAdmin ? 'admin' : 'student',
      stats,
      subjectBreakdown,
      practiceAnswers,
      masteryStats,
      rapidFireHistory,
      wrongVault,
      bookmarks,
      wrongVaultCount,
      bookmarksCount,
      streak,
      theme,
      createdAt: nowTs,
      updatedAt: nowTs,
    });
  } else {
    batch.update(userRef, {
      displayName,
      phone,
      stats,
      subjectBreakdown,
      practiceAnswers,
      masteryStats,
      rapidFireHistory,
      wrongVault,
      bookmarks,
      wrongVaultCount,
      bookmarksCount,
      streak,
      theme,
      updatedAt: nowTs,
    });
  }

  // 2. Public Non-PII Leaderboard (/leaderboard/{uid})
  const isPublic = input.isPublicLeaderboard !== false;
  if (!lbSnap.exists()) {
    batch.set(leaderboardRef, {
      uid,
      displayName,
      attempted: stats.attempted,
      correct: stats.correct,
      accuracy,
      streak,
      isPublic,
      createdAt: nowTs,
      updatedAt: nowTs,
    });
  } else {
    batch.update(leaderboardRef, {
      displayName,
      attempted: stats.attempted,
      correct: stats.correct,
      accuracy,
      streak,
      isPublic,
      updatedAt: nowTs,
    });
  }

  // 3. Registered Student Activity (/registered_students/{uid})
  const appVersion = sanitizeString('7.1.0', BLUEPRINT_LIMITS.APP_VERSION_MAX);
  if (!studentSnap.exists()) {
    batch.set(studentRef, {
      uid,
      displayName,
      email,
      phone,
      role: isAdmin ? 'admin' : 'student',
      attempted: stats.attempted,
      correct: stats.correct,
      appVersion,
      createdAt: nowTs,
      lastActive: nowTs,
    });
  } else {
    batch.update(studentRef, {
      displayName,
      phone,
      attempted: stats.attempted,
      correct: stats.correct,
      appVersion,
      lastActive: nowTs,
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      console.warn('[Firestore] Offline during cloud batch commit; local progress preserved.');
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `${userPath},${leaderboardPath},${studentPath}`);
  }
}

export async function restoreUserDataFromCloud(
  user: User
): Promise<CloudUserRecord | null> {
  const userPath = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data.uid || user.uid),
      displayName: String(data.displayName || user.displayName || 'विद्यार्थी'),
      email: String(data.email || user.email || ''),
      phone: String(data.phone || ''),
      role: data.role === 'admin' ? 'admin' : 'student',
      stats: sanitizeStats(data.stats),
      subjectBreakdown: Array.isArray(data.subjectBreakdown) ? data.subjectBreakdown : [],
      practiceAnswers:
        data.practiceAnswers && typeof data.practiceAnswers === 'object'
          ? (data.practiceAnswers as Record<string, unknown>)
          : {},
      masteryStats:
        data.masteryStats && typeof data.masteryStats === 'object'
          ? (data.masteryStats as Record<string, unknown>)
          : {},
      rapidFireHistory: Array.isArray(data.rapidFireHistory) ? data.rapidFireHistory : [],
      wrongVault:
        data.wrongVault && typeof data.wrongVault === 'object'
          ? (data.wrongVault as Record<string, unknown>)
          : {},
      bookmarks:
        data.bookmarks && typeof data.bookmarks === 'object'
          ? (data.bookmarks as Record<string, unknown>)
          : {},
      wrongVaultCount: Number(data.wrongVaultCount || 0),
      bookmarksCount: Number(data.bookmarksCount || 0),
      streak: Number(data.streak || 0),
      theme: String(data.theme || 'light'),
    };
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      console.warn('[Firestore] Client is offline; using local study data until reconnected.');
      return null;
    }
    handleFirestoreError(error, OperationType.GET, userPath);
  }
}

export function subscribeToUserCloudData(
  user: User,
  onData: (record: CloudUserRecord | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const userPath = `users/${user.uid}`;
  return onSnapshot(
    doc(db, 'users', user.uid),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const data = snap.data();
      onData({
        uid: String(data.uid || user.uid),
        displayName: String(data.displayName || user.displayName || 'विद्यार्थी'),
        email: String(data.email || user.email || ''),
        phone: String(data.phone || ''),
        role: data.role === 'admin' ? 'admin' : 'student',
        stats: sanitizeStats(data.stats),
        subjectBreakdown: Array.isArray(data.subjectBreakdown) ? data.subjectBreakdown : [],
        practiceAnswers:
          data.practiceAnswers && typeof data.practiceAnswers === 'object'
            ? (data.practiceAnswers as Record<string, unknown>)
            : {},
        masteryStats:
          data.masteryStats && typeof data.masteryStats === 'object'
            ? (data.masteryStats as Record<string, unknown>)
            : {},
        rapidFireHistory: Array.isArray(data.rapidFireHistory) ? data.rapidFireHistory : [],
        wrongVault:
          data.wrongVault && typeof data.wrongVault === 'object'
            ? (data.wrongVault as Record<string, unknown>)
            : {},
        bookmarks:
          data.bookmarks && typeof data.bookmarks === 'object'
            ? (data.bookmarks as Record<string, unknown>)
            : {},
        wrongVaultCount: Number(data.wrongVaultCount || 0),
        bookmarksCount: Number(data.bookmarksCount || 0),
        streak: Number(data.streak || 0),
        theme: String(data.theme || 'light'),
      });
    },
    (error) => {
      if (isOfflineFirestoreError(error)) {
        console.warn('[Firestore] Realtime listener paused while offline.');
        return;
      }
      try {
        handleFirestoreError(error, OperationType.GET, userPath);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function fetchCloudLeaderboard(user?: User | null): Promise<LeaderboardEntry[]> {
  if (!user) return [];
  const path = 'leaderboard';
  try {
    const q = isUserBootstrapAdmin(user)
      ? query(collection(db, path), limit(200))
      : query(collection(db, path), where('uid', '==', user.uid), limit(1));
    let snap;
    try {
      snap = await getDocsFromServer(q);
    } catch (serverErr) {
      if (isOfflineFirestoreError(serverErr)) {
        snap = await getDocs(q);
      } else {
        throw serverErr;
      }
    }
    const entries: LeaderboardEntry[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      entries.push({
        uid: String(d.uid || docSnap.id),
        displayName: String(d.displayName || 'विद्यार्थी'),
        attempted: Number(d.attempted || 0),
        correct: Number(d.correct || 0),
        accuracy: Number(d.accuracy || 0),
        streak: Number(d.streak || 0),
        isPublic: Boolean(d.isPublic),
      });
    });
    entries.sort((a, b) => b.correct - a.correct || b.accuracy - a.accuracy || b.attempted - a.attempted);
    return entries;
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      console.warn('[Firestore] Offline while loading leaderboard.');
      return [];
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchRegisteredStudents(
  user: User
): Promise<RegisteredStudentRecord[]> {
  const path = 'registered_students';
  try {
    const q = isUserBootstrapAdmin(user)
      ? query(collection(db, path), limit(200))
      : query(collection(db, path), where('uid', '==', user.uid), limit(1));
    let snap;
    try {
      snap = await getDocsFromServer(q);
    } catch (serverErr) {
      if (isOfflineFirestoreError(serverErr)) {
        snap = await getDocs(q);
      } else {
        throw serverErr;
      }
    }
    const list: RegisteredStudentRecord[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      list.push({
        uid: String(d.uid || docSnap.id),
        displayName: String(d.displayName || 'विद्यार्थी'),
        email: String(d.email || ''),
        phone: String(d.phone || ''),
        role: d.role === 'admin' ? 'admin' : 'student',
        attempted: Number(d.attempted || 0),
        correct: Number(d.correct || 0),
        appVersion: String(d.appVersion || ''),
      });
    });
    return list;
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      console.warn('[Firestore] Offline while loading registered students.');
      return [];
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllUsersForAdmin(
  user: User
): Promise<RegisteredStudentRecord[]> {
  if (!isUserBootstrapAdmin(user)) return [];
  const path = 'users';
  try {
    const q = query(collection(db, path), limit(200));
    let snap;
    try {
      snap = await getDocsFromServer(q);
    } catch (serverErr) {
      if (isOfflineFirestoreError(serverErr)) {
        snap = await getDocs(q);
      } else {
        throw serverErr;
      }
    }
    const list: RegisteredStudentRecord[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const statsObj = (d.stats && typeof d.stats === 'object') ? (d.stats as Record<string, unknown>) : {};
      const attempted = Math.max(0, Number(statsObj.attempted || 0));
      const correct = Math.min(attempted, Math.max(0, Number(statsObj.correct || 0)));
      list.push({
        uid: String(d.uid || docSnap.id),
        displayName: String(d.displayName || 'विद्यार्थी'),
        email: String(d.email || ''),
        phone: String(d.phone || ''),
        role: d.role === 'admin' ? 'admin' : 'student',
        attempted,
        correct,
        appVersion: '',
      });
    });
    return list;
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      console.warn('[Firestore] Offline while loading admin users directory.');
      return [];
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveSharedDocToCloud(
  user: User,
  input: {
    docId?: string;
    title: string;
    category: string;
    docUrl: string;
    googleDocId: string;
    questionCount: number;
    isPublic?: boolean;
  }
): Promise<SharedDocRecord> {
  if (!user.uid || !user.emailVerified) {
    throw new Error('Verified Google account required to save shared docs.');
  }

  const googleDocId = sanitizeString(
    input.googleDocId.replace(/[^a-zA-Z0-9_-]/g, ''),
    BLUEPRINT_LIMITS.GOOGLE_DOC_ID_MAX
  );
  if (googleDocId.length < 5) {
    throw new Error('Invalid Google Document ID.');
  }

  const docUrl = sanitizeString(input.docUrl, BLUEPRINT_LIMITS.DOC_URL_MAX);
  if (!BLUEPRINT_LIMITS.DOC_URL_REGEX.test(docUrl)) {
    throw new Error('URL must be a valid https://docs.google.com/ or https://drive.google.com/ link.');
  }

  const category = sanitizeString(
    input.category.replace(/[^a-zA-Z0-9_-]/g, '_'),
    BLUEPRINT_LIMITS.CATEGORY_MAX,
    'national_ca'
  );
  const docId = sanitizeDocId(input.docId || `${category}_${googleDocId.slice(0, 24)}`);
  const path = `shared_docs/${docId}`;
  const docRef = doc(db, 'shared_docs', docId);

  let existingSnap;
  try {
    existingSnap = await getDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  const title = sanitizeString(input.title, BLUEPRINT_LIMITS.TITLE_MAX, 'Google Doc Notes');
  const ownerName = sanitizeString(
    user.displayName || user.email?.split('@')[0] || 'विद्यार्थी',
    BLUEPRINT_LIMITS.DISPLAY_NAME_MAX
  );
  const questionCount = clampInt(input.questionCount, 0, 100000);
  const isPublic = input.isPublic ?? isUserBootstrapAdmin(user);

  if (!existingSnap.exists()) {
    try {
      await setDoc(docRef, {
        docId,
        ownerId: user.uid,
        ownerName,
        title,
        category,
        docUrl,
        googleDocId,
        questionCount,
        isPublic,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(docRef, {
        title,
        category,
        docUrl,
        googleDocId,
        questionCount,
        isPublic,
        status: 'active',
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  return {
    docId,
    ownerId: user.uid,
    ownerName,
    title,
    category,
    docUrl,
    googleDocId,
    questionCount,
    isPublic,
    status: 'active',
  };
}

export async function fetchSharedDocsFromCloud(user: User): Promise<SharedDocRecord[]> {
  const path = 'shared_docs';
  try {
    const ownedQuery = query(
      collection(db, path),
      where('ownerId', '==', user.uid),
      limit(50)
    );
    const publicQuery = query(
      collection(db, path),
      where('isPublic', '==', true),
      limit(50)
    );

    const [ownedSnap, publicSnap] = await Promise.all([
      getDocs(ownedQuery),
      getDocs(publicQuery),
    ]);

    const merged = new Map<string, SharedDocRecord>();
    const ingest = (docSnap: { id: string; data: () => Record<string, unknown> }) => {
      const d = docSnap.data();
      merged.set(docSnap.id, {
        docId: String(d.docId || docSnap.id),
        ownerId: String(d.ownerId || ''),
        ownerName: String(d.ownerName || ''),
        title: String(d.title || 'Untitled Doc'),
        category: String(d.category || 'national_ca'),
        docUrl: String(d.docUrl || ''),
        googleDocId: String(d.googleDocId || ''),
        questionCount: Number(d.questionCount || 0),
        isPublic: Boolean(d.isPublic),
        status: d.status === 'archived' ? 'archived' : 'active',
      });
    };

    ownedSnap.forEach(ingest);
    publicSnap.forEach(ingest);

    return Array.from(merged.values());
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      console.warn('[Firestore] Offline while loading shared docs.');
      return [];
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteSharedDocFromCloud(docId: string): Promise<void> {
  const safeId = sanitizeDocId(docId);
  const path = `shared_docs/${safeId}`;
  try {
    await deleteDoc(doc(db, 'shared_docs', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
