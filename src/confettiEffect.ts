import confetti, { type CreateTypes } from 'canvas-confetti';

const TELEGRAM_CONFETTI_COLORS = [
  '#FF3B30', // Vibrant Red
  '#FF9500', // Bright Orange
  '#FFCC00', // Warm Gold
  '#34C759', // Emerald Green
  '#00C7BE', // Teal Mint
  '#007AFF', // Telegram Blue
  '#AF52DE', // Vivid Purple
  '#FF2D55', // Rose Pink
];

let confettiCanvas: HTMLCanvasElement | null = null;
let confettiInstance: CreateTypes | null = null;
let lastBurstAt = 0;
let secondaryTimerId: number | null = null;
let cleanupTimerId: number | null = null;

export function cleanupConfettiCanvas(): void {
  if (secondaryTimerId !== null) {
    window.clearTimeout(secondaryTimerId);
    secondaryTimerId = null;
  }
  if (cleanupTimerId !== null) {
    window.clearTimeout(cleanupTimerId);
    cleanupTimerId = null;
  }
  if (confettiInstance) {
    try {
      confettiInstance.reset();
    } catch {
      // Ignore reset errors
    }
    confettiInstance = null;
  }
  const canvas =
    confettiCanvas ||
    (typeof document !== 'undefined'
      ? (document.getElementById('mt-quiz-confetti-canvas') as HTMLCanvasElement | null)
      : null);
  if (canvas) {
    try {
      // Explicitly zero backing store to release GPU texture memory immediately in Android WebView
      canvas.width = 0;
      canvas.height = 0;
      canvas.remove();
    } catch {
      // Ignore DOM removal errors
    }
  }
  confettiCanvas = null;
}

function scheduleConfettiCleanup(): void {
  if (typeof window === 'undefined') return;
  if (cleanupTimerId !== null) {
    window.clearTimeout(cleanupTimerId);
  }
  // Tear down full-screen canvas ~2.9s after last burst so GPU VRAM stays free during scrolling
  cleanupTimerId = window.setTimeout(() => {
    cleanupTimerId = null;
    cleanupConfettiCanvas();
  }, 2900);
}

function ensureConfettiInstance(): CreateTypes | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;

  if (confettiInstance && confettiCanvas && document.body.contains(confettiCanvas)) {
    return confettiInstance;
  }

  let canvas = document.getElementById('mt-quiz-confetti-canvas') as HTMLCanvasElement | null;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'mt-quiz-confetti-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.position = 'fixed';
    canvas.style.inset = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '99999';
    canvas.style.background = 'transparent';
    document.body.appendChild(canvas);
  }

  confettiCanvas = canvas;
  // useWorker: false guarantees reliable 60fps execution inside offline Android WebView & strict CSP contexts
  confettiInstance = confetti.create(canvas, {
    resize: true,
    useWorker: false,
  });

  return confettiInstance;
}

/**
 * Fires a lightweight, non-blocking Telegram-quiz-style upward confetti burst
 * from the bottom center of the viewport when the student picks a correct MCQ answer.
 */
export function triggerCorrectAnswerConfetti(): void {
  if (typeof window === 'undefined') return;

  // Respect OS reduced-motion preference
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return;
  }

  const now = Date.now();
  if (now - lastBurstAt < 220) {
    return;
  }
  lastBurstAt = now;

  if (cleanupTimerId !== null) {
    window.clearTimeout(cleanupTimerId);
    cleanupTimerId = null;
  }

  const fire = ensureConfettiInstance();
  if (!fire) return;

  if (secondaryTimerId !== null) {
    window.clearTimeout(secondaryTimerId);
    secondaryTimerId = null;
  }

  // Primary upward fountain launch from bottom-center (Telegram quiz physics)
  fire({
    particleCount: 36,
    angle: 90,
    spread: 66,
    startVelocity: 49,
    decay: 0.91,
    gravity: 0.94,
    ticks: 165,
    scalar: 0.85,
    origin: { x: 0.5, y: 0.88 },
    colors: TELEGRAM_CONFETTI_COLORS,
    shapes: ['square', 'circle'],
    disableForReducedMotion: true,
  });

  // Soft follow-up flutter burst for natural side drift & floating paper feel
  secondaryTimerId = window.setTimeout(() => {
    secondaryTimerId = null;
    if (!confettiInstance) return;
    fire({
      particleCount: 12,
      angle: 78,
      spread: 40,
      startVelocity: 46,
      decay: 0.915,
      gravity: 0.9,
      drift: -0.25,
      ticks: 150,
      scalar: 0.72,
      origin: { x: 0.47, y: 0.88 },
      colors: TELEGRAM_CONFETTI_COLORS,
      shapes: ['square', 'circle'],
      disableForReducedMotion: true,
    });
    fire({
      particleCount: 12,
      angle: 102,
      spread: 40,
      startVelocity: 46,
      decay: 0.915,
      gravity: 0.9,
      drift: 0.25,
      ticks: 150,
      scalar: 0.72,
      origin: { x: 0.53, y: 0.88 },
      colors: TELEGRAM_CONFETTI_COLORS,
      shapes: ['square', 'circle'],
      disableForReducedMotion: true,
    });
  }, 55);

  scheduleConfettiCleanup();
}

export function initConfettiBridge(): void {
  if (typeof window === 'undefined') return;
  const win = window as unknown as {
    triggerCorrectAnswerConfetti?: () => void;
    mtCleanupConfettiCanvas?: () => void;
  };
  win.triggerCorrectAnswerConfetti = triggerCorrectAnswerConfetti;
  win.mtCleanupConfettiCanvas = cleanupConfettiCanvas;
}
