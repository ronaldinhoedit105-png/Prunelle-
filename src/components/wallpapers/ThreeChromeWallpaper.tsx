import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  resolveRenderProfile,
  type AnimationEffectType,
  type WallpaperQualityMode,
} from '../../lib/animatedWallpapers';

interface ThreeChromeWallpaperProps {
  effect: AnimationEffectType;
  fallbackImageUrl: string;
  qualityMode: WallpaperQualityMode;
  isDocHidden: boolean;
  isVisible: boolean;
  isLowBattery: boolean;
  paused?: boolean;
  onCanvasReady?: (canvas: HTMLCanvasElement | null) => void;
  onWebGLFallback?: () => void;
  onStatusSample?: (info: {
    paused: boolean;
    throttled: boolean;
    fps: number;
    renderMode?: 'webgl' | 'canvas2d' | 'css';
  }) => void;
}

function createStarfield(count: number, radius: number, colorPalette: number[]): THREE.Points {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const color = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const r = radius * (0.35 + Math.random() * 0.65);
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    positions[i * 3 + 2] = r * Math.cos(phi) - 2;

    color.setHex(colorPalette[i % colorPalette.length]);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.PointsMaterial({
    size: 0.085,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  return new THREE.Points(geo, mat);
}

function buildChromeBustGroup(chromeMat: THREE.Material, accentMat: THREE.Material): THREE.Group {
  const root = new THREE.Group();

  // 1. Sculpted neck & shoulders via LatheGeometry
  const bustProfile = [
    new THREE.Vector2(0.0, -1.65),
    new THREE.Vector2(1.18, -1.65),
    new THREE.Vector2(1.08, -1.32),
    new THREE.Vector2(0.68, -0.95),
    new THREE.Vector2(0.42, -0.68),
    new THREE.Vector2(0.38, -0.25),
    new THREE.Vector2(0.0, -0.2),
  ];
  const shoulders = new THREE.Mesh(new THREE.LatheGeometry(bustProfile, 48), chromeMat);
  shoulders.scale.set(1.12, 1, 0.72);
  root.add(shoulders);

  // 2. Sculpted cranium & jaw silhouette
  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.68, 48, 48), chromeMat);
  cranium.position.set(0, 0.42, 0.02);
  cranium.scale.set(0.82, 1.06, 0.96);
  root.add(cranium);

  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.46, 36, 36), chromeMat);
  jaw.position.set(0, 0.05, 0.14);
  jaw.scale.set(0.8, 0.96, 0.92);
  root.add(jaw);

  // 3. Sculptural brow ridge & nose bridge for crisp facial specular catchlights
  const brow = new THREE.Mesh(
    new THREE.TorusGeometry(0.34, 0.065, 20, 40, Math.PI * 0.75),
    chromeMat
  );
  brow.position.set(0, 0.46, 0.42);
  brow.rotation.set(0.25, 0, Math.PI * 0.125);
  root.add(brow);

  const noseBridge = new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.28, 12, 24), chromeMat);
  noseBridge.position.set(0, 0.3, 0.62);
  noseBridge.rotation.x = -0.18;
  root.add(noseBridge);

  // 4. Sculpted cheekbones & orbiting metallic halo ring
  const haloRing = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.022, 16, 80), accentMat);
  haloRing.position.set(0, 0.25, -0.1);
  haloRing.rotation.set(Math.PI * 0.38, 0.24, 0);
  haloRing.name = 'orbitRing';
  root.add(haloRing);

  const innerRing = new THREE.Mesh(new THREE.TorusGeometry(1.12, 0.014, 16, 80), chromeMat);
  innerRing.position.set(0, 0.25, -0.05);
  innerRing.rotation.set(-Math.PI * 0.3, -0.4, 0);
  innerRing.name = 'orbitRingInner';
  root.add(innerRing);

  return root;
}

