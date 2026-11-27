import React, { useCallback, useEffect, useState } from 'react';
import { Download, CheckCircle2, AlertTriangle, Smartphone, X, RefreshCw } from 'lucide-react';

const GITHUB_REPO =
  (import.meta.env.VITE_GITHUB_REPO as string | undefined)?.trim() ||
  'revantram/meri-taiyari-mcq-prep';
const DEFAULT_APK_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/MeriTaiyari_MCQ_Prep.apk`;
const GITHUB_LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
const DEFAULT_VERSION = 'v6.0.0';

type DownloadState = 'idle' | 'downloading' | 'complete' | 'error';

interface AndroidBridge {
  downloadAndInstallApk?: (url: string, versionName: string) => void;
}

declare global {
  interface Window {
    AndroidNative?: AndroidBridge;
    AndroidInterface?: AndroidBridge;
    onUpdateDownloadProgress?: (percent: number, curBytes: number, totBytes: number) => void;
    onUpdateDownloadComplete?: (filePath: string) => void;
    onUpdateDownloadError?: (errMsg: string) => void;
  }
}

function formatMb(bytes: number): string {
  if (!bytes || bytes <= 0) return '0.0';
  return (bytes / (1024 * 1024)).toFixed(1);
}

export default function ApkDownloadBar() {
  const [dismissed, setDismissed] = useState(false);
  const [apkUrl, setApkUrl] = useState<string>(DEFAULT_APK_URL);
  const [latestVersion, setLatestVersion] = useState<string>(DEFAULT_VERSION);
  const [apkSizeMb, setApkSizeMb] = useState<string>('');
  const [state, setState] = useState<DownloadState>('idle');
  const [progress, setProgress] = useState<number>(0);
  const [downloadedMb, setDownloadedMb] = useState<string>('0.0');
  const [totalMb, setTotalMb] = useState<string>('0.0');
  const [statusText, setStatusText] = useState<string>('');

  // Fetch latest GitHub Release metadata for exact APK URL & version tag
  useEffect(() => {
    let active = true;
    fetch(GITHUB_LATEST_RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (typeof data.tag_name === 'string' && data.tag_name.trim()) {
          setLatestVersion(data.tag_name.trim());
        }
        const assets = Array.isArray(data.assets) ? data.assets : [];
        const apkAsset = assets.find(
          (a: { name?: string; browser_download_url?: string; size?: number }) =>
            typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk')
        );
        if (apkAsset?.browser_download_url) {
          setApkUrl(apkAsset.browser_download_url);
          if (typeof apkAsset.size === 'number' && apkAsset.size > 0) {
            setApkSizeMb(formatMb(apkAsset.size));
          }
        }
      })
      .catch(() => {
        // Offline or rate-limited: seamlessly fall back to DEFAULT_APK_URL
      });
    return () => {
      active = false;
    };
  }, []);

  // Chain native Android WebView APK download progress/completion callbacks
  useEffect(() => {
    const prevProgress = window.onUpdateDownloadProgress;
    const prevComplete = window.onUpdateDownloadComplete;
    const prevError = window.onUpdateDownloadError;

    window.onUpdateDownloadProgress = (percent, curBytes, totBytes) => {
      setDismissed(false);
      setState('downloading');
      setProgress(Math.max(0, Math.min(100, Math.round(percent || 0))));
      setDownloadedMb(formatMb(curBytes));
      setTotalMb(formatMb(totBytes));
      setStatusText(`डाउनलोड हो रहा है... ${Math.round(percent || 0)}%`);
      if (typeof prevProgress === 'function') {
        prevProgress(percent, curBytes, totBytes);
      }
    };

    window.onUpdateDownloadComplete = (filePath) => {
      setState('complete');
      setProgress(100);
      setStatusText('डाउनलोड पूर्ण! Android इंस्टॉलर खुल रहा है...');
      if (typeof prevComplete === 'function') {
        prevComplete(filePath);
      }
    };

    window.onUpdateDownloadError = (errMsg) => {
      setState('error');
      setStatusText(errMsg || 'डाउनलोड में त्रुटि आई। पुनः प्रयास करें।');
      if (typeof prevError === 'function') {
        prevError(errMsg);
      }
    };

    return () => {
      window.onUpdateDownloadProgress = prevProgress;
      window.onUpdateDownloadComplete = prevComplete;
      window.onUpdateDownloadError = prevError;
    };
  }, []);

  const handleOneClickDownloadAndInstall = useCallback(() => {
    const nativeBridge =
      (window.AndroidNative && typeof window.AndroidNative.downloadAndInstallApk === 'function'
        ? window.AndroidNative
        : null) ||
      (window.AndroidInterface && typeof window.AndroidInterface.downloadAndInstallApk === 'function'
        ? window.AndroidInterface
        : null);

    if (nativeBridge && nativeBridge.downloadAndInstallApk) {
      setState('downloading');
      setProgress(5);
      setStatusText('APK डाउनलोड शुरू हो गया है...');
      try {
        nativeBridge.downloadAndInstallApk(apkUrl, latestVersion);
      } catch (err) {
        setState('error');
        setStatusText(err instanceof Error ? err.message : 'इंस्टॉलर प्रारंभ नहीं हो सका।');
      }
      return;
    }

    // Browser mode: 1-click direct APK download via anchor element (no window.open)
    setState('downloading');
    setProgress(45);
    setStatusText('APK फ़ाइल डाउनलोड प्रारंभ हो रही है...');

    const link = document.createElement('a');
    link.href = apkUrl;
    link.setAttribute('download', 'MeriTaiyari_MCQ_Prep.apk');
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    window.setTimeout(() => {
      setState('complete');
      setProgress(100);
      setStatusText('APK डाउनलोड शुरू! फ़ाइल पर टैप कर 1-क्लिक में इंस्टॉल करें।');
    }, 900);
  }, [apkUrl, latestVersion]);

  if (dismissed) {
    return (
      <button
        type="button"
        onClick={() => setDismissed(false)}
        aria-label="Open APK Download Bar"
        className="fixed bottom-[76px] right-3 z-[8500] inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-emerald-600 to-blue-600 px-3 py-1.5 text-[11px] font-extrabold text-white shadow-lg ring-1 ring-white/25 hover:opacity-95 active:scale-95 transition"
      >
        <Download className="h-3.5 w-3.5" />
        <span>APK {latestVersion}</span>
      </button>
    );
  }

  return (
    <div className="fixed bottom-[72px] left-2.5 right-2.5 z-[8500] mx-auto max-w-xl pointer-events-none">
      <div className="pointer-events-auto overflow-hidden rounded-2xl border border-white/25 bg-slate-900/92 text-white shadow-2xl backdrop-blur-xl">
        <div className="flex items-center gap-2.5 px-3 py-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-blue-600 text-white shadow-inner">
            {state === 'complete' ? (
              <CheckCircle2 className="h-5 w-5" />
            ) : state === 'error' ? (
              <AlertTriangle className="h-5 w-5 text-amber-200" />
            ) : (
              <Smartphone className="h-5 w-5" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-extrabold tracking-tight">
                मेरी तैयारी Android APK ({latestVersion})
              </span>
              {apkSizeMb && state === 'idle' && (
                <span className="shrink-0 rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                  {apkSizeMb} MB
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-slate-300">
              {statusText || '1-क्लिक में नवीनतम APK डाउनलोड और इंस्टॉल करें'}
            </p>
          </div>

          <button
            type="button"
            onClick={handleOneClickDownloadAndInstall}
            disabled={state === 'downloading'}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-blue-600 px-3 py-2 text-[11.5px] font-extrabold text-white shadow-md hover:brightness-110 active:scale-95 disabled:opacity-70 transition"
          >
            {state === 'downloading' ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span>{progress}%</span>
              </>
            ) : state === 'error' ? (
              <>
                <RefreshCw className="h-3.5 w-3.5" />
                <span>पुनः प्रयास</span>
              </>
            ) : (
              <>
                <Download className="h-3.5 w-3.5" />
                <span>इंस्टॉल APK</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Hide APK bar"
            className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {(state === 'downloading' || state === 'complete') && (
          <div className="px-3 pb-2">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  state === 'complete'
                    ? 'bg-emerald-400'
                    : 'bg-gradient-to-r from-emerald-400 to-blue-400'
                }`}
                style={{ width: `${progress}%` }}
              />
            </div>
            {state === 'downloading' && Number(totalMb) > 0 && (
              <div className="mt-1 flex justify-between text-[10px] font-semibold text-slate-300">
                <span>
                  {downloadedMb} / {totalMb} MB
                </span>
                <span>{progress}% पूर्ण</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
