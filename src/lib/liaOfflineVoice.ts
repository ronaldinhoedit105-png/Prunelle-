import { Capacitor } from '@capacitor/core';
import type { VoiceTelemetryRef } from '../components/lia/LiaFocusParticles3D';
import { LiaOfflineNative } from './liaOfflineBridge';

export interface OfflineVoiceDiagnostic {
  isNativeAndroid: boolean;
  offlineTtsAvailable: boolean;
  offlineTtsVoicesCount: number;
  frenchVoicePackInstalled: boolean;
  offlineSttAvailable: boolean;
  recommendedActionFr: string;
}

export async function getOfflineVoiceDiagnostic(): Promise<OfflineVoiceDiagnostic> {
  const isAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  if (isAndroid) {
    try {
      const res = await LiaOfflineNative.checkOfflineVoice();
      const ready = Boolean(res.offlineTtsAvailable && res.frenchVoicePackInstalled);
      return {
        isNativeAndroid: true,
        offlineTtsAvailable: Boolean(res.offlineTtsAvailable),
        offlineTtsVoicesCount: Number(res.offlineTtsVoicesCount || 0),
        frenchVoicePackInstalled: Boolean(res.frenchVoicePackInstalled),
        offlineSttAvailable: Boolean(res.offlineSttAvailable),
        recommendedActionFr: ready
          ? 'Voix française hors ligne Android prête pour LIA Offline.'
          : 'Ouvrez les paramètres vocaux Android ci-dessous pour télécharger le pack Français (hors connexion).',
      };
    } catch {
      // Fallback to Web Speech checks below
    }
  }

  let frCount = 0;
  let hasLocalFr = false;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const voices = window.speechSynthesis.getVoices();
    const frVoices = voices.filter((v) => /fr[-_]?/i.test(v.lang));
    frCount = frVoices.length;
    hasLocalFr = frVoices.some((v) => v.localService) || frCount > 0;
  }

  const w =
    typeof window !== 'undefined'
      ? (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
      : {};
  const sttAvailable = Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);

  return {
    isNativeAndroid: isAndroid,
    offlineTtsAvailable: hasLocalFr,
    offlineTtsVoicesCount: frCount,
    frenchVoicePackInstalled: hasLocalFr,
    offlineSttAvailable: sttAvailable,
    recommendedActionFr: hasLocalFr
      ? 'Synthèse vocale française système détectée.'
      : 'Aucun pack vocal français local détecté dans ce navigateur ; la réponse texte reste toujours disponible.',
  };
}

export async function openAndroidOfflineVoiceSettings(): Promise<{
  opened: boolean;
  guideSteps: string[];
}> {
  const guideSteps = [
    'Ouvrez Paramètres Android → Gestion globale → Langue et saisie → Sortie synthèse vocale.',
    'Choisissez Moteur Google de synthèse vocale (ou Samsung TTS) → icône Engrenage → Installer les données vocales.',
    'Téléchargez « Français (France) » pour activer la voix hors ligne sans Wi-Fi ni 4G.',
    'Pour la dictée vocale hors ligne : Paramètres → Google → Saisie vocale Google → Langues hors connexion → Français.',
  ];

  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    try {
      const res = await LiaOfflineNative.openTtsSettings();
      return { opened: Boolean(res?.opened), guideSteps };
    } catch {
      return { opened: false, guideSteps };
    }
  }
  return { opened: false, guideSteps };
}

