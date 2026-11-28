import React, { useEffect, useRef } from 'react';
import type { LiaAvatarPersona, LiaExpression } from '../../types/prunelle';
import type { LiaFocusPhase, VoiceTelemetryRef } from './LiaFocusParticles3D';
import {
  LiaAnimationController,
  type LiaCharacterState,
} from '../../lib/liaAnimationController';
import femalePortrait from '../../assets/images/lia_human_female_1795628503530.jpg';
import malePortrait from '../../assets/images/lia_human_male_1795628503181.jpg';

interface LiaHumanAvatarProps {
  persona: LiaAvatarPersona;
  phase: LiaFocusPhase;
  expression: LiaExpression;
  voiceRef: React.MutableRefObject<VoiceTelemetryRef>;
  compact?: boolean;
  happyUntilMs?: number;
  lowRamMode?: boolean;
  isExplaining?: boolean;
  onCharacterStateChange?: (state: LiaCharacterState) => void;
}

const PORTRAIT_MAP: Record<LiaAvatarPersona, string> = {
  female: femalePortrait,
  male: malePortrait,
};

// Calibrated facial anchor ratios on the 1:1 studio portraits (object-cover centered at ~24% top)
const FACE_CALIBRATION: Record<
  LiaAvatarPersona,
  {
    eyeY: string;
    browY: string;
    leftEyeX: string;
    rightEyeX: string;
    cheekY: string;
    mouthY: string;
    mouthX: string;
    skinShadow: string;
    browTint: string;
    lipOuter: string;
    lipLower: string;
    lipInner: string;
    teethTint: string;
  }
> = {
  female: {
    eyeY: '36.5%',
    browY: '32.2%',
    leftEyeX: '43.2%',
    rightEyeX: '56.4%',
    cheekY: '45.5%',
    mouthY: '51.4%',
    mouthX: '49.8%',
    skinShadow: 'rgba(130, 82, 68, 0.78)',
    browTint: 'rgba(54, 32, 28, 0.36)',
    lipOuter: 'rgba(176, 84, 88, 0.84)',
    lipLower: 'rgba(162, 72, 78, 0.65)',
    lipInner: 'rgba(64, 18, 24, 0.90)',
    teethTint: 'rgba(248, 242, 238, 0.94)',
  },
  male: {
    eyeY: '35.8%',
    browY: '31.4%',
    leftEyeX: '43.4%',
    rightEyeX: '56.8%',
    cheekY: '45.2%',
    mouthY: '51.2%',
    mouthX: '50%',
    skinShadow: 'rgba(116, 76, 62, 0.78)',
    browTint: 'rgba(46, 28, 24, 0.38)',
    lipOuter: 'rgba(154, 78, 76, 0.78)',
    lipLower: 'rgba(142, 68, 66, 0.60)',
    lipInner: 'rgba(56, 18, 22, 0.88)',
    teethTint: 'rgba(246, 240, 236, 0.90)',
  },
};