function buildRobotChromeGroup(
  titaniumMat: THREE.Material,
  chromeMat: THREE.Material,
  visorMat: THREE.Material
): THREE.Group {
  const root = new THREE.Group();

  // 1. Armored collar & chest plate
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 1.12, 0.92, 36), titaniumMat);
  collar.position.set(0, -1.05, 0);
  collar.scale.set(1.15, 1, 0.78);
  root.add(collar);

  const chestCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 1), visorMat);
  chestCore.position.set(0, -1.02, 0.68);
  root.add(chestCore);

  // 2. Futuristic helmet cranium + chrome cheek plates
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.68, 40, 40), titaniumMat);
  helmet.position.set(0, 0.35, 0);
  helmet.scale.set(0.84, 1.05, 1.02);
  root.add(helmet);

  const facePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.34, 0.72, 32), chromeMat);
  facePlate.position.set(0, 0.2, 0.22);
  facePlate.scale.set(0.95, 1, 0.85);
  root.add(facePlate);

  // 3. Glowing futuristic optical visor slit
  const visor = new THREE.Mesh(
    new THREE.TorusGeometry(0.46, 0.052, 18, 48, Math.PI * 0.68),
    visorMat
  );
  visor.position.set(0, 0.38, 0.24);
  visor.rotation.set(Math.PI / 2, 0, Math.PI * 0.16);
  root.add(visor);

  // 4. Side ear pods + floating telemetry rings
  [-0.58, 0.58].forEach((x) => {
    const earPod = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.14, 24), chromeMat);
    earPod.rotation.z = Math.PI / 2;
    earPod.position.set(x, 0.35, 0.04);
    root.add(earPod);
  });

  const halo = new THREE.Mesh(new THREE.TorusGeometry(1.36, 0.018, 16, 72), visorMat);
  halo.rotation.set(Math.PI * 0.44, 0.15, 0);
  halo.name = 'orbitRing';
  root.add(halo);

  return root;
}

function buildGoldSilverGroup(goldMat: THREE.Material, silverMat: THREE.Material): THREE.Group {
  const root = new THREE.Group();

  // Intertwined sculpted gold & silver ribbons + central silhouette
  const bust = buildChromeBustGroup(silverMat, goldMat);
  bust.scale.setScalar(0.86);
  root.add(bust);

  const torusGold = new THREE.Mesh(new THREE.TorusKnotGeometry(0.96, 0.085, 140, 24, 2, 3), goldMat);
  torusGold.name = 'orbitRing';
  root.add(torusGold);

  for (let i = 0; i < 4; i++) {
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.13 + (i % 2) * 0.05, 28, 28),
      i % 2 === 0 ? goldMat : silverMat
    );
    const angle = (i / 4) * Math.PI * 2;
    orb.position.set(Math.cos(angle) * 1.55, Math.sin(angle) * 0.65, Math.sin(angle) * 0.9);
    root.add(orb);
  }

  return root;
}

function buildChromeOrbsGroup(chromeMat: THREE.Material, silverMat: THREE.Material): THREE.Group {
  const root = new THREE.Group();

  const mainKnot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.76, 0.22, 160, 32, 2, 3), chromeMat);
  mainKnot.name = 'orbitRing';
  root.add(mainKnot);

  const core = new THREE.Mesh(new THREE.SphereGeometry(0.32, 36, 36), silverMat);
  root.add(core);

  for (let i = 0; i < 6; i++) {
    const sat = new THREE.Mesh(new THREE.SphereGeometry(0.11 + (i % 3) * 0.04, 24, 24), chromeMat);
    const a = (i / 6) * Math.PI * 2;
    sat.position.set(Math.cos(a) * 1.48, Math.sin(a * 2) * 0.45, Math.sin(a) * 1.48);
    root.add(sat);
  }

  return root;
}

