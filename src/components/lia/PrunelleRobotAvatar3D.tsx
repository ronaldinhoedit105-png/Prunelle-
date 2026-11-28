import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { LiaAvatarPersona, LiaExpression } from '../../types/prunelle';
import type { LiaFocusPhase, VoiceTelemetryRef } from './LiaFocusParticles3D';
import {
  LiaAnimationController,
  type LiaCharacterState,
} from '../../lib/liaAnimationController';

export interface PrunelleRobotAvatar3DProps {
  phase: LiaFocusPhase;
  voiceRef: React.MutableRefObject<VoiceTelemetryRef>;
  persona?: LiaAvatarPersona;
  expression?: LiaExpression;
  compact?: boolean;
  happyUntilMs?: number;
  lowRamMode?: boolean;
  isExplaining?: boolean;
  onCharacterStateChange?: (state: LiaCharacterState) => void;
  className?: string;
}

function detectAndroidLowSpec(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory || 4;
  return isAndroid && (cores <= 4 || mem <= 4);
}

const _tmpVec = new THREE.Vector3();

function ExpressiveRobotSvg({
  persona,
  phase,
  expression,
  voiceRef,
  happyUntilMs = 0,
  isExplaining = false,
  onCharacterStateChange,
}: {
  persona: LiaAvatarPersona;
  phase: LiaFocusPhase;
  expression: LiaExpression;
  voiceRef: React.MutableRefObject<VoiceTelemetryRef>;
  happyUntilMs?: number;
  isExplaining?: boolean;
  onCharacterStateChange?: (state: LiaCharacterState) => void;
}) {
  const isMale = persona === 'male';
  const shellStroke = isMale ? '#2563EB' : '#6B2D5C';
  const crownFill = isMale ? '#1E3A8A' : '#6B2D5C';
  const bodyFill = isMale ? '#E2E8F0' : '#F4EEF6';
  const defaultEyeColor = isMale ? '#38BDF8' : '#6EE7FF';
  const defaultGlowColor = isMale ? '#3B82F6' : '#DF7AC8';
  const mouthFill = isMale ? '#60A5FA' : '#F472B6';

  const bodyGroupRef = useRef<SVGGElement | null>(null);
  const headGroupRef = useRef<SVGGElement | null>(null);
  const leftEyeGroupRef = useRef<SVGGElement | null>(null);
  const rightEyeGroupRef = useRef<SVGGElement | null>(null);
  const leftIrisRef = useRef<SVGCircleElement | null>(null);
  const rightIrisRef = useRef<SVGCircleElement | null>(null);
  const leftPupilRef = useRef<SVGCircleElement | null>(null);
  const rightPupilRef = useRef<SVGCircleElement | null>(null);
  const leftBrowRef = useRef<SVGLineElement | null>(null);
  const rightBrowRef = useRef<SVGLineElement | null>(null);
  const chestCoreRef = useRef<SVGCircleElement | null>(null);
  const leftTipRef = useRef<SVGCircleElement | null>(null);
  const rightTipRef = useRef<SVGCircleElement | null>(null);
  const blushGroupRef = useRef<SVGGElement | null>(null);
  const mouthBarRefs = useRef<(SVGRectElement | null)[]>([]);
  const svgBlinkRef = useRef<boolean>(false);
  const eyeExprModRef = useRef<{ left: number; right: number }>({ left: 1, right: 1 });

  const syncSvgEyes = () => {
    const isBlinking = svgBlinkRef.current;
    const { left, right } = eyeExprModRef.current;
    if (leftEyeGroupRef.current) {
      leftEyeGroupRef.current.style.transform = isBlinking
        ? 'scaleY(0.08)'
        : `scaleY(${left.toFixed(3)})`;
      leftEyeGroupRef.current.style.opacity = isBlinking ? '0.35' : '1';
    }
    if (rightEyeGroupRef.current) {
      rightEyeGroupRef.current.style.transform = isBlinking
        ? 'scaleY(0.08)'
        : `scaleY(${right.toFixed(3)})`;
      rightEyeGroupRef.current.style.opacity = isBlinking ? '0.35' : '1';
    }
  };

  const controllerRef = useRef<LiaAnimationController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new LiaAnimationController();
  }

  const propsRef = useRef({
    phase,
    expression,
    happyUntilMs,
    isExplaining,
    onCharacterStateChange,
  });
  propsRef.current = {
    phase,
    expression,
    happyUntilMs,
    isExplaining,
    onCharacterStateChange,
  };

  // Periodic randomized SVG eye blink driven by CSS transform & opacity transitions
  useEffect(() => {
    let waitTimer = 0;
    let openTimer = 0;
    let disposed = false;

    const scheduleNextBlink = (delayOverrideMs?: number) => {
      if (disposed) return;
      const delayMs = delayOverrideMs ?? 2100 + Math.random() * 2800;
      waitTimer = window.setTimeout(() => {
        if (disposed) return;
        svgBlinkRef.current = true;
        syncSvgEyes();

        openTimer = window.setTimeout(() => {
          if (disposed) return;
          svgBlinkRef.current = false;
          syncSvgEyes();
          const quickDouble = Math.random() < 0.2;
          scheduleNextBlink(quickDouble ? 170 : undefined);
        }, 130);
      }, delayMs);
    };

    scheduleNextBlink(1200 + Math.random() * 1400);
    return () => {
      disposed = true;
      window.clearTimeout(waitTimer);
      window.clearTimeout(openTimer);
    };
  }, []);

  useEffect(() => {
    const controller = controllerRef.current!;
    controller.reset(performance.now());
    let raf = 0;

    const loop = (now: number) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        raf = requestAnimationFrame(loop);
        return;
      }

      const {
        phase: curPhase,
        expression: curExpr,
        happyUntilMs: curHappy,
        isExplaining: curExplaining,
        onCharacterStateChange: notifyState,
      } = propsRef.current;

      // Throttle lightweight 2D SVG robot at 30fps for modest Android devices
      const stepRes = controller.step(now, {
        phase: curPhase,
        expression: curExpr,
        voice: voiceRef.current,
        isExplaining: curExplaining,
        happyUntilMs: curHappy,
        lowRamMode: true,
        nowEpochMs: Date.now(),
      });

      if (!stepRes) {
        raf = requestAnimationFrame(loop);
        return;
      }

      const { frame, stateChanged } = stepRes;
      if (stateChanged && notifyState) {
        notifyState(frame.state);
      }

      const t = now * 0.001;
      const isSpeakingState =
        curPhase === 'speaking' ||
        frame.state === 'talking' ||
        frame.state === 'explaining';

      // Dynamic status colors
      const eyeHex =
        frame.state === 'listening'
          ? '#38E8A5'
          : frame.state === 'thinking'
          ? '#F5B841'
          : isSpeakingState
          ? isMale
            ? '#60E0FF'
            : '#74E5FF'
          : defaultEyeColor;

      const glowHex =
        frame.state === 'listening'
          ? '#38E8A5'
          : frame.state === 'thinking'
          ? '#F5B841'
          : defaultGlowColor;

      if (leftIrisRef.current) leftIrisRef.current.setAttribute('fill', eyeHex);
      if (rightIrisRef.current) rightIrisRef.current.setAttribute('fill', eyeHex);
      if (chestCoreRef.current) {
        chestCoreRef.current.setAttribute('fill', glowHex);
        chestCoreRef.current.setAttribute(
          'opacity',
          (0.75 + frame.smoothLevel * 0.25).toFixed(2)
        );
      }
      if (leftTipRef.current) leftTipRef.current.setAttribute('fill', glowHex);
      if (rightTipRef.current) rightTipRef.current.setAttribute('fill', glowHex);

      // Torso breathing & micro-sway
      if (bodyGroupRef.current) {
        const bobY = Math.sin(t * 1.9) * 2.1;
        bodyGroupRef.current.style.transform = `translateY(${bobY.toFixed(2)}px)`;
      }

      // Head tilt & bobbing
      if (headGroupRef.current) {
        const headBobY = frame.headShiftY * 0.55;
        const headShiftX = frame.headShiftX * 0.45;
        headGroupRef.current.style.transform = `translate(${headShiftX.toFixed(
          2
        )}px, ${headBobY.toFixed(2)}px) rotate(${frame.headTiltDeg.toFixed(2)}deg)`;
      }

      // Emotional eye scaling (blinking itself uses the randomized CSS transform/opacity transition)
      const exprModL =
        frame.state === 'happy'
          ? 0.72
          : frame.state === 'surprised'
          ? 1.18
          : frame.state === 'listening'
          ? 1.1
          : 1;
      const exprModR = frame.state === 'teasing' ? 0.36 : exprModL;
      eyeExprModRef.current = { left: exprModL, right: exprModR };
      syncSvgEyes();

      // Eye gaze highlights
      if (leftPupilRef.current && rightPupilRef.current) {
        const gx = (frame.eyeGazeX * 0.55).toFixed(2);
        const gy = (frame.eyeGazeY * 0.45).toFixed(2);
        leftPupilRef.current.setAttribute('cx', String(82 + Number(gx)));
        leftPupilRef.current.setAttribute('cy', String(71 + Number(gy)));
        rightPupilRef.current.setAttribute('cx', String(122 + Number(gx)));
        rightPupilRef.current.setAttribute('cy', String(71 + Number(gy)));
      }

      // Expressive Brows
      if (leftBrowRef.current && rightBrowRef.current) {
        const lift = -frame.browLiftPx * 0.9;
        const leftY1 = 60 + lift + (frame.state === 'empathetic' ? 2.5 : 0);
        const leftY2 =
          60 +
          lift +
          (frame.state === 'empathetic' ? -2.0 : frame.state === 'teasing' ? 2.5 : 0);
        const rightY1 =
          60 +
          lift +
          (frame.state === 'empathetic' ? -2.0 : frame.state === 'teasing' ? -2.5 : 0);
        const rightY2 = 60 + lift + (frame.state === 'empathetic' ? 2.5 : 0);
        leftBrowRef.current.setAttribute('y1', leftY1.toFixed(1));
        leftBrowRef.current.setAttribute('y2', leftY2.toFixed(1));
        leftBrowRef.current.setAttribute('stroke', eyeHex);
        rightBrowRef.current.setAttribute('y1', rightY1.toFixed(1));
        rightBrowRef.current.setAttribute('y2', rightY2.toFixed(1));
        rightBrowRef.current.setAttribute('stroke', eyeHex);
      }

      // Cheek blush
      if (blushGroupRef.current) {
        blushGroupRef.current.style.opacity = !isMale
          ? frame.cheekWarmthOpacity.toFixed(2)
          : '0';
      }

      // Audio-synced 7-bar mouth with emotional smile/smirk/O curvature
      for (let i = 0; i < 7; i++) {
        const bar = mouthBarRefs.current[i];
        if (!bar) continue;
        const distFromCenter = Math.abs(i - 3) / 3;
        let h = 4;
        let yOffset = 0;

        if (isSpeakingState) {
          const band =
            i < 2 || i > 4 ? frame.smoothHigh : i === 3 ? frame.smoothLevel : frame.smoothMid;
          const env = Math.max(frame.smoothLevel * 0.78, band);
          const harmonic = 0.68 + 0.32 * Math.sin(t * 21 + i * 1.4);
          h = 4 + (1 - distFromCenter * 0.36) * env * 15 * harmonic;
          if (frame.state === 'happy') {
            yOffset = -distFromCenter * 2.0;
          }
        } else if (frame.state === 'thinking') {
          h = 4 + 4.5 * (0.5 + 0.5 * Math.sin(t * 6.5 + i * 0.9));
        } else if (frame.state === 'listening') {
          h = 4 + (1 - distFromCenter * 0.3) * frame.smoothLevel * 7.5;
        } else if (frame.state === 'surprised') {
          h = i >= 2 && i <= 4 ? 13 - Math.abs(i - 3) * 2.2 : 4;
        } else if (frame.state === 'happy') {
          h = 4.2 + distFromCenter * 1.4;
          yOffset = -distFromCenter * 3.0 + 1.1;
        } else if (frame.state === 'teasing') {
          h = 4.2 + (i > 3 ? 2.2 : 0);
          yOffset = (3 - i) * 0.55;
        } else if (frame.state === 'empathetic') {
          h = 3.8;
          yOffset = distFromCenter * 2.2 - 0.8;
        }

        const clampedH = Math.max(3, Math.min(18, h));
        bar.setAttribute('height', clampedH.toFixed(1));
        bar.setAttribute('y', (91 + yOffset - clampedH / 2).toFixed(1));
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [voiceRef, isMale, defaultEyeColor, defaultGlowColor]);

  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#110C18] text-white p-3">
      <svg
        viewBox="0 0 200 190"
        className={`w-40 h-40 sm:w-44 sm:h-44 transition-transform duration-300 ${
          phase !== 'speaking' ? 'prunelle-robot-idle' : ''
        }`}
        role="img"
        aria-label={isMale ? 'Robot LIA Garçon' : 'Robot LIA Fille'}
      >
        <ellipse cx="100" cy="176" rx="50" ry="8" fill="#06040A" />
        <g ref={bodyGroupRef}>
          {/* Torso */}
          <rect
            x={isMale ? 62 : 68}
            y="114"
            width={isMale ? 76 : 64}
            height="50"
            rx={isMale ? 14 : 22}
            fill={bodyFill}
            stroke={shellStroke}
            strokeWidth="4"
          />
          <circle ref={chestCoreRef} cx="100" cy="138" r="10" fill={defaultGlowColor} opacity="0.92" />

          {/* Articulated Head Group */}
          <g ref={headGroupRef} style={{ transformOrigin: '100px 85px' }}>
            {/* Antennae */}
            <line
              x1="72"
              y1="42"
              x2={isMale ? 66 : 62}
              y2="20"
              stroke="#94A3B8"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
            <circle ref={leftTipRef} cx={isMale ? 66 : 62} cy="17" r="5" fill={defaultGlowColor} />
            <line
              x1="128"
              y1="42"
              x2={isMale ? 134 : 138}
              y2="20"
              stroke="#94A3B8"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
            <circle ref={rightTipRef} cx={isMale ? 134 : 138} cy="17" r="5" fill={defaultGlowColor} />

            {/* Ear pods */}
            <rect x="38" y="64" width="12" height="30" rx={isMale ? 4 : 6} fill="#64748B" />
            <rect x="150" y="64" width="12" height="30" rx={isMale ? 4 : 6} fill="#64748B" />

            {/* Head Shell */}
            <rect
              x="48"
              y="40"
              width="104"
              height="72"
              rx={isMale ? 20 : 32}
              fill={bodyFill}
              stroke={shellStroke}
              strokeWidth="4"
            />
            <path
              d={
                isMale
                  ? 'M52 56 Q100 32 148 56 L146 42 Q100 28 54 42 Z'
                  : 'M50 58 Q100 28 150 58 L145 40 Q100 24 55 40 Z'
              }
              fill={crownFill}
            />

            {/* Visor Screen */}
            <rect x="58" y="54" width="84" height="46" rx={isMale ? 10 : 16} fill="#0B0914" />

            {/* Cheek Blush for LIA Fille */}
            <g ref={blushGroupRef} style={{ opacity: 0 }}>
              <ellipse cx="70" cy="84" rx="6" ry="3.2" fill="#F472B6" />
              <ellipse cx="130" cy="84" rx="6" ry="3.2" fill="#F472B6" />
            </g>

            {/* Expressive Brows */}
            <line
              ref={leftBrowRef}
              x1="70"
              y1="60"
              x2="88"
              y2="60"
              stroke={defaultEyeColor}
              strokeWidth={isMale ? 3.2 : 2.2}
              strokeLinecap="round"
              opacity="0.88"
            />
            <line
              ref={rightBrowRef}
              x1="112"
              y1="60"
              x2="130"
              y2="60"
              stroke={defaultEyeColor}
              strokeWidth={isMale ? 3.2 : 2.2}
              strokeLinecap="round"
              opacity="0.88"
            />

            {/* Eyes (CSS transform & opacity transitions for natural random blinking) */}
            <g
              ref={leftEyeGroupRef}
              style={{
                transformOrigin: '80px 73px',
                transition: 'transform 95ms cubic-bezier(0.4, 0, 0.2, 1), opacity 95ms ease-in-out',
              }}
            >
              <circle ref={leftIrisRef} cx="80" cy="73" r="7.5" fill={defaultEyeColor} />
              <circle ref={leftPupilRef} cx="82" cy="71" r="2.2" fill="#FFFFFF" />
            </g>
            <g
              ref={rightEyeGroupRef}
              style={{
                transformOrigin: '120px 73px',
                transition: 'transform 95ms cubic-bezier(0.4, 0, 0.2, 1), opacity 95ms ease-in-out',
              }}
            >
              <circle ref={rightIrisRef} cx="120" cy="73" r="7.5" fill={defaultEyeColor} />
              <circle ref={rightPupilRef} cx="122" cy="71" r="2.2" fill="#FFFFFF" />
            </g>

            {/* Audio-Synced 7-Bar Mouth */}
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <rect
                key={i}
                ref={(el) => {
                  mouthBarRefs.current[i] = el;
                }}
                x={78 + i * 6.5}
                y={89}
                width="4"
                height="4"
                rx="2"
                fill={mouthFill}
              />
            ))}
          </g>
        </g>
      </svg>
      <span className="mt-1 text-[11px] font-medium text-white/75">
        {isMale ? 'LIA Garçon · Mode léger actif' : 'LIA Fille · Mode léger actif'}
      </span>
    </div>
  );
}

