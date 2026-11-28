import type { LiaExpression } from '../types/prunelle';
import type { LiaFocusPhase, VoiceTelemetryRef } from '../components/lia/LiaFocusParticles3D';

export type LiaCharacterState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'explaining'
  | 'talking'
  | 'happy'
  | 'surprised'
  | 'teasing'
  | 'empathetic';

export const LIA_CHARACTER_STATE_LABELS: Record<LiaCharacterState, string> = {
  idle: 'Prête',
  listening: 'À l’écoute',
  thinking: 'Réfléchit',
  explaining: 'Explique',
  talking: 'Parle',
  happy: 'Souriante',
  surprised: 'Surprise',
  teasing: 'Taquine',
  empathetic: 'Attentive',
};

export interface LiaAnimationInput {
  phase: LiaFocusPhase;
  expression: LiaExpression;
  voice: VoiceTelemetryRef;
  isExplaining?: boolean;
  happyUntilMs?: number;
  lowRamMode?: boolean;
  nowEpochMs?: number;
}

export interface LiaAnimationFrame {
  state: LiaCharacterState;
  headShiftX: number;
  headShiftY: number;
  headTiltDeg: number;
  headYawDeg: number;
  headPitchDeg: number;
  breathScale: number;
  eyeGazeX: number;
  eyeGazeY: number;
  lidCloseLeft: number;
  lidCloseRight: number;
  browLiftPx: number;
  browTiltDeg: number;
  jawDropPx: number;
  mouthOpenHeight: number;
  mouthSpread: number;
  mouthCornerLift: number;
  mouthOpacity: number;
  showTeeth: boolean;
  cheekWarmthOpacity: number;
  auraScale: number;
  auraOpacity: number;
  thinkingRingOpacity: number;
  smoothLevel: number;
  smoothMid: number;
  smoothHigh: number;
}

