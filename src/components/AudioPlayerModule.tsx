import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Headphones,
  Link2,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  Settings2,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { auth, db, handleFirestoreError, isUserBootstrapAdmin, OperationType } from '../firebase';

// ==========================================
// 1. TYPES & DATA STRUCTURE
// ==========================================
export interface AudioEpisode {
  id: string;
  episodeNumber: number;
  title: string;
  audioUrl: string;
}

export interface AudioChapter {
  id: string;
  chapterNumber: number;
  title: string;
  episodes: AudioEpisode[];
}

export interface AudioSubject {
  id: string;
  name: string;
  chapters: AudioChapter[];
  sortOrder?: number;
  isPublic?: boolean;
}

export interface ActiveTrack extends AudioEpisode {
  subjectId: string;
  subjectName: string;
  chapterId: string;
  chapterTitle: string;
}

export type SleepTimerMode = 'off' | '15' | '30' | '45' | 'end_of_episode';

declare global {
  interface Window {
    handleAudioBackPressed?: () => boolean;
    AndroidNative?: {
      notifyAudioPlaybackState?: (playing: boolean, title: string, subtitle: string) => void;
      chooseGoogleAccount?: () => void;
      signInWithGoogleNative?: () => void;
    };
  }
}

// ==========================================
// 2. AUTO GOOGLE DRIVE LINK CONVERTER
// ==========================================
export function extractDriveFileId(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;

  const filePathMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
  if (filePathMatch?.[1]) return filePathMatch[1];

  const queryIdMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (queryIdMatch?.[1]) return queryIdMatch[1];

  if (/^[a-zA-Z0-9_-]{20,80}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

export function toDirectDriveAudioUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';

  const driveId = extractDriveFileId(trimmed);
  if (driveId) {
    return `https://drive.google.com/uc?export=download&id=${driveId}`;
  }

  if (trimmed.includes('drive.google.com/uc?')) return trimmed;
  return trimmed;
}

function buildFallbackSources(audioUrl: string): string[] {
  const direct = toDirectDriveAudioUrl(audioUrl);
  const driveId = extractDriveFileId(direct);
  if (!driveId) return [direct];

  const sources = [
    direct,
    `https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveId)}&export=download&confirm=t`,
  ];

  // Add SSRF-safe server proxy as final fallback when running on web HTTP/HTTPS
  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    sources.push(`/api/audio-proxy?id=${encodeURIComponent(driveId)}`);
  }

  return sources;
}

function slugifyId(input: string, fallbackPrefix: string): string {
  const ascii = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (ascii.length >= 2) return ascii;
  return `${fallbackPrefix}-${Date.now().toString(36)}`;
}

// ==========================================
// 3. INITIAL DATA (राजस्थान भूगोल -> अध्याय 1)
// ==========================================
export const INITIAL_AUDIO_SUBJECTS: AudioSubject[] = [
  {
    id: 'rajasthan-bhogol',
    name: 'राजस्थान भूगोल',
    sortOrder: 1,
    isPublic: true,
    chapters: [
      {
        id: 'kul-seema-sanrachna',
        chapterNumber: 1,
        title: 'राजस्थान की कुल सीमा संरचना',
        episodes: [
          {
            id: 'raj-geo-ch1-ep1',
            episodeNumber: 1,
            title: 'धौलपुर से जैसलमेर 36 मिनट का अंतर',
            audioUrl: 'https://drive.google.com/uc?export=download&id=1CAIiq8aBznRHl-YKTn0NlrL3Ut29uBrw',
          },
          {
            id: 'raj-geo-ch1-ep2',
            episodeNumber: 2,
            title: 'जर्मनी जितना बड़ा पतंगाकार राजस्थान',
            audioUrl: 'https://drive.google.com/uc?export=download&id=1L68mWs9q5b0aYFq2cuadIr8zjsueS80U',
          },
          {
            id: 'raj-geo-ch1-ep3',
            episodeNumber: 3,
            title: 'राजस्थान के नक्शे की अनोखी पहेलियां',
            audioUrl: 'https://drive.google.com/uc?export=download&id=1NrZp6yJ6dhz9DBUXR83kbLL2bqQLwhtA',
          },
        ],
      },
    ],
  },
];

// ==========================================
// 4. STORAGE HELPERS (Resume, Completed, Bookmarks)
// ==========================================
const STORAGE_KEYS = {
  PROGRESS: 'mt_audio_progress_v1',
  COMPLETED: 'mt_audio_completed_v1',
  BOOKMARKS: 'mt_audio_bookmarks_v1',
  AUTOPLAY: 'mt_audio_autoplay_v1',
  SPEED: 'mt_audio_speed_v1',
};

const readJson = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

const writeJson = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
};

