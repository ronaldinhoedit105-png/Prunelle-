import { authFetch, resolveApiUrl } from './apiClient';
import { getFirebaseStorage } from './firebase';

function isLowRamAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const mem = (navigator as { deviceMemory?: number }).deviceMemory || 4;
  const cores = navigator.hardwareConcurrency || 4;
  const isAndroid = /Android/i.test(navigator.userAgent || '');
  return mem <= 3 || (isAndroid && (mem <= 4 || cores <= 4));
}

export async function inferMediaTypeFromFile(file: File | Blob): Promise<string> {
  const rawType = (file.type || '').trim().toLowerCase().split(';')[0];
  if (rawType && rawType !== 'application/octet-stream' && rawType !== 'binary/octet-stream') {
    if (rawType === 'image/jpg') return 'image/jpeg';
    return rawType;
  }

  const name = file instanceof File ? (file.name || '').toLowerCase() : '';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.gif')) return 'image/gif';
  if (name.endsWith('.heic') || name.endsWith('.heif')) return 'image/heic';
  if (name.endsWith('.mp4') || name.endsWith('.m4v')) return 'video/mp4';
  if (name.endsWith('.webm')) return 'video/webm';
  if (name.endsWith('.mov')) return 'video/quicktime';
  if (name.endsWith('.3gp') || name.endsWith('.3gpp')) return 'video/3gpp';
  if (name.endsWith('.mkv')) return 'video/x-matroska';
  if (name.endsWith('.avi')) return 'video/x-msvideo';
  if (name.endsWith('.mpeg') || name.endsWith('.mpg')) return 'video/mpeg';
  if (name.endsWith('.ogv')) return 'video/ogg';
  if (name.endsWith('.mp3')) return 'audio/mpeg';
  if (name.endsWith('.m4a')) return 'audio/mp4';
  if (name.endsWith('.ogg')) return 'audio/ogg';

  try {
    const head = new Uint8Array(await file.slice(0, 24).arrayBuffer());
    if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
      return 'image/jpeg';
    }
    if (
      head.length >= 4 &&
      head[0] === 0x89 &&
      head[1] === 0x50 &&
      head[2] === 0x4e &&
      head[3] === 0x47
    ) {
      return 'image/png';
    }
    if (
      head.length >= 6 &&
      head[0] === 0x47 &&
      head[1] === 0x49 &&
      head[2] === 0x46 &&
      head[3] === 0x38
    ) {
      return 'image/gif';
    }
    if (
      head.length >= 12 &&
      head[0] === 0x52 &&
      head[1] === 0x49 &&
      head[2] === 0x46 &&
      head[3] === 0x46
    ) {
      const fourcc = String.fromCharCode(head[8], head[9], head[10], head[11]).toUpperCase();
      if (fourcc === 'WEBP') return 'image/webp';
      if (fourcc === 'AVI ') return 'video/x-msvideo';
    }
    if (head.length >= 12) {
      const boxType = String.fromCharCode(head[4], head[5], head[6], head[7]).toLowerCase();
      const brand = String.fromCharCode(head[8], head[9], head[10], head[11]).toLowerCase();
      if (boxType === 'ftyp') {
        if (brand.includes('heic') || brand.includes('heix') || brand.includes('mif1') || brand.includes('hevc')) {
          return 'image/heic';
        }
        if (brand.startsWith('qt')) return 'video/quicktime';
        if (brand.startsWith('3g')) return 'video/3gpp';
        return 'video/mp4';
      }
      if (boxType === 'moov' || boxType === 'mdat' || boxType === 'wide' || boxType === 'free') {
        return 'video/mp4';
      }
    }
    if (
      head.length >= 4 &&
      head[0] === 0x1a &&
      head[1] === 0x45 &&
      head[2] === 0xdf &&
      head[3] === 0xa3
    ) {
      return name.endsWith('.mkv') ? 'video/x-matroska' : 'video/webm';
    }
    if (
      head.length >= 4 &&
      head[0] === 0x4f &&
      head[1] === 0x67 &&
      head[2] === 0x67 &&
      head[3] === 0x53
    ) {
      return 'video/ogg';
    }
  } catch {
    // Ignore header inspection fallback
  }

  return rawType || 'application/octet-stream';
}

export interface SelectedMediaValidation {
  ok: boolean;
  kind: 'image' | 'video' | 'unknown';
  mimeType: string;
  needsServerTranscode: boolean;
  error?: string;
}

