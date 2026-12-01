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
  AlertCircle,
  Bookmark,
  BookOpen,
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
  RefreshCw,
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
import rajasthanAudioCover from '../assets/images/rajasthan_audio_cover_1796060167904.jpg';

// ==========================================
// 1. TYPES & DATA STRUCTURE
// ==========================================
export interface AudioEpisode {
  id: string;
  episodeNumber: number;
  title: string;
  audioUrl: string;
  durationSec?: number;
  fileSizeLabel?: string;
  format?: string;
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

export interface EpisodeMetaInfo {
  durationSec?: number;
  sizeLabel?: string;
  format?: string;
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
// 2. THEME SYNC HOOK (Light / Dark / Palettes)
// ==========================================
function readIsDarkTheme(): boolean {
  if (typeof document === 'undefined') return false;
  const attr = document.documentElement.getAttribute('data-theme');
  return attr === 'dark' || document.documentElement.classList.contains('dark');
}

function useIsDarkTheme(): boolean {
  const [isDark, setIsDark] = useState<boolean>(readIsDarkTheme);

  useEffect(() => {
    const sync = () => setIsDark(readIsDarkTheme());
    sync();

    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });
    window.addEventListener('mt-theme-changed', sync);
    window.addEventListener('storage', sync);

    return () => {
      observer.disconnect();
      window.removeEventListener('mt-theme-changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return isDark;
}

// ==========================================
// 3. AUTO GOOGLE DRIVE LINK CONVERTER & STREAM SOURCES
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

function buildStreamingSources(audioUrl: string): string[] {
  const direct = toDirectDriveAudioUrl(audioUrl);
  const driveId = extractDriveFileId(direct);
  if (!driveId) return [direct];

  const sources: string[] = [];

  // On HTTP/HTTPS web apps, use our SSRF-safe proxy FIRST so Google Drive's mislabeled
  // `Content-Type: audio/mpeg` + `attachment` headers for `.m4a` files are corrected to
  // `audio/mp4` + `inline` with full HTTP Range seeking support.
  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    sources.push(`/api/audio-proxy?id=${encodeURIComponent(driveId)}`);
  }

  sources.push(
    `https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveId)}&export=download&confirm=t`,
    direct
  );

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
// 4. INITIAL DATA (राजस्थान भूगोल -> अध्याय 1)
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
            audioUrl:
              'https://drive.google.com/uc?export=download&id=1CAIiq8aBznRHl-YKTn0NlrL3Ut29uBrw',
            durationSec: 1016,
            fileSizeLabel: '11.8 MB',
            format: 'M4A',
          },
          {
            id: 'raj-geo-ch1-ep2',
            episodeNumber: 2,
            title: 'जर्मनी जितना बड़ा पतंगाकार राजस्थान',
            audioUrl:
              'https://drive.google.com/uc?export=download&id=1L68mWs9q5b0aYFq2cuadIr8zjsueS80U',
            durationSec: 1177,
            fileSizeLabel: '13.7 MB',
            format: 'M4A',
          },
          {
            id: 'raj-geo-ch1-ep3',
            episodeNumber: 3,
            title: 'राजस्थान के नक्शे की अनोखी पहेलियां',
            audioUrl:
              'https://drive.google.com/uc?export=download&id=1NrZp6yJ6dhz9DBUXR83kbLL2bqQLwhtA',
            durationSec: 1413,
            fileSizeLabel: '16.4 MB',
            format: 'M4A',
          },
        ],
      },
    ],
  },
];

// Known baseline metadata indexed by Drive File ID for instant zero-latency display
const KNOWN_DRIVE_META: Record<string, EpisodeMetaInfo> = {
  '1CAIiq8aBznRHl-YKTn0NlrL3Ut29uBrw': { durationSec: 1016, sizeLabel: '11.8 MB', format: 'M4A' },
  '1L68mWs9q5b0aYFq2cuadIr8zjsueS80U': { durationSec: 1177, sizeLabel: '13.7 MB', format: 'M4A' },
  '1NrZp6yJ6dhz9DBUXR83kbLL2bqQLwhtA': { durationSec: 1413, sizeLabel: '16.4 MB', format: 'M4A' },
};

