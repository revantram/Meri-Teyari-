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
  ChevronRight,
  Clock,
  Copy,
  Gauge,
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
    onNativeAudioEvent?: (payloadJson: string) => void;
    onNativeDriveFolderFetched?: (callbackId: string, ok: boolean, payload: string) => void;
    onNativeDocFetched?: (callbackId: string, ok: boolean, payload: string) => void;
    AndroidNative?: {
      notifyAudioPlaybackState?: (playing: boolean, title: string, subtitle: string) => void;
      nativeAudioPlay?: (
        trackId: string,
        audioUrl: string,
        driveId: string,
        title: string,
        subtitle: string,
        resumeMs: number,
        speed: number,
        preCacheFirst: boolean
      ) => void;
      nativeAudioPause?: () => void;
      nativeAudioResume?: () => void;
      nativeAudioSeek?: (positionMs: number) => void;
      nativeAudioSetSpeed?: (speed: number) => void;
      nativeAudioStop?: () => void;
      nativeAudioGetState?: () => string;
      chooseGoogleAccount?: () => void;
      signInWithGoogleNative?: () => void;
      fetchDriveFolderHtmlNative?: (folderId: string, callbackId: string) => void;
      fetchGoogleDocNative?: (url: string, callbackId: string) => void;
    };
    AndroidInterface?: {
      notifyAudioPlaybackState?: (playing: boolean, title: string, subtitle: string) => void;
      nativeAudioPlay?: (
        trackId: string,
        audioUrl: string,
        driveId: string,
        title: string,
        subtitle: string,
        resumeMs: number,
        speed: number,
        preCacheFirst: boolean
      ) => void;
      nativeAudioPause?: () => void;
      nativeAudioResume?: () => void;
      nativeAudioSeek?: (positionMs: number) => void;
      nativeAudioSetSpeed?: (speed: number) => void;
      nativeAudioStop?: () => void;
      nativeAudioGetState?: () => string;
      chooseGoogleAccount?: () => void;
      signInWithGoogleNative?: () => void;
      fetchDriveFolderHtmlNative?: (folderId: string, callbackId: string) => void;
      fetchGoogleDocNative?: (url: string, callbackId: string) => void;
    };
  }
}

function hasNativeAudioBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.AndroidNative?.nativeAudioPlay === 'function'
  );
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
      {
        id: 'drv-ch-1sFgCG48hxlGijBD6xYxvHwCuU7jQ871k',
        chapterNumber: 2,
        title: 'राजस्थान की जलवायु का परिचय',
        episodes: [
          {
            id: 'drv-ep-1qBGBeINfpJz1xnlPI7kMGiZazWBiVRze',
            episodeNumber: 1,
            title: 'राजस्थान की जलवायु का परिचय · भाग 1',
            audioUrl:
              'https://drive.google.com/uc?export=download&id=1qBGBeINfpJz1xnlPI7kMGiZazWBiVRze',
            format: 'M4A',
          },
          {
            id: 'drv-ep-12HAcRPyaLv40in4QSn-esMz1mLu-ZbHX',
            episodeNumber: 2,
            title: 'राजस्थान की जलवायु का परिचय · भाग 2',
            audioUrl:
              'https://drive.google.com/uc?export=download&id=12HAcRPyaLv40in4QSn-esMz1mLu-ZbHX',
            format: 'M4A',
          },
          {
            id: 'drv-ep-1ptsN6kg2JEYS2j506uialwY8OgFeEMKb',
            episodeNumber: 3,
            title: 'राजस्थान की जलवायु का परिचय · भाग 3',
            audioUrl:
              'https://drive.google.com/uc?export=download&id=1ptsN6kg2JEYS2j506uialwY8OgFeEMKb',
            format: 'M4A',
          },
        ],
      },
      {
        id: 'drv-ch-1bVJnjPhHdwYRLv93pOKtOCnWWmg0HqT2',
        chapterNumber: 3,
        title: 'राजस्थान के भौतिक विभाग',
        episodes: [
          {
            id: 'drv-ep-1kfSHePf_sAPn4tKiDGt_7krspbW5dE-W',
            episodeNumber: 1,
            title: 'राजस्थान के भौतिक विभाग · भाग 1',
            audioUrl:
              'https://drive.google.com/uc?export=download&id=1kfSHePf_sAPn4tKiDGt_7krspbW5dE-W',
            format: 'M4A',
          },
          {
            id: 'drv-ep-1EP0Lnb96d8RQLV2eRBVhoSgm8PEYbnp7',
            episodeNumber: 2,
            title: 'राजस्थान के भौतिक विभाग · भाग 2',
            audioUrl:
              'https://drive.google.com/uc?export=download&id=1EP0Lnb96d8RQLV2eRBVhoSgm8PEYbnp7',
            format: 'M4A',
          },
          {
            id: 'drv-ep-1-GGpbdtRt7becWZdAyD4cQWjTMvGDuiF',
            episodeNumber: 3,
            title: 'राजस्थान के भौतिक विभाग · भाग 3',
            audioUrl:
              'https://drive.google.com/uc?export=download&id=1-GGpbdtRt7becWZdAyD4cQWjTMvGDuiF',
            format: 'M4A',
          },
          {
            id: 'drv-ep-1B2hAl8-j-8ZST_4HzRgsZZOdYJhUy6p_',
            episodeNumber: 4,
            title: 'राजस्थान के भौतिक विभाग · भाग 4',
            audioUrl:
              'https://drive.google.com/uc?export=download&id=1B2hAl8-j-8ZST_4HzRgsZZOdYJhUy6p_',
            format: 'M4A',
          },
        ],
      },
    ],
  },
];

const DRIVE_AUDIO_ROOT_FOLDER_ID = '1vPvHbwwbPgroEpYYQLuwyVAor8aCW_jb';
const CLOUD_DRIVE_SYNC_FALLBACK_ORIGIN =
  'https://ais-pre-wa4btahofqv7b6ln4wrijb-507192586860.asia-southeast1.run.app';

const KNOWN_SUBJECT_DISPLAY_NAMES: Record<string, string> = {
  'rajasthan bhogol': 'राजस्थान भूगोल',
  'rajasthan bhugol': 'राजस्थान भूगोल',
  'rajasthan geography': 'राजस्थान भूगोल',
};

const KNOWN_EPISODE_TITLES: Record<string, string> = {
  '1CAIiq8aBznRHl-YKTn0NlrL3Ut29uBrw': 'धौलपुर से जैसलमेर 36 मिनट का अंतर',
  '1L68mWs9q5b0aYFq2cuadIr8zjsueS80U': 'जर्मनी जितना बड़ा पतंगाकार राजस्थान',
  '1NrZp6yJ6dhz9DBUXR83kbLL2bqQLwhtA': 'राजस्थान के नक्शे की अनोखी पहेलियां',
};

const KNOWN_EPISODE_IDS: Record<string, string> = {
  '1CAIiq8aBznRHl-YKTn0NlrL3Ut29uBrw': 'raj-geo-ch1-ep1',
  '1L68mWs9q5b0aYFq2cuadIr8zjsueS80U': 'raj-geo-ch1-ep2',
  '1NrZp6yJ6dhz9DBUXR83kbLL2bqQLwhtA': 'raj-geo-ch1-ep3',
};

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
  DRIVE_CACHE: 'mt_audio_drive_cache_v1',
};

// Client-side Drive folder HTML parser (used by standalone Android APK via AndroidNative bridge)
interface ClientDriveEntry {
  id: string;
  name: string;
  isFolder: boolean;
  isAudio: boolean;
}

const nativeDriveCallbacks = new Map<string, (ok: boolean, payload: string) => void>();
const nativeDocDriveCallbacks = new Map<string, (ok: boolean, payload: string) => void>();

function getAndroidNativeBridge() {
  if (typeof window === 'undefined') return null;
  return window.AndroidNative || window.AndroidInterface || null;
}

function ensureNativeDriveCallbackInstalled() {
  if (typeof window === 'undefined') return;
  if (!window.onNativeDriveFolderFetched) {
    window.onNativeDriveFolderFetched = (callbackId: string, ok: boolean, payload: string) => {
      const cb = nativeDriveCallbacks.get(callbackId);
      if (cb) {
        nativeDriveCallbacks.delete(callbackId);
        cb(ok, payload);
      }
    };
  }
}

function ensureNativeDocDriveCallbackInstalled() {
  if (typeof window === 'undefined') return;
  const current = window.onNativeDocFetched as
    | (((callbackId: string, ok: boolean, payload: string) => void) & { __mtAudioWrapped?: boolean })
    | undefined;
  if (current && current.__mtAudioWrapped) return;
  const previousHandler = current;
  const wrapped = ((callbackId: string, ok: boolean, payload: string) => {
    const cb = nativeDocDriveCallbacks.get(callbackId);
    if (cb) {
      nativeDocDriveCallbacks.delete(callbackId);
      cb(ok, payload);
      return;
    }
    if (typeof previousHandler === 'function') {
      previousHandler(callbackId, ok, payload);
    }
  }) as ((callbackId: string, ok: boolean, payload: string) => void) & { __mtAudioWrapped?: boolean };
  wrapped.__mtAudioWrapped = true;
  window.onNativeDocFetched = wrapped;
}