const BROWSER_PLAYABLE_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
]);

export async function validateSelectedMediaFile(
  file: File | null | undefined,
  options: { maxVideoBytes?: number; maxImageBytes?: number } = {}
): Promise<SelectedMediaValidation> {
  if (!file) {
    return {
      ok: false,
      kind: 'unknown',
      mimeType: 'application/octet-stream',
      needsServerTranscode: false,
      error: 'Aucun fichier sélectionné.',
    };
  }
  if (file.size <= 0) {
    return {
      ok: false,
      kind: 'unknown',
      mimeType: 'application/octet-stream',
      needsServerTranscode: false,
      error: 'Le fichier sélectionné est vide ou corrompu (0 octet).',
    };
  }

  const maxVideoBytes = options.maxVideoBytes ?? 35 * 1024 * 1024;
  const maxImageBytes = options.maxImageBytes ?? 15 * 1024 * 1024;
  const mimeType = await inferMediaTypeFromFile(file);

  if (mimeType.startsWith('image/')) {
    if (file.size > maxImageBytes) {
      return {
        ok: false,
        kind: 'image',
        mimeType,
        needsServerTranscode: false,
        error: `Cette photo dépasse ${Math.round(maxImageBytes / (1024 * 1024))} Mo.`,
      };
    }
    return {
      ok: true,
      kind: 'image',
      mimeType,
      needsServerTranscode: false,
    };
  }

  if (mimeType.startsWith('video/')) {
    if (file.size > maxVideoBytes) {
      return {
        ok: false,
        kind: 'video',
        mimeType,
        needsServerTranscode: true,
        error: `Cette vidéo dépasse ${Math.round(maxVideoBytes / (1024 * 1024))} Mo. Choisissez une vidéo plus courte.`,
      };
    }
    const needsServerTranscode =
      !BROWSER_PLAYABLE_VIDEO_MIMES.has(mimeType) || file.size > 10 * 1024 * 1024;
    return {
      ok: true,
      kind: 'video',
      mimeType,
      needsServerTranscode,
    };
  }

  return {
    ok: false,
    kind: 'unknown',
    mimeType,
    needsServerTranscode: false,
    error:
      'Format de fichier non reconnu. Sélectionnez une photo (JPG, PNG, WebP, GIF) ou une vidéo (MP4, MOV, 3GP, MKV, WebM, AVI).',
  };
}

function drawResizedToDataUrl(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxDim: number,
  quality: number
): string {
  const scale = Math.min(1, maxDim / Math.max(srcWidth || 1, srcHeight || 1));
  const width = Math.max(1, Math.round((srcWidth || 1) * scale));
  const height = Math.max(1, Math.round((srcHeight || 1) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas indisponible sur cet appareil.');
  }
  ctx.drawImage(source, 0, 0, width, height);
  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp')) {
    return webp;
  }
  return canvas.toDataURL('image/jpeg', quality);
}

async function decodeImageViaSrc(src: string): Promise<{ width: number; height: number; img: HTMLImageElement }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || img.width || 1, height: img.naturalHeight || img.height || 1, img });
    img.onerror = () => reject(new Error('Decode image failed'));
    img.src = src;
  });
}

export async function compressImageToDataUrl(
  file: Blob,
  maxDim = 900,
  quality = 0.78
): Promise<string> {
  const mimeGuess =
    file instanceof File ? await inferMediaTypeFromFile(file) : (file.type || '').toLowerCase();

  // Path 1: createImageBitmap (most reliable on Android Chrome / WebView for content:// files & EXIF orientation)
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      try {
        return drawResizedToDataUrl(bitmap, bitmap.width, bitmap.height, maxDim, quality);
      } finally {
        bitmap.close?.();
      }
    } catch {
      // Fallback to <img> element decoding
    }
  }

  // Path 2: ObjectURL + HTMLImageElement
  const objectUrl = URL.createObjectURL(file);
  try {
    const decoded = await decodeImageViaSrc(objectUrl);
    return drawResizedToDataUrl(decoded.img, decoded.width, decoded.height, maxDim, quality);
  } catch {
    // Fallback to FileReader dataUrl (fixes some WebView blob/content URI quirks)
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  // Path 3: FileReader dataURL + HTMLImageElement
  try {
    const dataUrl = await blobToDataUrl(file);
    const decoded = await decodeImageViaSrc(dataUrl);
    return drawResizedToDataUrl(decoded.img, decoded.width, decoded.height, maxDim, quality);
  } catch {
    if (mimeGuess.includes('heic') || mimeGuess.includes('heif')) {
      throw new Error(
        'Format photo HEIC/HEIF non pris en charge par le navigateur. Exportez ou enregistrez l’image en JPEG, PNG ou WebP.'
      );
    }
    throw new Error(
      "Impossible de décoder cette image. Vérifiez que le fichier est une photo JPEG, PNG, WebP ou GIF valide."
    );
  }
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  try {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    const mime = (blob.type || 'application/octet-stream').split(';')[0];
    return `data:${mime};base64,${btoa(binary)}`;
  } catch {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () =>
        reject(new Error('Impossible de lire ce fichier depuis la galerie. Réessayez ou sélectionnez un fichier plus léger.'));
      reader.readAsDataURL(blob);
    });
  }
}