// ==========================================
// 5. STORAGE & FORMATTING HELPERS
// ==========================================
const STORAGE_KEYS = {
  PROGRESS: 'mt_audio_progress_v1',
  COMPLETED: 'mt_audio_completed_v1',
  BOOKMARKS: 'mt_audio_bookmarks_v1',
  AUTOPLAY: 'mt_audio_autoplay_v1',
  SPEED: 'mt_audio_speed_v1',
  META: 'mt_audio_meta_v1',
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

function formatHumanDuration(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '';
  const mins = Math.round(totalSec / 60);
  if (mins < 60) return `${mins} मिनट`;
  const h = Math.floor(mins / 60);
  const remM = mins % 60;
  return remM > 0 ? `${h} घंटा ${remM} मिनट` : `${h} घंटा`;
}

function normalizeSubjectDoc(docId: string, raw: Record<string, unknown>): AudioSubject {
  const rawChapters = Array.isArray(raw.chapters) ? raw.chapters : [];
  const chapters: AudioChapter[] = rawChapters
    .filter((ch): ch is Record<string, unknown> => Boolean(ch && typeof ch === 'object'))
    .map((ch, idx) => {
      const rawEpisodes = Array.isArray(ch.episodes) ? ch.episodes : [];
      const episodes: AudioEpisode[] = rawEpisodes
        .filter((ep): ep is Record<string, unknown> => Boolean(ep && typeof ep === 'object'))
        .map((ep, epIdx) => {
          const directUrl = toDirectDriveAudioUrl(String(ep.audioUrl || ''));
          const driveId = extractDriveFileId(directUrl);
          const known = driveId ? KNOWN_DRIVE_META[driveId] : undefined;
          return {
            id: String(ep.id || `${docId}-ch${idx + 1}-ep${epIdx + 1}`),
            episodeNumber: Number(ep.episodeNumber) || epIdx + 1,
            title: String(ep.title || `Episode ${epIdx + 1}`).trim(),
            audioUrl: directUrl,
            durationSec:
              typeof ep.durationSec === 'number' && ep.durationSec > 0
                ? ep.durationSec
                : known?.durationSec,
            fileSizeLabel:
              typeof ep.fileSizeLabel === 'string' && ep.fileSizeLabel
                ? ep.fileSizeLabel
                : known?.sizeLabel,
            format:
              typeof ep.format === 'string' && ep.format ? ep.format : known?.format || 'M4A',
          };
        })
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
// 6. ARTWORK COMPONENT (Illustrated Cover + Resilient Fallback)
// ==========================================
interface PodcastCoverArtworkProps {
  subjectName: string;
  chapterTitle?: string;
  episodeNumber?: number;
  variant: 'thumb' | 'hero';
  isPlaying?: boolean;
  isBuffering?: boolean;
}

const PodcastCoverArtwork: React.FC<PodcastCoverArtworkProps> = ({
  subjectName,
  chapterTitle,
  episodeNumber,
  variant,
  isPlaying = false,
  isBuffering = false,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  if (variant === 'thumb') {
    return (
      <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-900 via-amber-700 to-slate-900 shadow-sm">
        {!imgFailed ? (
          <img
            src={rajasthanAudioCover}
            alt={subjectName}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full scale-[1.12] object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-white">
            <Headphones className="h-6 w-6" />
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/45 via-transparent to-transparent" />
      </div>
    );
  }

  return (
    <div className="relative mx-auto aspect-square w-full max-w-[316px] overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-950 via-amber-800 to-slate-950 shadow-[0_20px_48px_rgba(15,23,42,0.18)] dark:shadow-[0_22px_54px_rgba(0,0,0,0.75)]">
      {!imgFailed ? (
        <img
          src={rajasthanAudioCover}
          alt={`${subjectName} ऑडियो कवर`}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`h-full w-full object-cover transition-transform duration-700 ${
            isPlaying ? 'scale-[1.15]' : 'scale-[1.12]'
          }`}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-blue-900 via-indigo-900 to-slate-950 p-6 text-white">
          <Headphones className="h-16 w-16 text-amber-300" />
        </div>
      )}

      {/* Measured legibility scrim */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/25 to-slate-950/15" />

      {/* Top Series Label & Episode Index */}
      <div className="absolute inset-x-4 top-3.5 flex items-center justify-between">
        <span className="text-[11px] font-semibold tracking-wide text-white/95 drop-shadow">
          मेरी तैयारी ऑडियो
        </span>
        {episodeNumber !== undefined && (
          <span className="rounded-lg bg-black/50 px-2.5 py-1 text-[11px] font-bold tabular-nums text-amber-200 backdrop-blur-md">
            EP {String(episodeNumber).padStart(2, '0')}
          </span>
        )}
      </div>

      {/* Center Loading Overlay when buffering */}
      {isBuffering && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/35 backdrop-blur-[2px]">
          <div className="flex items-center gap-2 rounded-2xl bg-slate-950/85 px-4 py-2.5 text-xs font-semibold text-white shadow-lg">
            <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
            <span>ऑडियो लोड हो रहा है...</span>
          </div>
        </div>
      )}

      {/* Bottom Subject & Chapter Overlay */}
      <div className="absolute inset-x-4 bottom-3.5 text-left">
        <p className="text-[11px] font-semibold tracking-wide text-amber-300">
          {subjectName}
        </p>
        {chapterTitle && (
          <p className="mt-0.5 line-clamp-2 text-[14px] font-bold leading-snug text-white">
            {chapterTitle}
          </p>
        )}
      </div>
    </div>
  );
};

// Animated 3-bar Equalizer for Active / Now Playing Episode
const NowPlayingEqualizer: React.FC<{ playing: boolean }> = ({ playing }) => (
  <span className="inline-flex h-3 items-end gap-[2px]" aria-hidden="true">
    <span
      className={`w-[2.5px] rounded-full bg-current ${playing ? 'mt-eq-bar h-full' : 'h-1.5'}`}
      style={playing ? { animationDelay: '0ms' } : undefined}
    />
    <span
      className={`w-[2.5px] rounded-full bg-current ${playing ? 'mt-eq-bar h-full' : 'h-2.5'}`}
      style={playing ? { animationDelay: '180ms' } : undefined}
    />
    <span
      className={`w-[2.5px] rounded-full bg-current ${playing ? 'mt-eq-bar h-full' : 'h-1'}`}
      style={playing ? { animationDelay: '340ms' } : undefined}
    />
  </span>
);

// ==========================================
// 7. GLOBAL AUDIO CONTEXT
// ==========================================
interface AudioContextValue {
  subjects: AudioSubject[];
  isLiveSynced: boolean;
  isDarkTheme: boolean;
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
  metaMap: Record<string, EpisodeMetaInfo>;
  getEpisodeMeta: (ep: AudioEpisode) => EpisodeMetaInfo;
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
  const isDarkTheme = useIsDarkTheme();

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sourcesRef = useRef<string[]>([]);
  const sourceIdxRef = useRef<number>(0);
  const loadTokenRef = useRef<number>(0);
  const pendingResumeRef = useRef<number>(0);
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
  const [metaMap, setMetaMap] = useState<Record<string, EpisodeMetaInfo>>(() =>
    readJson<Record<string, EpisodeMetaInfo>>(STORAGE_KEYS.META, {})
  );

  const [sleepTimer, setSleepTimerState] = useState<SleepTimerMode>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);

  // Refs for stable single-mount <audio> event listeners
  const currentTrackRef = useRef<ActiveTrack | null>(null);
  const queueRef = useRef<ActiveTrack[]>([]);
  const progressMapRef = useRef<Record<string, number>>(progressMap);
  const autoPlayNextRef = useRef<boolean>(autoPlayNext);
  const sleepTimerRef = useRef<SleepTimerMode>(sleepTimer);
  const speedRef = useRef<number>(speed);

  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);
  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);
  useEffect(() => {
    progressMapRef.current = progressMap;
  }, [progressMap]);
  useEffect(() => {
    autoPlayNextRef.current = autoPlayNext;
  }, [autoPlayNext]);
  useEffect(() => {
    sleepTimerRef.current = sleepTimer;
  }, [sleepTimer]);
  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  const updateEpisodeMeta = useCallback((episodeId: string, patch: EpisodeMetaInfo) => {
    setMetaMap((prev) => {
      const existing = prev[episodeId] || {};
      const nextItem: EpisodeMetaInfo = {
        durationSec: patch.durationSec ?? existing.durationSec,
        sizeLabel: patch.sizeLabel ?? existing.sizeLabel,
        format: patch.format ?? existing.format,
      };
      if (
        existing.durationSec === nextItem.durationSec &&
        existing.sizeLabel === nextItem.sizeLabel &&
        existing.format === nextItem.format
      ) {
        return prev;
      }
      const next = { ...prev, [episodeId]: nextItem };
      writeJson(STORAGE_KEYS.META, next);
      return next;
    });
  }, []);

  const getEpisodeMeta = useCallback(
    (ep: AudioEpisode): EpisodeMetaInfo => {
      const driveId = extractDriveFileId(ep.audioUrl);
      const known = driveId ? KNOWN_DRIVE_META[driveId] : undefined;
      const cached = metaMap[ep.id];
      return {
        durationSec: cached?.durationSec ?? ep.durationSec ?? known?.durationSec,
        sizeLabel: cached?.sizeLabel ?? ep.fileSizeLabel ?? known?.sizeLabel,
        format: cached?.format ?? ep.format ?? known?.format ?? 'M4A',
      };
    },
    [metaMap]
  );

  // Probe missing audio metadata (duration + size) via /api/audio-meta on web
  useEffect(() => {
    if (typeof window === 'undefined' || !/^https?:$/i.test(window.location.protocol)) {
      return;
    }
    let cancelled = false;
    const allEps: AudioEpisode[] = [];
    subjects.forEach((s) => s.chapters.forEach((c) => c.episodes.forEach((e) => allEps.push(e))));

    const missing = allEps.filter((ep) => {
      const meta = getEpisodeMeta(ep);
      return (!meta.durationSec || !meta.sizeLabel) && Boolean(extractDriveFileId(ep.audioUrl));
    });

    if (missing.length === 0) return;

    (async () => {
      for (const ep of missing.slice(0, 12)) {
        if (cancelled) return;
        const driveId = extractDriveFileId(ep.audioUrl);
        if (!driveId) continue;
        try {
          const res = await fetch(`/api/audio-meta?id=${encodeURIComponent(driveId)}`);
          if (!res.ok || cancelled) continue;
          const data = (await res.json()) as {
            durationSec?: number | null;
            sizeLabel?: string;
            format?: string;
          };
          updateEpisodeMeta(ep.id, {
            durationSec: typeof data.durationSec === 'number' ? data.durationSec : undefined,
            sizeLabel: data.sizeLabel || undefined,
            format: data.format || undefined,
          });
        } catch {
          // Non-critical background probe
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [subjects, getEpisodeMeta, updateEpisodeMeta]);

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

  useEffect(() => {
    if (!isExpanded) return;
    try {
      window.history.pushState({ fullAudioPlayer: true }, '');
    } catch {
      // Ignore WebView file:// history restrictions
    }
  }, [isExpanded]);

  const loadSourceAtIndex = useCallback((audio: HTMLAudioElement, idx: number, resumeSec: number) => {
    const src = sourcesRef.current[idx];
    if (!src) return;
    const token = ++loadTokenRef.current;
    sourceIdxRef.current = idx;
    pendingResumeRef.current = resumeSec;

    setIsBuffering(true);
    setAudioError(null);

    try {
      audio.pause();
    } catch {
      // Ignore pause before load
    }
    audio.src = src;
    audio.load();
    audio.playbackRate = speedRef.current;

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((err: unknown) => {
        if (loadTokenRef.current !== token) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'AbortError') return;
        if (name === 'NotAllowedError') {
          setIsPlaying(false);
          setIsBuffering(false);
          return;
        }
        // Let the <audio> error event advance through fallback sources cleanly
      });
    }
  }, []);

  const playEpisode = useCallback(
    (track: ActiveTrack, nextQueue?: ActiveTrack[]) => {
      const audio = audioRef.current;
      if (!audio) return;

      if (nextQueue && nextQueue.length > 0) {
        setQueue(nextQueue);
        queueRef.current = nextQueue;
      }

      if (currentTrackRef.current?.id === track.id) {
        if (audioError) {
          sourcesRef.current = buildStreamingSources(track.audioUrl);
          loadSourceAtIndex(audio, 0, progressMapRef.current[track.id] || 0);
          return;
        }
        if (!audio.paused) {
          audio.pause();
        } else {
          setAudioError(null);
          audio.play().catch(() => setIsPlaying(false));
        }
        return;
      }

      const directUrl = toDirectDriveAudioUrl(track.audioUrl);
      const savedPos = progressMapRef.current[track.id] || 0;
      const knownMeta = getEpisodeMeta(track);
      lastSavedSecRef.current = savedPos;

      sourcesRef.current = buildStreamingSources(directUrl);
      sourceIdxRef.current = 0;

      const activeObj: ActiveTrack = { ...track, audioUrl: directUrl };
      currentTrackRef.current = activeObj;
      setCurrentTrack(activeObj);
      setCurrentTime(savedPos);
      setDuration(knownMeta.durationSec || 0);
      setAudioError(null);

      loadSourceAtIndex(audio, 0, savedPos);
    },
    [audioError, getEpisodeMeta, loadSourceAtIndex]
  );

  const playEpisodeRef = useRef(playEpisode);
  useEffect(() => {
    playEpisodeRef.current = playEpisode;
  }, [playEpisode]);

  const retryPlayback = useCallback(() => {
    const audio = audioRef.current;
    const track = currentTrackRef.current;
    if (!audio || !track) return;
    sourcesRef.current = buildStreamingSources(track.audioUrl);
    loadSourceAtIndex(audio, 0, audio.currentTime || progressMapRef.current[track.id] || 0);
  }, [loadSourceAtIndex]);

  const playNextTrack = useCallback(() => {
    const track = currentTrackRef.current;
    const q = queueRef.current;
    if (!track || q.length === 0) return;
    const idx = q.findIndex((item) => item.id === track.id);
    if (idx >= 0 && idx + 1 < q.length) {
      playEpisodeRef.current(q[idx + 1], q);
    }
  }, []);

  const playPreviousTrack = useCallback(() => {
    const track = currentTrackRef.current;
    const q = queueRef.current;
    if (!track || q.length === 0) return;
    const audio = audioRef.current;
    if (audio && audio.currentTime > 5) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const idx = q.findIndex((item) => item.id === track.id);
    if (idx > 0) {
      playEpisodeRef.current(q[idx - 1], q);
    }
  }, []);

  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    const track = currentTrackRef.current;
    if (!audio || !track) return;
    if (audioError) {
      retryPlayback();
      return;
    }
    if (!audio.paused) {
      audio.pause();
    } else {
      setAudioError(null);
      setIsBuffering(audio.readyState < 3);
      audio.play().catch(() => {
        setIsPlaying(false);
        setIsBuffering(false);
      });
    }
  }, [audioError, retryPlayback]);

  const seekTo = useCallback(
    (sec: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const knownDur =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
      const clamped = Math.max(0, knownDur > 0 ? Math.min(sec, knownDur) : sec);
      try {
        if (audio.readyState >= 1) {
          audio.currentTime = clamped;
        }
      } catch {
        // Ignore seek before metadata ready
      }
      setCurrentTime(clamped);
      const track = currentTrackRef.current;
      if (track) {
        lastSavedSecRef.current = clamped;
        persistProgress(track.id, clamped);
      }
    },
    [duration, persistProgress]
  );

  const skipBy = useCallback(
    (delta: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const maxDur =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
      const baseTime = Number.isFinite(audio.currentTime) ? audio.currentTime : currentTime;
      const next = Math.min(Math.max(0, baseTime + delta), maxDur || baseTime + Math.max(0, delta));
      seekTo(next);
    },
    [currentTime, duration, seekTo]
  );

  const cycleSpeed = useCallback(() => {
    const next = speed === 1 ? 1.25 : speed === 1.25 ? 1.5 : 1;
    setSpeed(next);
    speedRef.current = next;
    writeJson(STORAGE_KEYS.SPEED, next);
    if (audioRef.current) {
      audioRef.current.playbackRate = next;
    }
  }, [speed]);

  const closePlayer = useCallback(() => {
    loadTokenRef.current += 1;
    const audio = audioRef.current;
    const track = currentTrackRef.current;
    if (audio) {
      if (track && audio.currentTime > 0) {
        persistProgress(track.id, audio.currentTime);
      }
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    currentTrackRef.current = null;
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
  }, [persistProgress]);

  // Single-mount <audio> Event Listeners (never torn down during timeupdate!)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onLoadStart = () => {
      if (currentTrackRef.current) {
        setIsBuffering(true);
      }
    };

    const onLoadedMetadata = () => {
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      const track = currentTrackRef.current;
      if (dur > 0) {
        setDuration(dur);
        if (track) {
          updateEpisodeMeta(track.id, { durationSec: Math.round(dur) });
        }
      }
      audio.playbackRate = speedRef.current;

      const resumeSec = pendingResumeRef.current;
      if (resumeSec > 3 && (dur === 0 || resumeSec < dur - 5)) {
        pendingResumeRef.current = 0;
        try {
          audio.currentTime = resumeSec;
        } catch {
          // Ignore seek failure
        }
      }
    };

    const onDurationChange = () => {
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      if (dur > 0) {
        setDuration(dur);
        const track = currentTrackRef.current;
        if (track) updateEpisodeMeta(track.id, { durationSec: Math.round(dur) });
      }
    };

    const onCanPlay = () => {
      setIsBuffering(false);
      setAudioError(null);
    };

    const onPlaying = () => {
      setIsPlaying(true);
      setIsBuffering(false);
      setAudioError(null);
    };

    const onWaiting = () => {
      if (currentTrackRef.current) setIsBuffering(true);
    };

    const onStalled = () => {
      if (currentTrackRef.current && !audio.paused) setIsBuffering(true);
    };

    const onPause = () => {
      setIsPlaying(false);
      setIsBuffering(false);
      const track = currentTrackRef.current;
      if (track && audio.currentTime > 0) {
        persistProgress(track.id, audio.currentTime);
      }
    };

    const onTimeUpdate = () => {
      const time = audio.currentTime || 0;
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      setCurrentTime(time);
      if (dur > 0) setDuration(dur);

      const track = currentTrackRef.current;
      if (track && time > 0) {
        if (Math.abs(time - lastSavedSecRef.current) >= 1.5) {
          lastSavedSecRef.current = time;
          persistProgress(track.id, time);
        }
        if (dur > 0 && time / dur >= 0.9) {
          markCompletedAuto(track.id);
        }
      }
    };

    const onError = () => {
      const track = currentTrackRef.current;
      if (!track || !audio.getAttribute('src')) return;
      const nextIdx = sourceIdxRef.current + 1;
      if (nextIdx < sourcesRef.current.length) {
        loadSourceAtIndex(
          audio,
          nextIdx,
          audio.currentTime || progressMapRef.current[track.id] || 0
        );
      } else {
        setIsPlaying(false);
        setIsBuffering(false);
        setAudioError(
          'ऑडियो स्ट्रीम लोड नहीं हो सका। कृपया इंटरनेट कनेक्शन जांचें या "पुनः प्रयास" दबाएं।'
        );
      }
    };

    const onEnded = () => {
      setIsPlaying(false);
      setIsBuffering(false);
      const track = currentTrackRef.current;
      if (track) {
        markCompletedAuto(track.id);
        persistProgress(track.id, 0);
      }

      if (sleepTimerRef.current === 'end_of_episode') {
        setSleepTimerState('off');
        setSleepRemainingSec(null);
        return;
      }

      const q = queueRef.current;
      if (autoPlayNextRef.current && track && q.length > 0) {
        const idx = q.findIndex((item) => item.id === track.id);
        if (idx >= 0 && idx + 1 < q.length) {
          playEpisodeRef.current(q[idx + 1], q);
        }
      }
    };

    audio.addEventListener('loadstart', onLoadStart);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('durationchange', onDurationChange);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('stalled', onStalled);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('error', onError);
    audio.addEventListener('ended', onEnded);

    return () => {
      audio.removeEventListener('loadstart', onLoadStart);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('durationchange', onDurationChange);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('stalled', onStalled);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('error', onError);
      audio.removeEventListener('ended', onEnded);
    };
  }, [loadSourceAtIndex, markCompletedAuto, persistProgress, updateEpisodeMeta]);

  // Background / Lock Screen MediaSession Controls + Android Foreground Service Bridge
  useEffect(() => {
    if (!currentTrack) return;

    try {
      window.AndroidNative?.notifyAudioPlaybackState?.(
        isPlaying,
        `Ep ${currentTrack.episodeNumber}: ${currentTrack.title}`,
        `${currentTrack.subjectName} · ${currentTrack.chapterTitle}`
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

  const activeMeta = currentTrack ? getEpisodeMeta(currentTrack) : null;
  const effectiveDuration = duration > 0 ? duration : activeMeta?.durationSec || 0;
  const seekPercent =
    effectiveDuration > 0 ? Math.min(100, Math.round((currentTime / effectiveDuration) * 100)) : 0;

  return (
    <AudioPlayerContext.Provider
      value={{
        subjects,
        isLiveSynced,
        isDarkTheme,
        currentTrack,
        queue,
        isPlaying,
        isBuffering,
        audioError,
        isExpanded,
        currentTime,
        duration: effectiveDuration,
        speed,
        autoPlayNext,
        sleepTimer,
        sleepRemainingSec,
        progressMap,
        completedIds,
        bookmarkedIds,
        metaMap,
        getEpisodeMeta,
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

      {/* =================================================================
          DECLUTTERED STICKY BOTTOM MINI PLAYER (Essential Controls Only)
         ================================================================= */}
      {currentTrack && !isExpanded && (
        <div
          className="fixed left-2.5 right-2.5 z-[950] mx-auto max-w-[704px] overflow-hidden rounded-2xl border border-slate-200/95 bg-white/95 text-slate-900 shadow-[0_12px_36px_rgba(15,23,42,0.14)] backdrop-blur-2xl transition-colors dark:border-white/15 dark:bg-zinc-950/95 dark:text-white dark:shadow-[0_14px_42px_rgba(0,0,0,0.82)]"
          style={{ bottom: 'calc(66px + env(safe-area-inset-bottom, 0px))' }}
          role="region"
          aria-label="ऑडियो मिनी प्लेयर"
        >
          {/* Slim Top Edge Progress Track */}
          <div className="h-[3px] w-full bg-slate-200/80 dark:bg-white/10">
            <div
              className={`h-full transition-all duration-200 ${
                isBuffering ? 'animate-pulse bg-blue-400' : 'bg-blue-600 dark:bg-blue-500'
              }`}
              style={{ width: `${seekPercent}%` }}
            />
          </div>

          <div className="flex items-center justify-between gap-3 px-3 py-2.5">
            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              className="flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-indigo-950 shadow-xs">
                <img
                  src={rajasthanAudioCover}
                  alt={currentTrack.subjectName}
                  referrerPolicy="no-referrer"
                  className="h-full w-full scale-[1.15] object-cover"
                />
                {isBuffering && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                    <Loader2 className="h-4 w-4 animate-spin text-white" />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11px] font-medium text-blue-600 dark:text-blue-400">
                  {currentTrack.subjectName} · {currentTrack.chapterTitle}
                </p>
                <p className="mt-0.5 line-clamp-2 text-[13.5px] font-semibold leading-snug text-slate-900 dark:text-white">
                  Ep {String(currentTrack.episodeNumber).padStart(2, '0')}: {currentTrack.title}
                </p>
              </div>
            </button>

            {/* Clean Essential Controls: Play/Pause, Next (or +10s), Close */}
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={togglePlayPause}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-600 text-white shadow-sm shadow-blue-600/30 active:scale-95 dark:bg-blue-500"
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

              {hasNext ? (
                <button
                  type="button"
                  onClick={playNextTrack}
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-700 active:scale-95 dark:border-white/12 dark:bg-white/[0.08] dark:text-zinc-100"
                  aria-label="अगला एपिसोड"
                  title="अगला एपिसोड"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => skipBy(10)}
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-700 active:scale-95 dark:border-white/12 dark:bg-white/[0.08] dark:text-zinc-100"
                  aria-label="10 सेकंड आगे"
                  title="+10s"
                >
                  <RotateCw className="h-4 w-4" />
                </button>
              )}

              <button
                type="button"
                onClick={closePlayer}
                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 active:scale-95 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
                aria-label="प्लेयर बंद करें"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================
          FULL-SCREEN AUDIO PLAYER (Balanced Proportions · Dual Theme)
         ================================================================= */}
      {currentTrack && isExpanded && (
        <div
          className="fixed inset-0 z-[1300] flex flex-col overflow-y-auto bg-[#F8FAFC] text-slate-900 transition-colors dark:bg-black dark:text-white"
          style={{
            paddingTop: 'max(14px, env(safe-area-inset-top, 14px))',
            paddingBottom: 'max(20px, env(safe-area-inset-bottom, 20px))',
          }}
          role="dialog"
          aria-modal="true"
          aria-label="ऑडियो प्लेयर"
        >
          {/* Subtle Ambient Radial Glow */}
          <div
            className="pointer-events-none fixed inset-x-0 top-0 h-64 opacity-55 dark:opacity-35"
            style={{
              background: isDarkTheme
                ? 'radial-gradient(ellipse at 50% 0%, rgba(37,99,235,0.28) 0%, rgba(0,0,0,0) 70%)'
                : 'radial-gradient(ellipse at 50% 0%, rgba(37,99,235,0.12) 0%, rgba(248,250,252,0) 72%)',
            }}
          />

          <div className="relative mx-auto flex min-h-full w-full max-w-md flex-col justify-between gap-4 px-5 py-1">
            {/* Top Action Bar */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-800 shadow-xs active:scale-95 dark:border-white/15 dark:bg-white/[0.08] dark:text-white dark:shadow-none"
              >
                <ChevronDown className="h-4 w-4" />
                <span>Mini Player</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleCompleted(currentTrack.id)}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition active:scale-95 ${
                    completedIds.includes(currentTrack.id)
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-400/40 dark:bg-emerald-500/20 dark:text-emerald-300'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-white/15 dark:bg-white/[0.08] dark:text-zinc-200'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{completedIds.includes(currentTrack.id) ? 'पूर्ण' : 'पूर्ण करें'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => toggleBookmark(currentTrack.id)}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition active:scale-95 ${
                    bookmarkedIds.includes(currentTrack.id)
                      ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-400/40 dark:bg-amber-500/20 dark:text-amber-300'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-white/15 dark:bg-white/[0.08] dark:text-zinc-200'
                  }`}
                >
                  <Bookmark
                    className={`h-3.5 w-3.5 ${
                      bookmarkedIds.includes(currentTrack.id)
                        ? 'fill-amber-500 text-amber-500 dark:fill-amber-300 dark:text-amber-300'
                        : ''
                    }`}
                  />
                  <span>{bookmarkedIds.includes(currentTrack.id) ? 'Saved' : 'Save'}</span>
                </button>
              </div>
            </div>

            {/* Tightly Grouped Artwork + Series/Chapter + Episode Title + Metadata */}
            <div className="flex flex-col items-center text-center">
              <PodcastCoverArtwork
                subjectName={currentTrack.subjectName}
                chapterTitle={currentTrack.chapterTitle}
                episodeNumber={currentTrack.episodeNumber}
                variant="hero"
                isPlaying={isPlaying}
                isBuffering={isBuffering}
              />

              <div className="mt-4 w-full px-1">
                <p className="truncate text-xs font-semibold text-blue-600 dark:text-blue-400">
                  {currentTrack.subjectName} · {currentTrack.chapterTitle}
                </p>
                <h2 className="mt-1.5 line-clamp-2 text-balance text-[20px] font-extrabold leading-snug tracking-tight text-slate-900 dark:text-white">
                  {currentTrack.title}
                </h2>
                <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5 text-xs font-medium text-slate-500 dark:text-zinc-400">
                  <span className="tabular-nums">Episode {currentTrack.episodeNumber}</span>
                  {effectiveDuration > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatTime(effectiveDuration)}</span>
                    </>
                  )}
                  {activeMeta?.sizeLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{activeMeta.sizeLabel}</span>
                    </>
                  )}
                  {activeMeta?.format && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{activeMeta.format}</span>
                    </>
                  )}
                  {completedIds.includes(currentTrack.id) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                        पूर्ण
                      </span>
                    </>
                  )}
                </div>

                {audioError && (
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-400/30 dark:bg-red-500/15 dark:text-red-200">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span className="flex-1 text-left">{audioError}</span>
                    <button
                      type="button"
                      onClick={retryPlayback}
                      className="inline-flex items-center gap-1 rounded-full bg-red-600 px-3 py-1.5 text-[11px] font-bold text-white active:scale-95"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>पुनः प्रयास</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Controls Group */}
            <div className="space-y-4">
              {/* Seek Slider + Timestamps */}
              <div>
                <div className="relative flex items-center">
                  <div className="pointer-events-none absolute inset-x-0 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-white/15">
                    <div
                      className={`h-full rounded-full transition-all duration-150 ${
                        isBuffering
                          ? 'animate-pulse bg-blue-400'
                          : 'bg-blue-600 dark:bg-blue-500'
                      }`}
                      style={{ width: `${seekPercent}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={effectiveDuration || 100}
                    step={1}
                    value={Math.min(currentTime, effectiveDuration || 100)}
                    onChange={(e) => seekTo(Number(e.target.value))}
                    aria-label="ऑडियो सीक बार"
                    className="relative z-10 h-5 w-full cursor-pointer appearance-none bg-transparent accent-blue-600 dark:accent-blue-500"
                  />
                </div>
                <div className="mt-1 flex items-center justify-between text-xs font-semibold tabular-nums text-slate-500 dark:text-zinc-400">
                  <span>{formatTime(currentTime)}</span>
                  <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
                    {isBuffering ? 'बफ़रिंग...' : `${seekPercent}%`}
                  </span>
                  <span>{formatTime(effectiveDuration)}</span>
                </div>
              </div>

              {/* Balanced Equal-Height Secondary Controls Flanking Prominent Play/Pause */}
              <div className="flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  onClick={cycleSpeed}
                  className="flex h-11 min-w-[46px] items-center justify-center rounded-full border border-slate-200 bg-white px-2.5 text-xs font-extrabold tabular-nums text-slate-800 shadow-xs active:scale-95 dark:border-white/15 dark:bg-white/[0.08] dark:text-white dark:shadow-none"
                  aria-label="प्लेबैक स्पीड बदलें"
                >
                  {speed}x
                </button>

                <button
                  type="button"
                  onClick={playPreviousTrack}
                  disabled={!hasPrev && currentTime <= 5}
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-800 shadow-xs disabled:opacity-35 active:scale-95 dark:border-white/12 dark:bg-white/[0.07] dark:text-white dark:shadow-none"
                  aria-label="पिछला एपिसोड"
                >
                  <SkipBack className="h-[18px] w-[18px]" />
                </button>

                <button
                  type="button"
                  onClick={() => skipBy(-10)}
                  className="flex h-11 w-11 flex-col items-center justify-center rounded-full border border-slate-200 bg-white text-slate-800 shadow-xs active:scale-95 dark:border-white/15 dark:bg-white/[0.08] dark:text-white dark:shadow-none"
                  aria-label="10 सेकंड पीछे"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span className="mt-0.5 text-[9.5px] font-bold leading-none">-10s</span>
                </button>

                <button
                  type="button"
                  onClick={togglePlayPause}
                  className="flex h-[62px] w-[62px] shrink-0 items-center justify-center rounded-full bg-blue-600 text-white shadow-[0_10px_28px_rgba(37,99,235,0.42)] transition-transform active:scale-95 dark:bg-blue-500"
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
                  className="flex h-11 w-11 flex-col items-center justify-center rounded-full border border-slate-200 bg-white text-slate-800 shadow-xs active:scale-95 dark:border-white/15 dark:bg-white/[0.08] dark:text-white dark:shadow-none"
                  aria-label="10 सेकंड आगे"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  <span className="mt-0.5 text-[9.5px] font-bold leading-none">+10s</span>
                </button>

                <button
                  type="button"
                  onClick={playNextTrack}
                  disabled={!hasNext}
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-800 shadow-xs disabled:opacity-35 active:scale-95 dark:border-white/12 dark:bg-white/[0.07] dark:text-white dark:shadow-none"
                  aria-label="अगला एपिसोड"
                >
                  <SkipForward className="h-[18px] w-[18px]" />
                </button>
              </div>

              {/* Cohesive Pill Container for Auto-Play & Sleep Timer */}
              <div>
                <div className="flex items-center justify-between gap-1.5 rounded-full border border-slate-200 bg-white p-1.5 shadow-xs dark:border-white/12 dark:bg-white/[0.06] dark:shadow-none">
                  <button
                    type="button"
                    onClick={() => setAutoPlayNext(!autoPlayNext)}
                    className={`inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold transition active:scale-95 ${
                      autoPlayNext
                        ? 'bg-blue-50 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300'
                        : 'text-slate-600 hover:bg-slate-50 dark:text-zinc-400 dark:hover:bg-white/[0.05]'
                    }`}
                  >
                    <Volume2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="whitespace-nowrap">Auto-Play: {autoPlayNext ? 'ON' : 'OFF'}</span>
                  </button>

                  <div className="h-5 w-[1px] shrink-0 bg-slate-200 dark:bg-white/12" aria-hidden="true" />

                  <label className="inline-flex min-h-[38px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-xs text-slate-700 dark:text-zinc-200">
                    <Clock className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-zinc-400" />
                    <select
                      value={sleepTimer}
                      onChange={(e) => setSleepTimer(e.target.value as SleepTimerMode)}
                      aria-label="स्लीप टाइमर"
                      className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none dark:text-zinc-100"
                    >
                      <option value="off" className="bg-white text-slate-900 dark:bg-zinc-900 dark:text-white">
                        Sleep: Off
                      </option>
                      <option value="15" className="bg-white text-slate-900 dark:bg-zinc-900 dark:text-white">
                        15 min
                      </option>
                      <option value="30" className="bg-white text-slate-900 dark:bg-zinc-900 dark:text-white">
                        30 min
                      </option>
                      <option value="45" className="bg-white text-slate-900 dark:bg-zinc-900 dark:text-white">
                        45 min
                      </option>
                      <option value="end_of_episode" className="bg-white text-slate-900 dark:bg-zinc-900 dark:text-white">
                        End of Ep
                      </option>
                    </select>
                  </label>
                </div>

                {sleepRemainingSec !== null && (
                  <p className="mt-2 text-center text-[11px] font-semibold tabular-nums text-amber-600 dark:text-amber-300">
                    Sleep Timer शेष: {formatTime(sleepRemainingSec)}
                  </p>
                )}
                {sleepTimer === 'end_of_episode' && (
                  <p className="mt-2 text-center text-[11px] font-semibold text-amber-600 dark:text-amber-300">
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
// 8. ADMIN AUDIO HELPER MODAL (Dual Theme + Drive Converter)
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
      setFeedback({
        type: 'err',
        text: 'कृपया एपिसोड का शीर्षक और Google Drive ऑडियो लिंक भरें।',
      });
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
        id: slugifyId(
          `${subjectToSave.id}-${chapterTarget.id}-ep${epNum}-${Date.now().toString(36)}`,
          'ep'
        ),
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
        c.id === chapterId ? { ...c, episodes: c.episodes.filter((ep) => ep.id !== epId) } : c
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
      className="fixed inset-0 z-[1400] flex items-end justify-center bg-slate-950/60 p-3 backdrop-blur-sm sm:items-center dark:bg-black/80"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-white/15 dark:bg-zinc-950 dark:text-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/20 dark:text-blue-400">
              <Settings2 className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold">ऑडियो एडमिन व Drive लिंक कन्वर्टर</h3>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Firestore (audio_series) में लाइव जोड़ें — बिना APK रीबिल्ड
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-white/[0.08] dark:text-zinc-300"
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
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-400/35 dark:bg-emerald-500/15 dark:text-emerald-200'
                  : 'border-red-200 bg-red-50 text-red-700 dark:border-red-400/35 dark:bg-red-500/15 dark:text-red-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Quick Google Drive Link Auto-Converter */}
          <div className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-white/10 dark:bg-white/[0.04]">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-300">
              <Link2 className="h-3.5 w-3.5" />
              <span>Google Drive लिंक ऑटो-कन्वर्टर (.m4a / .mp3)</span>
            </div>
            <input
              type="text"
              value={rawDriveInput}
              onChange={(e) => setRawDriveInput(e.target.value)}
              placeholder="पेस्ट करें: https://drive.google.com/file/d/<ID>/view या ?id=<ID>"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-black/70 dark:text-white dark:placeholder-zinc-500"
            />
            {convertedQuickUrl && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 dark:border-emerald-400/25 dark:bg-emerald-500/10">
                <code className="min-w-0 flex-1 truncate text-[11px] text-emerald-800 dark:text-emerald-200">
                  {convertedQuickUrl}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyConverted()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white"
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
              <span className="text-xs font-bold text-slate-800 dark:text-zinc-200">
                नया ऑडियो एपिसोड लाइव जोड़ें
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSeedInitial()}
                className="text-[11px] font-semibold text-blue-600 hover:underline disabled:opacity-50 dark:text-blue-400"
              >
                डिफ़ॉल्ट डेटा सिंक करें
              </button>
            </div>

            <div className="space-y-2">
              <select
                value={targetSubjectId}
                onChange={(e) => setTargetSubjectId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-zinc-900 dark:text-white"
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
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-black/70 dark:text-white dark:placeholder-zinc-500"
                />
              )}
            </div>

            <div className="space-y-2">
              {targetSubjectId !== '__new__' && selectedSubject && (
                <select
                  value={targetChapterId}
                  onChange={(e) => setTargetChapterId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-zinc-900 dark:text-white"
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
                    className="col-span-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-black/70 dark:text-white"
                  />
                  <input
                    type="text"
                    value={newChapterTitle}
                    onChange={(e) => setNewChapterTitle(e.target.value)}
                    placeholder="नए अध्याय का शीर्षक"
                    className="col-span-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-black/70 dark:text-white dark:placeholder-zinc-500"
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
                className="col-span-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-black/70 dark:text-white"
              />
              <input
                type="text"
                value={episodeTitle}
                onChange={(e) => setEpisodeTitle(e.target.value)}
                placeholder="एपिसोड का शीर्षक"
                className="col-span-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-black/70 dark:text-white dark:placeholder-zinc-500"
              />
            </div>

            <input
              type="text"
              value={episodeRawUrl}
              onChange={(e) => setEpisodeRawUrl(e.target.value)}
              placeholder="Google Drive लिंक पेस्ट करें (स्वतः डायरेक्ट ऑडियो लिंक बनेगा)"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-black/70 dark:text-white dark:placeholder-zinc-500"
            />
            {episodeRawUrl.trim() && (
              <p className="truncate text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                डायरेक्ट URL: {convertedEpisodeUrl}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white shadow-md shadow-blue-600/25 disabled:opacity-50 dark:bg-blue-500"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              <span>Firestore में लाइव पब्लिश करें</span>
            </button>
          </form>

          {/* Existing Subjects/Episodes Quick Manager */}
          {selectedSubject && (
            <div className="space-y-2 border-t border-slate-200 pt-4 dark:border-white/10">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
                  मौजूदा एपिसोड ({selectedSubject.name})
                </span>
                {subjects.length > 1 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteSubject(selectedSubject.id)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 hover:underline dark:text-red-400"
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
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-white/10 dark:bg-white/[0.03]"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-blue-600 dark:text-blue-400">
                          अध्याय {ch.chapterNumber} · Ep {ep.episodeNumber}
                        </span>
                        <p className="truncate text-slate-800 dark:text-zinc-200">{ep.title}</p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeleteEpisode(selectedSubject, ch.id, ep.id)}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-300"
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
// 9. MODERN EPISODE ROW COMPONENT
// ==========================================
interface EpisodeRowProps {
  track: ActiveTrack;
  trackQueue: ActiveTrack[];
  showContextLabel?: boolean;
}

const EpisodeRowCard: React.FC<EpisodeRowProps> = ({
  track,
  trackQueue,
  showContextLabel = false,
}) => {
  const {
    currentTrack,
    isPlaying,
    isBuffering,
    currentTime,
    progressMap,
    completedIds,
    bookmarkedIds,
    getEpisodeMeta,
    playEpisode,
    toggleBookmark,
    toggleCompleted,
    openFullPlayer,
  } = useAudioPlayer();

  const active = currentTrack?.id === track.id;
  const isDone = completedIds.includes(track.id);
  const isSaved = bookmarkedIds.includes(track.id);
  const meta = getEpisodeMeta(track);
  const totalSec = meta.durationSec || 0;
  const savedSec = active ? currentTime : progressMap[track.id] || 0;
  const listenPct =
    isDone ? 100 : totalSec > 0 && savedSec > 3 ? Math.min(99, Math.round((savedSec / totalSec) * 100)) : 0;

  return (
    <div
      onClick={() => {
        playEpisode(track, trackQueue);
        openFullPlayer();
      }}
      className={`group relative cursor-pointer overflow-hidden rounded-2xl p-4 transition-all duration-150 active:scale-[0.99] ${
        active
          ? 'border-2 border-blue-500 bg-blue-50/90 shadow-[0_8px_24px_rgba(37,99,235,0.14)] dark:border-blue-400 dark:bg-blue-500/16 dark:shadow-none'
          : 'border border-slate-200/90 bg-white shadow-[0_2px_12px_rgba(15,23,42,0.04)] hover:border-slate-300 dark:border-white/10 dark:bg-zinc-950/90 dark:shadow-none dark:hover:border-white/20'
      }`}
    >
      <div className="flex items-center gap-3.5">
        {/* Prominent Accessible Circular Play / Pause Button */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            playEpisode(track, trackQueue);
            if (!active) openFullPlayer();
          }}
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95 ${
            active
              ? 'bg-blue-600 text-white shadow-md shadow-blue-600/35 dark:bg-blue-500'
              : 'bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white dark:bg-blue-500/18 dark:text-blue-400 dark:group-hover:bg-blue-500 dark:group-hover:text-white'
          }`}
          aria-label={active && isPlaying ? 'पॉज़ करें' : `Episode ${track.episodeNumber} चलाएं`}
        >
          {active && isBuffering ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : active && isPlaying ? (
            <Pause className="h-5 w-5" />
          ) : (
            <Play className="h-5 w-5 translate-x-[1.5px]" />
          )}
        </button>

        {/* Episode Title & Clean Visual Hierarchy */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold tabular-nums text-blue-600 dark:text-blue-400">
              Ep {String(track.episodeNumber).padStart(2, '0')}
            </span>

            {active && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-600/12 px-2 py-0.5 text-[11px] font-bold text-blue-700 dark:bg-blue-400/20 dark:text-blue-300">
                <NowPlayingEqualizer playing={isPlaying && !isBuffering} />
                <span>
                  {isBuffering ? 'लोड हो रहा...' : isPlaying ? 'चल रहा है' : 'पॉज़'}
                </span>
              </span>
            )}

            {showContextLabel && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-zinc-600">
                  ·
                </span>
                <span className="truncate text-slate-500 dark:text-zinc-400">
                  {track.chapterTitle}
                </span>
              </>
            )}

            {isDone && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-zinc-600">
                  ·
                </span>
                <span className="inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>पूर्ण</span>
                </span>
              </>
            )}
          </div>

          <h3 className="mt-1 line-clamp-2 text-[15px] font-semibold leading-[1.4] text-slate-900 dark:text-slate-50">
            {track.title}
          </h3>

          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] font-medium text-slate-500 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Clock className="h-3 w-3" />
              <span>{totalSec > 0 ? formatTime(totalSec) : 'लोड हो रहा...'}</span>
            </span>
            {meta.sizeLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{meta.sizeLabel}</span>
              </>
            )}
            {meta.format && (
              <>
                <span aria-hidden="true">·</span>
                <span>{meta.format}</span>
              </>
            )}
            {!isDone && savedSec > 5 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                  {formatTime(savedSec)} से जारी
                </span>
              </>
            )}
          </div>
        </div>

        {/* Compact Secondary Actions (Complete & Bookmark) */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleCompleted(track.id);
            }}
            className={`flex h-10 w-10 items-center justify-center rounded-xl transition active:scale-95 ${
              isDone
                ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300'
                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white'
            }`}
            aria-label="पूर्ण चिह्नित करें"
            title={isDone ? 'पूर्ण (हटाने के लिए टैप करें)' : 'पूर्ण चिह्नित करें'}
          >
            <Check className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleBookmark(track.id);
            }}
            className={`flex h-10 w-10 items-center justify-center rounded-xl transition active:scale-95 ${
              isSaved
                ? 'bg-amber-50 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300'
                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white'
            }`}
            aria-label="बुकमार्क करें"
            title={isSaved ? 'Saved से हटाएं' : 'Save करें'}
          >
            <Bookmark
              className={`h-4 w-4 ${
                isSaved ? 'fill-amber-500 text-amber-500 dark:fill-amber-300 dark:text-amber-300' : ''
              }`}
            />
          </button>
        </div>
      </div>

      {/* Inline Resume / Completion Progress Line */}
      {listenPct > 0 && (
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/12">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              isDone ? 'bg-emerald-500' : 'bg-blue-600 dark:bg-blue-500'
            }`}
            style={{ width: `${listenPct}%` }}
          />
        </div>
      )}
    </div>
  );
};

// ==========================================
// 10. 4th BOTTOM TAB SCREEN: "ऑडियो"
// ==========================================
export const AudioTabScreen: React.FC = () => {
  const {
    subjects,
    completedIds,
    bookmarkedIds,
    getEpisodeMeta,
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
  }, [
    adminOpen,
    registerTabBackHandler,
    searchQuery,
    selectedChapterId,
    selectedSubjectId,
    showOnlyBookmarks,
  ]);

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

  const chapterQueue: ActiveTrack[] = useMemo(() => {
    if (!selectedSubject || !selectedChapter) return [];
    return selectedChapter.episodes.map((ep) => ({
      ...ep,
      subjectId: selectedSubject.id,
      subjectName: selectedSubject.name,
      chapterId: selectedChapter.id,
      chapterTitle: selectedChapter.title,
    }));
  }, [selectedChapter, selectedSubject]);

  return (
    <div className="min-h-[calc(100vh-120px)] bg-[#F8FAFC] px-1 pt-2 pb-40 text-slate-900 transition-colors dark:bg-black dark:text-white">
      {/* Top Header Bar */}
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {(selectedSubjectId || selectedChapterId) && !isFiltering && (
            <button
              type="button"
              onClick={handleBack}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-800 shadow-xs active:scale-95 dark:border-white/15 dark:bg-white/[0.08] dark:text-white dark:shadow-none"
              aria-label="वापस जाएं"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="text-[22px] font-extrabold tracking-tight text-slate-900 dark:text-white">
              {selectedChapter && !isFiltering
                ? `अध्याय ${selectedChapter.chapterNumber}`
                : selectedSubject && !isFiltering
                  ? selectedSubject.name
                  : 'ऑडियो लेक्चर'}
            </h1>
            <p className="truncate text-xs font-medium text-slate-500 dark:text-zinc-400">
              {showOnlyBookmarks
                ? `सहेजे गए एपिसोड (${bookmarkedIds.length})`
                : searchQuery.trim()
                  ? `खोज परिणाम (${filteredTracks.length})`
                  : !selectedSubject
                    ? 'पॉडकास्ट शैली में रिवीजन करें · विषय चुनें'
                    : !selectedChapter
                      ? `${selectedSubject.chapters.length} अध्याय · अध्याय चुनें`
                      : `${selectedSubject.name} · ${selectedChapter.title}`}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setShowOnlyBookmarks((v) => !v)}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition active:scale-95 ${
              showOnlyBookmarks
                ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-400/45 dark:bg-amber-500/20 dark:text-amber-300'
                : 'border-slate-200 bg-white text-slate-700 shadow-xs dark:border-white/15 dark:bg-white/[0.07] dark:text-zinc-200 dark:shadow-none'
            }`}
          >
            <Bookmark
              className={`h-3.5 w-3.5 ${
                showOnlyBookmarks
                  ? 'fill-amber-500 text-amber-500 dark:fill-amber-300 dark:text-amber-300'
                  : ''
              }`}
            />
            <span className="whitespace-nowrap">Saved ({bookmarkedIds.length})</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setAdminOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3.5 text-xs font-semibold text-blue-700 active:scale-95 dark:border-blue-400/35 dark:bg-blue-500/15 dark:text-blue-300"
              title="ऑडियो एडमिन व Drive लिंक कन्वर्टर"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span className="whitespace-nowrap">एडमिन</span>
            </button>
          )}
        </div>
      </div>

      {/* Instant Search Bar (Flex layout guarantees clean icon spacing without overlap) */}
      <div className="mb-5 flex min-h-[48px] items-center gap-2.5 rounded-2xl border border-slate-200 bg-white px-3.5 shadow-xs transition-colors focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/15 dark:border-white/12 dark:bg-zinc-950/90 dark:shadow-none dark:focus-within:border-blue-400">
        <Search className="h-[18px] w-[18px] shrink-0 text-slate-400 dark:text-zinc-400" aria-hidden="true" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="एपिसोड नंबर, विषय या अध्याय खोजें..."
          className="min-w-0 flex-1 bg-transparent py-2.5 text-sm font-medium text-slate-900 placeholder-slate-400 focus:outline-none dark:text-white dark:placeholder-zinc-500"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-zinc-300"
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
            <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center shadow-xs dark:border-white/10 dark:bg-zinc-950/80 dark:shadow-none">
              <Headphones className="mx-auto mb-3 h-9 w-9 text-slate-300 dark:text-zinc-600" />
              <p className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                {showOnlyBookmarks ? 'अभी कोई एपिसोड Saved नहीं है' : 'कोई एपिसोड नहीं मिला'}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-zinc-500">
                {showOnlyBookmarks
                  ? 'किसी भी एपिसोड के Save आइकन पर टैप करके यहाँ सहेजें।'
                  : 'दूसरा कीवर्ड या एपिसोड नंबर आज़माएं।'}
              </p>
            </div>
          ) : (
            filteredTracks.map((track) => (
              <EpisodeRowCard
                key={track.id}
                track={track}
                trackQueue={filteredTracks}
                showContextLabel
              />
            ))
          )}
        </div>
      )}

      {/* Level 1: Subjects List */}
      {!isFiltering && !selectedSubject && (
        <div className="space-y-3.5">
          {subjects.map((subj) => {
            const totalEps = subj.chapters.reduce((sum, c) => sum + c.episodes.length, 0);
            const doneEps = subj.chapters.reduce(
              (sum, c) => sum + c.episodes.filter((e) => completedIds.includes(e.id)).length,
              0
            );
            const totalSec = subj.chapters.reduce(
              (sum, c) =>
                sum + c.episodes.reduce((s2, ep) => s2 + (getEpisodeMeta(ep).durationSec || 0), 0),
              0
            );
            const pct = totalEps > 0 ? Math.round((doneEps / totalEps) * 100) : 0;

            return (
              <button
                key={subj.id}
                type="button"
                onClick={() => setSelectedSubjectId(subj.id)}
                className="flex w-full items-center justify-between gap-4 rounded-2xl border border-slate-200/90 bg-white p-4 text-left shadow-[0_4px_20px_rgba(15,23,42,0.05)] transition-all duration-150 hover:border-blue-300 active:scale-[0.99] dark:border-white/12 dark:bg-zinc-950/90 dark:shadow-none dark:hover:border-white/25"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3.5">
                  <PodcastCoverArtwork subjectName={subj.name} variant="thumb" />

                  <div className="min-w-0 flex-1">
                    <h2 className="line-clamp-2 text-[17px] font-extrabold leading-snug text-slate-900 dark:text-white">
                      {subj.name}
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] font-medium tabular-nums text-slate-500 dark:text-zinc-400">
                      <span>{subj.chapters.length} अध्याय</span>
                      <span aria-hidden="true">·</span>
                      <span>{totalEps} एपिसोड</span>
                      {totalSec > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formatHumanDuration(totalSec)}</span>
                        </>
                      )}
                    </div>

                    {totalEps > 0 && (
                      <div className="mt-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[11.5px] font-semibold tabular-nums">
                          <span className="text-slate-600 dark:text-zinc-300">
                            {doneEps} / {totalEps} एपिसोड पूर्ण
                          </span>
                          <span className="text-blue-600 dark:text-blue-400">{pct}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/85 dark:bg-white/12">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              pct === 100 ? 'bg-emerald-500' : 'bg-blue-600 dark:bg-blue-500'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-slate-400 dark:text-zinc-500" />
              </button>
            );
          })}
        </div>
      )}

      {/* Level 2: Chapters */}
      {!isFiltering && selectedSubject && !selectedChapter && (
        <div className="space-y-3.5">
          {selectedSubject.chapters.map((chap) => {
            const totalEps = chap.episodes.length;
            const doneCount = chap.episodes.filter((ep) => completedIds.includes(ep.id)).length;
            const totalSec = chap.episodes.reduce(
              (sum, ep) => sum + (getEpisodeMeta(ep).durationSec || 0),
              0
            );
            const pct = totalEps > 0 ? Math.round((doneCount / totalEps) * 100) : 0;

            return (
              <button
                key={chap.id}
                type="button"
                onClick={() => setSelectedChapterId(chap.id)}
                className="flex w-full items-center justify-between gap-3.5 rounded-2xl border border-slate-200/90 bg-white p-4 text-left shadow-[0_4px_20px_rgba(15,23,42,0.05)] transition-all duration-150 hover:border-blue-300 active:scale-[0.99] dark:border-white/12 dark:bg-zinc-950/90 dark:shadow-none dark:hover:border-white/25"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3.5">
                  <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
                    <BookOpen className="h-4 w-4" />
                    <span className="mt-0.5 text-[10px] font-extrabold tabular-nums">
                      {String(chap.chapterNumber).padStart(2, '0')}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs font-bold text-blue-600 dark:text-blue-400">
                      <span>अध्याय {chap.chapterNumber}</span>
                      {doneCount === totalEps && totalEps > 0 && (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-zinc-600">
                            ·
                          </span>
                          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>पूर्ण</span>
                          </span>
                        </>
                      )}
                    </div>

                    <h2 className="mt-1 line-clamp-2 text-[16px] font-extrabold leading-snug text-slate-900 dark:text-white">
                      {chap.title}
                    </h2>

                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] font-medium tabular-nums text-slate-500 dark:text-zinc-400">
                      <span>{totalEps} एपिसोड</span>
                      {totalSec > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formatHumanDuration(totalSec)}</span>
                        </>
                      )}
                    </div>

                    {totalEps > 0 && (
                      <div className="mt-3">
                        <div className="mb-1.5 flex items-center justify-between text-[11.5px] font-semibold tabular-nums">
                          <span className="text-slate-600 dark:text-zinc-300">
                            {doneCount} / {totalEps} सुने गए
                          </span>
                          <span className="text-blue-600 dark:text-blue-400">{pct}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/85 dark:bg-white/12">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              pct === 100 ? 'bg-emerald-500' : 'bg-blue-600 dark:bg-blue-500'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <ChevronRight className="h-5 w-5 shrink-0 text-slate-400 dark:text-zinc-500" />
              </button>
            );
          })}
        </div>
      )}

      {/* Level 3: Episodes */}
      {!isFiltering && selectedSubject && selectedChapter && (
        <div className="space-y-3">
          {/* Chapter Summary Header Banner with Visible Progress Bar */}
          {(() => {
            const totalEps = selectedChapter.episodes.length;
            const doneCount = selectedChapter.episodes.filter((ep) =>
              completedIds.includes(ep.id)
            ).length;
            const totalSec = selectedChapter.episodes.reduce(
              (sum, ep) => sum + (getEpisodeMeta(ep).durationSec || 0),
              0
            );
            const pct = totalEps > 0 ? Math.round((doneCount / totalEps) * 100) : 0;

            return (
              <div className="mb-4 flex items-center gap-3.5 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_4px_20px_rgba(15,23,42,0.05)] dark:border-white/12 dark:bg-zinc-950/90 dark:shadow-none">
                <PodcastCoverArtwork subjectName={selectedSubject.name} variant="thumb" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-blue-600 dark:text-blue-400">
                    {selectedSubject.name} · अध्याय {selectedChapter.chapterNumber}
                  </p>
                  <h2 className="mt-0.5 line-clamp-2 text-[17px] font-extrabold leading-snug text-slate-900 dark:text-white">
                    {selectedChapter.title}
                  </h2>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] font-medium tabular-nums text-slate-500 dark:text-zinc-400">
                    <span>{totalEps} एपिसोड</span>
                    {totalSec > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatHumanDuration(totalSec)}</span>
                      </>
                    )}
                  </div>
                  <div className="mt-2.5">
                    <div className="mb-1.5 flex items-center justify-between text-[11.5px] font-semibold tabular-nums">
                      <span className="text-slate-600 dark:text-zinc-300">
                        {doneCount}/{totalEps} पूर्ण
                      </span>
                      <span className="text-blue-600 dark:text-blue-400">{pct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/85 dark:bg-white/12">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          pct === 100 ? 'bg-emerald-500' : 'bg-blue-600 dark:bg-blue-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {chapterQueue.map((track) => (
            <EpisodeRowCard key={track.id} track={track} trackQueue={chapterQueue} />
          ))}
        </div>
      )}

      {/* Admin Modal */}
      <AdminAudioManagerModal open={adminOpen} onClose={() => setAdminOpen(false)} />
    </div>
  );
};
