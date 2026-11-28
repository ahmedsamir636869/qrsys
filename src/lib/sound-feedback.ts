export type SoundFeedbackType = "success" | "warning" | "error";

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: typeof AudioContext;
}

let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    if (sharedAudioContext && sharedAudioContext.state !== "closed") {
      return sharedAudioContext;
    }

    const win = window as WindowWithWebkitAudio;
    const AudioCtx = window.AudioContext ?? win.webkitAudioContext;
    if (!AudioCtx) {
      return null;
    }

    sharedAudioContext = new AudioCtx();
    return sharedAudioContext;
  } catch {
    return null;
  }
}

function scheduleTone(
  ctx: AudioContext,
  options: {
    type: OscillatorType;
    startFreq: number;
    endFreq?: number;
    startOffset: number;
    duration: number;
    peakGain: number;
  },
): void {
  const now = ctx.currentTime + options.startOffset;
  const end = now + options.duration;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = options.type;
  osc.frequency.setValueAtTime(options.startFreq, now);
  if (options.endFreq !== undefined && options.endFreq !== options.startFreq) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(40, options.endFreq),
      end,
    );
  }

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(options.peakGain, now + 0.014);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(end + 0.02);
}

function renderSoundPattern(ctx: AudioContext, type: SoundFeedbackType): void {
  if (type === "success") {
    // Pleasant ascending two-tone chime (E5 -> B5 with subtle harmonic sheen)
    scheduleTone(ctx, {
      type: "sine",
      startFreq: 659.25,
      startOffset: 0,
      duration: 0.14,
      peakGain: 0.2,
    });
    scheduleTone(ctx, {
      type: "triangle",
      startFreq: 987.77,
      startOffset: 0.11,
      duration: 0.26,
      peakGain: 0.22,
    });
    return;
  }

  if (type === "warning") {
    // Double amber beep
    scheduleTone(ctx, {
      type: "triangle",
      startFreq: 523.25,
      startOffset: 0,
      duration: 0.12,
      peakGain: 0.2,
    });
    scheduleTone(ctx, {
      type: "triangle",
      startFreq: 493.88,
      startOffset: 0.17,
      duration: 0.15,
      peakGain: 0.2,
    });
    return;
  }

  // Low alert buzz for error / invalid signature
  scheduleTone(ctx, {
    type: "sawtooth",
    startFreq: 195,
    endFreq: 135,
    startOffset: 0,
    duration: 0.3,
    peakGain: 0.14,
  });
  scheduleTone(ctx, {
    type: "triangle",
    startFreq: 130,
    endFreq: 98,
    startOffset: 0.02,
    duration: 0.28,
    peakGain: 0.14,
  });
}

/**
 * Gently resumes the shared AudioContext inside a user gesture handler
 * (e.g. clicking "Start Camera" or "Verify") so Safari/iOS permits audio cues.
 */
export function unlockAudioContext(): void {
  const ctx = getAudioContext();
  if (!ctx) {
    return;
  }
  try {
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {
        // Autoplay restriction — safely ignore
      });
    }
  } catch {
    // Safely ignore
  }
}

/**
 * Plays a short Web Audio API feedback cue for gate check-in outcomes.
 * Safe under SSR, suspended AudioContext, or restricted browsers; never throws.
 */
export function playCheckInSound(type: SoundFeedbackType): void {
  const ctx = getAudioContext();
  if (!ctx) {
    return;
  }

  try {
    if (ctx.state === "suspended") {
      void ctx
        .resume()
        .then(() => {
          try {
            renderSoundPattern(ctx, type);
          } catch {
            // Safely ignore audio graph failures
          }
        })
        .catch(() => {
          // Browser blocked audio resume — safely ignore
        });
      return;
    }

    renderSoundPattern(ctx, type);
  } catch {
    // Never throw from sound feedback
  }
}