let storageUnavailableUntil = 0;

function inferSafeFileNameFromPath(storagePath: string, file: Blob, mimeType: string): string {
  if (file instanceof File && file.name) {
    return file.name;
  }
  const tail = storagePath.split('/').pop() || 'media';
  const extMap: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'video/3gpp': '3gp',
    'video/x-matroska': 'mkv',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/webm': 'webm',
    'audio/ogg': 'ogg',
  };
  const ext = extMap[mimeType] || 'bin';
  return tail.includes('.') ? tail : `${tail}.${ext}`;
}

async function uploadToPrunelleMediaRelay(
  file: Blob,
  storagePath: string,
  mimeType: string
): Promise<{ url: string; viaStorage: false }> {
  const fileName = inferSafeFileNameFromPath(storagePath, file, mimeType);
  const res = await authFetch('/api/media/upload', {
    method: 'POST',
    headers: {
      'Content-Type': mimeType || 'application/octet-stream',
      'X-File-Name': encodeURIComponent(fileName),
    },
    body: file,
  });

  const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!res.ok || !data.url) {
    throw new Error(
      data.error ||
        `Échec de l’envoi du média (${res.status}). Vérifiez votre connexion et la taille du fichier (max 35 Mo).`
    );
  }
  return { url: resolveApiUrl(data.url), viaStorage: false };
}

/**
 * Uploads media to Firebase Storage first. If Storage rules/CORS aren't configured
 * yet in the Firebase project:
 * - Static images compress cleanly into inline DataURL (< 340 KB) when possible
 * - Videos, GIFs & larger media upload via authenticated Express Range-streaming relay (/api/media/upload)
 *   so multi-MB Android gallery videos never crash FileReader.readAsDataURL.
 */
