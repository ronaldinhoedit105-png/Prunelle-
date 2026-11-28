import React, { useEffect, useRef } from 'react';
import type { BirthdayAnimationStyle } from '../../types/prunelle';

export const BIRTHDAY_ANIMATION_STYLES: ReadonlyArray<{
  id: BirthdayAnimationStyle;
  label: string;
  tagline: string;
}> = [
  { id: 'balloons', label: 'Ballons festifs', tagline: 'Envolée légère de ballons nacrés' },
  { id: 'confetti', label: 'Confettis', tagline: 'Pluie de confettis élégants' },
  { id: 'cake_candles', label: 'Gâteau & bougies', tagline: 'Flammes chaleureuses et étincelles' },
  { id: 'luminous_stars', label: 'Étoiles lumineuses', tagline: 'Constellation scintillante' },
  { id: 'fireworks', label: 'Feux d’artifice', tagline: 'Gerbes lumineuses stylisées' },
  { id: 'gifts', label: 'Cadeaux', tagline: 'Coffrets festifs rubanés' },
  { id: 'gold_shimmer', label: 'Effets dorés', tagline: 'Poussière d’or et reflets royaux' },
  { id: 'flowers', label: 'Fleurs', tagline: 'Pétales et corolles botaniques' },
  { id: 'sparkling_lights', label: 'Lumières scintillantes', tagline: 'Halo de lucioles lumineuses' },
  { id: 'modern_3d_festive', label: '3D Festive Moderne', tagline: 'Facettes chromées en relief' },
];

interface BirthdayAnimationCanvasProps {
  styleId: BirthdayAnimationStyle;
  active?: boolean;
  className?: string;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vRot: number;
  alpha: number;
  color: string;
  phase: number;
  kind?: number;
}

interface FireworkBurst {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  color: string;
  rays: Array<{ angle: number; speed: number }>;
}

const PALETTE = [
  '#F5B841',
  '#E072A4',
  '#8E4585',
  '#5CE1E6',
  '#FF8A5B',
  '#DFB5D5',
  '#FFFFFF',
];