export function resolveCharacterState(params: {
  phase: LiaFocusPhase;
  expression: LiaExpression;
  vocalLevel: number;
  isExplaining?: boolean;
  happyUntilMs?: number;
  nowEpochMs?: number;
}): LiaCharacterState {
  const {
    phase,
    expression,
    vocalLevel,
    isExplaining = false,
    happyUntilMs = 0,
    nowEpochMs = Date.now(),
  } = params;

  if (phase === 'generating' || expression === 'thinking') {
    return 'thinking';
  }
  if (phase === 'listening') {
    return 'listening';
  }
  if (phase === 'speaking') {
    if (isExplaining || expression === 'explaining') return 'explaining';
    if (expression === 'surprised') return 'surprised';
    if (expression === 'teasing') return 'teasing';
    if (expression === 'empathetic') return 'empathetic';
    return 'talking';
  }

  // Even when phase hasn't flipped yet, audible telemetry triggers talking state
  if (vocalLevel > 0.08) {
    return isExplaining ? 'explaining' : 'talking';
  }

  if (nowEpochMs < happyUntilMs || expression === 'happy') {
    return 'happy';
  }
  if (expression === 'surprised') return 'surprised';
  if (expression === 'teasing') return 'teasing';
  if (expression === 'empathetic') return 'empathetic';
  if (expression === 'listening') return 'listening';
  if (expression === 'explaining') return 'explaining';
  return 'idle';
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function lerp(current: number, target: number, factor: number): number {
  return current + (target - current) * factor;
}

/**
 * State-driven avatar animation controller with deterministic 60fps throttling
 * (and automatic 30fps throttling in Android low-RAM mode).
 */
export class LiaAnimationController {
  private lastRenderMs = -1000;
  private currentState: LiaCharacterState = 'idle';

  private nextBlinkAtMs = 1600;
  private blinkProgress = 0;
  private isBlinking = false;
  private doubleBlinkPending = false;

  private gazeX = 0;
  private gazeY = 0;
  private nextGazeAtMs = 1100;

  private smoothLevel = 0;
  private smoothMid = 0;
  private smoothHigh = 0;

  // Smoothed expression targets for seamless state transitions
  private curYaw = 0;
  private curPitch = 0;
  private curTilt = 0;
  private curBrowLift = 0;
  private curBrowTilt = 0;
  private curCheekWarmth = 0;
  private curMouthCorner = -0.5;

  public getTargetFps(lowRamMode = false): number {
    return lowRamMode ? 30 : 60;
  }

  public getMinFrameIntervalMs(lowRamMode = false): number {
    // 16.5ms ceiling keeps steady 60fps on 60Hz displays without skipping a vsync tick
    return lowRamMode ? 33 : 16.2;
  }

  public getState(): LiaCharacterState {
    return this.currentState;
  }

  public reset(nowMs = 0) {
    this.lastRenderMs = nowMs - 100;
    this.currentState = 'idle';
    this.nextBlinkAtMs = nowMs + 1800;
    this.blinkProgress = 0;
    this.isBlinking = false;
    this.doubleBlinkPending = false;
    this.nextGazeAtMs = nowMs + 1200;
    this.smoothLevel = 0;
    this.smoothMid = 0;
    this.smoothHigh = 0;
  }

  public step(
    nowMs: number,
    input: LiaAnimationInput
  ): { frame: LiaAnimationFrame; stateChanged: boolean } | null {
    const lowRam = Boolean(input.lowRamMode);
    const minInterval = this.getMinFrameIntervalMs(lowRam);

    if (nowMs - this.lastRenderMs < minInterval) {
      return null;
    }

    const dtMs = this.lastRenderMs < 0 ? 16.6 : clamp(nowMs - this.lastRenderMs, 8, 80);
    const dt = dtMs / 1000;
    this.lastRenderMs = nowMs;

    const t = nowMs * 0.001;
    const rawVoice = input.voice || { level: 0, bass: 0, mid: 0, high: 0 };

    // Resolve discrete state from vocal activity, conversation phase, and semantic cues
    const nextState = resolveCharacterState({
      phase: input.phase,
      expression: input.expression,
      vocalLevel: rawVoice.level,
      isExplaining: input.isExplaining,
      happyUntilMs: input.happyUntilMs,
      nowEpochMs: input.nowEpochMs,
    });
    const stateChanged = nextState !== this.currentState;
    this.currentState = nextState;

    const isSpeakingState =
      input.phase === 'speaking' ||
      nextState === 'talking' ||
      nextState === 'explaining' ||
      (rawVoice.level > 0.08 && nextState !== 'listening');

    // If speaking is active but WebAudio analyser reads near-zero (e.g. WebView fallback),
    // synthesize a natural syllabic envelope so lips never freeze.
    let targetLevel = rawVoice.level;
    let targetMid = rawVoice.mid || targetLevel;
    let targetHigh = rawVoice.high || targetLevel * 0.72;
    if (isSpeakingState && targetLevel < 0.07) {
      const syllable =
        0.28 +
        0.26 * Math.abs(Math.sin(t * 9.2)) * (0.55 + 0.45 * Math.cos(t * 3.1));
      targetLevel = syllable;
      targetMid = syllable * 1.12;
      targetHigh = syllable * 0.75;
    } else if (!isSpeakingState && nextState === 'listening') {
      targetLevel = rawVoice.level * 0.25;
    }

    const voiceDamp = 1 - Math.exp(-dt * 24);
    this.smoothLevel = lerp(this.smoothLevel, clamp(targetLevel, 0, 1), voiceDamp);
    this.smoothMid = lerp(this.smoothMid, clamp(targetMid, 0, 1), voiceDamp);
    this.smoothHigh = lerp(this.smoothHigh, clamp(targetHigh, 0, 1), voiceDamp);

    // Natural blinking + occasional realistic double-blink
    if (!this.isBlinking && nowMs >= this.nextBlinkAtMs) {
      this.isBlinking = true;
      this.blinkProgress = 0;
    }
    let lidBlink = 0;
    if (this.isBlinking) {
      this.blinkProgress += dt * 7.2; // ~140ms blink cycle
      if (this.blinkProgress >= 1) {
        this.isBlinking = false;
        if (this.doubleBlinkPending) {
          this.doubleBlinkPending = false;
          this.nextBlinkAtMs = nowMs + 140;
        } else {
          this.doubleBlinkPending = Math.random() < 0.18;
          this.nextBlinkAtMs = nowMs + 2400 + Math.random() * 2900;
        }
      } else {
        lidBlink = Math.sin(this.blinkProgress * Math.PI);
      }
    }

    // Gaze shifts tailored to active character state
    if (nowMs >= this.nextGazeAtMs) {
      if (nextState === 'thinking') {
        this.gazeX = (Math.random() > 0.3 ? 1 : -1) * (1.8 + Math.random() * 1.8);
        this.gazeY = -2.4 - Math.random() * 1.4;
      } else if (nextState === 'listening') {
        this.gazeX = (Math.random() - 0.5) * 1.1;
        this.gazeY = 0.2 + (Math.random() - 0.5) * 0.5;
      } else if (nextState === 'explaining') {
        this.gazeX = (Math.random() - 0.5) * 2.4;
        this.gazeY = (Math.random() - 0.5) * 0.8;
      } else {
        this.gazeX = (Math.random() - 0.5) * 2.0;
        this.gazeY = (Math.random() - 0.5) * 1.1;
      }
      this.nextGazeAtMs =
        nowMs + (isSpeakingState ? 850 : 1900) + Math.random() * 1400;
    }

    // Target head pose & facial expression per character state
    let targetTilt = Math.sin(t * 0.65) * 1.1;
    let targetYaw = Math.sin(t * 0.5) * 2.2;
    let targetPitch = Math.sin(t * 0.8) * 1.0;
    let targetBrowLift = 0;
    let targetBrowTilt = 0;
    let targetCheekWarmth = 0;
    let targetCornerLift = -0.4;

    if (nextState === 'talking') {
      targetTilt = Math.sin(t * 1.85) * (1.4 + this.smoothLevel * 2.1);
      targetYaw = Math.sin(t * 1.15) * (2.6 + this.smoothLevel * 2.8);
      targetPitch = Math.sin(t * 4.2) * (1.2 + this.smoothLevel * 2.4);
      targetBrowLift = 0.8 + this.smoothHigh * 1.8;
      targetCheekWarmth = 0.22 + this.smoothLevel * 0.18;
      targetCornerLift = -1.2;
    } else if (nextState === 'explaining') {
      targetTilt = 1.6 * Math.sin(t * 1.45) + 0.8;
      targetYaw = Math.sin(t * 0.95) * 3.8;
      targetPitch = Math.sin(t * 3.2) * (1.6 + this.smoothLevel * 2.2);
      targetBrowLift = 1.5 + this.smoothHigh * 1.6;
      targetBrowTilt = 1.2;
      targetCheekWarmth = 0.18;
      targetCornerLift = -0.8;
    } else if (nextState === 'listening') {
      targetTilt = -2.2 + Math.sin(t * 0.8) * 0.9;
      targetYaw = -1.4 + Math.sin(t * 0.55) * 1.2;
      targetPitch = 1.5 + Math.sin(t * 2.4) * (0.8 + rawVoice.level * 2.5);
      targetBrowLift = 0.9 + rawVoice.level * 1.4;
      targetCheekWarmth = 0.16;
      targetCornerLift = -0.9;
    } else if (nextState === 'thinking') {
      targetTilt = 3.1 + Math.sin(t * 0.85) * 1.1;
      targetYaw = 3.8 * Math.sin(t * 0.55) + 2.4;
      targetPitch = -2.6 + Math.sin(t * 0.7) * 0.8;
      targetBrowLift = 1.2;
      targetBrowTilt = -2.5;
      targetCornerLift = 0.2;
    } else if (nextState === 'happy') {
      targetTilt = Math.sin(t * 1.2) * 1.8;
      targetYaw = Math.sin(t * 0.75) * 2.4;
      targetPitch = -0.8 + Math.sin(t * 2.2) * 1.0;
      targetBrowLift = 1.4;
      targetCheekWarmth = 0.45;
      targetCornerLift = -2.5;
    } else if (nextState === 'surprised') {
      targetTilt = -1.2 + Math.sin(t * 1.4) * 0.8;
      targetYaw = Math.sin(t * 0.9) * 1.8;
      targetPitch = -2.2;
      targetBrowLift = 3.6;
      targetCheekWarmth = 0.25;
      targetCornerLift = -0.2;
    } else if (nextState === 'teasing') {
      targetTilt = -3.4 + Math.sin(t * 1.1) * 1.2;
      targetYaw = -2.8 + Math.sin(t * 0.8) * 1.8;
      targetPitch = 0.6;
      targetBrowLift = 1.6;
      targetBrowTilt = 3.2;
      targetCheekWarmth = 0.38;
      targetCornerLift = -2.3;
    } else if (nextState === 'empathetic') {
      targetTilt = 2.6 + Math.sin(t * 0.6) * 0.8;
      targetYaw = 1.4;
      targetPitch = 1.8 + Math.sin(t * 1.2) * 0.7;
      targetBrowLift = 0.7;
      targetBrowTilt = -2.0;
      targetCheekWarmth = 0.22;
      targetCornerLift = 0.8;
    }

    const poseDamp = 1 - Math.exp(-dt * 8.5);
    this.curTilt = lerp(this.curTilt, targetTilt, poseDamp);
    this.curYaw = lerp(this.curYaw, targetYaw, poseDamp);
    this.curPitch = lerp(this.curPitch, targetPitch, poseDamp);
    this.curBrowLift = lerp(this.curBrowLift, targetBrowLift, poseDamp);
    this.curBrowTilt = lerp(this.curBrowTilt, targetBrowTilt, poseDamp);
    this.curCheekWarmth = lerp(this.curCheekWarmth, targetCheekWarmth, poseDamp);
    this.curMouthCorner = lerp(this.curMouthCorner, targetCornerLift, poseDamp);

    // Breathing + micro head translation
    const breathY = Math.sin(t * 1.35) * 2.2;
    const breathScale = 1 + Math.sin(t * 1.35) * 0.01;
    const speakNodY = isSpeakingState
      ? Math.sin(t * 4.5) * (1.8 + this.smoothLevel * 3.8)
      : nextState === 'listening'
      ? Math.sin(t * 2.1) * (1.2 + rawVoice.level * 2.4)
      : 0;

    const headShiftX = Math.sin(t * 0.8) * 2.8 + this.gazeX * 0.65;
    const headShiftY = breathY + speakNodY + this.gazeY * 0.55;

    // Eyelid closing (blink + gentle expression squint or wide-eyed surprise)
    const baseClose =
      nextState === 'happy' || nextState === 'teasing'
        ? 0.14
        : nextState === 'surprised'
        ? 0.0
        : nextState === 'thinking'
        ? 0.09
        : 0.02;
    const lidCloseLeft = clamp(Math.max(baseClose, lidBlink), 0, 1);
    const lidCloseRight = clamp(
      Math.max(nextState === 'teasing' ? baseClose * 1.35 : baseClose, lidBlink),
      0,
      1
    );

    // Mouth lip-sync geometry
    const jawDropPx = isSpeakingState
      ? clamp(this.smoothLevel * 5.2, 0, 5.0)
      : nextState === 'surprised'
      ? 2.0
      : 0;

    const mouthOpenHeight = isSpeakingState
      ? clamp(
          1.4 + this.smoothLevel * 11.0 + Math.abs(Math.sin(t * 14.5)) * this.smoothMid * 2.8,
          0.8,
          12.4
        )
      : nextState === 'surprised'
      ? 6.4
      : nextState === 'happy' || nextState === 'teasing'
      ? 2.8
      : 0.65;

    const mouthSpread =
      nextState === 'happy' || nextState === 'teasing'
        ? 2.8
        : nextState === 'surprised'
        ? -2.8
        : isSpeakingState
        ? clamp((this.smoothHigh - 0.32) * 3.8, -2.0, 2.8)
        : 0;

    const mouthOpacity = isSpeakingState
      ? clamp(0.32 + this.smoothLevel * 1.15, 0.32, 0.96)
      : nextState === 'surprised'
      ? 0.72
      : nextState === 'happy' || nextState === 'teasing'
      ? 0.45
      : 0.09;

    const auraScale = isSpeakingState
      ? 1 + this.smoothLevel * 0.16
      : nextState === 'thinking'
      ? 1.04 + Math.sin(t * 2.8) * 0.055
      : 1 + Math.sin(t * 1.4) * 0.03;

    const auraOpacity = isSpeakingState
      ? clamp(0.48 + this.smoothLevel * 0.42, 0.45, 0.92)
      : nextState === 'listening'
      ? 0.46
      : nextState === 'thinking'
      ? 0.52
      : 0.3;

    return {
      stateChanged,
      frame: {
        state: nextState,
        headShiftX,
        headShiftY,
        headTiltDeg: this.curTilt,
        headYawDeg: this.curYaw,
        headPitchDeg: this.curPitch,
        breathScale,
        eyeGazeX: this.gazeX,
        eyeGazeY: this.gazeY,
        lidCloseLeft,
        lidCloseRight,
        browLiftPx: this.curBrowLift,
        browTiltDeg: this.curBrowTilt,
        jawDropPx,
        mouthOpenHeight,
        mouthSpread,
        mouthCornerLift: this.curMouthCorner,
        mouthOpacity,
        showTeeth: mouthOpenHeight > 2.9 && nextState !== 'surprised',
        cheekWarmthOpacity: this.curCheekWarmth,
        auraScale,
        auraOpacity,
        thinkingRingOpacity: nextState === 'thinking' ? 1 : 0,
        smoothLevel: this.smoothLevel,
        smoothMid: this.smoothMid,
        smoothHigh: this.smoothHigh,
      },
    };
  }
}