export async function uploadMediaFile(
  file: Blob,
  storagePath: string,
  mimeType: string,
  options: { preferServerRelay?: boolean } = {}
): Promise<{ url: string; viaStorage: boolean; posterUrl?: string; mimeType?: string }> {
  const inferred = await inferMediaTypeFromFile(file);
  const resolvedMime =
    mimeType && mimeType !== 'application/octet-stream'
      ? mimeType.split(';')[0].trim().toLowerCase()
      : inferred !== 'application/octet-stream'
      ? inferred
      : 'image/jpeg';

  // Videos & files requiring server-side FFmpeg normalization upload directly to the
  // Prunelle streaming media relay (avoids wasted Storage CORS/timeout probes and ensures H.264/AAC MP4).
  if (options.preferServerRelay || resolvedMime.startsWith('video/')) {
    if (file.size > 35 * 1024 * 1024) {
      throw new Error(
        'Ce fichier dépasse 35 Mo. Sélectionnez une vidéo plus courte ou compressez-la avant l’envoi.'
      );
    }
    const fileName = storagePath.split('/').pop() || 'media';
    const res = await authFetch('/api/media/upload', {
      method: 'POST',
      headers: {
        'Content-Type': resolvedMime || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(fileName),
      },
      body: file,
    });
    const data = (await res.json().catch(() => ({}))) as {
      url?: string;
      posterUrl?: string;
      mimeType?: string;
      error?: string;
    };
    if (!res.ok || !data.url) {
      throw new Error(
        data.error ||
          `Échec de l’envoi vidéo sur le serveur (${res.status}). Vérifiez votre connexion.`
      );
    }
    return {
      url: resolveApiUrl(data.url),
      posterUrl: data.posterUrl ? resolveApiUrl(data.posterUrl) : undefined,
      mimeType: data.mimeType || resolvedMime,
      viaStorage: false,
    };
  }

  const skipStorageProbe = Date.now() < storageUnavailableUntil;

  if (!skipStorageProbe) {
    try {
      const [{ getDownloadURL, ref, uploadBytes }, storage] = await Promise.all([
        import('firebase/storage'),
        getFirebaseStorage(),
      ]);
      const storageRef = ref(storage, storagePath);
      const uploadPromise = uploadBytes(storageRef, file, { contentType: resolvedMime }).then(() =>
        getDownloadURL(storageRef)
      );
      const sizeMb = Math.max(0.25, file.size / (1024 * 1024));
      const timeoutMs = Math.min(45_000, Math.max(file.size <= 245000 ? 4500 : 10_000, Math.round(sizeMb * 6000)));
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Storage timeout')), timeoutMs)
      );
      const url = await Promise.race([uploadPromise, timeoutPromise]);
      return { url, viaStorage: true };
    } catch {
      storageUnavailableUntil = Date.now() + 60_000;
    }
  }

  if (resolvedMime.startsWith('image/') && resolvedMime !== 'image/gif') {
    try {
      const compressed = await compressImageToDataUrl(file, 880, 0.74);
      if (compressed.length <= 340000) {
        return { url: compressed, viaStorage: false };
      }
      const medium = await compressImageToDataUrl(file, 640, 0.58);
      if (medium.length <= 340000) {
        return { url: medium, viaStorage: false };
      }
      const smaller = await compressImageToDataUrl(file, 480, 0.48);
      if (smaller.length <= 340000) {
        return { url: smaller, viaStorage: false };
      }
    } catch {
      // Fall through to relay upload if image decoding fails in WebView
    }
  }

  // Only inline directly when tiny (<= 245 KB raw bytes -> <= 330 KB base64)
  if (file.size > 0 && file.size <= 245000) {
    try {
      const dataUrl = await blobToDataUrl(file);
      if (dataUrl.length <= 340000) {
        return { url: dataUrl, viaStorage: false };
      }
    } catch {
      // Fall through to server relay upload
    }
  }

  // Upload videos, animated GIFs, or larger photos via Prunelle Range-streaming media relay
  if (file.size <= 35 * 1024 * 1024) {
    return await uploadToPrunelleMediaRelay(file, storagePath, resolvedMime);
  }

  throw new Error(
    'Ce fichier dépasse 35 Mo. Sélectionnez une vidéo plus courte ou compressez-la avant l’envoi.'
  );
}

export type StickerShape = 'circle' | 'rounded' | 'hex';

export async function createStickerFromPhoto(
  file: File,
  shape: StickerShape,
  caption: string,
  borderColor = '#FFFFFF'
): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const size = 320;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas indisponible'));
          return;
        }

        ctx.clearRect(0, 0, size, size);

        const drawPath = (inset: number) => {
          ctx.beginPath();
          const s = size - inset * 2;
          if (shape === 'circle') {
            ctx.arc(size / 2, size / 2, s / 2, 0, Math.PI * 2);
          } else if (shape === 'rounded') {
            const r = 46;
            ctx.roundRect(inset, inset, s, s, r);
          } else {
            const cx = size / 2;
            const cy = size / 2;
            const rad = s / 2;
            for (let i = 0; i < 6; i++) {
              const angle = (Math.PI / 3) * i - Math.PI / 6;
              const x = cx + rad * Math.cos(angle);
              const y = cy + rad * Math.sin(angle);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.closePath();
          }
        };

        // Die-cut outer sticker border
        ctx.save();
        drawPath(8);
        ctx.fillStyle = borderColor;
        ctx.fill();
        ctx.restore();

        // Clipped photo
        ctx.save();
        drawPath(18);
        ctx.clip();

        const aspect = img.width / img.height;
        let sx = 0;
        let sy = 0;
        let sw = img.width;
        let sh = img.height;
        if (aspect > 1) {
          sw = img.height;
          sx = (img.width - sw) / 2;
        } else {
          sh = img.width;
          sy = (img.height - sh) / 2;
        }
        ctx.drawImage(img, sx, sy, sw, sh, 18, 18, size - 36, size - 36);
        ctx.restore();

        // Optional clean label
        if (caption.trim()) {
          const text = caption.trim().slice(0, 18);
          ctx.font = '700 24px "Plus Jakarta Sans", sans-serif';
          const textWidth = ctx.measureText(text).width;
          const pillW = Math.min(size - 48, textWidth + 30);
          const pillH = 38;
          const px = (size - pillW) / 2;
          const py = size - 58;

          ctx.fillStyle = '#6B2D5C';
          ctx.beginPath();
          ctx.roundRect(px, py, pillW, pillH, 12);
          ctx.fill();

          ctx.fillStyle = '#FFFFFF';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, size / 2, py + pillH / 2 + 1, pillW - 16);
        }

        resolve(canvas.toDataURL('image/png'));
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Image invalide pour le sticker.'));
    };
    img.src = objectUrl;
  });
}