function decodeBase64Utf8(b64: string): string {
  try {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

function decodeHtmlEntitiesClient(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function parseLeadingOrderClient(rawName: string): { explicitOrder: number | null; cleanName: string } {
  const trimmed = rawName.trim().replace(/\.(m4a|mp3|mp4|aac|wav|ogg|webm|opus)$/i, '').trim();
  const match = trimmed.match(
    /^(?:(?:ep(?:isode)?|chapter|ch|अध्याय|भाग)[\s.\-–—:_]*)?(\d{1,4})(?:\s*[.\-–—)_:]+\s*(.*))?$/i
  );
  if (match) {
    const orderNum = parseInt(match[1], 10);
    const remainder = (match[2] || '').trim();
    return {
      explicitOrder: Number.isFinite(orderNum) ? orderNum : null,
      cleanName: remainder || trimmed,
    };
  }
  return { explicitOrder: null, cleanName: trimmed };
}

function parseEmbeddedDriveHtmlClient(html: string): ClientDriveEntry[] {
  const entries: ClientDriveEntry[] = [];
  const seen = new Set<string>();
  const chunks = html.split('<div class="flip-entry"');
  const collator = new Intl.Collator(['hi', 'en'], { numeric: true, sensitivity: 'base' });

  for (let i = 1; i < chunks.length; i++) {
    const chunk = chunks[i];
    const idMatch = chunk.match(/id="entry-([a-zA-Z0-9_-]{15,120})"/);
    const titleMatch = chunk.match(/<div class="flip-entry-title">([\s\S]*?)<\/div>/);
    if (!idMatch?.[1] || !titleMatch?.[1]) continue;

    const id = idMatch[1];
    if (seen.has(id)) continue;
    seen.add(id);

    const rawName = decodeHtmlEntitiesClient(titleMatch[1].replace(/<[^>]+>/g, ''));
    if (!rawName) continue;

    const isFolder =
      chunk.includes(`/drive/folders/${id}`) ||
      chunk.includes('aria-label="Folder"') ||
      chunk.includes('drive-sprite-folder');

    const hasAudioIcon =
      /\/type\/audio\//i.test(chunk) ||
      /alt="Audio"/i.test(chunk) ||
      /\.(m4a|mp3|wav|ogg|aac|webm|opus)$/i.test(rawName);

    const isAudio =
      !isFolder &&
      (hasAudioIcon ||
        (!chunk.includes('/document/d/') &&
          !chunk.includes('/spreadsheets/d/') &&
          !chunk.includes('/presentation/d/') &&
          !/\.(pdf|jpg|jpeg|png|gif|webp|txt|doc|docx|xls|xlsx|zip)$/i.test(rawName)));

    entries.push({ id, name: rawName, isFolder, isAudio });
  }

  return entries.sort((a, b) => {
    const pa = parseLeadingOrderClient(a.name);
    const pb = parseLeadingOrderClient(b.name);
    if (pa.explicitOrder !== null && pb.explicitOrder !== null && pa.explicitOrder !== pb.explicitOrder) {
      return pa.explicitOrder - pb.explicitOrder;
    }
    if (pa.explicitOrder !== null && pb.explicitOrder === null) return -1;
    if (pa.explicitOrder === null && pb.explicitOrder !== null) return 1;
    return collator.compare(a.name, b.name);
  });
}

function fetchDriveFolderHtmlViaNative(folderId: string): Promise<string> {
  return new Promise((resolve) => {
    const nativeBridge = getAndroidNativeBridge();
    if (!nativeBridge) {
      resolve('');
      return;
    }

    // 1. Prefer dedicated fetchDriveFolderHtmlNative (MUST invoke on receiver to avoid WebView Illegal invocation!)
    if (typeof nativeBridge.fetchDriveFolderHtmlNative === 'function') {
      ensureNativeDriveCallbackInstalled();
      const cbId = `drv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const timer = window.setTimeout(() => {
        nativeDriveCallbacks.delete(cbId);
        resolve('');
      }, 18000);
      nativeDriveCallbacks.set(cbId, (ok, payload) => {
        window.clearTimeout(timer);
        if (!ok || !payload) {
          resolve('');
          return;
        }
        resolve(decodeBase64Utf8(payload));
      });
      try {
        nativeBridge.fetchDriveFolderHtmlNative(folderId, cbId);
        return;
      } catch {
        window.clearTimeout(timer);
        nativeDriveCallbacks.delete(cbId);
      }
    }

    // 2. Universal older-APK fallback via fetchGoogleDocNative (fetches any public HTTPS URL via Java HttpURLConnection)
    if (typeof nativeBridge.fetchGoogleDocNative === 'function') {
      ensureNativeDocDriveCallbackInstalled();
      const cbId = `drvdoc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const timer = window.setTimeout(() => {
        nativeDocDriveCallbacks.delete(cbId);
        resolve('');
      }, 20000);
      nativeDocDriveCallbacks.set(cbId, (ok, payload) => {
        window.clearTimeout(timer);
        if (!ok || !payload) {
          resolve('');
          return;
        }
        resolve(decodeBase64Utf8(payload));
      });
      try {
        const targetUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}&_mt_ts=${Date.now()}`;
        nativeBridge.fetchGoogleDocNative(targetUrl, cbId);
        return;
      } catch {
        window.clearTimeout(timer);
        nativeDocDriveCallbacks.delete(cbId);
      }
    }

    resolve('');
  });
}

async function fetchDriveFolderHtmlViaWebProxies(folderId: string): Promise<string> {
  const driveUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}&_mt_ts=${Date.now()}`;
  const candidates: Array<{ url: string; unwrapJson?: boolean }> = [
    { url: `https://api.allorigins.win/raw?url=${encodeURIComponent(driveUrl)}` },
    { url: `https://api.allorigins.win/get?url=${encodeURIComponent(driveUrl)}`, unwrapJson: true },
    { url: `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(driveUrl)}` },
    { url: `https://corsproxy.io/?${encodeURIComponent(driveUrl)}` },
  ];

  for (const candidate of candidates) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 11000);
    try {
      const res = await fetch(candidate.url, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) continue;
      let html = '';
      if (candidate.unwrapJson) {
        const data = (await res.json()) as { contents?: string };
        html = typeof data?.contents === 'string' ? data.contents : '';
      } else {
        html = await res.text();
      }
      if (html && html.includes('flip-entry')) {
        return html;
      }
    } catch {
      // Try next proxy
    } finally {
      window.clearTimeout(timer);
    }
  }
  return '';
}

async function crawlDriveSubjectsWithEntryFetcher(
  rootFolderId: string,
  fetchEntries: (folderId: string) => Promise<ClientDriveEntry[]>
): Promise<AudioSubject[]> {
  const rootEntries = await fetchEntries(rootFolderId);
  if (rootEntries.length === 0) return [];

  const subjectFolders = rootEntries.filter((e) => e.isFolder);
  const rootDirectAudio = rootEntries.filter((e) => !e.isFolder && e.isAudio);
  const subjects: AudioSubject[] = [];

  for (let sIdx = 0; sIdx < subjectFolders.length; sIdx++) {
    const subjEntry = subjectFolders[sIdx];
    const parsedSubj = parseLeadingOrderClient(subjEntry.name);
    const normKey = parsedSubj.cleanName.toLowerCase().replace(/\s+/g, ' ').trim();
    const displaySubjName = KNOWN_SUBJECT_DISPLAY_NAMES[normKey] || parsedSubj.cleanName;

    const level2 = await fetchEntries(subjEntry.id);
    const chapterFolders = level2.filter((e) => e.isFolder);
    const directAudio = level2.filter((e) => !e.isFolder && e.isAudio);
    const chapters: AudioChapter[] = [];

    if (chapterFolders.length > 0) {
      const crawledChapters = await Promise.all(
        chapterFolders.map(async (chapEntry, cIdx) => {
          const parsedChap = parseLeadingOrderClient(chapEntry.name);
          const chapNum = parsedChap.explicitOrder ?? cIdx + 1;
          const chapTitle = parsedChap.cleanName;
          const leafEntries = await fetchEntries(chapEntry.id);
          const audioFiles = leafEntries.filter((e) => !e.isFolder && e.isAudio);
          const episodes: AudioEpisode[] = audioFiles.map((file, epIdx) => {
            const parsedEp = parseLeadingOrderClient(file.name);
            const epNum = parsedEp.explicitOrder ?? epIdx + 1;
            const knownTitle = KNOWN_EPISODE_TITLES[file.id];
            const isBareNum = /^\d+$/.test(parsedEp.cleanName);
            return {
              id: KNOWN_EPISODE_IDS[file.id] || `drv-ep-${file.id}`,
              episodeNumber: epNum,
              title: knownTitle ? knownTitle : isBareNum ? `${chapTitle} · भाग ${epNum}` : parsedEp.cleanName,
              audioUrl: `https://drive.google.com/uc?export=download&id=${file.id}`,
              durationSec: KNOWN_DRIVE_META[file.id]?.durationSec,
              fileSizeLabel: KNOWN_DRIVE_META[file.id]?.sizeLabel,
              format: KNOWN_DRIVE_META[file.id]?.format || 'M4A',
            };
          });
          return {
            id: `drv-ch-${chapEntry.id}`,
            chapterNumber: chapNum,
            title: chapTitle,
            episodes,
          };
        })
      );
      chapters.push(...crawledChapters);
    }

    if (directAudio.length > 0) {
      chapters.push({
        id: `drv-ch-direct-${subjEntry.id}`,
        chapterNumber: chapters.length + 1,
        title: displaySubjName,
        episodes: directAudio.map((file, epIdx) => {
          const parsedEp = parseLeadingOrderClient(file.name);
          const epNum = parsedEp.explicitOrder ?? epIdx + 1;
          const knownTitle = KNOWN_EPISODE_TITLES[file.id];
          const isBareNum = /^\d+$/.test(parsedEp.cleanName);
          return {
            id: KNOWN_EPISODE_IDS[file.id] || `drv-ep-${file.id}`,
            episodeNumber: epNum,
            title: knownTitle ? knownTitle : isBareNum ? `${displaySubjName} · भाग ${epNum}` : parsedEp.cleanName,
            audioUrl: `https://drive.google.com/uc?export=download&id=${file.id}`,
            durationSec: KNOWN_DRIVE_META[file.id]?.durationSec,
            fileSizeLabel: KNOWN_DRIVE_META[file.id]?.sizeLabel,
            format: KNOWN_DRIVE_META[file.id]?.format || 'M4A',
          };
        }),
      });
    }

    chapters.sort((a, b) => a.chapterNumber - b.chapterNumber);
    subjects.push({
      id: `drv-subj-${subjEntry.id}`,
      name: displaySubjName,
      sortOrder: parsedSubj.explicitOrder ?? sIdx + 1,
      isPublic: true,
      chapters,
    });
  }

  if (rootDirectAudio.length > 0) {
    subjects.push({
      id: `drv-subj-root-${rootFolderId}`,
      name: 'ऑडियो संग्रह',
      sortOrder: subjects.length + 1,
      isPublic: true,
      chapters: [
        {
          id: `drv-ch-root-${rootFolderId}`,
          chapterNumber: 1,
          title: 'सामान्य ऑडियो',
          episodes: rootDirectAudio.map((file, epIdx) => {
            const parsedEp = parseLeadingOrderClient(file.name);
            const epNum = parsedEp.explicitOrder ?? epIdx + 1;
            const knownTitle = KNOWN_EPISODE_TITLES[file.id];
            const isBareNum = /^\d+$/.test(parsedEp.cleanName);
            return {
              id: KNOWN_EPISODE_IDS[file.id] || `drv-ep-${file.id}`,
              episodeNumber: epNum,
              title: knownTitle ? knownTitle : isBareNum ? `सामान्य ऑडियो · भाग ${epNum}` : parsedEp.cleanName,
              audioUrl: `https://drive.google.com/uc?export=download&id=${file.id}`,
              durationSec: KNOWN_DRIVE_META[file.id]?.durationSec,
              fileSizeLabel: KNOWN_DRIVE_META[file.id]?.sizeLabel,
              format: KNOWN_DRIVE_META[file.id]?.format || 'M4A',
            };
          }),
        },
      ],
    });
  }

  return subjects.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
}

function buildSubjectSyncSignature(subj: AudioSubject): string {
  return [
    subj.name.trim(),
    ...subj.chapters.map(
      (ch) =>
        `${ch.chapterNumber}:${ch.title.trim()}[${ch.episodes
          .map((ep) => `${ep.episodeNumber}:${episodeDedupeKey(ep)}:${ep.title.trim()}`)
          .join(',')}]`
    ),
  ].join('|');
}

function episodeDedupeKey(ep: AudioEpisode): string {
  const driveId = extractDriveFileId(ep.audioUrl);
  return driveId ? `drv:${driveId}` : `id:${ep.id}`;
}

function deepMergeTwoSubjects(primary: AudioSubject, secondary: AudioSubject): AudioSubject {
  const mergedChapters: AudioChapter[] = primary.chapters.map((ch) => ({
    ...ch,
    episodes: [...ch.episodes],
  }));

  for (const secCh of secondary.chapters) {
    const secTitleKey = secCh.title.trim().toLowerCase();
    const existing = mergedChapters.find(
      (c) =>
        c.id === secCh.id ||
        c.title.trim().toLowerCase() === secTitleKey ||
        c.chapterNumber === secCh.chapterNumber
    );
    if (!existing) {
      mergedChapters.push({ ...secCh, episodes: [...secCh.episodes] });
    } else {
      const seenEps = new Set(existing.episodes.map(episodeDedupeKey));
      for (const ep of secCh.episodes) {
        const key = episodeDedupeKey(ep);
        if (!seenEps.has(key)) {
          existing.episodes.push(ep);
          seenEps.add(key);
        }
      }
      existing.episodes.sort((a, b) => a.episodeNumber - b.episodeNumber);
    }
  }

  mergedChapters.sort((a, b) => a.chapterNumber - b.chapterNumber);
  return {
    ...primary,
    chapters: mergedChapters,
  };
}

function mergeDriveAndFirestoreSubjects(
  driveList: AudioSubject[],
  firestoreList: AudioSubject[],
  hasLiveDriveSync: boolean
): AudioSubject[] {
  const fallbackBase = driveList.length > 0 ? driveList : INITIAL_AUDIO_SUBJECTS;

  if (firestoreList.length === 0) {
    // Merge INITIAL_AUDIO_SUBJECTS with cached driveList when live sync hasn't returned yet
    // so an older localStorage cache never hides newer baseline episodes.
    if (!hasLiveDriveSync && driveList.length > 0) {
      const byName = new Map<string, AudioSubject>();
      for (const s of driveList) {
        const key = s.name.trim().toLowerCase();
        const existing = byName.get(key);
        byName.set(key, existing ? deepMergeTwoSubjects(existing, s) : s);
      }
      for (const initS of INITIAL_AUDIO_SUBJECTS) {
        const key = initS.name.trim().toLowerCase();
        const existing = byName.get(key);
        byName.set(key, existing ? deepMergeTwoSubjects(existing, initS) : initS);
      }
      return Array.from(byName.values()).sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
    }
    return fallbackBase;
  }

  // If we just fetched LIVE Google Drive data, Drive is primary (reflects new uploads & renames immediately)
  // while preserving any extra manually-added Firestore chapters/episodes.
  // If live Drive hasn't fetched yet (e.g. offline APK/PWA), merge union of Firestore + cache + baseline.
  const primaryList = hasLiveDriveSync && driveList.length > 0 ? driveList : firestoreList;
  const secondaryList = hasLiveDriveSync && driveList.length > 0 ? firestoreList : fallbackBase;

  const byName = new Map<string, AudioSubject>();
  for (const subj of primaryList) {
    const key = subj.name.trim().toLowerCase();
    const existing = byName.get(key);
    byName.set(key, existing ? deepMergeTwoSubjects(existing, subj) : subj);
  }
  for (const secSubj of secondaryList) {
    const key = secSubj.name.trim().toLowerCase();
    const existing = byName.get(key);
    if (!existing) {
      byName.set(key, secSubj);
    } else if (!hasLiveDriveSync) {
      // When offline / pre-sync, merge union so neither Firestore nor cached Drive episodes are lost
      byName.set(key, deepMergeTwoSubjects(existing, secSubj));
    } else {
      // When live Drive sync succeeded, keep Drive's exact Drive-based files & only carry over non-Drive manual episodes from Firestore
      const manualOnlyChapters: AudioChapter[] = secSubj.chapters
        .map((ch) => ({
          ...ch,
          episodes: ch.episodes.filter((ep) => !ep.id.startsWith('drv-ep-')),
        }))
        .filter((ch) => ch.episodes.length > 0);
      if (manualOnlyChapters.length > 0) {
        byName.set(
          key,
          deepMergeTwoSubjects(existing, { ...secSubj, chapters: manualOnlyChapters })
        );
      }
    }
  }

  if (!hasLiveDriveSync) {
    for (const initS of INITIAL_AUDIO_SUBJECTS) {
      const key = initS.name.trim().toLowerCase();
      const existing = byName.get(key);
      byName.set(key, existing ? deepMergeTwoSubjects(existing, initS) : initS);
    }
  }

  return Array.from(byName.values()).sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
}

async function fetchDriveSubjectsWithFallbacks(
  folderId: string,
  forceRefresh = true
): Promise<AudioSubject[]> {
  const qs = `folderId=${encodeURIComponent(folderId)}${forceRefresh ? '&refresh=1' : ''}&_t=${Date.now()}`;

  const tryApiUrl = async (url: string): Promise<AudioSubject[]> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 14000);
    try {
      const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (!res.ok) return [];
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return [];
      const data = (await res.json()) as { subjects?: Record<string, unknown>[] };
      if (!Array.isArray(data.subjects) || data.subjects.length === 0) return [];
      return data.subjects.map((s) =>
        normalizeSubjectDoc(String(s.id || s.name || 'subject'), s)
      );
    } catch {
      return [];
    } finally {
      window.clearTimeout(timer);
    }
  };

  // 1. Inside standalone Android APK: ALWAYS prefer native Java HttpURLConnection first (zero CORS, works on ALL APK versions)
  const nativeBridge = getAndroidNativeBridge();
  if (
    nativeBridge &&
    (typeof nativeBridge.fetchDriveFolderHtmlNative === 'function' ||
      typeof nativeBridge.fetchGoogleDocNative === 'function')
  ) {
    const viaNative = await crawlDriveSubjectsWithEntryFetcher(folderId, async (fid) => {
      const html = await fetchDriveFolderHtmlViaNative(fid);
      return html ? parseEmbeddedDriveHtmlClient(html) : [];
    });
    if (viaNative.length > 0) return viaNative;
  }

  // 2. Same-origin Express API (AI Studio preview / Node full-stack web server)
  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    const viaOrigin = await tryApiUrl(`/api/audio-drive-sync?${qs}`);
    if (viaOrigin.length > 0) return viaOrigin;
  }

  // 3. Universal client-side CORS proxy crawler (works on GitHub Pages, static PWA, Firebase Hosting, Chrome & Safari)
  const viaProxies = await crawlDriveSubjectsWithEntryFetcher(folderId, async (fid) => {
    const html = await fetchDriveFolderHtmlViaWebProxies(fid);
    return html ? parseEmbeddedDriveHtmlClient(html) : [];
  });
  if (viaProxies.length > 0) return viaProxies;

  // 4. Optional legacy cloud fallback origin
  const viaCloud = await tryApiUrl(`${CLOUD_DRIVE_SYNC_FALLBACK_ORIGIN}/api/audio-drive-sync?${qs}`);
  if (viaCloud.length > 0) return viaCloud;

  return [];
}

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
          <span className="rounded-lg bg-black/65 px-2.5 py-1 text-[11px] font-bold tabular-nums text-amber-200">
            EP {String(episodeNumber).padStart(2, '0')}
          </span>
        )}
      </div>

      {/* Center Loading Overlay when buffering */}
      {isBuffering && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/45">
          <div className="flex items-center gap-2 rounded-2xl bg-slate-950/90 px-4 py-2.5 text-xs font-semibold text-white shadow-lg">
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
  syncDriveFolderToFirestore: (
    folderInput?: string,
    options?: { requireFirestorePublish?: boolean }
  ) => Promise<{ subjectsCount: number; chaptersCount: number; episodesCount: number }>;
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
  const lastRenderedSecRef = useRef<number>(-1);
  const lastMediaPosSyncRef = useRef<number>(0);
  const webRetryCountRef = useRef<number>(0);
  const tabBackHandlerRef = useRef<(() => boolean) | null>(null);

  const [driveSubjects, setDriveSubjects] = useState<AudioSubject[]>(() => {
    const cached = readJson<AudioSubject[]>(STORAGE_KEYS.DRIVE_CACHE, []);
    return Array.isArray(cached) && cached.length > 0 ? cached : INITIAL_AUDIO_SUBJECTS;
  });
  const [hasLiveDriveSync, setHasLiveDriveSync] = useState(false);
  const [firestoreSubjects, setFirestoreSubjects] = useState<AudioSubject[]>([]);
  const firestoreSubjectsRef = useRef<AudioSubject[]>([]);
  useEffect(() => {
    firestoreSubjectsRef.current = firestoreSubjects;
  }, [firestoreSubjects]);

  const subjects = useMemo(
    () => mergeDriveAndFirestoreSubjects(driveSubjects, firestoreSubjects, hasLiveDriveSync),
    [driveSubjects, firestoreSubjects, hasLiveDriveSync]
  );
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
  const [preCacheMode, setPreCacheModeState] = useState<boolean>(() =>
    readJson<boolean>('mt_audio_precache_mode_v1', false)
  );
  const [isTrackCached, setIsTrackCached] = useState<boolean>(false);
  const [cacheProgressPct, setCacheProgressPct] = useState<number>(0);
  const preCacheModeRef = useRef<boolean>(preCacheMode);
  useEffect(() => {
    preCacheModeRef.current = preCacheMode;
  }, [preCacheMode]);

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

  const metaMapRef = useRef(metaMap);
  metaMapRef.current = metaMap;
  const isBufferingRef = useRef(isBuffering);
  isBufferingRef.current = isBuffering;
  const probedDriveIdsRef = useRef<Set<string>>(new Set());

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

  // Probe missing audio metadata (duration + size) via /api/audio-meta on web without competing with active playback
  useEffect(() => {
    if (typeof window === 'undefined' || !/^https?:$/i.test(window.location.protocol)) {
      return;
    }
    let cancelled = false;
    const allEps: AudioEpisode[] = [];
    subjects.forEach((s) => s.chapters.forEach((c) => c.episodes.forEach((e) => allEps.push(e))));

    const missing = allEps.filter((ep) => {
      const driveId = extractDriveFileId(ep.audioUrl);
      if (!driveId || probedDriveIdsRef.current.has(driveId)) return false;
      const known = KNOWN_DRIVE_META[driveId];
      const cached = metaMapRef.current[ep.id];
      const hasDur = Boolean(cached?.durationSec ?? ep.durationSec ?? known?.durationSec);
      const hasSize = Boolean(cached?.sizeLabel ?? ep.fileSizeLabel ?? known?.sizeLabel);
      return !hasDur || !hasSize;
    });

    if (missing.length === 0) return;

    const timer = window.setTimeout(async () => {
      for (const ep of missing.slice(0, 8)) {
        if (cancelled) return;
        // Pause metadata probing while user's track is actively buffering so playback gets 100% bandwidth
        while (isBufferingRef.current && !cancelled) {
          await new Promise((r) => window.setTimeout(r, 1200));
        }
        if (cancelled) return;
        const driveId = extractDriveFileId(ep.audioUrl);
        if (!driveId || probedDriveIdsRef.current.has(driveId)) continue;
        probedDriveIdsRef.current.add(driveId);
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
    }, 1800);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [subjects, updateEpisodeMeta]);

  // Measure live floating rounded bottom nav bar top edge so Mini Player always floats cleanly 8px above it
  const [miniPlayerBottomPx, setMiniPlayerBottomPx] = useState<number>(88);

  // Sync body class so app layout adds safe bottom spacing when Mini Player is visible
  useEffect(() => {
    const miniVisible = Boolean(currentTrack && !isExpanded);
    document.body.classList.toggle('audio-mini-player-active', miniVisible);
    if (!miniVisible) {
      return () => {
        document.body.classList.remove('audio-mini-player-active');
      };
    }

    const updateBottomOffset = () => {
      const navEl = document.querySelector('.bottom-nav-bar') as HTMLElement | null;
      if (!navEl) {
        setMiniPlayerBottomPx(88);
        return;
      }
      const rect = navEl.getBoundingClientRect();
      const computed = window.getComputedStyle(navEl);
      if (computed.display === 'none' || rect.height <= 0) {
        setMiniPlayerBottomPx(14);
      } else {
        // Compute exact distance from viewport bottom to the top edge of the floating rounded dock + 8px gap
        const fromViewportBottom = Math.max(rect.height, window.innerHeight - rect.top);
        setMiniPlayerBottomPx(Math.ceil(fromViewportBottom) + 8);
      }
    };

    updateBottomOffset();
    const rafId = window.requestAnimationFrame(updateBottomOffset);
    window.addEventListener('resize', updateBottomOffset);

    let ro: ResizeObserver | null = null;
    const navEl = document.querySelector('.bottom-nav-bar') as HTMLElement | null;
    if (navEl && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateBottomOffset);
      ro.observe(navEl);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updateBottomOffset);
      if (ro) ro.disconnect();
      document.body.classList.remove('audio-mini-player-active');
    };
  }, [currentTrack, isExpanded]);

  // Automatic Live Google Drive Folder Sync (mount, tab switch, foreground resume, & 45s poll)
  const driveSyncInFlightRef = useRef(false);
  const lastDriveSyncTsRef = useRef(0);

  const syncFromGoogleDrive = useCallback(async (force = false) => {
    if (driveSyncInFlightRef.current) return;
    if (!force && Date.now() - lastDriveSyncTsRef.current < 8_000) return;
    driveSyncInFlightRef.current = true;
    try {
      const synced = await fetchDriveSubjectsWithFallbacks(DRIVE_AUDIO_ROOT_FOLDER_ID, true);
      if (synced.length > 0) {
        lastDriveSyncTsRef.current = Date.now();
        setDriveSubjects(synced);
        setHasLiveDriveSync(true);
        writeJson(STORAGE_KEYS.DRIVE_CACHE, synced);
        setIsLiveSynced(true);

        // If the verified admin is signed in and Drive differs from Firestore,
        // silently mirror to Firestore so all installed APKs & users receive the update instantly!
        const fbUser = auth.currentUser;
        if (fbUser && fbUser.emailVerified && isUserBootstrapAdmin(fbUser)) {
          const currentFs = firestoreSubjectsRef.current;
          for (const subj of synced) {
            const existingFs = currentFs.find(
              (f) => f.name.trim().toLowerCase() === subj.name.trim().toLowerCase()
            );
            const changed =
              !existingFs ||
              buildSubjectSyncSignature(subj) !== buildSubjectSyncSignature(existingFs);
            if (changed) {
              const safeId = slugifyId(existingFs?.id || subj.id || subj.name, 'subject');
              const docRef = doc(db, 'audio_series', safeId);
              const payload = {
                id: safeId,
                name: subj.name.trim().slice(0, 160),
                chapters: subj.chapters.slice(0, 100).map((ch, idx) => ({
                  id: slugifyId(ch.id || ch.title, `ch-${idx + 1}`),
                  chapterNumber: Math.max(1, Math.floor(Number(ch.chapterNumber) || idx + 1)),
                  title: String(ch.title || `अध्याय ${idx + 1}`).trim().slice(0, 160),
                  episodes: ch.episodes.slice(0, 200).map((ep, epIdx) => ({
                    id: slugifyId(ep.id || `${safeId}-ch${idx + 1}-ep${epIdx + 1}`, 'ep'),
                    episodeNumber: Math.max(1, Math.floor(Number(ep.episodeNumber) || epIdx + 1)),
                    title: String(ep.title || `Episode ${epIdx + 1}`).trim().slice(0, 160),
                    audioUrl: toDirectDriveAudioUrl(ep.audioUrl).slice(0, 500),
                  })),
                })),
                isPublic: true,
                sortOrder: Math.max(0, Math.min(10000, Math.floor(Number(subj.sortOrder ?? 1)))),
              };
              getDoc(docRef)
                .then((snap) =>
                  snap.exists()
                    ? updateDoc(docRef, {
                        name: payload.name,
                        chapters: payload.chapters,
                        isPublic: payload.isPublic,
                        sortOrder: payload.sortOrder,
                        updatedAt: serverTimestamp(),
                      })
                    : setDoc(docRef, {
                        ...payload,
                        createdAt: serverTimestamp(),
                        updatedAt: serverTimestamp(),
                      })
                )
                .catch(() => {
                  // Ignore silent background publish failures
                });
            }
          }
        }
      }
    } catch {
      // Keep cached/Firestore subjects cleanly if offline
    } finally {
      driveSyncInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    // Delay initial Drive sync slightly so app startup UI renders instantaneously with 0 jank
    const bootTimer = window.setTimeout(() => {
      void syncFromGoogleDrive(false);
    }, 1500);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncFromGoogleDrive(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    // Re-sync live whenever user switches to the "ऑडियो" tab
    const audioTabEl = document.getElementById('tab-audio');
    let tabObserver: MutationObserver | null = null;
    if (audioTabEl) {
      tabObserver = new MutationObserver(() => {
        if (audioTabEl.classList.contains('active')) {
          void syncFromGoogleDrive(false);
        }
      });
      tabObserver.observe(audioTabEl, { attributes: true, attributeFilter: ['class'] });
    }

    // Light periodic check every 5 minutes while app is in foreground (prevents WebView CPU spikes)
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncFromGoogleDrive(false);
      }
    }, 300_000);

    return () => {
      window.clearTimeout(bootTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(pollTimer);
      if (tabObserver) tabObserver.disconnect();
    };
  }, [syncFromGoogleDrive]);

  // Firestore Live Sync (collection: "audio_series") gated on auth readiness
  useEffect(() => {
    let unsubSnapshot: (() => void) | null = null;

    const unsubAuth = auth.onAuthStateChanged((fbUser) => {
      if (unsubSnapshot) {
        unsubSnapshot();
        unsubSnapshot = null;
      }
      if (!fbUser) {
        setFirestoreSubjects([]);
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
              setFirestoreSubjects([]);
              return;
            }
            const remoteSubjects = snapshot.docs
              .map((docSnap) =>
                normalizeSubjectDoc(docSnap.id, docSnap.data() as Record<string, unknown>)
              )
              .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));

            setFirestoreSubjects(remoteSubjects);
            if (remoteSubjects.length > 0) {
              setIsLiveSynced(true);
            }
          },
          (error) => {
            console.warn('[Audio Firestore onSnapshot fallback]:', error.message);
          }
        );
      } catch {
        // Fallback smoothly to Drive subjects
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

  const syncDriveFolderToFirestore = useCallback(
    async (folderInput?: string, options?: { requireFirestorePublish?: boolean }) => {
      const raw = String(folderInput || '').trim();
      let folderId = DRIVE_AUDIO_ROOT_FOLDER_ID;
      if (raw) {
        const folderMatch =
          raw.match(/\/folders\/([a-zA-Z0-9_-]{15,120})/) ||
          raw.match(/[?&]id=([a-zA-Z0-9_-]{15,120})/) ||
          (/^[a-zA-Z0-9_-]{15,120}$/.test(raw) ? [raw, raw] : null);
        if (!folderMatch || !folderMatch[1]) {
          throw new Error('कृपया वैध Google Drive फ़ोल्डर लिंक या फ़ोल्डर ID पेस्ट करें।');
        }
        folderId = folderMatch[1];
      }

      const synced = await fetchDriveSubjectsWithFallbacks(folderId, true);

      if (synced.length === 0) {
        throw new Error(
          'इस Google Drive फ़ोल्डर में कोई पब्लिक ऑडियो फ़ाइल नहीं मिली। कृपया फ़ोल्डर की शेयरिंग "Anyone with the link" रखें।'
        );
      }

      // Immediately apply synced Drive audio locally so pull-to-refresh ALWAYS updates the UI
      lastDriveSyncTsRef.current = Date.now();
      setDriveSubjects(synced);
      setHasLiveDriveSync(true);
      writeJson(STORAGE_KEYS.DRIVE_CACHE, synced);
      setIsLiveSynced(true);

      const requirePublish = Boolean(options?.requireFirestorePublish);
      const fbUser = auth.currentUser;
      const canMirrorToFirestore = Boolean(
        fbUser && fbUser.emailVerified && isUserBootstrapAdmin(fbUser)
      );

      if (requirePublish || canMirrorToFirestore) {
        const currentFs = firestoreSubjectsRef.current;
        for (const subj of synced) {
          const existingFs = currentFs.find(
            (f) => f.name.trim().toLowerCase() === subj.name.trim().toLowerCase()
          );
          const targetSubj = existingFs ? { ...subj, id: existingFs.id, isPublic: true } : { ...subj, isPublic: true };
          if (requirePublish) {
            await saveSubjectToFirestore(targetSubj);
          } else {
            try {
              await saveSubjectToFirestore(targetSubj);
            } catch {
              // Non-fatal during user pull-to-refresh
            }
          }
        }
      }

      let chaptersCount = 0;
      let episodesCount = 0;
      for (const subj of synced) {
        chaptersCount += subj.chapters.length;
        for (const ch of subj.chapters) {
          episodesCount += ch.episodes.length;
        }
      }
      return { subjectsCount: synced.length, chaptersCount, episodesCount };
    },
    [saveSubjectToFirestore]
  );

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

  // Sleep timer countdown (supports both Native Android Service & Web <audio>)
  useEffect(() => {
    if (sleepRemainingSec === null || !isPlaying) return;
    if (sleepRemainingSec <= 0) {
      if (hasNativeAudioBridge()) {
        window.AndroidNative?.nativeAudioPause?.();
      } else {
        audioRef.current?.pause();
      }
      setSleepTimerState('off');
      setSleepRemainingSec(null);
      return;
    }
    const timer = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          if (hasNativeAudioBridge()) {
            window.AndroidNative?.nativeAudioPause?.();
          } else {
            audioRef.current?.pause();
          }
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
    const onPopState = () => {
      setIsExpanded(false);
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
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
      if (nextQueue && nextQueue.length > 0) {
        setQueue(nextQueue);
        queueRef.current = nextQueue;
      }

      const useNative = hasNativeAudioBridge();

      if (currentTrackRef.current?.id === track.id) {
        if (audioError) {
          const savedPos = progressMapRef.current[track.id] || 0;
          setAudioError(null);
          if (useNative) {
            const directUrl = toDirectDriveAudioUrl(track.audioUrl);
            const driveId = extractDriveFileId(directUrl) || '';
            setIsBuffering(true);
            window.AndroidNative?.nativeAudioPlay?.(
              track.id,
              directUrl,
              driveId,
              `Ep ${String(track.episodeNumber).padStart(2, '0')}: ${track.title}`,
              `${track.subjectName} · ${track.chapterTitle}`,
              Math.floor(savedPos * 1000),
              speedRef.current,
              preCacheModeRef.current
            );
          } else if (audioRef.current) {
            webRetryCountRef.current = 0;
            sourcesRef.current = buildStreamingSources(track.audioUrl);
            loadSourceAtIndex(audioRef.current, 0, savedPos);
          }
          return;
        }
        if (useNative) {
          if (isPlaying) {
            window.AndroidNative?.nativeAudioPause?.();
          } else {
            window.AndroidNative?.nativeAudioResume?.();
          }
        } else if (audioRef.current) {
          if (!audioRef.current.paused) {
            audioRef.current.pause();
          } else {
            setAudioError(null);
            audioRef.current.play().catch(() => setIsPlaying(false));
          }
        }
        return;
      }

      const directUrl = toDirectDriveAudioUrl(track.audioUrl);
      const savedPos = progressMapRef.current[track.id] || 0;
      const knownMeta = getEpisodeMeta(track);
      lastSavedSecRef.current = savedPos;
      lastRenderedSecRef.current = Math.floor(savedPos);
      webRetryCountRef.current = 0;

      const activeObj: ActiveTrack = { ...track, audioUrl: directUrl };
      currentTrackRef.current = activeObj;
      setCurrentTrack(activeObj);
      setCurrentTime(savedPos);
      setDuration(knownMeta.durationSec || 0);
      setAudioError(null);
      setIsTrackCached(false);
      setCacheProgressPct(0);

      if (useNative) {
        const driveId = extractDriveFileId(directUrl) || '';
        setIsBuffering(true);
        setIsPlaying(false);
        window.AndroidNative?.nativeAudioPlay?.(
          activeObj.id,
          directUrl,
          driveId,
          `Ep ${String(activeObj.episodeNumber).padStart(2, '0')}: ${activeObj.title}`,
          `${activeObj.subjectName} · ${activeObj.chapterTitle}`,
          Math.floor(savedPos * 1000),
          speedRef.current,
          preCacheModeRef.current
        );
      } else if (audioRef.current) {
        sourcesRef.current = buildStreamingSources(directUrl);
        sourceIdxRef.current = 0;
        loadSourceAtIndex(audioRef.current, 0, savedPos);
      }
    },
    [audioError, getEpisodeMeta, isPlaying, loadSourceAtIndex]
  );

  const playEpisodeRef = useRef(playEpisode);
  useEffect(() => {
    playEpisodeRef.current = playEpisode;
  }, [playEpisode]);

  const retryPlayback = useCallback(() => {
    const track = currentTrackRef.current;
    if (!track) return;
    const resumePos = currentTime || progressMapRef.current[track.id] || 0;
    setAudioError(null);
    if (hasNativeAudioBridge()) {
      const directUrl = toDirectDriveAudioUrl(track.audioUrl);
      const driveId = extractDriveFileId(directUrl) || '';
      setIsBuffering(true);
      window.AndroidNative?.nativeAudioPlay?.(
        track.id,
        directUrl,
        driveId,
        `Ep ${String(track.episodeNumber).padStart(2, '0')}: ${track.title}`,
        `${track.subjectName} · ${track.chapterTitle}`,
        Math.floor(resumePos * 1000),
        speedRef.current,
        true // On manual retry, pre-cache resiliently so weak network plays smoothly without dropping!
      );
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    webRetryCountRef.current = 0;
    sourcesRef.current = buildStreamingSources(track.audioUrl);
    loadSourceAtIndex(audio, 0, audio.currentTime || resumePos);
  }, [currentTime, loadSourceAtIndex]);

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
    if (currentTime > 5) {
      if (hasNativeAudioBridge()) {
        window.AndroidNative?.nativeAudioSeek?.(0);
      } else if (audioRef.current) {
        audioRef.current.currentTime = 0;
      }
      setCurrentTime(0);
      lastRenderedSecRef.current = 0;
      return;
    }
    const idx = q.findIndex((item) => item.id === track.id);
    if (idx > 0) {
      playEpisodeRef.current(q[idx - 1], q);
    }
  }, [currentTime]);

  const togglePlayPause = useCallback(() => {
    const track = currentTrackRef.current;
    if (!track) return;
    if (audioError) {
      retryPlayback();
      return;
    }
    if (hasNativeAudioBridge()) {
      if (isPlaying) {
        window.AndroidNative?.nativeAudioPause?.();
      } else {
        setAudioError(null);
        window.AndroidNative?.nativeAudioResume?.();
      }
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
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
  }, [audioError, isPlaying, retryPlayback]);

  const seekTo = useCallback(
    (sec: number) => {
      const audio = audioRef.current;
      const knownDur =
        !hasNativeAudioBridge() && audio && Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : duration;
      const clamped = Math.max(0, knownDur > 0 ? Math.min(sec, knownDur) : sec);
      if (hasNativeAudioBridge()) {
        window.AndroidNative?.nativeAudioSeek?.(Math.floor(clamped * 1000));
      } else if (audio) {
        try {
          if (audio.readyState >= 1) {
            audio.currentTime = clamped;
          }
        } catch {
          // Ignore seek before metadata ready
        }
      }
      lastRenderedSecRef.current = Math.floor(clamped);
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
      const useNative = hasNativeAudioBridge();
      const maxDur =
        !useNative && audio && Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : duration;
      const baseTime =
        !useNative && audio && Number.isFinite(audio.currentTime) ? audio.currentTime : currentTime;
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
    if (hasNativeAudioBridge()) {
      window.AndroidNative?.nativeAudioSetSpeed?.(next);
    } else if (audioRef.current) {
      audioRef.current.playbackRate = next;
    }
  }, [speed]);

  const togglePreCacheMode = useCallback(() => {
    setPreCacheModeState((prev) => {
      const next = !prev;
      preCacheModeRef.current = next;
      writeJson('mt_audio_precache_mode_v1', next);
      return next;
    });
  }, []);

  const closePlayer = useCallback(() => {
    loadTokenRef.current += 1;
    const track = currentTrackRef.current;
    if (track && currentTime > 0) {
      persistProgress(track.id, currentTime);
    }
    if (hasNativeAudioBridge()) {
      window.AndroidNative?.nativeAudioStop?.();
    } else {
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      try {
        window.AndroidNative?.notifyAudioPlaybackState?.(false, '', '');
      } catch {
        // Ignore outside Android WebView
      }
    }
    currentTrackRef.current = null;
    setIsPlaying(false);
    setIsBuffering(false);
    setAudioError(null);
    setIsExpanded(false);
    setCurrentTrack(null);
    setIsTrackCached(false);
    setCacheProgressPct(0);
    setSleepTimerState('off');
    setSleepRemainingSec(null);
  }, [currentTime, persistProgress]);

  // Native Android Background Audio Service Event Receiver
  useEffect(() => {
    if (!hasNativeAudioBridge()) return;

    window.onNativeAudioEvent = (payloadJson: string) => {
      try {
        const evt = JSON.parse(payloadJson) as {
          type?: string;
          trackId?: string;
          playing?: boolean;
          buffering?: boolean;
          currentTime?: number;
          duration?: number;
          cached?: boolean;
          cacheProgress?: number;
          message?: string;
        };
        const type = evt.type || '';
        const track = currentTrackRef.current;

        if (typeof evt.cached === 'boolean') {
          setIsTrackCached(evt.cached);
        }
        if (typeof evt.cacheProgress === 'number') {
          setCacheProgressPct(evt.cacheProgress);
        }
        if (typeof evt.duration === 'number' && evt.duration > 0) {
          setDuration(evt.duration);
          if (track) {
            updateEpisodeMeta(track.id, { durationSec: Math.round(evt.duration) });
          }
        }
        if (typeof evt.currentTime === 'number' && evt.currentTime >= 0) {
          const wholeSec = Math.floor(evt.currentTime);
          if (wholeSec !== lastRenderedSecRef.current) {
            lastRenderedSecRef.current = wholeSec;
            setCurrentTime(evt.currentTime);
          }
          if (track && evt.currentTime > 0) {
            if (Math.abs(evt.currentTime - lastSavedSecRef.current) >= 5) {
              lastSavedSecRef.current = evt.currentTime;
              persistProgress(track.id, evt.currentTime);
            }
            if (evt.duration && evt.duration > 0 && evt.currentTime / evt.duration >= 0.9) {
              markCompletedAuto(track.id);
            }
          }
        }

        if (type === 'playing') {
          setIsPlaying(true);
          setIsBuffering(false);
          setAudioError(null);
        } else if (type === 'buffering' || type === 'cache_progress') {
          setIsBuffering(true);
          setAudioError(null);
        } else if (type === 'paused') {
          setIsPlaying(false);
          setIsBuffering(false);
          if (track && typeof evt.currentTime === 'number' && evt.currentTime > 0) {
            persistProgress(track.id, evt.currentTime);
          }
        } else if (type === 'ended') {
          setIsPlaying(false);
          setIsBuffering(false);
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
        } else if (type === 'next') {
          const q = queueRef.current;
          if (track && q.length > 0) {
            const idx = q.findIndex((item) => item.id === track.id);
            if (idx >= 0 && idx + 1 < q.length) {
              playEpisodeRef.current(q[idx + 1], q);
            }
          }
        } else if (type === 'prev') {
          const q = queueRef.current;
          if (track && q.length > 0) {
            const idx = q.findIndex((item) => item.id === track.id);
            if (idx > 0) {
              playEpisodeRef.current(q[idx - 1], q);
            }
          }
        } else if (type === 'closed') {
          currentTrackRef.current = null;
          setIsPlaying(false);
          setIsBuffering(false);
          setIsExpanded(false);
          setCurrentTrack(null);
        } else if (type === 'error') {
          setIsPlaying(false);
          setIsBuffering(false);
          setAudioError(
            evt.message ||
              'ऑडियो स्ट्रीम लोड नहीं हो सका। कृपया इंटरनेट कनेक्शन जांचें या "पुनः प्रयास" दबाएं।'
          );
        } else if (type === 'state') {
          if (typeof evt.playing === 'boolean') setIsPlaying(evt.playing);
          if (typeof evt.buffering === 'boolean') setIsBuffering(evt.buffering);
        }
      } catch {
        // Ignore malformed native payload
      }
    };

    return () => {
      delete window.onNativeAudioEvent;
    };
  }, [markCompletedAuto, persistProgress, updateEpisodeMeta]);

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

    let stallWatchdogTimer: number | null = null;
    const clearStallWatchdog = () => {
      if (stallWatchdogTimer !== null) {
        window.clearTimeout(stallWatchdogTimer);
        stallWatchdogTimer = null;
      }
    };

    const armStallWatchdog = () => {
      clearStallWatchdog();
      const track = currentTrackRef.current;
      if (!track || audio.paused) return;
      const stalledAtTime = audio.currentTime || 0;
      stallWatchdogTimer = window.setTimeout(() => {
        stallWatchdogTimer = null;
        const activeTrack = currentTrackRef.current;
        if (!activeTrack || activeTrack.id !== track.id || audio.paused) return;
        // If playback hasn't progressed after 8.5s of buffering/stalling, nudge or reconnect cleanly
        if (Math.abs((audio.currentTime || 0) - stalledAtTime) < 0.25 && audio.readyState < 3) {
          if (webRetryCountRef.current < 3) {
            webRetryCountRef.current += 1;
            const resumePos = audio.currentTime || progressMapRef.current[activeTrack.id] || 0;
            const nextIdx =
              sourceIdxRef.current + 1 < sourcesRef.current.length ? sourceIdxRef.current + 1 : 0;
            loadSourceAtIndex(audio, nextIdx, resumePos);
          }
        }
      }, 8500);
    };

    const onCanPlay = () => {
      clearStallWatchdog();
      setIsBuffering(false);
      setAudioError(null);
    };

    const onPlaying = () => {
      clearStallWatchdog();
      webRetryCountRef.current = 0;
      setIsPlaying(true);
      setIsBuffering(false);
      setAudioError(null);
    };

    const onWaiting = () => {
      if (currentTrackRef.current) {
        setIsBuffering(true);
        armStallWatchdog();
      }
    };

    const onStalled = () => {
      if (currentTrackRef.current && !audio.paused) {
        setIsBuffering(true);
        armStallWatchdog();
      }
    };

    const onPause = () => {
      clearStallWatchdog();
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
      const wholeSec = Math.floor(time);
      // Throttle React context updates to 1x/sec (eliminates 4-10x/sec WebView re-render lag!)
      if (wholeSec !== lastRenderedSecRef.current) {
        lastRenderedSecRef.current = wholeSec;
        setCurrentTime(time);
      }
      if (dur > 0 && Math.abs(dur - duration) > 1) {
        setDuration(dur);
      }

      const track = currentTrackRef.current;
      if (track && time > 0) {
        if (Math.abs(time - lastSavedSecRef.current) >= 5) {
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
      const resumePos = audio.currentTime || progressMapRef.current[track.id] || 0;
      const nextIdx = sourceIdxRef.current + 1;
      if (nextIdx < sourcesRef.current.length) {
        loadSourceAtIndex(audio, nextIdx, resumePos);
      } else if (webRetryCountRef.current < 3) {
        // Automatic silent reconnect on mid-stream Google Drive TCP drop
        webRetryCountRef.current += 1;
        setIsBuffering(true);
        window.setTimeout(() => {
          if (currentTrackRef.current?.id === track.id) {
            sourcesRef.current = buildStreamingSources(track.audioUrl);
            loadSourceAtIndex(audio, 0, resumePos);
          }
        }, 900 * webRetryCountRef.current);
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
      clearStallWatchdog();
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

  // Background / Lock Screen MediaSession Controls (Web fallback when Native Android Service isn't handling it)
  useEffect(() => {
    if (!currentTrack || hasNativeAudioBridge()) return;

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
    if (
      hasNativeAudioBridge() ||
      !('mediaSession' in navigator) ||
      !currentTrack ||
      !duration ||
      !Number.isFinite(duration)
    ) {
      return;
    }
    const now = Date.now();
    if (now - lastMediaPosSyncRef.current < 4000) return;
    lastMediaPosSyncRef.current = now;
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
        syncDriveFolderToFirestore,
      }}
    >
      {children}
      <audio ref={audioRef} preload={currentTrack ? 'auto' : 'metadata'} playsInline />

      {/* =================================================================
          FLOATING ROUNDED iOS LIQUID GLASS MINI PLAYER (Matched to Bottom Dock)
         ================================================================= */}
      {currentTrack && !isExpanded && (
        <div
          className="mt-audio-mini-player fixed left-3 right-3 z-[950] mx-auto max-w-[520px] overflow-hidden rounded-[24px]"
          style={{ bottom: `${miniPlayerBottomPx}px` }}
          role="region"
          aria-label="ऑडियो मिनी प्लेयर"
        >
          {/* Slim Top Edge Progress Track */}
          <div className="mt-audio-mini-track h-[3px] w-full">
            <div
              className={`mt-audio-mini-progress h-full transition-[width] duration-200 ${
                isBuffering ? 'animate-pulse opacity-75' : ''
              }`}
              style={{ width: `${seekPercent}%` }}
            />
          </div>

          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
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
                <p className="mt-audio-mini-sub truncate text-[11px] font-semibold">
                  {currentTrack.subjectName} · {currentTrack.chapterTitle}
                </p>
                <p className="mt-audio-mini-title mt-0.5 line-clamp-2 text-[13.5px] font-semibold leading-snug">
                  Ep {String(currentTrack.episodeNumber).padStart(2, '0')}: {currentTrack.title}
                </p>
              </div>
            </button>

            {/* Clean Essential Controls: Play/Pause, Next (or +10s), Close */}
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={togglePlayPause}
                className="mt-audio-mini-play-btn flex h-10 w-10 items-center justify-center rounded-full active:scale-95"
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
                  className="mt-audio-mini-circle-btn flex h-10 w-10 items-center justify-center rounded-full active:scale-95"
                  aria-label="अगला एपिसोड"
                  title="अगला एपिसोड"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => skipBy(10)}
                  className="mt-audio-mini-circle-btn flex h-10 w-10 items-center justify-center rounded-full active:scale-95"
                  aria-label="10 सेकंड आगे"
                  title="+10s"
                >
                  <RotateCw className="h-4 w-4" />
                </button>
              )}

              <button
                type="button"
                onClick={closePlayer}
                className="mt-audio-mini-close-btn flex h-9 w-9 items-center justify-center rounded-full active:scale-95"
                aria-label="प्लेयर बंद करें"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================
          FULL-SCREEN AUDIO PLAYER (iOS Liquid Glass · Background Ready)
         ================================================================= */}
      {currentTrack && isExpanded && (
        <div
          className="fixed inset-0 z-[1300] flex flex-col overflow-y-auto text-[var(--text-main)]"
          style={{
            background: 'var(--bg-gradient)',
            paddingTop: 'max(14px, env(safe-area-inset-top, 14px))',
            paddingBottom: 'max(20px, env(safe-area-inset-bottom, 20px))',
          }}
          role="dialog"
          aria-modal="true"
          aria-label="ऑडियो प्लेयर"
        >
          <div className="relative mx-auto flex min-h-full w-full max-w-md flex-col justify-between gap-4 px-5 py-1">
            {/* Clean Top Bar: Minimize left + Save right */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                className="mt-audio-glass-surface inline-flex h-10 w-10 items-center justify-center rounded-full active:scale-95"
                aria-label="मिनी प्लेयर में जाएं"
              >
                <ChevronDown className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={() => toggleBookmark(currentTrack.id)}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-4 text-xs font-semibold transition-transform active:scale-95 ${
                  bookmarkedIds.includes(currentTrack.id)
                    ? 'border-amber-300 bg-amber-50/90 text-amber-700 dark:border-amber-400/40 dark:bg-amber-500/20 dark:text-amber-300'
                    : 'mt-audio-glass-surface'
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
                <div className="mt-1 flex items-center justify-between text-xs font-semibold tabular-nums text-[var(--text-muted)]">
                  <span>{formatTime(currentTime)}</span>
                  <span className="text-[11px] font-semibold text-[var(--primary)]">
                    {isBuffering
                      ? cacheProgressPct > 0 && cacheProgressPct < 100
                        ? `स्मार्ट बफ़र ${cacheProgressPct}%...`
                        : 'बफ़रिंग...'
                      : isTrackCached
                        ? `${seekPercent}% · कैश तैयार`
                        : `${seekPercent}%`}
                  </span>
                  <span>{formatTime(effectiveDuration)}</span>
                </div>
              </div>

              {/* Strictly Symmetric Transport Row: Dead-Center Play/Pause */}
              <div className="grid grid-cols-[1fr_auto_1fr] items-center">
                <div className="flex items-center justify-end gap-3 sm:gap-3.5">
                  <button
                    type="button"
                    onClick={playPreviousTrack}
                    disabled={!hasPrev && currentTime <= 5}
                    className="mt-audio-glass-surface flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-35 active:scale-95"
                    aria-label="पिछला एपिसोड"
                  >
                    <SkipBack className="h-[18px] w-[18px]" />
                  </button>

                  <button
                    type="button"
                    onClick={() => skipBy(-10)}
                    className="mt-audio-glass-surface flex h-11 w-11 flex-col items-center justify-center rounded-full active:scale-95"
                    aria-label="10 सेकंड पीछे"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span className="mt-0.5 text-[9.5px] font-bold leading-none">-10s</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={togglePlayPause}
                  className="mx-3.5 flex h-[64px] w-[64px] shrink-0 items-center justify-center rounded-full bg-blue-600 text-white shadow-[0_10px_28px_rgba(37,99,235,0.42)] transition-transform active:scale-95 sm:mx-4 dark:bg-blue-500"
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

                <div className="flex items-center justify-start gap-3 sm:gap-3.5">
                  <button
                    type="button"
                    onClick={() => skipBy(10)}
                    className="mt-audio-glass-surface flex h-11 w-11 flex-col items-center justify-center rounded-full active:scale-95"
                    aria-label="10 सेकंड आगे"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    <span className="mt-0.5 text-[9.5px] font-bold leading-none">+10s</span>
                  </button>

                  <button
                    type="button"
                    onClick={playNextTrack}
                    disabled={!hasNext}
                    className="mt-audio-glass-surface flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-35 active:scale-95"
                    aria-label="अगला एपिसोड"
                  >
                    <SkipForward className="h-[18px] w-[18px]" />
                  </button>
                </div>
              </div>

              {/* Bottom Liquid Glass Pill: Speed, Smooth Buffer (Low-Network), & Sleep Timer */}
              <div className="space-y-2">
                <div className="mt-audio-glass-surface flex items-center justify-between gap-1 rounded-full p-1.5">
                  <button
                    type="button"
                    onClick={cycleSpeed}
                    className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1 rounded-full px-2.5 text-xs font-semibold tabular-nums transition-transform active:scale-95 ${
                      speed !== 1
                        ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                        : 'text-[var(--text-secondary)]'
                    }`}
                    aria-label="प्लेबैक स्पीड बदलें"
                  >
                    <Gauge className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    <span className="whitespace-nowrap">{speed}x</span>
                  </button>

                  <div className="h-5 w-[1px] shrink-0 bg-slate-300/60 dark:bg-white/15" aria-hidden="true" />

                  <button
                    type="button"
                    onClick={togglePreCacheMode}
                    className={`inline-flex min-h-[40px] flex-[1.35] items-center justify-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold transition-transform active:scale-95 ${
                      preCacheMode
                        ? 'bg-emerald-500/18 text-emerald-700 dark:text-emerald-300'
                        : 'text-[var(--text-secondary)]'
                    }`}
                    aria-label="कम नेटवर्क स्मार्ट बफ़र मोड"
                    title="कमज़ोर नेटवर्क पर बिना रुके ऑडियो चलाने के लिए पहले स्मार्ट कैश करें"
                  >
                    <span className="whitespace-nowrap">
                      {preCacheMode ? 'स्मार्ट बफ़र: ON' : 'स्मार्ट स्ट्रीम'}
                    </span>
                  </button>

                  <div className="h-5 w-[1px] shrink-0 bg-slate-300/60 dark:bg-white/15" aria-hidden="true" />

                  <label className="inline-flex min-h-[40px] flex-1 cursor-pointer items-center justify-center gap-1 rounded-full px-2 text-xs text-[var(--text-secondary)]">
                    <Clock className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    <select
                      value={sleepTimer}
                      onChange={(e) => setSleepTimer(e.target.value as SleepTimerMode)}
                      aria-label="स्लीप टाइमर"
                      className="bg-transparent text-xs font-semibold text-[var(--text-main)] focus:outline-none"
                    >
                      <option value="off" className="bg-white text-slate-900 dark:bg-zinc-900 dark:text-white">
                        Sleep
                      </option>
                      <option value="15" className="bg-white text-slate-900 dark:bg-zinc-900 dark:text-white">
                        15m
                      </option>
                      <option value="30" className="bg-white text-slate-900 dark:bg-zinc-900 dark:text-white">
                        30m
                      </option>
                      <option value="45" className="bg-white text-slate-900 dark:bg-zinc-900 dark:text-white">
                        45m
                      </option>
                      <option value="end_of_episode" className="bg-white text-slate-900 dark:bg-zinc-900 dark:text-white">
                        End Ep
                      </option>
                    </select>
                  </label>
                </div>

                {sleepRemainingSec !== null && (
                  <p className="text-center text-[11px] font-semibold tabular-nums text-amber-600 dark:text-amber-300">
                    Sleep Timer शेष: {formatTime(sleepRemainingSec)}
                  </p>
                )}
                {sleepTimer === 'end_of_episode' && (
                  <p className="text-center text-[11px] font-semibold text-amber-600 dark:text-amber-300">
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
  const {
    subjects,
    saveSubjectToFirestore,
    deleteSubjectFromFirestore,
    syncDriveFolderToFirestore,
  } = useAudioPlayer();

  const [driveFolderInput, setDriveFolderInput] = useState(
    `https://drive.google.com/drive/folders/${DRIVE_AUDIO_ROOT_FOLDER_ID}`
  );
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

  const handleDriveFolderSyncToFirestore = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const summary = await syncDriveFolderToFirestore(driveFolderInput, {
        requireFirestorePublish: true,
      });
      setFeedback({
        type: 'ok',
        text: `Google Drive से सीधे ${summary.subjectsCount} विषय, ${summary.chaptersCount} अध्याय और ${summary.episodesCount} एपिसोड सीरीज़-वार Firebase (audio_series) में लाइव पब्लिश हो गए!`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Google Drive से Firestore सिंक विफल रहा।',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSeedInitial = async () => {
    await handleDriveFolderSyncToFirestore();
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

          {/* 1-Click Automatic Google Drive Folder -> Firebase Firestore Live Publish */}
          <div className="space-y-2.5 rounded-2xl border border-blue-200 bg-blue-50/70 p-3.5 dark:border-blue-400/30 dark:bg-blue-500/10">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-blue-700 dark:text-blue-300">
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>Google Drive से सीधे Firebase में लाइव पब्लिश करें</span>
              </div>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-600 dark:text-zinc-300">
              मैनुअल भरने की ज़रूरत नहीं — Drive फ़ोल्डर में मौजूद सभी विषय, अध्याय के नाम और पार्ट्स सीरीज़-वार कॉपी होकर सीधे Firestore में सभी यूज़र्स के लिए लाइव हो जाएंगे।
            </p>
            <input
              type="text"
              value={driveFolderInput}
              onChange={(e) => setDriveFolderInput(e.target.value)}
              placeholder="Google Drive फ़ोल्डर लिंक पेस्ट करें"
              className="w-full rounded-xl border border-blue-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none dark:border-white/15 dark:bg-black/70 dark:text-white dark:placeholder-zinc-500"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDriveFolderSyncToFirestore()}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-blue-700 active:scale-[0.99] disabled:opacity-55"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>
                {busy
                  ? 'Google Drive स्कैन व Firestore में पब्लिश हो रहा है...'
                  : 'Drive से कॉपी कर Firestore में लाइव पब्लिश करें'}
              </span>
            </button>
          </div>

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
                मैनुअल ऑडियो एपिसोड जोड़ें (वैकल्पिक)
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSeedInitial()}
                className="text-[11px] font-semibold text-blue-600 hover:underline disabled:opacity-50 dark:text-blue-400"
              >
                Drive से सिंक करें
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
      className={`group relative cursor-pointer overflow-hidden rounded-[22px] p-4 transition-transform duration-150 active:scale-[0.99] ${
        active ? 'mt-audio-glass-surface-active' : 'mt-audio-glass-surface'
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
    getEpisodeMeta,
    registerTabBackHandler,
    syncDriveFolderToFirestore,
  } = useAudioPlayer();

  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Pull-to-Refresh state
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshStatus, setRefreshStatus] = useState<string | null>(null);
  const pullStartYRef = useRef<number | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const showRefreshStatus = useCallback((msg: string) => {
    setRefreshStatus(msg);
    if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      setRefreshStatus(null);
    }, 3500);
  }, []);

  const handlePullRefresh = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setPullDistance(56);
    setRefreshStatus(null);
    const prevEpisodesCount = subjects.reduce(
      (acc, s) => acc + s.chapters.reduce((cAcc, c) => cAcc + c.episodes.length, 0),
      0
    );
    const prevChaptersCount = subjects.reduce((acc, s) => acc + s.chapters.length, 0);

    try {
      const summary = await syncDriveFolderToFirestore(DRIVE_AUDIO_ROOT_FOLDER_ID, {
        requireFirestorePublish: false,
      });
      const newEpisodes = Math.max(0, summary.episodesCount - prevEpisodesCount);
      const newChapters = Math.max(0, summary.chaptersCount - prevChaptersCount);
      if (newEpisodes > 0 || newChapters > 0) {
        showRefreshStatus(
          `✅ सिंक पूर्ण: ${newChapters > 0 ? `${newChapters} नए अध्याय, ` : ''}${newEpisodes} नए ऑडियो जोड़े गए`
        );
      } else {
        showRefreshStatus('✓ कोई नया ऑडियो नहीं मिला — सभी अध्याय अप-टू-डेट हैं');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'सिंक करने में समस्या आई';
      showRefreshStatus(`⚠️ ${msg}`);
    } finally {
      setIsRefreshing(false);
      setPullDistance(0);
    }
  }, [isRefreshing, subjects, syncDriveFolderToFirestore, showRefreshStatus]);

  const handleTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (isRefreshing) return;
    if (window.scrollY <= 2 && e.touches.length === 1) {
      pullStartYRef.current = e.touches[0].clientY;
    } else {
      pullStartYRef.current = null;
    }
  }, [isRefreshing]);

  const handleTouchMove = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (isRefreshing || pullStartYRef.current === null) return;
    if (window.scrollY > 2) {
      pullStartYRef.current = null;
      setPullDistance(0);
      return;
    }
    const delta = e.touches[0].clientY - pullStartYRef.current;
    if (delta > 0) {
      setPullDistance(Math.min(90, delta * 0.45));
    } else {
      setPullDistance(0);
    }
  }, [isRefreshing]);

  const handleTouchEnd = useCallback(() => {
    if (pullStartYRef.current === null) return;
    pullStartYRef.current = null;
    if (pullDistance >= 52 && !isRefreshing) {
      void handlePullRefresh();
    } else {
      setPullDistance(0);
    }
  }, [pullDistance, isRefreshing, handlePullRefresh]);

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === selectedSubjectId) || null,
    [subjects, selectedSubjectId]
  );
  const selectedChapter = useMemo(
    () => selectedSubject?.chapters.find((c) => c.id === selectedChapterId) || null,
    [selectedSubject, selectedChapterId]
  );

  // Register hardware Back handler for Audio Tab drill-down
  useEffect(() => {
    registerTabBackHandler(() => {
      const audioSection = document.getElementById('tab-audio');
      const isAudioTabActive = Boolean(audioSection && audioSection.classList.contains('active'));
      if (!isAudioTabActive) return false;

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
    registerTabBackHandler,
    searchQuery,
    selectedChapterId,
    selectedSubjectId,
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
    if (!q) return [];
    return allTracks.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        String(item.episodeNumber).includes(q) ||
        item.chapterTitle.toLowerCase().includes(q) ||
        item.subjectName.toLowerCase().includes(q)
    );
  }, [allTracks, searchQuery]);

  const isFiltering = searchQuery.trim() !== '';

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
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="min-h-[calc(100vh-120px)] bg-transparent px-1 pt-2 pb-44 text-[var(--text-main)]"
    >
      {/* Pull-to-Refresh Circular Spinner Indicator */}
      {(pullDistance > 8 || isRefreshing) && (
        <div
          className="flex flex-col items-center justify-center overflow-hidden transition-all duration-150"
          style={{ height: `${isRefreshing ? 56 : Math.max(24, pullDistance)}px` }}
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white shadow-sm dark:border-white/15 dark:bg-zinc-900">
            <svg
              className={`h-5 w-5 text-blue-600 dark:text-blue-400 ${isRefreshing ? 'animate-spin' : ''}`}
              style={!isRefreshing ? { transform: `rotate(${Math.min(360, pullDistance * 4)}deg)` } : undefined}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 12a9 9 0 1 1-6.219-8.56" />
            </svg>
          </div>
          <span className="mt-1 text-[11px] font-bold text-slate-500 dark:text-zinc-400">
            {isRefreshing
              ? 'Google Drive व Firebase से सिंक हो रहा है...'
              : pullDistance >= 52
                ? 'रीफ्रेश करने के लिए छोड़ें'
                : 'रीफ्रेश करने के लिए नीचे खींचें'}
          </span>
        </div>
      )}

      {/* Refresh Status Feedback Pill */}
      {refreshStatus && !isRefreshing && (
        <div className="mb-3 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-center text-xs font-bold text-blue-800 dark:border-blue-500/30 dark:bg-blue-950/50 dark:text-blue-200">
          {refreshStatus}
        </div>
      )}

      {/* Instant Search Bar — Only on Level 1 (Subjects screen) */}
      {!selectedSubject && !selectedChapter && (
        <div className="mt-audio-glass-surface mb-4 flex min-h-[48px] items-center gap-2.5 rounded-2xl px-3.5 focus-within:border-[var(--primary)]">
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
      )}

      {/* Search Results View */}
      {isFiltering && (
        <div className="space-y-3">
          {filteredTracks.length === 0 ? (
            <div className="mt-audio-glass-surface rounded-[22px] px-6 py-12 text-center">
              <Headphones className="mx-auto mb-3 h-9 w-9 text-slate-300 dark:text-zinc-600" />
              <p className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                कोई एपिसोड नहीं मिला
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-zinc-500">
                दूसरा कीवर्ड या एपिसोड नंबर आज़माएं।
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
                className="mt-audio-glass-surface flex w-full items-center justify-between gap-4 rounded-[22px] p-4 text-left transition-transform duration-150 active:scale-[0.99]"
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
                className="mt-audio-glass-surface flex w-full items-center justify-between gap-3.5 rounded-[22px] p-4 text-left transition-transform duration-150 active:scale-[0.99]"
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
              <div className="mt-audio-glass-surface mb-4 flex items-center gap-3.5 rounded-[22px] p-4">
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
    </div>
  );
};

// ==========================================
// 11. SETTINGS TAB PORTAL: SAVED AUDIO EPISODES
// ==========================================
export const SettingsSavedAudioSection: React.FC = () => {
  const { subjects, bookmarkedIds } = useAudioPlayer();
  const [expanded, setExpanded] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);

  const isAdmin = Boolean(
    isUserBootstrapAdmin(auth.currentUser) ||
      (typeof window !== 'undefined' && localStorage.getItem('mt_admin_mode') === 'true')
  );

  const savedTracks: ActiveTrack[] = useMemo(() => {
    const list: ActiveTrack[] = [];
    subjects.forEach((subj) => {
      subj.chapters.forEach((chap) => {
        chap.episodes.forEach((ep) => {
          if (bookmarkedIds.includes(ep.id)) {
            list.push({
              ...ep,
              subjectId: subj.id,
              subjectName: subj.name,
              chapterId: chap.id,
              chapterTitle: chap.title,
            });
          }
        });
      });
    });
    return list;
  }, [subjects, bookmarkedIds]);

  return (
    <div className="mb-3.5 space-y-2.5 text-slate-900 dark:text-white">
      <div className="mt-audio-glass-surface overflow-hidden rounded-[22px]">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition active:scale-[0.99]"
          aria-expanded={expanded}
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
              <Bookmark
                className={`h-5 w-5 ${savedTracks.length > 0 ? 'fill-amber-500 dark:fill-amber-300' : ''}`}
              />
            </div>
            <div className="min-w-0">
              <div className="text-[14.5px] font-extrabold text-slate-900 dark:text-white">
                सहेजे गए ऑडियो (Saved Audio)
              </div>
              <div className="mt-0.5 text-xs font-medium text-slate-500 dark:text-zinc-400">
                {savedTracks.length > 0
                  ? `${savedTracks.length} सहेजे गए एपिसोड · टैप करके सुनें`
                  : 'अभी कोई ऑडियो एपिसोड सहेजा नहीं गया'}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold tabular-nums text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
              {savedTracks.length}
            </span>
            <ChevronDown
              className={`h-4 w-4 text-slate-400 transition-transform duration-200 dark:text-zinc-400 ${
                expanded ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>

        {expanded && (
          <div className="border-t border-slate-100 px-3.5 pt-3 pb-3.5 dark:border-white/10">
            {savedTracks.length === 0 ? (
              <div className="rounded-xl bg-slate-50 px-4 py-6 text-center dark:bg-white/[0.04]">
                <Headphones className="mx-auto mb-2 h-7 w-7 text-slate-300 dark:text-zinc-600" />
                <p className="text-xs font-bold text-slate-700 dark:text-zinc-200">
                  अभी कोई एपिसोड Saved नहीं है
                </p>
                <p className="mt-1 text-[11.5px] text-slate-500 dark:text-zinc-400">
                  ऑडियो टैब या प्लेयर में Save आइकन दबाकर यहाँ सहेजें।
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {savedTracks.map((track) => (
                  <EpisodeRowCard
                    key={track.id}
                    track={track}
                    trackQueue={savedTracks}
                    showContextLabel
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {isAdmin && (
        <button
          type="button"
          onClick={() => setAdminOpen(true)}
          className="flex w-full items-center justify-between gap-3 rounded-2xl border border-blue-200/80 bg-blue-50/70 px-4 py-3 text-left transition active:scale-[0.99] dark:border-blue-400/25 dark:bg-blue-500/10"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600/12 text-blue-600 dark:bg-blue-400/20 dark:text-blue-300">
              <Settings2 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[13.5px] font-bold text-blue-800 dark:text-blue-200">
                ऑडियो लेक्चर एडमिन मैनेजर
              </div>
              <div className="text-[11.5px] font-medium text-blue-600/85 dark:text-blue-300/80">
                नया विषय/अध्याय जोड़ें व Google Drive लिंक कन्वर्ट करें
              </div>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-blue-500 dark:text-blue-300" />
        </button>
      )}

      <AdminAudioManagerModal open={adminOpen} onClose={() => setAdminOpen(false)} />
    </div>
  );
};
