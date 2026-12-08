import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Share, PlusSquare, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isNativeApk, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled || isNativeApk) {
    return null;
  }

  if (!isInstallable && !isIOS) {
    return null;
  }

  return (
    <>
      <div
        className="mb-3 rounded-2xl border border-blue-500/25 bg-blue-500/10 p-3.5"
        style={{ backdropFilter: 'blur(12px)' }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-extrabold text-[var(--text-main)]">
              {isIOS ? 'iPhone होम स्क्रीन पर जोड़ें' : 'ऐप के रूप में इंस्टॉल करें'}
            </div>
            <div className="mt-0.5 text-xs text-[var(--text-muted)] leading-snug">
              {isIOS
                ? 'Safari में बिना ब्राउज़र बार के फुल-स्क्रीन ऐप की तरह चलाएँ'
                : 'ऑफ़लाइन कैश व तेज़ एक्सेस के लिए होम स्क्रीन पर जोड़ें'}
            </div>
          </div>
          {isInstallable ? (
            <button
              type="button"
              onClick={() => {
                void install();
              }}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#1E40AF] px-3.5 py-2 text-xs font-extrabold text-white shadow-sm active:scale-95 transition"
            >
              <Download className="h-3.5 w-3.5" />
              इंस्टॉल
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowIOSGuide(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#1E40AF] px-3.5 py-2 text-xs font-extrabold text-white shadow-sm active:scale-95 transition"
            >
              <Share className="h-3.5 w-3.5" />
              तरीका देखें
            </button>
          )}
        </div>
      </div>

      {showIOSGuide &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[15000] flex items-end sm:items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-3xl border border-white/40 bg-[#FDFBF7] dark:bg-slate-950 p-5 shadow-2xl text-slate-900 dark:text-slate-100"
              style={{
                marginBottom: 'env(safe-area-inset-bottom, 0px)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-extrabold">iPhone पर ऐप इंस्टॉल करें</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                  aria-label="बंद करें"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Safari में नीचे दिए 3 आसान चरणों से <strong>मेरी तैयारी</strong> को फुल-स्क्रीन वेब ऐप बनाएं:
              </p>
              <ol className="mt-3.5 space-y-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <li className="flex items-start gap-2.5 rounded-xl bg-blue-50/90 dark:bg-blue-950/40 p-2.5">
                  <Share className="h-4 w-4 shrink-0 text-[#1E40AF] dark:text-blue-400 mt-0.5" />
                  <span>1. नीचे Safari टूलबार में <strong>Share</strong> आइकन पर टैप करें।</span>
                </li>
                <li className="flex items-start gap-2.5 rounded-xl bg-blue-50/90 dark:bg-blue-950/40 p-2.5">
                  <PlusSquare className="h-4 w-4 shrink-0 text-[#1E40AF] dark:text-blue-400 mt-0.5" />
                  <span>2. नीचे स्क्रॉल करें और <strong>Add to Home Screen</strong> चुनें।</span>
                </li>
                <li className="flex items-start gap-2.5 rounded-xl bg-blue-50/90 dark:bg-blue-950/40 p-2.5">
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#1E40AF] text-[10px] font-black text-white mt-0.5">
                    3
                  </span>
                  <span>3. ऊपर दाएँ <strong>Add</strong> दबाएँ — अब होम स्क्रीन से सीधे फुल-स्क्रीन खुलेगा।</span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-xl bg-[#1E40AF] py-2.5 text-xs font-extrabold text-white active:scale-98 transition"
              >
                समझ गया
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed left-1/2 -translate-x-1/2 z-[950] flex items-center gap-2 rounded-full bg-amber-600/95 px-3.5 py-1.5 text-xs font-bold text-white shadow-lg backdrop-blur-md"
      style={{ bottom: 'calc(80px + env(safe-area-inset-bottom, 0px))' }}
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>ऑफ़लाइन मोड • कैश डेटा सक्रिय</span>
    </div>
  );
};