export async function renderBirthdayCardToPng(card: {
  headline: string;
  message: string;
  backgroundHex: string;
  accentHex: string;
  svgIllustration: string;
}): Promise<string> {
  return new Promise((resolve) => {
    const width = 900;
    const height = 620;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve('');
      return;
    }

    ctx.fillStyle = card.backgroundHex || '#FAF5F9';
    ctx.fillRect(0, 0, width, height);

    const svgBlob = new Blob([card.svgIllustration], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 130, 30, 640, 360);
      URL.revokeObjectURL(url);

      ctx.fillStyle = card.accentHex || '#6B2D5C';
      ctx.font = '700 32px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(card.headline, width / 2, 435, width - 80);

      ctx.fillStyle = '#2B242D';
      ctx.font = '400 20px "DM Sans", sans-serif';
      const words = card.message.split(' ');
      let line = '';
      let y = 480;
      for (const word of words) {
        const testLine = line ? `${line} ${word}` : word;
        if (ctx.measureText(testLine).width > width - 120) {
          ctx.fillText(line, width / 2, y);
          line = word;
          y += 28;
        } else {
          line = testLine;
        }
      }
      if (line) ctx.fillText(line, width / 2, y);

      ctx.fillStyle = '#7A6D7E';
      ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('PRUNELLE · LIA PRUNELLE', width / 2, height - 24);

      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve('');
    };
    img.src = url;
  });
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 o';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export function svgStringToDataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

/**
 * Compresses & optimizes a user-selected video or animated GIF for Android & cross-user display.
 * Returns { animatedUrl, staticPosterUrl, mediaType }.
 */
export async function processAnimatedAvatarFile(
  file: File,
  uid: string
): Promise<{
  animatedUrl: string;
  staticPosterUrl: string;
  mediaType: 'image' | 'video' | 'gif';
}> {
  // 1. Animated GIF handling — never flatten through <canvas> unless extracting static poster
  if (file.type === 'image/gif') {
    const poster = await compressImageToDataUrl(file, 320, 0.78).catch(() => '');
    const storagePath = `avatars/${uid}/avatar_${Date.now()}.gif`;
    try {
      const { url } = await uploadMediaFile(file, storagePath, 'image/gif');
      return {
        animatedUrl: url,
        staticPosterUrl: poster || url,
        mediaType: 'gif',
      };
    } catch {
      throw new Error(
        'Ce GIF dépasse 245 Ko sans Firebase Storage actif. Choisissez un GIF plus léger (< 245 Ko).'
      );
    }
  }

  // 2. Short video handling — optimize to compact square WebM/MP4, auto-shrinking below 235KB if Storage is unavailable
  if (file.type.startsWith('video/')) {
    const firstPass = await compressProfileVideo(file, 260, 4.5, 220000);
    const ext = firstPass.mimeType.includes('mp4') ? 'mp4' : 'webm';
    const storagePath = `avatars/${uid}/avatar_${Date.now()}.${ext}`;
    try {
      const { url } = await uploadMediaFile(
        firstPass.blob,
        storagePath,
        firstPass.mimeType || 'video/webm'
      );
      return {
        animatedUrl: url,
        staticPosterUrl: firstPass.posterDataUrl,
        mediaType: 'video',
      };
    } catch {
      // Storage unavailable and first pass exceeded 245KB DataURL budget — retry compact Android/Firestore-safe preset
      const compactPass = await compressProfileVideo(file, 192, 3.0, 145000);
      if (compactPass.blob.size > 245000) {
        throw new Error(
          'Vidéo trop lourde sans Firebase Storage actif. Utilisez une séquence plus courte (2–3s).'
        );
      }
      const { url } = await uploadMediaFile(
        compactPass.blob,
        `avatars/${uid}/avatar_${Date.now()}_lite.${compactPass.mimeType.includes('mp4') ? 'mp4' : 'webm'}`,
        compactPass.mimeType || 'video/webm'
      );
      return {
        animatedUrl: url,
        staticPosterUrl: compactPass.posterDataUrl || firstPass.posterDataUrl,
        mediaType: 'video',
      };
    }
  }

  // 3. Static photo fallback
  const compressed = await compressImageToDataUrl(file, 420, 0.8);
  return {
    animatedUrl: compressed,
    staticPosterUrl: compressed,
    mediaType: 'image',
  };
}

function pickSupportedProfileVideoMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // Ignore probe error
    }
  }
  return '';
}

async function compressProfileVideo(
  file: File,
  targetSize = 260,
  maxSeconds = 4.5,
  videoBitsPerSecond = 220000
): Promise<{ blob: Blob; posterDataUrl: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    video.src = url;

    const cleanup = () => {
      URL.revokeObjectURL(url);
      video.remove();
    };

    video.onerror = () => {
      cleanup();
      reject(new Error('Impossible de lire cette vidéo.'));
    };

    video.onloadedmetadata = async () => {
      try {
        const canvas = document.createElement('canvas') as HTMLCanvasElement & {
          captureStream?: (fps?: number) => MediaStream;
        };
        canvas.width = targetSize;
        canvas.height = targetSize;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup();
          reject(new Error('Canvas indisponible'));
          return;
        }

        const vw = video.videoWidth || targetSize;
        const vh = video.videoHeight || targetSize;
        const side = Math.min(vw, vh);
        const sx = (vw - side) / 2;
        const sy = (vh - side) / 2;

        // Grab crisp static poster frame first
        video.currentTime = Math.min(0.2, (video.duration || 1) / 3);
        await new Promise<void>((res) => {
          const onSeek = () => {
            video.removeEventListener('seeked', onSeek);
            res();
          };
          video.addEventListener('seeked', onSeek);
          setTimeout(res, 400);
        });
        ctx.drawImage(video, sx, sy, side, side, 0, 0, targetSize, targetSize);
        const posterDataUrl = canvas.toDataURL('image/webp', 0.8);

        // If original file is already tiny (<= 220 KB), keep original video quality directly
        if (file.size <= 220000) {
          cleanup();
          resolve({ blob: file, posterDataUrl, mimeType: file.type || 'video/mp4' });
          return;
        }

        const mimeType = pickSupportedProfileVideoMime();
        if (!mimeType || typeof canvas.captureStream !== 'function') {
          cleanup();
          reject(
            new Error(
              'Compression vidéo non supportée sur ce navigateur WebView ; essayez une photo ou un GIF (< 245 Ko).'
            )
          );
          return;
        }

        const stream = canvas.captureStream(22);
        const recorder = new MediaRecorder(stream, {
          mimeType,
          videoBitsPerSecond,
        });
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) chunks.push(e.data);
        };

        const durationSec = Math.min(maxSeconds, Math.max(1.2, video.duration || 3.5));
        video.currentTime = 0;

        let raf = 0;
        let stopped = false;

        const finish = () => {
          if (stopped) return;
          stopped = true;
          cancelAnimationFrame(raf);
          video.pause();
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
        };

        recorder.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          cleanup();
          const outBlob = new Blob(chunks, { type: mimeType });
          resolve({ blob: outBlob, posterDataUrl, mimeType });
        };

        recorder.onerror = () => {
          stream.getTracks().forEach((t) => t.stop());
          cleanup();
          reject(new Error('Échec d’encodage de la vidéo de profil.'));
        };

        const drawLoop = () => {
          if (stopped) return;
          ctx.drawImage(video, sx, sy, side, side, 0, 0, targetSize, targetSize);
          raf = requestAnimationFrame(drawLoop);
        };

        recorder.start(120);
        await video.play().catch(() => {});
        raf = requestAnimationFrame(drawLoop);

        setTimeout(finish, durationSec * 1000);
        video.onended = finish;
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error('Échec de compression vidéo.'));
      }
    };
  });
}

