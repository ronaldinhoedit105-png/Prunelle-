import type { AnimatedEmojiItem } from '../types/prunelle';

export type StickerCategory = 'all' | 'émotions' | 'salutations' | 'fête' | 'travail' | 'style';

export interface BuiltinAnimatedEmoji {
  token: string; // e.g. 'anim:heart_pulse'
  id: string;
  name: string;
  category: Exclude<StickerCategory, 'all'>;
  tags: string[];
  exclusive?: boolean;
  fallbackEmoji: string;
  format: 'lottie' | 'sprite';
  cols?: number;
  rows?: number;
  fps?: number;
  lottieData?: Record<string, unknown>;
  buildSpriteSheet?: () => string;
}

// Helper to create compact, valid Lottie v5.7.4 vector animations
function makeLottiePulseHeart(): Record<string, unknown> {
  return {
    v: '5.7.4',
    fr: 30,
    ip: 0,
    op: 45,
    w: 120,
    h: 120,
    nm: 'HeartPulse',
    ddd: 0,
    assets: [],
    layers: [
      {
        ddd: 0,
        ind: 1,
        ty: 4,
        nm: 'Halo',
        sr: 1,
        ks: {
          o: {
            a: 1,
            k: [
              { t: 0, s: [65] },
              { t: 22, s: [0] },
              { t: 45, s: [0] },
            ],
          },
          r: { a: 0, k: 0 },
          p: { a: 0, k: [60, 60, 0] },
          a: { a: 0, k: [0, 0, 0] },
          s: {
            a: 1,
            k: [
              { t: 0, s: [55, 55, 100] },
              { t: 22, s: [125, 125, 100] },
              { t: 45, s: [55, 55, 100] },
            ],
          },
        },
        shapes: [
          {
            ty: 'el',
            p: { a: 0, k: [0, 0] },
            s: { a: 0, k: [76, 76] },
            nm: 'Circle',
          },
          {
            ty: 'st',
            c: { a: 0, k: [0.96, 0.25, 0.52, 1] },
            o: { a: 0, k: 100 },
            w: { a: 0, k: 5 },
          },
        ],
        ip: 0,
        op: 45,
        st: 0,
      },
      {
        ddd: 0,
        ind: 2,
        ty: 4,
        nm: 'Heart',
        sr: 1,
        ks: {
          o: { a: 0, k: 100 },
          r: {
            a: 1,
            k: [
              { t: 0, s: [0] },
              { t: 10, s: [-6] },
              { t: 20, s: [6] },
              { t: 30, s: [0] },
            ],
          },
          p: { a: 0, k: [60, 62, 0] },
          a: { a: 0, k: [0, 0, 0] },
          s: {
            a: 1,
            k: [
              { t: 0, s: [92, 92, 100] },
              { t: 8, s: [118, 118, 100] },
              { t: 16, s: [96, 96, 100] },
              { t: 24, s: [112, 112, 100] },
              { t: 45, s: [92, 92, 100] },
            ],
          },
        },
        shapes: [
          {
            ty: 'sh',
            ks: {
              a: 0,
              k: {
                i: [
                  [0, -14],
                  [-16, -16],
                  [-18, 8],
                  [0, 14],
                  [18, 8],
                  [16, -16],
                ],
                o: [
                  [-16, -16],
                  [-18, 8],
                  [0, 14],
                  [18, 8],
                  [16, -16],
                  [0, -14],
                ],
                v: [
                  [0, -14],
                  [-24, -22],
                  [-28, 6],
                  [0, 28],
                  [28, 6],
                  [24, -22],
                ],
                c: true,
              },
            },
          },
          {
            ty: 'fl',
            c: { a: 0, k: [0.92, 0.16, 0.42, 1] },
            o: { a: 0, k: 100 },
          },
        ],
        ip: 0,
        op: 45,
        st: 0,
      },
    ],
  };
}

