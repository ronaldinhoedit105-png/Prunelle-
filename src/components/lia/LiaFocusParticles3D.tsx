import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

export type LiaFocusPhase = 'idle' | 'listening' | 'generating' | 'speaking';

export interface VoiceTelemetryRef {
  level: number; // 0..1 overall energy
  bass: number; // 0..1 low frequency energy
  mid: number; // 0..1 vocal mid frequency energy
  high: number; // 0..1 shimmer high frequency energy
  playbackStartPerfMs?: number; // shared performance.now() timestamp when audio buffer playback begins
}

interface LiaFocusParticles3DProps {
  phase: LiaFocusPhase;
  voiceRef: React.MutableRefObject<VoiceTelemetryRef>;
}

function detectAndroidLowSpec(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory || 4;
  return isAndroid && (cores <= 4 || mem <= 4);
}

const VERTEX_SHADER = `
  uniform float uTime;
  uniform float uLevel;
  uniform float uBass;
  uniform float uMid;
  uniform float uHigh;
  uniform float uGenerating;
  uniform float uListening;
  uniform float uSpeaking;
  uniform float uPixelRatio;

  attribute float aSeed;
  attribute float aRadius;
  attribute float aLayer;

  varying float vAlpha;
  varying float vMix;
  varying float vSpark;

  void main() {
    vec3 basePos = position;

    float angle = uTime * (0.22 + aLayer * 0.14) + aSeed * 6.2831;
    float spinSpeed = 1.0 + uGenerating * 1.9 + uSpeaking * 0.9 + uListening * 0.6;
    float wavePhase = basePos.x * 2.1 + basePos.y * 2.4 + uTime * 3.2 * spinSpeed;

    // Harmonic voice-driven radial displacement
    float voiceRipple = sin(wavePhase + aSeed * 12.0) * (0.08 + uLevel * 0.55 + uMid * 0.35);
    float bassPulse = cos(basePos.z * 3.0 - uTime * 4.5) * (uBass * 0.42);
    float genVortex = sin(aRadius * 5.0 - uTime * 5.4) * (uGenerating * 0.32);

    vec3 dir = normalize(basePos);
    float radialScale = 1.0 + voiceRipple + bassPulse + genVortex;

    // Subtle orbital curl around Y and X
    float rotY = uTime * (0.18 + uGenerating * 0.55 + uSpeaking * 0.28) + aSeed * 0.35;
    float cy = cos(rotY);
    float sy = sin(rotY);
    vec3 pos = basePos * radialScale;
    pos.xz = mat2(cy, -sy, sy, cy) * pos.xz;

    // Halo stardust floating slower in outer shell
    if (aLayer > 0.5) {
      pos.y += sin(uTime * 1.2 + aSeed * 15.0) * (0.15 + uHigh * 0.35);
    }

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float sizeBase = mix(14.0, 22.0, fract(aSeed * 3.7));
    float energySize = 1.0 + uLevel * 0.85 + uGenerating * 0.45 + uHigh * 0.4;
    gl_PointSize = clamp((sizeBase * energySize * uPixelRatio) / max(0.8, -mvPosition.z), 1.5, 28.0);

    vMix = clamp(0.5 + 0.5 * sin(aSeed * 6.28 + uTime * 1.3 + uLevel * 2.0), 0.0, 1.0);
    vSpark = clamp(uHigh * 0.7 + uGenerating * 0.55 + uSpeaking * 0.6, 0.0, 1.0);
    vAlpha = mix(0.45, 0.96, clamp(uLevel + uGenerating * 0.5 + 0.35, 0.0, 1.0));
  }
`;

const FRAGMENT_SHADER = `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;

  varying float vAlpha;
  varying float vMix;
  varying float vSpark;

  void main() {
    float dist = length(gl_PointCoord - vec2(0.5));
    if (dist > 0.5) discard;

    float core = smoothstep(0.5, 0.06, dist);
    float glow = pow(core, 1.8);

    vec3 col = mix(uColorA, uColorB, vMix);
    col = mix(col, uColorC, vSpark * 0.65);

    gl_FragColor = vec4(col, glow * vAlpha);
  }
`;

