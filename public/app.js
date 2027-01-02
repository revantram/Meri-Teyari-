/**
 * "मेरी तैयारी (MCQ Prep)" - Core Application Controller
 * High-performance, offline-first, iOS 18 Liquid Glass engine
 */

(function () {
  'use strict';

  // Persistence Keys
  const STORAGE_KEYS = {
    THEME: 'mt_theme',
    DB: 'mt_database_v2',
    STREAK: 'mt_streak_info',
    VAULT: 'mt_wrong_vault',
    BOOKMARKS: 'mt_bookmarks',
    MASTERY: 'mt_mastery_stats',
    GEMINI_KEY: 'mt_gemini_api_key',
    PRACTICE_ANSWERS: 'mt_practice_answers',
    RAPID_FIRE_SUBJECTS: 'mt_rapid_fire_subjects',
    RAPID_FIRE_HISTORY: 'mt_rapid_fire_history',
    USER_STATS: 'mt_user_stats',
    USER_PROFILE: 'mt_user_profile',
    QUIZ_SOUND: 'mt_quiz_sound'
  };

  const DEFAULT_RAPID_FIRE_SUBJECTS = {
    national_ca: true,
    rajasthan_ca: true,
    geography: true,
    history: true,
    art_culture: true,
    polity: true,
    science: true,
    computer: true,
    lsa_master: true,
    lsa_anatomy: true,
    lsa_physiology: true,
    lsa_management: true,
    lsa_breeding: true,
    lsa_nutrition: true,
    lsa_pharmacology: true,
    lsa_extension: true,
    lsa_medicine: true,
    lsa_surgery: true,
    lsa_gynaecology: true
  };

  const DEFAULT_GEMINI_KEY = "";

  // Unified App Version & Admin Verification Constants
  const APP_VERSION = '7.4.90';
  const APP_BUILD_CODE = 74900;

  // Reopen-only smart question ordering state:
  // _sessionPriorSolvedIds holds IDs solved BEFORE this app launch (moved to bottom on reopen).
  // _solvedInCurrentLaunch holds IDs solved DURING this app launch (kept in place until app restarts).
  const _sessionPriorSolvedIds = new Set();
  const _solvedInCurrentLaunch = new Set();

  function snapshotPriorSolvedIds(answersMap) {
    if (!answersMap || typeof answersMap !== 'object') return;
    const keys = Object.keys(answersMap);
    for (let i = 0; i < keys.length; i++) {
      const id = String(keys[i]);
      if (!_solvedInCurrentLaunch.has(id)) {
        _sessionPriorSolvedIds.add(id);
      }
    }
  }

  // जाँच बाकी (hold_for_review) प्रश्न test/quiz में नहीं आएँगे — admin review
  // सूची में रहेंगे। Data में प्रश्न हटाया नहीं गया है, सिर्फ़ दिखाया नहीं जाएगा।
  function isHeldForReview(q) {
    return !!(q && q.hold_for_review);
  }
  function excludeHeldQuestions(questions) {
    return Array.isArray(questions) ? questions.filter((q) => !isHeldForReview(q)) : questions;
  }

  function shuffleQuestionsArray(list) {
    if (!Array.isArray(list)) return [];
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function orderQuestionsUnsolvedFirstOnReopen(questions) {
    if (!Array.isArray(questions) || questions.length <= 1) {
      return { ordered: Array.isArray(questions) ? questions.slice() : [], splitIndex: -1, priorSolvedCount: 0, shuffled: true };
    }
    if (_sessionPriorSolvedIds.size === 0) {
      return { ordered: shuffleQuestionsArray(questions), splitIndex: -1, priorSolvedCount: 0, shuffled: true };
    }
    const unsolvedTop = [];
    const solvedBottom = [];
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q) continue;
      if (q.id && _sessionPriorSolvedIds.has(String(q.id))) {
        solvedBottom.push(q);
      } else {
        unsolvedTop.push(q);
      }
    }
    if (unsolvedTop.length === 0 || solvedBottom.length === 0) {
      return { ordered: shuffleQuestionsArray(questions), splitIndex: -1, priorSolvedCount: solvedBottom.length, shuffled: true };
    }
    const shufTop = shuffleQuestionsArray(unsolvedTop);
    const shufBottom = shuffleQuestionsArray(solvedBottom);
    return {
      ordered: shufTop.concat(shufBottom),
      splitIndex: shufTop.length,
      priorSolvedCount: shufBottom.length,
      shuffled: true
    };
  }

  function buildTopicIconBtnHtml(isDl, isSolved, section, subjKey, chId, sizeLabel) {
    if (isDl || isSolved) {
      const action = section === 'rajasthan_gk' ? 'open-gk-chapter' : 'open-subject-chapter';
      const attrKey = section === 'rajasthan_gk' ? `data-subcat="${subjKey}"` : `data-subject-id="${subjKey}"`;
      const titleText = isSolved ? 'हल किया गया • खोलें' : 'डाउनलोड पूर्ण • खोलें';
      return `
        <button type="button" class="topic-dl-btn downloaded${isSolved ? ' is-solved' : ''}" data-action="${action}" ${attrKey} data-chapter-id="${chId}" title="${titleText}" aria-label="${titleText}">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
        </button>
      `;
    }
    const attrKey = section === 'rajasthan_gk' ? `data-subcat="${subjKey}"` : `data-subject-id="${subjKey}"`;
    return `
      <button type="button" class="topic-dl-btn" data-action="download-topic" data-section="${section}" ${attrKey} data-chapter-id="${chId}" title="डाउनलोड करें (${sizeLabel})" aria-label="डाउनलोड करें (${sizeLabel})">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
          <polyline points="7 10 12 15 17 10"></polyline>
          <line x1="12" y1="15" x2="12" y2="3"></line>
        </svg>
      </button>
    `;
  }
  const ADMIN_VERIFIED_EMAIL = 'revantrambhati@gmail.com';
  const ADMIN_VERIFIED_PHONE = '8696663615';
  const EXPLICIT_LOGOUT_KEY = 'mt_explicit_logout';
  const PENDING_ADMIN_PHONE_KEY = 'mt_pending_admin_phone';

  function getNativeAndroidBridge() {
    if (window.AndroidNative) return window.AndroidNative;
    if (window.AndroidInterface) return window.AndroidInterface;
    return null;
  }

  function getNativeFirebaseUserObj() {
    try {
      const bridge = getNativeAndroidBridge();
      if (!bridge || typeof bridge.getNativeFirebaseUser !== 'function') return null;
      const raw = bridge.getNativeFirebaseUser();
      if (!raw || typeof raw !== 'string' || !raw.trim().startsWith('{')) return null;
      const parsed = JSON.parse(raw);
      return (parsed && parsed.uid && parsed.email) ? parsed : null;
    } catch (e) {
      return null;
    }
  }

  // State
  const AppState = {
    theme: 'light',
    quizSoundEnabled: true,
    currentTab: 'tab-ca',
    streakDays: 6,
    lastPracticeDate: null,
    db: null, // Initialized from localStorage or window.INITIAL_DATA
    
    // Current Affairs Category & Calendar State (Always start at Main Home Hub!)
    currentCaCategory: 'national_ca', // 'national_ca' or 'rajasthan_ca'
    isInsideCaDetail: false,
    activeCaDateKey: null,
    isInsideGkDetail: false,
    isInsideSubjectDetail: false,
    activeSubjectId: null,
    activeGkSubcategory: 'geography',
    
    // Quiz Workspace State
    activeContext: {
      type: 'ca', // 'ca', 'gk', 'lsa', 'vault', 'bookmarks', 'mega', 'rapid_fire', 'custom_test'
      subCategory: 'national_ca',
      dateKey: null,
      chapterId: null,
      title: '',
      questions: []
    },
    quizView: 'mcq', // 'mcq' or 'oneliner'
    quizMode: 'practice', // 'practice' or 'exam'
    
    // Practice & Exam Tracking
    practiceAnswers: {}, // qId -> selectedOptionIdx (persistent chapter practice)
    sessionAnswers: {}, // qId -> selectedOptionIdx (isolated test session for rapid_fire, custom_test, vault, etc.)
    examAnswers: {}, // qId -> selectedOptionIdx (isolated exam mode)
    examTimeRemaining: 0,
    examTimerId: null,
    
    // Vault & Bookmarks
    wrongVault: {}, // qId -> { questionObj, userWrongIdx, timestamp }
    rapidFireHistory: [], // Array of { id, type, title, date, time, total, correct, wrong, skipped, accuracy, score, subjects, questionDetails }
    userStats: { attempted: 0, correct: 0, wrong: 0 },
    rapidFirePrefs: { ...DEFAULT_RAPID_FIRE_SUBJECTS },
    bookmarks: {}, // qId -> questionObj
    masteryStats: {} // dateKey/chapterId -> { totalAttempted, correct }
  };

  // DOM Elements
  const DOM = {};

  // Verified Google Sign-In in-memory pending state (Step 1 -> Step 2)
  let pendingVerifiedGoogleAuth = null;
  let activeHistoryDetailRecord = null;
  let activeHistoryDetailFilter = 'all';

  // =========================================================================
  // 3-TIER PERSISTENT SESSION STORE (Android SharedPreferences + localStorage + IndexedDB)
  // =========================================================================
  const MT_SessionStore = {
    DB_NAME: 'mt_session_db',
    STORE_NAME: 'session',
    KEY: 'current_user',

    _openIdb() {
      return new Promise((resolve) => {
        if (typeof indexedDB === 'undefined') return resolve(null);
        try {
          const req = indexedDB.open(this.DB_NAME, 1);
          req.onupgradeneeded = (ev) => {
            const db = ev.target.result;
            if (!db.objectStoreNames.contains(this.STORE_NAME)) {
              db.createObjectStore(this.STORE_NAME);
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (e) {
          resolve(null);
        }
      });
    },

    async save(profile) {
      if (!profile || !profile.email) return;
      const jsonStr = JSON.stringify(profile);
      try {
        localStorage.setItem(STORAGE_KEYS.USER_PROFILE, jsonStr);
        localStorage.setItem('mt_first_launch_done', 'true');
        localStorage.removeItem(EXPLICIT_LOGOUT_KEY);
      } catch (e) {}

      try {
        if (window.AndroidNative && typeof window.AndroidNative.saveUserSession === 'function') {
          window.AndroidNative.saveUserSession(jsonStr);
        } else if (window.AndroidInterface && typeof window.AndroidInterface.saveUserSession === 'function') {
          window.AndroidInterface.saveUserSession(jsonStr);
        }
      } catch (e) {}

      try {
        const db = await this._openIdb();
        if (db) {
          await new Promise((resolve) => {
            const tx = db.transaction(this.STORE_NAME, 'readwrite');
            tx.objectStore(this.STORE_NAME).put(profile, this.KEY);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          });
          db.close();
        }
      } catch (e) {}
    },

    async load() {
      // 1. Android Native SharedPreferences (most durable across APK restarts)
      try {
        let nativeStr = '';
        if (window.AndroidNative && typeof window.AndroidNative.loadUserSession === 'function') {
          nativeStr = window.AndroidNative.loadUserSession() || '';
        } else if (window.AndroidInterface && typeof window.AndroidInterface.loadUserSession === 'function') {
          nativeStr = window.AndroidInterface.loadUserSession() || '';
        }
        if (nativeStr && nativeStr.trim().startsWith('{')) {
          const parsed = JSON.parse(nativeStr);
          if (parsed && parsed.email) return parsed;
        }
      } catch (e) {}

      // 2. localStorage
      try {
        const lsStr = localStorage.getItem(STORAGE_KEYS.USER_PROFILE);
        if (lsStr && lsStr.trim().startsWith('{')) {
          const parsed = JSON.parse(lsStr);
          if (parsed && parsed.email) return parsed;
        }
      } catch (e) {}

      // 3. IndexedDB fallback
      try {
        const db = await this._openIdb();
        if (db) {
          const val = await new Promise((resolve) => {
            const tx = db.transaction(this.STORE_NAME, 'readonly');
            const req = tx.objectStore(this.STORE_NAME).get(this.KEY);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
          });
          db.close();
          if (val && val.email) return val;
        }
      } catch (e) {}

      return null;
    },

    async clear() {
      try {
        localStorage.removeItem(STORAGE_KEYS.USER_PROFILE);
        localStorage.removeItem('mt_admin_mode_active');
        localStorage.setItem(EXPLICIT_LOGOUT_KEY, 'true');
      } catch (e) {}

      try {
        if (window.AndroidNative && typeof window.AndroidNative.clearUserSession === 'function') {
          window.AndroidNative.clearUserSession();
        } else if (window.AndroidInterface && typeof window.AndroidInterface.clearUserSession === 'function') {
          window.AndroidInterface.clearUserSession();
        }
      } catch (e) {}

      try {
        const db = await this._openIdb();
        if (db) {
          await new Promise((resolve) => {
            const tx = db.transaction(this.STORE_NAME, 'readwrite');
            tx.objectStore(this.STORE_NAME).delete(this.KEY);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          });
          db.close();
        }
      } catch (e) {}
    }
  };

  // =========================================================================
  // 3-TIER DURABLE STUDY PROGRESS STORE (Android Native File + localStorage + IndexedDB)
  // Guarantees answered MCQs NEVER disappear due to localStorage quota or WebView resets
  // =========================================================================
  const MT_ProgressStore = {
    DB_NAME: 'mt_progress_db',
    STORE_NAME: 'progress',
    KEY: 'study_snapshot',

    _openIdb() {
      return new Promise((resolve) => {
        if (typeof indexedDB === 'undefined') return resolve(null);
        try {
          const req = indexedDB.open(this.DB_NAME, 1);
          req.onupgradeneeded = (ev) => {
            const db = ev.target.result;
            if (!db.objectStoreNames.contains(this.STORE_NAME)) {
              db.createObjectStore(this.STORE_NAME);
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (e) {
          resolve(null);
        }
      });
    },

    compactRapidFireHistory(list) {
      return (Array.isArray(list) ? list : []).slice(0, 30).map((item, idx) => {
        if (!item || typeof item !== 'object') return item;
        if (idx < 10 || !item.questionDetails) return item;
        const { questionDetails, ...summary } = item;
        return summary;
      });
    },

    buildSnapshot() {
      return {
        practiceAnswers: AppState.practiceAnswers || {},
        userStats: AppState.userStats || { attempted: 0, correct: 0, wrong: 0 },
        wrongVault: AppState.wrongVault || {},
        bookmarks: AppState.bookmarks || {},
        masteryStats: AppState.masteryStats || {},
        rapidFireHistory: this.compactRapidFireHistory(AppState.rapidFireHistory || []),
        updatedAt: Date.now()
      };
    },

    loadSyncNative() {
      try {
        const bridge = getNativeAndroidBridge();
        if (!bridge || typeof bridge.loadStudyProgress !== 'function') return null;
        const raw = bridge.loadStudyProgress();
        if (raw && typeof raw === 'string' && raw.trim().startsWith('{')) {
          return JSON.parse(raw);
        }
      } catch (e) {}
      return null;
    },

    _saveTimer: null,
    _idleId: null,

    saveSnapshot(immediate = false) {
      if (immediate) {
        if (this._saveTimer) {
          clearTimeout(this._saveTimer);
          this._saveTimer = null;
        }
        if (this._idleId && typeof cancelIdleCallback === 'function') {
          try { cancelIdleCallback(this._idleId); } catch (_) {}
          this._idleId = null;
        }
        this.saveSnapshotNow();
        return;
      }
      if (this._saveTimer) clearTimeout(this._saveTimer);
      // Coalesce rapid option clicks into a single idle write (~1800ms) so tapping options has 0ms lag
      this._saveTimer = setTimeout(() => {
        this._saveTimer = null;
        const runWrite = () => {
          this._idleId = null;
          this.saveSnapshotNow();
        };
        if (typeof requestIdleCallback === 'function') {
          this._idleId = requestIdleCallback(runWrite, { timeout: 2200 });
        } else {
          runWrite();
        }
      }, 1800);
    },

    _lastWrittenMap: {},

    _fastHash(str) {
      let h = 2166136261;
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = (h * 16777619) >>> 0;
      }
      return str.length + ':' + h.toString(36);
    },

    _writeLocalIfChanged(key, obj) {
      try {
        const str = JSON.stringify(obj);
        const fp = this._fastHash(str);
        if (this._lastWrittenMap[key] === fp) return false;
        localStorage.setItem(key, str);
        this._lastWrittenMap[key] = fp;
        return true;
      } catch (e) {
        return false;
      }
    },

    saveSnapshotNow() {
      const snap = this.buildSnapshot();
      // Tier 2: Dirty-checked localStorage (only serializes/writes keys that actually changed!)
      let anyChanged = false;
      if (this._writeLocalIfChanged(STORAGE_KEYS.PRACTICE_ANSWERS, snap.practiceAnswers)) anyChanged = true;
      if (this._writeLocalIfChanged(STORAGE_KEYS.USER_STATS, snap.userStats)) anyChanged = true;
      if (this._writeLocalIfChanged(STORAGE_KEYS.VAULT, snap.wrongVault)) anyChanged = true;
      if (this._writeLocalIfChanged(STORAGE_KEYS.BOOKMARKS, snap.bookmarks)) anyChanged = true;
      if (this._writeLocalIfChanged(STORAGE_KEYS.MASTERY, snap.masteryStats)) anyChanged = true;
      if (this._writeLocalIfChanged(STORAGE_KEYS.RAPID_FIRE_HISTORY, snap.rapidFireHistory)) anyChanged = true;

      if (!anyChanged && Object.keys(this._lastWrittenMap).length > 0) return;

      // Tier 1: Android Native internal file (only when data actually changed)
      try {
        const bridge = getNativeAndroidBridge();
        if (bridge && typeof bridge.saveStudyProgress === 'function') {
          bridge.saveStudyProgress(JSON.stringify(snap));
        }
      } catch (e) {}

      // Tier 3: Async IndexedDB backup
      this._openIdb().then((db) => {
        if (!db) return;
        try {
          const tx = db.transaction(this.STORE_NAME, 'readwrite');
          tx.objectStore(this.STORE_NAME).put(snap, this.KEY);
          tx.oncomplete = () => db.close();
          tx.onerror = () => db.close();
        } catch (e) {
          try { db.close(); } catch (_) {}
        }
      }).catch(() => {});
    },

    async loadFromIdb() {
      try {
        const db = await this._openIdb();
        if (!db) return null;
        const val = await new Promise((resolve) => {
          const tx = db.transaction(this.STORE_NAME, 'readonly');
          const req = tx.objectStore(this.STORE_NAME).get(this.KEY);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        });
        db.close();
        return (val && typeof val === 'object') ? val : null;
      } catch (e) {
        return null;
      }
    }
  };

  // =========================================================================
  // INDEXEDDB DATABASE OVERLAY STORE (Keeps 15MB INITIAL_DATA out of 5MB localStorage)
  // =========================================================================
  const MT_DbStore = {
    DB_NAME: 'mt_app_db_overlay',
    STORE_NAME: 'kv',
    KEY: 'db_overlay_v1',

    _openIdb() {
      return new Promise((resolve) => {
        if (typeof indexedDB === 'undefined') return resolve(null);
        try {
          const req = indexedDB.open(this.DB_NAME, 1);
          req.onupgradeneeded = (ev) => {
            const db = ev.target.result;
            if (!db.objectStoreNames.contains(this.STORE_NAME)) {
              db.createObjectStore(this.STORE_NAME);
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (e) {
          resolve(null);
        }
      });
    },

    _initialCaFingerprints: null,

    captureInitialCaFingerprints(initData) {
      if (this._initialCaFingerprints || !initData || typeof initData !== 'object') return;
      const fp = { national_ca: {}, rajasthan_ca: {} };
      ['national_ca', 'rajasthan_ca'].forEach((cat) => {
        const initDates = (initData[cat] && initData[cat].dates) || {};
        for (const d in initDates) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
          const day = initDates[d];
          if (!day || !Array.isArray(day.questions)) continue;
          fp[cat][d] = {
            len: day.questions.length,
            firstQ: day.questions[0] ? String(day.questions[0].question || '').trim() : ''
          };
        }
      });
      this._initialCaFingerprints = fp;
    },

    extractOverlay(dbObj) {
      if (!dbObj || typeof dbObj !== 'object') return null;
      if (!this._initialCaFingerprints && window.INITIAL_DATA) {
        this.captureInitialCaFingerprints(window.INITIAL_DATA);
      }
      const fpAll = this._initialCaFingerprints || { national_ca: {}, rajasthan_ca: {} };
      const init = window.INITIAL_DATA || {};
      const overlay = {
        schemaVersion: APP_VERSION,
        config: dbObj.config || {},
        national_ca: {
          doc_url: dbObj.national_ca && dbObj.national_ca.doc_url,
          last_synced: dbObj.national_ca && dbObj.national_ca.last_synced,
          extraDates: {},
          removedDates: []
        },
        rajasthan_ca: {
          doc_url: dbObj.rajasthan_ca && dbObj.rajasthan_ca.doc_url,
          last_synced: dbObj.rajasthan_ca && dbObj.rajasthan_ca.last_synced,
          extraDates: {},
          removedDates: []
        }
      };

      ['national_ca', 'rajasthan_ca'].forEach((cat) => {
        const curDates = (dbObj[cat] && dbObj[cat].dates) || {};
        const initFp = fpAll[cat] || {};
        const initDatesFallback = (init[cat] && init[cat].dates) || {};
        const hasFp = Object.keys(initFp).length > 0;
        for (const d in curDates) {
          if (d === 'parsedDates' || d === 'newlyAddedCount' || d === 'totalDates') continue;
          const curDay = curDates[d];
          if (!curDay || !Array.isArray(curDay.questions)) continue;
          const curFirstQ = curDay.questions[0] ? String(curDay.questions[0].question || '').trim() : '';
          if (hasFp) {
            const ref = initFp[d];
            if (!ref || curDay.questions.length !== ref.len || curFirstQ !== ref.firstQ) {
              overlay[cat].extraDates[d] = curDay;
            }
          } else {
            const initDay = initDatesFallback[d];
            const initLen = initDay && Array.isArray(initDay.questions) ? initDay.questions.length : -1;
            const initFirstQ = (initDay && initDay.questions && initDay.questions[0]) ? String(initDay.questions[0].question || '').trim() : '';
            if (!initDay || curDay.questions.length !== initLen || curFirstQ !== initFirstQ) {
              overlay[cat].extraDates[d] = curDay;
            }
          }
        }
        const refKeys = hasFp ? Object.keys(initFp) : Object.keys(initDatesFallback);
        for (const d of refKeys) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(d) && (!curDates[d] || !Array.isArray(curDates[d].questions) || curDates[d].questions.length === 0)) {
            overlay[cat].removedDates.push(d);
          }
        }
      });

      // Keep IndexedDB overlay lightweight (<150 KB): never duplicate the 15,000+ bundled GK/LSA questions
      return overlay;
    },

    saveOverlay(dbObj) {
      const overlay = this.extractOverlay(dbObj);
      if (!overlay) return;
      this._openIdb().then((db) => {
        if (!db) return;
        try {
          const tx = db.transaction(this.STORE_NAME, 'readwrite');
          tx.objectStore(this.STORE_NAME).put(overlay, this.KEY);
          tx.oncomplete = () => db.close();
          tx.onerror = () => db.close();
        } catch (e) {
          try { db.close(); } catch (_) {}
        }
      }).catch(() => {});
    },

    async loadOverlay() {
      try {
        const db = await this._openIdb();
        if (!db) return null;
        const val = await new Promise((resolve) => {
          const tx = db.transaction(this.STORE_NAME, 'readonly');
          const req = tx.objectStore(this.STORE_NAME).get(this.KEY);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        });
        db.close();
        return (val && typeof val === 'object') ? val : null;
      } catch (e) {
        return null;
      }
    }
  };

  // =========================================================================
  // MODULAR STATIC QUESTION BANK CACHE (First-Open IndexedDB Cache + Instant On-Demand Load)
  // Keeps startup bundle tiny (~3.3MB instead of 19MB) and caches GK/LSA once permanently!
  // =========================================================================
  const MT_StaticCache = {
    DB_NAME: 'mt_static_bank_v1',
    STORE_NAME: 'chunks',
    CACHE_VER_KEY: 'mt_static_cache_ver',
    MAX_HYDRATED_SUBJECTS: 3,
    _inflight: {},
    _warming: false,
    _lruOrder: [],

    _isLocalApkFileProto() {
      return typeof window !== 'undefined' && window.location && window.location.protocol === 'file:';
    },

    _makeLazyStub(data, chunkId, chunkFile) {
      const chapters = Array.isArray(data && data.chapters)
        ? data.chapters.map((ch) => ({
            id: ch.id,
            title: ch.title,
            name: ch.name,
            _qCount: Array.isArray(ch.questions) && ch.questions.length > 0
              ? ch.questions.length
              : Number(ch._qCount || ch.question_count || 0),
            question_count: Array.isArray(ch.questions) && ch.questions.length > 0
              ? ch.questions.length
              : Number(ch._qCount || ch.question_count || 0),
            _sizeKB: ch._sizeKB,
            _topicFile: ch._topicFile,
            _chunkId: ch._chunkId,
            questions: []
          }))
        : [];
      return {
        ...data,
        _lazy: true,
        _chunkId: chunkId,
        _chunkFile: chunkFile,
        chapters
      };
    },

    _touchLru(section, key) {
      const ref = `${section}:${key}`;
      const idx = this._lruOrder.indexOf(ref);
      if (idx !== -1) this._lruOrder.splice(idx, 1);
      this._lruOrder.push(ref);
    },

    evictUnusedSubjects(keepRefs = [], maxKeep = null) {
      if (!AppState.db) return;
      const limit = (typeof maxKeep === 'number') ? maxKeep : this.MAX_HYDRATED_SUBJECTS;
      const keepSet = new Set(Array.isArray(keepRefs) ? keepRefs : []);
      // Never evict the subject currently open in GK/LSA detail view
      if (AppState.isInsideGkDetail && AppState.activeGkSubcategory) {
        keepSet.add(`rajasthan_gk:${AppState.activeGkSubcategory}`);
      }
      if (AppState.isInsideSubjectDetail && AppState.activeSubjectId) {
        keepSet.add(`lsa_subjects:${AppState.activeSubjectId}`);
      }

      while (this._lruOrder.length > limit) {
        const candidateIdx = this._lruOrder.findIndex((ref) => !keepSet.has(ref));
        if (candidateIdx === -1) break;
        const ref = this._lruOrder.splice(candidateIdx, 1)[0];
        const parts = ref.split(':');
        const section = parts[0];
        const key = parts[1];
        const subj = AppState.db[section] && AppState.db[section][key];
        if (subj && !subj._lazy && subj._chunkFile) {
          const stub = this._makeLazyStub(subj, subj._chunkId, subj._chunkFile);
          AppState.db[section][key] = stub;
          if (section === 'rajasthan_gk' && key === 'science') {
            AppState.db.science = stub;
          }
        }
      }
    },

    _openIdb() {
      return new Promise((resolve) => {
        if (this._isLocalApkFileProto() || typeof indexedDB === 'undefined') return resolve(null);
        try {
          const req = indexedDB.open(this.DB_NAME, 1);
          req.onupgradeneeded = (ev) => {
            const db = ev.target.result;
            if (!db.objectStoreNames.contains(this.STORE_NAME)) {
              db.createObjectStore(this.STORE_NAME);
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (e) {
          resolve(null);
        }
      });
    },

    async _getFromIdb(chunkId) {
      if (this._isLocalApkFileProto()) return null;
      const db = await this._openIdb();
      if (!db) return null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(this.STORE_NAME, 'readonly');
          const req = tx.objectStore(this.STORE_NAME).get(chunkId);
          req.onsuccess = () => {
            const val = req.result;
            db.close();
            if (val && val.version === APP_VERSION && val.data) resolve(val.data);
            else resolve(null);
          };
          req.onerror = () => { db.close(); resolve(null); };
        } catch (e) {
          try { db.close(); } catch (_) {}
          resolve(null);
        }
      });
    },

    async _putToIdb(chunkId, data) {
      if (this._isLocalApkFileProto()) return;
      const db = await this._openIdb();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(this.STORE_NAME, 'readwrite');
          tx.objectStore(this.STORE_NAME).put({ version: APP_VERSION, savedAt: Date.now(), data }, chunkId);
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => { db.close(); resolve(); };
        } catch (e) {
          try { db.close(); } catch (_) {}
          resolve();
        }
      });
    },

    async _fetchLocalJson(relPath) {
      const base = relPath.startsWith('./') || relPath.startsWith('/') ? relPath : `./${relPath}`;
      const isFileProto = this._isLocalApkFileProto();
      const url = (!isFileProto && !base.includes('?')) ? `${base}?v=${encodeURIComponent(APP_VERSION)}` : base;
      if (!isFileProto && typeof fetch === 'function') {
        try {
          const res = await fetch(url, { cache: 'no-cache' });
          if (res && res.ok) return await res.json();
        } catch (_) {}
      }
      return new Promise((resolve, reject) => {
        try {
          const xhr = new XMLHttpRequest();
          xhr.open('GET', url, true);
          xhr.onload = () => {
            if ((xhr.status >= 200 && xhr.status < 300) || (xhr.status === 0 && xhr.responseText)) {
              try { resolve(JSON.parse(xhr.responseText)); } catch (err) { reject(err); }
            } else {
              reject(new Error(`HTTP ${xhr.status} for ${url}`));
            }
          };
          xhr.onerror = () => reject(new Error(`XHR failed for ${url}`));
          xhr.send();
        } catch (e) {
          reject(e);
        }
      });
    },

    _isSubjectHydrated(subj) {
      if (!subj || typeof subj !== 'object') return false;
      if (!subj._lazy) return true;
      if (Array.isArray(subj.chapters) && subj.chapters.length > 0) {
        return subj.chapters.some(ch => Array.isArray(ch.questions) && ch.questions.length > 0);
      }
      return false;
    },

    async ensureSubjectLoaded(section, key, bypassCache = false, skipEvict = false) {
      if (!AppState.db) return null;
      let target = null;
      if (section === 'science') {
        target = AppState.db.rajasthan_gk?.science || AppState.db.science;
        section = 'rajasthan_gk';
        key = 'science';
      } else {
        target = AppState.db[section] && AppState.db[section][key];
      }
      if (!target) return null;
      if (!bypassCache && this._isSubjectHydrated(target)) {
        this._touchLru(section, key);
        return target;
      }

      const chunkId = target._chunkId || ((section === 'lsa_subjects' ? 'lsa_' : 'gk_') + key);
      const chunkFile = target._chunkFile || `data/${chunkId}.json`;

      if (!bypassCache && this._inflight[chunkId]) {
        await this._inflight[chunkId];
        return AppState.db[section] && AppState.db[section][key];
      }

      const loadPromise = (async () => {
        try {
          let data = bypassCache ? null : await this._getFromIdb(chunkId);
          if (!data) {
            data = await this._fetchLocalJson(chunkFile);
            if (data && !this._isLocalApkFileProto()) {
              // Persist into IndexedDB silently in background on Web/PWA (APK already reads directly from local flash!)
              this._putToIdb(chunkId, data).catch(() => {});
            }
          }
          if (data && typeof data === 'object') {
            data._lazy = false;
            data._chunkId = chunkId;
            data._chunkFile = chunkFile;
            if (!AppState.db[section]) AppState.db[section] = {};
            AppState.db[section][key] = data;
            if (section === 'rajasthan_gk' && key === 'science') {
              AppState.db.science = data;
            }
            this._touchLru(section, key);
            if (!skipEvict) {
              this.evictUnusedSubjects([`${section}:${key}`]);
            }
          }
        } catch (err) {
          console.warn('[StaticCache] Load failed for', chunkId, err && err.message);
        } finally {
          delete this._inflight[chunkId];
        }
      })();

      this._inflight[chunkId] = loadPromise;
      await loadPromise;
      return AppState.db[section] && AppState.db[section][key];
    },

    async ensureSectionSubjectsLoaded(section, keys) {
      const list = Array.isArray(keys) ? keys : Object.keys((AppState.db && AppState.db[section]) || {});
      const pending = list.filter(k => {
        const s = AppState.db && AppState.db[section] && AppState.db[section][k];
        return s && !this._isSubjectHydrated(s);
      });
      if (pending.length === 0) return;
      // Load in gentle batches of 2 instead of all 10+ simultaneously to prevent Android WebView RAM spikes
      for (let i = 0; i < pending.length; i += 2) {
        const slice = pending.slice(i, i + 2);
        await Promise.all(slice.map(k => this.ensureSubjectLoaded(section, k, false, true)));
      }
    },

    async warmCacheOnceInBackground() {
      // Topics are now downloaded individually on-demand via MT_TopicStore (zero background RAM/storage spikes!)
      return;
    },

    async clearAndRefreshAll() {
      try { localStorage.removeItem(this.CACHE_VER_KEY); } catch (_) {}
      this.evictUnusedSubjects([], 0);
      if (typeof MT_TopicStore !== 'undefined') {
        MT_TopicStore.unloadAllTopicsFromMemory();
      }
    }
  };

  // =========================================================================
  // PER-TOPIC ON-DEMAND DOWNLOAD STORE (Ultra-Low RAM — Loads ONLY 1 Topic ~70 KB at a time!)
  // =========================================================================
  const MT_TopicStore = {
    DB_NAME: 'MeriTaiyariTopicsV1',
    STORE_NAME: 'topics',
    META_KEY: 'mt_downloaded_topics_v1',
    ANSWER_INDEX_FILE: 'data/topic_answer_index.json',
    _inflight: {},
    _metaCache: null,
    _answerIndexTopics: null,
    _lastSyncedAnswerCount: -1,
    _lastSyncedFingerprint: '',
    _syncSolvedPromise: null,

    _getAnswersFingerprint(answers) {
      if (!answers || typeof answers !== 'object') return '0:0';
      const keys = Object.keys(answers);
      let h = 2166136261;
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        h ^= k.charCodeAt(0) + (k.charCodeAt(k.length - 1) << 8) + Number(answers[k] || 0);
        h = (h * 16777619) >>> 0;
      }
      return keys.length + ':' + h.toString(36);
    },

    getTopicKey(section, subjKey, chId) {
      return `${section}:${subjKey}:${chId}`;
    },

    _readMetaMap() {
      if (this._metaCache) return this._metaCache;
      try {
        const parsed = JSON.parse(localStorage.getItem(this.META_KEY) || '{}');
        this._metaCache = (parsed && typeof parsed === 'object') ? parsed : {};
      } catch (_) {
        this._metaCache = {};
      }
      return this._metaCache;
    },

    _writeMetaMap(map) {
      this._metaCache = map;
      try {
        localStorage.setItem(this.META_KEY, JSON.stringify(map));
      } catch (_) {}
    },

    isDownloaded(section, subjKey, chId) {
      const map = this._readMetaMap();
      const entry = map[this.getTopicKey(section, subjKey, chId)];
      return !!(entry && (entry.downloaded || Number(entry.attempted || 0) > 0));
    },

    getMeta(section, subjKey, chId) {
      const map = this._readMetaMap();
      return map[this.getTopicKey(section, subjKey, chId)] || null;
    },

    getChapterStats(section, subjKey, ch) {
      const chId = ch && ch.id;
      const topicKey = chId ? this.getTopicKey(section, subjKey, chId) : '';
      const meta = chId ? this.getMeta(section, subjKey, chId) : null;
      const totalQ = getChapterQuestionCount(ch) || (meta ? Number(meta.qCount || 0) : 0);
      let attempted = 0;
      let correct = 0;
      const ans = AppState.practiceAnswers || {};
      if (ch && Array.isArray(ch.questions) && ch.questions.length > 0) {
        for (let i = 0; i < ch.questions.length; i++) {
          const q = ch.questions[i];
          if (!q || !q.id) continue;
          if (ans[q.id] !== undefined && ans[q.id] !== null) {
            attempted++;
            if (Number(ans[q.id]) === Number(q.correct_index)) correct++;
          }
        }
      } else if (topicKey && this._answerIndexTopics && Array.isArray(this._answerIndexTopics[topicKey])) {
        const entries = this._answerIndexTopics[topicKey];
        for (let i = 0; i < entries.length; i++) {
          const pair = entries[i];
          const sep = pair.lastIndexOf(':');
          if (sep <= 0) continue;
          const qId = pair.slice(0, sep);
          const userAns = ans[qId];
          if (userAns !== undefined && userAns !== null) {
            attempted++;
            const ci = Number(pair.slice(sep + 1));
            if (Number(userAns) === ci) correct++;
          }
        }
      } else if (meta) {
        attempted = Number(meta.attempted || 0);
        correct = Number(meta.correct || 0);
      }
      if (totalQ > 0) {
        attempted = Math.min(totalQ, attempted);
        correct = Math.min(attempted, correct);
      }
      const isSolved = attempted > 0;
      const isDl = Boolean((meta && meta.downloaded) || isSolved);
      return { totalQ, attempted, correct, isDl, isSolved };
    },

    async syncPreviouslySolvedTopics(force = false) {
      const answers = AppState.practiceAnswers || {};
      const answerKeys = Object.keys(answers);
      if (answerKeys.length === 0) return 0;
      const fp = this._getAnswersFingerprint(answers);
      const hasMeta = Object.keys(this._readMetaMap()).length > 0;
      if (!force && this._answerIndexTopics && this._lastSyncedFingerprint === fp && hasMeta) return 0;
      if (this._syncSolvedPromise) return await this._syncSolvedPromise;

      const job = (async () => {
        try {
          const idxPayload = await MT_StaticCache._fetchLocalJson(this.ANSWER_INDEX_FILE);
          const topicsMap = idxPayload && idxPayload.topics;
          if (!topicsMap || typeof topicsMap !== 'object') return 0;
          this._answerIndexTopics = topicsMap;

          const metaMap = { ...this._readMetaMap() };
          let changedCount = 0;

          const topicKeys = Object.keys(topicsMap);
          for (let t = 0; t < topicKeys.length; t++) {
            const topicKey = topicKeys[t];
            const entries = topicsMap[topicKey];
            if (!Array.isArray(entries) || entries.length === 0) continue;

            let attempted = 0;
            let correct = 0;
            for (let i = 0; i < entries.length; i++) {
              const pair = entries[i];
              const sep = pair.lastIndexOf(':');
              if (sep <= 0) continue;
              const qId = pair.slice(0, sep);
              const userAns = answers[qId];
              if (userAns !== undefined && userAns !== null) {
                attempted++;
                const ci = Number(pair.slice(sep + 1));
                if (Number(userAns) === ci) correct++;
              }
            }

            const prev = metaMap[topicKey];
            if (attempted > 0) {
              if (!prev || !prev.downloaded || prev.attempted !== attempted || prev.correct !== correct || prev.qCount !== entries.length) {
                metaMap[topicKey] = {
                  ...(prev || {}),
                  downloaded: true,
                  autoDetected: true,
                  qCount: entries.length,
                  attempted,
                  correct,
                  updatedAt: Date.now()
                };
                changedCount++;
              }
            } else if (prev && Number(prev.attempted || 0) > 0) {
              metaMap[topicKey] = {
                ...prev,
                attempted: 0,
                correct: 0,
                updatedAt: Date.now()
              };
              changedCount++;
            }
          }

          this._lastSyncedAnswerCount = answerKeys.length;
          this._lastSyncedFingerprint = this._getAnswersFingerprint(AppState.practiceAnswers || {});
          if (changedCount > 0) {
            this._writeMetaMap(metaMap);
            if (typeof invalidateTabsCache === 'function') invalidateTabsCache();
            if (AppState.isInsideGkDetail && AppState.activeGkSubcategory) {
              renderGkSubjectDetail(AppState.activeGkSubcategory);
            } else if (AppState.isInsideSubjectDetail && AppState.activeSubjectId) {
              renderSubjectDetailView(AppState.activeSubjectId);
            } else if (AppState.currentTab === 'tab-gk') {
              renderRajasthanGkTab();
            } else if (AppState.currentTab === 'tab-lsa') {
              renderLsaTab();
            }
            const dashView = document.getElementById('view-student-dashboard');
            if (dashView && dashView.classList.contains('active')) {
              if (typeof refreshStudentDashboardMetrics === 'function') refreshStudentDashboardMetrics();
              else if (typeof renderSubjectAccuracyUI === 'function') renderSubjectAccuracyUI();
            }
          }
          return changedCount;
        } catch (err) {
          console.warn('[TopicStore] Auto-detect solved topics skipped:', err && err.message);
          return 0;
        } finally {
          this._syncSolvedPromise = null;
        }
      })();

      this._syncSolvedPromise = job;
      return await job;
    },

    _openIdb() {
      return new Promise((resolve) => {
        if (typeof indexedDB === 'undefined') return resolve(null);
        try {
          const req = indexedDB.open(this.DB_NAME, 1);
          req.onupgradeneeded = (ev) => {
            const db = ev.target.result;
            if (!db.objectStoreNames.contains(this.STORE_NAME)) {
              db.createObjectStore(this.STORE_NAME);
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
    },

    async _getFromIdb(topicKey) {
      const db = await this._openIdb();
      if (!db) return null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(this.STORE_NAME, 'readonly');
          const req = tx.objectStore(this.STORE_NAME).get(topicKey);
          req.onsuccess = () => {
            const val = req.result;
            db.close();
            if (val && val.version === APP_VERSION && Array.isArray(val.questions) && val.questions.length > 0) {
              resolve(val.questions);
            } else {
              resolve(null);
            }
          };
          req.onerror = () => { db.close(); resolve(null); };
        } catch (_) {
          try { db.close(); } catch (__) {}
          resolve(null);
        }
      });
    },

    async _putToIdb(topicKey, questions) {
      const db = await this._openIdb();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(this.STORE_NAME, 'readwrite');
          tx.objectStore(this.STORE_NAME).put({ version: APP_VERSION, savedAt: Date.now(), questions }, topicKey);
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => { db.close(); resolve(); };
        } catch (_) {
          try { db.close(); } catch (__) {}
          resolve();
        }
      });
    },

    _findChapterObj(section, subjKey, chId) {
      if (!AppState.db) return null;
      const secObj = AppState.db[section];
      const subj = secObj ? secObj[subjKey] : null;
      if (!subj || !Array.isArray(subj.chapters)) return null;
      return subj.chapters.find(c => c && c.id === chId) || null;
    },

    _resolveTopicFile(section, subjKey, chId, chObj) {
      if (chObj && chObj._topicFile) return chObj._topicFile;
      const chunkId = (chObj && chObj._chunkId) || ((section === 'lsa_subjects' ? 'lsa_' : 'gk_') + subjKey);
      return `data/topics/${chunkId}/${chId}.json`;
    },

    updateProgressMeta(section, subjKey, chId, questions) {
      if (!section || !subjKey || !chId || !Array.isArray(questions)) return;
      const topicKey = this.getTopicKey(section, subjKey, chId);
      const map = this._readMetaMap();
      const prev = map[topicKey] || {};
      let attempted = 0;
      let correct = 0;
      for (let i = 0; i < questions.length; i++) {
        const q = questions[i];
        if (!q || !q.id) continue;
        const ans = AppState.practiceAnswers[q.id];
        if (ans !== undefined) {
          attempted++;
          if (ans === q.correct_index) correct++;
        }
      }
      map[topicKey] = {
        ...prev,
        downloaded: prev.downloaded !== false,
        qCount: questions.length,
        attempted,
        correct,
        updatedAt: Date.now()
      };
      this._writeMetaMap(map);
    },

    updateActiveTopicProgress() {
      try {
        const ctx = AppState.activeContext;
        if (!ctx || !ctx.chapterId || !Array.isArray(ctx.questions) || ctx.questions.length === 0) return;
        if (ctx.type === 'gk' && ctx.subCategory) {
          this.updateProgressMeta('rajasthan_gk', ctx.subCategory, ctx.chapterId, ctx.questions);
        } else if ((ctx.type === 'subject' || ctx.type === 'computer') && ctx.subCategory) {
          this.updateProgressMeta('lsa_subjects', ctx.subCategory, ctx.chapterId, ctx.questions);
        }
      } catch (_) {}
    },

    async downloadTopic(section, subjKey, chId) {
      const topicKey = this.getTopicKey(section, subjKey, chId);
      if (this._inflight[topicKey]) return await this._inflight[topicKey];

      const chObj = this._findChapterObj(section, subjKey, chId);
      const relPath = this._resolveTopicFile(section, subjKey, chId, chObj);

      const job = (async () => {
        try {
          let questions = null;
          if (chObj && Array.isArray(chObj.questions) && chObj.questions.length > 0) {
            questions = chObj.questions;
          }
          if (!questions) {
            const payload = await MT_StaticCache._fetchLocalJson(relPath);
            if (payload && Array.isArray(payload.questions) && payload.questions.length > 0) {
              questions = payload.questions;
            }
          }
          if (!questions || questions.length === 0) return null;
          questions = excludeHeldQuestions(questions);
          if (!questions || questions.length === 0) return null;

          // Persist offline in IndexedDB (skip failure gracefully) & mark downloaded in localStorage
          await this._putToIdb(topicKey, questions).catch(() => {});
          const map = this._readMetaMap();
          map[topicKey] = {
            ...(map[topicKey] || {}),
            downloaded: true,
            version: APP_VERSION,
            qCount: questions.length,
            sizeKB: (chObj && chObj._sizeKB) || 65,
            downloadedAt: Date.now()
          };
          this._writeMetaMap(map);
          this.updateProgressMeta(section, subjKey, chId, questions);
          return questions;
        } catch (err) {
          console.warn('[TopicStore] Download failed:', topicKey, err && err.message);
          return null;
        } finally {
          delete this._inflight[topicKey];
        }
      })();

      this._inflight[topicKey] = job;
      return await job;
    },

    async loadTopicQuestions(section, subjKey, chId) {
      const topicKey = this.getTopicKey(section, subjKey, chId);
      const chObj = this._findChapterObj(section, subjKey, chId);
      if (chObj && Array.isArray(chObj.questions) && chObj.questions.length > 0) {
        return excludeHeldQuestions(chObj.questions);
      }
      let questions = await this._getFromIdb(topicKey);
      const meta = (this._readMetaMap() || {})[topicKey];
      const isVersionStale = !meta || meta.version !== APP_VERSION;
      if (!questions || questions.length === 0 || isVersionStale) {
        const fresh = await this.downloadTopic(section, subjKey, chId);
        if (fresh && fresh.length > 0) {
          questions = fresh;
        } else if (questions && questions.length > 0) {
          this.updateProgressMeta(section, subjKey, chId, questions);
        }
      } else {
        this.updateProgressMeta(section, subjKey, chId, questions);
      }
      return excludeHeldQuestions(questions) || [];
    },

    unloadAllTopicsFromMemory() {
      if (!AppState.db) return;
      ['rajasthan_gk', 'lsa_subjects'].forEach((sec) => {
        const secObj = AppState.db[sec];
        if (!secObj || typeof secObj !== 'object') return;
        Object.values(secObj).forEach((subj) => {
          if (!subj || !Array.isArray(subj.chapters)) return;
          subj.chapters.forEach((ch) => {
            if (ch && ch._topicFile && Array.isArray(ch.questions) && ch.questions.length > 0) {
              ch.questions = [];
            }
          });
        });
      });
    },

    async sampleRandomQuestionsFromSubjects(sectionSpecs, targetCount) {
      // Ultra-light Rapid Fire / Custom Test sampler: loads ONLY 5-6 tiny topic files (~350 KB) instead of 16 MB!
      const candidateChapters = [];
      (sectionSpecs || []).forEach(({ section, key }) => {
        const subj = AppState.db && AppState.db[section] && AppState.db[section][key];
        if (!subj || !Array.isArray(subj.chapters)) return;
        subj.chapters.forEach((ch) => {
          if (!ch || !ch.id) return;
          const cnt = getChapterQuestionCount(ch);
          if (cnt > 0) {
            candidateChapters.push({ section, key, ch });
          }
        });
      });
      if (candidateChapters.length === 0) return [];

      for (let i = candidateChapters.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [candidateChapters[i], candidateChapters[j]] = [candidateChapters[j], candidateChapters[i]];
      }
      const maxTopicsToFetch = Math.min(candidateChapters.length, targetCount >= 40 ? 7 : 5);
      const picked = candidateChapters.slice(0, maxTopicsToFetch);

      const buckets = [];
      for (let i = 0; i < picked.length; i++) {
        const { section, key, ch } = picked[i];
        try {
          const relPath = this._resolveTopicFile(section, key, ch.id, ch);
          const payload = await MT_StaticCache._fetchLocalJson(relPath);
          if (payload && Array.isArray(payload.questions) && payload.questions.length > 0) {
            buckets.push(excludeHeldQuestions(payload.questions));
          }
        } catch (_) {}
      }
      if (buckets.length === 0) return [];
      return sampleAndValidateRapidQuestions(buckets, targetCount);
    }
  };

  // Expose low-memory trimmer so Android onTrimMemory() or closing heavy views immediately frees RAM
  function _runMemoryPressureRelease() {
    try {
      MT_StaticCache.evictUnusedSubjects([], 0);
      MT_TopicStore.unloadAllTopicsFromMemory();
      if (typeof window.mtCleanupConfettiCanvas === 'function') {
        window.mtCleanupConfettiCanvas();
      }
      if (typeof celebratedCorrectKeys !== 'undefined' && celebratedCorrectKeys.clear) {
        celebratedCorrectKeys.clear();
      }
      const wsActive = DOM.viewWorkspace && DOM.viewWorkspace.classList.contains('active');
      if (!wsActive) {
        const wsMcq = document.getElementById('workspace-mcq-list');
        if (wsMcq && wsMcq.childElementCount > 0) wsMcq.innerHTML = '';
        const wsOl = document.getElementById('workspace-oneliner-list');
        if (wsOl && wsOl.childElementCount > 0) wsOl.innerHTML = '';
      }
    } catch (_) {}
  }
  window.mtReleaseMemoryPressure = _runMemoryPressureRelease;
  window.addEventListener('mt-release-memory', _runMemoryPressureRelease);

  // On-demand parser.js loader (saves 463 KB synchronous JS parse on app startup!)
  let _parserLoadPromise = null;
  function ensureParserLoaded() {
    if (window.TaiyariParser || window.DocParser) return Promise.resolve(true);
    if (_parserLoadPromise) return _parserLoadPromise;
    _parserLoadPromise = new Promise((resolve) => {
      try {
        const s = document.createElement('script');
        s.src = './parser.js?v=' + APP_VERSION;
        s.async = true;
        s.onload = () => resolve(Boolean(window.TaiyariParser || window.DocParser));
        s.onerror = () => { _parserLoadPromise = null; resolve(false); };
        document.head.appendChild(s);
      } catch (_) {
        _parserLoadPromise = null;
        resolve(false);
      }
    });
    return _parserLoadPromise;
  }

  // Daily Rate-Limited Auto-Sync Budget (Max 4 automatic syncs/day, min 4 hours apart)
  const CA_AUTO_SYNC_META_KEY = 'mt_ca_auto_sync_meta_v1';
  const CA_AUTO_SYNC_MIN_GAP_MS = 15 * 60 * 1000; // 15 minutes
  const CA_AUTO_SYNC_MAX_PER_DAY = 24;

  function canRunAutoCaSyncNow() {
    try {
      const todayStr = new Date().toISOString().slice(0, 10);
      const natToday = AppState.db?.national_ca?.dates?.[todayStr]?.questions?.length || 0;
      const rajToday = AppState.db?.rajasthan_ca?.dates?.[todayStr]?.questions?.length || 0;
      const raw = JSON.parse(localStorage.getItem(CA_AUTO_SYNC_META_KEY) || 'null');
      if (natToday === 0 || rajToday === 0) {
        if (!raw || !raw.lastTs || (Date.now() - raw.lastTs) > 2 * 60 * 1000) return true;
      }
      if (!raw || raw.date !== todayStr) return true;
      if ((raw.count || 0) >= CA_AUTO_SYNC_MAX_PER_DAY) return false;
      if (raw.lastTs && (Date.now() - raw.lastTs) < CA_AUTO_SYNC_MIN_GAP_MS) return false;
      return true;
    } catch (_) {
      return true;
    }
  }

  function recordAutoCaSyncCompleted() {
    try {
      const todayStr = new Date().toISOString().slice(0, 10);
      const raw = JSON.parse(localStorage.getItem(CA_AUTO_SYNC_META_KEY) || 'null');
      const count = (raw && raw.date === todayStr) ? ((raw.count || 0) + 1) : 1;
      localStorage.setItem(CA_AUTO_SYNC_META_KEY, JSON.stringify({
        date: todayStr,
        count,
        lastTs: Date.now()
      }));
    } catch (_) {}
  }

  function getChapterQuestionCount(ch) {
    if (!ch) return 0;
    if (Array.isArray(ch.questions) && ch.questions.length > 0) return ch.questions.length;
    return Number(ch._qCount || ch.question_count || 0);
  }

  function deriveDisplayNameFromEmail(email) {
    const prefix = String(email || '').split('@')[0] || 'विद्यार्थी';
    const cleaned = prefix
      .replace(/[._-]+/g, ' ')
      .replace(/\d+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned || cleaned.length < 2) return prefix || 'विद्यार्थी';
    return cleaned
      .split(' ')
      .map(w => (w ? w.charAt(0).toUpperCase() + w.slice(1) : ''))
      .join(' ')
      .trim();
  }

  function resolveGoogleDisplayName(rawName, email) {
    const trimmed = String(rawName || '').trim();
    if (trimmed.length >= 2 && !trimmed.includes('@')) return trimmed;
    return deriveDisplayNameFromEmail(email);
  }

  function isStrictVerifiedAdmin(prof) {
    if (!prof || prof.googleAuthVerified !== true) return false;
    const email = String(prof.email || '').trim().toLowerCase();
    const phone = String(prof.phone || '').replace(/\D/g, '').slice(-10);
    return email === ADMIN_VERIFIED_EMAIL && phone === ADMIN_VERIFIED_PHONE;
  }

  function isValidAuthenticatedProfile(prof) {
    if (!prof || prof.googleAuthVerified !== true) return false;
    const email = String(prof.email || '').trim().toLowerCase();
    const name = String(prof.displayName || '').trim();
    return email.includes('@') && name.length >= 2;
  }

  function navigateToMainHomeDashboard() {
    stopTimerBar();
    exitFocusStudyMode();
    closeAllModals();

    AppState.currentTab = 'tab-ca';
    AppState.isInsideCaDetail = false;
    AppState.activeCaDateKey = null;
    AppState.isInsideGkDetail = false;
    AppState.isInsideSubjectDetail = false;
    AppState.activeSubjectId = null;

    document.querySelectorAll('.view-section').forEach(v => {
      v.classList.remove('active');
      v.style.display = '';
    });

    const tabCa = document.getElementById('tab-ca');
    if (tabCa) tabCa.classList.add('active');

    const caHub = document.getElementById('ca-main-hub');
    const caDetail = document.getElementById('ca-category-detail');
    const caContent = document.getElementById('ca-date-content-container');
    if (caHub) caHub.style.display = 'block';
    if (caDetail) caDetail.style.display = 'none';
    if (caContent) caContent.innerHTML = '';

    const gkMain = document.getElementById('gk-main-subjects-view');
    const gkDetail = document.getElementById('gk-subject-detail-view');
    if (gkMain) gkMain.style.display = 'block';
    if (gkDetail) gkDetail.style.display = 'none';

    const subjMain = document.getElementById('subject-main-view');
    const subjDetail = document.getElementById('subject-detail-view');
    if (subjMain) subjMain.style.display = 'block';
    if (subjDetail) subjDetail.style.display = 'none';

    document.querySelectorAll('.nav-tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === 'tab-ca');
    });

    try { history.replaceState({ screen: 'home', tab: 'tab-ca' }, ''); } catch (e) {}

    if (typeof invalidateTabsCache === 'function') invalidateTabsCache();
    renderCurrentTab();
    setupTodayLiveCard();
    if (typeof syncAppHeaderHeight === 'function') {
      syncAppHeaderHeight();
      requestAnimationFrame(syncAppHeaderHeight);
    }
    window.scrollTo(0, 0);
  }


  // =========================================================================
  // TIMER BAR ENGINE (FOREGROUND-ONLY LIVE TIMER & TEST SCORE TRACKER)
  // =========================================================================
  let elapsedPracticeTimerId = null;
  let elapsedPracticeSeconds = 0;
  let activeTimerMode = null; // null | 'elapsed' | 'countdown' | 'legacy_exam'
  let timerPausedByBg = false;
  const PAUSED_TIMER_STORAGE_KEY = 'mt_paused_timer_snapshot_v1';

  function getActiveTimerSessionKey() {
    const ctx = AppState.activeContext;
    if (!ctx) return '';
    return [
      ctx.type || '',
      ctx.subjectKey || ctx.category || '',
      ctx.chapterId || ctx.chapterIndex || ctx.date || ctx.title || '',
      AppState.quizMode || 'practice'
    ].join('|');
  }

  function savePausedTimerSnapshot() {
    if (!activeTimerMode) return;
    try {
      const payload = {
        key: getActiveTimerSessionKey(),
        mode: activeTimerMode,
        elapsed: elapsedPracticeSeconds,
        remaining: AppState.examTimeRemaining || 0,
        savedAt: Date.now()
      };
      localStorage.setItem(PAUSED_TIMER_STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {}
  }

  function clearPausedTimerSnapshot() {
    try {
      localStorage.removeItem(PAUSED_TIMER_STORAGE_KEY);
    } catch (e) {}
  }

  function getRestoredElapsedSeconds() {
    try {
      const raw = localStorage.getItem(PAUSED_TIMER_STORAGE_KEY);
      if (!raw) return 0;
      const parsed = JSON.parse(raw);
      const curKey = getActiveTimerSessionKey();
      if (parsed && parsed.mode === 'elapsed' && curKey && parsed.key === curKey && Number.isFinite(parsed.elapsed) && parsed.elapsed > 0) {
        return Math.floor(parsed.elapsed);
      }
    } catch (e) {}
    return 0;
  }

  function isSessionWorkspace() {
    const type = AppState.activeContext?.type;
    return type === 'rapid_fire' || type === 'custom_test' || type === 'vault' || type === 'mega' || AppState.activeContext?.isSession === true;
  }

  function getActiveAnswersMap() {
    if (AppState.quizMode === 'exam') {
      return AppState.examAnswers;
    }
    if (isSessionWorkspace()) {
      return AppState.sessionAnswers;
    }
    return AppState.practiceAnswers;
  }

  function getSafeCorrectIndex(q) {
    if (!q || !Array.isArray(q.options) || q.options.length === 0) return -1;
    const raw = (q.correct_index !== undefined && q.correct_index !== null)
      ? q.correct_index
      : q.correctIndex;
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed < q.options.length) {
      return parsed;
    }
    // Invalid/missing correct_index पर default 0 नहीं — ऐसा प्रश्न hold रहेगा।
    return -1;
  }

  function updateTestStripScore() {
    if (!AppState.activeContext || !AppState.activeContext.questions) return;
    const questions = AppState.activeContext.questions;
    const answersMap = getActiveAnswersMap();

    let attempted = 0;
    let correct = 0;
    let wrong = 0;

    const OPTION_E_INDEX = 4;

    questions.forEach(q => {
      const ans = answersMap[q.id];
      if (ans !== undefined && ans !== null) {
        const numAns = Number(ans);
        if (numAns === OPTION_E_INDEX) {
          // (E) अनुत्तरित प्रश्न — intentionally left unattempted, zero negative marking
          return;
        }
        attempted++;
        if (numAns === getSafeCorrectIndex(q)) {
          correct++;
        } else {
          wrong++;
        }
      }
    });

    const correctEl = document.getElementById('strip-correct-count');
    const wrongEl = document.getElementById('strip-wrong-count');
    const attemptedEl = document.getElementById('strip-attempted-count');

    if (correctEl) correctEl.textContent = `${correct} सही`;
    if (wrongEl) wrongEl.textContent = `${wrong} गलत`;
    if (attemptedEl) attemptedEl.textContent = `${attempted}/${questions.length}`;

    // Real-time sync with Date-wise Live Quiz Strip
    const dateCorrectEl = document.getElementById('date-strip-correct-count');
    const dateWrongEl = document.getElementById('date-strip-wrong-count');
    const dateAttemptedEl = document.getElementById('date-strip-attempted-count');

    if (dateCorrectEl) dateCorrectEl.textContent = `${correct} सही`;
    if (dateWrongEl) dateWrongEl.textContent = `${wrong} गलत`;
    if (dateAttemptedEl) dateAttemptedEl.textContent = `${attempted}/${questions.length}`;
  }

  function updateElapsedTimerUI() {
    const mins = Math.floor(elapsedPracticeSeconds / 60);
    const secs = elapsedPracticeSeconds % 60;
    const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const timerText = document.getElementById('exam-timer-text');
    const headerTimerText = document.getElementById('header-timer-text');
    const dateTimerText = document.getElementById('date-exam-timer-text');
    if (timerText) timerText.textContent = timeStr;
    if (headerTimerText) headerTimerText.textContent = timeStr;
    if (dateTimerText) dateTimerText.textContent = timeStr;
  }

  function startElapsedInterval() {
    clearInterval(elapsedPracticeTimerId);
    elapsedPracticeTimerId = null;
    if (document.hidden) {
      timerPausedByBg = true;
      return;
    }
    timerPausedByBg = false;
    elapsedPracticeTimerId = setInterval(() => {
      if (document.hidden) {
        pauseAppTimers();
        return;
      }
      elapsedPracticeSeconds++;
      updateElapsedTimerUI();
      if (elapsedPracticeSeconds % 5 === 0) {
        savePausedTimerSnapshot();
      }
    }, 1000);
  }

  function startCountdownInterval() {
    clearInterval(AppState.examTimerId);
    AppState.examTimerId = null;
    if (document.hidden) {
      timerPausedByBg = true;
      return;
    }
    timerPausedByBg = false;
    AppState.examTimerId = setInterval(() => {
      if (document.hidden) {
        pauseAppTimers();
        return;
      }
      AppState.examTimeRemaining--;
      updateTimerBarDisplay();

      if (AppState.examTimeRemaining <= 0) {
        clearInterval(AppState.examTimerId);
        AppState.examTimerId = null;
        activeTimerMode = null;
        timerPausedByBg = false;
        clearPausedTimerSnapshot();
        onExamTimerFinished();
      }
    }, 1000);
  }

  function startLegacyExamInterval() {
    clearInterval(AppState.examTimerId);
    AppState.examTimerId = null;
    if (document.hidden) {
      timerPausedByBg = true;
      return;
    }
    timerPausedByBg = false;
    AppState.examTimerId = setInterval(() => {
      if (document.hidden) {
        pauseAppTimers();
        return;
      }
      AppState.examTimeRemaining--;
      updateTimerDisplay();
      if (AppState.examTimeRemaining <= 0) {
        clearInterval(AppState.examTimerId);
        AppState.examTimerId = null;
        activeTimerMode = null;
        timerPausedByBg = false;
        clearPausedTimerSnapshot();
        submitExam();
      }
    }, 1000);
  }

  function pauseAppTimers() {
    if (!activeTimerMode) return;
    if (elapsedPracticeTimerId) {
      clearInterval(elapsedPracticeTimerId);
      elapsedPracticeTimerId = null;
    }
    if (AppState.examTimerId) {
      clearInterval(AppState.examTimerId);
      AppState.examTimerId = null;
    }
    timerPausedByBg = true;
    savePausedTimerSnapshot();
  }

  function resumeAppTimers() {
    if (!activeTimerMode || !timerPausedByBg || document.hidden) return;
    if (activeTimerMode === 'elapsed') {
      updateElapsedTimerUI();
      startElapsedInterval();
    } else if (activeTimerMode === 'countdown') {
      updateTimerBarDisplay();
      if (AppState.examTimeRemaining > 0) {
        startCountdownInterval();
      }
    } else if (activeTimerMode === 'legacy_exam') {
      updateTimerDisplay();
      if (AppState.examTimeRemaining > 0) {
        startLegacyExamInterval();
      }
    }
  }

  window.pauseAppTimers = pauseAppTimers;
  window.resumeAppTimers = resumeAppTimers;

  function startElapsedPracticeTimer() {
    clearInterval(AppState.examTimerId);
    clearInterval(elapsedPracticeTimerId);
    AppState.examTimerId = null;
    elapsedPracticeTimerId = null;
    elapsedPracticeSeconds = getRestoredElapsedSeconds();
    activeTimerMode = 'elapsed';
    timerPausedByBg = false;

    const stripTimer = document.getElementById('test-strip-timer');
    if (stripTimer) stripTimer.classList.remove('warning-amber', 'warning-red');
    updateElapsedTimerUI();
    startElapsedInterval();
  }

  function startTimerBar(durationSeconds, labelText) {
    clearInterval(AppState.examTimerId);
    clearInterval(elapsedPracticeTimerId);
    AppState.examTimerId = null;
    elapsedPracticeTimerId = null;
    AppState.examTotalDuration = durationSeconds;
    AppState.examTimeRemaining = durationSeconds;
    activeTimerMode = 'countdown';
    timerPausedByBg = false;

    const timerBar = document.getElementById('exam-timer-bar');
    const headerPill = document.getElementById('header-timer-pill');
    const stripTimer = document.getElementById('test-strip-timer');
    const labelEl = document.getElementById('timer-bar-label');

    if (timerBar) {
      timerBar.style.display = 'flex';
      timerBar.classList.remove('warning-amber', 'warning-red');
    }
    if (stripTimer) {
      stripTimer.classList.remove('warning-amber', 'warning-red');
    }
    if (headerPill) {
      headerPill.style.display = 'inline-flex';
      headerPill.classList.remove('warning-amber', 'warning-red');
    }
    if (labelEl && labelText) {
      labelEl.textContent = labelText;
    }

    updateTimerBarDisplay();
    startCountdownInterval();
  }

  function updateTimerBarDisplay() {
    const timerText = document.getElementById('exam-timer-text');
    const headerTimerText = document.getElementById('header-timer-text');
    const timerBar = document.getElementById('exam-timer-bar');
    const stripTimer = document.getElementById('test-strip-timer');
    const headerPill = document.getElementById('header-timer-pill');

    const rem = Math.max(0, AppState.examTimeRemaining);
    const mins = Math.floor(rem / 60);
    const secs = rem % 60;
    const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    if (timerText) timerText.textContent = timeStr;
    if (headerTimerText) headerTimerText.textContent = timeStr;
    const dateTimerText = document.getElementById('date-exam-timer-text');
    if (dateTimerText) dateTimerText.textContent = timeStr;

    const isCritical = rem <= 60;
    const isWarning = rem <= 120 && !isCritical;

    if (timerBar) {
      timerBar.classList.toggle('warning-red', isCritical);
      timerBar.classList.toggle('warning-amber', isWarning);
    }
    if (stripTimer) {
      stripTimer.classList.toggle('warning-red', isCritical);
      stripTimer.classList.toggle('warning-amber', isWarning);
    }
    if (headerPill) {
      headerPill.classList.toggle('warning-red', isCritical);
      headerPill.classList.toggle('warning-amber', isWarning);
    }
  }

  function stopTimerBar() {
    clearInterval(AppState.examTimerId);
    clearInterval(elapsedPracticeTimerId);
    AppState.examTimerId = null;
    elapsedPracticeTimerId = null;
    activeTimerMode = null;
    timerPausedByBg = false;
    elapsedPracticeSeconds = 0;
    clearPausedTimerSnapshot();
    const timerBar = document.getElementById('exam-timer-bar');
    const headerPill = document.getElementById('header-timer-pill');
    const stripTimer = document.getElementById('test-strip-timer');
    if (stripTimer) stripTimer.classList.remove('warning-amber', 'warning-red');
    if (timerBar) {
      timerBar.style.display = 'none';
      timerBar.classList.remove('warning-amber', 'warning-red');
    }
    if (headerPill) {
      headerPill.style.display = 'none';
      headerPill.classList.remove('warning-amber', 'warning-red');
    }
    const dateStrip = document.getElementById('date-live-test-strip');
    if (dateStrip) dateStrip.style.display = 'none';
  }

  function onExamTimerFinished() {
    stopTimerBar();
    showToast('⏱️ समय समाप्त! (Time Up)');
    if (window.navigator && window.navigator.vibrate) {
      try { window.navigator.vibrate([200, 100, 200]); } catch(e) {}
    }
    submitExam();
  }

  // Safe global aliases
  const startFloatingTimer = startTimerBar;
  const stopFloatingTimer = stopTimerBar;
  const updateFloatingTimerUI = updateTimerBarDisplay;
  function initFloatingTimerDrag() {}

  const FONT_SCALE_STEPS = [0.85, 0.92, 1, 1.1, 1.22, 1.34];
  const FONT_SCALE_STORAGE_KEY = 'mt_global_font_scale_v1';
  let currentFontScaleIdx = 2; // Default 1.0 (100%)

  function applyGlobalFontScale(idx, showNotice = false) {
    const safeIdx = Math.max(0, Math.min(FONT_SCALE_STEPS.length - 1, Number(idx)));
    currentFontScaleIdx = safeIdx;
    const scale = FONT_SCALE_STEPS[safeIdx];
    document.documentElement.style.setProperty('--app-font-scale', String(scale));
    try {
      localStorage.setItem(FONT_SCALE_STORAGE_KEY, String(safeIdx));
    } catch (e) {}
    const decBtn = document.getElementById('header-font-dec');
    const incBtn = document.getElementById('header-font-inc');
    if (decBtn) decBtn.disabled = safeIdx <= 0;
    if (incBtn) incBtn.disabled = safeIdx >= FONT_SCALE_STEPS.length - 1;
    if (showNotice) {
      showToast(`फ़ॉन्ट साइज़: ${Math.round(scale * 100)}%`);
    }
  }

  function changeGlobalFontScale(delta) {
    applyGlobalFontScale(currentFontScaleIdx + delta, true);
  }

  function initGlobalFontScale() {
    let savedIdx = 2;
    try {
      const raw = localStorage.getItem(FONT_SCALE_STORAGE_KEY);
      if (raw !== null && raw !== '') {
        const parsed = parseInt(raw, 10);
        if (Number.isInteger(parsed) && parsed >= 0 && parsed < FONT_SCALE_STEPS.length) {
          savedIdx = parsed;
        }
      }
    } catch (e) {}
    applyGlobalFontScale(savedIdx, false);
  }

  // =========================================================================
  // FAST-SCROLL DRAGGABLE SIDE BAR (Auto-hide after 3s, reappears on scroll)
  // =========================================================================
  function initFastScrollBar() {
    if (window._mtFastScrollBound) return;
    const container = document.getElementById('mt-fast-scroll');
    const track = document.getElementById('mt-fast-scroll-track');
    const thumb = document.getElementById('mt-fast-scroll-thumb');
    const bubble = document.getElementById('mt-fast-scroll-bubble');
    if (!container || !track || !thumb) return;
    window._mtFastScrollBound = true;

    let hideTimeout = null;
    let isDragging = false;
    let rafId = null;
    let cachedMaxScroll = 0;
    let cachedTrackHeight = 200;
    let cachedThumbHeight = 54;
    let metricsCacheTime = 0;
    let lastShownVisible = false;

    function refreshMetrics(force) {
      const now = Date.now();
      if (!force && (now - metricsCacheTime) < 300) return;
      const docEl = document.documentElement;
      const body = document.body;
      const scrollHeight = Math.max(docEl ? docEl.scrollHeight : 0, body ? body.scrollHeight : 0);
      cachedMaxScroll = Math.max(0, scrollHeight - window.innerHeight);
      cachedTrackHeight = track.clientHeight || 200;
      cachedThumbHeight = thumb.offsetHeight || 54;
      metricsCacheTime = now;
    }

    function getMaxScroll(force) {
      refreshMetrics(force);
      return cachedMaxScroll;
    }

    function getScrollY() {
      return window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
    }

    function computeBubbleText(ratio) {
      const activeQs = AppState.activeContext && Array.isArray(AppState.activeContext.questions)
        ? AppState.activeContext.questions
        : null;
      const wsActive = document.getElementById('view-workspace')?.classList.contains('active');
      const dateWrap = document.getElementById('ca-date-quiz-view');
      const dateVisible = dateWrap && dateWrap.style.display !== 'none' && document.getElementById('tab-ca')?.classList.contains('active');
      if ((wsActive || dateVisible) && activeQs && activeQs.length > 0) {
        const total = activeQs.length;
        const approxIdx = Math.min(total, Math.max(1, Math.round(ratio * (total - 1)) + 1));
        return `प्र. ${approxIdx}/${total}`;
      }
      return `${Math.round(ratio * 100)}%`;
    }

    function syncThumbPosition(forceMetrics) {
      const maxScroll = getMaxScroll(forceMetrics);
      if (maxScroll < 260) {
        if (lastShownVisible) {
          container.classList.remove('visible', 'dragging');
          lastShownVisible = false;
        }
        return false;
      }
      const ratio = Math.max(0, Math.min(1, getScrollY() / maxScroll));
      const maxThumbY = Math.max(0, cachedTrackHeight - cachedThumbHeight);
      const y = ratio * maxThumbY;
      thumb.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0)`;
      if (bubble && isDragging) {
        bubble.textContent = computeBubbleText(ratio);
      }
      return true;
    }

    function scheduleAutoHide() {
      if (hideTimeout) clearTimeout(hideTimeout);
      hideTimeout = setTimeout(() => {
        if (!isDragging) {
          container.classList.remove('visible');
          lastShownVisible = false;
          metricsCacheTime = 0;
        }
      }, 2600);
    }

    function revealBar() {
      if (!syncThumbPosition(false)) return;
      if (!lastShownVisible) {
        container.classList.add('visible');
        lastShownVisible = true;
      }
      if (!isDragging) {
        scheduleAutoHide();
      }
    }

    function scrollToClientY(clientY) {
      const maxScroll = getMaxScroll(false);
      if (maxScroll < 1) return;
      const rect = track.getBoundingClientRect();
      const thumbHeight = cachedThumbHeight || 54;
      const usableHeight = Math.max(1, rect.height - thumbHeight);
      const localY = Math.max(0, Math.min(usableHeight, clientY - rect.top - thumbHeight / 2));
      const ratio = localY / usableHeight;
      thumb.style.transform = `translate3d(0, ${localY.toFixed(1)}px, 0)`;
      if (bubble) {
        bubble.textContent = computeBubbleText(ratio);
      }
      window.scrollTo({ top: ratio * maxScroll, behavior: 'auto' });
    }

    function onWindowTouchMove(e) {
      if (!isDragging || !e.touches || !e.touches.length) return;
      e.preventDefault();
      moveDrag(e.touches[0].clientY);
    }

    function onWindowMouseMove(e) {
      if (!isDragging) return;
      e.preventDefault();
      moveDrag(e.clientY);
    }

    function startDrag(clientY) {
      if (getMaxScroll(true) < 260) return;
      isDragging = true;
      if (hideTimeout) {
        clearTimeout(hideTimeout);
        hideTimeout = null;
      }
      container.classList.add('visible', 'dragging');
      lastShownVisible = true;
      // Only attach non-passive touchmove while actively dragging the thumb so normal page scrolling stays 100% compositor-driven
      window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
      window.addEventListener('mousemove', onWindowMouseMove);
      scrollToClientY(clientY);
    }

    function moveDrag(clientY) {
      if (!isDragging) return;
      scrollToClientY(clientY);
    }

    function endDrag() {
      if (!isDragging) return;
      isDragging = false;
      window.removeEventListener('touchmove', onWindowTouchMove, { passive: false });
      window.removeEventListener('mousemove', onWindowMouseMove);
      container.classList.remove('dragging');
      scheduleAutoHide();
    }

    // Invalidate cached scroll dimensions on viewport resize
    window.addEventListener('resize', () => { metricsCacheTime = 0; }, { passive: true });

    // Scroll listener (passive & rAF-throttled for 60fps smoothness)
    window.addEventListener('scroll', () => {
      if (isDragging) return;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        revealBar();
      });
    }, { passive: true });

    // Touch events (only the small fast-scroll thumb itself captures non-passive touchstart)
    container.addEventListener('touchstart', (e) => {
      if (!e.touches || !e.touches.length) return;
      e.preventDefault();
      startDrag(e.touches[0].clientY);
    }, { passive: false });

    window.addEventListener('touchend', endDrag, { passive: true });
    window.addEventListener('touchcancel', endDrag, { passive: true });

    // Mouse events (for desktop preview & mouse dragging)
    container.addEventListener('mousedown', (e) => {
      e.preventDefault();
      startDrag(e.clientY);
    });

    window.addEventListener('mouseup', endDrag);
  }

  function cleanupLegacyStorageBloat() {
    try {
      const activeKeys = new Set([
        ...Object.values(STORAGE_KEYS),
        'mt_special_info_cache_v1',
        'mt_installed_bundles',
        'mt_global_font_scale',
        'mt_rapid_fire_prefs',
        'mt_explicit_logout',
        'mt_google_user_profile_v1',
        'mt_admin_mode_v1',
        'mt_audio_state_v1',
        'mt_audio_playback_v1',
        'mt_audio_drive_cache_v1',
        'mt_audio_prefs_v1'
      ]);
      const keysToRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || activeKeys.has(k)) continue;
        // Purge legacy oversized DB snapshots / deprecated cache keys that slow WebView storage
        if (/^(?:taiyari_db|mt_db_v|app_db_v|mcq_db_|cached_doc_|old_db_)/i.test(k)) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach(k => { try { localStorage.removeItem(k); } catch (_) {} });

      // Compact any bloated wrongVault entries so JSON serialization stays tiny & instant
      if (AppState.wrongVault && typeof AppState.wrongVault === 'object') {
        const entries = Object.entries(AppState.wrongVault);
        if (entries.length > 500) {
          entries.sort((a, b) => ((b[1] && b[1].timestamp) || 0) - ((a[1] && a[1].timestamp) || 0));
          const trimmed = {};
          entries.slice(0, 500).forEach(([id, v]) => { trimmed[id] = v; });
          AppState.wrongVault = trimmed;
        }
        for (const id of Object.keys(AppState.wrongVault)) {
          const item = AppState.wrongVault[id];
          if (item && item.questionObj && typeof item.questionObj === 'object') {
            const q = item.questionObj;
            item.questionObj = {
              id: q.id || id,
              question: q.question || '',
              options: Array.isArray(q.options) ? q.options.slice(0, 4) : [],
              correct_index: getSafeCorrectIndex(q),
              note: q.note || q.explanation || '',
              topic: q.topic || ''
            };
          }
        }
      }
    } catch (_) {}
  }

function init() {
    cacheDomElements();
    loadPersistedData();
    cleanupLegacyStorageBloat();
    applyTheme(AppState.theme);
    initGlobalFontScale();
    initFastScrollBar();
    syncQuizSoundUI();
    bindEvents();
    checkNetworkStatus();
    updateStreakDisplay();
    initFirebaseServices();
    initAdminMode();
    updateAdminModeUI();
    updateDeveloperCardVersion();
    initRapidFirePreferences();
    // Skip blocking startup sanitization loop — bundled data is pre-audited and renderMcqs/handleOptionSelection validate lazily with WeakMap cache
    bindPersistenceLifecycleFlush();
    _coldStartLocalHydratePromise = hydrateAsyncLocalStores();

    // Wait for persistent session hydration (Android SharedPreferences / localStorage / IndexedDB / Firebase Auth)
    // before deciding whether to show the Login Gate or land directly on the Main Home Dashboard
    hydrateSessionOnStartup();
    initSpecialInfoSection();
    initCaRevisionSection();

    // Automatic background update check on app open — shows direct 1-click update popup if a newer release is available
    setTimeout(() => {
      checkForAppUpdates(false);
    }, 1800);
  }

  let _lastForegroundCloudSyncMs = 0;
  let _foregroundCloudSyncPromise = null;

  async function triggerForegroundCloudRefresh(force = false) {
    const now = Date.now();
    if (!force && (now - _lastForegroundCloudSyncMs) < 3500) return false;
    if (_foregroundCloudSyncPromise) return _foregroundCloudSyncPromise;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;

    _lastForegroundCloudSyncMs = now;
    _foregroundCloudSyncPromise = (async () => {
      try {
        if (hasPendingCloudSyncDirty() && hasAnyLocalStudyProgress()) {
          await saveAllUserDataToFirestore(true);
        }
        const restored = await restoreUserDataFromFirestore();
        if (restored) {
          if (AppState.currentTab === 'tab-gk' && typeof renderRajasthanGkTab === 'function') renderRajasthanGkTab();
          else if (AppState.currentTab === 'tab-lsa' && typeof renderLsaTab === 'function') renderLsaTab();
          else if (AppState.currentTab === 'tab-ca' && typeof renderInteractiveCalendar === 'function') renderInteractiveCalendar();
        }
        return restored;
      } catch (_) {
        return false;
      } finally {
        _foregroundCloudSyncPromise = null;
      }
    })();
    return _foregroundCloudSyncPromise;
  }

  // Periodic background cloud sync (upload + download) every 2 minutes while app/tab is active & online
  // Skip completely while reading notes or special info so iOS Web View never refreshes or spikes RAM mid-read!
  setInterval(async () => {
    if (
      typeof document !== 'undefined' &&
      !document.hidden &&
      !document.body.classList.contains('notes-reader-active') &&
      !document.body.classList.contains('special-info-reader-active') &&
      !document.querySelector('#view-workspace.active') &&
      typeof navigator !== 'undefined' &&
      navigator.onLine !== false
    ) {
      try {
        if (typeof hasAnyLocalStudyProgress === 'function' && hasAnyLocalStudyProgress() && typeof saveAllUserDataToFirestore === 'function') {
          await saveAllUserDataToFirestore(true);
        }
      } catch (_) {}
      void triggerForegroundCloudRefresh(false);
    }
  }, 120000);

  window.onNativeAppResumed = function () {
    resumeAppTimers();
    if (typeof autoSyncCurrentAffairsInBackground === 'function' && canRunAutoCaSyncNow()) {
      setTimeout(() => autoSyncCurrentAffairsInBackground(false, { silent: true }), 1200);
    }
    setTimeout(() => { void triggerForegroundCloudRefresh(false); }, 250);
  };

  window.flushPendingCloudSync = function () {
    try {
      MT_TopicStore.updateActiveTopicProgress();
      MT_ProgressStore.saveSnapshot(true);
    } catch (e) {}
    if (firestoreSyncTimeout) {
      clearTimeout(firestoreSyncTimeout);
      firestoreSyncTimeout = null;
    }
    if (hasPendingCloudSyncDirty() || hasAnyLocalStudyProgress()) {
      void saveAllUserDataToFirestore(true);
    }
  };

  function bindPersistenceLifecycleFlush() {
    if (window._mtLifecycleFlushBound) return;
    window._mtLifecycleFlushBound = true;
    const flushNow = () => {
      try {
        MT_TopicStore.updateActiveTopicProgress();
        MT_ProgressStore.saveSnapshot(true);
      } catch (e) {}
      if (firestoreSyncTimeout) {
        clearTimeout(firestoreSyncTimeout);
        firestoreSyncTimeout = null;
      }
      if (hasAnyLocalStudyProgress() || hasPendingCloudSyncDirty()) {
        saveAllUserDataToFirestore();
      }
    };
    let _lastFgCheckTs = 0;
    const safeForegroundRefresh = () => {
      const now = Date.now();
      if (now - _lastFgCheckTs < 3000) return;
      _lastFgCheckTs = now;
      // Never run heavy cloud refresh / auto-sync while a test/quiz is actively open (prevents iOS PWA memory kill/reload)
      const wsActive = Boolean(document.getElementById('view-workspace')?.classList.contains('active'));
      if (wsActive) return;
      void triggerForegroundCloudRefresh(false);
      // Rate-limited auto-sync: runs ONLY if >= 4 hours elapsed and < 4 times today (never every 30s!)
      if (canRunAutoCaSyncNow()) {
        setTimeout(() => {
          if (!document.getElementById('view-workspace')?.classList.contains('active')) {
            autoSyncCurrentAffairsInBackground(false, { silent: true });
          }
        }, 1200);
      }
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        pauseAppTimers();
        flushNow();
      } else {
        resumeAppTimers();
        safeForegroundRefresh();
      }
    });
    window.addEventListener('online', () => {
      if (_cloudSyncRetryTimer) {
        clearTimeout(_cloudSyncRetryTimer);
        _cloudSyncRetryTimer = null;
      }
      _cloudSyncRetryCount = 0;
      const wsActive = Boolean(document.getElementById('view-workspace')?.classList.contains('active'));
      if (!wsActive) {
        void triggerForegroundCloudRefresh(true);
        if (canRunAutoCaSyncNow()) {
          setTimeout(() => {
            if (!document.getElementById('view-workspace')?.classList.contains('active')) {
              autoSyncCurrentAffairsInBackground(false, { silent: true });
            }
          }, 1500);
        }
      }
    });
    window.addEventListener('pagehide', () => {
      pauseAppTimers();
      flushNow();
    });
    window.addEventListener('pageshow', () => {
      resumeAppTimers();
      safeForegroundRefresh();
    });
    window.addEventListener('blur', () => {
      pauseAppTimers();
    });
    window.addEventListener('focus', () => {
      resumeAppTimers();
      safeForegroundRefresh();
    });
  }

  async function hydrateAsyncLocalStores() {
    try {
      const [idbProgress, idbOverlay] = await Promise.all([
        MT_ProgressStore.loadFromIdb(),
        MT_DbStore.loadOverlay()
      ]);

      let changed = false;
      if (idbProgress) {
        if (idbProgress.practiceAnswers && typeof idbProgress.practiceAnswers === 'object') {
          const beforeCount = Object.keys(AppState.practiceAnswers || {}).length;
          AppState.practiceAnswers = { ...idbProgress.practiceAnswers, ...AppState.practiceAnswers };
          snapshotPriorSolvedIds(idbProgress.practiceAnswers);
          if (Object.keys(AppState.practiceAnswers).length > beforeCount) changed = true;
        }
        if (idbProgress.userStats) {
          const prevAtt = AppState.userStats.attempted || 0;
          AppState.userStats.attempted = Math.max(prevAtt, idbProgress.userStats.attempted || 0);
          AppState.userStats.correct = Math.max(AppState.userStats.correct || 0, idbProgress.userStats.correct || 0);
          AppState.userStats.wrong = Math.max(AppState.userStats.wrong || 0, idbProgress.userStats.wrong || 0);
          if (AppState.userStats.attempted > prevAtt) changed = true;
        }
        if (idbProgress.wrongVault && typeof idbProgress.wrongVault === 'object') {
          AppState.wrongVault = { ...idbProgress.wrongVault, ...AppState.wrongVault };
        }
        if (idbProgress.bookmarks && typeof idbProgress.bookmarks === 'object') {
          AppState.bookmarks = { ...idbProgress.bookmarks, ...AppState.bookmarks };
        }
        if (idbProgress.masteryStats && typeof idbProgress.masteryStats === 'object') {
          AppState.masteryStats = { ...idbProgress.masteryStats, ...AppState.masteryStats };
        }
        if (Array.isArray(idbProgress.rapidFireHistory) && idbProgress.rapidFireHistory.length > (AppState.rapidFireHistory || []).length) {
          AppState.rapidFireHistory = idbProgress.rapidFireHistory;
        }
      }

      if (idbOverlay && AppState.db) {
        const isCurrentOverlay = (idbOverlay.schemaVersion === APP_VERSION);
        const needsOverlayHeal = (idbOverlay.schemaVersion !== APP_VERSION);
        let healedOverlay = false;
        ['national_ca', 'rajasthan_ca'].forEach((cat) => {
          const ov = idbOverlay[cat];
          const isRajCat = (cat === 'rajasthan_ca');
          if (!ov || !AppState.db[cat]) return;
          if (ov.doc_url) AppState.db[cat].doc_url = ov.doc_url;
          if (!isCurrentOverlay || hasCompletedLiveCaSync) return; // Never overwrite fresh live-synced CA dates with cached IDB overlay
          if (ov.last_synced) AppState.db[cat].last_synced = ov.last_synced;
          if (Array.isArray(ov.removedDates) && AppState.db[cat].dates) {
            ov.removedDates.forEach(d => {
              if (AppState.db[cat].dates[d]) {
                delete AppState.db[cat].dates[d];
                changed = true;
              }
            });
          }
          if (ov.extraDates && typeof ov.extraDates === 'object') {
            for (const d in ov.extraDates) {
              if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
              const dayObj = ov.extraDates[d];
              if (!dayObj || !Array.isArray(dayObj.questions) || dayObj.questions.length === 0) continue;
              if (needsOverlayHeal) {
                dayObj.questions = dayObj.questions.map(q => sanitizeSingleQuestionRuntime(q, isRajCat) || q);
                healedOverlay = true;
              }
              AppState.db[cat].dates[d] = dayObj;
              changed = true;
            }
          }
        });
        if (healedOverlay) {
          setTimeout(() => { try { MT_DbStore.saveOverlay(AppState.db); } catch (_) {} }, 350);
        }
      }

      if (changed) {
        if (typeof recomputeUserStatsFromState === 'function') recomputeUserStatsFromState();
        MT_ProgressStore.saveSnapshot();
        markCloudSyncDirty();
        scheduleCloudSync(500);
        if (typeof invalidateTabsCache === 'function') invalidateTabsCache();
        const isSubPageOpen = Boolean(
          document.querySelector('#view-workspace.active, #view-special-info-hub.active, #view-special-info-reader.active, #view-ca-revision-hub.active, #view-student-dashboard.active, #view-test-history-detail.active, #view-custom-test.active, #view-profile.active, #view-doc-manage.active, #view-storage.active, #view-admin-login.active')
        );
        if (!isSubPageOpen && typeof renderCurrentTab === 'function') renderCurrentTab();
        if (typeof updateTestStripScore === 'function') updateTestStripScore();
      }
      MT_TopicStore.syncPreviouslySolvedTopics().catch(() => {});
    } catch (e) {
      console.warn('[Async Local Hydrate] Notice:', e);
    }
  }

  let _coldStartLocalHydratePromise = null;
  let _hasRunColdStartSyncOverlay = false;

  let _authLoadingTimeoutId = null;

  function showAuthLoadingOverlay() {
    document.body.classList.add('auth-checking');
    const loader = document.getElementById('view-auth-loading');
    const retryWrap = document.getElementById('auth-loading-retry-wrap');
    if (retryWrap) retryWrap.style.display = 'none';
    if (loader) loader.style.display = 'flex';
    if (_authLoadingTimeoutId) clearTimeout(_authLoadingTimeoutId);
    _authLoadingTimeoutId = setTimeout(() => {
      const rw = document.getElementById('auth-loading-retry-wrap');
      if (rw && document.body.classList.contains('auth-checking')) {
        rw.style.display = 'block';
      }
    }, 8000);
  }

  function hideAuthLoadingOverlay() {
    if (_authLoadingTimeoutId) {
      clearTimeout(_authLoadingTimeoutId);
      _authLoadingTimeoutId = null;
    }
    document.body.classList.remove('auth-checking');
    const loader = document.getElementById('view-auth-loading');
    if (loader) loader.style.display = 'none';
  }

  function showColdStartSyncOverlayImmediate() {
    const overlay = document.getElementById('view-startup-sync-overlay');
    const statusEl = document.getElementById('startup-sync-status-text');
    if (statusEl) statusEl.textContent = 'ताज़ा प्रश्न और डेटा लोड हो रहा है...';
    if (overlay) {
      overlay.classList.remove('is-fading-out');
      overlay.style.display = 'flex';
      document.body.classList.add('startup-sync-blocking');
    }
  }

  // Zero-Blocking Instant Startup: no waiting splash screen; local IndexedDB hydrates immediately,
  // first-time static bank warms silently in background, and CA auto-sync respects the 4x/day budget!
  async function runColdStartBlockingSync() {
    if (_hasRunColdStartSyncOverlay) return;
    _hasRunColdStartSyncOverlay = true;

    const overlay = document.getElementById('view-startup-sync-overlay');
    if (overlay) {
      overlay.style.display = 'none';
      overlay.classList.remove('is-fading-out');
      document.body.classList.remove('startup-sync-blocking');
    }

    try {
      if (_coldStartLocalHydratePromise) {
        await Promise.race([
          _coldStartLocalHydratePromise.catch(() => {}),
          new Promise(resolve => setTimeout(resolve, 600))
        ]);
      }

      if (typeof invalidateTabsCache === 'function') invalidateTabsCache();
      if (typeof setupTodayLiveCard === 'function') setupTodayLiveCard();
      const isSubPageOpen = Boolean(
        document.querySelector('#view-workspace.active, #view-special-info-hub.active, #view-special-info-reader.active, #view-ca-revision-hub.active, #view-student-dashboard.active, #view-test-history-detail.active, #view-custom-test.active, #view-profile.active, #view-doc-manage.active, #view-storage.active, #view-admin-login.active')
      );
      if (!isSubPageOpen && typeof renderCurrentTab === 'function') {
        renderCurrentTab();
      }
      // Immediately force-sync Current Affairs from Google Docs on every app/web startup when online
      if (typeof navigator !== 'undefined' && navigator.onLine !== false && typeof autoSyncCurrentAffairsInBackground === 'function') {
        void autoSyncCurrentAffairsInBackground(true, { silent: true });
      }
      if (typeof updateTestStripScore === 'function') updateTestStripScore();

      // 1. Auto-detect any previously solved chapters from persisted answers (304 KB single scan, 0 KB retained in RAM)
      setTimeout(() => {
        MT_TopicStore.syncPreviouslySolvedTopics().catch(() => {});
      }, 300);

      // 2. Rate-limited CA sync (max 4x/day, min 4h gap) delayed after UI settles so startup is 100% lag-free
      const isOnline = (typeof navigator === 'undefined') ? true : (navigator.onLine !== false);
      if (isOnline && canRunAutoCaSyncNow()) {
        setTimeout(() => {
          autoSyncCurrentAffairsInBackground(false, { silent: true });
        }, 2800);
      }
    } catch (err) {
      console.warn('[ColdStartSync] Notice:', err);
    }
  }

  async function hydrateSessionOnStartup() {
    const startupOverlay = document.getElementById('view-startup-sync-overlay');
    if (startupOverlay) {
      startupOverlay.style.display = 'none';
      startupOverlay.classList.remove('is-fading-out');
    }
    document.body.classList.remove('startup-sync-blocking');

    const isExplicitLogout = localStorage.getItem(EXPLICIT_LOGOUT_KEY) === 'true';
    if (isExplicitLogout) {
      hideAuthLoadingOverlay();
      showAuthGateStep('google');
      return;
    }

    let restoredProfile = await MT_SessionStore.load();

    // 1. Check Native Android Firebase Auth session first (inside Gradle APK)
    const nativeFbUser = getNativeFirebaseUserObj();
    if (nativeFbUser && nativeFbUser.email) {
      currentFirebaseUser = nativeFbUser;
      const cleanEmail = String(nativeFbUser.email || '').trim().toLowerCase();
      const sameSaved = restoredProfile && String(restoredProfile.email || '').toLowerCase() === cleanEmail;
      const cleanPhone = String((sameSaved && restoredProfile.phone) || '').replace(/\D/g, '').trim();
      const cleanName = resolveGoogleDisplayName(
        nativeFbUser.displayName || (sameSaved && restoredProfile.displayName) || '',
        cleanEmail
      );
      const photoURL = String(nativeFbUser.photoURL || (sameSaved && restoredProfile.photoURL) || '').trim();

      const mergedNativeProfile = {
        uid: nativeFbUser.uid,
        displayName: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        photoURL: photoURL,
        googleAuth: true,
        googleAuthVerified: true,
        authProvider: 'native_firebase_google',
        role: (cleanEmail === ADMIN_VERIFIED_EMAIL && cleanPhone === ADMIN_VERIFIED_PHONE) ? 'admin' : 'student',
        loginAt: (sameSaved && restoredProfile.loginAt) || new Date().toISOString()
      };
      await MT_SessionStore.save(mergedNativeProfile);
      hideAuthLoadingOverlay();
      hideAuthGate();
      updateAuthProfileUI(mergedNativeProfile);
      navigateToMainHomeDashboard();
      setTimeout(() => { void restoreThenSyncCloudData(true); }, 250);
      void runColdStartBlockingSync();
      return;
    }

    // 2. Instant Cold-Start Path for returning Web / iPhone PWA users with verified cached profile:
    // Reveal the Home UI immediately (<50ms) and run Firebase Auth + Firestore sync non-blocking in background!
    if (isValidAuthenticatedProfile(restoredProfile)) {
      const cleanEmail = String(restoredProfile.email || '').trim().toLowerCase();
      restoredProfile.email = cleanEmail;
      restoredProfile.displayName = resolveGoogleDisplayName(restoredProfile.displayName, cleanEmail);
      await MT_SessionStore.save(restoredProfile);
      hideAuthLoadingOverlay();
      hideAuthGate();
      updateAuthProfileUI(restoredProfile);
      navigateToMainHomeDashboard();
      void runColdStartBlockingSync();

      // Prompt Native Firebase upgrade inside Android APK if user had a legacy local-only login
      try {
        const nativeBridge = getNativeAndroidBridge();
        if (
          nativeBridge &&
          typeof nativeBridge.isNativeFirebaseReady === 'function' &&
          nativeBridge.isNativeFirebaseReady() &&
          !getNativeFirebaseUserObj() &&
          typeof nativeBridge.signInWithGoogleNative === 'function' &&
          !sessionStorage.getItem('mt_native_fb_upgrade_prompted')
        ) {
          sessionStorage.setItem('mt_native_fb_upgrade_prompted', '1');
          setTimeout(() => {
            showToast('☁️ Firebase क्लाउड सिंक चालू करने हेतु अपना Google खाता एक बार चुनें...');
            try { nativeBridge.signInWithGoogleNative(); } catch (_) {}
          }, 1200);
        }
      } catch (e) {}

      // Background non-blocking Firebase Auth & Firestore union-sync on iPhone/Web
      (async () => {
        let fbUser = null;
        if (window.MTCloud && typeof window.MTCloud.waitForAuthReady === 'function') {
          try { fbUser = await window.MTCloud.waitForAuthReady(3500); } catch (_) {}
        } else if (window.MTCloud && typeof window.MTCloud.getCurrentUser === 'function') {
          fbUser = window.MTCloud.getCurrentUser();
        }
        if (fbUser && fbUser.email) {
          currentFirebaseUser = fbUser;
          const fbEmail = fbUser.email.trim().toLowerCase();
          const sameUser = cleanEmail === fbEmail;
          const fbPhone = String((sameUser && restoredProfile.phone) || '').replace(/\D/g, '').trim();
          const fbProfile = {
            uid: fbUser.uid,
            displayName: resolveGoogleDisplayName(fbUser.displayName || restoredProfile.displayName || '', fbEmail),
            email: fbEmail,
            phone: fbPhone,
            photoURL: String(fbUser.photoURL || restoredProfile.photoURL || '').trim(),
            googleAuth: true,
            googleAuthVerified: true,
            authProvider: 'firebase_google',
            role: (fbEmail === ADMIN_VERIFIED_EMAIL && fbPhone === ADMIN_VERIFIED_PHONE) ? 'admin' : 'student',
            loginAt: restoredProfile.loginAt || new Date().toISOString()
          };
          await MT_SessionStore.save(fbProfile);
          updateAuthProfileUI(fbProfile);
          await restoreThenSyncCloudData(true);
        }
      })();
      return;
    }

    // 3. No local session cached: briefly check Web Firebase Auth before presenting Login Gate
    showAuthLoadingOverlay();
    let fbUser = null;
    if (window.MTCloud && typeof window.MTCloud.waitForAuthReady === 'function') {
      try {
        fbUser = await window.MTCloud.waitForAuthReady(1800);
      } catch (e) {}
    } else if (window.MTCloud && typeof window.MTCloud.getCurrentUser === 'function') {
      fbUser = window.MTCloud.getCurrentUser();
    }

    if (fbUser && fbUser.email) {
      const cleanEmail = fbUser.email.trim().toLowerCase();
      const cleanName = resolveGoogleDisplayName(fbUser.displayName || '', cleanEmail);
      const photoURL = String(fbUser.photoURL || '').trim();
      const mergedProfile = {
        uid: fbUser.uid,
        displayName: cleanName,
        email: cleanEmail,
        phone: '',
        photoURL: photoURL,
        googleAuth: true,
        googleAuthVerified: true,
        authProvider: 'firebase_google',
        role: 'student',
        loginAt: new Date().toISOString()
      };
      await MT_SessionStore.save(mergedProfile);
      hideAuthLoadingOverlay();
      hideAuthGate();
      updateAuthProfileUI(mergedProfile);
      navigateToMainHomeDashboard();
      setTimeout(() => { void restoreThenSyncCloudData(true); }, 200);
      void runColdStartBlockingSync();
      return;
    }

    // Not signed in with Google Gmail: strictly lock app and present Mandatory Google Gmail Login Gate
    hideAuthLoadingOverlay();
    showAuthGateStep('google');
  }

  function syncAppHeaderHeight() {
    const headerEl = document.querySelector('.app-header');
    if (!headerEl) return;
    const h = Math.round(headerEl.getBoundingClientRect().height || headerEl.offsetHeight || 0);
    if (h >= 40 && document.documentElement && document.documentElement.style && typeof document.documentElement.style.setProperty === 'function') {
      document.documentElement.style.setProperty('--app-header-height', `${h}px`);
    }
  }

  function cacheDomElements() {
    syncAppHeaderHeight();
    if (!window._mtHeaderResizeBound) {
      window._mtHeaderResizeBound = true;
      window.addEventListener('resize', syncAppHeaderHeight, { passive: true });
    }

    DOM.headerStreak = document.getElementById('header-streak-badge');
    DOM.headerSyncStatus = document.getElementById('header-sync-status');
    DOM.tabViews = document.querySelectorAll('.view-section');
    DOM.navTabs = document.querySelectorAll('.nav-tab-btn');
    
    // Views
    DOM.viewCa = document.getElementById('tab-ca');
    DOM.viewGk = document.getElementById('tab-gk');
    DOM.viewLsa = document.getElementById('tab-lsa');
    DOM.viewNotes = document.getElementById('tab-notes');
    DOM.viewSettings = document.getElementById('tab-settings');
    DOM.viewWorkspace = document.getElementById('view-workspace');
    DOM.viewCustomTest = document.getElementById('view-custom-test');
    DOM.viewStudentDashboard = document.getElementById('view-student-dashboard');
    DOM.viewTestHistoryDetail = document.getElementById('view-test-history-detail');
    
    // Modals
    DOM.scorecardModal = document.getElementById('scorecard-modal');
    DOM.printModal = document.getElementById('print-modal');
    DOM.streakModal = document.getElementById('streak-modal');
  }

  function loadPersistedData() {
    // Theme
    AppState.theme = localStorage.getItem(STORAGE_KEYS.THEME) || 'light';

    // Quiz Sound Effects (default ON)
    try {
      const savedSound = localStorage.getItem(STORAGE_KEYS.QUIZ_SOUND);
      AppState.quizSoundEnabled = (savedSound === null) ? true : (savedSound === 'true');
    } catch (e) {
      AppState.quizSoundEnabled = true;
    }

    // Streak
    try {
      const streakData = JSON.parse(localStorage.getItem(STORAGE_KEYS.STREAK) || '{}');
      AppState.streakDays = streakData.days || 6;
      AppState.lastPracticeDate = streakData.lastDate || null;
    } catch (e) {
      AppState.streakDays = 6;
    }

    // Vault & Bookmarks
    try {
      AppState.wrongVault = JSON.parse(localStorage.getItem(STORAGE_KEYS.VAULT) || '{}');
      AppState.bookmarks = JSON.parse(localStorage.getItem(STORAGE_KEYS.BOOKMARKS) || '{}');
      AppState.masteryStats = JSON.parse(localStorage.getItem(STORAGE_KEYS.MASTERY) || '{}');
    } catch (e) {
      AppState.wrongVault = {};
      AppState.bookmarks = {};
      AppState.masteryStats = {};
    }

    // Practice Answers (Persisted across sessions)
    try {
      AppState.practiceAnswers = JSON.parse(localStorage.getItem(STORAGE_KEYS.PRACTICE_ANSWERS) || '{}');
    } catch (e) {
      AppState.practiceAnswers = {};
    }

    try {
      AppState.userStats = JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_STATS) || '{"attempted":0,"correct":0,"wrong":0}');
    } catch(e) {
      AppState.userStats = { attempted: 0, correct: 0, wrong: 0 };
    }

    try {
      AppState.rapidFireHistory = JSON.parse(localStorage.getItem(STORAGE_KEYS.RAPID_FIRE_HISTORY) || '[]');
    } catch(e) {
      AppState.rapidFireHistory = [];
    }

    // Merge durable Android Native progress file synchronously (if inside APK)
    try {
      const nativeSnap = MT_ProgressStore.loadSyncNative();
      if (nativeSnap && typeof nativeSnap === 'object') {
        if (nativeSnap.practiceAnswers && typeof nativeSnap.practiceAnswers === 'object') {
          AppState.practiceAnswers = { ...nativeSnap.practiceAnswers, ...AppState.practiceAnswers };
        }
        if (nativeSnap.userStats) {
          AppState.userStats.attempted = Math.max(AppState.userStats.attempted || 0, nativeSnap.userStats.attempted || 0);
          AppState.userStats.correct = Math.max(AppState.userStats.correct || 0, nativeSnap.userStats.correct || 0);
          AppState.userStats.wrong = Math.max(AppState.userStats.wrong || 0, nativeSnap.userStats.wrong || 0);
        }
        if (nativeSnap.wrongVault && typeof nativeSnap.wrongVault === 'object') {
          AppState.wrongVault = { ...nativeSnap.wrongVault, ...AppState.wrongVault };
        }
        if (nativeSnap.bookmarks && typeof nativeSnap.bookmarks === 'object') {
          AppState.bookmarks = { ...nativeSnap.bookmarks, ...AppState.bookmarks };
        }
        if (nativeSnap.masteryStats && typeof nativeSnap.masteryStats === 'object') {
          AppState.masteryStats = { ...nativeSnap.masteryStats, ...AppState.masteryStats };
        }
        if (Array.isArray(nativeSnap.rapidFireHistory) && nativeSnap.rapidFireHistory.length > (AppState.rapidFireHistory || []).length) {
          AppState.rapidFireHistory = nativeSnap.rapidFireHistory;
        }
      }
    } catch (e) {}

    // Snapshot IDs already solved BEFORE this app launch (for reopen-only unsolved-first ordering)
    snapshotPriorSolvedIds(AppState.practiceAnswers);

    // Database (Always initialize from bundled INITIAL_DATA and keep 15MB DB OUT of 5MB localStorage!)
    try {
      const savedDbStr = localStorage.getItem(STORAGE_KEYS.DB);
      const currentInstalled = getInstalledBundles();
      let legacyParsed = null;
      if (savedDbStr) {
        try {
          legacyParsed = JSON.parse(savedDbStr);
        } catch (e) {
          legacyParsed = null;
        }
        // Immediately free 5MB localStorage quota by removing legacy full-DB blob
        try {
          localStorage.removeItem(STORAGE_KEYS.DB);
        } catch (e) {}
      }

      const cloneInitialDataLight = (initData) => {
        if (!initData || typeof initData !== 'object') return {};
        const cloneCa = (catObj) => {
          if (!catObj || typeof catObj !== 'object') return { linked: true, dates: {} };
          return {
            ...catObj,
            dates: catObj.dates ? { ...catObj.dates } : {}
          };
        };
        const out = {
          ...initData,
          config: initData.config ? { ...initData.config } : {},
          national_ca: cloneCa(initData.national_ca),
          rajasthan_ca: cloneCa(initData.rajasthan_ca),
          rajasthan_gk: initData.rajasthan_gk ? { ...initData.rajasthan_gk } : {},
          lsa_subjects: initData.lsa_subjects ? { ...initData.lsa_subjects } : {}
        };
        if (out.rajasthan_gk && out.rajasthan_gk.science) {
          out.science = out.rajasthan_gk.science;
        }
        return out;
      };

      if (window.INITIAL_DATA) {
        MT_DbStore.captureInitialCaFingerprints(window.INITIAL_DATA);
        const fresh = cloneInitialDataLight(window.INITIAL_DATA);
        if (!fresh.config) fresh.config = {};
        fresh.config.version = APP_VERSION;
        fresh.config.build_number = APP_BUILD_CODE;
        fresh.config.ca_curated_v5550 = true;
        fresh.config.ca_curated_v601 = true;
        fresh.config.ca_curated_v605 = true;
        fresh.config.options_audited_v610 = true;
        fresh.config.mcq_quality_v642 = true;

        // Preserve custom user doc_url links from legacy localStorage while NEVER overwriting clean v6.1.0 GK/LSA/CA banks
        if (legacyParsed && typeof legacyParsed === 'object') {
          ['national_ca', 'rajasthan_ca'].forEach(cat => {
            if (legacyParsed[cat] && legacyParsed[cat].doc_url && fresh[cat]) {
              fresh[cat].doc_url = legacyParsed[cat].doc_url;
            }
          });
        }
        AppState.db = fresh;
        // Release duplicate CA date references on window.INITIAL_DATA so GC can reclaim replaced days on low-RAM phones
        try {
          if (window.INITIAL_DATA.national_ca && window.INITIAL_DATA.national_ca.dates) {
            window.INITIAL_DATA.national_ca.dates = null;
          }
          if (window.INITIAL_DATA.rajasthan_ca && window.INITIAL_DATA.rajasthan_ca.dates) {
            window.INITIAL_DATA.rajasthan_ca.dates = null;
          }
        } catch (_) {}
      } else if (legacyParsed) {
        AppState.db = legacyParsed;
      } else {
        AppState.db = {};
      }

      if (AppState.db.lsa_subjects && AppState.db.lsa_subjects.computer) {
        delete AppState.db.lsa_subjects.computer;
      }
      if (AppState.db.lsa_subjects && AppState.db.lsa_subjects.dainik_vigyan) {
        delete AppState.db.lsa_subjects.dainik_vigyan;
      }
      if (AppState.db.lsa_subjects && AppState.db.lsa_subjects.pashu_sharir_rachna) {
        delete AppState.db.lsa_subjects.pashu_sharir_rachna;
      }

      // Defer non-critical saved-question healing & overlay persistence off the critical startup frame
      setTimeout(() => {
        try {
          refreshCachedSavedQuestionsFromDb();
          saveDatabase();
        } catch (_) {}
      }, 900);
    } catch (e) {
      console.warn("Error loading stored DB, falling back to INITIAL_DATA:", e);
      AppState.db = window.INITIAL_DATA ? { ...window.INITIAL_DATA } : {};
    }
  }

  // Runtime MCQ Sanitization & Saved-Question Healing Helpers (v6.4.6+)
  function sanitizeSingleQuestionRuntime(q, isRaj) {
    if (!q || typeof q !== 'object' || !Array.isArray(q.options)) return q;
    // पहले से stored 4 options (किसी भी ID — LSA_/GEO_ के साथ LPM_/POL_LINE_/
    // NCA_/RCA_ आदि भी) और Doc के explicit options runtime पर pool से कभी
    // नहीं बदले जाएँगे — सिर्फ़ validation/report होगा। Options अधूरे/
    // duplicate हों या correct_index मेल न खाए तो hold_for_review रहेगा,
    // default 0 या pool-fill नहीं होगा।
    const opts = q.options;
    const trimmed = opts.map(o => String(o || '').trim());
    const normKey = s => s.replace(/\s+/g, ' ').trim().toLowerCase().replace(/[।.]+$/, '');
    const hasCi = q.correct_index !== undefined && q.correct_index !== null && q.correct_index !== '';
    const hasCiAlt = q.correctIndex !== undefined && q.correctIndex !== null && q.correctIndex !== '';
    const ciRaw = hasCi ? Number(q.correct_index) : (hasCiAlt ? Number(q.correctIndex) : NaN);
    const mismatch = hasCi && hasCiAlt && Number(q.correct_index) !== Number(q.correctIndex);
    const ciValid = !mismatch && Number.isInteger(ciRaw) && ciRaw >= 0 && ciRaw < opts.length;
    const issues = [];
    if (opts.length !== 4) issues.push('options_not_4');
    if (trimmed.some(o => !o)) issues.push('empty_option');
    if (new Set(trimmed.map(normKey)).size !== trimmed.length) issues.push('duplicate_options');
    if (mismatch) issues.push('correct_index_mismatch');
    if (!ciValid && !mismatch) issues.push('invalid_correct_index');

    const out = {
      ...q,
      options: opts.slice(),
      correct_index: ciValid ? ciRaw : -1,
      correctIndex: ciValid ? ciRaw : -1
    };
    if (issues.length > 0) {
      out.hold_for_review = true;
      out.hold_reason = issues.join(',');
      out.validation_issues = issues;
      return out;
    }
    // Validation/report only — options नहीं बदलेंगे।
    try {
      const parser = window.TaiyariParser;
      if (parser && typeof parser.validateMCQStrict === 'function') {
        const strictRes = parser.validateMCQStrict(out);
        if (strictRes && !strictRes.valid && Array.isArray(strictRes.reasons) && strictRes.reasons.length > 0) {
          out.validation_issues = strictRes.reasons;
        }
      }
    } catch (_) {}
    return out;
  }

  function sanitizeBundleChapters(chapters, isRaj) {
    if (!Array.isArray(chapters)) return;
    chapters.forEach((ch) => {
      if (ch && Array.isArray(ch.questions)) {
        ch.questions = excludeHeldQuestions(ch.questions)
          .map((q) => sanitizeSingleQuestionRuntime(q, isRaj))
          .filter((q) => !isHeldForReview(q));
      }
    });
  }

  function sanitizeLsaSubjectsObj(lsaObj) {
    if (!lsaObj || typeof lsaObj !== 'object') return;
    Object.values(lsaObj).forEach((subj) => {
      if (subj && Array.isArray(subj.chapters)) {
        sanitizeBundleChapters(subj.chapters, false);
      }
    });
  }

  function buildLiveCleanQuestionIndex() {
    const byId = new Map();
    const byQText = new Map();
    const normQ = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const addQ = (q) => {
      if (!q || typeof q !== 'object' || !Array.isArray(q.options) || q.options.length !== 4) return;
      if (q.id && !byId.has(q.id)) byId.set(q.id, q);
      const nq = normQ(q.question);
      if (nq.length >= 12 && !byQText.has(nq)) byQText.set(nq, q);
    };
    const db = AppState.db;
    if (!db) return { byId, byQText };
    ['national_ca', 'rajasthan_ca'].forEach((cat) => {
      const dates = db[cat] && db[cat].dates;
      if (dates && typeof dates === 'object') {
        Object.values(dates).forEach((entry) => {
          const qs = Array.isArray(entry) ? entry : (entry && entry.questions);
          if (Array.isArray(qs)) qs.forEach(addQ);
        });
      }
    });
    if (db.rajasthan_gk && typeof db.rajasthan_gk === 'object') {
      Object.values(db.rajasthan_gk).forEach((subj) => {
        if (subj && Array.isArray(subj.chapters)) subj.chapters.forEach((ch) => (ch.questions || []).forEach(addQ));
      });
    }
    if (db.lsa_subjects && typeof db.lsa_subjects === 'object') {
      Object.values(db.lsa_subjects).forEach((subj) => {
        if (subj && Array.isArray(subj.chapters)) subj.chapters.forEach((ch) => (ch.questions || []).forEach(addQ));
      });
    }
    if (db.science && Array.isArray(db.science.chapters)) {
      db.science.chapters.forEach((ch) => (ch.questions || []).forEach(addQ));
    }
    return { byId, byQText };
  }

  function refreshCachedSavedQuestionsFromDb() {
    try {
      const vaultKeys = Object.keys(AppState.wrongVault || {});
      const bmKeys = Object.keys(AppState.bookmarks || {});
      if (vaultKeys.length === 0 && bmKeys.length === 0) return false;
      const { byId, byQText } = buildLiveCleanQuestionIndex();
      const normQ = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
      let mutatedVault = false;
      let mutatedBm = false;

      const healQuestionObj = (qObj, fallbackId) => {
        if (!qObj || typeof qObj !== 'object') return { q: qObj, changed: false };
        const qId = qObj.id || fallbackId;
        const live = (qId && byId.get(qId)) || byQText.get(normQ(qObj.question));
        if (live) {
          const sameOpts = JSON.stringify(qObj.options) === JSON.stringify(live.options);
          const sameIdx = qObj.correct_index === live.correct_index;
          const sameNote = (qObj.note || '') === (live.note || '');
          if (!sameOpts || !sameIdx || !sameNote) {
            return {
              q: {
                ...qObj,
                question: live.question || qObj.question,
                options: [...live.options],
                correct_index: live.correct_index,
                note: live.note !== undefined ? live.note : qObj.note
              },
              changed: true
            };
          }
          return { q: qObj, changed: false };
        }
        const isRaj = /^RCA_|^GEO_|^HIST_|^AC_|^POL/.test(String(qId || ''));
        const sanitized = sanitizeSingleQuestionRuntime(JSON.parse(JSON.stringify(qObj)), isRaj);
        if (sanitized && JSON.stringify(sanitized.options) !== JSON.stringify(qObj.options)) {
          return { q: sanitized, changed: true };
        }
        return { q: qObj, changed: false };
      };

      vaultKeys.forEach((k) => {
        const entry = AppState.wrongVault[k];
        if (!entry || typeof entry !== 'object') return;
        const targetQ = entry.questionObj || entry;
        const res = healQuestionObj(targetQ, k);
        if (res.changed) {
          if (entry.questionObj) entry.questionObj = res.q;
          else AppState.wrongVault[k] = res.q;
          mutatedVault = true;
        }
      });

      bmKeys.forEach((k) => {
        const entry = AppState.bookmarks[k];
        if (!entry || typeof entry !== 'object') return;
        const targetQ = entry.questionObj || entry;
        const res = healQuestionObj(targetQ, k);
        if (res.changed) {
          if (entry.questionObj) entry.questionObj = res.q;
          else AppState.bookmarks[k] = res.q;
          mutatedBm = true;
        }
      });

      if (mutatedVault) {
        try { localStorage.setItem(STORAGE_KEYS.VAULT, JSON.stringify(AppState.wrongVault)); } catch (_) {}
      }
      if (mutatedBm) {
        try { localStorage.setItem(STORAGE_KEYS.BOOKMARKS, JSON.stringify(AppState.bookmarks)); } catch (_) {}
      }
      return mutatedVault || mutatedBm;
    } catch (e) {
      console.warn('[Saved Question Heal] Notice:', e);
      return false;
    }
  }

  function saveDatabase() {
    try {
      // Never write the 15MB bundled INITIAL_DATA into 5MB localStorage — persist only lightweight overlays in IndexedDB
      try { localStorage.removeItem(STORAGE_KEYS.DB); } catch (_) {}
      MT_DbStore.saveOverlay(AppState.db);
      updateStorageStatsUI();
    } catch (e) {
      console.warn("Error saving DB overlay:", e);
    }
  }

  function saveVault() {
    // Batched via debounced idle MT_ProgressStore.saveSnapshot() so option clicks NEVER stall on synchronous JSON.stringify/localStorage
    MT_ProgressStore.saveSnapshot();
    updateVaultBadge();
    markCloudSyncDirty();
    scheduleCloudSync(2500);
  }

  function saveBookmarks() {
    MT_ProgressStore.saveSnapshot();
    updateBookmarksBadge();
    markCloudSyncDirty();
    scheduleCloudSync(2500);
  }

  function saveMastery() {
    MT_ProgressStore.saveSnapshot();
    markCloudSyncDirty();
    scheduleCloudSync(2500);
  }

  function savePracticeAnswers() {
    MT_ProgressStore.saveSnapshot();
    invalidateTabsCache();
    markCloudSyncDirty();
    scheduleCloudSync(2500);
  }

  // ================= TELEGRAM-STYLE CONFETTI & QUIZ SOUND EFFECTS =================
  let quizAudioCtx = null;
  let confettiCanvasEl = null;
  let confettiParticles = [];
  let confettiRafId = null;
  let confettiLastFrameTs = 0;
  const celebratedCorrectKeys = new Set();

  function syncQuizSoundUI() {
    const enabled = AppState.quizSoundEnabled !== false;
    const toggleEl = document.getElementById('toggle-quiz-sound');
    const subEl = document.getElementById('quiz-sound-sub');
    const iconEl = document.getElementById('quiz-sound-icon');
    if (toggleEl) toggleEl.checked = enabled;
    if (subEl) {
      subEl.textContent = enabled
        ? 'सही व गलत उत्तर पर साउंड इफ़ेक्ट चालू है'
        : 'क्विज़ साउंड इफ़ेक्ट बंद है';
    }
    if (iconEl) iconEl.textContent = enabled ? '🔊' : '🔇';
  }

  function setQuizSoundEnabled(enabled, playPreview = false) {
    AppState.quizSoundEnabled = !!enabled;
    try {
      localStorage.setItem(STORAGE_KEYS.QUIZ_SOUND, AppState.quizSoundEnabled ? 'true' : 'false');
    } catch (e) {}
    syncQuizSoundUI();
    if (AppState.quizSoundEnabled && playPreview) {
      playCorrectAnswerSound();
    }
  }

  function playCorrectAnswerSound() {
    if (!AppState.quizSoundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!quizAudioCtx) {
        quizAudioCtx = new AudioCtx();
      }
      if (quizAudioCtx.state === 'suspended' && typeof quizAudioCtx.resume === 'function') {
        quizAudioCtx.resume().catch(() => {});
      }

      const now = quizAudioCtx.currentTime;

      // Soft warm two-note success chime (D5 -> A5)
      const masterGain = quizAudioCtx.createGain();
      masterGain.gain.setValueAtTime(0.14, now);
      masterGain.connect(quizAudioCtx.destination);

      const osc1 = quizAudioCtx.createOscillator();
      const gain1 = quizAudioCtx.createGain();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(587.33, now);
      osc1.frequency.exponentialRampToValueAtTime(659.25, now + 0.065);
      gain1.gain.setValueAtTime(0.001, now);
      gain1.gain.linearRampToValueAtTime(0.85, now + 0.012);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc1.connect(gain1);
      gain1.connect(masterGain);
      osc1.start(now);
      osc1.stop(now + 0.12);

      const osc2 = quizAudioCtx.createOscillator();
      const gain2 = quizAudioCtx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(880.0, now + 0.055);
      gain2.gain.setValueAtTime(0.001, now + 0.055);
      gain2.gain.linearRampToValueAtTime(0.9, now + 0.072);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc2.connect(gain2);
      gain2.connect(masterGain);
      osc2.start(now + 0.055);
      osc2.stop(now + 0.27);
    } catch (e) {
      // Safely ignore audio playback errors on restricted devices
    }
  }

  let wrongAnswerAudioEl = null;
  function playWrongAnswerSound() {
    if (!AppState.quizSoundEnabled) return;
    if (typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent)) return;
    try {
      const soundSrc = './assets/aistudio/duolingo-wrong-sound-effect_2d711c81.mp3';
      if (!wrongAnswerAudioEl) {
        wrongAnswerAudioEl = new Audio(soundSrc);
        wrongAnswerAudioEl.preload = 'auto';
        wrongAnswerAudioEl.volume = 0.85;
      }
      wrongAnswerAudioEl.currentTime = 0;
      const playPromise = wrongAnswerAudioEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {});
      }
    } catch (e) {
      // Safely ignore audio playback errors on restricted devices
    }
  }

  function ensureConfettiCanvas() {
    if (confettiCanvasEl && document.body.contains(confettiCanvasEl)) {
      return confettiCanvasEl;
    }
    const canvas = document.createElement('canvas');
    canvas.id = 'mt-confetti-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    confettiCanvasEl = canvas;
    return canvas;
  }

  function triggerCorrectAnswerConfetti() {
    try {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return;
      }
      const canvas = ensureConfettiCanvas();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      const vw = window.innerWidth || document.documentElement.clientWidth || 390;
      const vh = window.innerHeight || document.documentElement.clientHeight || 800;

      if (canvas.width !== Math.round(vw * dpr) || canvas.height !== Math.round(vh * dpr)) {
        canvas.width = Math.round(vw * dpr);
        canvas.height = Math.round(vh * dpr);
      }

      const palette = [
        '#ff3b30', '#ff9500', '#ffcc00', '#34c759',
        '#00c7be', '#007aff', '#af52de', '#ff2d55', '#ffd60a'
      ];

      // Telegram Quiz style upward burst from bottom-center (lightweight 36 particles for 60fps Android WebView)
      const originX = vw * 0.5;
      const originY = vh * 0.88;
      const heightScale = Math.max(0.85, Math.min(1.3, vh / 780));
      const count = 36;

      for (let i = 0; i < count; i++) {
        // Fan spread upward (-90 deg +/- 38 deg)
        const angleDeg = -90 + (Math.random() - 0.5) * 76;
        const angleRad = (angleDeg * Math.PI) / 180;
        // High initial upward burst velocity (45-52 range)
        const startVelocity = (45 + Math.random() * 7) * 0.42 * heightScale;
        const shape = Math.random() < 0.78 ? 'rect' : 'circle';

        confettiParticles.push({
          x: originX + (Math.random() - 0.5) * 28,
          y: originY + (Math.random() - 0.5) * 10,
          vx: Math.cos(angleRad) * startVelocity * (0.72 + Math.random() * 0.48),
          vy: Math.sin(angleRad) * startVelocity * (0.85 + Math.random() * 0.3),
          size: 5.5 + Math.random() * 4.5,
          aspect: 0.48 + Math.random() * 0.38,
          color: palette[i % palette.length],
          shape,
          rotation: Math.random() * Math.PI * 2,
          rotSpeed: (Math.random() - 0.5) * 0.24,
          tilt: Math.random() * Math.PI * 2,
          tiltSpeed: 0.1 + Math.random() * 0.14,
          wobble: Math.random() * Math.PI * 2,
          wobbleSpeed: 0.07 + Math.random() * 0.06,
          decay: 0.925 + Math.random() * 0.025,
          gravity: 0.42 + Math.random() * 0.16,
          age: 0,
          maxAge: 95 + Math.random() * 35
        });
      }

      if (!confettiRafId) {
        confettiLastFrameTs = performance.now();
        const step = (nowTs) => {
          const rawDt = (nowTs - confettiLastFrameTs) / 16.667;
          const dt = Math.max(0.4, Math.min(rawDt, 2.2));
          confettiLastFrameTs = nowTs;

          const ctx = canvas.getContext('2d');
          if (!ctx) {
            confettiParticles = [];
            confettiRafId = null;
            return;
          }

          ctx.save();
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, vw, vh);

          const nextAlive = [];
          for (let i = 0; i < confettiParticles.length; i++) {
            const p = confettiParticles[i];
            p.age += dt;
            if (p.age >= p.maxAge || p.y > vh + 40) continue;

            const drag = Math.pow(p.decay, dt);
            p.vx *= drag;
            p.vy = p.vy * drag + p.gravity * dt;
            p.wobble += p.wobbleSpeed * dt;
            p.x += (p.vx + Math.sin(p.wobble) * 0.75) * dt;
            p.y += p.vy * dt;
            p.rotation += p.rotSpeed * dt;
            p.tilt += p.tiltSpeed * dt;

            const lifeRatio = p.age / p.maxAge;
            const alpha = lifeRatio > 0.72 ? Math.max(0, 1 - (lifeRatio - 0.72) / 0.28) : 1;

            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rotation);
            ctx.fillStyle = p.color;

            if (p.shape === 'rect') {
              const flipScale = Math.cos(p.tilt);
              ctx.scale(1, Math.abs(flipScale) < 0.18 ? 0.18 : flipScale);
              ctx.fillRect(-p.size * 0.5, -p.size * p.aspect * 0.5, p.size, p.size * p.aspect);
            } else {
              ctx.beginPath();
              ctx.arc(0, 0, p.size * 0.34, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
            nextAlive.push(p);
          }
          ctx.restore();

          confettiParticles = nextAlive;
          if (confettiParticles.length > 0) {
            confettiRafId = requestAnimationFrame(step);
          } else {
            confettiRafId = null;
            if (confettiCanvasEl && confettiCanvasEl.parentNode) {
              confettiCanvasEl.remove();
              confettiCanvasEl = null;
            }
          }
        };
        confettiRafId = requestAnimationFrame(step);
      }
    } catch (e) {
      // Never block quiz interaction if canvas fails
    }
  }

  function celebrateCorrectAnswer(qId) {
    const scopeKey = `${AppState.activeContext?.type || 'ca'}:${AppState.activeContext?.chapterId || AppState.activeContext?.dateKey || AppState.activeCaDateKey || 'session'}:${qId}`;
    if (celebratedCorrectKeys.has(scopeKey)) return;
    celebratedCorrectKeys.add(scopeKey);
    // Avoid heavy full-screen confetti canvas GPU/RAM spikes inside Android WebView APK
    if (!(window.AndroidNative || window.location.protocol === 'file:')) {
      triggerCorrectAnswerConfetti();
    }
    playCorrectAnswerSound();
  }

  function applyTheme(theme) {
    // Only 3 clean high-performance themes: light, dark, oled
    const allowedThemes = { light: 'light', dark: 'dark', oled: 'oled' };
    const normalizedTheme = allowedThemes[theme] || 'light';
    AppState.theme = normalizedTheme;
    const isDark = normalizedTheme === 'dark' || normalizedTheme === 'oled';
    document.documentElement.setAttribute('data-theme', normalizedTheme);
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem(STORAGE_KEYS.THEME, normalizedTheme);

    // Keep iOS Safari / Android PWA status-bar theme-color synced with active theme
    const themeColorMeta = document.getElementById('mt-theme-color-meta') || document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      const themeColorMap = {
        oled: '#000000',
        dark: '#0b1120',
        light: '#f8fafc'
      };
      themeColorMeta.setAttribute('content', themeColorMap[normalizedTheme] || '#f8fafc');
    }

    try {
      window.dispatchEvent(new CustomEvent('mt-theme-changed', { detail: { theme: normalizedTheme, isDark } }));
    } catch (_) {}

    // Update top header quick toggle button icon with crisp Retina vector SVG (Light -> Dark -> OLED)
    const headerToggle = document.getElementById('header-theme-toggle');
    if (headerToggle) {
      if (normalizedTheme === 'oled') {
        headerToggle.innerHTML = `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" shape-rendering="geometricPrecision" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" fill="currentColor" fill-opacity="0.22"/><path d="M19 3v4"/><path d="M21 5h-4"/></svg>`;
      } else if (normalizedTheme === 'dark') {
        headerToggle.innerHTML = `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" shape-rendering="geometricPrecision" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`;
      } else {
        headerToggle.innerHTML = `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" shape-rendering="geometricPrecision" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>`;
      }
    }

    // Update active state in theme picker modal & Settings drawer quick switcher
    document.querySelectorAll('.theme-card-option, .drawer-theme-pill').forEach(card => {
      if (card.getAttribute('data-theme') === normalizedTheme) {
        card.classList.add('active');
      } else {
        card.classList.remove('active');
      }
    });

    const themeSelect = document.getElementById('settings-theme-select');
    if (themeSelect) themeSelect.value = normalizedTheme;
    syncModalBodyLock();
  }

  function checkNetworkStatus() {
    function updateBadge() {
      if (!DOM.headerSyncStatus) return;
      if (navigator.onLine) {
        DOM.headerSyncStatus.innerHTML = `<span class="sync-dot"></span><span>⚡ ऑनलाइन</span>`;
      } else {
        DOM.headerSyncStatus.innerHTML = `<span class="sync-dot" style="background:#10b981;box-shadow:0 0 6px #10b981;"></span><span>🟢 ऑफलाइन तैयार</span>`;
      }
    }
    window.addEventListener('online', updateBadge);
    window.addEventListener('offline', updateBadge);
    updateBadge();
  }

  function updateStreakDisplay() {
    if (DOM.headerStreak) {
      DOM.headerStreak.innerHTML = `🔥 <span>${AppState.streakDays} दिन स्ट्रीक</span>`;
    }
  }

  function markStreakActivity() {
    const todayStr = new Date().toISOString().split('T')[0];
    if (AppState.lastPracticeDate !== todayStr) {
      AppState.streakDays += 1;
      AppState.lastPracticeDate = todayStr;
      localStorage.setItem(STORAGE_KEYS.STREAK, JSON.stringify({
        days: AppState.streakDays,
        lastDate: AppState.lastPracticeDate
      }));
      updateStreakDisplay();
    }
  }

  // Event Delegation
  
  // =========================================================================
  // TOAST NOTIFICATION HELPER
  // =========================================================================
  function showToast(message, duration = 3000) {
    const toast = document.getElementById('app-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('active');
    if (window._toastTimeout) clearTimeout(window._toastTimeout);
    window._toastTimeout = setTimeout(() => {
      toast.classList.remove('active');
    }, duration);
  }

  // =========================================================================
  // UNIVERSAL iOS-SAFE BACKGROUND SCREEN LOCK (Modals, Drawers, PDF Sheet, React Dialogs)
  // =========================================================================
  let _mtBgLocked = false;
  let _mtSavedScrollY = 0;
  let _mtTouchStartY = 0;

  function _hasAnyVisiblePopupOpen() {
    if (document.querySelector('.modal-overlay.active')) return true;
    const drawer = document.getElementById('settings-drawer');
    if (drawer && drawer.classList.contains('open')) return true;
    if (document.getElementById('mt-ios-pdf-modal')) return true;
    const syncOverlay = document.getElementById('view-startup-sync-overlay');
    if (syncOverlay && syncOverlay.style.display && syncOverlay.style.display !== 'none') return true;
    const cloudRoot = document.getElementById('mt-cloud-root');
    if (cloudRoot && cloudRoot.querySelector('[role="dialog"], [aria-modal="true"], .fixed.inset-0')) {
      return true;
    }
    return false;
  }

  function _setBackgroundChromeInert(locked) {
    const selectors = ['.main-container', '.app-header', '.bottom-nav-bar', '#app-update-top-banner'];
    for (let i = 0; i < selectors.length; i++) {
      const node = document.querySelector(selectors[i]);
      if (!node) continue;
      if (locked) {
        node.setAttribute('inert', '');
        node.setAttribute('aria-hidden', 'true');
      } else {
        node.removeAttribute('inert');
        node.removeAttribute('aria-hidden');
      }
    }
  }

  function syncModalBodyLock() {
    const hasModal = Boolean(document.querySelector('.modal-overlay.active'));
    const shouldLock = _hasAnyVisiblePopupOpen();

    if (hasModal) {
      document.body.classList.add('modal-open');
    } else {
      document.body.classList.remove('modal-open');
    }

    if (shouldLock && !_mtBgLocked) {
      _mtSavedScrollY = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
      _mtBgLocked = true;
      document.documentElement.classList.add('mt-bg-locked');
      document.body.classList.add('mt-bg-locked');
      document.body.style.top = `-${_mtSavedScrollY}px`;
      _setBackgroundChromeInert(true);
    } else if (!shouldLock && _mtBgLocked) {
      _mtBgLocked = false;
      document.documentElement.classList.remove('mt-bg-locked');
      document.body.classList.remove('mt-bg-locked');
      document.body.style.top = '';
      _setBackgroundChromeInert(false);
      window.scrollTo(0, _mtSavedScrollY);
    }
  }
  window.syncModalBodyLock = syncModalBodyLock;

  // iOS Safari / PWA Touch-Move Bleed-Through Guard:
  // Blocks background scrolling & rubber-banding while preserving smooth scroll inside popup sheets.
  (function initIosPopupTouchGuard() {
    const POPUP_ROOT_SELECTOR =
      '.modal-sheet, .settings-drawer, .mt-ios-pdf-sheet, #mt-cloud-root [role="dialog"], #mt-cloud-root [aria-modal="true"], #mt-cloud-root .fixed.inset-0';

    function findScrollableInsidePopup(target, popupRoot) {
      let el = target;
      while (el && el !== document.body && el !== document.documentElement) {
        if (el.nodeType === 1) {
          const style = window.getComputedStyle(el);
          const oy = style.overflowY;
          if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
            return el;
          }
        }
        if (el === popupRoot) break;
        el = el.parentElement;
      }
      return null;
    }

    document.addEventListener('touchstart', (e) => {
      if (!_mtBgLocked || !e.touches || !e.touches.length) return;
      _mtTouchStartY = e.touches[0].clientY;
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (!_mtBgLocked || !e.touches || !e.touches.length) return;
      const target = e.target;
      if (!target || typeof target.closest !== 'function') {
        e.preventDefault();
        return;
      }
      const popupRoot = target.closest(POPUP_ROOT_SELECTOR);
      if (!popupRoot) {
        // Touch is on dimmed backdrop or outside active popup -> block all background scrolling
        e.preventDefault();
        return;
      }
      // Allow native horizontal sliders/inputs inside popups (e.g. audio scrub bar)
      if (target.tagName === 'INPUT' && target.type === 'range') return;

      const scroller = findScrollableInsidePopup(target, popupRoot);
      if (!scroller) {
        e.preventDefault();
        return;
      }
      const dy = e.touches[0].clientY - _mtTouchStartY;
      const atTop = scroller.scrollTop <= 0;
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
      if ((atTop && dy > 0) || (atBottom && dy < 0)) {
        e.preventDefault();
      }
    }, { passive: false });

    // Auto-sync background lock whenever React mounts/unmounts a dialog in #mt-cloud-root or body adds a popup
    let _obsTimer = null;
    const scheduleLockSync = () => {
      if (_obsTimer) return;
      _obsTimer = setTimeout(() => {
        _obsTimer = null;
        syncModalBodyLock();
      }, 16);
    };
    try {
      const obs = new MutationObserver(scheduleLockSync);
      obs.observe(document.body, { childList: true });
      const cloudRoot = document.getElementById('mt-cloud-root');
      if (cloudRoot) {
        obs.observe(cloudRoot, { childList: true, subtree: true });
      }
    } catch (_) {}
  })();

  function isSettingsDrawerOpen() {
    const drawer = document.getElementById('settings-drawer');
    return Boolean(drawer && drawer.classList.contains('open'));
  }

  function openSettingsDrawer(pushHistory = true) {
    const drawer = document.getElementById('settings-drawer');
    const backdrop = document.getElementById('settings-drawer-backdrop');
    if (!drawer) return;
    if (typeof renderSettingsTab === 'function') {
      renderSettingsTab();
    }
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    if (backdrop) {
      backdrop.classList.add('open');
      backdrop.setAttribute('aria-hidden', 'false');
    }
    document.body.classList.add('drawer-open');
    syncModalBodyLock();
    if (pushHistory) {
      try { history.pushState({ screen: 'settings_drawer' }, ''); } catch (_) {}
    }
  }

  function closeSettingsDrawer() {
    const drawer = document.getElementById('settings-drawer');
    const backdrop = document.getElementById('settings-drawer-backdrop');
    if (drawer) {
      drawer.classList.remove('open');
      drawer.setAttribute('aria-hidden', 'true');
    }
    if (backdrop) {
      backdrop.classList.remove('open');
      backdrop.setAttribute('aria-hidden', 'true');
    }
    document.body.classList.remove('drawer-open');
    syncModalBodyLock();
  }

  function getSafeMainTabId() {
    const allowed = ['tab-ca', 'tab-gk', 'tab-lsa', 'tab-notes'];
    return allowed.includes(AppState.currentTab) ? AppState.currentTab : 'tab-ca';
  }

  function openModal(el) {
    closeSettingsDrawer();
    if (typeof el === 'string') el = document.getElementById(el);
    if (el) {
      el.style.display = 'flex';
      el.classList.add('active');
    }
    syncModalBodyLock();
  }

  function closeModal(el) {
    if (typeof el === 'string') el = document.getElementById(el);
    if (el) {
      el.classList.remove('active');
      el.style.display = 'none';
    }
    syncModalBodyLock();
  }

  function closeAllModals() {
    closeSettingsDrawer();
    const overlays = document.querySelectorAll('.modal-overlay');
    overlays.forEach(m => {
      m.classList.remove('active');
      m.style.display = 'none';
    });
    syncModalBodyLock();
  }

  // =========================================================================
  // PART 1: BACKGROUND NON-BLOCKING CURRENT AFFAIRS AUTO-SYNC
  // =========================================================================
  let isAutoSyncing = false;
  let lastAutoSyncTimestamp = 0;
  let hasCompletedLiveCaSync = false;
  let autoSyncRetryCount = 0;
  let autoSyncRetryTimer = null;

  function reconcileCategoryDatesFromDoc(catKey, dateMap, preserveOlderYears = false) {
    if (!AppState.db[catKey]) {
      AppState.db[catKey] = { linked: true, dates: {} };
    }
    const existingDates = AppState.db[catKey].dates || {};
    const validKeys = Object.keys(dateMap || {})
      .filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k) && dateMap[k] && Array.isArray(dateMap[k].questions) && dateMap[k].questions.length > 0)
      .sort();

    // Safety guard: never wipe offline dates if live fetch returned zero valid dates
    if (validKeys.length === 0) {
      return { changed: false, addedCount: 0, removedDatesCount: 0, totalDates: Object.keys(existingDates).length };
    }

    const reconciled = {};
    if (preserveOlderYears) {
      Object.keys(existingDates).forEach(oldKey => {
        if (/^\d{4}-\d{2}-\d{2}$/.test(oldKey) && !oldKey.startsWith('2027-') && existingDates[oldKey]) {
          reconciled[oldKey] = existingDates[oldKey];
        }
      });
    }
    let addedCount = 0;
    let changed = false;

    for (const dateKey of validKeys) {
      const incomingDay = dateMap[dateKey];
      const incomingQs = incomingDay.questions || [];
      const oldDay = existingDates[dateKey];
      const oldQs = (oldDay && Array.isArray(oldDay.questions)) ? oldDay.questions : [];

      if (!oldDay || oldQs.length !== incomingQs.length) {
        changed = true;
      }

      // Map existing questions on THIS EXACT SAME DATE ONLY (never match across different dates)
      const oldByNormText = new Map();
      oldQs.forEach(oq => {
        const k = String(oq.question || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (k && !oldByNormText.has(k)) oldByNormText.set(k, oq);
      });

      const isRajCat = (catKey === 'rajasthan_ca');
      const finalQs = incomingQs.map(nq => {
        const sanitizedIncoming = sanitizeSingleQuestionRuntime(nq, isRajCat) || nq;
        const normText = String(sanitizedIncoming.question || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const existingQ = oldByNormText.get(normText);
        if (existingQ) {
          // Preserve existing question ID on the same date so user practiceAnswers & bookmarks stay intact
          const mergedQ = { ...sanitizedIncoming, id: existingQ.id || sanitizedIncoming.id };
          const oldCorrectIdx = getSafeCorrectIndex(existingQ);
          const newCorrectIdx = getSafeCorrectIndex(mergedQ);
          mergedQ.correct_index = newCorrectIdx;
          mergedQ.correctIndex = newCorrectIdx;
          const oldAns = String((existingQ.options && existingQ.options[oldCorrectIdx]) || '').trim();
          const newAns = String((mergedQ.options && mergedQ.options[newCorrectIdx]) || '').trim();
          const oldOptsSig = JSON.stringify(existingQ.options || []);
          const newOptsSig = JSON.stringify(mergedQ.options || []);
          if (
            oldAns !== newAns ||
            oldOptsSig !== newOptsSig ||
            String(existingQ.question || '').trim() !== String(mergedQ.question || '').trim() ||
            String(existingQ.note || '').trim() !== String(mergedQ.note || '').trim() ||
            !Array.isArray(existingQ.options) || existingQ.options.length < 4
          ) {
            changed = true;
          }
          return mergedQ;
        }
        addedCount++;
        changed = true;
        return sanitizedIncoming;
      });

      reconciled[dateKey] = {
        date: dateKey,
        display_date: incomingDay.display_date || dateKey,
        month: incomingDay.month || '',
        questions: finalQs,
        total_questions: finalQs.length
      };
    }

    // Check if any stale/empty dates were removed compared to existingDates
    let removedDatesCount = 0;
    Object.keys(existingDates).forEach(oldKey => {
      if (!reconciled[oldKey]) {
        removedDatesCount++;
        changed = true;
      }
    });

    if (changed) {
      AppState.db[catKey].dates = reconciled;
      AppState.db[catKey].last_synced = new Date().toISOString();
    }

    return { changed, addedCount, removedDatesCount, totalDates: Object.keys(reconciled).length };
  }

  let _activeCaSyncPromise = null;

  async function autoSyncCurrentAffairsInBackground(force = false, options = {}) {
    if (_activeCaSyncPromise) return _activeCaSyncPromise;
    if (isAutoSyncing) return;
    const isManualSync = Boolean(options && options.isManual);
    // Strict daily budget for automatic background sync (max 4x/day, min 4h gap); manual button always runs immediately!
    if (!force && !isManualSync && !canRunAutoCaSyncNow()) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    isAutoSyncing = true;
    void fetchAndSyncSpecialInfo(isManualSync);
    const syncBtn = document.querySelector('[data-action="sync-current-affairs"]');
    if (isManualSync && syncBtn) syncBtn.innerHTML = '🔄 सिंक हो रहा है...';

    const syncRunner = (async () => {
      try {
        console.log('[CA Sync] Initiating background sync for Current Affairs...');
        await ensureParserLoaded();
        const parserObj = (typeof window !== 'undefined' && (window.TaiyariParser || window.DocParser));
        if (!parserObj) return;
        const parser = typeof parserObj === 'function' ? new parserObj() : parserObj;
        const fetchFn = (parser.fetchFromGoogleDocs || parser.fetchGoogleDocText)?.bind(parser);
        const parseFn = (parser.parseDatesFromDocument || parser.parseCurrentAffairsText)?.bind(parser);
        if (!fetchFn || !parseFn) return;

        const categories = ['national_ca', 'rajasthan_ca'];
        let totalNewQuestions = 0;
        let dbUpdated = false;
        let anySucceeded = false;

        // Fetch & parse National and Rajasthan CA Google Docs SEQUENTIALLY with a brief yield
        // so peak Android WebView RAM stays 50% lower (prevents LMK process kill on low-RAM phones)
        for (let ci = 0; ci < categories.length; ci++) {
          const catKey = categories[ci];
          try {
            const docUrl2027 = catKey === 'rajasthan_ca'
              ? 'https://docs.google.com/document/d/1BtQIOtVwyL4_mg2jvDwJoKzZjnSTXzbBijUYrWn_0wY/edit?usp=drivesdk'
              : 'https://docs.google.com/document/d/1Bazef7Oz29rjmNMJGsvNWTg345ykzvHiUenBHOl8kxI/edit?usp=drivesdk';

            const existingMap = {};
            if (AppState.db[catKey] && AppState.db[catKey].dates) {
              delete AppState.db[catKey].dates['parsedDates'];
              delete AppState.db[catKey].dates['newlyAddedCount'];
              delete AppState.db[catKey].dates['totalDates'];
              Object.values(AppState.db[catKey].dates).forEach(d => {
                (d.questions || []).forEach(q => { existingMap[q.id] = q; });
              });
            } else {
              AppState.db[catKey] = AppState.db[catKey] || { linked: true, doc_url: docUrl2027, dates: {} };
              AppState.db[catKey].dates = AppState.db[catKey].dates || {};
            }

            // Auto-sync fetches ONLY the lightweight 2027+ Google Doc to avoid heavy 2026 Doc load.
            // Cached 2026 dates stay preserved; 2026 Doc is only fetched when user taps manual Sync button.
            const rawText2027 = await fetchFn(docUrl2027);
            if (!rawText2027 || rawText2027.trim().length === 0 || /^<!doctype html/i.test(rawText2027.trim())) {
              continue;
            }
            const parseResult2027 = parseFn(rawText2027, existingMap, catKey === 'rajasthan_ca', 2027);
            const dateMap2027 = (parseResult2027 && parseResult2027.parsedDates) ? parseResult2027.parsedDates : (parseResult2027 || {});

            const syncReport = reconcileCategoryDatesFromDoc(catKey, dateMap2027, true);
            if (syncReport) {
              anySucceeded = true;
              if (syncReport.changed) {
                dbUpdated = true;
                totalNewQuestions += syncReport.addedCount;
              }
            }
          } catch (catErr) {
            console.log('[CA Sync] Auto-sync skipped for category:', catKey, catErr && catErr.message);
          }
          if (ci < categories.length - 1) {
            await new Promise(resolve => setTimeout(resolve, 250));
          }
        }

        if (anySucceeded) {
          hasCompletedLiveCaSync = true;
          lastAutoSyncTimestamp = Date.now();
          recordAutoCaSyncCompleted();
          autoSyncRetryCount = 0;
          if (autoSyncRetryTimer) {
            clearTimeout(autoSyncRetryTimer);
            autoSyncRetryTimer = null;
          }
          if (dbUpdated) {
            saveDatabase();
            if (totalNewQuestions > 0 && typeof showToast === 'function') {
              showToast(`✨ ${totalNewQuestions} नए करंट अफेयर प्रश्न जुड़ गए हैं!`, 'success');
            }
          }
          if (typeof invalidateTabsCache === 'function') invalidateTabsCache();
          if (typeof setupTodayLiveCard === 'function') setupTodayLiveCard();
          renderCaSubjectCards();
          if (AppState.currentTab === 'tab-ca') {
            renderInteractiveCalendar();
            if (AppState.isInsideCaDetail) {
              const targetDateKey = AppState.activeCaDateKey || getTodayDateKey();
              handleCalendarDateTap(targetDateKey);
            }
          }
          // 100% SILENT background sync: ONLY show toast when user explicitly pressed manual Sync
          if (isManualSync) {
            showToast(totalNewQuestions > 0
              ? `✨ ${totalNewQuestions} नए करंट अफेयर्स प्रश्न अपडेट हो गए!`
              : '✅ सभी करंट अफेयर्स प्रश्न पहले से अद्यतन हैं!');
          }
        } else if (autoSyncRetryCount < 2) {
          // Silent retry if cold network / WebView wasn't ready yet
          autoSyncRetryCount++;
          if (autoSyncRetryTimer) clearTimeout(autoSyncRetryTimer);
          autoSyncRetryTimer = setTimeout(() => {
            autoSyncCurrentAffairsInBackground(true, { silent: true });
          }, 4000);
        }
      } catch (err) {
        console.log('[CA Sync] Background sync skipped (offline or private doc):', err.message);
      } finally {
        isAutoSyncing = false;
        _activeCaSyncPromise = null;
        const doneBtn = document.querySelector('[data-action="sync-current-affairs"]');
        if (doneBtn) doneBtn.innerHTML = '🔄 सिंक करें';
        if (AppState.currentTab === 'tab-ca' && AppState.isInsideCaDetail && AppState.activeCaDateKey) {
          const waitBox = document.getElementById('ca-auto-loading-notice');
          if (waitBox) handleCalendarDateTap(AppState.activeCaDateKey);
        }
      }
    })();

    _activeCaSyncPromise = syncRunner;
    return syncRunner;
  }
  if (typeof window !== 'undefined') {
    window.autoSyncCurrentAffairsInBackground = autoSyncCurrentAffairsInBackground;
  }

  // =========================================================================
  // PART 2: SUBJECT-WISE DATA BUNDLE SYSTEM & SMART POPUP
  // =========================================================================
  const BUNDLE_STORAGE_KEY = 'mt_installed_bundles';

  function getInstalledBundles() {
    try {
      return JSON.parse(localStorage.getItem(BUNDLE_STORAGE_KEY) || '{}');
    } catch(e) {
      return {};
    }
  }

  function setBundleInstalled(bundleId, version, questionCount) {
    const current = getInstalledBundles();
    current[bundleId] = {
      installed: true,
      version: version || '5.0.0',
      questionCount: questionCount || 0,
      installedAt: new Date().toISOString()
    };
    localStorage.setItem(BUNDLE_STORAGE_KEY, JSON.stringify(current));
  }

  function checkFirstLaunchBundlePopup() {
    const hasSeen = localStorage.getItem('mt_bundle_popup_dismissed');
    const installed = getInstalledBundles();
    const installedCount = Object.keys(installed).length;
    if (!hasSeen && installedCount === 0) {
      setTimeout(() => {
        openModal('modal-smart-bundles');
        renderBundleManagerUI();
      }, 700);
    }
  }

  function renderBundleManagerUI() {
    const listEl = document.getElementById('bundle-items-list');
    if (!listEl) return;

    const manifest = (window.INITIAL_DATA && window.INITIAL_DATA.bundle_manifest) || {
      subjects: [
        { id: "geography", title: "राजस्थान का भूगोल (Geography)", questionCount: 3446, approxSize: "1.8 MB", icon: "🗺️", starterCount: 25 },
        { id: "history", title: "राजस्थान का इतिहास (History)", questionCount: 3371, approxSize: "1.9 MB", icon: "⚔️", starterCount: 25 },
        { id: "art_culture", title: "राजस्थान कला एवं संस्कृति (Art & Culture)", questionCount: 2560, approxSize: "2.1 MB", icon: "🎭", starterCount: 25 },
        { id: "polity", title: "राजस्थान पालिटी (Rajasthan Polity)", questionCount: 438, approxSize: "750 KB", icon: "🏛️", starterCount: 25 },
        { id: "lsa_subjects", title: "पशुधन सहायक (10 वेटरनरी विषय)", questionCount: 50, approxSize: "300 KB", icon: "🐾", starterCount: 10 }
      ]
    };

    const installed = getInstalledBundles();
    let html = '';

    manifest.subjects.forEach(sub => {
      const isInst = !!installed[sub.id];
      const qCount = isInst ? (installed[sub.id].questionCount || sub.questionCount) : `${sub.starterCount} नमूना प्रश्न (कुल ${sub.questionCount})`;
      const badgeClass = isInst ? 'installed' : 'sample';
      const badgeText = isInst ? '✓ पूर्ण बंडल स्थापित' : 'नमूना सक्रिय';

      html += `
        <div class="bundle-item-card" id="bundle-card-${sub.id}">
          <div class="bundle-card-top">
            <div class="bundle-card-left">
              <input type="checkbox" class="bundle-checkbox" data-bundle-id="${sub.id}" ${isInst ? 'disabled' : 'checked'} style="width: 18px; height: 18px; accent-color: var(--primary);">
              <div>
                <div class="bundle-card-title">${sub.icon} ${sub.title}</div>
                <div class="bundle-card-meta">${qCount} • आकार: ~${sub.approxSize}</div>
              </div>
            </div>
            <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
              <span class="bundle-status-badge ${badgeClass}" id="bundle-badge-${sub.id}">${badgeText}</span>
              ${!isInst ? `
                <button class="btn btn-primary btn-sm" data-action="download-single-bundle" data-bundle-id="${sub.id}" style="font-size: 11px; padding: 4px 10px; font-weight: 700;">
                  📥 डाउनलोड
                </button>
              ` : `
                <button class="btn btn-secondary btn-sm" data-action="sync-bundle-updates" data-bundle-id="${sub.id}" style="font-size: 11px; padding: 4px 8px; font-weight: 700; color: var(--primary);">
                  🔄 नए प्रश्न सिंक करें
                </button>
              `}
            </div>
          </div>
          <div class="bundle-progress-wrap" id="bundle-progress-wrap-${sub.id}">
            <div class="bundle-progress-bar-bg">
              <div class="bundle-progress-bar-fill" id="bundle-progress-fill-${sub.id}"></div>
            </div>
          </div>
        </div>
      `;
    });

    listEl.innerHTML = html;
  }

  function getLocalInitialBundleFallback(bundleId) {
    if (!window.INITIAL_DATA) return null;
    if (bundleId === 'lsa_subjects') {
      const subjects = window.INITIAL_DATA.lsa_subjects;
      if (!subjects || typeof subjects !== 'object') return null;
      let totalQ = 0;
      Object.values(subjects).forEach(sub => {
        if (!sub || typeof sub !== 'object') return;
        if (Array.isArray(sub.questions)) totalQ += sub.questions.length;
        if (Array.isArray(sub.chapters)) {
          sub.chapters.forEach(ch => {
            if (ch && Array.isArray(ch.questions)) totalQ += ch.questions.length;
          });
        }
      });
      return {
        id: 'lsa_subjects',
        title: 'पशुधन सहायक (LSA)',
        version: APP_VERSION,
        questionCount: totalQ,
        subjects: JSON.parse(JSON.stringify(subjects))
      };
    }
    const gkSection = window.INITIAL_DATA.rajasthan_gk && window.INITIAL_DATA.rajasthan_gk[bundleId];
    if (gkSection && Array.isArray(gkSection.chapters)) {
      let totalQ = 0;
      gkSection.chapters.forEach(ch => {
        if (ch && Array.isArray(ch.questions)) totalQ += ch.questions.length;
      });
      return {
        id: bundleId,
        title: gkSection.title || bundleId,
        version: APP_VERSION,
        questionCount: totalQ,
        chapters: JSON.parse(JSON.stringify(gkSection.chapters))
      };
    }
    return null;
  }

  async function downloadAndInstallBundle(bundleId, customProgressCb) {
    const card = document.getElementById(`bundle-card-${bundleId}`);
    const badge = document.getElementById(`bundle-badge-${bundleId}`);
    const progWrap = document.getElementById(`bundle-progress-wrap-${bundleId}`);
    const progFill = document.getElementById(`bundle-progress-fill-${bundleId}`);

    if (badge) {
      badge.className = 'bundle-status-badge downloading';
      badge.textContent = 'डाउनलोड हो रहा है...';
    }
    if (progWrap) progWrap.style.display = 'block';

    const updateProgress = (pct, text) => {
      if (progFill) progFill.style.width = `${pct}%`;
      if (badge) badge.textContent = text || `डाउनलोड ${pct}%`;
      if (typeof customProgressCb === 'function') {
        customProgressCb(pct, text);
      }
    };

    try {
      updateProgress(15);
      // 1. Try built-in INITIAL_DATA first (instant, zero duplicate APK bloat, 100% offline)
      let bundleData = getLocalInitialBundleFallback(bundleId);
      if (bundleData) {
        updateProgress(55);
      }

      // 2. Fallback to local bundle file if present
      if (!bundleData) {
        try {
          const localResp = await fetch(`bundles/${bundleId}.json`);
          const ct = (localResp.headers.get('content-type') || '').toLowerCase();
          if (localResp.ok && !ct.includes('text/html')) {
            const rawText = await localResp.text();
            if (rawText && !rawText.trimStart().startsWith('<')) {
              updateProgress(55);
              bundleData = JSON.parse(rawText);
            }
          }
        } catch(e) {
          console.log('Local bundle fetch failed, falling back to GitHub raw:', e);
        }
      }

      // 3. Fallback to GitHub raw if online
      if (!bundleData) {
        updateProgress(40);
        const remoteUrl = `https://raw.githubusercontent.com/revantram/meri-taiyari-mcq-prep/main/bundles/${bundleId}.json`;
        const resp = await fetch(remoteUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        bundleData = await resp.json();
      }

      updateProgress(80);

      // 4. Import and merge in non-blocking safe batches
      await importBundleData(bundleId, bundleData);

      updateProgress(100);
      setBundleInstalled(bundleId, bundleData.version || '5.0.0', bundleData.questionCount || 0);

      if (badge) {
        badge.className = 'bundle-status-badge installed';
        badge.textContent = '✓ पूर्ण बंडल स्थापित';
      }
      setTimeout(() => {
        if (progWrap) progWrap.style.display = 'none';
      }, 600);

      showToast(`✨ ${bundleData.title || bundleId} बंडल सफलतापूर्वक स्थापित!`);

      // Refresh current GK or Subject tabs if active
      if (AppState.currentTab === 'tab-gk') { renderedTabsCache['tab-gk'] = false; renderRajasthanGkTab(); renderedTabsCache['tab-gk'] = true; }
      if (AppState.currentTab === 'tab-lsa') renderLsaTab();

    } catch (err) {
      console.error(`Failed to download bundle ${bundleId}:`, err);
      if (badge) {
        badge.className = 'bundle-status-badge sample';
        badge.textContent = 'त्रुटि! पुनः प्रयास करें';
      }
      if (progWrap) progWrap.style.display = 'none';
      showToast(`❌ बंडल डाउनलोड विफल: ${err.message}`);
    }
  }

  async function importBundleData(bundleId, bundleData) {
    return new Promise((resolve) => {
      setTimeout(() => {
        if (bundleId === 'lsa_subjects') {
          if (bundleData.subjects) sanitizeLsaSubjectsObj(bundleData.subjects);
          AppState.db.lsa_subjects = bundleData.subjects || AppState.db.lsa_subjects;
          if (AppState.db.lsa_subjects && AppState.db.lsa_subjects.pashu_sharir_rachna) {
            delete AppState.db.lsa_subjects.pashu_sharir_rachna;
          }
          if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.anatomy) {
            if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
            AppState.db.lsa_subjects.anatomy = window.INITIAL_DATA.lsa_subjects.anatomy;
          }
          if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.management) {
            if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
            AppState.db.lsa_subjects.management = window.INITIAL_DATA.lsa_subjects.management;
          }
          if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.breeding) {
            if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
            AppState.db.lsa_subjects.breeding = window.INITIAL_DATA.lsa_subjects.breeding;
          }
          if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.nutrition) {
            if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
            AppState.db.lsa_subjects.nutrition = window.INITIAL_DATA.lsa_subjects.nutrition;
          }
          if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.pharmacology) {
            if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
            AppState.db.lsa_subjects.pharmacology = window.INITIAL_DATA.lsa_subjects.pharmacology;
          }
          if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.extension) {
            if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
            AppState.db.lsa_subjects.extension = window.INITIAL_DATA.lsa_subjects.extension;
          }
          if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.medicine) {
            if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
            AppState.db.lsa_subjects.medicine = window.INITIAL_DATA.lsa_subjects.medicine;
          }
          if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.surgery) {
            if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
            AppState.db.lsa_subjects.surgery = window.INITIAL_DATA.lsa_subjects.surgery;
          }
          if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.gynaecology) {
            if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
            AppState.db.lsa_subjects.gynaecology = window.INITIAL_DATA.lsa_subjects.gynaecology;
          }
        } else {
          if (!AppState.db.rajasthan_gk) AppState.db.rajasthan_gk = {};
          if (!AppState.db.rajasthan_gk[bundleId]) {
            AppState.db.rajasthan_gk[bundleId] = { id: bundleId, linked: true, chapters: [] };
          }
          const incomingChapters = JSON.parse(JSON.stringify(bundleData.chapters || []));
          sanitizeBundleChapters(incomingChapters, true);
          AppState.db.rajasthan_gk[bundleId].linked = true;
          AppState.db.rajasthan_gk[bundleId].is_starter = false;
          AppState.db.rajasthan_gk[bundleId].chapters = incomingChapters;
        }
        refreshCachedSavedQuestionsFromDb();
        saveDatabase();
        resolve();
      }, 50);
    });
  }

  
  async function syncBundleUpdates(bundleId) {
    showToast(`🔄 नवीनतम प्रश्नों की जांच हो रही है...`);
    try {
      let bundleData = null;
      try {
        const resp = await fetch(`https://raw.githubusercontent.com/revantram/meri-taiyari-mcq-prep/main/bundles/${bundleId}.json?t=${Date.now()}`);
        if (resp.ok) bundleData = await resp.json();
      } catch(e) {}

      if (!bundleData) {
        bundleData = getLocalInitialBundleFallback(bundleId);
      }

      if (!bundleData) {
        try {
          const localResp = await fetch(`bundles/${bundleId}.json`);
          const ct = (localResp.headers.get('content-type') || '').toLowerCase();
          if (localResp.ok && !ct.includes('text/html')) {
            const rawText = await localResp.text();
            if (rawText && !rawText.trimStart().startsWith('<')) {
              bundleData = JSON.parse(rawText);
            }
          }
        } catch(e) {}
      }

      if (!bundleData) throw new Error("डेटा फ़ाइल प्राप्त करने में असमर्थ");

      let addedCount = 0;
      if (bundleId === 'lsa_subjects') {
        if (bundleData.subjects) sanitizeLsaSubjectsObj(bundleData.subjects);
        AppState.db.lsa_subjects = bundleData.subjects || AppState.db.lsa_subjects;
        if (AppState.db.lsa_subjects && AppState.db.lsa_subjects.pashu_sharir_rachna) {
          delete AppState.db.lsa_subjects.pashu_sharir_rachna;
        }
        if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.anatomy) {
          if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
          AppState.db.lsa_subjects.anatomy = window.INITIAL_DATA.lsa_subjects.anatomy;
        }
        if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.management) {
          if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
          AppState.db.lsa_subjects.management = window.INITIAL_DATA.lsa_subjects.management;
        }
        if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.breeding) {
          if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
          AppState.db.lsa_subjects.breeding = window.INITIAL_DATA.lsa_subjects.breeding;
        }
        if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.nutrition) {
          if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
          AppState.db.lsa_subjects.nutrition = window.INITIAL_DATA.lsa_subjects.nutrition;
        }
        if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.pharmacology) {
          if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
          AppState.db.lsa_subjects.pharmacology = window.INITIAL_DATA.lsa_subjects.pharmacology;
        }
        if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.extension) {
          if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
          AppState.db.lsa_subjects.extension = window.INITIAL_DATA.lsa_subjects.extension;
        }
        if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.medicine) {
          if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
          AppState.db.lsa_subjects.medicine = window.INITIAL_DATA.lsa_subjects.medicine;
        }
        if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.surgery) {
          if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
          AppState.db.lsa_subjects.surgery = window.INITIAL_DATA.lsa_subjects.surgery;
        }
        if (window.INITIAL_DATA && window.INITIAL_DATA.lsa_subjects && window.INITIAL_DATA.lsa_subjects.gynaecology) {
          if (!AppState.db.lsa_subjects) AppState.db.lsa_subjects = {};
          AppState.db.lsa_subjects.gynaecology = window.INITIAL_DATA.lsa_subjects.gynaecology;
        }
        saveDatabase();
      } else {
        if (!AppState.db.rajasthan_gk) AppState.db.rajasthan_gk = {};
        if (!AppState.db.rajasthan_gk[bundleId]) {
          AppState.db.rajasthan_gk[bundleId] = { id: bundleId, linked: true, chapters: [] };
        }
        const existingChapters = AppState.db.rajasthan_gk[bundleId].chapters || [];
        const existingQMap = new Set();
        existingChapters.forEach(ch => {
          (ch.questions || []).forEach(q => existingQMap.add(q.id));
        });

        (bundleData.chapters || []).forEach(newCh => {
          const cleanCh = JSON.parse(JSON.stringify(newCh));
          sanitizeBundleChapters([cleanCh], true);
          let matchCh = existingChapters.find(c => c.id === cleanCh.id);
          if (!matchCh) {
            existingChapters.push(cleanCh);
            addedCount += (cleanCh.questions || []).length;
          } else {
            (cleanCh.questions || []).forEach(newQ => {
              if (!existingQMap.has(newQ.id)) {
                matchCh.questions.push(newQ);
                existingQMap.add(newQ.id);
                addedCount++;
              }
            });
          }
        });
        AppState.db.rajasthan_gk[bundleId].chapters = existingChapters;
        AppState.db.rajasthan_gk[bundleId].is_starter = false;
        refreshCachedSavedQuestionsFromDb();
        saveDatabase();
      }

      setBundleInstalled(bundleId, bundleData.version || APP_VERSION, bundleData.questionCount || 0);

      if (addedCount > 0) {
        showToast(`✨ ${addedCount} नए प्रश्न सफलतापूर्वक अपडेट हो गए!`);
      } else {
        showToast(`✓ आपका यह विषय पहले से ही पूर्णतः अद्यतन है!`);
      }

      renderBundleManagerUI();
      if (AppState.currentTab === 'tab-gk') { renderedTabsCache['tab-gk'] = false; renderRajasthanGkTab(); renderedTabsCache['tab-gk'] = true; }
      if (AppState.currentTab === 'tab-lsa') renderLsaTab();
    } catch(err) {
      console.warn("Sync bundle failed:", err);
      showToast(`❌ सिंक विफल: ${err.message}`);
    }
  }

async function downloadAllSelectedBundles() {
    const checkboxes = document.querySelectorAll('.bundle-checkbox:checked');
    if (checkboxes.length === 0) {
      showToast('कृपया कम से कम एक विषय चुनें।');
      return;
    }

    const btn = document.getElementById('btn-download-all-bundles');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ बंडल डाउनलोड हो रहे हैं...';
    }

    for (let cb of checkboxes) {
      const bId = cb.getAttribute('data-bundle-id');
      await downloadAndInstallBundle(bId);
    }

    if (btn) {
      btn.disabled = false;
      btn.textContent = '✓ सभी चयनित बंडल स्थापित!';
      setTimeout(() => {
        btn.textContent = '📥 चयनित सभी बंडल डाउनलोड करें';
      }, 3000);
    }
  }


  function bindEvents() {
    // Quiz Sound Toggle (Settings)
    const soundToggleEl = document.getElementById('toggle-quiz-sound');
    if (soundToggleEl) {
      soundToggleEl.addEventListener('change', function () {
        setQuizSoundEnabled(!!this.checked, true);
      });
    }

    // Delegated click handling (single clean listener — guarantees tabs & actions respond instantly without double-firing)
    document.addEventListener('click', function (e) {
      // 1. Navigation tab click
      const navBtn = e.target.closest('.nav-tab-btn');
      if (navBtn) {
        e.preventDefault();
        const targetTab = navBtn.getAttribute('data-tab');
        if (targetTab) {
          switchTab(targetTab);
          return;
        }
      }

      // 1.5. Timer Pill click / toggle (never intercept action buttons like 📄 PDF inside #exam-timer-bar)
      if (!e.target.closest('[data-action]')) {
        const timerTriggerEl = e.target.closest('#test-strip-timer, #header-timer-pill');
        if (timerTriggerEl) {
          if (!AppState.examTimerId || AppState.examTimeRemaining <= 0) {
            const qCount = AppState.activeContext?.questions?.length || 10;
            const duration = (qCount === 10 ? 5 : (qCount <= 20 ? 10 : 30)) * 60;
            startTimerBar(duration, `⚡ टेस्ट टाइमर (${Math.round(duration/60)} मिनट)`);
            showToast(`⏱️ ${Math.round(duration/60)} मिनट का टाइमर प्रारंभ हुआ!`);
          } else {
            const rem = Math.max(0, AppState.examTimeRemaining);
            const mins = Math.floor(rem / 60);
            const secs = rem % 60;
            showToast(`⏱️ शेष परीक्षा समय: ${mins} मिनट ${String(secs).padStart(2, '0')} सेकंड`);
          }
          return;
        }
      }

      // 2. Action elements
      const actionEl = e.target.closest('[data-action]');
      if (!actionEl) return;
      const action = actionEl.getAttribute('data-action');
      handleAction(action, actionEl, e);
      syncModalBodyLock();
    });



    // Close modals on clicking overlay background & strictly prevent background touch leak
    document.querySelectorAll('.modal-overlay').forEach(modal => {
      modal.addEventListener('click', function (e) {
        if (e.target === this) {
          closeModal(this);
        }
      });
      modal.addEventListener('touchmove', function (e) {
        if (e.target === this) {
          e.preventDefault();
          e.stopPropagation();
        }
      }, { passive: false });
      modal.addEventListener('touchstart', function (e) {
        if (e.target === this) {
          e.stopPropagation();
        }
      });
    });

    // Theme selector
    const themeSelect = document.getElementById('settings-theme-select');
    if (themeSelect) {
      themeSelect.addEventListener('change', function () {
        applyTheme(this.value);
      });
    }

    // Backup JSON file import
    const importFileInput = document.getElementById('import-file-input');
    if (importFileInput) {
      importFileInput.addEventListener('change', function () {
        const file = this.files && this.files[0];
        this.value = '';
        if (file) {
          void importBackupJsonFromFile(file);
        }
      });
    }

    // Google Doc Form Submission
    const addDocBtn = document.getElementById('btn-save-doc');
    if (addDocBtn) {
      addDocBtn.addEventListener('click', handleAddOrSyncDoc);
    }

    // Google Gemini API Key Settings
    const geminiInput = document.getElementById('gemini-api-key-input');
    const saveGeminiBtn = document.getElementById('btn-save-gemini-key');
    const toggleGeminiBtn = document.getElementById('btn-toggle-key-visibility');
    const geminiStatus = document.getElementById('gemini-key-status');

    if (geminiInput) {
      const storedKey = localStorage.getItem(STORAGE_KEYS.GEMINI_KEY);
      geminiInput.value = storedKey !== null ? storedKey : DEFAULT_GEMINI_KEY;
    }

    if (saveGeminiBtn && geminiInput) {
      saveGeminiBtn.addEventListener('click', function () {
        const keyVal = geminiInput.value.trim();
        localStorage.setItem(STORAGE_KEYS.GEMINI_KEY, keyVal);
        if (geminiStatus) {
          geminiStatus.textContent = '✅ API Key सुरक्षित रूप से सहेजी गई!';
          setTimeout(() => { geminiStatus.textContent = ''; }, 3000);
        }
      });
    }

    if (toggleGeminiBtn && geminiInput) {
      toggleGeminiBtn.addEventListener('click', function () {
        if (geminiInput.type === 'password') {
          geminiInput.type = 'text';
          toggleGeminiBtn.textContent = '🔒';
        } else {
          geminiInput.type = 'password';
          toggleGeminiBtn.textContent = '👁️';
        }
      });
    }

    // Auto-sync Current Affairs whenever user returns/switches back to the application (skip mid-quiz/mid-read!)
    document.addEventListener('visibilitychange', () => {
      if (
        document.visibilityState === 'visible' &&
        !document.getElementById('view-workspace')?.classList.contains('active') &&
        !document.body.classList.contains('notes-reader-active') &&
        !document.body.classList.contains('special-info-reader-active')
      ) {
        autoSyncCurrentAffairsInBackground();
      }
    });
  }

  const renderedTabsCache = {
    'tab-ca': false,
    'tab-gk': false,
    'tab-lsa': false,
    'tab-notes': false,
    'tab-settings': false
  };

  function invalidateTabsCache() {
    renderedTabsCache['tab-ca'] = false;
    renderedTabsCache['tab-gk'] = false;
    renderedTabsCache['tab-lsa'] = false;
    renderedTabsCache['tab-notes'] = false;
    renderedTabsCache['tab-settings'] = false;
  }

  function switchTab(tabId, pushHistory = true) {
    if (!tabId) return;
    if (tabId === 'tab-settings') {
      openSettingsDrawer(pushHistory);
      return;
    }
    closeSettingsDrawer();
    document.body.classList.remove('modal-open', 'drawer-open');
    const isReturningFromSubView = Boolean(
      (DOM.viewWorkspace && DOM.viewWorkspace.classList.contains('active')) ||
      (DOM.viewCustomTest && DOM.viewCustomTest.classList.contains('active')) ||
      (DOM.viewStudentDashboard && DOM.viewStudentDashboard.classList.contains('active')) ||
      (DOM.viewTestHistoryDetail && DOM.viewTestHistoryDetail.classList.contains('active')) ||
      document.getElementById('view-profile')?.classList.contains('active') ||
      document.getElementById('view-doc-manage')?.classList.contains('active') ||
      document.getElementById('view-storage')?.classList.contains('active') ||
      document.getElementById('view-admin-login')?.classList.contains('active') ||
      document.getElementById('view-special-info-hub')?.classList.contains('active') ||
      document.getElementById('view-special-info-reader')?.classList.contains('active') ||
      document.getElementById('view-ca-revision-hub')?.classList.contains('active')
    );
    const isInsideSameTabDetail =
      (tabId === 'tab-ca' && AppState.isInsideCaDetail) ||
      (tabId === 'tab-gk' && AppState.isInsideGkDetail) ||
      (tabId === 'tab-lsa' && AppState.isInsideSubjectDetail) ||
      (tabId === 'tab-notes' && window.MTNotes && window.MTNotes.isInsideReader());
    if (isInsideSameTabDetail && AppState.currentTab === tabId && !isReturningFromSubView) {
      if (tabId === 'tab-ca') backToCaHub();
      else if (tabId === 'tab-gk') { AppState.isInsideGkDetail = false; renderRajasthanGkTab(); }
      else if (tabId === 'tab-lsa') { AppState.isInsideSubjectDetail = false; AppState.activeSubjectId = null; renderLsaTab(); }
      else if (tabId === 'tab-notes' && window.MTNotes) { window.MTNotes.backToHub(); }
      window.scrollTo(0, 0);
      return;
    }
    if (!isReturningFromSubView && AppState.currentTab === tabId && document.getElementById(tabId)?.classList.contains('active') && renderedTabsCache[tabId]) {
      return;
    }
    if (pushHistory && AppState.currentTab && AppState.currentTab !== tabId) {
      if (!Array.isArray(AppState._tabBackStack)) AppState._tabBackStack = [];
      const prevTab = AppState.currentTab;
      if (AppState._tabBackStack[AppState._tabBackStack.length - 1] !== prevTab) {
        AppState._tabBackStack.push(prevTab);
        if (AppState._tabBackStack.length > 12) AppState._tabBackStack.shift();
      }
    }
    AppState.currentTab = tabId;
    document.body.classList.remove('audio-tab-active');
    const isReadingNotes = tabId === 'tab-notes' && Boolean(window.MTNotes && window.MTNotes.isReadingChapter && window.MTNotes.isReadingChapter());
    document.body.classList.toggle('notes-reader-active', isReadingNotes);
    document.body.classList.remove('special-info-reader-active');
    if (pushHistory && tabId !== 'tab-ca') {
      try { history.pushState({ screen: 'tab', tabId }, ''); } catch(e) {}
    }

    // Fast bottom nav active update
    const navBtns = document.querySelectorAll('.nav-tab-btn');
    for (let i = 0; i < navBtns.length; i++) {
      const btn = navBtns[i];
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
    }

    // Complete dismiss of workspace & full-screen subpages on tab switch
    const ws = document.getElementById('view-workspace');
    if (ws) {
      ws.classList.remove('active');
      ws.style.display = '';
    }
    const wsMcq = document.getElementById('workspace-mcq-list');
    if (wsMcq) wsMcq.innerHTML = '';
    const wsOneliner = document.getElementById('workspace-oneliner-list');
    if (wsOneliner) wsOneliner.innerHTML = '';
    closeAllModals();
    stopFloatingTimer();
    exitFocusStudyMode();
    if (tabId !== 'tab-gk') {
      AppState.isInsideGkDetail = false;
    }
    if (tabId !== 'tab-lsa') {
      AppState.isInsideSubjectDetail = false;
      AppState.activeSubjectId = null;
    }

    // Fast view section toggle
    const viewSections = document.querySelectorAll('.view-section');
    for (let i = 0; i < viewSections.length; i++) {
      viewSections[i].classList.remove('active');
      viewSections[i].style.display = '';
    }

    const activeView = document.getElementById(tabId);
    if (activeView) activeView.classList.add('active');

    window.scrollTo(0, 0);

    if (!renderedTabsCache[tabId]) {
      renderCurrentTab();
      renderedTabsCache[tabId] = true;
    }

    if (tabId === 'tab-ca') {
      setTimeout(() => autoSyncCurrentAffairsInBackground(), 400);
    }
  }

  function renderCurrentTab() {
    switch (AppState.currentTab) {
      case 'tab-ca':
        renderCurrentAffairsTab();
        break;
      case 'tab-gk':
        renderRajasthanGkTab();
        break;
      case 'tab-lsa':
        renderLsaTab();
        break;
      case 'tab-notes':
        if (window.MTNotes && typeof window.MTNotes.init === 'function') {
          window.MTNotes.init();
        }
        break;
      case 'tab-settings':
        renderSettingsTab();
        break;
    }
  }

  // ================= TAB 1: CURRENT AFFAIRS =================
  function getTodayDateKey() {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function getSystemCurrentMonth() {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
  }

  let selectedCaMonth = getSystemCurrentMonth();

  function setupTodayLiveCard() {
    const todayCardDate = document.getElementById('today-class-date');
    const todayCardCount = document.getElementById('today-class-mcq-count');
    if (!todayCardDate) return;

    const todayDateKey = getTodayDateKey();
    const monthsHindi = [
      'जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून',
      'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'
    ];
    const now = new Date();
    const displayToday = `${now.getDate()}-${monthsHindi[now.getMonth()]}-${now.getFullYear()}`;

    const natDates = (AppState.db.national_ca && AppState.db.national_ca.dates) || {};
    const todayObj = natDates[todayDateKey];
    
    // Check if today has questions or show latest class
    if (todayObj && todayObj.questions && todayObj.questions.length > 0) {
      todayCardDate.textContent = `${displayToday} (आज की लाइव क्लास)`;
      todayCardCount.textContent = `⚡ ${todayObj.questions.length} प्रश्न उपलब्ध • 1-टैप में अभ्यास करें`;
    } else {
      // Find latest date with questions
      const sortedKeys = Object.keys(natDates).sort();
      const latestKey = sortedKeys.length > 0 ? sortedKeys[sortedKeys.length - 1] : todayDateKey;
      const latestObj = natDates[latestKey];
      const count = latestObj ? latestObj.questions.length : 0;
      const latestDisplay = latestObj ? (latestObj.display_date || latestKey) : displayToday;
      todayCardDate.textContent = `${displayToday} (आज का दिन)`;
      todayCardCount.textContent = `ताज़ा अपडेट: ${latestDisplay} के ${count} MCQ उपलब्ध • आज के नोट्स सिंक करें`;
    }
  }

  function renderCurrentAffairsTab() {
    setupTodayLiveCard();
    renderCaSubjectCards();
    
    // Main hub vs detail view management
    const hubEl = document.getElementById('ca-main-hub');
    const detailEl = document.getElementById('ca-category-detail');
    
    if (AppState.isInsideCaDetail) {
      if (hubEl) hubEl.style.display = 'none';
      if (detailEl) detailEl.style.display = 'block';
      renderInteractiveCalendar();

      // Always default to today's actual calendar date (never jump away to older dates)
      if (!AppState.activeCaDateKey) {
        const todayDateKey = getTodayDateKey();
        selectedCaMonth = todayDateKey.slice(0, 7);
        AppState.activeCaDateKey = todayDateKey;
      }

      if (AppState.activeCaDateKey) {
        handleCalendarDateTap(AppState.activeCaDateKey);
      }
    } else {
      if (hubEl) hubEl.style.display = 'block';
      if (detailEl) detailEl.style.display = 'none';
    }
  }

  function renderCaSubjectCards() {
    const natCountBadge = document.getElementById('badge-nat-ca-count');
    const rajCountBadge = document.getElementById('badge-raj-ca-count');

    // National CA count
    const natDates = (AppState.db.national_ca && AppState.db.national_ca.dates) || {};
    let totalNatQ = 0;
    let totalNatD = Object.keys(natDates).length;
    Object.values(natDates).forEach(d => { totalNatQ += (d.questions || []).length; });

    if (natCountBadge) {
      natCountBadge.className = 'badge-count';
      natCountBadge.textContent = `${totalNatQ} प्रश्न • ${totalNatD} तारीखें`;
    }

    // Rajasthan CA count
    const rajDates = (AppState.db.rajasthan_ca && AppState.db.rajasthan_ca.dates) || {};
    let totalRajQ = 0;
    let totalRajD = Object.keys(rajDates).length;
    Object.values(rajDates).forEach(d => { totalRajQ += (d.questions || []).length; });

    if (rajCountBadge) {
      if (totalRajD > 0 && totalRajQ > 0) {
        rajCountBadge.className = 'badge-count';
        rajCountBadge.textContent = `${totalRajQ} प्रश्न • ${totalRajD} तारीखें`;
      } else {
        rajCountBadge.className = 'badge-unlinked';
        rajCountBadge.textContent = '0 प्रश्न • डॉक्यूमेंट लिंक नहीं है';
      }
    }

    if (typeof updateSpecialInfoHomeBadge === 'function') {
      updateSpecialInfoHomeBadge();
    }
  }

  function openCaCategory(categoryKey, pushHistory = true) {
    AppState.currentCaCategory = categoryKey;
    AppState.isInsideCaDetail = true;
    if (pushHistory) {
      try { history.pushState({ screen: 'ca_detail', categoryKey }, ''); } catch(e) {}
    }

    const hubEl = document.getElementById('ca-main-hub');
    const detailEl = document.getElementById('ca-category-detail');
    const titleEl = document.getElementById('ca-detail-title');
    const subTitleEl = document.getElementById('ca-detail-subtitle');

    if (hubEl) hubEl.style.display = 'none';
    if (detailEl) detailEl.style.display = 'block';

    if (categoryKey === 'national_ca') {
      if (titleEl) titleEl.textContent = '🇮🇳 राष्ट्रीय एवं अंतरराष्ट्रीय करंट अफेयर';
      if (subTitleEl) subTitleEl.textContent = 'तारीख पर टैप करें, उस तारीख के प्रश्न एवं समाचार नीचे लोड होंगे';
    } else {
      if (titleEl) titleEl.textContent = '🏰 राजस्थान करंट अफेयर';
      if (subTitleEl) subTitleEl.textContent = 'राजस्थान राज्य विशेष दैनिक समसामयिकी कैलेंडर';
    }

    // Always auto-select today's actual calendar date (show today's questions if present, else clean empty state)
    const todayDateKey = getTodayDateKey();
    const defaultDate = todayDateKey;
    if (/^\d{4}-\d{2}-\d{2}$/.test(defaultDate)) {
      selectedCaMonth = defaultDate.slice(0, 7);
    }

    handleCalendarDateTap(defaultDate);
    window.scrollTo({ top: 0, behavior: 'auto' });
    autoSyncCurrentAffairsInBackground(false, { silent: true });
  }

  function backToCaHub() {
    AppState.isInsideCaDetail = false;
    AppState.activeCaDateKey = null;

    const hubEl = document.getElementById('ca-main-hub');
    const detailEl = document.getElementById('ca-category-detail');
    const contentBox = document.getElementById('ca-date-content-container');

    if (detailEl) detailEl.style.display = 'none';
    if (hubEl) hubEl.style.display = 'block';
    if (contentBox) contentBox.innerHTML = '';

    renderCaSubjectCards();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderInteractiveCalendar() {
    const gridEl = document.getElementById('calendar-days-grid');
    const monthSelectEl = document.getElementById('cal-month-select');
    if (!gridEl) return;

    const catKey = AppState.currentCaCategory || 'national_ca';
    const activeDates = (AppState.db[catKey] && AppState.db[catKey].dates) || {};

    if (monthSelectEl) {
      const hindiMonths = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
      const monthSet = new Set();
      Object.keys(activeDates).forEach((d) => {
        if (/^\d{4}-\d{2}/.test(d)) monthSet.add(d.slice(0, 7));
      });
      const now = new Date();
      for (let i = 0; i < 6; i++) {
        const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
        monthSet.add(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`);
      }
      if (selectedCaMonth) monthSet.add(selectedCaMonth);
      const sortedMonths = Array.from(monthSet).sort((a, b) => b.localeCompare(a));
      monthSelectEl.innerHTML = sortedMonths.map((ym) => {
        const [y, m] = ym.split('-');
        const mName = hindiMonths[parseInt(m, 10) - 1] || m;
        return `<option value="${ym}">${mName} ${y}</option>`;
      }).join('');
      monthSelectEl.value = selectedCaMonth;
    }

    const [yearStr, monthStr] = selectedCaMonth.split('-');
    const year = parseInt(yearStr, 10);
    const month = parseInt(monthStr, 10);

    const daysInMonth = new Date(year, month, 0).getDate();
    const firstDayIndex = new Date(year, month - 1, 1).getDay();
    const startOffset = (firstDayIndex === 0 ? 6 : firstDayIndex - 1);

    let html = '';

    for (let i = 0; i < startOffset; i++) {
      html += `<div class="calendar-cell" style="opacity: 0.15; cursor: default;"></div>`;
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const dayPad = String(day).padStart(2, '0');
      const dateKey = `${year}-${String(month).padStart(2, '0')}-${dayPad}`;
      const dayData = activeDates[dateKey];
      const qCount = dayData ? dayData.questions.length : 0;
      const attempted = (dayData && dayData.questions)
        ? dayData.questions.filter(q => AppState.practiceAnswers[q.id] !== undefined).length
        : 0;
      
      const hasQ = qCount > 0;
      const isToday = (dateKey === getTodayDateKey());
      const isSelected = (AppState.activeCaDateKey === dateKey);

      const cellClasses = [
        'calendar-cell',
        hasQ ? 'has-questions' : '',
        attempted > 0 ? 'is-practiced' : '',
        attempted === qCount && qCount > 0 ? 'is-completed' : '',
        isToday ? 'is-today' : '',
        isSelected ? 'selected' : ''
      ].filter(Boolean).join(' ');

      html += `
        <div class="${cellClasses}" data-action="select-calendar-date" data-date="${dateKey}" data-has-q="${hasQ}">
          <span class="cell-day-num">${day}</span>
          <span class="cell-q-count ${qCount === 0 ? 'zero' : ''}">${attempted > 0 ? `${attempted}/${qCount}` : (qCount > 0 ? qCount + ' Q' : '0')}</span>
        </div>
      `;
    }

    gridEl.innerHTML = html;
    updateMegaRevisionButtonLabels(catKey, activeDates, selectedCaMonth);
  }

  function getUploadedDateKeysForCategory(catKey) {
    const strictKey = (catKey === 'rajasthan_ca') ? 'rajasthan_ca' : 'national_ca';
    const datesObj = (AppState.db && AppState.db[strictKey] && AppState.db[strictKey].dates) || {};
    return Object.keys(datesObj)
      .filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k) && datesObj[k] && Array.isArray(datesObj[k].questions) && datesObj[k].questions.length > 0)
      .sort();
  }

  function updateMegaRevisionButtonLabels(catKey, activeDates, monthPrefix) {
    const fullMonthBtn = document.getElementById('btn-mega-full-month');
    const last7Btn = document.getElementById('btn-mega-last-7');
    const allUploadedKeys = getUploadedDateKeysForCategory(catKey);
    const monthKeys = allUploadedKeys.filter(k => k.startsWith(monthPrefix));

    if (fullMonthBtn) {
      if (monthKeys.length > 0) {
        const latestDay = parseInt(monthKeys[monthKeys.length - 1].split('-')[2], 10);
        fullMonthBtn.textContent = `🏆 पूरा महीना (1 से ${latestDay})`;
      } else if (allUploadedKeys.length > 0) {
        const latestMonth = allUploadedKeys[allUploadedKeys.length - 1].slice(0, 7);
        const latestMonthKeys = allUploadedKeys.filter(k => k.startsWith(latestMonth));
        const latestDay = parseInt(latestMonthKeys[latestMonthKeys.length - 1].split('-')[2], 10);
        fullMonthBtn.textContent = `🏆 पूरा महीना (1 से ${latestDay})`;
      } else {
        fullMonthBtn.textContent = '🏆 पूरा महीना (मासिक)';
      }
    }

    if (last7Btn) {
      last7Btn.textContent = '⏱️ पिछले 7 दिन (साप्ताहिक)';
    }
  }

  // ================= TAB 2: RAJASTHAN GK (4 Subject Cards & Navigation) =================
  let currentGkSubcategory = 'geography';

  const GK_SUBJECTS_LIST = [
    { id: 'geography', number: '1', title: 'राजस्थान भूगोल', subTitle: 'Rajasthan Geography', icon: '🗺️' },
    { id: 'art_culture', number: '2', title: 'कला एवं संस्कृति', subTitle: 'Art & Culture', icon: '🎭' },
    { id: 'history', number: '3', title: 'राजस्थान इतिहास', subTitle: 'Rajasthan History', icon: '⚔️' },
    { id: 'polity', number: '4', title: 'राजस्थान पॉलिटी', subTitle: 'Rajasthan Polity', icon: '🏛️' },
    { id: 'computer', number: '5', title: 'कम्प्यूटर', subTitle: 'Computer Awareness & Applications', icon: '💻' },
    { id: 'science', number: '6', title: 'दैनिक विज्ञान', subTitle: 'Everyday Science (भौतिक, रसायन व जीव विज्ञान)', icon: '🔬' }
  ];

  function renderRajasthanGkTab() {
    const mainView = document.getElementById('gk-main-subjects-view');
    const detailView = document.getElementById('gk-subject-detail-view');
    const subjectsContainer = document.getElementById('gk-subjects-container');

    if (AppState.isInsideGkDetail) {
      if (mainView) mainView.style.display = 'none';
      if (detailView) detailView.style.display = 'block';
      renderGkSubjectDetail(AppState.activeGkSubcategory || currentGkSubcategory || 'geography');
      return;
    }

    if (detailView) detailView.style.display = 'none';
    if (mainView) mainView.style.display = 'block';
    if (!subjectsContainer) return;

    let html = '';
    GK_SUBJECTS_LIST.forEach(subj => {
      const catData = AppState.db.rajasthan_gk ? AppState.db.rajasthan_gk[subj.id] : null;
      const isLinked = catData && catData.linked && catData.chapters && catData.chapters.length > 0;
      let totalQ = 0;
      let attemptedQ = 0;
      let correctQ = 0;
      const chCount = isLinked ? catData.chapters.length : 0;

      if (isLinked) {
        catData.chapters.forEach(c => {
          if (!c) return;
          const st = MT_TopicStore.getChapterStats('rajasthan_gk', subj.id, c);
          totalQ += st.totalQ;
          attemptedQ += st.attempted;
          correctQ += st.correct;
        });
      }

      const percent = totalQ > 0 ? Math.round((attemptedQ / totalQ) * 100) : 0;

      html += `
        <div class="glass-card subject-card" data-action="open-gk-subject" data-subcat="${subj.id}" style="margin-bottom: 12px; cursor: pointer;">
          <div class="glass-card-header subject-card-head-row">
            <div class="subject-title-group">
              <span class="subject-index-circle">${subj.number}</span>
              <div class="subject-title-block">
                <h3 class="card-title subject-title-hi">${subj.title}</h3>
              </div>
            </div>
            ${isLinked 
              ? `<span class="badge-count">${attemptedQ > 0 ? `${attemptedQ}/${totalQ} हल (${correctQ} सही)` : `${totalQ} प्रश्न`}</span>` 
              : `<span class="badge-unlinked">0 प्रश्न</span>`
            }
          </div>
          <div class="subject-card-meta subject-meta-row">
            <span>कुल अध्याय: <strong>${chCount}</strong></span>
            <span class="subject-meta-dot">•</span>
            <span>${attemptedQ === totalQ && totalQ > 0 ? '✓ पूर्ण अभ्यास' : `${percent}% मास्टरी`}</span>
          </div>
        </div>
      `;
    });

    subjectsContainer.innerHTML = html;
  }

  function openGkSubject(subcatId, pushHistory = true) {
    AppState.isInsideGkDetail = true;
    AppState.activeGkSubcategory = subcatId;
    currentGkSubcategory = subcatId;
    if (pushHistory) {
      try { history.pushState({ screen: 'gk_detail', subcatId }, ''); } catch(e) {}
    }

    const mainView = document.getElementById('gk-main-subjects-view');
    const detailView = document.getElementById('gk-subject-detail-view');
    if (mainView) mainView.style.display = 'none';
    if (detailView) detailView.style.display = 'block';

    renderGkSubjectDetail(subcatId);
    window.scrollTo({ top: 0, behavior: 'auto' });
    if (Object.keys(AppState.practiceAnswers || {}).length > 0) {
      MT_TopicStore.syncPreviouslySolvedTopics(false).catch(() => {});
    }
    // Ultra-low RAM mode: do NOT preload all 2,000+ subject questions here — each topic downloads on-demand!
  }

  function closeGkSubjectDetail() {
    AppState.isInsideGkDetail = false;
    AppState.activeGkSubcategory = null;

    const mainView = document.getElementById('gk-main-subjects-view');
    const detailView = document.getElementById('gk-subject-detail-view');
    if (detailView) detailView.style.display = 'none';
    if (mainView) mainView.style.display = 'block';

    renderRajasthanGkTab();
  }

  function renderGkSubjectDetail(subcatId) {
    const listContainer = document.getElementById('gk-chapters-list');
    const emptyState = document.getElementById('gk-empty-state');
    if (!listContainer) return;

    const catData = AppState.db.rajasthan_gk ? AppState.db.rajasthan_gk[subcatId] : null;
    const subjMeta = GK_SUBJECTS_LIST.find(s => s.id === subcatId);
    const titleEl = document.getElementById('gk-detail-title');
    const badgeEl = document.getElementById('gk-detail-badge');
    const descEl = document.getElementById('gk-detail-desc');

    const isLinked = catData && catData.linked && catData.chapters && catData.chapters.length > 0;

    if (titleEl) titleEl.textContent = `${subjMeta?.icon || '🏛️'} ${subjMeta?.title || catData?.title || 'राजस्थान सामान्य ज्ञान'}`;
    if (badgeEl) badgeEl.textContent = isLinked ? `${catData.chapters.length} अध्याय` : '0 अध्याय';
    
    if (!isLinked) {
      listContainer.style.display = 'none';
      if (emptyState) {
        emptyState.style.display = 'block';
        const emptyCatName = document.getElementById('gk-empty-category-name');
        if (emptyCatName) emptyCatName.textContent = subjMeta?.title || catData?.title || 'राजस्थान सामान्य ज्ञान';
        const linkBtn = document.getElementById('btn-gk-link-doc');
        if (linkBtn) linkBtn.setAttribute('data-target', subcatId);
      }
      if (descEl) descEl.textContent = 'इस विषय के लिए अभी कोई गूगल डॉक लिंक नहीं किया गया है।';
    } else {
      if (emptyState) emptyState.style.display = 'none';
      listContainer.style.display = 'block';

      if (Object.keys(AppState.practiceAnswers || {}).length > 0 && !MT_TopicStore._answerIndexTopics) {
        MT_TopicStore.syncPreviouslySolvedTopics(false).catch(() => {});
      }

      const totalPoolQ = catData.chapters.reduce((acc, c) => acc + getChapterQuestionCount(c), 0);
      const chapterEntries = catData.chapters.map((ch) => ({
        ch,
        stats: MT_TopicStore.getChapterStats('rajasthan_gk', subcatId, ch)
      }));
      const totalSolvedQ = chapterEntries.reduce((acc, e) => acc + e.stats.attempted, 0);
      const totalCorrectQ = chapterEntries.reduce((acc, e) => acc + e.stats.correct, 0);
      const dlCount = chapterEntries.filter(e => e.stats.isDl).length;

      if (badgeEl) {
        badgeEl.textContent = totalSolvedQ > 0
          ? `${catData.chapters.length} अध्याय • ${totalSolvedQ}/${totalPoolQ} हल`
          : `${catData.chapters.length} अध्याय • ${totalPoolQ} प्रश्न`;
      }
      if (descEl) {
        descEl.textContent = totalSolvedQ > 0
          ? `${totalSolvedQ}/${totalPoolQ} प्रश्न हल किए (${totalCorrectQ} सही) • ${dlCount}/${catData.chapters.length} डाउनलोड`
          : `कुल ${totalPoolQ} प्रश्न • ${dlCount}/${catData.chapters.length} टॉपिक डाउनलोड • अभ्यास के लिए डाउनलोड आइकॉन पर टैप करें`;
      }

      let html = '';
      chapterEntries.forEach(({ ch, stats }) => {
        const { totalQ, attempted, correct, isDl, isSolved } = stats;
        const percent = (totalQ > 0 && attempted > 0) ? Math.max(1, Math.min(100, Math.round((attempted / totalQ) * 100))) : 0;
        const sizeLabel = ch._sizeKB ? `${ch._sizeKB} KB` : `${Math.max(25, Math.round(totalQ * 0.9))} KB`;

        let statusBadge = '';
        if (attempted >= totalQ && totalQ > 0) {
          statusBadge = `<span class="chapter-progress-pill is-complete">✓ पूर्ण (${correct}/${totalQ})</span>`;
        } else if (attempted > 0) {
          statusBadge = `<span class="chapter-progress-pill">${attempted}/${totalQ} हल किए</span>`;
        }

        html += `
          <div class="chapter-item has-topic-dl ${isDl ? 'topic-ready' : 'topic-locked'}${isSolved ? ' topic-solved' : ''}" data-action="open-gk-chapter" data-subcat="${subcatId}" data-chapter-id="${ch.id}">
            <div class="chapter-info">
              <h3 class="chapter-title-flex"><span>${ch.title}</span>${statusBadge}</h3>
              <p>${totalQ} प्रश्न • ${isSolved ? `${correct} सही उत्तर` : (isDl ? 'ऑफ़लाइन तैयार' : `${sizeLabel}`)}</p>
            </div>
            <div class="chapter-right-col">
              ${buildTopicIconBtnHtml(isDl, isSolved, 'rajasthan_gk', subcatId, ch.id, sizeLabel)}
              ${attempted > 0 ? `
                <div class="mastery-meter-container">
                  <div class="meter-bar-bg">
                    <div class="meter-bar-fill" style="width: ${percent}%;"></div>
                  </div>
                  <span class="meter-text">${percent}%</span>
                </div>
              ` : ''}
            </div>
          </div>
        `;
      });
      listContainer.innerHTML = html;
    }
  }

  // ================= TAB 3: SUBJECTS (COMPUTER & LSA VETERINARY) =================
  function renderLsaTab() {
    if (AppState.isInsideSubjectDetail && AppState.activeSubjectId) {
      renderSubjectDetailView(AppState.activeSubjectId);
      return;
    }

    const container = document.getElementById('lsa-subjects-container');
    if (!container) return;

    const mainView = document.getElementById('subject-main-view');
    const detailView = document.getElementById('subject-detail-view');
    if (mainView) mainView.style.display = 'block';
    if (detailView) detailView.style.display = 'none';

    const subjects = AppState.db.lsa_subjects || {};
    let html = '';

    Object.values(subjects).forEach((subj, idx) => {
      const isLinked = subj.linked && subj.chapters && subj.chapters.length > 0;
      let totalQ = 0;
      let attemptedQ = 0;
      let correctQ = 0;
      if (isLinked) {
        subj.chapters.forEach(c => {
          if (!c) return;
          const st = MT_TopicStore.getChapterStats('lsa_subjects', subj.id, c);
          totalQ += st.totalQ;
          attemptedQ += st.attempted;
          correctQ += st.correct;
        });
      }
      const percent = totalQ > 0 ? Math.round((attemptedQ / totalQ) * 100) : 0;

      // Split "1. वेटरनरी एनाटॉमी (Veterinary Anatomy)" into clean index circle + compact single-line Hindi title + subtle English subtitle
      const rawTitle = String(subj.title || '').trim();
      const numMatch = rawTitle.match(/^(\d+)\.\s*(.+)$/);
      const subjNum = numMatch ? numMatch[1] : String(idx + 1);
      const withoutNum = numMatch ? numMatch[2].trim() : rawTitle;
      const engMatch = withoutNum.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
      const titleHi = engMatch ? engMatch[1].trim() : withoutNum;
      const titleEn = engMatch ? engMatch[2].trim() : '';

      html += `
        <div class="glass-card subject-card lsa-subject-card" data-action="open-subject-detail" data-subject-id="${subj.id}">
          <div class="glass-card-header subject-card-head-row">
            <div class="subject-title-group">
              <span class="subject-index-circle">${subjNum}</span>
              <div class="subject-title-block">
                <h3 class="card-title subject-title-hi">${titleHi}</h3>
                ${titleEn ? `<div class="subject-title-en">${titleEn}</div>` : ''}
              </div>
            </div>
            ${isLinked 
              ? `<span class="badge-count">${attemptedQ > 0 ? `${attemptedQ}/${totalQ} हल (${correctQ} सही)` : `${totalQ} प्रश्न`}</span>` 
              : `<span class="badge-unlinked">0 प्रश्न</span>`
            }
          </div>
          <div class="subject-card-meta subject-meta-row lsa-meta-row">
            ${isLinked 
              ? `<span class="subject-chapter-count">अध्याय: <strong>${subj.chapters.length}</strong>${attemptedQ === totalQ && totalQ > 0 ? ' • ✓ पूर्ण' : ''}</span>
                 <div class="mastery-meter-container lsa-meter-inline">
                   <div class="meter-bar-bg">
                     <div class="meter-bar-fill" style="width: ${percent}%;"></div>
                   </div>
                   <span class="meter-text">${percent}%</span>
                 </div>`
              : `<span>डॉक्यूमेंट लिंक करने पर तुरंत अध्याय व MCQ तैयार होंगे</span>`
            }
          </div>
        </div>
      `;
    });

    container.innerHTML = html;
  }

  function openSubjectDetail(subjId, pushHistory = true) {
    const subj = AppState.db.lsa_subjects ? AppState.db.lsa_subjects[subjId] : null;
    if (!subj) return;

    if (!subj.linked || !subj.chapters || subj.chapters.length === 0) {
      promptLinkDocument(`lsa_${subjId}`);
      return;
    }

    AppState.isInsideSubjectDetail = true;
    AppState.activeSubjectId = subjId;
    if (pushHistory) {
      try { history.pushState({ screen: 'lsa_detail', subjId }, ''); } catch(e) {}
    }

    const mainView = document.getElementById('subject-main-view');
    const detailView = document.getElementById('subject-detail-view');
    if (mainView) mainView.style.display = 'none';
    if (detailView) detailView.style.display = 'block';

    renderSubjectDetailView(subjId);
    window.scrollTo({ top: 0, behavior: 'auto' });
    if (Object.keys(AppState.practiceAnswers || {}).length > 0) {
      MT_TopicStore.syncPreviouslySolvedTopics(false).catch(() => {});
    }
    // Ultra-low RAM mode: do NOT preload all subject chapters at once — each topic downloads on-demand!
  }

  function closeSubjectDetail() {
    AppState.isInsideSubjectDetail = false;
    AppState.activeSubjectId = null;

    const mainView = document.getElementById('subject-main-view');
    const detailView = document.getElementById('subject-detail-view');
    if (detailView) detailView.style.display = 'none';
    if (mainView) mainView.style.display = 'block';

    renderLsaTab();
  }

  function renderSubjectDetailView(subjId) {
    const listContainer = document.getElementById('subject-chapters-list');
    const emptyState = document.getElementById('subject-empty-state');
    if (!listContainer) return;

    const subj = AppState.db.lsa_subjects ? AppState.db.lsa_subjects[subjId] : null;
    const titleEl = document.getElementById('subject-detail-title');
    const badgeEl = document.getElementById('subject-detail-badge');
    const descEl = document.getElementById('subject-detail-desc');

    if (!subj || !subj.linked || !subj.chapters || subj.chapters.length === 0) {
      listContainer.style.display = 'none';
      if (emptyState) {
        emptyState.style.display = 'block';
        const emptyCatName = document.getElementById('subject-empty-category-name');
        if (emptyCatName) emptyCatName.textContent = subj?.title || 'विषय';
        const linkBtn = document.getElementById('btn-subject-link-doc');
        if (linkBtn) linkBtn.setAttribute('data-target', `lsa_${subjId}`);
      }
      if (descEl) descEl.textContent = 'इस विषय के लिए अभी कोई गूगल डॉक लिंक नहीं किया गया है।';
      return;
    }

    if (emptyState) emptyState.style.display = 'none';
    listContainer.style.display = 'block';

    if (Object.keys(AppState.practiceAnswers || {}).length > 0 && !MT_TopicStore._answerIndexTopics) {
      MT_TopicStore.syncPreviouslySolvedTopics(false).catch(() => {});
    }

    const totalQCount = subj.chapters.reduce((acc, c) => acc + getChapterQuestionCount(c), 0);
    const chapterEntries = subj.chapters.map((ch) => ({
      ch,
      stats: MT_TopicStore.getChapterStats('lsa_subjects', subjId, ch)
    }));
    const totalSolvedQ = chapterEntries.reduce((acc, e) => acc + e.stats.attempted, 0);
    const totalCorrectQ = chapterEntries.reduce((acc, e) => acc + e.stats.correct, 0);
    const dlCount = chapterEntries.filter(e => e.stats.isDl).length;

    if (titleEl) titleEl.textContent = subj.title;
    if (badgeEl) {
      badgeEl.textContent = totalSolvedQ > 0
        ? `${subj.chapters.length} अध्याय • ${totalSolvedQ}/${totalQCount} हल`
        : `${subj.chapters.length} अध्याय • ${totalQCount} प्रश्न`;
    }
    if (descEl) {
      descEl.textContent = totalSolvedQ > 0
        ? `${totalSolvedQ}/${totalQCount} प्रश्न हल किए (${totalCorrectQ} सही) • ${dlCount}/${subj.chapters.length} डाउनलोड`
        : `कुल ${totalQCount} प्रश्न • ${dlCount}/${subj.chapters.length} टॉपिक डाउनलोड • अभ्यास के लिए डाउनलोड आइकॉन पर टैप करें`;
    }

    let html = '';
    chapterEntries.forEach(({ ch, stats }) => {
      const { totalQ, attempted, correct, isDl, isSolved } = stats;
      const percent = (totalQ > 0 && attempted > 0) ? Math.max(1, Math.min(100, Math.round((attempted / totalQ) * 100))) : 0;
      const sizeLabel = ch._sizeKB ? `${ch._sizeKB} KB` : `${Math.max(25, Math.round(totalQ * 0.9))} KB`;

      let statusBadge = '';
      if (attempted >= totalQ && totalQ > 0) {
        statusBadge = `<span class="chapter-progress-pill is-complete">✓ पूर्ण (${correct}/${totalQ})</span>`;
      } else if (attempted > 0) {
        statusBadge = `<span class="chapter-progress-pill">${attempted}/${totalQ} हल किए</span>`;
      }

      html += `
        <div class="chapter-item has-topic-dl ${isDl ? 'topic-ready' : 'topic-locked'}${isSolved ? ' topic-solved' : ''}" data-action="open-subject-chapter" data-subject-id="${subjId}" data-chapter-id="${ch.id}">
          <div class="chapter-info">
            <h3 class="chapter-title-flex"><span>${ch.title}</span>${statusBadge}</h3>
            <p>${totalQ} प्रश्न • ${isSolved ? `${correct} सही उत्तर` : (isDl ? 'ऑफ़लाइन तैयार' : `${sizeLabel}`)}</p>
          </div>
          <div class="chapter-right-col">
            ${buildTopicIconBtnHtml(isDl, isSolved, 'lsa_subjects', subjId, ch.id, sizeLabel)}
            ${attempted > 0 ? `
              <div class="mastery-meter-container">
                <div class="meter-bar-bg">
                  <div class="meter-bar-fill" style="width: ${percent}%;"></div>
                </div>
                <span class="meter-text">${percent}%</span>
              </div>
            ` : ''}
          </div>
        </div>
      `;
    });

    listContainer.innerHTML = html;
  }



  // =========================================================================
  // FIREBASE AUTHENTICATION & CLOUD FIRESTORE INTEGRATION (Modular SDK via window.MTCloud)
  // =========================================================================
  let currentFirebaseUser = null;
  let firestoreSyncTimeout = null;
  let _cloudRestoreCompleted = false;
  let _cloudRestorePromise = null;
  const _sessionRemovedVaultIds = new Set();
  const _sessionRemovedBookmarkIds = new Set();
  let _nativeAuthFallbackReason = '';

  const MT_PENDING_CLOUD_SYNC_KEY = 'mt_pending_cloud_sync_v1';
  let _cloudSyncRetryTimer = null;
  let _cloudSyncRetryCount = 0;

  function markCloudSyncDirty() {
    try { localStorage.setItem(MT_PENDING_CLOUD_SYNC_KEY, '1'); } catch (_) {}
  }

  function clearCloudSyncDirty() {
    try { localStorage.removeItem(MT_PENDING_CLOUD_SYNC_KEY); } catch (_) {}
    _cloudSyncRetryCount = 0;
    if (_cloudSyncRetryTimer) {
      clearTimeout(_cloudSyncRetryTimer);
      _cloudSyncRetryTimer = null;
    }
  }

  function hasPendingCloudSyncDirty() {
    try { return localStorage.getItem(MT_PENDING_CLOUD_SYNC_KEY) === '1'; } catch (_) { return false; }
  }

  function scheduleCloudSyncRetry() {
    if (_cloudSyncRetryTimer) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (_cloudSyncRetryCount >= 5) return;
    const delays = [4000, 10000, 20000, 40000, 60000];
    const waitMs = delays[Math.min(_cloudSyncRetryCount, delays.length - 1)];
    _cloudSyncRetryCount++;
    _cloudSyncRetryTimer = setTimeout(() => {
      _cloudSyncRetryTimer = null;
      if (hasPendingCloudSyncDirty() || hasAnyLocalStudyProgress()) {
        void saveAllUserDataToFirestore(true);
      }
    }, waitMs);
  }

  function extractRapidFireTimestampMs(item) {
    if (!item || typeof item !== 'object') return 0;
    const idMatch = String(item.id || '').match(/(\d{12,15})/);
    if (idMatch) {
      const ts = Number(idMatch[1]);
      if (Number.isFinite(ts) && ts > 0) return ts;
    }
    const dateStr = String(item.date || '').trim();
    const dateMatch = dateStr.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
    if (dateMatch) {
      const day = Number(dateMatch[1]);
      const month = Number(dateMatch[2]) - 1;
      let year = Number(dateMatch[3]);
      if (year < 100) year += 2000;
      let hours = 0;
      let mins = 0;
      const timeStr = String(item.time || '').trim().toLowerCase();
      const timeMatch = timeStr.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/);
      if (timeMatch) {
        hours = Number(timeMatch[1]);
        mins = Number(timeMatch[2]);
        const meridiem = timeMatch[4] || '';
        if (meridiem === 'pm' && hours < 12) hours += 12;
        if (meridiem === 'am' && hours === 12) hours = 0;
      }
      const ms = new Date(year, month, day, hours, mins, 0, 0).getTime();
      if (Number.isFinite(ms)) return ms;
    }
    return 0;
  }

  function mergeRapidFireHistoryArrays(localList, cloudList) {
    const byKey = new Map();
    const ingest = (item) => {
      if (!item || typeof item !== 'object') return;
      const key = String(item.id || ((item.date || '') + '_' + (item.time || '') + '_' + (item.score || '')));
      const prev = byKey.get(key);
      const hasDetails = Array.isArray(item.questionDetails) && item.questionDetails.length > 0;
      const prevHasDetails = prev ? (Array.isArray(prev.questionDetails) && prev.questionDetails.length > 0) : false;
      if (!prev || (hasDetails && !prevHasDetails)) {
        byKey.set(key, item);
      }
    };
    (Array.isArray(localList) ? localList : []).forEach(ingest);
    (Array.isArray(cloudList) ? cloudList : []).forEach(ingest);
    const merged = Array.from(byKey.values());
    merged.sort((a, b) => extractRapidFireTimestampMs(b) - extractRapidFireTimestampMs(a));
    return merged.slice(0, 30);
  }

  function hasAnyLocalStudyProgress() {
    const stats = AppState.userStats || {};
    return (
      Number(stats.attempted || 0) > 0 ||
      Object.keys(AppState.practiceAnswers || {}).length > 0 ||
      Object.keys(AppState.wrongVault || {}).length > 0 ||
      Object.keys(AppState.bookmarks || {}).length > 0 ||
      Object.keys(AppState.masteryStats || {}).length > 0 ||
      (Array.isArray(AppState.rapidFireHistory) && AppState.rapidFireHistory.length > 0)
    );
  }

  function applyCloudRecordToLocalState(data) {
    if (!data) return;
    let hasNewData = false;

    const preLocalAttempted = Number((AppState.userStats && AppState.userStats.attempted) || 0);
    const preLocalPracticeCount = Object.keys(AppState.practiceAnswers || {}).length;
    const preLocalRfCount = Array.isArray(AppState.rapidFireHistory) ? AppState.rapidFireHistory.length : 0;

    if (data.practiceAnswers && typeof data.practiceAnswers === 'object' && Object.keys(data.practiceAnswers).length > 0) {
      AppState.practiceAnswers = { ...data.practiceAnswers, ...AppState.practiceAnswers };
      snapshotPriorSolvedIds(data.practiceAnswers);
      localStorage.setItem(STORAGE_KEYS.PRACTICE_ANSWERS, JSON.stringify(AppState.practiceAnswers));
      hasNewData = true;
    }

    if (data.stats) {
      const mergedAtt = Math.max(AppState.userStats.attempted || 0, Number(data.stats.attempted || 0));
      const mergedCorr = Math.min(mergedAtt, Math.max(AppState.userStats.correct || 0, Number(data.stats.correct || 0)));
      const mergedWrong = Math.max(0, mergedAtt - mergedCorr);
      AppState.userStats.attempted = mergedAtt;
      AppState.userStats.correct = mergedCorr;
      AppState.userStats.wrong = mergedWrong;
      localStorage.setItem(STORAGE_KEYS.USER_STATS, JSON.stringify(AppState.userStats));
      hasNewData = true;
    }

    if (data.masteryStats && typeof data.masteryStats === 'object') {
      const mergedMastery = { ...AppState.masteryStats };
      Object.keys(data.masteryStats).forEach((k) => {
        const remote = data.masteryStats[k];
        if (!remote || typeof remote !== 'object') return;
        const local = mergedMastery[k];
        if (!local || typeof local !== 'object') {
          mergedMastery[k] = remote;
        } else {
          const rTotal = Number(remote.totalAttempted ?? remote.total ?? 0);
          const lTotal = Number(local.totalAttempted ?? local.total ?? 0);
          const bestTotal = Math.max(rTotal, lTotal);
          const bestCorrect = Math.max(Number(remote.correct || 0), Number(local.correct || 0));
          mergedMastery[k] = { total: bestTotal, totalAttempted: bestTotal, correct: bestCorrect };
        }
      });
      AppState.masteryStats = mergedMastery;
      localStorage.setItem(STORAGE_KEYS.MASTERY, JSON.stringify(AppState.masteryStats));
      hasNewData = true;
    }

    if (data.wrongVault && typeof data.wrongVault === 'object' && Object.keys(data.wrongVault).length > 0) {
      const mergedVault = { ...data.wrongVault, ...AppState.wrongVault };
      _sessionRemovedVaultIds.forEach((id) => { delete mergedVault[id]; });
      AppState.wrongVault = mergedVault;
      localStorage.setItem(STORAGE_KEYS.VAULT, JSON.stringify(AppState.wrongVault));
      hasNewData = true;
    }

    if (data.bookmarks && typeof data.bookmarks === 'object' && Object.keys(data.bookmarks).length > 0) {
      const mergedBm = { ...data.bookmarks, ...AppState.bookmarks };
      _sessionRemovedBookmarkIds.forEach((id) => { delete mergedBm[id]; });
      AppState.bookmarks = mergedBm;
      localStorage.setItem(STORAGE_KEYS.BOOKMARKS, JSON.stringify(AppState.bookmarks));
      hasNewData = true;
    }

    if (Array.isArray(data.rapidFireHistory) && data.rapidFireHistory.length > 0) {
      AppState.rapidFireHistory = mergeRapidFireHistoryArrays(AppState.rapidFireHistory, data.rapidFireHistory);
      try {
        localStorage.setItem(STORAGE_KEYS.RAPID_FIRE_HISTORY, JSON.stringify(AppState.rapidFireHistory));
      } catch (e) {
        AppState.rapidFireHistory.forEach((h, i) => { if (i >= 10) delete h.questionDetails; });
        try { localStorage.setItem(STORAGE_KEYS.RAPID_FIRE_HISTORY, JSON.stringify(AppState.rapidFireHistory)); } catch (_) {}
      }
      hasNewData = true;
    } else if (Array.isArray(AppState.rapidFireHistory) && AppState.rapidFireHistory.length > 1) {
      AppState.rapidFireHistory = mergeRapidFireHistoryArrays(AppState.rapidFireHistory, []);
    }

    if (hasNewData) {
      refreshCachedSavedQuestionsFromDb();
      MT_TopicStore.syncPreviouslySolvedTopics(true)
        .then((changed) => {
          if (changed > 0 && document.getElementById('view-student-dashboard')?.classList.contains('active')) {
            refreshStudentDashboardMetrics();
          }
        })
        .catch(() => {});
    }

    if (data.displayName || data.phone || data.email) {
      try {
        const prof = JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_PROFILE) || '{}');
        if (data.displayName) prof.displayName = data.displayName;
        if (data.email) prof.email = String(data.email).trim().toLowerCase();
        if (data.phone) prof.phone = String(data.phone).replace(/\D/g, '').slice(-10);
        if (data.role) prof.role = data.role;
        const hasLiveAuth = Boolean(
          getNativeFirebaseUserObj() ||
          (window.MTCloud && typeof window.MTCloud.getCurrentUser === 'function' && window.MTCloud.getCurrentUser())
        );
        if (hasLiveAuth) {
          prof.googleAuth = true;
          prof.googleAuthVerified = true;
        }
        if (isStrictVerifiedAdmin(prof) && localStorage.getItem('mt_admin_mode_manual_off') !== 'true') {
          prof.role = 'admin';
          AppState.isAdminMode = true;
          localStorage.setItem('mt_admin_mode_active', 'true');
        }
        localStorage.setItem(STORAGE_KEYS.USER_PROFILE, JSON.stringify(prof));
        updateAuthProfileUI(prof);
      } catch(e) {}
    }

    if (hasNewData) {
      if (typeof recomputeUserStatsFromState === 'function') {
        recomputeUserStatsFromState();
      }
      MT_ProgressStore.saveSnapshot();
      if (typeof updateVaultBadge === 'function') updateVaultBadge();
      if (typeof updateBookmarksBadge === 'function') updateBookmarksBadge();
      if (typeof updateTestStripScore === 'function') updateTestStripScore();
      const dashActive = document.getElementById('view-student-dashboard')?.classList.contains('active');
      if (dashActive && typeof refreshStudentDashboardMetrics === 'function') refreshStudentDashboardMetrics();
      if (typeof invalidateTabsCache === 'function') invalidateTabsCache();
      const isSubPageOpen = Boolean(
        document.querySelector('#view-workspace.active, #view-special-info-hub.active, #view-special-info-reader.active, #view-ca-revision-hub.active, #view-student-dashboard.active, #view-test-history-detail.active, #view-custom-test.active, #view-profile.active, #view-doc-manage.active, #view-storage.active, #view-admin-login.active')
      );
      if (!isSubPageOpen) renderCurrentTab();
    }

    // If local device holds unpushed progress OR merged union grew ahead of incoming cloud record, upload it
    const cloudAttempted = Number((data.stats && data.stats.attempted) || 0);
    const cloudPracticeCount = (data.practiceAnswers && typeof data.practiceAnswers === 'object') ? Object.keys(data.practiceAnswers).length : 0;
    const cloudRfCount = Array.isArray(data.rapidFireHistory) ? data.rapidFireHistory.length : 0;
    const cloudVaultCount = (data.wrongVault && typeof data.wrongVault === 'object') ? Object.keys(data.wrongVault).length : 0;
    const cloudBmCount = (data.bookmarks && typeof data.bookmarks === 'object') ? Object.keys(data.bookmarks).length : 0;
    const postMergedAttempted = Number((AppState.userStats && AppState.userStats.attempted) || 0);
    const postMergedPracticeCount = Object.keys(AppState.practiceAnswers || {}).length;
    const postMergedRfCount = Array.isArray(AppState.rapidFireHistory) ? AppState.rapidFireHistory.length : 0;
    const postMergedVaultCount = Object.keys(AppState.wrongVault || {}).length;
    const postMergedBmCount = Object.keys(AppState.bookmarks || {}).length;
    if (
      hasPendingCloudSyncDirty() ||
      preLocalAttempted > cloudAttempted ||
      preLocalPracticeCount > cloudPracticeCount ||
      preLocalRfCount > cloudRfCount ||
      postMergedAttempted > cloudAttempted ||
      postMergedPracticeCount > cloudPracticeCount ||
      postMergedRfCount > cloudRfCount ||
      postMergedVaultCount > cloudVaultCount ||
      postMergedBmCount > cloudBmCount
    ) {
      markCloudSyncDirty();
      scheduleCloudSync(350);
    }
  }

  function initFirebaseServices() {
    window.onMTCloudAuthChanged = function(fbUser) {
      currentFirebaseUser = fbUser;
      if (fbUser && fbUser.email) {
        if (localStorage.getItem(EXPLICIT_LOGOUT_KEY) === 'true') return;
        const cleanEmail = fbUser.email.trim().toLowerCase();
        const existingProf = (() => {
          try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_PROFILE) || '{}'); } catch(e) { return {}; }
        })();

        const sameEmail = existingProf && String(existingProf.email || '').toLowerCase() === cleanEmail;
        const existingPhone = sameEmail ? String(existingProf.phone || '').replace(/\D/g, '').trim() : '';
        const cleanName = resolveGoogleDisplayName(
          fbUser.displayName || (sameEmail ? existingProf.displayName : '') || '',
          cleanEmail
        );
        const photoURL = String(fbUser.photoURL || (sameEmail ? existingProf.photoURL : '') || '').trim();
        const isAdmin = (cleanEmail === ADMIN_VERIFIED_EMAIL && existingPhone === ADMIN_VERIFIED_PHONE);

        const userObj = {
          uid: fbUser.uid,
          displayName: cleanName,
          email: cleanEmail,
          phone: existingPhone,
          photoURL: photoURL,
          role: isAdmin ? 'admin' : 'student',
          googleAuth: true,
          googleAuthVerified: true,
          authProvider: 'firebase_google',
          loginAt: (sameEmail && existingProf.loginAt) || new Date().toISOString()
        };
        MT_SessionStore.save(userObj);
        hideAuthLoadingOverlay();
        hideAuthGate();
        updateAuthProfileUI(userObj);
        setTimeout(() => { restoreThenSyncCloudData(true); }, 400);
      } else {
        let savedProf = null;
        try { savedProf = JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_PROFILE) || 'null'); } catch(e) {}
        if (isValidAuthenticatedProfile(savedProf) && localStorage.getItem(EXPLICIT_LOGOUT_KEY) !== 'true') {
          updateAuthProfileUI(savedProf);
        } else {
          updateAuthProfileUI(null);
        }
      }
    };

    window.onMTCloudUserDataSynced = function(record) {
      applyCloudRecordToLocalState(record);
    };

    window.triggerMTCloudSaveNow = async function() {
      await saveAllUserDataToFirestore();
    };

    window.getMTExportData = function(kind) {
      const lines = [];
      if (kind === 'vault') {
        const items = Object.values(AppState.wrongVault || {});
        lines.push('मेरी तैयारी • गलत सवाल तिजोरी (Wrong Answer Vault)');
        lines.push('कुल प्रश्न: ' + items.length + ' | दिनांक: ' + new Date().toLocaleDateString('hi-IN'));
        lines.push('----------------------------------------');
        items.forEach((q, idx) => {
          lines.push((idx + 1) + '. ' + (q.question || ''));
          if (Array.isArray(q.options)) {
            q.options.forEach((opt, oi) => {
              const mark = oi === (q.correct_index ?? q.correctIndex) ? ' ✓' : '';
              lines.push('   ' + String.fromCharCode(65 + oi) + ') ' + opt + mark);
            });
          }
          if (q.note || q.explanation) lines.push('   नोट: ' + (q.note || q.explanation));
          lines.push('');
        });
        return { title: 'मेरी तैयारी - गलत सवाल रिवीज़न नोट्स', text: lines.join('\n'), count: items.length };
      }
      if (kind === 'bookmarks') {
        const items = Object.values(AppState.bookmarks || {});
        lines.push('मेरी तैयारी • महत्वपूर्ण बुकमार्क MCQ');
        lines.push('कुल प्रश्न: ' + items.length + ' | दिनांक: ' + new Date().toLocaleDateString('hi-IN'));
        lines.push('----------------------------------------');
        items.forEach((q, idx) => {
          lines.push((idx + 1) + '. ' + (q.question || ''));
          if (Array.isArray(q.options)) {
            q.options.forEach((opt, oi) => {
              const mark = oi === (q.correct_index ?? q.correctIndex) ? ' ✓' : '';
              lines.push('   ' + String.fromCharCode(65 + oi) + ') ' + opt + mark);
            });
          }
          if (q.note || q.explanation) lines.push('   नोट: ' + (q.note || q.explanation));
          lines.push('');
        });
        return { title: 'मेरी तैयारी - बुकमार्क MCQ संग्रह', text: lines.join('\n'), count: items.length };
      }
      const st = AppState.userStats || { attempted: 0, correct: 0, wrong: 0 };
      const acc = st.attempted > 0 ? Math.round((st.correct / st.attempted) * 100) : 0;
      lines.push('मेरी तैयारी • अध्ययन प्रगति रिपोर्ट (v6.0.0)');
      lines.push('दिनांक: ' + new Date().toLocaleDateString('hi-IN'));
      lines.push('कुल हल प्रश्न: ' + st.attempted);
      lines.push('सही उत्तर: ' + st.correct);
      lines.push('गलत उत्तर: ' + st.wrong);
      lines.push('सटीकता: ' + acc + '%');
      lines.push('गलत सवाल तिजोरी: ' + Object.keys(AppState.wrongVault || {}).length);
      lines.push('बुकमार्क सवाल: ' + Object.keys(AppState.bookmarks || {}).length);
      return { title: 'मेरी तैयारी - अध्ययन प्रगति रिपोर्ट', text: lines.join('\n'), count: st.attempted };
    };

    window.onMTCloudImportMCQs = function(payload) {
      if (!payload || !payload.category) return;
      const targetCat = payload.category;
      const chTitle = payload.title || 'Google Doc अध्याय';
      const docUrl = payload.docUrl || '';
      const rawText = payload.rawText || '';
      const providedQuestions = Array.isArray(payload.questions) ? payload.questions : null;

      if (targetCat === 'national_ca' || targetCat === 'rajasthan_ca') {
        if (!AppState.db[targetCat]) {
          AppState.db[targetCat] = { linked: true, doc_url: docUrl, dates: {} };
        }
        AppState.db[targetCat].linked = true;
        if (docUrl) AppState.db[targetCat].doc_url = docUrl;
        AppState.db[targetCat].last_synced = new Date().toISOString();

        if (providedQuestions && providedQuestions.length > 0) {
          const todayKey = new Date().toISOString().slice(0, 10);
          if (!AppState.db[targetCat].dates[todayKey]) {
            AppState.db[targetCat].dates[todayKey] = { date: todayKey, questions: [], total_questions: 0 };
          }
          providedQuestions.forEach((q, idx) => {
            AppState.db[targetCat].dates[todayKey].questions.push({
              id: targetCat.toUpperCase() + '_AI_' + Date.now() + '_' + (idx + 1),
              topic: chTitle,
              question: q.question,
              options: q.options,
              correct_index: q.correct_index,
              note: q.note,
              explanation: q.note
            });
          });
          AppState.db[targetCat].dates[todayKey].total_questions = AppState.db[targetCat].dates[todayKey].questions.length;
        } else if (rawText && window.TaiyariParser) {
          const existingMap = {};
          Object.values(AppState.db[targetCat].dates || {}).forEach(d => {
            (d.questions || []).forEach(q => { existingMap[q.id] = q; });
          });
          const parseResult = window.TaiyariParser.parseCurrentAffairsText(rawText, existingMap, targetCat === 'rajasthan_ca');
          for (let dk in (parseResult.parsedDates || {})) {
            if (!AppState.db[targetCat].dates[dk]) {
              AppState.db[targetCat].dates[dk] = parseResult.parsedDates[dk];
            } else {
              const currentQ = AppState.db[targetCat].dates[dk].questions || [];
              (parseResult.parsedDates[dk].questions || []).forEach(newQ => {
                if (!currentQ.some(eq => eq.id === newQ.id)) currentQ.push(newQ);
              });
            }
          }
        }
      } else if (targetCat.startsWith('lsa_')) {
        const subjId = targetCat.replace('lsa_', '');
        const subj = (AppState.db.lsa_subjects || []).find(s => s.id === subjId || s.id === targetCat);
        if (subj) {
          if (!subj.chapters) subj.chapters = [];
          const chNum = subj.chapters.length + 1;
          const chId = subjId + '_ch_' + chNum;
          let qs = [];
          if (providedQuestions && providedQuestions.length > 0) {
            qs = providedQuestions.map((q, idx) => ({
              id: 'LSA_AI_' + Date.now() + '_' + (idx + 1),
              chapter_id: chId,
              topic: chTitle,
              question: q.question,
              options: q.options,
              correct_index: q.correct_index,
              note: q.note,
              explanation: q.note
            }));
          } else if (rawText && window.TaiyariParser) {
            const parsed = window.TaiyariParser.parseChapterOrTextbookNotes(rawText, chTitle);
            qs = (parsed.chapters && parsed.chapters[0] && parsed.chapters[0].questions) || [];
          }
          if (qs.length > 0) {
            subj.chapters.push({ id: chId, number: chNum, title: chTitle, questions: qs });
          }
        }
      } else {
        const gkKey = targetCat.replace('gk_', '');
        const catObj = AppState.db.rajasthan_gk && AppState.db.rajasthan_gk[gkKey];
        if (catObj) {
          catObj.linked = true;
          if (docUrl) catObj.doc_url = docUrl;
          catObj.last_synced = new Date().toISOString();
          if (!catObj.chapters) catObj.chapters = [];
          const chNum = catObj.chapters.length + 1;
          const chId = gkKey + '_ch_' + chNum;
          if (providedQuestions && providedQuestions.length > 0) {
            const qs = providedQuestions.map((q, idx) => ({
              id: gkKey.toUpperCase() + '_AI_' + Date.now() + '_' + (idx + 1),
              chapter_id: chId,
              topic: chTitle,
              question: q.question,
              options: q.options,
              correct_index: q.correct_index,
              note: q.note,
              explanation: q.note
            }));
            catObj.chapters.push({ id: chId, number: chNum, title: chTitle, questions: qs });
          } else if (rawText && window.TaiyariParser) {
            const parseRes = window.TaiyariParser.parseChapterOrTextbookNotes(rawText, chTitle);
            if (parseRes.isMultiChapter) {
              catObj.chapters = catObj.chapters.concat(parseRes.chapters);
            } else if (parseRes.chapters && parseRes.chapters[0]) {
              catObj.chapters.push(parseRes.chapters[0]);
            }
          }
        }
      }

      saveDatabase();
      if (typeof invalidateTabsCache === 'function') invalidateTabsCache();
      renderCurrentTab();
      renderLinkedDocsList();
    };

    // Hydrate immediately if Firebase Auth already signed in before app.js ran
    if (window.MTCloud && typeof window.MTCloud.getCurrentUser === 'function') {
      const existingFb = window.MTCloud.getCurrentUser();
      if (existingFb && existingFb.email) {
        window.onMTCloudAuthChanged({
          uid: existingFb.uid,
          displayName: existingFb.displayName || existingFb.email.split('@')[0],
          email: existingFb.email,
          emailVerified: existingFb.emailVerified,
          isAdmin: window.MTCloud.isAdmin()
        });
      }
    }
  }

  function updateAuthProfileUI(user) {
    const loggedOutCard = document.getElementById('auth-view-logged-out');
    const loggedInCard = document.getElementById('auth-view-logged-in');
    const nameEl = document.getElementById('auth-user-name');
    const emailEl = document.getElementById('auth-user-email');
    const phoneEl = document.getElementById('auth-user-phone');
    const badgeEl = document.getElementById('auth-user-badge');
    const avatarEl = document.getElementById('auth-user-avatar');
    const dashNameEl = document.getElementById('dash-display-name');
    const dashEmailEl = document.getElementById('dash-display-email');
    const dashAvatarEl = document.getElementById('dash-avatar-initials');

    if (user && user.email) {
      if (loggedOutCard) loggedOutCard.style.display = 'none';
      if (loggedInCard) loggedInCard.style.display = 'block';
      const dName = resolveGoogleDisplayName(user.displayName, user.email);
      const dEmail = user.email;
      const dPhone = user.phone || '';
      const dPhoto = String(user.photoURL || '').trim();
      const initials = (dName || dEmail || 'छा').slice(0, 2).toUpperCase();
      if (nameEl) nameEl.textContent = dName;
      if (emailEl) emailEl.textContent = dEmail;
      const profNameEl = document.getElementById('profile-page-name');
      const profEmailEl = document.getElementById('profile-page-email');
      const profAvatarEl = document.getElementById('profile-page-avatar');
      if (profNameEl) profNameEl.textContent = dName;
      if (profEmailEl) profEmailEl.textContent = dEmail;

      const renderAvatarContent = (el) => {
        if (!el) return;
        if (dPhoto && /^https?:\/\//i.test(dPhoto)) {
          el.innerHTML = `<img src="${escapeHtml(dPhoto)}" alt="${escapeHtml(dName)}" referrerpolicy="no-referrer" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" onerror="this.parentElement.textContent='${escapeHtml(initials)}'">`;
        } else {
          el.textContent = initials;
        }
      };
      renderAvatarContent(avatarEl);
      renderAvatarContent(profAvatarEl);

      if (phoneEl) {
        const hasCloudAuth = !!(
          getNativeFirebaseUserObj() ||
          (window.MTCloud && typeof window.MTCloud.getCurrentUser === 'function' && window.MTCloud.getCurrentUser())
        );
        if (hasCloudAuth) {
          phoneEl.style.color = '#16a34a';
          phoneEl.textContent = dPhone
            ? ('📞 +91 ' + dPhone + ' • ☁️ क्लाउड सिंक सक्रिय')
            : '☁️ Firebase क्लाउड सिंक सक्रिय';
          phoneEl.style.display = 'block';
        } else if (user.authProvider === 'android_google_picker' || getNativeAndroidBridge()) {
          phoneEl.style.color = '#d97706';
          phoneEl.textContent = dPhone
            ? ('📞 +91 ' + dPhone + ' • ⚠️ लोकल मोड (क्लाउड सिंक बंद)')
            : '⚠️ लोकल मोड — क्लाउड सिंक बंद (Firebase साइन-इन आवश्यक)';
          phoneEl.style.display = 'block';
        } else if (dPhone) {
          phoneEl.style.color = '#16a34a';
          phoneEl.textContent = '📞 +91 ' + dPhone;
          phoneEl.style.display = 'block';
        } else {
          phoneEl.style.color = '#16a34a';
          phoneEl.textContent = '✓ Google खाता सत्यापित';
          phoneEl.style.display = 'block';
        }
      }
      // STRICT ADMIN SECURITY: Requires verified Google Sign-In + exact admin Gmail + exact admin 10-digit phone
      const isAdmin = isStrictVerifiedAdmin(user);
      if (badgeEl) {
        if (isAdmin) {
          badgeEl.textContent = '🛡️ मुख्य एडमिन';
          badgeEl.style.background = 'rgba(220, 38, 38, 0.15)';
          badgeEl.style.color = '#dc2626';
        } else {
          badgeEl.textContent = 'विद्यार्थी';
          badgeEl.style.background = 'rgba(37, 99, 235, 0.15)';
          badgeEl.style.color = '#2563eb';
        }
      }
      if (dashNameEl) dashNameEl.textContent = dName;
      if (dashEmailEl) dashEmailEl.textContent = dEmail;
      renderAvatarContent(dashAvatarEl);
      if (isAdmin) {
        AppState.isAdminMode = true;
        localStorage.setItem('mt_admin_mode_active', 'true');
      } else {
        AppState.isAdminMode = false;
        localStorage.removeItem('mt_admin_mode_active');
      }
      updateAdminModeUI();
    } else {
      if (loggedOutCard) loggedOutCard.style.display = 'block';
      if (loggedInCard) loggedInCard.style.display = 'none';
      if (dashNameEl) dashNameEl.textContent = 'विद्यार्थी';
      if (dashEmailEl) dashEmailEl.textContent = 'अतिथि (Guest)';
      if (dashAvatarEl) dashAvatarEl.textContent = 'छा';
      AppState.isAdminMode = false;
      localStorage.removeItem('mt_admin_mode_active');
      updateAdminModeUI();
    }
  }

  function setGateAuthError(msg) {
    const errEl = document.getElementById('gate-auth-error-msg');
    if (!errEl) return;
    if (msg) {
      errEl.textContent = msg;
      errEl.style.display = 'block';
    } else {
      errEl.textContent = '';
      errEl.style.display = 'none';
    }
  }

  function showAuthGateStep(step, verifiedIdentity = null) {
    hideAuthLoadingOverlay();
    const gateEl = document.getElementById('view-auth-gate');
    const stepGoogle = document.getElementById('auth-step-google');
    const stepProfile = document.getElementById('auth-step-profile');
    const hintEl = document.getElementById('auth-gate-step-hint');
    const emailTextEl = document.getElementById('gate-verified-email-text');
    const nameInput = document.getElementById('gate-input-name');
    const phoneInput = document.getElementById('gate-input-phone');

    if (gateEl) {
      gateEl.style.display = 'flex';
      document.body.classList.add('auth-gate-active');
    }

    if (step === 'profile' && verifiedIdentity && verifiedIdentity.email) {
      if (stepGoogle) stepGoogle.style.display = 'none';
      if (stepProfile) stepProfile.style.display = 'block';
      if (emailTextEl) emailTextEl.textContent = verifiedIdentity.email;
      if (hintEl) hintEl.textContent = 'आपका Google खाता सत्यापित हो गया है। अब अपना नाम और 10 अंकों का मोबाइल नंबर दर्ज कर पुष्टि करें।';
      if (nameInput && !nameInput.value.trim() && verifiedIdentity.displayName) {
        nameInput.value = verifiedIdentity.displayName;
      }
      if (phoneInput && !phoneInput.value.trim()) {
        setTimeout(() => {
          if (nameInput && !nameInput.value.trim()) nameInput.focus();
          else phoneInput.focus();
        }, 120);
      }
    } else {
      pendingVerifiedGoogleAuth = null;
      if (stepGoogle) stepGoogle.style.display = 'block';
      if (stepProfile) stepProfile.style.display = 'none';
      if (hintEl) hintEl.textContent = 'ऐप में प्रवेश के लिए अपने Google (Gmail) खाते से साइन इन करें। आपके Gmail खाते का नाम व प्रोफ़ाइल स्वतः जुड़ जाएगी।';
    }
  }

  function hideAuthGate() {
    hideAuthLoadingOverlay();
    setGateAuthError('');
    const gateEl = document.getElementById('view-auth-gate');
    if (gateEl) {
      gateEl.style.display = 'none';
      document.body.classList.remove('auth-gate-active');
    }
    if (typeof syncAppHeaderHeight === 'function') {
      requestAnimationFrame(syncAppHeaderHeight);
    }
  }

  function isGuestModeActive() {
    try {
      const userProfile = JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_PROFILE) || 'null');
      if (isValidAuthenticatedProfile(userProfile)) {
        localStorage.removeItem('mt_guest_mode');
        return false;
      }
    } catch (_) {}
    return localStorage.getItem('mt_guest_mode') === 'true' && localStorage.getItem(EXPLICIT_LOGOUT_KEY) !== 'true';
  }

  function checkAndEnforceAuthGate() {
    let userProfile = null;
    try {
      userProfile = JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_PROFILE) || 'null');
    } catch(e) {}

    if (localStorage.getItem(EXPLICIT_LOGOUT_KEY) !== 'true' && isValidAuthenticatedProfile(userProfile)) {
      localStorage.removeItem('mt_guest_mode');
      hideAuthGate();
      updateAuthProfileUI(userProfile);
      return true;
    }

    if (isGuestModeActive()) {
      const guestProfile = (userProfile && userProfile.name) ? userProfile : { name: 'अतिथि विद्यार्थी (Guest)', isGuest: true };
      hideAuthGate();
      updateAuthProfileUI(guestProfile);
      return true;
    }

    if (localStorage.getItem(EXPLICIT_LOGOUT_KEY) === 'true' || !isValidAuthenticatedProfile(userProfile)) {
      showAuthGateStep('google');
      return false;
    } else {
      hideAuthGate();
      updateAuthProfileUI(userProfile);
      return true;
    }
  }

  async function onVerifiedGoogleIdentityReceived(identity) {
    if (!identity || !identity.email || !String(identity.email).includes('@')) {
      setGateAuthError('⚠️ मान्य Google Gmail खाता प्राप्त नहीं हुआ। कृपया पुनः Sign in with Google पर टैप करें।');
      showToast('⚠️ मान्य Google खाता प्राप्त नहीं हुआ। कृपया पुनः प्रयास करें।');
      return;
    }

    setGateAuthError('');
    const cleanEmail = String(identity.email).trim().toLowerCase();
    const uid = identity.uid || ('g_' + btoa(cleanEmail).replace(/[^a-zA-Z0-9]/g, '').slice(0, 18));
    const provider = identity.provider || 'google';
    const photoURL = String(identity.photoURL || '').trim();

    // Preserve any existing phone or pending admin phone (verified only when email matches revantrambhati@gmail.com)
    let savedProf = null;
    try { savedProf = await MT_SessionStore.load(); } catch(e) {}
    const sameUserSaved = savedProf && String(savedProf.email || '').toLowerCase() === cleanEmail;
    let preservedPhone = sameUserSaved ? String(savedProf.phone || '').replace(/\D/g, '').slice(-10) : '';
    let pendingAdminRequested = false;
    try {
      const pendingPhone = String(sessionStorage.getItem(PENDING_ADMIN_PHONE_KEY) || '').replace(/\D/g, '').slice(-10);
      if (pendingPhone === ADMIN_VERIFIED_PHONE) {
        sessionStorage.removeItem(PENDING_ADMIN_PHONE_KEY);
        if (cleanEmail === ADMIN_VERIFIED_EMAIL) {
          preservedPhone = ADMIN_VERIFIED_PHONE;
          pendingAdminRequested = true;
          localStorage.removeItem('mt_admin_mode_manual_off');
        }
      }
    } catch (_) {}

    // Automatically use the Google account's displayName, falling back to a clean name from the email prefix if empty
    const resolvedName = resolveGoogleDisplayName(
      identity.displayName || (sameUserSaved ? savedProf.displayName : '') || '',
      cleanEmail
    );

    closeModal('modal-admin-login');

    // Automatically log directly into the user's account with their selected Gmail name & profile
    await completeVerifiedUserLogin(cleanEmail, resolvedName, preservedPhone, uid, provider, photoURL, pendingAdminRequested);
  }

  // Native Android Firebase Google Sign-In callbacks (invoked by MainActivity.java)
  let _nativeRestoreResolver = null;
  let _nativeLeaderboardResolver = null;
  let _nativeRegisteredStudentsResolver = null;
  let _nativeAllUsersResolver = null;
  let _nativeAdminRosterResolver = null;
  let _reopenAdminRosterAfterAuth = false;

  window.onNativeFirebaseAuthSuccess = function(userJsonStr) {
    try {
      const user = (typeof userJsonStr === 'string') ? JSON.parse(userJsonStr) : userJsonStr;
      if (!user || !user.email || !String(user.email).includes('@')) {
        setGateAuthError('⚠️ मान्य Google खाता प्राप्त नहीं हुआ। कृपया पुनः प्रयास करें।');
        return;
      }
      _nativeAuthFallbackReason = '';
      _cloudRestoreCompleted = false;
      currentFirebaseUser = user;
      onVerifiedGoogleIdentityReceived({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName || '',
        photoURL: user.photoURL || '',
        provider: 'native_firebase_google'
      });
    } catch (e) {
      setGateAuthError('⚠️ Google साइन-इन डेटा पढ़ने में त्रुटि। कृपया पुनः प्रयास करें।');
    }
  };

  window.onNativeFirebaseAuthFallback = function(reason, sha1) {
    _nativeAuthFallbackReason = String(reason || 'Firebase Google Sign-In fallback');
    try {
      sessionStorage.setItem('mt_native_fb_fallback_reason', _nativeAuthFallbackReason);
      if (sha1) sessionStorage.setItem('mt_native_apk_sha1', String(sha1));
    } catch (_) {}
    console.warn('⚠️ [Native Firebase Auth Fallback]', _nativeAuthFallbackReason, sha1 ? ('APK SHA-1: ' + sha1) : '');
    if (_nativeAuthFallbackReason.includes('status=10')) {
      showToast('⚠️ Firebase SHA-1 मिसमैच के कारण लोकल लॉगिन मोड खुला (क्लाउड सिंक बंद रहेगा)।');
    }
  };

  window.onNativeFirebaseAuthCancelled = function() {
    setGateAuthError('Google साइन-इन रद्द किया गया। ऐप उपयोग करने के लिए अपने Gmail खाते से लॉगिन करना अनिवार्य है।');
    showToast('Google साइन-इन रद्द किया गया। जारी रखने हेतु Google से लॉगिन करें।');
  };

  let _nativeSaveResolver = null;
  let _lastNativeSaveError = '';

  window.onNativeCloudSaveResult = function(success, msg) {
    if (success) {
      _lastNativeSaveError = '';
      if (_inFlightNativeCloudHash) {
        _lastCloudPayloadHash = _inFlightNativeCloudHash;
        _inFlightNativeCloudHash = '';
      }
      _sessionRemovedVaultIds.clear();
      _sessionRemovedBookmarkIds.clear();
      clearCloudSyncDirty();
    } else {
      _lastNativeSaveError = String(msg || 'Native cloud sync failed');
      _inFlightNativeCloudHash = '';
      _lastCloudPayloadHash = '';
      markCloudSyncDirty();
      scheduleCloudSyncRetry();
      if (msg) {
        console.warn('⚠️ [Native Firestore Sync] Notice:', msg);
      }
    }
    if (_nativeSaveResolver) {
      const fn = _nativeSaveResolver;
      _nativeSaveResolver = null;
      fn(Boolean(success), msg || '');
    }
  };

  window.onNativeCloudRestored = function(jsonStr) {
    let parsed = null;
    try {
      if (jsonStr && typeof jsonStr === 'string' && jsonStr.trim().startsWith('{')) {
        parsed = JSON.parse(jsonStr);
      }
    } catch (e) {}
    if (_nativeRestoreResolver) {
      const fn = _nativeRestoreResolver;
      _nativeRestoreResolver = null;
      fn(parsed);
    } else if (parsed) {
      applyCloudRecordToLocalState(parsed);
    }
  };

  window.onNativeLeaderboardLoaded = function(jsonStr) {
    let rows = [];
    try {
      if (jsonStr && typeof jsonStr === 'string' && jsonStr.trim().startsWith('[')) {
        rows = JSON.parse(jsonStr);
      }
    } catch (e) {}
    if (_nativeLeaderboardResolver) {
      const fn = _nativeLeaderboardResolver;
      _nativeLeaderboardResolver = null;
      fn(Array.isArray(rows) ? rows : []);
    }
  };

  window.onNativeRegisteredStudentsLoaded = function(jsonStr) {
    let rows = [];
    try {
      if (jsonStr && typeof jsonStr === 'string' && jsonStr.trim().startsWith('[')) {
        rows = JSON.parse(jsonStr);
      }
    } catch (e) {}
    if (_nativeRegisteredStudentsResolver) {
      const fn = _nativeRegisteredStudentsResolver;
      _nativeRegisteredStudentsResolver = null;
      fn(Array.isArray(rows) ? rows : []);
    }
  };

  window.onNativeAllUsersLoaded = function(jsonStr) {
    let rows = [];
    try {
      if (jsonStr && typeof jsonStr === 'string' && jsonStr.trim().startsWith('[')) {
        rows = JSON.parse(jsonStr);
      }
    } catch (e) {}
    if (_nativeAllUsersResolver) {
      const fn = _nativeAllUsersResolver;
      _nativeAllUsersResolver = null;
      fn(Array.isArray(rows) ? rows : []);
    }
  };

  window.onNativeAdminRosterLoaded = function(jsonStr) {
    let rows = [];
    try {
      if (jsonStr && typeof jsonStr === 'string' && jsonStr.trim().startsWith('[')) {
        rows = JSON.parse(jsonStr);
      }
    } catch (e) {}
    if (_nativeAdminRosterResolver) {
      const fn = _nativeAdminRosterResolver;
      _nativeAdminRosterResolver = null;
      fn(Array.isArray(rows) ? rows : []);
    }
  };

  // Native Android Google Account Picker callbacks (safe fallback invoked by MainActivity.java)
  window.onGoogleAccountSelected = function(selectedEmail, selectedName) {
    const email = String(selectedEmail || '').trim().toLowerCase();
    if (!email || !email.includes('@')) {
      setGateAuthError('⚠️ कोई मान्य Gmail खाता नहीं चुना गया। कृपया Google खाते से लॉगिन करें।');
      showToast('⚠️ कोई मान्य Gmail खाता नहीं चुना गया।');
      return;
    }
    const autoName = resolveGoogleDisplayName(selectedName || '', email);
    onVerifiedGoogleIdentityReceived({
      email,
      displayName: autoName,
      provider: 'android_google_picker'
    });
  };

  window.onGoogleAccountPickerCancelled = function() {
    setGateAuthError('Google खाता चयन रद्द किया गया। ऐप उपयोग करने के लिए अपने Gmail खाते से साइन इन करना अनिवार्य है।');
    showToast('Google खाता चयन रद्द किया गया। जारी रखने हेतु Google से साइन इन करें।');
  };

  window.onGoogleAccountPickerFailed = function() {
    setGateAuthError('⚠️ Google खाता लोड नहीं हो सका। कृपया अपने फोन में Google खाता जांचें और पुनः प्रयास करें।');
    showToast('⚠️ Google खाता लोड नहीं हो सका। कृपया अपने फोन में Google खाता जांचें।');
  };

  async function loginWithGoogle() {
    setGateAuthError('');
    const nativeBridge = getNativeAndroidBridge();

    // 1. Inside Android APK WebView: prefer Native Firebase Google Sign-In (auto-falls back to Account Picker if google-services.json isn't bundled)
    if (nativeBridge && typeof nativeBridge.signInWithGoogleNative === 'function') {
      try {
        showToast('🔐 Google खाते से साइन इन हो रहा है...');
        nativeBridge.signInWithGoogleNative();
      } catch (e) {
        setGateAuthError('⚠️ Google साइन-इन प्रारंभ नहीं हो सका। कृपया पुनः प्रयास करें।');
        showToast('⚠️ Google साइन-इन प्रारंभ नहीं हो सका। कृपया पुनः प्रयास करें।');
      }
      return;
    }

    if (nativeBridge && typeof nativeBridge.chooseGoogleAccount === 'function') {
      try {
        showToast('🔐 अपना Google Gmail खाता चुनें...');
        nativeBridge.chooseGoogleAccount();
      } catch (e) {
        setGateAuthError('⚠️ Google खाता चयनकर्ता खुल नहीं सका। कृपया पुनः प्रयास करें।');
        showToast('⚠️ Google खाता चयनकर्ता खुल नहीं सका। कृपया पुनः प्रयास करें।');
      }
      return;
    }

    // 2. Inside Web Browser: use Firebase Auth Google Sign-In Popup
    if (window.MTCloud && typeof window.MTCloud.signInWithGoogle === 'function') {
      const btnEl = document.getElementById('btn-gate-google-login');
      if (btnEl) btnEl.disabled = true;
      try {
        showToast('🔐 Google से साइन इन हो रहा है...');
        const res = await window.MTCloud.signInWithGoogle();
        if (res && res.user && res.user.email) {
          await onVerifiedGoogleIdentityReceived({
            uid: res.user.uid,
            email: res.user.email,
            displayName: res.user.displayName || '',
            photoURL: res.user.photoURL || '',
            provider: 'firebase_google'
          });
          return;
        }
        setGateAuthError('⚠️ Google लॉगिन पूरा नहीं हुआ। कृपया पुनः प्रयास करें।');
      } catch (err) {
        console.warn('Google sign-in error:', err);
        const errMsg = String((err && err.message) || '');
        if (errMsg.includes('popup-closed-by-user') || errMsg.includes('cancelled-popup-request')) {
          setGateAuthError('आपने Google साइन-इन विंडो बंद कर दी। ऐप में प्रवेश हेतु Google Gmail लॉगिन अनिवार्य है।');
        } else {
          setGateAuthError('⚠️ Google लॉगिन विफल रहा। कृपया इंटरनेट व पॉपअप अनुमति जांचकर पुनः प्रयास करें।');
        }
        showToast('⚠️ Google लॉगिन रद्द या विफल रहा। कृपया पुनः प्रयास करें।');
        return;
      } finally {
        if (btnEl) btnEl.disabled = false;
      }
      return;
    }

    setGateAuthError('⚠️ Google Sign-In उपलब्ध नहीं है। कृपया इंटरनेट कनेक्शन जांचें।');
    showToast('⚠️ Google Sign-In उपलब्ध नहीं है। कृपया इंटरनेट कनेक्शन जांचें।');
  }

  async function handleGateLoginSubmit() {
    if (!pendingVerifiedGoogleAuth || pendingVerifiedGoogleAuth.googleAuthVerified !== true || !pendingVerifiedGoogleAuth.email) {
      showToast('⚠️ पहले "Sign in with Google" बटन से अपना Google खाता सत्यापित करें!');
      showAuthGateStep('google');
      return;
    }

    const nameEl = document.getElementById('gate-input-name');
    const phoneEl = document.getElementById('gate-input-phone');
    const name = resolveGoogleDisplayName((nameEl ? nameEl.value : '').trim(), pendingVerifiedGoogleAuth.email);
    const phone = (phoneEl ? phoneEl.value : '').replace(/\D/g, '').trim();

    await completeVerifiedUserLogin(
      pendingVerifiedGoogleAuth.email,
      name,
      phone,
      pendingVerifiedGoogleAuth.uid,
      pendingVerifiedGoogleAuth.provider,
      pendingVerifiedGoogleAuth.photoURL || ''
    );
  }

  async function completeVerifiedUserLogin(cleanEmail, cleanName, cleanPhone, uid, provider, photoURL = '', openAdminRoster = false) {
    const emailLower = String(cleanEmail || '').trim().toLowerCase();
    const resolvedName = resolveGoogleDisplayName(cleanName, emailLower);
    const phoneDigits = String(cleanPhone || '').replace(/\D/g, '').slice(-10);
    const isAdmin = (emailLower === ADMIN_VERIFIED_EMAIL && phoneDigits === ADMIN_VERIFIED_PHONE);

    const userObj = {
      uid: uid || ('g_' + btoa(emailLower).replace(/[^a-zA-Z0-9]/g, '').slice(0, 18)),
      displayName: resolvedName,
      email: emailLower,
      phone: phoneDigits,
      photoURL: String(photoURL || '').trim(),
      role: isAdmin ? 'admin' : 'student',
      googleAuth: true,
      googleAuthVerified: true,
      authProvider: provider || 'google',
      loginAt: new Date().toISOString()
    };

    if (isAdmin) {
      localStorage.removeItem('mt_admin_mode_manual_off');
      localStorage.setItem('mt_admin_mode_active', 'true');
      AppState.isAdminMode = true;
    }

    await MT_SessionStore.save(userObj);
    pendingVerifiedGoogleAuth = null;

    const startupOverlay = document.getElementById('view-startup-sync-overlay');
    if (startupOverlay) {
      startupOverlay.style.display = 'none';
      startupOverlay.classList.remove('is-fading-out');
    }
    document.body.classList.remove('startup-sync-blocking');
    hideAuthLoadingOverlay();
    hideAuthGate();
    closeModal('modal-user-name-onboarding');
    closeModal('modal-admin-login');
    updateAuthProfileUI(userObj);

    const shouldOpenRoster = Boolean(openAdminRoster || _reopenAdminRosterAfterAuth);
    _reopenAdminRosterAfterAuth = false;
    if (isAdmin && shouldOpenRoster) {
      openAdminMembersDashboard(true);
    } else {
      navigateToMainHomeDashboard();
    }

    _cloudRestoreCompleted = false;
    setTimeout(() => { restoreThenSyncCloudData(true); }, 350);
    void runColdStartBlockingSync();

    if (isAdmin) {
      showToast('🛡️ सत्यापित मुख्य एडमिन मोड सक्रिय! सभी पंजीकृत सदस्यों की जानकारी लोड हो रही है...');
    } else {
      showToast('✨ स्वागत है, ' + resolvedName + '! Google खाते से लॉगिन सफल।');
    }
  }

  async function logoutGoogle() {
    try {
      const nativeBridge = getNativeAndroidBridge();
      if (nativeBridge && typeof nativeBridge.signOutFirebaseNative === 'function') {
        nativeBridge.signOutFirebaseNative();
      }
    } catch (e) {}
    if (window.MTCloud && typeof window.MTCloud.logout === 'function') {
      try { await window.MTCloud.logout(); } catch(e) {}
    }
    currentFirebaseUser = null;
    pendingVerifiedGoogleAuth = null;
    await MT_SessionStore.clear();
    AppState.isAdminMode = false;
    updateAuthProfileUI(null);
    const nameEl = document.getElementById('gate-input-name');
    const phoneEl = document.getElementById('gate-input-phone');
    if (nameEl) nameEl.value = '';
    if (phoneEl) phoneEl.value = '';
    setGateAuthError('');
    showToast('🚪 सफलतापूर्वक लॉगआउट किया गया।');
    showAuthGateStep('google');
  }

  function openNameOnboardingModal(prefillName = '') {
    const modal = document.getElementById('modal-user-name-onboarding');
    const input = document.getElementById('input-onboarding-name');
    if (input) input.value = prefillName;
    if (modal) openModal(modal);
  }

  async function handleOnboardingNameSubmit() {
    const input = document.getElementById('input-onboarding-name');
    const name = input ? input.value.trim() : '';
    if (!name) {
      showToast('कृपया अपना नाम दर्ज करें।');
      return;
    }
    const existingProf = (() => {
      try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_PROFILE) || '{}'); } catch(e) { return {}; }
    })();
    existingProf.displayName = name;
    localStorage.setItem(STORAGE_KEYS.USER_PROFILE, JSON.stringify(existingProf));
    updateAuthProfileUI(existingProf);
    await saveAllUserDataToFirestore();
    closeModal('modal-user-name-onboarding');
    showToast('✨ स्वागत है, ' + name + '! आपकी प्रोफाइल सुरक्षित की गई।');
  }

  let _lastCloudPayloadHash = '';
  let _inFlightNativeCloudHash = '';

  function scheduleCloudSync(delayMs = 6000) {
    if (firestoreSyncTimeout) clearTimeout(firestoreSyncTimeout);
    firestoreSyncTimeout = setTimeout(() => {
      firestoreSyncTimeout = null;
      saveAllUserDataToFirestore();
    }, delayMs);
  }

  function compactQuestionForCloud(q) {
    if (!q || typeof q !== 'object') return null;
    const noteText = (typeof getQuestionFullNote === 'function')
      ? getQuestionFullNote(q)
      : String(q.note || q.explanation || q.one_liner || q.extra_info || '').trim();
    const out = {
      id: String(q.id || ''),
      question: String(q.question || '').slice(0, 600),
      options: Array.isArray(q.options) ? q.options.slice(0, 4).map(o => String(o || '').slice(0, 260)) : [],
      correct_index: typeof q.correct_index === 'number' ? q.correct_index : Number(q.correctIndex || 0)
    };
    if (noteText) out.note = noteText.slice(0, 500);
    if (q.topic) out.topic = String(q.topic).slice(0, 120);
    if (q.bookmarkTag) out.bookmarkTag = String(q.bookmarkTag).slice(0, 32);
    return out;
  }

  function compactWrongVaultForCloud(vaultMap) {
    const out = {};
    if (!vaultMap || typeof vaultMap !== 'object') return out;
    // Send only the 50 most recent wrongVault items to stay well under Firestore's 1 MB limit (all stay locally)
    const keys = Object.keys(vaultMap).sort((a, b) => Number((vaultMap[b] && vaultMap[b].timestamp) || 0) - Number((vaultMap[a] && vaultMap[a].timestamp) || 0)).slice(0, 50);
    keys.forEach((k) => {
      const entry = vaultMap[k];
      if (!entry || typeof entry !== 'object') return;
      const qObj = entry.questionObj ? compactQuestionForCloud(entry.questionObj) : compactQuestionForCloud(entry);
      if (!qObj) return;
      out[k] = {
        questionObj: qObj,
        userWrongIdx: typeof entry.userWrongIdx === 'number' ? entry.userWrongIdx : 0,
        timestamp: Number(entry.timestamp || Date.now())
      };
    });
    return out;
  }

  function compactBookmarksForCloud(bmMap) {
    const out = {};
    if (!bmMap || typeof bmMap !== 'object') return out;
    Object.keys(bmMap).slice(-50).forEach((k) => {
      const qObj = compactQuestionForCloud(bmMap[k]);
      if (qObj) out[k] = qObj;
    });
    return out;
  }

  function buildCloudSyncPayload() {
    const prof = (() => {
      try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_PROFILE) || '{}'); } catch (e) { return {}; }
    })();
    const subjectPerf = (typeof getActualSubjectPerformance === 'function')
      ? getActualSubjectPerformance()
      : { active: [] };
    const streakObj = (() => {
      try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.STREAK) || '{}'); } catch(e) { return {}; }
    })();
    const practiceCount = Object.keys(AppState.practiceAnswers || {}).length;
    const rawStats = AppState.userStats || { attempted: 0, correct: 0, wrong: 0 };
    const attempted = Math.max(Number(rawStats.attempted || 0), practiceCount);
    const correct = Math.min(attempted, Math.max(0, Number(rawStats.correct || 0)));
    const wrong = Math.max(0, attempted - correct);
    return {
      displayName: prof.displayName || 'विद्यार्थी',
      phone: prof.phone || '',
      stats: { attempted, correct, wrong },
      subjectBreakdown: (subjectPerf.active || []).slice(0, 20).map(s => ({
        key: s.key,
        name: s.name,
        icon: s.icon,
        attempted: s.attempted,
        correct: s.correct,
        accuracy: s.attempted > 0 ? Math.round((s.correct / s.attempted) * 100) : 0
      })),
      practiceAnswers: AppState.practiceAnswers || {},
      masteryStats: AppState.masteryStats || {},
      rapidFireHistory: MT_ProgressStore.compactRapidFireHistory(
        mergeRapidFireHistoryArrays(AppState.rapidFireHistory || [], [])
      ),
      wrongVault: compactWrongVaultForCloud(AppState.wrongVault || {}),
      bookmarks: compactBookmarksForCloud(AppState.bookmarks || {}),
      removedVaultIds: Array.from(_sessionRemovedVaultIds),
      removedBookmarkIds: Array.from(_sessionRemovedBookmarkIds),
      streak: Number(streakObj.count || 0),
      theme: localStorage.getItem(STORAGE_KEYS.THEME) || 'light',
      isPublicLeaderboard: true
    };
  }

  async function saveAllUserDataToFirestore(force = false) {
    try {
      // Wait for any in-flight cloud restore before saving so fresh installs never race against restore
      if (_cloudRestorePromise) {
        try { await _cloudRestorePromise; } catch (_) {}
      }
      // Never push an empty fresh-install payload before initial cloud restore completes
      if (!_cloudRestoreCompleted && !hasAnyLocalStudyProgress()) {
        return;
      }

      // 1. Native Android Firebase Firestore SDK (inside Gradle APK)
      const nativeBridge = getNativeAndroidBridge();
      const nativeUser = getNativeFirebaseUserObj();
      if (nativeBridge && typeof nativeBridge.saveProgressNative === 'function' && nativeUser) {
        const payload = buildCloudSyncPayload();
        const payloadStr = JSON.stringify(payload);
        const payloadHash = MT_ProgressStore._fastHash(payloadStr);
        if (!force && !hasPendingCloudSyncDirty() && (payloadHash === _lastCloudPayloadHash || payloadHash === _inFlightNativeCloudHash)) {
          return true;
        }
        _inFlightNativeCloudHash = payloadHash;
        const nativeResult = await new Promise((resolve) => {
          const timer = setTimeout(() => {
            _nativeSaveResolver = null;
            window._lastCloudSyncError = 'Sync timeout (25s)';
            resolve({ ok: false, msg: 'Sync timeout (25s)' });
          }, 25000);
          _nativeSaveResolver = (ok, msg) => {
            clearTimeout(timer);
            if (!ok) window._lastCloudSyncError = msg || 'Native sync failed';
            resolve({ ok: Boolean(ok), msg: msg || '' });
          };
          nativeBridge.saveProgressNative(payloadStr);
        });
        if (nativeResult.ok) return true;
        // Fallback to Web SDK (window.MTCloud) below if native Firestore bridge timed out or failed
      }

      // 2. Web Firebase Firestore SDK (browser / PWA)
      if (!window.MTCloud || !window.MTCloud.getCurrentUser()) return;
      const payload = buildCloudSyncPayload();
      const payloadStr = JSON.stringify(payload);
      const payloadHash = MT_ProgressStore._fastHash(payloadStr);
      if (!force && !hasPendingCloudSyncDirty() && payloadHash === _lastCloudPayloadHash) {
        return;
      }
      await window.MTCloud.saveProgress(payload);
      _lastCloudPayloadHash = payloadHash;
      _sessionRemovedVaultIds.clear();
      _sessionRemovedBookmarkIds.clear();
      clearCloudSyncDirty();
    } catch (e) {
      _lastCloudPayloadHash = '';
      _inFlightNativeCloudHash = '';
      markCloudSyncDirty();
      scheduleCloudSyncRetry();
      console.warn('⚠️ [Firestore Cloud Sync] Notice:', e);
    }
  }

  async function restoreUserDataFromFirestore() {
    if (_cloudRestorePromise) {
      return _cloudRestorePromise;
    }
    _cloudRestorePromise = (async () => {
      try {
        // 1. Native Android Firebase Firestore SDK (inside Gradle APK)
        const nativeBridge = getNativeAndroidBridge();
        const nativeUser = getNativeFirebaseUserObj();
        if (nativeBridge && typeof nativeBridge.restoreProgressNative === 'function' && nativeUser) {
          const data = await new Promise((resolve) => {
            const timer = setTimeout(() => {
              _nativeRestoreResolver = null;
              resolve(null);
            }, 10000);
            _nativeRestoreResolver = (res) => {
              clearTimeout(timer);
              resolve(res);
            };
            nativeBridge.restoreProgressNative();
          });
          if (data) {
            applyCloudRecordToLocalState(data);
            return true;
          }
          return false;
        }

        // 2. Web Firebase Firestore SDK (browser / PWA)
        if (!window.MTCloud || !window.MTCloud.getCurrentUser()) return false;
        const data = await window.MTCloud.restoreProgress();
        if (data) {
          applyCloudRecordToLocalState(data);
          return true;
        }
        return false;
      } catch (e) {
        console.warn('⚠️ [Cloud Restore] Notice:', e);
        return false;
      } finally {
        _cloudRestoreCompleted = true;
        _cloudRestorePromise = null;
      }
    })();
    return _cloudRestorePromise;
  }

  async function restoreThenSyncCloudData(createIfMissing = false) {
    const restored = await restoreUserDataFromFirestore();
    // Always sync back on startup/login (createIfMissing) or when local progress exists
    // Safe because cloud save performs a non-destructive union merge & ensures /leaderboard + /registered_students exist
    if (createIfMissing || hasAnyLocalStudyProgress() || hasPendingCloudSyncDirty() || !restored) {
      await saveAllUserDataToFirestore(hasPendingCloudSyncDirty());
    }
  }

  const syncUserProfileToFirestore = saveAllUserDataToFirestore;

  // =========================================================================
  // RAPID FIRE PREFERENCES & ENGINE
  // =========================================================================
  function initRapidFirePreferences() {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.RAPID_FIRE_SUBJECTS);
      if (saved) {
        AppState.rapidFirePrefs = { ...DEFAULT_RAPID_FIRE_SUBJECTS, ...JSON.parse(saved) };
      }
    } catch(e) {
      AppState.rapidFirePrefs = { ...DEFAULT_RAPID_FIRE_SUBJECTS };
    }

    // Global Delegated Listeners on document for 100% instantaneous response
    if (!window._rfPrefsListenersBound) {
      window._rfPrefsListenersBound = true;

      // Listen to change events on checkboxes
      document.addEventListener('change', function (e) {
        const target = e.target;
        if (!target) return;
        if (target.id === 'rf-toggle-lsa-master') {
          setAllLsaSubjects(target.checked);
        } else if (target.id === 'rf-toggle-all') {
          setAllSubjects(target.checked);
        } else if (target.classList && target.classList.contains('rf-sub-toggle')) {
          onSingleSubjectToggled(target);
        }
      });

      // Listen to click only on row backgrounds outside the switch label to avoid double-triggers
      document.addEventListener('click', function (e) {
        const target = e.target;
        if (!target || target.closest('.ios-switch')) return;

        // 1. Click on LSA master row outside the switch
        const lsaRow = target.closest('#row-toggle-lsa-master');
        if (lsaRow) {
          e.preventDefault();
          const chk = document.getElementById('rf-toggle-lsa-master');
          if (chk) {
            chk.checked = !chk.checked;
            setAllLsaSubjects(chk.checked);
          }
          return;
        }

        // 2. Click on Select All master row outside the switch
        const allRow = target.closest('#row-toggle-all');
        if (allRow) {
          e.preventDefault();
          const chk = document.getElementById('rf-toggle-all');
          if (chk) {
            chk.checked = !chk.checked;
            setAllSubjects(chk.checked);
          }
          return;
        }

        // 3. Click on individual subject item row outside the switch
        const itemRow = target.closest('.rf-pref-item');
        if (itemRow) {
          const chk = itemRow.querySelector('input.rf-sub-toggle');
          if (chk) {
            chk.checked = !chk.checked;
            onSingleSubjectToggled(chk);
          }
        }
      });
    }

    // Initial visual sync
    syncRapidFirePreferencesUI();
  }

  function syncRapidFirePreferencesUI() {
    const allToggle = document.getElementById('rf-toggle-all');
    const lsaMasterToggle = document.getElementById('rf-toggle-lsa-master');

    // 1. Sync every subject checkbox from state
    document.querySelectorAll('.rf-sub-toggle').forEach(chk => {
      const sub = chk.getAttribute('data-subject');
      if (sub && AppState.rapidFirePrefs[sub] !== undefined) {
        chk.checked = !!AppState.rapidFirePrefs[sub];
      }
    });

    // 2. Sync LSA Master toggle state & sublist visual opacity
    const lsaToggles = Array.from(document.querySelectorAll('.rf-lsa-toggle'));
    if (lsaToggles.length > 0 && lsaMasterToggle) {
      const anyLsaChecked = lsaToggles.some(t => t.checked);
      lsaMasterToggle.checked = anyLsaChecked;
      AppState.rapidFirePrefs.lsa_master = anyLsaChecked;

      const sublistEl = document.getElementById('rf-lsa-sublist');
      if (sublistEl) {
        sublistEl.style.opacity = anyLsaChecked ? '1' : '0.45';
        sublistEl.style.transition = 'opacity 0.25s ease';
      }
    }

    // 3. Sync All Master toggle state
    const allSubs = Array.from(document.querySelectorAll('.rf-sub-toggle'));
    if (allSubs.length > 0 && allToggle) {
      allToggle.checked = allSubs.every(t => t.checked);
    }

    updateRfPrefsSummaryText();
  }

  function updateMasterTogglesUI() {
    syncRapidFirePreferencesUI();
  }

  const LSA_SUBJECT_KEYS = [
    'lsa_anatomy', 'lsa_physiology', 'lsa_management', 'lsa_breeding',
    'lsa_nutrition', 'lsa_pharmacology', 'lsa_extension', 'lsa_medicine',
    'lsa_surgery', 'lsa_gynaecology'
  ];

  function setAllLsaSubjects(isChecked) {
    isChecked = !!isChecked;
    AppState.rapidFirePrefs.lsa_master = isChecked;
    const lsaMasterToggle = document.getElementById('rf-toggle-lsa-master');
    if (lsaMasterToggle) lsaMasterToggle.checked = isChecked;

    // Immediately toggle all 10 LSA sub-subject checkboxes on screen and in state
    LSA_SUBJECT_KEYS.forEach(k => {
      AppState.rapidFirePrefs[k] = isChecked;
    });

    document.querySelectorAll('.rf-lsa-toggle').forEach(chk => {
      chk.checked = isChecked;
    });

    // Dim or restore visual opacity on sublist immediately
    const sublistEl = document.getElementById('rf-lsa-sublist');
    if (sublistEl) {
      sublistEl.style.opacity = isChecked ? '1' : '0.45';
      sublistEl.style.transition = 'opacity 0.25s ease';
    }

    // Update Select All master toggle
    const allToggle = document.getElementById('rf-toggle-all');
    const allSubs = Array.from(document.querySelectorAll('.rf-sub-toggle'));
    if (allSubs.length > 0 && allToggle) {
      allToggle.checked = allSubs.every(t => t.checked);
    }

    saveRapidFirePreferences();
    updateRfPrefsSummaryText();
  }

  function setAllSubjects(isChecked) {
    isChecked = !!isChecked;
    for (let k in DEFAULT_RAPID_FIRE_SUBJECTS) {
      AppState.rapidFirePrefs[k] = isChecked;
    }
    document.querySelectorAll('.rf-sub-toggle').forEach(chk => {
      chk.checked = isChecked;
    });
    const lsaMasterToggle = document.getElementById('rf-toggle-lsa-master');
    if (lsaMasterToggle) lsaMasterToggle.checked = isChecked;
    const allToggle = document.getElementById('rf-toggle-all');
    if (allToggle) allToggle.checked = isChecked;

    const sublistEl = document.getElementById('rf-lsa-sublist');
    if (sublistEl) {
      sublistEl.style.opacity = isChecked ? '1' : '0.45';
      sublistEl.style.transition = 'opacity 0.25s ease';
    }

    saveRapidFirePreferences();
    updateRfPrefsSummaryText();
  }

  function onSingleSubjectToggled(chk) {
    if (!chk) return;
    const key = chk.getAttribute('data-subject');
    if (key) {
      AppState.rapidFirePrefs[key] = chk.checked;
    }

    // If an LSA subject was toggled, update lsaMasterToggle & visual opacity
    if (chk.classList && chk.classList.contains('rf-lsa-toggle')) {
      const lsaMasterToggle = document.getElementById('rf-toggle-lsa-master');
      const lsaToggles = Array.from(document.querySelectorAll('.rf-lsa-toggle'));
      if (lsaMasterToggle && lsaToggles.length > 0) {
        const anyChecked = lsaToggles.some(t => t.checked);
        lsaMasterToggle.checked = anyChecked;
        AppState.rapidFirePrefs.lsa_master = anyChecked;

        const sublistEl = document.getElementById('rf-lsa-sublist');
        if (sublistEl) {
          sublistEl.style.opacity = anyChecked ? '1' : '0.45';
          sublistEl.style.transition = 'opacity 0.25s ease';
        }
      }
    }

    // Update Select All master toggle
    const allToggle = document.getElementById('rf-toggle-all');
    const allSubs = Array.from(document.querySelectorAll('.rf-sub-toggle'));
    if (allSubs.length > 0 && allToggle) {
      allToggle.checked = allSubs.every(t => t.checked);
    }

    saveRapidFirePreferences();
    updateRfPrefsSummaryText();
  }

  function updateRfPrefsSummaryText() {
    const el = document.getElementById('rf-prefs-summary-text');
    if (!el) return;
    const allSubs = Array.from(document.querySelectorAll('.rf-sub-toggle'));
    const checkedCount = allSubs.filter(t => t.checked).length;
    const totalCount = allSubs.length;

    if (checkedCount === totalCount) {
      el.textContent = '✨ सभी 18 विषय चयनित (पूर्ण मिश्रित टेस्ट)';
      el.style.color = 'var(--text-muted)';
    } else if (checkedCount === 0) {
      el.textContent = '⚠️ कोई विषय चयनित नहीं (कृपया कम से कम 1 विषय चुनें)';
      el.style.color = '#ef4444';
    } else {
      const activeNames = getActiveSelectedSubjectNames();
      el.textContent = `🎯 ${checkedCount} विषय चयनित (${activeNames.slice(0, 3).join(', ')}${activeNames.length > 3 ? '...' : ''})`;
      el.style.color = 'var(--text-muted)';
    }
  }

  function saveRapidFirePreferences() {
    try {
      localStorage.setItem(STORAGE_KEYS.RAPID_FIRE_SUBJECTS, JSON.stringify(AppState.rapidFirePrefs));
    } catch(e) {}
  }

  function getActiveSelectedSubjectNames() {
    const names = [];
    const p = AppState.rapidFirePrefs;
    if (p.national_ca) names.push('राष्ट्रीय CA');
    if (p.rajasthan_ca) names.push('राजस्थान CA');
    if (p.geography) names.push('भूगोल');
    if (p.history) names.push('इतिहास');
    if (p.art_culture) names.push('कला-संस्कृति');
    if (p.polity) names.push('पालिटी');
    if (p.science) names.push('दैनिक विज्ञान');
    if (p.computer) names.push('कंप्यूटर');
    if (p.lsa_master) names.push('पशुपालन (LSA)');
    return names;
  }

  // =========================================================================
  // RUNTIME QUESTION VALIDATION & REPAIR
  // =========================================================================
  const _mtRepairedQCache = new WeakMap();
  function validateAndRepairQuestion(q) {
    if (!q || typeof q !== 'object') return null;
    if (q.hold_for_review) return null;
    const cached = _mtRepairedQCache.get(q);
    if (cached) return cached;
    let repaired = q;
    if (window.DocParser && typeof window.DocParser.validateAndRepairQuestion === 'function') {
      repaired = window.DocParser.validateAndRepairQuestion(q);
      if (repaired && window.TaiyariParser && typeof window.TaiyariParser.validateAndSanitizeMCQ === 'function') {
        repaired = window.TaiyariParser.validateAndSanitizeMCQ(repaired, false);
      }
      if (repaired) _mtRepairedQCache.set(q, repaired);
      return repaired;
    }
    if (!q || typeof q !== 'object') return null;
    const qText = String(q.question || q.text || q.prompt || '').trim();
    if (!qText) return null;

    let opts = Array.isArray(q.options) ? q.options.map(o => String(o||'').replace(/[\s।\.\,;:–\-_\|\!\?]+$/, '').trim()).filter(Boolean) : [];
    let cIdx = typeof q.correct_index === 'number' ? q.correct_index : (typeof q.correctIndex === 'number' ? q.correctIndex : 0);
    if (cIdx < 0 || cIdx >= opts.length) cIdx = 0;
    
    // Pick the richest available note/explanation so detailed notes are never overwritten
    const rawNote = String(q.note || '').trim();
    const rawExpl = String(q.explanation || '').trim();
    const rawDetail = String(q.detailed_solution || q.details || '').trim();
    let note = rawExpl.length >= rawNote.length ? rawExpl : rawNote;
    if (rawDetail.length > note.length) note = rawDetail;
    const qLower = qText.toLowerCase();
    const ans = opts[cIdx] || '';

    if (qLower.includes("प्रविष्टि") || ans.includes("प्रविष्टि")) {
      const core = ans.includes("तीसरी") ? "तीसरी प्रविष्टि" : (ans.includes("दूसरी") ? "दूसरी प्रविष्टि" : "पहली प्रविष्टि");
      opts = [core, "पहली प्रविष्टि", "दूसरी प्रविष्टि", "तीसरी प्रविष्टि", "चौथी प्रविष्टि"].filter((v,i,a)=>a.indexOf(v)===i).slice(0, 4);
      cIdx = opts.indexOf(core);
    } else if ((qLower.includes("एजेंसी") || qLower.includes("ब्यूरो")) && (ans.includes("DEA") || ans.includes("FBI") || ans.includes("NCB"))) {
      const core = ans.includes("DEA") ? "DEA (ड्रग एनफोर्समेंट एडमिनिस्ट्रेशन)" : ans;
      opts = [core, "FBI (फेडरल ब्यूरो ऑफ इन्वेस्टिगेशन)", "इंटरपोल (Interpol)", "NCB (नारकोटिक्स कंट्रोल ब्यूरो)"].filter((v,i,a)=>a.indexOf(v)===i).slice(0, 4);
      cIdx = opts.indexOf(core);
    } else if ((qLower.includes("एशियाई खेल") || qLower.includes("पदक")) && opts.some(o => o.includes("इंदौर") || o.includes("नागपुर") || o.includes("बेंगलुरु"))) {
      opts = [ans, "पहला पदक (रजत): 10 मीटर एयर राइफल टीम", "स्वर्ण पदक: पुरुषों की कंपाउंड तीरंदाजी टीम", "कांस्य पदक: महिला 50 मीटर राइफल 3 पोजीशन"];
      cIdx = 0;
    }

    const targetCorrectText = String(opts[cIdx] || '').replace(/[\s।\.\,;:–\-_\|\!\?]+$/, '').trim();
    const uniqueOpts = [];
    opts.forEach(o => {
      const co = String(o || '').replace(/[\s।\.\,;:–\-_\|\!\?]+$/, '').trim();
      if (co && !uniqueOpts.includes(co)) uniqueOpts.push(co);
    });
    const generic = ["विकल्प A", "विकल्प B", "विकल्प C", "विकल्प D"];
    for (let g of generic) {
      if (uniqueOpts.length >= 4) break;
      if (!uniqueOpts.includes(g)) uniqueOpts.push(g);
    }
    const reIdx = uniqueOpts.indexOf(targetCorrectText);
    if (reIdx !== -1) {
      cIdx = reIdx;
    } else if (cIdx < 0 || cIdx >= uniqueOpts.length) {
      cIdx = 0;
    }

    return {
      ...q,
      question: qText,
      options: uniqueOpts.slice(0, 4),
      correct_index: cIdx,
      correctIndex: cIdx,
      note: note || `उत्तर: ${uniqueOpts[cIdx]}`,
      explanation: note || `उत्तर: ${uniqueOpts[cIdx]}`
    };
  }

  function sanitizeAllDatabaseQuestions(db) {
    if (!db) return;
    const cleanList = (arr) => {
      if (!Array.isArray(arr)) return [];
      const out = [];
      for (let i = 0; i < arr.length; i++) {
        const rep = validateAndRepairQuestion(arr[i]);
        if (rep) out.push(rep);
      }
      return out;
    };
    try {
      // Only sanitize dynamic Current Affairs at startup; static 15k+ GK/LSA/Science questions are pre-audited and validated lazily on render
      ['national_ca', 'rajasthan_ca'].forEach(cat => {
        if (db[cat] && db[cat].dates) {
          Object.values(db[cat].dates).forEach(d => {
            if (d && Array.isArray(d.questions)) {
              d.questions = cleanList(d.questions);
            }
          });
        }
      });
    } catch (e) {
      console.warn("DB sanitize notice:", e);
    }
  }

  function openSubPage(pageId, historyScreen) {
    const pageEl = document.getElementById(pageId);
    if (!pageEl) return;
    document.body.classList.remove('notes-reader-active');
    document.body.classList.toggle('special-info-reader-active', pageId === 'view-special-info-reader');
    closeAllModals();
    stopTimerBar();
    exitFocusStudyMode();
    document.querySelectorAll('.view-section').forEach(v => {
      v.classList.remove('active');
      v.style.display = '';
    });
    pageEl.classList.add('active');
    if (historyScreen) {
      try { history.pushState({ screen: historyScreen }, ''); } catch(e) {}
    }
    window.scrollTo(0, 0);
  }

  // =========================================================================
  // महत्वपूर्ण जानकारी (विशेष संग्रह) — GOOGLE DOC LIVE PARSER & CARD READER
  // =========================================================================
  const SPECIAL_INFO_DOC_ID = '1fcBB2mHXS1kKcCZ0Zz-_we5LCGXxMjJxbOK2yXzWKbI';
  const SPECIAL_INFO_CACHE_KEY = 'mt_special_info_cache_v6';
  const SPECIAL_INFO_TABS = {
    rajasthan: 't.0',
    national: 't.co4j37rqlroh',
  };
  let specialInfoState = {
    activeCat: 'rajasthan',
    data: { rajasthan: [], national: [], updatedAt: 0 },
    currentTopic: null,
  };

  function stripSpecialLeadingNumber(text) {
    let clean = String(text || '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    clean = clean.replace(/^#{1,6}\s*/, '').trim();
    const withoutNum = clean.replace(/^(?:\(\d{1,3}\)|\d{1,3}[.):\-–])\s+/, '').trim();
    return withoutNum || clean;
  }

  function formatInlineMarkdownText(text) {
    const clean = String(text || '').replace(/[\u200B-\u200D\uFEFF]/g, '');
    let escaped = escapeHtml(clean);
    escaped = escaped.replace(/\*\*([^*\n]+?)\*\*/g, '<strong class="si-bold">$1</strong>');
    escaped = escaped.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
    return escaped;
  }

  function extractGoogleDocStyleSets(doc) {
    const boldClasses = new Set();
    const italicClasses = new Set();
    const largeClasses = new Set();

    try {
      const styleEls = doc.querySelectorAll('style');
      styleEls.forEach((styleEl) => {
        const cssText = styleEl.textContent || '';
        const ruleRegex = /([^{}]+)\{([^{}]+)\}/g;
        let match;
        while ((match = ruleRegex.exec(cssText)) !== null) {
          const selectors = match[1];
          const decls = match[2];
          const isBold = /font-weight\s*:\s*(?:600|700|800|900|bold)/i.test(decls);
          const isItalic = /font-style\s*:\s*italic/i.test(decls);
          let isLarge = false;
          const ptMatch = decls.match(/font-size\s*:\s*([\d.]+)\s*pt/i);
          const pxMatch = decls.match(/font-size\s*:\s*([\d.]+)\s*px/i);
          if (ptMatch && parseFloat(ptMatch[1]) >= 13) isLarge = true;
          if (pxMatch && parseFloat(pxMatch[1]) >= 17) isLarge = true;

          if (!isBold && !isItalic && !isLarge) continue;
          const classMatches = selectors.match(/\.([a-zA-Z0-9_-]+)/g) || [];
          classMatches.forEach((rawCls) => {
            const cls = rawCls.slice(1);
            if (isBold) boldClasses.add(cls);
            if (isItalic) italicClasses.add(cls);
            if (isLarge) largeClasses.add(cls);
          });
        }
      });
    } catch (e) {}

    return { boldClasses, italicClasses, largeClasses };
  }

  function unwrapGoogleRedirectUrl(rawHref) {
    const href = String(rawHref || '').trim();
    if (!href) return '';
    try {
      const parsed = new URL(href);
      if (parsed.hostname.endsWith('google.com') && parsed.pathname === '/url') {
        const q = parsed.searchParams.get('q');
        if (q && /^https?:\/\//i.test(q)) return q;
      }
    } catch (e) {}
    return href;
  }

  function extractRichInlineHtml(node, styleSets, inheritBold = false, inheritItalic = false) {
    if (!node) return '';
    if (node.nodeType === 3) {
      const raw = String(node.nodeValue || '').replace(/[\u200B-\u200D\uFEFF]/g, '');
      if (!raw) return '';
      if (!raw.trim()) return ' ';
      let out = raw.includes('*') ? formatInlineMarkdownText(raw) : escapeHtml(raw);
      if (inheritItalic) out = `<em>${out}</em>`;
      if (inheritBold && !out.includes('<strong class="si-bold">')) {
        out = `<strong class="si-bold">${out}</strong>`;
      }
      return out;
    }

    if (node.nodeType !== 1) return '';
    const tag = node.tagName;
    if (tag === 'BR') return '<br>';
    if (tag === 'SCRIPT' || tag === 'STYLE') return '';

    const classList = (node.getAttribute('class') || '').split(/\s+/).filter(Boolean);
    const inlineStyle = node.getAttribute('style') || '';
    const isBold =
      inheritBold ||
      tag === 'B' ||
      tag === 'STRONG' ||
      classList.some((c) => styleSets.boldClasses.has(c)) ||
      /font-weight\s*:\s*(?:600|700|800|900|bold)/i.test(inlineStyle);
    const isItalic =
      inheritItalic ||
      tag === 'I' ||
      tag === 'EM' ||
      classList.some((c) => styleSets.italicClasses.has(c)) ||
      /font-style\s*:\s*italic/i.test(inlineStyle);

    let inner = '';
    for (let i = 0; i < node.childNodes.length; i++) {
      inner += extractRichInlineHtml(node.childNodes[i], styleSets, isBold, isItalic);
    }

    if (tag === 'A') {
      const href = unwrapGoogleRedirectUrl(node.getAttribute('href') || '');
      if (/^https?:\/\//i.test(href)) {
        return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="si-link">${inner}</a>`;
      }
    }
    return inner;
  }

  function normalizeRichHtml(html) {
    return String(html || '')
      .replace(/<\/strong>(\s*)<strong class="si-bold">/g, '$1')
      .replace(/<\/em>(\s*)<em>/g, '$1')
      .replace(/<strong class="si-bold">\s*<\/strong>/g, ' ')
      .replace(/<em>\s*<\/em>/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  function getListLevel(listEl, liEl) {
    const listCls = listEl ? (listEl.getAttribute('class') || '') : '';
    const liCls = liEl ? (liEl.getAttribute('class') || '') : '';
    const mLst = listCls.match(/lst-kix_[^-\s]+-(\d+)/);
    if (mLst) return parseInt(mLst[1], 10);
    const mLi = liCls.match(/li-bullet-(\d+)/);
    if (mLi) return parseInt(mLi[1], 10);
    return 0;
  }

  function isElementFullyBold(el, styleSets) {
    const text = (el.textContent || '').replace(/[\u200B-\u200D\uFEFF\s]+/g, '').trim();
    if (!text) return false;
    const spans = el.querySelectorAll('span, b, strong');
    if (!spans.length) {
      const cls = (el.getAttribute('class') || '').split(/\s+/);
      return cls.some((c) => styleSets.boldClasses.has(c));
    }
    let boldChars = 0;
    let totalChars = 0;
    spans.forEach((sp) => {
      const t = (sp.textContent || '').replace(/[\u200B-\u200D\uFEFF\s]+/g, '');
      if (!t) return;
      totalChars += t.length;
      const cls = (sp.getAttribute('class') || '').split(/\s+/);
      const st = sp.getAttribute('style') || '';
      if (
        sp.tagName === 'B' ||
        sp.tagName === 'STRONG' ||
        cls.some((c) => styleSets.boldClasses.has(c)) ||
        /font-weight\s*:\s*(?:600|700|800|900|bold)/i.test(st)
      ) {
        boldChars += t.length;
      }
    });
    return totalChars > 0 && boldChars / totalChars >= 0.85;
  }

  function isElementLargeHeading(el, styleSets) {
    const cls = (el.getAttribute('class') || '').split(/\s+/);
    if (cls.some((c) => styleSets.largeClasses.has(c))) return true;
    const spans = el.querySelectorAll('span');
    for (let i = 0; i < spans.length; i++) {
      const spCls = (spans[i].getAttribute('class') || '').split(/\s+/);
      if (spCls.some((c) => styleSets.largeClasses.has(c))) return true;
    }
    return false;
  }

  function splitSpecialBadgeRow(richHtml, plainText) {
    const cleanPlain = String(plainText || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    const patterns = [
      { type: 'trick', label: 'ट्रिक', icon: '💡', re: /^(?:💡\s*)?(?:ट्रिक्स?|Trick)\s*[:：\-–]\s*/i },
      { type: 'khoj', label: 'खोज', icon: '🔬', re: /^(?:🔬\s*)?(?:खोज|Discovery)\s*[:：\-–]\s*/i },
      { type: 'vivaran', label: 'विवरण', icon: '📋', re: /^(?:📋\s*)?(?:विशेष\s+विवरण|तकनीकी\s+विवरण|विवरण|Details?)\s*[:：\-–]\s*/i },
      { type: 'question', label: 'प्रश्न', icon: '❓', re: /^(?:❓\s*)?(?:प्रश्न|Q\.)\s*[:：\-–]\s*/i },
      { type: 'answer', label: 'उत्तर', icon: '✅', re: /^(?:✅\s*)?(?:उत्तर|Ans\.?)\s*[:：\-–]\s*/i },
    ];

    for (const p of patterns) {
      if (p.re.test(cleanPlain)) {
        const strippedHtml = richHtml
          .replace(/^(?:<strong class="si-bold">\s*)?(?:💡\s*|🔬\s*|📋\s*|❓\s*|✅\s*)?(?:ट्रिक्स?|Trick|खोज|Discovery|विशेष\s+विवरण|तकनीकी\s+विवरण|विवरण|Details?|प्रश्न|उत्तर|Q\.|Ans\.?)\s*(?:<\/strong>)?\s*[:：\-–]\s*(?:<\/strong>)?\s*/i, '')
          .trim();
        return {
          type: p.type,
          label: p.label,
          icon: p.icon,
          contentHtml: strippedHtml || formatInlineMarkdownText(cleanPlain.replace(p.re, '')),
        };
      }
    }
    return null;
  }

  function splitBoldLeadTitle(richHtml, plainText) {
    const cleanPlain = String(plainText || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    // Pattern 1: Leading <strong class="si-bold">Label:</strong> rest  OR  <strong class="si-bold">Label</strong>: rest
    const m = richHtml.match(/^<strong class="si-bold">([\s\S]+?)<\/strong>\s*([:：]?)\s*([\s\S]*)$/);
    if (m) {
      let head = m[1].replace(/<[^>]+>/g, '').trim();
      const midColon = m[2];
      let rest = (m[3] || '').trim();
      const hadTrailingColon = /[:：]\s*$/.test(head) || Boolean(midColon);
      head = head.replace(/[:：]\s*$/, '').trim();
      rest = rest.replace(/^[:：]\s*/, '').trim();

      // If the entire line was bold and contains an inner "Label: Value", split into card title + highlighted value
      if (!rest && head.includes(':')) {
        const innerColon = head.indexOf(':');
        if (innerColon > 1 && innerColon < head.length - 1 && innerColon <= 75) {
          const left = head.slice(0, innerColon).trim();
          const right = head.slice(innerColon + 1).trim();
          if (left && right && !/^https?$/i.test(left)) {
            return { title: left, bodyHtml: `<strong class="si-bold">${escapeHtml(right)}</strong>` };
          }
        }
      }

      if (head && (hadTrailingColon || !rest) && head.length <= 130) {
        return { title: head, bodyHtml: rest };
      }
    }
    // Pattern 2: Plain text "Short Label: Rest" where label <= 65 chars
    const colonIdx = cleanPlain.indexOf(':');
    if (colonIdx > 1 && colonIdx <= 65) {
      const head = cleanPlain.slice(0, colonIdx).trim();
      const restPlain = cleanPlain.slice(colonIdx + 1).trim();
      if (head && !/^https?$/i.test(head)) {
        const escapedHead = head.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const bodyHtml = richHtml
          .replace(new RegExp(`^(?:<strong[^>]*>)?\\s*${escapedHead}\\s*(?:<\\/strong>)?\\s*[:：]\\s*(?:<\\/strong>)?\\s*`), '')
          .trim();
        return { title: head, bodyHtml: bodyHtml || formatInlineMarkdownText(restPlain) };
      }
    }
    return null;
  }

  function renderSpecialChildRow(richHtml, plainText, level) {
    const badge = splitSpecialBadgeRow(richHtml, plainText);
    if (badge) {
      if (badge.type === 'trick') {
        return `
          <div class="si-trick-box">
            <div class="si-trick-badge">${badge.icon} ${badge.label}</div>
            <div class="si-trick-text">${badge.contentHtml}</div>
          </div>`;
      }
      return `
        <div class="si-meta-row si-meta-${badge.type}">
          <span class="si-meta-badge si-badge-${badge.type}">${badge.icon} ${badge.label}</span>
          <div class="si-meta-text">${badge.contentHtml}</div>
        </div>`;
    }

    const levelCls = level >= 2 ? 'si-level-2' : 'si-level-1';
    const icon = level >= 2 ? '◦' : '▸';
    return `
      <div class="si-bullet-item ${levelCls}">
        <span class="si-bullet-icon" aria-hidden="true">${icon}</span>
        <div class="si-bullet-text">${richHtml}</div>
      </div>`;
  }

  function renderSpecialTable(tableEl, styleSets) {
    const rows = Array.from(tableEl.querySelectorAll('tr'));
    if (!rows.length) return '';

    const parsedRows = rows
      .map((tr) =>
        Array.from(tr.querySelectorAll('th, td')).map((cell) => {
          const rich = normalizeRichHtml(extractRichInlineHtml(cell, styleSets));
          return {
            html: rich || '—',
            text: (cell.textContent || '').replace(/[\u200B-\u200D\uFEFF\s]+/g, ' ').trim(),
            isTh: cell.tagName === 'TH',
          };
        })
      )
      .filter((r) => r.some((c) => c.text.length > 0));

    if (!parsedRows.length) return '';

    const headerRow = parsedRows[0];
    const bodyRows = parsedRows.slice(1);

    const theadHtml = `<thead><tr>${headerRow
      .map((c) => `<th>${c.html.replace(/<\/?strong[^>]*>/g, '')}</th>`)
      .join('')}</tr></thead>`;
    const tbodyHtml = bodyRows.length
      ? `<tbody>${bodyRows
          .map(
            (r) =>
              `<tr>${r
                .map((c, colIdx) => `<td${colIdx === 0 ? ' class="si-td-lead"' : ''}>${c.html}</td>`)
                .join('')}</tr>`
          )
          .join('')}</tbody>`
      : '';

    return `
      <div class="si-table-card">
        <div class="si-table-scroll">
          <table class="si-table">${theadHtml}${tbodyHtml}</table>
        </div>
      </div>`;
  }

  function renderMarkdownPipeTable(lines) {
    const rows = lines
      .map((line) =>
        line
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim())
      )
      .filter((cells) => !cells.every((c) => /^:?-{2,}:?$/.test(c)));
    if (rows.length < 2) return '';
    const head = rows[0];
    const body = rows.slice(1);
    return `
      <div class="si-table-card">
        <div class="si-table-scroll">
          <table class="si-table">
            <thead><tr>${head.map((c) => `<th>${formatInlineMarkdownText(c)}</th>`).join('')}</tr></thead>
            <tbody>${body
              .map(
                (r) =>
                  `<tr>${r
                    .map((c, colIdx) => `<td${colIdx === 0 ? ' class="si-td-lead"' : ''}>${formatInlineMarkdownText(c)}</td>`)
                    .join('')}</tr>`
              )
              .join('')}</tbody>
          </table>
        </div>
      </div>`;
  }

  function buildSpecialTopicHtml(nodes, styleSets) {
    const blocks = [];
    let sectionItems = [];
    let activePoint = null;
    let activeSubcat = null;
    let pointColorIndex = 0;
    let pastelIndex = 0;

    const getCleanText = (el) =>
      (el?.textContent || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();

    const getNextNonEmptyIndex = (fromIdx) => {
      for (let j = fromIdx + 1; j < nodes.length; j++) {
        const candidate = nodes[j];
        if (!candidate || candidate.nodeType !== 1) continue;
        if (candidate.tagName === 'TABLE' || candidate.tagName === 'HR' || getCleanText(candidate)) {
          return j;
        }
      }
      return -1;
    };

    const renderSubcatRow = (rich, plain, level) => {
      const badge = splitSpecialBadgeRow(rich, plain);
      if (badge) {
        return renderSpecialChildRow(rich, plain, level);
      }
      const boldLead = splitBoldLeadTitle(rich, plain);
      if (boldLead && !boldLead.bodyHtml) {
        return `<div class="si-subcat-sublabel">${escapeHtml(boldLead.title)}</div>`;
      }
      const lvlCls = level >= 2 ? 'si-subcat-l2' : 'si-subcat-l1';
      const icon = level >= 2 ? '◦' : '▸';
      if (boldLead && boldLead.bodyHtml) {
        return `
          <div class="si-subcat-item ${lvlCls}">
            <span class="si-subcat-icon" aria-hidden="true">${icon}</span>
            <div class="si-subcat-text"><span class="si-subcat-key">${escapeHtml(boldLead.title)}:</span> ${boldLead.bodyHtml}</div>
          </div>`;
      }
      return `
        <div class="si-subcat-item ${lvlCls}">
          <span class="si-subcat-icon" aria-hidden="true">${icon}</span>
          <div class="si-subcat-text">${rich}</div>
        </div>`;
    };

    const pushLevel1Heading = (titleText, isMajor = false) => {
      const clean = String(titleText || '').replace(/[:：]\s*$/, '').trim();
      if (!clean || /^_{3,}$/.test(clean)) return;
      blocks.push(`
        <div class="si-heading-box si-l1-heading${isMajor ? ' si-hb-major' : ''}">
          <span class="si-heading-dot" aria-hidden="true"></span>
          <h3 class="si-heading-box-title">${escapeHtml(clean)}</h3>
        </div>`);
    };

    const pushLevel2Subheading = (titleText) => {
      const clean = String(titleText || '').replace(/[:：]\s*$/, '').trim();
      if (!clean || /^_{3,}$/.test(clean)) return;
      blocks.push(`
        <div class="si-l2-subheading">
          <span class="si-l2-title">${escapeHtml(clean)}</span>
        </div>`);
    };

    const flushSubcatCard = () => {
      if (!activeSubcat) return;
      const { title, itemsHtml } = activeSubcat;
      activeSubcat = null;
      if (!title && !itemsHtml.length) return;
      // If nothing nested under this title, render cleanly as Level 2 soft sub-heading
      if (title && !itemsHtml.length) {
        pushLevel2Subheading(title);
        return;
      }
      const variant = pastelIndex % 4;
      pastelIndex++;
      blocks.push(`
        <article class="si-subcat-card si-pastel-${variant}">
          ${title ? `<div class="si-subcat-header"><span class="si-subcat-title">${escapeHtml(title)}</span></div>` : ''}
          <div class="si-subcat-body">${itemsHtml.join('')}</div>
        </article>`);
    };

    const flushPoint = () => {
      if (!activePoint) return;
      const bodyParts = [];
      if (activePoint.leadHtml) {
        const leadBadge = splitSpecialBadgeRow(activePoint.leadHtml, activePoint.leadPlain || '');
        if (leadBadge) {
          bodyParts.push(renderSpecialChildRow(activePoint.leadHtml, activePoint.leadPlain || '', 1));
        } else {
          bodyParts.push(`<div class="si-point-body">${activePoint.leadHtml}</div>`);
        }
      }
      if (activePoint.childrenHtml.length) {
        bodyParts.push(`<div class="si-point-sublist">${activePoint.childrenHtml.join('')}</div>`);
      }

      if (!activePoint.title && !bodyParts.length) {
        activePoint = null;
        return;
      }

      // Title-only block with no body/children -> Level 2 soft sub-heading (never a dark blue bar)
      if (activePoint.title && !bodyParts.length) {
        const subTitle = activePoint.title;
        activePoint = null;
        flushSectionBox();
        pushLevel2Subheading(subTitle);
        return;
      }

      const ptVariant = pointColorIndex % 4;
      pointColorIndex++;
      sectionItems.push(`
        <div class="si-point si-pt-${ptVariant}">
          ${activePoint.title ? `<div class="si-point-label">${escapeHtml(activePoint.title)}</div>` : ''}
          ${bodyParts.join('')}
        </div>`);
      activePoint = null;
    };

    const flushSectionBox = () => {
      flushPoint();
      if (!sectionItems.length) return;
      blocks.push(`<section class="si-section-box">${sectionItems.join('')}</section>`);
      sectionItems = [];
      pointColorIndex = 0;
    };

    const flushAll = () => {
      flushSectionBox();
      flushSubcatCard();
    };

    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (!el || el.nodeType !== 1) continue;
      const tag = el.tagName;

      if (tag === 'HR') {
        flushAll();
        if (blocks.length && !blocks[blocks.length - 1].includes('si-divider')) {
          blocks.push('<div class="si-divider"></div>');
        }
        continue;
      }

      if (tag === 'TABLE') {
        flushAll();
        const tblHtml = renderSpecialTable(el, styleSets);
        if (tblHtml) blocks.push(tblHtml);
        continue;
      }

      // Level 1: Main Topic / Section Headings (H1-H3) vs Level 2 (H4-H6)
      if (/^H[1-6]$/.test(tag)) {
        const txt = getCleanText(el);
        if (!txt || /^_{3,}$/.test(txt)) continue;
        flushAll();
        if (tag === 'H1' || tag === 'H2' || tag === 'H3') {
          pushLevel1Heading(txt, tag === 'H1' || tag === 'H2');
        } else {
          pushLevel2Subheading(txt);
        }
        continue;
      }

      if (tag === 'UL' || tag === 'OL') {
        const listItems = Array.from(el.children).filter((ch) => ch.tagName === 'LI');
        const listLevel = getListLevel(el, listItems[0]);

        // If a Level 3 Pastel Sub-Category card was opened by a preceding <p> (e.g. "सघनता के आधार पर वन" or "1. अटल प्रगति पथ योजना")
        // and this is a flat level-0 list right below it, place its items inside that pastel card!
        if (activeSubcat && activeSubcat.fromParagraph && listLevel === 0) {
          for (const li of listItems) {
            const plain = getCleanText(li);
            if (!plain) continue;
            const rich = normalizeRichHtml(extractRichInlineHtml(li, styleSets));
            if (!rich) continue;
            activeSubcat.itemsHtml.push(renderSubcatRow(rich, plain, 1));
          }
          continue;
        }

        // Nested list (level >= 1) belongs to activeSubcat (or activePoint)
        if (listLevel >= 1) {
          for (const li of listItems) {
            const plain = getCleanText(li);
            if (!plain) continue;
            const rich = normalizeRichHtml(extractRichInlineHtml(li, styleSets));
            if (!rich) continue;
            if (activeSubcat) {
              activeSubcat.itemsHtml.push(renderSubcatRow(rich, plain, listLevel));
            } else {
              if (!activePoint) {
                activePoint = { title: '', leadHtml: '', leadPlain: '', childrenHtml: [] };
              }
              activePoint.childrenHtml.push(renderSpecialChildRow(rich, plain, listLevel));
            }
          }
          continue;
        }

        // Level 0 list items
        const nextIdx = getNextNonEmptyIndex(i);
        const nextEl = nextIdx >= 0 ? nodes[nextIdx] : null;
        const nextIsNestedList =
          nextEl &&
          (nextEl.tagName === 'UL' || nextEl.tagName === 'OL') &&
          getListLevel(nextEl, nextEl.children[0]) >= 1;

        for (let liIdx = 0; liIdx < listItems.length; liIdx++) {
          const li = listItems[liIdx];
          const plain = getCleanText(li);
          if (!plain) continue;
          const rich = normalizeRichHtml(extractRichInlineHtml(li, styleSets));
          if (!rich) continue;
          const isLastLi = liIdx === listItems.length - 1;

          const badge = splitSpecialBadgeRow(rich, plain);
          if (badge) {
            if (activeSubcat) {
              activeSubcat.itemsHtml.push(renderSpecialChildRow(rich, plain, 1));
            } else if (activePoint) {
              activePoint.childrenHtml.push(renderSpecialChildRow(rich, plain, 1));
            } else {
              sectionItems.push(renderSpecialChildRow(rich, plain, 1));
            }
            continue;
          }

          const boldLead = splitBoldLeadTitle(rich, plain);

          // Title-only level-0 item followed by nested list (e.g. "सर्वाधिक वन वाले जिले:", "उष्णकटिबंधीय कंटीले वन:", "जलोढ़ या कछारी मिट्टी:")
          // -> Level 3 Pastel Sub-Category Card!
          if (boldLead && !boldLead.bodyHtml && isLastLi && nextIsNestedList) {
            flushAll();
            activeSubcat = {
              title: boldLead.title,
              itemsHtml: [],
              fromParagraph: false,
            };
            continue;
          }

          // Title-only level-0 item NOT followed by a nested list -> Level 2 soft sub-heading
          if (boldLead && !boldLead.bodyHtml) {
            flushAll();
            pushLevel2Subheading(boldLead.title);
            continue;
          }

          // Regular level-0 fact inside the unified section box
          flushSubcatCard();
          if (boldLead) {
            flushPoint();
            const leadPlain = boldLead.bodyHtml.replace(/<[^>]+>/g, '').trim();
            activePoint = {
              title: boldLead.title,
              leadHtml: boldLead.bodyHtml,
              leadPlain,
              childrenHtml: [],
            };
          } else if (activePoint) {
            activePoint.childrenHtml.push(renderSpecialChildRow(rich, plain, 1));
          } else {
            const ptVariant = pointColorIndex % 4;
            pointColorIndex++;
            sectionItems.push(`
              <div class="si-point si-pt-${ptVariant}">
                <div class="si-point-body">${rich}</div>
              </div>`);
          }
        }
        continue;
      }

      // Paragraph or generic block
      const plain = getCleanText(el);
      if (!plain) continue;

      if (/^_{3,}$|^-{3,}$/.test(plain)) {
        flushAll();
        if (blocks.length && !blocks[blocks.length - 1].includes('si-divider')) {
          blocks.push('<div class="si-divider"></div>');
        }
        continue;
      }

      // Markdown pipe table grouped across consecutive <p> tags
      if (plain.startsWith('|') && plain.split('|').length >= 3) {
        const pipeLines = [plain];
        while (i + 1 < nodes.length) {
          const nextTxt = getCleanText(nodes[i + 1]);
          if (nextTxt.startsWith('|') && nextTxt.split('|').length >= 3) {
            pipeLines.push(nextTxt);
            i++;
          } else {
            break;
          }
        }
        if (pipeLines.length >= 2) {
          flushAll();
          const mdTbl = renderMarkdownPipeTable(pipeLines);
          if (mdTbl) {
            blocks.push(mdTbl);
            continue;
          }
        }
      }

      // Markdown heading inside paragraph
      if (/^#{1,4}\s+/.test(plain)) {
        flushAll();
        const hashCount = (plain.match(/^#+/) || [''])[0].length;
        const headingTxt = plain.replace(/^#{1,4}\s+/, '').trim();
        if (hashCount <= 2) {
          pushLevel1Heading(headingTxt, hashCount === 1);
        } else {
          pushLevel2Subheading(headingTxt);
        }
        continue;
      }

      const rich = normalizeRichHtml(extractRichInlineHtml(el, styleSets));
      if (!rich) continue;

      // Large heading styled as paragraph -> Level 2 soft sub-heading
      if (isElementLargeHeading(el, styleSets) && plain.length <= 140) {
        flushAll();
        pushLevel2Subheading(plain);
        continue;
      }

      // Badge row (ट्रिक:, खोज:, विवरण:, प्रश्न:, उत्तर:)
      const badge = splitSpecialBadgeRow(rich, plain);
      if (badge) {
        if (activeSubcat) {
          activeSubcat.itemsHtml.push(renderSpecialChildRow(rich, plain, 1));
        } else if (activePoint) {
          activePoint.childrenHtml.push(renderSpecialChildRow(rich, plain, 1));
        } else {
          sectionItems.push(renderSpecialChildRow(rich, plain, 1));
        }
        continue;
      }

      // Fully bold short paragraph -> either Label: Value point, Level 2 Sub-Heading, OR Level 3 Pastel Sub-Category Card
      const fullyBold = isElementFullyBold(el, styleSets);
      if (fullyBold && plain.length <= 135) {
        const colonIdx = plain.indexOf(':');
        if (
          colonIdx > 1 &&
          colonIdx < plain.length - 1 &&
          colonIdx <= 75 &&
          !/^https?$/i.test(plain.slice(0, colonIdx).trim())
        ) {
          flushSubcatCard();
          flushPoint();
          const leftTitle = plain.slice(0, colonIdx).trim();
          const rightVal = plain.slice(colonIdx + 1).trim();
          activePoint = {
            title: leftTitle,
            leadHtml: `<strong class="si-bold">${escapeHtml(rightVal)}</strong>`,
            leadPlain: rightVal,
            childrenHtml: [],
          };
          continue;
        }

        const cleanTitle = plain.replace(/[:：]\s*$/, '').trim();
        const nextIdx = getNextNonEmptyIndex(i);
        const nextEl = nextIdx >= 0 ? nodes[nextIdx] : null;
        const nextTag = nextEl ? nextEl.tagName : '';

        // Check if next element is a flat list of items (not a nested sub-category parent)
        let isFlatListFollowing = false;
        if (nextTag === 'UL' || nextTag === 'OL') {
          const nextListLevel = getListLevel(nextEl, nextEl.children[0]);
          const afterNextIdx = getNextNonEmptyIndex(nextIdx);
          const afterNextEl = afterNextIdx >= 0 ? nodes[afterNextIdx] : null;
          const afterIsNested =
            afterNextEl &&
            (afterNextEl.tagName === 'UL' || afterNextEl.tagName === 'OL') &&
            getListLevel(afterNextEl, afterNextEl.children[0]) >= 1;
          const firstLiPlain = getCleanText(nextEl.children[0]);
          const firstLiIsTitleOnly =
            nextEl.children.length === 1 && /[:：]\s*$/.test(firstLiPlain) && afterIsNested;
          if (nextListLevel === 0 && !firstLiIsTitleOnly) {
            isFlatListFollowing = true;
          }
        }

        flushAll();
        if (isFlatListFollowing) {
          // Level 3 Sub-Category Pastel Card (e.g. "सघनता (Canopy Density) के आधार पर वन", "1. अटल प्रगति पथ योजना")
          activeSubcat = {
            title: cleanTitle,
            itemsHtml: [],
            fromParagraph: true,
          };
        } else {
          // Level 2 Sub-Heading Soft Strip (e.g. "प्रशासनिक आधार पर वनों का वर्गीकरण", "वनावरण (Forest Cover) के आधार पर जिले")
          pushLevel2Subheading(cleanTitle);
        }
        continue;
      }

      // Bold lead title ("Label: description") -> stays inside the SAME unified section box
      const boldLead = splitBoldLeadTitle(rich, plain);
      if (boldLead) {
        flushSubcatCard();
        flushPoint();
        const leadPlain = boldLead.bodyHtml.replace(/<[^>]+>/g, '').trim();
        activePoint = {
          title: boldLead.title,
          leadHtml: boldLead.bodyHtml,
          leadPlain,
          childrenHtml: [],
        };
        continue;
      }

      // Regular paragraph
      if (activeSubcat) {
        activeSubcat.itemsHtml.push(renderSubcatRow(rich, plain, 1));
      } else if (activePoint) {
        if (activePoint.title && !activePoint.leadHtml && activePoint.childrenHtml.length === 0) {
          activePoint.leadHtml = rich;
          activePoint.leadPlain = plain;
        } else {
          activePoint.childrenHtml.push(renderSpecialChildRow(rich, plain, 1));
        }
      } else {
        const ptVariant = pointColorIndex % 4;
        pointColorIndex++;
        sectionItems.push(`
          <div class="si-point si-pt-${ptVariant}">
            <div class="si-point-body">${rich}</div>
          </div>`);
      }
    }

    flushAll();
    return blocks.join('');
  }

  function parseSpecialInfoTabHtml(rawHtml) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    const styleSets = extractGoogleDocStyleSets(doc);
    const topics = [];
    let currentTopic = null;

    const children = doc.body ? Array.from(doc.body.children) : [];
    const hasH1OrH2 = children.some((el) => {
      if (el.tagName !== 'H1' && el.tagName !== 'H2') return false;
      const t = (el.textContent || '').replace(/[\u200B-\u200D\uFEFF\s]+/g, '').trim();
      return t.length > 0;
    });

    const getCleanText = (el) =>
      (el?.textContent || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();

    let justSawHr = false;

    for (let i = 0; i < children.length; i++) {
      const el = children[i];
      if (el.tagName === 'HR') {
        justSawHr = true;
        if (currentTopic) currentTopic.nodes.push(el);
        continue;
      }

      const text = getCleanText(el);
      if (!text && el.tagName !== 'TABLE') continue;

      let isTopicHeading = hasH1OrH2
        ? (el.tagName === 'H1' || el.tagName === 'H2' || /^#{1,2}\s+/.test(text))
        : (el.tagName === 'H3' || /^#{1,3}\s+/.test(text));

      // Handle major topic title written as a bold <p> right after an <hr> followed by H3 subsections
      if (!isTopicHeading && justSawHr && el.tagName === 'P' && text.length > 2 && text.length <= 140) {
        let nextNonEmpty = null;
        for (let j = i + 1; j < children.length; j++) {
          if (children[j].tagName === 'TABLE' || getCleanText(children[j])) {
            nextNonEmpty = children[j];
            break;
          }
        }
        if (hasH1OrH2 && nextNonEmpty && nextNonEmpty.tagName === 'H3') {
          isTopicHeading = true;
        } else if (!hasH1OrH2 && nextNonEmpty && nextNonEmpty.tagName === 'H3') {
          // Section banner right before an H3 topic in H3-split tabs; don't append to previous topic
          justSawHr = false;
          continue;
        }
      }

      justSawHr = false;

      if (isTopicHeading) {
        const cleanTitle = stripSpecialLeadingNumber(text);
        if (cleanTitle && !/^_{3,}$/.test(cleanTitle)) {
          currentTopic = { title: cleanTitle, nodes: [] };
          topics.push(currentTopic);
        }
        continue;
      }

      if (currentTopic) {
        currentTopic.nodes.push(el);
      }
    }

    return topics
      .map((t) => ({
        title: t.title,
        html: buildSpecialTopicHtml(t.nodes, styleSets),
      }))
      .filter((t) => t.title && t.title.trim().length > 0);
  }

  function sanitizeSpecialTopicList(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Map();
    list.forEach((item) => {
      if (!item || !item.title) return;
      const cleanTitle = stripSpecialLeadingNumber(item.title);
      if (!cleanTitle || /^_{3,}$/.test(cleanTitle)) return;
      seen.set(cleanTitle, {
        title: cleanTitle,
        html: String(item.html || ''),
      });
    });
    return Array.from(seen.values());
  }

  function updateSpecialInfoHomeBadge() {
    const badgeEl = document.getElementById('badge-special-info-count');
    if (!badgeEl) return;
    const rajCount = (specialInfoState.data.rajasthan || []).length;
    const natCount = (specialInfoState.data.national || []).length;
    const total = rajCount + natCount;
    badgeEl.className = 'badge-count';
    badgeEl.textContent = total > 0 ? `${total} टॉपिक्स • 2 खंड` : 'विशेष संग्रह';
  }

  function openSpecialInfoHub(pushHistory = true) {
    renderSpecialInfoTopics();
    openSubPage('view-special-info-hub', pushHistory ? 'special_info_hub' : null);
    const total =
      (specialInfoState.data.rajasthan?.length || 0) + (specialInfoState.data.national?.length || 0);
    if (total === 0) {
      void fetchAndSyncSpecialInfo(false);
    }
  }

  function renderSpecialInfoTopics() {
    updateSpecialInfoHomeBadge();
    const listEl = document.getElementById('special-info-topics-list');
    const tabRaj = document.getElementById('special-tab-rajasthan');
    const tabNat = document.getElementById('special-tab-national');
    if (tabRaj) tabRaj.classList.toggle('active', specialInfoState.activeCat === 'rajasthan');
    if (tabNat) tabNat.classList.toggle('active', specialInfoState.activeCat === 'national');
    if (!listEl) return;

    const topics = specialInfoState.data[specialInfoState.activeCat] || [];
    if (!topics.length) {
      listEl.innerHTML =
        '<div style="text-align:center;padding:18px;color:var(--text-muted);font-size:13px;">इस श्रेणी में अभी कोई टॉपिक उपलब्ध नहीं है। ऊपर 🔄 रिफ्रेश दबाएं।</div>';
      return;
    }

    listEl.innerHTML = topics
      .map((t, idx) => {
        const cleanTitle = stripSpecialLeadingNumber(t.title);
        return `
      <div class="settings-menu-item" data-action="open-special-info-topic" data-cat="${specialInfoState.activeCat}" data-idx="${idx}" style="margin-bottom:0;border-radius:12px;">
        <div class="settings-item-left">
          <div class="settings-item-icon" style="background:var(--primary-light);color:var(--primary);font-weight:800;font-size:14px;">${idx + 1}</div>
          <div>
            <div class="settings-item-title" style="font-size:14px;">${escapeHtml(cleanTitle)}</div>
          </div>
        </div>
        <div class="settings-item-arrow">→</div>
      </div>`;
      })
      .join('');
  }

  function mergeSpecialInfoTopics(existingList, incomingList) {
    const cleanIncoming = sanitizeSpecialTopicList(incomingList);
    if (cleanIncoming.length > 0) return cleanIncoming;
    return sanitizeSpecialTopicList(existingList);
  }

  async function fetchSpecialDocTabHtml(tabId) {
    const ts = Date.now();
    const isHttpOrigin =
      typeof window !== 'undefined' &&
      (window.location.protocol === 'http:' || window.location.protocol === 'https:');
    const urls = [];
    if (isHttpOrigin) {
      urls.push(
        `/api/fetch-google-doc?docId=${encodeURIComponent(SPECIAL_INFO_DOC_ID)}&format=html&tab=${encodeURIComponent(tabId)}&_ts=${ts}`
      );
    }
    urls.push(
      `https://docs.google.com/document/d/${SPECIAL_INFO_DOC_ID}/export?format=html&tab=${encodeURIComponent(tabId)}&_ts=${ts}`
    );

    let lastErr = null;
    for (const url of urls) {
      try {
        const resp = await fetch(url, { cache: 'no-store' });
        if (!resp.ok) {
          lastErr = new Error(`HTTP ${resp.status}`);
          continue;
        }
        const html = await resp.text();
        if (html && html.length > 50) return html;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Unable to fetch Google Doc tab');
  }

  let _specialInfoSyncInFlight = null;

  async function fetchAndSyncSpecialInfo(isManual = false) {
    if (_specialInfoSyncInFlight && !isManual) return _specialInfoSyncInFlight;
    if (!isManual && specialInfoState.data.updatedAt && (Date.now() - specialInfoState.data.updatedAt) < CA_AUTO_SYNC_MIN_GAP_MS) {
      return;
    }
    const statusEl = document.getElementById('special-info-sync-status');
    const btnEl = document.getElementById('btn-refresh-special-info');
    if (isManual && btnEl) btnEl.textContent = '⏳ सिंक...';
    if (statusEl && (isManual || !(specialInfoState.data.rajasthan.length || specialInfoState.data.national.length))) {
      statusEl.textContent = 'Google Doc से सिंक हो रहा है...';
    }

    const runner = (async () => {
      try {
        const [rajRes, natRes] = await Promise.allSettled([
          fetchSpecialDocTabHtml(SPECIAL_INFO_TABS.rajasthan),
          fetchSpecialDocTabHtml(SPECIAL_INFO_TABS.national),
        ]);

        const rajasthanNew =
          rajRes.status === 'fulfilled' ? parseSpecialInfoTabHtml(rajRes.value) : [];
        const nationalNew =
          natRes.status === 'fulfilled' ? parseSpecialInfoTabHtml(natRes.value) : [];

        if (rajasthanNew.length === 0 && nationalNew.length === 0) {
          throw new Error('No topics parsed from Google Doc');
        }

        const rajasthan = mergeSpecialInfoTopics(specialInfoState.data.rajasthan, rajasthanNew);
        const national = mergeSpecialInfoTopics(specialInfoState.data.national, nationalNew);
        const parsed = { rajasthan, national, updatedAt: Date.now() };
        specialInfoState.data = parsed;
        try {
          localStorage.setItem(SPECIAL_INFO_CACHE_KEY, JSON.stringify(parsed));
        } catch (e) {}
        renderSpecialInfoTopics();
        if (statusEl) {
          const total = rajasthan.length + national.length;
          statusEl.textContent = `✓ लाइव सिंक (${total} टॉपिक्स)`;
        }
      } catch (err) {
        const existingTotal =
          (specialInfoState.data.rajasthan?.length || 0) + (specialInfoState.data.national?.length || 0);
        if (statusEl) {
          statusEl.textContent =
            existingTotal > 0 ? `ऑफ़लाइन कैश सक्रिय (${existingTotal} टॉपिक्स)` : 'सिंक विफल — 🔄 रिफ्रेश दबाएं';
        }
        if (existingTotal === 0) {
          renderSpecialInfoTopics();
        }
      } finally {
        if (isManual && btnEl) btnEl.textContent = '🔄 रिफ्रेश';
        _specialInfoSyncInFlight = null;
      }
    })();

    _specialInfoSyncInFlight = runner;
    return runner;
  }

  function initSpecialInfoSection() {
    try {
      let loaded = false;
      try {
        const cached = JSON.parse(localStorage.getItem(SPECIAL_INFO_CACHE_KEY) || 'null');
        if (cached && ((cached.rajasthan && cached.rajasthan.length) || (cached.national && cached.national.length))) {
          specialInfoState.data = {
            rajasthan: sanitizeSpecialTopicList(cached.rajasthan),
            national: sanitizeSpecialTopicList(cached.national),
            updatedAt: cached.updatedAt || 0,
          };
          loaded = specialInfoState.data.rajasthan.length > 0 || specialInfoState.data.national.length > 0;
        }
      } catch (e) {}

      if (!loaded && window.SPECIAL_INFO_SEED) {
        specialInfoState.data = {
          rajasthan: sanitizeSpecialTopicList(window.SPECIAL_INFO_SEED.rajasthan),
          national: sanitizeSpecialTopicList(window.SPECIAL_INFO_SEED.national),
          updatedAt: window.SPECIAL_INFO_SEED.updatedAt || 0,
        };
        loaded = specialInfoState.data.rajasthan.length > 0 || specialInfoState.data.national.length > 0;
      }

      if (loaded) {
        renderSpecialInfoTopics();
        const statusEl = document.getElementById('special-info-sync-status');
        const total =
          (specialInfoState.data.rajasthan?.length || 0) + (specialInfoState.data.national?.length || 0);
        if (statusEl && total > 0) {
          statusEl.textContent = `✓ तैयार (${total} टॉपिक्स) • सिंक जारी...`;
        }
      }
      void fetchAndSyncSpecialInfo(false);
    } catch (err) {
      console.warn('[SpecialInfo] Initialization warning:', err);
    }
  }

  // =========================================================================
  // करंट अफेयर रिवीजन (मासिक / 6 महीने / वार्षिक — बिना ऑप्शन रंगीन नोट्स)
  // =========================================================================
  const CA_REVISION_CACHE_KEY = 'mt_ca_revision_v1';
  const CA_REVISION_PAGE_SIZE = 100;
  const CA_REVISION_DEFAULT_URLS = {
    national: 'https://docs.google.com/document/d/1EEDq2GZn4d9UucwlEifT6KF37IN1bK3a4A_Ch8a5JOg?tab=t.1sz76tks7wlk',
    rajasthan: 'https://docs.google.com/document/d/1gEJesr7k_8B8wTkuvsmnm6Wo1m9CQZwpL-x50aBLrMY?tab=t.h5tbmvfh84wa',
    monthly: '',
    half_yearly: '',
    yearly: 'https://docs.google.com/document/d/1EEDq2GZn4d9UucwlEifT6KF37IN1bK3a4A_Ch8a5JOg?tab=t.1sz76tks7wlk',
  };
  const CA_REVISION_LABELS = {
    national: 'राष्ट्रीय एवं अंतरराष्ट्रीय रिवीजन 2026',
    rajasthan: 'राजस्थान करंट अफेयर रिवीजन 2026',
    monthly: 'मासिक रिवीजन',
    half_yearly: '6 महीने रिवीजन',
    yearly: 'करंट अफेयर रिवीजन 2026',
  };

  const caRevisionState = {
    activePeriod: 'national',
    searchQuery: '',
    renderLimit: CA_REVISION_PAGE_SIZE,
    linkPanelOpen: false,
    syncing: false,
    offlineLoaded: false,
    data: {
      national: { url: CA_REVISION_DEFAULT_URLS.national, items: [], updatedAt: 0 },
      rajasthan: { url: CA_REVISION_DEFAULT_URLS.rajasthan, items: [], updatedAt: 0 },
      monthly: { url: CA_REVISION_DEFAULT_URLS.monthly, items: [], updatedAt: 0 },
      half_yearly: { url: CA_REVISION_DEFAULT_URLS.half_yearly, items: [], updatedAt: 0 },
      yearly: { url: CA_REVISION_DEFAULT_URLS.yearly, items: [], updatedAt: 0 },
    },
  };

  function parseCaRevisionDocUrl(rawUrl) {
    const clean = String(rawUrl || '').trim();
    if (!clean) return null;
    const idMatch = clean.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
    if (!idMatch) return null;
    const docId = idMatch[1];
    let tabId = '';
    const tabMatch = clean.match(/[?&#]tab=([a-zA-Z0-9_.-]+)/);
    if (tabMatch) tabId = tabMatch[1];
    return {
      docId,
      tabId,
      exportUrl: `https://docs.google.com/document/d/${docId}/export?format=txt${tabId ? '&tab=' + encodeURIComponent(tabId) : ''}`,
    };
  }

  function parseCaRevisionDocText(rawText) {
    const text = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = text.split('\n');
    const items = [];
    let current = null;
    let lastField = '';

    const pushCurrent = () => {
      if (!current) return;
      const q = (current.question || '').replace(/\s+/g, ' ').trim();
      const a = (current.answer || '').replace(/\s+/g, ' ').trim();
      const t = (current.topic || '').replace(/\s+/g, ' ').trim();
      const v = (current.detail || '').replace(/\s+/g, ' ').trim();
      if (q || a) {
        items.push({
          num: current.num || items.length + 1,
          topic: t,
          question: q || t,
          answer: a,
          detail: v,
        });
      }
      current = null;
      lastField = '';
    };

    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i];
      const line = rawLine.trim();
      if (!line) continue;

      // Bullet-stripped view for matching प्रश्न / उत्तर / विवरण lines
      const stripped = line.replace(/^[\*\-•–—]\s*/, '').trim();

      const qMatch = stripped.match(/^(?:प्रश्न|सवाल|Q\.?|Question)\s*[:\-–]\s*(.+)$/i);
      if (qMatch) {
        if (!current || (current.question && current.answer)) {
          pushCurrent();
          current = { num: items.length + 1, topic: '', question: '', answer: '', detail: '' };
        }
        current.question = qMatch[1].trim();
        lastField = 'question';
        continue;
      }

      const aMatch = stripped.match(/^(?:उत्तर|जवाब|Ans\.?|Answer|A\.?)\s*[:\-–]\s*(.+)$/i);
      if (aMatch) {
        if (!current) {
          current = { num: items.length + 1, topic: '', question: '', answer: '', detail: '' };
        }
        current.answer = aMatch[1].trim();
        lastField = 'answer';
        continue;
      }

      const vMatch = stripped.match(/^(?:विवरण|व्याख्या|नोट|Detail|Note)\s*[:\-–]\s*(.+)$/i);
      if (vMatch) {
        if (!current) {
          current = { num: items.length + 1, topic: '', question: '', answer: '', detail: '' };
        }
        current.detail = current.detail ? `${current.detail} ${vMatch[1].trim()}` : vMatch[1].trim();
        lastField = 'detail';
        continue;
      }

      // Numbered header/item line: e.g. "1. मानव विकास सूचकांक में भारत की रैंक"
      const hMatch = line.match(/^(\d{1,5})\s*[\.\)]\s+(.+)$/);
      if (hMatch) {
        pushCurrent();
        const num = parseInt(hMatch[1], 10);
        const body = hMatch[2].trim();
        // Inline fallback: "1. Question? — Answer"
        const inlineSplit = body.match(/^(.+\?)\s*[—–\-:]\s*(.+)$/);
        if (inlineSplit) {
          current = {
            num,
            topic: '',
            question: inlineSplit[1].trim(),
            answer: inlineSplit[2].trim(),
            detail: '',
          };
          lastField = 'answer';
        } else {
          current = { num, topic: body, question: '', answer: '', detail: '' };
          lastField = 'topic';
        }
        continue;
      }

      // Continuation lines
      if (current && lastField) {
        current[lastField] = (current[lastField] ? current[lastField] + ' ' : '') + stripped;
      }
    }
    pushCurrent();
    return items;
  }

  async function fetchCaRevisionDocText(rawUrl) {
    const parsed = parseCaRevisionDocUrl(rawUrl);
    if (!parsed) throw new Error('अमान्य Google Doc लिंक।');
    const ts = Date.now();
    const fullExportUrl = `${parsed.exportUrl}&_ts=${ts}`;

    // 1. Inside Android APK: native HttpURLConnection (zero CORS, instant)
    if (typeof window !== 'undefined' && window.AndroidInterface && typeof window.AndroidInterface.fetchGoogleDocNative === 'function') {
      try {
        const text = await new Promise((resolve, reject) => {
          const cbId = 'rev_doc_cb_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
          const timeoutId = setTimeout(() => {
            if (window._nativeDocCallbacks && window._nativeDocCallbacks[cbId]) {
              delete window._nativeDocCallbacks[cbId];
            }
            reject(new Error('Native fetch timeout'));
          }, 35000);
          if (!window._nativeDocCallbacks) {
            window._nativeDocCallbacks = {};
            window.onNativeDocFetched = function(id, success, payload) {
              const cb = window._nativeDocCallbacks && window._nativeDocCallbacks[id];
              if (!cb) return;
              delete window._nativeDocCallbacks[id];
              if (success) {
                try {
                  if (payload === '__NATIVE_BUF__' && typeof window.AndroidInterface.consumeNativeDocResult === 'function') {
                    cb.resolve(window.AndroidInterface.consumeNativeDocResult(id) || '');
                    return;
                  }
                  const bin = window.atob(payload);
                  const bytes = new Uint8Array(bin.length);
                  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                  cb.resolve(new TextDecoder('utf-8').decode(bytes));
                } catch (_) {
                  cb.resolve('');
                }
              } else {
                cb.reject(new Error(payload || 'Native fetch failed'));
              }
            };
          }
          window._nativeDocCallbacks[cbId] = {
            resolve: (v) => { clearTimeout(timeoutId); resolve(v); },
            reject: (e) => { clearTimeout(timeoutId); reject(e); },
          };
          window.AndroidInterface.fetchGoogleDocNative(fullExportUrl, cbId);
        });
        if (text && text.trim().length > 20) return text;
      } catch (e) {
        console.warn('[CA Revision] Native fetch fallback:', e);
      }
    }

    const candidates = [];
    if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
      candidates.push(`/api/fetch-google-doc?docId=${encodeURIComponent(parsed.docId)}&format=txt${parsed.tabId ? '&tab=' + encodeURIComponent(parsed.tabId) : ''}&_ts=${ts}`);
    }
    candidates.push(fullExportUrl);
    candidates.push(`https://api.allorigins.win/raw?url=${encodeURIComponent(fullExportUrl)}`);
    candidates.push(`https://corsproxy.io/?${encodeURIComponent(fullExportUrl)}`);

    let lastErr = null;
    for (const url of candidates) {
      try {
        const resp = await fetch(url, { cache: 'no-store' });
        if (!resp.ok) {
          lastErr = new Error(`HTTP ${resp.status}`);
          continue;
        }
        const txt = await resp.text();
        if (txt && txt.trim().length > 20 && !/^<!doctype html/i.test(txt.trim())) {
          return txt;
        }
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Google Doc डेटा लोड नहीं हो सका।');
  }

  function saveCaRevisionCache() {
    try {
      localStorage.setItem(CA_REVISION_CACHE_KEY, JSON.stringify(caRevisionState.data));
    } catch (e) {
      console.warn('[CA Revision] Cache save skipped:', e);
    }
  }

  let _caRevOfflinePromise = null;
  function loadCaRevisionOfflineSeed(forceRender = false) {
    if (caRevisionState.offlineLoaded) return Promise.resolve();
    if (_caRevOfflinePromise) return _caRevOfflinePromise;
    _caRevOfflinePromise = fetch('./data/ca_revision_2026.json')
      .then((res) => (res.ok ? res.json() : null))
      .then((seed) => {
        if (!seed || typeof seed !== 'object') return;
        let changed = false;
        ['national', 'rajasthan'].forEach((p) => {
          const seedItems = Array.isArray(seed[p]) ? seed[p] : [];
          if (seedItems.length > 0 && (!caRevisionState.data[p].items || caRevisionState.data[p].items.length === 0)) {
            caRevisionState.data[p].items = seedItems;
            changed = true;
          }
        });
        caRevisionState.offlineLoaded = true;
        if (changed) {
          saveCaRevisionCache();
          updateCaRevisionBadge();
          if (forceRender || document.getElementById('view-ca-revision-hub')?.classList.contains('active')) {
            renderCaRevisionHub();
          }
        }
      })
      .catch(() => {})
      .finally(() => { _caRevOfflinePromise = null; });
    return _caRevOfflinePromise;
  }

  function updateCaRevisionBadge() {
    const natCount = caRevisionState.data.national?.items?.length || 0;
    const rajCount = caRevisionState.data.rajasthan?.items?.length || 0;
    const natEl = document.getElementById('ca-rev-count-national');
    const rajEl = document.getElementById('ca-rev-count-rajasthan');
    if (natEl && natCount > 0) natEl.textContent = `${natCount} प्रश्न-उत्तर`;
    if (rajEl && rajCount > 0) rajEl.textContent = `${rajCount} प्रश्न-उत्तर`;

    const badgeEl = document.getElementById('badge-ca-revision-count');
    if (!badgeEl) return;
    const total = natCount + rajCount;
    badgeEl.textContent = total > 0 ? `${total} नोट्स • 2 फोल्डर` : 'राष्ट्रीय + राजस्थान 2026';
  }

  function getFilteredCaRevisionItems() {
    const bucket = caRevisionState.data[caRevisionState.activePeriod] || { items: [] };
    const items = Array.isArray(bucket.items) ? bucket.items : [];
    const q = (caRevisionState.searchQuery || '').trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) => {
      return (
        String(it.num || '').includes(q) ||
        (it.topic || '').toLowerCase().includes(q) ||
        (it.question || '').toLowerCase().includes(q) ||
        (it.answer || '').toLowerCase().includes(q) ||
        (it.detail || '').toLowerCase().includes(q)
      );
    });
  }

  function renderCaRevisionHub() {
    const period = caRevisionState.activePeriod;
    ['national', 'rajasthan', 'monthly', 'half_yearly', 'yearly'].forEach((p) => {
      const btn = document.getElementById(`ca-rev-tab-${p}`);
      if (btn) btn.classList.toggle('active', p === period);
    });

    const bucket = caRevisionState.data[period] || { url: '', items: [], updatedAt: 0 };
    const statusEl = document.getElementById('ca-rev-sync-status');
    const filtered = getFilteredCaRevisionItems();
    if (statusEl && !caRevisionState.syncing) {
      const total = bucket.items?.length || 0;
      const label = CA_REVISION_LABELS[period] || 'करंट अफेयर रिवीजन 2026';
      if (total > 0) {
        statusEl.textContent = `✓ ${label} • ${total} प्रश्न-उत्तर तैयार`;
      } else {
        statusEl.textContent = 'लोड करने के लिए 🔄 सिंक दबाएं';
      }
    }

    const listEl = document.getElementById('ca-rev-cards-list');
    const loadMoreEl = document.getElementById('ca-rev-load-more');
    if (!listEl) return;

    if (filtered.length === 0) {
      listEl.innerHTML = caRevisionState.syncing
        ? `<div style="text-align:center;padding:26px;color:var(--text-muted);font-size:13px;">⏳ Google Doc से प्रश्न-उत्तर लोड हो रहे हैं...</div>`
        : `<div style="text-align:center;padding:24px;color:var(--text-muted);font-size:13px;">कोई प्रश्न उपलब्ध नहीं है। 🔄 सिंक दबाएं।</div>`;
      if (loadMoreEl) loadMoreEl.style.display = 'none';
      return;
    }

    const visible = filtered.slice(0, caRevisionState.renderLimit);
    listEl.innerHTML = visible.map((it, idx) => {
      const themeIdx = idx % 6;
      const numLabel = it.num || (idx + 1);
      return `<div class="ca-rev-card ca-rev-theme-${themeIdx}">
        <div class="ca-rev-q" style="margin-bottom:${(it.answer || it.detail) ? '6px' : '0'};">${numLabel}. ${escapeHtml(it.question)}</div>
        ${(it.answer || it.detail) ? `
          <div class="ca-rev-a-wrap">
            ${it.answer ? `<div class="ca-rev-a"><strong>उत्तर:</strong> ${escapeHtml(it.answer)}</div>` : ''}
            ${it.detail ? `<div class="ca-rev-v"><strong>विवरण:</strong> ${escapeHtml(it.detail)}</div>` : ''}
          </div>
        ` : ''}
      </div>`;
    }).join('');

    if (loadMoreEl) {
      const remaining = filtered.length - visible.length;
      if (remaining > 0) {
        loadMoreEl.style.display = 'flex';
        loadMoreEl.innerHTML = `
          <button type="button" class="btn btn-primary btn-sm" data-action="ca-rev-load-more" style="border-radius:10px;font-weight:700;">
            और देखें (+${Math.min(CA_REVISION_PAGE_SIZE, remaining)} / बाकी ${remaining})
          </button>
          <button type="button" class="btn btn-secondary btn-sm" data-action="ca-rev-show-all" style="border-radius:10px;font-weight:700;">
            सभी दिखाएं (${filtered.length})
          </button>
        `;
      } else {
        loadMoreEl.style.display = 'none';
      }
    }
    updateCaRevisionBadge();
  }

  async function syncCaRevisionPeriod(period, isManual = false) {
    const p = period || caRevisionState.activePeriod;
    const bucket = caRevisionState.data[p];
    if (!bucket || !bucket.url) {
      if (isManual) showToast('पहले 🔗 लिंक बटन से Google Doc URL सेव करें।');
      return;
    }
    const statusEl = document.getElementById('ca-rev-sync-status');
    const btnEl = document.getElementById('btn-sync-ca-revision');
    caRevisionState.syncing = true;
    if (btnEl) btnEl.textContent = '⏳...';
    if (statusEl) statusEl.textContent = 'Google Doc से सिंक हो रहा है...';
    if (isManual && (!bucket.items || bucket.items.length === 0)) {
      renderCaRevisionHub();
    }

    try {
      const rawText = await fetchCaRevisionDocText(bucket.url);
      const parsedItems = parseCaRevisionDocText(rawText);
      if (!parsedItems.length) {
        throw new Error('Google Doc में कोई प्रश्न-उत्तर नहीं मिला। कृपया शेयरिंग सेटिंग "Anyone with the link" रखें।');
      }
      bucket.items = parsedItems;
      bucket.updatedAt = Date.now();
      saveCaRevisionCache();
      caRevisionState.renderLimit = CA_REVISION_PAGE_SIZE;
      if (isManual) showToast(`✅ ${parsedItems.length} रिवीजन नोट्स सिंक हो गए!`);
    } catch (err) {
      console.warn('[CA Revision Sync Error]', err);
      if (isManual) showToast(`सिंक त्रुटि: ${err?.message || 'इंटरनेट जांचें'}`);
      if (statusEl) {
        statusEl.textContent = bucket.items?.length
          ? `ऑफ़लाइन कैश (${bucket.items.length} नोट्स)`
          : 'सिंक विफल — लिंक व इंटरनेट जांचें';
      }
    } finally {
      caRevisionState.syncing = false;
      if (btnEl) btnEl.textContent = '🔄 सिंक';
      renderCaRevisionHub();
    }
  }

  function openCaRevisionHub(pushHistory = true) {
    openSubPage('view-ca-revision-hub', pushHistory ? 'ca_revision_hub' : null);
    renderCaRevisionHub();
    void loadCaRevisionOfflineSeed(true).then(() => {
      const bucket = caRevisionState.data[caRevisionState.activePeriod];
      if (bucket && bucket.url && (!bucket.items || bucket.items.length === 0)) {
        void syncCaRevisionPeriod(caRevisionState.activePeriod, false);
      }
    });
  }

  function downloadCaRevisionPdf() {
    const items = getFilteredCaRevisionItems();
    if (!items.length) {
      showToast('PDF डाउनलोड के लिए कोई रिवीजन नोट्स उपलब्ध नहीं हैं।');
      return;
    }
    const periodLabel = CA_REVISION_LABELS[caRevisionState.activePeriod] || 'करंट अफेयर रिवीजन 2026';
    const pseudoQuestions = items.map((it) => ({
      question: it.question,
      note: it.detail ? `${it.answer}\nविवरण: ${it.detail}` : (it.answer || ''),
      options: it.answer ? [it.answer] : [''],
      correct: 0,
    }));
    generateCaNotesPdfDownload(
      {
        display_date: `${periodLabel} (${items.length} प्रश्न)`,
        date: `revision_${caRevisionState.activePeriod}`,
        questions: pseudoQuestions,
      },
      'वन-लाइनर नोट्स'
    );
  }

  function initCaRevisionSection() {
    try {
      const cached = JSON.parse(localStorage.getItem(CA_REVISION_CACHE_KEY) || 'null');
      if (cached && typeof cached === 'object') {
        ['national', 'rajasthan', 'monthly', 'half_yearly', 'yearly'].forEach((p) => {
          if (cached[p] && typeof cached[p] === 'object') {
            caRevisionState.data[p] = {
              url: typeof cached[p].url === 'string' && cached[p].url.trim()
                ? cached[p].url.trim()
                : CA_REVISION_DEFAULT_URLS[p],
              items: Array.isArray(cached[p].items) ? cached[p].items : [],
              updatedAt: cached[p].updatedAt || 0,
            };
          }
        });
        // Migrate legacy yearly cache into national folder if national is still empty
        if ((!caRevisionState.data.national.items || caRevisionState.data.national.items.length === 0) &&
            Array.isArray(caRevisionState.data.yearly.items) && caRevisionState.data.yearly.items.length > 0) {
          caRevisionState.data.national.items = caRevisionState.data.yearly.items;
          caRevisionState.data.national.updatedAt = caRevisionState.data.yearly.updatedAt || 0;
        }
      }
      const searchEl = document.getElementById('ca-rev-search-input');
      if (searchEl && !searchEl.dataset.caRevBound) {
        searchEl.dataset.caRevBound = '1';
        searchEl.addEventListener('input', () => {
          caRevisionState.searchQuery = searchEl.value || '';
          caRevisionState.renderLimit = CA_REVISION_PAGE_SIZE;
          renderCaRevisionHub();
        });
      }
      updateCaRevisionBadge();
      void loadCaRevisionOfflineSeed(false);
    } catch (err) {
      console.warn('[CA Revision] Init warning:', err);
    }
  }

  // =========================================================================
  // STUDENT RESULT & PERFORMANCE DASHBOARD (FULL-SCREEN PAGE) & TEST HISTORY REVIEW
  // =========================================================================
  function recomputeUserStatsFromState() {
    const breakdown = getActualSubjectPerformance();
    let practiceAttempted = 0;
    let practiceCorrect = 0;
    breakdown.active.forEach(s => {
      practiceAttempted += s.attempted;
      practiceCorrect += s.correct;
    });

    const rfHistory = mergeRapidFireHistoryArrays(AppState.rapidFireHistory || [], []);
    AppState.rapidFireHistory = rfHistory;
    let rfAttempted = 0;
    let rfCorrect = 0;
    rfHistory.forEach(rf => {
      rfAttempted += ((rf.correct || 0) + (rf.wrong || 0));
      rfCorrect += (rf.correct || 0);
    });

    const totalAttempted = Math.max(
      practiceAttempted + rfAttempted,
      (AppState.userStats && AppState.userStats.attempted) || 0,
      Object.keys(AppState.practiceAnswers || {}).length
    );
    const totalCorrect = Math.min(
      totalAttempted,
      Math.max(practiceCorrect + rfCorrect, (AppState.userStats && AppState.userStats.correct) || 0)
    );
    const totalWrong = Math.max(0, totalAttempted - totalCorrect);
    const accuracy = totalAttempted > 0 ? Math.round((totalCorrect / totalAttempted) * 100) : 0;

    AppState.userStats = { attempted: totalAttempted, correct: totalCorrect, wrong: totalWrong };
    try {
      localStorage.setItem(STORAGE_KEYS.USER_STATS, JSON.stringify(AppState.userStats));
    } catch(e) {}
    return { totalAttempted, totalCorrect, totalWrong, accuracy };
  }

  function refreshStudentDashboardMetrics() {
    // 1. User Header (with real Google profile photo fallback to crisp initials)
    const prof = (() => {
      try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_PROFILE) || '{}'); } catch (e) { return {}; }
    })();
    const dName = prof.displayName || currentFirebaseUser?.displayName || 'विद्यार्थी';
    const dEmail = prof.email || currentFirebaseUser?.email || 'अतिथि (Guest)';
    const dPhoto = String(prof.photoURL || currentFirebaseUser?.photoURL || '').trim();
    const avatarText = dName.slice(0, 2).toUpperCase();

    const nameEl = document.getElementById('dash-display-name');
    const emailEl = document.getElementById('dash-display-email');
    const avEl = document.getElementById('dash-avatar-initials');
    if (nameEl) nameEl.textContent = dName;
    if (emailEl) emailEl.textContent = dEmail;
    if (avEl) {
      if (dPhoto && /^https?:\/\//i.test(dPhoto)) {
        avEl.innerHTML = `<img src="${escapeHtml(dPhoto)}" alt="${escapeHtml(dName)}" referrerpolicy="no-referrer" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" onerror="this.parentElement.textContent='${escapeHtml(avatarText)}'">`;
      } else {
        avEl.textContent = avatarText;
      }
    }

    // 2. Compute metrics dynamically from actual questions answered + merged tests
    const { totalAttempted, totalCorrect, totalWrong, accuracy } = recomputeUserStatsFromState();

    const elAtt = document.getElementById('dash-stat-attempted');
    const elCorr = document.getElementById('dash-stat-correct');
    const elWrong = document.getElementById('dash-stat-wrong');
    const elAcc = document.getElementById('dash-stat-accuracy');
    const badgeEl = document.getElementById('dash-study-level-badge');
    const ringFillEl = document.getElementById('dash-accuracy-ring-fill');
    const splitCorrEl = document.getElementById('dash-split-correct-bar');
    const splitWrongEl = document.getElementById('dash-split-wrong-bar');

    if (elAtt) elAtt.textContent = totalAttempted;
    if (elCorr) elCorr.textContent = totalCorrect;
    if (elWrong) elWrong.textContent = totalWrong;
    if (elAcc) elAcc.textContent = `${accuracy}%`;

    // Drive SVG Accuracy Ring & Proportional Split Bar
    const ringCircumference = 201.06;
    const ringColor = accuracy >= 75 ? '#10b981' : (accuracy >= 50 ? '#2563eb' : (accuracy >= 30 ? '#d97706' : '#ef4444'));
    if (ringFillEl) {
      const offset = ringCircumference - (ringCircumference * Math.min(100, Math.max(0, accuracy)) / 100);
      ringFillEl.style.strokeDashoffset = offset.toFixed(2);
      ringFillEl.style.stroke = totalAttempted > 0 ? ringColor : 'var(--dash-track-bg, #cbd5e1)';
    }
    if (splitCorrEl && splitWrongEl) {
      const corrPct = totalAttempted > 0 ? (totalCorrect / totalAttempted) * 100 : 0;
      const wrongPct = totalAttempted > 0 ? (totalWrong / totalAttempted) * 100 : 0;
      splitCorrEl.style.width = `${corrPct.toFixed(1)}%`;
      splitWrongEl.style.width = `${wrongPct.toFixed(1)}%`;
    }

    if (badgeEl) {
      if (accuracy >= 80 && totalAttempted >= 20) {
        badgeEl.textContent = 'उत्कृष्ट स्तर · Top Tier';
        badgeEl.style.color = '#059669';
      } else if (accuracy >= 50 && totalAttempted >= 10) {
        badgeEl.textContent = 'मध्यम स्तर · Consistent';
        badgeEl.style.color = 'var(--primary)';
      } else {
        badgeEl.textContent = 'प्रारंभिक स्तर · Beginner';
        badgeEl.style.color = 'var(--text-muted)';
      }
    }

    renderRapidFireHistoryUI();
    renderSubjectAccuracyUI();
    syncDashboardAdminTabsVisibility();
  }

  const updateDashboardStats = refreshStudentDashboardMetrics;

  function openStudentDashboard(pushHistory = true) {
    const pageEl = document.getElementById('view-student-dashboard');
    if (!pageEl) return;

    closeAllModals();
    stopTimerBar();
    exitFocusStudyMode();

    document.querySelectorAll('.view-section').forEach(v => {
      v.classList.remove('active');
      v.style.display = '';
    });
    pageEl.classList.add('active');
    if (pushHistory) {
      try { history.pushState({ screen: 'student_dashboard' }, ''); } catch(e) {}
    }
    window.scrollTo(0, 0);

    refreshStudentDashboardMetrics();

    // Ensure lazy topic stats & latest server cloud data refresh cleanly whenever dashboard opens
    MT_TopicStore.syncPreviouslySolvedTopics(false)
      .then((changed) => {
        if (changed > 0 && document.getElementById('view-student-dashboard')?.classList.contains('active')) {
          refreshStudentDashboardMetrics();
        }
      })
      .catch(() => {});
    void triggerForegroundCloudRefresh(true);

    document.querySelectorAll('.dash-tab-btn').forEach(btn => {
      btn.onclick = () => {
        const tab = btn.getAttribute('data-dash-tab');
        if (tab !== 'my-stats' && !AppState.isAdminMode) {
          syncDashboardAdminTabsVisibility();
          return;
        }
        document.querySelectorAll('.dash-tab-btn').forEach(b => {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');
        const myStatsView = document.getElementById('dash-view-my-stats');
        const membersView = document.getElementById('dash-view-members');
        if (tab === 'my-stats') {
          if (myStatsView) myStatsView.style.display = 'block';
          if (membersView) membersView.style.display = 'none';
        } else {
          if (myStatsView) myStatsView.style.display = 'none';
          if (membersView) membersView.style.display = 'block';
          loadMembersOverview();
        }
      };
    });
  }

  function syncDashboardAdminTabsVisibility() {
    const switchBar = document.getElementById('dash-tab-switch-bar');
    const membersTabBtn = document.getElementById('dash-tab-btn-members')
      || document.querySelector('.dash-tab-btn[data-dash-tab="members-overview"]');
    const myStatsTabBtn = document.querySelector('.dash-tab-btn[data-dash-tab="my-stats"]');
    const myStatsView = document.getElementById('dash-view-my-stats');
    const membersView = document.getElementById('dash-view-members');
    const isAdmin = Boolean(AppState.isAdminMode);

    if (switchBar) switchBar.style.display = isAdmin ? '' : 'none';
    if (membersTabBtn) membersTabBtn.style.display = isAdmin ? '' : 'none';

    if (!isAdmin) {
      if (myStatsTabBtn) {
        myStatsTabBtn.classList.add('active');
        myStatsTabBtn.setAttribute('aria-selected', 'true');
      }
      if (membersTabBtn) {
        membersTabBtn.classList.remove('active');
        membersTabBtn.setAttribute('aria-selected', 'false');
      }
      if (myStatsView) myStatsView.style.display = 'block';
      if (membersView) membersView.style.display = 'none';
    }
  }

  function openAdminMembersDashboard(forceRefresh = true) {
    openStudentDashboard(true);
    if (!AppState.isAdminMode) {
      syncDashboardAdminTabsVisibility();
      return;
    }
    syncDashboardAdminTabsVisibility();
    const membersTabBtn = document.getElementById('dash-tab-btn-members')
      || document.querySelector('.dash-tab-btn[data-dash-tab="members-overview"]');
    const myStatsView = document.getElementById('dash-view-my-stats');
    const membersView = document.getElementById('dash-view-members');
    document.querySelectorAll('.dash-tab-btn').forEach(b => {
      b.classList.remove('active');
      b.setAttribute('aria-selected', 'false');
    });
    if (membersTabBtn) {
      membersTabBtn.classList.add('active');
      membersTabBtn.setAttribute('aria-selected', 'true');
    }
    if (myStatsView) myStatsView.style.display = 'none';
    if (membersView) membersView.style.display = 'block';
    loadMembersOverview(forceRefresh);
  }

  function closeStudentDashboard() {
    switchTab(getSafeMainTabId(), false);
  }

  function renderRapidFireHistoryUI() {
    const listEl = document.getElementById('dash-rf-history-container');
    const countMeta = document.getElementById('dash-rf-count-meta');
    if (!listEl) return;
    const history = mergeRapidFireHistoryArrays(AppState.rapidFireHistory || [], []);

    if (countMeta) {
      countMeta.textContent = history.length > 0 ? `${history.length} टेस्ट · विवरण हेतु टैप करें` : 'विवरण हेतु टैप करें';
    }

    if (history.length === 0) {
      listEl.innerHTML = `<div class="dash-empty-state">अभी तक कोई टेस्ट नहीं दिया गया है। होम स्क्रीन से 'दैनिक रैपिड-फायर' या जीके में 'टेस्ट दें' शुरू करें।</div>`;
      return;
    }

    let html = '';
    history.slice(0, 30).forEach((item) => {
      const acc = item.accuracy || 0;
      const pctColor = acc >= 75 ? '#059669' : (acc >= 50 ? 'var(--primary)' : '#dc2626');
      const skipped = typeof item.skipped === 'number' ? item.skipped : Math.max(0, (item.total || 0) - (item.correct || 0) - (item.wrong || 0));
      const hasDetails = Array.isArray(item.questionDetails) && item.questionDetails.length > 0;
      const itemTitle = String(item.title || `${item.total} प्रश्न टेस्ट`).replace(/^[📝⚡🎯🔥✅]+\s*/, '');

      html += `
        <div class="dash-rf-item" data-action="open-test-history-detail" data-test-id="${item.id || ''}">
          <div class="dash-rf-main">
            <div class="dash-rf-title">${escapeHtml(itemTitle)}</div>
            <div class="dash-rf-counts">
              <span class="dash-num-correct">${item.correct || 0} सही</span>
              <span style="color: var(--text-muted);">·</span>
              <span class="dash-num-wrong">${item.wrong || 0} गलत</span>
              <span style="color: var(--text-muted);">·</span>
              <span style="color: var(--text-muted);">${skipped} छोड़े</span>
            </div>
            <div class="dash-rf-sub">
              ${escapeHtml(item.date || '')}${item.time ? ' · ' + escapeHtml(item.time) : ''}
            </div>
          </div>
          <div class="dash-rf-right">
            <span class="dash-rf-pct" style="color: ${pctColor};">${acc}%</span>
            <span class="dash-rf-cta">${hasDetails ? 'समीक्षा →' : 'सारांश →'}</span>
          </div>
        </div>
      `;
    });
    listEl.innerHTML = html;
  }

  function openTestHistoryDetail(testId, pushHistory = true) {
    const history = AppState.rapidFireHistory || [];
    const record = history.find(h => String(h.id) === String(testId));
    if (!record) {
      showToast('इस टेस्ट का रिकॉर्ड नहीं मिला।');
      return;
    }

    activeHistoryDetailRecord = record;
    activeHistoryDetailFilter = 'all';

    const pageEl = document.getElementById('view-test-history-detail');
    if (!pageEl) return;

    document.querySelectorAll('.view-section').forEach(v => {
      v.classList.remove('active');
      v.style.display = '';
    });
    pageEl.classList.add('active');
    if (pushHistory) {
      try { history.pushState({ screen: 'test_history_detail', testId }, ''); } catch(e) {}
    }
    window.scrollTo(0, 0);

    const skipped = typeof record.skipped === 'number'
      ? record.skipped
      : Math.max(0, (record.total || 0) - (record.correct || 0) - (record.wrong || 0));

    const titleEl = document.getElementById('history-detail-title');
    const metaEl = document.getElementById('history-detail-meta');
    if (titleEl) titleEl.textContent = record.title || `${record.total} प्रश्न टेस्ट समीक्षा`;
    if (metaEl) metaEl.textContent = `${record.subjects || 'मिश्रित विषय'} • ${record.date || ''} ${record.time || ''} • स्कोर: ${record.score || '0'}`;

    const cEl = document.getElementById('hd-stat-correct');
    const wEl = document.getElementById('hd-stat-wrong');
    const sEl = document.getElementById('hd-stat-skipped');
    const aEl = document.getElementById('hd-stat-accuracy');
    if (cEl) cEl.textContent = record.correct || 0;
    if (wEl) wEl.textContent = record.wrong || 0;
    if (sEl) sEl.textContent = skipped;
    if (aEl) aEl.textContent = `${record.accuracy || 0}%`;

    renderTestHistoryDetailQuestions('all');
  }

  function renderTestHistoryDetailQuestions(filter = 'all') {
    activeHistoryDetailFilter = filter;
    document.querySelectorAll('#history-detail-filters .folder-chip').forEach(chip => {
      chip.classList.toggle('active', chip.getAttribute('data-filter') === filter);
    });

    const listEl = document.getElementById('history-detail-questions-list');
    if (!listEl || !activeHistoryDetailRecord) return;

    const details = Array.isArray(activeHistoryDetailRecord.questionDetails)
      ? activeHistoryDetailRecord.questionDetails
      : [];

    if (details.length === 0) {
      listEl.innerHTML = `
        <div class="glass-card" style="padding: 20px; text-align: center;">
          <div style="font-size: 28px; margin-bottom: 6px;">📋</div>
          <div style="font-weight: 800; font-size: 14px; color: var(--text-main); margin-bottom: 4px;">पुराना टेस्ट सारांश</div>
          <p style="font-size: 12.5px; color: var(--text-muted); margin: 0;">यह टेस्ट पुराने संस्करण में दिया गया था। अब से दिए जाने वाले प्रत्येक टेस्ट के सभी प्रश्न, आपके उत्तर, गलत व रह गए प्रश्न यहाँ विस्तार से दिखेंगे।</p>
        </div>
      `;
      return;
    }

    const filtered = details.filter(item => {
      const isSkipped = (item.userAnswer === null || item.userAnswer === undefined || Number(item.userAnswer) === 4);
      const isCorrect = (!isSkipped && item.userAnswer === item.correct_index);
      const isWrong = (!isSkipped && item.userAnswer !== item.correct_index);
      if (filter === 'wrong') return isWrong;
      if (filter === 'skipped') return isSkipped;
      if (filter === 'correct') return isCorrect;
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="glass-card" style="padding: 20px; text-align: center; color: var(--text-muted); font-size: 13px;">
          इस फ़िल्टर श्रेणी में कोई प्रश्न नहीं है।
        </div>
      `;
      return;
    }

    const optionLabels = ['(A)', '(B)', '(C)', '(D)', '(E)'];
    let html = '';

    filtered.forEach((item, idx) => {
      const choseOptionE = (Number(item.userAnswer) === 4);
      const isSkipped = (item.userAnswer === null || item.userAnswer === undefined || choseOptionE);
      const isCorrect = (!isSkipped && item.userAnswer === item.correct_index);

      let statusBadge = '';
      if (isCorrect) {
        statusBadge = `<span style="font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 6px; background: rgba(16,185,129,0.15); color: #059669;">✅ सही उत्तर</span>`;
      } else if (isSkipped) {
        statusBadge = `<span style="font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 6px; background: rgba(245,158,11,0.16); color: #b45309;">⏭️ अनुत्तरित ${choseOptionE ? '(E चुना)' : '(रह गया)'}</span>`;
      } else {
        statusBadge = `<span style="font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 6px; background: rgba(239,68,68,0.15); color: #dc2626;">❌ गलत उत्तर</span>`;
      }

      html += `
        <div class="mcq-card">
          <div class="mcq-q-header">
            <span class="mcq-num-badge">प्रश्न ${idx + 1} / ${filtered.length}</span>
            ${statusBadge}
          </div>
          <div class="mcq-question-text">${formatQuestionHtml(item.question || '')}</div>
          <div class="mcq-options-list">
      `;

      const displayOpts = [...(item.options || []).slice(0, 4), 'अनुत्तरित प्रश्न'];
      displayOpts.forEach((opt, optIdx) => {
        const isOptE = (optIdx === 4);
        let optClass = isOptE ? 'option-item option-e-choice' : 'option-item';
        let tagHtml = '';
        if (!isOptE && optIdx === item.correct_index) {
          optClass += ' correct';
          tagHtml = `<span style="font-size: 10.5px; font-weight: 800; color: #059669; margin-left: auto; flex-shrink: 0;">✓ सही उत्तर</span>`;
        } else if (isOptE && choseOptionE) {
          optClass += ' skipped-e';
          tagHtml = `<span style="font-size: 10.5px; font-weight: 800; color: #b45309; margin-left: auto; flex-shrink: 0;">⏭️ अनुत्तरित चुना</span>`;
        } else if (!isSkipped && !isOptE && optIdx === item.userAnswer) {
          optClass += ' incorrect';
          tagHtml = `<span style="font-size: 10.5px; font-weight: 800; color: #dc2626; margin-left: auto; flex-shrink: 0;">✕ आपका उत्तर</span>`;
        }
        html += `
          <div class="${optClass}" style="cursor: default;">
            <div class="option-label-circle">${optionLabels[optIdx] || ''}</div>
            <div class="option-text" style="flex: 1;">${opt}</div>
            ${tagHtml}
          </div>
        `;
      });

      html += `</div>`;

      const histNoteText = getQuestionFullNote(item);
      if (histNoteText) {
        html += `
          <div class="note-box">
            ${formatNoteBoxInnerHtml(histNoteText)}
          </div>
        `;
      }

      html += `</div>`;
    });

    listEl.innerHTML = html;
  }

  // =========================================================================
  // GK CUSTOM TEST SETUP ENGINE (Strictly 6 Core GK Subjects Only)
  // =========================================================================
  const GK_CORE_SUBJECT_KEYS = ['geography', 'art_culture', 'history', 'polity', 'computer', 'science'];

  const CUSTOM_TEST_CATALOG = [
    { key: 'geography', icon: '🗺️', name: 'राजस्थान भूगोल (Geography)', group: 'राजस्थान जीके' },
    { key: 'art_culture', icon: '🎭', name: 'राजस्थान कला एवं संस्कृति', group: 'राजस्थान जीके' },
    { key: 'history', icon: '⚔️', name: 'राजस्थान इतिहास (History)', group: 'राजस्थान जीके' },
    { key: 'polity', icon: '🏛️', name: 'राजस्थान राजव्यवस्था (Polity)', group: 'राजस्थान जीके' },
    { key: 'computer', icon: '💻', name: 'कम्प्यूटर ज्ञान (Computer)', group: 'सामान्य ज्ञान' },
    { key: 'science', icon: '🔬', name: 'दैनिक विज्ञान (General Science)', group: 'सामान्य ज्ञान' }
  ];

  const customTestState = {
    selectedKeys: new Set(GK_CORE_SUBJECT_KEYS),
    questionCount: 20,
    durationMinutes: 10
  };

  function getSubjectQuestionCount(key) {
    if (!GK_CORE_SUBJECT_KEYS.includes(key)) return 0;
    const db = AppState.db || {};
    const sub = (db.rajasthan_gk && db.rajasthan_gk[key])
      || (key === 'computer' ? db.computer : null)
      || (key === 'science' ? db.science : null);
    if (!sub || !Array.isArray(sub.chapters)) return 0;
    return sub.chapters.reduce((acc, c) => acc + getChapterQuestionCount(c), 0);
  }

  function getQuestionsForSubjectKey(key) {
    if (!GK_CORE_SUBJECT_KEYS.includes(key)) return [];
    const db = AppState.db || {};
    const out = [];
    const sub = db.rajasthan_gk && db.rajasthan_gk[key];
    if (sub && Array.isArray(sub.chapters)) {
      sub.chapters.forEach(c => { if (Array.isArray(c.questions)) out.push(...c.questions); });
    }
    if (key === 'computer' && out.length === 0 && db.computer && Array.isArray(db.computer.chapters)) {
      db.computer.chapters.forEach(c => { if (Array.isArray(c.questions)) out.push(...c.questions); });
    }
    if (key === 'science' && out.length === 0 && db.science && Array.isArray(db.science.chapters)) {
      db.science.chapters.forEach(c => { if (Array.isArray(c.questions)) out.push(...c.questions); });
    }
    return out;
  }

  function openCustomTestSetup(pushHistory = true) {
    const pageEl = document.getElementById('view-custom-test');
    if (!pageEl) return;

    closeAllModals();
    stopTimerBar();
    exitFocusStudyMode();

    document.querySelectorAll('.view-section').forEach(v => {
      v.classList.remove('active');
      v.style.display = '';
    });
    pageEl.classList.add('active');
    if (pushHistory) {
      try { history.pushState({ screen: 'custom_test_setup' }, ''); } catch(e) {}
    }
    window.scrollTo(0, 0);

    renderCustomTestSubjectsUI();
    updateCustomTestSummaryUI();
  }

  function renderCustomTestSubjectsUI() {
    const gridEl = document.getElementById('ct-subjects-grid');
    if (!gridEl) return;

    let html = '';
    CUSTOM_TEST_CATALOG.forEach(item => {
      const qCount = getSubjectQuestionCount(item.key);
      if (qCount === 0) return;
      const checked = customTestState.selectedKeys.has(item.key);
      html += `
        <label style="display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border-radius: 10px; border: 1.5px solid ${checked ? '#2563eb' : 'var(--border-color, rgba(148,163,184,0.3))'}; background: ${checked ? 'rgba(37,99,235,0.08)' : 'var(--bg-card)'}; cursor: pointer;">
          <div style="display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1;">
            <input type="checkbox" class="ct-subj-checkbox" data-ct-key="${item.key}" ${checked ? 'checked' : ''} style="width: 18px; height: 18px; accent-color: #2563eb; flex-shrink: 0;">
            <div style="min-width: 0;">
              <div style="font-size: 13.5px; font-weight: 700; color: var(--text-main);">${item.icon} ${item.name}</div>
              <div style="font-size: 11px; color: var(--text-muted);">${item.group} • ${qCount} प्रश्न उपलब्ध</div>
            </div>
          </div>
        </label>
      `;
    });

    gridEl.innerHTML = html;

    gridEl.querySelectorAll('.ct-subj-checkbox').forEach(chk => {
      chk.onchange = () => {
        const k = chk.getAttribute('data-ct-key');
        if (chk.checked) customTestState.selectedKeys.add(k);
        else customTestState.selectedKeys.delete(k);
        renderCustomTestSubjectsUI();
        updateCustomTestSummaryUI();
      };
    });
  }

  function updateCustomTestSummaryUI() {
    // Enforce strictly the 6 core GK keys
    Array.from(customTestState.selectedKeys).forEach(k => {
      if (!GK_CORE_SUBJECT_KEYS.includes(k)) customTestState.selectedKeys.delete(k);
    });

    let totalPool = 0;
    customTestState.selectedKeys.forEach(k => {
      totalPool += getSubjectQuestionCount(k);
    });

    const availBadge = document.getElementById('ct-available-count');
    if (availBadge) availBadge.textContent = `${totalPool} प्रश्न उपलब्ध`;
  }

  async function startCustomTest() {
    const validKeys = Array.from(customTestState.selectedKeys).filter(k => GK_CORE_SUBJECT_KEYS.includes(k));
    if (validKeys.length === 0) {
      showToast('⚠️ कृपया कम से कम 1 GK विषय चुनें!');
      return;
    }

    const selectedNames = [];
    validKeys.forEach(k => {
      const meta = CUSTOM_TEST_CATALOG.find(m => m.key === k);
      if (meta) selectedNames.push(meta.name.replace(/^\d+\.\s*/, ''));
    });

    const specs = validKeys.map(key => ({ section: 'rajasthan_gk', key }));
    const selected = await MT_TopicStore.sampleRandomQuestionsFromSubjects(specs, customTestState.questionCount || 20);
    if (selected.length === 0) {
      showToast('⚠️ चयनित GK विषयों में मान्य प्रश्न उपलब्ध नहीं हैं।');
      return;
    }

    const minutes = Math.max(5, Math.round(selected.length * 0.5));
    const titleLabel = `📝 GK कस्टम टेस्ट (${selected.length} प्रश्न • ${minutes} मिनट)`;

    openQuizWorkspace({
      type: 'custom_test',
      isSession: true,
      subCategory: 'custom_test',
      dateKey: null,
      title: titleLabel,
      subjectsLabel: selectedNames.slice(0, 3).join(', ') + (selectedNames.length > 3 ? ` +${selectedNames.length - 3}` : ''),
      questions: selected,
      durationMinutes: minutes,
      autoStartTimer: true
    });
  }

  // Fast O(K) random sampler + validator for Rapid-Fire modes (avoids validating/sorting 22,000+ questions on click!)
  function sampleAndValidateRapidQuestions(buckets, targetCount) {
    const validBuckets = buckets.filter(arr => Array.isArray(arr) && arr.length > 0);
    if (validBuckets.length === 0) return [];
    let totalLen = 0;
    const prefix = new Array(validBuckets.length);
    for (let i = 0; i < validBuckets.length; i++) {
      totalLen += validBuckets[i].length;
      prefix[i] = totalLen;
    }
    if (totalLen === 0) return [];

    const getAt = (globalIdx) => {
      let lo = 0, hi = prefix.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (globalIdx < prefix[mid]) hi = mid;
        else lo = mid + 1;
      }
      const base = lo === 0 ? 0 : prefix[lo - 1];
      return validBuckets[lo][globalIdx - base];
    };

    const selected = [];
    const seenIndices = new Set();
    const want = Math.min(targetCount, totalLen);
    const maxAttempts = Math.min(totalLen * 2, want * 6 + 60);
    let attempts = 0;

    while (selected.length < want && attempts < maxAttempts && seenIndices.size < totalLen) {
      attempts++;
      const idx = Math.floor(Math.random() * totalLen);
      if (seenIndices.has(idx)) continue;
      seenIndices.add(idx);
      const qRaw = getAt(idx);
      if (!qRaw || typeof qRaw !== 'object') continue;
      // Fast path: already-clean bundled question with 4 options & valid index needs zero heavy repair
      if (Array.isArray(qRaw.options) && qRaw.options.length === 4 && (qRaw.question || qRaw.q)) {
        const cIdx = Number.isInteger(qRaw.correct_index) ? qRaw.correct_index
          : (Number.isInteger(qRaw.correctIndex) ? qRaw.correctIndex
            : (Number.isInteger(qRaw.answer_index) ? qRaw.answer_index : qRaw.ans));
        if (Number.isInteger(cIdx) && cIdx >= 0 && cIdx < 4) {
          selected.push({
            ...qRaw,
            question: qRaw.question || qRaw.q,
            correct_index: cIdx,
            correctIndex: cIdx
          });
          continue;
        }
      }
      const rep = validateAndRepairQuestion(qRaw);
      if (rep) selected.push(rep);
    }
    return selected;
  }

  async function startGkRapidFire(questionCount = 20) {
    const safeCount = questionCount === 50 ? 50 : 20;
    const specs = GK_CORE_SUBJECT_KEYS.map(key => ({ section: 'rajasthan_gk', key }));
    const selected = await MT_TopicStore.sampleRandomQuestionsFromSubjects(specs, safeCount);
    if (selected.length === 0) {
      showToast('⚠️ मुख्य GK विषयों में मान्य प्रश्न उपलब्ध नहीं हैं।');
      return;
    }

    // Generous revision time limit: 1 minute per question (20 questions -> 20 min, 50 questions -> 50 min)
    const durationMinutes = Math.max(10, selected.length);

    openQuizWorkspace({
      type: 'rapid_fire',
      isSession: true,
      subCategory: 'gk_rapid_fire',
      dateKey: null,
      title: `⚡ GK रैपिड-फायर (${selected.length} प्रश्न • ${durationMinutes} मिनट)`,
      subjectsLabel: 'राजस्थान GK, कंप्यूटर व दैनिक विज्ञान (6 मुख्य विषय)',
      questions: selected,
      durationMinutes: durationMinutes,
      autoStartTimer: true
    });
  }

  const LSA_CORE_SUBJECT_KEYS = [
    'anatomy',
    'physiology',
    'management',
    'breeding',
    'nutrition',
    'pharmacology',
    'extension',
    'medicine',
    'surgery',
    'gynaecology'
  ];

  async function startLsaRapidFire(questionCount = 20) {
    const safeCount = questionCount === 50 ? 50 : 20;
    const specs = LSA_CORE_SUBJECT_KEYS.map(key => ({ section: 'lsa_subjects', key }));
    const selected = await MT_TopicStore.sampleRandomQuestionsFromSubjects(specs, safeCount);
    if (selected.length === 0) {
      showToast('⚠️ LSA डिप्लोमा विषयों में मान्य प्रश्न उपलब्ध नहीं हैं।');
      return;
    }

    // Generous revision time limit: 1 minute per question (20 questions -> 20 min, 50 questions -> 50 min)
    const durationMinutes = Math.max(10, selected.length);

    openQuizWorkspace({
      type: 'rapid_fire',
      isSession: true,
      subCategory: 'lsa_rapid_fire',
      dateKey: null,
      title: `⚡ LSA रैपिड-फायर (${selected.length} प्रश्न • ${durationMinutes} मिनट)`,
      subjectsLabel: 'पशुधन सहायक (LSA) डिप्लोमा विषय',
      questions: selected,
      durationMinutes: durationMinutes,
      autoStartTimer: true
    });
  }

  function getActualSubjectPerformance() {
    const db = AppState.db || window.INITIAL_DATA || {};
    const answers = AppState.practiceAnswers || {};
    const subjectStats = {};

    function addRecord(key, name, icon) {
      if (!subjectStats[key]) {
        subjectStats[key] = { key, name, icon, attempted: 0, correct: 0, totalQuestions: 0 };
      }
    }

    // 1. Current Affairs
    ['national_ca', 'rajasthan_ca'].forEach(cat => {
      const isNat = cat === 'national_ca';
      const key = isNat ? 'national_ca' : 'rajasthan_ca';
      const name = isNat ? 'राष्ट्रीय व अंतरराष्ट्रीय समसामयिकी' : 'राजस्थान समसामयिकी (Rajasthan CA)';
      const icon = isNat ? '🌐' : '🐪';
      addRecord(key, name, icon);

      const dates = (db[cat] && db[cat].dates) || {};
      Object.values(dates).forEach(d => {
        (d.questions || []).forEach(q => {
          subjectStats[key].totalQuestions++;
          if (answers[q.id] !== undefined) {
            subjectStats[key].attempted++;
            if (answers[q.id] === q.correct_index) subjectStats[key].correct++;
          }
        });
      });
    });

    // 2. Rajasthan GK & Computer
    const gkMap = {
      geography: { name: 'राजस्थान भूगोल (Geography)', icon: '🗺️' },
      art_culture: { name: 'राजस्थान कला एवं संस्कृति (Art & Culture)', icon: '🎭' },
      history: { name: 'राजस्थान इतिहास (History)', icon: '⚔️' },
      polity: { name: 'राजस्थान राजव्यवस्था (Polity)', icon: '🏛️' },
      computer: { name: 'कंप्यूटर ज्ञान (Computer Knowledge)', icon: '💻' }
    };
    const rGk = db.rajasthan_gk || {};
    Object.keys(gkMap).forEach(k => {
      addRecord(k, gkMap[k].name, gkMap[k].icon);
      const cat = rGk[k];
      if (cat && cat.chapters) {
        cat.chapters.forEach(ch => {
          const st = MT_TopicStore.getChapterStats('rajasthan_gk', k, ch);
          subjectStats[k].totalQuestions += st.totalQ;
          subjectStats[k].attempted += st.attempted;
          subjectStats[k].correct += st.correct;
        });
      }
    });

    // 3. General Science
    const sciCat = (rGk && rGk.science) || db.science;
    if (sciCat && sciCat.chapters) {
      addRecord('science', 'दैनिक विज्ञान (General Science)', '🔬');
      sciCat.chapters.forEach(ch => {
        const st = MT_TopicStore.getChapterStats('rajasthan_gk', 'science', ch);
        subjectStats['science'].totalQuestions += st.totalQ;
        subjectStats['science'].attempted += st.attempted;
        subjectStats['science'].correct += st.correct;
      });
    }

    // 4. LSA Veterinary (10 Subjects)
    const lsaMap = {
      anatomy: 'वेटरनरी एनाटॉमी (Anatomy)',
      physiology: 'वेटरनरी फिजियोलॉजी (Physiology)',
      management: 'पशुधन प्रबंधन (LPM)',
      breeding: 'पशु आनुवंशिकी एवं प्रजनन (Breeding)',
      nutrition: 'पशु पोषण विज्ञान (Nutrition)',
      pharmacology: 'वेटरनरी फार्माकोलॉजी (Pharmacology)',
      extension: 'पशु प्रसार शिक्षा (Extension)',
      medicine: 'वेटरनरी मेडिसिन (Medicine)',
      surgery: 'वेटरनरी सर्जरी (Surgery)',
      gynaecology: 'पशु प्रसूति विज्ञान (Gynaecology)'
    };
    const lsa = db.lsa_subjects || {};
    Object.keys(lsaMap).forEach(k => {
      const fullKey = 'lsa_' + k;
      addRecord(fullKey, lsaMap[k], '🐾');
      const cat = lsa[k];
      if (cat && cat.chapters) {
        cat.chapters.forEach(ch => {
          const st = MT_TopicStore.getChapterStats('lsa_subjects', k, ch);
          subjectStats[fullKey].totalQuestions += st.totalQ;
          subjectStats[fullKey].attempted += st.attempted;
          subjectStats[fullKey].correct += st.correct;
        });
      }
    });

    // Filter ONLY subjects where user has actually solved at least 1 question
    const active = Object.values(subjectStats).filter(s => s.attempted > 0);
    return { all: subjectStats, active };
  }

  function renderSubjectAccuracyUI() {
    const container = document.getElementById('dash-subject-breakdown-container');
    const countMeta = document.getElementById('dash-subject-count-meta');
    if (!container) return;

    const breakdown = getActualSubjectPerformance();
    const activeSubjects = [...breakdown.active].sort((a, b) => b.attempted - a.attempted);

    if (countMeta) {
      countMeta.textContent = activeSubjects.length > 0 ? `${activeSubjects.length} सक्रिय विषय` : 'सटीकता विश्लेषण';
    }

    if (activeSubjects.length === 0) {
      container.innerHTML = `
        <div class="dash-empty-state">
          <div style="font-weight: 800; font-size: 13.5px; color: var(--text-main); margin-bottom: 4px;">अभी तक किसी विषय में प्रश्न हल नहीं किए गए हैं</div>
          <div>आप जिन विषयों (करंट अफेयर, राजस्थान जीके या वेटरनरी) के प्रश्न हल करेंगे, उनकी सटीकता और प्रगति यहाँ दिखाई देगी।</div>
        </div>
      `;
      return;
    }

    let html = '';
    activeSubjects.forEach(sub => {
      const acc = sub.attempted > 0 ? Math.round((sub.correct / sub.attempted) * 100) : 0;
      const wrong = Math.max(0, sub.attempted - sub.correct);
      let barColor = '#10b981';
      if (acc < 50) {
        barColor = '#ef4444';
      } else if (acc < 75) {
        barColor = '#2563eb';
      }

      html += `
        <div class="dash-sub-row">
          <div class="dash-sub-top">
            <span class="dash-sub-name">${escapeHtml(sub.name)}</span>
            <span class="dash-sub-pct" style="color: ${barColor};">${acc}%</span>
          </div>
          <div class="dash-sub-detail">${sub.attempted} हल किए · ${sub.correct} सही · ${wrong} गलत</div>
          <div class="dash-sub-bar-bg">
            <div class="dash-sub-bar-fill" style="width: ${acc}%; background: ${barColor};"></div>
          </div>
        </div>
      `;
    });
    container.innerHTML = html;
  }

  async function loadMembersOverview(forceRefresh = false) {
    const listEl = document.getElementById('dash-members-list-container');
    if (!AppState.isAdminMode) {
      syncDashboardAdminTabsVisibility();
      if (listEl) listEl.innerHTML = '';
      return;
    }
    if (!listEl) return;
    listEl.innerHTML = `<div style="text-align: center; padding: 24px; color: var(--text-muted); font-size: 13px;">सदस्य डेटा लोड हो रहा है...</div>`;

    const prof = (() => {
      try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_PROFILE) || '{}'); } catch (e) { return {}; }
    })();
    const nativeBridge = getNativeAndroidBridge();
    const nativeUser = getNativeFirebaseUserObj();
    const webUser = (window.MTCloud && typeof window.MTCloud.getCurrentUser === 'function')
      ? window.MTCloud.getCurrentUser()
      : null;

    const curUid = (nativeUser && nativeUser.uid) || (webUser && webUser.uid) || (currentFirebaseUser && currentFirebaseUser.uid) || prof.uid || '';
    const curEmail = String((nativeUser && nativeUser.email) || (webUser && webUser.email) || (currentFirebaseUser && currentFirebaseUser.email) || prof.email || '').trim().toLowerCase();
    const curName = resolveGoogleDisplayName(
      (nativeUser && nativeUser.displayName) || (webUser && webUser.displayName) || (currentFirebaseUser && currentFirebaseUser.displayName) || prof.displayName || (AppState.isAdminMode ? 'रेवंतराम भाटी (व्यवस्थापक)' : 'विद्यार्थी'),
      curEmail
    );
    const curStats = AppState.userStats || { attempted: 0, correct: 0 };
    const curAttempted = Number(curStats.attempted || 0);
    const curCorrect = Math.min(curAttempted, Number(curStats.correct || 0));
    const curAccuracy = curAttempted > 0 ? Math.round((curCorrect / curAttempted) * 100) : 0;

    // Ensure current user's own leaderboard/registered record is pushed before reading on refresh
    if (forceRefresh && _cloudRestoreCompleted && (nativeUser || webUser)) {
      try { await saveAllUserDataToFirestore(); } catch (_) {}
    }

    const curPhone = String(prof.phone || '').replace(/\D/g, '').slice(-10);
    const isAdminViewer = Boolean(AppState.isAdminMode || (curEmail && curEmail === ADMIN_VERIFIED_EMAIL));

    const memberMap = new Map();
    const upsertMember = (entry) => {
      if (!entry) return;
      const uid = String(entry.uid || '').trim();
      const email = String(entry.email || '').trim().toLowerCase();
      const phone = String(entry.phone || '').replace(/\D/g, '').slice(-10);
      const role = entry.role === 'admin' ? 'admin' : 'student';
      const appVersion = String(entry.appVersion || '').trim();
      const name = String(entry.displayName || entry.name || '').trim() || (email ? deriveDisplayNameFromEmail(email) : 'विद्यार्थी');
      const key = uid || (email ? ('email:' + email) : ('name:' + name.toLowerCase()));
      const attempted = Math.max(0, Number(entry.attempted || 0));
      const correct = Math.max(0, Math.min(attempted, Number(entry.correct || 0)));
      const accuracy = attempted > 0
        ? (typeof entry.accuracy === 'number' && entry.accuracy >= 0 ? Math.min(100, Math.round(entry.accuracy)) : Math.round((correct / attempted) * 100))
        : 0;
      const isMe = Boolean(
        entry.isCurrentUser ||
        (curUid && uid && uid === curUid) ||
        (curEmail && email && email === curEmail)
      );

      const prev = memberMap.get(key);
      if (!prev) {
        memberMap.set(key, {
          uid,
          name,
          email,
          phone,
          role,
          appVersion,
          attempted,
          correct,
          accuracy,
          isCurrentUser: isMe
        });
      } else {
        const bestAttempted = Math.max(prev.attempted, attempted);
        const bestCorrect = Math.min(bestAttempted, Math.max(prev.correct, correct));
        const bestAcc = bestAttempted > 0 ? Math.round((bestCorrect / bestAttempted) * 100) : 0;
        memberMap.set(key, {
          uid: prev.uid || uid,
          name: (isMe ? curName : (prev.name !== 'विद्यार्थी' ? prev.name : name)),
          email: prev.email || email,
          phone: prev.phone || phone,
          role: (prev.role === 'admin' || role === 'admin') ? 'admin' : 'student',
          appVersion: prev.appVersion || appVersion,
          attempted: bestAttempted,
          correct: bestCorrect,
          accuracy: bestAcc,
          isCurrentUser: prev.isCurrentUser || isMe
        });
      }
    };

    let hasCloudSession = false;

    // 1. Fetch ALL registered members directly from Firebase Firestore (/registered_students, /leaderboard, and /users)
    if (nativeBridge && nativeUser && (typeof nativeBridge.loadAdminRosterNative === 'function' || typeof nativeBridge.loadLeaderboardNative === 'function')) {
      hasCloudSession = true;
      const runNativeFetch = (triggerFn, setResolver, timeoutMs = 18000) => new Promise((resolve) => {
        const timer = setTimeout(() => {
          setResolver(null);
          resolve([]);
        }, timeoutMs);
        setResolver((res) => {
          clearTimeout(timer);
          resolve(Array.isArray(res) ? res : []);
        });
        try {
          triggerFn();
        } catch (e) {
          clearTimeout(timer);
          setResolver(null);
          resolve([]);
        }
      });

      let usedAtomicRoster = false;
      if (isAdminViewer && typeof nativeBridge.loadAdminRosterNative === 'function') {
        usedAtomicRoster = true;
        const rosterRows = await runNativeFetch(
          () => nativeBridge.loadAdminRosterNative(),
          (fn) => { _nativeAdminRosterResolver = fn; },
          20000
        );
        (rosterRows || []).forEach(d => upsertMember(d));
      }

      // Fallback for older APK builds or if atomic loader returned empty
      if (!usedAtomicRoster || memberMap.size === 0) {
        const tasks = [];
        if (typeof nativeBridge.loadRegisteredStudentsNative === 'function') {
          tasks.push(
            runNativeFetch(
              () => nativeBridge.loadRegisteredStudentsNative(),
              (fn) => { _nativeRegisteredStudentsResolver = fn; }
            )
          );
        }
        if (typeof nativeBridge.loadLeaderboardNative === 'function') {
          tasks.push(
            runNativeFetch(
              () => nativeBridge.loadLeaderboardNative(),
              (fn) => { _nativeLeaderboardResolver = fn; }
            )
          );
        }
        if (isAdminViewer && typeof nativeBridge.loadAllUsersForAdminNative === 'function') {
          tasks.push(
            runNativeFetch(
              () => nativeBridge.loadAllUsersForAdminNative(),
              (fn) => { _nativeAllUsersResolver = fn; }
            )
          );
        }
        if (tasks.length > 0) {
          const nativeResults = await Promise.all(tasks);
          nativeResults.forEach((rows) => {
            (rows || []).forEach(d => upsertMember(d));
          });
        }
      }
    }

    // Web Firebase SDK fetch (primary on browser, and secondary fallback if WebView also has an active Web session)
    if (window.MTCloud && typeof window.MTCloud.loadLeaderboard === 'function' && webUser && (!hasCloudSession || memberMap.size === 0)) {
      hasCloudSession = true;
      const webTasks = [
        window.MTCloud.loadLeaderboard().catch(() => [])
      ];
      if (typeof window.MTCloud.loadRegisteredStudents === 'function') {
        webTasks.push(window.MTCloud.loadRegisteredStudents().catch(() => []));
      }
      if (isAdminViewer && typeof window.MTCloud.loadAllUsersForAdmin === 'function') {
        webTasks.push(window.MTCloud.loadAllUsersForAdmin().catch(() => []));
      }
      const webResults = await Promise.all(webTasks);
      webResults.forEach((rows) => {
        (rows || []).forEach(d => upsertMember(d));
      });
    }

    // 2. Always include current user with 100% real local/cloud merged stats
    upsertMember({
      uid: curUid,
      name: curName,
      email: curEmail,
      phone: curPhone,
      role: isAdminViewer ? 'admin' : 'student',
      appVersion: APP_VERSION,
      attempted: curAttempted,
      correct: curCorrect,
      accuracy: curAccuracy,
      isCurrentUser: true
    });

    const allMembers = Array.from(memberMap.values());

    // 3. Sort: Active members (attempted > 0) ranked by correct desc -> accuracy desc -> attempted desc,
    //    followed by newly registered members (attempted === 0) sorted cleanly by name
    allMembers.sort((a, b) => {
      const aActive = a.attempted > 0 ? 1 : 0;
      const bActive = b.attempted > 0 ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      if (b.correct !== a.correct) return b.correct - a.correct;
      if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
      if (b.attempted !== a.attempted) return b.attempted - a.attempted;
      return (a.name || '').localeCompare(b.name || '', 'hi');
    });

    const totalCount = allMembers.length;
    const activeCount = allMembers.filter(m => m.attempted > 0).length;
    const myIdx = allMembers.findIndex(m => m.isCurrentUser);
    const myRankText = myIdx >= 0 ? `#${myIdx + 1}` : '—';

    let html = '';

    if (isAdminViewer) {
      html += `
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; background: rgba(37, 99, 235, 0.08); border: 1px solid rgba(37, 99, 235, 0.22); border-radius: 12px; padding: 9px 12px; margin-bottom: 10px; font-size: 12px;">
          <span style="font-weight: 800; color: var(--primary);">🛡️ एडमिन सदस्य रजिस्टर सक्रिय</span>
          <span style="font-size: 11px; color: var(--text-muted); font-weight: 700;">लाइव क्लाउड सूची</span>
        </div>
      `;
    }

    html += `
      <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px;">
        <div style="background: var(--bg-card, #ffffff); border: 1px solid var(--border-color, #e2e8f0); border-radius: 12px; padding: 10px 8px; text-align: center;">
          <div style="font-size: 16px; font-weight: 800; color: var(--primary);">${totalCount}</div>
          <div style="font-size: 11px; color: var(--text-muted); font-weight: 600;">कुल पंजीकृत</div>
        </div>
        <div style="background: var(--bg-card, #ffffff); border: 1px solid var(--border-color, #e2e8f0); border-radius: 12px; padding: 10px 8px; text-align: center;">
          <div style="font-size: 16px; font-weight: 800; color: #059669;">${activeCount}</div>
          <div style="font-size: 11px; color: var(--text-muted); font-weight: 600;">सक्रिय सदस्य</div>
        </div>
        <div style="background: var(--bg-card, #ffffff); border: 1px solid var(--border-color, #e2e8f0); border-radius: 12px; padding: 10px 8px; text-align: center;">
          <div style="font-size: 16px; font-weight: 800; color: #d97706;">${myRankText}</div>
          <div style="font-size: 11px; color: var(--text-muted); font-weight: 600;">आपकी रैंक</div>
        </div>
      </div>
    `;

    if (!hasCloudSession) {
      html += `
        <div style="background: rgba(245, 158, 11, 0.10); border: 1px solid rgba(245, 158, 11, 0.30); border-radius: 12px; padding: 10px 12px; margin-bottom: 10px; font-size: 12px; color: var(--text-secondary); line-height: 1.5;">
          अन्य पंजीकृत सदस्यों की लाइव रैंकिंग देखने के लिए ऐप में Google (Gmail) खाते से पुनः साइन-इन आवश्यक है।
        </div>
      `;
    }

    allMembers.forEach((m, idx) => {
      const rankNum = idx + 1;
      const rankCls = (m.attempted > 0)
        ? (rankNum === 1 ? 'top-1' : (rankNum === 2 ? 'top-2' : (rankNum === 3 ? 'top-3' : '')))
        : '';
      let levelLabel = 'नया पंजीकृत सदस्य';
      if (m.attempted > 0) {
        if (m.accuracy >= 80 && m.attempted >= 20) {
          levelLabel = 'उत्कृष्ट स्तर';
        } else if (m.accuracy >= 50 && m.attempted >= 10) {
          levelLabel = 'मध्यम स्तर';
        } else {
          levelLabel = 'प्रारंभिक स्तर';
        }
      }

      const youTag = m.isCurrentUser ? ` <span style="font-size: 11px; color: var(--primary); font-weight: 700;">· आप</span>` : '';
      const adminTag = (isAdminViewer && m.role === 'admin' && !m.isCurrentUser)
        ? ` <span style="font-size: 10.5px; color: #dc2626; font-weight: 700;">· एडमिन</span>`
        : '';
      const contactParts = [];
      if (isAdminViewer && m.email) contactParts.push(m.email);
      if (isAdminViewer && m.phone) contactParts.push('+91 ' + m.phone);
      if (isAdminViewer && m.appVersion) contactParts.push('v' + m.appVersion);
      const contactHint = (isAdminViewer && contactParts.length > 0)
        ? `<div style="font-size: 11px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px;">${escapeHtml(contactParts.join(' · '))}</div>`
        : '';
      const metaText = m.attempted > 0
        ? `${m.attempted} प्रश्न हल · ${levelLabel}`
        : `0 प्रश्न हल · ${levelLabel}`;

      html += `
        <div class="dash-member-card${m.isCurrentUser ? ' is-me' : ''}">
          <div class="dash-member-info">
            <div class="dash-member-rank ${rankCls}">#${rankNum}</div>
            <div class="dash-member-avatar">${escapeHtml((m.name || 'वि').slice(0, 2).toUpperCase())}</div>
            <div style="min-width: 0; flex: 1;">
              <div class="dash-member-name">${escapeHtml(m.name)}${youTag}${adminTag}</div>
              <div class="dash-member-meta">${metaText}</div>
              ${contactHint}
            </div>
          </div>
          <div class="dash-member-score">
            <div class="dash-member-acc">${m.attempted > 0 ? `${m.accuracy}%` : '—'}</div>
            <div class="dash-member-sub">${m.attempted > 0 ? `${m.correct} सही` : 'नया सदस्य'}</div>
          </div>
        </div>
      `;
    });

    if (hasCloudSession && isAdminViewer && allMembers.length <= 1) {
      html += `
        <div style="background: var(--bg-card, #ffffff); border: 1px dashed var(--border-color, #cbd5e1); border-radius: 12px; padding: 12px 14px; margin-top: 12px; font-size: 12px; color: var(--text-secondary); line-height: 1.55;">
          <div style="font-weight: 800; color: var(--text-main); margin-bottom: 4px;">ℹ️ अन्य पंजीकृत सदस्य लोड नहीं हुए</div>
          सीधे Firebase से सभी पंजीकृत सदस्यों की ताज़ा सूची लाने के लिए पहले "क्लाउड से पुनः लोड करें" दबाएँ। यदि नेटवर्क या लॉगिन सत्र पुराना हो तो नीचे "Google खाता रिफ्रेश करें" दबाएँ।
          <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px;">
            <button type="button" class="btn btn-primary" data-action="refresh-members-list" style="padding: 8px 14px; font-size: 12px; border-radius: 10px;">🔄 क्लाउड से पुनः लोड करें</button>
            <button type="button" class="btn btn-outline" data-action="refresh-admin-google-session" style="padding: 8px 14px; font-size: 12px; border-radius: 10px;">🔐 Google खाता रिफ्रेश करें</button>
          </div>
        </div>
      `;
    }

    listEl.innerHTML = html;
  }

  // Legacy duplicate updater removed — unified updater lives in checkForAppUpdates() below.

  // ================= DAILY MIX / RAPID-FIRE REVISION =================
  async function startRapidFireMix(questionCount = 10) {
    const buckets = [];
    const prefs = AppState.rapidFirePrefs || DEFAULT_RAPID_FIRE_SUBJECTS;

    // 1. Current Affairs (already lightweight in memory)
    if (prefs.national_ca && AppState.db.national_ca?.dates) {
      Object.values(AppState.db.national_ca.dates).forEach(d => {
        if (d && Array.isArray(d.questions) && d.questions.length > 0) buckets.push(d.questions);
      });
    }
    if (prefs.rajasthan_ca && AppState.db.rajasthan_ca?.dates) {
      Object.values(AppState.db.rajasthan_ca.dates).forEach(d => {
        if (d && Array.isArray(d.questions) && d.questions.length > 0) buckets.push(d.questions);
      });
    }

    // 2. Ultra-light sampling from selected GK & LSA subjects (fetches ONLY ~5 tiny topic files instead of 16 MB!)
    const topicSpecs = [];
    ['geography', 'history', 'art_culture', 'polity', 'science', 'computer'].forEach(k => {
      if (prefs[k]) topicSpecs.push({ section: 'rajasthan_gk', key: k });
    });
    if (prefs.lsa_master) {
      ['anatomy', 'physiology', 'management', 'breeding', 'nutrition', 'pharmacology', 'extension', 'medicine', 'surgery', 'gynaecology'].forEach(k => {
        if (prefs[`lsa_${k}`]) topicSpecs.push({ section: 'lsa_subjects', key: k });
      });
    }
    if (topicSpecs.length > 0) {
      const sampledStatic = await MT_TopicStore.sampleRandomQuestionsFromSubjects(topicSpecs, Math.max(questionCount * 2, 24));
      if (sampledStatic.length > 0) buckets.push(sampledStatic);
    }

    if (buckets.length === 0) {
      showToast('⚠️ चयनित विषयों में प्रश्न उपलब्ध नहीं हैं। कृपया सेटिंग्स में कम से कम एक विषय चुनें!');
      return;
    }

    const selected = sampleAndValidateRapidQuestions(buckets, questionCount);
    if (selected.length === 0) {
      showToast('⚠️ चयनित विषयों में मान्य प्रश्न उपलब्ध नहीं हैं।');
      return;
    }

    // Generous revision time limit: 1 minute per question (10 questions -> 10 min, 20 questions -> 20 min)
    const durationMinutes = Math.max(10, selected.length);

    openQuizWorkspace({
      type: 'rapid_fire',
      subCategory: 'daily_mix',
      dateKey: null,
      title: `⚡ दैनिक रैपिड-फायर (${selected.length} प्रश्न मिक्स - ${durationMinutes} मिनट)`,
      questions: selected,
      durationMinutes: durationMinutes,
      autoStartTimer: true
    });
  }

  // ================= FOCUS STUDY MODE =================
  let isFocusModeActive = false;
  function toggleFocusStudyMode() {
    if (isFocusModeActive) {
      exitFocusStudyMode();
    } else {
      enterFocusStudyMode();
    }
  }

  function enterFocusStudyMode() {
    isFocusModeActive = true;
    document.body.classList.add('focus-mode-active');
    const btn = document.getElementById('btn-focus-mode-toggle');
    if (btn) {
      btn.classList.add('active');
      btn.textContent = '👁️ सामान्य व्यू';
    }
  }

  function exitFocusStudyMode() {
    isFocusModeActive = false;
    document.body.classList.remove('focus-mode-active');
    const btn = document.getElementById('btn-focus-mode-toggle');
    if (btn) {
      btn.classList.remove('active');
      btn.textContent = '🎯 फोकस';
    }
  }

  // ================= BOOKMARK FOLDER FILTERING =================
  const SUBJECT_QID_PREFIX_RE = /^(?:LSA_|LPM_|PHYS_|MED_|GYN_|SURG_|NUT_|PHARM_|AGB_|ANAT_|EXT_|COMP_|SCI_)/i;
  function isSubjectBookmarkItem(q) {
    if (!q) return false;
    const t = String(q.bookmarkTag || '').toLowerCase();
    if (t === 'subject' || t === 'lsa' || t === 'computer') return true;
    return Boolean(q.id && SUBJECT_QID_PREFIX_RE.test(String(q.id)));
  }

  const REVIEW_FOLDER_LABELS = {
    all: 'सभी सवाल',
    ca: 'करंट अफेयर',
    gk: 'राजस्थान जीके',
    subject: 'सब्जेक्ट',
    lsa: 'सब्जेक्ट',
    high_priority: 'महत्वपूर्ण'
  };

  function updateReviewStripInfo(tag, count) {
    const folderEl = document.getElementById('review-strip-folder');
    const countEl = document.getElementById('review-strip-count');
    const ctxType = AppState.activeContext ? AppState.activeContext.type : '';
    const prefix = ctxType === 'vault' ? '🚨 गलत सवाल' : '★ बुकमार्क';
    const label = REVIEW_FOLDER_LABELS[tag] || 'सभी सवाल';
    if (folderEl) folderEl.textContent = `${prefix} • ${label}`;
    if (countEl) countEl.textContent = `${Number(count) || 0} प्रश्न`;
  }

  let currentBookmarkFilter = 'all';
  function filterBookmarkByTag(tag) {
    currentBookmarkFilter = tag;
    document.querySelectorAll('.folder-chip').forEach(c => {
      c.classList.toggle('active', c.getAttribute('data-tag') === tag);
    });

    const isVault = AppState.activeContext && AppState.activeContext.type === 'vault';
    const allItems = isVault
      ? Object.values(AppState.wrongVault || {}).map(v => v && v.questionObj).filter(Boolean)
      : Object.values(AppState.bookmarks || {});

    let filtered = allItems;
    if (tag === 'ca') {
      filtered = allItems.filter(q => q.bookmarkTag === 'ca' || (q.id && (q.id.startsWith('NAT_') || q.id.startsWith('RAJ_CA_'))));
    } else if (tag === 'gk') {
      filtered = allItems.filter(q => !isSubjectBookmarkItem(q) && (q.bookmarkTag === 'gk' || (q.id && (q.id.startsWith('GEO_') || q.id.startsWith('HIST_') || q.id.startsWith('AC_') || q.id.startsWith('POL_')))));
    } else if (tag === 'subject' || tag === 'lsa') {
      filtered = allItems.filter(q => isSubjectBookmarkItem(q));
    } else if (tag === 'high_priority') {
      filtered = allItems.slice(0, Math.min(10, allItems.length));
    }

    updateReviewStripInfo(tag, filtered.length);

    const container = document.getElementById('workspace-mcq-list');
    if (container) {
      AppState.activeContext.questions = filtered;
      renderMcqs(container);
    }
  }


  // ================= BACKGROUND GEMINI EXPLANATION ENGINE =================
  const GEMINI_CACHE_KEY = 'mt_gemini_explanations_cache';
  let geminiExplanationCache = {};
  try {
    geminiExplanationCache = JSON.parse(localStorage.getItem(GEMINI_CACHE_KEY) || '{}');
  } catch(e) {
    geminiExplanationCache = {};
  }

  function saveGeminiExplanationCache() {
    try {
      localStorage.setItem(GEMINI_CACHE_KEY, JSON.stringify(geminiExplanationCache));
    } catch(e) {
      console.warn("Storage quota exceeded for Gemini cache:", e);
    }
  }

  // ================= TAB 4: SETTINGS =================
  
  // ================= ADMIN MODE CONTROLLER (STRICT GOOGLE VERIFICATION) =================
  function initAdminMode() {
    let isVerifiedAdmin = false;
    try {
      const prof = JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_PROFILE) || '{}');
      isVerifiedAdmin = isStrictVerifiedAdmin(prof);
      if (isVerifiedAdmin) {
        localStorage.setItem('mt_admin_mode_active', 'true');
      } else {
        localStorage.removeItem('mt_admin_mode_active');
      }
    } catch(e) {
      localStorage.removeItem('mt_admin_mode_active');
    }
    AppState.isAdminMode = isVerifiedAdmin;
  }

  function updateAdminModeUI() {
    const adminBanner = document.getElementById('admin-active-banner');
    const adminLoginEntry = document.getElementById('admin-login-menu-item');
    const adminProtectedGroup = document.getElementById('admin-only-settings-group');
    const devEmailMasked = document.getElementById('dev-email-masked');
    const devPhoneMasked = document.getElementById('dev-phone-masked');
    const devAdminControls = document.getElementById('dev-admin-controls-card');

    if (AppState.isAdminMode) {
      if (adminBanner) adminBanner.style.display = 'flex';
      if (adminLoginEntry) adminLoginEntry.style.display = 'none';
      if (adminProtectedGroup) adminProtectedGroup.style.display = 'block';
      if (devEmailMasked) devEmailMasked.textContent = 'revantrambhati@gmail.com 🛡️';
      if (devPhoneMasked) devPhoneMasked.textContent = '+91 8696663615 🛡️';
      if (devAdminControls) devAdminControls.style.display = 'block';
    } else {
      if (adminBanner) adminBanner.style.display = 'none';
      if (adminLoginEntry) adminLoginEntry.style.display = 'flex';
      if (adminProtectedGroup) adminProtectedGroup.style.display = 'none';
      if (devEmailMasked) devEmailMasked.textContent = 'revant****@gmail.com 🔒';
      if (devPhoneMasked) devPhoneMasked.textContent = '+91 8696****** 🔒';
      if (devAdminControls) devAdminControls.style.display = 'none';
    }
    syncDashboardAdminTabsVisibility();
  }

  function getResolvedAdminProfileCandidate() {
    let prof = null;
    try { prof = JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_PROFILE) || 'null'); } catch(e) {}
    const liveFb = currentFirebaseUser
      || (window.MTCloud && typeof window.MTCloud.getCurrentUser === 'function' ? window.MTCloud.getCurrentUser() : null)
      || getNativeFirebaseUserObj();
    if (liveFb && liveFb.email) {
      const liveEmail = String(liveFb.email).trim().toLowerCase();
      if (!prof || String(prof.email || '').trim().toLowerCase() !== liveEmail) {
        prof = {
          uid: liveFb.uid || '',
          displayName: liveFb.displayName || resolveGoogleDisplayName('', liveEmail),
          email: liveEmail,
          phone: (prof && String(prof.email || '').trim().toLowerCase() === liveEmail ? prof.phone : '') || '',
          photoURL: liveFb.photoURL || '',
          googleAuth: true,
          googleAuthVerified: true
        };
      } else {
        prof.googleAuth = true;
        prof.googleAuthVerified = true;
      }
    }
    return prof;
  }

  async function submitAdminLogin(explicitPhoneInputId = 'input-admin-phone') {
    const errEl = document.getElementById(explicitPhoneInputId === 'gate-admin-phone-input' ? 'gate-auth-error-msg' : 'admin-login-error');
    const phoneInput = document.getElementById(explicitPhoneInputId);
    const enteredPhone = String(phoneInput ? phoneInput.value : '').replace(/\D/g, '').slice(-10);
    const prof = getResolvedAdminProfileCandidate();

    if (enteredPhone !== ADMIN_VERIFIED_PHONE) {
      if (errEl) {
        errEl.textContent = '⚠️ पंजीकृत एडमिन मोबाइल नंबर मेल नहीं खाता। कृपया सही 10 अंकों का नंबर दर्ज करें।';
        errEl.style.display = 'block';
      }
      return;
    }

    // If ALREADY signed in via verified Google account as revantrambhati@gmail.com, unlock Admin Mode & open Members Roster immediately!
    if (prof && prof.googleAuthVerified === true && String(prof.email || '').trim().toLowerCase() === ADMIN_VERIFIED_EMAIL) {
      prof.phone = ADMIN_VERIFIED_PHONE;
      prof.role = 'admin';
      localStorage.removeItem('mt_admin_mode_manual_off');
      localStorage.setItem('mt_admin_mode_active', 'true');
      AppState.isAdminMode = true;
      await MT_SessionStore.save(prof);
      updateAuthProfileUI(prof);
      updateAdminModeUI();
      if (phoneInput) phoneInput.value = '';
      if (errEl) errEl.style.display = 'none';
      // Persist verified admin phone to Firestore immediately so future logins auto-open Admin Mode
      setTimeout(() => { saveAllUserDataToFirestore(); }, 100);
      openAdminMembersDashboard(true);
      showToast('🛡️ सत्यापित एडमिन मोड सक्रिय! सभी पंजीकृत सदस्यों की सूची खुल गई है।');
      return;
    }

    // Otherwise remember verified admin phone intent and trigger Google Sign-In for revantrambhati@gmail.com
    try {
      sessionStorage.setItem(PENDING_ADMIN_PHONE_KEY, ADMIN_VERIFIED_PHONE);
    } catch (_) {}
    if (errEl) {
      errEl.textContent = '🔐 मोबाइल नंबर सत्यापित! अब एडमिन Gmail (revantrambhati@gmail.com) चुनें — ऐप सीधे एडमिन मोड में खुलेगा।';
      errEl.style.display = 'block';
    }
    loginWithGoogle();
  }

  function logoutAdminMode() {
    AppState.isAdminMode = false;
    localStorage.removeItem('mt_admin_mode_active');
    localStorage.setItem('mt_admin_mode_manual_off', 'true');
    showToast('🔒 एडमिन मोड समाप्त। सामान्य यूज़र मोड सक्रिय।');
    updateAdminModeUI();
  }

  function renderSettingsTab() {
    updateDeveloperCardVersion();
    updateVaultBadge();
    updateBookmarksBadge();
    updateStorageStatsUI();
    renderLinkedDocsList();
  }

  function updateDeveloperCardVersion() {
    const installed = getInstalledAppVersionInfo();
    const curVer = installed.versionName;
    const curCode = installed.versionCode;
    const topBadge = document.getElementById('dev-apk-top-badge');
    if (topBadge) topBadge.textContent = `APK v${curVer}`;
    const verFull = document.getElementById('dev-apk-version-full');
    if (verFull) verFull.textContent = `v${curVer} (बिल्ड कोड: ${curCode})`;
    const verBadge = document.getElementById('dev-apk-version-badge');
    if (verBadge) verBadge.textContent = `v${curVer} (बिल्ड कोड: ${curCode})`;
  }

  function updateVaultBadge() {
    const badge = document.getElementById('vault-count-badge');
    const desc = document.getElementById('vault-latest-desc');
    const count = Object.keys(AppState.wrongVault || {}).length;
    if (badge) {
      badge.textContent = `${count} प्रश्न`;
    }
    if (desc) {
      desc.textContent = count > 0 ? `${count} कमजोर प्रश्न अभ्यास हेतु` : 'कमजोर प्रश्न री-टेस्ट';
    }
  }

  function updateBookmarksBadge() {
    const badge = document.getElementById('bookmarks-count-badge');
    const desc = document.getElementById('bookmarks-latest-desc');
    const count = Object.keys(AppState.bookmarks || {}).length;
    if (badge) {
      badge.textContent = `${count} प्रश्न`;
    }
    if (desc) {
      if (count > 0) {
        const firstKey = Object.keys(AppState.bookmarks)[0];
        const qObj = AppState.bookmarks[firstKey];
        const qTitle = (qObj && qObj.question) ? qObj.question : 'सहेजे गए प्रश्न';
        desc.textContent = qTitle.length > 28 ? qTitle.substring(0, 26) + '...' : qTitle;
      } else {
        desc.textContent = 'सहेजे गए प्रश्न रिवीज़न';
      }
    }
  }

  function updateStorageStatsUI() {
    const qCountEl = document.getElementById('stat-total-mcqs');
    const storageSizeEl = document.getElementById('stat-storage-size');

    // Count all MCQs
    let total = 0;
    if (AppState.db.national_ca && AppState.db.national_ca.dates) {
      Object.values(AppState.db.national_ca.dates).forEach(d => total += d.questions.length);
    }
    if (AppState.db.rajasthan_ca && AppState.db.rajasthan_ca.dates) {
      Object.values(AppState.db.rajasthan_ca.dates).forEach(d => total += d.questions.length);
    }
    ['geography', 'art_culture', 'history', 'polity', 'computer', 'science'].forEach(k => {
      const cat = AppState.db.rajasthan_gk && AppState.db.rajasthan_gk[k];
      if (cat && cat.chapters) cat.chapters.forEach(c => total += getChapterQuestionCount(c));
    });
    if (AppState.db.lsa_subjects) {
      Object.values(AppState.db.lsa_subjects).forEach(s => {
        if (s && s.chapters) s.chapters.forEach(c => total += getChapterQuestionCount(c));
      });
    }

    if (qCountEl) qCountEl.textContent = `${total.toLocaleString('en-IN')} MCQs`;

    // Estimate localStorage usage
    let bytes = 0;
    for (let key in localStorage) {
      if (localStorage.hasOwnProperty(key)) {
        bytes += (localStorage[key].length + key.length) * 2;
      }
    }
    const mb = (bytes / (1024 * 1024)).toFixed(2);
    if (storageSizeEl) storageSizeEl.textContent = `${mb} MB / 100% ऑफलाइन कैश`;
  }

  function renderLinkedDocsList() {
    const listEl = document.getElementById('linked-docs-tbody');
    if (!listEl) return;

    const rows = [];

    // National CA
    const nat = AppState.db.national_ca;
    let natQ = 0;
    if (nat.dates) Object.values(nat.dates).forEach(d => natQ += d.questions.length);
    rows.push({
      target: 'राष्ट्रीय अंतरराष्ट्रीय करंट अफेयर',
      url: nat.doc_url || 'डॉक्यूमेंट लिंक है',
      questions: `${natQ} MCQs`,
      status: 'सक्रिय (Pre-linked)',
      key: 'national_ca'
    });

    // Rajasthan CA
    const raj = AppState.db.rajasthan_ca;
    if (raj && raj.linked) {
      let rajQ = 0;
      if (raj.dates) Object.values(raj.dates).forEach(d => rajQ += d.questions.length);
      rows.push({
        target: 'राजस्थान करंट अफेयर',
        url: raj.doc_url || 'लिंक्ड',
        questions: `${rajQ} MCQs`,
        status: 'सक्रिय',
        key: 'rajasthan_ca'
      });
    }

    // GK
    ['geography', 'art_culture', 'history', 'polity'].forEach(k => {
      const g = AppState.db.rajasthan_gk[k];
      if (g && g.linked) {
        let q = 0;
        g.chapters.forEach(c => q += c.questions.length);
        rows.push({
          target: g.title,
          url: g.doc_url || 'लिंक्ड',
          questions: `${q} MCQs`,
          status: 'सक्रिय',
          key: `gk_${k}`
        });
      }
    });

    // LSA
    if (AppState.db.lsa_subjects) {
      Object.values(AppState.db.lsa_subjects).forEach(s => {
        if (s.linked) {
          let q = 0;
          s.chapters.forEach(c => q += c.questions.length);
          rows.push({
            target: s.title,
            url: s.doc_url || 'लिंक्ड',
            questions: `${q} MCQs`,
            status: 'सक्रिय',
            key: `lsa_${s.id}`
          });
        }
      });
    }

    let html = '';
    rows.forEach(r => {
      html += `
        <tr>
          <td style="padding: 8px 6px; border-bottom: 1px solid var(--glass-border-subtle); font-weight: 600;">${r.target}</td>
          <td style="padding: 8px 6px; border-bottom: 1px solid var(--glass-border-subtle); font-size: 12px; color: var(--text-muted);">${r.questions}</td>
          <td style="padding: 8px 6px; border-bottom: 1px solid var(--glass-border-subtle); font-size: 12px; color: var(--success); font-weight: 700;">${r.status}</td>
          <td style="padding: 8px 6px; border-bottom: 1px solid var(--glass-border-subtle); text-align: center; white-space: nowrap;">
            <button class="btn btn-secondary btn-sm" data-action="admin-sync-doc" data-key="${r.key}" title="री-सिंक करें" style="font-size: 10px; padding: 3px 6px; margin-right: 4px;">🔄</button>
            <button class="btn btn-secondary btn-sm" data-action="admin-delete-doc" data-key="${r.key}" title="लिंक हटाएं / रीसेट करें" style="font-size: 10px; padding: 3px 6px; color: #ef4444; border-color: rgba(239, 68, 68, 0.3);">🗑️</button>
          </td>
        </tr>
      `;
    });

    listEl.innerHTML = html;
  }

  // ================= QUIZ WORKSPACE CONTROLLER =================
  function updateWorkspaceHeaderInfo() {
    if (!AppState.activeContext || !AppState.activeContext.questions) return;
    const questions = AppState.activeContext.questions;
    const answersMap = getActiveAnswersMap();
    const attempted = questions.filter(q => answersMap[q.id] !== undefined).length;
    const correct = questions.filter(q => answersMap[q.id] === q.correct_index).length;

    const titleEl = document.getElementById('workspace-title');
    const subEl = document.getElementById('workspace-subtitle');
    if (titleEl) titleEl.textContent = AppState.activeContext.title;
    if (subEl) {
      if (attempted > 0) {
        subEl.textContent = `कुल ${questions.length} में से ${attempted} हल किए (${correct} सही) • RPSC / RSSB एग्जाम स्तर`;
      } else {
        subEl.textContent = `${questions.length} प्रश्न उपलब्ध • RPSC / RSSB एग्जाम स्तर`;
      }
    }
  }

  function openQuizWorkspace(context, pushHistory = true) {
    if (typeof isGuestModeActive === 'function' && isGuestModeActive()) {
      const cat = String((context && (context.category || context.subCategory || context.type || context.id)) || '').toLowerCase();
      const isCa = AppState.currentTab === 'tab-ca' || cat.includes('ca') || Boolean(context && context.dateKey);
      if (!isCa) {
        if (typeof showToast === 'function') {
          showToast('टेस्ट शुरू करने के लिए कृपया Google से साइन इन करें।', 'info');
        }
        showAuthGateStep('google');
        return;
      }
    }
    closeSettingsDrawer();
    document.body.classList.remove('special-info-reader-active');
    if (context && Array.isArray(context.questions) && context.questions.length > 1 && !context._shuffled) {
      const hasSplit = typeof context.priorSolvedSplitIndex === 'number' && context.priorSolvedSplitIndex > 0 && context.priorSolvedSplitIndex < context.questions.length;
      if (hasSplit) {
        const top = shuffleQuestionsArray(context.questions.slice(0, context.priorSolvedSplitIndex));
        const bottom = shuffleQuestionsArray(context.questions.slice(context.priorSolvedSplitIndex));
        context = Object.assign({}, context, { questions: top.concat(bottom), _shuffled: true });
      } else {
        context = Object.assign({}, context, { questions: shuffleQuestionsArray(context.questions), _shuffled: true });
      }
    }
    AppState.activeContext = context;
    AppState.examAnswers = {};
    celebratedCorrectKeys.clear();
    if (isSessionWorkspace()) {
      AppState.sessionAnswers = {};
    }
    clearInterval(AppState.examTimerId);
    clearInterval(elapsedPracticeTimerId);
    if (pushHistory) {
      try { history.pushState({ screen: 'workspace' }, ''); } catch(e) {}
    }

    // Hide other views and show workspace cleanly
    document.querySelectorAll('.view-section').forEach(v => {
      v.classList.remove('active');
      v.style.display = '';
    });
    if (DOM.viewWorkspace) {
      DOM.viewWorkspace.style.display = '';
      DOM.viewWorkspace.classList.add('active');
    }
    const bf = document.getElementById('workspace-bookmark-filters');
    const isCleanReviewMode = Boolean(context && (context.type === 'bookmarks' || context.type === 'vault'));
    if (bf) {
      if (isCleanReviewMode) {
        bf.style.display = 'flex';
        currentBookmarkFilter = 'all';
        bf.querySelectorAll('.folder-chip').forEach(c => {
          c.classList.toggle('active', c.getAttribute('data-tag') === 'all');
        });
      } else {
        bf.style.display = 'none';
      }
    }
    window.scrollTo(0, 0);

    enterFocusStudyMode();
    updateWorkspaceHeaderInfo();

    setQuizView('mcq', true);
    setQuizMode('practice', true);

    const timerBar = document.getElementById('exam-timer-bar');
    if (timerBar) {
      timerBar.style.display = 'flex';
      timerBar.classList.toggle('is-review-mode', isCleanReviewMode);
      const stripLeft = timerBar.querySelector('.strip-left');
      const stripMetrics = timerBar.querySelector('.strip-metrics');
      const reviewInfo = document.getElementById('review-strip-info');
      if (stripLeft) stripLeft.style.display = isCleanReviewMode ? 'none' : '';
      if (stripMetrics) stripMetrics.style.display = isCleanReviewMode ? 'none' : '';
      if (reviewInfo) reviewInfo.style.display = isCleanReviewMode ? 'flex' : 'none';
      if (isCleanReviewMode) {
        updateReviewStripInfo('all', (context.questions || []).length);
      }
    }

    if (isCleanReviewMode) {
      // No timer / score tracking in Bookmarks or Wrong Questions review
    } else if (context && (context.autoStartTimer || context.durationMinutes)) {
      const durationSec = (context.durationMinutes || (context.questions.length === 10 ? 5 : 10)) * 60;
      const label = context.type === 'custom_test'
        ? `📝 कस्टम टेस्ट (${context.durationMinutes} मिनट)`
        : `⚡ रैपिड टेस्ट (${context.durationMinutes || 5} मिनट)`;
      startTimerBar(durationSec, label);
    } else {
      startElapsedPracticeTimer();
    }

    renderQuizContent();
  }

  function setQuizView(view, skipRender = false) {
    AppState.quizView = view;
    document.querySelectorAll('[data-action="switch-quiz-view"]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-view') === view);
    });
    if (!skipRender) renderQuizContent();
  }

  function setQuizMode(mode, skipRender = false) {
    AppState.quizMode = mode;
    document.querySelectorAll('[data-action="switch-quiz-mode"]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
    });

    const timerBar = document.getElementById('exam-timer-bar');
    const examPalette = document.getElementById('exam-palette-container');
    const examSubmitBtn = document.getElementById('btn-submit-exam');

    if (mode === 'exam') {
      if (examPalette) examPalette.style.display = 'block';
      if (examSubmitBtn) examSubmitBtn.style.display = 'flex';

      // Maintain live ticking countdown across mode toggles
      if (AppState.examTimerId && AppState.examTimeRemaining > 0) {
        const labelEl = document.getElementById('timer-bar-label');
        if (labelEl) labelEl.textContent = 'RPSC / RSSB: +2 सही | -0.67 निगेटिव (1/3)';
        updateTimerBarDisplay();
      } else {
        const duration = (AppState.activeContext && AppState.activeContext.durationMinutes)
          ? AppState.activeContext.durationMinutes * 60
          : (AppState.activeContext?.questions?.length || 10) * 60;
        startTimerBar(duration, 'RPSC / RSSB: +2 सही | -0.67 निगेटिव (1/3)');
      }
    } else {
      if (examPalette) examPalette.style.display = 'none';
      if (examSubmitBtn) examSubmitBtn.style.display = 'none';

      // Keep active timer running smoothly in practice mode for rapid fire / timed quizzes
      if (AppState.activeContext?.autoStartTimer || (AppState.examTimerId && AppState.examTimeRemaining > 0)) {
        const labelEl = document.getElementById('timer-bar-label');
        if (labelEl && AppState.activeContext?.durationMinutes) {
          labelEl.textContent = `⚡ रैपिड टेस्ट (${AppState.activeContext.durationMinutes} मिनट)`;
        }
        updateTimerBarDisplay();
      } else {
        startElapsedPracticeTimer();
      }
    }

    updateTestStripScore();
    if (!skipRender) renderQuizContent();
  }

  function startExamTimer() {
    clearInterval(AppState.examTimerId);
    clearInterval(elapsedPracticeTimerId);
    AppState.examTimerId = null;
    elapsedPracticeTimerId = null;
    const totalQ = AppState.activeContext.questions.length;
    // 60 seconds per question
    AppState.examTimeRemaining = totalQ * 60;
    activeTimerMode = 'legacy_exam';
    timerPausedByBg = false;
    updateTimerDisplay();
    startLegacyExamInterval();
  }

  function updateTimerDisplay() {
    const timerEl = document.getElementById('exam-timer-text');
    if (!timerEl) return;
    const mins = Math.floor(AppState.examTimeRemaining / 60);
    const secs = AppState.examTimeRemaining % 60;
    timerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function renderQuizContent() {
    const mcqContainer = document.getElementById('workspace-mcq-list');
    const onelinerContainer = document.getElementById('workspace-oneliner-list');

    if (AppState.quizView === 'oneliner') {
      if (mcqContainer) {
        mcqContainer._mtRenderToken = (mcqContainer._mtRenderToken || 0) + 1;
        mcqContainer.innerHTML = '';
        mcqContainer.style.display = 'none';
      }
      onelinerContainer.style.display = 'block';
      renderOneLiners(onelinerContainer);
    } else {
      if (onelinerContainer) {
        onelinerContainer._mtOneLinerToken = (onelinerContainer._mtOneLinerToken || 0) + 1;
        onelinerContainer.innerHTML = '';
        onelinerContainer.style.display = 'none';
      }
      mcqContainer.style.display = 'block';
      renderMcqs(mcqContainer);
    }

    if (AppState.quizMode === 'exam') {
      renderExamPalette();
    }
  }

  function cleanNoteText(text) {
    if (!text) return '';
    let cleaned = String(text).trim();
    // Repeatedly strip redundant leading prefixes like "नोट:", "सही उत्तर:", "उत्तर:", "Note:", "Correct Answer:", "Ans:"
    let prev = '';
    while (cleaned && cleaned !== prev) {
      prev = cleaned;
      cleaned = cleaned
        .replace(/^(?:[✅✓👉🔹🔸•\s]*)(?:\*{1,2}\s*(?:नोट्स?|Notes?(?:\s+tab[-_\w]*)?)\s*[:：\-–—]\s*\*{1,2}\s*|(?:नोट्स?|Notes?(?:\s+tab[-_\w]*)?)\s*[:：\-–—]\s*)/i, '')
        .replace(/^(?:[✅✓👉🔹🔸•\s]*)(?:\*{1,2}\s*(?:सही\s*उत्तर|उत्तर|Correct\s*Answer|Answer|Ans)\s*[:：\-–—।]\s*\*{1,2}\s*|(?:सही\s*उत्तर|उत्तर|Correct\s*Answer|Answer|Ans)\s*[:：\-–—।]\s*)/i, '')
        .replace(/^अध्याय[-–—\s]*[\d०-९]+(?:\s*'[^']*')?(?:\s*तालिका)?\s*[—–\-:：]\s*/i, '')
        .trim();
    }
    return cleaned;
  }

  function normalizeNoteCompareKey(str) {
    return String(str || '')
      .replace(/^नोट\s*[:：]\s*/i, '')
      .replace(/^Note\s*[:：]\s*/i, '')
      .replace(/^(?:सही\s*)?उत्तर\s*[:：\-–—]\s*/i, '')
      .replace(/^[•▪➤→\-\*]+\s*/, '')
      .replace(/[।.,;:!?'"`()\[\]{}\-–—\s]+/g, '')
      .toLowerCase();
  }

  function getQuestionFullNote(q) {
    if (!q) return '';
    const sources = [];
    const note = (q.note || '').trim();
    const expl = (q.explanation || '').trim();
    const detailed = (q.detailed_solution || q.desc || q.details || '').trim();

    // Order richest / primary sources first
    const primary = [note, expl, detailed].filter(Boolean).sort((a, b) => b.length - a.length);
    primary.forEach(src => sources.push(src));

    const extraRaw = q.extra_info || q.extraInfo || q.extra_facts || q.extraFacts;
    if (extraRaw) {
      if (Array.isArray(extraRaw)) {
        extraRaw.forEach(item => { if (item) sources.push(String(item)); });
      } else {
        sources.push(String(extraRaw));
      }
    }

    const uniqueLines = [];
    const seenKeys = [];

    sources.forEach(src => {
      const cleaned = cleanNoteText(src);
      if (!cleaned) return;
      const splitLines = cleaned
        .replace(/\r\n/g, '\n')
        .replace(NOTE_INLINE_EXTRA_SPLIT_RE, '\n')
        .split('\n')
        .map(l => l.replace(/^[ \t]*(?:[•▪➤→\-]+|\*(?!\*))[ \t]*/, '').trim())
        .filter(Boolean);

      splitLines.forEach(line => {
        const key = normalizeNoteCompareKey(line);
        if (!key) return;
        const alreadyCovered = seenKeys.some(existingKey =>
          existingKey === key ||
          (key.length >= 12 && existingKey.includes(key)) ||
          (existingKey.length >= 12 && key.includes(existingKey) && existingKey.length >= key.length - 4)
        );
        if (!alreadyCovered) {
          // If this line is strictly a richer superset of an earlier shorter line, replace the earlier one
          const supersetIdx = seenKeys.findIndex(existingKey => existingKey.length >= 8 && key.includes(existingKey));
          if (supersetIdx !== -1 && line.length > uniqueLines[supersetIdx].length) {
            uniqueLines[supersetIdx] = line;
            seenKeys[supersetIdx] = key;
          } else {
            uniqueLines.push(line);
            seenKeys.push(key);
          }
        }
      });
    });

    return uniqueLines.join('\n').trim();
  }

  const NOTE_SECTION_WRAPPER_LABELS = 'संबंधित\\s*तथ्य|अन्य\\s*महत्वपूर्ण\\s*तथ्य|अतिरिक्त\\s*जानकारी|अतिरिक्त\\s*तथ्य|महत्वपूर्ण\\s*तथ्य|प्रमुख\\s*तथ्य|मुख्य\\s*तथ्य|सही\\s*तथ्य|प्रमुख\\s*बिंदु|मुख्य\\s*बिंदु|विवरण|व्याख्या|ऐतिहासिक\\s*संदर्भ|संस्थान\\s*पृष्ठभूमि|पृष्ठभूमि|अन्य\\s*प्रमुख\\s*पुरस्कार';
  const NOTE_INLINE_EXTRA_SPLIT_RE = new RegExp(
    `(?<=[।\\.!?])\\s+(?=(?:${NOTE_SECTION_WRAPPER_LABELS}|गलत\\s*होने\\s*का\\s*कारण|कथन\\s*\\d+\\s*गलत\\s*क्यों\\s*है\\??|निर्माणकर्ता|संस्थापक|स्थापना|स्थान|स्थित|जिला|मुख्यालय|राजधानी|विशेषता|विशेषताएं|विशेषताएँ|विशेष|तकनीकी\\s*विशेषताएं|मार्ग\\s*एवं\\s*प्रमुख\\s*स्टेशन|उद्देश्य|महत्व|उपनाम|अन्य\\s*नाम|लक्षण|उपचार|रोगकारक|प्रकार|उदाहरण|स्रोत|प्रभाव|परिणाम|थीम|उद्घाटन|अध्यक्ष|खोज\\s*का\\s*क्षेत्र|कार्यकाल|विस्तार|संरचना)\\s*[:：—–])`,
    'g'
  );
  const NOTE_SECTION_WRAPPER_PREFIX_RE = new RegExp(`^(${NOTE_SECTION_WRAPPER_LABELS})\\s*[:：—–]\\s*([\\s\\S]+)$`);
  const NOTE_STANDALONE_HEADING_RE = /^([A-Za-z0-9\u0900-\u097F\s\/()\-–—&.,?]{2,52})\s*[:：]\s*[।.]*$/;
  const NOTE_LABEL_PREFIX_RE = /^((?:\([ivx\d]+\)\s*)?[A-Za-z0-9\u0900-\u097F\s\/()\-–&.,?]{2,58})\s*[:：]\s*([\s\S]+)$/;
  const DEVANAGARI_CHAR_RE = /[\u0900-\u097F]/;
  const VIV_INLINE_HIGHLIGHT_RE = /(&quot;[^&\n]{2,56}&quot;|“[^”\n]{2,56}”|‘[^’\n]{2,56}’|'(?:[^'\n]|(?<=[A-Za-z])'[A-Za-z]){2,64}')|((?:प्रथम|पहला|पहली|शीर्ष|सर्वश्रेष्ठ)\s+(?:स्थान|महिला|व्यक्ति|राज्य|देश|विजेता|जिला|क्रम|पुरस्कार)|(?:स्वर्ण|रजत|कांस्य)\s+पदक(?:ों)?)|(\d{1,2}\s+(?:जनवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|अक्तूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर)\s+\d{4}|\d[\d,]*(?:\.\d+)?\s*(?:वां|वाँ|वें|वीं)(?:\s+स्थान)?|₹\s*\d[\d,.]*(?:\s*(?:करोड़ों?|लाखों?|हजारों?|अरब|रुपये))?|\d[\d,]*(?:\.\d+)?(?:\s*[-–—]\s*\d[\d,]*(?:\.\d+)?)?\s*(?:वर्ग\s*(?:किमी|किलोमीटर|कि\.मी\.?)|कि\.मी\.?|%|प्रतिशत|वर्षों?|सालों?|दिनों?|महीनों?|किमी|किलोमीटर|मीटर|मिमी|सेमी|हेक्टेयर|मेगावाट|गीगावाट|करोड़ों?|लाखों?|हजारों?|देशों?|जिलों?|°\s*[CF])|\d{1,3}°\d{1,2}['′]?(?:\d{1,2}["″]?)?|NH-\d+[A-Z]?)/g;

  function formatNoteRichText(rawStr, maxHighlights = 3) {
    if (!rawStr) return '';
    // Normalize stray spaces before punctuation (e.g., "1-2% ," -> "1-2%,")
    const normalized = String(rawStr).replace(/\s+([,।;])/g, '$1');
    // 1. Escape raw HTML first for safety, then apply lightweight markdown bold/italic (and strip any stray unpaired **)
    let html = escapeHtml(normalized)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*\*/g, '')
      .replace(/\*([^*\n]+?)\*/g, '<em>$1</em>')
      .replace(/\n/g, '<br>');

    // 2. Apply tasteful, capped inline highlights ONLY on plain text outside HTML tags
    let highlightCount = 0;
    let insideFormatTag = 0;
    const parts = html.split(/(<[^>]+>)/g);

    return parts.map(part => {
      if (!part) return '';
      if (part.startsWith('<') && part.endsWith('>')) {
        if (/^<(?:strong|em|span)\b/i.test(part)) insideFormatTag++;
        else if (/^<\/(?:strong|em|span)>/i.test(part)) insideFormatTag = Math.max(0, insideFormatTag - 1);
        return part;
      }
      if (insideFormatTag > 0 || highlightCount >= maxHighlights) return part;

      return part.replace(VIV_INLINE_HIGHLIGHT_RE, (match, quotedTitle, mintPhrase, amberMetric, offset, fullStr) => {
        if (highlightCount >= maxHighlights) return match;
        const prevChar = offset > 0 ? fullStr[offset - 1] : '';
        const nextChar = (offset + match.length) < fullStr.length ? fullStr[offset + match.length] : '';

        if (quotedTitle) {
          // Avoid matching apostrophes inside contractions or coordinates like 23°03'
          if (quotedTitle.startsWith("'") && prevChar && /[A-Za-z0-9°\u0900-\u097F]/.test(prevChar)) {
            return match;
          }
          highlightCount++;
          return `<span class="viv-hl viv-hl-indigo">${quotedTitle}</span>`;
        }
        if (mintPhrase) {
          // Never split a Devanagari word or detach a combining matra (prevents broken dotted-circle "◌ों"!)
          if ((prevChar && DEVANAGARI_CHAR_RE.test(prevChar)) || (nextChar && DEVANAGARI_CHAR_RE.test(nextChar))) {
            return match;
          }
          highlightCount++;
          return `<span class="viv-hl viv-hl-mint">${mintPhrase}</span>`;
        }
        if (amberMetric) {
          // Never split inside an existing number or detach a Devanagari matra
          if ((prevChar && /[\d,.]/.test(prevChar)) || (nextChar && DEVANAGARI_CHAR_RE.test(nextChar))) {
            return match;
          }
          highlightCount++;
          return `<span class="viv-hl viv-hl-amber">${amberMetric}</span>`;
        }
        return match;
      });
    }).join('');
  }

  function splitPipesOutsideParens(str) {
    const out = [];
    let buf = '';
    let depth = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '(' || ch === '[') depth++;
      else if ((ch === ')' || ch === ']') && depth > 0) depth--;
      if (depth === 0 && ch === '|') {
        if (buf.trim()) out.push(buf.trim());
        buf = '';
      } else {
        buf += ch;
      }
    }
    if (buf.trim()) out.push(buf.trim());
    return out;
  }

  function splitSemicolonLabelPairs(line) {
    if (!line || !line.includes(';')) return [line];
    // Split ONLY at "; " when the following segment starts with a distinct "Label:" prefix
    const parts = [];
    let rest = line;
    const semiLabelRe = /;\s+(?=(?:\([ivx\d]+\)\s*)?[A-Za-z0-9\u0900-\u097F\s\/()\-–&]{2,48}\s*[:：]\s*\S)/g;
    let lastIdx = 0;
    let m;
    while ((m = semiLabelRe.exec(rest)) !== null) {
      // Ensure we are not inside parentheses
      const before = rest.slice(lastIdx, m.index);
      const opens = (before.match(/\(/g) || []).length;
      const closes = (before.match(/\)/g) || []).length;
      if (opens !== closes) continue;
      if (before.trim()) parts.push(before.trim());
      lastIdx = m.index + m[0].length;
    }
    const tail = rest.slice(lastIdx).trim();
    if (tail) parts.push(tail);
    return parts.length > 0 ? parts : [line];
  }

  function splitTopLevelListItems(str) {
    // Splits comma-separated and " तथा " / " एवं " separated items OUTSIDE parentheses/brackets
    const rawItems = [];
    let buf = '';
    let depth = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '(' || ch === '[') depth++;
      else if ((ch === ')' || ch === ']') && depth > 0) depth--;
      if (depth === 0 && (ch === ',' || ch === '،')) {
        if (buf.trim()) rawItems.push(buf.trim());
        buf = '';
      } else {
        buf += ch;
      }
    }
    if (buf.trim()) rawItems.push(buf.trim());

    // Further split final/top-level segments on " तथा " or " एवं " (only when outside parentheses)
    const finalItems = [];
    rawItems.forEach((seg) => {
      let cur = '';
      let d = 0;
      let i = 0;
      while (i < seg.length) {
        const ch = seg[i];
        if (ch === '(' || ch === '[') d++;
        else if ((ch === ')' || ch === ']') && d > 0) d--;
        if (d === 0) {
          const slice = seg.slice(i);
          const conj = slice.match(/^\s+(?:तथा|एवं)\s+/);
          if (conj && cur.trim().length >= 8) {
            finalItems.push(cur.trim());
            cur = '';
            i += conj[0].length;
            continue;
          }
        }
        cur += ch;
        i++;
      }
      if (cur.trim()) finalItems.push(cur.trim());
    });
    return finalItems;
  }

  function splitLongVivaranToSubPoints(text) {
    // Keep विवरण sentences intact so numbers (e.g. 2,300) and Hindi clauses are never mangled at commas.
    return null;
    const clean = String(text || '').trim();
    if (clean.length < 90) return null;

    // Case A: Multi-sentence dense block separated by Hindi danda "। " (2+ distinct sentences)
    const sentences = clean.split(/(?<=।)\s+(?=[^\s])/).map(s => s.trim()).filter(Boolean);
    if (sentences.length >= 2 && sentences.every(s => s.length >= 20)) {
      // Check if the first sentence itself is an enumerated list; if just plain 2-4 sentences, return them as clean sub-points
      return { leadIn: '', subPoints: sentences };
    }

    // Case B: Enumerated comma / parenthetical list inside a single sentence
    // Example: "इन 4 स्वर्ण पदकों में 1 किमी व्यक्तिगत टाइम ट्रायल (लोकेश चौधरी), 1 किमी टीम स्पर्धा (...), ... तथा व्यक्तिगत स्प्रिंट (विकास खर्रा) शामिल रहे।"
    const leadMatch = clean.match(/^(.{8,68}?(?:में|जिसमें|इसमें|अंतर्गत|निम्नलिखित\s*हैं|निम्न\s*हैं))\s+([\s\S]+)$/);
    const leadIn = leadMatch ? leadMatch[1].trim() : '';
    let body = leadMatch ? leadMatch[2].trim() : clean;
    body = body.replace(/\s+(?:शामिल\s*(?:रहे|हैं|थे|किए\s*गए|हुए)|प्रमुख\s*हैं|प्रदान\s*किए\s*गए|जीते\s*गए|चुने\s*गए|दिए\s*गए|रखे\s*गए)[।.]*$/, '').trim();
    body = body.replace(/[।.]+$/, '').trim();

    const items = splitTopLevelListItems(body).map(x => x.replace(/^[,\s]+|[,\s।.]+$/g, '').trim()).filter(x => x.length >= 6);
    const parenItemCount = items.filter(x => /\([^)]{2,}\)/.test(x)).length;
    if ((items.length >= 3 && (leadIn || parenItemCount >= 2)) || (items.length >= 2 && parenItemCount >= 2)) {
      return {
        leadIn: leadIn ? `${leadIn}:` : '',
        subPoints: items
      };
    }

    return null;
  }

  function formatNoteBoxInnerHtml(rawNoteText) {
    const cleaned = cleanNoteText(rawNoteText);
    if (!cleaned) return '';

    // 1. Split explicit newlines and inline section/label transitions
    const stage1 = cleaned
      .replace(/\r\n/g, '\n')
      .replace(NOTE_INLINE_EXTRA_SPLIT_RE, '\n')
      .split('\n')
      .map(l => cleanNoteText(l.replace(/^[ \t]*[\*•▪➤→\-]+[ \t]*/, '').trim()))
      .filter(Boolean);

    // 2. Expand structured patterns: "Title — Label: Value", section wrapper prefixes, pipes "|", and semicolon label pairs
    const structuredLines = [];
    stage1.forEach((rawLine, lineIdx) => {
      let working = rawLine;

      // On the first line, detect "Heading — SubLabel: Details" or "Heading — (i) Item" (supporting English parens in Heading)
      if (lineIdx === 0) {
        const emMatch = working.match(/^([^।:\n]{4,78}?)\s+[—–]\s+([\s\S]+)$/);
        if (emMatch) {
          const leftHead = emMatch[1].trim();
          const rightBody = emMatch[2].trim();
          const leftBalanced = (leftHead.match(/\(/g) || []).length === (leftHead.match(/\)/g) || []).length;
          const rightIsStructured = NOTE_LABEL_PREFIX_RE.test(rightBody) || /^\([ivx\d]+\)\s+/.test(rightBody);
          if (leftBalanced && rightIsStructured && leftHead.length >= 4) {
            structuredLines.push({ type: 'main', text: leftHead });
            working = rightBody;
          }
        }
      }

      // Check for section wrapper prefix like "सही तथ्य: A | B | C" or "विवरण: ..."
      const wrapMatch = working.match(NOTE_SECTION_WRAPPER_PREFIX_RE);
      if (wrapMatch) {
        const headingLabel = wrapMatch[1].trim();
        const afterHeading = wrapMatch[2].trim();
        const pipeParts = splitPipesOutsideParens(afterHeading);
        const firstIsLabeled = pipeParts.length > 1 || NOTE_LABEL_PREFIX_RE.test(pipeParts[0]) || /^\([ivx\d]+\)\s+/.test(pipeParts[0]);
        if (firstIsLabeled || pipeParts.length > 1) {
          structuredLines.push({ type: 'heading', text: headingLabel });
          pipeParts.forEach(p => {
            splitSemicolonLabelPairs(p).forEach(sp => {
              const t = sp.trim();
              if (t && !NOTE_STANDALONE_HEADING_RE.test(t)) {
                structuredLines.push({ type: 'item', text: t });
              }
            });
          });
          return;
        }
        // Single plain-text section like "विवरण: इन 4 स्वर्ण पदकों में ..."
        structuredLines.push({ type: 'item', text: `${headingLabel}: ${afterHeading}` });
        return;
      }

      // Split any top-level pipe-separated items ("A | B | C")
      const pipeParts = splitPipesOutsideParens(working);
      pipeParts.forEach((part, pIdx) => {
        const subParts = splitSemicolonLabelPairs(part);
        subParts.forEach((sp, sIdx) => {
          const t = sp.trim();
          if (!t) return;
          // Skip dangling empty stub headings like "प्रमुख उप-शाखाएँ:।" at the end of pipes
          if (NOTE_STANDALONE_HEADING_RE.test(t) && pIdx === pipeParts.length - 1 && lineIdx === stage1.length - 1) {
            return;
          }
          if (structuredLines.length === 0 && pIdx === 0 && sIdx === 0) {
            structuredLines.push({ type: 'main', text: t });
          } else if (NOTE_STANDALONE_HEADING_RE.test(t)) {
            structuredLines.push({ type: 'heading', text: t.replace(/[:：\s।.]+$/, '').trim() });
          } else {
            structuredLines.push({ type: 'item', text: t });
          }
        });
      });
    });

    if (structuredLines.length === 0) return '';

    // 3. If everything ended up as ONE long multi-sentence paragraph (> 140 chars), split sentence 1 as summary + rest as clean bullets
    if (structuredLines.length === 1 && structuredLines[0].type === 'main' && structuredLines[0].text.length > 140) {
      const single = structuredLines[0].text;
      const sentences = single.split(/(?<=।)\s+(?=[^\s])/).map(s => s.trim()).filter(Boolean);
      if (sentences.length >= 2 && sentences[0].length >= 20 && sentences[0].length <= 165) {
        structuredLines.length = 0;
        structuredLines.push({ type: 'main', text: sentences[0] });
        sentences.slice(1).forEach(s => {
          if (s.length >= 8) structuredLines.push({ type: 'item', text: s });
        });
      }
    }

    // Remove trailing orphan heading with no items after it
    while (structuredLines.length > 1 && structuredLines[structuredLines.length - 1].type === 'heading') {
      structuredLines.pop();
    }

    const mainEntry = structuredLines[0];
    const extraEntries = structuredLines.slice(1);
    const hasDetails = extraEntries.length > 0;

    // Render clean editorial header + structured point-wise list (no clunky nested card-in-card borders)
    let html = `<div class="note-main-line${hasDetails ? ' has-details' : ''}"><span class="note-badge-label">नोट</span><span class="note-main-text">${formatNoteRichText(mainEntry.text, hasDetails ? 2 : 3)}</span></div>`;

    if (hasDetails) {
      html += `<div class="note-extra-list">`;
      extraEntries.forEach(entry => {
        if (entry.type === 'heading') {
          html += `<div class="note-section-heading">${escapeHtml(entry.text)}</div>`;
          return;
        }
        const line = entry.text;
        const labelMatch = line.match(NOTE_LABEL_PREFIX_RE);
        if (labelMatch) {
          const lbl = labelMatch[1].trim();
          const val = labelMatch[2].trim();
          const broken = splitLongVivaranToSubPoints(val);
          if (broken) {
            html += `<div class="note-extra-item has-label has-subpoints">`;
            html += `<div class="note-item-head"><span class="note-extra-label">${escapeHtml(lbl)}:</span>${broken.leadIn ? ` <span class="note-sub-lead">${formatNoteRichText(broken.leadIn, 2)}</span>` : ''}</div>`;
            html += `<ul class="note-subpoints">`;
            broken.subPoints.forEach((sp, spIdx) => {
              html += `<li><span class="note-sub-num">${spIdx + 1}.</span><span class="note-sub-text">${formatNoteRichText(sp, 2)}</span></li>`;
            });
            html += `</ul></div>`;
          } else {
            html += `<div class="note-extra-item has-label"><span class="note-extra-label">${escapeHtml(lbl)}:</span> <span class="note-extra-text">${formatNoteRichText(val, 3)}</span></div>`;
          }
        } else {
          const broken = splitLongVivaranToSubPoints(line);
          if (broken) {
            html += `<div class="note-extra-item has-subpoints">`;
            if (broken.leadIn) {
              html += `<div class="note-item-head"><span class="note-sub-lead">${formatNoteRichText(broken.leadIn, 2)}</span></div>`;
            }
            html += `<ul class="note-subpoints">`;
            broken.subPoints.forEach((sp, spIdx) => {
              html += `<li><span class="note-sub-num">${spIdx + 1}.</span><span class="note-sub-text">${formatNoteRichText(sp, 2)}</span></li>`;
            });
            html += `</ul></div>`;
          } else {
            html += `<div class="note-extra-item"><span class="note-extra-text">${formatNoteRichText(line, 3)}</span></div>`;
          }
        }
      });
      html += `</div>`;
    }

    return html;
  }

  function buildMcqCardHtml(qItem, idx, totalCount, answersMap, isPractice, optionLabels) {
    const q = validateAndRepairQuestion(qItem) || qItem;
    const qNum = idx + 1;
    const isBookmarked = !!AppState.bookmarks[q.id];
    const selectedIdx = answersMap[q.id];
    const hasAnswered = (selectedIdx !== undefined);

    let html = `
      <div class="mcq-card" id="card-${q.id}">
        <div class="mcq-q-header">
          <span class="mcq-num-badge">प्रश्न ${qNum} / ${totalCount}</span>
          <div style="display: flex; gap: 8px; align-items: center;">
            <button class="mcq-share-btn" 
                    data-action="share-whatsapp-question" 
                    data-qid="${q.id}" 
                    title="व्हाट्सएप पर शेयर करें">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align: middle;">
                <circle cx="18" cy="5" r="3"></circle>
                <circle cx="6" cy="12" r="3"></circle>
                <circle cx="18" cy="19" r="3"></circle>
                <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
                <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
              </svg>
            </button>
            <button class="mcq-bookmark-btn ${isBookmarked ? 'bookmarked' : ''}" 
                    data-action="toggle-bookmark" 
                    data-qid="${q.id}" 
                    title="बुकमार्क करें">
              ${isBookmarked ? '★' : '☆'}
            </button>
          </div>
        </div>

        <div class="mcq-question-text">${formatQuestionHtml(q.question)}</div>

        <div class="mcq-options-list">
    `;

    const displayOpts = [...(q.options || []).slice(0, 4), 'अनुत्तरित प्रश्न'];
    const safeCorrectIdx = getSafeCorrectIndex(q);
    const safeSelectedIdx = hasAnswered ? Number(selectedIdx) : -1;

    for (let optIdx = 0; optIdx < displayOpts.length; optIdx++) {
      const opt = displayOpts[optIdx];
      const isOptE = (optIdx === 4);
      let optClass = isOptE ? 'option-item option-e-choice' : 'option-item';

      if (isPractice && hasAnswered) {
        if (!isOptE && optIdx === safeCorrectIdx) {
          optClass += ' correct';
        } else if (isOptE && safeSelectedIdx === 4) {
          optClass += ' skipped-e';
        } else if (!isOptE && optIdx === safeSelectedIdx) {
          optClass += ' incorrect';
        }
      } else if (!isPractice && safeSelectedIdx === optIdx) {
        optClass += ' selected-exam';
      }

      html += `
        <div class="${optClass}" 
             data-action="select-option" 
             data-qid="${q.id}" 
             data-opt-idx="${optIdx}" 
             data-q-idx="${idx}">
          <div class="option-label-circle">${optionLabels[optIdx]}</div>
          <div class="option-text">${opt}</div>
        </div>
      `;
    }

    html += `</div>`; // .mcq-options-list

    if (isPractice && hasAnswered) {
      const noteText = getQuestionFullNote(q);
      if (noteText) {
        html += `
          <div class="note-box">
            ${formatNoteBoxInnerHtml(noteText)}
          </div>
        `;
      }
    }

    html += `</div>`; // .mcq-card
    return html;
  }

  // Progressive Scroll-Based Batch Renderer (keeps DOM small on Android WebView so 150-500 Q chapters never OOM-crash!)
  let _activeQuizScrollLoader = null;
  let _quizScrollListenerBound = false;

  function bindQuizProgressiveScrollListener() {
    if (_quizScrollListenerBound) return;
    _quizScrollListenerBound = true;
    let scrollTicking = false;
    window.addEventListener('scroll', () => {
      if (!_activeQuizScrollLoader || scrollTicking) return;
      scrollTicking = true;
      requestAnimationFrame(() => {
        scrollTicking = false;
        if (!_activeQuizScrollLoader) return;
        const docHeight = document.documentElement.scrollHeight || document.body.scrollHeight || 0;
        const scrollBottom = (window.scrollY || window.pageYOffset || 0) + window.innerHeight;
        if (docHeight - scrollBottom < 1400) {
          _activeQuizScrollLoader();
        }
      });
    }, { passive: true });
  }

  function ensureQuestionRenderedInDom(targetQId) {
    const mcqContainer = document.getElementById('workspace-mcq-list');
    if (!mcqContainer || !targetQId) return null;
    let card = document.getElementById(`card-${targetQId}`);
    if (card) return card;
    if (typeof mcqContainer._mtExpandToQId === 'function') {
      mcqContainer._mtExpandToQId(targetQId);
      card = document.getElementById(`card-${targetQId}`);
    }
    return card;
  }

  function renderMcqs(container) {
    const questions = AppState.activeContext.questions;
    const renderToken = (container._mtRenderToken || 0) + 1;
    container._mtRenderToken = renderToken;
    container._mtExpandToQId = null;
    _activeQuizScrollLoader = null;

    if (!questions || questions.length === 0) {
      container.innerHTML = `
        <div class="empty-state-box">
          <span class="empty-icon">📝</span>
          <h4>कोई प्रश्न नहीं मिला</h4>
          <p>इस श्रेणी या तारीख के लिए अभी प्रश्न उपलब्ध नहीं हैं।</p>
        </div>
      `;
      return;
    }

    const optionLabels = ['(A)', '(B)', '(C)', '(D)', '(E)'];
    const answersMap = getActiveAnswersMap();
    const isPractice = (AppState.quizMode === 'practice');
    const totalCount = questions.length;
    const splitIdx = Number(AppState.activeContext.priorSolvedSplitIndex ?? -1);
    const priorSolvedCount = Number(AppState.activeContext.priorSolvedCount || 0);
    const BATCH_SIZE = 25;
    let renderedCount = 0;

    const buildRangeHtml = (fromIdx, toIdx) => {
      let chunk = '';
      for (let idx = fromIdx; idx < toIdx; idx++) {
        if (splitIdx > 0 && idx === splitIdx) {
          chunk += `
            <div class="solved-section-divider" role="separator">
              <span>✓ पहले हल किए गए प्रश्न (${priorSolvedCount})</span>
            </div>
          `;
        }
        chunk += buildMcqCardHtml(questions[idx], idx, totalCount, answersMap, isPractice, optionLabels);
      }
      return chunk;
    };

    const initialEnd = Math.min(totalCount, BATCH_SIZE);
    container.innerHTML = buildRangeHtml(0, initialEnd);
    renderedCount = initialEnd;

    if (renderedCount < totalCount) {
      const appendNextBatch = (targetMinCount = 0) => {
        if (container._mtRenderToken !== renderToken || renderedCount >= totalCount) {
          _activeQuizScrollLoader = null;
          return;
        }
        const nextEnd = Math.min(totalCount, Math.max(renderedCount + BATCH_SIZE, targetMinCount));
        if (nextEnd <= renderedCount) return;
        const htmlChunk = buildRangeHtml(renderedCount, nextEnd);
        container.insertAdjacentHTML('beforeend', htmlChunk);
        renderedCount = nextEnd;
        if (renderedCount >= totalCount) {
          _activeQuizScrollLoader = null;
        }
      };

      container._mtExpandToQId = (qId) => {
        const targetIdx = questions.findIndex((q) => String(q.id) === String(qId));
        if (targetIdx >= renderedCount) {
          appendNextBatch(targetIdx + 3);
        }
      };

      _activeQuizScrollLoader = () => appendNextBatch();
      bindQuizProgressiveScrollListener();
    }
  }

  function getQuestionOneLinerText(q) {
    if (!q) return '';
    if (q.one_liner) return q.one_liner;
    const ans = Array.isArray(q.options) ? (q.options[getSafeCorrectIndex(q)] || '') : '';
    return ans ? `${q.question || ''} ➔ **${ans}**` : (q.question || '');
  }

  function buildOneLinerCardHtml(q, idx) {
    const noteText = getQuestionFullNote(q);
    return `
      <div class="oneliner-card">
        <span class="oneliner-badge">रिवीज़न बिंदु #${idx + 1}</span>
        <div class="oneliner-text">${formatMarkdown(getQuestionOneLinerText(q))}</div>
        ${noteText ? `
          <div class="note-box note-box-compact">
            ${formatNoteBoxInnerHtml(noteText)}
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderOneLiners(container) {
    const questions = AppState.activeContext.questions;
    const renderToken = (container._mtOneLinerToken || 0) + 1;
    container._mtOneLinerToken = renderToken;
    _activeQuizScrollLoader = null;

    if (!questions || questions.length === 0) {
      container.innerHTML = '';
      return;
    }

    const totalCount = questions.length;
    const BATCH_SIZE = 30;
    let renderedCount = 0;

    const buildRangeHtml = (fromIdx, toIdx) => {
      let chunk = '';
      for (let idx = fromIdx; idx < toIdx; idx++) {
        chunk += buildOneLinerCardHtml(questions[idx], idx);
      }
      return chunk;
    };

    const initialEnd = Math.min(totalCount, BATCH_SIZE);
    container.innerHTML = buildRangeHtml(0, initialEnd);
    renderedCount = initialEnd;

    if (renderedCount < totalCount) {
      const appendNextBatch = () => {
        if (container._mtOneLinerToken !== renderToken || renderedCount >= totalCount) {
          _activeQuizScrollLoader = null;
          return;
        }
        const nextEnd = Math.min(totalCount, renderedCount + BATCH_SIZE);
        container.insertAdjacentHTML('beforeend', buildRangeHtml(renderedCount, nextEnd));
        renderedCount = nextEnd;
        if (renderedCount >= totalCount) {
          _activeQuizScrollLoader = null;
        }
      };
      _activeQuizScrollLoader = appendNextBatch;
      bindQuizProgressiveScrollListener();
    }
  }

  function renderExamPalette() {
    const paletteEl = document.getElementById('exam-palette-grid');
    if (!paletteEl) return;
    const questions = AppState.activeContext.questions;
    let html = '';

    questions.forEach((q, idx) => {
      const isAnswered = (AppState.examAnswers[q.id] !== undefined);
      html += `
        <div class="palette-item ${isAnswered ? 'answered' : ''}" 
             data-action="scroll-to-question" 
             data-qid="${q.id}">
          ${idx + 1}
        </div>
      `;
    });

    paletteEl.innerHTML = html;
  }

  function updateCardUI(q, qId, optIdx, isPractice) {
    const safeCorrectIdx = getSafeCorrectIndex(q);
    const safeSelectedIdx = Number(optIdx);
    const cards = document.querySelectorAll(`[id="card-${qId}"]`);
    cards.forEach(card => {
      const optionEls = card.querySelectorAll('.option-item');
      optionEls.forEach((optEl, idx) => {
        const attrIdx = optEl.getAttribute('data-opt-idx');
        const elIdx = (attrIdx !== null && attrIdx !== '') ? Number(attrIdx) : idx;
        optEl.classList.remove('correct', 'incorrect', 'selected-exam', 'skipped-e');
        if (isPractice) {
          if (elIdx !== 4 && elIdx === safeCorrectIdx) {
            optEl.classList.add('correct');
          } else if (elIdx === 4 && safeSelectedIdx === 4) {
            optEl.classList.add('skipped-e');
          } else if (elIdx !== 4 && elIdx === safeSelectedIdx) {
            optEl.classList.add('incorrect');
          }
        } else {
          optEl.classList.toggle('selected-exam', elIdx === safeSelectedIdx);
        }
      });

      if (isPractice) {
        let noteBox = card.querySelector('.note-box');
        if (!noteBox) {
          const noteText = getQuestionFullNote(q);
          if (noteText) {
            noteBox = document.createElement('div');
            noteBox.className = 'note-box';
            noteBox.innerHTML = formatNoteBoxInnerHtml(noteText);
            card.appendChild(noteBox);
          }
        }
      }
    });
  }

  function handleOptionSelection(qId, optIdx, qIdx) {
    let q = null;
    const activeQs = AppState.activeContext && AppState.activeContext.questions;
    if (Array.isArray(activeQs)) {
      if (Number.isInteger(qIdx) && activeQs[qIdx] && activeQs[qIdx].id === qId) {
        q = activeQs[qIdx];
      } else {
        q = activeQs.find(item => item.id === qId) || null;
      }
    }
    if (!q && AppState.activeCaDateKey) {
      const catKey = AppState.currentCaCategory || 'national_ca';
      const targetObj = AppState.db[catKey] || {};
      const datesMap = targetObj.dates || {};
      const dayData = datesMap[AppState.activeCaDateKey];
      if (dayData && dayData.questions) {
        q = dayData.questions.find(item => item.id === qId) || null;
      }
    }
    if (!q || !Array.isArray(q.options) || q.options.length === 0) return;
    // Always grade against the exact repaired/sanitized question shown in renderMcqs() so options & correct_index never drift!
    q = validateAndRepairQuestion(q) || q;

    const selectedIdx = Number(optIdx);
    // Allow 0..3 (main options A-D) and 4 (mandatory RPSC 5th option: (E) अनुत्तरित प्रश्न)
    const isUnansweredE = (selectedIdx === 4);
    if (!Number.isInteger(selectedIdx) || selectedIdx < 0 || (selectedIdx >= q.options.length && !isUnansweredE)) return;
    const correctIdx = getSafeCorrectIndex(q);

    if (AppState.quizMode === 'practice') {
      const isSession = isSessionWorkspace();
      const answersMap = isSession ? AppState.sessionAnswers : AppState.practiceAnswers;

      // In practice mode, lock after first answer
      if (answersMap[qId] !== undefined) return;
      answersMap[qId] = selectedIdx;
      if (!isSession) {
        _solvedInCurrentLaunch.add(String(qId));
      }

      const isCorrect = (!isUnansweredE && selectedIdx === correctIdx);

      // 1. PAINT VISUAL FEEDBACK IMMEDIATELY FIRST (0ms tactile response — zero blocking storage before paint!)
      updateCardUI(q, qId, selectedIdx, true);

      // 2. Update in-memory state cleanly (Option E = intentionally skipped, NEVER penalised or added to wrongVault)
      if (!isUnansweredE) {
        if (!isCorrect) {
          _sessionRemovedVaultIds.delete(q.id);
          AppState.wrongVault[q.id] = {
            questionObj: {
              id: q.id,
              question: q.question || '',
              options: Array.isArray(q.options) ? q.options.slice(0, 4) : [],
              correct_index: correctIdx,
              note: q.note || q.explanation || '',
              topic: q.topic || ''
            },
            userWrongIdx: selectedIdx,
            timestamp: Date.now()
          };
        } else if (AppState.wrongVault[q.id]) {
          delete AppState.wrongVault[q.id];
          _sessionRemovedVaultIds.add(q.id);
          if (AppState.activeContext?.type === 'vault') {
            showToast('🎉 सही उत्तर! प्रश्न तिजोरी से हट गया।');
          }
        }

        const masterKey = (AppState.activeContext && (AppState.activeContext.chapterId || AppState.activeContext.dateKey)) || AppState.activeCaDateKey || 'general';
        if (!AppState.masteryStats[masterKey]) {
          AppState.masteryStats[masterKey] = { total: 0, correct: 0 };
        }
        AppState.masteryStats[masterKey].total++;
        if (isCorrect) AppState.masteryStats[masterKey].correct++;

        AppState.userStats = AppState.userStats || { attempted: 0, correct: 0, wrong: 0 };
        AppState.userStats.attempted = (AppState.userStats.attempted || 0) + 1;
        if (isCorrect) {
          AppState.userStats.correct = (AppState.userStats.correct || 0) + 1;
        } else {
          AppState.userStats.wrong = (AppState.userStats.wrong || 0) + 1;
        }
      }

      if (!isSession) invalidateTabsCache();

      // 3. Defer secondary header counters, sound/confetti & batched idle persistence to next frame
      requestAnimationFrame(() => {
        markStreakActivity();
        updateVaultBadge();
        updateWorkspaceHeaderInfo();
        updateTestStripScore();

        if (isCorrect) {
          celebrateCorrectAnswer(qId);
        } else if (!isUnansweredE) {
          playWrongAnswerSound();
        }

        if (!isSession) {
          MT_TopicStore.updateActiveTopicProgress();
        }

        // Single coalesced idle snapshot + debounced cloud sync; flush immediately when chapter finishes
        markCloudSyncDirty();
        const activeList = AppState.activeContext && AppState.activeContext.questions;
        const chFinishedNow = !isSession && Array.isArray(activeList) && activeList.length > 0 &&
          activeList.every(item => item && item.id && AppState.practiceAnswers[item.id] !== undefined);
        if (chFinishedNow) {
          MT_ProgressStore.saveSnapshot(true);
          scheduleCloudSync(400);
        } else {
          MT_ProgressStore.saveSnapshot();
          scheduleCloudSync(8000);
        }
      });

      // In Rapid Fire Mix or Custom Test, check if all questions are completed
      if (AppState.activeContext?.type === 'rapid_fire' || AppState.activeContext?.type === 'custom_test') {
        const total = AppState.activeContext.questions.length;
        const attempted = AppState.activeContext.questions.filter(item => AppState.sessionAnswers[item.id] !== undefined).length;
        if (attempted >= total) {
          stopTimerBar();
          setTimeout(() => {
            showToast('🎉 सभी प्रश्न पूरे हुए! स्कोरकार्ड प्रस्तुत है:');
            submitExam();
          }, 500);
        }
      }
    } else {
      // Exam mode
      AppState.examAnswers[qId] = selectedIdx;
      updateCardUI(q, qId, selectedIdx, false);
      requestAnimationFrame(() => {
        markStreakActivity();
        updateTestStripScore();
        if (DOM.viewWorkspace && DOM.viewWorkspace.classList.contains('active')) {
          renderExamPalette();
        }
      });
    }
  }

  function submitExam() {
    stopTimerBar();
    const questions = AppState.activeContext?.questions || [];
    let correctCount = 0;
    let incorrectCount = 0;
    let unattemptedCount = 0;

    const answersMap = (AppState.quizMode === 'exam')
      ? AppState.examAnswers
      : (isSessionWorkspace() ? AppState.sessionAnswers : AppState.practiceAnswers);

    const questionDetails = [];

    questions.forEach(q => {
      const ans = answersMap[q.id];
      const normalizedAns = (ans === undefined ? null : ans);
      const isOptionE = (normalizedAns !== null && Number(normalizedAns) === 4);
      questionDetails.push({
        id: q.id,
        question: q.question || '',
        options: Array.isArray(q.options) ? q.options.slice(0, 4) : [],
        correct_index: typeof q.correct_index === 'number' ? q.correct_index : 0,
        userAnswer: normalizedAns,
        note: getQuestionFullNote(q)
      });

      if (ans === undefined || ans === null || isOptionE) {
        // (E) अनुत्तरित प्रश्न = intentionally skipped (0 marks, zero negative marking)
        unattemptedCount++;
      } else if (ans === q.correct_index) {
        correctCount++;
        if (AppState.wrongVault[q.id]) {
          delete AppState.wrongVault[q.id];
          _sessionRemovedVaultIds.add(q.id);
        }
      } else {
        incorrectCount++;
        _sessionRemovedVaultIds.delete(q.id);
        AppState.wrongVault[q.id] = {
          questionObj: q,
          userWrongIdx: ans,
          timestamp: Date.now()
        };
      }
    });

    saveVault();

    // Update cumulative stats
    AppState.userStats.attempted = (AppState.userStats.attempted || 0) + (correctCount + incorrectCount);
    AppState.userStats.correct = (AppState.userStats.correct || 0) + correctCount;
    AppState.userStats.wrong = (AppState.userStats.wrong || 0) + incorrectCount;
    try {
      localStorage.setItem(STORAGE_KEYS.USER_STATS, JSON.stringify(AppState.userStats));
    } catch(e) {}

    // RPSC / RSSB Standard Marking: +2 for correct, -0.67 for incorrect (1/3 negative)
    const rawScore = (correctCount * 2.0) - (incorrectCount * 0.67);
    const maxScore = questions.length * 2.0;
    const accuracy = (correctCount + incorrectCount > 0)
      ? Math.round((correctCount / (correctCount + incorrectCount)) * 100)
      : 0;

    // Show Scorecard Modal
    const totalEl = document.getElementById('score-total-val');
    const correctEl = document.getElementById('score-correct-val');
    const wrongEl = document.getElementById('score-wrong-val');
    const unattemptedEl = document.getElementById('score-unattempted-val');
    const accuracyEl = document.getElementById('score-accuracy-val');

    if (totalEl) totalEl.textContent = `${rawScore.toFixed(2)} / ${maxScore}`;
    if (correctEl) correctEl.textContent = correctCount;
    if (wrongEl) wrongEl.textContent = incorrectCount;
    if (unattemptedEl) unattemptedEl.textContent = unattemptedCount;
    if (accuracyEl) accuracyEl.textContent = `${accuracy}%`;

    // Record ALL completed tests (Rapid Fire, Custom Test, Subject Exam, Mega Test) with full question-by-question details
    if (questions.length > 0) {
      const ctxType = AppState.activeContext?.type || 'test';
      const testRecord = {
        id: 'TEST_' + Date.now(),
        type: ctxType,
        title: AppState.activeContext?.title || `${questions.length} प्रश्न टेस्ट`,
        date: new Date().toLocaleDateString('hi-IN'),
        time: new Date().toLocaleTimeString('hi-IN', { hour: '2-digit', minute: '2-digit' }),
        total: questions.length,
        correct: correctCount,
        wrong: incorrectCount,
        skipped: unattemptedCount,
        accuracy: accuracy,
        score: rawScore.toFixed(2),
        subjects: AppState.activeContext?.subjectsLabel || (ctxType === 'rapid_fire' ? getActiveSelectedSubjectNames().join(', ') : (AppState.activeContext?.title || 'विषय टेस्ट')),
        questionDetails: questionDetails
      };
      if (!Array.isArray(AppState.rapidFireHistory)) AppState.rapidFireHistory = [];
      AppState.rapidFireHistory.unshift(testRecord);
      // Keep up to 30 detailed tests matching cloud history limit
      if (AppState.rapidFireHistory.length > 30) AppState.rapidFireHistory.length = 30;
      try {
        localStorage.setItem(STORAGE_KEYS.RAPID_FIRE_HISTORY, JSON.stringify(AppState.rapidFireHistory));
      } catch(e) {
        // Quota fallback: strip questionDetails from older items beyond top 10
        AppState.rapidFireHistory.forEach((h, i) => { if (i >= 10) delete h.questionDetails; });
        try { localStorage.setItem(STORAGE_KEYS.RAPID_FIRE_HISTORY, JSON.stringify(AppState.rapidFireHistory)); } catch(err) {}
      }
    }

    openModal(DOM.scorecardModal);

    setQuizMode('practice');
    if (isSessionWorkspace()) {
      Object.assign(AppState.sessionAnswers, AppState.examAnswers);
    } else {
      Object.assign(AppState.practiceAnswers, AppState.examAnswers);
      const masterKey = (AppState.activeContext && (AppState.activeContext.chapterId || AppState.activeContext.dateKey)) || AppState.activeCaDateKey || '';
      if (masterKey && questions.length > 0) {
        let solvedInCh = 0;
        let correctInCh = 0;
        questions.forEach(item => {
          if (item && item.id && AppState.practiceAnswers[item.id] !== undefined) {
            solvedInCh++;
            if (Number(AppState.practiceAnswers[item.id]) === getSafeCorrectIndex(item)) correctInCh++;
          }
        });
        const prevM = AppState.masteryStats[masterKey] || {};
        AppState.masteryStats[masterKey] = {
          total: Math.max(Number(prevM.total || 0), solvedInCh),
          correct: Math.max(Number(prevM.correct || 0), correctInCh)
        };
      }
      MT_TopicStore.updateActiveTopicProgress();
      invalidateTabsCache();
    }
    MT_ProgressStore.saveSnapshot(true);
    if (questions.length > 0) {
      markCloudSyncDirty();
      if (firestoreSyncTimeout) {
        clearTimeout(firestoreSyncTimeout);
        firestoreSyncTimeout = null;
      }
      void saveAllUserDataToFirestore(true);
    }
    renderQuizContent();
    updateWorkspaceHeaderInfo();
    updateTestStripScore();
  }

  // ================= ACTION HANDLER =================
  function handleAction(action, el, e) {
    switch (action) {
      case 'gate-google-login':
      case 'google-login': {
        loginWithGoogle();
        break;
      }
      case 'refresh-admin-google-session': {
        _reopenAdminRosterAfterAuth = true;
        loginWithGoogle();
        break;
      }
      case 'reset-gate-google': {
        showAuthGateStep('google');
        break;
      }
      case 'submit-gate-login':
      case 'submit-quick-login': {
        handleGateLoginSubmit();
        break;
      }
      case 'toggle-quiz-sound': {
        if (e && e.target && e.target.closest('.ios-switch')) {
          break;
        }
        setQuizSoundEnabled(!AppState.quizSoundEnabled, true);
        break;
      }
      case 'google-logout': {
        logoutGoogle();
        break;
      }
      case 'google-logout-confirm': {
        if (window.confirm('क्या आप वाकई अपने अकाउंट से लॉगआउट करना चाहते हैं?')) {
          logoutGoogle();
        }
        break;
      }
      case 'open-settings-drawer': {
        openSettingsDrawer(true);
        break;
      }
      case 'close-settings-drawer': {
        closeSettingsDrawer();
        break;
      }
      case 'open-profile-page': {
        closeSettingsDrawer();
        const profPhone = document.getElementById('profile-page-phone');
        const mainPhone = document.getElementById('auth-user-phone');
        if (profPhone && mainPhone) {
          profPhone.textContent = mainPhone.textContent;
          profPhone.style.color = mainPhone.style.color;
        }
        const profBadge = document.getElementById('profile-page-badge');
        const mainBadge = document.getElementById('auth-user-badge');
        if (profBadge && mainBadge) {
          profBadge.textContent = mainBadge.textContent;
        }
        const curCandidate = getResolvedAdminProfileCandidate();
        if (isStrictVerifiedAdmin(curCandidate) && localStorage.getItem('mt_admin_mode_manual_off') !== 'true') {
          AppState.isAdminMode = true;
          localStorage.setItem('mt_admin_mode_active', 'true');
        }
        updateAdminModeUI();
        openSubPage('view-profile', 'profile_page');
        break;
      }
      case 'close-profile-page': {
        switchTab(getSafeMainTabId(), false);
        break;
      }
      case 'open-special-info-hub': {
        openSpecialInfoHub(true);
        break;
      }
      case 'switch-special-info-tab': {
        const cat = el.getAttribute('data-cat');
        if (cat === 'rajasthan' || cat === 'national') {
          specialInfoState.activeCat = cat;
          renderSpecialInfoTopics();
        }
        break;
      }
      case 'refresh-special-info': {
        void fetchAndSyncSpecialInfo(true);
        break;
      }
      case 'open-special-info-topic': {
        const cat = el.getAttribute('data-cat') || 'rajasthan';
        const idx = parseInt(el.getAttribute('data-idx') || '-1', 10);
        const topic = (specialInfoState.data[cat] || [])[idx];
        if (topic) {
          const catEl = document.getElementById('special-reader-cat');
          const titleEl = document.getElementById('special-reader-title');
          const bodyEl = document.getElementById('special-info-reader-body');
          const cleanTitle = stripSpecialLeadingNumber(topic.title);
          const categoryLabel = cat === 'rajasthan' ? 'राजस्थान विशेष संग्रह' : 'राष्ट्रीय एवं अंतरराष्ट्रीय';
          const displayTitle = `${idx + 1}. ${cleanTitle}`;
          const topicHtml =
            topic.html ||
            '<div class="si-intro-card" style="text-align:center;color:var(--text-muted);">इस टॉपिक में अभी कोई सामग्री उपलब्ध नहीं है।</div>';
          if (catEl) catEl.textContent = cat === 'rajasthan' ? '🏰 राजस्थान विशेष संग्रह' : '🌐 राष्ट्रीय एवं अंतरराष्ट्रीय';
          if (titleEl) titleEl.textContent = displayTitle;
          if (bodyEl) {
            bodyEl.innerHTML = topicHtml;
          }
          specialInfoState.currentTopic = {
            cat,
            idx,
            title: displayTitle,
            cleanTitle,
            categoryLabel,
            html: topicHtml,
          };
          openSubPage('view-special-info-reader', 'special_info_reader');
        }
        break;
      }
      case 'download-special-info-pdf': {
        downloadActiveSpecialInfoPdf();
        break;
      }
      case 'close-special-info-reader': {
        specialInfoState.currentTopic = null;
        openSpecialInfoHub(false);
        break;
      }
      case 'close-special-info-hub': {
        AppState.isInsideCaDetail = false;
        switchTab('tab-ca', false);
        backToCaHub();
        break;
      }
      case 'open-ca-revision-hub': {
        openCaRevisionHub(true);
        break;
      }
      case 'switch-ca-revision-tab': {
        const period = el.getAttribute('data-period');
        if (period === 'national' || period === 'rajasthan' || period === 'monthly' || period === 'half_yearly' || period === 'yearly') {
          caRevisionState.activePeriod = period;
          caRevisionState.renderLimit = CA_REVISION_PAGE_SIZE;
          renderCaRevisionHub();
          void loadCaRevisionOfflineSeed(true).then(() => {
            const bucket = caRevisionState.data[period];
            if (bucket && bucket.url && (!bucket.items || bucket.items.length === 0)) {
              void syncCaRevisionPeriod(period, false);
            }
          });
        }
        break;
      }
      case 'toggle-ca-rev-link-panel': {
        caRevisionState.linkPanelOpen = !caRevisionState.linkPanelOpen;
        renderCaRevisionHub();
        break;
      }
      case 'save-ca-rev-link': {
        const input = document.getElementById('ca-rev-doc-url-input');
        const rawUrl = (input ? input.value : '').trim();
        if (!rawUrl || !parseCaRevisionDocUrl(rawUrl)) {
          showToast('कृपया सही Google Doc लिंक पेस्ट करें।');
          break;
        }
        const p = caRevisionState.activePeriod;
        caRevisionState.data[p].url = rawUrl;
        caRevisionState.data[p].items = [];
        caRevisionState.data[p].updatedAt = 0;
        caRevisionState.linkPanelOpen = false;
        saveCaRevisionCache();
        void syncCaRevisionPeriod(p, true);
        break;
      }
      case 'clear-ca-rev-link': {
        const p = caRevisionState.activePeriod;
        caRevisionState.data[p].url = '';
        caRevisionState.data[p].items = [];
        caRevisionState.data[p].updatedAt = 0;
        const input = document.getElementById('ca-rev-doc-url-input');
        if (input) input.value = '';
        saveCaRevisionCache();
        renderCaRevisionHub();
        showToast('लिंक हटा दिया गया।');
        break;
      }
      case 'sync-ca-revision': {
        void syncCaRevisionPeriod(caRevisionState.activePeriod, true);
        break;
      }
      case 'ca-rev-load-more': {
        caRevisionState.renderLimit += CA_REVISION_PAGE_SIZE;
        renderCaRevisionHub();
        break;
      }
      case 'ca-rev-show-all': {
        caRevisionState.renderLimit = Math.max(100000, getFilteredCaRevisionItems().length);
        renderCaRevisionHub();
        break;
      }
      case 'download-ca-revision-pdf': {
        downloadCaRevisionPdf();
        break;
      }
      case 'submit-onboarding-name': {
        handleOnboardingNameSubmit();
        break;
      }
      case 'open-student-dashboard': {
        openStudentDashboard(true);
        break;
      }
      case 'close-student-dashboard': {
        closeStudentDashboard();
        break;
      }
      case 'open-test-history-detail': {
        const tid = el.getAttribute('data-test-id');
        if (tid) openTestHistoryDetail(tid, true);
        break;
      }
      case 'close-test-history-detail': {
        openStudentDashboard(false);
        break;
      }
      case 'filter-history-detail': {
        const f = el.getAttribute('data-filter') || 'all';
        renderTestHistoryDetailQuestions(f);
        break;
      }
      case 'open-custom-test-setup': {
        openCustomTestSetup(true);
        break;
      }
      case 'ct-select-all': {
        CUSTOM_TEST_CATALOG.forEach(item => {
          if (getSubjectQuestionCount(item.key) > 0) customTestState.selectedKeys.add(item.key);
        });
        renderCustomTestSubjectsUI();
        updateCustomTestSummaryUI();
        break;
      }
      case 'ct-clear-all': {
        customTestState.selectedKeys.clear();
        renderCustomTestSubjectsUI();
        updateCustomTestSummaryUI();
        break;
      }
      case 'ct-pick-count': {
        customTestState.questionCount = parseInt(el.getAttribute('data-count') || '20', 10);
        customTestState.durationMinutes = parseInt(el.getAttribute('data-minutes') || '15', 10);
        updateCustomTestSummaryUI();
        break;
      }
      case 'start-custom-test': {
        startCustomTest();
        break;
      }
      case 'open-rapid-fire-prefs': {
        syncRapidFirePreferencesUI();
        openModal('modal-rapid-fire-preferences');
        break;
      }
            case 'open-dev-options': {
        openModal('modal-dev-options');
        break;
      }
      case 'close-dev-options': {
        closeModal('modal-dev-options');
        break;
      }
      case 'close-rapid-fire-prefs': {
        closeModal('modal-rapid-fire-preferences');
        updateRfPrefsSummaryText();
        break;
      }
      case 'refresh-members-list': {
        loadMembersOverview(true);
        break;
      }
      case 'sync-cloud-progress-now': {
        (async () => {
          const nativeBridge = getNativeAndroidBridge();
          const hasCloudUser = Boolean(
            getNativeFirebaseUserObj() ||
            (window.MTCloud && typeof window.MTCloud.getCurrentUser === 'function' && window.MTCloud.getCurrentUser())
          );
          if (!hasCloudUser) {
            if (nativeBridge && typeof nativeBridge.signInWithGoogleNative === 'function') {
              showToast('🔐 क्लाउड सिंक चालू करने हेतु Google खाता चुनें...');
              try { nativeBridge.signInWithGoogleNative(); } catch (_) {}
              return;
            }
            showToast('⚠️ क्लाउड सिंक के लिए कृपया अपने Google खाते से साइन इन करें।');
            return;
          }
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            showToast('⚠️ इंटरनेट कनेक्शन उपलब्ध नहीं है।');
            return;
          }
          showToast('🔄 क्लाउड डेटा सिंक हो रहा है...');
          try {
            MT_TopicStore.updateActiveTopicProgress();
            MT_ProgressStore.saveSnapshot(true);
            await restoreUserDataFromFirestore();
            const pushedOk = await saveAllUserDataToFirestore(true);
            await MT_TopicStore.syncPreviouslySolvedTopics(true);
            refreshStudentDashboardMetrics();
            if (pushedOk === false || hasPendingCloudSyncDirty()) {
              const reason = window._lastCloudSyncError ? ` (${String(window._lastCloudSyncError).slice(0, 60)})` : '';
              showToast(`⚠️ सिंक पूर्ण नहीं हुआ${reason}।`);
            } else {
              window._lastCloudSyncError = '';
              showToast('✅ सभी प्रश्न और टेस्ट परिणाम क्लाउड से सिंक हो गए!');
            }
          } catch (err) {
            const msg = (err && err.message) ? String(err.message).slice(0, 60) : '';
            showToast(`⚠️ सिंक त्रुटि${msg ? `: ${msg}` : ' — कृपया पुनः प्रयास करें।'}`);
          }
        })();
        break;
      }
      case 'trigger-install-apk': {
        const apkPath = '/sdcard/Download/MeriTaiyari_MCQ_Prep.apk';
        if (window.AndroidNative && typeof window.AndroidNative.installDownloadedApk === 'function') {
          window.AndroidNative.installDownloadedApk(apkPath);
          closeModal('modal-app-update');
        } else if (window.AndroidInterface && typeof window.AndroidInterface.installDownloadedApk === 'function') {
          window.AndroidInterface.installDownloadedApk(apkPath);
          closeModal('modal-app-update');
        } else {
          showToast('कृपया अपने मोबाइल के Download फ़ोल्डर से APK इंस्टॉल करें।');
        }
        break;
      }
      case 'admin-sync-doc': {
        const docKey = el.getAttribute('data-key');
        if (docKey) {
          showToast('🔄 डॉक्यूमेंट सिंक प्रारंभ हो रहा है...');
          if (docKey === 'national_ca' || docKey === 'rajasthan_ca') {
            syncCurrentAffairsDoc(docKey);
          } else {
            showToast('✓ विषय डेटा पहले से ही पूर्णतः अद्यतन है।');
          }
        }
        break;
      }
      case 'admin-delete-doc': {
        const docKey = el.getAttribute('data-key');
        if (!docKey) break;
        if (confirm('क्या आप इस डॉक्यूमेंट का लिंक हटाना चाहते हैं?')) {
          if (docKey === 'national_ca' && AppState.db.national_ca) {
            AppState.db.national_ca.doc_url = '';
            AppState.db.national_ca.linked = false;
          } else if (docKey === 'rajasthan_ca' && AppState.db.rajasthan_ca) {
            AppState.db.rajasthan_ca.doc_url = '';
            AppState.db.rajasthan_ca.linked = false;
          } else if (docKey.startsWith('gk_')) {
            const sub = docKey.replace('gk_', '');
            if (AppState.db.rajasthan_gk && AppState.db.rajasthan_gk[sub]) {
              AppState.db.rajasthan_gk[sub].doc_url = '';
            }
          }
          saveDatabase();
          showToast('🗑️ डॉक्यूमेंट लिंक सफलतापूर्वक हटा दिया गया!');
          renderLinkedDocsList();
        }
        break;
      }
      case 'open-admin-login-page':
      case 'open-admin-login-modal': {
        const errEl = document.getElementById('admin-login-error');
        if (errEl) errEl.style.display = 'none';
        const phoneBox = document.getElementById('admin-phone-verify-box');
        const googleBtn = document.getElementById('btn-admin-google-signin');
        const curProf = getResolvedAdminProfileCandidate();
        const isSignedInAsAdminEmail = Boolean(
          curProf && curProf.googleAuthVerified === true && String(curProf.email || '').trim().toLowerCase() === ADMIN_VERIFIED_EMAIL
        );
        // If already signed in with verified admin email & verified phone, unlock Admin Mode & open Members Roster immediately!
        if (isStrictVerifiedAdmin(curProf)) {
          localStorage.removeItem('mt_admin_mode_manual_off');
          localStorage.setItem('mt_admin_mode_active', 'true');
          AppState.isAdminMode = true;
          updateAdminModeUI();
          openAdminMembersDashboard(true);
          showToast('🛡️ सत्यापित एडमिन मोड सक्रिय हो गया!');
          break;
        }
        // Always show mobile number input so entering 8696663615 opens Admin Mode directly (with Google verification if needed)
        if (phoneBox) phoneBox.style.display = 'block';
        if (googleBtn) googleBtn.style.display = isSignedInAsAdminEmail ? 'none' : 'flex';
        openSubPage('view-admin-login', 'admin_login_page');
        break;
      }
      case 'close-admin-login-page':
      case 'close-modal-admin-login': {
        openSubPage('view-profile', 'profile_page');
        break;
      }
      case 'submit-admin-login': {
        submitAdminLogin('input-admin-phone');
        break;
      }
      case 'enter-guest-mode': {
        localStorage.removeItem(EXPLICIT_LOGOUT_KEY);
        localStorage.setItem('mt_guest_mode', 'true');
        const guestProfile = { name: 'अतिथि विद्यार्थी (Guest)', isGuest: true };
        try {
          const existing = JSON.parse(localStorage.getItem(STORAGE_KEYS.USER_PROFILE) || 'null');
          if (!existing || !existing.name) {
            localStorage.setItem(STORAGE_KEYS.USER_PROFILE, JSON.stringify(guestProfile));
          }
        } catch(e) {
          localStorage.setItem(STORAGE_KEYS.USER_PROFILE, JSON.stringify(guestProfile));
        }
        hideAuthGate();
        updateAuthProfileUI(guestProfile);
        if (typeof showToast === 'function') {
          showToast('गेस्ट मोड सक्रिय है। प्रगति सेव करने के लिए बाद में Google से साइन इन करें।', 'info');
        }
        break;
      }
      case 'gate-admin-phone-login': {
        submitAdminLogin('gate-admin-phone-input');
        break;
      }
      case 'logout-admin-mode': {
        logoutAdminMode();
        break;
      }
      case 'retry-startup-sync': {
        runStartupSyncFlow(true);
        break;
      }
      case 'open-modal-bundles': {
        openModal('modal-smart-bundles');
        renderBundleManagerUI();
        break;
      }
      case 'close-modal-bundles': {
        closeModal('modal-smart-bundles');
        localStorage.setItem('mt_first_launch_prompted', 'true');
        localStorage.setItem('mt_bundle_popup_dismissed', 'true');
        break;
      }
      case 'download-single-bundle': {
        const bId = el.getAttribute('data-bundle-id');
        if (bId) downloadAndInstallBundle(bId);
        break;
      }
      case 'download-in-subject-bundle': {
        const bId = el.getAttribute('data-bundle-id');
        if (!bId) break;
        const btn = document.getElementById(`in-sub-btn-${bId}`);
        const progWrap = document.getElementById(`in-sub-prog-${bId}`);
        const progFill = document.getElementById(`in-sub-prog-fill-${bId}`);
        const progLabel = document.getElementById(`in-sub-prog-label-${bId}`);

        if (btn) {
          btn.disabled = true;
          btn.textContent = '⏳ डाउनलोड हो रहा है...';
        }
        if (progWrap) progWrap.style.display = 'block';

        const customProgCb = (pct, text) => {
          if (progFill) progFill.style.width = `${pct}%`;
          if (progLabel) progLabel.textContent = text || `डाउनलोड ${pct}%`;
        };

        downloadAndInstallBundle(bId, customProgCb);
        break;
      }
      case 'sync-bundle-updates': {
        const bId = el.getAttribute('data-bundle-id');
        if (bId) syncBundleUpdates(bId);
        break;
      }
      case 'download-all-bundles': {
        downloadAllSelectedBundles();
        break;
      }
      case 'copy-gemini-expl': {
        const contentEl = document.getElementById('gemini-modal-content');
        if (contentEl) {
          navigator.clipboard.writeText(contentEl.innerText).then(() => {
            showToast('📋 व्याख्या क्लिपबोर्ड पर कॉपी हो गई!');
          }).catch(() => {
            showToast('📋 टेक्स्ट चयनित किया गया');
          });
        }
        break;
      }
      case 'open-ca-category': {
        const cat = el.getAttribute('data-category');
        openCaCategory(cat);
        break;
      }
      case 'back-to-ca-hub': {
        backToCaHub();
        break;
      }
      case 'select-calendar-date': {
        const hasQ = el.getAttribute('data-has-q') === 'true';
        if (!hasQ) break;
        const dateKey = el.getAttribute('data-date');
        handleCalendarDateTap(dateKey);
        if (AppState.activeContext && Array.isArray(AppState.activeContext.questions) && AppState.activeContext.questions.length > 0) {
          openQuizWorkspace(AppState.activeContext);
        }
        break;
      }
      case 'switch-date-view': {
        const view = el.getAttribute('data-view');
        AppState.quizView = view;
        if (AppState.activeCaDateKey) handleCalendarDateTap(AppState.activeCaDateKey);
        break;
      }
      case 'switch-date-mode': {
        const mode = el.getAttribute('data-mode');
        AppState.quizMode = mode;
        if (AppState.activeCaDateKey) handleCalendarDateTap(AppState.activeCaDateKey);
        break;
      }
      case 'open-full-workspace': {
        if (AppState.activeContext && AppState.activeContext.questions) {
          openQuizWorkspace(AppState.activeContext);
        }
        break;
      }
      case 'open-today-class': {
        handleOpenTodayClass();
        break;
      }
      case 'sync-today-class': {
        handleIncrementalSync('national_ca');
        break;
      }
      case 'sync-current-affairs': {
        handleIncrementalSync(AppState.currentCaCategory || 'national_ca');
        break;
      }
      case 'open-national-ca-calendar': {
        // Scroll down to interactive calendar
        document.getElementById('calendar-section').scrollIntoView({ behavior: 'smooth' });
        break;
      }
      case 'open-raj-ca': {
        const raj = AppState.db.rajasthan_ca;
        if (raj && raj.linked && raj.dates && Object.keys(raj.dates).length > 0) {
          // Open Rajasthan CA
          showToast('राजस्थान करंट अफेयर सक्रिय है।');
        } else {
          // Prompt to link in Settings
          promptLinkDocument('rajasthan_ca');
        }
        break;
      }
      case 'select-cal-month': {
        selectDateForActiveCalendarMonth(el.value);
        break;
      }
      case 'cal-prev-month': {
        navigateCalMonth(-1);
        break;
      }
      case 'cal-next-month': {
        navigateCalMonth(1);
        break;
      }
      case 'launch-mega-test': {
        const type = el.getAttribute('data-type');
        launchMegaRevisionTest(type);
        break;
      }
      case 'open-gk-subject': {
        const subcat = el.getAttribute('data-subcat');
        openGkSubject(subcat);
        break;
      }
      case 'close-gk-detail': {
        closeGkSubjectDetail();
        break;
      }
      case 'download-pdf-direct': {
        const reqDate = el.getAttribute('data-date');
        if (reqDate) {
          const catKey = AppState.currentCaCategory || 'national_ca';
          const targetObj = AppState.db[catKey] || {};
          const dayData = targetObj.dates && targetObj.dates[reqDate];
          if (dayData && Array.isArray(dayData.questions) && dayData.questions.length > 0) {
            generateCaNotesPdfDownload(dayData, targetObj.title || 'करंट अफेयर');
            break;
          }
        }
        generateDirectPdfDownload();
        break;
      }
      case 'share-whatsapp-question': {
        const qId = el.getAttribute('data-qid');
        shareQuestionOnWhatsApp(qId);
        break;
      }
      case 'open-ios-share-modal': {
        openIosShareModal();
        break;
      }
      case 'close-ios-share-modal': {
        closeModal('modal-ios-share-link');
        break;
      }
      case 'select-ios-share-source': {
        const srcUrl = el.getAttribute('data-url');
        if (srcUrl) applyGeneratedIosShareUrl(srcUrl, false);
        break;
      }
      case 'regenerate-ios-share-link': {
        regenerateIosShareLink();
        break;
      }
      case 'toggle-custom-ios-link': {
        toggleCustomIosShareInput();
        break;
      }
      case 'reset-ios-share-link': {
        try { localStorage.removeItem('mt_custom_ios_share_url'); } catch (_) {}
        regenerateIosShareLink();
        break;
      }
      case 'copy-ios-share-link': {
        copyGeneratedIosShareLink();
        break;
      }
      case 'whatsapp-ios-share-link': {
        shareIosAppViaWhatsApp();
        break;
      }
      case 'native-share-ios-link': {
        shareIosAppViaNativeSheet();
        break;
      }
      case 'download-topic': {
        const section = el.getAttribute('data-section') || 'rajasthan_gk';
        const subjKey = el.getAttribute('data-subcat') || el.getAttribute('data-subject-id');
        const chId = el.getAttribute('data-chapter-id');
        if (!subjKey || !chId) break;
        const origHtml = el.innerHTML;
        el.classList.add('downloading');
        el.innerHTML = '<span class="topic-dl-spinner" aria-hidden="true"></span>';
        (async () => {
          const questions = await MT_TopicStore.downloadTopic(section, subjKey, chId);
          if (questions && questions.length > 0) {
            showToast(`✅ ${questions.length} प्रश्न डाउनलोड हो गए!`);
            if (section === 'rajasthan_gk') {
              renderGkSubjectDetail(subjKey);
              openGkChapterWorkspace(subjKey, chId, questions);
            } else {
              renderSubjectDetailView(subjKey);
              openSubjectChapterWorkspace(subjKey, chId, questions);
            }
          } else {
            el.classList.remove('downloading');
            el.innerHTML = origHtml;
            showToast('⚠️ टॉपिक डाउनलोड नहीं हो सका, कृपया पुनः प्रयास करें।');
          }
        })();
        break;
      }
      case 'set-chapter-filter': {
        const section = el.getAttribute('data-section') || 'rajasthan_gk';
        const subjKey = el.getAttribute('data-subcat') || el.getAttribute('data-subject-id');
        const filterVal = el.getAttribute('data-filter') || 'all';
        if (section === 'rajasthan_gk') {
          _gkChapterFilter = filterVal;
          if (subjKey) renderGkSubjectDetail(subjKey);
        } else {
          _lsaChapterFilter = filterVal;
          if (subjKey) renderSubjectDetailView(subjKey);
        }
        break;
      }
      case 'open-gk-chapter': {
        const subcat = el.getAttribute('data-subcat');
        const chId = el.getAttribute('data-chapter-id');
        if (!MT_TopicStore.isDownloaded('rajasthan_gk', subcat, chId)) {
          const row = el.closest('.chapter-item') || el;
          const dlBtn = row.querySelector('.topic-dl-btn');
          if (dlBtn) {
            dlBtn.classList.remove('pulse-hint');
            void dlBtn.offsetWidth;
            dlBtn.classList.add('pulse-hint');
          }
          showToast('⬇️ पहले दाईं ओर दिए डाउनलोड आइकॉन पर क्लिक करें।');
          break;
        }
        openGkChapterWorkspace(subcat, chId);
        break;
      }
      case 'open-lsa-subject':
      case 'open-subject-detail': {
        const subjId = el.getAttribute('data-subject-id');
        openSubjectDetail(subjId);
        break;
      }
      case 'close-subject-detail': {
        closeSubjectDetail();
        break;
      }
      case 'open-subject-chapter': {
        const subjId = el.getAttribute('data-subject-id');
        const chId = el.getAttribute('data-chapter-id');
        if (!MT_TopicStore.isDownloaded('lsa_subjects', subjId, chId)) {
          const row = el.closest('.chapter-item') || el;
          const dlBtn = row.querySelector('.topic-dl-btn');
          if (dlBtn) {
            dlBtn.classList.remove('pulse-hint');
            void dlBtn.offsetWidth;
            dlBtn.classList.add('pulse-hint');
          }
          showToast('⬇️ पहले दाईं ओर दिए डाउनलोड आइकॉन पर क्लिक करें।');
          break;
        }
        openSubjectChapterWorkspace(subjId, chId);
        break;
      }
      case 'prompt-add-doc': {
        const target = el.getAttribute('data-target') || 'geography';
        promptLinkDocument(target);
        break;
      }
      case 'exit-date-quiz': {
        stopTimerBar();
        AppState.activeCaDateKey = null;
        const contentBox = document.getElementById('ca-date-content-container');
        if (contentBox) contentBox.innerHTML = '';
        renderInteractiveCalendar();
        const cal = document.getElementById('calendar-section');
        if (cal) cal.scrollIntoView({ behavior: 'smooth', block: 'start' });
        showToast('सत्र समाप्त। कैलेंडर पर वापस आ गए।');
        break;
      }
      case 'close-workspace': {
        MT_TopicStore.updateActiveTopicProgress();
        MT_ProgressStore.saveSnapshot(true);
        if (firestoreSyncTimeout) {
          clearTimeout(firestoreSyncTimeout);
          firestoreSyncTimeout = null;
        }
        if (hasAnyLocalStudyProgress()) {
          saveAllUserDataToFirestore();
        }
        stopTimerBar();
        exitFocusStudyMode();
        closeAllModals();
        if (DOM.viewWorkspace) {
          DOM.viewWorkspace.classList.remove('active');
          DOM.viewWorkspace.style.display = '';
        }
        const wsMcq = document.getElementById('workspace-mcq-list');
        if (wsMcq) wsMcq.innerHTML = '';
        const wsOneliner = document.getElementById('workspace-oneliner-list');
        if (wsOneliner) wsOneliner.innerHTML = '';
        AppState.activeContext = { type: 'ca', subCategory: 'national_ca', dateKey: null, chapterId: null, title: '', questions: [] };
        MT_TopicStore.unloadAllTopicsFromMemory();
        invalidateTabsCache();
        document.querySelectorAll('.view-section').forEach(v => {
          v.classList.remove('active');
          v.style.display = '';
        });
        const curTabEl = document.getElementById(AppState.currentTab || 'tab-ca');
        if (curTabEl) curTabEl.classList.add('active');
        document.querySelectorAll('.nav-tab-btn').forEach(btn => {
          btn.classList.toggle('active', btn.getAttribute('data-tab') === (AppState.currentTab || 'tab-ca'));
        });
        renderCurrentTab();
        window.scrollTo(0, 0);
        showToast('सत्र समाप्त। सुरक्षित बाहर आ गए।');
        break;
      }
      case 'switch-quiz-view': {
        const view = el.getAttribute('data-view');
        setQuizView(view);
        break;
      }
      case 'switch-quiz-mode': {
        const mode = el.getAttribute('data-mode');
        setQuizMode(mode);
        break;
      }
      case 'select-option': {
        const qId = el.getAttribute('data-qid');
        const optIdx = parseInt(el.getAttribute('data-opt-idx'), 10);
        const qIdx = parseInt(el.getAttribute('data-q-idx'), 10);
        handleOptionSelection(qId, optIdx, qIdx);
        break;
      }
      case 'toggle-bookmark': {
        const qId = el.getAttribute('data-qid');
        toggleBookmark(qId, el);
        break;
      }
      case 'scroll-to-question': {
        const qId = el.getAttribute('data-qid');
        const targetCard = ensureQuestionRenderedInDom(qId);
        if (targetCard) targetCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
        break;
      }
      case 'submit-exam': {
        if (confirm('क्या आप परीक्षा सबमिट करके स्कोरकार्ड देखना चाहते हैं?')) {
          submitExam();
        }
        break;
      }
      case 'reset-chapter-answers': {
        if (!AppState.activeContext || !AppState.activeContext.questions) return;
        const questions = AppState.activeContext.questions;
        const isSession = isSessionWorkspace();
        const answersMap = getActiveAnswersMap();
        const attempted = questions.filter(q => answersMap[q.id] !== undefined).length;

        const contextLabel = isSession 
          ? (AppState.activeContext.type === 'vault' ? 'गलत सवाल तिजोरी' : 'रैपिड-फायर रिवीजन') 
          : 'अध्याय अभ्यास';

        const doReset = () => {
          // 1. Clear session answers, exam answers, and confetti celebration lock
          AppState.sessionAnswers = {};
          AppState.examAnswers = {};
          celebratedCorrectKeys.clear();

          // 2. If chapter practice, clear persistent practice answers for this context
          if (!isSession) {
            questions.forEach(q => {
              delete AppState.practiceAnswers[q.id];
              _sessionPriorSolvedIds.delete(String(q.id));
              _solvedInCurrentLaunch.delete(String(q.id));
            });
            if (AppState.activeContext) {
              AppState.activeContext.priorSolvedSplitIndex = -1;
              AppState.activeContext.priorSolvedCount = 0;
            }
            MT_TopicStore.updateActiveTopicProgress();
            savePracticeAnswers();
            invalidateTabsCache();
            renderCurrentTab();
          }

          // 3. Reset Timer Fresh
          clearInterval(AppState.examTimerId);
          AppState.examTimerId = null;
          clearInterval(elapsedPracticeTimerId);
          elapsedPracticeTimerId = null;
          elapsedPracticeSeconds = 0;

          if (AppState.activeContext?.autoStartTimer || AppState.activeContext?.durationMinutes) {
            const durMin = AppState.activeContext.durationMinutes || (questions.length === 10 ? 5 : 10);
            const sec = durMin * 60;
            const label = `⚡ रैपिड टेस्ट (${durMin} मिनट)`;
            startTimerBar(sec, label);
          } else if (AppState.quizMode === 'exam') {
            const sec = (AppState.activeContext.durationMinutes || questions.length) * 60;
            startTimerBar(sec, 'RPSC / RSSB: +2 सही | -0.67 निगेटिव (1/3)');
          } else {
            startElapsedPracticeTimer();
          }

          // 4. Update Header and Test Strip
          updateWorkspaceHeaderInfo();
          updateTestStripScore();

          // 5. Re-render quiz content (completely fresh cards, zero tick marks, clean options)
          renderQuizContent();
          window.scrollTo({ top: 0, behavior: 'smooth' });

          showToast(`🔄 ${contextLabel} के प्रश्न री-सेट किए गए! पुनः नए सिरे से हल करें।`);
        };

        if (attempted > 0) {
          if (confirm(`क्या आप ${contextLabel} के सभी प्रश्नों को पुनः नए सिरे से हल करने के लिए री-सेट करना चाहते हैं?`)) {
            doReset();
          }
        } else {
          doReset();
        }
        break;
      }
      case 'retry-from-scorecard': {
        closeModal(DOM.scorecardModal);
        handleAction('reset-chapter-answers', el, e);
        break;
      }
      case 'reset-date-answers': {
        const dateKey = el.getAttribute('data-date') || AppState.activeCaDateKey;
        if (!dateKey) return;
        const catKey = AppState.currentCaCategory || 'national_ca';
        const dayData = AppState.db[catKey]?.dates?.[dateKey];
        if (!dayData || !dayData.questions) return;
        const attempted = dayData.questions.filter(q => AppState.practiceAnswers[q.id] !== undefined).length;
        if (attempted === 0) {
          showToast('इस तारीख के लिए अभी कोई उत्तर दर्ज नहीं है।');
          return;
        }
        if (confirm(`क्या आप ${dayData.display_date} के सभी ${attempted} हल किए गए प्रश्नों को री-सेट करना चाहते हैं?`)) {
          dayData.questions.forEach(q => {
            delete AppState.practiceAnswers[q.id];
            _sessionPriorSolvedIds.delete(String(q.id));
            _solvedInCurrentLaunch.delete(String(q.id));
          });
          celebratedCorrectKeys.clear();
          savePracticeAnswers();
          handleCalendarDateTap(dateKey);
        }
        break;
      }
      case 'close-scorecard-modal': {
        closeModal(DOM.scorecardModal);
        break;
      }
      case 'open-print-modal': {
        openModal(DOM.printModal);
        break;
      }
      case 'close-print-modal': {
        closeModal(DOM.printModal);
        break;
      }
      case 'open-monthly-pdf-modal': {
        openMonthlyPdfModal();
        break;
      }
      case 'close-monthly-pdf-modal': {
        closeModal(document.getElementById('modal-monthly-pdf'));
        break;
      }
      case 'download-monthly-pdf': {
        const format = el.getAttribute('data-format') || 'notes';
        downloadMonthlyCaPdf(format);
        break;
      }
      case 'trigger-print': {
        const layout = el.getAttribute('data-layout'); // '1-col' or '2-col'
        triggerPrint(layout);
        break;
      }
      case 'font-size-dec': {
        changeGlobalFontScale(-1);
        break;
      }
      case 'font-size-inc': {
        changeGlobalFontScale(1);
        break;
      }
      case 'quick-toggle-theme': {
        const nextTheme =
          AppState.theme === 'light'
            ? 'dark'
            : (AppState.theme === 'dark' ? 'oled' : 'light');
        applyTheme(nextTheme);
        break;
      }
      case 'open-doc-manage-page':
      case 'open-modal-doc-manage': {
        openSubPage('view-doc-manage', 'doc_manage_page');
        break;
      }
      case 'close-doc-manage-page':
      case 'close-modal-doc-manage': {
        openSubPage('view-profile', 'profile_page');
        break;
      }
      case 'open-modal-theme': {
        openModal('modal-theme-picker');
        break;
      }
      case 'close-modal-theme': {
        closeModal('modal-theme-picker');
        break;
      }
      case 'select-theme': {
        const t = el.getAttribute('data-theme');
        if (t) {
          applyTheme(t);
          closeModal('modal-theme-picker');
        }
        break;
      }
      case 'open-storage-page':
      case 'open-modal-storage': {
        openSubPage('view-storage', 'storage_page');
        break;
      }
      case 'close-storage-page':
      case 'close-modal-storage': {
        openSubPage('view-profile', 'profile_page');
        break;
      }
      case 'close-modal-update':
      case 'dismiss-update-modal': {
        if (latestUpdateRelease && latestUpdateRelease.tag_name) {
          try {
            sessionStorage.setItem('mt_dismissed_update_key', getReleaseIdentityKey(latestUpdateRelease));
          } catch (e) {}
        }
        closeModal('modal-app-update');
        break;
      }

      case 'start-rapid-mix': {
        const count = parseInt(el.getAttribute('data-count') || '10', 10);
        startRapidFireMix(count);
        break;
      }
      case 'start-gk-rapid-fire': {
        const count = parseInt(el.getAttribute('data-count') || '20', 10);
        startGkRapidFire(count);
        break;
      }
      case 'start-lsa-rapid-fire': {
        const count = parseInt(el.getAttribute('data-count') || '20', 10);
        startLsaRapidFire(count);
        break;
      }
      case 'toggle-focus-mode': {
        toggleFocusStudyMode();
        break;
      }
      case 'filter-bookmark-tag': {
        const tag = el.getAttribute('data-tag') || 'all';
        filterBookmarkByTag(tag);
        break;
      }
      case 'open-wrong-vault': {
        openVaultWorkspace();
        break;
      }
      case 'open-bookmarks': {
        openBookmarksWorkspace();
        break;
      }
      case 'check-in-app-update': {
        checkForAppUpdates(true);
        break;
      }
      case 'open-latest-update-modal': {
        if (latestUpdateRelease) {
          const installed = getInstalledAppVersionInfo();
          openAppUpdateModal(latestUpdateRelease, installed.versionName);
        } else {
          checkForAppUpdates(true);
        }
        break;
      }
      case 'start-update-download': {
        startActualAppUpdateDownload();
        break;
      }
      case 'export-backup-json': {
        exportBackupJson();
        break;
      }
      case 'import-backup-json': {
        const fileInp = document.getElementById('import-file-input');
        if (fileInp) fileInp.click();
        break;
      }
      case 'force-reload-all-data': {
        (async () => {
          showToast('🔄 पूरा डेटा कैश, क्लाउड प्रगति और करंट अफेयर्स रिफ्रेश हो रहे हैं...');
          await MT_StaticCache.clearAndRefreshAll();
          await restoreThenSyncCloudData(true);
          await MT_TopicStore.syncPreviouslySolvedTopics(true);
          await autoSyncCurrentAffairsInBackground(true, { isManual: true });
          if (typeof updateStorageStatsUI === 'function') updateStorageStatsUI();
          if (typeof invalidateTabsCache === 'function') invalidateTabsCache();
          renderCurrentTab();
          showToast('✅ पूरा ऑफलाइन डेटा व क्लाउड प्रगति सफलतापूर्वक सिंक हो गए!');
        })();
        break;
      }
      case 'clear-cache': {
        if (confirm('क्या आप स्थानीय कैश और मास्टरी डेटा रीसेट करना चाहते हैं?')) {
          localStorage.clear();
          location.reload();
        }
        break;
      }
      case 'open-streak-info': {
        openModal(DOM.streakModal);
        break;
      }
      case 'close-streak-modal': {
        closeModal(DOM.streakModal);
        break;
      }
    }
  }

  function handleCalendarDateTap(dateKey) {
    AppState.activeCaDateKey = dateKey;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ''))) {
      selectedCaMonth = String(dateKey).slice(0, 7);
    }
    renderInteractiveCalendar(); // refresh highlight on calendar cell

    const container = document.getElementById('ca-date-content-container');
    if (!container) return;
    container.style.display = 'block';

    const catKey = AppState.currentCaCategory || 'national_ca';
    const targetObj = AppState.db[catKey] || {};
    const datesMap = targetObj.dates || {};
    const dayData = datesMap[dateKey];
    const isLinked = targetObj.linked;

    if (!dayData || !dayData.questions || dayData.questions.length === 0) {
      if (isAutoSyncing) {
        container.innerHTML = `
          <div id="ca-auto-loading-notice" class="glass-card empty-state-box" style="margin-top: 14px; animation: fadeInView 0.25s ease-out;">
            <span class="empty-icon">🔄</span>
            <h4>तारीख ${dateKey} के प्रश्न ऑटो-लोड हो रहे हैं...</h4>
            <p style="font-size: 13px; color: var(--text-secondary); margin-bottom: 6px;">
              डॉक्यूमेंट से ताज़ा डेटा बैकग्राउंड में स्कैन हो रहा है, कृपया 1–2 सेकंड प्रतीक्षा करें।
            </p>
          </div>
        `;
        return;
      }
      container.innerHTML = `
        <div class="glass-card empty-state-box" style="margin-top: 14px; animation: fadeInView 0.25s ease-out;">
          <span class="empty-icon">📅</span>
          <h4>तारीख ${dateKey} के लिए अभी कोई प्रश्न नहीं है</h4>
          <p style="font-size: 13px; color: var(--text-secondary); margin-bottom: 14px;">
            ${isLinked 
              ? 'डॉक्यूमेंट में इस तारीख के प्रश्न जुड़ते ही ऐप ओपन होने पर स्वतः लोड हो जाएंगे।' 
              : 'इस विषय के लिए अभी गूगल डॉक लिंक नहीं है। सेटिंग्स में जाकर लिंक जोड़ें।'}
          </p>
          ${isLinked 
            ? `<button class="btn btn-secondary" data-action="sync-current-affairs">🔄 अभी रिफ्रेश करें</button>` 
            : `<button class="btn btn-primary" data-action="prompt-add-doc" data-target="${catKey}">सेटिंग्स में डॉक्यूमेंट जोड़ें →</button>`}
        </div>
      `;
      return;
    }

    const sortedDay = orderQuestionsUnsolvedFirstOnReopen(dayData.questions);
    // Set activeContext so options selection, bookmarks, and vault work seamlessly
    AppState.activeContext = {
      type: 'ca',
      subCategory: catKey,
      dateKey: dateKey,
      title: `📅 ${dayData.display_date} • ${targetObj.title || 'करंट अफेयर'}`,
      questions: sortedDay.ordered,
      priorSolvedSplitIndex: sortedDay.splitIndex,
      priorSolvedCount: sortedDay.priorSolvedCount
    };

    startElapsedPracticeTimer();
    renderBelowCalendarQuiz(container, dayData);
    updateTestStripScore();
  }

  function renderBelowCalendarQuiz(container, dayData) {
    const questions = (AppState.activeContext && AppState.activeContext.dateKey === dayData.date && Array.isArray(AppState.activeContext.questions))
      ? AppState.activeContext.questions
      : dayData.questions;
    const splitIdx = (AppState.activeContext && AppState.activeContext.dateKey === dayData.date)
      ? Number(AppState.activeContext.priorSolvedSplitIndex ?? -1)
      : -1;
    const priorSolvedCount = (AppState.activeContext && AppState.activeContext.dateKey === dayData.date)
      ? Number(AppState.activeContext.priorSolvedCount || 0)
      : 0;
    const isOneLiner = true;
    const isExam = false;
    const attemptedCount = questions.filter(q => AppState.practiceAnswers[q.id] !== undefined && AppState.practiceAnswers[q.id] !== null).length;
    const correctCount = questions.filter(q => AppState.practiceAnswers[q.id] !== undefined && AppState.practiceAnswers[q.id] !== null && Number(AppState.practiceAnswers[q.id]) === getSafeCorrectIndex(q)).length;
    const wrongCount = attemptedCount - correctCount;

    let html = `
      <!-- Clean Date Strip: count + PDF download only (timer/correct/wrong removed for notes view) -->
      <div class="exam-timer-bar live-test-strip date-live-test-strip" id="date-live-test-strip" style="display: flex; justify-content: space-between; align-items: center;">
        <div class="strip-metrics">
          <div class="metric-pill pill-progress" id="date-metric-progress-box" title="कुल हल किए प्रश्न">
            <span id="date-strip-attempted-count" class="metric-val">${attemptedCount}/${questions.length}</span>
          </div>
        </div>

        <div class="strip-right">
          <button class="strip-pdf-btn" data-action="download-pdf-direct" data-date="${dayData.date}" title="सीधे PDF डाउनलोड करें">
            📄 PDF
          </button>
        </div>
      </div>

      <div class="glass-card ca-date-quiz-card">
    `;

    html += `<div id="ca-date-items-wrapper">`;

    if (isOneLiner) {
      // One-liner / Daily News view: single unified card per news item with distinct cycling accent colors
      const palette = [
        { bg: 'rgba(37, 99, 235, 0.06)', border: 'rgba(37, 99, 235, 0.28)', left: '#2563eb', badgeBg: '#dbeafe', badgeText: '#1e40af', div: 'rgba(37, 99, 235, 0.16)' },
        { bg: 'rgba(16, 185, 129, 0.06)', border: 'rgba(16, 185, 129, 0.28)', left: '#059669', badgeBg: '#d1fae5', badgeText: '#065f46', div: 'rgba(16, 185, 129, 0.16)' },
        { bg: 'rgba(124, 58, 237, 0.06)', border: 'rgba(124, 58, 237, 0.28)', left: '#7c3aed', badgeBg: '#ede9fe', badgeText: '#5b21b6', div: 'rgba(124, 58, 237, 0.16)' },
        { bg: 'rgba(217, 119, 6, 0.06)', border: 'rgba(217, 119, 6, 0.28)', left: '#d97706', badgeBg: '#fef3c7', badgeText: '#92400e', div: 'rgba(217, 119, 6, 0.16)' },
        { bg: 'rgba(225, 29, 72, 0.05)', border: 'rgba(225, 29, 72, 0.26)', left: '#e11d48', badgeBg: '#ffe4e6', badgeText: '#9f1239', div: 'rgba(225, 29, 72, 0.15)' },
        { bg: 'rgba(8, 145, 178, 0.06)', border: 'rgba(8, 145, 178, 0.28)', left: '#0891b2', badgeBg: '#cffafe', badgeText: '#155e75', div: 'rgba(8, 145, 178, 0.16)' }
      ];
      const splitCaNoteForDisplay = (q) => {
        const rawNote = String(getQuestionFullNote(q) || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
        const safeCorrectIdx = getSafeCorrectIndex(q);
        const fallbackAns = (Array.isArray(q.options) && q.options[safeCorrectIdx] !== undefined)
          ? String(q.options[safeCorrectIdx]).replace(/^[✓✔☑✅]\s*/u, '').trim()
          : '';

        const cleanBullet = (ln) => String(ln || '')
          .replace(/^[●○■◦\*•▪➤→\-–—]+\s*/, '')
          .replace(/\s+/g, ' ')
          .trim();

        let answerLine = fallbackAns;
        let vivaranPoints = [];

        if (rawNote) {
          const stripped = rawNote.replace(/^नोट\s*[:：\-]?\s*/i, '').trim();
          const vMatch = stripped.match(/^([\s\S]*?)\n?\s*(?:[●○■◦\*•▪➤→\-]\s*)?विवरण\s*[:：\-]?\s*([\s\S]*)$/);
          if (vMatch) {
            const firstPart = cleanBullet(vMatch[1]);
            const vRaw = String(vMatch[2] || '').trim();
            const vLines = vRaw.split(/\n+/).map(cleanBullet).filter(Boolean);

            if (firstPart) {
              // If firstPart is a full long sentence while fallbackAns is a crisp answer (e.g. "IIT खड़गपुर"),
              // show crisp fallbackAns under उत्तर: and preserve firstPart as the 1st bullet of विवरण:!
              if (fallbackAns && fallbackAns.length <= 80 && firstPart.length > fallbackAns.length + 35 && !firstPart.startsWith(fallbackAns)) {
                answerLine = fallbackAns;
                // Avoid duplicating fallbackAns if it leaked at end of last bullet
                const cleanedLines = vLines.map((ln) => {
                  const tailRe = new RegExp(`\\s+${fallbackAns.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
                  return tailRe.test(ln) ? ln.replace(tailRe, '').trim() : ln;
                }).filter(Boolean);
                vivaranPoints = [firstPart, ...cleanedLines];
              } else {
                answerLine = firstPart;
                vivaranPoints = vLines;
              }
            } else {
              vivaranPoints = vLines;
            }
          } else {
            const lines = stripped.split(/\n+/).map(cleanBullet).filter(Boolean);
            if (lines.length === 1) {
              answerLine = lines[0] || fallbackAns;
            } else if (lines.length > 1) {
              if (fallbackAns && fallbackAns.length <= 80 && lines[0].length > fallbackAns.length + 35 && !lines[0].startsWith(fallbackAns)) {
                answerLine = fallbackAns;
                vivaranPoints = lines;
              } else {
                answerLine = lines[0];
                vivaranPoints = lines.slice(1);
              }
            }
          }
        }

        // Remove duplicate exact lines in vivaranPoints
        const seen = new Set();
        vivaranPoints = vivaranPoints.filter((pt) => {
          const k = pt.toLowerCase();
          if (!k || seen.has(k) || k === String(answerLine || '').toLowerCase()) return false;
          seen.add(k);
          return true;
        });

        return { answerLine, vivaranPoints };
      };

      questions.forEach((q, idx) => {
        const c = palette[idx % palette.length];
        const { answerLine, vivaranPoints } = splitCaNoteForDisplay(q);

        const hasDetails = Boolean(answerLine || vivaranPoints.length > 0);
        html += `
          <div class="oneliner-card" style="background: ${c.bg}; border: 1.5px solid ${c.left}; border-radius: 14px; padding: 12px 14px; margin-bottom: 12px; box-shadow: none;">
            <div class="oneliner-text" style="font-size: 14.2px; font-weight: 700; color: var(--text-main); line-height: 1.5; margin-bottom: ${hasDetails ? '10px' : '0'};">${idx + 1}. ${formatMarkdown(String(q.question || ''))}</div>
            ${hasDetails ? `
              <div style="border-top: 1px dashed ${c.div}; padding-top: 9px; padding-left: 8px; display: flex; flex-direction: column;">
                ${answerLine ? `
                  <div style="display: flex; align-items: flex-start; gap: 8px; font-size: 13.5px; color: var(--text-main); line-height: 1.5;">
                    <span style="width: 8px; height: 8px; border-radius: 50%; background: ${c.left}; margin-top: 7px; flex-shrink: 0; display: inline-block;"></span>
                    <div><strong style="color: ${c.badgeText};">उत्तर:</strong> ${formatMarkdown(answerLine)}</div>
                  </div>
                ` : ''}
                ${vivaranPoints.length > 0 ? `
                  <div style="margin-top: ${answerLine ? '12px' : '0'}; padding-top: ${answerLine ? '9px' : '0'}; border-top: ${answerLine ? `1px dotted ${c.div}` : 'none'}; font-size: 13px; color: var(--text-secondary); line-height: 1.55;">
                    <div style="display: flex; align-items: center; gap: 7px; margin-bottom: 5px; font-weight: 700; color: var(--text-main);">
                      <span style="width: 7px; height: 7px; border-radius: 50%; background: #111827; flex-shrink: 0; display: inline-block;"></span>
                      <span>विवरण:</span>
                    </div>
                    <div style="display: flex; flex-direction: column; gap: 6px; padding-left: 16px;">
                      ${vivaranPoints.map((pt) => `
                        <div style="display: flex; align-items: flex-start; gap: 7px;">
                          <span style="font-size: 9px; line-height: 1.9; color: ${c.left}; flex-shrink: 0;">■</span>
                          <span>${formatMarkdown(pt)}</span>
                        </div>
                      `).join('')}
                    </div>
                  </div>
                ` : ''}
              </div>
            ` : ''}
          </div>
        `;
      });
    } else {
      // MCQ Quiz view
      const optionLabels = ['(A)', '(B)', '(C)', '(D)', '(E)'];
      questions.forEach((q, idx) => {
        if (splitIdx > 0 && idx === splitIdx) {
          html += `
            <div class="solved-section-divider" role="separator">
              <span>✓ पहले हल किए गए प्रश्न (${priorSolvedCount})</span>
            </div>
          `;
        }
        const qNum = idx + 1;
        const isBookmarked = !!AppState.bookmarks[q.id];
        const isPractice = !isExam;
        const selectedIdx = isPractice ? AppState.practiceAnswers[q.id] : AppState.examAnswers[q.id];
        const hasAnswered = (selectedIdx !== undefined);

        html += `
          <div class="mcq-card" id="card-${q.id}" style="margin-bottom: 14px;">
            <div class="mcq-q-header">
              <span class="mcq-num-badge">प्रश्न ${qNum} / ${questions.length}</span>
              <div style="display: flex; gap: 8px; align-items: center;">
                <button class="mcq-share-btn" 
                        data-action="share-whatsapp-question" 
                        data-qid="${q.id}" 
                        title="व्हाट्सएप पर शेयर करें">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align: middle;">
                    <circle cx="18" cy="5" r="3"></circle>
                    <circle cx="6" cy="12" r="3"></circle>
                    <circle cx="18" cy="19" r="3"></circle>
                    <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
                    <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
                  </svg>
                </button>
                <button class="mcq-bookmark-btn ${isBookmarked ? 'bookmarked' : ''}" 
                        data-action="toggle-bookmark" 
                        data-qid="${q.id}" 
                        title="बुकमार्क करें">
                  ${isBookmarked ? '★' : '☆'}
                </button>
              </div>
            </div>

            <div class="mcq-question-text">${formatQuestionHtml(q.question)}</div>

            <div class="mcq-options-list">
        `;

        const displayOpts = [...(q.options || []).slice(0, 4), 'अनुत्तरित प्रश्न'];
        displayOpts.forEach((opt, optIdx) => {
          const isOptE = (optIdx === 4);
          let optClass = isOptE ? 'option-item option-e-choice' : 'option-item';
          const safeCorrectIdx = getSafeCorrectIndex(q);
          const safeSelectedIdx = hasAnswered ? Number(selectedIdx) : -1;
          if (isPractice && hasAnswered) {
            if (!isOptE && optIdx === safeCorrectIdx) {
              optClass += ' correct';
            } else if (isOptE && safeSelectedIdx === 4) {
              optClass += ' skipped-e';
            } else if (!isOptE && optIdx === safeSelectedIdx) {
              optClass += ' incorrect';
            }
          } else if (!isPractice && safeSelectedIdx === optIdx) {
            optClass += ' selected-exam';
          }

          html += `
            <div class="${optClass}" 
                 data-action="select-option" 
                 data-qid="${q.id}" 
                 data-opt-idx="${optIdx}" 
                 data-q-idx="${idx}">
              <div class="option-label-circle">${optionLabels[optIdx]}</div>
              <div class="option-text">${opt}</div>
            </div>
          `;
        });

        html += `</div>`; // .mcq-options-list

        if (isPractice && hasAnswered) {
          const noteText = getQuestionFullNote(q);
          if (noteText) {
            html += `
              <div class="note-box">
                ${formatNoteBoxInnerHtml(noteText)}
              </div>
            `;
          }
        }

        html += `</div>`; // .mcq-card
      });

      if (isExam) {
        html += `
          <button class="btn btn-primary btn-full" data-action="submit-exam" style="margin-top: 14px; padding: 14px; font-size: 15px;">
            🏁 परीक्षा सबमिट करें व स्कोरकार्ड देखें
          </button>
        `;
      }
    }

    html += `</div></div>`; // #ca-date-items-wrapper and .glass-card
    container.innerHTML = html;
  }

  function handleOpenTodayClass() {
    openCaCategory('national_ca');
    const todayDateKey = getTodayDateKey();
    handleCalendarDateTap(todayDateKey);
    if (!hasCompletedLiveCaSync) {
      autoSyncCurrentAffairsInBackground(true);
    }
  }

  function selectDateForActiveCalendarMonth(monthStr) {
    if (!monthStr) return;
    selectedCaMonth = monthStr;
    const catKey = AppState.currentCaCategory || 'national_ca';
    const monthKeys = getUploadedDateKeysForCategory(catKey).filter(k => k.startsWith(monthStr + '-'));
    const todayKey = getTodayDateKey();
    const todayMonth = todayKey.slice(0, 7);

    if (monthKeys.length > 0) {
      let targetDateKey;
      if (monthStr === todayMonth && monthKeys.includes(todayKey)) {
        targetDateKey = todayKey;
      } else if (monthStr === todayMonth) {
        targetDateKey = monthKeys[monthKeys.length - 1];
      } else {
        targetDateKey = monthKeys[0];
      }
      handleCalendarDateTap(targetDateKey);
      return;
    }

    // Selected month has zero questions: clear previous month's questions so dates never mix visually
    AppState.activeCaDateKey = null;
    AppState.activeContext = null;
    renderInteractiveCalendar();
    const container = document.getElementById('ca-date-content-container');
    if (container) {
      const targetObj = AppState.db[catKey] || {};
      const isLinked = targetObj.linked;
      const [y, m] = monthStr.split('-');
      const monthNames = {
        '01': 'जनवरी', '02': 'फरवरी', '03': 'मार्च', '04': 'अप्रैल',
        '05': 'मई', '06': 'जून', '07': 'जुलाई', '08': 'अगस्त',
        '09': 'सितंबर', '10': 'अक्टूबर', '11': 'नवंबर', '12': 'दिसंबर'
      };
      const monthLabel = `${monthNames[m] || m} ${y}`;
      container.innerHTML = `
        <div class="glass-card empty-state-box" style="margin-top: 14px; animation: fadeInView 0.25s ease-out;">
          <span class="empty-icon">📅</span>
          <h4>${monthLabel} के लिए अभी कोई करंट अफेयर उपलब्ध नहीं है</h4>
          <p style="font-size: 13px; color: var(--text-secondary); margin-bottom: 14px;">
            ${isLinked
              ? 'गूगल डॉक्यूमेंट में इस महीने के प्रश्न जुड़ते ही "🔄 सिंक करें" से तुरंत लोड हो जाएंगे।'
              : 'इस विषय के लिए अभी गूगल डॉक लिंक नहीं है। सेटिंग्स में जाकर लिंक जोड़ें।'}
          </p>
          ${isLinked
            ? `<button class="btn btn-secondary" data-action="sync-current-affairs">🔄 सिंक करें</button>`
            : `<button class="btn btn-primary" data-action="prompt-add-doc" data-target="${catKey}">सेटिंग्स में डॉक्यूमेंट जोड़ें →</button>`}
        </div>
      `;
    }
  }

  function navigateCalMonth(direction) {
    const [y, m] = selectedCaMonth.split('-').map(Number);
    let newM = m + direction;
    let newY = y;
    if (newM < 1) { newM = 12; newY--; }
    if (newM > 12) { newM = 1; newY++; }
    const nextMonth = `${newY}-${String(newM).padStart(2, '0')}`;
    const monthSelectEl = document.getElementById('cal-month-select');
    if (monthSelectEl && !Array.from(monthSelectEl.options).some(o => o.value === nextMonth)) {
      const monthNames = {
        '01': 'जनवरी', '02': 'फरवरी', '03': 'मार्च', '04': 'अप्रैल',
        '05': 'मई', '06': 'जून', '07': 'जुलाई', '08': 'अगस्त',
        '09': 'सितंबर', '10': 'अक्टूबर', '11': 'नवंबर', '12': 'दिसंबर'
      };
      const opt = document.createElement('option');
      opt.value = nextMonth;
      opt.textContent = `${monthNames[String(newM).padStart(2, '0')] || newM} ${newY}`;
      monthSelectEl.appendChild(opt);
    }
    selectDateForActiveCalendarMonth(nextMonth);
  }

  const MEGA_IMPORTANT_KEYWORD_RE = /(कथन|सुमेलित|असत्य|निम्नलिखित|निम्न में से|योजना|पुरस्कार|सम्मान|सूचकांक|रैंक|सम्मेलन|बजट|नियुक्ति|अभ्यारण्य|संविधान|संशोधन|विधेयक|अधिनियम|ISRO|DRDO|RBI|UNESCO|ओलंपिक|विश्व कप|नोबेल|पद्म|भारत रत्न|प्रथम|पहला|पहली|सर्वोच्च|शीर्ष|मुख्यमंत्री|प्रधानमंत्री|राष्ट्रपति|उच्च न्यायालय|अंतरिक्ष|मिसाइल|सैन्य अभ्यास)/i;

  function scoreQuestionImportanceForMega(q) {
    if (!q) return 0;
    let score = 0;

    // 1. Explicit importance / priority metadata on the question
    if (
      q.important === true ||
      q.is_important === true ||
      q.isImportant === true ||
      q.high_priority === true ||
      q.priority === 'high' ||
      q.tag === 'high_priority' ||
      (Array.isArray(q.tags) && q.tags.some(t => /important|high|exam|मुख्य|महत्वपूर्ण/i.test(String(t))))
    ) {
      score += 100;
    }

    // 2. Bookmarked / High-priority starred by student
    const bm = AppState.bookmarks && AppState.bookmarks[q.id];
    if (bm) {
      score += (bm.tag === 'high_priority' || bm.highPriority) ? 90 : 45;
    }

    // 3. Previously answered wrong (Wrong Vault) — high revision value
    if (AppState.wrongVault && AppState.wrongVault[q.id]) {
      score += 65;
    }

    // 4. Exam-grade analytical question markers & rich study explanation
    const qText = String(q.question || '');
    if (MEGA_IMPORTANT_KEYWORD_RE.test(qText)) {
      score += 22;
    }
    const noteText = String(q.note || q.explanation || '');
    if ((Array.isArray(q.extra_info) && q.extra_info.length > 0) || noteText.length >= 90) {
      score += 15;
    }
    if (qText.length >= 75) {
      score += 6;
    }

    // Small tie-breaker so equally ranked questions rotate slightly on retakes
    score += Math.random() * 4;
    return score;
  }

  function isQuestionBelongingToCaCategory(q, strictCatKey) {
    if (!q || !q.question || !Array.isArray(q.options) || q.options.length < 2) return false;
    const rawCat = String(q.category || q.source_cat || q.subCategory || '').toLowerCase();
    if (strictCatKey === 'national_ca') {
      if (rawCat.includes('rajasthan_ca') || rawCat === 'raj_ca' || String(q.id || '').startsWith('RAJ_CA_')) {
        return false;
      }
    } else if (strictCatKey === 'rajasthan_ca') {
      if (rawCat.includes('national_ca') || rawCat === 'nat_ca' || String(q.id || '').startsWith('NAT_CA_')) {
        return false;
      }
    }
    return true;
  }

  function selectImportantQuestionsAcrossDates(dateBuckets, targetLimit) {
    // Score and rank questions inside every uploaded date bucket
    const rankedBuckets = dateBuckets
      .map(bucket => {
        const ranked = bucket.questions
          .map(q => ({ q, score: scoreQuestionImportanceForMega(q), dateKey: bucket.dateKey }))
          .sort((a, b) => b.score - a.score);
        return { dateKey: bucket.dateKey, items: ranked };
      })
      .filter(b => b.items.length > 0);

    if (rankedBuckets.length === 0) return [];

    // Round-robin across ALL uploaded dates so every uploaded date is represented with its most important questions
    const selected = [];
    const seenKeys = new Set();
    let round = 0;

    while (selected.length < targetLimit) {
      let addedInRound = false;
      // Within each round, prioritize dates whose next candidate has the highest importance score
      const roundCandidates = [];
      for (let i = 0; i < rankedBuckets.length; i++) {
        const item = rankedBuckets[i].items[round];
        if (item) roundCandidates.push(item);
      }
      if (roundCandidates.length === 0) break;

      roundCandidates.sort((a, b) => b.score - a.score);

      for (let i = 0; i < roundCandidates.length && selected.length < targetLimit; i++) {
        const q = roundCandidates[i].q;
        const dedupeKey = q.id || String(q.question || '').trim();
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);
        selected.push(q);
        addedInRound = true;
      }

      if (!addedInRound) break;
      round++;
    }

    return selected;
  }

  function launchMegaRevisionTest(rangeType) {
    // 1. Strict category isolation: NEVER mix National & International CA with Rajasthan CA
    const activeCatKey = (AppState.currentCaCategory === 'rajasthan_ca') ? 'rajasthan_ca' : 'national_ca';
    const isRajasthan = (activeCatKey === 'rajasthan_ca');
    const catObj = (AppState.db && AppState.db[activeCatKey]) ? AppState.db[activeCatKey] : null;
    const allDates = (catObj && catObj.dates) ? catObj.dates : {};
    const sortedUploadedKeys = getUploadedDateKeysForCategory(activeCatKey);

    if (sortedUploadedKeys.length === 0) {
      showToast(isRajasthan
        ? 'राजस्थान करंट अफेयर में अभी कोई प्रश्न उपलब्ध नहीं है।'
        : 'राष्ट्रीय एवं अंतरराष्ट्रीय करंट अफेयर में अभी कोई प्रश्न उपलब्ध नहीं है।'
      );
      return;
    }

    // 2. Dynamic date range up to the latest uploaded date in the selected month (never hardcoded 1–20)
    let candidateKeys = [];
    const selectedMonthKeys = sortedUploadedKeys.filter(k => k.startsWith(selectedCaMonth));
    let effectiveMonthPrefix = selectedCaMonth;

    if (rangeType === 'last_7_days') {
      const anchorKey = selectedMonthKeys.length > 0
        ? selectedMonthKeys[selectedMonthKeys.length - 1]
        : sortedUploadedKeys[sortedUploadedKeys.length - 1];
      const anchorDate = new Date(`${anchorKey}T00:00:00`);
      const startDate = new Date(anchorDate);
      startDate.setDate(startDate.getDate() - 6);
      const startKey = `${startDate.getFullYear()}-${String(startDate.getMonth() + 1).padStart(2, '0')}-${String(startDate.getDate()).padStart(2, '0')}`;

      candidateKeys = sortedUploadedKeys.filter(k => k >= startKey && k <= anchorKey);
      // If fewer than 2 uploaded dates fell within the 7-day calendar window, include up to the latest 7 uploaded dates in this category
      if (candidateKeys.length < 2) {
        candidateKeys = (selectedMonthKeys.length > 0 ? selectedMonthKeys : sortedUploadedKeys).slice(-7);
      }
    } else {
      // Full month: include ALL uploaded dates from day 1 up to the latest uploaded date in that month
      if (selectedMonthKeys.length > 0) {
        const latestKeyInMonth = selectedMonthKeys[selectedMonthKeys.length - 1];
        const monthStartKey = `${selectedCaMonth}-01`;
        candidateKeys = selectedMonthKeys.filter(k => k >= monthStartKey && k <= latestKeyInMonth);
      } else {
        // Fallback to the latest month that has uploaded questions in THIS category only
        effectiveMonthPrefix = sortedUploadedKeys[sortedUploadedKeys.length - 1].slice(0, 7);
        const fallbackMonthKeys = sortedUploadedKeys.filter(k => k.startsWith(effectiveMonthPrefix));
        const latestKeyInMonth = fallbackMonthKeys[fallbackMonthKeys.length - 1];
        candidateKeys = fallbackMonthKeys.filter(k => k >= `${effectiveMonthPrefix}-01` && k <= latestKeyInMonth);
      }
    }

    // 3. Build strictly category-isolated date buckets
    const dateBuckets = candidateKeys
      .map(k => {
        const dayEntry = allDates[k];
        const validQs = (dayEntry && Array.isArray(dayEntry.questions))
          ? dayEntry.questions.filter(q => isQuestionBelongingToCaCategory(q, activeCatKey))
          : [];
        return { dateKey: k, questions: validQs };
      })
      .filter(b => b.questions.length > 0);

    if (dateBuckets.length === 0) {
      showToast('चयनित श्रेणी और तारीख-रेंज के लिए कोई प्रश्न नहीं मिला।');
      return;
    }

    // 4. Automatically select important questions evenly across all uploaded dates in range
    const targetLimit = (rangeType === 'last_7_days') ? 35 : 50;
    const testSet = selectImportantQuestionsAcrossDates(dateBuckets, targetLimit);

    if (testSet.length === 0) {
      showToast('इस रेंज के लिए कोई प्रश्न नहीं मिला।');
      return;
    }

    const catBadge = isRajasthan ? '🏰 राजस्थान CA' : '🇮🇳 राष्ट्रीय एवं अंतरराष्ट्रीय CA';
    const latestDayNum = parseInt(dateBuckets[dateBuckets.length - 1].dateKey.split('-')[2], 10);
    const rangeLabel = (rangeType === 'last_7_days')
      ? `साप्ताहिक महत्वपूर्ण मेगा टेस्ट (${testSet.length} प्रश्न)`
      : `पूरा महीना महत्वपूर्ण टेस्ट (1 से ${latestDayNum} • ${testSet.length} प्रश्न)`;

    openQuizWorkspace({
      type: 'mega',
      subCategory: activeCatKey,
      caCategory: activeCatKey,
      dateKey: null,
      isSession: true,
      autoStartTimer: true,
      durationMinutes: testSet.length,
      title: `${catBadge} • ${rangeLabel}`,
      questions: testSet
    });
  }

  function promptLinkDocument(targetCategory) {
    openSubPage('view-doc-manage', 'doc_manage_page');
    const select = document.getElementById('target-category-select');
    if (select) select.value = targetCategory;
    const formBox = document.getElementById('add-doc-card');
    if (formBox) {
      formBox.scrollIntoView({ behavior: 'smooth' });
      formBox.style.outline = '2px solid var(--primary)';
      setTimeout(() => formBox.style.outline = 'none', 1500);
    }
  }

  async function openGkChapterWorkspace(subcat, chId, preloadedQuestions = null) {
    const cat = AppState.db.rajasthan_gk && AppState.db.rajasthan_gk[subcat];
    const ch = cat && Array.isArray(cat.chapters) ? cat.chapters.find(c => c.id === chId) : null;
    const rawQuestions = (Array.isArray(preloadedQuestions) && preloadedQuestions.length > 0)
      ? preloadedQuestions
      : await MT_TopicStore.loadTopicQuestions('rajasthan_gk', subcat, chId);

    if (!ch || !Array.isArray(rawQuestions) || rawQuestions.length === 0) {
      showToast('⚠️ टॉपिक लोड नहीं हो सका, कृपया पुनः प्रयास करें।');
      return;
    }

    const sorted = orderQuestionsUnsolvedFirstOnReopen(rawQuestions);
    openQuizWorkspace({
      type: 'gk',
      subCategory: subcat,
      chapterId: chId,
      title: `🏛️ ${cat.title} ➔ ${ch.title}`,
      questions: sorted.ordered,
      priorSolvedSplitIndex: sorted.splitIndex,
      priorSolvedCount: sorted.priorSolvedCount
    });
  }

  async function openSubjectChapterWorkspace(subjId, chId, preloadedQuestions = null) {
    const subj = AppState.db.lsa_subjects ? AppState.db.lsa_subjects[subjId] : null;
    const ch = subj && Array.isArray(subj.chapters) ? subj.chapters.find(c => c.id === chId) : null;
    const rawQuestions = (Array.isArray(preloadedQuestions) && preloadedQuestions.length > 0)
      ? preloadedQuestions
      : await MT_TopicStore.loadTopicQuestions('lsa_subjects', subjId, chId);

    if (!ch || !Array.isArray(rawQuestions) || rawQuestions.length === 0) {
      showToast('⚠️ टॉपिक लोड नहीं हो सका, कृपया पुनः प्रयास करें।');
      return;
    }

    const sorted = orderQuestionsUnsolvedFirstOnReopen(rawQuestions);
    openQuizWorkspace({
      type: subjId === 'computer' ? 'computer' : 'subject',
      subCategory: subjId,
      chapterId: chId,
      title: `${ch.title}`,
      questions: sorted.ordered,
      priorSolvedSplitIndex: sorted.splitIndex,
      priorSolvedCount: sorted.priorSolvedCount
    });
  }

  function openLsaSubjectWorkspace(subjId) {
    openSubjectDetail(subjId);
  }

  function findQuestionForBookmark(qId) {
    if (!qId) return null;
    if (AppState.activeContext && Array.isArray(AppState.activeContext.questions)) {
      const hit = AppState.activeContext.questions.find(item => item && item.id === qId);
      if (hit) return hit;
    }
    if (AppState.bookmarks && AppState.bookmarks[qId]) {
      return AppState.bookmarks[qId];
    }
    const caKeys = ['national_ca', 'rajasthan_ca'];
    for (let i = 0; i < caKeys.length; i++) {
      const cat = AppState.db && AppState.db[caKeys[i]];
      if (cat && cat.dates) {
        const dates = Object.values(cat.dates);
        for (let j = 0; j < dates.length; j++) {
          const qs = dates[j] && dates[j].questions;
          if (Array.isArray(qs)) {
            const hit = qs.find(item => item && item.id === qId);
            if (hit) return hit;
          }
        }
      }
    }
    return null;
  }

  function toggleBookmark(qId, triggerBtn) {
    const q = findQuestionForBookmark(qId);
    if (!q) return;

    const prevScrollY = window.scrollY || window.pageYOffset || 0;
    let isNowBookmarked = false;

    if (AppState.bookmarks[qId]) {
      delete AppState.bookmarks[qId];
      _sessionRemovedBookmarkIds.add(qId);
      isNowBookmarked = false;
    } else {
      // Auto tag based on context
      let tag = 'gk';
      const ctxType = AppState.activeContext ? AppState.activeContext.type : '';
      if (ctxType === 'ca' || (q.id && (q.id.startsWith('NAT_') || q.id.startsWith('RAJ_CA_')))) {
        tag = 'ca';
      } else if (ctxType === 'subject' || ctxType === 'computer' || (q.id && SUBJECT_QID_PREFIX_RE.test(String(q.id)))) {
        tag = 'subject';
      }
      _sessionRemovedBookmarkIds.delete(qId);
      AppState.bookmarks[qId] = Object.assign({}, q, { bookmarkTag: tag });
      isNowBookmarked = true;
    }

    saveBookmarks();

    // Update bookmark button(s) in-place WITHOUT calling renderQuizContent()
    // so the MCQ list DOM is never destroyed/rebuilt and scroll position never jumps.
    const allBtns = document.querySelectorAll('.mcq-bookmark-btn[data-qid]');
    for (let i = 0; i < allBtns.length; i++) {
      const btn = allBtns[i];
      if (btn.getAttribute('data-qid') === String(qId)) {
        btn.classList.toggle('bookmarked', isNowBookmarked);
        btn.textContent = isNowBookmarked ? '★' : '☆';
        btn.setAttribute('aria-pressed', isNowBookmarked ? 'true' : 'false');
        btn.title = isNowBookmarked ? 'बुकमार्क हटाएं' : 'बुकमार्क करें';
      }
    }

    if (triggerBtn && typeof triggerBtn.blur === 'function') {
      triggerBtn.blur();
    }

    // Defensive scroll lock: prevent mobile browsers/WebView from auto-scrolling on tap/focus
    if (Math.abs((window.scrollY || window.pageYOffset || 0) - prevScrollY) > 2) {
      window.scrollTo(0, prevScrollY);
    }
  }

  function openVaultWorkspace() {
    const vaultItems = Object.values(AppState.wrongVault);
    if (vaultItems.length === 0) {
      showToast('गलत सवालों की तिजोरी खाली है! सभी उत्तर सही हैं!');
      return;
    }

    AppState.sessionAnswers = {};
    AppState.examAnswers = {};

    openQuizWorkspace({
      type: 'vault',
      isSession: true,
      subCategory: 'wrong_vault',
      dateKey: null,
      title: `🚨 गलत सवाल तिजोरी (${vaultItems.length} कमजोर प्रश्न री-टेस्ट)`,
      questions: vaultItems.map(v => v.questionObj)
    });
  }

  function openBookmarksWorkspace() {
    const bookmarkItems = Object.values(AppState.bookmarks);
    if (bookmarkItems.length === 0) {
      showToast('कोई बुकमार्क सवाल सहेजा नहीं गया है।');
      return;
    }

    openQuizWorkspace({
      type: 'bookmarks',
      subCategory: 'saved_bookmarks',
      dateKey: null,
      title: '★ बुकमार्क सवाल (Saved Bookmarks)',
      questions: bookmarkItems
    });

    const filterBar = document.getElementById('workspace-bookmark-filters');
    if (filterBar) {
      filterBar.style.display = 'flex';
      currentBookmarkFilter = 'all';
      filterBar.querySelectorAll('.folder-chip').forEach(c => {
        c.classList.toggle('active', c.getAttribute('data-tag') === 'all');
      });
    }
  }

  // ================= GEMINI AI QUESTION GENERATION =================
  async function generateMCQsWithGemini(_apiKey, text, topicTitle) {
    if (window.MTCloud && typeof window.MTCloud.generateMCQsWithGemini === 'function') {
      return window.MTCloud.generateMCQsWithGemini(text, topicTitle || 'अध्याय', 12);
    }
    const response = await fetch('/api/gemini/generate-mcqs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: String(text || '').slice(0, 28000),
        topicTitle: topicTitle || 'अध्याय',
        count: 12
      })
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || ('Gemini API Error (' + response.status + ')'));
    }
    return data.questions || [];
  }

  // ================= ADD / SYNC DOCUMENT CONTROLLER =================
  async function handleAddOrSyncDoc() {
    const categorySelect = document.getElementById('target-category-select');
    const docUrlInput = document.getElementById('doc-url-input');
    const chapterTitleInput = document.getElementById('chapter-title-input');
    const rawTextInput = document.getElementById('raw-text-input');
    const syncStatusEl = document.getElementById('doc-sync-status-msg');

    const targetCat = categorySelect.value;
    const docUrl = docUrlInput.value.trim();
    const rawText = rawTextInput.value.trim();
    const chTitle = chapterTitleInput.value.trim() || 'अध्याय 1';
    const geminiApiKey = "server-managed";

    if (!docUrl && !rawText) {
      showToast('कृपया गूगल डॉक्स URL या टेक्स्ट नोट्स दर्ज करें।');
      return;
    }

    syncStatusEl.style.display = 'block';
    syncStatusEl.innerHTML = `🔄 सामग्री लोड और प्रोसेस की जा रही है...`;

    try {
      await ensureParserLoaded();
      let content = rawText;
      if (!content && docUrl) {
        content = await window.TaiyariParser.fetchGoogleDocText(docUrl);
      }

      if (targetCat === 'national_ca' || targetCat === 'rajasthan_ca') {
        // Collect existing question IDs for incremental re-sync
        const existingMap = {};
        const targetObj = AppState.db[targetCat];
        if (targetObj && targetObj.dates) {
          Object.values(targetObj.dates).forEach(d => {
            (d.questions || []).forEach(q => existingMap[q.id] = q);
          });
        }

        const parseResult = window.TaiyariParser.parseCurrentAffairsText(content, existingMap, targetCat === 'rajasthan_ca');
        
        // Merge into target
        if (!AppState.db[targetCat]) {
          AppState.db[targetCat] = { linked: true, doc_url: docUrl, dates: {} };
        }
        const syncReport = reconcileCategoryDatesFromDoc(targetCat, parseResult.parsedDates || {});
        AppState.db[targetCat].linked = true;
        AppState.db[targetCat].doc_url = docUrl || AppState.db[targetCat].doc_url;
        AppState.db[targetCat].last_synced = new Date().toISOString();

        saveDatabase();
        if (window.MTCloud && window.MTCloud.getCurrentUser() && docUrl) {
          const gIdMatch = docUrl.match(/\/d\/([a-zA-Z0-9_-]{10,})/);
          if (gIdMatch) {
            window.MTCloud.saveSharedDoc({
              title: chTitle || targetCat,
              category: targetCat,
              docUrl: docUrl,
              googleDocId: gIdMatch[1],
              questionCount: parseResult.newlyAddedCount || 1
            }).catch(() => {});
          }
        }
        syncStatusEl.innerHTML = `✅ इंक्रीमेंटल री-सिंक सफल! ${parseResult.newlyAddedCount} नए प्रश्न जोड़े गए (${parseResult.totalDates} तारीखें)।`;
      } else if (targetCat.startsWith('gk_') || ['geography', 'art_culture', 'history', 'polity', 'computer', 'science'].includes(targetCat)) {
        const gkKey = targetCat.replace('gk_', '');
        if (!AppState.db.rajasthan_gk[gkKey]) {
          AppState.db.rajasthan_gk[gkKey] = { id: gkKey, title: gkKey, linked: true, chapters: [] };
        }
        const catObj = AppState.db.rajasthan_gk[gkKey];
        catObj.linked = true;
        catObj.doc_url = docUrl || catObj.doc_url;
        catObj.last_synced = new Date().toISOString();

        let aiQuestions = null;
        if (geminiApiKey) {
          try {
            syncStatusEl.innerHTML = `🤖 Google Gemini AI द्वारा प्रश्न व 4 सटीक विकल्प तैयार किए जा रहे हैं...`;
            const rawAiQs = await generateMCQsWithGemini(geminiApiKey, content, chTitle);
            if (rawAiQs && rawAiQs.length > 0) {
              if (!catObj.chapters) catObj.chapters = [];
              const chNum = catObj.chapters.length + 1;
              const chId = `${gkKey}_ch_${chNum}`;
              aiQuestions = rawAiQs.map((q, idx) => ({
                id: `${gkKey.toUpperCase()}_Q_${chNum}_${idx + 1}`,
                chapter_id: chId,
                topic: chTitle,
                question: q.question,
                options: q.options,
                correct_index: q.correct_index,
                note: q.note.startsWith('नोट:') ? q.note : `नोट: ${q.note}`,
                explanation: q.note,
                one_liner: `${q.question} ➔ **${q.options[q.correct_index]}**`
              }));
            }
          } catch (aiErr) {
            console.warn("Gemini generation error, fallback to parser:", aiErr);
          }
        }

        if (aiQuestions && aiQuestions.length > 0) {
          const chNum = catObj.chapters.length + 1;
          catObj.chapters.push({
            id: `${gkKey}_ch_${chNum}`,
            number: chNum,
            title: chTitle,
            questions: aiQuestions
          });
          syncStatusEl.innerHTML = `✨ Google Gemini AI द्वारा '${chTitle}' में ${aiQuestions.length} प्रामाणिक प्रश्न तैयार किए गए!`;
        } else {
          const parseRes = window.TaiyariParser.parseChapterOrTextbookNotes(content, chTitle);
          const parsedChapters = Array.isArray(parseRes) ? parseRes : (parseRes && Array.isArray(parseRes.chapters) ? parseRes.chapters : []);
          const isMulti = Array.isArray(parseRes) ? parsedChapters.length > 1 : !!(parseRes && parseRes.isMultiChapter);
          if (isMulti && parsedChapters.length > 0) {
            catObj.chapters = parsedChapters;
            let totalQ = 0;
            catObj.chapters.forEach(c => totalQ += (c.questions || []).length);
            syncStatusEl.innerHTML = `✅ ${catObj.title} के सभी ${parsedChapters.length} अध्याय और ${totalQ} MCQ सफलतापूर्वक तैयार हुए!`;
          } else if (parsedChapters[0]) {
            if (!catObj.chapters) catObj.chapters = [];
            catObj.chapters.push(parsedChapters[0]);
            syncStatusEl.innerHTML = `✅ अध्याय '${chTitle}' में ${(parsedChapters[0].questions || []).length} प्रश्न जोड़े गए!`;
          }
        }

        saveDatabase();
      } else if (targetCat.startsWith('lsa_')) {
        const subjId = targetCat.replace('lsa_', '');
        const subjObj = AppState.db.lsa_subjects[subjId];
        subjObj.linked = true;
        subjObj.doc_url = docUrl || subjObj.doc_url;
        subjObj.last_synced = new Date().toISOString();

        let aiQuestions = null;
        if (geminiApiKey) {
          try {
            syncStatusEl.innerHTML = `🤖 Google Gemini AI द्वारा प्रश्न व 4 सटीक विकल्प तैयार किए जा रहे हैं...`;
            const rawAiQs = await generateMCQsWithGemini(geminiApiKey, content, chTitle);
            if (rawAiQs && rawAiQs.length > 0) {
              if (!subjObj.chapters) subjObj.chapters = [];
              const chNum = subjObj.chapters.length + 1;
              const chId = `${subjId}_ch_${chNum}`;
              aiQuestions = rawAiQs.map((q, idx) => ({
                id: `LSA_${subjId.toUpperCase()}_Q_${chNum}_${idx + 1}`,
                chapter_id: chId,
                topic: chTitle,
                question: q.question,
                options: q.options,
                correct_index: q.correct_index,
                note: q.note.startsWith('नोट:') ? q.note : `नोट: ${q.note}`,
                explanation: q.note,
                one_liner: `${q.question} ➔ **${q.options[q.correct_index]}**`
              }));
            }
          } catch (aiErr) {
            console.warn("Gemini generation error, fallback to parser:", aiErr);
          }
        }

        if (aiQuestions && aiQuestions.length > 0) {
          const chNum = subjObj.chapters.length + 1;
          subjObj.chapters.push({
            id: `${subjId}_ch_${chNum}`,
            number: chNum,
            title: chTitle,
            questions: aiQuestions
          });
          syncStatusEl.innerHTML = `✨ Google Gemini AI द्वारा '${subjObj.title}' में '${chTitle}' (${aiQuestions.length} प्रश्न) तैयार किए गए!`;
        } else {
          const parseRes = window.TaiyariParser.parseChapterOrTextbookNotes(content, chTitle);
          const parsedChapters = Array.isArray(parseRes) ? parseRes : (parseRes && Array.isArray(parseRes.chapters) ? parseRes.chapters : []);
          const isMulti = Array.isArray(parseRes) ? parsedChapters.length > 1 : !!(parseRes && parseRes.isMultiChapter);
          if (isMulti && parsedChapters.length > 0) {
            subjObj.chapters = parsedChapters;
            let totalQ = 0;
            subjObj.chapters.forEach(c => totalQ += (c.questions || []).length);
            syncStatusEl.innerHTML = `✅ ${subjObj.title} के सभी ${parsedChapters.length} अध्याय और ${totalQ} प्रश्न तैयार!`;
          } else if (parsedChapters[0]) {
            if (!subjObj.chapters) subjObj.chapters = [];
            subjObj.chapters.push(parsedChapters[0]);
            syncStatusEl.innerHTML = `✅ ${subjObj.title} में अध्याय '${chTitle}' (${(parsedChapters[0].questions || []).length} प्रश्न) जोड़ा गया!`;
          }
        }

        saveDatabase();
      }

      renderSettingsTab();
      renderCurrentAffairsTab();
    } catch (err) {
      console.error(err);
      syncStatusEl.innerHTML = `❌ त्रुटि: ${err.message}`;
    }
  }

  async function handleIncrementalSync(targetCat) {
    const docUrl2027 = targetCat === 'rajasthan_ca'
      ? 'https://docs.google.com/document/d/1BtQIOtVwyL4_mg2jvDwJoKzZjnSTXzbBijUYrWn_0wY/edit?usp=drivesdk'
      : 'https://docs.google.com/document/d/1Bazef7Oz29rjmNMJGsvNWTg345ykzvHiUenBHOl8kxI/edit?usp=drivesdk';

    const btn = document.querySelector('[data-action="sync-current-affairs"]');
    if (btn) btn.innerHTML = `🔄 सिंक हो रहा है...`;

    try {
      await ensureParserLoaded();
      const existingMap = {};
      const targetObj = AppState.db[targetCat];
      if (targetObj && targetObj.dates) {
        delete targetObj.dates['parsedDates'];
        delete targetObj.dates['newlyAddedCount'];
        delete targetObj.dates['totalDates'];
        Object.values(targetObj.dates).forEach(d => {
          (d.questions || []).forEach(q => existingMap[q.id] = q);
        });
      }

      // 2026 CA data is permanently frozen inside public/initial_data.js (offline forever).
      // Sync fetches ONLY the 2027+ Google Doc and preserves all 2026 dates untouched.
      let err2027 = null;
      let dateMap2027 = {};
      try {
        const text2027 = await window.TaiyariParser.fetchGoogleDocText(docUrl2027);
        if (text2027 && text2027.trim().length > 0 && !/^<!doctype html/i.test(text2027.trim())) {
          const res2027 = window.TaiyariParser.parseCurrentAffairsText(text2027, existingMap, targetCat === 'rajasthan_ca', 2027);
          dateMap2027 = (res2027 && res2027.parsedDates) ? res2027.parsedDates : (res2027 || {});
        } else if (text2027 && /^<!doctype html/i.test(text2027.trim())) {
          err2027 = new Error('2027 Doc private');
        }
      } catch (fetchErr2027) {
        err2027 = fetchErr2027;
        console.warn('[CA Sync] 2027 Doc fetch failed:', targetCat, fetchErr2027 && fetchErr2027.message);
      }

      const syncReport = reconcileCategoryDatesFromDoc(targetCat, dateMap2027, true);
      const newlyAdded = syncReport.addedCount || 0;

      AppState.db[targetCat].last_synced = new Date().toISOString();
      saveDatabase();
      renderCurrentAffairsTab();
      if (AppState.isInsideCaDetail) {
        if (AppState.activeCaDateKey && AppState.activeCaDateKey.startsWith(selectedCaMonth + '-')) {
          handleCalendarDateTap(AppState.activeCaDateKey);
        } else {
          selectDateForActiveCalendarMonth(selectedCaMonth);
        }
      }
      if (err2027 && newlyAdded === 0) {
        showToast('⚠️ 2027 Doc लोड नहीं हुआ — कृपया Google Drive शेयरिंग व इंटरनेट जांचें।');
      } else {
        showToast(newlyAdded > 0
          ? `✨ सिंक सफल! ${newlyAdded} नए 2027 प्रश्न अपडेट हो गए।`
          : `✅ 2027 डेटा अपडेट है (2026 डेटा ऐप में स्थायी सुरक्षित है)।`);
      }
    } catch (e) {
      console.warn("Doc sync background error (offline data intact):", e);
      showToast(`⚠️ सिंक में समस्या आई: इंटरनेट कनेक्शन जांचें`);
    } finally {
      if (btn) btn.innerHTML = `🔄 सिंक करें`;
    }
  }

  // ================= IN-APP LIVE UPDATE & AUTO-NOTIFICATION ENGINE (UNIFIED TOP-ONLY) =================
  let latestUpdateRelease = null;
  let isCheckingAppUpdate = false;

  function getActiveGithubRepo() {
    const raw = (window.MT_GITHUB_REPO && String(window.MT_GITHUB_REPO).trim()) || '';
    if (raw && raw !== 'revantram/meri-taiyari-mcq-prep') return raw;
    return 'revantram/Meri-Teyari-';
  }

  function setDevUpdateStatusBox(type, html) {
    const box = document.getElementById('dev-update-status-box');
    if (!box) return;
    if (!html) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    const styles = {
      info: { bg: 'rgba(37, 99, 235, 0.10)', border: 'rgba(37, 99, 235, 0.25)', color: 'var(--primary)' },
      success: { bg: 'rgba(16, 185, 129, 0.12)', border: 'rgba(16, 185, 129, 0.30)', color: '#059669' },
      warn: { bg: 'rgba(245, 158, 11, 0.12)', border: 'rgba(245, 158, 11, 0.32)', color: '#b45309' },
      error: { bg: 'rgba(239, 68, 68, 0.10)', border: 'rgba(239, 68, 68, 0.28)', color: '#dc2626' }
    };
    const st = styles[type] || styles.info;
    box.style.display = 'block';
    box.style.background = st.bg;
    box.style.border = `1px solid ${st.border}`;
    box.style.color = st.color;
    box.innerHTML = html;
  }

  async function fetchLatestGithubRelease(repo) {
    const headers = { 'Accept': 'application/vnd.github+json' };
    const fetchWithTimeout = async (url, ms = 10000) => {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
      try {
        return await fetch(url, {
          headers,
          cache: 'no-store',
          signal: ctrl ? ctrl.signal : undefined
        });
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    const latestRes = await fetchWithTimeout(`https://api.github.com/repos/${repo}/releases/latest`);
    if (latestRes.ok) {
      const rel = await latestRes.json();
      if (rel && rel.tag_name) return { ok: true, release: rel };
    }

    // Fallback: list recent releases (handles repos without a release explicitly flagged as latest)
    if (latestRes.status === 404) {
      const listRes = await fetchWithTimeout(`https://api.github.com/repos/${repo}/releases?per_page=5`);
      if (listRes.ok) {
        const list = await listRes.json();
        if (Array.isArray(list) && list.length > 0) {
          const picked = list.find(r => !r.draft && Array.isArray(r.assets) && r.assets.some(a => a?.name?.endsWith('.apk')))
            || list.find(r => !r.draft)
            || list[0];
          if (picked && picked.tag_name) return { ok: true, release: picked };
        }
      }
    }

    return { ok: false, status: latestRes.status };
  }

  function getInstalledAppVersionInfo() {
    let versionName = APP_VERSION;
    let versionCode = APP_BUILD_CODE;
    try {
      const bridge = getNativeAndroidBridge();
      if (bridge && typeof bridge.getInstalledVersionName === 'function') {
        const nativeName = String(bridge.getInstalledVersionName() || '').trim().replace(/^v/i, '');
        if (nativeName) versionName = nativeName;
      }
      if (bridge && typeof bridge.getInstalledVersionCode === 'function') {
        const nativeCode = Number(bridge.getInstalledVersionCode());
        if (Number.isFinite(nativeCode) && nativeCode > 0) versionCode = nativeCode;
      }
    } catch (e) {}
    return { versionName, versionCode };
  }

  function extractReleaseBuildCode(release) {
    if (!release) return 0;
    const body = String(release.body || '');
    const m = body.match(/versionCode\s*[:=]\s*(\d{3,8})/i);
    return m ? parseInt(m[1], 10) : 0;
  }

  function getReleaseIdentityKey(release) {
    if (!release) return '';
    const tag = String(release.tag_name || '').trim();
    const code = extractReleaseBuildCode(release);
    return `${tag}#${code || release.id || ''}`;
  }

  function isReleaseNewerThanInstalled(release, installed) {
    if (!release || !release.tag_name) return false;
    const cleanLatest = String(release.tag_name).trim().replace(/^v/i, '');
    const cleanCurrent = String(installed.versionName || APP_VERSION).trim().replace(/^v/i, '');
    const cmp = compareSemver(cleanLatest, cleanCurrent);
    // Strictly require a higher semantic version (e.g. 6.4.6 > 6.4.5).
    // Never re-prompt the same version tag (e.g. v6.4.4 -> v6.4.4) when CI run number differs.
    return cmp > 0;
  }

  function formatReleaseNotesHtml(rawBody) {
    const safeEscape = (str) => String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const lines = String(rawBody || '')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      return '<div style="padding:2px 0;">नवीनतम प्रश्न, सुधार एवं बेहतर प्रदर्शन शामिल किए गए हैं।</div>';
    }
    const items = [];
    for (const line of lines) {
      // Skip raw markdown heading lines like "### ✨ इस रिलीज़ में नया क्या है"
      if (/^#{1,4}\s*/.test(line)) continue;
      let cleaned = line.replace(/^[-*•]\s+/, '').trim();
      cleaned = safeEscape(cleaned)
        .replace(/\*\*([^*]+)\*\*/g, '<strong style="color: var(--text-main);">$1</strong>')
        .replace(/`([^`]+)`/g, '<span style="font-family:monospace; font-size:11.5px; opacity:0.85;">$1</span>');
      if (cleaned) {
        items.push(`<div style="display:flex; gap:7px; align-items:flex-start; margin-bottom:6px;"><span style="color:var(--primary); font-weight:800; line-height:1.45;">•</span><span>${cleaned}</span></div>`);
      }
    }
    return items.length > 0
      ? items.join('')
      : '<div style="padding:2px 0;">नवीनतम प्रश्न, सुधार एवं बेहतर प्रदर्शन शामिल किए गए हैं।</div>';
  }

  async function checkForAppUpdates(isManual = false) {
    // Automatic APK update popups only apply to the installed Android APK, not web/iOS PWA browsers
    const isAndroidApkEnv = Boolean(getNativeAndroidBridge()) || (window.location && window.location.protocol === 'file:');
    if (!isManual && !isAndroidApkEnv) {
      const b = document.getElementById('app-update-top-banner');
      if (b) b.style.display = 'none';
      return;
    }

    if (isCheckingAppUpdate) return;
    isCheckingAppUpdate = true;

    const installed = getInstalledAppVersionInfo();
    const currentVersion = installed.versionName;
    const repo = getActiveGithubRepo();
    const banner = document.getElementById('app-update-top-banner');
    const bannerVer = document.getElementById('banner-update-version');
    const checkBtn = document.getElementById('btn-check-update');

    if (isManual && window.location.protocol.startsWith('http')) {
      if (checkBtn) {
        checkBtn.disabled = true;
        checkBtn.style.opacity = '0.78';
        checkBtn.innerHTML = '<span>⏳ पेज रीफ़्रेश हो रहा है...</span>';
      }
      setDevUpdateStatusBox('info', '🔄 नया अपडेट लोड करने के लिए पेज फिर से लोड हो रहा है...');
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
      } catch (_) {}
      window.location.reload();
      return;
    }

    if (isManual) {
      if (checkBtn) {
        checkBtn.disabled = true;
        checkBtn.style.opacity = '0.78';
        checkBtn.innerHTML = '<span>⏳ अपडेट की जांच हो रही है...</span>';
      }
      setDevUpdateStatusBox('info', '🔍 नए अपडेट की जांच की जा रही है...');
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (isManual) {
          setDevUpdateStatusBox('warn', '📶 इंटरनेट कनेक्शन उपलब्ध नहीं है। कृपया डेटा या Wi-Fi चालू करके पुनः प्रयास करें।');
          showToast('इंटरनेट कनेक्शन उपलब्ध नहीं है।');
        }
        return;
      }

      const result = await fetchLatestGithubRelease(repo);

      if (!result.ok || !result.release) {
        if (banner) banner.style.display = 'none';
        if (isManual) {
          const reason = result.status === 403
            ? 'सर्वर अनुरोध सीमा पूरी हो गई है। कुछ मिनट बाद पुनः प्रयास करें।'
            : (result.status === 404
              ? 'अभी कोई नया अपडेट उपलब्ध नहीं है।'
              : 'अपडेट सर्वर से कनेक्ट नहीं हो सका।');
          setDevUpdateStatusBox('warn', `⚠️ ${reason}`);
          showToast(reason);
        }
        return;
      }

      const release = result.release;
      const latestTag = String(release.tag_name || '').trim();
      const isNewer = isReleaseNewerThanInstalled(release, installed);
      latestUpdateRelease = release;

      const apkAsset = (release.assets || []).find(a => a && a.name && a.name.endsWith('.apk'));
      const updatedDateStr = (apkAsset?.updated_at || release.published_at)
        ? new Date(apkAsset?.updated_at || release.published_at).toLocaleDateString('hi-IN', { day: 'numeric', month: 'short', year: 'numeric' })
        : '';

      if (isNewer) {
        if (banner) banner.style.display = 'flex';
        if (bannerVer) bannerVer.textContent = latestTag;

        if (window.AndroidNative && typeof window.AndroidNative.showUpdateAvailableNotification === 'function') {
          window.AndroidNative.showUpdateAvailableNotification(latestTag, 'नया अपडेट उपलब्ध है! ऐप खोलकर एक क्लिक में अपडेट करें।');
        } else if (window.AndroidInterface && typeof window.AndroidInterface.showUpdateAvailableNotification === 'function') {
          window.AndroidInterface.showUpdateAvailableNotification(latestTag, 'नया अपडेट उपलब्ध है! ऐप खोलकर एक क्लिक में अपडेट करें।');
        }

        if (isManual) {
          setDevUpdateStatusBox(
            'success',
            `🚀 नया अपडेट उपलब्ध है: <strong>${latestTag}</strong><br><button type="button" class="btn btn-primary btn-sm" data-action="open-latest-update-modal" style="margin-top:8px; width:100%; font-size:12.5px; font-weight:800;">⬇️ अभी अपडेट करें (${latestTag})</button>`
          );
          openAppUpdateModal(release, currentVersion);
        } else {
          // Automatic popup right on app open whenever a newer version is available
          let dismissedKey = '';
          try { dismissedKey = sessionStorage.getItem('mt_dismissed_update_key') || ''; } catch (e) {}
          if (dismissedKey !== getReleaseIdentityKey(release)) {
            openAppUpdateModal(release, currentVersion);
          }
        }
      } else {
        if (banner) banner.style.display = 'none';
        if (isManual) {
          const datePart = updatedDateStr ? ` • रिलीज़ दिनांक: ${updatedDateStr}` : '';
          setDevUpdateStatusBox(
            'success',
            `✅ आपका ऐप नवीनतम संस्करण (<strong>v${currentVersion}</strong>) पर है${datePart}`
          );
          showToast(`✅ आपका ऐप पहले से नवीनतम संस्करण (v${currentVersion}) पर है।`);
        }
      }
    } catch (e) {
      console.warn("App update check failed:", e);
      if (isManual) {
        setDevUpdateStatusBox('error', '⚠️ अपडेट की जांच पूरी नहीं हो सकी। कृपया इंटरनेट कनेक्शन जांचें और पुनः प्रयास करें।');
        showToast('इंटरनेट कनेक्शन जांचें या थोड़ी देर बाद प्रयास करें।');
      }
    } finally {
      isCheckingAppUpdate = false;
      if (checkBtn) {
        checkBtn.disabled = false;
        checkBtn.style.opacity = '';
        checkBtn.innerHTML = '<span>🔄 अपडेट की जांच करें</span>';
      }
    }
  }

  function compareSemver(v1, v2) {
    const p1 = v1.split('.').map(n => parseInt(n, 10) || 0);
    const p2 = v2.split('.').map(n => parseInt(n, 10) || 0);
    const len = Math.max(p1.length, p2.length);
    for (let i = 0; i < len; i++) {
      const num1 = p1[i] || 0;
      const num2 = p2[i] || 0;
      if (num1 > num2) return 1;
      if (num1 < num2) return -1;
    }
    return 0;
  }

  function openAppUpdateModal(release, currentVer) {
    const modal = document.getElementById('modal-app-update');
    if (!modal || !release) return;

    const promptView = document.getElementById('update-prompt-view');
    const downloadView = document.getElementById('update-download-view');
    const currentVerEl = document.getElementById('update-current-ver');
    const newVerEl = document.getElementById('update-new-ver');
    const sizeBadgeEl = document.getElementById('update-apk-size-badge');
    const titleEl = document.getElementById('update-release-title');
    const notesEl = document.getElementById('update-release-notes');

    if (promptView) promptView.style.display = 'block';
    if (downloadView) downloadView.style.display = 'none';

    const cleanCur = String(currentVer || APP_VERSION).replace(/^v/i, '');
    const latestTag = String(release.tag_name || `v${APP_VERSION}`);
    if (currentVerEl) currentVerEl.textContent = `v${cleanCur}`;
    if (newVerEl) newVerEl.textContent = latestTag;
    if (titleEl) titleEl.textContent = `मेरी तैयारी ${latestTag} तैयार है`;

    const apkAsset = (release.assets || []).find(a => a && a.name && a.name.endsWith('.apk'));
    if (sizeBadgeEl) {
      if (apkAsset && apkAsset.size > 0) {
        sizeBadgeEl.textContent = `${(apkAsset.size / (1024 * 1024)).toFixed(1)} MB`;
        sizeBadgeEl.style.display = 'inline-block';
      } else {
        sizeBadgeEl.style.display = 'none';
      }
    }

    if (notesEl) {
      notesEl.innerHTML = formatReleaseNotesHtml(release.body);
    }

    // Close settings drawer cleanly if open so popup is centered and unobstructed
    if (typeof closeSettingsDrawer === 'function') {
      try { closeSettingsDrawer(); } catch (e) {}
    }

    openModal(modal);
  }

  function startActualAppUpdateDownload() {
    const promptView = document.getElementById('update-prompt-view');
    const downloadView = document.getElementById('update-download-view');
    if (promptView) promptView.style.display = 'none';
    if (downloadView) downloadView.style.display = 'block';

    const circleBar = document.getElementById('update-circle-bar');
    const percentText = document.getElementById('update-percent-text');
    const sizeText = document.getElementById('update-size-text');
    const statusMsg = document.getElementById('update-live-status');
    const successBox = document.getElementById('update-success-box');

    const circumference = 314.16;
    if (circleBar) {
      circleBar.style.strokeDashoffset = circumference;
      circleBar.style.stroke = 'var(--primary)';
    }
    if (percentText) percentText.textContent = '0%';
    if (sizeText) sizeText.textContent = 'कनेक्ट हो रहा है...';
    if (statusMsg) statusMsg.textContent = 'नया अपडेट डाउनलोड हो रहा है...';
    if (successBox) successBox.style.display = 'none';

    const repo = getActiveGithubRepo();
    const apkAsset = (latestUpdateRelease?.assets || []).find(a => a.name && a.name.endsWith('.apk'));
    const downloadUrl = apkAsset
      ? apkAsset.browser_download_url
      : (latestUpdateRelease?.tag_name
        ? `https://github.com/${repo}/releases/download/${latestUpdateRelease.tag_name}/MeriTaiyari_MCQ_Prep.apk`
        : `https://github.com/${repo}/releases/latest/download/MeriTaiyari_MCQ_Prep.apk`);
    const targetVer = latestUpdateRelease?.tag_name || `v${APP_VERSION}`;

    if (window.AndroidNative && typeof window.AndroidNative.downloadAndInstallApk === 'function') {
      window.AndroidNative.downloadAndInstallApk(downloadUrl, targetVer);
    } else if (window.AndroidInterface && typeof window.AndroidInterface.downloadAndInstallApk === 'function') {
      window.AndroidInterface.downloadAndInstallApk(downloadUrl, targetVer);
    } else {
      // Browser 1-click direct download via anchor element
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.setAttribute('download', 'MeriTaiyari_MCQ_Prep.apk');
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      if (circleBar) {
        circleBar.style.strokeDashoffset = 0;
        circleBar.style.stroke = '#10b981';
      }
      if (percentText) percentText.textContent = '100%';
      if (sizeText) sizeText.textContent = 'डाउनलोड प्रारंभ';
      if (statusMsg) statusMsg.textContent = '✅ अपडेट APK डाउनलोड शुरू हो गया है। डाउनलोड पूरा होने पर फाइल खोलकर अपडेट करें।';
    }
  }

  // Native Callbacks from Android Java
  window.onUpdateDownloadProgress = function(percent, downloadedBytes, totalBytes) {
    const circleBar = document.getElementById('update-circle-bar');
    const percentText = document.getElementById('update-percent-text');
    const sizeText = document.getElementById('update-size-text');
    const statusMsg = document.getElementById('update-live-status');

    const circumference = 314.16;
    if (circleBar) {
      const offset = circumference - (circumference * Math.min(100, Math.max(0, percent)) / 100);
      circleBar.style.strokeDashoffset = offset;
    }
    if (percentText) percentText.textContent = `${percent}%`;

    const dlMb = (downloadedBytes / (1024 * 1024)).toFixed(1);
    const totMb = totalBytes > 0 ? (totalBytes / (1024 * 1024)).toFixed(1) : '10.5';
    if (sizeText) sizeText.textContent = `${dlMb} / ${totMb} MB`;

    if (statusMsg) {
      if (percent < 20) {
        statusMsg.textContent = 'डाउनलोड प्रारंभ हो रहा है...';
      } else if (percent < 95) {
        statusMsg.textContent = `नया अपडेट डाउनलोड हो रहा है (${percent}%)...`;
      } else {
        statusMsg.textContent = 'अपडेट पैकेज तैयार किया जा रहा है...';
      }
    }
  };

  window.onUpdateDownloadComplete = function(filePath) {
    const circleBar = document.getElementById('update-circle-bar');
    const percentText = document.getElementById('update-percent-text');
    const statusMsg = document.getElementById('update-live-status');
    const successBox = document.getElementById('update-success-box');

    if (circleBar) {
      circleBar.style.strokeDashoffset = 0;
      circleBar.style.stroke = '#10b981';
    }
    if (percentText) percentText.textContent = '100%';
    if (statusMsg) statusMsg.textContent = '✅ डाउनलोड पूर्ण! अपडेट इंस्टॉलेशन प्रारंभ हो रहा है...';
    if (successBox) successBox.style.display = 'block';

    const pathBox = successBox.querySelector('.update-saved-file-card div:last-child');
    if (pathBox && filePath) {
      pathBox.textContent = `📁 ${filePath}`;
    }
  };

  window.onUpdateDownloadError = function(errMsg) {
    const statusMsg = document.getElementById('update-live-status');
    if (statusMsg) {
      statusMsg.innerHTML = `<span style="color: #ef4444; font-weight: 700;">❌ डाउनलोड विफल: ${errMsg}</span><br><button class="btn btn-primary btn-sm" data-action="start-update-download" style="margin-top: 10px; padding: 8px 16px; border-radius: 10px;">🔄 पुनः प्रयास करें</button>`;
    }
  };

  window.checkForAppUpdates = checkForAppUpdates;

  // ================= IN-APP iOS APP LINK GENERATOR & SHARE =================
  const CUSTOM_IOS_SHARE_URL_KEY = 'mt_custom_ios_share_url';

  function getGitHubPagesIosUrl() {
    const repo = getActiveGithubRepo();
    const parts = String(repo || 'revantram/Meri-Teyari-').split('/');
    const owner = (parts[0] || 'revantram').toLowerCase();
    const repoName = parts[1] || 'Meri-Teyari-';
    return `https://${owner}.github.io/${repoName}/`;
  }

  function getLivePublicWebUrl() {
    if (typeof window === 'undefined' || !window.location) return '';
    const { protocol, hostname, origin, pathname } = window.location;
    if (protocol !== 'https:') return '';
    // Exclude private dev preview hostnames and localhost
    if (/^(localhost|127\.0\.0\.1)$/i.test(hostname) || /^ais-dev-/i.test(hostname)) {
      return '';
    }
    const cleanPath = (pathname || '/').replace(/\/index\.html$/i, '/');
    const baseDir = cleanPath.endsWith('/') ? cleanPath : cleanPath.replace(/[^/]*$/, '');
    return `${origin}${baseDir}`;
  }

  function getCanonicalIosShareUrl() {
    try {
      const custom = (localStorage.getItem(CUSTOM_IOS_SHARE_URL_KEY) || '').trim();
      if (/^https?:\/\/\S+/i.test(custom)) return custom;
    } catch (_) {}
    const livePublic = getLivePublicWebUrl();
    if (livePublic) return livePublic;
    return getGitHubPagesIosUrl();
  }

  function buildIosShareInviteText(url) {
    return (
      `📲 *मेरी तैयारी • MCQ Prep (iPhone / iPad ऐप)*\n\n` +
      `राजस्थान प्रतियोगी परीक्षा (RPSC / RSSB) व पशुधन सहायक (LSA) के डेली करंट अफेयर्स, राजस्थान GK, सम्पूर्ण नोट्स, ऑडियो व टेस्ट सीरीज़ अब iPhone पर चलाएँ:\n\n` +
      `🔗 *ऐप लिंक:*\n${url}\n\n` +
      `📌 *iPhone में ऐप इंस्टॉल करने का तरीका:*\n` +
      `1️⃣ ऊपर दिए लिंक को *Safari* ब्राउज़र में खोलें\n` +
      `2️⃣ नीचे *Share (⬆️)* आइकन दबाएँ\n` +
      `3️⃣ *Add to Home Screen* → *Add* दबाएँ ✅`
    );
  }

  function getCurrentIosShareInputValue() {
    const input = document.getElementById('ios-share-link-input');
    const raw = input ? String(input.value || '').trim() : '';
    if (/^https?:\/\/\S+/i.test(raw)) return raw;
    return getCanonicalIosShareUrl();
  }

  function renderIosShareSourceChips(activeUrl) {
    const chipsHost = document.getElementById('ios-share-source-chips');
    if (!chipsHost) return;
    const ghUrl = getGitHubPagesIosUrl();
    const liveUrl = getLivePublicWebUrl();
    const options = [{ label: '🌐 iPhone PWA लिंक (GitHub)', url: ghUrl }];
    if (liveUrl && liveUrl.replace(/\/+$/, '') !== ghUrl.replace(/\/+$/, '')) {
      options.unshift({ label: '🔗 वर्तमान लाइव वेब लिंक', url: liveUrl });
    }
    chipsHost.innerHTML = options.map((opt) => {
      const isAct = activeUrl.replace(/\/+$/, '') === opt.url.replace(/\/+$/, '');
      return `<button type="button" class="ios-share-chip${isAct ? ' active' : ''}" data-action="select-ios-share-source" data-url="${escapeHtml(opt.url)}">${escapeHtml(opt.label)}</button>`;
    }).join('');
  }

  function applyGeneratedIosShareUrl(url, isCustomSaved = false) {
    const input = document.getElementById('ios-share-link-input');
    const badge = document.getElementById('ios-share-link-badge');
    const resetBtn = document.getElementById('ios-share-reset-btn');
    const editBtn = document.getElementById('ios-share-edit-toggle');
    if (input) {
      input.value = url;
      input.readOnly = true;
    }
    if (editBtn) editBtn.textContent = '✏️ कस्टम लिंक संपादित करें';
    if (badge) {
      badge.textContent = isCustomSaved ? '✅ कस्टम iOS लिंक सेव्ड' : '✅ तैयार iOS लिंक';
    }
    if (resetBtn) {
      let hasCustom = false;
      try { hasCustom = Boolean((localStorage.getItem(CUSTOM_IOS_SHARE_URL_KEY) || '').trim()); } catch (_) {}
      resetBtn.style.display = hasCustom ? 'inline-block' : 'none';
    }
    renderIosShareSourceChips(url);
  }

  function openIosShareModal() {
    let savedCustom = '';
    try { savedCustom = (localStorage.getItem(CUSTOM_IOS_SHARE_URL_KEY) || '').trim(); } catch (_) {}
    const url = getCanonicalIosShareUrl();
    openModal('modal-ios-share-link');
    applyGeneratedIosShareUrl(url, Boolean(savedCustom));
  }

  function regenerateIosShareLink() {
    const liveUrl = getLivePublicWebUrl();
    const ghUrl = getGitHubPagesIosUrl();
    let custom = '';
    try { custom = (localStorage.getItem(CUSTOM_IOS_SHARE_URL_KEY) || '').trim(); } catch (_) {}
    const url = custom || liveUrl || ghUrl;
    applyGeneratedIosShareUrl(url, Boolean(custom));
    showToast('✅ iOS ऐप लिंक जनरेट हो गया!');
  }

  function toggleCustomIosShareInput() {
    const input = document.getElementById('ios-share-link-input');
    const editBtn = document.getElementById('ios-share-edit-toggle');
    if (!input) return;

    if (input.readOnly) {
      input.readOnly = false;
      input.focus();
      try { input.setSelectionRange(0, input.value.length); } catch (_) {}
      if (editBtn) editBtn.textContent = '💾 नया लिंक सेव करें';
    } else {
      const val = String(input.value || '').trim();
      if (!/^https?:\/\/\S+\.\S+/i.test(val)) {
        showToast('⚠️ कृपया मान्य https:// लिंक दर्ज करें।');
        input.focus();
        return;
      }
      try { localStorage.setItem(CUSTOM_IOS_SHARE_URL_KEY, val); } catch (_) {}
      applyGeneratedIosShareUrl(val, true);
      showToast('✅ कस्टम iOS लिंक सेव हो गया!');
    }
  }

  async function copyTextSafe(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  async function copyGeneratedIosShareLink() {
    const url = getCurrentIosShareInputValue();
    const ok = await copyTextSafe(url);
    if (ok) {
      showToast('✅ iOS ऐप लिंक कॉपी हो गया! अब किसी भी iPhone यूज़र को भेजें।');
    } else {
      const input = document.getElementById('ios-share-link-input');
      if (input) {
        input.focus();
        try { input.setSelectionRange(0, input.value.length); } catch (_) {}
      }
      showToast('लिंक चुनें और कॉपी करें।');
    }
  }

  function shareIosAppViaWhatsApp() {
    const url = getCurrentIosShareInputValue();
    const inviteText = buildIosShareInviteText(url);

    if (window.AndroidNative && typeof window.AndroidNative.shareWhatsApp === 'function') {
      window.AndroidNative.shareWhatsApp(inviteText);
      return;
    }
    if (window.AndroidInterface && typeof window.AndroidInterface.shareWhatsApp === 'function') {
      window.AndroidInterface.shareWhatsApp(inviteText);
      return;
    }

    const encoded = encodeURIComponent(inviteText);
    const waUrl = `https://wa.me/?text=${encoded}`;
    try {
      const a = document.createElement('a');
      a.href = waUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (_) {
      window.location.href = `whatsapp://send?text=${encoded}`;
    }
  }

  async function shareIosAppViaNativeSheet() {
    const url = getCurrentIosShareInputValue();
    const inviteText = buildIosShareInviteText(url);

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'मेरी तैयारी • MCQ Prep (iOS App)',
          text: inviteText,
          url
        });
        showToast('✅ iOS ऐप लिंक शेयर हो गया!');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    if (window.AndroidNative && typeof window.AndroidNative.shareWhatsApp === 'function') {
      window.AndroidNative.shareWhatsApp(inviteText);
      return;
    }

    await copyGeneratedIosShareLink();
  }

  // ================= PRINT & PDF EXPORT =================

  // ================= QUESTION WHATSAPP SHARE & DIRECT PDF =================
  function shareQuestionOnWhatsApp(qId) {
    let q = AppState.activeContext?.questions?.find(item => item.id === qId);
    if (!q && AppState.activeCaDateKey) {
      const catKey = AppState.currentCaCategory || 'national_ca';
      const targetObj = AppState.db[catKey] || {};
      const datesMap = targetObj.dates || {};
      const dayData = datesMap[AppState.activeCaDateKey];
      if (dayData && dayData.questions) {
        q = dayData.questions.find(item => item.id === qId);
      }
    }
    if (!q) {
      showToast('शेयर करने के लिए प्रश्न नहीं मिला।');
      return;
    }

    const optionLabels = ['(A)', '(B)', '(C)', '(D)', '(E)'];
    let shareText = `📚 *मेरी तैयारी • RPSC / RSSB महत्वपूर्ण प्रश्न*\n\n`;
    shareText += `❓ *प्रश्न:* ${q.question}\n\n`;
    if (q.options) {
      [...q.options.slice(0, 4), 'अनुत्तरित प्रश्न'].forEach((opt, idx) => {
        shareText += `${optionLabels[idx]} ${opt}\n`;
      });
    }
    shareText += `\n🎯 *तैयारी करें 'मेरी तैयारी' ऐप के साथ:*\n${getCanonicalIosShareUrl()}`;

    // 1. Android Native Interface
    if (window.AndroidNative && typeof window.AndroidNative.shareWhatsApp === 'function') {
      window.AndroidNative.shareWhatsApp(shareText);
      return;
    }
    if (window.AndroidInterface && typeof window.AndroidInterface.shareWhatsApp === 'function') {
      window.AndroidInterface.shareWhatsApp(shareText);
      return;
    }

    // 2. Web / Browser fallback
    const encoded = encodeURIComponent(shareText);
    const waUrl = `whatsapp://send?text=${encoded}`;
    const webUrl = `https://api.whatsapp.com/send?text=${encoded}`;

    try {
      window.location.href = waUrl;
    } catch (e) {
      window.open(webUrl, '_blank');
    }
  }

  // ================= 2-COLUMN AUTO-FLOW CLEAN A4 PDF GENERATOR =================
  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatQuestionHtml(rawText, isPdf) {
    let text = String(rawText == null ? '' : rawText).replace(/\r\n?/g, '\n').trim();
    // Auto-normalize any structured RPSC question that arrived inline (without newlines)
    if (!text.includes('\n')) {
      if (/(?:अभिकथन\s*\(A\)|कथन\s*\(A\))\s*[:：]/.test(text) && /कारण\s*\(R\)\s*[:：]/.test(text)) {
        text = text
          .replace(/\s+(?=(?:अभिकथन\s*\(A\)|कथन\s*\(A\)|कारण\s*\(R\))\s*[:：])/g, '\n')
          .replace(/\s+(?=(?:उपर्युक्त\s+(?:के\s+संदर्भ|दोनों|कथनों)|नीचे\s+दिए\s+गए\s+कूट|कूट\s+का\s+प्रयोग|सही\s+कूट\s+चुनिए))/g, '\n');
      } else if (/(?:कथनों\s+पर\s+विचार|युग्मों\s+पर\s+विचार|निम्नलिखित\s+(?:कथनों|युग्मों)|उपर्युक्त\s+में\s+से\s+(?:कौन|कितने))/.test(text) && /\b1\.\s+/.test(text) && /\b2\.\s+/.test(text)) {
        text = text
          .replace(/([:：।\.?!])\s+(?=[1-6]\.\s+)/g, '$1\n')
          .replace(/\s+(?=(?:उपर्युक्त\s+में\s+से|नीचे\s+दिए\s+गए\s+कूट|कूट\s+का\s+प्रयोग))/g, '\n');
      }
    }
    if (!text.includes('\n')) {
      return escapeHtml(text);
    }
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    const pfx = isPdf ? 'pdf' : 'mcq';

    // 1. Match-the-Following Table (lines containing " | ")
    const pipeLines = lines.filter((l) => l.includes(' | '));
    if (pipeLines.length >= 3) {
      const introLines = [];
      const tableRows = [];
      const cueLines = [];
      let seenTable = false;
      lines.forEach((line) => {
        if (line.includes(' | ')) {
          seenTable = true;
          const parts = line.split(' | ').map((c) => c.trim());
          tableRows.push([parts[0] || '', parts.slice(1).join(' | ')]);
        } else if (!seenTable) {
          introLines.push(line);
        } else {
          cueLines.push(line);
        }
      });

      const hasHeader = tableRows.length > 0 && /सूची|List/i.test(tableRows[0][0]);
      const headerRow = hasHeader ? tableRows[0] : ['सूची-I', 'सूची-II'];
      const bodyRows = hasHeader ? tableRows.slice(1) : tableRows;

      const formatMatchCell = (cell) => {
        const m = cell.match(/^(\d+\.|\([a-dA-D]\))\s+(.+)$/);
        if (m) {
          return `<span class="${pfx}-match-idx">${escapeHtml(m[1])}</span>${escapeHtml(m[2])}`;
        }
        return escapeHtml(cell);
      };

      const introHtml = introLines.length
        ? (isPdf ? `<span>${escapeHtml(introLines.join(' '))}</span>` : `<div class="mcq-stmt-intro">${escapeHtml(introLines.join(' '))}</div>`)
        : '';
      const tableHtml = `<div class="${pfx}-match-wrap"><table class="${pfx}-match-table"><thead><tr><th>${escapeHtml(headerRow[0])}</th><th>${escapeHtml(headerRow[1])}</th></tr></thead><tbody>${bodyRows.map((r) => `<tr><td>${formatMatchCell(r[0])}</td><td>${formatMatchCell(r[1])}</td></tr>`).join('')}</tbody></table></div>`;
      const cueHtml = cueLines.length ? `<div class="${pfx}-stmt-cue">${escapeHtml(cueLines.join(' '))}</div>` : '';
      return `${introHtml}${tableHtml}${cueHtml}`;
    }

    // 2. Assertion & Reason (अभिकथन (A): / कारण (R):)
    const arRe = /^(अभिकथन\s*\(A\)|कथन\s*\(A\)|कारण\s*\(R\))\s*[:：]\s*(.+)$/;
    if (lines.some((l) => arRe.test(l))) {
      const introLines = [];
      const arRows = [];
      const cueLines = [];
      let seenAr = false;
      lines.forEach((line) => {
        const m = line.match(arRe);
        if (m) {
          seenAr = true;
          arRows.push({ label: `${m[1]}:`, body: m[2] });
        } else if (!seenAr) {
          introLines.push(line);
        } else {
          cueLines.push(line);
        }
      });

      const introHtml = introLines.length
        ? (isPdf ? `<span>${escapeHtml(introLines.join(' '))}</span>` : `<div class="mcq-stmt-intro">${escapeHtml(introLines.join(' '))}</div>`)
        : '';
      const arHtml = `<div class="${pfx}-ar-box">${arRows.map((r) => `<div class="${pfx}-ar-row"><span class="${pfx}-ar-label">${escapeHtml(r.label)}</span>${escapeHtml(r.body)}</div>`).join('')}</div>`;
      const cueHtml = cueLines.length ? `<div class="${pfx}-stmt-cue">${escapeHtml(cueLines.join(' '))}</div>` : '';
      return `${introHtml}${arHtml}${cueHtml}`;
    }

    // 3. Numbered Statements or Pairs (1. ... 2. ... 3. ... [4. ...])
    const hasNumbered = lines.some((l) => /^[1-6]\.\s+/.test(l));
    if (!hasNumbered) {
      return lines.map((l) => escapeHtml(l)).join('<br>');
    }

    const introLines = [];
    const stmtLines = [];
    const cueLines = [];
    let seenStmt = false;
    const isPairsQ = /युग्म/.test(text);

    lines.forEach((line) => {
      const m = line.match(/^([1-6]\.)\s+(.+)$/);
      if (m) {
        seenStmt = true;
        stmtLines.push({ num: m[1], body: m[2] });
      } else if (!seenStmt) {
        if (!/^कथन[:：]?$/.test(line)) introLines.push(line);
      } else {
        cueLines.push(line);
      }
    });

    const renderBody = (body) => {
      if (isPairsQ) {
        const pm = body.match(/^([^:：]{2,45})[:：]\s*(.+)$/);
        if (pm) {
          return `<span class="${pfx}-stmt-key">${escapeHtml(pm[1])}:</span> ${escapeHtml(pm[2])}`;
        }
      }
      return escapeHtml(body);
    };

    const introHtml = introLines.length
      ? (isPdf ? `<span>${escapeHtml(introLines.join(' '))}</span>` : `<div class="mcq-stmt-intro">${escapeHtml(introLines.join(' '))}</div>`)
      : '';
    const listHtml = stmtLines.length
      ? `<div class="${pfx}-stmt-list">${stmtLines.map((s) => `<div class="${pfx}-stmt-row"><span class="${pfx}-stmt-num">${escapeHtml(s.num)}</span><span class="${pfx}-stmt-body">${renderBody(s.body)}</span></div>`).join('')}</div>`
      : '';
    const cueHtml = cueLines.length ? `<div class="${pfx}-stmt-cue">${escapeHtml(cueLines.join(' '))}</div>` : '';
    return `${introHtml}${listHtml}${cueHtml}`;
  }

  function cleanNoteForPdf(str) {
    if (!str) return '';
    return String(str).replace(/^नोट\s*[:：]\s*/i, '').replace(/^Note\s*[:：]\s*/i, '').trim();
  }

  // Extract ONLY additional context/details for the PDF blue note box — NEVER repeat the bare correct answer,
  // while ALWAYS preserving every extra detail (theme, country, state, year, description, bullet points)
  function extractPdfExtraNoteHtml(q) {
    const fullNote = (typeof getQuestionFullNote === 'function')
      ? getQuestionFullNote(q)
      : cleanNoteForPdf(q.note || q.explanation || '');
    if (!fullNote) return '';

    const correctIdx = getSafeCorrectIndex(q);
    const correctAnsText = (Array.isArray(q.options) && q.options[correctIdx] !== undefined)
      ? String(q.options[correctIdx] || '').trim()
      : '';

    const normText = (s) => String(s || '')
      .toLowerCase()
      .replace(/[\s\.\,\(\)\'\"‘’“”।:\-–—•*]+/g, '')
      .trim();

    const ansNorm = normText(correctAnsText);
    const rawLines = fullNote
      .replace(/\r\n/g, '\n')
      .replace(NOTE_INLINE_EXTRA_SPLIT_RE, '\n')
      .split('\n')
      .map(l => l.replace(/^[ \t]*[\*•▪➤→\-]+[ \t]*/, '').replace(/^नोट\s*[:：]\s*/i, '').trim())
      .filter(Boolean);

    if (rawLines.length === 0) return '';

    const keptLines = [];
    rawLines.forEach((line, idx) => {
      let cleanLine = line;
      // Strip leading redundant "उत्तर:" / "सही उत्तर:" if present
      cleanLine = cleanLine.replace(/^(?:सही\s*)?उत्तर\s*[:：]\s*/i, '').trim();
      const lineNorm = normText(cleanLine);
      if (!lineNorm) return;

      // On the first line (or any line), check if it merely repeats the bare correct answer
      if (ansNorm && ansNorm.length >= 2) {
        if (lineNorm === ansNorm) return;

        // Check if line is "<correctAns> (extra context...)"
        const lineWithoutParen = normText(cleanLine.replace(/\([^)]*\)/g, ''));
        if (idx === 0 && lineWithoutParen && (lineWithoutParen === ansNorm || ansNorm.includes(lineWithoutParen))) {
          // Extract ALL parenthetical details that are NOT already inside the correct option text
          const parenParts = [];
          const parenRe = /\(([^)]+)\)/g;
          let m;
          while ((m = parenRe.exec(cleanLine)) !== null) {
            const pText = m[1].trim();
            const pNorm = normText(pText);
            if (!pNorm || ansNorm.includes(pNorm)) continue;
            // Drop ONLY pure short English transliteration/acronym if it has no Hindi/digits/colon context
            const isShortPureEnglish = /^[A-Za-z\s\.\-\']+$/.test(pText) && pText.length <= 28 && !pText.includes(':');
            if (!isShortPureEnglish) {
              parenParts.push(pText);
            }
          }
          if (parenParts.length > 0) {
            cleanLine = parenParts.join(' • ');
          } else {
            return;
          }
        } else if (idx === 0 && correctAnsText.length >= 3) {
          // If first line starts with the exact correct answer followed by separator (dash/colon/danda) or parenthetical+separator,
          // strip ONLY the repeated answer text while preserving any meaningful parenthetical (e.g., country/theme) + remainder!
          const escapedAns = correctAnsText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const prefixWithParenRe = new RegExp(`^['"‘“]?${escapedAns}['"’”]?\\s*(?:\\(([^)]+)\\)\\s*)?(?:[-–—:।\\.,]\\s*)(.+)$`, 'i');
          const matchPrefix = cleanLine.match(prefixWithParenRe);
          if (matchPrefix) {
            const extraParen = (matchPrefix[1] || '').trim();
            const remainder = (matchPrefix[2] || '').trim();
            const parenNorm = normText(extraParen);
            const keepParen = extraParen && parenNorm && !ansNorm.includes(parenNorm) &&
              !(/^[A-Za-z\s\.\-\']+$/.test(extraParen) && extraParen.length <= 28 && !extraParen.includes(':'));
            if (keepParen && remainder) {
              cleanLine = `(${extraParen}) ${remainder}`;
            } else if (remainder.length >= 4) {
              cleanLine = remainder;
            } else if (keepParen) {
              cleanLine = extraParen;
            } else {
              return;
            }
          } else {
            // Also check if line is "<correctAns> <extra text>" without punctuation separator
            const barePrefixRe = new RegExp(`^['"‘“]?${escapedAns}['"’”]?\\s+(.+)$`, 'i');
            const bareMatch = cleanLine.match(barePrefixRe);
            if (bareMatch && bareMatch[1] && bareMatch[1].trim().length >= 4) {
              cleanLine = bareMatch[1].trim();
            }
          }
        }
      }

      if (cleanLine && normText(cleanLine) !== ansNorm) {
        keptLines.push(cleanLine);
      }
    });

    if (keptLines.length === 0) return '';

    const formattedParts = keptLines.map((line, i) => {
      const labelMatch = line.match(NOTE_LABEL_PREFIX_RE);
      if (labelMatch) {
        const lbl = labelMatch[1].trim();
        const val = labelMatch[2].trim();
        // Avoid redundant "नोट: विवरण:" on the very first item if label is just "विवरण" or "व्याख्या"
        if (i === 0 && /^(?:विवरण|व्याख्या|नोट)$/i.test(lbl)) {
          return escapeHtml(val);
        }
        return `<strong>${escapeHtml(lbl)}:</strong> ${escapeHtml(val)}`;
      }
      return escapeHtml(line);
    });

    return formattedParts.join('<br>');
  }

  function buildCleanA4PdfDocument(quizTitle, questions) {
    const optionLabels = ['(A)', '(B)', '(C)', '(D)', '(E)'];
    const totalQuestions = questions.length;
    const now = new Date();
    const dateStr = now.toLocaleDateString('hi-IN', { day: 'numeric', month: 'long', year: 'numeric' });
    const safeDocTitle = String(quizTitle || 'MCQ अभ्यास').replace(/📅\s*/g, '').trim();

    let cardsHtml = '';
    questions.forEach((q, idx) => {
      const qNum = String(idx + 1).padStart(2, '0');
      const correctIdx = getSafeCorrectIndex(q);
      const extraNoteHtml = extractPdfExtraNoteHtml(q);

      let optionsHtml = '';
      const displayOpts = [...(q.options || []).slice(0, 4), 'अनुत्तरित प्रश्न'];
      displayOpts.forEach((opt, oi) => {
        const isOptE = (oi === 4);
        const isCorrect = (!isOptE && oi === correctIdx);
        const optLabel = optionLabels[oi] || `(${oi + 1})`;
        optionsHtml += `        <div class="option-line${isCorrect ? ' correct' : ''}${isOptE ? ' option-e' : ''}">${optLabel} ${escapeHtml(opt)}</div>\n`;
      });

      const noteBlockHtml = extraNoteHtml
        ? `      <div class="note-box"><span class="note-label">नोट:</span> ${extraNoteHtml}</div>\n`
        : '';

      cardsHtml += `    <div class="question-card">
      <div class="q-text">${qNum}. ${formatQuestionHtml(q.question, true)}</div>
      <div class="options-list">
${optionsHtml}      </div>
${noteBlockHtml}    </div>\n`;
    });

    return `<!DOCTYPE html>
<html lang="hi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(safeDocTitle)}</title>
<style>
  @page {
    size: A4 portrait;
    margin: 7mm 7mm 9mm 7mm;
    @bottom-left {
      content: "";
      font-family: "Noto Sans Devanagari", "Hind", system-ui, sans-serif;
      font-size: 8px;
      color: #64748B;
    }
    @bottom-right {
      content: "पृष्ठ " counter(page) "/" counter(pages);
      font-family: "Noto Sans Devanagari", "Hind", system-ui, sans-serif;
      font-size: 8px;
      font-weight: 600;
      color: #475569;
    }
  }

  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }

  body {
    margin: 0;
    padding: 0;
    font-family: "Noto Sans Devanagari", "Hind", system-ui, -apple-system, sans-serif;
    background: #FFFFFF;
    color: #0F172A;
    line-height: 1.36;
  }

  .header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    padding-bottom: 4px;
    margin-bottom: 6px;
    border-bottom: 1.5px solid #CBD5E1;
  }

  .header-title {
    font-size: 13px;
    font-weight: 800;
    color: #0F172A;
    line-height: 1.28;
  }

  .header-meta {
    font-size: 10px;
    color: #475569;
    font-weight: 600;
    white-space: nowrap;
  }

  /* दो कॉलम ऑटो-फ्लो: हर पेज ऊपर से नीचे तक पूरा भरा रहे, खाली जगह न छूटे */
  .questions-flow {
    -webkit-column-count: 2;
    column-count: 2;
    -webkit-column-gap: 10px;
    column-gap: 10px;
    -webkit-column-rule: 1px solid #E2E8F0;
    column-rule: 1px solid #E2E8F0;
    column-fill: auto;
  }

  .question-card {
    padding-bottom: 5px;
    margin-bottom: 6px;
    border-bottom: 1px dashed #CBD5E1;
  }

  .q-text {
    font-size: 10px;
    font-weight: 700;
    line-height: 1.36;
    margin: 0 0 3px 0;
    color: #0F172A;
    word-break: break-word;
    break-after: avoid;
    page-break-after: avoid;
  }

  .pdf-stmt-list {
    margin: 4px 0 4px 0;
    padding: 5px 7px;
    border: 1px solid #CBD5E1;
    border-radius: 5px;
    background: #F8FAFC;
  }

  .pdf-stmt-row {
    display: flex;
    align-items: flex-start;
    gap: 5px;
    font-size: 10.2px;
    font-weight: 600;
    line-height: 1.42;
    margin-bottom: 2.5px;
    color: #1E293B;
  }

  .pdf-stmt-row:last-child {
    margin-bottom: 0;
  }

  .pdf-stmt-num {
    flex-shrink: 0;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    color: #1D4ED8;
  }

  .pdf-stmt-body {
    flex: 1;
  }

  .pdf-stmt-key {
    font-weight: 800;
    color: #0F172A;
  }

  .pdf-stmt-cue {
    font-size: 10.5px;
    font-weight: 700;
    margin-top: 3px;
    color: #0F172A;
  }

  .pdf-ar-box {
    margin: 4px 0 4px 0;
    border: 1px solid #CBD5E1;
    border-radius: 5px;
    background: #F8FAFC;
    overflow: hidden;
  }

  .pdf-ar-row {
    padding: 4px 7px;
    font-size: 10.2px;
    font-weight: 600;
    line-height: 1.42;
    color: #1E293B;
  }

  .pdf-ar-row + .pdf-ar-row {
    border-top: 1px solid #E2E8F0;
  }

  .pdf-ar-label {
    font-weight: 800;
    color: #1D4ED8;
    margin-right: 3px;
  }

  .pdf-match-wrap {
    margin: 5px 0 5px 0;
    border: 1px solid #CBD5E1;
    border-radius: 5px;
    overflow: hidden;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .pdf-match-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: 9.6px;
    line-height: 1.38;
    color: #1E293B;
  }

  .pdf-match-table th {
    background: #EFF6FF;
    color: #1E3A8A;
    font-weight: 800;
    text-align: left;
    padding: 3.5px 5px;
    border-bottom: 1px solid #CBD5E1;
    word-break: break-word;
  }

  .pdf-match-table th + th,
  .pdf-match-table td + td {
    border-left: 1px solid #CBD5E1;
  }

  .pdf-match-table td {
    padding: 3.5px 5px;
    font-weight: 600;
    vertical-align: top;
    word-break: break-word;
    border-bottom: 1px solid #E2E8F0;
  }

  .pdf-match-table tbody tr:last-child td {
    border-bottom: none;
  }

  .pdf-match-idx {
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    color: #1D4ED8;
    margin-right: 2px;
  }

  /* ऑप्शंस एक के नीचे एक (लाइन-वाइज़) */
  .options-list {
    display: flex;
    flex-direction: column;
    gap: 1.5px;
    margin-bottom: 3px;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .option-line {
    font-size: 9.5px;
    line-height: 1.32;
    padding: 1px 2px;
    color: #1E293B;
    word-break: break-word;
  }

  /* बिना किसी सर्कल या पिल के केवल हरे रंग में सही उत्तर */
  .option-line.correct {
    color: #15803D;
    font-weight: 700;
  }

  .option-line.option-e {
    color: #64748B;
    font-style: italic;
  }

  /* अतिरिक्त जानकारी के लिए एकीकृत हल्के नीले रंग का नोट बॉक्स (बिना बाईं नीली पट्टी) */
  .note-box {
    background-color: #EDF4FF;
    border: 1px solid #D4E5FF;
    border-radius: 6px;
    padding: 4px 7px;
    margin-top: 3px;
    font-size: 9px;
    line-height: 1.36;
    color: #0F172A;
    word-break: break-word;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .note-label {
    font-weight: 700;
    color: #0369A1;
    margin-right: 4px;
  }
</style>
</head>
<body>
  <div class="header">
    <div class="header-title">${escapeHtml(safeDocTitle)}</div>
  </div>

  <div class="questions-flow">
${cardsHtml}  </div>
</body>
</html>`;
  }

  function injectPdfWatermark(cleanHtml) {
    if (typeof cleanHtml !== 'string' || cleanHtml.length === 0 || cleanHtml.includes('id="mt-pdf-watermark-style"')) {
      return cleanHtml;
    }
    const wmCss = `<style id="mt-pdf-watermark-style">
  .mt-pdf-watermark {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 9999;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: space-around;
    align-items: center;
    mix-blend-mode: multiply;
  }
  .mt-pdf-watermark-text {
    font-family: 'Segoe UI', Arial, sans-serif;
    font-size: 32pt !important;
    font-weight: 800;
    letter-spacing: 3px;
    line-height: 1 !important;
    color: rgba(0, 0, 0, 0.065) !important;
    transform: rotate(-32deg);
    white-space: nowrap;
    user-select: none;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
</style>`;
    const wmMarkup = `<div class="mt-pdf-watermark" aria-hidden="true">
  <div class="mt-pdf-watermark-text">REVANT RAM BHATI</div>
  <div class="mt-pdf-watermark-text">REVANT RAM BHATI</div>
  <div class="mt-pdf-watermark-text">REVANT RAM BHATI</div>
</div>`;
    let out = cleanHtml;
    if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, wmCss + '\n</head>');
    } else {
      out = wmCss + '\n' + out;
    }
    if (/<body[^>]*>/i.test(out)) {
      out = out.replace(/<body([^>]*)>/i, `<body$1>\n${wmMarkup}`);
    } else {
      out = wmMarkup + '\n' + out;
    }
    return out;
  }

  function printIsolatedCleanHtml(cleanHtml, fileName = '') {
    cleanHtml = injectPdfWatermark(cleanHtml);
    // Enforce global PDF typography across ALL PDFs (Android APK, Web View, iOS): 10pt text & 1.50 line spacing
    if (typeof cleanHtml === 'string' && cleanHtml.length > 0 && !cleanHtml.includes('id="mt-pdf-typography-override"')) {
      const typoCss = `<style id="mt-pdf-typography-override">
  body, p, li, div.q-text, div.note-body, div.note-text, div.mt-doc-p, div.mt-doc-li, div.mt-doc-note-box, div.opt, td, th, .note-card, .note-card div {
    font-size: 10pt !important;
    line-height: 1.50 !important;
  }
  p, .mt-doc-p, .note-body, .note-card {
    line-height: 1.50 !important;
  }
  h1, .header-title, .pdf-header h1 {
    line-height: 1.30 !important;
  }
</style>`;
      if (/<\/head>/i.test(cleanHtml)) {
        cleanHtml = cleanHtml.replace(/<\/head>/i, typoCss + '\n</head>');
      } else {
        cleanHtml = typoCss + '\n' + cleanHtml;
      }
    }
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);

    if (isIOS) {
      // iOS Home-Screen PWA (standalone mode) disables window.print() completely, and iOS Safari blocks 0x0 iframe printing.
      // Generate a real multi-page A4 binary .pdf via Apple CoreText Canvas 2D and deliver via native iOS Share Sheet ("Save to Files") + Blob download!
      if (window.MTIosPdf && typeof window.MTIosPdf.generateAndPresentIosPdf === 'function') {
        try {
          const result = window.MTIosPdf.generateAndPresentIosPdf(cleanHtml, fileName || 'MeriTaiyari.pdf');
          if (result && result.pageCount) {
            showToast(`✅ ${result.pageCount} पृष्ठ का PDF तैयार! 'Save to Files' से सेव करें।`);
          }
          return;
        } catch (iosPdfErr) {
          console.warn('[iOS Real PDF] Engine error, falling back:', iosPdfErr);
        }
      }

      // Fallback only if MTIosPdf script wasn't loaded
      try {
        const oldSheet = document.getElementById('mt-ios-print-sheet');
        if (oldSheet) oldSheet.remove();
        const oldStyle = document.getElementById('mt-ios-print-style');
        if (oldStyle) oldStyle.remove();

        const styleMatches = cleanHtml.match(/<style[^>]*>([\s\S]*?)<\/style>/gi) || [];
        const rawCss = styleMatches
          .map(tag => tag.replace(/^<style[^>]*>/i, '').replace(/<\/style>$/i, ''))
          .join('\n');
        const bodyMatch = cleanHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
        const bodyInner = bodyMatch ? bodyMatch[1] : cleanHtml;

        const pageRules = [];
        const bodyCss = rawCss.replace(/@page\s*\{[\s\S]*?\}/gi, (m) => {
          pageRules.push(m);
          return '';
        });

        const styleEl = document.createElement('style');
        styleEl.id = 'mt-ios-print-style';
        styleEl.textContent = `${pageRules.join('\n')}\n@media print {\n${bodyCss}\n}`;
        document.head.appendChild(styleEl);

        const sheetEl = document.createElement('div');
        sheetEl.id = 'mt-ios-print-sheet';
        sheetEl.innerHTML = bodyInner;
        document.body.appendChild(sheetEl);

        const prevTitle = document.title;
        if (fileName) {
          document.title = String(fileName).replace(/\.pdf$/i, '');
        }
        document.body.classList.add('mt-ios-print-active');

        const cleanup = () => {
          document.body.classList.remove('mt-ios-print-active');
          document.title = prevTitle;
          const s1 = document.getElementById('mt-ios-print-sheet');
          if (s1) s1.remove();
          const s2 = document.getElementById('mt-ios-print-style');
          if (s2) s2.remove();
        };

        window.addEventListener('afterprint', cleanup, { once: true });
        window.print();
        return;
      } catch (iosPrintErr) {
        console.warn('[iOS PDF Print] Fallback notice:', iosPrintErr);
      }
    } else {
      // Desktop & Android Web: Generate the same 2-column A4 .pdf directly and download it (no Print Dialog!)
      const pdfEngine = window.MTPdfEngine || window.MTIosPdf;
      if (pdfEngine && typeof pdfEngine.downloadPdfDirectlyOnWeb === 'function') {
        try {
          const result = pdfEngine.downloadPdfDirectlyOnWeb(cleanHtml, fileName || 'MeriTaiyari.pdf');
          if (result && result.pageCount) {
            showToast(`✅ ${result.pageCount} पृष्ठ की PDF डाउनलोड हो गई (${result.fileName})`);
          }
          return;
        } catch (webPdfErr) {
          console.warn('[Web Direct PDF] Engine error, falling back to print:', webPdfErr);
        }
      }
    }

    let iframe = document.getElementById('pdf-isolated-print-frame');
    if (!iframe) {
      iframe = document.createElement('iframe');
      iframe.id = 'pdf-isolated-print-frame';
      iframe.style.position = 'fixed';
      iframe.style.top = '-9999px';
      iframe.style.left = '-9999px';
      iframe.style.width = '0px';
      iframe.style.height = '0px';
      iframe.style.border = 'none';
      document.body.appendChild(iframe);
    }
    const doc = iframe.contentWindow.document;
    doc.open();
    doc.write(cleanHtml);
    doc.close();
    setTimeout(() => {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
    }, 400);
  }

  function generateCaNotesPdfDownload(dayData, catTitle) {
    if (!dayData || !Array.isArray(dayData.questions) || dayData.questions.length === 0) {
      showToast('डाउनलोड के लिए कोई नोट्स उपलब्ध नहीं हैं।');
      return;
    }
    const qs = dayData.questions;
    const displayTitle = `${dayData.display_date || dayData.date || ''} • ${catTitle || 'करंट अफेयर'}`;
    const palette = [
      { bg: '#eff6ff', border: '#bfdbfe', left: '#2563eb', label: '#1e40af', div: '#bfdbfe' },
      { bg: '#ecfdf5', border: '#a7f3d0', left: '#059669', label: '#065f46', div: '#a7f3d0' },
      { bg: '#f5f3ff', border: '#ddd6fe', left: '#7c3aed', label: '#5b21b6', div: '#ddd6fe' },
      { bg: '#fffbeb', border: '#fde68a', left: '#d97706', label: '#92400e', div: '#fde68a' },
      { bg: '#fff1f2', border: '#fecdd3', left: '#e11d48', label: '#9f1239', div: '#fecdd3' },
      { bg: '#ecfeff', border: '#a5f3fc', left: '#0891b2', label: '#155e75', div: '#a5f3fc' }
    ];

    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);

    const cardItems = qs.map((q, idx) => {
      const c = palette[idx % palette.length];
      const rawNote = String(getQuestionFullNote(q) || '').trim();
      const safeCorrectIdx = getSafeCorrectIndex(q);
      const fallbackAns = (Array.isArray(q.options) && q.options[safeCorrectIdx] !== undefined)
        ? String(q.options[safeCorrectIdx]).trim()
        : '';

      let answerLine = fallbackAns;
      let vivaranPoints = [];
      const cleanBullet = (ln) => String(ln || '')
        .replace(/^[●○■◦\*•▪➤→\-–—]+\s*/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (rawNote) {
        const stripped = rawNote.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/^नोट\s*[:：\-]?\s*/i, '').trim();
        const vMatch = stripped.match(/^([\s\S]*?)\n?\s*(?:[●○■◦\*•▪➤→\-]\s*)?विवरण\s*[:：\-]?\s*([\s\S]*)$/);
        if (vMatch) {
          const firstPart = cleanBullet(vMatch[1]);
          const vLines = String(vMatch[2] || '').trim().split(/\n+/).map(cleanBullet).filter(Boolean);
          if (firstPart) {
            if (fallbackAns && fallbackAns.length <= 80 && firstPart.length > fallbackAns.length + 35 && !firstPart.startsWith(fallbackAns)) {
              answerLine = fallbackAns;
              const tailRe = new RegExp(`\\s+${fallbackAns.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
              vivaranPoints = [firstPart, ...vLines.map((ln) => tailRe.test(ln) ? ln.replace(tailRe, '').trim() : ln).filter(Boolean)];
            } else {
              answerLine = firstPart;
              vivaranPoints = vLines;
            }
          } else {
            vivaranPoints = vLines;
          }
        } else {
          const lines = stripped.split(/\n+/).map(cleanBullet).filter(Boolean);
          if (lines.length === 1) {
            answerLine = lines[0] || fallbackAns;
          } else if (lines.length > 1) {
            if (fallbackAns && fallbackAns.length <= 80 && lines[0].length > fallbackAns.length + 35 && !lines[0].startsWith(fallbackAns)) {
              answerLine = fallbackAns;
              vivaranPoints = lines;
            } else {
              answerLine = lines[0];
              vivaranPoints = lines.slice(1);
            }
          }
        }
      }
      const seenPts = new Set();
      vivaranPoints = vivaranPoints.filter((pt) => {
        const k = pt.toLowerCase();
        if (!k || seenPts.has(k) || k === String(answerLine || '').toLowerCase()) return false;
        seenPts.add(k);
        return true;
      });

      return `
        <div class="note-card" style="display:block; width:100%; background:${c.bg}; border:1.5px solid ${c.left}; border-radius:6px; padding:5px 7.5px; margin:0 0 5px 0; page-break-inside:avoid; break-inside:avoid; -webkit-column-break-inside:avoid;">
          <div class="q-text" style="font-size:10pt; font-weight:700; color:#0f172a; line-height:1.50; margin-bottom:${(answerLine || vivaranPoints.length) ? '3px' : '0'};">${idx + 1}. ${escapeHtml(String(q.question || ''))}</div>
          ${(answerLine || vivaranPoints.length) ? `
            <div style="border-top:1px dashed ${c.div}; padding-top:3px; padding-left:2px;">
              ${answerLine ? `
                <div style="position:relative; padding-left:10.5px; font-size:10pt; line-height:1.50; color:#0f172a; margin-bottom:0;">
                  <span style="position:absolute; left:0; top:6.5px; width:5.5px; height:5.5px; border-radius:50%; background:${c.left}; display:block;"></span>
                  <strong style="color:${c.label};">उत्तर:</strong> ${escapeHtml(answerLine)}
                </div>
              ` : ''}
              ${vivaranPoints.length > 0 ? `
                <div style="margin-top:${answerLine ? '6px' : '0'}; padding-top:${answerLine ? '4px' : '0'}; border-top:${answerLine ? `1px dotted ${c.div}` : 'none'}; font-size:10pt; line-height:1.50; color:#334155;">
                  <div style="position:relative; padding-left:10.5px; font-weight:700; color:#0f172a; margin-bottom:2px;">
                    <span style="position:absolute; left:0.25px; top:6.5px; width:5px; height:5px; border-radius:50%; background:#111827; display:block;"></span>
                    विवरण:
                  </div>
                  ${vivaranPoints.map((pt) => `
                    <div style="position:relative; padding-left:19px; margin-bottom:2px;">
                      <span style="position:absolute; left:10px; top:0; font-size:8pt; color:${c.left};">■</span>
                      ${escapeHtml(pt)}
                    </div>
                  `).join('')}
                </div>
              ` : ''}
            </div>
          ` : ''}
        </div>
      `;
    });

    const headerBlockHtml = `<div class="pdf-header"><h1>${escapeHtml(displayTitle)}</h1></div>`;
    // Unified clean 2-column grid for ALL platforms (Android APK native print + iOS/Web binary A4 2-column PDF engine)
    const notesBodyHtml = headerBlockHtml + `<div class="notes-grid">${cardItems.join('')}</div>`;

    const cleanHtml = `<!DOCTYPE html>
<html lang="hi">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(displayTitle)}</title>
<style>
  @page { size: A4 portrait; margin: 6mm 7mm 5mm 7mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  html, body { margin: 0; padding: 0; font-family: 'Noto Sans Devanagari', 'Hind', 'Segoe UI', sans-serif; font-size: 10pt; line-height: 1.50; color: #0f172a; background: #fff; }
  .pdf-header { border-bottom: 1.5px solid #2563eb; padding-bottom: 3px; margin-bottom: 5px; }
  .pdf-header h1 { margin: 0; font-size: 11pt; font-weight: 800; color: #0f172a; line-height: 1.30; }
  .notes-grid {
    display: block;
    width: 100%;
    -webkit-column-count: 2;
    column-count: 2;
    -webkit-column-gap: 2.5mm;
    column-gap: 2.5mm;
    -webkit-column-fill: auto;
    column-fill: auto;
  }
  .notes-page { width: 100%; }
  .notes-page-break { page-break-before: always; break-before: page; }
  .notes-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .notes-row { break-inside: avoid; page-break-inside: avoid; -webkit-column-break-inside: avoid; }
  .notes-cell { width: 50%; vertical-align: top; }
  .notes-cell-left { padding-right: 1.25mm; }
  .notes-cell-right { padding-left: 1.25mm; }
  .note-card {
    display: block;
    width: 100%;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }
  @media print {
    html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
  }
</style>
</head>
<body>
  ${notesBodyHtml}
</body>
</html>`;

    const safeFileName = `MeriTaiyari_Notes_${String(dayData.display_date || dayData.date || 'CA').replace(/[^a-zA-Z0-9\u0900-\u097F_-]+/g, '_')}.pdf`;
    if (window.AndroidNative && typeof window.AndroidNative.saveHtmlAsPdf === 'function') {
      window.AndroidNative.saveHtmlAsPdf(injectPdfWatermark(cleanHtml), safeFileName, displayTitle);
    } else if (window.AndroidInterface && typeof window.AndroidInterface.saveHtmlAsPdf === 'function') {
      window.AndroidInterface.saveHtmlAsPdf(injectPdfWatermark(cleanHtml), safeFileName, displayTitle);
    } else {
      printIsolatedCleanHtml(cleanHtml, safeFileName);
    }
  }

  function generateDirectPdfDownload() {
    if (!AppState.activeContext || !AppState.activeContext.questions || AppState.activeContext.questions.length === 0) {
      showToast('डाउनलोड के लिए कोई प्रश्न उपलब्ध नहीं है।');
      return;
    }

    const title = AppState.activeContext.title || "मेरी तैयारी परीक्षा प्रश्न";
    const questions = AppState.activeContext.questions;

    // 1. Build clean, isolated A4 HTML
    const cleanHtml = buildCleanA4PdfDocument(title, questions);

    // 2. Derive filename
    const safeTitle = title.replace(/[^\w\u0900-\u097F]/g, '_').substring(0, 40);
    const fileName = `MeriTaiyari_${safeTitle}.pdf`;

    // 3. Native Direct Download or Fallback
    if (window.AndroidNative && typeof window.AndroidNative.saveHtmlAsPdf === 'function') {
      window.AndroidNative.saveHtmlAsPdf(injectPdfWatermark(cleanHtml), fileName, title);
    } else if (window.AndroidInterface && typeof window.AndroidInterface.saveHtmlAsPdf === 'function') {
      window.AndroidInterface.saveHtmlAsPdf(injectPdfWatermark(cleanHtml), fileName, title);
    } else {
      printIsolatedCleanHtml(cleanHtml, fileName);
    }
  }

  const MT_HINDI_MONTHS = {
    '01': 'जनवरी', '02': 'फ़रवरी', '03': 'मार्च', '04': 'अप्रैल',
    '05': 'मई', '06': 'जून', '07': 'जुलाई', '08': 'अगस्त',
    '09': 'सितंबर', '10': 'अक्टूबर', '11': 'नवंबर', '12': 'दिसंबर'
  };

  function formatMonthKeyHindi(monthKey) {
    const parts = String(monthKey || '').split('-');
    if (parts.length !== 2) return String(monthKey || '');
    return `${MT_HINDI_MONTHS[parts[1]] || parts[1]} ${parts[0]}`;
  }

  function getMonthlyPdfCategories(catValue) {
    if (catValue === 'rajasthan_ca') return ['rajasthan_ca'];
    if (catValue === 'both') return ['national_ca', 'rajasthan_ca'];
    return ['national_ca'];
  }

  function getMonthlyPdfCategoryTitle(catValue) {
    if (catValue === 'rajasthan_ca') return 'राजस्थान करंट अफेयर';
    if (catValue === 'both') return 'राष्ट्रीय एवं राजस्थान करंट अफेयर';
    return 'राष्ट्रीय एवं अंतरराष्ट्रीय करंट अफेयर';
  }

  function collectMonthlyCaQuestions(catValue, monthKey) {
    const cats = getMonthlyPdfCategories(catValue);
    const seenDates = new Set();
    const questions = [];
    if (!monthKey) return { daysCount: 0, questions };

    cats.forEach((catKey) => {
      const datesObj = (AppState.db && AppState.db[catKey] && AppState.db[catKey].dates) || {};
      const monthDates = Object.keys(datesObj)
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d.startsWith(`${monthKey}-`))
        .sort();
      monthDates.forEach((d) => {
        const day = datesObj[d];
        if (day && Array.isArray(day.questions) && day.questions.length > 0) {
          seenDates.add(d);
          day.questions.forEach((q) => questions.push(q));
        }
      });
    });

    return { daysCount: seenDates.size, questions };
  }

  function updateMonthlyPdfStats() {
    const catEl = document.getElementById('monthly-pdf-cat-select');
    const monthEl = document.getElementById('monthly-pdf-month-select');
    const infoEl = document.getElementById('monthly-pdf-count-info');
    if (!catEl || !monthEl || !infoEl) return;

    if (!monthEl.value) {
      infoEl.textContent = 'इस श्रेणी में कोई मासिक डेटा उपलब्ध नहीं है।';
      return;
    }
    const { daysCount, questions } = collectMonthlyCaQuestions(catEl.value, monthEl.value);
    if (questions.length === 0) {
      infoEl.textContent = 'चुने गए महीने में कोई प्रश्न उपलब्ध नहीं है।';
    } else {
      infoEl.textContent = `${formatMonthKeyHindi(monthEl.value)} • ${daysCount} दिन • कुल ${questions.length} प्रश्न`;
    }
  }

  function populateMonthlyPdfMonths() {
    const catEl = document.getElementById('monthly-pdf-cat-select');
    const monthEl = document.getElementById('monthly-pdf-month-select');
    if (!catEl || !monthEl) return;

    const prevValue = monthEl.value;
    const cats = getMonthlyPdfCategories(catEl.value);
    const monthStats = {};

    cats.forEach((catKey) => {
      const datesObj = (AppState.db && AppState.db[catKey] && AppState.db[catKey].dates) || {};
      Object.keys(datesObj).forEach((d) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
        const day = datesObj[d];
        const qLen = (day && Array.isArray(day.questions)) ? day.questions.length : 0;
        if (qLen <= 0) return;
        const mk = d.slice(0, 7);
        if (!monthStats[mk]) monthStats[mk] = { days: new Set(), count: 0 };
        monthStats[mk].days.add(d);
        monthStats[mk].count += qLen;
      });
    });

    const sortedMonths = Object.keys(monthStats).sort().reverse();
    monthEl.innerHTML = '';
    sortedMonths.forEach((mk) => {
      const opt = document.createElement('option');
      opt.value = mk;
      opt.textContent = `${formatMonthKeyHindi(mk)} (${monthStats[mk].days.size} दिन • ${monthStats[mk].count} प्रश्न)`;
      monthEl.appendChild(opt);
    });

    if (prevValue && sortedMonths.includes(prevValue)) {
      monthEl.value = prevValue;
    } else if (sortedMonths.length > 0) {
      monthEl.value = sortedMonths[0];
    }

    updateMonthlyPdfStats();
  }

  function openMonthlyPdfModal() {
    const modalEl = document.getElementById('modal-monthly-pdf');
    if (!modalEl) return;
    const catEl = document.getElementById('monthly-pdf-cat-select');
    const monthEl = document.getElementById('monthly-pdf-month-select');

    if (catEl && !catEl.dataset.bound) {
      catEl.value = AppState.currentCaCategory || 'national_ca';
      catEl.addEventListener('change', populateMonthlyPdfMonths);
      catEl.dataset.bound = '1';
    }
    if (monthEl && !monthEl.dataset.bound) {
      monthEl.addEventListener('change', updateMonthlyPdfStats);
      monthEl.dataset.bound = '1';
    }

    populateMonthlyPdfMonths();
    openModal(modalEl);
  }

  function downloadMonthlyCaPdf(format) {
    const catEl = document.getElementById('monthly-pdf-cat-select');
    const monthEl = document.getElementById('monthly-pdf-month-select');
    const catValue = (catEl && catEl.value) ? catEl.value : 'national_ca';
    const monthKey = (monthEl && monthEl.value) ? monthEl.value : '';

    const { questions } = collectMonthlyCaQuestions(catValue, monthKey);
    if (!monthKey || questions.length === 0) {
      showToast('डाउनलोड के लिए इस महीने में कोई प्रश्न उपलब्ध नहीं है।');
      return;
    }

    const monthLabel = formatMonthKeyHindi(monthKey);
    const catTitle = getMonthlyPdfCategoryTitle(catValue);
    closeModal(document.getElementById('modal-monthly-pdf'));

    if (format === 'notes') {
      showToast(`⏳ ${monthLabel} की नोट्स PDF (${questions.length} प्रश्न) तैयार हो रही है...`);
      generateCaNotesPdfDownload({ display_date: monthLabel, date: monthKey, questions }, catTitle);
      return;
    }

    const fullTitle = `${monthLabel} • ${catTitle} (प्रश्न-उत्तर)`;
    const cleanHtml = buildCleanA4PdfDocument(fullTitle, questions);
    const safeFileName = `MeriTaiyari_QA_${monthKey}_${catValue}.pdf`;
    showToast(`⏳ ${monthLabel} की प्रश्न-उत्तर PDF (${questions.length} प्रश्न) तैयार हो रही है...`);
    if (window.AndroidNative && typeof window.AndroidNative.saveHtmlAsPdf === 'function') {
      window.AndroidNative.saveHtmlAsPdf(injectPdfWatermark(cleanHtml), safeFileName, fullTitle);
    } else if (window.AndroidInterface && typeof window.AndroidInterface.saveHtmlAsPdf === 'function') {
      window.AndroidInterface.saveHtmlAsPdf(injectPdfWatermark(cleanHtml), safeFileName, fullTitle);
    } else {
      printIsolatedCleanHtml(cleanHtml, safeFileName);
    }
  }

  function buildSpecialInfoA4PdfDocument(topicMeta) {
    const docTitle = String(topicMeta.title || 'महत्वपूर्ण जानकारी').trim();
    const catLabel = String(topicMeta.categoryLabel || 'महत्वपूर्ण जानकारी (विशेष संग्रह)').trim();
    const bodyHtml = String(topicMeta.html || '').trim();
    const dateStr = new Date().toLocaleDateString('hi-IN', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });

    return `<!DOCTYPE html>
<html lang="hi">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(docTitle)} - मेरी तैयारी</title>
<style>
  :root {
    --border-color: #cbd5e1;
    --text-muted: #64748b;
  }
  @page {
    size: A4 portrait;
    margin: 9mm 9mm;
  }
  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  body {
    font-family: "Noto Sans Devanagari", "Segoe UI", system-ui, -apple-system, sans-serif;
    background: #ffffff;
    color: #0f172a;
    margin: 0;
    padding: 0;
    font-size: 9.6px;
    line-height: 1.46;
  }
  .pdf-header {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding-bottom: 6px;
    margin-bottom: 9px;
    border-bottom: 1.8px solid #1d4ed8;
  }
  .pdf-brand {
    font-size: 9px;
    font-weight: 700;
    color: #1d4ed8;
    letter-spacing: 0.02em;
    margin-bottom: 3px;
  }
  .pdf-title-pill {
    display: inline-block;
    background: #0f172a;
    color: #ffffff;
    font-size: 13px;
    font-weight: 800;
    padding: 4px 15px;
    border-radius: 999px;
    margin: 1px 0 3px;
  }
  .pdf-meta {
    font-size: 8.5px;
    color: #64748b;
  }

  /* 2-Column A4 Flow Layout: packs ~2x more content per page cleanly */
  .si-pdf-body {
    display: block;
    column-count: 2;
    -webkit-column-count: 2;
    column-gap: 14px;
    -webkit-column-gap: 14px;
    column-rule: 1px solid #cbd5e1;
    -webkit-column-rule: 1px solid #cbd5e1;
    column-fill: auto;
  }

  .si-heading-box,
  .si-l1-heading,
  .si-major-banner {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 9px;
    margin: 7px 0 4px 0;
    border-radius: 7px;
    background: #dbeafe;
    color: #1e40af;
    border: 1px solid #bfdbfe;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
    break-after: avoid;
    page-break-after: avoid;
    -webkit-column-break-after: avoid;
  }
  .si-pdf-body > .si-heading-box:first-child,
  .si-pdf-body > .si-l1-heading:first-child,
  .si-pdf-body > .si-major-banner:first-child {
    margin-top: 0;
  }
  .si-heading-dot {
    width: 5.5px;
    height: 5.5px;
    border-radius: 999px;
    background: #ffffff;
    flex-shrink: 0;
  }
  .si-heading-box-title {
    margin: 0;
    font-size: 10.4px;
    font-weight: 800;
    line-height: 1.3;
    color: #ffffff;
  }
  .si-l2-subheading,
  .si-section-heading {
    margin: 6px 0 4px 0;
    padding: 4px 8px;
    border-left: 3px solid #2563eb;
    border-radius: 0 6px 6px 0;
    background: #eff6ff;
    color: #1e3a8a;
    font-size: 10px;
    font-weight: 800;
    line-height: 1.35;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
    break-after: avoid;
    page-break-after: avoid;
    -webkit-column-break-after: avoid;
  }
  .si-l2-title {
    font-size: 10px;
    font-weight: 800;
    color: #1e3a8a;
  }
  .si-section-box,
  .si-intro-card,
  .si-card {
    background: #ffffff;
    border: 1px solid #cbd5e1;
    border-radius: 7px;
    padding: 5px 9px;
    margin: 0 0 7px 0;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }
  .si-intro-card {
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
  }
  .si-card {
    border-left: 3px solid #2563eb;
  }
  .si-point {
    padding: 4px 0;
    border-bottom: 1px dashed #cbd5e1;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
  }
  .si-point:last-child {
    border-bottom: none;
    padding-bottom: 2px;
  }
  .si-point:first-child {
    padding-top: 2px;
  }
  .si-point-label {
    font-size: 9.8px;
    font-weight: 800;
    display: flex;
    align-items: center;
    gap: 5px;
    margin-bottom: 2px;
    line-height: 1.35;
    color: #1d4ed8;
  }
  .si-point-label::before {
    content: '•';
    font-size: 11px;
    line-height: 1;
    flex-shrink: 0;
  }
  .si-point.si-pt-0 .si-point-label { color: #1d4ed8; }
  .si-point.si-pt-1 .si-point-label { color: #7c3aed; }
  .si-point.si-pt-2 .si-point-label { color: #0f766e; }
  .si-point.si-pt-3 .si-point-label { color: #b45309; }
  .si-point-body {
    font-size: 9.4px;
    line-height: 1.46;
    color: #0f172a;
    padding-left: 14px;
    margin-top: 1.5px;
    word-break: break-word;
  }
  .si-point > .si-point-body:first-child {
    position: relative;
    padding-left: 14px;
    margin-top: 0;
  }
  .si-point > .si-point-body:first-child::before {
    content: '•';
    position: absolute;
    left: 2px;
    top: 0;
    color: #2563eb;
    font-weight: 800;
    font-size: 10.5px;
    line-height: 1.4;
  }
  .si-subcat-card {
    border-radius: 7px;
    padding: 6px 8px;
    margin: 0 0 6px 0;
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
  }
  .si-subcat-card.si-pastel-0 { background: #ecfdf5; border-color: #a7f3d0; }
  .si-subcat-card.si-pastel-1 { background: #eff6ff; border-color: #bfdbfe; }
  .si-subcat-card.si-pastel-2 { background: #f5f3ff; border-color: #ddd6fe; }
  .si-subcat-card.si-pastel-3 { background: #fff7ed; border-color: #fed7aa; }
  .si-subcat-title {
    font-size: 10px;
    font-weight: 800;
    margin-bottom: 3px;
    color: #1e293b;
  }
  .si-subcat-sublabel {
    font-size: 9.4px;
    font-weight: 800;
    color: #1e3a8a;
    margin: 3px 0 2px;
  }
  .si-subcat-item {
    display: flex;
    align-items: flex-start;
    gap: 4px;
    margin: 2px 0;
    font-size: 9.3px;
    line-height: 1.42;
    word-break: break-word;
  }
  .si-subcat-key {
    font-weight: 800;
  }
  ul, ol {
    margin: 4px 0 6px 0 !important;
    padding: 6px 8px 6px 20px !important;
    font-size: 9.3px;
    line-height: 1.44;
  }
  li {
    margin-bottom: 2px;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
  }
  p {
    margin: 2px 0;
    word-break: break-word;
  }
  strong, b {
    color: #1d4ed8;
    font-weight: 700;
  }
  .si-table-card {
    margin: 5px 0 7px 0;
    width: 100%;
    max-width: 100%;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
  }
  .si-table-scroll {
    overflow: visible !important;
    width: 100%;
    max-width: 100%;
  }
  table {
    width: 100% !important;
    max-width: 100% !important;
    table-layout: auto;
    border-collapse: collapse;
    margin: 4px 0;
    font-size: 8.1px;
    line-height: 1.32;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
  }
  th, td {
    border: 1px solid #cbd5e1 !important;
    padding: 3px 4px !important;
    text-align: left;
    vertical-align: top;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  th {
    background: #eff6ff !important;
    color: #1e3a8a !important;
    font-weight: 800;
  }
  .si-divider {
    height: 1px;
    background: #e2e8f0;
    margin: 4px 0;
  }
  .pdf-footer {
    margin-top: 8px;
    padding-top: 4px;
    border-top: 1px solid #e2e8f0;
    text-align: center;
    font-size: 8.2px;
    color: #64748b;
  }
</style>
</head>
<body>
  <div class="pdf-header">
    <div class="pdf-brand">मेरी तैयारी • महत्वपूर्ण जानकारी (${escapeHtml(catLabel)})</div>
    <div class="pdf-title-pill">${escapeHtml(docTitle)}</div>
    <div class="pdf-meta">राजस्थान प्रतियोगी परीक्षा एवं LSA</div>
  </div>
  <div class="si-pdf-body">
    ${bodyHtml}
  </div>
  <div class="pdf-footer">मेरी तैयारी • MCQ Prep • महत्वपूर्ण जानकारी (विशेष संग्रह)</div>
</body>
</html>`;
  }

  function buildNotesChapterA4PdfDocument(meta) {
    const subjectTitle = String(meta.subjectTitle || 'पाठ्यपुस्तक नोट्स').trim();
    const chapterNum = meta.chapterNum ? `अध्याय ${meta.chapterNum}` : 'अध्याय';
    const chapterTitle = String(meta.chapterTitle || 'नोट्स').trim();
    const bodyHtml = String(meta.bodyHtml || '').trim();
    const dateStr = new Date().toLocaleDateString('hi-IN', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });

    return `<!DOCTYPE html>
<html lang="hi">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(chapterNum)} - ${escapeHtml(chapterTitle)} - मेरी तैयारी</title>
<style>
  :root {
    --border-color: #cbd5e1;
    --text-muted: #64748b;
  }
  @page {
    size: A4 portrait;
    margin: 9mm 9mm;
  }
  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  body {
    font-family: "Noto Sans Devanagari", "Segoe UI", system-ui, -apple-system, sans-serif;
    background: #ffffff;
    color: #0f172a;
    margin: 0;
    padding: 0;
    font-size: 9.5px;
    line-height: 1.46;
  }
  .pdf-header {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding-bottom: 6px;
    margin-bottom: 9px;
    border-bottom: 1.8px solid #1d4ed8;
  }
  .pdf-brand {
    font-size: 9px;
    font-weight: 700;
    color: #1d4ed8;
    margin-bottom: 3px;
  }
  .pdf-title-box {
    display: inline-block;
    border: 1.5px solid #0f172a;
    background: #f8fafc;
    color: #0f172a;
    border-radius: 10px;
    padding: 4px 16px;
    margin: 1px 0 3px;
  }
  .pdf-ch-num {
    font-size: 8.8px;
    font-weight: 700;
    color: #334155;
    line-height: 1.25;
  }
  .pdf-ch-title {
    font-size: 13px;
    font-weight: 800;
    color: #0f172a;
    line-height: 1.3;
  }
  .pdf-meta {
    font-size: 8.4px;
    color: #64748b;
  }

  /* 2-Column A4 Flow Layout for Notes Chapters */
  .notes-pdf-body {
    display: block;
    column-count: 2;
    -webkit-column-count: 2;
    column-gap: 14px;
    -webkit-column-gap: 14px;
    column-rule: 1px solid #cbd5e1;
    -webkit-column-rule: 1px solid #cbd5e1;
    column-fill: auto;
  }

  .mt-doc-h1-wrap {
    text-align: center;
    margin: 8px 0 5px 0;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
    break-after: avoid;
    page-break-after: avoid;
    -webkit-column-break-after: avoid;
  }
  .notes-pdf-body > .mt-doc-h1-wrap:first-child {
    margin-top: 0;
  }
  .mt-doc-h1 {
    display: inline-block;
    margin: 0;
    padding: 4px 12px;
    border-radius: 999px;
    background: #0f172a;
    color: #ffffff;
    font-size: 10px;
    font-weight: 800;
    line-height: 1.3;
  }

  .mt-doc-h2-wrap {
    margin: 7px 0 4px 0;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
    break-after: avoid;
    page-break-after: avoid;
    -webkit-column-break-after: avoid;
  }
  .mt-doc-h2 {
    display: inline-block;
    width: auto;
    max-width: 100%;
    margin: 0;
    padding: 4.5px 9px;
    border-radius: 7px;
    background: #dbeafe;
    color: #1e40af;
    border: 1px solid #bfdbfe;
    font-size: 9.8px;
    font-weight: 800;
    line-height: 1.32;
  }

  .mt-doc-h3 {
    margin: 5px 0 2.5px 0;
    padding: 0;
    color: #1d4ed8;
    font-size: 9.6px;
    font-weight: 800;
    line-height: 1.35;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
    break-after: avoid;
    page-break-after: avoid;
    -webkit-column-break-after: avoid;
  }

  .mt-doc-list,
  .mt-doc-ol {
    list-style: none;
    margin: 2px 0 6px 0;
    padding: 0;
  }
  .mt-doc-li {
    display: flex;
    align-items: flex-start;
    gap: 5px;
    margin: 0 0 3px 0;
    font-size: 9.3px;
    line-height: 1.45;
    color: #0f172a;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
  }
  .mt-doc-depth-1 {
    padding-left: 12px;
  }
  .mt-doc-depth-2 {
    padding-left: 22px;
  }
  .mt-doc-bullet {
    flex-shrink: 0;
    font-weight: 800;
    color: #1d4ed8;
    line-height: 1.42;
  }
  .mt-doc-ol-num {
    flex-shrink: 0;
    font-weight: 800;
    color: #1d4ed8;
    min-width: 14px;
    line-height: 1.42;
  }
  .mt-doc-li-text {
    flex: 1;
    min-width: 0;
    word-break: break-word;
  }

  .mt-doc-para {
    margin: 2.5px 0 4.5px 0;
    font-size: 9.3px;
    line-height: 1.46;
    color: #0f172a;
    word-break: break-word;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
  }

  .mt-doc-note-box {
    margin: 5px 0 6px 0;
    padding: 5px 8px;
    border-radius: 6px;
    background: #ffffff;
    border: 1.2px solid #27272a;
    font-size: 9.1px;
    line-height: 1.44;
    color: #0f172a;
    text-align: center;
    word-break: break-word;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
  }

  .mt-notes-strong,
  strong,
  b {
    color: #0f172a;
    font-weight: 800;
  }

  /* Tables stay strictly inside their own column */
  .mt-notes-table-wrap {
    margin: 5px 0 7px 0;
    width: 100%;
    max-width: 100%;
    overflow: visible !important;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
  }
  .mt-notes-table,
  table {
    width: 100% !important;
    max-width: 100% !important;
    table-layout: auto;
    border-collapse: collapse;
    margin: 0;
    font-size: 8px;
    line-height: 1.32;
    break-inside: avoid;
    page-break-inside: avoid;
    -webkit-column-break-inside: avoid;
  }
  th, td {
    border: 1px solid #cbd5e1 !important;
    padding: 3px 4px !important;
    text-align: left;
    vertical-align: top;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  th {
    background: #eff6ff !important;
    color: #1e3a8a !important;
    font-weight: 800;
  }

  .pdf-footer {
    margin-top: 8px;
    padding-top: 4px;
    border-top: 1px solid #e2e8f0;
    text-align: center;
    font-size: 8.2px;
    color: #64748b;
  }
</style>
</head>
<body>
  <div class="pdf-header">
    <div class="pdf-brand">मेरी तैयारी • संपूर्ण नोट्स (${escapeHtml(subjectTitle)})</div>
    <div class="pdf-title-box">
      <div class="pdf-ch-num">${escapeHtml(chapterNum)}</div>
      <div class="pdf-ch-title">${escapeHtml(chapterTitle)}</div>
    </div>
    <div class="pdf-meta">राजस्थान प्रतियोगी परीक्षा एवं LSA</div>
  </div>
  <div class="notes-pdf-body">
    ${bodyHtml}
  </div>
  <div class="pdf-footer">मेरी तैयारी • MCQ Prep • ${escapeHtml(subjectTitle)} (${escapeHtml(chapterNum)})</div>
</body>
</html>`;
  }

  function downloadActiveNotesChapterPdf() {
    const meta = (window.MTNotes && typeof window.MTNotes.getActiveChapterForPdf === 'function')
      ? window.MTNotes.getActiveChapterForPdf()
      : null;

    if (!meta || !meta.bodyHtml) {
      showToast('डाउनलोड के लिए इस अध्याय के नोट्स उपलब्ध नहीं हैं।');
      return;
    }

    const cleanHtml = buildNotesChapterA4PdfDocument(meta);
    const fullTitle = `अध्याय ${meta.chapterNum} - ${meta.chapterTitle}`;
    const baseName = `${meta.subjectTitle}_Ch${meta.chapterNum}_${meta.chapterTitle}`
      .replace(/[^\w\u0900-\u097F]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .substring(0, 52) || 'Notes_Chapter';
    const fileName = `MeriTaiyari_${baseName}.pdf`;

    showToast('📄 2-कॉलम PDF तैयार किया जा रहा है...');
    if (window.AndroidNative && typeof window.AndroidNative.saveHtmlAsPdf === 'function') {
      window.AndroidNative.saveHtmlAsPdf(injectPdfWatermark(cleanHtml), fileName, fullTitle);
    } else if (window.AndroidInterface && typeof window.AndroidInterface.saveHtmlAsPdf === 'function') {
      window.AndroidInterface.saveHtmlAsPdf(injectPdfWatermark(cleanHtml), fileName, fullTitle);
    } else {
      printIsolatedCleanHtml(cleanHtml, fileName);
    }
  }

  function downloadActiveSpecialInfoPdf() {
    // Auto-route to Notes Chapter 2-Column PDF when user is reading a Notes chapter
    if (document.body.classList.contains('notes-reader-active') && !document.body.classList.contains('special-info-reader-active')) {
      downloadActiveNotesChapterPdf();
      return;
    }

    const titleEl = document.getElementById('special-reader-title');
    const bodyEl = document.getElementById('special-info-reader-body');
    const activeMeta = specialInfoState.currentTopic || {
      title: titleEl ? titleEl.textContent.trim() : 'महत्वपूर्ण जानकारी',
      cleanTitle: titleEl ? stripSpecialLeadingNumber(titleEl.textContent.trim()) : 'महत्वपूर्ण जानकारी',
      categoryLabel: specialInfoState.activeCat === 'national' ? 'राष्ट्रीय एवं अंतरराष्ट्रीय' : 'राजस्थान विशेष संग्रह',
      html: bodyEl ? bodyEl.innerHTML : '',
    };

    const htmlContent = (bodyEl && bodyEl.innerHTML.trim()) || activeMeta.html || '';
    if (!htmlContent) {
      showToast('डाउनलोड के लिए कोई डॉक्यूमेंट सामग्री उपलब्ध नहीं है।');
      return;
    }

    const cleanHtml = buildSpecialInfoA4PdfDocument({
      ...activeMeta,
      html: htmlContent,
    });
    const baseName = (activeMeta.cleanTitle || activeMeta.title || 'Important_Info')
      .replace(/[^\w\u0900-\u097F]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .substring(0, 48) || 'Important_Info';
    const fileName = `MeriTaiyari_${baseName}.pdf`;

    showToast('📄 PDF तैयार किया जा रहा है...');
    if (window.AndroidNative && typeof window.AndroidNative.saveHtmlAsPdf === 'function') {
      window.AndroidNative.saveHtmlAsPdf(injectPdfWatermark(cleanHtml), fileName, activeMeta.title);
    } else if (window.AndroidInterface && typeof window.AndroidInterface.saveHtmlAsPdf === 'function') {
      window.AndroidInterface.saveHtmlAsPdf(injectPdfWatermark(cleanHtml), fileName, activeMeta.title);
    } else {
      printIsolatedCleanHtml(cleanHtml, fileName);
    }
  }

  function triggerPrint(layout) {
    generateDirectPdfDownload();
  }

  // ================= BACKUP & RESTORE =================
  function exportBackupJson() {
    const streakObj = (() => {
      try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.STREAK) || '{}'); } catch (_) { return {}; }
    })();
    const fullBackup = {
      schemaVersion: APP_VERSION,
      practiceAnswers: AppState.practiceAnswers || {},
      userStats: AppState.userStats || { attempted: 0, correct: 0, wrong: 0 },
      rapidFireHistory: mergeRapidFireHistoryArrays(AppState.rapidFireHistory || [], []),
      wrongVault: AppState.wrongVault || {},
      vault: AppState.wrongVault || {},
      bookmarks: AppState.bookmarks || {},
      masteryStats: AppState.masteryStats || {},
      mastery: AppState.masteryStats || {},
      streak: Number(streakObj.count || 0),
      exportedAt: new Date().toISOString()
    };

    const jsonStr = JSON.stringify(fullBackup, null, 2);
    const fileName = `meri_taiyari_backup_${new Date().toISOString().split('T')[0]}.json`;
    if (window.AndroidNative && typeof window.AndroidNative.saveBackupJsonNative === 'function') {
      try {
        window.AndroidNative.saveBackupJsonNative(fileName, jsonStr);
        showToast('💾 बैकअप फ़ाइल Download फ़ोल्डर में सेव हो रही है...');
        return;
      } catch (e) {
        console.warn('Native backup export failed:', e);
      }
    }
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    if (window.location.protocol === 'file:') {
      try {
        const fileObj = new File([blob], fileName, { type: 'application/json' });
        if (navigator.canShare && navigator.canShare({ files: [fileObj] })) {
          navigator.share({ files: [fileObj], title: 'Meri Taiyari Backup' }).catch(() => {});
          return;
        }
      } catch (_) {}
    }
    const url = URL.createObjectURL(blob);
    const dlAnchor = document.createElement('a');
    dlAnchor.href = url;
    dlAnchor.download = fileName;
    document.body.appendChild(dlAnchor);
    dlAnchor.click();
    document.body.removeChild(dlAnchor);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('💾 पूरा प्रगति बैकअप JSON डाउनलोड हो गया!');
  }

  async function importBackupJsonFromFile(file) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object') {
        showToast('⚠️ अमान्य बैकअप फ़ाइल।');
        return;
      }
      const incomingStats = parsed.userStats || parsed.stats || null;
      const incomingVault = parsed.wrongVault || parsed.vault || null;
      const incomingMastery = parsed.masteryStats || parsed.mastery || null;
      const normalized = {
        practiceAnswers: (parsed.practiceAnswers && typeof parsed.practiceAnswers === 'object') ? parsed.practiceAnswers : {},
        stats: incomingStats,
        rapidFireHistory: Array.isArray(parsed.rapidFireHistory) ? parsed.rapidFireHistory : [],
        wrongVault: (incomingVault && typeof incomingVault === 'object') ? incomingVault : {},
        bookmarks: (parsed.bookmarks && typeof parsed.bookmarks === 'object') ? parsed.bookmarks : {},
        masteryStats: (incomingMastery && typeof incomingMastery === 'object') ? incomingMastery : {},
      };
      applyCloudRecordToLocalState(normalized);
      markCloudSyncDirty();
      MT_ProgressStore.saveSnapshot(true);
      await saveAllUserDataToFirestore(true);
      showToast('✅ बैकअप डेटा सफलतापूर्वक इम्पोर्ट व सिंक हो गया!');
    } catch (err) {
      showToast('⚠️ बैकअप फ़ाइल पढ़ने में त्रुटि आई।');
    }
  }

  // Utility Markdown formatter
  function formatMarkdown(str) {
    if (!str) return "";
    return str
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/\n/g, '<br>');
  }

  // ================= NATIVE BACK GESTURE & HARDWARE BACK NAVIGATION (FULL HISTORY STACK) =================
  window.handleNativeBackPressed = function() {
    try {
      // 0. If at Mandatory Login Gate: if on Step 2 (profile), go back to Step 1 (Google); on Step 1 exit app
      const gateEl = document.getElementById('view-auth-gate');
      if (gateEl && gateEl.style.display !== 'none') {
        const stepProfile = document.getElementById('auth-step-profile');
        if (stepProfile && stepProfile.style.display !== 'none') {
          showAuthGateStep('google');
          return true;
        }
        return false;
      }

      // 0.5. If Full Audio Player or Audio Admin Modal or Audio Hierarchy Detail is open -> minimize/step back without stopping audio!
      if (typeof window.handleAudioBackPressed === 'function' && window.handleAudioBackPressed()) {
        return true;
      }

      // 1. If ANY modal/popup is open, close ONLY that top modal
      const activeModals = document.querySelectorAll('.modal-overlay.active');
      if (activeModals && activeModals.length > 0) {
        const topModal = activeModals[activeModals.length - 1];
        closeModal(topModal);
        return true;
      }

      // 2. If Exam Result Modal is open, close it
      const resultModal = document.getElementById('exam-result-modal');
      if (resultModal && (resultModal.style.display === 'flex' || resultModal.classList.contains('active'))) {
        resultModal.style.display = 'none';
        closeModal(resultModal);
        return true;
      }

      // 2.5. If Left Slide-Out Settings Drawer is open -> close it smoothly
      if (isSettingsDrawerOpen()) {
        closeSettingsDrawer();
        return true;
      }

      // 3. If Test History Detail Review Page is active -> return to Full-Screen Student Dashboard
      const histDetailView = document.getElementById('view-test-history-detail');
      if (histDetailView && histDetailView.classList.contains('active')) {
        openStudentDashboard(false);
        return true;
      }

      // 3.5. If Special Info Reader Page is active -> return directly to Special Info Hub (topics list)
      const specialReaderView = document.getElementById('view-special-info-reader');
      if (specialReaderView && specialReaderView.classList.contains('active')) {
        specialReaderView.classList.remove('active');
        specialReaderView.style.display = '';
        openSpecialInfoHub(false);
        return true;
      }

      // 3.55. If Special Info Hub Page is active -> return directly to Current Affairs Home Hub
      const specialHubView = document.getElementById('view-special-info-hub');
      if (specialHubView && specialHubView.classList.contains('active')) {
        specialHubView.classList.remove('active');
        specialHubView.style.display = '';
        AppState.isInsideCaDetail = false;
        switchTab('tab-ca', false);
        backToCaHub();
        return true;
      }

      // 3.56. If CA Revision Hub Page is active -> return directly to Current Affairs Home Hub
      const caRevHubView = document.getElementById('view-ca-revision-hub');
      if (caRevHubView && caRevHubView.classList.contains('active')) {
        caRevHubView.classList.remove('active');
        caRevHubView.style.display = '';
        AppState.isInsideCaDetail = false;
        switchTab('tab-ca', false);
        backToCaHub();
        return true;
      }

      // 3.6. If Settings sub-pages (Profile / Admin / Doc Manage / Storage) are active -> return to active main tab
      const settingsSubPages = ['view-doc-manage', 'view-storage', 'view-admin-login', 'view-profile'];
      for (const subId of settingsSubPages) {
        const subEl = document.getElementById(subId);
        if (subEl && subEl.classList.contains('active')) {
          subEl.classList.remove('active');
          subEl.style.display = '';
          if (subId === 'view-profile') {
            switchTab(getSafeMainTabId(), false);
          } else {
            openSubPage('view-profile', null);
          }
          return true;
        }
      }

      // 4. If Full-Screen Student Dashboard Page is active -> return to Settings Tab
      const dashView = document.getElementById('view-student-dashboard');
      if (dashView && dashView.classList.contains('active')) {
        closeStudentDashboard();
        return true;
      }

      // 5. If Custom Test Setup Page is active -> return to GK Tab
      const customTestView = document.getElementById('view-custom-test');
      if (customTestView && customTestView.classList.contains('active')) {
        switchTab('tab-gk', false);
        return true;
      }

      // 6. If Quiz Workspace is active -> flush topic progress & close workspace cleanly back to exact current tab & detail level!
      if (DOM.viewWorkspace && DOM.viewWorkspace.classList.contains('active')) {
        MT_TopicStore.updateActiveTopicProgress();
        MT_ProgressStore.saveSnapshot(true);
        if (firestoreSyncTimeout) {
          clearTimeout(firestoreSyncTimeout);
          firestoreSyncTimeout = null;
        }
        if (hasAnyLocalStudyProgress()) {
          saveAllUserDataToFirestore();
        }
        _activeQuizScrollLoader = null;
        DOM.viewWorkspace.classList.remove('active');
        DOM.viewWorkspace.style.display = '';
        const wsMcq = document.getElementById('workspace-mcq-list');
        if (wsMcq) {
          wsMcq._mtRenderToken = (wsMcq._mtRenderToken || 0) + 1;
          wsMcq.innerHTML = '';
        }
        const wsOneliner = document.getElementById('workspace-oneliner-list');
        if (wsOneliner) {
          wsOneliner._mtOneLinerToken = (wsOneliner._mtOneLinerToken || 0) + 1;
          wsOneliner.innerHTML = '';
        }
        AppState.activeContext = { type: 'ca', subCategory: 'national_ca', dateKey: null, chapterId: null, title: '', questions: [] };
        MT_TopicStore.unloadAllTopicsFromMemory();
        stopTimerBar();
        exitFocusStudyMode();
        closeAllModals();
        invalidateTabsCache();

        // Restore current tab WITHOUT resetting isInsideSubjectDetail / isInsideGkDetail / isInsideCaDetail!
        document.querySelectorAll('.view-section').forEach(v => {
          v.classList.remove('active');
          v.style.display = '';
        });
        const curTabEl = document.getElementById(AppState.currentTab || 'tab-ca');
        if (curTabEl) curTabEl.classList.add('active');
        document.querySelectorAll('.nav-tab-btn').forEach(btn => {
          btn.classList.toggle('active', btn.getAttribute('data-tab') === (AppState.currentTab || 'tab-ca'));
        });
        renderCurrentTab();
        return true;
      }

      // 7. If inside Notes Subject Reader / Chapters list -> return smoothly to Notes Hub!
      const notesTabEl = document.getElementById('tab-notes');
      const notesTabVisible = Boolean(notesTabEl && notesTabEl.classList.contains('active'));
      if ((AppState.currentTab === 'tab-notes' || notesTabVisible) && window.MTNotes && window.MTNotes.isInsideReader()) {
        window.MTNotes.backToHub();
        return true;
      }

      // 7.5. If inside Veterinary (LSA) Subject Chapter Detail -> return directly to LSA Subject List!
      const lsaTabEl = document.getElementById('tab-lsa');
      const lsaDetailEl = document.getElementById('subject-detail-view');
      const lsaDetailVisible = Boolean(lsaDetailEl && lsaDetailEl.style.display !== 'none' && (lsaTabEl?.classList.contains('active') || AppState.currentTab === 'tab-lsa'));
      if (AppState.isInsideSubjectDetail || lsaDetailVisible) {
        AppState.currentTab = 'tab-lsa';
        closeSubjectDetail();
        window.scrollTo({ top: 0, behavior: 'auto' });
        return true;
      }

      // 8. If inside GK Subject Chapter Detail -> return directly to GK Subject List!
      const gkTabEl = document.getElementById('tab-gk');
      const gkDetailEl = document.getElementById('gk-subject-detail-view');
      const gkDetailVisible = Boolean(gkDetailEl && gkDetailEl.style.display !== 'none' && (gkTabEl?.classList.contains('active') || AppState.currentTab === 'tab-gk'));
      if (AppState.isInsideGkDetail || gkDetailVisible) {
        AppState.currentTab = 'tab-gk';
        closeGkSubjectDetail();
        window.scrollTo({ top: 0, behavior: 'auto' });
        return true;
      }

      // 9. If inside Current Affairs Calendar Detail -> return directly to CA Main Hub!
      const caTabEl = document.getElementById('tab-ca');
      if ((AppState.currentTab === 'tab-ca' || caTabEl?.classList.contains('active')) && AppState.isInsideCaDetail) {
        backToCaHub();
        window.scrollTo({ top: 0, behavior: 'auto' });
        return true;
      }

      // 10. Step back to the exact previously visited main tab before falling back to Home ('tab-ca')
      if (Array.isArray(AppState._tabBackStack) && AppState._tabBackStack.length > 0) {
        let prevTab = null;
        while (AppState._tabBackStack.length > 0) {
          const cand = AppState._tabBackStack.pop();
          if (cand && cand !== AppState.currentTab && document.getElementById(cand)) {
            prevTab = cand;
            break;
          }
        }
        if (prevTab) {
          switchTab(prevTab, false);
          if (prevTab === 'tab-ca') {
            initSpecialInfoSection();
            initCaRevisionSection();
          }
          return true;
        }
      }

      if (AppState.currentTab !== 'tab-ca') {
        switchTab('tab-ca', false);
        initSpecialInfoSection();
        initCaRevisionSection();
        return true;
      }

      // 11. Already at Root Home (CA Hub with nothing open) -> return false for double-back-to-exit
      return false;
    } catch (err) {
      console.warn('[BackNav] Safe recovery:', err && err.message);
      return true;
    }
  };

  // Global stability shields: never allow a transient async/UI error to leave WebView frozen
  window.addEventListener('error', function(ev) {
    if (ev && ev.message) console.warn('[AppShield]', ev.message);
  });
  window.addEventListener('unhandledrejection', function(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
  });

  // Expose checkForAppUpdates globally for native Android notification tap
  window.checkForAppUpdates = checkForAppUpdates;

  // Support HTML5 popstate event (for edge-swipe back gestures in Android WebView & iOS Safari/PWA)
  window.addEventListener('popstate', function() {
    const handled = window.handleNativeBackPressed();
    if (handled) {
      try { history.pushState({ screen: 'mt_guard' }, ''); } catch (_) {}
    }
  });

  // Start app on DOMContentLoaded
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