export async function createStickerFromVideo(
  file: File,
  shape: StickerShape,
  caption: string,
  borderColor = '#FFFFFF',
  timestampSec = 0.5
): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    video.src = url;

    const cleanup = () => {
      URL.revokeObjectURL(url);
      video.remove();
    };

    video.onerror = () => {
      cleanup();
      reject(new Error('Vidéo invalide pour le sticker.'));
    };

    video.onloadedmetadata = async () => {
      try {
        const targetTime = Math.min(Math.max(0.05, timestampSec), Math.max(0.1, (video.duration || 1) - 0.1));
        video.currentTime = targetTime;
        await new Promise<void>((res) => {
          const onSeek = () => {
            video.removeEventListener('seeked', onSeek);
            res();
          };
          video.addEventListener('seeked', onSeek);
          setTimeout(res, 700);
        });

        const size = 320;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup();
          reject(new Error('Canvas indisponible'));
          return;
        }

        const drawPath = (inset: number) => {
          ctx.beginPath();
          const s = size - inset * 2;
          if (shape === 'circle') {
            ctx.arc(size / 2, size / 2, s / 2, 0, Math.PI * 2);
          } else if (shape === 'rounded') {
            ctx.roundRect(inset, inset, s, s, 46);
          } else {
            const cx = size / 2;
            const cy = size / 2;
            const rad = s / 2;
            for (let i = 0; i < 6; i++) {
              const angle = (Math.PI / 3) * i - Math.PI / 6;
              const x = cx + rad * Math.cos(angle);
              const y = cy + rad * Math.sin(angle);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.closePath();
          }
        };

        ctx.save();
        drawPath(8);
        ctx.fillStyle = borderColor;
        ctx.fill();
        ctx.restore();

        ctx.save();
        drawPath(18);
        ctx.clip();
        const vw = video.videoWidth || size;
        const vh = video.videoHeight || size;
        const side = Math.min(vw, vh);
        const sx = (vw - side) / 2;
        const sy = (vh - side) / 2;
        ctx.drawImage(video, sx, sy, side, side, 18, 18, size - 36, size - 36);
        ctx.restore();

        if (caption.trim()) {
          const text = caption.trim().slice(0, 18);
          ctx.font = '700 24px "Plus Jakarta Sans", sans-serif';
          const textWidth = ctx.measureText(text).width;
          const pillW = Math.min(size - 48, textWidth + 30);
          const pillH = 38;
          const px = (size - pillW) / 2;
          const py = size - 58;
          ctx.fillStyle = '#6B2D5C';
          ctx.beginPath();
          ctx.roundRect(px, py, pillW, pillH, 12);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, size / 2, py + pillH / 2 + 1, pillW - 16);
        }

        const dataUrl = canvas.toDataURL('image/png');
        cleanup();
        resolve(dataUrl);
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error('Impossible de créer le sticker vidéo.'));
      }
    };
  });
}

export async function extractVideoFrames(
  file: File,
  count = 6
): Promise<Array<{ timestampSec: number; dataUrl: string }>> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;

    const cleanup = () => {
      URL.revokeObjectURL(url);
      video.remove();
    };

    video.onerror = () => {
      cleanup();
      reject(new Error('Impossible de décoder la vidéo.'));
    };

    video.onloadedmetadata = async () => {
      try {
        const dur = Math.max(1, video.duration || 3);
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 480 / Math.max(video.videoWidth || 480, video.videoHeight || 480));
        canvas.width = Math.max(120, Math.round((video.videoWidth || 480) * scale));
        canvas.height = Math.max(120, Math.round((video.videoHeight || 360) * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup();
          reject(new Error('Canvas indisponible'));
          return;
        }
        const frames: Array<{ timestampSec: number; dataUrl: string }> = [];
        for (let i = 0; i < count; i++) {
          const t = Math.min(dur - 0.05, ((i + 0.5) / count) * dur);
          video.currentTime = Math.max(0, t);
          await new Promise<void>((res) => {
            const onSeek = () => {
              video.removeEventListener('seeked', onSeek);
              res();
            };
            video.addEventListener('seeked', onSeek);
            setTimeout(res, 600);
          });
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          frames.push({ timestampSec: t, dataUrl: canvas.toDataURL('image/jpeg', 0.72) });
        }
        cleanup();
        resolve(frames);
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error('Extraction vidéo échouée.'));
      }
    };
  });
}

export interface VideoMetaAndPoster {
  posterDataUrl: string;
  durationSec: number;
  width: number;
  height: number;
}