export function LiaHumanAvatar({
  persona,
  phase,
  expression,
  voiceRef,
  compact = false,
  happyUntilMs = 0,
  lowRamMode = false,
  isExplaining = false,
  onCharacterStateChange,
}: LiaHumanAvatarProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const auraRef = useRef<HTMLDivElement | null>(null);
  const headRigRef = useRef<HTMLDivElement | null>(null);
  const jawRef = useRef<HTMLDivElement | null>(null);
  const leftLidRef = useRef<HTMLDivElement | null>(null);
  const rightLidRef = useRef<HTMLDivElement | null>(null);
  const leftGlintRef = useRef<HTMLDivElement | null>(null);
  const rightGlintRef = useRef<HTMLDivElement | null>(null);
  const leftBrowRef = useRef<HTMLDivElement | null>(null);
  const rightBrowRef = useRef<HTMLDivElement | null>(null);
  const cheekWarmthRef = useRef<HTMLDivElement | null>(null);
  const mouthWrapRef = useRef<HTMLDivElement | null>(null);
  const mouthOpenRef = useRef<SVGPathElement | null>(null);
  const mouthUpperRef = useRef<SVGPathElement | null>(null);
  const mouthLowerRef = useRef<SVGPathElement | null>(null);
  const mouthTeethRef = useRef<SVGPathElement | null>(null);
  const thinkingRingRef = useRef<HTMLDivElement | null>(null);

  const controllerRef = useRef<LiaAnimationController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new LiaAnimationController();
  }

  const propsRef = useRef({
    phase,
    expression,
    happyUntilMs,
    lowRamMode,
    isExplaining,
    onCharacterStateChange,
  });
  propsRef.current = {
    phase,
    expression,
    happyUntilMs,
    lowRamMode,
    isExplaining,
    onCharacterStateChange,
  };

  const cal = FACE_CALIBRATION[persona];
  const portraitSrc = PORTRAIT_MAP[persona];

  useEffect(() => {
    const controller = controllerRef.current!;
    controller.reset(performance.now());
    let rafId = 0;

    const tick = (now: number) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        rafId = requestAnimationFrame(tick);
        return;
      }

      const {
        phase: curPhase,
        expression: curExpr,
        happyUntilMs: curHappy,
        lowRamMode: curLowRam,
        isExplaining: curExplaining,
        onCharacterStateChange: notifyState,
      } = propsRef.current;

      const stepResult = controller.step(now, {
        phase: curPhase,
        expression: curExpr,
        voice: voiceRef.current,
        isExplaining: curExplaining,
        happyUntilMs: curHappy,
        lowRamMode: curLowRam,
        nowEpochMs: Date.now(),
      });

      if (!stepResult) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      const { frame, stateChanged } = stepResult;
      if (stateChanged && notifyState) {
        notifyState(frame.state);
      }

      // 1. 3D Head Rig (natural breathing, subtle head turns & nods)
      if (headRigRef.current) {
        headRigRef.current.style.transform = `perspective(920px) translate3d(${frame.headShiftX.toFixed(
          2
        )}px, ${frame.headShiftY.toFixed(2)}px, 0) rotateX(${frame.headPitchDeg.toFixed(
          2
        )}deg) rotateY(${frame.headYawDeg.toFixed(2)}deg) rotate(${frame.headTiltDeg.toFixed(
          2
        )}deg) scale(${frame.breathScale.toFixed(4)})`;
      }

      // 2. Eyelids & Eye Gaze Specular Reflection
      if (leftLidRef.current && rightLidRef.current) {
        leftLidRef.current.style.transform = `translate(-50%, -45%) scaleY(${frame.lidCloseLeft.toFixed(
          3
        )})`;
        rightLidRef.current.style.transform = `translate(-50%, -45%) scaleY(${frame.lidCloseRight.toFixed(
          3
        )})`;
      }

      if (leftGlintRef.current && rightGlintRef.current) {
        const gx = frame.eyeGazeX * 0.45;
        const gy = frame.eyeGazeY * 0.45;
        const glintOpacity = Math.max(0, 0.34 * (1 - frame.lidCloseLeft));
        leftGlintRef.current.style.transform = `translate(calc(-50% + ${gx.toFixed(
          2
        )}px), calc(-50% + ${gy.toFixed(2)}px))`;
        leftGlintRef.current.style.opacity = glintOpacity.toFixed(2);
        rightGlintRef.current.style.transform = `translate(calc(-50% + ${gx.toFixed(
          2
        )}px), calc(-50% + ${gy.toFixed(2)}px))`;
        rightGlintRef.current.style.opacity = glintOpacity.toFixed(2);
      }

      // 3. Expressive Eyebrow Micro-Motion
      if (leftBrowRef.current && rightBrowRef.current) {
        const liftY = -frame.browLiftPx;
        leftBrowRef.current.style.transform = `translate(-50%, calc(-50% + ${liftY.toFixed(
          2
        )}px)) rotate(${(-frame.browTiltDeg).toFixed(2)}deg)`;
        rightBrowRef.current.style.transform = `translate(-50%, calc(-50% + ${liftY.toFixed(
          2
        )}px)) rotate(${(frame.browTiltDeg * (frame.state === 'teasing' ? -0.4 : 1)).toFixed(
          2
        )}deg)`;
      }

      // 4. Subtle Cheek Smile Warmth
      if (cheekWarmthRef.current) {
        cheekWarmthRef.current.style.opacity = frame.cheekWarmthOpacity.toFixed(2);
      }

      // 5. Lower Jaw & Lip-Sync Mouth Deformation
      if (jawRef.current) {
        jawRef.current.style.transform = `translate3d(0, ${frame.jawDropPx.toFixed(
          2
        )}px, 0) scaleY(${(1 + frame.jawDropPx * 0.0085).toFixed(4)})`;
      }

      if (mouthWrapRef.current) {
        mouthWrapRef.current.style.opacity = frame.mouthOpacity.toFixed(2);
      }

      if (
        mouthOpenRef.current &&
        mouthUpperRef.current &&
        mouthLowerRef.current &&
        mouthTeethRef.current
      ) {
        const w = 14 + frame.mouthSpread;
        const yTop = 14 - (frame.state === 'happy' || frame.state === 'teasing' ? 0.9 : 0);
        const yBot = 14 + frame.mouthOpenHeight;
        const cornerLift = frame.mouthCornerLift;

        const cavityPath = `M ${22 - w} ${14 + cornerLift} Q 22 ${yTop - 1.6} ${22 + w} ${
          14 + cornerLift
        } Q 22 ${yBot + 2.0} ${22 - w} ${14 + cornerLift} Z`;
        mouthOpenRef.current.setAttribute('d', cavityPath);

        const upperLipPath = `M ${22 - w - 1} ${14 + cornerLift} Q 22 ${yTop - 2.5} ${22 + w + 1} ${
          14 + cornerLift
        }`;
        mouthUpperRef.current.setAttribute('d', upperLipPath);

        const lowerLipPath = `M ${22 - w * 0.88} ${14 + cornerLift + 0.5} Q 22 ${
          yBot + 2.8
        } ${22 + w * 0.88} ${14 + cornerLift + 0.5}`;
        mouthLowerRef.current.setAttribute('d', lowerLipPath);

        const teethPath = frame.showTeeth
          ? `M ${22 - w * 0.65} ${yTop + 0.6} Q 22 ${yTop + 2.3} ${22 + w * 0.65} ${yTop + 0.6} Z`
          : 'M 0 0';
        mouthTeethRef.current.setAttribute('d', teethPath);
      }

      // 6. Voice-Reactive Studio Aura & Thinking Halo
      if (auraRef.current) {
        auraRef.current.style.transform = `scale(${frame.auraScale.toFixed(3)})`;
        auraRef.current.style.opacity = frame.auraOpacity.toFixed(2);
      }

      if (thinkingRingRef.current) {
        thinkingRingRef.current.style.opacity = String(frame.thinkingRingOpacity);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [voiceRef]);

  const accentAura =
    persona === 'male'
      ? 'radial-gradient(circle at 50% 42%, rgba(56, 189, 248, 0.36), rgba(37, 99, 235, 0.18) 46%, rgba(10, 12, 22, 0.92) 78%)'
      : 'radial-gradient(circle at 50% 42%, rgba(223, 181, 213, 0.40), rgba(107, 45, 92, 0.24) 48%, rgba(14, 10, 20, 0.94) 78%)';

  return (
    <div
      ref={stageRef}
      className="relative w-full h-full overflow-hidden flex items-center justify-center bg-[#0D0A14] select-none"
    >
      {/* Ambient studio halo reactive to voice & character state */}
      <div
        ref={auraRef}
        className="absolute inset-0 pointer-events-none transition-opacity duration-300"
        style={{ background: accentAura }}
      />

      {/* Atmospheric pulse halo while thinking */}
      <div
        ref={thinkingRingRef}
        className="absolute inset-0 pointer-events-none transition-opacity duration-300 opacity-0 flex items-center justify-center"
      >
        <div
          className={`rounded-full animate-pulse border ${
            persona === 'male'
              ? 'border-sky-300/40 shadow-[0_0_55px_rgba(56,189,248,0.25)]'
              : 'border-[#DFB5D5]/45 shadow-[0_0_55px_rgba(223,181,213,0.28)]'
          } ${compact ? 'w-36 h-36' : 'w-64 h-64 sm:w-80 sm:h-80'}`}
        />
      </div>

      {/* 3D-Perspective Human Portrait Rig */}
      <div
        ref={headRigRef}
        className={`relative will-change-transform flex items-center justify-center ${
          compact
            ? 'h-full aspect-square max-w-[230px]'
            : 'h-[92%] max-h-[540px] aspect-square max-w-[92vw]'
        }`}
      >
        <div className="relative w-full h-full rounded-full sm:rounded-3xl overflow-hidden shadow-2xl border border-white/12">
          <img
            src={portraitSrc}
            alt={persona === 'male' ? 'Léo — Compagnon PRUNELLE' : 'LIA — Compagne PRUNELLE'}
            draggable={false}
            className="w-full h-full object-cover object-[50%_24%] pointer-events-none"
          />

          {/* Subtle lower jaw stretch slice during speech */}
          <div
            ref={jawRef}
            className="absolute inset-x-0 bottom-0 h-[44%] overflow-hidden pointer-events-none will-change-transform"
            style={{
              maskImage:
                'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.92) 32%, black 100%)',
              WebkitMaskImage:
                'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.92) 32%, black 100%)',
            }}
          >
            <img
              src={portraitSrc}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="w-full h-[227%] max-w-none object-cover object-[50%_24%] -translate-y-[56%]"
            />
          </div>

          {/* Subtle Cheek Smile Warmth */}
          <div
            ref={cheekWarmthRef}
            aria-hidden="true"
            className="absolute inset-x-0 pointer-events-none opacity-0"
            style={{
              top: cal.cheekY,
              height: '9%',
              background:
                'radial-gradient(ellipse 14% 70% at 36% 50%, rgba(244, 130, 145, 0.22), transparent 72%), radial-gradient(ellipse 14% 70% at 64% 50%, rgba(244, 130, 145, 0.22), transparent 72%)',
            }}
          />

          {/* Subtle Expressive Eyebrow Accent Overlays */}
          <div
            ref={leftBrowRef}
            aria-hidden="true"
            className="absolute pointer-events-none will-change-transform rounded-full"
            style={{
              top: cal.browY,
              left: cal.leftEyeX,
              width: '9.5%',
              height: '1.6%',
              transform: 'translate(-50%, -50%)',
              background: cal.browTint,
              filter: lowRamMode ? undefined : 'blur(1.2px)',
            }}
          />
          <div
            ref={rightBrowRef}
            aria-hidden="true"
            className="absolute pointer-events-none will-change-transform rounded-full"
            style={{
              top: cal.browY,
              left: cal.rightEyeX,
              width: '9.5%',
              height: '1.6%',
              transform: 'translate(-50%, -50%)',
              background: cal.browTint,
              filter: lowRamMode ? undefined : 'blur(1.2px)',
            }}
          />

          {/* Natural Eye Specular Gaze Shimmer */}
          <div
            ref={leftGlintRef}
            aria-hidden="true"
            className="absolute pointer-events-none rounded-full bg-white/80"
            style={{
              top: cal.eyeY,
              left: cal.leftEyeX,
              width: '1.3%',
              height: '1.3%',
              transform: 'translate(-50%, -50%)',
              opacity: 0.3,
            }}
          />
          <div
            ref={rightGlintRef}
            aria-hidden="true"
            className="absolute pointer-events-none rounded-full bg-white/80"
            style={{
              top: cal.eyeY,
              left: cal.rightEyeX,
              width: '1.3%',
              height: '1.3%',
              transform: 'translate(-50%, -50%)',
              opacity: 0.3,
            }}
          />

          {/* Left Eyelid Blink Overlay */}
          <div
            ref={leftLidRef}
            aria-hidden="true"
            className="absolute pointer-events-none origin-top will-change-transform rounded-full"
            style={{
              top: cal.eyeY,
              left: cal.leftEyeX,
              width: '8.6%',
              height: '4.6%',
              transform: 'translate(-50%, -45%) scaleY(0.02)',
              background: `linear-gradient(to bottom, ${cal.skinShadow}, rgba(45, 28, 25, 0.82))`,
              filter: lowRamMode ? undefined : 'blur(1px)',
            }}
          />

          {/* Right Eyelid Blink Overlay */}
          <div
            ref={rightLidRef}
            aria-hidden="true"
            className="absolute pointer-events-none origin-top will-change-transform rounded-full"
            style={{
              top: cal.eyeY,
              left: cal.rightEyeX,
              width: '8.6%',
              height: '4.6%',
              transform: 'translate(-50%, -45%) scaleY(0.02)',
              background: `linear-gradient(to bottom, ${cal.skinShadow}, rgba(45, 28, 25, 0.82))`,
              filter: lowRamMode ? undefined : 'blur(1px)',
            }}
          />

          {/* Calibrated Natural Mouth & Lip-Sync Overlay */}
          <div
            ref={mouthWrapRef}
            aria-hidden="true"
            className="absolute pointer-events-none will-change-transform"
            style={{
              top: cal.mouthY,
              left: cal.mouthX,
              width: '13.5%',
              height: '8.8%',
              transform: 'translate(-50%, -45%)',
              opacity: 0.1,
            }}
          >
            <svg viewBox="0 0 44 30" className="w-full h-full overflow-visible">
              <path
                ref={mouthOpenRef}
                d="M 8 14 Q 22 14 36 14 Q 22 15 8 14 Z"
                fill={cal.lipInner}
              />
              <path ref={mouthTeethRef} d="M 0 0" fill={cal.teethTint} />
              <path
                ref={mouthUpperRef}
                d="M 7 14 Q 22 12.5 37 14"
                fill="none"
                stroke={cal.lipOuter}
                strokeWidth="2.1"
                strokeLinecap="round"
              />
              <path
                ref={mouthLowerRef}
                d="M 10 15.5 Q 22 17 34 15.5"
                fill="none"
                stroke={cal.lipLower}
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </div>

          {/* Cinematic studio vignette */}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                'radial-gradient(circle at 50% 42%, transparent 56%, rgba(10, 7, 16, 0.72) 100%)',
            }}
          />
        </div>
      </div>
    </div>
  );
}