export function BirthdayAnimationCanvas({
  styleId,
  active = true,
  className = '',
}: BirthdayAnimationCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let isPaused = typeof document !== 'undefined' ? document.hidden : false;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let lastTime = performance.now();
    let elapsed = 0;

    // Android / budget hardware adaptation
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    const isLowPower = cores <= 4 || (typeof window !== 'undefined' && window.innerWidth < 640);
    const scaleCount = (base: number) => (isLowPower ? Math.max(10, Math.round(base * 0.6)) : base);

    let particles: Particle[] = [];
    let bursts: FireworkBurst[] = [];

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(240, rect.width || window.innerWidth);
      height = Math.max(120, rect.height || window.innerHeight);
      dpr = Math.min(window.devicePixelRatio || 1, isLowPower ? 1.5 : 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const seedParticles = () => {
      particles = [];
      bursts = [];
      const countMap: Record<BirthdayAnimationStyle, number> = {
        balloons: scaleCount(18),
        confetti: scaleCount(54),
        cake_candles: scaleCount(26),
        luminous_stars: scaleCount(42),
        fireworks: scaleCount(16),
        gifts: scaleCount(16),
        gold_shimmer: scaleCount(46),
        flowers: scaleCount(30),
        sparkling_lights: scaleCount(36),
        modern_3d_festive: scaleCount(22),
      };

      const count = countMap[styleId] ?? 24;
      for (let i = 0; i < count; i++) {
        const isUpward = styleId === 'balloons' || styleId === 'cake_candles' || styleId === 'gold_shimmer';
        particles.push({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * (styleId === 'confetti' ? 65 : 28),
          vy: isUpward
            ? -(22 + Math.random() * 42)
            : styleId === 'flowers' || styleId === 'confetti'
            ? 32 + Math.random() * 55
            : (Math.random() - 0.5) * 26,
          size:
            styleId === 'balloons'
              ? 16 + Math.random() * 14
              : styleId === 'gifts'
              ? 15 + Math.random() * 10
              : styleId === 'modern_3d_festive'
              ? 12 + Math.random() * 14
              : 4 + Math.random() * 7,
          rot: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 2.2,
          alpha: 0.45 + Math.random() * 0.55,
          color:
            styleId === 'gold_shimmer'
              ? i % 2 === 0
                ? '#F7D06B'
                : '#FFE9A3'
              : PALETTE[i % PALETTE.length],
          phase: Math.random() * Math.PI * 2,
          kind: i % 3,
        });
      }
    };

    const spawnBurst = () => {
      const raysCount = isLowPower ? 12 : 18;
      const rays = Array.from({ length: raysCount }, (_, i) => ({
        angle: (i / raysCount) * Math.PI * 2 + Math.random() * 0.18,
        speed: 48 + Math.random() * 68,
      }));
      bursts.push({
        x: width * (0.15 + Math.random() * 0.7),
        y: height * (0.18 + Math.random() * 0.48),
        life: 0,
        maxLife: 1.25 + Math.random() * 0.5,
        color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
        rays,
      });
    };

    const drawStar = (x: number, y: number, r: number, rot: number, color: string, alpha: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const rad = i % 2 === 0 ? r : r * 0.36;
        const a = (i * Math.PI) / 4;
        if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
        else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const drawFlower = (x: number, y: number, r: number, rot: number, color: string, alpha: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      for (let p = 0; p < 5; p++) {
        ctx.save();
        ctx.rotate((p * Math.PI * 2) / 5);
        ctx.beginPath();
        ctx.ellipse(0, -r * 0.55, r * 0.34, r * 0.58, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = '#FFE082';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const drawBalloon = (p: Particle, t: number) => {
      const sway = Math.sin(t * 1.8 + p.phase) * 0.08;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(sway);
      ctx.globalAlpha = p.alpha * 0.9;

      // String
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, p.size * 1.15);
      ctx.quadraticCurveTo(Math.sin(t * 3 + p.phase) * 5, p.size * 1.7, 0, p.size * 2.25);
      ctx.stroke();

      // Balloon body with highlight
      const grad = ctx.createRadialGradient(-p.size * 0.3, -p.size * 0.35, 2, 0, 0, p.size * 1.2);
      grad.addColorStop(0, '#FFFFFF');
      grad.addColorStop(0.28, p.color);
      grad.addColorStop(1, '#3D1536');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size * 0.85, p.size * 1.12, 0, 0, Math.PI * 2);
      ctx.fill();

      // Knot
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.moveTo(-3, p.size * 1.12);
      ctx.lineTo(3, p.size * 1.12);
      ctx.lineTo(0, p.size * 1.22);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    };

    const drawGift = (p: Particle) => {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.sin(p.rot) * 0.2);
      ctx.globalAlpha = p.alpha * 0.92;
      const s = p.size;

      // Box
      ctx.fillStyle = p.color;
      ctx.fillRect(-s * 0.55, -s * 0.45, s * 1.1, s * 0.9);
      // Lid
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(-s * 0.62, -s * 0.55, s * 1.24, s * 0.22);
      // Ribbon vertical & horizontal
      ctx.fillStyle = '#F5B841';
      ctx.fillRect(-s * 0.1, -s * 0.55, s * 0.2, s * 1.0);
      ctx.fillRect(-s * 0.55, -s * 0.05, s * 1.1, s * 0.16);
      // Bow loops
      ctx.strokeStyle = '#F5B841';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(-s * 0.16, -s * 0.66, s * 0.16, s * 0.09, -0.35, 0, Math.PI * 2);
      ctx.ellipse(s * 0.16, -s * 0.66, s * 0.16, s * 0.09, 0.35, 0, Math.PI * 2);
      ctx.stroke();

      ctx.restore();
    };

    const drawCakeCenterpiece = (t: number) => {
      const cx = width * 0.5;
      const cy = height * 0.66;
      const scale = Math.min(width, height) < 340 ? 0.78 : 1;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);

      // Soft warm glow under cake
      const glow = ctx.createRadialGradient(0, -34, 6, 0, -34, 110);
      glow.addColorStop(0, 'rgba(245, 184, 65, 0.32)');
      glow.addColorStop(1, 'rgba(245, 184, 65, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, -34, 110, 0, Math.PI * 2);
      ctx.fill();

      // Cake base & tiers
      ctx.fillStyle = '#E89DC8';
      ctx.beginPath();
      ctx.roundRect(-64, -14, 128, 40, 10);
      ctx.fill();

      ctx.fillStyle = '#F6C8E2';
      ctx.beginPath();
      ctx.roundRect(-44, -44, 88, 32, 9);
      ctx.fill();

      // Frosting drips
      ctx.fillStyle = '#FFF7FB';
      ctx.beginPath();
      ctx.roundRect(-46, -46, 92, 11, 6);
      ctx.fill();

      // 3 glowing candles
      const candleXs = [-22, 0, 22];
      candleXs.forEach((kx, idx) => {
        ctx.fillStyle = idx === 1 ? '#5CE1E6' : '#F5B841';
        ctx.fillRect(kx - 3.5, -70, 7, 24);

        // Flicker flame
        const flicker = Math.sin(t * 14 + idx * 2.1) * 1.8;
        const fy = -78 + Math.cos(t * 10 + idx) * 1.2;
        ctx.fillStyle = 'rgba(255, 220, 100, 0.38)';
        ctx.beginPath();
        ctx.arc(kx + flicker * 0.3, fy, 11, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#FF9F1C';
        ctx.beginPath();
        ctx.ellipse(kx + flicker * 0.3, fy, 4.2, 7.5, flicker * 0.05, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#FFF8CC';
        ctx.beginPath();
        ctx.ellipse(kx + flicker * 0.2, fy + 1.5, 2, 4, 0, 0, Math.PI * 2);
        ctx.fill();
      });

      ctx.restore();
    };

    const drawModern3D = (p: Particle, t: number) => {
      const depth = 0.55 + 0.45 * Math.sin(t * 1.6 + p.phase);
      const radius = p.size * (0.7 + depth * 0.65);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot + t * 0.5);
      ctx.globalAlpha = 0.35 + depth * 0.6;

      // 3D faceted crystal diamond
      const grad = ctx.createLinearGradient(-radius, -radius, radius, radius);
      grad.addColorStop(0, '#FFFFFF');
      grad.addColorStop(0.45, p.color);
      grad.addColorStop(1, '#2D1430');
      ctx.fillStyle = grad;
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1;

      ctx.beginPath();
      ctx.moveTo(0, -radius);
      ctx.lineTo(radius * 0.72, 0);
      ctx.lineTo(0, radius);
      ctx.lineTo(-radius * 0.72, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Inner facet line
      ctx.beginPath();
      ctx.moveTo(0, -radius);
      ctx.lineTo(radius * 0.16, 0);
      ctx.lineTo(0, radius);
      ctx.stroke();
      ctx.restore();
    };

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      if (!isPaused && !prefersReducedMotion) {
        elapsed += dt;
        ctx.clearRect(0, 0, width, height);

        if (styleId === 'cake_candles') {
          drawCakeCenterpiece(elapsed);
        }

        if (styleId === 'fireworks') {
          if (Math.random() < dt * (isLowPower ? 1.5 : 2.3) && bursts.length < 5) {
            spawnBurst();
          }
          bursts = bursts.filter((b) => {
            b.life += dt;
            const prog = b.life / b.maxLife;
            if (prog >= 1) return false;
            const fade = Math.max(0, 1 - prog);
            for (const ray of b.rays) {
              const dist = ray.speed * b.life * (1 - prog * 0.35);
              const px = b.x + Math.cos(ray.angle) * dist;
              const py = b.y + Math.sin(ray.angle) * dist + prog * prog * 28;
              ctx.save();
              ctx.globalAlpha = fade;
              ctx.fillStyle = b.color;
              ctx.beginPath();
              ctx.arc(px, py, 2.3 + (1 - prog) * 1.4, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
            return true;
          });
        }

        for (const p of particles) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.rot += p.vRot * dt;

          // Wrap edges cleanly
          if (p.y < -40) p.y = height + 36;
          if (p.y > height + 40) p.y = -36;
          if (p.x < -40) p.x = width + 36;
          if (p.x > width + 40) p.x = -36;

          const twinkle = 0.45 + 0.55 * Math.abs(Math.sin(elapsed * 2.2 + p.phase));

          switch (styleId) {
            case 'balloons':
              drawBalloon(p, elapsed);
              break;
            case 'confetti': {
              ctx.save();
              ctx.translate(p.x, p.y);
              ctx.rotate(p.rot);
              ctx.scale(Math.cos(elapsed * 4 + p.phase), 1);
              ctx.globalAlpha = p.alpha;
              ctx.fillStyle = p.color;
              ctx.fillRect(-p.size * 0.6, -p.size * 0.3, p.size * 1.2, p.size * 0.6);
              ctx.restore();
              break;
            }
            case 'cake_candles':
              drawStar(p.x, p.y, p.size * 0.75, p.rot, '#FFE58F', twinkle * 0.75);
              break;
            case 'luminous_stars':
              drawStar(p.x, p.y, p.size * 1.05, p.rot, p.color, twinkle);
              break;
            case 'fireworks':
              drawStar(p.x, p.y, p.size * 0.6, p.rot, p.color, twinkle * 0.55);
              break;
            case 'gifts':
              drawGift(p);
              break;
            case 'gold_shimmer': {
              ctx.save();
              ctx.globalAlpha = twinkle * 0.85;
              const g = ctx.createRadialGradient(p.x, p.y, 0.5, p.x, p.y, p.size * 1.4);
              g.addColorStop(0, '#FFF6CC');
              g.addColorStop(0.5, '#F5C451');
              g.addColorStop(1, 'rgba(245,196,81,0)');
              ctx.fillStyle = g;
              ctx.beginPath();
              ctx.arc(p.x, p.y, p.size * 1.4, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
              break;
            }
            case 'flowers':
              drawFlower(p.x, p.y, p.size * 1.1, p.rot, p.color, p.alpha * 0.88);
              break;
            case 'sparkling_lights': {
              ctx.save();
              ctx.globalAlpha = twinkle * 0.85;
              const orb = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, p.size * 2);
              orb.addColorStop(0, '#FFFFFF');
              orb.addColorStop(0.4, p.color);
              orb.addColorStop(1, 'rgba(255,255,255,0)');
              ctx.fillStyle = orb;
              ctx.beginPath();
              ctx.arc(p.x, p.y, p.size * 2, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
              break;
            }
            case 'modern_3d_festive':
              drawModern3D(p, elapsed);
              break;
          }
        }
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    const onVisibility = () => {
      isPaused = document.hidden;
      if (!isPaused) lastTime = performance.now();
    };

    resize();
    seedParticles();
    if (styleId === 'fireworks') {
      spawnBurst();
    }

    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);
    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [styleId, active]);

  return (
    <canvas
      ref={canvasRef}
      className={`pointer-events-none block w-full h-full ${className}`}
      aria-hidden="true"
    />
  );
}