function makeLottieStarDazzle(): Record<string, unknown> {
  return {
    v: '5.7.4',
    fr: 30,
    ip: 0,
    op: 60,
    w: 120,
    h: 120,
    nm: 'StarDazzle',
    ddd: 0,
    assets: [],
    layers: [
      {
        ddd: 0,
        ind: 1,
        ty: 4,
        nm: 'Orbit',
        sr: 1,
        ks: {
          o: { a: 0, k: 85 },
          r: {
            a: 1,
            k: [
              { t: 0, s: [0] },
              { t: 60, s: [360] },
            ],
          },
          p: { a: 0, k: [60, 60, 0] },
          a: { a: 0, k: [0, 0, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
        shapes: [
          {
            ty: 'sr',
            sy: 1,
            pt: { a: 0, k: 5 },
            p: { a: 0, k: [0, 0] },
            r: { a: 0, k: 0 },
            ir: { a: 0, k: 18 },
            or: { a: 0, k: 38 },
            is: { a: 0, k: 0 },
            os: { a: 0, k: 0 },
          },
          {
            ty: 'fl',
            c: { a: 0, k: [0.98, 0.78, 0.18, 1] },
            o: { a: 0, k: 100 },
          },
          {
            ty: 'st',
            c: { a: 0, k: [1, 0.94, 0.65, 1] },
            o: { a: 0, k: 100 },
            w: { a: 0, k: 3 },
          },
        ],
        ip: 0,
        op: 60,
        st: 0,
      },
      {
        ddd: 0,
        ind: 2,
        ty: 4,
        nm: 'PulseCore',
        sr: 1,
        ks: {
          o: {
            a: 1,
            k: [
              { t: 0, s: [90] },
              { t: 30, s: [30] },
              { t: 60, s: [90] },
            ],
          },
          r: { a: 0, k: 0 },
          p: { a: 0, k: [60, 60, 0] },
          a: { a: 0, k: [0, 0, 0] },
          s: {
            a: 1,
            k: [
              { t: 0, s: [70, 70, 100] },
              { t: 30, s: [115, 115, 100] },
              { t: 60, s: [70, 70, 100] },
            ],
          },
        },
        shapes: [
          {
            ty: 'el',
            p: { a: 0, k: [0, 0] },
            s: { a: 0, k: [90, 90] },
          },
          {
            ty: 'st',
            c: { a: 0, k: [0.76, 0.48, 0.95, 1] },
            o: { a: 0, k: 100 },
            w: { a: 0, k: 3 },
          },
        ],
        ip: 0,
        op: 60,
        st: 0,
      },
    ],
  };
}

function makeLottieFireBlaze(): Record<string, unknown> {
  return {
    v: '5.7.4',
    fr: 30,
    ip: 0,
    op: 36,
    w: 120,
    h: 120,
    nm: 'FireBlaze',
    ddd: 0,
    assets: [],
    layers: [
      {
        ddd: 0,
        ind: 1,
        ty: 4,
        nm: 'OuterFlame',
        sr: 1,
        ks: {
          o: { a: 0, k: 100 },
          r: {
            a: 1,
            k: [
              { t: 0, s: [-4] },
              { t: 18, s: [5] },
              { t: 36, s: [-4] },
            ],
          },
          p: { a: 0, k: [60, 66, 0] },
          a: { a: 0, k: [0, 12, 0] },
          s: {
            a: 1,
            k: [
              { t: 0, s: [95, 95, 100] },
              { t: 12, s: [108, 114, 100] },
              { t: 24, s: [96, 102, 100] },
              { t: 36, s: [95, 95, 100] },
            ],
          },
        },
        shapes: [
          {
            ty: 'sh',
            ks: {
              a: 0,
              k: {
                i: [
                  [-10, 16],
                  [-18, 18],
                  [-8, 12],
                  [14, 14],
                  [16, -6],
                ],
                o: [
                  [14, -12],
                  [16, 12],
                  [18, 0],
                  [8, -18],
                  [-8, -14],
                ],
                v: [
                  [0, -40],
                  [28, 6],
                  [0, 34],
                  [-28, 6],
                  [-8, -18],
                ],
                c: true,
              },
            },
          },
          {
            ty: 'fl',
            c: { a: 0, k: [0.96, 0.36, 0.12, 1] },
            o: { a: 0, k: 100 },
          },
        ],
        ip: 0,
        op: 36,
        st: 0,
      },
      {
        ddd: 0,
        ind: 2,
        ty: 4,
        nm: 'InnerFlame',
        sr: 1,
        ks: {
          o: { a: 0, k: 100 },
          r: {
            a: 1,
            k: [
              { t: 0, s: [4] },
              { t: 18, s: [-5] },
              { t: 36, s: [4] },
            ],
          },
          p: { a: 0, k: [60, 72, 0] },
          a: { a: 0, k: [0, 8, 0] },
          s: {
            a: 1,
            k: [
              { t: 0, s: [88, 92, 100] },
              { t: 18, s: [104, 110, 100] },
              { t: 36, s: [88, 92, 100] },
            ],
          },
        },
        shapes: [
          {
            ty: 'sh',
            ks: {
              a: 0,
              k: {
                i: [
                  [-6, 10],
                  [-10, 10],
                  [10, 10],
                ],
                o: [
                  [10, -6],
                  [10, 8],
                  [-8, -10],
                ],
                v: [
                  [0, -24],
                  [16, 8],
                  [-16, 8],
                ],
                c: true,
              },
            },
          },
          {
            ty: 'fl',
            c: { a: 0, k: [1, 0.85, 0.25, 1] },
            o: { a: 0, k: 100 },
          },
        ],
        ip: 0,
        op: 36,
        st: 0,
      },
    ],
  };
}

function makeLottiePartyPop(): Record<string, unknown> {
  return {
    v: '5.7.4',
    fr: 30,
    ip: 0,
    op: 48,
    w: 120,
    h: 120,
    nm: 'PartyPop',
    ddd: 0,
    assets: [],
    layers: [
      {
        ddd: 0,
        ind: 1,
        ty: 4,
        nm: 'ConfettiRing',
        sr: 1,
        ks: {
          o: {
            a: 1,
            k: [
              { t: 0, s: [100] },
              { t: 35, s: [90] },
              { t: 48, s: [0] },
            ],
          },
          r: {
            a: 1,
            k: [
              { t: 0, s: [0] },
              { t: 48, s: [180] },
            ],
          },
          p: { a: 0, k: [60, 60, 0] },
          a: { a: 0, k: [0, 0, 0] },
          s: {
            a: 1,
            k: [
              { t: 0, s: [40, 40, 100] },
              { t: 24, s: [115, 115, 100] },
              { t: 48, s: [125, 125, 100] },
            ],
          },
        },
        shapes: [
          {
            ty: 'sr',
            sy: 1,
            pt: { a: 0, k: 8 },
            p: { a: 0, k: [0, 0] },
            r: { a: 0, k: 0 },
            ir: { a: 0, k: 34 },
            or: { a: 0, k: 44 },
          },
          {
            ty: 'st',
            c: { a: 0, k: [0.42, 0.18, 0.36, 1] },
            o: { a: 0, k: 100 },
            w: { a: 0, k: 4 },
          },
        ],
        ip: 0,
        op: 48,
        st: 0,
      },
      {
        ddd: 0,
        ind: 2,
        ty: 4,
        nm: 'GemCore',
        sr: 1,
        ks: {
          o: { a: 0, k: 100 },
          r: {
            a: 1,
            k: [
              { t: 0, s: [0] },
              { t: 24, s: [-15] },
              { t: 48, s: [0] },
            ],
          },
          p: { a: 0, k: [60, 60, 0] },
          a: { a: 0, k: [0, 0, 0] },
          s: {
            a: 1,
            k: [
              { t: 0, s: [75, 75, 100] },
              { t: 18, s: [115, 115, 100] },
              { t: 48, s: [75, 75, 100] },
            ],
          },
        },
        shapes: [
          {
            ty: 'sr',
            sy: 2,
            pt: { a: 0, k: 6 },
            p: { a: 0, k: [0, 0] },
            r: { a: 0, k: 0 },
            or: { a: 0, k: 26 },
          },
          {
            ty: 'fl',
            c: { a: 0, k: [0.87, 0.45, 0.78, 1] },
            o: { a: 0, k: 100 },
          },
        ],
        ip: 0,
        op: 48,
        st: 0,
      },
    ],
  };
}

// Sprite-sheet generator cache (8-frame horizontal strip per animated emoji)
const spriteCache = new Map<string, string>();

function generateSpriteStrip(
  key: string,
  drawFrame: (ctx: CanvasRenderingContext2D, frame: number, total: number, size: number) => void,
  totalFrames = 8,
  frameSize = 96
): string {
  const cached = spriteCache.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') return '';

  const canvas = document.createElement('canvas');
  canvas.width = frameSize * totalFrames;
  canvas.height = frameSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  for (let i = 0; i < totalFrames; i++) {
    ctx.save();
    ctx.translate(i * frameSize, 0);
    ctx.beginPath();
    ctx.rect(0, 0, frameSize, frameSize);
    ctx.clip();
    drawFrame(ctx, i, totalFrames, frameSize);
    ctx.restore();
  }

  const url = canvas.toDataURL('image/png');
  spriteCache.set(key, url);
  return url;
}

function drawEmojiFrame(
  ctx: CanvasRenderingContext2D,
  emoji: string,
  accent: string,
  frame: number,
  total: number,
  size: number,
  mode: 'bounce' | 'shake' | 'radial'
) {
  const t = (frame / total) * Math.PI * 2;
  const cx = size / 2;
  const cy = size / 2;

  // Radial aura ring
  ctx.save();
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.28 + Math.sin(t) * 0.2;
  ctx.lineWidth = 3;
  const r = size * 0.34 + Math.sin(t) * 6;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  // Sparkle satellites
  for (let k = 0; k < 4; k++) {
    const a = t + (k * Math.PI) / 2;
    const sx = cx + Math.cos(a) * (size * 0.38);
    const sy = cy + Math.sin(a) * (size * 0.38);
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.65;
    ctx.beginPath();
    ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Transform emoji body
  ctx.save();
  ctx.translate(cx, cy);
  if (mode === 'bounce') {
    const scale = 1 + Math.sin(t) * 0.16;
    ctx.translate(0, -Math.abs(Math.sin(t)) * 6);
    ctx.scale(scale, scale);
  } else if (mode === 'shake') {
    ctx.rotate(Math.sin(t * 2) * 0.18);
    const scale = 1 + Math.cos(t) * 0.12;
    ctx.scale(scale, scale);
  } else {
    const scale = 0.92 + Math.sin(t) * 0.2;
    ctx.scale(scale, scale);
  }
  ctx.font = `${Math.round(size * 0.56)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, 0, 2);
  ctx.restore();
}

export const BUILTIN_ANIMATED_EMOJIS: BuiltinAnimatedEmoji[] = [
  {
    token: 'anim:heart_pulse',
    id: 'heart_pulse',
    name: 'Cœur battant',
    category: 'émotions',
    tags: ['coeur', 'amour', 'love', 'rouge', 'aimer'],
    exclusive: true,
    fallbackEmoji: '❤️',
    format: 'lottie',
    lottieData: makeLottiePulseHeart(),
  },
  {
    token: 'anim:fire_blaze',
    id: 'fire_blaze',
    name: 'Flamme vive',
    category: 'émotions',
    tags: ['feu', 'flamme', 'hot', 'incroyable', 'top'],
    exclusive: true,
    fallbackEmoji: '🔥',
    format: 'lottie',
    lottieData: makeLottieFireBlaze(),
  },
  {
    token: 'anim:star_dazzle',
    id: 'star_dazzle',
    name: 'Étoile éclat',
    category: 'style',
    tags: ['etoile', 'brillant', 'super', 'star', 'magie'],
    exclusive: true,
    fallbackEmoji: '⭐',
    format: 'lottie',
    lottieData: makeLottieStarDazzle(),
  },
  {
    token: 'anim:party_pop',
    id: 'party_pop',
    name: 'Fête Prunelle',
    category: 'fête',
    tags: ['fete', 'anniversaire', 'celebration', 'prunelle', 'joie'],
    exclusive: true,
    fallbackEmoji: '🎉',
    format: 'lottie',
    lottieData: makeLottiePartyPop(),
  },
  {
    token: 'anim:laugh_burst',
    id: 'laugh_burst',
    name: 'Rire éclatant',
    category: 'émotions',
    tags: ['rire', 'mdr', 'drole', 'joie', 'humour'],
    fallbackEmoji: '😂',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 12,
    buildSpriteSheet: () =>
      generateSpriteStrip('laugh_burst', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '😂', '#F59E0B', f, tot, s, 'shake')
      ),
  },
  {
    token: 'anim:clap_spark',
    id: 'clap_spark',
    name: 'Bravo !',
    category: 'fête',
    tags: ['bravo', 'felicitations', 'applaudir', 'succes'],
    fallbackEmoji: '👏',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 12,
    buildSpriteSheet: () =>
      generateSpriteStrip('clap_spark', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '👏', '#10B981', f, tot, s, 'bounce')
      ),
  },
  {
    token: 'anim:mind_wow',
    id: 'mind_wow',
    name: 'Waouh !',
    category: 'émotions',
    tags: ['waouh', 'wow', 'etonne', 'genial', 'yeux'],
    fallbackEmoji: '🤩',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 12,
    buildSpriteSheet: () =>
      generateSpriteStrip('mind_wow', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '🤩', '#8B5CF6', f, tot, s, 'radial')
      ),
  },
  {
    token: 'anim:plum_crown',
    id: 'plum_crown',
    name: 'Royal Prunelle',
    category: 'style',
    tags: ['roi', 'reine', 'royal', 'couronne', 'luxe', 'vip'],
    exclusive: true,
    fallbackEmoji: '👑',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 10,
    buildSpriteSheet: () =>
      generateSpriteStrip('plum_crown', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '👑', '#6B2D5C', f, tot, s, 'bounce')
      ),
  },
  {
    token: 'anim:wave_hello',
    id: 'wave_hello',
    name: 'Bonjour !',
    category: 'salutations',
    tags: ['bonjour', 'salut', 'coucou', 'hello', 'main'],
    exclusive: true,
    fallbackEmoji: '👋',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 12,
    buildSpriteSheet: () =>
      generateSpriteStrip('wave_hello', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '👋', '#EC4899', f, tot, s, 'shake')
      ),
  },
  {
    token: 'anim:thank_bloom',
    id: 'thank_bloom',
    name: 'Merci beaucoup',
    category: 'salutations',
    tags: ['merci', 'gratitude', 'fleur', 'gentil'],
    exclusive: true,
    fallbackEmoji: '🌸',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 10,
    buildSpriteSheet: () =>
      generateSpriteStrip('thank_bloom', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '🌸', '#D946EF', f, tot, s, 'radial')
      ),
  },
  {
    token: 'anim:kiss_glow',
    id: 'kiss_glow',
    name: 'Bisou lumineux',
    category: 'émotions',
    tags: ['bisou', 'amour', 'coeur', 'tendresse'],
    exclusive: true,
    fallbackEmoji: '😘',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 10,
    buildSpriteSheet: () =>
      generateSpriteStrip('kiss_glow', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '😘', '#F43F5E', f, tot, s, 'bounce')
      ),
  },
  {
    token: 'anim:coffee_break',
    id: 'coffee_break',
    name: 'Pause café',
    category: 'travail',
    tags: ['cafe', 'pause', 'matin', 'detente', 'bureau'],
    exclusive: true,
    fallbackEmoji: '☕',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 10,
    buildSpriteSheet: () =>
      generateSpriteStrip('coffee_break', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '☕', '#B45309', f, tot, s, 'bounce')
      ),
  },
  {
    token: 'anim:rocket_launch',
    id: 'rocket_launch',
    name: 'En avant !',
    category: 'travail',
    tags: ['fusee', 'projet', 'succes', 'rapide', 'go'],
    exclusive: true,
    fallbackEmoji: '🚀',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 14,
    buildSpriteSheet: () =>
      generateSpriteStrip('rocket_launch', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '🚀', '#2563EB', f, tot, s, 'bounce')
      ),
  },
  {
    token: 'anim:idea_spark',
    id: 'idea_spark',
    name: 'Idée de génie',
    category: 'travail',
    tags: ['idee', 'genie', 'lumiere', 'astuce', 'bravo'],
    exclusive: true,
    fallbackEmoji: '💡',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 12,
    buildSpriteSheet: () =>
      generateSpriteStrip('idea_spark', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '💡', '#EAB308', f, tot, s, 'radial')
      ),
  },
  {
    token: 'anim:cake_wish',
    id: 'cake_wish',
    name: 'Joyeux anniv !',
    category: 'fête',
    tags: ['gateau', 'anniversaire', 'bougie', 'fete'],
    exclusive: true,
    fallbackEmoji: '🎂',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 10,
    buildSpriteSheet: () =>
      generateSpriteStrip('cake_wish', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '🎂', '#EC4899', f, tot, s, 'bounce')
      ),
  },
  {
    token: 'anim:music_vibe',
    id: 'music_vibe',
    name: 'Ambiance musique',
    category: 'fête',
    tags: ['musique', 'danse', 'chanson', 'rythme'],
    exclusive: true,
    fallbackEmoji: '🎵',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 12,
    buildSpriteSheet: () =>
      generateSpriteStrip('music_vibe', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '🎵', '#0EA5E9', f, tot, s, 'shake')
      ),
  },
  {
    token: 'anim:diamond_chrome',
    id: 'diamond_chrome',
    name: 'Diamant Chromé',
    category: 'style',
    tags: ['diamant', 'chrome', 'luxe', 'premium', 'argent'],
    exclusive: true,
    fallbackEmoji: '💎',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 10,
    buildSpriteSheet: () =>
      generateSpriteStrip('diamond_chrome', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '💎', '#38BDF8', f, tot, s, 'radial')
      ),
  },
  {
    token: 'anim:moon_night',
    id: 'moon_night',
    name: 'Bonne nuit',
    category: 'salutations',
    tags: ['nuit', 'dodo', 'bonsoir', 'lune', 'calme'],
    exclusive: true,
    fallbackEmoji: '🌙',
    format: 'sprite',
    cols: 8,
    rows: 1,
    fps: 9,
    buildSpriteSheet: () =>
      generateSpriteStrip('moon_night', (ctx, f, tot, s) =>
        drawEmojiFrame(ctx, '🌙', '#6366F1', f, tot, s, 'radial')
      ),
  },
];

export function isAnimatedReactionToken(value: string): boolean {
  return value.startsWith('anim:') || value.startsWith('custom:');
}

export function getBuiltinAnimatedEmoji(tokenOrId: string): BuiltinAnimatedEmoji | undefined {
  return BUILTIN_ANIMATED_EMOJIS.find(
    (item) => item.token === tokenOrId || item.id === tokenOrId
  );
}

export interface DecodedAnimatedEmojiMeta {
  format: 'lottie' | 'sprite';
  cols: number;
  rows: number;
  fps: number;
  name: string;
}

export function encodeAnimatedEmojiMeta(opts: {
  format: 'lottie' | 'sprite';
  name: string;
  cols?: number;
  rows?: number;
  fps?: number;
}): string {
  const safeName = opts.name.replace(/\|/g, ' ').trim().slice(0, 60) || 'Émoji animé';
  const cols = Math.max(1, Math.min(32, Math.round(opts.cols || 1)));
  const rows = Math.max(1, Math.min(32, Math.round(opts.rows || 1)));
  const fps = Math.max(1, Math.min(60, Math.round(opts.fps || 12)));
  return `prunelle-ae|${opts.format}|${cols}|${rows}|${fps}|${safeName}`;
}

export function parseAnimatedEmojiMeta(mediaName?: string): DecodedAnimatedEmojiMeta | null {
  if (!mediaName || !mediaName.startsWith('prunelle-ae|')) return null;
  const parts = mediaName.split('|');
  const format = parts[1] === 'lottie' ? 'lottie' : 'sprite';
  const cols = Number(parts[2]) || 1;
  const rows = Number(parts[3]) || 1;
  const fps = Number(parts[4]) || 12;
  const name = parts.slice(5).join('|') || 'Émoji animé';
  return { format, cols, rows, fps, name };
}

export function isLottieJsonPayload(value?: string): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.startsWith('data:application/json')) return true;
  if (/\.json(\?|$)/i.test(trimmed)) return true;
  if (trimmed.startsWith('{') && trimmed.includes('"layers"')) {
    try {
      const parsed = JSON.parse(trimmed) as { layers?: unknown };
      return Array.isArray(parsed?.layers);
    } catch {
      return false;
    }
  }
  return false;
}

export async function parseLottieJsonFile(file: File): Promise<string> {
  const raw = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Fichier JSON Lottie invalide.');
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !Array.isArray((parsed as { layers?: unknown }).layers)
  ) {
    throw new Error('Ce fichier JSON ne contient pas de calques Lottie valides (layers).');
  }
  const compact = JSON.stringify(parsed);
  if (compact.length > 320000) {
    throw new Error('Le fichier Lottie est trop volumineux (max 320 Ko).');
  }
  return compact;
}

export async function compressSpriteSheetFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Veuillez sélectionner une image sprite sheet (PNG, WebP ou GIF).');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Impossible de lire le sprite sheet.'));
    reader.readAsDataURL(file);
  });

  if (dataUrl.length <= 320000) return dataUrl;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Image sprite invalide.'));
    el.src = dataUrl;
  });

  const maxSide = 1024;
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexte graphique indisponible.');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const webp = canvas.toDataURL('image/webp', 0.85);
  if (webp.length > 330000) {
    throw new Error('Sprite sheet trop volumineux après compression (max 330 Ko).');
  }
  return webp;
}

export function buildAnimatedEmojiFromBuiltin(item: BuiltinAnimatedEmoji): Partial<AnimatedEmojiItem> {
  return {
    id: item.id,
    name: item.name,
    format: item.format,
    payload:
      item.format === 'lottie'
        ? JSON.stringify(item.lottieData)
        : item.buildSpriteSheet?.() || '',
    cols: item.cols || 1,
    rows: item.rows || 1,
    fps: item.fps || 12,
  };
}