export function LiaFocusParticles3D({ phase, voiceRef }: LiaFocusParticles3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const phaseRef = useRef<LiaFocusPhase>(phase);
  const [webglFailed, setWebglFailed] = useState(false);
  phaseRef.current = phase;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;
    let renderer: THREE.WebGLRenderer | null = null;
    let geometry: THREE.BufferGeometry | null = null;
    let material: THREE.ShaderMaterial | null = null;

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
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
      isSoftwareGl = /SwiftShader|llvmpipe|Mesa|Software/i.test(unmasked);
    } catch {
      isSoftwareGl = false;
    }

    const lowSpecAndroid = detectAndroidLowSpec();
    const pixelRatio = Math.min(
      window.devicePixelRatio || 1,
      isSoftwareGl || lowSpecAndroid ? 1.25 : 2
    );
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(container.clientWidth || 320, container.clientHeight || 320);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      48,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      50
    );
    camera.position.set(0, 0, 5.2);

    const count = isSoftwareGl || lowSpecAndroid ? 750 : 2400;
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    const radii = new Float32Array(count);
    const layers = new Float32Array(count);

    // Fibonacci sphere core + outer atmospheric particle shell
    const coreCount = Math.floor(count * 0.78);
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));

    for (let i = 0; i < count; i++) {
      const isOuter = i >= coreCount;
      const idx = isOuter ? i - coreCount : i;
      const total = isOuter ? count - coreCount : coreCount;

      const y = 1 - (idx / Math.max(1, total - 1)) * 2;
      const rSlice = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * idx;

      const radius = isOuter
        ? 1.75 + ((i * 73) % 100) / 100 * 1.15
        : 1.28 + Math.sin(i * 0.37) * 0.14;

      positions[i * 3] = Math.cos(theta) * rSlice * radius;
      positions[i * 3 + 1] = y * radius;
      positions[i * 3 + 2] = Math.sin(theta) * rSlice * radius;

      seeds[i] = ((i * 19937) % 1000) / 1000;
      radii[i] = radius;
      layers[i] = isOuter ? 1.0 : 0.0;
    }

    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geometry.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1));
    geometry.setAttribute('aLayer', new THREE.BufferAttribute(layers, 1));

    material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uLevel: { value: 0 },
        uBass: { value: 0 },
        uMid: { value: 0 },
        uHigh: { value: 0 },
        uGenerating: { value: 0 },
        uListening: { value: 0 },
        uSpeaking: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uColorA: { value: new THREE.Color('#6B2D5C') },
        uColorB: { value: new THREE.Color('#DFB5D5') },
        uColorC: { value: new THREE.Color('#38BDF8') },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const points = new THREE.Points(geometry, material);
    scene.add(points);

    const resizeObserver = new ResizeObserver((entries) => {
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

    let lastFrameMs = performance.now();
    let smoothLevel = 0;
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothHigh = 0;
    let smoothGen = 0;
    let smoothListen = 0;
    let smoothSpeak = 0;

    const afterDraw = (cb: FrameRequestCallback) => {
      if (isSoftwareGl || lowSpecAndroid) {
        setTimeout(() => {
          if (!disposed) rafId = requestAnimationFrame(cb);
        }, lowSpecAndroid ? 24 : 16);
      } else {
        rafId = requestAnimationFrame(cb);
      }
    };

    const tick = (nowMs: number) => {
      if (disposed || !renderer || !material) return;
      if (document.visibilityState === 'hidden') {
        lastFrameMs = nowMs;
        afterDraw(tick);
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;
      const t = material.uniforms.uTime.value + dt;
      material.uniforms.uTime.value = t;

      const curPhase = phaseRef.current;
      const targetGen = curPhase === 'generating' ? 1 : 0;
      const targetListen = curPhase === 'listening' ? 1 : 0;
      const targetSpeak = curPhase === 'speaking' ? 1 : 0;

      const damp = 1 - Math.exp(-dt * 8);
      smoothGen += (targetGen - smoothGen) * damp;
      smoothListen += (targetListen - smoothListen) * damp;
      smoothSpeak += (targetSpeak - smoothSpeak) * damp;

      // Read live voice ref or synthesize smooth generative harmonic energy when generating
      const v = voiceRef.current;
      let targetLevel = v.level;
      let targetBass = v.bass;
      let targetMid = v.mid;
      let targetHigh = v.high;

      if (curPhase === 'generating') {
        targetLevel = Math.max(
          targetLevel,
          0.35 + 0.25 * Math.sin(t * 5.2) + 0.15 * Math.cos(t * 8.7)
        );
        targetBass = Math.max(targetBass, 0.3 + 0.25 * Math.sin(t * 3.8));
        targetMid = Math.max(targetMid, 0.4 + 0.3 * Math.cos(t * 6.4));
        targetHigh = Math.max(targetHigh, 0.55 + 0.3 * Math.sin(t * 9.1));
      } else if (curPhase === 'speaking' && targetLevel < 0.08) {
        targetLevel = 0.28 + 0.22 * Math.abs(Math.sin(t * 7.5)) * Math.cos(t * 2.1);
        targetMid = 0.35 + 0.25 * Math.abs(Math.sin(t * 6.0));
      }

      smoothLevel += (targetLevel - smoothLevel) * (1 - Math.exp(-dt * 12));
      smoothBass += (targetBass - smoothBass) * (1 - Math.exp(-dt * 12));
      smoothMid += (targetMid - smoothMid) * (1 - Math.exp(-dt * 12));
      smoothHigh += (targetHigh - smoothHigh) * (1 - Math.exp(-dt * 12));

      material.uniforms.uLevel.value = smoothLevel;
      material.uniforms.uBass.value = smoothBass;
      material.uniforms.uMid.value = smoothMid;
      material.uniforms.uHigh.value = smoothHigh;
      material.uniforms.uGenerating.value = smoothGen;
      material.uniforms.uListening.value = smoothListen;
      material.uniforms.uSpeaking.value = smoothSpeak;

      points.rotation.z = Math.sin(t * 0.2) * 0.12;
      renderer.render(scene, camera);
      afterDraw(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      geometry?.dispose();
      material?.dispose();
      renderer?.dispose();
      if (renderer?.domElement && renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [voiceRef]);

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden">
      {webglFailed && (
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-[#090710] via-[#170C1F] to-[#06050A]">
          <div
            className={`w-56 h-56 rounded-full bg-radial from-[#DFB5D5]/55 via-[#6B2D5C]/35 to-transparent transition-transform duration-500 ${
              phase === 'generating'
                ? 'scale-125 animate-pulse'
                : phase === 'speaking' || phase === 'listening'
                ? 'scale-110 animate-pulse'
                : 'scale-100'
            }`}
          />
          <div className="absolute w-72 h-72 rounded-full border border-[#DFB5D5]/25 animate-spin [animation-duration:18s]" />
          <div className="absolute w-44 h-44 rounded-full border border-sky-400/25 animate-spin [animation-duration:12s] [animation-direction:reverse]" />
        </div>
      )}
    </div>
  );
}