export async function generateVideoThumbnailAndMeta(
  file: Blob
): Promise<VideoMetaAndPoster> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = url;

    let settled = false;
    const cleanup = () => {
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // Ignore cleanup
      }
      URL.revokeObjectURL(url);
      video.remove();
    };

    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Délai dépassé lors de la lecture de la vidéo.'));
    }, 6000);

    video.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      cleanup();
      reject(new Error('Le navigateur ne parvient pas à lire ce format vidéo localement.'));
    };

    video.onloadedmetadata = async () => {
      try {
        const rawDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        const width = video.videoWidth || 480;
        const height = video.videoHeight || 640;

        const targetTime = rawDur > 0.35 ? Math.min(0.25, rawDur * 0.2) : 0.05;
        video.currentTime = targetTime;
        await new Promise<void>((res) => {
          const onSeek = () => {
            video.removeEventListener('seeked', onSeek);
            res();
          };
          video.addEventListener('seeked', onSeek);
          window.setTimeout(res, 650);
        });

        let posterDataUrl = '';
        try {
          const scale = Math.min(1, 520 / Math.max(width, height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(120, Math.round(width * scale));
          canvas.height = Math.max(120, Math.round(height * scale));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            posterDataUrl = canvas.toDataURL('image/jpeg', 0.78);
          }
        } catch {
          posterDataUrl = '';
        }

        if (!settled) {
          settled = true;
          window.clearTimeout(timeout);
          cleanup();
          resolve({
            posterDataUrl,
            durationSec: rawDur,
            width,
            height,
          });
        }
      } catch (err) {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeout);
          cleanup();
          reject(err instanceof Error ? err : new Error('Impossible d’analyser la vidéo.'));
        }
      }
    };
  });
}

function pickStatusVideoRecorderMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // Ignore probe error
    }
  }
  return '';
}

export interface CompressedStatusVideoResult {
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
  durationSec: number;
  posterDataUrl: string;
  compressed: boolean;
  needsServerTranscode?: boolean;
}

/**
 * Prepares status videos reliably across Android and Desktop devices.
 * Avoids fragile client-side MediaRecorder re-encoding on Android WebViews:
 * - Compact browser-friendly MP4/WebM files pass through quickly.
 * - Oversized (> 10 MB) or non-standard Android containers (3GP, MKV, AVI, MOV, HEVC)
 *   route cleanly to server-side FFmpeg normalization on /api/media/upload.
 */
export async function compressStatusVideo(
  file: File,
  options: {
    maxDimension?: number;
    maxDurationSec?: number;
    onStage?: (stageLabel: string) => void;
  } = {}
): Promise<CompressedStatusVideoResult> {
  const maxDurationSec = options.maxDurationSec ?? 60;
  const inferredMime = await inferMediaTypeFromFile(file);
  const baseMime = inferredMime.startsWith('video/') ? inferredMime : 'video/mp4';

  options.onStage?.('Analyse de la vidéo...');
  let meta: VideoMetaAndPoster;
  try {
    meta = await generateVideoThumbnailAndMeta(file);
  } catch {
    // Some Android gallery containers (HEVC/3GP/MOV/MKV) fail local WebView decode
    // but transcode cleanly on the server via FFmpeg.
    options.onStage?.('Préparation pour conversion serveur...');
    return {
      blob: file,
      mimeType: baseMime,
      width: 720,
      height: 1280,
      durationSec: 0,
      posterDataUrl: '',
      compressed: false,
      needsServerTranscode: true,
    };
  }

  const isBrowserFriendlyContainer =
    baseMime === 'video/mp4' || baseMime === 'video/webm';

  if (
    isBrowserFriendlyContainer &&
    file.size <= 10 * 1024 * 1024 &&
    Math.max(meta.width, meta.height) <= 1080 &&
    (meta.durationSec === 0 || meta.durationSec <= maxDurationSec)
  ) {
    return {
      blob: file,
      mimeType: baseMime,
      width: meta.width,
      height: meta.height,
      durationSec: meta.durationSec,
      posterDataUrl: meta.posterDataUrl,
      compressed: false,
      needsServerTranscode: false,
    };
  }

  // Server FFmpeg handles MOV/3GP/MKV/AVI/HEVC and >10 MB compression deterministically
  // without stalling or failing inside Android WebView MediaRecorder.
  options.onStage?.('Conversion & optimisation serveur...');
  return {
    blob: file,
    mimeType: baseMime,
    width: meta.width,
    height: meta.height,
    durationSec: meta.durationSec,
    posterDataUrl: meta.posterDataUrl,
    compressed: false,
    needsServerTranscode: true,
  };
}