export const formatTime = (sec: number): string => {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

function normalizeSubjectDoc(docId: string, raw: Record<string, unknown>): AudioSubject {
  const rawChapters = Array.isArray(raw.chapters) ? raw.chapters : [];
  const chapters: AudioChapter[] = rawChapters
    .filter((ch): ch is Record<string, unknown> => Boolean(ch && typeof ch === 'object'))
    .map((ch, idx) => {
      const rawEpisodes = Array.isArray(ch.episodes) ? ch.episodes : [];
      const episodes: AudioEpisode[] = rawEpisodes
        .filter((ep): ep is Record<string, unknown> => Boolean(ep && typeof ep === 'object'))
        .map((ep, epIdx) => ({
          id: String(ep.id || `${docId}-ch${idx + 1}-ep${epIdx + 1}`),
          episodeNumber: Number(ep.episodeNumber) || epIdx + 1,
          title: String(ep.title || `Episode ${epIdx + 1}`).trim(),
          audioUrl: toDirectDriveAudioUrl(String(ep.audioUrl || '')),
        }))
        .filter((ep) => Boolean(ep.title && ep.audioUrl))
        .sort((a, b) => a.episodeNumber - b.episodeNumber);

      return {
        id: String(ch.id || `${docId}-ch${idx + 1}`),
        chapterNumber: Number(ch.chapterNumber) || idx + 1,
        title: String(ch.title || `अध्याय ${idx + 1}`).trim(),
        episodes,
      };
    })
    .sort((a, b) => a.chapterNumber - b.chapterNumber);

  return {
    id: docId,
    name: String(raw.name || docId).trim(),
    sortOrder: typeof raw.sortOrder === 'number' ? raw.sortOrder : 999,
    isPublic: raw.isPublic !== false,
    chapters,
  };
}

// ==========================================
// 5. GLOBAL AUDIO CONTEXT
// ==========================================
interface AudioContextValue {
  subjects: AudioSubject[];
  isLiveSynced: boolean;
  currentTrack: ActiveTrack | null;
  queue: ActiveTrack[];
  isPlaying: boolean;
  isBuffering: boolean;
  audioError: string | null;
  isExpanded: boolean;
  currentTime: number;
  duration: number;
  speed: number;
  autoPlayNext: boolean;
  sleepTimer: SleepTimerMode;
  sleepRemainingSec: number | null;
  progressMap: Record<string, number>;
  completedIds: string[];
  bookmarkedIds: string[];
  playEpisode: (track: ActiveTrack, queue?: ActiveTrack[]) => void;
  togglePlayPause: () => void;
  playNextTrack: () => void;
  playPreviousTrack: () => void;
  seekTo: (sec: number) => void;
  skipBy: (delta: number) => void;
  cycleSpeed: () => void;
  setAutoPlayNext: (val: boolean) => void;
  setSleepTimer: (mode: SleepTimerMode) => void;
  toggleBookmark: (episodeId: string) => void;
  toggleCompleted: (episodeId: string) => void;
  openFullPlayer: () => void;
  minimizePlayer: () => void;
  closePlayer: () => void;
  retryPlayback: () => void;
  registerTabBackHandler: (fn: (() => boolean) | null) => void;
  saveSubjectToFirestore: (subject: AudioSubject) => Promise<void>;
  deleteSubjectFromFirestore: (subjectId: string) => Promise<void>;
}

const AudioPlayerContext = createContext<AudioContextValue | null>(null);

export const AudioPlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sourcesRef = useRef<string[]>([]);
  const sourceIdxRef = useRef<number>(0);
  const lastSavedSecRef = useRef<number>(0);
  const tabBackHandlerRef = useRef<(() => boolean) | null>(null);

  const [subjects, setSubjects] = useState<AudioSubject[]>(INITIAL_AUDIO_SUBJECTS);
  const [isLiveSynced, setIsLiveSynced] = useState(false);

  const [queue, setQueue] = useState<ActiveTrack[]>([]);
  const [currentTrack, setCurrentTrack] = useState<ActiveTrack | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState<number>(() => {
    const saved = readJson<number>(STORAGE_KEYS.SPEED, 1);
    return saved === 1.25 || saved === 1.5 ? saved : 1;
  });

  const [autoPlayNext, setAutoPlayNextState] = useState<boolean>(() =>
    readJson<boolean>(STORAGE_KEYS.AUTOPLAY, true)
  );
  const [progressMap, setProgressMap] = useState<Record<string, number>>(() =>
    readJson<Record<string, number>>(STORAGE_KEYS.PROGRESS, {})
  );
  const [completedIds, setCompletedIds] = useState<string[]>(() =>
    readJson<string[]>(STORAGE_KEYS.COMPLETED, [])
  );
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() =>
    readJson<string[]>(STORAGE_KEYS.BOOKMARKS, [])
  );

  const [sleepTimer, setSleepTimerState] = useState<SleepTimerMode>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);

  // Sync body class so app layout adds safe bottom spacing when Mini Player is visible
  useEffect(() => {
    const miniVisible = Boolean(currentTrack && !isExpanded);
    document.body.classList.toggle('audio-mini-player-active', miniVisible);
    return () => {
      document.body.classList.remove('audio-mini-player-active');
    };
  }, [currentTrack, isExpanded]);

  // Firestore Live Sync (collection: "audio_series") gated on auth readiness
  useEffect(() => {
    let unsubSnapshot: (() => void) | null = null;

    const unsubAuth = auth.onAuthStateChanged((fbUser) => {
      if (unsubSnapshot) {
        unsubSnapshot();
        unsubSnapshot = null;
      }
      if (!fbUser) {
        setIsLiveSynced(false);
        return;
      }
      try {
        const audioCol = collection(db, 'audio_series');
        const q = isUserBootstrapAdmin(fbUser)
          ? query(audioCol, limit(50))
          : query(audioCol, where('isPublic', '==', true), limit(50));

        unsubSnapshot = onSnapshot(
          q,
          (snapshot) => {
            if (snapshot.empty) {
              setSubjects(INITIAL_AUDIO_SUBJECTS);
              setIsLiveSynced(true);
              return;
            }
            const remoteSubjects = snapshot.docs
              .map((docSnap) =>
                normalizeSubjectDoc(docSnap.id, docSnap.data() as Record<string, unknown>)
              )
              .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));

            if (remoteSubjects.length > 0) {
              setSubjects(remoteSubjects);
              setIsLiveSynced(true);
            }
          },
          (error) => {
            console.warn('[Audio Firestore onSnapshot fallback]:', error.message);
            setIsLiveSynced(false);
          }
        );
      } catch {
        setIsLiveSynced(false);
      }
    });

    return () => {
      unsubAuth();
      if (unsubSnapshot) unsubSnapshot();
    };
  }, []);

  const saveSubjectToFirestore = useCallback(async (subject: AudioSubject) => {
    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.emailVerified) {
      throw new Error('Firestore में ऑडियो सहेजने के लिए सत्यापित एडमिन Google लॉगिन आवश्यक है।');
    }

    const safeId = slugifyId(subject.id || subject.name, 'subject');
    const docPath = `audio_series/${safeId}`;
    const docRef = doc(db, 'audio_series', safeId);

    const sanitizedChapters = subject.chapters.slice(0, 100).map((ch, idx) => ({
      id: slugifyId(ch.id || ch.title, `ch-${idx + 1}`),
      chapterNumber: Math.max(1, Math.floor(Number(ch.chapterNumber) || idx + 1)),
      title: String(ch.title || `अध्याय ${idx + 1}`).trim().slice(0, 160),
      episodes: (ch.episodes || []).slice(0, 200).map((ep, epIdx) => ({
        id: slugifyId(ep.id || `${safeId}-ch${idx + 1}-ep${epIdx + 1}`, 'ep'),
        episodeNumber: Math.max(1, Math.floor(Number(ep.episodeNumber) || epIdx + 1)),
        title: String(ep.title || `Episode ${epIdx + 1}`).trim().slice(0, 160),
        audioUrl: toDirectDriveAudioUrl(ep.audioUrl).slice(0, 500),
      })),
    }));

    const payloadBase = {
      id: safeId,
      name: String(subject.name || safeId).trim().slice(0, 160),
      chapters: sanitizedChapters,
      isPublic: subject.isPublic !== false,
      sortOrder: Math.max(0, Math.min(10000, Math.floor(Number(subject.sortOrder ?? 1)))),
    };

    try {
      const existingSnap = await getDoc(docRef);
      if (!existingSnap.exists()) {
        await setDoc(docRef, {
          ...payloadBase,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(docRef, {
          name: payloadBase.name,
          chapters: payloadBase.chapters,
          isPublic: payloadBase.isPublic,
          sortOrder: payloadBase.sortOrder,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }, []);

  const deleteSubjectFromFirestore = useCallback(async (subjectId: string) => {
    const safeId = slugifyId(subjectId, 'subject');
    const docPath = `audio_series/${safeId}`;
    try {
      await deleteDoc(doc(db, 'audio_series', safeId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  }, []);

  const persistProgress = useCallback((episodeId: string, sec: number) => {
    const floored = Math.max(0, Math.floor(sec));
    setProgressMap((prev) => {
      if (prev[episodeId] === floored) return prev;
      const updated = { ...prev, [episodeId]: floored };
      writeJson(STORAGE_KEYS.PROGRESS, updated);
      return updated;
    });
  }, []);

  const setAutoPlayNext = useCallback((val: boolean) => {
    setAutoPlayNextState(val);
    writeJson(STORAGE_KEYS.AUTOPLAY, val);
  }, []);

  const toggleBookmark = useCallback((episodeId: string) => {
    setBookmarkedIds((prev) => {
      const next = prev.includes(episodeId)
        ? prev.filter((id) => id !== episodeId)
        : [...prev, episodeId];
      writeJson(STORAGE_KEYS.BOOKMARKS, next);
      return next;
    });
  }, []);

  const toggleCompleted = useCallback((episodeId: string) => {
    setCompletedIds((prev) => {
      const next = prev.includes(episodeId)
        ? prev.filter((id) => id !== episodeId)
        : [...prev, episodeId];
      writeJson(STORAGE_KEYS.COMPLETED, next);
      return next;
    });
  }, []);

  const markCompletedAuto = useCallback((episodeId: string) => {
    setCompletedIds((prev) => {
      if (prev.includes(episodeId)) return prev;
      const next = [...prev, episodeId];
      writeJson(STORAGE_KEYS.COMPLETED, next);
      return next;
    });
  }, []);

  const setSleepTimer = useCallback((mode: SleepTimerMode) => {
    setSleepTimerState(mode);
    if (mode === 'off' || mode === 'end_of_episode') {
      setSleepRemainingSec(null);
    } else {
      setSleepRemainingSec(Number(mode) * 60);
    }
  }, []);

  // Sleep timer countdown
  useEffect(() => {
    if (sleepRemainingSec === null || !isPlaying) return;
    if (sleepRemainingSec <= 0) {
      audioRef.current?.pause();
      setSleepTimerState('off');
      setSleepRemainingSec(null);
      return;
    }
    const timer = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          audioRef.current?.pause();
          setSleepTimerState('off');
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sleepRemainingSec, isPlaying]);

  // Android Hardware Back Gesture & Browser Back hook
  const registerTabBackHandler = useCallback((fn: (() => boolean) | null) => {
    tabBackHandlerRef.current = fn;
  }, []);

  useEffect(() => {
    window.handleAudioBackPressed = () => {
      if (isExpanded) {
        setIsExpanded(false);
        return true;
      }
      if (tabBackHandlerRef.current) {
        return tabBackHandlerRef.current();
      }
      return false;
    };
    return () => {
      delete window.handleAudioBackPressed;
    };
  }, [isExpanded]);

  // Push browser history state when expanding full player so browser back minimizes to mini player
  useEffect(() => {
    if (!isExpanded) return;
    try {
      window.history.pushState({ fullAudioPlayer: true }, '');
    } catch {
      // Ignore WebView file:// history restrictions
    }
  }, [isExpanded]);

  const loadSourceAtIndex = useCallback(
    (audio: HTMLAudioElement, idx: number, resumeSec: number) => {
      const src = sourcesRef.current[idx];
      if (!src) return;
      sourceIdxRef.current = idx;
      setIsBuffering(true);
      setAudioError(null);
      audio.src = src;
      audio.playbackRate = speed;

      const onMeta = () => {
        if (resumeSec > 3 && resumeSec < (audio.duration || Infinity) - 5) {
          try {
            audio.currentTime = resumeSec;
          } catch {
            // Ignore seek failure before range ready
          }
        }
        audio.removeEventListener('loadedmetadata', onMeta);
      };
      audio.addEventListener('loadedmetadata', onMeta);
      audio.play().catch(() => {
        setIsPlaying(false);
        setIsBuffering(false);
      });
    },
    [speed]
  );

  const playEpisode = useCallback(
    (track: ActiveTrack, nextQueue?: ActiveTrack[]) => {
      const audio = audioRef.current;
      if (!audio) return;

      if (nextQueue && nextQueue.length > 0) {
        setQueue(nextQueue);
      }

      if (currentTrack?.id === track.id) {
        if (isPlaying) {
          audio.pause();
        } else {
          setAudioError(null);
          audio.play().catch(() => setIsPlaying(false));
        }
        return;
      }

      const directUrl = toDirectDriveAudioUrl(track.audioUrl);
      const savedPos = progressMap[track.id] || 0;
      lastSavedSecRef.current = savedPos;

      sourcesRef.current = buildFallbackSources(directUrl);
      sourceIdxRef.current = 0;

      setCurrentTrack({ ...track, audioUrl: directUrl });
      setCurrentTime(savedPos);
      setDuration(0);
      setAudioError(null);

      loadSourceAtIndex(audio, 0, savedPos);
    },
    [currentTrack?.id, isPlaying, loadSourceAtIndex, progressMap]
  );

  const retryPlayback = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    sourcesRef.current = buildFallbackSources(currentTrack.audioUrl);
    loadSourceAtIndex(audio, 0, currentTime || progressMap[currentTrack.id] || 0);
  }, [currentTime, currentTrack, loadSourceAtIndex, progressMap]);

  const playNextTrack = useCallback(() => {
    if (!currentTrack || queue.length === 0) return;
    const idx = queue.findIndex((item) => item.id === currentTrack.id);
    if (idx >= 0 && idx + 1 < queue.length) {
      playEpisode(queue[idx + 1], queue);
    }
  }, [currentTrack, playEpisode, queue]);

  const playPreviousTrack = useCallback(() => {
    if (!currentTrack || queue.length === 0) return;
    const audio = audioRef.current;
    if (audio && audio.currentTime > 5) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const idx = queue.findIndex((item) => item.id === currentTrack.id);
    if (idx > 0) {
      playEpisode(queue[idx - 1], queue);
    }
  }, [currentTrack, playEpisode, queue]);

  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    if (isPlaying) {
      audio.pause();
    } else {
      setAudioError(null);
      audio.play().catch(() => setIsPlaying(false));
    }
  }, [currentTrack, isPlaying]);

  const seekTo = useCallback(
    (sec: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const clamped = Math.max(0, Math.min(sec, duration || sec));
      try {
        audio.currentTime = clamped;
      } catch {
        // Ignore invalid seek state
      }
      setCurrentTime(clamped);
      if (currentTrack) {
        lastSavedSecRef.current = clamped;
        persistProgress(currentTrack.id, clamped);
      }
    },
    [currentTrack, duration, persistProgress]
  );

  const skipBy = useCallback(
    (delta: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const maxDur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
      const next = Math.min(Math.max(0, (audio.currentTime || 0) + delta), maxDur || 0);
      seekTo(next);
    },
    [duration, seekTo]
  );

  const cycleSpeed = useCallback(() => {
    const next = speed === 1 ? 1.25 : speed === 1.25 ? 1.5 : 1;
    setSpeed(next);
    writeJson(STORAGE_KEYS.SPEED, next);
    if (audioRef.current) {
      audioRef.current.playbackRate = next;
    }
  }, [speed]);

  const closePlayer = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      if (currentTrack && audio.currentTime > 0) {
        persistProgress(currentTrack.id, audio.currentTime);
      }
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    setIsPlaying(false);
    setIsBuffering(false);
    setAudioError(null);
    setIsExpanded(false);
    setCurrentTrack(null);
    setSleepTimerState('off');
    setSleepRemainingSec(null);
    try {
      window.AndroidNative?.notifyAudioPlaybackState?.(false, '', '');
    } catch {
      // Ignore outside Android WebView
    }
  }, [currentTrack, persistProgress]);

  // Audio Element Event Listeners
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onTimeUpdate = () => {
      const time = audio.currentTime || 0;
      const dur = audio.duration || 0;
      setCurrentTime(time);

      if (currentTrack && time > 0) {
        if (Math.abs(time - lastSavedSecRef.current) >= 1.5) {
          lastSavedSecRef.current = time;
          persistProgress(currentTrack.id, time);
        }
        if (dur > 0 && time / dur >= 0.9) {
          markCompletedAuto(currentTrack.id);
        }
      }
    };

    const onLoadedMetadata = () => {
      setDuration(audio.duration || 0);
      setIsBuffering(false);
      audio.playbackRate = speed;
    };

    const onCanPlay = () => {
      setIsBuffering(false);
      setAudioError(null);
    };

    const onWaiting = () => setIsBuffering(true);
    const onPlay = () => {
      setIsPlaying(true);
      setIsBuffering(false);
      setAudioError(null);
    };
    const onPause = () => {
      setIsPlaying(false);
      if (currentTrack && audio.currentTime > 0) {
        persistProgress(currentTrack.id, audio.currentTime);
      }
    };

    const onError = () => {
      if (!currentTrack) return;
      const nextIdx = sourceIdxRef.current + 1;
      if (nextIdx < sourcesRef.current.length) {
        loadSourceAtIndex(audio, nextIdx, currentTime || progressMap[currentTrack.id] || 0);
      } else {
        setIsPlaying(false);
        setIsBuffering(false);
        setAudioError('ऑडियो लोड नहीं हो सका। इंटरनेट जांचें या पुनः प्रयास करें।');
      }
    };

    const onEnded = () => {
      setIsPlaying(false);
      if (currentTrack) {
        markCompletedAuto(currentTrack.id);
        persistProgress(currentTrack.id, 0);
      }

      if (sleepTimer === 'end_of_episode') {
        setSleepTimerState('off');
        setSleepRemainingSec(null);
        return;
      }

      if (autoPlayNext && currentTrack && queue.length > 0) {
        const idx = queue.findIndex((item) => item.id === currentTrack.id);
        if (idx >= 0 && idx + 1 < queue.length) {
          playEpisode(queue[idx + 1], queue);
        }
      }
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('error', onError);
    audio.addEventListener('ended', onEnded);

    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('error', onError);
      audio.removeEventListener('ended', onEnded);
    };
  }, [
    autoPlayNext,
    currentTime,
    currentTrack,
    loadSourceAtIndex,
    markCompletedAuto,
    persistProgress,
    playEpisode,
    progressMap,
    queue,
    sleepTimer,
    speed,
  ]);

  // Background / Lock Screen MediaSession Controls + Android Foreground Service Bridge
  useEffect(() => {
    if (!currentTrack) return;

    try {
      window.AndroidNative?.notifyAudioPlaybackState?.(
        isPlaying,
        `Ep ${currentTrack.episodeNumber}: ${currentTrack.title}`,
        `${currentTrack.subjectName} • ${currentTrack.chapterTitle}`
      );
    } catch {
      // Ignore outside Android WebView
    }

    if (!('mediaSession' in navigator)) return;

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `Ep ${currentTrack.episodeNumber}: ${currentTrack.title}`,
        artist: currentTrack.subjectName,
        album: currentTrack.chapterTitle,
        artwork: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';

      navigator.mediaSession.setActionHandler('play', () => {
        audioRef.current?.play().catch(() => {});
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        audioRef.current?.pause();
      });
      navigator.mediaSession.setActionHandler('seekbackward', (details) => {
        skipBy(-(details.seekOffset || 10));
      });
      navigator.mediaSession.setActionHandler('seekforward', (details) => {
        skipBy(details.seekOffset || 10);
      });
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') {
          seekTo(details.seekTime);
        }
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        playNextTrack();
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        playPreviousTrack();
      });
    } catch {
      // Ignore unsupported MediaSession methods
    }
  }, [currentTrack, isPlaying, playNextTrack, playPreviousTrack, seekTo, skipBy]);

  // Sync MediaSession lock screen progress bar position state
  useEffect(() => {
    if (!('mediaSession' in navigator) || !currentTrack || !duration || !Number.isFinite(duration)) {
      return;
    }
    try {
      if (typeof navigator.mediaSession.setPositionState === 'function') {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate: speed,
          position: Math.min(currentTime, duration),
        });
      }
    } catch {
      // Ignore position state errors
    }
  }, [currentTime, currentTrack, duration, speed]);

  const currentIdxInQueue = currentTrack
    ? queue.findIndex((item) => item.id === currentTrack.id)
    : -1;
  const hasPrev = currentIdxInQueue > 0;
  const hasNext = currentIdxInQueue >= 0 && currentIdxInQueue + 1 < queue.length;

  return (
    <AudioPlayerContext.Provider
      value={{
        subjects,
        isLiveSynced,
        currentTrack,
        queue,
        isPlaying,
        isBuffering,
        audioError,
        isExpanded,
        currentTime,
        duration,
        speed,
        autoPlayNext,
        sleepTimer,
        sleepRemainingSec,
        progressMap,
        completedIds,
        bookmarkedIds,
        playEpisode,
        togglePlayPause,
        playNextTrack,
        playPreviousTrack,
        seekTo,
        skipBy,
        cycleSpeed,
        setAutoPlayNext,
        setSleepTimer,
        toggleBookmark,
        toggleCompleted,
        openFullPlayer: () => setIsExpanded(true),
        minimizePlayer: () => setIsExpanded(false),
        closePlayer,
        retryPlayback,
        registerTabBackHandler,
        saveSubjectToFirestore,
        deleteSubjectFromFirestore,
      }}
    >
      {children}
      <audio ref={audioRef} preload="metadata" playsInline />

      {/* Sticky Bottom Mini Player — iOS Liquid Glass Frosted Style above Bottom Nav */}
      {currentTrack && !isExpanded && (
        <div
          className="fixed left-2 right-2 z-[950] mx-auto max-w-[704px] rounded-[22px] border border-white/15 bg-black/85 px-3 py-2.5 text-white shadow-[0_12px_40px_rgba(0,0,0,0.75)] backdrop-blur-2xl"
          style={{ bottom: 'calc(66px + env(safe-area-inset-bottom, 0px))' }}
          role="region"
          aria-label="ऑडियो मिनी प्लेयर"
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-white/[0.08] text-blue-400">
                {isBuffering ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Headphones className="h-4 w-4" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11px] font-medium text-blue-400">
                  {currentTrack.subjectName} · {currentTrack.chapterTitle}
                </p>
                <p className="truncate text-[13px] font-semibold text-white">
                  Ep {currentTrack.episodeNumber}: {currentTrack.title}
                </p>
              </div>
            </button>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={cycleSpeed}
                className="flex h-9 min-w-[36px] items-center justify-center rounded-xl border border-white/10 bg-white/[0.08] px-1.5 text-[11px] font-semibold tabular-nums text-zinc-100 active:scale-95"
                title="Playback Speed"
              >
                {speed}x
              </button>
              <button
                type="button"
                onClick={() => skipBy(-10)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.08] text-[11px] font-semibold text-zinc-100 active:scale-95"
                aria-label="10 सेकंड पीछे"
                title="-10s"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={togglePlayPause}
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-500 text-white shadow-md shadow-blue-500/30 active:scale-95"
                aria-label={isPlaying ? 'पॉज़ करें' : 'चलाएं'}
              >
                {isBuffering ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="h-4 w-4" />
                ) : (
                  <Play className="h-4 w-4 translate-x-[1px]" />
                )}
              </button>
              <button
                type="button"
                onClick={() => skipBy(10)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.08] text-[11px] font-semibold text-zinc-100 active:scale-95"
                aria-label="10 सेकंड आगे"
                title="+10s"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={closePlayer}
                className="flex h-9 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-zinc-400 hover:text-white active:scale-95"
                aria-label="प्लेयर बंद करें"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-2 flex items-center gap-2 text-[10px] font-medium tabular-nums text-zinc-400">
            <span className="w-9 text-right">{formatTime(currentTime)}</span>
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={1}
              value={Math.min(currentTime, duration || 100)}
              onChange={(e) => seekTo(Number(e.target.value))}
              aria-label="ऑडियो प्रगति"
              className="h-1.5 flex-1 cursor-pointer accent-blue-500"
            />
            <span className="w-9">{formatTime(duration)}</span>
          </div>
        </div>
      )}

      {/* Full Screen Audio Player — True OLED Black (#000000) + iOS Liquid Glass */}
      {currentTrack && isExpanded && (
        <div
          className="fixed inset-0 z-[1300] flex flex-col justify-between bg-black text-white"
          style={{
            paddingTop: 'max(16px, env(safe-area-inset-top, 16px))',
            paddingBottom: 'max(20px, env(safe-area-inset-bottom, 20px))',
          }}
          role="dialog"
          aria-modal="true"
          aria-label="ऑडियो प्लेयर"
        >
          {/* Ambient frosted sheen */}
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-72 opacity-40"
            style={{
              background:
                'radial-gradient(ellipse at 50% 0%, rgba(59,130,246,0.28) 0%, rgba(0,0,0,0) 70%)',
            }}
          />

          <div className="relative mx-auto flex h-full w-full max-w-lg flex-col justify-between px-5">
            {/* Top Bar */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-2xl border border-white/15 bg-white/[0.08] px-3.5 text-xs font-semibold text-white backdrop-blur-xl active:scale-95"
              >
                <ChevronDown className="h-4 w-4" />
                <span>Mini Player</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleCompleted(currentTrack.id)}
                  className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-2xl border px-3 text-xs font-semibold backdrop-blur-xl active:scale-95 ${
                    completedIds.includes(currentTrack.id)
                      ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-300'
                      : 'border-white/15 bg-white/[0.08] text-zinc-300'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{completedIds.includes(currentTrack.id) ? 'पूर्ण' : 'पूर्ण करें'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => toggleBookmark(currentTrack.id)}
                  className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-2xl border px-3 text-xs font-semibold backdrop-blur-xl active:scale-95 ${
                    bookmarkedIds.includes(currentTrack.id)
                      ? 'border-amber-400/40 bg-amber-500/20 text-amber-300'
                      : 'border-white/15 bg-white/[0.08] text-zinc-300'
                  }`}
                >
                  <Bookmark
                    className={`h-3.5 w-3.5 ${
                      bookmarkedIds.includes(currentTrack.id) ? 'fill-amber-300' : ''
                    }`}
                  />
                  <span>{bookmarkedIds.includes(currentTrack.id) ? 'Saved' : 'Save'}</span>
                </button>
              </div>
            </div>

            {/* Centerpiece Artwork & Track Info */}
            <div className="my-auto flex flex-col items-center px-2 py-4 text-center">
              <div className="mb-6 flex h-44 w-44 items-center justify-center rounded-[36px] border border-white/15 bg-white/[0.06] shadow-[0_24px_60px_rgba(37,99,235,0.22)] backdrop-blur-2xl">
                <div className="flex h-32 w-32 flex-col items-center justify-center rounded-[28px] border border-white/10 bg-gradient-to-br from-blue-500/25 via-white/[0.06] to-transparent">
                  {isBuffering ? (
                    <Loader2 className="h-12 w-12 animate-spin text-blue-400" />
                  ) : (
                    <Headphones className="h-12 w-12 text-blue-400" />
                  )}
                  <span className="mt-2 text-xs font-semibold tabular-nums text-zinc-300">
                    EP {currentTrack.episodeNumber}
                  </span>
                </div>
              </div>

              <p className="text-xs font-medium text-blue-400">
                {currentTrack.subjectName} · {currentTrack.chapterTitle}
              </p>
              <h2 className="mt-2 max-w-md text-balance text-2xl font-bold leading-snug text-white">
                {currentTrack.title}
              </h2>
              <p className="mt-1.5 text-xs text-zinc-400">
                Episode {currentTrack.episodeNumber}
                {completedIds.includes(currentTrack.id) ? ' · पूर्ण' : ''}
              </p>

              {audioError && (
                <div className="mt-4 flex items-center gap-2 rounded-2xl border border-red-400/30 bg-red-500/15 px-3.5 py-2 text-xs text-red-200">
                  <span>{audioError}</span>
                  <button
                    type="button"
                    onClick={retryPlayback}
                    className="rounded-lg bg-red-500/30 px-2.5 py-1 font-semibold text-white"
                  >
                    पुनः प्रयास
                  </button>
                </div>
              )}
            </div>

            {/* Bottom Controls Dock */}
            <div className="space-y-5">
              {/* Seek Bar */}
              <div>
                <input
                  type="range"
                  min={0}
                  max={duration || 100}
                  step={1}
                  value={Math.min(currentTime, duration || 100)}
                  onChange={(e) => seekTo(Number(e.target.value))}
                  aria-label="ऑडियो सीक बार"
                  className="h-2 w-full cursor-pointer accent-blue-500"
                />
                <div className="mt-1.5 flex justify-between text-xs font-medium tabular-nums text-zinc-400">
                  <span>{formatTime(currentTime)}</span>
                  <span>{formatTime(duration)}</span>
                </div>
              </div>

              {/* Primary Transport Controls */}
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={cycleSpeed}
                  className="flex h-11 min-w-[48px] items-center justify-center rounded-2xl border border-white/15 bg-white/[0.08] px-2.5 text-xs font-bold tabular-nums text-white backdrop-blur-xl active:scale-95"
                >
                  {speed}x
                </button>

                <button
                  type="button"
                  onClick={playPreviousTrack}
                  disabled={!hasPrev && currentTime <= 5}
                  className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.06] text-white disabled:opacity-35 active:scale-95"
                  aria-label="पिछला एपिसोड"
                >
                  <SkipBack className="h-5 w-5" />
                </button>

                <button
                  type="button"
                  onClick={() => skipBy(-10)}
                  className="flex h-12 w-12 flex-col items-center justify-center rounded-2xl border border-white/15 bg-white/[0.08] text-white active:scale-95"
                  aria-label="10 सेकंड पीछे"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span className="text-[10px] font-semibold leading-none mt-0.5">-10s</span>
                </button>

                <button
                  type="button"
                  onClick={togglePlayPause}
                  className="flex h-16 w-16 items-center justify-center rounded-full bg-blue-500 text-white shadow-[0_0_32px_rgba(59,130,246,0.45)] active:scale-95"
                  aria-label={isPlaying ? 'पॉज़ करें' : 'चलाएं'}
                >
                  {isBuffering ? (
                    <Loader2 className="h-7 w-7 animate-spin" />
                  ) : isPlaying ? (
                    <Pause className="h-7 w-7" />
                  ) : (
                    <Play className="h-7 w-7 translate-x-[2px]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => skipBy(10)}
                  className="flex h-12 w-12 flex-col items-center justify-center rounded-2xl border border-white/15 bg-white/[0.08] text-white active:scale-95"
                  aria-label="10 सेकंड आगे"
                >
                  <RotateCw className="h-4 w-4" />
                  <span className="text-[10px] font-semibold leading-none mt-0.5">+10s</span>
                </button>

                <button
                  type="button"
                  onClick={playNextTrack}
                  disabled={!hasNext}
                  className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.06] text-white disabled:opacity-35 active:scale-95"
                  aria-label="अगला एपिसोड"
                >
                  <SkipForward className="h-5 w-5" />
                </button>
              </div>

              {/* Auto-Play Next & Sleep Timer Glass Bar */}
              <div className="rounded-3xl border border-white/12 bg-white/[0.06] p-3 backdrop-blur-2xl">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setAutoPlayNext(!autoPlayNext)}
                    className={`inline-flex min-h-[40px] items-center gap-2 rounded-2xl border px-3 text-xs font-semibold transition ${
                      autoPlayNext
                        ? 'border-blue-400/45 bg-blue-500/20 text-blue-300'
                        : 'border-white/10 bg-white/[0.05] text-zinc-400'
                    }`}
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>Auto-Play Next: {autoPlayNext ? 'ON' : 'OFF'}</span>
                  </button>

                  <label className="inline-flex min-h-[40px] items-center gap-1.5 rounded-2xl border border-white/15 bg-zinc-950/90 px-3 text-xs text-zinc-200">
                    <Clock className="h-3.5 w-3.5 text-zinc-400" />
                    <select
                      value={sleepTimer}
                      onChange={(e) => setSleepTimer(e.target.value as SleepTimerMode)}
                      aria-label="स्लीप टाइमर"
                      className="bg-transparent text-xs font-semibold text-zinc-100 focus:outline-none"
                    >
                      <option value="off" className="bg-zinc-900">
                        Sleep Timer: Off
                      </option>
                      <option value="15" className="bg-zinc-900">
                        15 min
                      </option>
                      <option value="30" className="bg-zinc-900">
                        30 min
                      </option>
                      <option value="45" className="bg-zinc-900">
                        45 min
                      </option>
                      <option value="end_of_episode" className="bg-zinc-900">
                        End of Episode
                      </option>
                    </select>
                  </label>
                </div>

                {sleepRemainingSec !== null && (
                  <p className="mt-2 text-center text-[11px] font-medium tabular-nums text-amber-300">
                    Sleep Timer शेष: {formatTime(sleepRemainingSec)}
                  </p>
                )}
                {sleepTimer === 'end_of_episode' && (
                  <p className="mt-2 text-center text-[11px] font-medium text-amber-300">
                    यह एपिसोड पूरा होते ही प्लेयर रुक जाएगा
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </AudioPlayerContext.Provider>
  );
};

export const useAudioPlayer = (): AudioContextValue => {
  const ctx = useContext(AudioPlayerContext);
  if (!ctx) {
    throw new Error('Wrap app with AudioPlayerProvider');
  }
  return ctx;
};

// ==========================================
// 6. ADMIN AUDIO HELPER MODAL (Drive Converter + Live Firestore Publish)
// ==========================================
interface AdminAudioModalProps {
  open: boolean;
  onClose: () => void;
}

const AdminAudioManagerModal: React.FC<AdminAudioModalProps> = ({ open, onClose }) => {
  const { subjects, saveSubjectToFirestore, deleteSubjectFromFirestore } = useAudioPlayer();

  const [rawDriveInput, setRawDriveInput] = useState('');
  const [copiedConverted, setCopiedConverted] = useState(false);

  const [targetSubjectId, setTargetSubjectId] = useState<string>(subjects[0]?.id || '__new__');
  const [newSubjectName, setNewSubjectName] = useState('');
  const [targetChapterId, setTargetChapterId] = useState<string>(
    subjects[0]?.chapters[0]?.id || '__new__'
  );
  const [newChapterTitle, setNewChapterTitle] = useState('');
  const [newChapterNum, setNewChapterNum] = useState<number>(1);
  const [episodeTitle, setEpisodeTitle] = useState('');
  const [episodeNum, setEpisodeNum] = useState<number>(4);
  const [episodeRawUrl, setEpisodeRawUrl] = useState('');

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const convertedQuickUrl = useMemo(() => toDirectDriveAudioUrl(rawDriveInput), [rawDriveInput]);
  const convertedEpisodeUrl = useMemo(() => toDirectDriveAudioUrl(episodeRawUrl), [episodeRawUrl]);

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === targetSubjectId) || null,
    [subjects, targetSubjectId]
  );

  useEffect(() => {
    if (!open) return;
    if (subjects.length > 0 && targetSubjectId !== '__new__' && !selectedSubject) {
      setTargetSubjectId(subjects[0].id);
    }
  }, [open, subjects, targetSubjectId, selectedSubject]);

  useEffect(() => {
    if (!selectedSubject) {
      setTargetChapterId('__new__');
      setNewChapterNum(1);
      setEpisodeNum(1);
      return;
    }
    const existingChap = selectedSubject.chapters.find((c) => c.id === targetChapterId);
    if (!existingChap && targetChapterId !== '__new__') {
      const first = selectedSubject.chapters[0];
      setTargetChapterId(first ? first.id : '__new__');
      setEpisodeNum(first ? first.episodes.length + 1 : 1);
    } else if (existingChap) {
      setEpisodeNum(existingChap.episodes.length + 1);
    } else {
      setNewChapterNum(selectedSubject.chapters.length + 1);
      setEpisodeNum(1);
    }
  }, [selectedSubject, targetChapterId]);

  if (!open) return null;

  const handleCopyConverted = async () => {
    if (!convertedQuickUrl) return;
    try {
      await navigator.clipboard.writeText(convertedQuickUrl);
      setCopiedConverted(true);
      setTimeout(() => setCopiedConverted(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleSeedInitial = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      for (const subj of INITIAL_AUDIO_SUBJECTS) {
        await saveSubjectToFirestore(subj);
      }
      setFeedback({
        type: 'ok',
        text: 'डिफ़ॉल्ट "राजस्थान भूगोल" सीरीज़ Firestore (audio_series) में लाइव सिंक हो गई!',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Firestore में सिंक विफल रहा।',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAddEpisodeToCloud = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const directUrl = toDirectDriveAudioUrl(episodeRawUrl);
    if (!episodeTitle.trim() || !directUrl) {
      setFeedback({ type: 'err', text: 'कृपया एपिसोड का शीर्षक और Google Drive ऑडियो लिंक भरें।' });
      return;
    }

    setBusy(true);
    try {
      let subjectToSave: AudioSubject;
      if (targetSubjectId === '__new__') {
        if (!newSubjectName.trim()) {
          throw new Error('कृपया नए विषय का नाम लिखें।');
        }
        const sId = slugifyId(newSubjectName, 'subject');
        subjectToSave = {
          id: sId,
          name: newSubjectName.trim(),
          sortOrder: subjects.length + 1,
          isPublic: true,
          chapters: [],
        };
      } else if (selectedSubject) {
        subjectToSave = {
          ...selectedSubject,
          chapters: selectedSubject.chapters.map((c) => ({
            ...c,
            episodes: [...c.episodes],
          })),
        };
      } else {
        throw new Error('विषय चुनें।');
      }

      let chapterTarget: AudioChapter;
      if (targetChapterId === '__new__' || targetSubjectId === '__new__') {
        if (!newChapterTitle.trim()) {
          throw new Error('कृपया नए अध्याय का शीर्षक लिखें।');
        }
        const cId = slugifyId(newChapterTitle, `ch-${newChapterNum}`);
        chapterTarget = {
          id: cId,
          chapterNumber: Math.max(1, Number(newChapterNum) || subjectToSave.chapters.length + 1),
          title: newChapterTitle.trim(),
          episodes: [],
        };
        subjectToSave.chapters.push(chapterTarget);
      } else {
        const found = subjectToSave.chapters.find((c) => c.id === targetChapterId);
        if (!found) throw new Error('अध्याय चुनें।');
        chapterTarget = found;
      }

      const epNum = Math.max(1, Number(episodeNum) || chapterTarget.episodes.length + 1);
      chapterTarget.episodes.push({
        id: slugifyId(`${subjectToSave.id}-${chapterTarget.id}-ep${epNum}-${Date.now().toString(36)}`, 'ep'),
        episodeNumber: epNum,
        title: episodeTitle.trim(),
        audioUrl: directUrl,
      });

      await saveSubjectToFirestore(subjectToSave);

      setEpisodeTitle('');
      setEpisodeRawUrl('');
      setNewSubjectName('');
      setNewChapterTitle('');
      setTargetSubjectId(subjectToSave.id);
      setTargetChapterId(chapterTarget.id);
      setFeedback({
        type: 'ok',
        text: `एपिसोड "${episodeTitle.trim()}" लाइव Firestore (audio_series) में जुड़ गया — सभी उपयोगकर्ताओं को तुरंत दिखाई देगा!`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Firestore अपडेट विफल रहा।',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteEpisode = async (subj: AudioSubject, chapterId: string, epId: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const updatedChapters = subj.chapters.map((c) =>
        c.id === chapterId
          ? { ...c, episodes: c.episodes.filter((ep) => ep.id !== epId) }
          : c
      );
      await saveSubjectToFirestore({ ...subj, chapters: updatedChapters });
      setFeedback({ type: 'ok', text: 'एपिसोड Firestore से हटा दिया गया।' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'एपिसोड हटाने में त्रुटि।',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSubject = async (subjectId: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await deleteSubjectFromFirestore(subjectId);
      setFeedback({ type: 'ok', text: 'विषय Firestore से हटा दिया गया।' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'विषय हटाने में त्रुटि।',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1400] flex items-end justify-center bg-black/80 p-3 backdrop-blur-md sm:items-center"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-white/15 bg-zinc-950 text-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-500/20 text-blue-400">
              <Settings2 className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold">ऑडियो एडमिन व Drive लिंक कन्वर्टर</h3>
              <p className="text-[11px] text-zinc-400">
                Firestore (audio_series) में लाइव जोड़ें — बिना APK रीबिल्ड
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.08] text-zinc-300"
            aria-label="बंद करें"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {feedback && (
            <div
              className={`rounded-2xl border px-3.5 py-2.5 text-xs font-medium ${
                feedback.type === 'ok'
                  ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                  : 'border-red-400/35 bg-red-500/15 text-red-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Quick Google Drive Link Auto-Converter */}
          <div className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.04] p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-300">
              <Link2 className="h-3.5 w-3.5" />
              <span>Google Drive लिंक ऑटो-कन्वर्टर</span>
            </div>
            <input
              type="text"
              value={rawDriveInput}
              onChange={(e) => setRawDriveInput(e.target.value)}
              placeholder="पेस्ट करें: https://drive.google.com/file/d/<ID>/view या ?id=<ID>"
              className="w-full rounded-xl border border-white/15 bg-black/70 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-blue-400 focus:outline-none"
            />
            {convertedQuickUrl && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-3 py-2">
                <code className="min-w-0 flex-1 truncate text-[11px] text-emerald-200">
                  {convertedQuickUrl}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyConverted()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-500/25 px-2.5 py-1 text-[11px] font-semibold text-emerald-100"
                >
                  {copiedConverted ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedConverted ? 'कॉपी हुआ' : 'कॉपी'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Add New Subject / Chapter / Episode Form */}
          <form onSubmit={(e) => void handleAddEpisodeToCloud(e)} className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-zinc-200">नया ऑडियो एपिसोड लाइव जोड़ें</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSeedInitial()}
                className="text-[11px] font-semibold text-blue-400 hover:underline disabled:opacity-50"
              >
                डिफ़ॉल्ट डेटा सिंक करें
              </button>
            </div>

            <div className="space-y-2">
              <select
                value={targetSubjectId}
                onChange={(e) => setTargetSubjectId(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-zinc-900 px-3 py-2.5 text-xs text-white focus:border-blue-400 focus:outline-none"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    विषय: {s.name}
                  </option>
                ))}
                <option value="__new__">+ नया विषय जोड़ें...</option>
              </select>

              {targetSubjectId === '__new__' && (
                <input
                  type="text"
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                  placeholder="नए विषय का नाम (जैसे: राजस्थान इतिहास)"
                  className="w-full rounded-xl border border-white/15 bg-black/70 px-3 py-2.5 text-xs text-white placeholder-zinc-500 focus:border-blue-400 focus:outline-none"
                />
              )}
            </div>

            <div className="space-y-2">
              {targetSubjectId !== '__new__' && selectedSubject && (
                <select
                  value={targetChapterId}
                  onChange={(e) => setTargetChapterId(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-zinc-900 px-3 py-2.5 text-xs text-white focus:border-blue-400 focus:outline-none"
                >
                  {selectedSubject.chapters.map((c) => (
                    <option key={c.id} value={c.id}>
                      अध्याय {c.chapterNumber}: {c.title}
                    </option>
                  ))}
                  <option value="__new__">+ नया अध्याय जोड़ें...</option>
                </select>
              )}

              {(targetSubjectId === '__new__' || targetChapterId === '__new__') && (
                <div className="grid grid-cols-4 gap-2">
                  <input
                    type="number"
                    min={1}
                    value={newChapterNum}
                    onChange={(e) => setNewChapterNum(Number(e.target.value))}
                    placeholder="अध्याय #"
                    className="col-span-1 rounded-xl border border-white/15 bg-black/70 px-3 py-2.5 text-xs text-white focus:border-blue-400 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newChapterTitle}
                    onChange={(e) => setNewChapterTitle(e.target.value)}
                    placeholder="नए अध्याय का शीर्षक"
                    className="col-span-3 rounded-xl border border-white/15 bg-black/70 px-3 py-2.5 text-xs text-white placeholder-zinc-500 focus:border-blue-400 focus:outline-none"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-4 gap-2">
              <input
                type="number"
                min={1}
                value={episodeNum}
                onChange={(e) => setEpisodeNum(Number(e.target.value))}
                placeholder="Ep #"
                className="col-span-1 rounded-xl border border-white/15 bg-black/70 px-3 py-2.5 text-xs text-white focus:border-blue-400 focus:outline-none"
              />
              <input
                type="text"
                value={episodeTitle}
                onChange={(e) => setEpisodeTitle(e.target.value)}
                placeholder="एपिसोड का शीर्षक"
                className="col-span-3 rounded-xl border border-white/15 bg-black/70 px-3 py-2.5 text-xs text-white placeholder-zinc-500 focus:border-blue-400 focus:outline-none"
              />
            </div>

            <input
              type="text"
              value={episodeRawUrl}
              onChange={(e) => setEpisodeRawUrl(e.target.value)}
              placeholder="Google Drive लिंक पेस्ट करें (स्वतः डायरेक्ट ऑडियो लिंक बनेगा)"
              className="w-full rounded-xl border border-white/15 bg-black/70 px-3 py-2.5 text-xs text-white placeholder-zinc-500 focus:border-blue-400 focus:outline-none"
            />
            {episodeRawUrl.trim() && (
              <p className="truncate text-[11px] text-emerald-300">
                डायरेक्ट URL: {convertedEpisodeUrl}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-2xl bg-blue-500 px-4 py-2.5 text-xs font-bold text-white shadow-lg shadow-blue-500/25 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              <span>Firestore में लाइव पब्लिश करें</span>
            </button>
          </form>

          {/* Existing Subjects/Episodes Quick Manager */}
          {selectedSubject && (
            <div className="space-y-2 border-t border-white/10 pt-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-300">
                  मौजूदा एपिसोड ({selectedSubject.name})
                </span>
                {subjects.length > 1 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteSubject(selectedSubject.id)}
                    className="inline-flex items-center gap-1 text-[11px] text-red-400 hover:underline"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>विषय हटाएं</span>
                  </button>
                )}
              </div>
              <div className="space-y-1.5">
                {selectedSubject.chapters.map((ch) =>
                  ch.episodes.map((ep) => (
                    <div
                      key={ep.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="text-blue-400">
                          अध्याय {ch.chapterNumber} · Ep {ep.episodeNumber}
                        </span>
                        <p className="truncate text-zinc-200">{ep.title}</p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeleteEpisode(selectedSubject, ch.id, ep.id)}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-500/15 text-red-300"
                        aria-label="एपिसोड हटाएं"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ==========================================
// 7. 4th BOTTOM TAB SCREEN: "ऑडियो"
// ==========================================
export const AudioTabScreen: React.FC = () => {
  const {
    subjects,
    currentTrack,
    isPlaying,
    isBuffering,
    progressMap,
    completedIds,
    bookmarkedIds,
    playEpisode,
    toggleBookmark,
    toggleCompleted,
    openFullPlayer,
    registerTabBackHandler,
  } = useAudioPlayer();

  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showOnlyBookmarks, setShowOnlyBookmarks] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);

  const isAdmin = Boolean(
    isUserBootstrapAdmin(auth.currentUser) ||
      (typeof window !== 'undefined' && localStorage.getItem('mt_admin_mode') === 'true')
  );

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === selectedSubjectId) || null,
    [subjects, selectedSubjectId]
  );
  const selectedChapter = useMemo(
    () => selectedSubject?.chapters.find((c) => c.id === selectedChapterId) || null,
    [selectedSubject, selectedChapterId]
  );

  // Register hardware Back handler for Audio Tab drill-down & Admin Modal
  useEffect(() => {
    registerTabBackHandler(() => {
      if (adminOpen) {
        setAdminOpen(false);
        return true;
      }
      const audioSection = document.getElementById('tab-audio');
      const isAudioTabActive = Boolean(audioSection && audioSection.classList.contains('active'));
      if (!isAudioTabActive) return false;

      if (showOnlyBookmarks) {
        setShowOnlyBookmarks(false);
        return true;
      }
      if (searchQuery.trim()) {
        setSearchQuery('');
        return true;
      }
      if (selectedChapterId) {
        setSelectedChapterId(null);
        return true;
      }
      if (selectedSubjectId) {
        setSelectedSubjectId(null);
        return true;
      }
      return false;
    });
    return () => registerTabBackHandler(null);
  }, [adminOpen, registerTabBackHandler, searchQuery, selectedChapterId, selectedSubjectId, showOnlyBookmarks]);

  const allTracks: ActiveTrack[] = useMemo(() => {
    const list: ActiveTrack[] = [];
    subjects.forEach((subj) => {
      subj.chapters.forEach((chap) => {
        chap.episodes.forEach((ep) => {
          list.push({
            ...ep,
            subjectId: subj.id,
            subjectName: subj.name,
            chapterId: chap.id,
            chapterTitle: chap.title,
          });
        });
      });
    });
    return list;
  }, [subjects]);

  const filteredTracks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allTracks.filter((item) => {
      const matchesBookmark = !showOnlyBookmarks || bookmarkedIds.includes(item.id);
      const matchesQuery =
        !q ||
        item.title.toLowerCase().includes(q) ||
        String(item.episodeNumber).includes(q) ||
        item.chapterTitle.toLowerCase().includes(q) ||
        item.subjectName.toLowerCase().includes(q);
      return matchesBookmark && matchesQuery;
    });
  }, [allTracks, searchQuery, showOnlyBookmarks, bookmarkedIds]);

  const handleBack = () => {
    if (selectedChapterId) setSelectedChapterId(null);
    else if (selectedSubjectId) setSelectedSubjectId(null);
  };

  const isFiltering = searchQuery.trim() !== '' || showOnlyBookmarks;

  return (
    <div className="min-h-[calc(100vh-120px)] bg-black px-1 pt-2 pb-40 text-white">
      {/* Top Bar */}
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {(selectedSubjectId || selectedChapterId) && !isFiltering && (
            <button
              type="button"
              onClick={handleBack}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/15 bg-white/[0.08] text-white backdrop-blur-xl active:scale-95"
              aria-label="वापस जाएं"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-white">ऑडियो</h1>
            <p className="truncate text-xs text-zinc-400">
              {showOnlyBookmarks
                ? `सहेजे गए एपिसोड (${bookmarkedIds.length})`
                : searchQuery.trim()
                  ? `खोज परिणाम (${filteredTracks.length})`
                  : !selectedSubject
                    ? 'विषय चुनें'
                    : !selectedChapter
                      ? selectedSubject.name
                      : `${selectedSubject.name} · ${selectedChapter.title}`}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setShowOnlyBookmarks((v) => !v)}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-2xl border px-3 text-xs font-semibold backdrop-blur-xl transition active:scale-95 ${
              showOnlyBookmarks
                ? 'border-amber-400/45 bg-amber-500/20 text-amber-300'
                : 'border-white/15 bg-white/[0.06] text-zinc-200'
            }`}
          >
            <Bookmark className={`h-3.5 w-3.5 ${showOnlyBookmarks ? 'fill-amber-300' : ''}`} />
            <span className="whitespace-nowrap">Saved ({bookmarkedIds.length})</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setAdminOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-2xl border border-blue-400/35 bg-blue-500/15 px-3 text-xs font-semibold text-blue-300 backdrop-blur-xl active:scale-95"
              title="ऑडियो एडमिन व Drive लिंक कन्वर्टर"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span className="whitespace-nowrap">एडमिन</span>
            </button>
          )}
        </div>
      </div>

      {/* Instant Search Bar */}
      <div className="relative mb-4">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-400" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="एपिसोड नंबर या नाम खोजें..."
          className="min-h-[46px] w-full rounded-2xl border border-white/15 bg-white/[0.06] py-2.5 pr-10 pl-10 text-sm text-white placeholder-zinc-500 backdrop-blur-xl focus:border-blue-400 focus:outline-none"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="absolute top-1/2 right-2.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-zinc-300"
            aria-label="खोज साफ़ करें"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Search / Saved Results View */}
      {isFiltering && (
        <div className="space-y-3">
          {filteredTracks.length === 0 ? (
            <div className="rounded-3xl border border-white/10 bg-white/[0.04] px-6 py-12 text-center backdrop-blur-xl">
              <Headphones className="mx-auto mb-3 h-8 w-8 text-zinc-600" />
              <p className="text-sm font-medium text-zinc-300">
                {showOnlyBookmarks ? 'अभी कोई एपिसोड Saved नहीं है' : 'कोई एपिसोड नहीं मिला'}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                {showOnlyBookmarks
                  ? 'किसी भी एपिसोड के Save बटन पर टैप करके यहाँ सहेजें।'
                  : 'दूसरा कीवर्ड या एपिसोड नंबर आज़माएं।'}
              </p>
            </div>
          ) : (
            filteredTracks.map((track) => {
              const active = currentTrack?.id === track.id;
              const isDone = completedIds.includes(track.id);
              const isSaved = bookmarkedIds.includes(track.id);
              const savedSec = progressMap[track.id] || 0;

              return (
                <div
                  key={track.id}
                  onClick={() => {
                    playEpisode(track, filteredTracks);
                    openFullPlayer();
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-3xl border p-4 backdrop-blur-2xl transition active:scale-[0.99] ${
                    active
                      ? 'border-blue-400/50 bg-white/[0.12]'
                      : 'border-white/12 bg-white/[0.06] hover:bg-white/[0.09]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-blue-400">
                        Ep {track.episodeNumber}
                      </span>
                      <span className="text-zinc-600">·</span>
                      <span className="truncate text-zinc-400">{track.chapterTitle}</span>
                      {isDone && (
                        <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                          पूर्ण
                        </span>
                      )}
                      {!isDone && savedSec > 5 && (
                        <span className="text-[11px] tabular-nums text-zinc-400">
                          · {formatTime(savedSec)} से जारी
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1 text-[15px] font-semibold leading-snug text-white">
                      {track.title}
                    </h3>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCompleted(track.id);
                      }}
                      className={`flex h-10 w-10 items-center justify-center rounded-2xl border ${
                        isDone
                          ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-300'
                          : 'border-white/10 bg-white/[0.07] text-zinc-400'
                      }`}
                      aria-label="पूर्ण चिह्नित करें"
                    >
                      <Check className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleBookmark(track.id);
                      }}
                      className={`flex h-10 w-10 items-center justify-center rounded-2xl border ${
                        isSaved
                          ? 'border-amber-400/40 bg-amber-500/20 text-amber-300'
                          : 'border-white/10 bg-white/[0.07] text-zinc-400'
                      }`}
                      aria-label="बुकमार्क करें"
                    >
                      <Bookmark className={`h-4 w-4 ${isSaved ? 'fill-amber-300' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        playEpisode(track, filteredTracks);
                        if (!active) openFullPlayer();
                      }}
                      className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-500 text-white shadow-md shadow-blue-500/30"
                      aria-label={active && isPlaying ? 'पॉज़ करें' : 'चलाएं'}
                    >
                      {active && isBuffering ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : active && isPlaying ? (
                        <Pause className="h-4 w-4" />
                      ) : (
                        <Play className="h-4 w-4 translate-x-[1px]" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Level 1: Subjects */}
      {!isFiltering && !selectedSubject && (
        <div className="space-y-3">
          {subjects.map((subj) => {
            const totalEps = subj.chapters.reduce((sum, c) => sum + c.episodes.length, 0);
            const doneEps = subj.chapters.reduce(
              (sum, c) => sum + c.episodes.filter((e) => completedIds.includes(e.id)).length,
              0
            );
            const pct = totalEps > 0 ? Math.round((doneEps / totalEps) * 100) : 0;

            return (
              <button
                key={subj.id}
                type="button"
                onClick={() => setSelectedSubjectId(subj.id)}
                className="flex w-full items-center justify-between gap-4 rounded-3xl border border-white/12 bg-white/[0.06] p-4 text-left backdrop-blur-2xl transition hover:bg-white/[0.09] active:scale-[0.99]"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3.5">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/12 bg-blue-500/15 text-blue-400">
                    <Headphones className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-base font-bold text-white">{subj.name}</h2>
                    <div className="mt-1 flex items-center gap-2 text-xs tabular-nums text-zinc-400">
                      <span>{subj.chapters.length} अध्याय</span>
                      <span aria-hidden="true">·</span>
                      <span>{totalEps} एपिसोड</span>
                      {doneEps > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-300">{doneEps} पूर्ण</span>
                        </>
                      )}
                    </div>
                    {totalEps > 0 && (
                      <div className="mt-2 h-1.5 w-full max-w-[200px] overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full rounded-full bg-blue-500 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                  </div>
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500" />
              </button>
            );
          })}
        </div>
      )}

      {/* Level 2: Chapters */}
      {!isFiltering && selectedSubject && !selectedChapter && (
        <div className="space-y-3">
          {selectedSubject.chapters.map((chap) => {
            const doneCount = chap.episodes.filter((ep) => completedIds.includes(ep.id)).length;
            return (
              <button
                key={chap.id}
                type="button"
                onClick={() => setSelectedChapterId(chap.id)}
                className="flex w-full items-center justify-between gap-3 rounded-3xl border border-white/12 bg-white/[0.06] p-4 text-left backdrop-blur-2xl transition hover:bg-white/[0.09] active:scale-[0.99]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-blue-400">
                    <span>अध्याय {chap.chapterNumber}</span>
                    {doneCount === chap.episodes.length && chap.episodes.length > 0 && (
                      <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                        पूर्ण
                      </span>
                    )}
                  </div>
                  <h2 className="mt-1 text-base font-bold text-white">{chap.title}</h2>
                  <p className="mt-1 text-xs tabular-nums text-zinc-400">
                    {chap.episodes.length} एपिसोड
                    {doneCount > 0 ? ` · ${doneCount}/${chap.episodes.length} पूर्ण` : ''}
                  </p>
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500" />
              </button>
            );
          })}
        </div>
      )}

      {/* Level 3: Episodes */}
      {!isFiltering && selectedSubject && selectedChapter && (
        <div className="space-y-3">
          {selectedChapter.episodes.map((ep) => {
            const track: ActiveTrack = {
              ...ep,
              subjectId: selectedSubject.id,
              subjectName: selectedSubject.name,
              chapterId: selectedChapter.id,
              chapterTitle: selectedChapter.title,
            };
            const chapterQueue: ActiveTrack[] = selectedChapter.episodes.map((item) => ({
              ...item,
              subjectId: selectedSubject.id,
              subjectName: selectedSubject.name,
              chapterId: selectedChapter.id,
              chapterTitle: selectedChapter.title,
            }));

            const active = currentTrack?.id === ep.id;
            const isDone = completedIds.includes(ep.id);
            const isSaved = bookmarkedIds.includes(ep.id);
            const savedSec = progressMap[ep.id] || 0;

            return (
              <div
                key={ep.id}
                onClick={() => {
                  playEpisode(track, chapterQueue);
                  openFullPlayer();
                }}
                className={`flex cursor-pointer items-center justify-between gap-3 rounded-3xl border p-4 backdrop-blur-2xl transition active:scale-[0.99] ${
                  active
                    ? 'border-blue-400/50 bg-white/[0.12]'
                    : 'border-white/12 bg-white/[0.06] hover:bg-white/[0.09]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-blue-400">
                      Episode {ep.episodeNumber}
                    </span>
                    {isDone && (
                      <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                        पूर्ण
                      </span>
                    )}
                    {!isDone && savedSec > 5 && (
                      <span className="text-[11px] tabular-nums text-zinc-400">
                        · {formatTime(savedSec)} से जारी रखें
                      </span>
                    )}
                  </div>
                  <h3 className="mt-1 text-[15px] font-semibold leading-snug text-white">
                    {ep.title}
                  </h3>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleCompleted(ep.id);
                    }}
                    className={`flex h-10 w-10 items-center justify-center rounded-2xl border transition active:scale-95 ${
                      isDone
                        ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-300'
                        : 'border-white/10 bg-white/[0.07] text-zinc-400'
                    }`}
                    aria-label={isDone ? 'पूर्ण हटाएं' : 'पूर्ण चिह्नित करें'}
                    title={isDone ? 'पूर्ण' : 'पूर्ण चिह्नित करें'}
                  >
                    <Check className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleBookmark(ep.id);
                    }}
                    className={`flex h-10 w-10 items-center justify-center rounded-2xl border transition active:scale-95 ${
                      isSaved
                        ? 'border-amber-400/40 bg-amber-500/20 text-amber-300'
                        : 'border-white/10 bg-white/[0.07] text-zinc-400'
                    }`}
                    aria-label={isSaved ? 'Saved हटाएं' : 'Save करें'}
                    title={isSaved ? 'Saved' : 'Save'}
                  >
                    <Bookmark className={`h-4 w-4 ${isSaved ? 'fill-amber-300' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      playEpisode(track, chapterQueue);
                      if (!active) openFullPlayer();
                    }}
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-500 text-white shadow-md shadow-blue-500/30 active:scale-95"
                    aria-label={active && isPlaying ? 'पॉज़ करें' : 'चलाएं'}
                  >
                    {active && isBuffering ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : active && isPlaying ? (
                      <Pause className="h-4 w-4" />
                    ) : (
                      <Play className="h-4 w-4 translate-x-[1px]" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Admin Audio Manager Modal */}
      <AdminAudioManagerModal open={adminOpen} onClose={() => setAdminOpen(false)} />
    </div>
  );
};