function buildBrushedChromeBladesGroup(
  brushedMat: THREE.Material,
  chromeMat: THREE.Material,
  accentMat: THREE.Material,
  variant: 'steel' | 'titanium' | 'prism'
): THREE.Group {
  const root = new THREE.Group();

  if (variant === 'prism') {
    const prism = new THREE.Mesh(new THREE.OctahedronGeometry(0.92, 0), brushedMat);
    prism.scale.set(0.88, 1.35, 0.88);
    prism.name = 'orbitRing';
    root.add(prism);

    const frame = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.036, 18, 84), chromeMat);
    frame.rotation.set(Math.PI * 0.35, 0.25, 0);
    frame.name = 'orbitRingInner';
    root.add(frame);

    for (let i = 0; i < 5; i++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.9, 0.08), accentMat);
      const angle = (i / 5) * Math.PI * 2;
      bar.position.set(Math.cos(angle) * 1.25, 0, Math.sin(angle) * 1.25);
      bar.rotation.y = -angle;
      root.add(bar);
    }
    return root;
  }

  if (variant === 'titanium') {
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.24, 48), brushedMat);
    core.rotation.x = Math.PI / 2;
    root.add(core);

    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.95 + i * 0.32, 0.048 - i * 0.008, 22, 90),
        i % 2 === 0 ? brushedMat : accentMat
      );
      ring.rotation.set(0.45 * i, 0.35 * i, 0);
      if (i === 0) ring.name = 'orbitRing';
      if (i === 1) ring.name = 'orbitRingInner';
      root.add(ring);
    }
    return root;
  }

  // Brushed steel cascading 3D metallic fins
  for (let i = -3; i <= 3; i++) {
    const fin = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 2.1 - Math.abs(i) * 0.16, 0.12),
      i % 2 === 0 ? brushedMat : chromeMat
    );
    fin.position.set(i * 0.34, Math.sin(i * 0.6) * 0.14, -Math.abs(i) * 0.14);
    fin.rotation.y = i * 0.14;
    root.add(fin);
  }
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.48, 0.025, 16, 84), accentMat);
  ring.rotation.x = Math.PI * 0.42;
  ring.name = 'orbitRing';
  root.add(ring);

  return root;
}

function buildGalaxyGroup(particleFactor: number): THREE.Group {
  const root = new THREE.Group();
  const count = Math.round(3200 * Math.max(0.35, particleFactor));
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);

  const cCore = new THREE.Color('#fff2d6');
  const cPlum = new THREE.Color('#c084fc');
  const cSapphire = new THREE.Color('#38bdf8');
  const temp = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const radius = Math.pow(Math.random(), 1.4) * 3.4;
    const arm = i % 3;
    const spinAngle = radius * 2.15 + (arm * Math.PI * 2) / 3;
    const spread = (Math.random() - 0.5) * (0.28 + radius * 0.16);
    positions[i * 3] = Math.cos(spinAngle) * radius + spread;
    positions[i * 3 + 1] = (Math.random() - 0.5) * (0.35 * (1 - radius / 4));
    positions[i * 3 + 2] = Math.sin(spinAngle) * radius + spread;

    if (radius < 0.7) temp.copy(cCore);
    else if (arm === 0) temp.copy(cPlum).lerp(cCore, 0.25);
    else temp.copy(cSapphire).lerp(cPlum, radius / 3.5);

    colors[i * 3] = temp.r;
    colors[i * 3 + 1] = temp.g;
    colors[i * 3 + 2] = temp.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size: 0.048,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const spiral = new THREE.Points(geo, mat);
  spiral.rotation.x = 0.55;
  spiral.rotation.z = -0.25;
  spiral.name = 'galaxySpiral';
  root.add(spiral);

  const coreGlow = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 32, 32),
    new THREE.MeshBasicMaterial({ color: 0xffe4b8, transparent: true, opacity: 0.75 })
  );
  root.add(coreGlow);

  return root;
}

function buildButterfliesGroup(): THREE.Group {
  const root = new THREE.Group();
  const palette = [0x60a5fa, 0xc084fc, 0x34d399, 0xf472b6, 0x38bdf8];

  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0);
  wingShape.bezierCurveTo(0.25, 0.35, 0.58, 0.28, 0.52, 0.02);
  wingShape.bezierCurveTo(0.45, -0.18, 0.25, -0.35, 0, -0.16);
  const wingGeo = new THREE.ShapeGeometry(wingShape);

  for (let i = 0; i < 7; i++) {
    const butterfly = new THREE.Group();
    const color = palette[i % palette.length];
    const wingMat = new THREE.MeshPhysicalMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.45,
      metalness: 0.35,
      roughness: 0.2,
      transmission: 0.35,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
    });

    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.025, 0.22, 6, 12),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.8, roughness: 0.2 })
    );
    body.rotation.x = Math.PI / 2;
    butterfly.add(body);

    const rightPivot = new THREE.Group();
    const rightWing = new THREE.Mesh(wingGeo, wingMat);
    rightPivot.add(rightWing);
    rightPivot.name = 'rightWing';
    butterfly.add(rightPivot);

    const leftPivot = new THREE.Group();
    const leftWing = new THREE.Mesh(wingGeo, wingMat);
    leftWing.scale.x = -1;
    leftPivot.add(leftWing);
    leftPivot.name = 'leftWing';
    butterfly.add(leftPivot);

    const angle = (i / 7) * Math.PI * 2;
    butterfly.position.set(
      Math.cos(angle) * (0.6 + (i % 3) * 0.48),
      ((i % 3) - 1) * 0.55,
      Math.sin(angle) * 0.65
    );
    butterfly.scale.setScalar(0.65 + (i % 3) * 0.18);
    butterfly.userData = {
      basePos: butterfly.position.clone(),
      phase: i * 1.17,
      speed: 7.5 + (i % 3) * 1.4,
    };
    root.add(butterfly);
  }

  return root;
}