export async function speakOfflineReply(opts: {
  text: string;
  volume: number;
  voiceRef?: { current: VoiceTelemetryRef };
  onStart?: () => void;
  onEnd?: () => void;
}): Promise<boolean> {
  const clean = opts.text.replace(/[*#_`>]/g, '').trim().slice(0, 1200);
  if (!clean || opts.volume <= 0) return false;

  // 1. Android native TextToSpeech offline route
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    let pulseTimer: number | null = null;
    try {
      const startMs = performance.now();
      opts.onStart?.();
      let phase = 0;
      if (opts.voiceRef) {
        opts.voiceRef.current = {
          level: 0.42,
          bass: 0.3,
          mid: 0.48,
          high: 0.25,
          playbackStartPerfMs: startMs,
        };
        pulseTimer = window.setInterval(() => {
          phase += 0.38;
          const env = 0.4 + 0.35 * Math.abs(Math.sin(phase));
          if (opts.voiceRef) {
            opts.voiceRef.current = {
              level: env,
              bass: env * 0.72,
              mid: env * 1.1,
              high: 0.25 + 0.28 * Math.abs(Math.cos(phase * 1.5)),
              playbackStartPerfMs: startMs,
            };
          }
        }, 45);
      }

      const res = await LiaOfflineNative.speakOffline({
        text: clean,
        rate: 1.0,
        pitch: 1.02,
      });
      if (pulseTimer !== null) window.clearInterval(pulseTimer);
      if (opts.voiceRef) {
        opts.voiceRef.current = { level: 0, bass: 0, mid: 0, high: 0, playbackStartPerfMs: undefined };
      }
      opts.onEnd?.();
      if (res?.spoken) return true;
    } catch {
      if (pulseTimer !== null) window.clearInterval(pulseTimer);
      // Fall through to Web SpeechSynthesis
    }
  }

  // 2. Browser / WebView SpeechSynthesis fallback
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return false;
  }

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = 'fr-FR';
    utterance.rate = 1.02;
    utterance.pitch = 1.04;
    utterance.volume = Math.min(1, Math.max(0, opts.volume));

    const voices = window.speechSynthesis.getVoices();
    const localFr = voices.find((v) => /fr[-_]?/i.test(v.lang) && v.localService);
    const anyFr = voices.find((v) => /fr[-_]?/i.test(v.lang));
    if (localFr || anyFr) {
      utterance.voice = localFr || anyFr || null;
    }

    let pulseTimer: number | null = null;
    let phase = 0;

    utterance.onstart = () => {
      const startMs = performance.now();
      opts.onStart?.();
      if (opts.voiceRef) {
        opts.voiceRef.current = {
          level: 0.4,
          bass: 0.3,
          mid: 0.45,
          high: 0.25,
          playbackStartPerfMs: startMs,
        };
        pulseTimer = window.setInterval(() => {
          phase += 0.36;
          const env = 0.4 + 0.35 * Math.abs(Math.sin(phase));
          if (opts.voiceRef) {
            opts.voiceRef.current = {
              level: env,
              bass: env * 0.72,
              mid: env * 1.12,
              high: 0.25 + 0.3 * Math.abs(Math.cos(phase * 1.5)),
              playbackStartPerfMs: startMs,
            };
          }
        }, 45);
      }
    };

    const cleanup = () => {
      if (pulseTimer !== null) {
        window.clearInterval(pulseTimer);
        pulseTimer = null;
      }
      if (opts.voiceRef) {
        opts.voiceRef.current = { level: 0, bass: 0, mid: 0, high: 0, playbackStartPerfMs: undefined };
      }
      opts.onEnd?.();
    };
    utterance.onend = cleanup;
    utterance.onerror = cleanup;

    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

export async function stopOfflineSpeech(): Promise<void> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    await LiaOfflineNative.stopSpeaking().catch(() => {});
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export async function listenOfflineSpeechOnce(locale = 'fr-FR'): Promise<{
  transcript: string;
  offlineUsed: boolean;
}> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    try {
      const nativeRes = await LiaOfflineNative.listenOffline({
        locale,
        preferOffline: true,
      });
      if (nativeRes?.transcript) {
        return {
          transcript: nativeRes.transcript.trim(),
          offlineUsed: Boolean(nativeRes.offlineUsed),
        };
      }
    } catch {
      // Fallback to browser recognition if available
    }
  }

  const w =
    typeof window !== 'undefined'
      ? (window as unknown as {
          SpeechRecognition?: new () => {
            lang: string;
            continuous: boolean;
            interimResults: boolean;
            maxAlternatives: number;
            onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
            onerror: (ev: { error?: string }) => void;
            onend: () => void;
            start: () => void;
          };
          webkitSpeechRecognition?: new () => {
            lang: string;
            continuous: boolean;
            interimResults: boolean;
            maxAlternatives: number;
            onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
            onerror: (ev: { error?: string }) => void;
            onend: () => void;
            start: () => void;
          };
        })
      : {};

  const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!SpeechRec) {
    throw new Error(
      'Reconnaissance vocale hors ligne indisponible dans ce navigateur. Utilisez le clavier ou l’APK Android avec pack Français.'
    );
  }

  return new Promise((resolve, reject) => {
    const rec = new SpeechRec();
    rec.lang = locale;
    rec.continuous = false;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    let settled = false;

    rec.onresult = (ev) => {
      if (settled) return;
      settled = true;
      const text = ev.results?.[0]?.[0]?.transcript?.trim() || '';
      resolve({ transcript: text, offlineUsed: !navigator.onLine });
    };
    rec.onerror = (ev) => {
      if (settled) return;
      settled = true;
      reject(
        new Error(
          ev.error === 'not-allowed'
            ? 'Autorisez le microphone pour dicter à LIA Offline.'
            : 'Dictée vocale hors ligne indisponible sans pack vocal système : tapez votre message au clavier.'
        )
      );
    };
    rec.onend = () => {
      if (!settled) {
        settled = true;
        resolve({ transcript: '', offlineUsed: !navigator.onLine });
      }
    };
    rec.start();
  });
}