export function PrunelleRobotAvatar3D({
  phase,
  voiceRef,
  persona = 'female',
  expression = 'neutral',
  compact = false,
  happyUntilMs = 0,
  lowRamMode = false,
  isExplaining = false,
  onCharacterStateChange,
  className = '',
}: PrunelleRobotAvatar3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const phaseRef = useRef<LiaFocusPhase>(phase);
  const expressionRef = useRef<LiaExpression>(expression);
  const compactRef = useRef<boolean>(compact);
  const happyUntilRef = useRef<number>(happyUntilMs);
  const isExplainingRef = useRef<boolean>(isExplaining);
  const stateCallbackRef = useRef(onCharacterStateChange);
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });

  const [webglFailed, setWebglFailed] = useState(false);

  phaseRef.current = phase;
  expressionRef.current = expression;
  compactRef.current = compact;
  happyUntilRef.current = happyUntilMs;
  isExplainingRef.current = isExplaining;
  stateCallbackRef.current = onCharacterStateChange;

  useEffect(() => {
    if (lowRamMode) return;
    const container = containerRef.current;
    if (!container) return;

    setWebglFailed(false);
    let disposed = false;
    let rafId = 0;
    let fenceTimeoutId = 0;
    let renderer: THREE.WebGLRenderer | null = null;
    let pmremGenerator: THREE.PMREMGenerator | null = null;
    let envRenderTarget: THREE.WebGLRenderTarget | null = null;
    let roomEnv: RoomEnvironment | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const disposableGeometries: THREE.BufferGeometry[] = [];
    const disposableMaterials: THREE.Material[] = [];
    const disposableTextures: THREE.Texture[] = [];

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      disposableGeometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      disposableMaterials.push(m);
      return m;
    };

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !detectAndroidLowSpec(),
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const gl = renderer.getContext();
    let isSoftwareGl = false;
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const unmasked = dbg
        ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
        : '';
      isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render|Mesa/i.test(unmasked);
    } catch {
      isSoftwareGl = false;
    }

    const lowSpecAndroid = detectAndroidLowSpec();
    const maxDpr = isSoftwareGl || lowSpecAndroid ? 1.2 : 1.75;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, maxDpr);

    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(container.clientWidth || 320, container.clientHeight || 260);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !isSoftwareGl && !lowSpecAndroid;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      if (!disposed) setWebglFailed(true);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const isMale = persona === 'male';
    const scene = new THREE.Scene();
    const bgHex = isMale ? '#0B101C' : '#110C18';
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, 0.085);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    camera.position.set(0, 1.35, compact ? 4.35 : 4.05);
    camera.lookAt(0, 1.15, 0);

    // Environment & Studio 3-Point Lighting
    pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();
    roomEnv = new RoomEnvironment();
    envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRenderTarget.texture;
    scene.environmentIntensity = 0.85;

    const hemiLight = new THREE.HemisphereLight(
      isMale ? '#B5D6FF' : '#C7D9FF',
      isMale ? '#121F38' : '#28172E',
      0.75
    );
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#FFEEDB', 1.85);
    keyLight.position.set(2.8, 4.2, 3.6);
    if (renderer.shadowMap.enabled) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.width = 512;
      keyLight.shadow.mapSize.height = 512;
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 12;
      keyLight.shadow.bias = -0.001;
    }
    scene.add(keyLight);

    const primaryRimLight = new THREE.PointLight(isMale ? '#3B82F6' : '#DF7AC8', 2.45, 9);
    primaryRimLight.position.set(-2.2, 2.1, -1.7);
    scene.add(primaryRimLight);

    const secondaryRimLight = new THREE.PointLight(isMale ? '#38E8FF' : '#5AD2FF', 1.7, 8.5);
    secondaryRimLight.position.set(2.3, 1.7, -1.6);
    scene.add(secondaryRimLight);

    // Contact shadow on studio floor
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sCtx = shadowCanvas.getContext('2d');
    if (sCtx) {
      const grad = sCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
      grad.addColorStop(0, 'rgba(6, 3, 10, 0.82)');
      grad.addColorStop(0.55, 'rgba(12, 7, 20, 0.42)');
      grad.addColorStop(1, 'rgba(17, 12, 24, 0)');
      sCtx.fillStyle = grad;
      sCtx.fillRect(0, 0, 128, 128);
    }
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    disposableTextures.push(shadowTex);

    const floorShadow = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(3.4, 3.4)),
      trackMat(
        new THREE.MeshBasicMaterial({
          map: shadowTex,
          transparent: true,
          depthWrite: false,
        })
      )
    );
    floorShadow.rotation.x = -Math.PI / 2;
    floorShadow.position.y = 0.002;
    scene.add(floorShadow);

    // Distinct Materials per Persona (Fille vs Garçon)
    const primaryBodyMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: isMale ? '#DCE4F2' : '#F5EEF7',
        roughness: isMale ? 0.36 : 0.3,
        metalness: isMale ? 0.28 : 0.14,
      })
    );
    const accentShellMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: isMale ? '#1E4B8F' : '#6B2D5C',
        roughness: 0.28,
        metalness: 0.42,
      })
    );
    const brushedMetalMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: isMale ? '#728099' : '#958CA3',
        roughness: 0.42,
        metalness: 0.85,
      })
    );
    const darkCarbonMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: isMale ? '#161D2B' : '#221C29',
        roughness: 0.56,
        metalness: 0.3,
      })
    );
    const visorBackdropMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: isMale ? '#080D1A' : '#0D0A14',
      })
    );
    const visorGlassMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: isMale ? '#080D1A' : '#0D0A14',
        roughness: 0.12,
        metalness: 0.18,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        reflectivity: 0.9,
      })
    );
    const coreGlowMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: isMale ? '#BAE6FD' : '#F4C6E8',
        emissive: isMale ? '#3B82F6' : '#D86BC0',
        emissiveIntensity: 1.45,
        roughness: 0.24,
        metalness: 0.1,
      })
    );
    const eyeGlowMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#E9FBFF',
        emissive: isMale ? '#38BDF8' : '#58D6FF',
        emissiveIntensity: 2.05,
        roughness: 0.24,
        metalness: 0.05,
      })
    );
    const mouthGlowMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: isMale ? '#E0F2FE' : '#FFE6FA',
        emissive: isMale ? '#60A5FA' : '#EC8BD6',
        emissiveIntensity: 1.65,
        roughness: 0.26,
        metalness: 0.08,
      })
    );
    const antennaTipMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: isMale ? '#D8F3FF' : '#FFE3F8',
        emissive: isMale ? '#38E8FF' : '#FF7EDB',
        emissiveIntensity: 1.55,
        roughness: 0.24,
        metalness: 0.12,
      })
    );
    const cheekBlushMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#FF9BD6',
        emissive: '#FF5CB8',
        emissiveIntensity: 0.85,
        transparent: true,
        opacity: 0.0,
        roughness: 0.4,
      })
    );

    const robotRoot = new THREE.Group();
    scene.add(robotRoot);

    // 1. Plinth Base
    const plinthBase = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.76, 0.88, 0.1, 36)),
      darkCarbonMat
    );
    plinthBase.position.y = 0.05;
    plinthBase.receiveShadow = true;
    robotRoot.add(plinthBase);

    const plinthRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.76, 0.022, 14, 48)),
      coreGlowMat
    );
    plinthRing.rotation.x = Math.PI / 2;
    plinthRing.position.y = 0.105;
    robotRoot.add(plinthRing);

    // 2. Sculpted Torso (broader athletic silhouette for Garçon, sleek tapered for Fille)
    const bodyGroup = new THREE.Group();
    bodyGroup.position.set(0, 0.42, 0);
    robotRoot.add(bodyGroup);

    const lowerColumn = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.18, 0.26, 0.34, 24)),
      brushedMetalMat
    );
    lowerColumn.position.y = -0.16;
    bodyGroup.add(lowerColumn);

    const torsoCore = new THREE.Mesh(
      trackGeo(
        new THREE.CylinderGeometry(
          isMale ? 0.52 : 0.44,
          isMale ? 0.38 : 0.32,
          0.64,
          32
        )
      ),
      primaryBodyMat
    );
    torsoCore.position.y = 0.2;
    torsoCore.castShadow = true;
    bodyGroup.add(torsoCore);

    const collarPlate = new THREE.Mesh(
      trackGeo(
        new THREE.CylinderGeometry(
          isMale ? 0.55 : 0.47,
          isMale ? 0.49 : 0.42,
          0.14,
          32
        )
      ),
      accentShellMat
    );
    collarPlate.position.y = 0.48;
    bodyGroup.add(collarPlate);

    const chestBezel = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(isMale ? 0.165 : 0.155, 0.032, 16, 36)),
      brushedMetalMat
    );
    chestBezel.position.set(0, 0.24, isMale ? 0.45 : 0.41);
    bodyGroup.add(chestBezel);

    const chestGem = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.135, 0.135, 0.04, isMale ? 6 : 28)),
      coreGlowMat
    );
    chestGem.rotation.x = Math.PI / 2;
    chestGem.position.set(0, 0.24, isMale ? 0.445 : 0.405);
    bodyGroup.add(chestGem);

    // 3. Arms
    const buildArm = (side: -1 | 1) => {
      const armPivot = new THREE.Group();
      armPivot.position.set(side * (isMale ? 0.6 : 0.52), 0.39, 0);
      const shoulderBall = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(isMale ? 0.145 : 0.125, 20, 16)),
        brushedMetalMat
      );
      armPivot.add(shoulderBall);

      const forearm = new THREE.Mesh(
        trackGeo(new THREE.CapsuleGeometry(isMale ? 0.095 : 0.08, 0.26, 8, 16)),
        primaryBodyMat
      );
      forearm.position.set(side * 0.05, -0.22, 0.04);
      forearm.rotation.z = side * (isMale ? 0.14 : 0.2);
      armPivot.add(forearm);

      const cuff = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(isMale ? 0.098 : 0.084, 0.018, 10, 24)),
        accentShellMat
      );
      cuff.rotation.x = Math.PI / 2;
      cuff.position.set(side * 0.065, -0.34, 0.05);
      armPivot.add(cuff);

      bodyGroup.add(armPivot);
      return armPivot;
    };
    const leftArm = buildArm(-1);
    const rightArm = buildArm(1);

    // 4. Neck
    const neckPivot = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(isMale ? 0.155 : 0.135, isMale ? 0.185 : 0.165, 0.2, 24)),
      brushedMetalMat
    );
    neckPivot.position.set(0, 0.61, 0);
    bodyGroup.add(neckPivot);

    // 5. Expressive Head Assembly
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.03, 0);
    bodyGroup.add(headGroup);

    const cranium = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.56, 36, 28)),
      primaryBodyMat
    );
    cranium.scale.set(isMale ? 1.11 : 1.05, isMale ? 0.9 : 0.88, isMale ? 0.96 : 0.93);
    cranium.castShadow = true;
    headGroup.add(cranium);

    const crownCap = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.545, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.43)),
      accentShellMat
    );
    crownCap.scale.set(isMale ? 1.12 : 1.06, isMale ? 0.92 : 0.91, isMale ? 0.97 : 0.94);
    crownCap.position.y = 0.02;
    headGroup.add(crownCap);

    // Persona-distinct Ear Pods & Halo/Side Fins
    const earPodL = new THREE.Mesh(
      trackGeo(
        isMale
          ? new THREE.CylinderGeometry(0.19, 0.19, 0.13, 6)
          : new THREE.CylinderGeometry(0.17, 0.17, 0.11, 24)
      ),
      brushedMetalMat
    );
    earPodL.rotation.z = Math.PI / 2;
    earPodL.position.set(isMale ? -0.63 : -0.59, 0.02, -0.02);
    headGroup.add(earPodL);

    const earPodR = earPodL.clone();
    earPodR.position.x = isMale ? 0.63 : 0.59;
    headGroup.add(earPodR);

    const earRingGeo = trackGeo(new THREE.TorusGeometry(0.14, 0.018, 12, 28));
    const earRingL = new THREE.Mesh(earRingGeo, coreGlowMat);
    earRingL.rotation.y = Math.PI / 2;
    earRingL.position.set(isMale ? -0.7 : -0.65, 0.02, -0.02);
    headGroup.add(earRingL);

    const earRingR = new THREE.Mesh(earRingGeo, coreGlowMat);
    earRingR.rotation.y = Math.PI / 2;
    earRingR.position.set(isMale ? 0.7 : 0.65, 0.02, -0.02);
    headGroup.add(earRingR);

    // LIA Fille sleek side-swept curved ear fins; LIA Garçon angular visor crest
    if (!isMale) {
      const finCurveL = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(-0.58, 0.16, -0.02),
        new THREE.Vector3(-0.68, -0.1, -0.08),
        new THREE.Vector3(-0.52, -0.32, -0.14)
      );
      const finL = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(finCurveL, 12, 0.036, 10, false)),
        accentShellMat
      );
      headGroup.add(finL);
      const finCurveR = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0.58, 0.16, -0.02),
        new THREE.Vector3(0.68, -0.1, -0.08),
        new THREE.Vector3(0.52, -0.32, -0.14)
      );
      const finR = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(finCurveR, 12, 0.036, 10, false)),
        accentShellMat
      );
      headGroup.add(finR);
    } else {
      const crest = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.11, 0.16, 0.56)),
        accentShellMat
      );
      crest.position.set(0, 0.5, -0.02);
      headGroup.add(crest);
    }

    // Twin Antennae
    const buildAntenna = (side: -1 | 1) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * (isMale ? 0.34 : 0.28), 0.44, -0.04);
      const curve = isMale
        ? new THREE.QuadraticBezierCurve3(
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(side * 0.04, 0.18, 0),
            new THREE.Vector3(side * 0.07, 0.34, 0.02)
          )
        : new THREE.QuadraticBezierCurve3(
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(side * 0.09, 0.22, -0.02),
            new THREE.Vector3(side * 0.15, 0.36, 0.04)
          );
      const stem = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(curve, 12, 0.02, 10, false)),
        brushedMetalMat
      );
      pivot.add(stem);

      const tip = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(0.052, 16, 14)),
        antennaTipMat
      );
      tip.position.set(side * (isMale ? 0.07 : 0.15), isMale ? 0.35 : 0.37, isMale ? 0.02 : 0.04);
      pivot.add(tip);
      headGroup.add(pivot);
      return pivot;
    };
    const leftAntenna = buildAntenna(-1);
    const rightAntenna = buildAntenna(1);

    // Visor Bezel & Glass
    const visorBezel = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(isMale ? 0.92 : 0.86, 0.5, 0.14)),
      darkCarbonMat
    );
    visorBezel.position.set(0, 0.02, 0.44);
    headGroup.add(visorBezel);

    const visorGlass = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(isMale ? 0.84 : 0.78, 0.42)),
      visorGlassMat
    );
    visorGlass.position.set(0, 0.02, 0.512);
    headGroup.add(visorGlass);

    // Expressive Eyes + Brows + Eyelid Shutters + Cheek Glow
    const eyesGroup = new THREE.Group();
    eyesGroup.position.set(0, 0.085, 0.518);
    headGroup.add(eyesGroup);

    const buildEye = (xOffset: number, side: -1 | 1) => {
      const eyeWrap = new THREE.Group();
      eyeWrap.position.set(xOffset, 0, 0);

      const irisRing = new THREE.Mesh(
        trackGeo(new THREE.RingGeometry(0.066, 0.095, 28)),
        eyeGlowMat
      );
      eyeWrap.add(irisRing);

      const pupil = new THREE.Mesh(
        trackGeo(new THREE.CircleGeometry(0.048, 24)),
        eyeGlowMat
      );
      pupil.position.z = 0.002;
      eyeWrap.add(pupil);

      // Expressive Brow / Eyelash Accent Bar (in front of eyelid shutters)
      const brow = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(isMale ? 0.19 : 0.17, isMale ? 0.028 : 0.02, 0.01)),
        eyeGlowMat
      );
      brow.position.set(0, 0.125, 0.008);
      brow.rotation.z = !isMale ? side * -0.08 : 0;
      eyeWrap.add(brow);

      // Feminine subtle outer lash wing for LIA Fille
      if (!isMale) {
        const lash = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(0.055, 0.016, 0.01)),
          eyeGlowMat
        );
        lash.position.set(side * 0.088, 0.072, 0.008);
        lash.rotation.z = side * 0.45;
        eyeWrap.add(lash);
      }

      // Eyelid shutter matching visor background so blinking cleanly closes the eye
      const upperLid = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(0.21, 0.105)),
        visorBackdropMat
      );
      upperLid.position.set(0, 0.155, 0.006);
      eyeWrap.add(upperLid);

      const lowerLid = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(0.21, 0.105)),
        visorBackdropMat
      );
      lowerLid.position.set(0, -0.155, 0.006);
      eyeWrap.add(lowerLid);

      eyesGroup.add(eyeWrap);
      return { eyeWrap, pupil, upperLid, lowerLid, brow };
    };
    const leftEye = buildEye(-0.19, -1);
    const rightEye = buildEye(0.19, 1);

    // Subtle glowing cheek pads (visible when happy/teasing on LIA Fille)
    const cheekL = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.052, 20)), cheekBlushMat);
    cheekL.position.set(-0.27, -0.045, 0.516);
    cheekL.scale.set(1.25, 0.65, 1);
    headGroup.add(cheekL);

    const cheekR = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.052, 20)), cheekBlushMat);
    cheekR.position.set(0.27, -0.045, 0.516);
    cheekR.scale.set(1.25, 0.65, 1);
    headGroup.add(cheekR);

    // 7-Bar Audio-Synced Equalizer Mouth
    const mouthGroup = new THREE.Group();
    mouthGroup.position.set(0, -0.095, 0.519);
    headGroup.add(mouthGroup);

    const barGeo = trackGeo(new THREE.BoxGeometry(0.036, 0.085, 0.012));
    const mouthBars: THREE.Mesh[] = [];
    for (let i = 0; i < 7; i++) {
      const bar = new THREE.Mesh(barGeo, mouthGlowMat);
      bar.position.x = (i - 3) * 0.062;
      bar.scale.y = 0.22;
      mouthGroup.add(bar);
      mouthBars.push(bar);
    }

    // Articulated Jaw Guard
    const jawGuard = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(isMale ? 0.52 : 0.44, 0.075, 0.14)),
      brushedMetalMat
    );
    jawGuard.position.set(0, -0.27, 0.45);
    headGroup.add(jawGuard);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const onPointerMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((ev.clientY - rect.top) / rect.height) * 2 - 1;
      pointerRef.current.x = Math.max(-1, Math.min(1, nx));
      pointerRef.current.y = Math.max(-1, Math.min(1, ny));
      pointerRef.current.active = true;
    };
    const onPointerLeave = () => {
      pointerRef.current.active = false;
    };
    container.addEventListener('pointermove', onPointerMove, { passive: true });
    container.addEventListener('pointerleave', onPointerLeave);

    resizeObserver = new ResizeObserver((entries) => {
      if (disposed || !renderer) return;
      for (const entry of entries) {
        const w = Math.max(1, entry.contentRect.width);
        const h = Math.max(1, entry.contentRect.height);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    const controller = new LiaAnimationController();
    controller.reset(performance.now());
    const throttleLowRam = lowRamMode || lowSpecAndroid || isSoftwareGl;

    let elapsed = 0;
    let lastNow = performance.now();
    let smoothLevel = 0;
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothHigh = 0;
    let smoothCamZ = compact ? 4.35 : 4.05;
    let isContainerVisible = true;
    let nextCuriosityAt = 3.2;
    let curiosityYaw = 0;
    let curiosityPitch = 0;

    const shouldPauseLoop = () => document.visibilityState === 'hidden' || !isContainerVisible;

    const afterDraw = (cb: FrameRequestCallback) => {
      if (disposed || shouldPauseLoop()) {
        rafId = 0;
        return;
      }
      if (isSoftwareGl && typeof (gl as WebGL2RenderingContext).fenceSync === 'function') {
        const gl2 = gl as WebGL2RenderingContext;
        const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (sync) {
          const pollFence = () => {
            if (disposed || shouldPauseLoop()) {
              gl2.deleteSync(sync);
              rafId = 0;
              return;
            }
            const status = gl2.clientWaitSync(sync, 0, 0);
            if (status === gl2.TIMEOUT_EXPIRED) {
              fenceTimeoutId = window.setTimeout(pollFence, 4);
            } else {
              gl2.deleteSync(sync);
              rafId = requestAnimationFrame(cb);
            }
          };
          fenceTimeoutId = window.setTimeout(pollFence, 4);
          return;
        }
      }
      rafId = requestAnimationFrame(cb);
    };

    const tick = (nowMs: number) => {
      if (disposed || !renderer) return;
      if (shouldPauseLoop()) {
        rafId = 0;
        return;
      }

      const curPhase = phaseRef.current;
      const curExpr = expressionRef.current;
      const curVoice = voiceRef.current;

      const stepRes = controller.step(nowMs, {
        phase: curPhase,
        expression: curExpr,
        voice: curVoice,
        isExplaining: isExplainingRef.current,
        happyUntilMs: happyUntilRef.current,
        lowRamMode: throttleLowRam,
        nowEpochMs: Date.now(),
      });

      if (!stepRes) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      const { frame, stateChanged } = stepRes;
      if (stateChanged && stateCallbackRef.current) {
        stateCallbackRef.current(frame.state);
      }

      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastNow) / 1000));
      lastNow = nowMs;
      elapsed += dt;

      const isHappy = frame.state === 'happy';
      const isTeasing = frame.state === 'teasing';
      const isEmpathetic = frame.state === 'empathetic';
      const isSurprised = frame.state === 'surprised';
      const isExplainingState = frame.state === 'explaining';
      const isSpeakingState =
        curPhase === 'speaking' ||
        frame.state === 'talking' ||
        isExplainingState;

      // Combine real-time audio analyser with controller syllabic fallback when speaking
      const rawLevel = Math.max(0, Math.min(1, curVoice.level || 0));
      const effectiveTargetLevel =
        isSpeakingState && rawLevel < 0.05 ? frame.smoothLevel : rawLevel;
      const effectiveTargetBass =
        isSpeakingState && rawLevel < 0.05
          ? frame.smoothLevel * 0.85
          : Math.max(0, Math.min(1, curVoice.bass || 0));
      const effectiveTargetMid =
        isSpeakingState && rawLevel < 0.05
          ? frame.smoothMid
          : Math.max(0, Math.min(1, curVoice.mid || effectiveTargetLevel));
      const effectiveTargetHigh =
        isSpeakingState && rawLevel < 0.05
          ? frame.smoothHigh
          : Math.max(0, Math.min(1, curVoice.high || effectiveTargetLevel * 0.72));

      smoothLevel = THREE.MathUtils.damp(smoothLevel, effectiveTargetLevel, 20, dt);
      smoothBass = THREE.MathUtils.damp(smoothBass, effectiveTargetBass, 18, dt);
      smoothMid = THREE.MathUtils.damp(smoothMid, effectiveTargetMid, 20, dt);
      smoothHigh = THREE.MathUtils.damp(smoothHigh, effectiveTargetHigh, 22, dt);

      const wantedZ = compactRef.current ? 4.35 : 3.95;
      if (Math.abs(smoothCamZ - wantedZ) > 0.001) {
        smoothCamZ = THREE.MathUtils.damp(smoothCamZ, wantedZ, 6, dt);
        camera.position.z = smoothCamZ;
        camera.lookAt(0, 1.16, 0);
      }

      // Periodic subtle curiosity look targets so idle never feels frozen
      if (elapsed >= nextCuriosityAt) {
        nextCuriosityAt = elapsed + 2.6 + Math.random() * 2.4;
        curiosityYaw = (Math.random() - 0.5) * 0.14;
        curiosityPitch = (Math.random() - 0.5) * 0.07;
      }

      // 1. Organic Breathing, Weight Sway & Conversational Torso Motion
      const breathY = Math.sin(elapsed * 2.15) * 0.026 + Math.sin(elapsed * 0.9) * 0.008;
      const speakBounce = isSpeakingState ? smoothBass * 0.04 : 0;
      const listenLean = curPhase === 'listening' ? 0.014 + smoothLevel * 0.024 : 0;
      bodyGroup.position.y = THREE.MathUtils.damp(
        bodyGroup.position.y,
        0.42 + breathY + speakBounce + listenLean,
        8,
        dt
      );
      bodyGroup.rotation.y = THREE.MathUtils.damp(
        bodyGroup.rotation.y,
        Math.sin(elapsed * 0.55) * 0.04 + (isExplainingState ? Math.sin(elapsed * 1.4) * 0.045 : 0),
        5,
        dt
      );
      bodyGroup.rotation.z = THREE.MathUtils.damp(
        bodyGroup.rotation.z,
        Math.sin(elapsed * 0.75) * 0.018,
        5,
        dt
      );
      bodyGroup.rotation.x = THREE.MathUtils.damp(
        bodyGroup.rotation.x,
        curPhase === 'listening' ? 0.045 : isSurprised ? -0.05 : Math.sin(elapsed * 1.1) * 0.015,
        6,
        dt
      );

      // 2. Expressive Head Orientation (3-axis natural turns, nods & pointer look)
      let targetHeadY = Math.sin(elapsed * 0.65) * 0.075 + curiosityYaw * 0.65;
      let targetHeadX = Math.sin(elapsed * 0.92) * 0.035 + curiosityPitch * 0.6;
      let targetHeadZ = Math.sin(elapsed * 0.5) * 0.024;

      if (curPhase === 'listening') {
        targetHeadZ = 0.095 + smoothLevel * 0.06;
        targetHeadX = -0.055 - smoothBass * 0.05;
        targetHeadY = 0.055 * Math.sin(elapsed * 1.35);
      } else if (curPhase === 'generating' || frame.state === 'thinking') {
        targetHeadY = 0.14 * Math.sin(elapsed * 1.45) + 0.06;
        targetHeadX = -0.10 + Math.cos(elapsed * 2.0) * 0.035;
        targetHeadZ = 0.07 + Math.sin(elapsed * 1.1) * 0.045;
      } else if (isSpeakingState) {
        const amp = isExplainingState ? 1.28 : 1.0;
        targetHeadY = Math.sin(elapsed * 2.2) * (0.055 + smoothMid * 0.11) * amp;
        targetHeadX = -0.02 + Math.sin(elapsed * 4.4) * (0.025 + smoothBass * 0.075);
        targetHeadZ = (isTeasing ? 0.08 : 0) + Math.cos(elapsed * 1.7) * 0.055 * amp;
      } else if (isSurprised) {
        targetHeadX = -0.11;
        targetHeadZ = -0.04;
        targetHeadY = Math.sin(elapsed * 1.2) * 0.04;
      } else if (isTeasing) {
        targetHeadZ = 0.125;
        targetHeadY = -0.095;
        targetHeadX = -0.04;
      } else if (isEmpathetic) {
        targetHeadZ = -0.105;
        targetHeadX = 0.06;
      } else if (isHappy) {
        targetHeadZ = Math.sin(elapsed * 3.8) * 0.085;
        targetHeadX = -0.055 + Math.sin(elapsed * 2.2) * 0.025;
      } else if (pointerRef.current.active) {
        targetHeadY = pointerRef.current.x * 0.26;
        targetHeadX = pointerRef.current.y * 0.15;
      }

      headGroup.rotation.y = THREE.MathUtils.damp(headGroup.rotation.y, targetHeadY, 7.5, dt);
      headGroup.rotation.x = THREE.MathUtils.damp(headGroup.rotation.x, targetHeadX, 7.5, dt);
      headGroup.rotation.z = THREE.MathUtils.damp(headGroup.rotation.z, targetHeadZ, 7.5, dt);

      // 3. Arm Gestures & Antenna Secondary Follow-Through
      const armWave = isExplainingState
        ? 0.14 + smoothMid * 0.28 + Math.sin(elapsed * 3.4) * 0.09
        : isSpeakingState
        ? smoothMid * 0.24 + Math.sin(elapsed * 3.8) * 0.065
        : curPhase === 'listening'
        ? 0.09 + smoothLevel * 0.08
        : isSurprised
        ? 0.22
        : Math.sin(elapsed * 1.65) * 0.048;
      leftArm.rotation.x = THREE.MathUtils.damp(leftArm.rotation.x, -armWave, 6.5, dt);
      rightArm.rotation.x = THREE.MathUtils.damp(
        rightArm.rotation.x,
        -(isExplainingState ? armWave * 0.72 + Math.cos(elapsed * 3.1) * 0.06 : armWave * 0.85),
        6.5,
        dt
      );
      leftArm.rotation.z = THREE.MathUtils.damp(
        leftArm.rotation.z,
        isHappy || isSurprised ? 0.19 : 0.035 + smoothLevel * 0.065,
        6.5,
        dt
      );
      rightArm.rotation.z = THREE.MathUtils.damp(
        rightArm.rotation.z,
        -(isHappy || isSurprised ? 0.19 : 0.035 + smoothLevel * 0.065),
        6.5,
        dt
      );

      const antSway = Math.sin(elapsed * 2.8) * 0.045 + smoothHigh * 0.14;
      leftAntenna.rotation.z = THREE.MathUtils.damp(leftAntenna.rotation.z, antSway, 11, dt);
      rightAntenna.rotation.z = THREE.MathUtils.damp(rightAntenna.rotation.z, -antSway, 11, dt);
      leftAntenna.rotation.x = THREE.MathUtils.damp(
        leftAntenna.rotation.x,
        -headGroup.rotation.x * 0.4 + Math.cos(elapsed * 2.2) * 0.03,
        10,
        dt
      );
      rightAntenna.rotation.x = leftAntenna.rotation.x;

      // 4. Crisp Natural Blinking + Emotional Eyelids & Eye Squint
      const blinkClose = Math.max(frame.lidCloseLeft, frame.lidCloseRight);
      const blinkLeft = frame.lidCloseLeft;
      const blinkRight = frame.lidCloseRight;

      // Slide upper & lower visor shutters across the eye ring during blinks
      leftEye.upperLid.visible = blinkLeft > 0.04;
      leftEye.lowerLid.visible = blinkLeft > 0.04;
      rightEye.upperLid.visible = blinkRight > 0.04;
      rightEye.lowerLid.visible = blinkRight > 0.04;
      leftEye.upperLid.position.y = THREE.MathUtils.lerp(0.155, 0.042, blinkLeft);
      leftEye.lowerLid.position.y = THREE.MathUtils.lerp(-0.155, -0.042, blinkLeft);
      rightEye.upperLid.position.y = THREE.MathUtils.lerp(0.155, 0.042, blinkRight);
      rightEye.lowerLid.position.y = THREE.MathUtils.lerp(-0.155, -0.042, blinkRight);

      const baseEyeScaleL = isSurprised
        ? 1.2
        : isHappy
        ? 0.74
        : isEmpathetic
        ? 0.88
        : curPhase === 'listening'
        ? 1.14
        : 1.0;
      const baseEyeScaleR = isTeasing ? 0.38 : baseEyeScaleL;

      leftEye.eyeWrap.scale.y = baseEyeScaleL * (1.0 - blinkLeft * 0.72);
      rightEye.eyeWrap.scale.y = baseEyeScaleR * (1.0 - blinkRight * 0.72);
      leftEye.eyeWrap.scale.x = isHappy ? 1.07 : isSurprised ? 1.08 : 1.0;
      rightEye.eyeWrap.scale.x = isHappy ? 1.07 : isSurprised ? 1.08 : 1.0;

      // Expressive Brow angles & heights
      const browTiltL = isEmpathetic
        ? 0.24
        : isTeasing
        ? -0.15
        : isHappy
        ? -0.08
        : frame.state === 'thinking'
        ? -0.14
        : 0;
      const browTiltR = isEmpathetic
        ? -0.24
        : isTeasing
        ? 0.26
        : isHappy
        ? 0.08
        : frame.state === 'thinking'
        ? 0.14
        : 0;
      const browLift = isSurprised
        ? 0.028
        : isHappy
        ? 0.016
        : isSpeakingState
        ? 0.006 + smoothHigh * 0.018
        : isEmpathetic
        ? -0.008
        : 0;
      leftEye.brow.rotation.z = THREE.MathUtils.damp(leftEye.brow.rotation.z, browTiltL, 12, dt);
      rightEye.brow.rotation.z = THREE.MathUtils.damp(rightEye.brow.rotation.z, browTiltR, 12, dt);
      leftEye.brow.position.y = THREE.MathUtils.damp(
        leftEye.brow.position.y,
        0.125 + browLift,
        12,
        dt
      );
      rightEye.brow.position.y = THREE.MathUtils.damp(
        rightEye.brow.position.y,
        0.125 + browLift,
        12,
        dt
      );

      // Cheek glow for LIA Fille when happy, teasing or speaking warmly
      const targetCheekOpacity =
        !isMale && (isHappy || isTeasing)
          ? 0.58
          : !isMale && isSpeakingState
          ? 0.18 + smoothLevel * 0.16
          : 0;
      cheekBlushMat.opacity = THREE.MathUtils.damp(cheekBlushMat.opacity, targetCheekOpacity, 10, dt);

      // Micro-saccades + gaze shift + pointer gaze on pupils
      const gazeX =
        pointerRef.current.active && curPhase !== 'generating'
          ? pointerRef.current.x * 0.024
          : frame.state === 'thinking'
          ? Math.sin(elapsed * 2.1) * 0.022 + 0.01
          : frame.eyeGazeX * 0.006 + Math.sin(elapsed * 1.7) * 0.006;
      const gazeY =
        pointerRef.current.active && curPhase !== 'generating'
          ? -pointerRef.current.y * 0.016
          : frame.state === 'thinking'
          ? 0.02
          : -frame.eyeGazeY * 0.005 + Math.cos(elapsed * 1.3) * 0.004;
      leftEye.pupil.position.x = THREE.MathUtils.damp(leftEye.pupil.position.x, gazeX, 12, dt);
      leftEye.pupil.position.y = THREE.MathUtils.damp(leftEye.pupil.position.y, gazeY, 12, dt);
      rightEye.pupil.position.x = leftEye.pupil.position.x;
      rightEye.pupil.position.y = leftEye.pupil.position.y;

      // Persona + Phase + Emotion Emissive Palette
      if (curPhase === 'listening') {
        eyeGlowMat.emissive.set('#38E8A5');
        coreGlowMat.emissive.set('#38E8A5');
        antennaTipMat.emissive.set('#6EF7C5');
      } else if (curPhase === 'generating' || frame.state === 'thinking') {
        eyeGlowMat.emissive.set('#F5B841');
        coreGlowMat.emissive.set(isMale ? '#3B82F6' : '#DF7AC8');
        antennaTipMat.emissive.set('#F9D976');
      } else if (isSpeakingState) {
        eyeGlowMat.emissive.set(isMale ? '#60E0FF' : '#74E5FF');
        coreGlowMat.emissive.set(isMale ? '#38BDF8' : '#F07AD6');
        antennaTipMat.emissive.set(isMale ? '#7DD3FC' : '#FF96E6');
      } else if (isEmpathetic) {
        eyeGlowMat.emissive.set('#93C5FD');
        coreGlowMat.emissive.set(isMale ? '#60A5FA' : '#C084FC');
        antennaTipMat.emissive.set('#A5B4FC');
      } else {
        eyeGlowMat.emissive.set(isMale ? '#38BDF8' : '#58D6FF');
        coreGlowMat.emissive.set(isMale ? '#3B82F6' : '#D86BC0');
        antennaTipMat.emissive.set(isMale ? '#38E8FF' : '#FF7EDB');
      }

      coreGlowMat.emissiveIntensity =
        curPhase === 'generating'
          ? 1.5 + 0.65 * Math.sin(elapsed * 7.5)
          : 1.15 + smoothLevel * 1.45;
      mouthGlowMat.emissiveIntensity = isSpeakingState
        ? 1.45 + smoothLevel * 1.1
        : 1.4 + blinkClose * 0.05;

      // 5. Real-Time Audio-Driven Lip-Sync Equalizer Mouth + Emotional Arc + Jaw Hinge
      const hasVoiceEnergy = smoothLevel > 0.022;
      const syncStartMs = voiceRef.current.playbackStartPerfMs;
      const speechSyncSec =
        typeof syncStartMs === 'number' && syncStartMs > 0
          ? Math.max(0, (nowMs - syncStartMs) * 0.001)
          : elapsed;
      for (let i = 0; i < mouthBars.length; i++) {
        const distFromCenter = Math.abs(i - 3) / 3;
        const bandWeight = i < 2 || i > 4 ? smoothHigh : i === 3 ? smoothBass : smoothMid;
        let barHeight = 0.22;
        let barOffsetY = 0;
        let barWidthScale = 1.0;

        if ((hasVoiceEnergy || isSpeakingState) && curPhase !== 'listening') {
          const envelope = Math.max(smoothLevel * 0.78, bandWeight);
          const syllableWave = 0.68 + 0.32 * Math.sin(speechSyncSec * 21 + i * 1.38);
          barHeight = 0.25 + (1 - distFromCenter * 0.4) * envelope * 2.15 * syllableWave;
          barWidthScale = 1.0 + smoothMid * 0.18;
          if (isHappy) {
            barOffsetY = distFromCenter * 0.012;
          }
        } else if (hasVoiceEnergy && curPhase === 'listening') {
          barHeight = 0.22 + (1 - distFromCenter * 0.3) * smoothLevel * 0.85;
        } else if (isSurprised) {
          // O-shaped open mouth on surprise
          barHeight = i >= 2 && i <= 4 ? 1.45 - Math.abs(i - 3) * 0.35 : 0.24;
          barWidthScale = 0.85;
        } else if (isHappy) {
          // Cheerful glowing smile arc
          barHeight = 0.26 + distFromCenter * 0.22;
          barOffsetY = distFromCenter * 0.022 - 0.008;
        } else if (isTeasing) {
          // Cheeky asymmetrical smirk
          barHeight = 0.24 + (i > 3 ? 0.24 : 0.04);
          barOffsetY = (i - 3) * 0.0055;
        } else if (isEmpathetic) {
          // Soft comforting gentle arc
          barHeight = 0.22;
          barOffsetY = -distFromCenter * 0.014 + 0.006;
        } else if (curPhase === 'generating' || frame.state === 'thinking') {
          barHeight = 0.26 + 0.24 * (0.5 + 0.5 * Math.sin(elapsed * 7.5 + i * 0.85));
        }

        mouthBars[i].scale.y = THREE.MathUtils.damp(mouthBars[i].scale.y, barHeight, 22, dt);
        mouthBars[i].scale.x = THREE.MathUtils.damp(mouthBars[i].scale.x, barWidthScale, 18, dt);
        mouthBars[i].position.y = THREE.MathUtils.damp(
          mouthBars[i].position.y,
          barOffsetY,
          16,
          dt
        );
      }

      const jawDrop =
        (hasVoiceEnergy || isSpeakingState) && curPhase !== 'listening'
          ? smoothLevel * 0.052
          : isSurprised
          ? 0.026
          : 0;
      jawGuard.position.y = THREE.MathUtils.damp(jawGuard.position.y, -0.27 - jawDrop, 22, dt);
      jawGuard.rotation.x = THREE.MathUtils.damp(jawGuard.rotation.x, jawDrop * 1.4, 22, dt);

      _tmpVec.set(0, 1.16, 0);
      renderer.render(scene, camera);
      afterDraw(tick);
    };

    const syncVisibilityAndRestart = () => {
      if (disposed) return;
      if (shouldPauseLoop()) {
        cancelAnimationFrame(rafId);
        rafId = 0;
        if (fenceTimeoutId) {
          clearTimeout(fenceTimeoutId);
          fenceTimeoutId = 0;
        }
      } else if (!rafId) {
        lastNow = performance.now();
        controller.reset(lastNow);
        rafId = requestAnimationFrame(tick);
      }
    };

    let visObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      visObserver = new IntersectionObserver(
        (entries) => {
          isContainerVisible = entries[0]?.isIntersecting ?? true;
          syncVisibilityAndRestart();
        },
        { threshold: 0.05 }
      );
      visObserver.observe(container);
    }
    document.addEventListener('visibilitychange', syncVisibilityAndRestart);

    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      if (fenceTimeoutId) clearTimeout(fenceTimeoutId);
      document.removeEventListener('visibilitychange', syncVisibilityAndRestart);
      visObserver?.disconnect();
      resizeObserver?.disconnect();
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerleave', onPointerLeave);
      renderer?.domElement.removeEventListener('webglcontextlost', onContextLost);

      disposableGeometries.forEach((g) => g.dispose());
      disposableMaterials.forEach((m) => m.dispose());
      disposableTextures.forEach((t) => t.dispose());
      envRenderTarget?.dispose();
      pmremGenerator?.dispose();
      roomEnv?.dispose();
      renderer?.dispose();
      if (renderer?.domElement && renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [voiceRef, persona, lowRamMode]);

  const isIdleBreathActive = phase !== 'speaking';

  return (
    <div
      className={`relative w-full h-full overflow-hidden select-none ${
        persona === 'male' ? 'bg-[#0B101C]' : 'bg-[#110C18]'
      } ${className}`}
      aria-label={persona === 'male' ? 'Avatar Robot 3D LIA Garçon' : 'Avatar Robot 3D LIA Fille'}
    >
      <div
        ref={containerRef}
        className={`w-full h-full transition-transform duration-500 ${
          isIdleBreathActive && !(webglFailed || lowRamMode) ? 'prunelle-robot-idle' : ''
        }`}
      />
      {(webglFailed || lowRamMode) && (
        <ExpressiveRobotSvg
          persona={persona}
          phase={phase}
          expression={expression}
          voiceRef={voiceRef}
          happyUntilMs={happyUntilMs}
          isExplaining={isExplaining}
          onCharacterStateChange={onCharacterStateChange}
        />
      )}
    </div>
  );
}