export function ThreeChromeWallpaper({
  effect,
  fallbackImageUrl,
  qualityMode,
  isDocHidden,
  isVisible,
  isLowBattery,
  paused = false,
  onCanvasReady,
  onWebGLFallback,
  onStatusSample,
}: ThreeChromeWallpaperProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [throttled, setThrottled] = useState(false);

  const shouldPauseRef = useRef(isDocHidden || !isVisible || paused);
  shouldPauseRef.current = isDocHidden || !isVisible || paused;
  const onStatusSampleRef = useRef(onStatusSample);
  onStatusSampleRef.current = onStatusSample;
  const resumeLoopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (typeof window === 'undefined' || !window.WebGLRenderingContext) {
      setContextLost(true);
      onWebGLFallback?.();
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: qualityMode !== 'eco',
        alpha: false,
        powerPreference: qualityMode === 'eco' ? 'low-power' : 'high-performance',
        preserveDrawingBuffer: false,
      });
    } catch {
      setContextLost(true);
      onWebGLFallback?.();
      return;
    }

    const gl = renderer.getContext();
    const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
      : '';
    const isSoftwareGl = /SwiftShader|llvmpipe|Software Rasterizer/i.test(rendererStr);

    const profile = resolveRenderProfile(qualityMode, isLowBattery, throttled || isSoftwareGl);
    const maxDpr = isSoftwareGl ? 1 : profile.renderScale;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    renderer.domElement.className = 'w-full h-full block';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    onCanvasReady?.(renderer.domElement);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setContextLost(true);
      onWebGLFallback?.();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#050508');

    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    camera.position.set(0, 0.18, 4.3);

    // Environment reflection map for realistic liquid chrome / gold PBR
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.03);
    scene.environment = envTarget.texture;
    roomEnv.dispose();

    const chromeMat = new THREE.MeshPhysicalMaterial({
      color: 0xf4f6fa,
      metalness: 1.0,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.65,
    });

    const brushedSilverMat = new THREE.MeshPhysicalMaterial({
      color: 0xd9dee8,
      metalness: 0.98,
      roughness: 0.14,
      clearcoat: 0.85,
      envMapIntensity: 1.45,
    });

    const goldMat = new THREE.MeshPhysicalMaterial({
      color: 0xf6c453,
      metalness: 1.0,
      roughness: 0.11,
      clearcoat: 1.0,
      envMapIntensity: 1.6,
    });

    const titaniumMat = new THREE.MeshPhysicalMaterial({
      color: 0x262936,
      metalness: 0.94,
      roughness: 0.22,
      clearcoat: 0.9,
      envMapIntensity: 1.35,
    });

    const visorMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x7c3aed,
      emissiveIntensity: 1.8,
      metalness: 0.4,
      roughness: 0.2,
    });

    // Moving studio lights that sweep across chrome contours
    const ambient = new THREE.AmbientLight(0xdbeafe, 0.25);
    scene.add(ambient);

    const keyLight = new THREE.PointLight(0xffffff, 18, 18);
    keyLight.position.set(2.4, 1.8, 3.0);
    scene.add(keyLight);

    const plumRimLight = new THREE.PointLight(0xc084fc, 15, 16);
    plumRimLight.position.set(-2.5, 0.8, 2.2);
    scene.add(plumRimLight);

    const coolRimLight = new THREE.PointLight(0x38bdf8, 14, 16);
    coolRimLight.position.set(0.4, -2.0, 2.5);
    scene.add(coolRimLight);

    // Starfield backdrop
    const starCount = Math.round((isSoftwareGl ? 320 : 1200) * profile.particleFactor);
    const stars = createStarfield(starCount, 14, [0xffffff, 0xc084fc, 0x93c5fd, 0xfef08a]);
    scene.add(stars);

    let heroGroup: THREE.Group;
    if (effect === 'gold-silver-3d') {
      heroGroup = buildGoldSilverGroup(goldMat, brushedSilverMat);
    } else if (effect === 'robot-chrome-3d') {
      heroGroup = buildRobotChromeGroup(titaniumMat, chromeMat, visorMat);
    } else if (effect === 'brushed-chrome-3d') {
      heroGroup = buildBrushedChromeBladesGroup(brushedSilverMat, chromeMat, visorMat, 'steel');
    } else if (effect === 'brushed-titanium-3d') {
      heroGroup = buildBrushedChromeBladesGroup(titaniumMat, brushedSilverMat, visorMat, 'titanium');
    } else if (effect === 'brushed-prism-3d') {
      heroGroup = buildBrushedChromeBladesGroup(brushedSilverMat, chromeMat, visorMat, 'prism');
    } else if (effect === 'chrome-orbs-3d') {
      heroGroup = buildChromeOrbsGroup(chromeMat, brushedSilverMat);
    } else if (effect === 'galaxy-nebula-3d') {
      heroGroup = buildGalaxyGroup(profile.particleFactor);
    } else if (effect === 'butterflies-3d') {
      heroGroup = buildButterfliesGroup();
    } else {
      heroGroup = buildChromeBustGroup(chromeMat, brushedSilverMat);
    }
    scene.add(heroGroup);

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(160, Math.round(rect.width));
      const h = Math.max(120, Math.round(rect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let rafId = 0;
    let timeoutId = 0;
    let destroyed = false;
    let lastFrameTime = performance.now();
    let fpsAccumulator = 0;
    let fpsFrames = 0;
    let slowFrames = 0;
    const minFrameMs = 1000 / profile.targetFps;

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const afterDraw = (cb: () => void) => {
      const gl2 = gl as WebGL2RenderingContext;
      if (typeof gl2.fenceSync === 'function') {
        const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl2.flush();
        const poll = () => {
          if (destroyed) {
            if (sync) gl2.deleteSync(sync);
            return;
          }
          const state = sync ? gl2.getSyncParameter(sync, gl2.SYNC_STATUS) : gl2.SIGNALED;
          if (state === gl2.UNSIGNALED) {
            timeoutId = window.setTimeout(poll, 6);
          } else {
            if (sync) gl2.deleteSync(sync);
            timeoutId = window.setTimeout(cb, 80);
          }
        };
        timeoutId = window.setTimeout(poll, 6);
      } else {
        timeoutId = window.setTimeout(cb, 80);
      }
    };

    const scheduleNext = () => {
      if (destroyed || shouldPauseRef.current) return;
      if (isSoftwareGl) {
        afterDraw(() => {
          if (!destroyed && !shouldPauseRef.current) {
            rafId = requestAnimationFrame(animateFrame);
          }
        });
      } else {
        rafId = requestAnimationFrame(animateFrame);
      }
    };

    const animateFrame = (now: number) => {
      if (destroyed) return;

      if (shouldPauseRef.current) {
        onStatusSampleRef.current?.({ paused: true, throttled, fps: 0, renderMode: 'webgl' });
        rafId = 0;
        return;
      }

      const elapsed = now - lastFrameTime;
      if (elapsed < minFrameMs * 0.9) {
        scheduleNext();
        return;
      }

      if (qualityMode === 'auto' && !throttled && !isSoftwareGl) {
        if (elapsed > 45) {
          slowFrames += 1;
          if (slowFrames > 20) setThrottled(true);
        } else {
          slowFrames = Math.max(0, slowFrames - 1);
        }
      }

      lastFrameTime = now;
      const t = now / 1000;

      // Smooth 3D sculpture & camera parallax motion
      camera.position.x = Math.sin(t * 0.32) * 0.28;
      camera.position.y = 0.16 + Math.cos(t * 0.26) * 0.12;
      camera.lookAt(0, 0.05, 0);

      // Sweeping metallic light reflections
      keyLight.position.set(Math.cos(t * 0.9) * 3.1, 1.4 + Math.sin(t * 0.6) * 0.9, 2.8);
      plumRimLight.position.set(Math.sin(t * 0.75) * -3.0, Math.cos(t * 0.5) * 1.4, 2.0);
      coolRimLight.position.set(Math.cos(t * 0.55) * 2.2, -1.5 + Math.sin(t * 0.8) * 0.7, 2.3);

      stars.rotation.y = t * 0.028;
      stars.rotation.x = Math.sin(t * 0.08) * 0.06;

      if (effect === 'galaxy-nebula-3d') {
        const spiral = heroGroup.getObjectByName('galaxySpiral');
        if (spiral) spiral.rotation.y = t * 0.18;
      } else if (effect === 'butterflies-3d') {
        heroGroup.children.forEach((b) => {
          const d = b.userData as { basePos?: THREE.Vector3; phase?: number; speed?: number };
          if (!d.basePos) return;
          const phase = d.phase || 0;
          const speed = d.speed || 8;
          b.position.x = d.basePos.x + Math.sin(t * 0.8 + phase) * 0.25;
          b.position.y = d.basePos.y + Math.cos(t * 1.15 + phase) * 0.22;
          b.rotation.y = Math.sin(t * 0.6 + phase) * 0.55;
          const flap = Math.sin(t * speed + phase) * 0.72;
          const rw = b.getObjectByName('rightWing');
          const lw = b.getObjectByName('leftWing');
          if (rw) rw.rotation.y = flap;
          if (lw) lw.rotation.y = -flap;
        });
      } else {
        heroGroup.rotation.y = Math.sin(t * 0.42) * 0.36;
        heroGroup.rotation.x = Math.cos(t * 0.33) * 0.07;
        const ring = heroGroup.getObjectByName('orbitRing');
        const inner = heroGroup.getObjectByName('orbitRingInner');
        if (ring) {
          ring.rotation.z = t * 0.38;
          ring.rotation.y = t * 0.22;
        }
        if (inner) inner.rotation.z = -t * 0.45;
      }

      renderer.render(scene, camera);

      fpsAccumulator += elapsed;
      fpsFrames += 1;
      if (fpsAccumulator >= 800) {
        const currentFps = Math.round((fpsFrames * 1000) / fpsAccumulator);
        onStatusSampleRef.current?.({
          paused: false,
          throttled: throttled || isSoftwareGl,
          fps: currentFps,
          renderMode: 'webgl',
        });
        fpsAccumulator = 0;
        fpsFrames = 0;
      }

      scheduleNext();
    };

    const startOrResume = () => {
      if (destroyed) return;
      if (shouldPauseRef.current) {
        cancelAnimationFrame(rafId);
        rafId = 0;
        clearTimeout(timeoutId);
        onStatusSampleRef.current?.({ paused: true, throttled, fps: 0, renderMode: 'webgl' });
        return;
      }
      if (!rafId) {
        lastFrameTime = performance.now();
        rafId = requestAnimationFrame(animateFrame);
      }
    };

    resumeLoopRef.current = startOrResume;
    // Render one crisp initial frame even if immediately paused, then run loop if active
    renderer.render(scene, camera);
    startOrResume();

    return () => {
      destroyed = true;
      resumeLoopRef.current = null;
      cancelAnimationFrame(rafId);
      clearTimeout(timeoutId);
      ro.disconnect();
      onCanvasReady?.(null);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);

      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) {
          (obj as THREE.Mesh).geometry.dispose();
        }
        const m = (obj as THREE.Mesh).material;
        if (Array.isArray(m)) m.forEach((mat) => mat.dispose());
        else if (m) m.dispose();
      });
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, [effect, qualityMode, isLowBattery, throttled]);

  useEffect(() => {
    resumeLoopRef.current?.();
  }, [isDocHidden, isVisible, paused]);

  if (contextLost) {
    return (
      <div className="relative w-full h-full overflow-hidden">
        <div
          className="absolute inset-0 bg-cover bg-center opacity-55"
          style={{ backgroundImage: `url(${fallbackImageUrl})` }}
        />
        <div className="absolute inset-0 prunelle-effect-chrome opacity-45 mix-blend-screen" />
        <div className="absolute inset-0 prunelle-brushed-metal-grain opacity-60" />
      </div>
    );
  }

  return <div ref={containerRef} className="w-full h-full" />;
}
